"""Op-amps, comparators, the 555 timer and voltage regulators."""

import math

import numpy as np
from scipy.optimize import brentq

from changing import driven, span
from common import CONTACT, FLOATING, SUPPLY, VT, circuit

GAIN = 1e6  # of the ideal op-amp


@circuit("op-amp-inverting", "op-amp inverting amplifier", "An inverting amplifier with a gain of -10. Its output is cut off at 15 V.")
def inverting(c):
    c.part("g1", "signalGenerator", amplitude=2)
    c.part("r1", "resistor", resistance=1000)
    c.part("r2", "resistor", resistance=10000)
    c.part("u1", "opAmpIdeal")
    c.part("gnd1", "ground")
    c.wire("g1.plus r1.a", "r1.b u1.inMinus r2.a", "r2.b u1.out", "u1.inPlus g1.minus gnd1.point")
    g1, g2 = 1 / (1000 + SUPPLY), 1 / 10000

    def solve(e):
        out = -GAIN * e * g1 / (g1 + g2 + GAIN * g2)
        out = np.clip(out, -15, 15)
        return out, -(e * g1 + out * g2) / (g1 + g2)

    t = np.array([0, 0.3, 0.8, 1.2, 1.6, 2.5, 3.3, 4, 4.6, 5.4, 6.1, 7, 7.5, 8.2, 8.9, 9.6, 10.7, 12.5]) * 1e-3
    out, difference = solve(2 * np.sin(2 * math.pi * 100 * t))
    c.changing("u1.outputVoltage", t, out, 15)
    c.changing("u1.inputDifference", t, difference, solve(2)[1] * -1)
    c.changing("r2.current", t, (-difference - out) / 10000, abs(-solve(2)[1] - solve(2)[0]) / 10000)
    c.source("exact", "Node equation at the inverting input with a gain of 1e6 and the output limited to 15 V. Repeated with ngspice.")
    c.confirm_run(
        "v1 e 0 sin(0 2 100)\nr1 e m 1000.01\nr2 m o 10k\nb1 x 0 v=max(min(-1e6*v(m),15),-15)\nr3 x o 1u",
        0.0125,
        2e-6,
        {"u1.outputVoltage": lambda d: d["v(o)"], "u1.inputDifference": lambda d: -d["v(m)"]},
        options=FLOATING,
        start="",
    )


@circuit("op-amp-non-inverting", "op-amp non-inverting amplifier", "A non-inverting amplifier with a gain of 5.7 at five input voltages.")
def non_inverting(c):
    c.part("v1", "rail", voltage=0.5)
    c.part("u1", "opAmpIdeal", positiveRail=12, negativeRail=-12)
    c.part("r1", "resistor", resistance=10000)
    c.part("r2", "resistor", resistance=47000)
    c.part("gnd1", "ground")
    c.wire("v1.out u1.inPlus", "u1.out r2.a", "r2.b r1.a u1.inMinus", "r1.b gnd1.point")
    inputs = [0.5, 1.8, -1.25, 3, -4]
    for k, volt in enumerate(inputs[1:], 1):
        c.edit(0.01 * k, "v1", "voltage", volt)
    t = [0.01 * k + 0.005 for k in range(5)]
    share = 10000 / 57000
    out = np.clip(np.array(inputs) * GAIN / (1 + GAIN * share), -12, 12)
    c.steady("u1.outputVoltage", t, out)
    c.steady("u1.inPlusPotential", t, inputs)
    c.steady("r1.voltage", t, out * share)
    c.steady("u1.inputDifference", t[3:], (np.array(inputs) - out * share)[3:])
    c.source("exact", "Output = input x 1e6 / (1 + 1e6 x 10/57), limited to 12 V. The input takes no current.")


@circuit("op-amp-buffer", "op-amp follower", "A follower lets a weak divider feed a heavy load. Without it, the voltage collapses.")
def buffer(c):
    c.part("b1", "battery", voltage=9)
    c.part("r1", "resistor", resistance=20000)
    c.part("r2", "resistor", resistance=10000)
    c.part("u1", "opAmpIdeal", negativeRail=0)
    c.part("r3", "resistor", resistance=470)
    c.part("sw1", "switchSpdt")
    c.part("gnd1", "ground")
    c.wire("b1.plus r1.a", "r1.b r2.a u1.inPlus sw1.b", "u1.out u1.inMinus sw1.a", "sw1.common r3.a")
    c.wire("b1.minus r2.b r3.b gnd1.point")
    c.edit(0.01, "sw1", "position", "b")
    free = 9 * 10000 / (30000 + SUPPLY)
    out = free * GAIN / (1 + GAIN)
    load = 470 + CONTACT
    pulled = 1 / (1 / load + 1 / 10000)
    low = 9 * pulled / (20000 + SUPPLY + pulled)
    t = [0.005, 0.015]
    c.steady("r3.voltage", t, [out * 470 / load, low * 470 / load])
    c.steady("r2.voltage", t, [free, low])
    c.steady("u1.outputVoltage", t, [out, low * GAIN / (1 + GAIN)])
    c.source("exact", "Voltage dividers: 3 V behind the follower, but 20 kilohm against 10 kilohm || 470 ohm without it.")


@circuit("op-amp-summing", "op-amp inverting amplifier", "A summing amplifier adds three voltages with different weights.")
def summing(c):
    volts = {"v1": (1, 10000), "v2": (2, 20000), "v3": (-1.5, 40000)}
    c.part("u1", "opAmpIdeal")
    c.part("r4", "resistor", resistance=20000)
    c.part("gnd1", "ground")
    for k, (name, (volt, r)) in enumerate(volts.items(), 1):
        c.part(name, "rail", voltage=volt)
        c.part(f"r{k}", "resistor", resistance=r)
        c.wire(f"{name}.out r{k}.a", f"r{k}.b u1.inMinus")
    c.wire("u1.inMinus r4.a", "r4.b u1.out", "u1.inPlus gnd1.point")
    c.edit(0.01, "v2", "voltage", -3)

    def solve(values):
        g = [1 / (r + SUPPLY) for _, r in volts.values()]
        total = sum(v * x for v, x in zip(values, g))
        return -GAIN * total / (sum(g) + 1 / 20000 + GAIN / 20000)

    t = [0.005, 0.015]
    out = [solve([1, 2, -1.5]), solve([1, -3, -1.5])]
    c.steady("u1.outputVoltage", t, out)
    c.steady("r2.current", t, [2 / 20000.01, -3 / 20000.01])
    c.source("exact", "Output = -(20/10 V1 + 20/20 V2 + 20/40 V3) = -3.25 V, then 1.75 V, with a gain of 1e6.")


@circuit("op-amp-difference", "op-amp difference amplifier", "A difference amplifier enlarges the difference of a bridge and ignores what both sides share.")
def difference(c):
    c.part("b1", "battery", voltage=5)
    c.part("r1", "resistor", resistance=1000)
    c.part("r2", "resistor", resistance=1000)
    c.part("r3", "resistor", resistance=1000)
    c.part("th1", "ptcThermistor", temperature=298.15)
    c.part("r4", "resistor", resistance=10000)
    c.part("r5", "resistor", resistance=10000)
    c.part("r6", "resistor", resistance=100000)
    c.part("r7", "resistor", resistance=100000)
    c.part("u1", "opAmpIdeal")
    c.part("gnd1", "ground")
    c.wire("b1.plus r1.a r3.a", "r1.b r2.a r4.a", "r3.b th1.a r5.a", "r2.b th1.b b1.minus r7.b gnd1.point")
    c.wire("r4.b u1.inMinus r6.a", "r6.b u1.out", "r5.b u1.inPlus r7.a")
    kelvin = [298.15, 308.15, 288.15]
    for k, temperature in enumerate(kelvin[1:], 1):
        c.edit(0.01 * k, "th1", "temperature", temperature)
    out, nets = [], []
    for temperature in kelvin:
        d = temperature - 298.15
        sensor = 1000 * (1 + 7.874e-3 * d + 1.874e-5 * d * d)
        # Unknown: supply, left, right, minus input, plus input, output.
        m, b = np.zeros((6, 6)), np.zeros(6)

        def join(i, j, ohms, m=m):
            for a, z in ((i, j), (j, i)):
                if a is not None:
                    m[a][a] += 1 / ohms
                    if z is not None:
                        m[a][z] -= 1 / ohms

        join(0, None, SUPPLY)
        b[0] = 5 / SUPPLY
        for i, j, ohms in ((0, 1, 1e3), (1, None, 1e3), (0, 2, 1e3), (2, None, sensor), (1, 3, 1e4), (2, 4, 1e4), (3, 5, 1e5), (4, None, 1e5)):
            join(i, j, ohms)
        m[5] = [0, 0, 0, GAIN, -GAIN, 1]
        out.append(np.linalg.solve(m, b)[5])
        nets.append(
            f"v1 e 0 5\nr0 e p 0.01\nr1 p l 1k\nr2 l 0 1k\nr3 p r 1k\nrt r 0 {sensor}\nr4 l m 10k\nr5 r q 10k\nr6 m o 100k\nr7 q 0 100k\ne1 o 0 q m 1e6"
        )
    out[0] = 0
    t = [0.005, 0.015, 0.025]
    c.steady("u1.outputVoltage", t, out, scale=1)
    c.source("exact", "Six linear equations: the bridge, the four resistors around the op-amp and its gain of 1e6. Repeated with ngspice.")
    c.confirm_points(nets, t, {"u1.outputVoltage": lambda d: d["v(o)"]})


@circuit("op-amp-integrator", "op-amp integrator", "An integrator turns a square wave into a triangle.")
def integrator(c):
    c.part("g1", "signalGenerator", waveform="square", amplitude=1)
    c.part("r1", "resistor", resistance=10000)
    c.part("c1", "capacitor", capacitance=1e-7)
    c.part("u1", "opAmpIdeal")
    c.part("gnd1", "ground")
    c.wire("g1.plus r1.a", "r1.b u1.inMinus c1.a", "c1.b u1.out", "u1.inPlus g1.minus gnd1.point")
    # The minus input follows (1 + A) RC dv/dt = e - v, and the output is -A v.
    tau = (1 + GAIN) * (10000 + SUPPLY) * 1e-7
    t = np.array([0, 0.5, 1.2, 2.5, 4, 4.9, 5.3, 6.6, 8, 9.7, 10.4, 12, 14.8, 16.5, 19, 22, 24]) * 1e-3

    def out(moment):
        v, start = 0.0, 0.0
        for k in range(int(moment / 0.005 + 1e-9) + 1):
            e = 1 if k % 2 == 0 else -1
            stop = min(moment, start + 0.005)
            v = e + (v - e) * math.exp(-(stop - start) / tau)
            start = stop
        return -GAIN * v

    volts = np.array([out(m) for m in t])
    c.changing("u1.outputVoltage", t, volts, abs(out(0.005)))
    c.changing("c1.voltage", t, -volts * (1 + 1 / GAIN), abs(out(0.005)) * (1 + 1 / GAIN))
    c.source("exact", "Slope = 1 V / (10 kilohm x 0.1 uF) = 1000 V/s, with a gain of 1e6. Repeated with ngspice.")
    edges = "0 1 " + " ".join(f"{5 * k}m {1 if k % 2 else -1} {5 * k + 0.00001}m {-1 if k % 2 else 1}" for k in range(1, 5))
    c.confirm_run(
        f"v1 e 0 pwl({edges})\nr1 e m 10000.01\nc1 m o 100n ic=0\ne1 o 0 0 m 1e6",
        0.024,
        2e-6,
        {"u1.outputVoltage": lambda d: d["v(o)"]},
        options=FLOATING,
    )


@circuit("op-amp-schmitt-trigger", "op-amp with positive feedback", "With positive feedback the output jumps between the rails at two different input voltages.")
def schmitt(c):
    c.part("ac1", "acSupply", rmsVoltage=8, phase=90)
    c.part("u1", "opAmpIdeal")
    c.part("r1", "resistor", resistance=10000)
    c.part("r2", "resistor", resistance=20000)
    c.part("gnd1", "ground")
    c.wire("ac1.plus u1.inMinus", "u1.out r2.a", "r2.b r1.a u1.inPlus", "r1.b ac1.minus gnd1.point")
    # The input starts at its peak of 11.3 V, so the output can only start low.
    peak = 8 * math.sqrt(2)
    t = np.array([0, 2, 4, 6, 6.3, 6.9, 8, 11, 14, 16.2, 17, 20, 23, 26, 27, 33, 36.2, 36.9, 38]) * 1e-3
    # Falling input: up at -5 V. Rising input: down at +5 V.
    flips = [0.01 - math.acos(5 / peak) / (100 * math.pi) + 0.01 * k for k in range(4)]
    state = np.array([sum(m > f for f in flips) % 2 for m in t])
    assert min(abs(m - f) for m in t for f in flips) > 1e-4, flips
    out = np.where(state == 1, 15, -15)
    c.steady("u1.outputVoltage", t, out)
    c.steady("r1.voltage", t, out / 3)
    c.changing("u1.inMinusPotential", t, peak * np.cos(100 * math.pi * t), peak)
    c.source("exact", f"The plus input sits at a third of the output, 5 V or -5 V. The output changes when the input passes it: at {', '.join(f'{f * 1e3:.3f}' for f in flips)} ms.")


@circuit("op-amp-oscillator", "op-amp with positive feedback", "A relaxation oscillator: a capacitor charges and discharges between two thresholds.")
def oscillator(c):
    c.part("u1", "opAmpIdeal", positiveRail=12, negativeRail=-12)
    c.part("r1", "resistor", resistance=100000)
    c.part("c1", "capacitor", capacitance=1e-7, initialVoltage=8)
    c.part("r2", "resistor", resistance=10000)
    c.part("r3", "resistor", resistance=10000)
    c.part("gnd1", "ground")
    c.wire("u1.out r1.a r2.a", "r1.b c1.a u1.inMinus", "r2.b r3.a u1.inPlus", "c1.b r3.b gnd1.point")
    tau = 0.01
    # It starts above the upper threshold of 6 V, so the output starts low.
    flips, start = [tau * math.log((8 + 12) / (12 - 6))], 8.0
    while flips[-1] < 0.08:
        flips.append(flips[-1] + tau * math.log(3))
    t = np.array([0, 2, 5, 9, 11, 13, 16, 20, 22, 24.5, 28, 32, 36, 41, 45.8, 50, 54.5, 58, 65, 70]) * 1e-3
    volts, out = [], []
    for m in t:
        k = sum(m > f for f in flips)
        begin, v0 = (0, start) if k == 0 else (flips[k - 1], -6 if k % 2 == 1 else 6)
        goal = -12 if k % 2 == 0 else 12
        volts.append(goal + (v0 - goal) * math.exp(-(m - begin) / tau))
        out.append(goal)
    assert min(abs(m - f) for m in t for f in flips) > 2.5e-4, flips
    c.changing("c1.voltage", t, volts, 8)
    c.steady("u1.outputVoltage", t, out)
    c.source("exact", "Exponentials with RC = 10 ms towards +12 V or -12 V. The output changes at +6 V and -6 V, so the period is 2 RC ln 3 = 21.97 ms. Repeated with ngspice and a switch with hysteresis.")
    # A switch that closes above 6 V and opens below -6 V has the same thresholds.
    c.confirm_run(
        "c1 m 0 100n ic=8\nr1 o m 100k\nv1 h 0 12\nr2 h o 1\ns1 o l m 0 cmp on\nv2 l 0 -12\n.model cmp sw(vt=0 vh=6 ron=1u roff=1e12)",
        0.07,
        2e-6,
        {"c1.voltage": lambda d: d["v(m)"]},
        options=FLOATING,
    )


@circuit("op-amp-limited-bandwidth", "real op-amp", "A real op-amp with a gain of 101 at 10 kHz, where it is already too slow.")
def bandwidth(c):
    c.part("g1", "signalGenerator", amplitude=0.02, frequency=10000)
    c.part("u1", "opAmp")
    c.part("r1", "resistor", resistance=1000)
    c.part("r2", "resistor", resistance=100000)
    c.part("r3", "resistor", resistance=10000)
    c.part("gnd1", "ground")
    c.wire("g1.plus u1.inPlus", "u1.inMinus r1.a r2.a", "r2.b u1.out r3.a", "r1.b r3.b g1.minus gnd1.point")

    def network(y, e):
        """Plus input, minus input and output for a given inner voltage y."""
        g = 1 / 2e6
        m = [
            [1 / SUPPLY + g, -g, 0],
            [-g, g + 1 / 1000 + 1 / 1e5, -1 / 1e5],
            [0, -1 / 1e5, 1 / 1e5 + 1 / 1e4 + 1 / 75],
        ]
        return np.linalg.solve(m, [e / SUPPLY, 0, y / 75])

    w = 2 * math.pi * 1e6
    from_y, from_e = network(1, 0), network(0, 1)
    a = w * (from_y[0] - from_y[1]) - w / 2e5
    b = w * (from_e[0] - from_e[1])
    at, _ = driven([[a]], [b * 0.02], 2 * math.pi * 1e4, 0, [0])
    t = np.array([0, 5, 12, 20, 27, 35, 45, 52, 60, 72, 80, 95, 110, 125, 150, 170, 200, 240, 290, 330]) * 1e-6
    y = at(t)[0]
    drive = 0.02 * np.sin(2 * math.pi * 1e4 * t)
    out = from_y[2] * y + from_e[2] * drive
    top = from_y[2] * span(at, 3.3e-4, 33001)[0]
    c.changing("u1.outputVoltage", t, out, top)
    c.source("exact", "Three node equations and dy/dt = 2 pi x 1 MHz (v+ - v-) - (2 pi x 1 MHz / 200000) y, driven by a sine wave. Repeated with ngspice.")
    c.confirm_run(
        "v1 e 0 sin(0 20m 10k)\nr0 e p 0.01\nr1 m 0 1k\nr2 m o 100k\nr3 o 0 10k\nri p m 2meg\n"
        f"b1 0 y i={w!r}*(v(p)-v(m))-{w / 2e5!r}*v(y)\nc1 y 0 1 ic=0\nb2 z 0 v=v(y)\nro z o 75",
        3.3e-4,
        5e-8,
        {"u1.outputVoltage": lambda d: d["v(o)"]},
        options=".options reltol=1e-7 abstol=1e-12 vntol=1e-9 chgtol=1e-16 numdgt=12",
    )


@circuit("op-amp-slew-rate", "real op-amp", "A follower with a slow op-amp cannot keep up with a square wave.")
def slew(c):
    c.part("g1", "signalGenerator", waveform="square", amplitude=5)
    c.part("u1", "opAmp", slewRate=5000, gainBandwidth=2000, inputResistance=1e9, outputResistance=0.001)
    c.part("r1", "resistor", resistance=10000)
    c.part("gnd1", "ground")
    c.wire("g1.plus u1.inPlus", "u1.inMinus u1.out r1.a", "r1.b g1.minus gnd1.point")
    w = 2 * math.pi * 2000
    # Out = y x share, a hair below y because of 0.001 ohm.
    share = 10000 / 10000.001
    rate, goal = w * (share + 1 / 2e5), 1 / (share + 1 / 2e5)

    def out(moment):
        y, start, k = 0.0, 0.0, 0
        while True:
            e = 5 if k % 2 == 0 else -5
            stop = min(moment, 0.005 * (k + 1))
            left = stop - start
            # Full speed until rate x (goal - y) = 5000 V/s, then an exponential.
            gap = e * goal - y
            sign = math.copysign(1, gap)
            ramp = max(abs(gap) - 5000 / rate, 0) / 5000
            straight = min(ramp, left)
            y += sign * 5000 * straight
            y = e * goal + (y - e * goal) * math.exp(-rate * (left - straight))
            if stop >= moment:
                return y * share
            start, k = stop, k + 1

    t = np.array([0, 0.2, 0.5, 0.8, 1, 1.2, 1.5, 3, 4.9, 5.4, 6, 6.6, 7, 7.2, 8, 10.5, 11.5, 12.1, 13]) * 1e-3
    c.changing("u1.outputVoltage", t, [out(m) for m in t], max(abs(out(m)) for m in np.linspace(0, 0.013, 1301)))
    c.source("exact", "A straight line of 5000 V/s until 2 pi x 2 kHz x (what is missing) falls below that, then an exponential. Repeated with ngspice.")
    edges = "0 5 5m 5 5.00001m -5 10m -5 10.00001m 5"
    c.confirm_run(
        f"v1 p 0 pwl({edges})\nb1 0 y i=max(min({w!r}*(v(p)-v(y)*{share!r})-{w / 2e5!r}*v(y),5000),-5000)\nc1 y 0 1 ic=0\nr1 y 0 1e12",
        0.013,
        1e-6,
        {"u1.outputVoltage": lambda d: d["v(y)"] * share},
        options=FLOATING,
    )


@circuit("op-amp-output-limits", "real op-amp", "A real op-amp with a small load: its output resistance matters only once it reaches the rail.")
def limits(c):
    c.part("v1", "rail", voltage=0.4)
    c.part("u1", "opAmp", openLoopGain=1000)
    c.part("r1", "resistor", resistance=1000)
    c.part("r2", "resistor", resistance=9000)
    c.part("r3", "resistor", resistance=600)
    c.part("gnd1", "ground")
    c.wire("v1.out u1.inPlus", "u1.inMinus r1.a r2.a", "r2.b u1.out r3.a", "r1.b r3.b gnd1.point")
    inputs = [0.4, -1, 2]
    for k, volt in enumerate(inputs[1:], 1):
        c.edit(0.01 * k, "v1", "voltage", volt)
    out, difference, nets = [], [], []
    for e in inputs:
        # Unknown: plus input, minus input, output, inner voltage y.
        g = 1 / 2e6
        m = [
            [1 / SUPPLY + g, -g, 0, 0],
            [-g, g + 1 / 1000 + 1 / 9000, -1 / 9000, 0],
            [0, -1 / 9000, 1 / 9000 + 1 / 600 + 1 / 75, -1 / 75],
            [-1000, 1000, 0, 1],
        ]
        p, q, o, y = np.linalg.solve(m, [e / SUPPLY, 0, 0, 0])
        if abs(y) > 15:
            m[3] = [0, 0, 0, 1]
            p, q, o, y = np.linalg.solve(m, [e / SUPPLY, 0, 0, math.copysign(15, y)])
        out.append(o)
        difference.append(p - q)
        nets.append(
            f"v1 e 0 {e}\nr0 e p 0.01\nr1 m 0 1k\nr2 m o 9k\nr3 o 0 600\nri p m 2meg\nb1 y 0 v=max(min(1000*(v(p)-v(m)),15),-15)\nro y o 75"
        )
    t = [0.005, 0.015, 0.025]
    c.steady("u1.outputVoltage", t, out)
    c.steady("u1.inputDifference", t, difference)
    c.source("exact", "Four linear equations with y = 1000 (v+ - v-), or y = 15 V once it would go beyond the rail. Repeated with ngspice.")
    c.confirm_points(nets, t, {"u1.outputVoltage": lambda d: d["v(o)"], "u1.inputDifference": lambda d: d["v(p)"] - d["v(m)"]})


@circuit("comparator-light-switch", "comparator with LDR", "A light sensor and a comparator switch on an LED in the dark.")
def light_switch(c):
    c.part("b1", "battery", voltage=5)
    c.part("r1", "resistor", resistance=4700)
    c.part("ldr1", "ldr", illuminance=300)
    c.part("p1", "potentiometer", position=0.6)
    c.part("u1", "comparator")
    c.part("r2", "resistor", resistance=150)
    c.part("d1", "led")
    c.part("gnd1", "ground")
    c.wire("b1.plus r1.a p1.a", "r1.b ldr1.a u1.inPlus", "p1.wiper u1.inMinus", "u1.out r2.a", "r2.b d1.anode")
    c.wire("ldr1.b p1.b d1.cathode b1.minus gnd1.point")
    light = [300, 20, 40, 100, 1]
    for k, lux in enumerate(light[1:], 1):
        c.edit(0.01 * k, "ldr1", "illuminance", lux)
    sensor = 1 / (1 / (10000 * (np.array(light) / 10) ** -0.7) + 1e-6)
    drawn = 1 / (1 / (4700 + sensor) + 1 / 10000)
    supply = 5 * drawn / (drawn + SUPPLY)
    gap = supply * (sensor / (4700 + sensor) - 0.4)
    assert np.abs(gap).min() > 0.05
    red = 0.02 / math.expm1(2 / (2 * VT))
    amps = brentq(lambda i: 2 * VT * math.log1p(i / red) + 200 * i - 5, 0, 0.025, xtol=1e-17)
    t = [0.01 * k + 0.005 for k in range(5)]
    c.logic("u1.out", t, gap > 0)
    c.steady("u1.inputDifference", t, gap)
    c.steady("d1.current", t, np.where(gap > 0, amps, 0), scale=0.015)
    c.steady("u1.outputVoltage", t, np.where(gap > 0, 5 - 50 * amps, 0), scale=5)
    c.source("exact", "Two dividers. The LED current is the root of 5 V = 2 V_T ln(1 + I/I_S) + (150 + 50) I. The LED current is repeated with ngspice.")
    net = f"v1 e 0 5\nr1 e x 200\nd1 x 0 red\n.model red d(is={red!r} n=2)"
    run = c.spice.run([f"* led\n.options reltol=1e-9\n{net}\n.op\n.end"])[0]
    c.confirm("ngspice", "d1.current", [t[1]], [(5 - run["v(x)"][-1]) / 200])


@circuit("comparator-pulse-width", "comparator", "A comparator turns a triangle and a set voltage into pulses. A filter turns them back into a voltage.")
def pulse_width(c):
    c.part("g1", "signalGenerator", waveform="triangle")
    c.part("v1", "rail", voltage=2)
    c.part("u1", "comparator", positiveRail=10)
    c.part("r1", "resistor", resistance=10000)
    c.part("c1", "capacitor", capacitance=1e-6)
    c.part("gnd1", "ground")
    c.wire("g1.plus u1.inPlus", "v1.out u1.inMinus", "u1.out r1.a", "r1.b c1.a", "c1.b g1.minus gnd1.point")
    # Slope 2000 V/s. Up at 2.0025 V while rising, down at 1.9975 V while falling, 1 us later.
    up = [0.01 * k + 2.0025 / 2000 + 1e-6 for k in range(6)]
    down = [0.01 * k + 0.005 - 1.9975 / 2000 + 1e-6 for k in range(6)]
    tau = 10050 * 1e-6
    t = np.array([0, 0.5, 1.1, 2, 3, 3.9, 4.3, 6, 9, 10.5, 12, 13.8, 17, 20.9, 22.5, 25, 31.5, 33.5, 38, 43, 48, 55]) * 1e-3
    events = sorted([(m, 10) for m in up] + [(m, 0) for m in down])
    assert min(abs(m - e) for m in t for e, _ in events) > 5e-5

    def at(moment):
        v, now, goal = 0.0, 0.0, 0
        for when, level in events:
            if when > moment:
                break
            v = goal + (v - goal) * math.exp(-(when - now) / tau)
            now, goal = when, level
        return goal + (v - goal) * math.exp(-(moment - now) / tau), goal

    volts, high = np.array([at(m) for m in t]).T
    c.logic("u1.out", t, high > 0)
    c.changing("c1.voltage", t, volts, max(at(m)[0] for m in down if m <= 0.055))
    c.changing("u1.outputVoltage", t, high + (volts - high) * 50 / 10050, 10)
    c.source("exact", "The triangle passes 2 V + 2.5 mV while rising and 2 V - 2.5 mV while falling, and the output follows 1 us later. Exponentials with 10.05 kilohm x 1 uF. Repeated with ngspice.")
    edges = "0 0 " + " ".join(f"{m!r} {10 - level} {m + 1e-9!r} {level}" for m, level in events)
    c.confirm_run(
        f"v1 e 0 pwl({edges})\nr1 e q 10050\nc1 q 0 1u ic=0", 0.055, 5e-6, {"c1.voltage": lambda d: d["v(q)"]}
    )


@circuit("comparator-hysteresis", "comparator", "A comparator with much hysteresis and a long delay switches late in both directions.")
def hysteresis(c):
    c.part("g1", "signalGenerator", amplitude=2, frequency=10)
    c.part("u1", "comparator", positiveRail=5, negativeRail=-5, hysteresis=2, delay=0.004)
    c.part("r1", "resistor", resistance=200)
    c.part("gnd1", "ground")
    c.wire("g1.plus u1.inPlus", "u1.inMinus g1.minus r1.b gnd1.point", "u1.out r1.a")
    # 2 V sin(wt) passes 1 V after 1/12 of a period, and -1 V after 7/12.
    up = [0.1 * k + 0.1 / 12 + 0.004 for k in range(3)]
    down = [0.1 * k + 0.7 / 12 + 0.004 for k in range(3)]
    t = np.array([0, 5, 9, 12, 12.7, 30, 45, 55, 59, 62, 62.7, 80, 100, 111, 113, 140, 161, 163, 200, 213]) * 1e-3
    high = np.array([sum(m > x for x in up) - sum(m > x for x in down) for m in t])
    c.logic("u1.out", t, high)
    c.steady("r1.voltage", t, np.where(high == 1, 4, -4))
    c.changing("u1.inputDifference", t, 2 * np.sin(20 * math.pi * t), 2)
    c.source("exact", "The output changes 4 ms after the input passes +1 V or -1 V, at 12.333 ms, 62.333 ms and so on. It starts low because the input starts at 0. 5 V behind 50 ohm gives 4 V across 200 ohm.")


@circuit("timer-555-astable", "555 astable", "A 555 timer makes a square wave with two resistors and a capacitor.")
def astable(c):
    c.part("b1", "battery", voltage=9)
    c.part("u1", "timer555")
    c.part("r1", "resistor", resistance=10000)
    c.part("r2", "resistor", resistance=47000)
    c.part("c1", "capacitor", capacitance=1e-6)
    c.part("r3", "resistor", resistance=990)
    c.wire("b1.plus u1.vcc r1.a", "r1.b r2.a u1.discharge", "r2.b c1.a u1.trigger u1.threshold", "u1.out r3.a")
    c.wire("c1.b r3.b u1.gnd b1.minus")
    late = 1e-7  # reaction time
    rise, fall = 57000e-6, (47000 + 1 / (1 / 10000 + 1 / 10)) * 1e-6
    floor = 9 * 10 / 10010
    # Each piece: start, first voltage, goal, time constant, output.
    pieces, now, v = [(0.0, 0.0, floor, fall, 0)], late, 0.0
    v = floor * (1 - math.exp(-late / fall))
    while now < 0.35:
        pieces.append((now, v, 9, rise, 1))
        length = rise * math.log((9 - v) / 3) + late
        v, now = 9 + (v - 9) * math.exp(-length / rise), now + length
        pieces.append((now, v, floor, fall, 0))
        length = fall * math.log((v - floor) / (3 - floor)) + late
        v, now = floor + (v - floor) * math.exp(-length / fall), now + length

    def at(moment):
        start, first, goal, tau, high = [p for p in pieces if p[0] <= moment][-1]
        return goal + (first - goal) * math.exp(-(moment - start) / tau), high

    t = np.array([0.001, 0.01, 0.025, 0.045, 0.058, 0.067, 0.075, 0.085, 0.09, 0.1, 0.115, 0.13, 0.14, 0.155, 0.17, 0.19, 0.205, 0.218, 0.232, 0.25, 0.27])
    assert min(abs(m - p[0]) for m in t for p in pieces[1:]) > 5e-4, [p[0] for p in pieces]
    volts, high = np.array([at(m) for m in t]).T
    c.changing("c1.voltage", t, volts, max(p[1] for p in pieces))
    c.logic("u1.out", t, high)
    c.steady("r3.voltage", t, high * 9 * 0.99, scale=9)
    c.source("exact", "The capacitor charges to 6 V through 57 kilohm and discharges to 3 V through 47 kilohm, towards the 9 mV that 10 ohm leaves against 10 kilohm. Each change comes 100 ns late. Repeated with ngspice and a switch with hysteresis. The 0.01 ohm of the battery changes less than 0.002%.")
    c.confirm_run(
        "v1 p 0 9\nr1 p x 10k\nr2 x q 47k\nc1 q 0 1u ic=0\ns1 x 0 q 0 timer off\n.model timer sw(vt=4.5 vh=1.5 ron=10 roff=1e12)",
        0.27,
        2e-6,
        {"c1.voltage": lambda d: d["v(q)"]},
        options=FLOATING,
    )


@circuit("timer-555-monostable", "555 monostable", "A push button starts one long pulse of a 555 timer.")
def monostable(c):
    c.part("b1", "battery", voltage=6)
    c.part("u1", "timer555")
    c.part("r1", "resistor", resistance=10000)
    c.part("pm1", "pushToMake")
    c.part("r2", "resistor", resistance=100000)
    c.part("c1", "electrolyticCapacitor", capacitance=1e-6)
    c.part("r3", "resistor", resistance=590)
    c.wire("b1.plus u1.vcc r1.a r2.a", "r1.b pm1.a u1.trigger", "r2.b c1.plus u1.discharge u1.threshold", "u1.out r3.a")
    c.wire("pm1.b c1.minus r3.b u1.gnd b1.minus")
    c.edit(0.02, "pm1", "pressed", True)
    c.edit(0.03, "pm1", "pressed", False)
    c.edit(0.06, "pm1", "pressed", True)  # too early to matter
    c.edit(0.065, "pm1", "pressed", False)
    c.edit(0.18, "pm1", "pressed", True)
    c.edit(0.19, "pm1", "pressed", False)
    rest = 6 * 10 / 100010
    length = 0.1 * math.log((6 - rest) / 2) + 1e-7
    on = [0.02 + 1e-7, 0.18 + 1e-7]
    t = np.array([0.001, 0.019, 0.021, 0.028, 0.04, 0.059, 0.062, 0.08, 0.1, 0.12, 0.129, 0.131, 0.15, 0.179, 0.185, 0.21, 0.25, 0.288, 0.292, 0.31])
    high = np.array([any(s < m < s + length for s in on) for m in t])
    assert min(abs(m - s - x) for m in t for s in on for x in (0, length)) > 5e-4, length
    start = np.where(t > on[1], on[1], on[0])
    # The capacitor empties within microseconds through 10 ohm.
    volts = np.where(high, 6 + (rest - 6) * np.exp(-(t - start) / 0.1), rest)
    c.changing("c1.voltage", t, volts, 6 + (rest - 6) * math.exp(-length / 0.1))
    c.logic("u1.out", t, high)
    c.steady("r3.voltage", t, np.where(high, 6 * 0.59 / 0.6, 0), scale=6)
    c.source("exact", f"The capacitor charges from almost 0 to 4 V through 100 kilohm, which takes 0.1 s x ln 3 = {length:.5f} s. A second push during the pulse changes nothing.")


@circuit("timer-555-control-and-reset", "555 inputs", "The control point moves both thresholds of a 555 timer, and the reset point overrules them.")
def timer_inputs(c):
    c.part("b1", "battery", voltage=9)
    c.part("u1", "timer555")
    c.part("r1", "resistor", resistance=10000)
    c.part("s1", "dcSupply", voltage=1)
    c.part("sw1", "switch")
    c.part("r2", "resistor", resistance=440)
    c.part("vm1", "voltmeter", internalResistance=1e9)
    c.wire("b1.plus u1.vcc", "u1.control r1.a vm1.a", "s1.plus u1.trigger u1.threshold", "u1.reset sw1.a", "u1.out r2.a")
    c.wire("r1.b vm1.b s1.minus sw1.b r2.b u1.gnd b1.minus")
    # 10 kilohm in parallel with the lower two resistors: V_c = 9 x 5/(5 + 5) = 4.5 V.
    steps = [(1, 0), (3, 0), (4.3, 0), (4.7, 0), (3, 0), (2.4, 0), (2.1, 0), (2.1, 1), (2.1, 0), (3, 0), (3, 1), (3, 0)]
    expected = [1, 1, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0]
    for k in range(1, len(steps)):
        if steps[k][0] != steps[k - 1][0]:
            c.edit(0.01 * k, "s1", "voltage", steps[k][0])
        if steps[k][1] != steps[k - 1][1]:
            c.edit(0.01 * k, "sw1", "closed", bool(steps[k][1]))
    t = [0.01 * k + 0.005 for k in range(len(steps))]
    c.logic("u1.out", t, expected)
    c.steady("r2.voltage", t, np.array(expected) * 9 * 440 / 450, scale=9)
    c.steady("vm1.voltage", t, [4.5] * len(t))
    c.source("logic", "The control point lies at 9 V x 5/(5 + 10 || 10) = 4.5 V. Below 2.25 V the output is set, above 4.5 V it is cleared, in between it keeps its state. A closed switch holds the reset point at 0 V.")


@circuit("voltage-regulator", "voltage regulator", "A 5 V regulator with a normal load, too little input and too much load.")
def regulator(c):
    c.part("s1", "dcSupply", voltage=12)
    c.part("u1", "voltageRegulator")
    c.part("r1", "resistor", resistance=20, maxPower=50)
    c.wire("s1.plus u1.input", "u1.output r1.a", "u1.gnd r1.b s1.minus")
    states = [(12, 20), (12, 100), (8, 100), (6, 100), (1.5, 100), (12, 2)]
    for k in range(1, len(states)):
        for index, (part, prop) in enumerate((("s1", "voltage"), ("r1", "resistance"))):
            if states[k][index] != states[k - 1][index]:
                c.edit(0.01 * k, part, prop, states[k][index])
    out, amps, taken, heat = [], [], [], []
    for e, r in states:
        inside = e
        for _ in range(60):
            target = min(5, inside - 2)
            i = min(max(100 * target / (1 + 100 * r), 0), 1.5)
            own = 0.005 * min(1, max(inside, 0))
            inside = e - SUPPLY * (i + own)
        out.append(i * r)
        amps.append(i)
        taken.append(i + own)
        heat.append(inside * (i + own) - i * i * r)
    t = [0.01 * k + 0.005 for k in range(len(states))]
    c.steady("u1.voltage", t, out, scale=5)
    c.steady("u1.current", t, amps, scale=0.05)
    c.steady("s1.current", t, taken)
    c.steady("u1.power", t, heat)
    c.source("exact", "I = 100 S x (V_t - V) with V_t = min(5 V, V_in - 2 V), between 0 and 1.5 A. The input current is 5 mA larger. V_in = E - 0.01 ohm x input current.")


@circuit("op-amp-input-resistance", "real op-amp", "A real op-amp without feedback: its input resistance shares the voltage with a large resistor.")
def input_resistance(c):
    c.part("v1", "rail", voltage=1)
    c.part("u1", "opAmp")
    c.part("r1", "resistor", resistance=1e6)
    c.part("r2", "resistor", resistance=300)
    c.part("gnd1", "ground")
    c.wire("v1.out r1.a", "r1.b u1.inPlus", "u1.inMinus r2.b gnd1.point", "u1.out r2.a")
    c.edit(0.01, "v1", "voltage", -2)
    t = [0.005, 0.015]
    c.steady("u1.inputDifference", t, [2 / 3, -4 / 3])
    c.steady("r1.current", t, [1 / 3e6, -2 / 3e6])
    c.steady("u1.outputVoltage", t, [12, -12])
    c.source("exact", "2 megohm of the op-amp in series with 1 megohm. The output is at the rail of 15 V behind 75 ohm, so 300 ohm get 12 V.")
