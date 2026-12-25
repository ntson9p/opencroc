"""Bipolar transistors and MOSFETs: switches, amplifiers, mirrors, motor control."""

import math

import numpy as np
from scipy.integrate import solve_ivp
from scipy.optimize import brentq

from common import CONTACT, FLOATING, SUPPLY, VT, circuit
from diodes import SILICON, drop

DARK = 1e-14  # saturation current of transistors and of the body diodes


def ebers_moll(vbe, vbc, gain=100.0):
    """Collector and base current of an NPN transistor."""
    forward = DARK * math.expm1(vbe / VT)
    backward = DARK * math.expm1(vbc / VT)
    return forward - 2 * backward, forward / gain + backward


def newton(residual, start, tolerance=1e-15, limit=0.05):
    """Newton's method for a few unknown voltages. Each step is limited to 50 mV."""
    x = np.array(start, dtype=float)
    for _ in range(5000):
        f = np.array(residual(x), dtype=float)
        jacobian = np.empty((len(x), len(x)))
        for k in range(len(x)):
            h = 1e-7
            up, down = x.copy(), x.copy()
            up[k] += h
            down[k] -= h
            jacobian[:, k] = (np.array(residual(up)) - np.array(residual(down))) / (2 * h)
        move = np.linalg.solve(jacobian, -f)
        x += np.clip(move, -limit, limit)
        if np.abs(move).max() < 1e-13 or np.abs(f).max() < tolerance:
            return x
    raise ArithmeticError("no solution found")


NPN = ".model n npn(is=1e-14 bf={0} br=1)"
PNP = ".model p pnp(is=1e-14 bf={0} br=1)"


@circuit("npn-switch", "transistor switch", "A push button and an NPN transistor switch an LED.")
def npn_switch(c):
    c.part("b1", "battery", voltage=5)
    c.part("pm1", "pushToMake")
    c.part("r1", "resistor", resistance=10000)
    c.part("q1", "npn")
    c.part("r2", "resistor", resistance=180)
    c.part("d1", "led")
    c.wire("b1.plus pm1.a r2.a", "pm1.b r1.a", "r1.b q1.base", "r2.b d1.anode")
    c.wire("d1.cathode q1.collector", "q1.emitter b1.minus")
    c.edit(0.01, "pm1", "pressed", True)
    c.edit(0.02, "pm1", "pressed", False)
    c.edit(0.03, "r1", "resistance", 100000)
    c.edit(0.03, "pm1", "pressed", True)
    red = 0.02 / math.expm1(2 / (2 * VT))

    def solve(ohms):
        """Unknown: base potential, collector potential."""

        def residual(x):
            ic, ib = ebers_moll(x[0], x[0] - x[1])
            supply = 5 - SUPPLY * (ic + ib)
            led = supply - 180 * ic - x[1]
            return [(supply - x[0]) / (ohms + CONTACT) - ib, red * math.expm1(led / (2 * VT)) - ic]

        base, collector = newton(residual, [0.7, 0.3 if ohms < 5e4 else 2])
        ic, ib = ebers_moll(base, base - collector)
        return ic, ib, collector, base

    hard, weak = solve(10000), solve(100000)
    t = [0.005, 0.015, 0.025, 0.035]
    c.steady("q1.current", t, [0, hard[0], 0, weak[0]], scale=0.015)
    c.steady("q1.baseCurrent", t, [0, hard[1], 0, weak[1]], scale=4e-4)
    c.steady("q1.voltage", [0.015, 0.035], [hard[2], weak[2]])
    c.steady("q1.power", [0.015, 0.035], [x[2] * x[0] + x[3] * x[1] for x in (hard, weak)])
    c.steady("d1.brightness", t, [0, hard[0] / 0.02, 0, weak[0] / 0.02], scale=1)
    c.source("numeric", "Two node equations with the Ebers-Moll model, solved with Newton's method. With 10 kilohm the transistor is saturated; with 100 kilohm it limits the current to 100 x the base current. Repeated with ngspice.")
    nets = [
        f"v1 e 0 5\nr0 e p 0.01\nvb p pb 0\nrb pb b {r + CONTACT}\nrc p x 180\nd1 x k red\nq1 k b 0 n\n{NPN.format(100)}\n.model red d(is={red!r} n=2)"
        for r in (10000, 100000)
    ]
    c.confirm_points(
        nets,
        [0.015, 0.035],
        {
            "q1.voltage": lambda d: d["v(k)"],
            "q1.current": lambda d: (d["v(p)"] - d["v(x)"]) / 180,
            "q1.baseCurrent": lambda d: d["i(vb)"],
        },
    )


def bias(vcc, r1, r2, rc, re, gain=100.0):
    """Base, collector and emitter potential of a four-resistor stage."""

    def residual(x):
        ic, ib = ebers_moll(x[0] - x[2], x[0] - x[1], gain)
        supply = vcc - SUPPLY * ((vcc - x[0]) / r1 + ic)
        return [(supply - x[0]) / r1 - x[0] / r2 - ib, (supply - x[1]) / rc - ic, ic + ib - x[2] / re]

    guess = vcc * r2 / (r1 + r2)
    return newton(residual, [guess, vcc / 2, guess - 0.6])


@circuit("transistor-bias-point", "common-emitter amplifier", "The resting voltages of an amplifier stage hardly depend on the gain of the transistor.")
def bias_point(c):
    c.part("b1", "battery", voltage=12)
    c.part("r1", "resistor", resistance=47000)
    c.part("r2", "resistor", resistance=10000)
    c.part("r3", "resistor", resistance=3300)
    c.part("r4", "resistor", resistance=1000)
    c.part("q1", "npn")
    c.part("gnd1", "ground")
    c.wire("b1.plus r1.a r3.a", "r1.b r2.a q1.base", "r3.b q1.collector", "q1.emitter r4.a")
    c.wire("r2.b r4.b b1.minus gnd1.point")
    gains = [100, 300, 50]
    for k, gain in enumerate(gains[1:], 1):
        c.edit(0.01 * k, "q1", "gain", gain)
    t = [0.005, 0.015, 0.025]
    points = np.array([bias(12, 47000, 10000, 3300, 1000, g) for g in gains])
    flows = np.array([ebers_moll(p[0] - p[2], p[0] - p[1], g) for p, g in zip(points, gains)])
    c.steady("q1.basePotential", t, points[:, 0])
    c.steady("q1.collectorPotential", t, points[:, 1])
    c.steady("q1.emitterPotential", t, points[:, 2])
    c.steady("q1.current", t, flows[:, 0])
    c.steady("q1.baseCurrent", t, flows[:, 1])
    c.steady("q1.voltage", t, points[:, 1] - points[:, 2])
    c.source("numeric", "Three node equations with the Ebers-Moll model, solved with Newton's method. Repeated with ngspice.")
    nets = [
        f"v1 e 0 12\nr0 e p 0.01\nr1 p b 47k\nr2 b 0 10k\nr3 p c 3.3k\nr4 m 0 1k\nq1 c b m n\n{NPN.format(g)}" for g in gains
    ]
    c.confirm_points(
        nets,
        t,
        {
            "q1.basePotential": lambda d: d["v(b)"],
            "q1.collectorPotential": lambda d: d["v(c)"],
            "q1.emitterPotential": lambda d: d["v(m)"],
            "q1.current": lambda d: (d["v(p)"] - d["v(c)"]) / 3300,
        },
    )


@circuit("common-emitter-amplifier", "common-emitter amplifier", "A transistor amplifier with coupling capacitors enlarges a 1 kHz signal of 5 mV and turns it upside down.")
def common_emitter(c):
    c.part("b1", "battery", voltage=12)
    c.part("r1", "resistor", resistance=47000)
    c.part("r2", "resistor", resistance=10000)
    c.part("r3", "resistor", resistance=3300)
    c.part("r4", "resistor", resistance=1000)
    c.part("q1", "npn")
    c.part("g1", "signalGenerator", amplitude=0.005, frequency=1000, internalResistance=50)
    c.part("c1", "capacitor", capacitance=1e-5, initialVoltage=-1.98)
    c.part("c2", "electrolyticCapacitor", initialVoltage=1.32)
    c.part("c3", "electrolyticCapacitor", capacitance=1e-5, initialVoltage=7.65)
    c.part("r5", "resistor", resistance=10000)
    c.part("gnd1", "ground")
    c.wire("b1.plus r1.a r3.a", "r1.b r2.a q1.base c1.b", "r3.b q1.collector c3.plus", "q1.emitter r4.a c2.plus")
    c.wire("g1.plus c1.a", "c3.minus r5.a", "r2.b r4.b c2.minus r5.b g1.minus b1.minus gnd1.point")
    w = 2 * math.pi * 1000
    guess = [1.98, 7.65]

    def solve(t, y):
        """Base and collector potential for given capacitor voltages."""
        e = 0.005 * math.sin(w * t)

        def residual(x):
            ic, ib = ebers_moll(x[0] - y[1], x[0] - x[1])
            i1 = (12 - x[0]) / 47000
            i3 = (12 - x[1]) / 3300
            supply = 12 - SUPPLY * (i1 + i3)
            return [
                (supply - x[0]) / 47000 - x[0] / 10000 - ib - (x[0] - e + y[0]) / 50,
                (supply - x[1]) / 3300 - ic - (x[1] - y[2]) / 10000,
            ]

        x = newton(residual, guess, tolerance=1e-14)
        guess[:] = x
        ic, ib = ebers_moll(x[0] - y[1], x[0] - x[1])
        return x, ic, ib

    def rate(t, y):
        x, ic, ib = solve(t, y)
        source = (0.005 * math.sin(w * t) - y[0] - x[0]) / 50
        return [source / 1e-5, (ic + ib - y[1] / 1000) / 1e-3, (x[1] - y[2]) / 10000 / 1e-5]

    run = solve_ivp(rate, (0, 0.006), [-1.98, 1.32, 7.65], method="DOP853", rtol=1e-9, atol=1e-11, max_step=2e-5, dense_output=True)

    def seen(moments):
        rows = []
        for m in np.atleast_1d(moments):
            y = run.sol(m)
            x, ic, _ = solve(m, y)
            rows.append([x[0], x[1], (x[1] - y[2]), ic])
        return np.array(rows).T

    t = np.array([0, 0.1, 0.25, 0.4, 0.6, 0.75, 0.9, 1.1, 1.25, 1.6, 1.75, 2.1, 2.3, 2.75, 3.25, 3.7, 4.25, 4.8, 5.25, 5.75, 6]) * 1e-3
    at, fine = seen(t), np.abs(seen(np.linspace(0, 0.006, 3001))).max(axis=1)
    # The output swings around zero, so its peak shows whether the amplification is right.
    c.changing("r5.voltage", t, at[2], fine[2])
    c.changing("q1.collectorPotential", t, at[1], fine[1])
    c.changing("q1.current", t, at[3], fine[3])
    c.source("numeric", "Three capacitor equations with the Ebers-Moll model, solved with the DOP853 method; the two node potentials are found with Newton's method at each moment. Repeated with ngspice.")
    c.confirm_run(
        "v1 e 0 12\nr0 e p 0.01\nr1 p b 47k\nr2 b 0 10k\nr3 p c 3.3k\nr4 m 0 1k\nq1 c b m n\nvs s 0 sin(0 5m 1k)\nrs s i 50\n"
        f"c1 i b 10u ic=-1.98\nc2 m 0 1m ic=1.32\nc3 c o 10u ic=7.65\nr5 o 0 10k\n{NPN.format(100)}",
        0.006,
        1e-6,
        {
            "r5.voltage": lambda d: d["v(o)"],
            "q1.collectorPotential": lambda d: d["v(c)"],
            "q1.current": lambda d: (d["v(p)"] - d["v(c)"]) / 3300 - d["v(o)"] / 10000,
        },
        options=FLOATING,
    )


@circuit("emitter-follower", "transistor amplifier", "An emitter follower drives a small load from a weak divider.")
def follower(c):
    c.part("b1", "battery", voltage=9)
    c.part("p1", "potentiometer", position=0.5)
    c.part("q1", "npn", gain=200)
    c.part("r1", "resistor", resistance=470)
    c.part("gnd1", "ground")
    c.wire("b1.plus p1.a q1.collector", "p1.wiper q1.base", "q1.emitter r1.a", "r1.b p1.b b1.minus gnd1.point")
    positions = [0.5, 0.2, 0.75]
    for k, position in enumerate(positions[1:], 1):
        c.edit(0.01 * k, "p1", "position", position)
    t = [0.005, 0.015, 0.025]
    base, out, nets = [], [], []
    for position in positions:
        up, down = 10000 * position, 10000 * (1 - position)

        def residual(x, up=up, down=down):
            ic, ib = ebers_moll(x[0] - x[1], x[0] - 9, 200)
            supply = 9 - SUPPLY * ((9 - x[0]) / up + ic)
            ic, ib = ebers_moll(x[0] - x[1], x[0] - supply, 200)
            return [(supply - x[0]) / up - x[0] / down - ib, ic + ib - x[1] / 470]

        x = newton(residual, [9 * (1 - position), 9 * (1 - position) - 0.6])
        base.append(x[0])
        out.append(x[1])
        nets.append(f"v1 e 0 9\nr0 e p 0.01\nr1 p b {up}\nr2 b 0 {down}\nq1 p b o n\nr3 o 0 470\n{NPN.format(200)}")
    c.steady("p1.wiperPotential", t, base)
    c.steady("r1.voltage", t, out)
    c.source("numeric", "Two node equations with the Ebers-Moll model, solved with Newton's method. Repeated with ngspice.")
    c.confirm_points(nets, t, {"p1.wiperPotential": lambda d: d["v(b)"], "r1.voltage": lambda d: d["v(o)"]})


@circuit("pnp-switch", "transistor switch", "A PNP transistor between the supply and the load is on while its base is pulled down.")
def pnp_switch(c):
    c.part("b1", "battery", voltage=9)
    c.part("q1", "pnp", gain=80)
    c.part("r1", "resistor", resistance=2200)
    c.part("sw1", "switch", closed=True)
    c.part("r2", "resistor", resistance=100)
    c.part("r3", "resistor", resistance=10000)
    c.wire("b1.plus q1.emitter r3.a", "q1.base r1.a r3.b", "r1.b sw1.a", "sw1.b r2.b b1.minus", "q1.collector r2.a")
    c.edit(0.01, "r1", "resistance", 22000)
    c.edit(0.02, "sw1", "closed", False)

    def solve(ohms):
        """Unknown: emitter-base voltage, emitter-collector voltage."""

        def residual(x):
            ic, ib = ebers_moll(x[0], x[0] - x[1], 80)
            supply = 9 - SUPPLY * (ic + ib + x[0] / 10000)
            return [(supply - x[0]) / (ohms + CONTACT) - ib - x[0] / 10000, (supply - x[1]) / 100 - ic]

        x = newton(residual, [0.75, 0.15 if ohms < 5000 else 5])
        return (*ebers_moll(x[0], x[0] - x[1], 80), *x)

    on, weak = solve(2200), solve(22000)
    t = [0.005, 0.015, 0.025]
    c.steady("q1.current", t, [on[0], weak[0], 0], scale=0.09)
    c.steady("q1.baseCurrent", t, [on[1], weak[1], 0], scale=3e-3)
    c.steady("q1.voltage", t, [on[3], weak[3], 9])
    c.steady("q1.power", t[:2], [x[3] * x[0] + x[2] * x[1] for x in (on, weak)])
    c.source("numeric", "Two node equations with the Ebers-Moll model and all signs reversed, solved with Newton's method. Current, base current and voltage of a PNP transistor count as positive in normal use. Repeated with ngspice.")
    nets = [
        f"v1 e 0 9\nr0 e p 0.01\nq1 c b p p\nr1 b 0 {r + CONTACT}\nr2 c 0 100\nr3 p b 10k\n{PNP.format(80)}" for r in (2200, 22000)
    ]
    c.confirm_points(
        nets, t[:2], {"q1.voltage": lambda d: d["v(p)"] - d["v(c)"], "q1.current": lambda d: d["v(c)"] / 100}
    )


@circuit("darlington-touch-switch", "transistor switch", "A Darlington pair switches a motor-sized load with a base current of microamperes.")
def darlington(c):
    c.part("b1", "battery", voltage=6)
    c.part("r1", "resistor", resistance=1e6)
    c.part("q1", "darlington")
    c.part("r2", "resistor", resistance=33)
    c.wire("b1.plus r1.a r2.a", "r1.b q1.base", "r2.b q1.collector", "q1.emitter b1.minus")
    ohms = [1e6, 220000, 4.7e6]
    for k, r in enumerate(ohms[1:], 1):
        c.edit(0.01 * k, "r1", "resistance", r)
    gain = math.sqrt(10001) - 1

    def solve(r):
        """Unknown: base, inner emitter and collector potential."""

        def residual(x):
            i1, b1 = ebers_moll(x[0] - x[1], x[0] - x[2], gain)
            i2, b2 = ebers_moll(x[1], x[1] - x[2], gain)
            supply = 6 - SUPPLY * (i1 + i2 + b1)
            return [(supply - x[0]) / r - b1, i1 + b1 - b2, (supply - x[2]) / 33 - i1 - i2]

        x = newton(residual, [1.4, 0.75, 0.9 if r < 3e6 else 4.5])
        i1, b1 = ebers_moll(x[0] - x[1], x[0] - x[2], gain)
        i2, _ = ebers_moll(x[1], x[1] - x[2], gain)
        return i1 + i2, b1, x[2], x[0]

    t = [0.005, 0.015, 0.025]
    points = np.array([solve(r) for r in ohms]).T
    c.steady("q1.current", t, points[0])
    c.steady("q1.baseCurrent", t, points[1])
    c.steady("q1.voltage", t, points[2])
    c.steady("q1.basePotential", t, points[3])
    c.source("numeric", "Three node equations with two Ebers-Moll transistors of gain sqrt(1 + 10000) - 1, solved with Newton's method. Repeated with ngspice.")
    c.confirm_points(
        [
            f"v1 e 0 6\nr0 e p 0.01\nr1 p b {r}\nr2 p c 33\nq1 c b m n\nq2 c m 0 n\n{NPN.format(repr(gain))}" for r in ohms
        ],
        t,
        {
            "q1.voltage": lambda d: d["v(c)"],
            "q1.current": lambda d: (d["v(p)"] - d["v(c)"]) / 33,
            "q1.basePotential": lambda d: d["v(b)"],
        },
    )


@circuit("current-mirror", "transistor amplifier", "Two equal transistors copy a current, except for what their bases take.")
def mirror(c):
    c.part("b1", "battery", voltage=10)
    c.part("r1", "resistor", resistance=4700)
    c.part("q1", "npn")
    c.part("q2", "npn")
    c.part("r2", "resistor", resistance=1000)
    c.wire("b1.plus r1.a r2.a", "r1.b q1.collector q1.base q2.base", "r2.b q2.collector", "q1.emitter q2.emitter b1.minus")
    c.edit(0.01, "r2", "resistance", 6800)  # too much for the second transistor

    def solve(load):
        def residual(x):
            i1, b1 = ebers_moll(x[0], 0)
            i2, b2 = ebers_moll(x[0], x[0] - x[1])
            supply = 10 - SUPPLY * (i1 + b1 + i2 + b2)
            return [(supply - x[0]) / 4700 - i1 - b1 - b2, (supply - x[1]) / load - i2]

        x = newton(residual, [0.68, 8 if load < 2000 else 0.05])
        return ebers_moll(x[0], 0)[0], ebers_moll(x[0], x[0] - x[1])[0], x[1]

    points = np.array([solve(1000), solve(6800)]).T
    t = [0.005, 0.015]
    c.steady("q1.current", t, points[0])
    c.steady("q2.current", t, points[1])
    c.steady("q2.voltage", t, points[2])
    c.source("numeric", "Two node equations with the Ebers-Moll model, solved with Newton's method. In the second state the output transistor is saturated. Repeated with ngspice.")
    c.confirm_points(
        [f"v1 e 0 10\nr0 e p 0.01\nr1 p b 4700\nvc p pc 0\nr2 pc c {r}\nq1 b b 0 n\nq2 c b 0 n\n{NPN.format(100)}" for r in (1000, 6800)],
        t,
        {
            "q2.voltage": lambda d: d["v(c)"],
            "q2.current": lambda d: d["i(vc)"],
        },
    )


@circuit("push-pull-output", "transistor amplifier", "An NPN and a PNP transistor share the halves of a sine wave, with a gap around zero.")
def push_pull(c):
    c.part("b1", "battery", voltage=9)
    c.part("b2", "battery", voltage=9)
    c.part("gnd1", "ground")
    c.part("g1", "signalGenerator", amplitude=4, frequency=500, internalResistance=100)
    c.part("q1", "npn")
    c.part("q2", "pnp", gain=60)
    c.part("r1", "resistor", resistance=47)
    c.wire("b1.plus q1.collector", "b2.minus q2.collector", "g1.plus q1.base q2.base")
    c.wire("q1.emitter q2.emitter r1.a", "b1.minus b2.plus g1.minus r1.b gnd1.point")

    def solve(e):
        """Unknown: base and emitter potential."""

        def residual(x):
            i1, b1 = ebers_moll(x[0] - x[1], x[0] - 9)
            i2, b2 = ebers_moll(x[1] - x[0], -9 - x[0], 60)
            i1, b1 = ebers_moll(x[0] - x[1], x[0] - 9 + SUPPLY * i1)
            i2, b2 = ebers_moll(x[1] - x[0], -9 - x[0] + SUPPLY * i2, 60)
            return [(e - x[0]) / 100 - b1 + b2, i1 + b1 - i2 - b2 - x[1] / 47]

        guess = [e, max(abs(e) - 0.7, 0) * np.sign(e)]
        x = newton(residual, guess, tolerance=1e-16)
        return x[1], ebers_moll(x[0] - x[1], x[0] - 9)[0], ebers_moll(x[1] - x[0], -9 - x[0], 60)[0]

    t = np.array([0, 0.03, 0.06, 0.12, 0.2, 0.35, 0.5, 0.7, 0.85, 0.95, 1.05, 1.15, 1.3, 1.5, 1.65, 1.9, 2.2, 2.6, 3.2, 3.55]) * 1e-3
    drive = 4 * np.sin(2 * math.pi * 500 * t)
    out, i1, i2 = np.array([solve(e) if e != 0 else (0, 0, 0) for e in np.where(np.abs(drive) < 1e-12, 0, drive)]).T
    up, down = solve(4), solve(-4)
    c.changing("r1.voltage", t, out, max(up[0], -down[0]))
    c.changing("q1.current", t, i1, up[1])
    c.changing("q2.current", t, i2, down[2])
    c.source("numeric", "Two node equations with Ebers-Moll transistors, solved with Newton's method at each moment. Repeated with ngspice.")
    c.confirm_run(
        f"v1 a 0 9\nr1 a c1 0.01\nv2 z 0 -9\nr2 z c2 0.01\nvs s 0 sin(0 4 500)\nrs s b 100\nq1 c1 b o n\nq2 c2 b o p\nr3 o 0 47\n{NPN.format(100)}\n{PNP.format(60)}",
        0.00355,
        1e-6,
        {
            "r1.voltage": lambda d: d["v(o)"],
            "q1.current": lambda d: -d["i(v1)"],
            "q2.current": lambda d: d["i(v2)"],
        },
    )


def square_law(gate, drain, threshold, k):
    """Drain current without the body diode. Voltages from the source."""
    if drain < 0:
        return -square_law(gate - drain, -drain, threshold, k)
    u = gate - threshold
    if u <= 0:
        return 0.0
    return k * (u * drain - drain**2 / 2) if drain < u else k * u**2 / 2


@circuit("nmos-output-curves", "MOSFET", "An N-channel MOSFET below its threshold, in its resistive region and in saturation.")
def nmos_curves(c):
    c.part("s1", "dcSupply", voltage=1.5, internalResistance=0)
    c.part("s2", "dcSupply", voltage=6)
    c.part("r1", "resistor", resistance=10)
    c.part("q1", "nmos")
    c.wire("s1.plus q1.gate", "s2.plus r1.a", "r1.b q1.drain", "q1.source s1.minus s2.minus")
    states = [(1.5, 6), (3, 6), (4, 6), (4, 1), (8, 4), (3, 0.5)]
    for k in range(1, len(states)):
        for index, name in enumerate(("s1", "s2")):
            if states[k][index] != states[k - 1][index]:
                c.edit(0.01 * k, name, "voltage", states[k][index])
    amps, volts = [], []
    for gate, supply in states:
        u, ohms = gate - 2, 10 + SUPPLY
        i = 0.1 * u**2 if u > 0 else 0.0
        v = supply - ohms * i
        if u > 0 and v < u:
            # 0.2 (u v - v^2/2) = (E - v)/R is a quadratic equation.
            a, b = 0.1 * ohms, 0.2 * u * ohms + 1
            v = (b - math.sqrt(b**2 - 4 * a * supply)) / (2 * a)
            i = (supply - v) / ohms
        amps.append(i)
        volts.append(v)
    t = [0.01 * k + 0.005 for k in range(len(states))]
    c.steady("q1.current", t, amps, scale=0.1)
    c.steady("q1.voltage", t, volts)
    c.steady("q1.gateVoltage", t, [s[0] for s in states])
    c.steady("q1.power", t[1:], np.array(amps[1:]) * volts[1:])
    c.source("exact", "Square law: I = 0.1 (Vgs - 2)^2 in saturation, and a quadratic equation in the resistive region. Repeated with the level 1 MOSFET of ngspice.")
    nets = [
        f"v1 g 0 {g}\nv2 e 0 {e}\nr1 e d {10 + SUPPLY}\nm1 d g 0 0 n l=1u w=1u\n.model n nmos(level=1 vto=2 kp=0.2 is=1e-14)" for g, e in states
    ]
    c.confirm_points(nets, t, {"q1.current": lambda d: -d["i(v2)"], "q1.voltage": lambda d: d["v(d)"]})


@circuit("nmos-body-diode", "MOSFET", "Current from source to drain: through the body diode while the gate is off, through the channel while it is on.")
def body_diode(c):
    c.part("s1", "dcSupply", voltage=0)
    c.part("s2", "dcSupply", voltage=5)
    c.part("r1", "resistor", resistance=50)
    c.part("q1", "nmos", threshold=1.5, transconductance=0.5)
    c.wire("s1.plus q1.gate", "s1.minus q1.source s2.plus", "q1.drain r1.a", "r1.b s2.minus")
    gates = [0, 2.2, 5]
    for k, gate in enumerate(gates[1:], 1):
        c.edit(0.01 * k, "s1", "voltage", gate)

    def solve(gate):
        """Unknown: how far the drain is below the source."""

        def excess(x):
            return (5 - x) / (50 + SUPPLY) + square_law(gate, -x, 1.5, 0.5) - DARK * math.expm1(x / VT)

        x = brentq(excess, 0, 1, xtol=1e-15)
        return x, (5 - x) / (50 + SUPPLY)

    points = np.array([solve(g) for g in gates]).T
    t = [0.005, 0.015, 0.025]
    c.steady("q1.voltage", t, -points[0])
    c.steady("q1.current", t, -points[1])
    c.steady("q1.power", t, points[0] * points[1])
    c.source("numeric", "Root of one equation with the square law (drain and source exchanged) and a body diode of 1e-14 A. Repeated with the level 1 MOSFET of ngspice.")
    c.confirm_points(
        [
            f"v1 g 0 {g}\nv2 0 e 5\nr1 e d {50 + SUPPLY}\nm1 d g 0 0 n l=1u w=1u\n.model n nmos(level=1 vto=1.5 kp=0.5 is=1e-14)"
            for g in gates
        ],
        t,
        {"q1.voltage": lambda d: d["v(d)"], "q1.current": lambda d: d["i(v2)"]},
    )


@circuit("pmos-high-side-switch", "MOSFET", "A P-channel MOSFET connects a load to the plus side while its gate is low.")
def pmos_switch(c):
    c.part("b1", "battery", voltage=9)
    c.part("q1", "pmos")
    c.part("r1", "resistor", resistance=47)
    c.part("p1", "potentiometer", position=1)
    c.wire("b1.plus q1.source p1.a", "p1.wiper q1.gate", "q1.drain r1.a", "r1.b p1.b b1.minus")
    positions = [1, 0.35, 0.1]
    for k, position in enumerate(positions[1:], 1):
        c.edit(0.01 * k, "p1", "position", position)

    def solve(position):
        """Unknown: current of the load. The potentiometer sets the gate voltage."""
        up = max(position * 1e4, 0.001)
        down = max((1 - position) * 1e4, 0.001)

        def excess(i):
            supply = 9 - SUPPLY * (i + 9 / 1e4)
            return square_law(supply * up / (up + down), supply - 47 * i, 2, 0.2) - i

        i = brentq(excess, 0, 0.19, xtol=1e-16) if position > 0.3 else 0.0
        supply = 9 - SUPPLY * (i + 9 / 1e4)
        return i, supply - 47 * i

    points = np.array([solve(p) for p in positions]).T
    t = [0.005, 0.015, 0.025]
    c.steady("q1.current", t, points[0], scale=0.1)
    c.steady("q1.voltage", t, points[1])
    c.steady("r1.voltage", t, 47 * points[0], scale=9)
    c.source("numeric", "Root of one equation with the square law and all signs reversed. Current and voltage of a P-channel MOSFET count as positive in normal use. Repeated with the level 1 MOSFET of ngspice.")
    c.confirm_points(
        [
            f"v1 e 0 9\nr0 e p 0.01\nr1 p g {max(x * 1e4, 1e-3)}\nr2 g 0 {max((1 - x) * 1e4, 1e-3)}\nm1 d g p p m l=1u w=1u\nr3 d 0 47\n"
            ".model m pmos(level=1 vto=-2 kp=0.2 is=1e-14)"
            for x in positions
        ],
        t,
        {"q1.voltage": lambda d: d["v(p)"] - d["v(d)"], "r1.voltage": lambda d: d["v(d)"]},
    )


@circuit("cmos-inverter", "MOSFET", "An N-channel and a P-channel MOSFET form an inverter.")
def cmos(c):
    c.part("v1", "rail", voltage=5)
    c.part("v2", "rail", voltage=0)
    c.part("gnd1", "ground")
    c.part("q1", "pmos", threshold=1, transconductance=0.01)
    c.part("q2", "nmos", threshold=1, transconductance=0.02)
    c.part("r1", "resistor", resistance=10000)
    c.wire("v1.out q1.source", "v2.out q1.gate q2.gate", "q1.drain q2.drain r1.a", "q2.source r1.b gnd1.point")
    inputs = [0, 1.5, 2, 3, 3.5, 5]
    for k, volt in enumerate(inputs[1:], 1):
        c.edit(0.01 * k, "v2", "voltage", volt)

    def solve(gate):
        supply = 5.0
        for _ in range(30):
            upper = lambda v, e=supply: square_law(e - gate, e - v, 1, 0.01)  # noqa: E731
            excess = lambda v: upper(v) - square_law(gate, v, 1, 0.02) - v / 10000  # noqa: B023, E731
            v = brentq(excess, 0, 5, xtol=1e-15)
            supply = 5 - SUPPLY * upper(v)
        return v, square_law(gate, v, 1, 0.02)

    points = np.array([solve(g) for g in inputs]).T
    points[0][-1] = 0  # the upper transistor is off, so the load discharges the output
    t = [0.01 * k + 0.005 for k in range(len(inputs))]
    c.steady("r1.voltage", t, points[0], scale=5)
    c.steady("q2.current", t, np.where(points[1] < 1e-12, 0, points[1]), scale=0.01)
    c.source("numeric", "Root of I_P = I_N + V/10 kilohm with the square law. The supply falls by 0.01 ohm x I_P. Repeated with the level 1 MOSFET of ngspice.")
    c.confirm_points(
        [
            f"v1 e 0 5\nr0 e p 0.01\nvg g 0 {g}\nm1 o g p p m l=1u w=1u\nm2 o g 0 0 n l=1u w=1u\nr1 o 0 10k\n"
            ".model m pmos(level=1 vto=-1 kp=0.01 is=1e-14)\n.model n nmos(level=1 vto=1 kp=0.02 is=1e-14)"
            for g in inputs
        ],
        t,
        {"r1.voltage": lambda d: d["v(o)"]},
    )


@circuit("relay-driver", "relay with protection diode", "A transistor switches a relay. A diode protects it, and makes the relay let go more slowly.")
def relay_driver(c):
    c.part("s1", "dcSupply", voltage=5)
    c.part("sw1", "switch")
    c.part("r1", "resistor", resistance=1000)
    c.part("q1", "npn")
    c.part("re1", "relaySpdt")
    c.part("d1", "diode")
    c.part("b1", "battery", voltage=9)
    c.part("r2", "resistor", resistance=100)
    c.part("r3", "resistor", resistance=200)
    c.wire("s1.plus sw1.a re1.coilA d1.cathode", "sw1.b r1.a", "r1.b q1.base")
    c.wire("re1.coilB d1.anode q1.collector", "q1.emitter s1.minus")
    c.wire("b1.plus re1.common", "re1.a r2.a", "re1.b r3.a", "r2.b r3.b b1.minus")
    c.edit(0.001, "sw1", "closed", True)
    c.edit(0.031, "sw1", "closed", False)

    def on(_, y):
        """The transistor as a function of the coil current, which is its collector current."""
        i = y[0]

        def residual(x):
            ic, ib = ebers_moll(x[0], x[0] - x[1])
            supply = 5 - SUPPLY * (i + ib)
            return [(supply - x[0]) / (1000 + CONTACT) - ib, ic - i]

        guess[:] = newton(residual, guess, tolerance=1e-13)
        base = (5 - guess[0]) / 1000
        return [(5 - SUPPLY * (i + base) - guess[1] - 70 * i) / 0.1]

    def off(_, y):
        return [-(70 * y[0] + drop(max(y[0], 0), SILICON)) / 0.1]

    guess = np.array([0.6, 0.01])
    first = solve_ivp(on, (0, 0.03), [0], method="DOP853", rtol=1e-9, atol=1e-12, max_step=1e-4, dense_output=True)
    second = solve_ivp(off, (0, 0.02), [first.y[0][-1]], method="Radau", rtol=1e-10, atol=1e-13, max_step=1e-5, dense_output=True)
    pull = brentq(lambda t: first.sol(t)[0] - 0.75 * 5 / 70, 1e-4, 0.03)
    release = brentq(lambda t: second.sol(t)[0] - 0.1 * 5 / 70, 1e-4, 0.015)
    moved, back = 0.001 + pull + 0.005, 0.031 + release + 0.005
    assert 0.0080 < moved < 0.0081 and 0.0381 < back < 0.0383
    t = np.array([0, 0.5, 1.2, 1.5, 2, 2.5, 3.5, 5, 7, 12, 30, 31.2, 31.6, 32, 32.7, 33.5, 34.5, 36, 45]) * 1e-3
    amps = np.where(
        t < 0.001,
        0,
        np.where(t < 0.031, first.sol(np.clip(t - 0.001, 0, 0.03))[0], second.sol(np.clip(t - 0.031, 0, 0.02))[0]),
    )
    amps = np.maximum(amps, 0)
    c.changing("re1.coilCurrent", t, amps, first.y[0].max())
    c.changing("d1.current", t, np.where(t > 0.031, amps, 0), first.y[0][-1])
    slow = [0.0005, 0.0075, 0.0088, 0.03, 0.0375, 0.0395, 0.045]
    c.steady("r2.current", slow, [0, 0, 9 / 100.011, 9 / 100.011, 9 / 100.011, 0, 0], scale=0.09)
    c.steady("r3.current", slow, [9 / 200.011, 9 / 200.011, 0, 0, 0, 9 / 200.011, 9 / 200.011], scale=0.045)
    c.logic("re1.attracted", [0.0005, 0.012, 0.03, 0.045], [0, 1, 1, 0])
    c.source("numeric", f"One coil equation: with the Ebers-Moll transistor while it is on, with the diode afterwards. The coil passes 75% of 71.4 mA after {pull * 1e3:.3f} ms and falls to 10% after {release * 1e3:.3f} ms; the contacts move 5 ms later. The coil current is repeated with ngspice.")
    c.confirm_run(
        "v1 e 0 5\nr0 e p 0.01\nvb s 0 pwl(0 0 1m 0 1.00005m 1 31m 1 31.00005m 0)\nb1 p b i=(v(p)-v(b))*v(s)/1000.001\n"
        f"l1 p x 0.1 ic=0\nr2 x c 70\nq1 c b 0 n\nd1 c p si\n{NPN.format(100)}\n.model si d(is={SILICON!r})\nrg b 0 1e10",
        0.045,
        5e-6,
        {"re1.coilCurrent": lambda d: d["i(l1)"]},
        options=FLOATING,
    )


@circuit("motor-speed-control", "MOSFET", "Pulses on the gate of a MOSFET set the speed of a motor. A diode carries the current between the pulses.")
def pwm_motor(c):
    c.part("b1", "battery", voltage=9)
    c.part("m1", "motor", inductance=0.005)
    c.part("q1", "nmos", maxPower=5, maxCurrent=3)
    c.part("d1", "schottkyDiode", maxCurrent=3)
    c.part("g1", "signalGenerator", waveform="pulse", amplitude=10, frequency=1000, duty=0.6)
    c.part("r1", "resistor", resistance=100000)
    c.wire("b1.plus m1.plus d1.cathode", "m1.minus d1.anode q1.drain", "g1.plus q1.gate r1.a")
    c.wire("q1.source r1.b g1.minus b1.minus")
    dark = 0.01 / math.expm1(0.3 / VT)
    gate = 10 * 1e5 / (1e5 + SUPPLY) - 2

    def held(amps):
        """Drain voltage in the resistive region: 0.2 (u v - v^2/2) = I."""
        return gate - math.sqrt(gate**2 - 10 * amps)

    def on(_, y):
        volts = 9 - SUPPLY * y[0] - held(y[0])
        return [(volts - 5 * y[0] - 0.01 * y[1]) / 0.005, (0.01 * y[0] - 1e-6 * y[1]) / 2e-6]

    def off(_, y):
        i = max(y[0], 0)
        return [(-drop(i, dark) - 5 * i - 0.01 * y[1]) / 0.005, (0.01 * i - 1e-6 * y[1]) / 2e-6]

    times = np.array([0, 0.3, 0.55, 0.8, 1.3, 2.5, 3.8, 5.3, 8.7, 12.2, 15.9, 20.4, 25.5, 30.8, 36.1, 40.3, 45.5, 49.8]) * 1e-3
    y, found, top = np.array([0.0, 0.0]), np.zeros((2, len(times))), np.zeros(2)
    for k in range(100):
        # Each period: 0.6 ms on, 0.4 ms off.
        period, part = divmod(k, 2)
        begin = period * 1e-3 + part * 0.6e-3
        length = 0.4e-3 if part else 0.6e-3
        piece = solve_ivp(off if part else on, (0, length), y, method="DOP853", rtol=1e-10, atol=1e-12, dense_output=True)
        inside = (times >= begin - 1e-12) & (times < begin + length - 1e-12)
        if inside.any():
            found[:, inside] = piece.sol(np.maximum(times[inside] - begin, 0))
        top = np.maximum(top, piece.y.max(axis=1))
        y = piece.y[:, -1]
        assert y[0] > 0.01  # the current never stops, so the diode always takes over
    c.changing("m1.current", times, found[0], top[0])
    c.changing("m1.speed", times, found[1], top[1])
    c.source("numeric", "Current and speed of the motor, solved piece by piece with the DOP853 method (relative error 1e-10): through the MOSFET for 0.6 ms, through the diode for 0.4 ms. Repeated with ngspice.")
    c.confirm_run(
        "v1 e 0 9\nr0 e p 0.01\nr1 p x 5\nl1 x y 5m ic=0\nbk y d v=0.01*v(w)\nbt 0 w i=0.01*i(l1)-1e-6*v(w)\nc1 w 0 2u ic=0\n"
        f"d1 d p sc\nm1 d g 0 0 n l=1u w=1u\nvg g 0 pulse(10 0 0.6m 10n 10n 0.39998m 1m)\n.model sc d(is={dark!r})\n"
        ".model n nmos(level=1 vto=2 kp=0.2 is=1e-14)",
        0.0498,
        2e-6,
        {"m1.current": lambda d: d["i(l1)"], "m1.speed": lambda d: d["v(w)"]},
        options=".options reltol=1e-5 abstol=1e-12 vntol=1e-7 chgtol=1e-16 gmin=1e-12 numdgt=12",
    )


@circuit("night-light", "transistor switch", "A light sensor and a transistor switch on an LED when it gets dark.")
def night_light(c):
    c.part("b1", "battery", voltage=6)
    c.part("r1", "resistor", resistance=22000)
    c.part("ldr1", "ldr", illuminance=500)
    c.part("q1", "npn", gain=250)
    c.part("r2", "resistor", resistance=220)
    c.part("d1", "led", colour="white", forwardVoltage=3.0)
    c.wire("b1.plus r1.a r2.a", "r1.b ldr1.a q1.base", "r2.b d1.anode", "d1.cathode q1.collector", "ldr1.b q1.emitter b1.minus")
    light = [500, 50, 10, 1]
    for k, lux in enumerate(light[1:], 1):
        c.edit(0.01 * k, "ldr1", "illuminance", lux)
    white = 0.02 / math.expm1(3 / (2 * VT))

    def solve(lux):
        sensor = 1 / (1 / (10000 * (lux / 10) ** -0.7) + 1e-6)

        def residual(x):
            ic, ib = ebers_moll(x[0], x[0] - x[1], 250)
            supply = 6 - SUPPLY * (ic + ib + x[0] / sensor)
            led = supply - 220 * ic - x[1]
            return [(supply - x[0]) / 22000 - x[0] / sensor - ib, white * math.expm1(led / (2 * VT)) - ic]

        # First without saturation. This is already exact if hardly any current flows.
        base = brentq(lambda v: (6 - v) / 22000 - v / sensor - ebers_moll(v, -5, 250)[1], 0, 1, xtol=1e-15)
        amps = ebers_moll(base, -5, 250)[0]
        if amps < 1e-9:
            return base, 0, sensor
        amps = min(amps, 0.0125)
        rest = 6 - 220 * amps - 2 * VT * math.log1p(amps / white)
        x = newton(residual, [base, max(rest, 0.1)], tolerance=1e-17)
        return x[0], ebers_moll(x[0], x[0] - x[1], 250)[0], sensor

    points = np.array([solve(lux) for lux in light]).T
    t = [0.005, 0.015, 0.025, 0.035]
    c.steady("q1.basePotential", t, points[0])
    # In bright light only picoamperes flow, far less than anyone could see.
    c.steady("d1.current", t, points[1], scale=0.01)
    c.steady("ldr1.resistance", t, points[2])
    c.source("numeric", "Two node equations with the sensor formula, the Ebers-Moll model and the LED, solved with Newton's method. Repeated with ngspice.")
    c.confirm_points(
        [
            f"v1 e 0 6\nr0 e p 0.01\nr1 p b 22k\nrs b 0 {float(r)!r}\nr2 p x 220\nd1 x k w\nq1 k b 0 n\n{NPN.format(250)}\n.model w d(is={white!r} n=2)"
            for r in points[2]
        ],
        t,
        {"q1.basePotential": lambda d: d["v(b)"], "d1.current": lambda d: (d["v(p)"] - d["v(x)"]) / 220},
    )
