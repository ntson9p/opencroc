"""Energy from supplies, limited charge, r.m.s. periods, losses in contacts, and changes while running."""

import math

import numpy as np
from scipy.integrate import quad
from scipy.optimize import brentq

from changing import driven
from common import CONTACT, SUPPLY, VT, circuit, sample

STEP = 0.01


def piecewise(t, change, first, second):
    """A straight line with one slope before and another one after a change."""
    return first * np.minimum(t, change) + second * np.maximum(t - change, 0)


@circuit("energy-from-supplies", "supplies", "A rail, a supply, a cell, a current source and a solar cell deliver power side by side. Halfway the loads or the light change.")
def energies(c):
    c.part("v1", "rail", voltage=8.5, internalResistance=1.4)
    c.part("gnd1", "ground")
    c.part("r1", "resistor", resistance=33)
    c.part("s1", "dcSupply", voltage=7.3, internalResistance=0.9)
    c.part("r2", "resistor", resistance=15)
    c.part("b1", "cell", voltage=1.35, internalResistance=0.7)
    c.part("r3", "resistor", resistance=5.1)
    c.part("i1", "currentSource", current=0.037, maxVoltage=4.4)
    c.part("r4", "resistor", resistance=80)
    c.part("pv1", "solarCell", shortCircuitCurrent=1.9, openCircuitVoltage=0.72)
    c.part("r5", "resistor", resistance=0.3)
    c.wire("v1.out r1.a", "r1.b gnd1.point", "s1.plus r2.a", "r2.b s1.minus", "b1.plus r3.a", "r3.b b1.minus")
    c.wire("i1.plus r4.a", "r4.b i1.minus", "pv1.plus r5.a", "r5.b pv1.minus")
    c.edit(0.4, "r1", "resistance", 12)
    c.edit(0.4, "r2", "resistance", 41)
    c.edit(0.4, "r3", "resistance", 2.2)
    c.edit(0.4, "r4", "resistance", 200)
    c.edit(0.4, "pv1", "irradiance", 620)

    def behind(volts, inside, load):
        amps = volts / (inside + load)
        return amps * load, amps

    dark = 1.9 / math.expm1(0.72 / VT)

    def solar(light):
        volts = brentq(lambda v: 1.9 * light / 1000 - dark * math.expm1(v / VT) - v / 0.3, 0, 1, xtol=1e-15)
        return volts, volts / 0.3

    # Above 4.4 V: 0.037 - (V - 4.4) / 0.01 = V / 200.
    high = (0.037 + 440) / (1 / 200 + 100)
    states = {
        "v1": (behind(8.5, 1.4, 33), behind(8.5, 1.4, 12)),
        "s1": (behind(7.3, 0.9, 15), behind(7.3, 0.9, 41)),
        "b1": (behind(1.35, 0.7, 5.1), behind(1.35, 0.7, 2.2)),
        "i1": ((0.037 * 80, 0.037), (high, high / 200)),
        "pv1": (solar(1000), solar(620)),
    }
    few, t = [0.1, 0.6], np.array([0, 0.1, 0.25, 0.39, 0.41, 0.55, 0.7, 0.8])
    for name, ((v1, a1), (v2, a2)) in states.items():
        c.steady(f"{name}.voltage", few, [v1, v2])
        c.steady(f"{name}.current", few, [a1, a2])
        c.steady(f"{name}.power", few, [v1 * a1, v2 * a2])
        given = piecewise(t, 0.4, v1 * a1, v2 * a2)
        c.changing(f"{name}.energy", t, given, given[-1])
    c.steady("b1.chargeLeft", few, [7200] * 2)
    c.source("numeric", "Energy = power x time in each of the two parts, with power = voltage at the terminals x current. The current source reaches 4.4 V in the second part. The voltage of the solar cell is the root of I_L - I_0 (exp(V/V_T) - 1) = V / 0.3 ohm. Repeated with ngspice.")
    nets = [
        f"v1 a1 0 8.5\nr1 a1 a 1.4\nr2 a 0 {x}\nv2 b1 0 7.3\nr3 b1 b 0.9\nr4 b 0 {y}\nv3 c1 0 1.35\nr5 c1 c 0.7\nr6 c 0 {z}\n"
        f"i1 0 d 0.037\nb1 d 0 i=max(v(d)-4.4,0)/0.01\nr7 d 0 {w}\ni2 0 e {1.9 * light / 1000}\nd1 e 0 cell\nr8 e 0 0.3\n.model cell d(is={dark!r})"
        for x, y, z, w, light in ((33, 15, 5.1, 80, 1000), (12, 41, 2.2, 200, 620))
    ]
    nodes = {"v1": "a", "s1": "b", "b1": "c", "i1": "d", "pv1": "e"}
    c.confirm_points(nets, few, {f"{name}.voltage": lambda d, node=node: d[f"v({node})"] for name, node in nodes.items()})


@circuit("hand-generator-and-ammeter", "hand generator", "A stronger hand generator, measured with an ammeter that has a resistance of its own.")
def generator(c):
    c.part("hg1", "handGenerator", speed=1.7, voltsPerTurn=4.4, internalResistance=2.7)
    c.part("am1", "ammeter", internalResistance=0.35)
    c.part("r1", "resistor", resistance=9.1)
    c.wire("hg1.plus am1.a", "am1.b r1.a", "r1.b hg1.minus")
    speeds = np.array([1.7, 0.6, -2.6])
    for k, speed in enumerate(speeds[1:], 1):
        c.edit(k * STEP, "hg1", "speed", speed)
    t = [(k + 0.5) * STEP for k in range(3)]
    amps = 4.4 * speeds / (2.7 + 0.35 + 9.1)
    c.steady("am1.current", t, amps)
    c.steady("r1.voltage", t, 9.1 * amps)
    c.steady("hg1.voltage", t, 9.45 * amps)
    c.steady("hg1.power", t, 9.45 * amps**2)
    c.steady("hg1.torque", t, 4.4 * amps / (2 * math.pi))
    c.source("exact", "I = 4.4 V s x speed / (2.7 + 0.35 + 9.1) ohm. Torque = 4.4 V s x I / 2 pi.")


@circuit("cell-runs-down-and-is-charged", "battery", "A small cell loses most of its charge, fades, and is charged again by a stronger supply.")
def recharged(c):
    c.part("b1", "cell", voltage=1.4, internalResistance=0.5, limitedCharge=True, charge=0.3)
    c.part("r1", "resistor", resistance=4.49)
    c.part("s1", "dcSupply", voltage=0)
    c.wire("b1.plus r1.a", "r1.b s1.plus", "s1.minus b1.minus")
    c.edit(1.1, "s1", "voltage", 3)
    ohms, bend = 5, 0.015  # 5% of 0.3 C
    rate = 1.4 / bend / ohms  # while the voltage is falling, per second
    # Down in a straight line to 5%, then an exponential.
    first = (0.3 - bend) / (1.4 / ohms)
    low = bend * math.exp(-rate * (1.1 - first))
    # Charging: dq/dt = (3 V - 1.4 V q / 0.015 C) / 5 ohm until 5% is reached again.
    goal = 3 / 1.4 * bend
    back = 1.1 + math.log((goal - low) / (goal - bend)) / rate

    def left(t):
        if t < first:
            return 0.3 - 1.4 / ohms * t
        if t < 1.1:
            return bend * math.exp(-rate * (t - first))
        if t < back:
            return goal + (low - goal) * math.exp(-rate * (t - 1.1))
        return bend + 1.6 / ohms * (t - back)

    def flow(t):
        return (1.4 * min(1, left(t) / bend) - (3 if t > 1.1 else 0)) / ohms

    def volts(t):
        return 1.4 * min(1, left(t) / bend) - 0.5 * flow(t)

    marks = [0, first, 1.1, back, 1.6]

    def given(t):
        return sum(quad(lambda x: volts(x) * flow(x), a, min(b, t), epsabs=1e-13)[0] for a, b in zip(marks, marks[1:]) if t > a)

    t = np.array([0, 0.3, 0.7, 1, 1.03, 1.06, 1.09, 1.101, 1.11, 1.125, 1.16, 1.3, 1.45, 1.6])
    c.changing("b1.chargeLeft", t, [left(x) for x in t], 0.3)
    c.changing("b1.current", t, [flow(x) for x in t], abs(flow(1.1 + 1e-9)))
    c.changing("b1.voltage", t, [volts(x) for x in t], 1.4 + 0.5 * 0.32)
    c.changing("b1.energy", t, [given(x) for x in t], given(1.1))
    c.source("exact", f"E = 1.4 V x min(1, 20 q / 0.3 C) and dq/dt = -I in a loop of 5 ohm: straight lines above 0.015 C, exponentials below. 5% is left after {first:.4f} s and again after {back:.4f} s. The energy is the integral of voltage x current, so it falls while the cell is charged. Repeated with ngspice.")
    c.confirm_run(
        "bi 0 q i=-(1.4*min(1,v(q)/0.015)-(time<1.1?0:3))/5\ncq q 0 1 ic=0.3",
        1.6,
        2e-4,
        {
            "b1.chargeLeft": lambda d: d["v(q)"],
            "b1.current": lambda d: (1.4 * np.minimum(1, d["v(q)"] / 0.015) - np.where(d["time"] < 1.1, 0, 3)) / 5,
        },
    )


@circuit("battery-runs-empty", "battery", "Another supply helps to empty a battery completely. It stays empty, even when a stronger supply pushes current back.")
def empty(c):
    c.part("b1", "battery", voltage=3.3, limitedCharge=True, charge=0.06)
    c.part("r1", "resistor", resistance=81.97)
    c.part("s1", "dcSupply", voltage=2)
    c.part("s2", "dcSupply", voltage=0)
    c.wire("b1.plus r1.a", "r1.b s2.plus", "s2.minus s1.minus", "s1.plus b1.minus")
    c.edit(1.3, "s2", "voltage", 8)
    ohms, bend = 82, 0.003
    first = 0.057 / (5.3 / ohms)
    # dq/dt = -(2 V + 3.3 V q / 0.003 C) / 82 ohm, which reaches 0 after a finite time.
    rate, floor = 3.3 / bend / ohms, -2 / 3.3 * bend
    gone = first + math.log((bend - floor) / -floor) / rate
    assert 0.95 < gone < 0.96, gone
    t = np.array([0, 0.2, 0.5, 0.8, 0.87, 0.895, 0.91, 0.925, 0.94, 0.97, 1.1, 1.29, 1.31, 1.5])
    left = np.where(t < first, 0.06 - 5.3 / ohms * t, np.where(t < gone, floor + (bend - floor) * np.exp(-rate * (t - first)), 0))
    amps = (3.3 * np.minimum(1, left / bend) + 2 - np.where(t > 1.3, 8, 0)) / ohms
    c.changing("b1.chargeLeft", t, left, 0.06)
    c.changing("b1.current", t, amps, 6 / ohms)
    c.changing("b1.voltage", t, 3.3 * np.minimum(1, left / bend) - SUPPLY * amps, 3.3 - SUPPLY * 5.3 / ohms)
    c.steady("b1.chargeLeft", [1.1, 1.29, 1.31, 1.5], [0] * 4, scale=0.06)
    c.steady("b1.current", [1.1, 1.29, 1.31, 1.5], [2 / ohms] * 2 + [-6 / ohms] * 2)
    c.source("exact", f"E = 3.3 V x min(1, 20 q / 0.06 C) with 2 V in series and 82 ohm. 5% is left after {first:.4f} s and nothing after {gone:.4f} s. From then on E is 0 for ever: I = 2 V / 82 ohm, then (2 V - 8 V) / 82 ohm. The part until the battery is empty is repeated with ngspice.")
    net = "bi 0 q i=v(q)>0?-(2+3.3*min(1,v(q)/0.003))/82:0\ncq q 0 1 ic=0.06"
    run = c.spice.run([f"* empty\n.options reltol=1e-7 abstol=1e-15\n{net}\n.tran 0.1m 0.95 0 0.1m uic\n.end"])[0]
    early = t[t < 0.945]
    c.confirm("ngspice", "b1.chargeLeft", early[1:], np.interp(early[1:], run["time"], run["v(q)"]))


@circuit("ac-supply-with-coil", "a.c.", "An a.c. supply with a coil: the power is negative while the coil gives energy back.")
def coil_power(c):
    c.part("ac1", "acSupply", rmsVoltage=7, frequency=60, phase=40, internalResistance=1.5)
    c.part("l1", "inductor", inductance=0.045, resistance=6.2)
    c.part("r1", "resistor", resistance=11)
    c.wire("ac1.plus l1.a", "l1.b r1.a", "r1.b ac1.minus")
    peak, w, start = 7 * math.sqrt(2), 120 * math.pi, math.radians(40)
    ohms = 18.7
    size = peak / math.hypot(ohms, w * 0.045)
    lag, tau = math.atan2(w * 0.045, ohms), 0.045 / ohms

    def amps(t):
        return size * (np.sin(w * t + start - lag) - math.sin(start - lag) * np.exp(-t / tau))

    def volts(t):
        return peak * np.sin(w * t + start) - 1.5 * amps(t)

    def given(t):
        return quad(lambda x: float(volts(x) * amps(x)), 0, t, epsabs=1e-14, limit=400)[0]

    def coil(t):
        return volts(t) - 11 * amps(t)

    t = np.array([0, 0.4, 1, 2, 3.5, 5, 6.4, 7.5, 9, 10.3, 12, 14, 16.2, 18, 20.5, 23, 26, 30]) * 1e-3
    fine = np.linspace(0, 0.03, 300001)
    energy = [given(x) for x in t]
    c.changing("ac1.voltage", t, volts(t), np.abs(volts(fine)).max())
    c.changing("ac1.power", t, volts(t) * amps(t), np.abs(volts(fine) * amps(fine)).max())
    c.changing("ac1.energy", t, energy, max(max(energy), given(0.03)))
    c.changing("l1.power", t, coil(t) * amps(t), np.abs(coil(fine) * amps(fine)).max())
    c.changing("l1.voltage", t, coil(t), np.abs(coil(fine)).max())
    c.source("exact", "I = 9.90 V / |Z| x (sin(wt + 40 degrees - a) - sin(40 degrees - a) exp(-t R/L)) with Z = 18.7 ohm + j w 45 mH. Power = voltage x current at each moment, and the energy is its integral. Repeated with ngspice.")
    c.confirm_run(
        f"b1 e 0 v={peak!r}*sin({w!r}*time+{start!r})\nr1 e p 1.5\nl1 p x 45m ic=0\nr2 x q 6.2\nr3 q 0 11\nb2 0 j i=v(p)*v(q)/11\nc1 j 0 1 ic=0",
        0.03,
        2e-6,
        {
            "ac1.voltage": lambda d: d["v(p)"],
            "ac1.power": lambda d: d["v(p)"] * d["v(q)"] / 11,
            "ac1.energy": lambda d: d["v(j)"],
            "l1.power": lambda d: (d["v(p)"] - d["v(q)"]) * d["v(q)"] / 11,
        },
    )


@circuit("signal-generator-energy", "signal generator", "The power and energy of a triangle and of pulses, both with an offset, into resistors.")
def generator_energy(c):
    c.part("g1", "signalGenerator", waveform="triangle", amplitude=6, frequency=40, offset=1.7, internalResistance=50)
    c.part("r1", "resistor", resistance=150)
    c.part("g2", "signalGenerator", waveform="pulse", amplitude=8, frequency=40, offset=-3, duty=0.35, internalResistance=50)
    c.part("r2", "resistor", resistance=220)
    c.wire("g1.plus r1.a", "r1.b g1.minus", "g2.plus r2.a", "r2.b g2.minus")
    x = np.array([0, 0.1, 0.2, 0.3, 0.45, 0.6, 0.72, 0.85, 0.97, 1.1, 1.3, 1.55, 1.75, 1.9])
    t = np.round(x / 40, 9)

    def triangle(u):
        u = u % 1
        return 4 * u if u < 0.25 else 2 - 4 * u if u < 0.75 else 4 * u - 4

    def power(u):
        return (1.7 + 6 * triangle(u)) ** 2 * 150 / 200**2

    corners = [0, 0.25, 0.75, 1.25, 1.75, 2]

    def energy(u):
        """Simpson's rule is exact for the square of a straight line."""
        total = 0
        for a, b in zip(corners, corners[1:]):
            b = min(b, u)
            if b > a:
                total += (b - a) / 6 * (power(a) + 4 * power((a + b) / 2) + power(b - 1e-15))
        return total / 40

    given = [energy(u) for u in x]
    c.changing("g1.power", t, [power(u) for u in x], power(0.25))
    c.changing("g1.energy", t, given, given[-1])
    high, low = 25 * 220 / 270**2, 9 * 220 / 270**2
    c.changing("g2.power", t[1:], np.where(x[1:] % 1 < 0.35, high, low), high)
    on = np.floor(x) * 0.35 + np.minimum(x % 1, 0.35)
    pulses = (high * on + low * (x - on)) / 40
    c.changing("g2.energy", t, pulses, pulses[-1])
    c.source("exact", "Power = (offset + amplitude x shape)^2 x R / (R + 50 ohm)^2. Its integral is a cubic curve on each straight piece of the triangle, and a straight line for the pulses of 5 V and -3 V. Repeated with ngspice.")
    slopes = "0 1.7 " + " ".join(f"{6.25 + 12.5 * k}m {-4.3 if k % 2 else 7.7}" for k in range(5))
    c.confirm_run(
        f"v1 a 0 pwl({slopes})\nb1 0 e i=v(a)^2*150/4e4\nc1 e 0 1 ic=0\n"
        "v2 b 0 pwl(0 5 8.75m 5 8.75001m -3 25m -3 25.00001m 5 33.75m 5 33.75001m -3)\n"
        "b2 0 f i=v(b)^2*220/72900\nc2 f 0 1 ic=0",
        0.0475,
        5e-6,
        {
            "g1.energy": lambda d: d["v(e)"],
            "g2.energy": lambda d: d["v(f)"],
            "g1.power": lambda d: d["v(a)"] ** 2 * 150 / 4e4,
        },
    )


@circuit("capacitor-power", "a.c.", "Two capacitors on a signal with an offset. Their power changes its sign as they store energy and give it back.")
def capacitor_power(c):
    c.part("g1", "signalGenerator", amplitude=2.5, frequency=80, offset=4, internalResistance=0)
    c.part("r1", "resistor", resistance=330)
    c.part("c1", "electrolyticCapacitor", capacitance=6.8e-6)
    c.part("r2", "resistor", resistance=1500)
    c.part("c2", "capacitor", capacitance=4.7e-7, initialVoltage=-3)
    c.wire("g1.plus r1.a r2.a", "r1.b c1.plus", "r2.b c2.a", "c1.minus c2.b g1.minus")
    w = 160 * math.pi
    t = np.array([0, 0.3, 0.8, 1.5, 2.5, 3.6, 5, 6.5, 8, 9.4, 11, 12.7, 14.2, 16, 18, 20.5, 23, 25]) * 1e-3
    fine = np.linspace(0, 0.025, 50001)
    names = {"c1": (330, 6.8e-6, 0), "c2": (1500, 4.7e-7, -3)}
    for name, (ohms, farad, first) in names.items():
        rc = ohms * farad

        def at(m, rc=rc, first=first, ohms=ohms):
            # The steady wave of a low-pass filter, plus an exponential from the first voltage.
            size, lag = 2.5 / math.hypot(1, w * rc), math.atan(w * rc)
            v = 4 + size * np.sin(w * m - lag)
            v = v + (first - 4 + size * math.sin(lag)) * np.exp(-m / rc)
            return v, (4 + 2.5 * np.sin(w * m) - v) / ohms

        volts, amps = at(t)
        all_volts, all_amps = at(fine)
        c.changing(f"{name}.voltage", t, volts, np.abs(all_volts).max())
        c.changing(f"{name}.charge", t, farad * volts, farad * np.abs(all_volts).max())
        c.changing(f"{name}.power", t, volts * amps, np.abs(all_volts * all_amps).max())
    c.source("exact", "V = 4 V + 2.5 V x a sine behind a low-pass filter, plus an exponential from the voltage at the start. Power = voltage x current. Repeated with ngspice.")
    c.confirm_run(
        "v1 p 0 sin(4 2.5 80)\nr1 p x 330\nc1 x 0 6.8u ic=0\nr2 p y 1500\nc2 y 0 0.47u ic=-3",
        0.025,
        1e-6,
        {
            "c1.voltage": lambda d: d["v(x)"],
            "c1.power": lambda d: d["v(x)"] * (d["v(p)"] - d["v(x)"]) / 330,
            "c2.power": lambda d: d["v(y)"] * (d["v(p)"] - d["v(y)"]) / 1500,
        },
    )


@circuit("transformer-with-loose-coupling", "transformer", "A step-up transformer whose windings share only part of their field, with more resistance.")
def loose(c):
    c.part("ac1", "acSupply", rmsVoltage=10)
    c.part("tr1", "transformer", primaryTurns=600, secondaryTurns=900, primaryInductance=0.8, coupling=0.93, primaryResistance=5.5)
    c.part("r1", "resistor", resistance=120)
    c.wire("ac1.plus tr1.primaryA", "tr1.primaryB ac1.minus", "tr1.secondaryA r1.a", "r1.b tr1.secondaryB")
    n, l1 = 1.5, 0.8
    l2, m, r2 = n**2 * l1, 0.93 * n * l1, n**2 * 5.5
    inverse = np.linalg.inv([[l1, m], [m, l2]])
    peak, w = 10 * math.sqrt(2), 100 * math.pi
    at, _ = driven(-inverse @ np.diag([5.5 + SUPPLY, r2 + 120]), inverse @ [peak, 0], w, 0, [0, 0])
    t = np.array([0, 0.6, 2, 4, 5, 7, 9, 10.5, 12, 14, 17, 20, 23, 27, 32, 36, 41, 46, 50]) * 1e-3

    def seen(moments):
        first, second = at(moments)
        volts = peak * np.sin(w * np.asarray(moments)) - SUPPLY * first
        return np.array([first, second, volts, -120 * second, volts * first - 120 * second**2])

    values, tops = seen(t), np.abs(seen(np.linspace(0, 0.05, 20001))).max(axis=1)
    names = ["primaryCurrent", "secondaryCurrent", "primaryVoltage", "secondaryVoltage", "power"]
    for name, row, top in zip(names, values, tops):
        c.changing(f"tr1.{name}", t, row, top)
    c.source("exact", "Two coupled linear equations with L1 = 0.8 H, L2 = 1.8 H, M = 1.116 H, 5.5 ohm and 12.375 ohm. The power is V1 I1 + V2 I2, both currents into the first point of their winding: what the windings lose as heat and store in their field. Repeated with ngspice.")
    c.confirm_run(
        f"v1 e 0 sin(0 {peak!r} 50)\nr1 e a 0.01\nr2 a p 5.5\nl1 p 0 0.8 ic=0\nl2 s 0 1.8 ic=0\nk1 l1 l2 0.93\nr3 s q 12.375\nr4 q 0 120",
        0.05,
        5e-6,
        {
            "tr1.primaryCurrent": lambda d: -d["i(v1)"],
            "tr1.secondaryVoltage": lambda d: d["v(q)"],
            "tr1.power": lambda d: -d["i(v1)"] * d["v(a)"] - d["v(q)"] ** 2 / 120,
        },
    )


@circuit("losses-in-contacts", "switches", "Closed contacts take a little power, open ones none. A breaker connected backwards trips at its own current.")
def contacts(c):
    c.part("s1", "dcSupply", voltage=12, internalResistance=0)
    loads = {"sw1": ("switch", 2.7), "pm1": ("pushToMake", 3.9), "pb1": ("pushToBreak", 5.6), "cb1": ("circuitBreaker", 4.7)}
    for k, (name, (kind, ohms)) in enumerate(loads.items(), 1):
        c.part(name, kind, **({"closed": True} if kind == "switch" else {"pressed": True} if name == "pm1" else {}), **({"tripCurrent": 3.1} if name == "cb1" else {}))
        c.part(f"r{k}", "resistor", resistance=ohms, maxPower=100)
        first, second = ("b", "a") if name == "cb1" else ("a", "b")
        c.wire(f"s1.plus {name}.{first}", f"{name}.{second} r{k}.a", f"r{k}.b s1.minus")
    c.edit(0.01, "sw1", "closed", False)
    c.edit(0.01, "pm1", "pressed", False)
    c.edit(0.01, "pb1", "pressed", True)
    c.edit(0.01, "r4", "resistance", 3.6)
    t = [0.005, 0.015]
    for name, (_, ohms) in loads.items():
        amps = 12 / (ohms + CONTACT)
        sign = -1 if name == "cb1" else 1
        c.steady(f"{name}.power", t, [CONTACT * amps**2, 0], scale=0.01)
        c.steady(f"{name}.voltage", t, [sign * CONTACT * amps, sign * 12])
        c.steady(f"{name}.current", t, [sign * amps, 0], scale=3)
    c.logic("cb1.tripped", t, [0, 1])
    c.source("exact", "I = 12 V / (R + 1 mohm), and the closed contact takes I^2 x 1 mohm. The breaker carries -2.55 A at first; -3.33 A would be more than 3.1 A, so it opens at once.")


@circuit("circuit-breaker-and-coil", "short circuit", "The current of a coil grows until a circuit breaker trips. Nothing else can carry the current, so it stops at once.")
def breaker(c):
    c.part("b1", "battery", voltage=12)
    c.part("cb1", "circuitBreaker", tripCurrent=2.4)
    c.part("l1", "inductor", inductance=0.35, resistance=1.9)
    c.wire("b1.plus cb1.a", "cb1.b l1.a", "l1.b b1.minus")
    c.edit(0.12, "cb1", "closed", False)
    c.edit(0.15, "cb1", "closed", True)
    ohms = 1.9 + SUPPLY + CONTACT
    top, tau = 12 / ohms, 0.35 / ohms
    trip = -tau * math.log(1 - 2.4 / top)
    t = np.array([0, 0.01, 0.03, 0.06, round(0.98 * trip, 4), round(1.02 * trip, 4), 0.11, 0.13, 0.16, 0.19, 0.22, 0.15 + round(0.98 * trip, 4), 0.15 + round(1.02 * trip, 4), 0.26])
    since = np.where(t > 0.15, t - 0.15, t)
    on = (since < trip) & ((t < 0.12) | (t > 0.15))
    amps = np.where(on, top * -np.expm1(-since / tau), 0)
    c.changing("l1.current", t, amps, 2.4)
    c.changing("l1.energy", t, 0.175 * amps**2, 0.175 * 2.4**2)
    known = (t < 0.12) | (t > 0.15)
    c.logic("cb1.tripped", t[known], (~on)[known])
    c.source("exact", f"I = 12 V / 1.911 ohm x (1 - exp(-t R/L)) reaches 2.4 A after {trip:.5f} s. The breaker opens and the current is 0 at once. After it has been switched off and on, everything repeats from 0.")


@circuit("coil-loses-its-path", "changes while running", "A switch cuts off a coil that has no other path. When it closes again, the current starts from zero.")
def lost(c):
    c.part("b1", "battery", voltage=7.5)
    c.part("sw1", "switch", closed=True)
    c.part("r1", "resistor", resistance=22)
    c.part("l1", "inductor", inductance=0.18, resistance=4.4, initialCurrent=0.1)
    c.wire("b1.plus sw1.a", "sw1.b r1.a", "r1.b l1.a", "l1.b b1.minus")
    c.edit(0.012, "sw1", "closed", False)
    c.edit(0.02, "sw1", "closed", True)
    ohms = 26.4 + SUPPLY + CONTACT
    top, tau = 7.5 / ohms, 0.18 / ohms
    t = np.array([0, 1, 3, 6, 9, 11.9, 12.1, 14, 17, 19.9, 20.1, 21, 23, 26, 30, 36]) * 1e-3
    amps = np.where(t < 0.012, top + (0.1 - top) * np.exp(-t / tau), np.where(t < 0.02, 0, -top * np.expm1(-(t - 0.02) / tau)))
    peak = max(top + (0.1 - top) * math.exp(-0.012 / tau), amps[-1])
    c.changing("l1.current", t, amps, peak)
    c.changing("l1.energy", t, 0.09 * amps**2, 0.09 * peak**2)
    c.changing("b1.current", t, amps, peak)
    c.steady("sw1.voltage", [0.014, 0.017, 0.0199], [7.5] * 3)
    c.source("exact", "I = 7.5 V / 26.411 ohm + (0.1 A - 7.5 V / 26.411 ohm) exp(-t R/L) until the switch opens. Then the current is 0 at once and its energy is lost. When the switch closes, the current grows from 0.")


@circuit("capacitor-changed-while-charged", "changes while running", "A charged capacitor gets another capacitance. It keeps its charge, so its voltage jumps.")
def other_capacitance(c):
    c.part("b1", "battery", voltage=9)
    c.part("r1", "resistor", resistance=1200)
    c.part("c1", "capacitor")
    c.wire("b1.plus r1.a", "r1.b c1.a", "c1.b b1.minus")
    c.edit(0.2, "c1", "capacitance", 3.3e-5)
    c.edit(0.35, "c1", "capacitance", 1.5e-4)
    ohms = 1200 + SUPPLY
    q1 = 9e-4 * -math.expm1(-0.2 / (ohms * 1e-4))
    q2 = 9 * 3.3e-5 + (q1 - 9 * 3.3e-5) * math.exp(-0.15 / (ohms * 3.3e-5))
    t = np.array([0, 0.03, 0.08, 0.14, 0.199, 0.2001, 0.205, 0.215, 0.23, 0.26, 0.3, 0.349, 0.3501, 0.37, 0.42, 0.5, 0.65, 0.9])
    charge, farad = [], []
    for m in t:
        size, first, begin = (1e-4, 0, 0) if m < 0.2 else (3.3e-5, q1, 0.2) if m < 0.35 else (1.5e-4, q2, 0.35)
        farad.append(size)
        charge.append(9 * size + (first - 9 * size) * math.exp(-(m - begin) / (ohms * size)))
    charge, farad = np.array(charge), np.array(farad)
    volts = charge / farad
    top = q1 / 3.3e-5
    assert top < 50
    c.changing("c1.voltage", t, volts, top)
    c.changing("c1.charge", t, charge, max(9 * 1.5e-4, q1))
    c.changing("c1.current", t, (9 - volts) / ohms, (top - 9) / ohms)
    c.source("exact", f"The charge goes towards 9 V x C with the time constant R C. At each change the charge stays: {q1 * 1e3:.4f} mC, which is {top:.3f} V on 33 uF, and later {q2 * 1e3:.4f} mC. Repeated with ngspice, with the charge as the voltage of a capacitor.")
    c.confirm_run(
        f"bq 0 q i=1000*(9-v(q)/1000/(time<0.2?1e-4:(time<0.35?3.3e-5:1.5e-4)))/{ohms}\nc1 q 0 1 ic=0",
        0.9,
        1e-4,
        {"c1.charge": lambda d: d["v(q)"] / 1000},
    )


@circuit("coil-changed-while-running", "changes while running", "A coil gets another inductance and another resistance. Its current goes on without a jump.")
def other_inductance(c):
    c.part("s1", "dcSupply", voltage=8)
    c.part("r1", "resistor", resistance=15)
    c.part("l1", "inductor", inductance=0.2, resistance=3)
    c.wire("s1.plus r1.a", "r1.b l1.a", "l1.b s1.minus")
    c.edit(0.015, "l1", "inductance", 0.65)
    c.edit(0.06, "l1", "resistance", 21)
    pieces, first = [], 0.0
    for begin, end, henry, own in ((0, 0.015, 0.2, 3), (0.015, 0.06, 0.65, 3), (0.06, 0.12, 0.65, 21)):
        ohms = 15 + SUPPLY + own
        pieces.append((begin, first, 8 / ohms, henry / ohms, henry))
        first = 8 / ohms + (first - 8 / ohms) * math.exp(-(end - begin) * ohms / henry)
    t = np.array([0, 1, 3, 6, 10, 14.9, 15.1, 20, 28, 38, 50, 59.9, 60.1, 65, 73, 85, 100, 120]) * 1e-3

    def at(m):
        begin, start, goal, tau, henry = [p for p in pieces if p[0] <= m][-1]
        return goal + (start - goal) * math.exp(-(m - begin) / tau), henry

    amps, henry = np.array([at(m) for m in t]).T
    c.changing("l1.current", t, amps, at(0.06 - 1e-12)[0])
    c.changing("l1.voltage", t, 8 - 15.01 * amps, 8)
    c.changing("l1.energy", t, henry / 2 * amps**2, 0.325 * at(0.06 - 1e-12)[0] ** 2)
    c.source("exact", "One exponential after another, each starting with the current at which the last one ended: 0.2 H / 18.01 ohm, 0.65 H / 18.01 ohm and 0.65 H / 36.01 ohm. The energy jumps, because the inductance does. Repeated with ngspice, with the current as the voltage of a capacitor.")
    c.confirm_run(
        "bi 0 i i=(8-v(i)*(15.01+(time<0.06?3:21)))/(time<0.015?0.2:0.65)\nc1 i 0 1 ic=0",
        0.12,
        1e-5,
        {"l1.current": lambda d: d["v(i)"]},
    )


@circuit("new-frequency-keeps-phase", "changes while running", "Three supplies get another frequency in the middle of a period. Their voltages go on from where they are.")
def new_frequency(c):
    c.part("ac1", "acSupply", rmsVoltage=6, phase=25)
    c.part("g1", "signalGenerator", waveform="triangle", amplitude=7, frequency=60)
    c.part("g2", "signalGenerator", waveform="pulse", amplitude=9, frequency=80, duty=0.3)
    for k, name in enumerate(("ac1", "g1", "g2"), 1):
        c.part(f"r{k}", "resistor", resistance=1000)
        c.wire(f"{name}.plus r{k}.a", f"r{k}.b {name}.minus")
    c.edit(0.007, "ac1", "frequency", 125)
    c.edit(0.007, "g1", "frequency", 25)
    c.edit(0.007, "g2", "frequency", 30)
    c.edit(0.031, "ac1", "frequency", 40)
    t = np.array([0.5, 2, 3.2, 5, 6.5, 7.1, 8, 10, 12.3, 15, 18, 21, 24, 27.5, 30.9, 31.1, 34, 38, 43, 48, 54]) * 1e-3

    def turns(before, after, last=None):
        """Periods passed: the sum of frequency x time over the pieces."""
        done = before * np.minimum(t, 0.007) + after * np.clip(t - 0.007, 0, 0.024)
        return done + (after if last is None else last) * np.maximum(t - 0.031, 0)

    share = 1000 / (1000 + SUPPLY)
    c.changing("ac1.voltage", t, 6 * math.sqrt(2) * share * np.sin(2 * math.pi * turns(50, 125, 40) + math.radians(25)), 6 * math.sqrt(2) * share)
    x = turns(60, 25) % 1
    c.changing("g1.voltage", t, 7 * share * np.where(x < 0.25, 4 * x, np.where(x < 0.75, 2 - 4 * x, 4 * x - 4)), 7 * share)
    x = turns(80, 30) % 1
    assert min(np.abs(x - 0.3).min(), x.min(), 1 - x.max()) > 0.01, x
    c.changing("g2.voltage", t, np.where(x < 0.3, 9 * share, 0), 9 * share)
    c.source("exact", "The number of periods that have passed is the sum of frequency x time over the pieces. The formulas of the waveforms use its fraction, so no voltage jumps at a change.")


def mean_square(square, begin, end):
    return quad(square, begin, end, epsabs=1e-15, epsrel=1e-13, limit=400)[0] / (end - begin)


@circuit("rms-without-supply", "r.m.s. values", "Meters on a discharging capacitor. Without a periodic supply, they show one tenth of a second after another. A clock does not count.")
def rms_discharge(c):
    c.part("c1", "capacitor", capacitance=3.3e-4, initialVoltage=9)
    c.part("am1", "ammeter")
    c.part("r1", "resistor", resistance=390)
    c.part("vm1", "voltmeter")
    c.part("wm1", "wattmeter")
    c.part("ck1", "clock", frequency=4)
    c.part("li1", "logicIndicator")
    c.wire("c1.a am1.a", "am1.b wm1.in", "wm1.out r1.a vm1.a wm1.plus", "r1.b vm1.b wm1.minus c1.b", "ck1.out li1.in1")
    ohms = 390 + 0.002
    tau = ohms * 3.3e-4

    def mean(begin, end):
        """Average of exp(-2t/RC)."""
        return tau / 2 * (math.exp(-2 * begin / tau) - math.exp(-2 * end / tau)) / (end - begin)

    late = np.array([0.105, 0.15, 0.195, 0.205, 0.25, 0.295, 0.33, 0.45])
    means = np.array([mean(math.floor(x * 10) / 10 - 0.1, math.floor(x * 10) / 10) for x in late])
    first = np.array([0.01, 0.04, 0.09])
    means = np.concatenate([[mean(0, x) for x in first], means])
    t = np.concatenate([first, late])
    c.changing("am1.rmsCurrent", t, 9 / ohms * np.sqrt(means), 9 / ohms)
    c.changing("vm1.rmsVoltage", t, 9 * 390 / ohms * np.sqrt(means), 9 * 390 / ohms)
    c.changing("wm1.averagePower", t, 390 * (9 / ohms) ** 2 * means, 390 * (9 / ohms) ** 2)
    c.source("exact", "The mean of 81 V^2 x exp(-2t/RC) over the last complete tenth of a second, or over the time so far during the first one. The value changes only at 0.1 s, 0.2 s and so on. The clock with a period of 0.25 s makes no difference.")


@circuit("rms-of-two-frequencies", "r.m.s. values", "Two a.c. supplies of 50 Hz and 40 Hz in series. The meters use the longer period, and each period gives another value.")
def rms_two(c):
    c.part("ac1", "acSupply", rmsVoltage=6, phase=35)
    c.part("ac2", "acSupply", rmsVoltage=4, frequency=40, phase=-80)
    c.part("wm1", "wattmeter")
    c.part("am1", "ammeter")
    c.part("vm1", "voltmeter")
    c.part("r1", "resistor", resistance=27)
    c.wire("ac1.plus am1.a", "am1.b wm1.in", "wm1.out r1.a vm1.a wm1.plus", "r1.b vm1.b wm1.minus ac2.minus", "ac2.plus ac1.minus")
    ohms = 27 + 2 * SUPPLY + 0.002

    def volts(t):
        first = 6 * math.sin(100 * math.pi * t + math.radians(35))
        return math.sqrt(2) * (first + 4 * math.sin(80 * math.pi * t - math.radians(80)))

    means = [mean_square(lambda x: volts(x) ** 2, 0.025 * k, 0.025 * (k + 1)) for k in range(4)]
    assert max(means) > 1.1 * min(means)
    t = np.array([0.026, 0.037, 0.049, 0.051, 0.062, 0.074, 0.076, 0.09, 0.099, 0.101, 0.12, 0.13])
    found = np.array([means[(int(x / 0.025) - 1) % 4] for x in t])
    c.steady("am1.rmsCurrent", t, np.sqrt(found) / ohms)
    c.steady("vm1.rmsVoltage", t, np.sqrt(found) * 27 / ohms)
    c.steady("wm1.averagePower", t, found * 27 / ohms**2)
    c.source("exact", "The mean of the squared sum of both voltages over 0 to 25 ms, 25 to 50 ms and so on, by numerical integration. The pattern repeats after 100 ms. The phase of the supplies does not move the periods. Repeated with ngspice.")
    net = "\n".join(
        [
            "b1 a 0 v=sqrt(2)*(6*sin(100*pi*time+35*pi/180)+4*sin(80*pi*time-80*pi/180))".replace("pi", repr(math.pi)),
            "b2 0 q i=v(a)^2",
            "c1 q 0 1 ic=0",
        ]
    )
    run = c.spice.run([f"* {c.name}\n.options reltol=1e-7 abstol=1e-15 numdgt=12\n{net}\n.tran 5u 0.13 0 5u uic\n.end"])[0]
    ends = np.floor(t / 0.025) * 0.025
    square = (sample(run, run["v(q)"], ends) - sample(run, run["v(q)"], ends - 0.025)) / 0.025
    c.confirm("ngspice", "am1.rmsCurrent", t, np.sqrt(square) / ohms)


@circuit("rms-after-new-frequency", "r.m.s. values", "A supply gets another frequency. From that moment on, the meters count new periods, also in a separate circuit.")
def rms_retuned(c):
    c.part("ac1", "acSupply", rmsVoltage=5)
    c.part("am1", "ammeter")
    c.part("r1", "resistor", resistance=33)
    c.part("c1", "capacitor", capacitance=1e-4, initialVoltage=12)
    c.part("r2", "resistor", resistance=560)
    c.part("vm1", "voltmeter")
    c.wire("ac1.plus am1.a", "am1.b r1.a", "r1.b ac1.minus", "c1.a r2.a vm1.a", "c1.b r2.b vm1.b")
    c.edit(0.033, "ac1", "frequency", 40)
    tau, swing = 0.056, 100 * math.pi * 0.033

    def fading(begin, end):
        return 12 * math.sqrt(tau / 2 * (math.exp(-2 * begin / tau) - math.exp(-2 * end / tau)) / (end - begin))

    # Periods of 20 ms from 0 on, then of 25 ms from 33 ms on.
    early, late = [0.021, 0.027, 0.032], [0.059, 0.07, 0.082, 0.084, 0.1, 0.107]
    c.steady("vm1.rmsVoltage", early + late, [fading(0, 0.02)] * 3 + [fading(0.033, 0.058)] * 3 + [fading(0.058, 0.083)] * 3)
    c.steady("am1.rmsCurrent", early + late, [5 / 33.011] * 9)
    t = np.array([1, 5, 9, 14, 20, 26, 32, 34, 40, 46, 52, 60, 71, 83, 95, 107]) * 1e-3
    angle = np.where(t < 0.033, 100 * math.pi * t, swing + 80 * math.pi * (t - 0.033))
    c.changing("am1.current", t, 5 * math.sqrt(2) / 33.011 * np.sin(angle), 5 * math.sqrt(2) / 33.011)
    c.source("exact", "The mean square of 12 V x exp(-t / 56 ms) over the last complete period: 0 to 20 ms before the change, then 33 to 58 ms and 58 to 83 ms. The value of the sine wave stays 5 V / 33.011 ohm. The sine goes on from the phase that it has reached. Repeated with ngspice.")
    net = "c1 p 0 100u ic=12\nr1 p 0 560\nb2 0 q i=v(p)^2\nc2 q 0 1 ic=0"
    run = c.spice.run([f"* {c.name}\n.options reltol=1e-7 abstol=1e-15 numdgt=12\n{net}\n.tran 5u 0.11 0 5u uic\n.end"])[0]
    for begin, end, times in ((0, 0.02, early), (0.033, 0.058, late[:3]), (0.058, 0.083, late[3:])):
        first, last = sample(run, run["v(q)"], np.array([begin, end]))
        c.confirm("ngspice", "vm1.rmsVoltage", times, [math.sqrt((last - first) / (end - begin))] * 3)


@circuit("edits-at-the-same-moment", "changes while running", "One load is taken off at the very moment at which another is added, so a circuit breaker does not notice.")
def together(c):
    c.part("b1", "battery", voltage=6)
    c.part("cb1", "circuitBreaker", tripCurrent=1.1)
    c.part("sw1", "switch", closed=True)
    c.part("sw2", "switch")
    c.part("r1", "resistor", resistance=8.2)
    c.part("r2", "resistor", resistance=6.8, maxPower=10)
    c.wire("b1.plus cb1.a", "cb1.b sw1.a sw2.a", "sw1.b r1.a", "sw2.b r2.a", "r1.b r2.b b1.minus")
    # The load that comes is always listed before the one that goes.
    c.edit(0.01, "sw2", "closed", True)
    c.edit(0.01, "sw1", "closed", False)
    c.edit(0.02, "sw1", "closed", True)
    c.edit(0.02, "sw2", "closed", False)
    c.edit(0.03, "sw2", "closed", True)
    feed = SUPPLY + 2 * CONTACT
    one, two = 6 / (8.2 + feed), 6 / (6.8 + feed)
    t = [0.005, 0.015, 0.025, 0.035]
    c.logic("cb1.tripped", t, [0, 0, 0, 1])
    c.steady("r1.current", t, [one, 0, one, 0], scale=1)
    c.steady("r2.current", t, [0, two, 0, 0], scale=1)
    c.source("exact", f"One load takes {one:.4f} A or {two:.4f} A, both together 1.6 A, and the breaker trips at 1.1 A. It only trips at the last change, which really adds a load.")
