"""Circuits whose values settle at once: Ohm's law, supplies, switches, sensors, meters."""

import math

import numpy as np
from scipy.optimize import brentq

from common import CONTACT, SUPPLY, VT, circuit

STEP = 0.01  # time between two edits


def steps(count):
    """Sample times half-way between edits that happen every STEP seconds."""
    return [(k + 0.5) * STEP for k in range(count)]


def parallel(*resistances):
    return 1 / sum(1 / r for r in resistances)


@circuit("ohms-law", "Ohm's law", "Five voltages across one resistor, read by an ammeter and a voltmeter.")
def ohms_law(c):
    c.part("b1", "battery", voltage=1.5)
    c.part("am1", "ammeter")
    c.part("r1", "resistor", resistance=47)
    c.part("vm1", "voltmeter")
    c.wire("b1.plus am1.a", "am1.b r1.a vm1.a", "r1.b vm1.b b1.minus")
    volts = [1.5, 3, 6, 9, 12]
    for k, volt in enumerate(volts[1:], 1):
        c.edit(k * STEP, "b1", "voltage", volt)
    t = steps(len(volts))
    i = np.array(volts) / (SUPPLY + 0.001 + 47)
    c.steady("am1.current", t, i)
    c.steady("r1.voltage", t, i * 47)
    c.steady("vm1.voltage", t, i * 47)
    c.steady("r1.power", t, i**2 * 47)
    c.steady("b1.voltage", t, np.array(volts) - SUPPLY * i)
    c.steady("b1.power", t, (np.array(volts) - SUPPLY * i) * i)
    c.source("exact", "I = E / (0.01 + 0.001 + 47) with the resistances of battery and ammeter. Repeated with ngspice.")
    c.confirm_points(
        [f"v1 e 0 {v}\nrs e p 0.01\nrm p q 0.001\nr1 q 0 47" for v in volts],
        t,
        {
            "am1.current": lambda d: -d["i(v1)"],
            "r1.voltage": lambda d: d["v(q)"],
            "r1.power": lambda d: d["v(q)"] ** 2 / 47,
            "b1.voltage": lambda d: d["v(p)"],
        },
    )


@circuit("series-and-parallel-resistors", "resistors", "One resistor in series with two in parallel on a 12 V supply.")
def series_parallel(c):
    c.part("s1", "dcSupply", voltage=12)
    c.part("r1", "resistor", resistance=100)
    c.part("r2", "resistor", resistance=220)
    c.part("r3", "resistor", resistance=330)
    c.wire("s1.plus r1.a", "r1.b r2.a r3.a", "r2.b r3.b s1.minus")
    total = 12 / (SUPPLY + 100 + parallel(220, 330))
    shared = total * parallel(220, 330)
    t = [0, 0.005]
    for quantity, value in {
        "s1.current": total,
        "r1.voltage": total * 100,
        "r2.voltage": shared,
        "r2.current": shared / 220,
        "r3.current": shared / 330,
        "r3.power": shared**2 / 330,
        "s1.power": total * (12 - SUPPLY * total),
    }.items():
        c.steady(quantity, t, [value, value])
    c.source("exact", "Series and parallel resistances, with 0.01 ohm in the supply. Repeated with ngspice.")
    net = "v1 e 0 12\nrs e p 0.01\nr1 p q 100\nr2 q 0 220\nr3 q 0 330"
    c.confirm_points(
        [net, net],
        t,
        {
            "s1.current": lambda d: -d["i(v1)"],
            "r2.current": lambda d: d["v(q)"] / 220,
            "r3.current": lambda d: d["v(q)"] / 330,
            "r1.voltage": lambda d: d["v(p)"] - d["v(q)"],
        },
    )


@circuit("internal-resistance", "internal resistance", "The voltage of a weak cell falls as a variable resistor draws more current.")
def internal_resistance(c):
    c.part("b1", "cell", voltage=1.5, internalResistance=0.8)
    c.part("vr1", "variableResistor", maxResistance=20, position=1)
    c.wire("b1.plus vr1.a", "vr1.b b1.minus")
    positions = [1, 0.5, 0.2, 0.1, 0.04, 0]
    for k, position in enumerate(positions[1:], 1):
        c.edit(k * STEP, "vr1", "position", position)
    t = steps(len(positions))
    load = np.maximum(np.array(positions) * 20, 0.001)
    i = 1.5 / (0.8 + load)
    c.steady("b1.current", t, i)
    c.steady("b1.voltage", t, i * load)
    c.steady("b1.power", t, i**2 * load)
    c.steady("vr1.resistance", t, load)
    c.steady("vr1.current", t, i)
    c.source("exact", "I = E / (r + R) and V = E - r I, with R = position x 20 ohm but at least 0.001 ohm. Repeated with ngspice.")
    c.confirm_points(
        [f"v1 e 0 1.5\nrs e p 0.8\nr1 p 0 {r}" for r in load],
        t,
        {"b1.current": lambda d: -d["i(v1)"], "b1.voltage": lambda d: d["v(p)"]},
    )


@circuit("potential-divider", "potential divider", "A potentiometer with and without a load, at five positions of the slider.")
def potential_divider(c):
    c.part("b1", "battery", voltage=9)
    c.part("p1", "potentiometer", resistance=10000, position=0)
    c.part("sw1", "switch")
    c.part("r1", "resistor", resistance=4700)
    c.part("vm1", "voltmeter")
    c.wire("b1.plus p1.a", "p1.b b1.minus r1.b vm1.b", "p1.wiper vm1.a sw1.a", "sw1.b r1.a")
    positions = [0, 0.25, 0.5, 0.75, 1]
    states = [(p, closed) for closed in (False, True) for p in positions]
    for k, (position, closed) in enumerate(states[1:], 1):
        c.edit(k * STEP, "p1", "position", position)
        if closed and not states[k - 1][1]:
            c.edit(k * STEP, "sw1", "closed", True)
    t = steps(len(states))
    wiper, total, load, nets = [], [], [], []
    for position, closed in states:
        upper = max(position * 10000, 0.001)
        lower = max((1 - position) * 10000, 0.001)
        branch = CONTACT + 4700 if closed else 1e12
        below = parallel(lower, branch, 1e12)
        i = 9 / (SUPPLY + upper + below)
        wiper.append(i * below)
        total.append(i)
        load.append(i * below / branch if closed else 0)
        nets.append(f"v1 e 0 9\nrs e a 0.01\nr1 a w {upper}\nr2 w 0 {lower}\nr3 w 0 {branch}\nrv w 0 1e12")
    c.steady("vm1.voltage", t, wiper)
    c.steady("p1.wiperPotential", t, wiper)
    c.steady("p1.current", t, total)
    c.steady("r1.current", t, load, scale=2e-3)
    c.source("exact", "Two resistances, position x 10 kilohm above the slider and the rest below, each at least 0.001 ohm. The load of 4.7 kilohm is in parallel with the lower one. Repeated with ngspice.")
    c.confirm_points(nets, t, {"vm1.voltage": lambda d: d["v(w)"], "p1.current": lambda d: -d["i(v1)"]})


@circuit("wheatstone-bridge", "Wheatstone bridge", "A galvanometer between two dividers, balanced and out of balance.")
def wheatstone(c):
    c.part("b1", "battery", voltage=4.5)
    c.part("r1", "resistor", resistance=1000)
    c.part("r2", "resistor", resistance=2200)
    c.part("r3", "resistor", resistance=1500)
    c.part("vr1", "variableResistor", maxResistance=10000, position=0.33)
    c.part("g1", "galvanometer", internalResistance=150, fullScale=0.0005)
    c.wire("b1.plus r1.a r3.a", "r1.b r2.a g1.a", "r3.b vr1.a g1.b", "r2.b vr1.b b1.minus")
    positions = [0.33, 0.35, 0.3, 0.1, 0.9]
    for k, position in enumerate(positions[1:], 1):
        c.edit(k * STEP, "vr1", "position", position)
    t = steps(len(positions))
    currents, nets = [], []
    for position in positions:
        r4 = position * 10000
        # Unknown potentials: supply, left middle, right middle.
        g = np.array(
            [
                [1 / SUPPLY + 1 / 1000 + 1 / 1500, -1 / 1000, -1 / 1500],
                [-1 / 1000, 1 / 1000 + 1 / 2200 + 1 / 150, -1 / 150],
                [-1 / 1500, -1 / 150, 1 / 1500 + 1 / r4 + 1 / 150],
            ]
        )
        _, left, right = np.linalg.solve(g, [4.5 / SUPPLY, 0, 0])
        currents.append((left - right) / 150)
        nets.append(f"v1 e 0 4.5\nrs e p 0.01\nr1 p l 1000\nr2 l 0 2200\nr3 p r 1500\nr4 r 0 {r4}\nrg l r 150")
    currents[0] = 0  # 1000 / 2200 = 1500 / 3300
    c.steady("g1.current", t, currents, scale=5e-4)
    c.steady("g1.deflection", t, np.clip(np.array(currents) / 5e-4, -1, 1), scale=1)
    c.source("exact", "Three node equations. The bridge is balanced when 1000/2200 = 1500/3300. Repeated with ngspice.")
    c.confirm_points(nets, t, {"g1.current": lambda d: (d["v(l)"] - d["v(r)"]) / 150})


@circuit("two-batteries-two-loops", "Kirchhoff's laws", "Two different batteries feed one resistor. The stronger one also charges the weaker one.")
def two_loops(c):
    c.part("b1", "battery", voltage=9, internalResistance=1)
    c.part("b2", "battery", voltage=6, internalResistance=0.5)
    c.part("r1", "resistor", resistance=10)
    c.part("r2", "resistor", resistance=4.7)
    c.part("r3", "resistor", resistance=33)
    c.part("gnd1", "ground")
    c.wire("b1.plus r1.a", "b2.plus r2.a", "r1.b r2.b r3.a", "b1.minus b2.minus r3.b gnd1.point")
    # Node equation at the joint: (9 - v)/11 + (6 - v)/5.2 = v/33.
    v = (9 / 11 + 6 / 5.2) / (1 / 11 + 1 / 5.2 + 1 / 33)
    t = [0, 0.005]
    for quantity, value in {
        "b1.current": (9 - v) / 11,
        "b2.current": (6 - v) / 5.2,
        "r3.current": v / 33,
        "r3.aPotential": v,
        "b2.voltage": 6 - 0.5 * (6 - v) / 5.2,
        "b2.power": (6 - 0.5 * (6 - v) / 5.2) * (6 - v) / 5.2,
        "b1.plusPotential": 9 - (9 - v) / 11,
    }.items():
        c.steady(quantity, t, [value, value])
    c.steady("gnd1.current", t, [0, 0], scale=0.3)
    c.source("exact", "One node equation: (9 - V)/11 + (6 - V)/5.2 = V/33. Repeated with ngspice.")
    net = "v1 a 0 9\nv2 b 0 6\nr1 a j 11\nr2 b j 5.2\nr3 j 0 33"
    c.confirm_points(
        [net, net],
        t,
        {
            "b1.current": lambda d: -d["i(v1)"],
            "b2.current": lambda d: -d["i(v2)"],
            "r3.aPotential": lambda d: d["v(j)"],
        },
    )


@circuit("charging-a-cell", "Kirchhoff's laws", "A supply pushes current backwards through a cell, so the cell takes power.")
def charging(c):
    c.part("s1", "dcSupply", voltage=5)
    c.part("r1", "resistor", resistance=22)
    c.part("b1", "cell", voltage=1.2, internalResistance=0.3)
    c.wire("s1.plus r1.a", "r1.b b1.plus", "b1.minus s1.minus")
    i = (5 - 1.2) / (SUPPLY + 22 + 0.3)
    t = [0.001, 0.005]
    for quantity, value in {
        "b1.current": -i,
        "b1.voltage": 1.2 + 0.3 * i,
        "b1.power": -i * (1.2 + 0.3 * i),
        "s1.current": i,
        "s1.power": i * (5 - SUPPLY * i),
    }.items():
        c.steady(quantity, t, [value, value])
    c.source("exact", "I = (5 - 1.2) / 22.31. The current of a supply counts as positive when it leaves the plus point, so here it is negative for the cell.")


@circuit("ground-as-return-path", "ground", "Two ground symbols carry the current back to the battery without a wire.")
def ground_return(c):
    c.part("b1", "battery", voltage=6)
    c.part("r1", "resistor", resistance=150)
    c.part("r2", "resistor", resistance=300)
    c.part("gnd1", "ground")
    c.part("gnd2", "ground")
    c.wire("b1.plus r1.a", "r1.b r2.a", "r2.b gnd2.point", "b1.minus gnd1.point")
    i = 6 / (SUPPLY + 450)
    t = [0, 0.005]
    for quantity, value in {
        "r1.current": i,
        "gnd2.current": i,
        "gnd1.current": -i,
        "r2.aPotential": 300 * i,
        "b1.plusPotential": 450 * i,
    }.items():
        c.steady(quantity, t, [value, value])
    c.steady("r2.bPotential", t, [0, 0], scale=6)
    c.source("exact", "I = 6 / 450.01. All of it enters one ground symbol and leaves the other.")


@circuit("split-supply", "ground", "Two batteries in series with the ground between them give a positive and a negative potential.")
def split_supply(c):
    c.part("b1", "battery", voltage=9)
    c.part("b2", "battery", voltage=6)
    c.part("gnd1", "ground")
    c.part("r1", "resistor", resistance=100)
    c.part("r2", "resistor", resistance=150)
    c.wire("b1.plus r1.a", "b1.minus b2.plus gnd1.point", "r1.b r2.a", "r2.b b2.minus")
    i = 15 / (2 * SUPPLY + 250)
    t = [0, 0.005]
    for quantity, value in {
        "b1.plusPotential": 9 - SUPPLY * i,
        "b2.minusPotential": -(6 - SUPPLY * i),
        "r1.bPotential": 9 - (SUPPLY + 100) * i,
        "r1.current": i,
    }.items():
        c.steady(quantity, t, [value, value])
    c.source("exact", "One loop: I = 15 / 250.02. Potentials are counted from the ground between the batteries. Repeated with ngspice.")
    net = "v1 a 0 9\nrs1 a p 0.01\nr1 p q 100\nr2 q m 150\nv2 e m 6\nrs2 e 0 0.01"
    c.confirm_points(
        [net, net],
        t,
        {
            "b1.plusPotential": lambda d: d["v(p)"],
            "b2.minusPotential": lambda d: d["v(m)"],
            "r1.bPotential": lambda d: d["v(q)"],
        },
    )


@circuit("voltage-rails", "voltage rail", "Resistors between a 12 V rail, a -5 V rail and ground.")
def rails(c):
    c.part("v1", "rail", voltage=12)
    c.part("v2", "rail", voltage=-5, internalResistance=2)
    c.part("gnd1", "ground")
    c.part("r1", "resistor", resistance=470)
    c.part("r2", "resistor", resistance=330)
    c.part("r3", "resistor", resistance=1000)
    c.wire("v1.out r1.a", "r1.b r2.a r3.a", "r2.b v2.out", "r3.b gnd1.point")
    v = (12 / 470.01 - 5 / 332) / (1 / 470.01 + 1 / 332 + 1 / 1000)
    i1, i2 = (12 - v) / 470.01, (-5 - v) / 332
    t = [0, 0.005]
    for quantity, value in {
        "v1.current": i1,
        "v2.current": i2,
        "v1.voltage": 12 - SUPPLY * i1,
        "v2.voltage": -5 - 2 * i2,
        "v2.power": (-5 - 2 * i2) * i2,
        "r3.current": v / 1000,
        "gnd1.current": v / 1000,
        "r3.aPotential": v,
    }.items():
        c.steady(quantity, t, [value, value])
    c.source("exact", "One node equation. The current of a rail counts as positive when it flows out, so it is negative for the -5 V rail while its power is positive. Repeated with ngspice.")
    net = "v1 a 0 12\nv2 b 0 -5\nr1 a j 470.01\nr2 b j 332\nr3 j 0 1000"
    c.confirm_points(
        [net, net],
        t,
        {
            "v1.current": lambda d: -d["i(v1)"],
            "v2.current": lambda d: -d["i(v2)"],
            "r3.aPotential": lambda d: d["v(j)"],
        },
    )


@circuit("current-source", "current source", "A 10 mA source into a growing resistance, until it reaches its highest voltage.")
def current_source(c):
    c.part("i1", "currentSource", current=0.01, maxVoltage=30)
    c.part("vr1", "variableResistor", maxResistance=10000, position=0.01)
    c.wire("i1.plus vr1.a", "vr1.b i1.minus")
    positions = [0.01, 0.1, 0.25, 0.4, 1]
    for k, position in enumerate(positions[1:], 1):
        c.edit(k * STEP, "vr1", "position", position)
    t = steps(len(positions))
    volts = []
    for position in positions:
        r = position * 10000
        v = 0.01 * r
        if v > 30:
            v = (0.01 + 30 / 0.01) / (1 / r + 1 / 0.01)
        volts.append(v)
    volts = np.array(volts)
    amps = volts / (np.array(positions) * 10000)
    c.steady("i1.voltage", t, volts)
    c.steady("i1.current", t, amps)
    c.steady("i1.power", t, volts * amps)
    c.source("exact", "V = I R up to 30 V. Above that, 0.01 - (V - 30)/0.01 = V/R.")


@circuit("solar-cell", "solar cell", "A solar cell at different loads and in weaker light.")
def solar_cell(c):
    c.part("pv1", "solarCell")
    c.part("vr1", "variableResistor", maxResistance=100, position=0.01)
    c.part("sw1", "switch", closed=True)
    c.part("vm1", "voltmeter")
    c.wire("pv1.plus sw1.a vm1.a", "sw1.b vr1.a", "vr1.b vm1.b pv1.minus")
    states = [(1000, 0.01), (1000, 0.05), (1000, 0.055), (1000, 0.07), (1000, 0.5), (400, 0.05), (400, 0.5)]
    states += [(100, 0.5), (1000, None), (200, None)]
    for k in range(1, len(states)):
        (light, position), before = states[k], states[k - 1]
        if light != before[0]:
            c.edit(k * STEP, "pv1", "irradiance", light)
        if position is None and before[1] is not None:
            c.edit(k * STEP, "sw1", "closed", False)
        elif position is not None and position != before[1]:
            c.edit(k * STEP, "vr1", "position", position)
    t = steps(len(states))
    dark = 0.1 / math.expm1(0.6 / VT)
    volts, amps, nets = [], [], []
    for light, position in states:
        photo = 0.1 * light / 1000
        load = 1e12 if position is None else parallel(position * 100 + CONTACT, 1e12)
        volts.append(brentq(lambda v: photo - dark * math.expm1(v / VT) - v / load, 0, 1, xtol=1e-15))
        amps.append(volts[-1] / load if position is not None else 0)
        nets.append(f"i1 0 p {photo}\nd1 p 0 cell\n.model cell d(is={dark!r})\nr1 p 0 {load}")
    c.steady("pv1.voltage", t, volts)
    c.steady("pv1.current", t, amps, scale=0.1)
    c.steady("pv1.power", t, np.array(volts) * amps, scale=0.05)
    c.source("numeric", "Root of I_L - I_0 (exp(V/V_T) - 1) = V/R by Brent's method. Repeated with the diode model of ngspice.")
    c.confirm_points(nets, t, {"pv1.voltage": lambda d: d["v(p)"]})


@circuit("hand-generator", "hand generator", "A hand generator turned at three speeds, once backwards.")
def hand_generator(c):
    c.part("hg1", "handGenerator")
    c.part("r1", "resistor", resistance=11)
    c.wire("hg1.plus r1.a", "r1.b hg1.minus")
    speeds = [2, 3.5, -1.5]
    for k, speed in enumerate(speeds[1:], 1):
        c.edit(k * STEP, "hg1", "speed", speed)
    t = steps(3)
    i = 3 * np.array(speeds) / 12
    c.steady("hg1.current", t, i)
    c.steady("hg1.voltage", t, 11 * i)
    c.steady("hg1.power", t, 11 * i**2)
    c.steady("hg1.torque", t, 3 * i / (2 * math.pi))
    power = 11 * i**2
    energy = [power[0] * 0.005, power[0] * 0.01 + power[1] * 0.005, (power[0] + power[1]) * 0.01 + power[2] * 0.005]
    c.changing("hg1.energy", t, energy, energy[-1])
    c.source("exact", "E = 3 V s x speed behind 1 ohm. Torque = 3 V s x I / 2 pi, so mechanical power = E I. The energy is power x time.")


@circuit("limited-charge", "battery", "A battery with very little charge keeps its voltage until 5% is left, then fades.")
def limited_charge(c):
    c.part("b1", "battery", voltage=6, limitedCharge=True, charge=0.1)
    c.part("r1", "resistor", resistance=59.99)
    c.wire("b1.plus r1.a", "r1.b b1.minus")
    # 0.1 A until 0.005 C is left at 0.95 s. After that dq/dt = -0.1 A x 20 q / 0.1 C.
    t = np.array([0, 0.2, 0.5, 0.9, 0.94, 0.96, 0.98, 1, 1.05, 1.1, 1.2])
    left = np.where(t < 0.95, 0.1 - 0.1 * t, 0.005 * np.exp(-20 * (np.maximum(t, 0.95) - 0.95)))
    i = 0.1 * np.minimum(1, 20 * left / 0.1)
    c.changing("b1.chargeLeft", t, left, 0.1)
    c.changing("b1.current", t, i, 0.1)
    c.changing("b1.voltage", t, i * 59.99, 5.999)
    c.source("exact", "E = 6 V x min(1, 20 q / 0.1 C) with dq/dt = -E/60 ohm: a straight line down to 0.005 C, then an exponential with a time constant of 0.05 s. Repeated with ngspice.")
    net = "bi 0 q i=-6*min(1,20*v(q)/0.1)/60\ncq q 0 1 ic=0.1"
    c.confirm_run(
        net,
        1.2,
        1e-3,
        {
            "b1.chargeLeft": lambda d: d["v(q)"],
            "b1.current": lambda d: np.minimum(1, 200 * d["v(q)"]) / 10,
        },
    )


@circuit("circuit-breaker", "short circuit", "A circuit breaker opens at once when a second load draws too much, and works again after a reset.")
def breaker(c):
    c.part("b1", "battery", voltage=6)
    c.part("cb1", "circuitBreaker", tripCurrent=2)
    c.part("r1", "resistor", resistance=10)
    c.part("sw1", "switch")
    c.part("r2", "resistor", resistance=2, maxPower=50)
    c.wire("b1.plus cb1.a", "cb1.b r1.a sw1.a", "sw1.b r2.a", "r1.b r2.b b1.minus")
    c.edit(0.01, "sw1", "closed", True)
    c.edit(0.02, "sw1", "closed", False)
    c.edit(0.03, "cb1", "closed", False)
    c.edit(0.04, "cb1", "closed", True)
    i = 6 / (SUPPLY + CONTACT + 10)
    t = [0.005, 0.015, 0.025, 0.035, 0.045]
    c.logic("cb1.tripped", [0.005, 0.015, 0.025, 0.045], [0, 1, 1, 0])
    c.steady("r1.current", t, [i, 0, 0, 0, i], scale=0.6)
    c.steady("cb1.current", t, [i, 0, 0, 0, i], scale=0.6)
    c.steady("b1.voltage", t, [6 - SUPPLY * i, 6, 6, 6, 6 - SUPPLY * i])
    c.source("exact", "0.6 A with one load. The second load would give 6 / (0.011 + 2 || 10) = 3.6 A, above 2 A, so the breaker opens until it is switched off and on.")


@circuit("switches", "switches", "An on/off switch, a push-to-make and a push-to-break switch side by side.")
def switches(c):
    c.part("b1", "battery", voltage=6)
    c.part("sw1", "switch")
    c.part("pm1", "pushToMake")
    c.part("pb1", "pushToBreak")
    loads = {"sw1": 60, "pm1": 100, "pb1": 150}
    for k, (name, r) in enumerate(loads.items(), 1):
        c.part(f"r{k}", "resistor", resistance=r)
        c.wire(f"{name}.b r{k}.a")
    c.wire("b1.plus sw1.a pm1.a pb1.a", "r1.b r2.b r3.b b1.minus")
    # State of the three contacts in each period.
    states = [(0, 0, 1), (1, 0, 1), (1, 1, 1), (1, 1, 0), (0, 1, 0), (0, 0, 1)]
    props = [("sw1", "closed", lambda s: bool(s[0])), ("pm1", "pressed", lambda s: bool(s[1]))]
    props.append(("pb1", "pressed", lambda s: not s[2]))
    for k in range(1, len(states)):
        for name, prop, read in props:
            if read(states[k]) != read(states[k - 1]):
                c.edit(k * STEP, name, prop, read(states[k]))
    t = steps(len(states))
    currents = []
    for state in states:
        g = [on / (CONTACT + r) for on, r in zip(state, loads.values())]
        node = 6 / (1 + SUPPLY * sum(g))
        currents.append([node * x for x in g])
    currents = np.array(currents)
    for k, name in enumerate(loads):
        c.logic(f"{name}.closed", t, [s[k] for s in states])
        c.steady(f"{name}.current", t, currents[:, k], scale=0.06)
        # A closed contact has 1 mohm, an open one takes the whole voltage.
        across = np.where(currents[:, k] > 0, currents[:, k] * CONTACT, 6 - SUPPLY * currents.sum(axis=1))
        c.steady(f"{name}.voltage", t, across)
    c.steady("b1.current", t, currents.sum(axis=1), scale=0.1)
    c.source("exact", "Each closed branch carries V / (0.001 + R), and V = 6 - 0.01 x total current.")


@circuit("two-way-switching", "switches", "One load worked by two two-way switches, as on a staircase.")
def two_way(c):
    c.part("b1", "battery", voltage=6)
    c.part("sw1", "switchSpdt")
    c.part("sw2", "switchSpdt")
    c.part("r1", "resistor", resistance=30)
    c.wire("b1.plus sw1.common", "sw1.a sw2.a", "sw1.b sw2.b", "sw2.common r1.a", "r1.b b1.minus")
    c.edit(0.01, "sw1", "position", "b")
    c.edit(0.02, "sw2", "position", "b")
    c.edit(0.03, "sw1", "position", "a")
    c.edit(0.04, "sw2", "position", "a")
    i = 6 / (SUPPLY + 2 * CONTACT + 30)
    t = steps(5)
    c.steady("r1.current", t, [i, 0, i, 0, i], scale=0.2)
    c.steady("r1.voltage", t, [30 * i, 0, 30 * i, 0, 30 * i], scale=6)
    c.steady("sw1.commonCurrent", t, [i, 0, i, 0, i], scale=0.2)
    c.steady("sw1.bCurrent", t, [0, 0, -i, 0, 0], scale=0.2)
    c.steady("sw1.aCurrent", t, [-i, 0, 0, 0, -i], scale=0.2)
    c.source("exact", "Current flows only if both switches are in the same position: I = 6 / (0.01 + 2 x 0.001 + 30).")


@circuit("double-pole-switch", "switches", "A double-pole switch works two separate circuits at once.")
def double_pole(c):
    c.part("b1", "battery", voltage=6)
    c.part("b2", "cell", voltage=1.5)
    c.part("sw1", "switchDpst")
    c.part("r1", "resistor", resistance=100)
    c.part("r2", "resistor", resistance=20)
    c.wire("b1.plus sw1.a1", "sw1.b1 r1.a", "r1.b b1.minus")
    c.wire("b2.plus sw1.a2", "sw1.b2 r2.a", "r2.b b2.minus")
    c.edit(0.01, "sw1", "closed", True)
    c.edit(0.02, "sw1", "closed", False)
    t = steps(3)
    c.logic("sw1.closed", t, [0, 1, 0])
    c.steady("r1.current", t, [0, 6 / 100.011, 0], scale=0.06)
    c.steady("r2.current", t, [0, 1.5 / 20.011, 0], scale=0.075)
    c.steady("sw1.a1Current", t, [0, 6 / 100.011, 0], scale=0.06)
    c.steady("sw1.b2Current", t, [0, -1.5 / 20.011, 0], scale=0.075)
    c.source("exact", "I = E / (0.01 + 0.001 + R) in each circuit while the switch is closed.")


@circuit("polarity-reversal", "switches", "A double-pole two-way switch reverses the current through a resistor.")
def reversal(c):
    c.part("b1", "battery", voltage=9)
    c.part("sw1", "switchDpdt")
    c.part("r1", "resistor", resistance=90)
    c.wire("b1.plus sw1.a1 sw1.b2", "b1.minus sw1.a2 sw1.b1", "sw1.common1 r1.a", "sw1.common2 r1.b")
    c.edit(0.01, "sw1", "position", "b")
    c.edit(0.02, "sw1", "position", "a")
    i = 9 / (SUPPLY + 2 * CONTACT + 90)
    t = steps(3)
    c.steady("r1.current", t, [i, -i, i])
    c.steady("r1.voltage", t, [90 * i, -90 * i, 90 * i])
    c.steady("b1.current", t, [i, i, i])
    c.steady("sw1.common1Current", t, [-i, i, -i])
    c.steady("sw1.b2Current", t, [0, i, 0], scale=0.1)
    c.source("exact", "I = 9 / (0.01 + 2 x 0.001 + 90) in either direction.")


@circuit("ohmmeter", "meters", "An ohmmeter reads three resistors, then an open circuit.")
def ohmmeter(c):
    c.part("om1", "ohmmeter")
    c.part("sw1", "switch", closed=True)
    c.part("r1", "resistor", resistance=2200)
    c.part("r2", "resistor", resistance=4700)
    c.part("r3", "resistor", resistance=10000)
    c.wire("om1.a sw1.a", "sw1.b r1.a", "r1.b r2.a r3.a", "r2.b r3.b om1.b")
    c.edit(0.01, "r2", "resistance", 150)
    c.edit(0.02, "sw1", "closed", False)
    t = steps(3)
    values = [2200.001 + parallel(4700, 10000), 2200.001 + parallel(150, 10000), 1e9]
    c.steady("om1.resistance", t, values)
    c.logic("om1.overRange", t, [0, 0, 1])
    i = 1 / (1000 + np.array(values[:2]))
    c.steady("r1.power", t[:2], i**2 * 2200)
    c.source("exact", "R = 2200 + 0.001 + R2 || R3. The meter drives it with 1 V behind 1 kilohm. An open circuit is over range, which shows as 1e9 ohm.")


@circuit("ldr-divider", "sensors", "The voltage of a light sensor in a divider, from very dim to bright light.")
def ldr(c):
    c.part("b1", "battery", voltage=5)
    c.part("ldr1", "ldr", illuminance=0.1)
    c.part("r1", "resistor", resistance=10000)
    c.wire("b1.plus ldr1.a", "ldr1.b r1.a", "r1.b b1.minus")
    light = [0.1, 1, 10, 100, 1000, 20000]
    for k, lux in enumerate(light[1:], 1):
        c.edit(k * STEP, "ldr1", "illuminance", lux)
    t = steps(len(light))
    r = 1 / (1 / (10000 * (np.array(light) / 10) ** -0.7) + 1 / 1e6)
    i = 5 / (SUPPLY + r + 10000)
    c.steady("ldr1.resistance", t, r)
    c.steady("ldr1.voltage", t, i * r)
    c.steady("r1.voltage", t, i * 10000)
    c.source("exact", "1/R = 1/(10000 ohm x (E/10 lx)^-0.7) + 1/(1 Mohm), in series with 10 kilohm.")


@circuit("ntc-thermistor", "sensors", "A thermistor with a falling resistance, from ice to boiling water.")
def ntc(c):
    c.part("b1", "battery", voltage=5)
    c.part("th1", "ntcThermistor", temperature=273.15)
    c.part("r1", "resistor", resistance=10000)
    c.wire("b1.plus r1.a", "r1.b th1.a", "th1.b b1.minus")
    kelvin = [273.15, 298.15, 323.15, 348.15, 373.15]
    for k, temperature in enumerate(kelvin[1:], 1):
        c.edit(k * STEP, "th1", "temperature", temperature)
    t = steps(len(kelvin))
    r = 10000 * np.exp(3950 * (1 / np.array(kelvin) - 1 / 298.15))
    i = 5 / (SUPPLY + r + 10000)
    c.steady("th1.resistance", t, r)
    c.steady("th1.voltage", t, i * r)
    c.steady("th1.power", t, i**2 * r)
    c.source("exact", "R = 10 kilohm x exp(3950 K x (1/T - 1/298.15 K)), in series with 10 kilohm.")


@circuit("ptc-thermistor", "sensors", "A silicon sensor with a rising resistance, also above 100 degrees Celsius.")
def ptc(c):
    c.part("s1", "dcSupply", voltage=5)
    c.part("th1", "ptcThermistor", temperature=233.15)
    c.part("r1", "resistor", resistance=2200)
    c.wire("s1.plus r1.a", "r1.b th1.a", "th1.b s1.minus")
    kelvin = [233.15, 273.15, 298.15, 343.15, 373.15, 398.15, 423.15]
    for k, temperature in enumerate(kelvin[1:], 1):
        c.edit(k * STEP, "th1", "temperature", temperature)
    t = steps(len(kelvin))
    absolute = np.array(kelvin)
    rise = absolute - 298.15
    r = 1000 * (
        1 + 7.874e-3 * rise + 1.874e-5 * rise**2 - 3.42e-8 * np.maximum(absolute - 373.15, 0) ** 3.7
    )
    i = 5 / (SUPPLY + r + 2200)
    c.steady("th1.resistance", t, r)
    c.steady("th1.voltage", t, i * r)
    c.source("exact", "R = 1000 ohm x (1 + 7.874e-3 D + 1.874e-5 D^2 - 3.42e-8 (T - 373.15 K)^3.7) with D = T - 298.15 K, and the last term only above 373.15 K.")


@circuit("buzzer", "buzzer", "A buzzer at four voltages. It is silent below its lowest voltage.")
def buzzer(c):
    c.part("s1", "dcSupply", voltage=2.5)
    c.part("bz1", "buzzer")
    c.wire("s1.plus bz1.plus", "bz1.minus s1.minus")
    volts = [2.5, 4.5, 6, 9]
    for k, volt in enumerate(volts[1:], 1):
        c.edit(k * STEP, "s1", "voltage", volt)
    t = steps(4)
    i = np.array(volts) / 200.01
    c.steady("bz1.current", t, i)
    c.steady("bz1.loudness", t, np.where(200 * i < 3, 0, 200 * i / 6), scale=1)
    c.source("exact", "A resistor of 6 V / 0.03 A = 200 ohm. Loudness = voltage / 6 V, and 0 below 3 V.")
