"""Unstable balances: flashers, flip-flops and op-amps that cannot rest half on, and some that can."""

import math

import numpy as np
from scipy.integrate import solve_ivp
from scipy.optimize import brentq

from common import CONTACT, FLOATING, SUPPLY, VT, circuit
from transistors import DARK, NPN, PNP, ebers_moll, newton, square_law

ROUGH = ".options reltol=1e-5 abstol=1e-12 vntol=1e-7 chgtol=1e-16 gmin=1e-13 numdgt=12 method=gear"


class Flasher:
    """Two NPN stages. A capacitor joins each collector to the base of the other one.

    Index 0 is the first transistor. `held` are the voltages of the two capacitors,
    from the collector of one stage to the base of the other. Unknown are the base voltages.
    """

    def __init__(self, volts, collectors, bases, capacitors, gain):
        self.volts, self.rc, self.rb, self.c, self.gain = volts, collectors, bases, capacitors, gain

    def points(self, base, held):
        collector = np.array([base[1] + held[0], base[0] + held[1]])
        conduct = 1 / SUPPLY + sum(1 / r for r in self.rc) + sum(1 / r for r in self.rb)
        given = sum(v / r for v, r in zip((*collector, *base), (*self.rc, *self.rb)))
        supply = (self.volts / SUPPLY + given) / conduct
        forward = DARK * np.expm1(np.array(base) / VT)
        backward = DARK * np.expm1((np.array(base) - collector) / VT)
        return collector, supply, forward - 2 * backward, forward / self.gain + backward

    def excess(self, base, held):
        """Current that is left over for each base together with the collector that feeds it."""
        collector, supply, ic, ib = self.points(base, held)
        first = (supply - collector[0]) / self.rc[0] + (supply - base[1]) / self.rb[1] - ic[0] - ib[1]
        second = (supply - collector[1]) / self.rc[1] + (supply - base[0]) / self.rb[0] - ic[1] - ib[0]
        return np.array([second, first])

    def slopes(self, base, held):
        """Derivatives by the base voltages and by the capacitor voltages (complex step)."""
        h = 1e-30
        out = []
        for k in range(4):
            x = np.array([*base, *held], dtype=complex)
            x[k] += 1j * h
            out.append(self.excess(x[:2], x[2:]).imag / h)
        columns = np.array(out).T
        return columns[:, :2], columns[:, 2:]

    def flow(self, base, held):
        """How fast the capacitor voltages change."""
        collector, supply, ic, _ = self.points(base, held)
        return ((supply - collector) / self.rc - ic) / self.c

    def solve(self, held, on):
        """The state with this transistor on and the other one off."""
        start = [0.0, 0.0]
        start[on] = 0.72
        start[1 - on] = 0.05 - held[on]  # the collector that is on lies near 0 V
        return newton(lambda x: self.excess(x, held), start, 1e-17)

    def balance(self, held):
        base = newton(lambda x: self.excess(x, held), [0.65, 0.65], 1e-17)
        slope, _ = self.slopes(base, held)
        assert np.linalg.det(slope) < 0, "one root grows: the loop gain is above 1"
        return base

    def run(self, on, stop, held=(0.0, 0.0)):
        """Pieces between two flips, each with its moments and a function of time.

        A flip comes when the state ceases to exist: the determinant of the slopes reaches 0.
        With dt = determinant x ds, all speeds stay finite there.
        """
        t, held, pieces = 0.0, np.array(held, dtype=float), []
        while t < stop:
            base = self.solve(held, on)

            def speed(s, y):
                slope, by_held = self.slopes(y[1:3], y[3:])
                rates = self.flow(y[1:3], y[3:])
                (a, b), (c, d) = slope
                push = -by_held @ rates
                return np.array([a * d - b * c, d * push[0] - b * push[1], a * push[1] - c * push[0], *(rates * (a * d - b * c))]) * 1e4

            def limit(s, y):
                (a, b), (c, d) = self.slopes(y[1:3], y[3:])[0]
                return a * d - b * c - 1e-13

            limit.terminal = True
            done = solve_ivp(speed, (0, 1e9), [t, *base, *held], method="LSODA", rtol=1e-9, atol=1e-11, events=limit, dense_output=True)
            assert done.status == 1, done.message
            pieces.append((t, done.y[0, -1], done.t[-1], done.sol))
            t, held, on = done.y[0, -1], done.y[3:, -1], 1 - on
        return pieces

    def at(self, pieces, times):
        """Base voltages, collector voltages and capacitor voltages at each time."""
        rows = []
        for t in times:
            _, _, last, path = [p for p in pieces if p[0] <= t][-1]
            y = path(brentq(lambda s, t=t, path=path: path(s)[0] - t, 0, last, xtol=1e-9, rtol=1e-14))
            left = self.excess(y[1:3], y[3:])
            assert np.abs(left).max() < 1e-7, left
            rows.append([*y[1:3], *self.points(y[1:3], y[3:])[0], *y[3:]])
        return np.array(rows).T


def flasher(c, kind, volts, collectors, bases, capacitors, gain, order, off, times):
    """Writes scene, checks and second opinion. `off` is the transistor that is off at the start."""
    other = 3 - off
    c.part("b1", "battery", voltage=volts)
    for k in (1, 2):
        c.part(f"rc{k}", "resistor", resistance=collectors[k - 1])
        c.part(f"rb{k}", "resistor", resistance=bases[k - 1])
        c.part(f"c{k}", "capacitor", capacitance=capacitors[k - 1])
    for k in order:
        c.part(f"q{k}", kind, gain=gain)
    c.part("gnd1", "ground")
    feed, foot = ("b1.plus", "b1.minus") if kind == "npn" else ("b1.minus", "b1.plus")
    c.wire(f"{feed} rc1.a rc2.a rb1.a rb2.a", f"{foot} q1.emitter q2.emitter gnd1.point")
    c.wire("rc1.b q1.collector c1.a", "rc2.b q2.collector c2.a", "rb1.b q1.base c2.b", "rb2.b q2.base c1.b")
    model = Flasher(volts, collectors, bases, capacitors, gain)
    rest = model.balance((0, 0))
    _, _, ic, _ = model.points(rest, (0, 0))
    if collectors[0] == collectors[1]:
        assert abs(ic[0] / ic[1] - 1) < 1e-9 and off == order[-1]
    else:
        assert ic[off - 1] > 1.2 * ic[other - 1] and off == order[0]
    pieces = model.run(other - 1, times[-1])
    flips = [p[1] for p in pieces]
    assert min(abs(t - f) / f for t in times for f in flips) > 0.03, flips
    b1, b2, c1, c2, held1, held2 = model.at(pieces, times)
    fine = np.unique(np.concatenate([times, *(np.linspace(p[0], min(p[1], times[-1]), 60) for p in pieces)]))
    peaks = np.abs(model.at(pieces, fine)).max(axis=1)
    sign = 1 if kind == "npn" else -1
    seen = {
        "q1.voltage": (c1, peaks[2], lambda d: sign * d["v(c1)"]),
        "q2.voltage": (c2, peaks[3], lambda d: sign * d["v(c2)"]),
        "q1.basePotential": (sign * b1, peaks[0], lambda d: d["v(b1)"]),
        "q2.basePotential": (sign * b2, peaks[1], lambda d: d["v(b2)"]),
        "c1.voltage": (sign * held1, peaks[4], lambda d: d["v(c1)"] - d["v(b2)"]),
        "c2.voltage": (sign * held2, peaks[5], lambda d: d["v(c2)"] - d["v(b1)"]),
    }
    for quantity, (values, peak, _) in seen.items():
        c.changing(quantity, times, values, peak)
    # A little charge at each node lets ngspice pass the flips. Equal halves need a small difference.
    extra = {k: 50e-12 for k in (1, 2)}
    if collectors[0] == collectors[1]:
        extra[off] *= 1.2
    letter, card = ("n", NPN) if kind == "npn" else ("p", PNP)
    net = f"v1 e 0 pwl(0 0 20n {sign * volts})\nr0 e p {SUPPLY}\n" + "\n".join(
        f"rc{k} p c{k} {collectors[k - 1]}\nrb{k} p b{k} {bases[k - 1]}\nc{k} c{k} b{3 - k} {capacitors[k - 1]} ic=0\n"
        f"q{k} c{k} b{k} 0 {letter}\ncx{k} b{k} 0 {extra[k]} ic=0"
        for k in (1, 2)
    )
    c.confirm_run(f"{net}\n{card.format(gain)}", times[-1], 2e-5, {q: read for q, (_, _, read) in seen.items()}, options=ROUGH)
    return ic, flips


HOW = "Two node equations with the Ebers-Moll model give the state for each pair of capacitor voltages, and the currents into the capacitors move it on. {start} A flip comes when the state ceases to exist, after {flips} ms. The capacitors then keep their voltages and the equations have only the opposite solution. Repeated with ngspice, with {extra} at the bases so that a flip takes a little time."


def listed(flips):
    return ", ".join(f"{f * 1e3:.2f}" for f in flips[:-1])


@circuit("multivibrator-equal-halves", "multivibrator", "Two equal NPN transistors switch each other off in turn. The start is an exact balance, and the last one in the file goes off first.")
def equal_halves(c):
    times = np.array([0.1, 1, 3, 6, 8, 15, 30, 45, 52, 60, 75, 88, 95, 110]) * 1e-3
    ic, flips = flasher(c, "npn", 4.5, (1200, 1200), (39000, 39000), (1.5e-6, 1.5e-6), 180, (1, 2), 2, times)
    start = f"At time 0 both could conduct {ic[0] * 1e3:.3f} mA, but the loop gain is above 1. Both are equal, so q2 goes off, the last one in the file."
    c.source("numeric", HOW.format(start=start, flips=listed(flips), extra="50 pF and 60 pF"))


@circuit("multivibrator-unequal-halves", "multivibrator", "A flasher with two different halves. At the start, the transistor with the larger current in the balance is pushed off, and one half lasts longer than the other.")
def unequal_halves(c):
    times = np.array([0.1, 0.5, 1, 2, 5, 12, 22, 33, 38, 42, 45, 50, 60, 75, 83, 90, 94]) * 1e-3
    ic, flips = flasher(c, "npn", 7.5, (820, 1800), (33000, 56000), (1e-6, 4.7e-7), 140, (1, 2), 1, times)
    start = f"At time 0 the balance has {ic[0] * 1e3:.3f} mA in q1 and {ic[1] * 1e3:.3f} mA in q2, with a loop gain above 1. So q1 goes off."
    c.source("numeric", HOW.format(start=start, flips=listed(flips), extra="50 pF"))


@circuit("multivibrator-pnp", "multivibrator", "Two equal PNP transistors switch each other off in turn, with all signs reversed. Here q1 is the last one in the file, so it goes off first.")
def pnp_halves(c):
    times = np.array([0.1, 1, 2.5, 3.2, 5, 12, 20, 29, 33, 40, 50, 57, 65, 75, 84]) * 1e-3
    ic, flips = flasher(c, "pnp", 6.2, (680, 680), (22000, 22000), (1.8e-6, 1.8e-6), 90, (2, 1), 1, times)
    start = f"At time 0 both could conduct {ic[0] * 1e3:.3f} mA, but the loop gain is above 1. Both are equal, so q1 goes off, the last one in the file."
    c.source("numeric", HOW.format(start=start, flips=listed(flips), extra="50 pF and 60 pF"))


STEP = 0.01


def middles(count):
    return np.array([(k + 0.5) * STEP for k in range(count)])


def press(c, rows, names):
    """Edits of push buttons: one row of 0 and 1 for each step."""
    for k in range(1, len(rows)):
        for name, old, new in zip(names, rows[k - 1], rows[k]):
            if old != new:
                c.edit(k * STEP, name, "pressed", bool(new))


def spice_button(name, node, column):
    """A contact of 1 mohm that follows a column of 0 and 1."""
    points = [f"0 {column[0]}"]
    for k in range(1, len(column)):
        points.append(f"{k * STEP} {column[k - 1]} {k * STEP + 1e-7} {column[k]}")
    return f"v{name} {name} 0 pwl({' '.join(points)})\ns{name} {node} 0 {name} 0 button"


BUTTON = f".model button sw(vt=0.5 vh=0.1 ron={CONTACT} roff=1e13)"


@circuit("flip-flop-npn", "flip-flop", "Two equal NPN transistors hold each other on or off. Two push buttons set and reset them. At the start, and after both buttons are let go at once, the last one in the file goes off.")
def npn_flip_flop(c):
    c.part("s1", "dcSupply", voltage=5.5)
    for k in (1, 2):
        c.part(f"rc{k}", "resistor", resistance=560)
        c.part(f"rb{k}", "resistor", resistance=12000)
        c.part(f"pm{k}", "pushToMake")
        c.part(f"q{k}", "npn", gain=120)
    c.wire("s1.plus rc1.a rc2.a", "rc1.b q1.collector rb2.a", "rc2.b q2.collector rb1.a")
    c.wire("rb1.b q1.base pm1.a", "rb2.b q2.base pm2.a", "q1.emitter q2.emitter pm1.b pm2.b s1.minus")
    rows = [(0, 0), (0, 1), (0, 0), (1, 0), (0, 0), (1, 1), (0, 0), (1, 0), (1, 1), (0, 1), (0, 0)]
    on = [0, 0, 0, 1, 1, None, 0, 1, None, 0, 0]
    press(c, rows, ("pm1", "pm2"))

    def solve(row, active):
        """Unknown: base and collector voltages. Nothing else takes current from them."""

        def flows(x):
            return [ebers_moll(x[k], x[k] - x[2 + k], 120) for k in (0, 1)]

        def excess(x):
            pairs = flows(x)
            total = sum(ic + ib for ic, ib in pairs) + sum(x[k] / CONTACT * row[k] for k in (0, 1))
            supply = 5.5 - SUPPLY * total
            left = [(x[3 - k] - x[k]) / 12000 - pairs[k][1] - x[k] / CONTACT * row[k] for k in (0, 1)]
            return left + [(supply - x[2 + k]) / 560 - pairs[k][0] - (x[2 + k] - x[1 - k]) / 12000 for k in (0, 1)]

        start = [0.0 if row[k] else 0.72 if active == k or active == 2 else 0.05 for k in (0, 1)]
        start += [0.05 if active == k else 1.2 if active == 2 else 5.3 for k in (0, 1)]
        x = newton(excess, start, 1e-17)
        return [*x, *[pair[0] for pair in flows(x)]], excess, x

    points = np.array([solve(row, active)[0] for row, active in zip(rows, on)]).T
    # The balance that the start must leave: both transistors half on.
    _, excess, x = solve((0, 0), 2)
    assert abs(x[0] - x[1]) < 1e-9 and x[2] > 0.5
    slopes = np.array([(np.array(excess(x + h)) - excess(x - h)) / 2e-7 for h in 1e-7 * np.eye(4)]).T
    assert np.linalg.eigvals(slopes).real.max() > 0
    t = middles(len(rows))
    for k in (0, 1):
        c.steady(f"q{k + 1}.voltage", t, points[2 + k])
        amps = points[4 + k]
        c.steady(f"q{k + 1}.current", t, np.where(amps < 1e-10, 0, amps), scale=0.0098)
    c.source("numeric", "Four node equations with the Ebers-Moll model, solved with Newton's method. A button holds a base at 0 V, so its transistor goes off and the other one on, and this state stays. Without a button, a balance with both half on also solves the equations, but one of its roots grows. At the start and when both buttons are let go at once, the two are equal, so q2 goes off, the last one in the file. Repeated with ngspice, with 50 pF and 60 pF at the bases.")
    columns = np.array(rows).T
    net = f"v1 e 0 pwl(0 0 20n 5.5)\nr0 e p {SUPPLY}\n{NPN.format(120)}\n{BUTTON}\n" + "\n".join(
        f"rc{k} p c{k} 560\nrb{k} c{3 - k} b{k} 12k\nq{k} c{k} b{k} 0 n\ncx{k} b{k} 0 {extra} ic=0\n{spice_button(f'g{k}', f'b{k}', columns[k - 1])}"
        for k, extra in ((1, "50p"), (2, "60p"))
    )
    c.confirm_run(net, t[-1], 2e-5, {f"q{k}.voltage": lambda d, k=k: d[f"v(c{k})"] for k in (1, 2)}, options=ROUGH)


def drain_at(volts, ohms, gate, threshold, k):
    """Drain voltage of an N-channel MOSFET below a resistor."""
    return brentq(lambda v: (volts - v) / ohms - square_law(gate, v, threshold, k), 0, volts, xtol=1e-15)


@circuit("flip-flop-nmos", "flip-flop", "Two N-channel MOSFETs with different resistors form a flip-flop. Each time the supply comes on, the one with the larger current in the balance goes off.")
def nmos_flip_flop(c):
    ohms, limit, k = (1500, 4700), 1.8, 0.05
    c.part("s1", "dcSupply", voltage=9, internalResistance=0)
    for n in (1, 2):
        c.part(f"r{n}", "resistor", resistance=ohms[n - 1])
        c.part(f"q{n}", "nmos", threshold=limit, transconductance=k)
        c.part(f"pm{n}", "pushToMake")
    c.wire("s1.plus r1.a r2.a", "r1.b q1.drain q2.gate pm2.a", "r2.b q2.drain q1.gate pm1.a", "q1.source q2.source pm1.b pm2.b s1.minus")
    rows = [(0, 0), (0, 1), (0, 0), (0, 0), (0, 0), (0, 1), (0, 0), (1, 0), (0, 0)]
    volts = [9, 9, 9, 0, 9, 9, 9, 9, 9]
    press(c, rows, ("pm1", "pm2"))
    c.edit(0.03, "s1", "voltage", 0)
    c.edit(0.04, "s1", "voltage", 9)

    # The balance: each gate is at the drain of the other one, both saturated.
    def second(first):
        return 9 - ohms[1] * k / 2 * (first - limit) ** 2

    first = brentq(lambda v: 9 - ohms[0] * k / 2 * (second(v) - limit) ** 2 - v, 2, limit + math.sqrt((9 - limit) / (ohms[1] * k / 2)), xtol=1e-15)
    rest = np.array([first, second(first)])
    amps = (9 - rest) / ohms
    gain = k**2 * np.prod(rest - limit) * np.prod(ohms)
    assert rest.min() > limit and abs(rest[0] - rest[1]) < limit and gain > 1 and amps[0] > 2 * amps[1]
    # One of them on with 9 V at its gate, the other one off.
    low = [drain_at(9, ohms[n], 9, limit, k) for n in (0, 1)]
    assert max(low) < limit
    on = [1, 0, 0, None, 1, 0, 0, 1, 1]
    # A button short-circuits the MOSFET that is on, so both drains are known in each state.
    drains = np.zeros((2, len(rows)))
    for m, active in enumerate(on):
        if active is not None:
            drains[1 - active, m] = 9
            drains[active, m] = 0 if any(rows[m]) else low[active]
    t = middles(len(rows))
    for n in (0, 1):
        c.steady(f"q{n + 1}.voltage", t, drains[n], scale=9)
        current = np.where(np.array(on) == n, (9 - low[n]) / ohms[n], 0) * (1 - np.max(rows, axis=1))
        c.steady(f"q{n + 1}.current", t, current, scale=9 / ohms[n])
    c.source("numeric", f"Off: 9 V at the drain. On: the root of (9 V - V) / R = K (7.2 V x V - V^2/2). In the balance both are saturated, with {amps[0] * 1e3:.3f} mA in q1 and {amps[1] * 1e3:.3f} mA in q2. The loop gain K^2 (V_1 - 1.8 V)(V_2 - 1.8 V) R_1 R_2 = {gain:.0f} is above 1, so q1 goes off, which has more current. The same happens when the supply returns: before that, both currents were 0. In between, the buttons decide. A button also short-circuits the MOSFET that it switches on. Repeated with ngspice, with 20 pF at each drain.")
    columns = np.array(rows).T
    supply = " ".join(f"{m * STEP} {volts[m - 1]} {m * STEP + 1e-7} {volts[m]}" for m in range(1, len(rows)))
    net = f"v1 p 0 pwl(0 0 20n 9 {supply})\n.model n nmos(level=1 vto={limit} kp={k} is=1e-14)\n{BUTTON}\n" + "\n".join(
        f"r{n} p d{n} {ohms[n - 1]}\nm{n} d{n} d{3 - n} 0 0 n l=1u w=1u\ncx{n} d{n} 0 20p ic=0\n{spice_button(f'g{n}', f'd{3 - n}', columns[n - 1])}"
        for n in (1, 2)
    )
    c.confirm_run(net, t[-1], 2e-5, {f"q{n}.voltage": lambda d, n=n: d[f"v(d{n})"] for n in (1, 2)}, options=ROUGH)


@circuit("mosfet-pairs-without-enough-gain", "flip-flop", "Two pairs of N-channel MOSFETs in a balance. With small resistors the loop gain is below 1 and they rest half on. With larger ones, one of each pair must go off: the one with less current just before, or the last one in the file if both are equal.")
def low_gain(c):
    limit, k = 1.5, 0.004
    c.part("s1", "dcSupply", voltage=5, internalResistance=0)
    small, large, larger = (82, 82, 30, 44), (390, 390, 450, 450), (470, 470, 520, 410)
    stages = [small, large, small, larger]
    for n in range(1, 5):
        c.part(f"r{n}", "resistor", resistance=small[n - 1])
        c.part(f"q{n}", "nmos", threshold=limit, transconductance=k)
        other = n + 1 if n % 2 else n - 1
        c.wire(f"s1.plus r{n}.a", f"r{n}.b q{n}.drain q{other}.gate", f"q{n}.source s1.minus")
    for m in range(1, 4):
        for n in range(1, 5):
            c.edit(m * STEP, f"r{n}", "resistance", stages[m][n - 1])

    def states(first, second):
        """All pairs of drain voltages that solve the equations, with the loop gain of each."""

        def back(x):
            return drain_at(5, first, drain_at(5, second, x, limit, k), limit, k) - x

        grid, found = np.linspace(0.01, 4.999999, 4001), []
        left = np.array([back(x) for x in grid])
        for a, b, fa, fb in zip(grid, grid[1:], left, left[1:]):
            if fa * fb < 0:
                x = brentq(back, a, b, xtol=1e-15)
                h = 1e-6
                found.append((x, drain_at(5, second, x, limit, k), 1 + (back(x + h) - back(x - h)) / (2 * h)))
        return found

    volts, gains = np.zeros((4, 4)), []
    for m, ohms in enumerate(stages):
        for pair in (0, 2):
            found = states(*ohms[pair : pair + 2])
            if m % 2 == 0:
                assert len(found) == 1 and found[0][2] < 1
                volts[pair : pair + 2, m] = found[0][:2]
            else:
                # On and off, the balance, off and on. A MOSFET that is off lies at 5 V, just outside the search.
                middle = [x for x in found if x[2] > 1]
                assert len(middle) == 1
                off = pair + (1 if pair == 0 else 0)
                on = off ^ 1
                volts[off, m], volts[on, m] = 5, drain_at(5, ohms[on], 5, limit, k)
                assert volts[on, m] < limit
                found = middle
            gains.append(found[0][2])
    t = middles(4)
    amps = (5 - volts) / np.array(stages).T
    assert abs(amps[0, 0] / amps[1, 0] - 1) < 1e-9 and amps[2, 0] < 0.8 * amps[3, 0]
    for n in range(4):
        c.steady(f"q{n + 1}.voltage", t, volts[n])
        c.steady(f"q{n + 1}.current", t, amps[n], scale=0.02)
    c.source("numeric", f"Roots of (5 V - V) / R = I for both MOSFETs of a pair, with the square law. The loop gains are {gains[0]:.3f} and {gains[1]:.3f} with the small resistors, where the balance is the only solution, {gains[2]:.2f} and {gains[3]:.2f} with the larger ones, and {gains[6]:.2f} and {gains[7]:.2f} at the end. Then q2 goes off, because it is equal to q1 and the last one in the file, and q3, because it had less current than q4 just before: {amps[2, 0] * 1e3:.2f} mA and {amps[3, 0] * 1e3:.2f} mA. The other one of each pair is then in its resistive region with 5 V at its gate. Repeated with ngspice, with 20 pF at each drain and 24 pF at that of q2.")
    net = f"v1 p 0 pwl(0 0 20n 5)\n.model n nmos(level=1 vto={limit} kp={k} is=1e-14)\n" + "\n".join(
        f"b{n} p d{n} i=(v(p)-v(d{n}))*v(g{n})\nvg{n} g{n} 0 pwl(0 {1 / small[n - 1]} "
        + " ".join(f"{m * STEP} {1 / stages[m - 1][n - 1]} {m * STEP + 2e-9} {1 / stages[m][n - 1]}" for m in range(1, 4))
        + ")\n"
        f"m{n} d{n} d{(n - 1 ^ 1) + 1} 0 0 n l=1u w=1u\ncx{n} d{n} 0 {24 if n == 2 else 20}p ic=0"
        for n in range(1, 5)
    )
    c.confirm_run(net, t[-1], 2e-5, {f"q{n}.voltage": lambda d, n=n: d[f"v(d{n})"] for n in range(1, 5)}, options=ROUGH)


@circuit("cmos-memory-cells", "flip-flop", "Two memory cells, each of two CMOS inverters in a ring. Both start in an exact balance and must leave it. Buttons then write into one cell without changing the other.")
def cells(c):
    c.part("s1", "dcSupply", voltage=5)
    c.wire("s1.minus " + " ".join(f"n{k}.source pm{k}.b" for k in range(1, 5)), "s1.plus " + " ".join(f"p{k}.source" for k in range(1, 5)))
    for k in range(1, 5):
        c.part(f"n{k}", "nmos", threshold=1.2, transconductance=0.02)
        c.part(f"p{k}", "pmos", threshold=1.4, transconductance=0.01)
        c.part(f"pm{k}", "pushToMake")
        other = k + 1 if k % 2 else k - 1
        # A node: the drains of one inverter, the gates of the other one, and a button to 0 V.
        c.wire(f"n{k}.drain p{k}.drain n{other}.gate p{other}.gate pm{k}.a")
    rows = [(0, 0, 0, 0), (1, 0, 0, 0), (0, 0, 0, 0), (0, 0, 1, 0), (0, 0, 0, 0), (0, 1, 0, 0), (0, 0, 0, 0), (0, 0, 0, 1), (0, 0, 0, 0)]
    press(c, rows, [f"pm{k}" for k in range(1, 5)])
    # Each cell: which of its two nodes is high.
    state, high = [1, 0, 1, 0], []
    for row in rows:
        for k in range(4):
            if row[k]:
                state[k], state[k ^ 1] = 0, 1
        high.append(list(state))
    high = np.array(high).T
    t = middles(len(rows))
    for k in range(4):
        c.steady(f"n{k + 1}.voltage", t, 5 * high[k], scale=5)
        c.steady(f"p{k + 1}.voltage", t, 5 * (1 - high[k]), scale=5)
    c.steady("s1.current", t, [0] * len(t), scale=0.015)

    # The balance of an inverter: all its MOSFETs saturated with 0.01 (V - 1.2)^2 = 0.005 (3.6 - V)^2.
    ratio = math.sqrt(2)
    rest = (3.6 + 1.2 * ratio) / (1 + ratio)
    amps = 0.01 * (rest - 1.2) ** 2
    c.source("exact", f"In the balance all MOSFETs of a cell would conduct {amps * 1e3:.3f} mA at {rest:.4f} V. Saturated MOSFETs without channel-length modulation have an endless loop gain, so nothing can rest there. All currents in a cell are equal, so the last MOSFET in the file goes off: p4 in the second cell and p2 in the first one. The nodes with these MOSFETs become low and the other ones 5 V. From then on, a button pulls its node to 0 V, which lifts the other node of this cell to 5 V. No current flows at rest. Repeated with ngspice, with 20 pF and 24 pF at the nodes.")
    columns = np.array(rows).T
    net = f"v1 p 0 pwl(0 0 20n 5)\n.model n nmos(level=1 vto=1.2 kp=0.02 is=1e-14)\n.model m pmos(level=1 vto=-1.4 kp=0.01 is=1e-14)\n{BUTTON}\n" + "\n".join(
        f"mn{k} d{k} d{(k - 1 ^ 1) + 1} 0 0 n l=1u w=1u\nmp{k} d{k} d{(k - 1 ^ 1) + 1} p p m l=1u w=1u\n"
        f"cx{k} d{k} 0 {20 if k % 2 else 24}p ic=0\n{spice_button(f'g{k}', f'd{k}', columns[k - 1])}"
        for k in range(1, 5)
    )
    c.confirm_run(net, t[-1], 2e-5, {f"n{k}.voltage": lambda d, k=k: d[f"v(d{k})"] for k in range(1, 5)}, options=ROUGH)


# Real op-amps: dy/dt = w (v+ - v-) - (w / A) y, never faster than the slew rate, and y stops at the rails.
AMP = ".options reltol=1e-6 abstol=1e-10 vntol=1e-9 chgtol=1e-15 numdgt=12"


def amp_spice(name, plus, minus, out, w, gain, slew, rails, inside, across, start):
    """The same equation for ngspice. The voltage of node y is y, and it passes the rails by less than a millivolt."""
    rate = f"max(min({w!r}*(v({plus})-v({minus}))-{w / gain!r}*v(y{name}),{slew}),{-slew})"
    held = f"{rate}-1e9*max(v(y{name})-({rails[0]}),0)+1e9*max(({rails[1]})-v(y{name}),0)"  # stops at the rails
    return (
        f"b{name} 0 y{name} i={held}\nc{name} y{name} 0 1 ic={start}\nrl{name} y{name} 0 1e12\n"
        f"bz{name} z{name} 0 v=v(y{name})\nro{name} z{name} {out} {inside}\nri{name} {plus} {minus} {across}"
    )


@circuit("op-amp-leaves-its-balance", "real op-amp", "Three real op-amps with positive feedback begin at or near the balance of 0 V. The first one rests there exactly and is pushed down, the second one already moves up, the third one is too far away to be pushed.")
def leaves(c):
    rails, speed, slew, gain, inside, across = (11, -9), 15000, 800000, 100000, 60, 1e6
    upper, lower = 30000, 10000
    c.part("gnd1", "ground")
    volts = {1: 0, 2: -0.0001, 3: 0.002}
    for k, volt in volts.items():
        c.part(f"v{k}", "rail", voltage=volt)
        c.part(f"u{k}", "opAmp", positiveRail=rails[0], negativeRail=rails[1], gainBandwidth=speed, slewRate=slew, openLoopGain=gain, inputResistance=across, outputResistance=inside)
        c.part(f"ra{k}", "resistor", resistance=upper)
        c.part(f"rb{k}", "resistor", resistance=lower)
        c.wire(f"v{k}.out u{k}.inMinus", f"u{k}.out ra{k}.a", f"ra{k}.b rb{k}.a u{k}.inPlus", f"rb{k}.b gnd1.point")
    changes = [(0, 0), (0.002, -3.5), (0.003, 0), (0.004, 4.1), (0.005, 0)]
    for at, volt in changes[1:]:
        c.edit(at, "v1", "voltage", volt)
    w = 2 * math.pi * speed

    def network(y, volt):
        """Difference of the inputs and voltage at the output, for an inner voltage y."""
        m = [
            [1 / SUPPLY + 1 / across, -1 / across, 0],
            [-1 / across, 1 / across + 1 / upper + 1 / lower, -1 / upper],
            [0, -1 / upper, 1 / upper + 1 / inside],
        ]
        minus, plus, out = np.linalg.solve(m, [volt / SUPPLY, 0, y / inside])
        return plus - minus, out

    share, load = network(1, 0)
    rate = w * (share - 1 / gain)
    assert rate * (11 + 4 * 4.2) < slew  # so the slew rate plays no part

    def amp(start, steps, t):
        """An exponential away from the balance, until a rail stops it."""
        y = start
        for (at, volt), (end, _) in zip(steps, [*steps[1:], (1, 0)]):
            if at > t:
                break
            rest = -w * network(0, volt)[0] / rate
            y = min(max(rest + (y - rest) * math.exp(min(rate * (min(t, end) - at), 100)), rails[1]), rails[0])
        return y

    def balance(volt):
        return -w * network(0, volt)[0] / rate

    assert balance(0) == 0 and -0.0005 < balance(volts[2]) < 0 and balance(volts[3]) > 0.005
    t = np.array([0.1, 0.2, 0.25, 0.3, 0.33, 0.36, 0.5, 1, 1.9, 2.05, 2.1, 2.15, 2.4, 2.9, 3.5, 4.05, 4.1, 4.15, 4.4, 5.5]) * 1e-3
    first = np.array([amp(-0.001, changes, x) for x in t])
    c.changing("u1.outputVoltage", t, load * first, load * 11)
    c.steady("u2.outputVoltage", [0.001, 0.0035, 0.0055], [load * 11] * 3)
    near = np.array([0.1, 0.15, 0.2, 0.22, 0.24, 0.26, 0.5, 1, 3.5]) * 1e-3
    third = np.array([amp(0, [(0, volts[3])], x) for x in near])
    c.changing("u3.outputVoltage", near, load * third, load * 9)
    c.source("exact", f"dy/dt = {rate:.0f}/s x (y - balance) until y reaches a rail. The balances lie at 0, {balance(volts[2]) * 1e3:.3f} and {balance(volts[3]) * 1e3:.3f} mV. The first op-amp rests exactly there, so it begins 1 mV lower. The second one is less than 0.5 mV above its balance and moves up. Only its end at the positive rail is checked. The third one starts at 0 V without a push. A quarter of the output returns to the plus input, so the first op-amp changes over only beyond 2.75 V and -2.25 V. Repeated with ngspice, which starts at -1, 1 and 0 mV.")
    points = "0 0 " + " ".join(f"{at} {old} {at + 1e-9} {new}" for (_, old), (at, new) in zip(changes, changes[1:]))
    net = "\n".join(
        f"v{k} e{k} 0 {f'pwl({points})' if k == 1 else volts[k]}\nrs{k} e{k} m{k} {SUPPLY}\nra{k} o{k} p{k} {upper}\nrb{k} p{k} 0 {lower}\n"
        + amp_spice(k, f"p{k}", f"m{k}", f"o{k}", w, gain, slew, rails, inside, across, start)
        for k, start in ((1, -0.001), (2, 0.001), (3, 0))
    )
    c.confirm_run(net, 0.0055, 1e-6, {f"u{k}.outputVoltage": lambda d, k=k: d[f"v(o{k})"] for k in (1, 2, 3)}, options=AMP)


@circuit("op-amp-oscillator-real", "real op-amp", "A relaxation oscillator with a real op-amp, switched on without any voltage. It leaves the balance of 0 V downwards, and its slew rate stretches every half period.")
def real_oscillator(c):
    rails, speed, slew, gain, inside, across = (13, -8), 800000, 400000, 200000, 90, 1.5e6
    ohms, farads, upper, lower = 22000, 4.7e-9, 27000, 15000
    c.part("u1", "opAmp", positiveRail=rails[0], negativeRail=rails[1], gainBandwidth=speed, slewRate=slew, inputResistance=across, outputResistance=inside)
    c.part("r1", "resistor", resistance=ohms)
    c.part("c1", "capacitor", capacitance=farads)
    c.part("r2", "resistor", resistance=upper)
    c.part("r3", "resistor", resistance=lower)
    c.part("gnd1", "ground")
    c.wire("u1.out r1.a r2.a", "r1.b c1.a u1.inMinus", "r2.b r3.a u1.inPlus", "c1.b r3.b gnd1.point")
    w = 2 * math.pi * speed

    # Plus input and output from the inner voltage y and the voltage v of the capacitor.
    m = np.array([[1 / across + 1 / upper + 1 / lower, -1 / upper], [-1 / upper, 1 / upper + 1 / ohms + 1 / inside]])
    nodes = np.linalg.solve(m, [[0, 1 / across], [1 / inside, 1 / ohms]])
    pull = w * (nodes[0] - [0, 1]) - [w / gain, 0]
    charge = np.array([(nodes[1] - [0, 1]) / ohms + (nodes[0] - [0, 1]) / across]) / farads
    assert pull[0] > 0  # positive feedback while the capacitor keeps its charge

    def between(mode, start, state, stop):
        """One stretch in which the op-amp is free, moves at its full speed, or rests at a rail."""
        way, kind = (mode if mode else (0, "free"))

        def speeds(t, x):
            own = pull @ x if kind == "free" else way * slew if kind == "slew" else 0
            return [own, (charge @ x)[0]]

        def full(t, x):  # from free to full speed
            return abs(pull @ x) - slew

        def rail(t, x):
            return (x[0] - rails[0]) * (x[0] - rails[1])

        def back(t, x):  # from full speed or a rail to free
            return way * (pull @ x) - (slew if kind == "slew" else 0)

        full.terminal = rail.terminal = back.terminal = True
        full.direction, rail.direction, back.direction = 1, 1, -1
        events = [full, rail] if kind == "free" else [rail, back] if kind == "slew" else [back]
        done = solve_ivp(speeds, (start, stop), state, method="DOP853", rtol=1e-11, atol=1e-13, events=events, dense_output=True, max_step=2e-5)
        after = None
        if done.status == 1:
            which = events[[len(e) > 0 for e in done.t_events].index(True)]
            x = done.y[:, -1]
            if which is full:
                after = (math.copysign(1, pull @ x), "slew")
            elif which is rail:
                after = (1 if x[0] > 0 else -1, "rail")
        return done, after

    stop = 0.00125
    t, state, mode, pieces = 0.0, np.array([-0.001, 0.0]), None, []
    while t < stop:
        own = mode
        done, mode = between(mode, t, state, stop)
        pieces.append((t, done.t[-1], done.sol, own))
        t, state = done.t[-1], done.y[:, -1].copy()
        if mode and mode[1] == "rail":
            state[0] = rails[0] if mode[0] > 0 else rails[1]
    leaving = [p[1] for p in pieces if p[3] and p[3][1] == "rail" and p[1] < stop]

    def at(times):
        return np.array([[p for p in pieces if p[0] <= x][-1][2](x) for x in times]).T

    t = np.array([15, 40, 75, 100, 135, 175, 205, 250, 280, 320, 372, 420, 490, 560, 609, 660, 727, 845, 964, 1082, 1200]) * 1e-6
    rest = np.array([40, 85, 135, 186, 250, 372, 490, 609, 727, 845, 964, 1082, 1200]) * 1e-6
    leaving = [p[1] for p in pieces if p[3] and p[3][1] == "rail" and p[1] < stop]
    assert min(abs(x - f) for x in rest for f in leaving) > 1.8e-5
    many = at(np.unique(np.concatenate([np.linspace(0, stop, 5001), t, rest, [p[0] for p in pieces]])))
    c.changing("c1.voltage", t, at(t)[1], np.abs(many[1]).max())
    c.changing("u1.outputVoltage", rest, nodes[1] @ at(rest), np.abs(nodes[1] @ many).max())
    c.source("numeric", f"Two linear equations for the inner voltage y and the capacitor, with dy/dt limited to 0.4 V/us and y to 13 V and -8 V, solved with a Runge-Kutta method of eighth order. While the capacitor keeps its charge, the feedback is positive, so y = 0 is no rest: it begins at -1 mV. The output leaves a rail after {', '.join(f'{x * 1e6:.1f}' for x in leaving)} us and needs about 53 us to the other one. Repeated with ngspice.")
    net = f"r1 o m {ohms}\nc1 m 0 {farads} ic=0\nr2 o p {upper}\nr3 p 0 {lower}\n" + amp_spice("u", "p", "m", "o", w, gain, slew, rails, inside, across, -0.001)
    c.confirm_run(net, stop, 5e-8, {"c1.voltage": lambda d: d["v(m)"], "u1.outputVoltage": lambda d: d["v(o)"]}, options=AMP)


@circuit("op-amp-stays-in-balance", "real op-amp", "A slow op-amp with negative feedback rests at 0 V and must not be disturbed. A second one has both kinds of feedback: it rests as long as the negative feedback is the stronger one.")
def stays(c):
    speed, gain, inside, across = 1000, 200000, 75, 2e6
    c.part("gnd1", "ground")
    c.part("v1", "rail", voltage=0)
    c.part("u1", "opAmp", gainBandwidth=speed)
    c.part("r1", "resistor", resistance=10000)
    c.part("r2", "resistor", resistance=47000)
    c.wire("v1.out r1.a", "r1.b r2.a u1.inMinus", "u1.out r2.b", "u1.inPlus gnd1.point")
    c.part("u2", "opAmp", gainBandwidth=speed)
    for name, ohms in (("r3", 20000), ("r4", 10000), ("r5", 30000), ("r6", 10000)):
        c.part(name, "resistor", resistance=ohms)
    # Minus input: 1/3 of the output. Plus input: 1/4 at first, then 0.4.
    c.wire("u2.out r3.a r5.a", "r3.b r4.a u2.inMinus", "r5.b r6.a u2.inPlus", "r4.b r6.b gnd1.point")
    c.edit(0.002, "v1", "voltage", 0.02)
    c.edit(0.002, "r6", "resistance", 20000)
    c.edit(0.03, "r6", "resistance", 10000)
    w = 2 * math.pi * speed

    m = [
        [1 / 10000.01 + 1 / 47000 + 1 / across, -1 / 47000],
        [-1 / 47000, 1 / 47000 + 1 / inside],
    ]
    (minus_y, minus_v), (load, direct) = np.linalg.solve(m, [[0, 1 / 10000.01], [1 / inside, 0]])
    rate = w * (minus_y + 1 / gain)
    goal = -w * minus_v * 0.02 / rate
    early = np.array([20, 100, 300, 800, 1900]) * 1e-6
    c.steady("u1.outputVoltage", early, [0] * 5, scale=0.1)
    c.steady("u2.outputVoltage", early, [0] * 5, scale=0.1)
    t = 0.002 + np.array([0.02, 0.2, 0.5, 1, 1.7, 2.5, 4, 7, 25]) * 1e-3
    inner = goal * (1 - np.exp(-rate * (t - 0.002)))
    out = load * inner + direct * 0.02
    c.changing("u1.outputVoltage", t, out, abs(out[-1]))

    def both(r6):
        """Growth rate of the second op-amp and its output for y = 1 V."""
        a = [
            [1 / 20000 + 1 / 10000 + 1 / across, -1 / across, -1 / 20000],
            [-1 / across, 1 / 30000 + 1 / r6 + 1 / across, -1 / 30000],
            [-1 / 20000, -1 / 30000, 1 / 20000 + 1 / 30000 + 1 / inside],
        ]
        minus, plus, output = np.linalg.solve(a, [0, 0, 1 / inside])
        return w * (plus - minus - 1 / gain), output

    (calm, share_1), (wild, share_2) = both(10000), both(20000)
    assert calm < 0 < wild
    t2 = np.array([4, 10, 16, 19, 20, 21, 22, 29]) * 1e-3
    y = -np.minimum(0.001 * np.exp(wild * (t2 - 0.002)), 15)
    t3 = np.array([31, 33, 36, 40, 45, 60]) * 1e-3
    c.changing("u2.outputVoltage", [*t2, *t3], [*(share_2 * y), *(-15 * share_1 * np.exp(calm * (t3 - 0.03)))], 15 * share_2)
    c.source("exact", f"The voltage inside the first op-amp returns to its balance at {rate:.0f}/s, so it stays at exactly 0 V until its input gets 20 mV. A push of 1 mV would last for a millisecond and be ten times the tolerance. The second op-amp gets back 1/3 of its output at the minus input and 1/4 at the plus input: {calm:.0f}/s, a rest. With 20 kilohm at r6 it is 0.4 at the plus input: {wild:.0f}/s. Now it must leave the balance, and as it rests exactly there, it begins at -1 mV and grows to the negative rail. With the old resistor it returns to 0 V. Repeated with ngspice, which gets the push from a short pulse of current.")
    net = (
        f"v1 e 0 pwl(0 0 2m 0 2.000001m 0.02)\nr1 e m 10000.01\nr2 m o 47k\n{amp_spice('u', '0', 'm', 'o', w, gain, 5e5, (15, -15), inside, across, 0)}\n"
        f"r3 q n 20k\nr4 n 0 10k\nr5 q p 30k\nb6 p 0 i=v(p)*v(g)\nvg g 0 pwl(0 1e-4 2m 1e-4 2.0001m 5e-5 30m 5e-5 30.0001m 1e-4)\n{amp_spice('w', 'p', 'n', 'q', w, gain, 5e5, (15, -15), inside, across, 0)}"
        "\nik 0 yw pwl(0 0 2m 0 2.0005m -2000 2.001m 0)"
    )
    c.confirm_run(net, 0.06, 5e-6, {"u1.outputVoltage": lambda d: d["v(o)"], "u2.outputVoltage": lambda d: d["v(q)"]}, options=AMP)


@circuit("op-amp-oscillator-from-rest", "op-amp with positive feedback", "A relaxation oscillator with an ideal op-amp and uneven rails, switched on without any voltage. Its output begins at the negative rail.")
def from_rest(c):
    high, low, ohms, farads = 9, -6, 68000, 3.3e-7
    c.part("u1", "opAmpIdeal", positiveRail=high, negativeRail=low)
    c.part("r1", "resistor", resistance=ohms)
    c.part("c1", "capacitor", capacitance=farads)
    c.part("r2", "resistor", resistance=33000)
    c.part("r3", "resistor", resistance=12000)
    c.part("gnd1", "ground")
    c.wire("u1.out r1.a r2.a", "r1.b c1.a u1.inMinus", "r2.b r3.a u1.inPlus", "c1.b r3.b gnd1.point")
    tau, share = ohms * farads, 12 / 45
    # Between two flips the voltage runs from the threshold behind it towards the rail in force.
    pieces, start, volts, goal = [], 0.0, 0.0, low
    while start < 0.09:
        end = start + tau * math.log((volts - goal) / (share * goal - goal))
        pieces.append((start, end, volts, goal))
        start, volts, goal = end, share * goal, high if goal == low else low
    t = np.array([0, 1, 3, 5.5, 8.5, 12, 14.5, 17, 20, 23, 26, 29, 33, 37, 41, 44, 48, 52, 56, 60, 65, 70]) * 1e-3
    held, out = [], []
    for x in t:
        begin, _, v, to = [p for p in pieces if p[0] <= x][-1]
        held.append(to + (v - to) * math.exp(-(x - begin) / tau))
        out.append(to)
    flips = [p[1] for p in pieces if p[1] < 0.09]
    assert min(abs(x - f) for x in t for f in flips) > 4e-4, flips
    c.changing("c1.voltage", t, held, share * high)
    c.steady("u1.outputVoltage", t, out)
    c.source("exact", f"Exponentials with RC = {tau * 1e3:.2f} ms towards -6 V or 9 V. At the start 0 V is the unstable state, and the output counts as being at the negative rail, so it stays there. It changes when the capacitor reaches 12/45 of the rail in force, -1.6 V or 2.4 V: after {', '.join(f'{x * 1e3:.2f}' for x in flips if x < t[-1])} ms. Repeated with ngspice and a switch with hysteresis.")
    c.confirm_run(
        f"c1 m 0 {farads} ic=0\nr1 o m {ohms}\nv1 h 0 {high}\nr2 h o 1\ns1 o l m 0 cmp on\nv2 l 0 {low}\n.model cmp sw(vt={share * (high + low) / 2} vh={share * (high - low) / 2} ron=1u roff=1e12)",
        t[-1],
        2e-6,
        {"c1.voltage": lambda d: d["v(m)"], "u1.outputVoltage": lambda d: d["v(o)"]},
        options=FLOATING,
    )


@circuit("op-amp-chooses-a-rail", "op-amp with positive feedback", "The feedback of three ideal op-amps moves to the wrong input. Each output goes to the rail on its side of the unstable state, not on its side of 0 V.")
def chooses(c):
    high, low = 12, -10
    # Signal, foot of the other divider, and the resistors: at the signal, at the foot, for the feedback.
    amps = {1: (1.3, 1.5, 15000, 12000, 33000), 2: (-1.25, -1.5, 15000, 12000, 33000), 3: (1.9, 1.3, 22000, 18000, 39000)}
    before, unstable, ends, nets = {}, {}, {}, []
    for k, (signal, foot, r_signal, r_foot, r_back) in amps.items():
        c.part(f"va{k}", "rail", voltage=signal)
        c.part(f"vb{k}", "rail", voltage=foot)
        c.part(f"ra{k}", "resistor", resistance=r_signal)
        c.part(f"rb{k}", "resistor", resistance=r_foot)
        c.part(f"rc{k}", "resistor", resistance=r_back)
        c.part(f"u{k}", "opAmpIdeal", positiveRail=high, negativeRail=low)
        c.part(f"sw{k}", "switchSpdt")
        c.wire(f"va{k}.out ra{k}.a", f"vb{k}.out rb{k}.a", f"ra{k}.b u{k}.inPlus sw{k}.b", f"rb{k}.b u{k}.inMinus sw{k}.a")
        c.wire(f"u{k}.out rc{k}.a", f"rc{k}.b sw{k}.common")
        c.edit(0.01, f"sw{k}", "position", "b")
        c.edit(0.02, f"sw{k}", "position", "a")
        # Feedback at the minus input: no current in ra. At the plus input: none in rb.
        back = r_back + CONTACT
        before[k] = signal + (signal - foot) * back / (r_foot + SUPPLY)
        unstable[k] = foot + (foot - signal) * back / (r_signal + SUPPLY)
        ends[k] = high if before[k] > unstable[k] else low
        nets.append(
            f"va{k} ea{k} 0 {signal}\nvb{k} eb{k} 0 {foot}\nra{k} ea{k} p{k} {r_signal + SUPPLY}\nrb{k} eb{k} m{k} {r_foot + SUPPLY}\nrc{k} o{k} s{k} {r_back}\n"
            f"sa{k} s{k} m{k} way 0 a\nsb{k} s{k} p{k} way 0 b\nbo{k} 0 y{k} i=1e5*(v(p{k})-v(m{k}))-0.1*v(y{k})-1e9*max(v(y{k})-{high},0)+1e9*max({low}-v(y{k}),0)\n"
            f"cy{k} y{k} 0 1 ic={before[k]}\nbz{k} o{k} 0 v=v(y{k})"
        )
    assert 0 < before[1] < unstable[1] and unstable[2] < before[2] < 0 and 0 < unstable[3] < before[3]
    t = [0.005, 0.015, 0.025]
    for k in amps:
        c.steady(f"u{k}.outputVoltage", t, [before[k], ends[k], before[k]])
        signal, foot, r_signal, _, r_back = amps[k]
        c.steady(f"u{k}.inputDifference", [0.015], [signal + (ends[k] - signal) * r_signal / (r_signal + r_back) - foot])
    listed_volts = ", ".join(f"{before[k]:.3f} V, where {unstable[k]:.3f} V is unstable" for k in amps)
    c.source("exact", f"With the feedback at the minus input, the output rests where both inputs are equal. With the feedback at the plus input, this is so at another voltage, and that state is unstable. The outputs were at {listed_volts}. So the first one goes down to -10 V, although it was positive, the second one up to 12 V, although it was negative, and the third one up to 12 V. Repeated with ngspice, where the outputs move at a finite speed.")
    models = f"vw way 0 pwl(0 0 10m 0 10.001m 1 20m 1 20.001m 0)\n.model b sw(vt=0.5 vh=0.1 ron={CONTACT} roff=1e13)\n.model a sw(vt=0.5 vh=0.1 ron=1e13 roff={CONTACT})"
    c.confirm_run("\n".join([*nets, models]), t[-1], 1e-5, {f"u{k}.outputVoltage": lambda d, k=k: d[f"v(o{k})"] for k in amps}, options=ROUGH)
