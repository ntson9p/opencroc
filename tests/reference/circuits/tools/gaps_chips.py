"""Diodes, MOSFETs and analogue chips: other values, starts with positive feedback, reaction times."""

import math

import numpy as np
from scipy.optimize import brentq

from common import CONTACT, FLOATING, SUPPLY, VT, circuit
from diodes import drop, saturation, through, zener_amps, zener_spice
from transistors import DARK, square_law

GAIN = 1e6  # of the ideal op-amp


@circuit("diodes-with-other-forward-voltages", "current-voltage curve", "Four kinds of diode with other forward voltages, twice forwards and once in reverse.")
def forward_voltages(c):
    c.part("g1", "signalGenerator", waveform="square", amplitude=0, offset=2.1, internalResistance=0)
    c.part("d1", "diode", forwardVoltage=0.55)
    c.part("d2", "schottkyDiode", forwardVoltage=0.24)
    c.part("d3", "zenerDiode", forwardVoltage=0.66, zenerVoltage=3.9)
    c.part("d4", "led", colour="orange", forwardVoltage=1.7)
    ohms = {"d1": 120, "d2": 270, "d3": 330, "d4": 91}
    for k, (name, r) in enumerate(ohms.items(), 1):
        c.part(f"r{k}", "resistor", resistance=r)
        c.wire(f"g1.plus r{k}.a", f"r{k}.b {name}.anode", f"{name}.cathode g1.minus")
    volts = [2.1, 3.5, -4.6]
    for k, volt in enumerate(volts[1:], 1):
        c.edit(0.01 * k, "g1", "offset", volt)
    t = [0.005, 0.015, 0.025]
    orange = 0.02 / math.expm1(1.7 / (2 * VT))
    seen = {}
    for name, dark, ideality in (("d1", saturation(0.55), 1), ("d2", saturation(0.24), 1), ("d4", orange, 2)):
        amps = through(volts[:2], ohms[name], dark, ideality)
        across = drop(amps, dark, ideality)
        if name == "d2":
            # A Schottky diode leaks a little in reverse, which is not zero but its saturation current.
            c.steady("d2.current", t[:2], amps)
        else:
            c.steady(f"{name}.current", t, [*amps, 0], scale=0.01)
        c.steady(f"{name}.power", t[:2], across * amps)
        c.steady(f"{name}.voltage", t[:2], across)
        seen[f"{name}.voltage"] = lambda d, name=name: d[f"v({name})"]
    c.steady("d4.brightness", t, [*(amps / 0.02), 0], scale=1)
    across = np.array([brentq(lambda v: (e - v) / 330 - zener_amps(v, 0.66, 3.9), -4.6, 0.9, xtol=1e-15) for e in volts])
    amps = (np.array(volts) - across) / 330
    c.steady("d3.voltage", t, across)
    c.steady("d3.current", t, amps)
    c.steady("d3.power", t, across * amps)
    seen["d3.voltage"] = lambda d: d["v(d3)"]
    c.source("numeric", "Lambert's W function for a resistor and a diode in series, and the root of the Zener formula. The saturation currents follow from the forward voltages, at 20 mA for the LED and at 10 mA for the others. Repeated with ngspice.")
    nets = [
        f"v1 p 0 {e}\nr1 p d1 120\nr2 p d2 270\nr3 p d3 330\nr4 p d4 91\ndx1 d1 0 a\ndx2 d2 0 b\ndx4 d4 0 c\n{zener_spice('z', 'd3', '0', 0.66, 3.9)}\n"
        f".model a d(is={saturation(0.55)!r})\n.model b d(is={saturation(0.24)!r})\n.model c d(is={orange!r} n=2)"
        for e in volts
    ]
    c.confirm_points(nets, t, seen)


@circuit("pmos-in-both-directions", "MOSFET", "A P-channel MOSFET with other values: saturated, resistive, off, and with the current flowing backwards.")
def pmos(c):
    c.part("s1", "dcSupply", voltage=4.1)
    c.part("g1", "signalGenerator", waveform="square", amplitude=0, offset=6, internalResistance=0)
    c.part("r1", "resistor", resistance=18)
    c.part("q1", "pmos", threshold=2.7, transconductance=0.11)
    c.wire("s1.plus q1.source g1.plus", "s1.minus q1.gate", "q1.drain r1.a", "r1.b g1.minus")
    states = [(4.1, 6), (6.5, 6), (0.9, 6), (0.9, -5), (5, -5)]
    for k in range(1, len(states)):
        for index, (name, prop) in enumerate((("s1", "voltage"), ("g1", "offset"))):
            if states[k][index] != states[k - 1][index]:
                c.edit(0.01 * k, name, prop, states[k][index])

    def solve(gate, supply):
        """Unknown: voltage from source to drain."""

        def excess(v):
            body = -DARK * math.expm1(-v / VT) if v < 0 else 0
            return (supply - v) / 18 - square_law(gate, v, 2.7, 0.11) - body

        return brentq(excess, -0.9, 6, xtol=1e-15)

    volts = np.array([solve(*state) for state in states])
    amps = np.array([(e - v) / 18 for (_, e), v in zip(states, volts)])
    volts[2], amps[2] = 6, 0  # off
    t = [0.01 * k + 0.005 for k in range(len(states))]
    c.steady("q1.gateVoltage", t, [gate for gate, _ in states])
    c.steady("q1.voltage", t, volts)
    c.steady("q1.current", t, amps, scale=0.1)
    c.steady("q1.power", t, volts * amps, scale=0.1)
    c.source("numeric", "Root of (E - V)/18 ohm = I with the square law and a body diode of 1e-14 A, all signs reversed. The gate voltage counts from source to gate, so it is positive when it switches the MOSFET on. Backwards, the current flows through the body diode, or through the channel as well. Repeated with the level 1 MOSFET of ngspice.")
    c.confirm_points(
        [
            f"v1 s g {gate}\nv2 s 0 {e}\nr1 d 0 18\nm1 d g s s m l=1u w=1u\n.model m pmos(level=1 vto=-2.7 kp=0.11 is=1e-14)"
            for gate, e in states
        ],
        t,
        {"q1.voltage": lambda d: d["v(s)"] - d["v(d)"], "q1.current": lambda d: d["v(d)"] / 18},
    )


@circuit("voltage-regulator-for-3-volts", "voltage regulator", "A 3.3 V regulator with a small drop and a low highest current.")
def regulator(c):
    c.part("s1", "dcSupply", voltage=5)
    c.part("u1", "voltageRegulator", outputVoltage=3.3, dropout=0.4, maxCurrent=0.35)
    c.part("r1", "resistor", resistance=33)
    c.wire("s1.plus u1.input", "u1.output r1.a", "u1.gnd r1.b s1.minus")
    states = [(5, 33), (3.5, 33), (9, 7.5), (0.7, 100)]
    for k in range(1, len(states)):
        for index, (part, prop) in enumerate((("s1", "voltage"), ("r1", "resistance"))):
            if states[k][index] != states[k - 1][index]:
                c.edit(0.01 * k, part, prop, states[k][index])
    out, amps, taken, heat = [], [], [], []
    for e, r in states:
        inside = e
        for _ in range(60):
            target = min(3.3, inside - 0.4)
            i = min(max(100 * target / (1 + 100 * r), 0), 0.35)
            own = 0.005 * min(1, max(inside, 0))
            inside = e - SUPPLY * (i + own)
        out.append(i * r)
        amps.append(i)
        taken.append(i + own)
        heat.append(inside * (i + own) - i * i * r)
    assert amps[2] == 0.35
    t = [0.01 * k + 0.005 for k in range(len(states))]
    c.steady("u1.voltage", t, out)
    c.steady("u1.current", t, amps)
    c.steady("s1.current", t, taken)
    c.steady("u1.power", t, heat)
    c.source("exact", "I = 100 S x (V_t - V) with V_t = min(3.3 V, V_in - 0.4 V), between 0 and 0.35 A. The input current is larger by 5 mA x min(1, V_in / 1 V). Four states: normal, too little input, too much load, and hardly any input. Repeated with ngspice and formula sources.")
    nets = [
        f"v1 e 0 {e}\nr1 e i 0.01\nb1 0 o i=min(max(100*(min(3.3,v(i)-0.4)-v(o)),0),0.35)\nr2 o 0 {r}\n"
        "b2 i 0 i=min(max(100*(min(3.3,v(i)-0.4)-v(o)),0),0.35)+5m*min(1,max(v(i),0))"
        for e, r in states
    ]
    c.confirm_points(nets, t, {"u1.voltage": lambda d: d["v(o)"], "s1.current": lambda d: -d["i(v1)"]})


@circuit("op-amp-uneven-rails", "real op-amp", "A real op-amp between +9 V and -4 V amplifies 5.7 times, as far as its rails allow.")
def rails(c):
    c.part("v1", "rail", voltage=1.1)
    c.part("u1", "opAmp", positiveRail=9, negativeRail=-4, openLoopGain=5000)
    c.part("r1", "resistor", resistance=4700)
    c.part("r2", "resistor", resistance=22000)
    c.part("r3", "resistor", resistance=910)
    c.part("gnd1", "ground")
    c.wire("v1.out u1.inPlus", "u1.inMinus r1.a r2.a", "r2.b u1.out r3.a", "r1.b r3.b gnd1.point")
    inputs = [1.1, 2.5, -0.5, -1.3]
    for k, volt in enumerate(inputs[1:], 1):
        c.edit(0.01 * k, "v1", "voltage", volt)
    out, difference, nets = [], [], []
    for e in inputs:
        # Unknown: plus input, minus input, output, inner voltage y.
        g = 1 / 2e6
        m = [
            [1 / SUPPLY + g, -g, 0, 0],
            [-g, g + 1 / 4700 + 1 / 22000, -1 / 22000, 0],
            [0, -1 / 22000, 1 / 22000 + 1 / 910 + 1 / 75, -1 / 75],
            [-5000, 5000, 0, 1],
        ]
        p, q, o, y = np.linalg.solve(m, [e / SUPPLY, 0, 0, 0])
        if not -4 < y < 9:
            m[3] = [0, 0, 0, 1]
            p, q, o, y = np.linalg.solve(m, [e / SUPPLY, 0, 0, 9 if y > 0 else -4])
        out.append(o)
        difference.append(p - q)
        nets.append(
            f"v1 e 0 {e}\nr0 e p 0.01\nr1 m 0 4.7k\nr2 m o 22k\nr3 o 0 910\nri p m 2meg\nb1 y 0 v=max(min(5000*(v(p)-v(m)),9),-4)\nro y o 75"
        )
    t = [0.01 * k + 0.005 for k in range(4)]
    c.steady("u1.outputVoltage", t, out)
    c.steady("u1.inputDifference", t, difference)
    c.source("exact", "Four linear equations with y = 5000 (v+ - v-), or with y at the rail of 9 V or -4 V once it would go beyond. Repeated with ngspice.")
    c.confirm_points(nets, t, {"u1.outputVoltage": lambda d: d["v(o)"], "u1.inputDifference": lambda d: d["v(p)"] - d["v(m)"]})


@circuit("op-amp-schmitt-trigger-start", "op-amp with positive feedback", "With positive feedback, two outputs are possible at the start. The op-amp then starts at its negative rail, if it can.")
def start(c):
    c.part("v1", "rail", voltage=1.5)
    c.part("v2", "rail", voltage=3.4)
    c.part("gnd1", "ground")
    for k in (1, 2):
        c.part(f"u{k}", "opAmpIdeal", positiveRail=9, negativeRail=-7)
        c.part(f"ra{k}", "resistor", resistance=10000)
        c.part(f"rb{k}", "resistor", resistance=33000)
        c.wire(f"v{k}.out ra{k}.a", f"ra{k}.b rb{k}.a u{k}.inPlus", f"rb{k}.b u{k}.out", f"u{k}.inMinus gnd1.point")
    # The plus input is at (33 V_in + 10 V_out) / 43. Up above 70/33 = 2.12 V, down below -90/33 = -2.73 V.
    inputs = [1.5, 1.9, 2.3, 0, -2.5, -3, 0, 2]
    for k, volt in enumerate(inputs[1:], 1):
        c.edit(0.01 * k, "v1", "voltage", volt)
    t = np.array([0.01 * k + 0.005 for k in range(len(inputs))])
    out = np.array([-7, -7, 9, 9, 9, -7, -7, -7])
    c.steady("u1.outputVoltage", [0, *t], [-7, *out])
    c.steady("u1.inputDifference", t, (33000 * np.array(inputs) + 10000 * out) / 43000)
    c.steady("u2.outputVoltage", [0, *t], [9] * 9)
    c.source("exact", "The input is multiplied by 33/43 and the output by 10/43. At 1.5 V both rails would hold themselves, so the first op-amp starts at -7 V. At 3.4 V only 9 V is possible for the second one. Afterwards the output stays until the input passes 2.12 V or -2.73 V.")


@circuit("op-amp-feedback-reversed", "op-amp with positive feedback", "A follower gets its feedback on the wrong input. Its output runs to the rail on the side where it was.")
def turned(c):
    c.part("gnd1", "ground")
    volts = {1: (2.3, 0.6), 2: (-2.3, -0.6)}
    for k, (signal, other) in volts.items():
        c.part(f"va{k}", "rail", voltage=signal)
        c.part(f"vb{k}", "rail", voltage=other)
        c.part(f"ra{k}", "resistor", resistance=10000)
        c.part(f"rb{k}", "resistor", resistance=10000)
        c.part(f"u{k}", "opAmpIdeal", positiveRail=11, negativeRail=-13)
        c.part(f"sw{k}", "switchSpdt")
        c.wire(f"va{k}.out ra{k}.a", f"ra{k}.b u{k}.inPlus sw{k}.b", f"vb{k}.out rb{k}.a", f"rb{k}.b u{k}.inMinus sw{k}.a", f"u{k}.out sw{k}.common")
        c.edit(0.01, f"sw{k}", "position", "b")
        c.edit(0.02, f"sw{k}", "position", "a")
    c.part("r1", "resistor", resistance=1000)
    c.part("r2", "resistor", resistance=1000)
    c.wire("u1.out r1.a", "u2.out r2.a", "r1.b r2.b gnd1.point")
    t = [0.005, 0.015, 0.025]

    def follow(signal, other):
        """Minus input = output less what 1 mohm of the switch drops, which does not matter here."""
        share = 10000.01 / (10000.01 + CONTACT)
        return GAIN * (signal - other * (1 - share)) / (1 + GAIN * share)

    first, second = follow(*volts[1]), follow(*volts[2])
    c.steady("u1.outputVoltage", t, [first, 11, first])
    c.steady("u2.outputVoltage", t, [second, -13, second])
    c.source("exact", "With the feedback on the minus input, the output follows 2.3 V or -2.3 V. On the plus input, the output would only be at rest at 0.6 V or -0.6 V, and that is not stable. It was at 2.3 V, which is above both 0 and 0.6 V, so it goes to 11 V; the other one goes to -13 V. The feedback returns, and so do the values.")


@circuit("comparator-start", "comparator", "At the start a comparator only looks at the sign of its input, later at its hysteresis and its delay.")
def comparator_start(c):
    c.part("gnd1", "ground")
    firsts = {1: 0.1, 2: -0.1}
    for k, volt in firsts.items():
        c.part(f"v{k}", "rail", voltage=volt)
        c.part(f"u{k}", "comparator", positiveRail=6, negativeRail=-2, hysteresis=0.5, delay=0.012)
        c.part(f"r{k}", "resistor", resistance=350)
        c.wire(f"v{k}.out u{k}.inPlus", f"u{k}.inMinus r{k}.b gnd1.point", f"u{k}.out r{k}.a")
        c.edit(0.02, f"v{k}", "voltage", -0.2 if k == 1 else 0.2)
        c.edit(0.04, f"v{k}", "voltage", -0.3 if k == 1 else 0.3)
    t = [0, 0.001, 0.019, 0.039, 0.0515, 0.0525, 0.07]
    first = np.array([1, 1, 1, 1, 1, 0, 0])
    c.logic("u1.out", t, first)
    c.logic("u2.out", t, 1 - first)
    levels = np.array([-2, 6]) * 350 / 400
    c.steady("r1.voltage", t, levels[first])
    c.steady("r2.voltage", t, levels[1 - first])
    c.source("exact", "Differences of 0.1 V and -0.1 V lie inside the hysteresis of 0.25 V to each side, so only the rule for the start decides. The output changes when the difference passes 0.25 V or -0.25 V, 12 ms later. 350 of 400 ohm get 6 V or -2 V.")


@circuit("timer-555-reset-level", "555 inputs", "A resistor pulls the reset point of a 555 timer down against the 100 kilohm inside. Below 0.7 V the output is low.")
def reset_level(c):
    c.part("b1", "battery", voltage=9, internalResistance=0)
    c.part("u1", "timer555")
    c.part("vr1", "variableResistor", maxResistance=20000, position=0.5)
    c.part("r1", "resistor", resistance=440)
    c.wire("b1.plus u1.vcc", "u1.reset vr1.a", "u1.out r1.a", "vr1.b r1.b u1.trigger u1.threshold u1.gnd b1.minus")
    positions = [0.5, 0.4, 0.45, 0.41]
    for k, position in enumerate(positions[1:], 1):
        c.edit(0.01 * k, "vr1", "position", position)
    t = [0.01 * k + 0.005 for k in range(4)]
    ohms = 20000 * np.array(positions)
    volts = 9 * ohms / (ohms + 1e5)
    high = volts > 0.7
    assert list(high) == [True, False, True, False] and np.abs(volts - 0.7).min() > 0.015
    c.steady("vr1.voltage", t, volts)
    c.logic("u1.out", t, high)
    c.steady("r1.voltage", t, high * 9 * 440 / 450, scale=9)
    c.steady("u1.vccCurrent", t, 9 / 15000 + 9 / (ohms + 1e5) + high * 9 / 450)
    c.source("exact", "Reset point = 9 V x R / (R + 100 kilohm): 0.818, 0.667, 0.743 and 0.682 V, compared with 0.7 V. The trigger is always low, so nothing else clears the output. The timer takes 9 V / 15 kilohm for its three resistors, the current of the reset point, and that of its output.")


@circuit("timer-555-reaction-time", "555 astable", "A fast oscillator with a 555 timer. The reaction time of 100 ns makes each half period about a tenth longer.")
def fast_timer(c):
    c.part("b1", "battery", voltage=5, internalResistance=0)
    c.part("u1", "timer555")
    c.part("r1", "resistor", resistance=2190)
    c.part("c1", "capacitor", capacitance=1e-9)
    c.wire("b1.plus u1.vcc", "u1.out r1.a", "r1.b c1.a u1.trigger u1.threshold", "c1.b u1.gnd b1.minus")
    tau, late = 2.2e-6, 1e-7
    # Each piece: start, first voltage, goal. Up below 5/3 V, down above 10/3 V, each 100 ns late.
    pieces = [(0.0, 0.0, 0.0), (late, 0.0, 5.0)]
    while pieces[-1][0] < 2e-5:
        begin, first, goal = pieces[-1]
        level = 10 / 3 if goal else 5 / 3
        length = tau * math.log((first - goal) / (level - goal)) + late
        pieces.append((begin + length, goal + (first - goal) * math.exp(-length / tau), 5.0 - goal))
    half = pieces[-1][0] - pieces[-2][0]
    assert 1.09 < half / (tau * math.log(2)) < 1.11

    def at(m):
        begin, first, goal = [p for p in pieces if p[0] <= m][-1]
        return goal + (first - goal) * math.exp(-(m - begin) / tau), goal > 0

    t = np.array([0, 0.5, 1.5, 2.4, 3, 3.7, 4.6, 5.2, 6.2, 6.8, 7.7, 8.5, 9.5, 10.3, 10.8, 11.6, 12.5, 13.2, 14.2, 15, 15.8, 16.8, 17.5]) * 1e-6
    assert min(abs(m - p[0]) for m in t[1:] for p in pieces[1:]) > 5e-8, [p[0] for p in pieces]
    volts, high = np.array([at(m) for m in t]).T
    c.changing("c1.voltage", t, volts, max(p[1] for p in pieces))
    c.logic("u1.out", t, high)
    c.source("exact", f"The capacitor goes towards 5 V or 0 V through 2.2 kilohm with a time constant of 2.2 us. The output changes 100 ns after the voltage passes 3.333 V or 1.667 V, so it swings from {min(p[1] for p in pieces[2:]):.4f} V to {max(p[1] for p in pieces):.4f} V. Each half takes {half * 1e6:.4f} us instead of 2.2 us x ln 2 = 1.5249 us. Repeated with ngspice and a switch with hysteresis whose thresholds lie beyond by as much.")
    # A switch without delay at the outer voltages gives the same curve from the first change on.
    high_v, low_v = max(p[1] for p in pieces), min(p[1] for p in pieces[2:])
    c.confirm_run(
        "v1 h 0 pwl(0 0 100n 0 100.01n 5)\nr2 h o 0.01\nr1 o q 2199.99\ns1 o 0 q 0 inv off\nc1 q 0 1n ic=0\n"
        f".model inv sw(vt={(high_v + low_v) / 2!r} vh={(high_v - low_v) / 2!r} ron=1u roff=1e12)",
        1.75e-5,
        5e-10,
        {"c1.voltage": lambda d: d["v(q)"]},
        options=FLOATING,
    )
