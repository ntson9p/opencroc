"""Logic: complete truth tables and state tables, and what outputs do under load."""

import math

import numpy as np
from scipy.optimize import brentq

from common import SUPPLY, VT, circuit

TICK = 0.001  # time between two edits

GATES = {
    "and": lambda bits: int(all(bits)),
    "or": lambda bits: int(any(bits)),
    "nand": lambda bits: int(not all(bits)),
    "nor": lambda bits: int(not any(bits)),
    "xor": lambda bits: sum(bits) % 2,
    "xnor": lambda bits: 1 - sum(bits) % 2,
}


def gray(bits):
    """All combinations. From one to the next only a single bit changes."""
    for k in range(2**bits):
        code = k ^ (k >> 1)
        yield [code >> b & 1 for b in range(bits)]


def inputs(c, names):
    for name in names:
        c.part(name, "logicInput")


def play(c, names, rows, tick=TICK):
    """Sets the logic inputs to one row after another. Returns times in the middle of each."""
    now = [0] * len(names)
    for k, row in enumerate(rows):
        for name, old, new in zip(names, now, row):
            if old != new:
                if k == 0:
                    next(p for p in c.parts if p["id"] == name)["props"]["high"] = True
                else:
                    c.edit(k * tick, name, "high", bool(new))
        now = list(row)
    return [(k + 0.5) * tick for k in range(len(rows))]


def gate_table(c, count, word):
    names = [f"i{k}" for k in range(1, count + 1)]
    inputs(c, names)
    for kind in GATES:
        c.part(f"{kind}1", kind, **({} if count == 2 else {"inputs": word}))
        for k, name in enumerate(names, 1):
            c.wire(f"{name}.out {kind}1.in{k}")
    rows = list(gray(count)) + [[0] * count]
    t = play(c, names, rows)
    for kind, rule in GATES.items():
        c.logic(f"{kind}1.out", t, [rule(row) for row in rows])
    c.source("logic", f"Complete truth table with {2**count} rows, in an order in which one input changes at a time.")
    return names, rows, t


@circuit("gates-with-two-inputs", "logic gates", "Truth tables of all gates with two inputs, of the inverter and of the indicator.")
def two_inputs(c):
    names, rows, t = gate_table(c, 2, "two")
    c.part("not1", "not")
    c.part("li1", "logicIndicator")
    c.part("li2", "logicIndicator")
    c.wire("i1.out not1.in1", "not1.out li1.in1", "and1.out li2.in1")
    c.logic("not1.out", t, [1 - row[0] for row in rows])
    c.logic("li1.lit", t, [1 - row[0] for row in rows])
    c.logic("li2.lit", t, [row[0] & row[1] for row in rows])
    c.logic("i2.out", t, [row[1] for row in rows])


@circuit("gates-with-three-inputs", "logic gates", "Truth tables of all gates with three inputs.")
def three_inputs(c):
    gate_table(c, 3, "three")


@circuit("gates-with-four-inputs", "logic gates", "Truth tables of all gates with four inputs.")
def four_inputs(c):
    gate_table(c, 4, "four")


@circuit("logic-output-under-load", "logic levels", "Logic outputs behave like the supply or 0 V behind 50 ohm. Open inputs count as low.")
def under_load(c):
    inputs(c, ["i1"])
    c.part("not1", "not")
    c.part("r1", "resistor", resistance=450)
    c.part("r2", "resistor", resistance=950)
    c.part("v1", "rail")
    c.part("gnd1", "ground")
    c.part("nor1", "nor", inputs="three")
    c.part("nand1", "nand", inputs="four")
    c.wire("i1.out not1.in1 r1.a nor1.in1 nand1.in1 nand1.in2 nand1.in3", "r1.b gnd1.point", "v1.out r2.a", "r2.b not1.out")
    t = play(c, ["i1"], [[0], [1], [0]])
    c.logic("not1.out", t, [1, 0, 1])
    c.logic("nor1.out", t, [1, 0, 1])
    c.logic("nand1.out", t, [1, 1, 1])
    c.steady("r1.voltage", t, [0, 4.5, 0], scale=5)
    low = 5 / (SUPPLY + 950 + 50)
    c.steady("r2.current", t, [0, low, 0], scale=5e-3)
    c.steady("not1.outPotential", t, [5, 50 * low, 5])
    c.steady("i1.outPotential", t, [0, 4.5, 0], scale=5)
    c.source("exact", "High: 5 V x 450/500. Low: 5 V x 50/1000.01 through the resistor from the rail. Unconnected inputs are low, so the NOR gate still works and the NAND gate stays high.")


@circuit("logic-input-threshold", "logic levels", "An inverter with a 3.3 V supply changes when its input passes half of that voltage.")
def threshold(c):
    c.settings["logicVoltage"] = 3.3
    c.part("v1", "rail", voltage=3.3)
    c.part("gnd1", "ground")
    c.part("p1", "potentiometer", position=1)
    c.part("not1", "not")
    c.part("r1", "resistor", resistance=1000)
    c.wire("v1.out p1.a", "p1.b gnd1.point r1.b", "p1.wiper not1.in1", "not1.out r1.a")
    positions = [1, 0.52, 0.48, 0.3, 0.51, 0]
    for k, position in enumerate(positions[1:], 1):
        c.edit(k * TICK, "p1", "position", position)
    t = [(k + 0.5) * TICK for k in range(6)]
    high = np.array([0 if p < 0.5 else 1 for p in positions])
    c.logic("not1.out", t, high)
    c.steady("r1.voltage", t, high * 3.3 * 1000 / 1050, scale=3.3)
    c.source("exact", "The input is high above 1.65 V, that is, for slider positions below one half. A high output is 3.3 V behind 50 ohm.")


@circuit("wired-logic-supply", "logic levels", "Gates with a supply wired by hand, at four voltages. Below 1 V they do not work.")
def wired(c):
    c.settings["wiredLogicSupply"] = True
    c.part("s1", "dcSupply", voltage=9)
    c.part("gnd1", "ground")
    c.part("i1", "logicInput", high=True)
    c.part("i2", "logicInput")
    c.part("nand1", "nand")
    c.part("r1", "resistor", resistance=950)
    c.wire("s1.plus i1.vcc i2.vcc nand1.vcc", "s1.minus i1.gnd i2.gnd nand1.gnd r1.b gnd1.point")
    c.wire("i1.out nand1.in1", "i2.out nand1.in2", "nand1.out r1.a")
    c.edit(TICK, "i2", "high", True)
    c.edit(2 * TICK, "i2", "high", False)
    c.edit(3 * TICK, "s1", "voltage", 3)
    c.edit(4 * TICK, "s1", "voltage", 0.8)
    c.edit(5 * TICK, "s1", "voltage", 12)
    t = [(k + 0.5) * TICK for k in range(6)]
    volts = np.array([9, 0, 9, 3, 0, 12])
    c.steady("r1.voltage", t, volts * 0.95, scale=9)
    c.logic("nand1.out", [t[k] for k in (0, 1, 2, 3, 5)], [1, 0, 1, 1, 1])
    c.steady("i1.outPotential", t, [9, 9, 9, 3, 0, 12], scale=9)
    c.source("exact", "High = supply behind 50 ohm, so 950/1000 of it reaches the load. The 0.01 ohm of the supply changes less than 0.002%. At 0.8 V all outputs are at 0 V.")


@circuit("logic-drives-led", "logic levels", "An AND gate lights an LED directly through a resistor.")
def drives_led(c):
    inputs(c, ["i1", "i2"])
    c.part("and1", "and")
    c.part("r1", "resistor", resistance=220)
    c.part("d1", "led", colour="green", forwardVoltage=2.2)
    c.part("gnd1", "ground")
    c.wire("i1.out and1.in1", "i2.out and1.in2", "and1.out r1.a", "r1.b d1.anode", "d1.cathode gnd1.point")
    t = play(c, ["i1", "i2"], [[1, 0], [1, 1], [0, 1]])
    dark = 0.02 / math.expm1(2.2 / (2 * VT))
    amps = brentq(lambda i: 2 * VT * math.log1p(i / dark) + 270 * i - 5, 0, 0.02, xtol=1e-17)
    c.steady("d1.current", t, [0, amps, 0], scale=0.01)
    c.steady("and1.outPotential", t, [0, 5 - 50 * amps, 0], scale=5)
    c.logic("and1.out", t, [0, 1, 0])
    c.source("numeric", "Root of 5 V = 2 V_T ln(1 + I/I_S) + (220 + 50) I. Repeated with ngspice.")
    net = f"v1 e 0 5\nr1 e x 270\nd1 x 0 g\n.model g d(is={dark!r} n=2)"
    run = c.spice.run([f"* led\n.options reltol=1e-9\n{net}\n.op\n.end"])[0]
    c.confirm("ngspice", "d1.current", [t[1]], [(5 - run["v(x)"][-1]) / 270])


@circuit("full-adder-from-gates", "logic gates", "Five gates add three bits.")
def full_adder(c):
    names = ["i1", "i2", "i3"]
    inputs(c, names)
    for name, kind in (("xor1", "xor"), ("xor2", "xor"), ("and1", "and"), ("and2", "and"), ("or1", "or")):
        c.part(name, kind)
    c.wire("i1.out xor1.in1 and1.in1", "i2.out xor1.in2 and1.in2", "i3.out xor2.in2 and2.in2")
    c.wire("xor1.out xor2.in1 and2.in1", "and1.out or1.in1", "and2.out or1.in2")
    rows = list(gray(3))
    t = play(c, names, rows)
    c.logic("xor2.out", t, [sum(row) % 2 for row in rows])
    c.logic("or1.out", t, [sum(row) // 2 for row in rows])
    c.source("logic", "Complete table: sum + 2 x carry = the number of high inputs.")


@circuit("latch-from-nor-gates", "logic gates", "Two NOR gates that feed each other remember which input was high last.")
def nor_latch(c):
    names = ["i1", "i2"]
    inputs(c, names)
    c.part("nor1", "nor")
    c.part("nor2", "nor")
    c.wire("i1.out nor1.in1", "i2.out nor2.in1", "nor1.out nor2.in2", "nor2.out nor1.in2")
    # i1 resets and i2 sets the output of nor1.
    rows = [[0, 1], [0, 0], [1, 0], [0, 0], [0, 1], [1, 1], [1, 0], [0, 0]]
    t = play(c, names, rows)
    c.logic("nor1.out", t, [1, 1, 0, 0, 1, 0, 0, 0])
    c.logic("nor2.out", t, [0, 0, 1, 1, 0, 0, 1, 1])
    c.source("logic", "State table of a latch of two NOR gates. It starts with one input high, so its first state is certain.")


@circuit("schmitt-inverter", "Schmitt inverter", "Two Schmitt inverters with different thresholds follow a slow triangle.")
def schmitt(c):
    c.part("g1", "signalGenerator", waveform="triangle", amplitude=4, offset=0.8, frequency=10)
    c.part("gnd1", "ground")
    c.part("sm1", "schmittInverter")
    c.part("sm2", "schmittInverter", upperThreshold=0.7, lowerThreshold=0.2)
    c.wire("g1.plus sm1.in1 sm2.in1", "g1.minus gnd1.point")

    def passes(level, rising):
        """Time within a period at which the triangle 0.8 V + 4 V x shape reaches a voltage."""
        shape = (level - 0.8) / 4
        return shape / 40 if rising else (2 - shape) / 40

    t = np.array([1, 10, 13, 16, 18, 25, 32, 34, 40, 44, 47, 52, 60, 75, 95, 110, 113, 116, 118, 130, 136, 147, 151, 180]) * 1e-3
    for name, up, down in (("sm1", 3, 2), ("sm2", 3.5, 1)):
        rise, fall = passes(up, True), passes(down, False)
        inside = [rise < m % 0.1 < fall for m in t]
        assert min(abs(m % 0.1 - x) for m in t for x in (rise, fall)) > 5e-4, (rise, fall)
        c.logic(f"{name}.out", t, [1 - x for x in inside])
    c.source("logic", "The output falls when the input passes 3 V (3.5 V) and rises when it falls below 2 V (1 V), with a supply of 5 V. The triangle changes by 160 V/s.")


@circuit("schmitt-oscillator", "Schmitt inverter", "A Schmitt inverter, a resistor and a capacitor make a square wave.")
def schmitt_oscillator(c):
    c.part("sm1", "schmittInverter")
    c.part("r1", "resistor", resistance=100000)
    c.part("c1", "capacitor", capacitance=1e-6)
    c.part("gnd1", "ground")
    c.wire("sm1.out r1.a", "r1.b c1.a sm1.in1", "c1.b gnd1.point")
    tau = 100050e-6
    flips = [tau * math.log(5 / 2)]
    while flips[-1] < 0.4:
        flips.append(flips[-1] + tau * math.log(1.5))
    t = np.array([0, 0.02, 0.05, 0.085, 0.1, 0.12, 0.135, 0.15, 0.17, 0.18, 0.2, 0.22, 0.25, 0.27, 0.3, 0.31, 0.325, 0.35])
    assert min(abs(m - f) for m in t for f in flips) > 2e-3, flips
    volts, high = [], []
    for m in t:
        k = sum(m > f for f in flips)
        goal = 5 if k % 2 == 0 else 0
        begin, first = (0, 0) if k == 0 else (flips[k - 1], 3 if k % 2 == 1 else 2)
        volts.append(goal + (first - goal) * math.exp(-(m - begin) / tau))
        high.append(1 - k % 2)
    c.changing("c1.voltage", t, volts, 3)
    c.logic("sm1.out", t, high)
    c.source("exact", "Exponentials with 100.05 kilohm x 1 uF towards 5 V or 0 V. The output changes at 3 V and 2 V, so each half takes RC ln 1.5 = 40.57 ms after the first 91.68 ms. Repeated with ngspice and a switch with hysteresis.")
    c.confirm_run(
        "v1 h 0 5\nr2 h o 1\nr1 o q 100049\ns1 o 0 q 0 inv off\nc1 q 0 1u ic=0\n.model inv sw(vt=2.5 vh=0.5 ron=1u roff=1e12)",
        0.35,
        5e-6,
        {"c1.voltage": lambda d: d["v(q)"]},
    )


@circuit("sr-latch", "SR latch", "All states of an SR latch, also with both inputs high and with both released at once.")
def sr_latch(c):
    names = ["i1", "i2", "i3"]
    inputs(c, names)
    c.part("or1", "or")
    c.part("or2", "or")
    c.part("sr1", "srLatch")
    # The third input drives set and reset together.
    c.wire("i1.out or1.in1", "i2.out or2.in1", "i3.out or1.in2 or2.in2", "or1.out sr1.set", "or2.out sr1.reset")
    rows = [[0, 0, 0], [1, 0, 0], [0, 0, 0], [0, 1, 0], [0, 0, 0], [1, 0, 0], [1, 0, 1], [1, 0, 0], [0, 0, 0], [0, 0, 1], [0, 0, 0], [0, 1, 0], [0, 1, 1], [0, 1, 0]]
    t = play(c, names, rows)
    q, states = 0, []
    for one, two, both in rows:
        s, r = one | both, two | both
        if s and r:
            states.append((0, 0))
            q = 0
            continue
        q = 1 if s else 0 if r else q
        states.append((q, 1 - q))
    c.logic("sr1.q", t, [x[0] for x in states])
    c.logic("sr1.notQ", t, [x[1] for x in states])
    c.source("logic", "State table. Both inputs high make both outputs low; if they are released at once, q stays low.")


@circuit("d-flip-flop", "flip-flops", "A D flip-flop copies its data input at the rising edge of the clock. Set and reset act at once.")
def d_flip_flop(c):
    names = ["i1", "i2", "i3", "i4"]  # data, clock, set, reset
    inputs(c, names)
    c.part("ff1", "dFlipFlop")
    c.part("ff2", "dFlipFlop")
    c.part("ff3", "dFlipFlop")
    c.wire("i1.out ff1.data", "i2.out ff1.clock ff2.clock ff3.clock ff3.data", "i3.out ff1.set", "i4.out ff1.reset ff2.reset", "ff1.q ff2.data")
    rows = [
        [0, 0, 0, 0], [1, 0, 0, 0], [1, 1, 0, 0], [0, 1, 0, 0], [0, 0, 0, 0], [1, 0, 0, 0], [0, 0, 0, 0], [0, 1, 0, 0],
        [1, 1, 0, 0], [1, 0, 0, 0], [1, 1, 0, 0], [1, 0, 0, 0], [1, 1, 0, 0], [1, 0, 0, 0], [1, 0, 0, 1], [1, 1, 0, 1],
        [1, 1, 0, 0], [1, 0, 0, 0], [0, 0, 0, 0], [0, 0, 1, 0], [0, 1, 1, 0], [0, 1, 0, 0], [0, 1, 1, 0], [0, 1, 1, 1],
        [0, 1, 1, 0], [0, 1, 0, 0], [0, 0, 0, 0], [0, 1, 0, 0], [0, 0, 0, 0], [0, 1, 0, 0],
    ]  # fmt: skip
    t = play(c, names, rows)
    first = second = clock = data = 0
    states = []
    for d, clk, s, r in rows:
        if clk and not clock:
            first, second = data, first  # both read their input just before the edge
        if r:
            first = second = 0
        elif s:
            first = 1
        clock, data = clk, d
        states.append((first, second))
    c.logic("ff1.q", t, [x[0] for x in states])
    c.logic("ff1.notQ", t, [1 - x[0] for x in states])
    c.logic("ff2.q", t, [x[1] for x in states])
    c.logic("ff3.q", t, [0] * len(t))
    c.source("logic", "State table. The second flip-flop reads the first one just before the common edge. The third one has its data joined to the clock, so it always reads 0.")


@circuit("jk-flip-flop", "flip-flops", "A JK flip-flop keeps, sets, clears and toggles, from both states.")
def jk_flip_flop(c):
    names = ["i1", "i2", "i3", "i4", "i5"]  # j, k, clock, set, reset
    inputs(c, names)
    c.part("ff1", "jkFlipFlop")
    c.wire("i1.out ff1.j", "i2.out ff1.k", "i3.out ff1.clock", "i4.out ff1.set", "i5.out ff1.reset")
    rows = [[0, 0, 0, 0, 0]]
    orders = [(0, 0), (1, 0), (0, 0), (1, 0), (0, 1), (0, 1), (1, 1), (1, 1), (1, 1), (0, 1), (0, 0)]
    for j, k in orders:
        rows += [[j, k, 0, 0, 0], [j, k, 1, 0, 0]]
    rows += [[1, 1, 1, 1, 0], [1, 1, 0, 1, 0], [1, 1, 1, 1, 0], [1, 1, 1, 1, 1], [1, 1, 1, 0, 1], [1, 1, 1, 0, 0], [1, 1, 0, 0, 0], [1, 1, 1, 0, 0]]
    t = play(c, names, rows)
    q = clock = j0 = k0 = 0
    states = []
    for j, k, clk, s, r in rows:
        if clk and not clock:
            q = {(0, 0): q, (1, 0): 1, (0, 1): 0, (1, 1): 1 - q}[(j0, k0)]
        q = 0 if r else 1 if s else q
        clock, j0, k0 = clk, j, k
        states.append(q)
    c.logic("ff1.q", t, states)
    c.logic("ff1.notQ", t, [1 - q for q in states])
    c.source("logic", "State table: 00 keeps, 10 sets, 01 clears, 11 toggles at the rising edge. Set and reset act at once, and reset wins.")


@circuit("ripple-counter", "flip-flops", "Three T flip-flops in a chain divide a clock by 2, 4 and 8.")
def ripple(c):
    c.part("ck1", "clock", frequency=100)
    c.part("i1", "logicInput", high=True)
    c.part("i2", "logicInput", high=True)
    for k in range(1, 4):
        c.part(f"ff{k}", "tFlipFlop")
        c.wire(f"i1.out ff{k}.toggle", f"i2.out ff{k}.reset")
    c.part("ff4", "tFlipFlop")  # never toggles
    c.wire("ck1.out ff1.clock ff4.clock", "ff1.notQ ff2.clock", "ff2.notQ ff3.clock")
    c.edit(0.004, "i2", "high", False)
    # The clock rises at 10 ms, 20 ms and so on.
    t = [0.002] + [0.0025 + 0.01 * k for k in range(1, 18)]
    count = [0] + [k % 8 for k in range(1, 18)]
    for bit in range(3):
        c.logic(f"ff{bit + 1}.q", t, [n >> bit & 1 for n in count])
    c.logic("ff1.notQ", t, [1 - (n & 1) for n in count])
    c.logic("ff4.q", t, [0] * len(t))
    c.source("logic", "The flip-flops count the rising edges of the clock in binary. Reset is held for the first 4 ms.")


@circuit("binary-counter", "counters", "A binary counter runs from 0 to 15, starts again and is reset.")
def binary(c):
    counter(c, "binaryCounter", 16, 21)


@circuit("decade-counter", "counters", "A decade counter runs from 0 to 9, starts again and is reset.")
def decade(c):
    counter(c, "decadeCounter", 10, 14)


def counter(c, kind, size, clear):
    c.part("ck1", "clock", frequency=1000)
    c.part("i1", "logicInput", high=True)
    c.part("cn1", kind)
    c.wire("ck1.out cn1.clock", "i1.out cn1.reset")
    c.edit(0.0004, "i1", "high", False)
    # Reset again shortly after edge number `clear`, over the next two edges.
    c.edit(0.0002 + 0.001 * clear, "i1", "high", True)
    c.edit(0.0004 + 0.001 * (clear + 2), "i1", "high", False)
    t, count = [], []
    for edge in range(clear + 6):
        after = edge if edge < clear else 0 if edge <= clear + 2 else edge - clear - 2
        t += [0.001 * edge + 0.0003, 0.001 * edge + 0.0007]
        count += [after % size] * 2
    c.logic("cn1.count", t, count)
    for bit in range(4):
        c.logic(f"cn1.q{bit}", t, [n >> bit & 1 for n in count])
    c.logic("cn1.carry", t, [int(n == size - 1) for n in count])
    c.logic("ck1.out", t, [1, 0] * (clear + 6))
    c.source("logic", f"The count is the number of rising edges (at 1 ms, 2 ms and so on) since the last reset, modulo {size}. The carry is high at {size - 1}.")


@circuit("two-digit-counter", "counters", "Two decade counters in a chain count to 99 and start again.")
def two_digits(c):
    c.part("ck1", "clock", frequency=1000)
    c.part("i1", "logicInput", high=True)
    c.part("cn1", "decadeCounter")
    c.part("cn2", "decadeCounter")
    c.part("not1", "not")
    c.wire("ck1.out cn1.clock", "i1.out cn1.reset cn2.reset", "cn1.carry not1.in1", "not1.out cn2.clock")
    c.edit(0.0004, "i1", "high", False)
    edges = [0, 1, 5, 9, 10, 11, 19, 20, 47, 48, 89, 90, 98, 99, 100, 101, 109, 110, 111]
    t = [0.001 * n + 0.0007 for n in edges]
    c.logic("cn1.count", t, [n % 10 for n in edges])
    c.logic("cn2.count", t, [n // 10 % 10 for n in edges])
    c.logic("cn2.carry", t, [int(n // 10 % 10 == 9) for n in edges])
    c.source("logic", "The inverted carry of the first counter rises when that counter goes from 9 to 0. The tens and ones are the digits of the number of clock edges.")


@circuit("count-to-six", "counters", "A gate clears a binary counter as soon as it reaches six.")
def modulo_six(c):
    c.part("ck1", "clock", frequency=1000)
    c.part("i1", "logicInput", high=True)
    c.part("and1", "and")
    c.part("or1", "or")
    c.part("cn1", "binaryCounter")
    c.wire("ck1.out cn1.clock", "cn1.q1 and1.in1", "cn1.q2 and1.in2", "and1.out or1.in1", "i1.out or1.in2", "or1.out cn1.reset")
    c.edit(0.0004, "i1", "high", False)
    edges = list(range(15))
    t = [0.001 * n + 0.0003 for n in edges]
    t[0] = 0.0007
    c.logic("cn1.count", t, [n % 6 for n in edges])
    c.logic("cn1.q2", t, [int(n % 6 >= 4) for n in edges])
    c.logic("and1.out", t, [0] * len(t))
    c.source("logic", "The number of clock edges modulo 6. The state 6 lasts only for the few nanoseconds that the gates need.")


@circuit("shift-register", "shift register", "A pattern of bits moves through a shift register and is then cleared.")
def shift(c):
    names = ["i1", "i2", "i3"]  # data, clock, reset
    inputs(c, names)
    c.part("sr1", "shiftRegister")
    c.wire("i1.out sr1.data", "i2.out sr1.clock", "i3.out sr1.reset")
    rows = [[0, 0, 0]]
    for bit in (1, 0, 1, 1, 0, 0, 1, 0, 1, 1, 1):
        rows += [[bit, 0, 0], [bit, 1, 0]]
    rows += [[1, 0, 0], [1, 0, 1], [1, 1, 1], [1, 1, 0], [1, 0, 0], [1, 1, 0]]
    t = play(c, names, rows)
    cells, clock, states = [0] * 8, 0, []
    for data, clk, clear in rows:
        if clk and not clock:
            cells = [data, *cells[:7]]
        if clear:
            cells = [0] * 8
        clock = clk
        states.append(cells)
    for k in range(8):
        c.logic(f"sr1.q{k}", t, [x[k] for x in states])
    c.source("logic", "State table: at each rising edge q0 takes the data and every other output takes the one before it.")


@circuit("johnson-counter", "shift register", "A shift register fed with its inverted last bit fills with ones and then with zeros.")
def johnson(c):
    c.part("ck1", "clock", frequency=1000)
    c.part("i1", "logicInput", high=True)
    c.part("sr1", "shiftRegister")
    c.part("not1", "not")
    c.wire("ck1.out sr1.clock", "i1.out sr1.reset", "sr1.q7 not1.in1", "not1.out sr1.data")
    c.edit(0.0004, "i1", "high", False)
    edges = list(range(19))
    t = [0.001 * n + 0.0007 for n in edges]
    for k in range(8):
        c.logic(f"sr1.q{k}", t, [int(k < n % 16 <= k + 8) for n in edges])
    c.source("logic", "After n clock edges the first n outputs are high; from the ninth edge on they fall again in the same order. The pattern repeats after 16 edges.")


@circuit("four-bit-adder", "adders", "All 512 sums of two numbers from 0 to 15 and a carry.")
def adder(c):
    names = [f"a{k}" for k in range(4)] + [f"b{k}" for k in range(4)] + ["c0"]
    inputs(c, names)
    c.part("ad1", "adder")
    c.wire(*[f"{n}.out ad1.{n}" for n in names[:8]], "c0.out ad1.carryIn")
    rows = list(gray(9))
    t = play(c, names, rows, 1e-4)
    totals = []
    for row in rows:
        a = sum(bit << k for k, bit in enumerate(row[:4]))
        b = sum(bit << k for k, bit in enumerate(row[4:8]))
        totals.append(a + b + row[8])
        # The same with gates, bit by bit.
        carry = row[8]
        for k in range(4):
            x, y = row[k], row[4 + k]
            assert (x ^ y ^ carry) == totals[-1] >> k & 1
            carry = x & y | carry & (x ^ y)
        assert carry == totals[-1] >> 4
    for k in range(4):
        c.logic(f"ad1.s{k}", t, [n >> k & 1 for n in totals])
    c.logic("ad1.carryOut", t, [n >> 4 for n in totals])
    small = [k for k, n in enumerate(totals) if n < 16]
    c.logic("ad1.sum", [t[k] for k in small], [totals[k] for k in small])
    c.source("logic", "Complete table of a + b + carry, by arithmetic and again bit by bit. The sum as a number is only checked while there is no carry.")


@circuit("eight-bit-adder", "adders", "Two adders joined by the carry add numbers up to 255.")
def eight_bits(c):
    names = [f"{side}{k}" for side in "ab" for k in range(8)]
    inputs(c, names)
    c.part("ad1", "adder")
    c.part("ad2", "adder")
    for side in "ab":
        for k in range(8):
            c.wire(f"{side}{k}.out ad{1 + k // 4}.{side}{k % 4}")
    c.wire("ad1.carryOut ad2.carryIn")
    pairs = [(0, 0), (15, 1), (100, 55), (170, 85), (200, 100), (255, 1), (255, 255), (128, 127), (89, 144), (37, 219)]
    rows = [[n >> k & 1 for n in pair for k in range(8)] for pair in pairs]
    t = play(c, names, rows)
    for k in range(8):
        c.logic(f"ad{1 + k // 4}.s{k % 4}", t, [a + b >> k & 1 for a, b in pairs])
    c.logic("ad2.carryOut", t, [a + b >> 8 for a, b in pairs])
    c.logic("ad1.carryOut", t, [(a % 16 + b % 16) >> 4 for a, b in pairs])
    c.source("logic", "Ten sums by arithmetic, split into bits.")


@circuit("clock-signal", "clock", "A clock is high during the first half of each period.")
def clock_signal(c):
    c.part("ck1", "clock")
    c.part("ck2", "clock", frequency=2.5)
    c.part("li1", "logicIndicator")
    c.part("li2", "logicIndicator")
    c.part("r1", "resistor", resistance=950)
    c.part("gnd1", "ground")
    c.wire("ck1.out li1.in1 r1.a", "ck2.out li2.in1", "r1.b gnd1.point")
    t = np.array([0.05, 0.15, 0.25, 0.35, 0.45, 0.55, 0.65, 0.75, 0.9, 1.05, 1.15, 1.3, 1.45, 1.55, 1.75, 1.9, 2.1])
    first = [int(m % 1 < 0.5) for m in t]
    second = [int(m * 2.5 % 1 < 0.5) for m in t]
    c.logic("ck1.out", t, first)
    c.logic("li1.lit", t, first)
    c.logic("li2.lit", t, second)
    c.steady("r1.voltage", t, np.array(first) * 4.75, scale=5)
    c.source("logic", "High while the fraction of the period that has passed is below one half. 5 V behind 50 ohm gives 4.75 V across 950 ohm.")


