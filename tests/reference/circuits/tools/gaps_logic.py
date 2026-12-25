"""Logic: what happens at the start, supplies wired by hand, delays, and sums as numbers."""

import numpy as np

from common import SUPPLY, circuit
from logic import TICK, inputs, play


@circuit("clock-high-at-the-start", "clock", "A clock and an input are already high at the start. Nothing counts that as a rising edge.")
def high_at_start(c):
    c.part("ck1", "clock", frequency=1000)
    c.part("i1", "logicInput", high=True)
    c.part("i2", "logicInput", high=True)
    c.part("cn1", "binaryCounter")
    c.part("cn2", "decadeCounter")
    c.part("cn3", "binaryCounter")
    c.part("ff1", "tFlipFlop")
    c.part("ff2", "dFlipFlop")
    c.part("ff3", "jkFlipFlop")
    c.part("sr1", "shiftRegister")
    c.wire("ck1.out cn1.clock cn2.clock ff1.clock ff2.clock ff3.clock sr1.clock")
    c.wire("i1.out ff1.toggle ff2.data ff3.j ff3.k sr1.data", "i2.out cn3.clock")
    c.edit(0.0045, "i2", "high", False)
    c.edit(0.0055, "i2", "high", True)
    # The first real edge comes after 1 ms.
    t = [0, 0.0003, 0.0007, 0.0013, 0.0017, 0.0023, 0.0033, 0.0043, 0.0053, 0.0063]
    n = [int(x * 1000 + 1e-9) for x in t]
    c.logic("cn1.count", t, n)
    c.logic("cn2.count", t, n)
    c.logic("cn3.count", t, [0] * 9 + [1])
    c.logic("ff1.q", t, [k % 2 for k in n])
    c.logic("ff2.q", t, [int(k > 0) for k in n])
    c.logic("ff3.q", t, [k % 2 for k in n])
    c.logic("sr1.value", t, [2**k - 1 for k in n])
    c.source("logic", "The number of periods that are over, because the clock rises at 1 ms, 2 ms and so on. The input rises only once, after it has been low.")


@circuit("shift-register-value", "shift register", "The number in a shift register while a pattern of bits moves through it. The first output is the lowest bit.")
def value(c):
    names = ["i1", "i2", "i3"]  # data, clock, reset
    inputs(c, names)
    c.part("sr1", "shiftRegister")
    c.wire("i1.out sr1.data", "i2.out sr1.clock", "i3.out sr1.reset")
    rows, number, numbers = [[0, 0, 0]], 0, [0]
    for bit in (1, 1, 0, 1, 0, 0, 0, 1, 1, 0, 1):
        rows += [[bit, 0, 0], [bit, 1, 0]]
        numbers.append(number)
        number = (2 * number + bit) % 256
        numbers.append(number)
    rows += [[1, 1, 1], [1, 0, 0], [1, 1, 0]]
    numbers += [0, 0, 1]
    t = play(c, names, rows)
    c.logic("sr1.value", t, numbers)
    c.logic("sr1.q0", t, [n & 1 for n in numbers])
    c.logic("sr1.q7", t, [n >> 7 for n in numbers])
    c.source("logic", "Each rising edge doubles the number, adds the new bit and drops what goes beyond 255.")


@circuit("adder-sum-with-carry", "adders", "The sum of an adder as a number, also above 15.")
def sums(c):
    names = [f"a{k}" for k in range(4)] + [f"b{k}" for k in range(4)] + ["c0"]
    inputs(c, names)
    c.part("ad1", "adder")
    c.wire(*[f"{n}.out ad1.{n}" for n in names[:8]], "c0.out ad1.carryIn")
    # The first is there from the start.
    triples = [(9, 8, 0), (15, 15, 1), (15, 15, 0), (15, 0, 1), (15, 0, 0), (1, 15, 0), (7, 8, 1), (12, 13, 1), (10, 6, 0), (5, 11, 1)]
    triples += [(14, 7, 0), (3, 4, 1), (8, 8, 0), (11, 13, 0), (6, 9, 1), (0, 0, 1), (13, 14, 1), (0, 0, 0)]
    rows = [[a >> k & 1 for k in range(4)] + [b >> k & 1 for k in range(4)] + [carry] for a, b, carry in triples]
    t = play(c, names, rows)
    totals = [sum(triple) for triple in triples]
    c.logic("ad1.sum", t, totals)
    c.logic("ad1.carryOut", t, [n >> 4 for n in totals])
    c.logic("ad1.s0", t, [n & 1 for n in totals])
    c.source("logic", "a + b + carry by arithmetic, from 0 to 31.")


@circuit("wired-logic-starts-and-stops", "logic levels", "A chip starts to work at 1.5 V and goes on down to 1 V. Its output is at 0 V while it does not work.")
def starts(c):
    c.settings["wiredLogicSupply"] = True
    c.part("s1", "dcSupply", voltage=1.2)
    c.part("gnd1", "ground")
    c.part("not1", "not")
    c.part("r1", "resistor", resistance=950)
    c.wire("s1.plus not1.vcc", "s1.minus not1.gnd r1.b gnd1.point", "not1.out r1.a")
    volts = [1.2, 1.6, 1.2, 1.05, 0.9, 1.2, 1.4, 1.7]
    for k, volt in enumerate(volts[1:], 1):
        c.edit(k * TICK, "s1", "voltage", volt)
    t = [(k + 0.5) * TICK for k in range(len(volts))]
    works = np.array([0, 1, 1, 1, 0, 0, 0, 1])
    c.logic("not1.out", t, works)
    share = 950 / (1000 + SUPPLY)
    c.steady("r1.voltage", t, works * np.array(volts) * share, scale=1)
    c.source("exact", "The input is not connected, so it is low and the output is high whenever the chip works. 950/1000.01 of the supply reach the load. At 1.2 V it depends on what was before: the chip works after 1.6 V, but not at the start or after 0.9 V.")


@circuit("wired-logic-supply-current", "logic levels", "The current that chips take from a supply wired by hand: 1 megohm in each chip, and the current of their outputs.")
def supply_current(c):
    c.settings["wiredLogicSupply"] = True
    c.part("s1", "dcSupply", voltage=12, internalResistance=0)
    c.part("i1", "logicInput", high=True)
    c.part("and1", "and")
    c.part("not1", "not")
    c.part("li1", "logicIndicator")
    c.part("r1", "resistor", resistance=950)
    c.part("r2", "resistor", resistance=1950)
    c.wire("s1.plus i1.vcc and1.vcc not1.vcc li1.vcc r2.a", "s1.minus i1.gnd and1.gnd not1.gnd li1.gnd r1.b")
    c.wire("i1.out and1.in1 and1.in2 not1.in1 li1.in1", "and1.out r1.a", "r2.b not1.out")
    c.edit(TICK, "i1", "high", False)
    own, up, down = 12 / 1e6, 12 / 1000, 12 / 2000
    t = [0.5 * TICK, 1.5 * TICK]
    c.steady("s1.current", t, [4 * own + up + down, 4 * own])
    c.steady("i1.vccCurrent", t, [own] * 2)
    c.steady("li1.vccCurrent", t, [own] * 2)
    c.steady("and1.vccCurrent", t, [own + up, own])
    c.steady("and1.gndCurrent", t, [-own] * 2)
    c.steady("not1.vccCurrent", t, [own] * 2)
    c.steady("not1.gndCurrent", t, [-own - down, -own])
    c.steady("and1.outCurrent", t, [-up, 0], scale=0.01)
    c.steady("not1.outCurrent", t, [down, 0], scale=0.01)
    c.logic("li1.lit", t, [1, 0])
    c.source("exact", "Each chip takes 12 V / 1 Mohm. The AND gate sends 12 V / 1000 ohm from its plus point to its load, and the inverter lets 12 V / 2000 ohm from the other resistor flow to its minus point. When the input is low, no output carries a current.")


@circuit("wired-logic-split-supply", "logic levels", "Chips between +6 V and -4 V: a low output is at -4 V, not at 0 V.")
def split(c):
    c.settings["wiredLogicSupply"] = True
    c.part("b1", "battery", voltage=6)
    c.part("b2", "battery", voltage=4)
    c.part("gnd1", "ground")
    c.part("i1", "logicInput")
    c.part("not1", "not")
    c.part("r1", "resistor", resistance=2200)
    c.part("r2", "resistor", resistance=1500)
    c.wire("b1.plus i1.vcc not1.vcc", "b1.minus b2.plus gnd1.point r1.b r2.b", "b2.minus i1.gnd not1.gnd")
    c.wire("i1.out not1.in1 r1.a", "not1.out r2.a")
    c.edit(TICK, "i1", "high", True)
    t = [0.5 * TICK, 1.5 * TICK]
    first, second = 2200 / (2250 + SUPPLY), 1500 / (1550 + SUPPLY)
    c.logic("i1.out", t, [0, 1])
    c.logic("not1.out", t, [1, 0])
    c.steady("i1.outPotential", t, [-4 * first, 6 * first])
    c.steady("not1.outPotential", t, [6 * second, -4 * second])
    c.steady("r2.current", t, [6 / (1550 + SUPPLY), -4 / (1550 + SUPPLY)])
    c.source("exact", "An output is joined to the plus or the minus point of its chip by 50 ohm, so 2200/2250 or 1500/1550 of 6 V or -4 V lie across the loads.")


@circuit("ring-of-three-inverters", "logic delays", "Three inverters in a ring can never settle. All outputs start low and then change together every 10 ns.")
def ring(c):
    for k in range(1, 4):
        c.part(f"not{k}", "not")
        c.wire(f"not{k}.out not{k % 3 + 1}.in1")
    t = np.arange(5, 200, 10)
    for k in range(1, 4):
        c.logic(f"not{k}.out", t * 1e-9, t // 10 % 2)
    c.source("logic", "All outputs start low. Every inverter then sees a low input, so all outputs rise after 10 ns, all fall after another 10 ns, and so on. The samples lie halfway between two changes, over almost ten periods of 20 ns.")


@circuit("gate-delays", "logic delays", "A clock edge needs 10 ns for each gate of a chain. A gate that compares the ends of the chain makes a short pulse at each edge.")
def delays(c):
    c.part("ck1", "clock", frequency=1e6)
    for k in range(1, 11):
        c.part(f"not{k}", "not")
        c.wire(f"{'ck1' if k == 1 else f'not{k - 1}'}.out not{k}.in1")
    c.part("xor1", "xor")
    c.part("cn1", "binaryCounter")
    c.wire("ck1.out xor1.in1", "not4.out xor1.in2", "xor1.out cn1.clock")
    # The samples leave room for 10 ns more or less in the clock itself.
    edges = [500 * k for k in range(1, 7)]
    t = np.array([0, 300] + [e + x for e in edges for x in (45, 65, 95, 115, 300)])
    c.logic("not5.out", t * 1e-9, [int((x - 55) // 500 % 2) if x >= 55 else 0 for x in t])
    c.logic("not10.out", t * 1e-9, [int((x - 105) // 500 % 2 == 0) if x >= 105 else 1 for x in t])
    t = np.array([0, 300] + [e + x for e in edges for x in (5, 35, 70, 300)])
    c.logic("xor1.out", t * 1e-9, [int(x >= 500 and x % 500 == 35) for x in t])
    c.logic("cn1.count", t[1::4] * 1e-9, [int(x // 500) for x in t[1::4]])
    c.source("logic", "Five and ten inverters pass an edge on after 50 ns and 100 ns. The XOR gate sees different inputs for the 40 ns that four inverters need, and its pulse comes 10 ns later. The counter counts every edge of the clock, rising or falling.")


@circuit("short-pulses-disappear", "logic delays", "An inverter passes on gaps of 40 ns, but gaps of 6 ns are shorter than its delay and disappear.")
def short_pulses(c):
    c.part("gnd1", "ground")
    # High for most of each microsecond, and low for the last 6 ns or 40 ns of it.
    for k, duty in ((1, 0.994), (2, 0.96)):
        c.part(f"g{k}", "signalGenerator", waveform="pulse", frequency=1e6, duty=duty)
        c.part(f"not{k}", "not")
        c.part(f"cn{k}", "binaryCounter")
        c.wire(f"g{k}.plus not{k}.in1", f"g{k}.minus gnd1.point", f"not{k}.out cn{k}.clock")
    t = np.array([0, 500] + [1000 * k + x for k in range(1, 6) for x in (-15, 7, 25, 500)])
    c.logic("not1.out", t * 1e-9, [0] * len(t))
    c.logic("not2.out", t * 1e-9, [int(x % 1000 in (985, 7)) for x in t])
    c.logic("cn1.count", t[1::4] * 1e-9, [0] * 6)
    c.logic("cn2.count", t[1::4] * 1e-9, [int(x // 1000) for x in t[1::4]])
    c.source("logic", "The output of the second inverter is high from 30 ns before the end of each microsecond until 10 ns after it, and a counter counts these pulses. The output of the first one never changes.")


@circuit("logic-settles-at-the-start", "logic delays", "At time 0, logic has already settled: long chains, latches and adders show their final values at once.")
def settled(c):
    c.part("i1", "logicInput", high=True)
    c.part("i2", "logicInput")
    for k in range(1, 6):
        c.part(f"not{k}", "not")
        c.wire(f"{'i1' if k == 1 else f'not{k - 1}'}.out not{k}.in1")
    c.part("sr1", "srLatch")
    c.part("ff1", "dFlipFlop")
    c.part("ff2", "jkFlipFlop")
    c.part("ff3", "tFlipFlop")
    c.part("ad1", "adder")
    c.part("r1", "resistor", resistance=950)
    c.part("gnd1", "ground")
    c.wire("not4.out sr1.set ff1.set ff2.set ff2.reset", "not5.out sr1.reset")
    c.wire("i1.out ad1.a0 ad1.a3 ad1.b1 ad1.b3 ad1.carryIn ff3.toggle", "i2.out ad1.a1 ad1.b0", "not4.out r1.a", "r1.b gnd1.point")
    t = [0, 5e-9, 1e-6]
    states = {"not3.out": 0, "not4.out": 1, "not5.out": 0, "sr1.q": 1, "sr1.notQ": 0, "ff1.q": 1, "ff1.notQ": 0}
    states |= {"ff2.q": 0, "ff2.notQ": 1, "ff3.q": 0, "ff3.notQ": 1, "ad1.sum": 9 + 10 + 1, "ad1.carryOut": 1}
    for quantity, state in states.items():
        c.logic(quantity, t, [state] * 3)
    c.steady("r1.voltage", t, [4.75] * 3)
    c.source("logic", "Truth tables, applied once from the inputs to the outputs. Memory starts at 0, unless set or reset is high. The sum is 9 + 10 + 1.")


@circuit("schmitt-inverter-start", "Schmitt inverter", "A Schmitt inverter whose input starts between its thresholds counts it as low. Later the input must pass a threshold.")
def schmitt_start(c):
    c.part("v1", "rail", voltage=2.6)
    c.part("gnd1", "ground")
    c.part("sm1", "schmittInverter")
    c.part("sm2", "schmittInverter", upperThreshold=0.75, lowerThreshold=0.3)
    c.part("r1", "resistor", resistance=1000)
    c.wire("v1.out sm1.in1 sm2.in1 r1.a", "r1.b gnd1.point")
    volts = [2.6, 3.3, 2.6, 4, 2.6, 1.8, 1.2, 2.6]
    for k, volt in enumerate(volts[1:], 1):
        c.edit(k * TICK, "v1", "voltage", volt)
    t = [(k + 0.5) * TICK for k in range(len(volts))]
    c.logic("sm1.out", [0, *t], [1, 1, 0, 0, 0, 0, 1, 1, 1])
    c.logic("sm2.out", [0, *t], [1, 1, 1, 1, 0, 0, 0, 1, 1])
    c.source("logic", "Thresholds of 3 V and 2 V, and of 3.75 V and 1.5 V, with a supply of 5 V. The input of 2.6 V lies between them each time.")


@circuit("logic-input-at-half-the-supply", "logic levels", "An input at exactly half the supply keeps its last value, and counts as low at the start.")
def half(c):
    c.part("v1", "rail", voltage=2.5, internalResistance=0)
    c.part("gnd1", "ground")
    c.part("not1", "not")
    c.part("li1", "logicIndicator")
    c.part("r1", "resistor", resistance=1000)
    c.wire("v1.out not1.in1 li1.in1 r1.a", "r1.b gnd1.point")
    volts = [2.5, 4, 2.5, 1, 2.5]
    for k, volt in enumerate(volts[1:], 1):
        c.edit(k * TICK, "v1", "voltage", volt)
    t = [(k + 0.5) * TICK for k in range(len(volts))]
    high = np.array([0, 1, 1, 0, 0])
    c.logic("li1.lit", t, high)
    c.logic("not1.out", t, 1 - high)
    c.source("logic", "The rail has no internal resistance, so 2.5 V is exactly half of 5 V.")
