"""What a change does to a running circuit: windings without a path, broken parts, chips without supply, and edits."""

import math

import numpy as np
from scipy.integrate import solve_ivp
from scipy.linalg import expm

from common import CONTACT, FLOATING, SUPPLY, VT, circuit
from diodes import drop, saturation, through
from gaps_breaking import breaks, confirm_ends
from logic import TICK

STEP = 0.01
LOOSE = ".options reltol=1e-6 abstol=1e-10 vntol=1e-7 chgtol=1e-15 gmin=1e-13 numdgt=12 method=gear"


def middles(count):
    return np.array([(k + 0.5) * STEP for k in range(count)])


def pwl(steps, rise=1e-6):
    """A staircase for ngspice: pairs of a moment and the value from then on."""
    points = [f"0 {steps[0][1]}"]
    for (_, old), (at, new) in zip(steps, steps[1:]):
        points.append(f"{at:.9g} {old} {at + rise:.9g} {new}")
    return f"pwl({' '.join(points)})"


class Windings:
    """A transformer with a constant voltage and a series resistance at each winding. None means open."""

    def __init__(self, henry, ratio, coupling, ohms):
        self.first, self.second = henry, ratio**2 * henry
        self.mutual = coupling * math.sqrt(self.first * self.second)
        self.own = np.array([ohms, ratio**2 * ohms])

    def pieces(self, changes, currents=(0.0, 0.0)):
        """`changes`: moments, voltages and outer resistances. Returns a function of time."""
        store = np.array([[self.first, self.mutual], [self.mutual, self.second]])
        parts, now = [], np.array(currents, dtype=float)
        for k, (at, volts, outside) in enumerate(changes):
            closed = [w for w in (0, 1) if outside[w] is not None]
            if k:
                now = parts[-1](at)
                # The flux through each winding that keeps its path stays the same.
                flux, now = store @ now, np.zeros(2)
                if closed:
                    now[closed] = np.linalg.solve(store[np.ix_(closed, closed)], flux[closed])
            move, push = np.zeros((2, 2)), np.zeros(2)
            if closed:
                inverse = np.linalg.inv(store[np.ix_(closed, closed)])
                loss = np.diag([self.own[w] + outside[w] for w in closed])
                move[np.ix_(closed, closed)] = -inverse @ loss
                push[closed] = inverse @ np.array(volts)[closed]
            whole = np.zeros((3, 3))
            whole[:2, :2], whole[:2, 2] = move, push

            def part(t, at=at, now=now, whole=whole):
                return (expm(whole * (t - at)) @ [*now, 1])[:2]

            part.speed = lambda t, part=part, whole=whole: whole[:2] @ [*part(t), 1]
            parts.append(part)
        return parts

    def at(self, changes, times):
        """Currents and voltages of both windings."""
        parts, rows = self.pieces(changes), []
        for t in times:
            part = parts[[change[0] <= t for change in changes].count(True) - 1]
            i, di = part(t), part.speed(t)
            volts = self.own * i + [self.first * di[0] + self.mutual * di[1], self.second * di[1] + self.mutual * di[0]]
            rows.append([*i, *volts])
        return np.array(rows).T


def confirm_windings(c, model, coupling, changes, stop, quantities):
    """In ngspice an open contact has 10 megohm, which stops the current within a fraction of a microsecond."""
    net = f"l1 a1 b1 {model.first} ic=0\nl2 a2 b2 {model.second} ic=0\nk1 l1 l2 {coupling}\n.model contact sw(vt=0.5 vh=0.1 ron=1u roff=1e7)"
    for w in (0, 1):
        ohms = next(change[2][w] for change in changes if change[2][w] is not None)
        steps = [(change[0], 0 if change[2][w] is None else 1) for change in changes]
        net += f"\nve{w} e{w} 0 {pwl([(change[0], change[1][w]) for change in changes], 1e-7)}\nrx{w} e{w} x{w} {ohms}\nvg{w} g{w} 0 {pwl(steps, 1e-7)}\ns{w} x{w} t{w} g{w} 0 contact\nrw{w} t{w} a{w + 1} {model.own[w]}\nvb{w} b{w + 1} 0 0"
    reads = {
        "t1.primaryCurrent": lambda d: d["i(vb0)"],
        "t1.secondaryCurrent": lambda d: d["i(vb1)"],
        "t1.primaryVoltage": lambda d: d["v(t0)"],
        "t1.secondaryVoltage": lambda d: d["v(t1)"],
    }
    c.confirm_run(net, stop, 2e-5, {q: reads[q] for q in quantities}, options=LOOSE)


@circuit("transformer-loses-primary-path", "transformer", "A switch opens the primary winding of a transformer. The secondary current rises at once, so that the flux stays. Later both windings are opened together, and the energy is lost.")
def primary_path(c):
    ratio, coupling = 0.375, 0.94
    c.part("s1", "dcSupply", voltage=9, internalResistance=0)
    c.part("sw1", "switch", closed=True)
    c.part("sw2", "switchDpst", closed=True)
    c.part("r1", "resistor", resistance=8.2)
    c.part("t1", "transformer", primaryTurns=400, secondaryTurns=150, primaryInductance=0.6, coupling=coupling, primaryResistance=3.2)
    c.part("r2", "resistor", resistance=2.7)
    c.wire("s1.plus sw1.a", "sw1.b sw2.a1", "sw2.b1 r1.a", "r1.b t1.primaryA", "t1.primaryB s1.minus")
    c.wire("t1.secondaryA sw2.a2", "sw2.b2 r2.a", "r2.b t1.secondaryB")
    c.edit(0.04, "sw1", "closed", False)
    c.edit(0.07, "sw1", "closed", True)
    c.edit(0.11, "sw2", "closed", False)
    c.edit(0.12, "sw2", "closed", True)
    first, second = 8.2 + 2 * CONTACT, 2.7 + CONTACT
    model = Windings(0.6, ratio, coupling, 3.2)
    changes = [(0, (9, 0), (first, second)), (0.04, (9, 0), (None, second)), (0.07, (9, 0), (first, second)), (0.11, (9, 0), (None, None)), (0.12, (9, 0), (first, second))]
    parts = model.pieces(changes)
    old, new = parts[0](0.04), parts[1](0.04)
    assert abs(new[1] - old[1] - coupling * old[0] / ratio) < 1e-12 and new[0] == 0
    t = np.array([0, 2, 6, 15, 30, 39, 41, 44, 50, 60, 69, 71, 75, 85, 100, 109, 111, 118, 121, 125, 135, 150]) * 1e-3
    i1, i2, v1, v2 = model.at(changes, t)
    fine = np.unique(np.concatenate([t, np.linspace(0, 0.15, 601), [change[0] for change in changes]]))
    many = model.at(changes, fine)
    peaks = np.abs(many).max(axis=1)
    c.changing("t1.primaryCurrent", t, i1, peaks[0])
    c.changing("t1.secondaryCurrent", t, i2, peaks[1])
    c.changing("t1.primaryVoltage", t[1:], v1[1:], peaks[2])
    c.changing("t1.secondaryVoltage", t, v2, peaks[3])
    c.changing("t1.power", t, i1 * v1 + i2 * v2, np.abs(many[0] * many[2] + many[1] * many[3]).max())
    c.source("exact", f"Two linear equations, solved with the matrix exponential. After 40 ms the primary current of {old[0]:.4f} A stops, and the secondary current jumps by 0.94 x I_1 / 0.375 from {old[1]:.4f} A to {new[1]:.4f} A. So the flux through the secondary winding stays. The open primary winding shows M dI_2/dt. After 110 ms both currents stop, and nothing is left. Repeated with ngspice.")
    confirm_windings(c, model, coupling, changes, 0.15, ["t1.primaryCurrent", "t1.secondaryCurrent", "t1.secondaryVoltage"])


@circuit("transformer-loses-secondary-path", "transformer", "A switch opens the secondary winding of a transformer. The primary current changes at once, so that the flux stays.")
def secondary_path(c):
    ratio, coupling = 1.75, 0.9
    c.part("s1", "dcSupply", voltage=7.5, internalResistance=0)
    c.part("r1", "resistor", resistance=5.6)
    c.part("t1", "transformer", primaryTurns=240, secondaryTurns=420, primaryInductance=0.25, coupling=coupling, primaryResistance=1.4)
    c.part("sw1", "switch", closed=True)
    c.part("r2", "resistor", resistance=22)
    c.wire("s1.plus r1.a", "r1.b t1.primaryA", "t1.primaryB s1.minus", "t1.secondaryA sw1.a", "sw1.b r2.a", "r2.b t1.secondaryB")
    c.edit(0.012, "sw1", "closed", False)
    c.edit(0.03, "sw1", "closed", True)
    c.edit(0.05, "s1", "voltage", 0)
    c.edit(0.065, "sw1", "closed", False)
    model = Windings(0.25, ratio, coupling, 1.4)
    second = 22 + CONTACT
    changes = [(0, (7.5, 0), (5.6, second)), (0.012, (7.5, 0), (5.6, None)), (0.03, (7.5, 0), (5.6, second)), (0.05, (0, 0), (5.6, second)), (0.065, (0, 0), (5.6, None))]
    parts = model.pieces(changes)
    jumps = [(parts[k](changes[k + 1][0]), parts[k + 1](changes[k + 1][0])) for k in (0, 3)]
    for old, new in jumps:
        assert abs(new[0] - old[0] - coupling * ratio * old[1]) < 1e-12 and new[1] == 0
    t = np.array([0, 1, 3, 7, 11.5, 12.5, 15, 20, 29, 31, 36, 45, 49, 51, 54, 60, 64, 66, 70, 80, 95]) * 1e-3
    i1, i2, v1, v2 = model.at(changes, t)
    fine = np.unique(np.concatenate([t, np.linspace(0, 0.095, 381), [change[0] for change in changes]]))
    peaks = np.abs(model.at(changes, fine)).max(axis=1)
    c.changing("t1.primaryCurrent", t, i1, peaks[0])
    c.changing("t1.secondaryCurrent", t, i2, peaks[1])
    c.changing("t1.primaryVoltage", t, v1, peaks[2])
    c.changing("t1.secondaryVoltage", t, v2, peaks[3])
    steps = " and ".join(f"from {old[0]:.4f} A to {new[0]:.4f} A as I_2 = {old[1]:.4f} A stops" for old, new in jumps)
    c.source("exact", f"Two linear equations, solved with the matrix exponential. The flux L_1 I_1 + M I_2 through the primary winding stays when the secondary current stops, so I_1 jumps by 0.9 x 1.75 x I_2: {steps}. The open secondary winding shows M dI_1/dt. When it is closed again, its current starts at 0. Repeated with ngspice.")
    confirm_windings(c, model, coupling, changes, 0.095, ["t1.primaryCurrent", "t1.secondaryCurrent", "t1.primaryVoltage", "t1.secondaryVoltage"])


@circuit("flyback-converter", "transformer", "A switch interrupts the primary current of a transformer again and again. Each time the secondary takes over and charges a capacitor through a diode, to more than the supply.")
def flyback(c):
    henry, ratio, coupling, ohms, farads, load = 0.01, 2.0, 0.97, 1.2, 2.2e-5, 1500
    c.part("b1", "battery", internalResistance=0)
    c.part("sw1", "switch", closed=True)
    c.part("t1", "transformer", primaryTurns=60, secondaryTurns=120, primaryInductance=henry, coupling=coupling, primaryResistance=ohms)
    c.part("d1", "diode", maxReverseVoltage=200)
    c.part("c1", "capacitor", capacitance=farads)
    c.part("r1", "resistor", resistance=load)
    c.part("gnd1", "ground")
    c.wire("b1.plus sw1.a", "sw1.b t1.primaryA", "t1.primaryB b1.minus")
    c.wire("t1.secondaryB d1.anode", "d1.cathode c1.a r1.a", "t1.secondaryA c1.b r1.b gnd1.point")
    cycles = [(0.0, 0.0015), (0.006, 0.0072), (0.012, 0.0138)]
    for k, (on, off) in enumerate(cycles):
        if k:
            c.edit(on, "sw1", "closed", True)
        c.edit(off, "sw1", "closed", False)
    dark = 0.01 / math.expm1(0.7 / VT)
    second, own = ratio**2 * henry, ratio**2 * ohms
    mutual = coupling * ratio * henry
    tau, top = henry / (ohms + CONTACT), 6 / (ohms + CONTACT)

    def flowing(t, x):
        amps, volts = x
        drop = VT * math.log1p(max(amps, 0) / dark)
        return [(-own * amps - drop - volts) / second, (amps - volts / load) / farads]

    def ends(t, x):
        return x[0] - 1e-9

    ends.terminal = True
    pieces, volts = [], 0.0  # start, kind, function that gives both currents, both voltages of the windings and v_C
    marks = [*[on for on, _ in cycles][1:], 0.018]
    jumps = []
    for (on, off), following in zip(cycles, marks):

        def closed(t, on=on, volts=volts):
            amps = top * (1 - math.exp(-(t - on) / tau))
            speed = top / tau * math.exp(-(t - on) / tau)
            return [amps, 0, 6 - CONTACT * amps, mutual * speed, volts * math.exp(-(t - on) / load / farads)]

        pieces.append((on, closed))
        amps, _, _, _, volts = closed(off)
        jumps.append((amps, coupling * amps / ratio))
        run = solve_ivp(flowing, (off, following), [jumps[-1][1], volts], method="LSODA", rtol=1e-11, atol=1e-13, events=ends, dense_output=True)
        assert run.status == 1, "the secondary current ends before the switch closes again"

        def open_(t, run=run):
            state = run.sol(t)
            speed = flowing(t, state)[0]
            return [0, state[0], mutual * speed, own * state[0] + second * speed, state[1]]

        pieces.append((off, open_))
        end, held = run.t[-1], run.y[1, -1]

        def rest(t, end=end, held=held):
            return [0, 0, 0, 0, held * math.exp(-(t - end) / load / farads)]

        pieces.append((end, rest))
        volts = rest(following)[4]
        assert all(abs(end - x) > 1e-4 for x in marks)
    ended = [p[0] for p in pieces[2::3]]

    def at(times):
        return np.array([[p for p in pieces if p[0] <= t][-1][1](t) for t in times]).T

    t = np.array([0, 0.4, 0.9, 1.4, 1.6, 1.9, 2.3, 2.6, 4, 5.8, 6.3, 6.8, 7.1, 7.3, 7.6, 7.8, 9, 11.5, 12.5, 13.3, 13.7, 13.9, 14.2, 14.5, 16, 18]) * 1e-3
    assert min(abs(x - e) for x in t for e in ended) > 1e-4, ended
    many = at(np.unique(np.concatenate([t, np.linspace(0, 0.018, 7201), [p[0] for p in pieces]])))
    for quantity, row in (("t1.primaryCurrent", 0), ("t1.secondaryCurrent", 1), ("t1.primaryVoltage", 2), ("t1.secondaryVoltage", 3), ("c1.voltage", 4)):
        c.changing(quantity, t, at(t)[row], np.abs(many[row]).max())
    listed = " and ".join(f"{new:.4f} A after {old:.4f} A" for old, new in jumps)
    c.source("numeric", f"While the switch is closed, the diode blocks and the primary current grows exponentially with {tau * 1e3:.2f} ms. When the switch opens, 0.97 x I_1 / 2 flows in the secondary winding at once: {listed}. Then two equations for this current and the capacitor, with the logarithm of the diode, until the current ends after {', '.join(f'{x * 1e3:.2f}' for x in ended)} ms. Repeated with ngspice.")
    steps = [(0, 1), *[(at_, value) for on, off in cycles for at_, value in ((on, 1), (off, 0))][1:]]
    c.confirm_run(
        f"v1 e 0 6\ns1 e t g 0 contact\nvg g 0 {pwl(steps, 1e-7)}\n.model contact sw(vt=0.5 vh=0.1 ron={CONTACT} roff=1e7)\nr1 t a {ohms}\nl1 a 0 {henry} ic=0\n"
        f"va s 0 0\nl2 s b {second} ic=0\nk1 l1 l2 {coupling}\nr2 b d {own}\nd1 d o ideal\nc1 o 0 {farads} ic=0\nrl o 0 {load}\n.model ideal d(is={dark!r} n=1)",
        0.018,
        2e-6,
        {"t1.primaryCurrent": lambda d: (d["v(e)"] - d["v(t)"]) / CONTACT * (d["v(g)"] > 0.5), "t1.secondaryCurrent": lambda d: -d["i(va)"], "c1.voltage": lambda d: d["v(o)"]},
        options=LOOSE,
    )


@circuit("voltage-across-broken-parts", "breaking", "A broken part no longer conducts, but it still shows the voltage between its points. New properties do not repair it, and heat stays when a rating changes.")
def broken_parts(c):
    c.part("s1", "dcSupply", voltage=12, internalResistance=0)
    parts = {"r1": (220, 0.3), "r2": (47, None), "r3": (1000, None), "r4": (2200, None), "r5": (3300, None), "r6": (1000, None), "r7": (150, 0.0011), "r8": (1500, None), "r9": (330, 0.5)}
    for name, (ohms, limit) in parts.items():
        c.part(name, "resistor", resistance=ohms, **({"maxPower": limit} if limit else {}))
    c.part("d1", "led")
    # r1 in series with r2; r7 as a bridge between two dividers; an LED the wrong way round; r9 alone.
    c.wire("s1.plus r1.a r3.a r5.a r8.a r9.a", "s1.minus r2.b r4.b r6.b d1.anode r9.b")
    c.wire("r1.b r2.a", "r3.b r4.a r7.a", "r5.b r6.a r7.b", "r8.b d1.cathode")
    c.edit(0.8, "r9", "maxPower", 0.2)
    c.edit(1.7, "r1", "resistance", 100)
    c.edit(1.7, "r1", "maxPower", 5)
    c.edit(1.7, "d1", "maxReverseVoltage", 50)
    c.edit(1.7, "r9", "maxPower", 5)

    def end(load, heat=0.0):
        return math.log((load - heat) / (load - 1))

    amps = 12 / 267
    left, right = 12 * 2200 / 3200, 12 * 1000 / 4300
    inside = 1000 * 2200 / 3200 + 3300 * 1000 / 4300
    bridge = (left - right) / (inside + 150)
    cool, hot = 144 / 330 / 0.5, 144 / 330 / 0.2
    heat = cool * (1 - math.exp(-0.8))
    assert cool < 1
    ends = {
        "r1": end(amps**2 * 220 / 0.3),
        "r7": end(bridge**2 * 150 / 0.0011),
        "d1": end(12 / 5),
        "r9": 0.8 + end(hot, heat),
    }
    last = {"r1": 220 * amps, "r7": 150 * bridge, "d1": -12, "r9": 12}
    after = {"r1": 12, "r7": left - right, "d1": -12, "r9": 12}
    flow = {"r1": amps, "r7": bridge, "d1": 0, "r9": 12 / 330}
    for name, moment in ends.items():
        t = [0.1, round(0.98 * moment, 4), round(1.02 * moment, 4), 1.6, 1.8]
        c.logic(f"{name}.broken", t, [0, 0, 1, 1, 1])
        c.steady(f"{name}.voltage", t, [last[name]] * 2 + [after[name]] * 3)
        c.steady(f"{name}.current", t, [flow[name]] * 2 + [0] * 3, scale=flow[name] or 0.008)
        c.steady(f"{name}.power", t, [last[name] * flow[name]] * 2 + [0] * 3, scale=last[name] * flow[name] or 0.1)
    c.steady("r2.voltage", [0.1, 1.6, 1.8], [47 * amps, 0, 0], scale=12)
    c.steady("r4.voltage", [0.1, 1.6, 1.8], [left - bridge * 1000 * 2200 / 3200, left, left])
    c.steady("r8.voltage", [0.1, 1.6, 1.8], [0] * 3, scale=12)
    c.source("exact", f"Load x = power or voltage / rating. A part breaks after 1 s x ln(x / (x - 1)): {', '.join(f'{name} after {moment:.4f} s' for name, moment in ends.items())}. The rating of r9 is lowered after 0.8 s. By then its heat is {heat:.4f}, from which it goes on, so it breaks after another ln((x - {heat:.4f}) / (x - 1)) with x = {hot:.3f}. Afterwards r1 has the whole 12 V, r7 the difference of two dividers without a load, {left - right:.4f} V, and the LED keeps its 12 V in reverse. After 1.7 s, better ratings change nothing.")


@circuit("cell-is-charged-beyond-full", "battery", "A full cell cannot take more charge. What it gets beyond that is lost, also when it becomes full on the way. Another charge in the settings is a new, full cell.")
def beyond_full(c):
    c.part("b1", "cell", voltage=1.3, internalResistance=0.4, limitedCharge=True, charge=0.25)
    c.part("r1", "resistor", resistance=3.59)
    c.part("s1", "dcSupply", voltage=2.9)
    c.wire("b1.plus r1.a", "r1.b s1.plus", "s1.minus b1.minus")
    ohms, step = 4, 0.25
    # Volts of the other supply in each quarter of a second. The cell stays above 5% of its charge.
    volts = [2.9, 0, 3.3, 2.1, 0.2, 0.9, 4.1, 0]
    for k, volt in enumerate(volts[1:], 1):
        if volt != volts[k - 1]:
            c.edit(k * step, "s1", "voltage", volt)
    c.edit(7 * step, "b1", "charge", 0.4)
    start, full, capacity = [0.25], [], 0.25
    amps = [(1.3 - volt) / ohms for volt in volts]
    for k, i in enumerate(amps):
        now = 0.4 if k == 7 else start[k]
        if k == 7:
            capacity, start[7] = 0.4, 0.4
        if now < capacity < now - i * step:
            full.append(k * step + (now - capacity) / i)
        start.append(min(capacity, now - i * step))
    assert min(start) > 0.05 * 0.4 and len(full) == 2

    def left(t):
        k = min(int(t / step), 7)
        return min(0.4 if k == 7 else 0.25, start[k] - amps[k] * (t - k * step))

    t = np.array([0.1, 0.2, 0.3, 0.45, 0.52, 0.55, 0.62, 0.7, 0.8, 0.95, 1.05, 1.2, 1.3, 1.45, 1.55, 1.65, 1.74, 1.8, 1.9, 2])
    c.changing("b1.chargeLeft", t, [left(x) for x in t], 0.4)
    c.steady("b1.current", (np.arange(8) + 0.5) * step, amps)
    c.steady("b1.voltage", (np.arange(8) + 0.5) * step, 1.3 - 0.4 * np.array(amps))
    c.source("exact", f"I = (1.3 V - the other voltage) / 4 ohm, and the charge falls by I x time but never rises above that of a full cell: 0.25 C, later 0.4 C. It starts full, so the first 0.25 s bring nothing. It becomes full again after {full[0]:.4f} s and {full[1]:.4f} s, and discharging starts from there. After 1.75 s the cell is replaced by a larger one. It never falls below 5%, so E stays at 1.3 V.")


@circuit("chips-forget-without-supply", "logic supply", "Chips with memory on a hand-wired supply. At 1.2 V they still work, at 0.8 V they lose everything. When the supply returns, they begin empty, and a clock that is high then does not count.")
def forget(c):
    c.settings["wiredLogicSupply"] = True
    c.part("s1", "dcSupply", voltage=5)
    c.part("s2", "dcSupply", voltage=5)
    inputs = ("ck", "da", "se", "hi")
    for name in inputs:
        c.part(name, "logicInput", **({"high": True} if name in ("da", "hi") else {}))
    chips = {
        "ct1": "binaryCounter",
        "ct2": "decadeCounter",
        "sr1": "shiftRegister",
        "ff1": "dFlipFlop",
        "ff2": "jkFlipFlop",
        "ff3": "tFlipFlop",
        "ff4": "dFlipFlop",
        "la1": "srLatch",
    }
    for name, kind in chips.items():
        c.part(name, kind)
    c.wire("s2.plus " + " ".join(f"{name}.vcc" for name in inputs), "s1.plus " + " ".join(f"{name}.vcc" for name in chips))
    c.wire("s1.minus s2.minus " + " ".join(f"{name}.gnd" for name in (*inputs, *chips)))
    c.wire("ck.out ct1.clock ct2.clock sr1.clock ff1.clock ff2.clock ff3.clock ff4.clock", "da.out sr1.data ff1.data")
    c.wire("hi.out ff2.j ff2.k ff3.toggle ff4.set", "se.out la1.set")
    # One row for each millisecond: supply of the chips, clock, data, set input of the latch.
    rows = [(5, 0, 1, 0), (5, 1, 1, 0), (5, 0, 1, 0), (5, 1, 1, 0), (5, 0, 0, 0), (5, 1, 0, 1), (1.2, 1, 0, 0), (1.2, 0, 1, 0), (1.2, 1, 1, 0)]
    rows += [(5, 1, 1, 0), (5, 0, 1, 0), (5, 1, 1, 0), (0.8, 1, 1, 0), (1.2, 1, 1, 0), (5, 1, 1, 0), (5, 0, 1, 0), (5, 1, 1, 1)]
    rows += [(0.6, 1, 1, 0), (0.6, 0, 1, 0), (0.6, 1, 1, 0), (5, 1, 1, 1), (5, 1, 1, 0), (5, 0, 1, 0), (5, 1, 1, 0), (5, 0, 1, 0), (5, 1, 1, 0)]
    for k in range(1, len(rows)):
        for (part, prop), old, new in zip((("s1", "voltage"), ("ck", "high"), ("da", "high"), ("se", "high")), rows[k - 1], rows[k]):
            if old != new:
                c.edit(k * TICK, part, prop, new if prop == "voltage" else bool(new))
    empty = {"count": 0, "value": 0, "d": 0, "jk": 0, "t": 0, "latch": 0}
    now, alive, clock, table = dict(empty), True, 0, []
    for volts, ck, da, se in rows:
        works = volts >= 1.5 or (alive and volts >= 1)
        if not works or not alive:
            now = dict(empty)
        elif ck and not clock:
            now.update(count=now["count"] + 1, value=(2 * now["value"] + da) % 256, d=da, jk=1 - now["jk"], t=1 - now["t"])
        if works and se:
            now["latch"] = 1
        alive, clock = works, ck
        table.append((int(works), dict(now), volts))
    t = [(k + 0.5) * TICK for k in range(len(rows))]
    assert max(row[1]["count"] for row in table) < 9
    for name, key in (("ct1.count", "count"), ("ct2.count", "count"), ("sr1.value", "value"), ("ff1.q", "d"), ("ff2.q", "jk"), ("ff3.q", "t"), ("la1.q", "latch")):
        c.logic(name, t, [row[1][key] for row in table])
    for name, key in (("ff1", "d"), ("ff2", "jk"), ("ff3", "t"), ("la1", "latch")):
        c.logic(f"{name}.notQ", t, [row[0] * (1 - row[1][key]) for row in table])
    c.logic("ff4.q", t, [row[0] for row in table])
    c.logic("ff4.notQ", t, [0] * len(t))
    c.steady("la1.qPotential", t, [row[1]["latch"] * row[2] for row in table], scale=5)
    c.steady("ff4.qPotential", t, [row[0] * row[2] for row in table], scale=5)
    c.source("logic", "State table with one step for each millisecond. A chip stops below 1 V and starts at 1.5 V, so it works at 1.2 V only if it did before. Stopped chips have both outputs of a flip-flop low. After a stop all memory is 0. The clock is high each time the supply returns, which is no rising edge; pulses in between are lost. A set input that is high acts at once when the supply returns.")


@circuit("logic-inputs-from-own-ground", "logic supply", "Two groups of chips, with their ground 3 V above and 4 V below 0 V. The same input voltage is low for one and high for the other, because each chip measures from its own ground.")
def own_ground(c):
    c.settings["wiredLogicSupply"] = True
    c.part("gnd1", "ground")
    c.part("v1", "rail", voltage=0.5)
    grounds = {1: (3, 8.6), 2: (-4, 2.4)}
    for k, (low, high) in grounds.items():
        c.part(f"vl{k}", "rail", voltage=low)
        c.part(f"vh{k}", "rail", voltage=high)
        c.part(f"n{k}", "not")
        c.part(f"a{k}", "and")
        c.part(f"st{k}", "schmittInverter")
        c.part(f"li{k}", "logicIndicator")
        c.part(f"r{k}", "resistor", resistance=1000)
        chips = (f"n{k}", f"a{k}", f"st{k}", f"li{k}")
        c.wire(f"vh{k}.out " + " ".join(f"{name}.vcc" for name in chips), f"vl{k}.out " + " ".join(f"{name}.gnd" for name in chips))
        c.wire(f"v1.out n{k}.in1 a{k}.in1 a{k}.in2 st{k}.in1 li{k}.in1", f"a{k}.out r{k}.a", f"r{k}.b gnd1.point")
    volts = [0.5, 3.4, 5.6, 6, 7, 5.5, 5, 2, -0.5, -1, -2, -1.2, -0.6, 0.2]
    for k, volt in enumerate(volts[1:], 1):
        c.edit(k * TICK, "v1", "voltage", volt)
    t = [(k + 0.5) * TICK for k in range(len(volts))]
    for k, (low, high) in grounds.items():
        middle, tall, state, up, trigger = (low + high) / 2, high - low, 0, [], []
        for volt in volts:
            assert min(abs(volt - low - share * tall) for share in (0.4, 0.5, 0.6)) > 0.05
            up.append(int(volt > middle))
            state = 1 if volt > low + 0.6 * tall else 0 if volt < low + 0.4 * tall else state
            trigger.append(1 - state)
        up = np.array(up)
        c.logic(f"n{k}.out", t, 1 - up)
        c.logic(f"a{k}.out", t, up)
        c.logic(f"st{k}.out", t, trigger)
        c.logic(f"li{k}.lit", t, up)
        # The rails have 0.01 ohm, the output 50 ohm, the load 1 kilohm. Inside, 1 megohm joins the supply points.
        c.steady(f"r{k}.voltage", t, np.where(up, high, low) * 1000 / (1050 + SUPPLY))
        c.steady(f"n{k}.outPotential", t, np.where(up, low, high))
    c.source("exact", "High is above (vcc + gnd) / 2: 5.8 V for the first group and -0.8 V for the second one, seen from 0 V. The Schmitt triggers change at 6.36 V and 5.24 V, and at -0.16 V and -1.44 V. An output is at vcc or gnd of its chip behind 50 ohm, so r1 and r2 get 1000/1050 of these.")


@circuit("gates-hold-each-other", "logic start", "Two NOR gates and two NAND gates in a ring have two possible states. At the start the gate that comes first in the file becomes high. Nothing that rises then counts as a clock edge.")
def hold(c):
    for name in ("ir", "is", "il"):
        c.part(name, "logicInput")
    for name in ("ia", "ib", "ih"):
        c.part(name, "logicInput", high=True)
    c.part("nor1", "nor")
    c.part("nor2", "nor")
    c.part("nand2", "nand")
    c.part("nand1", "nand")
    # nor3 is high for a while, until the two inverters behind it in the file have responded.
    c.part("nor3", "nor")
    c.part("not3", "not")
    c.part("not2", "not")
    c.part("not1", "not")
    for k in range(1, 5):
        c.part(f"ct{k}", "binaryCounter")
    c.wire("ir.out nor1.in1", "is.out nor2.in1", "nor1.out nor2.in2 ct1.clock", "nor2.out nor1.in2")
    c.wire("ia.out nand2.in1", "ib.out nand1.in1", "nand2.out nand1.in2 ct2.clock", "nand1.out nand2.in2")
    c.wire("il.out not1.in1 nor3.in2", "not1.out ct3.clock", "ih.out not2.in1", "not2.out not3.in1", "not3.out nor3.in1", "nor3.out ct4.clock")
    names = ("ir", "is", "il", "ia", "ib", "ih")
    rows = [(0, 0, 0, 1, 1, 1), (1, 0, 1, 1, 0, 1), (0, 0, 0, 1, 1, 1), (0, 1, 0, 0, 1, 0), (0, 0, 0, 1, 1, 1), (1, 0, 0, 1, 0, 1), (0, 1, 0, 0, 1, 0)]
    for k in range(1, len(rows)):
        for name, old, new in zip(names, rows[k - 1], rows[k]):
            if old != new:
                c.edit(k * TICK, name, "high", bool(new))
    # State of nor1 and nand2, output of not1 and nor3.
    first, second, counts, table = 1, 1, [0] * 4, []
    before = None
    for r, s, low, a, b, h in rows:
        first = 0 if r else 1 if s else first
        second = 1 if not a else 0 if not b else second
        now = (first, second, 1 - low, int(not h and not low))
        if before:
            counts = [n + int(new > old) for n, new, old in zip(counts, now, before)]
        before = now
        table.append((*now, *counts))
    t = [(k + 0.5) * TICK for k in range(len(rows))]
    table = np.array(table).T
    c.logic("nor1.out", [0, *t], [1, *table[0]])
    c.logic("nor2.out", [0, *t], [0, *(1 - table[0])])
    c.logic("nand2.out", [0, *t], [1, *table[1]])
    c.logic("nand1.out", [0, *t], [0, *(1 - table[1])])
    c.logic("nor3.out", [0, *t], [0, *table[3]])
    for k in range(4):
        c.logic(f"ct{k + 1}.count", t, table[4 + k])
    c.source("logic", "All outputs begin low and the parts respond in the order of the file. So nor1 finds two low inputs and becomes high, and nor2 stays low. nand2 comes before nand1 and finds one low input, so it becomes high and nand1 stays low. nor3 rises and falls again before the start is over. No counter counts any of this. Afterwards the state tables of the two latches hold, and each later rise counts once.")


@circuit("clock-and-inputs-without-delay", "logic delays", "A clock and an input change at once, a gate 10 ns after its cause. Flip-flops show which of two changes came first, although only 5 ns lie between them.")
def no_delay(c):
    c.part("ck1", "clock", frequency=250000)
    for k in range(1, 5):
        c.part(f"i{k}", "logicInput")
        c.part(f"ff{k}", "dFlipFlop")
    c.part("not1", "not")
    c.part("not2", "not")
    c.wire("ck1.out not1.in1 ff1.clock ff2.clock ff3.data ff4.data", "not1.out not2.in1", "i1.out ff1.data", "i2.out ff2.data", "i3.out ff3.clock", "i4.out ff4.clock")
    ns = 1e-9
    # The clock rises after 4, 8, 12 ... us and falls after 2, 6, 10 ... us.
    c.edit(7995 * ns, "i1", "high", True)
    c.edit(8005 * ns, "i1", "high", False)
    c.edit(17995 * ns, "i3", "high", True)
    c.edit(18005 * ns, "i4", "high", True)
    c.edit(28005 * ns, "i2", "high", True)
    c.edit(31995 * ns, "i2", "high", False)
    c.logic("ck1.out", np.array([1997, 2003, 3997, 4003, 5995, 14003, 23997, 24003]) * ns, [1, 0, 0, 1, 1, 0, 0, 1])
    c.logic("not1.out", np.array([1997, 2007, 2013, 4007, 4013, 24007, 24013]) * ns, [0, 0, 1, 1, 0, 1, 0])
    c.logic("not2.out", np.array([1997, 2017, 2023, 4017, 4023, 24017, 24023]) * ns, [1, 1, 0, 0, 1, 0, 1])
    c.logic("ff1.q", np.array([5000, 10500, 14500]) * ns, [0, 1, 0])
    c.logic("ff2.q", np.array([5000, 25000, 34500]) * ns, [0, 0, 0])
    c.logic("ff3.q", np.array([5000, 15500, 20500]) * ns, [0, 0, 1])
    c.logic("ff4.q", np.array([5000, 15500, 20500]) * ns, [0, 0, 0])
    c.source("logic", "The clock changes every 2 us, not1 10 ns and not2 20 ns later. ff1: the data input is high from 5 ns before to 5 ns after a rising edge, so a 1 is stored until the next edge. ff2: it is high from 5 ns after one edge to 5 ns before the next, so nothing is stored. ff3 and ff4 take the clock as data, 5 ns before and 5 ns after it falls. If the clock or the inputs came 10 ns late, one of these results would be different.")


@circuit("clock-gets-another-frequency", "clock", "A clock is made faster and slower while a counter counts its periods. It goes on from the phase that it has reached.")
def retuned_clock(c):
    c.part("ck1", "clock", frequency=40)
    c.part("ct1", "binaryCounter")
    c.part("ct2", "decadeCounter")
    c.wire("ck1.out ct1.clock ct2.clock")
    changes = [(0, 40), (0.11, 110), (0.2, 25), (0.33, 300), (0.36, 12)]
    for at, frequency in changes[1:]:
        c.edit(at, "ck1", "frequency", frequency)

    def periods(t):
        total = 0.0
        for (at, frequency), (end, _) in zip(changes, [*changes[1:], (9, 0)]):
            total += frequency * max(min(t, end) - at, 0)
        return total

    t = np.array([5, 20, 45, 70, 90, 107, 113, 122, 140, 155, 172, 190, 195, 203, 215, 240, 262, 290, 325, 331, 339, 347, 358.5, 365, 385, 410, 447, 490]) * 1e-3
    passed = np.array([periods(x) for x in t])
    assert np.abs(2 * passed - np.round(2 * passed)).min() > 0.08, passed
    c.logic("ck1.out", t, passed % 1 < 0.5)
    c.logic("ct1.count", t, passed.astype(int) % 16)
    c.logic("ct2.count", t, passed.astype(int) % 10)
    c.source("logic", f"Periods that have passed = sum of frequency x time. At the four changes there are {', '.join(f'{periods(at):.2f}' for at, _ in changes[1:])}. The clock is high in the first half of each period, and the counters show the whole number, modulo 16 and 10.")


@circuit("phase-is-added", "a.c.", "An a.c. supply gets another phase, another frequency, and both at once. It goes on from the phase that it has reached, and a change of phase is added.")
def phase_added(c):
    c.part("ac1", "acSupply", rmsVoltage=8, phase=30, internalResistance=0.5)
    c.part("r1", "resistor", resistance=15)
    c.wire("ac1.plus r1.a", "r1.b ac1.minus")
    changes = [(0, 50, 30), (0.013, 50, 75), (0.031, 35, 75), (0.052, 80, -20), (0.07, 80, 340), (0.081, 80, -110)]
    for (_, f0, p0), (at, f1, p1) in zip(changes, changes[1:]):
        if f0 != f1:
            c.edit(at, "ac1", "frequency", f1)
        if p0 != p1:
            c.edit(at, "ac1", "phase", p1)

    def angle(t):
        turns, phase = 0.0, 0
        for (at, frequency, degrees), (end, _, _) in zip(changes, [*changes[1:], (9, 0, 0)]):
            if at <= t:
                turns += frequency * (min(t, end) - at)
                phase = degrees
        return 2 * math.pi * turns + math.radians(phase)

    t = np.array([0, 2, 5, 8.5, 12, 13.5, 16, 19, 23, 27, 30.5, 31.5, 35, 40, 46, 51.5, 52.5, 55, 58.5, 62, 66, 69.5, 70.5, 73, 77, 80.5, 81.5, 84, 88, 92]) * 1e-3
    amps = 8 * math.sqrt(2) / 15.5 * np.sin([angle(x) for x in t])
    c.changing("ac1.current", t, amps, 8 * math.sqrt(2) / 15.5)
    c.changing("r1.voltage", t, 15 * amps, 15 * 8 * math.sqrt(2) / 15.5)
    c.source("exact", "Angle = 360 degrees x sum of frequency x time + the phase in force. After 13 ms the phase grows by 45 degrees, so the voltage jumps. After 31 ms only the frequency changes, without a jump. After 52 ms the phase falls by 95 degrees while the frequency changes. After 70 ms it grows by 360 degrees, which nobody can see.")


@circuit("edits-taken-back", "changes while running", "Six changes are taken back at the same moment. A tripped breaker, a coil, a used cell, a counter and the periods of a meter must not notice.")
def taken_back(c):
    c.part("s1", "dcSupply", internalResistance=0)
    c.part("cb1", "circuitBreaker", tripCurrent=1.2)
    c.part("r1", "resistor", resistance=4.7, maxPower=20)
    c.part("s2", "dcSupply", voltage=9, internalResistance=0)
    c.part("sw1", "switch", closed=True)
    c.part("l1", "inductor", inductance=0.8, resistance=6)
    c.part("r2", "resistor", resistance=24)
    c.part("b1", "cell", voltage=1.4, internalResistance=0.5, limitedCharge=True, charge=0.12)
    c.part("r3", "resistor", resistance=1.5)
    c.part("i1", "logicInput")
    c.part("ct1", "binaryCounter")
    c.part("ac1", "acSupply", rmsVoltage=5)
    c.part("r4", "resistor", resistance=100)
    c.part("c1", "capacitor", capacitance=4.7e-5, initialVoltage=10)
    c.part("r5", "resistor", resistance=820)
    c.part("vm1", "voltmeter")
    c.wire("s1.plus cb1.a", "cb1.b r1.a", "r1.b s1.minus", "s2.plus sw1.a", "sw1.b l1.a", "l1.b r2.a", "r2.b s2.minus")
    c.wire("b1.plus r3.a", "r3.b b1.minus", "i1.out ct1.clock", "ac1.plus r4.a", "r4.b ac1.minus", "c1.a r5.a vm1.a", "c1.b r5.b vm1.b")

    def there_and_back(at, part, prop, away, home):
        c.edit(at, part, prop, away)
        c.edit(at, part, prop, home)

    # The breaker trips at once. Off and on at the same moment is no reset. Later it is reset with a smaller load.
    there_and_back(0.007, "cb1", "closed", False, True)
    c.edit(0.052, "r1", "resistance", 8.2)
    c.edit(0.055, "cb1", "closed", False)
    c.edit(0.06, "cb1", "closed", True)
    there_and_back(0.065, "s1", "voltage", 40, 6)
    there_and_back(0.015, "sw1", "closed", False, True)
    there_and_back(0.022, "b1", "charge", 7, 0.12)
    there_and_back(0.026, "i1", "high", True, False)
    c.edit(0.03, "i1", "high", True)
    there_and_back(0.033, "ac1", "frequency", 70, 50)
    t = np.array([3, 11, 18, 24, 28, 36, 43, 50, 57.5, 62.5, 69]) * 1e-3
    closed = t > 0.06
    c.steady("r1.current", t, np.where(closed, 6 / (8.2 + CONTACT), 0), scale=1.2)
    c.logic("cb1.tripped", t[(t < 0.055) | closed], [0 if x > 0.06 else 1 for x in t if x < 0.055 or x > 0.06])
    ohms = 30 + CONTACT
    c.changing("l1.current", t, 9 / ohms * (1 - np.exp(-t * ohms / 0.8)), 9 / ohms)
    c.changing("b1.chargeLeft", t, 0.12 - 0.7 * t, 0.12)
    assert 0.12 - 0.7 * 0.07 > 0.006
    c.logic("ct1.count", t, t > 0.03)
    tau = 4.7e-5 * 820

    def mean(begin):
        """Root of the mean square of 10 V x exp(-t / tau) over the period of 20 ms from here."""
        return 10 * math.sqrt(tau / 2 * (math.exp(-2 * begin / tau) - math.exp(-2 * (begin + 0.02) / tau)) / 0.02)

    late = np.array([24, 31, 36, 39, 43, 50, 57.5, 62.5, 69]) * 1e-3
    c.steady("vm1.rmsVoltage", late, [mean(math.floor(x / 0.02 + 1e-9) * 0.02 - 0.02) for x in late])
    c.source("exact", "The breaker trips at time 0, because 6 V / 4.7 ohm is more than 1.2 A, and only switching off and on with 5 ms in between resets it. 40 V for no time does not trip it again. The coil goes on as 9 V / 30.001 ohm x (1 - exp(-t R / L)), the cell has lost 0.7 A x t, and the counter counts only the change that lasts. The voltmeter shows the r.m.s. value of a falling exponential over the last whole period of 20 ms from time 0 on.")


@circuit("edits-at-time-zero", "changes while running", "Changes at time 0 make a new start: initial values count, and an input that becomes high is no edge. Later the same initial values have no effect.")
def time_zero(c):
    c.part("c1", "capacitor", capacitance=2.2e-5, initialVoltage=2)
    c.part("r1", "resistor", resistance=470)
    c.part("l1", "inductor", inductance=0.6, resistance=15, initialCurrent=0.1)
    c.part("r2", "resistor", resistance=33)
    c.part("i1", "logicInput")
    c.part("ct1", "binaryCounter")
    c.part("s1", "dcSupply", voltage=3, internalResistance=0)
    c.part("sw1", "switch")
    c.part("c2", "capacitor", capacitance=1e-5)
    c.part("r3", "resistor", resistance=680)
    c.wire("c1.a r1.a", "c1.b r1.b", "l1.a r2.a", "l1.b r2.b", "i1.out ct1.clock", "s1.plus sw1.a", "sw1.b r3.a", "r3.b c2.a", "c2.b s1.minus")
    c.edit(0, "c1", "initialVoltage", 50)
    c.edit(0, "c1", "initialVoltage", 7)
    c.edit(0, "l1", "initialCurrent", -0.25)
    c.edit(0, "i1", "high", True)
    c.edit(0, "s1", "voltage", 5)
    c.edit(0, "sw1", "closed", True)
    c.edit(0.012, "c1", "initialVoltage", -4)
    c.edit(0.012, "l1", "initialCurrent", 1)
    c.edit(0.012, "c2", "initialVoltage", 3)
    c.edit(0.018, "i1", "high", False)
    c.edit(0.021, "i1", "high", True)
    t = np.array([0.01, 1, 3, 6, 9, 11.9, 12.1, 14, 17, 20, 25]) * 1e-3
    c.changing("c1.voltage", t, 7 * np.exp(-t / (470 * 2.2e-5)), 7)
    c.changing("l1.current", t, -0.25 * np.exp(-t * 48 / 0.6), 0.25)
    c.changing("c2.voltage", t, 5 * (1 - np.exp(-t / ((680 + CONTACT) * 1e-5))), 5)
    c.logic("ct1.count", t, t > 0.021)
    c.source("exact", "Three exponentials: 7 V with 10.34 ms, -0.25 A with 12.5 ms, and 5 V with 6.8 ms. Of the two voltages given at time 0 only the last one counts. The input is high from the start, so the counter waits for the next rise.")


@circuit("motor-changed-while-running", "motor", "A running motor gets another magnet, more inertia, another winding and more friction. Its speed and its current go on from where they are.")
def motor_changed(c):
    c.part("s1", "dcSupply", voltage=7, internalResistance=0.3)
    first = {"resistance": 4.2, "inductance": 0.0025, "motorConstant": 0.014, "inertia": 3e-6, "friction": 4e-6}
    c.part("m1", "motor", **first)
    c.wire("s1.plus m1.plus", "m1.minus s1.minus")
    changes = [(0, {}), (0.12, {"motorConstant": 0.023}), (0.2, {"inertia": 9e-6, "motorConstant": 0.014}), (0.32, {"resistance": 9, "inductance": 0.02}), (0.42, {"friction": 6e-5})]
    states, stages, now = [], dict(first), np.zeros(2)
    for k, (at, new) in enumerate(changes):
        if k:
            now = states[-1][1](at)
        for prop, value in new.items():
            c.edit(at, "m1", prop, value)
        stages = {**stages, **new}
        r, henry, magnet, mass, rub = (stages[p] for p in ("resistance", "inductance", "motorConstant", "inertia", "friction"))
        whole = np.array([[-(r + 0.3) / henry, -magnet / henry, 7 / henry], [magnet / mass, -rub / mass, 0], [0, 0, 0]])

        def part(t, at=at, now=now, whole=whole):
            return (expm(whole * (t - at)) @ [*now, 1])[:2]

        states.append((at, part, magnet))

    def values(times):
        rows = []
        for t in times:
            _, part, magnet = [s for s in states if s[0] <= t][-1]
            amps, speed = part(t)
            rows.append([amps, speed, magnet * amps, 7 - 0.3 * amps])
        return np.array(rows).T

    t = np.array([0, 0.5, 2, 6, 15, 30, 60, 118, 120.5, 122, 126, 135, 160, 198, 201, 204, 212, 230, 260, 318, 321, 324, 332, 350, 400, 418, 421, 425, 440, 470, 520]) * 1e-3
    fine = np.unique(np.concatenate([t, np.linspace(0, 0.52, 2601), [at for at, _ in changes], np.linspace(0, 0.004, 201), np.linspace(0.12, 0.124, 201)]))
    peaks = np.abs(values(fine)).max(axis=1)
    for name, row, peak in zip(("current", "speed", "torque", "voltage"), values(t), peaks):
        c.changing(f"m1.{name}", t, row, peak)
    before = [states[k][1](at) for k, (at, _) in enumerate(changes[1:])]
    c.source("exact", f"Two linear equations for current and speed, solved with the matrix exponential in each stage. Both are continuous at the changes: {', '.join(f'{x[1]:.1f} rad/s' for x in before)}. With the stronger magnet the back-voltage exceeds 7 V at first, so the current flows backwards. Repeated with ngspice.")

    def course(prop):
        steps, value = [], first[prop]
        for at, new in changes:
            value = new.get(prop, value)
            steps.append((at, value))
        return pwl(steps, 1e-8)

    names = {"resistance": "r", "inductance": "h", "motorConstant": "k", "inertia": "j", "friction": "f"}
    net = "\n".join(f"vp{short} {short} 0 {course(prop)}" for prop, short in names.items())
    # The current and the speed are the voltages of two capacitors of 1 F.
    net += "\nbi 0 i i=(7-(0.3+v(r))*v(i)-v(k)*v(w))/v(h)\nci i 0 1 ic=0\nbw 0 w i=(v(k)*v(i)-v(f)*v(w))/v(j)\ncw w 0 1 ic=0"
    c.confirm_run(net, 0.52, 1e-5, {"m1.current": lambda d: d["v(i)"], "m1.speed": lambda d: d["v(w)"], "m1.torque": lambda d: d["v(k)"] * d["v(i)"]}, options=".options reltol=1e-6 abstol=1e-9 vntol=1e-9 chgtol=1e-14 numdgt=12")


@circuit("rms-during-the-first-new-period", "r.m.s. values", "A supply gets a lower frequency. Until its first new period is over, the meters show the mean since the change.")
def first_period(c):
    volts, ohms, change = 9 * math.sqrt(2), 27, 0.031
    c.part("ac1", "acSupply", rmsVoltage=9, frequency=80, internalResistance=0)
    c.part("wm1", "wattmeter")
    c.part("am1", "ammeter")
    c.part("r1", "resistor", resistance=ohms - 2 * CONTACT)
    c.part("vm1", "voltmeter")
    c.wire("ac1.plus wm1.in wm1.plus", "wm1.out am1.a", "am1.b r1.a vm1.a", "r1.b vm1.b wm1.minus ac1.minus")
    c.edit(change, "ac1", "frequency", 25)
    fast, slow = 160 * math.pi, 50 * math.pi
    start = fast * change

    def window(t):
        """The time that the meters cover at this moment."""
        begin, period = (0, 0.0125) if t < change else (change, 0.04)
        whole = math.floor((t - begin) / period)
        return (begin, t) if whole == 0 else (begin + (whole - 1) * period, begin + whole * period)

    def angle(t):
        return fast * t if t <= change else start + slow * (t - change)

    def mean(t):
        """Mean of the squared sine."""
        a, b = (angle(x) for x in window(t))
        return 0.5 - (math.sin(2 * b) - math.sin(2 * a)) / (4 * (b - a))

    t = np.array([1, 2.5, 4, 6.5, 9, 12, 13, 20, 30, 31.5, 33, 36, 39, 43, 48, 54, 60, 66, 70, 72, 90, 110.5, 112, 125]) * 1e-3
    square = np.array([mean(x) for x in t])
    top = max(mean(x) for x in np.linspace(1e-6, 0.12, 120001))
    share = (ohms - 2 * CONTACT) / ohms
    c.changing("vm1.rmsVoltage", t, share * volts * np.sqrt(square), share * volts * math.sqrt(top))
    c.changing("am1.rmsCurrent", t, volts / ohms * np.sqrt(square), volts / ohms * math.sqrt(top))
    c.changing("wm1.averagePower", t, volts**2 / ohms * square, volts**2 / ohms * top)
    c.source("exact", "Mean of sin^2 = 1/2 - (sin 2b - sin 2a) / 4(b - a) between the angles a and b. The first period lasts from 0 to 12.5 ms, the first new one from 31 to 71 ms. Within these two, b is the angle at the moment of the reading. Afterwards the mean over whole periods is 1/2. Repeated with ngspice.")
    net = f"b1 p 0 v={volts!r}*sin(time<{change}?{fast!r}*time:{start!r}+{slow!r}*(time-{change}))\nr1 p 0 {ohms}\nb2 0 q i=v(p)*v(p)\nc1 q 0 1 ic=0"
    run = c.spice.run([f"* {c.name}\n.options reltol=1e-7 abstol=1e-15 numdgt=12\n{net}\n.tran 2u 0.075 0 2u uic\n.end"])[0]
    early = t[t < 0.071]
    marks = np.array([window(x) for x in early])
    level = np.interp(marks.ravel(), run["time"], run["v(q)"], left=0).reshape(marks.shape)
    found = np.sqrt((level[:, 1] - level[:, 0]) / (marks[:, 1] - marks[:, 0]))
    c.confirm("ngspice", "vm1.rmsVoltage", early, share * found)


@circuit("bridge-rectifier-breaks-on-ac", "breaking", "A bridge rectifier gets too much current on a.c. Its four diodes work in turn, but the part has one heat, so it breaks although each diode alone would not.")
def bridge_heat(c):
    volts, limit, ohms = 11 * math.sqrt(2), 0.27, 22
    c.part("ac1", "acSupply", rmsVoltage=11, frequency=40, internalResistance=0)
    c.part("br1", "bridgeRectifier", forwardVoltage=0.75, maxCurrent=limit)
    c.part("r1", "resistor", resistance=ohms, maxPower=50)
    c.wire("ac1.plus br1.ac1", "ac1.minus br1.ac2", "br1.plus r1.a", "r1.b br1.minus")
    dark, w = saturation(0.75), 80 * math.pi

    def amps(t):
        """Current of the load. Two diodes carry it, whichever way the supply points."""
        return through(np.abs(volts * np.sin(w * np.asarray(t))), ohms, dark, 2)

    # Load at each moment: the current of the busiest diode, or the reverse voltage of a diode that blocks.
    step = 1 / 40 / 2000
    clock = np.arange(0, 2, step)
    flow = amps(clock)
    reverse = np.abs(volts * np.sin(w * clock)) - drop(flow, dark)
    load = np.maximum(flow / limit, reverse / 100)
    # dh/dt = load - h, exactly for a load that is a straight line between two points.
    heat = np.zeros(len(clock))
    keep = math.exp(-step)
    first, last = (1 - keep) / step - keep, 1 - (1 - keep) / step
    for k in range(1, len(clock)):
        heat[k] = keep * heat[k - 1] + first * load[k - 1] + last * load[k]
    k = int(np.argmax(heat >= 1))
    end = clock[k - 1] + step * (1 - heat[k - 1]) / (heat[k] - heat[k - 1])
    average = load[:500].mean()
    assert average / 2 < 1 < average < 1.6
    _, after = breaks(c, "br1", end, 1.8)
    t = np.array([0, 1, 3, 5, 6.25, 8, 11, 12.5, 14, 16.5, 19, 22, 24.5, 1003, 1006, 1015.5]) * 1e-3
    assert t[-1] < end - 0.05
    late = np.array([*after, 1.803, 1.806])
    top = float(amps(1 / 160))
    c.changing("br1.current", [*t, *late], [*amps(t), 0, 0, 0, 0], top)
    c.changing("br1.voltage", [*t, *late], [*(ohms * amps(t)), 0, 0, 0, 0], ohms * top)
    c.source("numeric", f"The current goes through two diodes and 22 ohm, by Lambert's W function. Load = |I| / 0.27 A, as one pair or the other always carries it; the reverse voltage of up to 15 V counts less. Its mean is {average:.4f}, and the heat, integrated in steps of 12.5 us, reaches 1 after {end:.4f} s. One diode alone would have a mean of {average / 2:.4f} and never break. Afterwards no current flows. Repeated with ngspice.")
    net = f"v1 p 0 sin(0 {volts!r} 40)\nd1 p x si\nd2 0 x si\nd3 y p si\nd4 y 0 si\nr1 x y {ohms}\n.model si d(is={dark!r})"
    confirm_ends(c, net, 1.6, 2e-5, {f"max(v(x,y)/{ohms * limit},max(v(x,p),v(x,0))/100)": end}, {"br1.voltage": (t[1:], lambda d: d["v(x)"] - d["v(y)"])}, options=FLOATING)


@circuit("pieces-with-their-own-zero", "ground", "Seven pieces of circuit without a ground. Each measures potentials from the minus point of its own first supply, or from its first point if it has none. Later a switch joins two of them.")
def pieces(c):
    c.part("b1", "battery", voltage=9)
    c.part("rl1", "relaySpdt", ratedVoltage=8, coilResistance=160)
    c.part("b2", "battery", voltage=4.2)
    c.part("r2", "resistor", resistance=68)
    c.part("b3", "battery", voltage=5)
    c.part("b4", "battery", voltage=3)
    c.part("r3", "resistor", resistance=400)
    c.part("c1", "capacitor", capacitance=6.8e-5, initialVoltage=6.5)
    c.part("r4", "resistor", resistance=1200)
    c.part("sw1", "switch")
    c.part("b5", "battery", voltage=7)
    c.part("r5", "resistor", resistance=350)
    c.part("ac1", "acSupply", rmsVoltage=10, frequency=40, internalResistance=0)
    c.part("t1", "transformer", secondaryTurns=300, ideal=True)
    c.part("r6", "resistor", resistance=150)
    # The coil and the contacts of the relay belong to two pieces.
    c.wire("b1.plus rl1.coilA sw1.a", "rl1.coilB b1.minus", "b2.plus rl1.common", "rl1.a r2.a", "r2.b b2.minus")
    c.wire("b3.plus r3.a", "b3.minus b4.plus", "r3.b b4.minus", "c1.a r4.a", "c1.b r4.b")
    c.wire("sw1.b b5.minus r5.b", "b5.plus r5.a", "ac1.plus t1.primaryA", "ac1.minus t1.primaryB", "t1.secondaryA r6.a", "t1.secondaryB r6.b")
    c.edit(0.05, "sw1", "closed", True)
    c.edit(0.08, "sw1", "closed", False)
    t = [0.03, 0.065, 0.095]
    c.steady("b1.plusPotential", t, [9 - SUPPLY * 9 / (160 + SUPPLY)] * 3)
    c.steady("b2.plusPotential", t, [4.2 * (68 + CONTACT) / (68 + CONTACT + SUPPLY)] * 3)
    c.steady("r2.aPotential", t, [4.2 * 68 / (68 + CONTACT + SUPPLY)] * 3)
    c.steady("b2.minusPotential", t, [0] * 3, scale=4)
    amps = 8 / (400 + 2 * SUPPLY)
    c.steady("b3.plusPotential", t, [5 - SUPPLY * amps] * 3)
    c.steady("b4.minusPotential", t, [-3 + SUPPLY * amps] * 3)
    c.steady("b4.plusPotential", t, [0] * 3, scale=3)
    # The switch carries no current, because it is the only way between the two pieces.
    below = np.array([0, 9 - SUPPLY * 9 / (160 + SUPPLY), 0])
    c.steady("b5.minusPotential", t, below, scale=7)
    c.steady("b5.plusPotential", t, below + 7 * 350 / (350 + SUPPLY))
    c.steady("sw1.current", t, [0] * 3, scale=0.02)
    t = np.array([1, 4, 9, 16, 22, 30, 41, 48, 52, 60, 70, 79, 83, 95]) * 1e-3
    c.changing("c1.bPotential", t, -6.5 * np.exp(-t / (1200 * 6.8e-5)), 6.5)
    c.steady("c1.aPotential", [0.01, 0.06], [0, 0], scale=6.5)
    wave = 10 * math.sqrt(2) * np.sin(80 * math.pi * t)
    c.changing("t1.primaryAPotential", t, wave, 10 * math.sqrt(2))
    c.changing("t1.secondaryBPotential", t, -0.3 * wave, 3 * math.sqrt(2))
    c.changing("t1.secondaryVoltage", t, 0.3 * wave, 3 * math.sqrt(2))
    c.source("exact", "Ohm's law in each piece. The minus points of b1, b2, b3, b5 and ac1 are at 0 V. b3 comes before b4, so the point between these two is at 0 V. The capacitor and the secondary winding have no supply, so their first points are at 0 V and the second ones below or above. While the switch is closed, b5 belongs to the piece of b1 and stands on its 9 V.")
