"""Ratings: every part that can break is overloaded once, with values that are not the defaults.

Most supplies here have no internal resistance, so a part that breaks does not disturb the others.
"""

import math

import numpy as np
from scipy.integrate import solve_ivp
from scipy.linalg import expm
from scipy.optimize import brentq

from common import CONTACT, FLOATING, OPTIONS, SUPPLY, VT, circuit, sample
from diodes import drop, saturation, through, zener_amps, zener_spice
from outputs import EXACT, HOT, MU_0, ROOM, Filament, settled
from transistors import NPN, PNP, ebers_moll, newton, square_law


def end_of(load):
    """Moment at which 1 s dh/dt = load - h reaches 1, for a steady load."""
    return math.log(load / (load - 1))


def end_with_coil(load, tau):
    """The same for a load that grows like the current of a coil: load x (1 - exp(-t/tau))."""

    def heat(t):
        return load * (1 - math.exp(-t)) - load * (math.exp(-t / tau) - math.exp(-t)) / (1 - 1 / tau)

    return brentq(lambda t: heat(t) - 1, 1e-6, 30, xtol=1e-14)


def around(end):
    """Shortly before and shortly after a moment, on whole tenths of a millisecond."""
    return [round(0.98 * end, 4), round(1.02 * end, 4)]


def breaks(c, name, end, last):
    before, after = around(end)
    c.logic(f"{name}.broken", [0.1, before, after, last], [0, 0, 1, 1])
    return [0.1, before], [after, last]


def confirm_ends(c, netlist, stop, step, heats, quantities=None, options=None):
    """Runs the circuit in ngspice with one extra node for each heat, and compares the moments.

    `heats` maps an expression for the load to the calculated moment.
    """
    extra = "\n".join(f"bh{k} 0 h{k} i=({load})-v(h{k})\nch{k} h{k} 0 1 ic=0" for k, load in enumerate(heats))
    text = f"* {c.name}\n{options or OPTIONS}\n{netlist.strip()}\n{extra}\n.tran {step} {stop} 0 {step} uic\n.end"
    run = c.spice.run([text])[0]
    for k, end in enumerate(heats.values()):
        heat = run[f"v(h{k})"]
        first = np.argmax(heat >= 1)
        assert first > 0, f"heat {k} stays below 1"
        found = np.interp(1, heat[first - 1 : first + 1], run["time"][first - 1 : first + 1])
        assert abs(found / end - 1) < 1e-3, (k, found, end)
    for quantity, (times, read) in (quantities or {}).items():
        c.confirm("ngspice", quantity, times, sample(run, read(run), np.array(times)))


@circuit("sensors-overload-break", "breaking", "A light sensor, two thermistors and a variable resistor get too much power and break one after another.")
def sensors(c):
    c.part("s1", "dcSupply", voltage=12, internalResistance=0)
    c.part("ldr1", "ldr", illuminance=55, resistanceAt10Lux=3300, gamma=0.62, darkResistance=47000, maxPower=0.07)
    c.part("th1", "ntcThermistor", temperature=340, resistanceAt25C=4700, beta=3400, maxPower=0.1)
    c.part("th2", "ptcThermistor", temperature=330, resistanceAt25C=680, maxPower=0.11)
    c.part("vr1", "variableResistor", maxResistance=220, position=0.35, maxPower=1.3)
    rise = 330 - 298.15
    parts = {
        "ldr1": (1 / (1 / (3300 * 5.5**-0.62) + 1 / 47000), 0.07),
        "th1": (4700 * math.exp(3400 * (1 / 340 - 1 / 298.15)), 0.1),
        "th2": (680 * (1 + 7.874e-3 * rise + 1.874e-5 * rise**2), 0.11),
        "vr1": (77, 1.3),
    }
    ends = {}
    for name, (ohms, limit) in parts.items():
        c.wire(f"s1.plus {name}.a", f"{name}.b s1.minus")
        load = 144 / ohms / limit
        ends[name] = end_of(load)
        before, after = breaks(c, name, ends[name], 2.5)
        c.steady(f"{name}.resistance", before, [ohms] * 2)
        c.steady(f"{name}.voltage", before, [12] * 2)
        c.steady(f"{name}.power", before, [144 / ohms] * 2)
        c.steady(f"{name}.current", before + after, [12 / ohms] * 2 + [0] * 2, scale=12 / ohms)
    listed = ", ".join(f"{name} after {end:.4f} s" for name, end in ends.items())
    c.source("exact", f"Resistances from the formulas of the sensors. Load = (12 V)^2 / R / maxPower, and a part breaks after 1 s x ln(x / (x - 1)): {listed}.")


@circuit("potentiometer-power", "potential divider", "The power of a potentiometer is that of both halves together, with and without a load on the slider.")
def potentiometer_power(c):
    c.part("b1", "battery", voltage=24)
    c.part("p1", "potentiometer", resistance=4700, position=0.3)
    c.part("sw1", "switch")
    c.part("r1", "resistor", resistance=1500)
    c.wire("b1.plus p1.a", "p1.wiper sw1.a", "sw1.b r1.a", "r1.b p1.b b1.minus")
    states = [(0.3, False), (0.3, True), (0.65, True), (0.1, True), (0.9, True), (0.9, False)]
    for k in range(1, len(states)):
        (position, closed), before = states[k], states[k - 1]
        if position != before[0]:
            c.edit(0.01 * k, "p1", "position", position)
        if closed != before[1]:
            c.edit(0.01 * k, "sw1", "closed", closed)
    t = [0.01 * k + 0.005 for k in range(len(states))]
    volts, amps, power, wiper, nets = [], [], [], [], []
    for position, closed in states:
        upper, lower = 4700 * position, 4700 * (1 - position)
        branch = 1500 + CONTACT if closed else 1e12
        below = 1 / (1 / lower + 1 / branch)
        i = 24 / (SUPPLY + upper + below)
        amps.append(i)
        volts.append(24 - SUPPLY * i)
        wiper.append(i * below)
        power.append(i**2 * upper + (i * below) ** 2 / lower)
        nets.append(f"v1 e 0 24\nr0 e a 0.01\nr1 a w {upper}\nr2 w 0 {lower}\nr3 w 0 {branch}")
    c.steady("p1.voltage", t, volts)
    c.steady("p1.current", t, amps)
    c.steady("p1.power", t, power)
    c.steady("p1.wiperPotential", t, wiper)
    c.source("exact", "Power = I^2 x (upper half) + V^2 / (lower half). The voltage is that from a to b and the current that into a. Repeated with ngspice.")
    c.confirm_points(
        nets,
        t,
        {
            "p1.voltage": lambda d: d["v(a)"],
            "p1.current": lambda d: -d["i(v1)"],
            "p1.wiperPotential": lambda d: d["v(w)"],
        },
    )


@circuit("potentiometer-overload-breaks", "breaking", "Both halves of a potentiometer together take too much power, although neither would alone.")
def potentiometer_breaks(c):
    c.part("s1", "dcSupply", voltage=20, internalResistance=0)
    c.part("p1", "potentiometer", resistance=470, position=0.3, maxPower=0.77)
    c.part("r1", "resistor", resistance=220)
    c.wire("s1.plus p1.a", "p1.wiper r1.a", "r1.b p1.b s1.minus")
    upper, lower = 141, 329
    below = 1 / (1 / lower + 1 / 220)
    amps = 20 / (upper + below)
    halves = amps**2 * upper, (amps * below) ** 2 / lower
    assert max(halves) < 0.77
    load = sum(halves) / 0.77
    end = end_of(load)
    before, after = breaks(c, "p1", end, 2.5)
    c.steady("p1.power", before, [sum(halves)] * 2)
    c.steady("p1.current", before + after, [amps] * 2 + [0] * 2, scale=0.07)
    c.steady("r1.current", before + after, [amps * below / 220] * 2 + [0] * 2, scale=0.05)
    c.source("exact", f"The halves take {halves[0]:.4f} W and {halves[1]:.4f} W, together {load:.4f} times the rating of 0.77 W, so it breaks after 1 s x ln(x / (x - 1)) = {end:.4f} s. Then none of its three points conducts.")


@circuit("coils-overload-break", "breaking", "A bell, a loudspeaker, an electromagnet and a solenoid break from too much current.")
def coils(c):
    c.part("s1", "dcSupply", voltage=9, internalResistance=0)
    c.part("bl1", "bell", resistance=14, inductance=0.35, ratedVoltage=7.5, maxCurrent=0.42)
    c.part("ls1", "loudspeaker", resistance=4.2, inductance=0.0022, maxCurrent=1.1)
    c.part("em1", "electromagnet", resistance=7.3, inductance=0.9, turns=820, length=0.135, maxCurrent=0.9)
    c.part("so1", "solenoid", resistance=27, inductance=0.6, ratedVoltage=8, delay=0.023, maxCurrent=0.19)
    parts = {"bl1": (14, 0.35, 0.42), "ls1": (4.2, 0.0022, 1.1), "em1": (7.3, 0.9, 0.9), "so1": (27, 0.6, 0.19)}
    ends, net, heats, seen = {}, "v1 p 0 9", {}, {}
    for name, (ohms, henry, limit) in parts.items():
        c.wire(f"s1.plus {name}.a", f"{name}.b s1.minus")
        tau, top = henry / ohms, 9 / ohms
        ends[name] = end = end_with_coil(top / limit, tau)
        before, after = breaks(c, name, end, 2.5)
        grown = 1 - np.exp(-np.array(before) / tau)
        shape = [*grown, 0, 0]
        c.changing(f"{name}.current", before + after, top * np.array(shape), top)
        c.changing(f"{name}.power", before + after, 9 * top * np.array(shape), 9 * top)
        net += f"\nr{name} p x{name} {ohms}\nl{name} x{name} 0 {henry} ic=0"
        heats[f"i(l{name})/{limit}"] = end
        seen[f"{name}.current"] = (before, lambda d, name=name: d[f"i(l{name})"])
        if name == "bl1":
            c.changing("bl1.loudness", before + after, 9 / 7.5 * np.array(shape), 9 / 7.5)
        if name == "em1":
            field = MU_0 * 820 * top / 0.135
            c.changing("em1.field", before + after, field * np.array(shape), field)
        if name == "so1":
            c.logic("so1.pulled", [*before, after[0] + 0.05, after[1]], [1, 1, 0, 0])
    listed = ", ".join(f"{name} after {end:.4f} s" for name, end in ends.items())
    c.source("exact", f"Each current is 9 V / R x (1 - exp(-t R/L)). With load = current / maxCurrent, 1 s dh/dt = load - h reaches 1: {listed}. Repeated with ngspice, with the heat as the voltage of a capacitor.")
    confirm_ends(c, net, 1.5, 2e-4, heats, seen)


@circuit("relays-overload-break", "breaking", "The coils of two relays get too much current. A broken relay does not conduct at any of its points.")
def relays(c):
    c.part("s1", "dcSupply", voltage=9, internalResistance=0)
    c.part("s2", "dcSupply", voltage=6, internalResistance=0)
    c.part("re1", "relaySpdt", ratedVoltage=10.5, coilResistance=130, coilInductance=0.8, delay=0.031, maxCurrent=0.045)
    c.part("re2", "relayDpdt", ratedVoltage=8.5, coilResistance=55, coilInductance=0.27, delay=0.012, maxCurrent=0.11)
    loads = {"r1": 47, "r2": 82, "r3": 120, "r4": 180}
    for name, ohms in loads.items():
        c.part(name, "resistor", resistance=ohms)
        c.wire(f"{name}.b s2.minus")
    c.wire("s1.plus re1.coilA re2.coilA", "re1.coilB re2.coilB s1.minus")
    c.wire("s2.plus re1.common re2.common1 re2.common2", "re1.a r1.a", "re1.b r2.a", "re2.a1 r3.a", "re2.b2 r4.a")
    ends, net, heats, seen = {}, "v1 p 0 9", {}, {}
    for name, ohms, henry, limit, on, off in (("re1", 130, 0.8, 0.045, "r1", "r2"), ("re2", 55, 0.27, 0.11, "r3", "r4")):
        tau, top = henry / ohms, 9 / ohms
        ends[name] = end = end_with_coil(top / limit, tau)
        before, after = breaks(c, name, end, 2.5)
        amps = top * (1 - np.exp(-np.array(before) / tau))
        c.steady(f"{name}.coilCurrent", before + after, [*amps, 0, 0], scale=0.1)
        c.steady(f"{name}.coilVoltage", before, [9, 9])
        c.logic(f"{name}.attracted", before + after, [1, 1, 0, 0])
        c.steady(f"{on}.current", before + after, [6 / (loads[on] + CONTACT)] * 2 + [0, 0], scale=0.1)
        c.steady(f"{off}.current", [0.001, *before, *after], [6 / (loads[off] + CONTACT)] + [0] * 4, scale=0.1)
        net += f"\nr{name} p x{name} {ohms}\nl{name} x{name} 0 {henry} ic=0"
        heats[f"i(l{name})/{limit}"] = end
        seen[f"{name}.coilCurrent"] = (before, lambda d, name=name: d[f"i(l{name})"])
    listed = " and ".join(f"{end:.4f} s" for end in ends.values())
    c.source("exact", f"The coil currents of 9 V / 130 ohm and 9 V / 55 ohm are above 45 mA and 110 mA, so the relays break after {listed}. Afterwards neither the working nor the resting contact carries a current. The coil currents are repeated with ngspice.")
    confirm_ends(c, net, 1.5, 2e-4, heats, seen)


@circuit("heater-and-buzzer-overload-break", "breaking", "A heater breaks from too much current and cools down. A buzzer breaks too.")
def heater_buzzer(c):
    c.part("s1", "dcSupply", voltage=9, internalResistance=0)
    c.part("h1", "heater", resistance=3.9, heatCapacity=0.11, heatLoss=0.023, maxCurrent=1.7)
    c.part("bz1", "buzzer", ratedVoltage=4.5, ratedCurrent=0.025, minVoltage=2.2, maxCurrent=0.038)
    c.wire("s1.plus h1.a bz1.plus", "h1.b bz1.minus s1.minus")
    ends = {}
    for name, ohms, limit in (("h1", 3.9, 1.7), ("bz1", 180, 0.038)):
        amps = 9 / ohms
        ends[name] = end_of(amps / limit)
        before, after = breaks(c, name, ends[name], 4)
        c.steady(f"{name}.current", before + after, [amps] * 2 + [0] * 2, scale=amps)
        c.steady(f"{name}.power", before, [9 * amps] * 2)
        c.steady(f"{name}.voltage", before, [9] * 2)
    c.steady("bz1.loudness", [0.1, 1, 2, 4], [2, 2, 0, 0], scale=1)
    end, power, tau = ends["h1"], 81 / 3.9, 0.11 / 0.023
    t = np.array([0, 0.2, 0.5, 0.9, 1.3, 1.4, 1.7, 2.2, 3, 4])
    grown = power / 0.023 * (1 - np.exp(-np.minimum(t, end) / tau))
    warm = 293.15 + grown * np.exp(-np.maximum(t - end, 0) / tau)
    top = 293.15 + power / 0.023 * (1 - math.exp(-end / tau))
    c.changing("h1.temperature", t, warm, top)
    c.changing("h1.energy", t, power * np.minimum(t, end), power * end)
    c.source("exact", f"Loads of 9 V / 3.9 ohm / 1.7 A and 9 V / 180 ohm / 38 mA break the parts after 1 s x ln(x / (x - 1)) = {end:.4f} s and {ends['bz1']:.4f} s. The temperature grows and falls with 0.11 J/K / 0.023 W/K = {tau:.3f} s.")


@circuit("diodes-overload-break", "breaking", "Diodes and LEDs break from too much current or too much reverse voltage.")
def diodes(c):
    c.part("s1", "dcSupply", voltage=10, internalResistance=0)
    branches = {
        "d1": ("diode", 20, {"forwardVoltage": 0.62, "maxCurrent": 0.31}),
        "d2": ("schottkyDiode", 30, {"forwardVoltage": 0.42, "maxCurrent": 0.24}),
        "d3": ("led", 470, {"forwardVoltage": 1.9, "maxCurrent": 0.014}),
        "d4": ("diode", 1000, {"maxReverseVoltage": 6.4}),
        "d5": ("led", 2200, {"colour": "green", "maxReverseVoltage": 8.1}),
    }
    ends, net, heats, seen = {}, "v1 p 0 10", {}, {}
    for k, (name, (kind, ohms, props)) in enumerate(branches.items(), 1):
        c.part(f"r{k}", "resistor", resistance=ohms)
        c.part(name, kind, **props)
        forward = "maxCurrent" in props
        first, second = ("anode", "cathode") if forward else ("cathode", "anode")
        c.wire(f"s1.plus r{k}.a", f"r{k}.b {name}.{first}", f"{name}.{second} s1.minus")
        if not forward:
            ends[name] = end_of(10 / props["maxReverseVoltage"])
            before, after = breaks(c, name, ends[name], 2.5)
            c.steady(f"{name}.voltage", before, [-10] * 2)
            c.steady(f"{name}.current", before + after, [0] * 4, scale=0.01)
            continue
        ideality = 2 if kind == "led" else 1
        dark = 0.02 / math.expm1(1.9 / (2 * VT)) if kind == "led" else saturation(props["forwardVoltage"])
        amps = float(through(10, ohms, dark, ideality))
        volts = float(drop(amps, dark, ideality))
        ends[name] = end_of(amps / props["maxCurrent"])
        before, after = breaks(c, name, ends[name], 2.5)
        c.steady(f"{name}.current", before + after, [amps] * 2 + [0] * 2, scale=amps)
        c.steady(f"{name}.voltage", before, [volts] * 2)
        c.steady(f"{name}.power", before, [volts * amps] * 2)
        net += f"\nr{k} p x{k} {ohms}\nd{k} x{k} 0 m{k}\n.model m{k} d(is={dark!r} n={ideality})"
        heats[f"(10-v(x{k}))/{ohms * props['maxCurrent']}"] = ends[name]
        seen[f"{name}.voltage"] = (before, lambda d, k=k: d[f"v(x{k})"])
    listed = ", ".join(f"{name} after {end:.4f} s" for name, end in ends.items())
    c.source("exact", f"Forwards, the current follows from Lambert's W function; in reverse the whole 10 V lie across the part. With load = value / rating they break after 1 s x ln(x / (x - 1)): {listed}. The forward branches are repeated with ngspice.")
    confirm_ends(c, net, 1.8, 1e-3, heats, seen)


@circuit("bridge-rectifiers-overload-break", "breaking", "One bridge rectifier breaks from too much current, another one from too much reverse voltage.")
def bridges(c):
    c.part("s1", "dcSupply", voltage=14, internalResistance=0)
    c.part("br1", "bridgeRectifier", forwardVoltage=0.85, maxCurrent=0.43)
    c.part("r1", "resistor", resistance=22, maxPower=20)
    c.part("br2", "bridgeRectifier", forwardVoltage=0.85, maxReverseVoltage=9)
    c.part("r2", "resistor", resistance=1000)
    # The second bridge gets the voltage the other way round.
    c.wire("s1.plus br1.ac1 br2.ac2", "s1.minus br1.ac2 br2.ac1", "br1.plus r1.a", "r1.b br1.minus", "br2.plus r2.a", "r2.b br2.minus")
    dark = saturation(0.85)
    ends, net, heats, seen = {}, "v1 p 0 14", {}, {}
    for k, ohms in ((1, 22), (2, 1000)):
        amps = float(through(14, ohms, dark, 2))
        one = float(drop(amps, dark))
        load = amps / 0.43 if k == 1 else (14 - one) / 9
        name = f"br{k}"
        ends[name] = end_of(load)
        before, after = breaks(c, name, ends[name], 2.5)
        c.steady(f"{name}.voltage", before, [ohms * amps] * 2)
        c.steady(f"{name}.current", before + after, [amps] * 2 + [0] * 2, scale=amps)
        c.steady(f"{name}.power", before, [2 * one * amps] * 2)
        c.steady(f"r{k}.voltage", after, [0] * 2, scale=10)
        a, b = ("p", "0") if k == 1 else ("0", "p")
        net += f"\nd1{k} {a} x{k} si\nd2{k} {b} x{k} si\nd3{k} y{k} {a} si\nd4{k} y{k} {b} si\nr{k} x{k} y{k} {ohms}"
        heats[f"v(x{k},y{k})/{22 * 0.43}" if k == 1 else "v(x2)/9"] = ends[name]
        seen[f"{name}.voltage"] = (before, lambda d, k=k: d[f"v(x{k})"] - d[f"v(y{k})"])
    c.source("exact", f"Two diodes in series with the load carry the current, by Lambert's W function. Each of the other two blocks 14 V less one forward voltage. The ratings hold for each diode, so the bridges break after {ends['br1']:.4f} s and {ends['br2']:.4f} s. Repeated with ngspice and eight diodes.")
    confirm_ends(c, net + f"\n.model si d(is={dark!r})", 1.8, 1e-3, heats, seen)


@circuit("zener-diodes-overload-break", "breaking", "Two Zener diodes get too much power, one in reverse and one forwards.")
def zeners(c):
    c.part("s1", "dcSupply", voltage=12, internalResistance=0)
    c.part("r1", "resistor", resistance=120)
    c.part("d1", "zenerDiode", forwardVoltage=0.81, zenerVoltage=6.2, maxPower=0.21)
    c.part("r2", "resistor", resistance=100)
    c.part("d2", "zenerDiode", forwardVoltage=0.81, zenerVoltage=6.2, maxPower=0.07)
    c.wire("s1.plus r1.a r2.a", "r1.b d1.cathode", "r2.b d2.anode", "d1.anode d2.cathode s1.minus")
    back = brentq(lambda v: (12 - v) / 120 + zener_amps(-v, 0.81, 6.2), 5, 6.6, xtol=1e-15)
    front = brentq(lambda v: (12 - v) / 100 - zener_amps(v, 0.81, 6.2), 0.5, 1, xtol=1e-15)
    ends = {}
    for name, volts, amps, limit in (("d1", -back, -(12 - back) / 120, 0.21), ("d2", front, (12 - front) / 100, 0.07)):
        ends[name] = end_of(volts * amps / limit)
        before, after = breaks(c, name, ends[name], 2.5)
        c.steady(f"{name}.voltage", before, [volts] * 2)
        c.steady(f"{name}.current", before + after, [amps] * 2 + [0] * 2, scale=0.1)
        c.steady(f"{name}.power", before, [volts * amps] * 2)
    c.source("numeric", f"Roots of (12 V - V)/R = I with the Zener formula. The power is above 0.21 W and 70 mW, so the diodes break after {ends['d1']:.4f} s and {ends['d2']:.4f} s. Repeated with ngspice with the same formula.")
    net = f"v1 p 0 12\nr1 p x 120\nr2 p y 100\n{zener_spice('d1', '0', 'x', 0.81, 6.2)}\n{zener_spice('d2', 'y', '0', 0.81, 6.2)}"
    heats = {"v(x)*(12-v(x))/120/0.21": ends["d1"], "v(y)*(12-v(y))/100/0.07": ends["d2"]}
    seen = {"d1.voltage": ([0.1], lambda d: -d["v(x)"]), "d2.voltage": ([0.1], lambda d: d["v(y)"])}
    confirm_ends(c, net, 1.8, 1e-3, heats, seen)


@circuit("bipolar-transistors-overload-break", "breaking", "Two NPN and two PNP transistors break, from too much current or from too much power.")
def bipolar(c):
    c.part("s1", "dcSupply", voltage=12, internalResistance=0)
    # Name: kind, gain, base resistor, collector resistor, ratings that are not the defaults.
    stages = {
        "q1": ("npn", 220, 47000, 100, {"maxCurrent": 0.04}),
        "q2": ("npn", 160, 33000, 47, {"maxCurrent": 0.05, "maxPower": 0.31}),
        "q3": ("pnp", 90, 22000, 82, {"maxCurrent": 0.033}),
        "q4": ("pnp", 130, 56000, 220, {"maxPower": 0.12}),
    }
    ends, net, heats, seen = {}, "v1 p 0 12", {}, {}
    for k, (name, (kind, gain, rb, rc, ratings)) in enumerate(stages.items(), 1):
        c.part(name, kind, gain=gain, **ratings)
        c.part(f"rb{k}", "resistor", resistance=rb)
        c.part(f"rc{k}", "resistor", resistance=rc)
        from_plus, to_minus = ("s1.plus", "s1.minus") if kind == "npn" else ("s1.minus", "s1.plus")
        c.wire(f"{from_plus} rb{k}.a rc{k}.a", f"rb{k}.b {name}.base", f"rc{k}.b {name}.collector", f"{name}.emitter {to_minus}")

        def residual(x, gain=gain, rb=rb, rc=rc):
            ic, ib = ebers_moll(x[0], x[0] - x[1], gain)
            return [(12 - x[0]) / rb - ib, (12 - x[1]) / rc - ic]

        base, volts = newton(residual, [0.74, 7])
        ic, ib = ebers_moll(base, base - volts, gain)
        power = volts * ic + base * ib
        ratings = {"maxCurrent": 0.8, "maxPower": 0.6, **ratings}
        load = max(ic / ratings["maxCurrent"], power / ratings["maxPower"])
        ends[name] = end_of(load)
        before, after = breaks(c, name, ends[name], 2.5)
        c.steady(f"{name}.current", before + after, [ic] * 2 + [0] * 2, scale=ic)
        c.steady(f"{name}.baseCurrent", before + after, [ib] * 2 + [0] * 2, scale=ib)
        c.steady(f"{name}.voltage", before, [volts] * 2)
        c.steady(f"{name}.power", before, [power] * 2)
        plus, minus = ("p", "0") if kind == "npn" else ("0", "p")
        model = (NPN if kind == "npn" else PNP).format(gain).replace(f".model {kind[0]} ", f".model m{k} ")
        net += f"\nrb{k} {plus} b{k} {rb}\nrc{k} {plus} c{k} {rc}\nq{k} c{k} b{k} {minus} m{k}\n{model}"
        sense = f"(12-v(c{k}))/{rc}" if kind == "npn" else f"v(c{k})/{rc}"
        across = f"v(c{k})" if kind == "npn" else f"(12-v(c{k}))"
        drive = f"v(b{k})*(12-v(b{k}))/{rb}"
        heats[f"max({sense}/{ratings['maxCurrent']},({across}*{sense}+{drive})/{ratings['maxPower']})"] = ends[name]
        seen[f"{name}.voltage"] = (before, lambda d, k=k, kind=kind: d[f"v(c{k})"] if kind == "npn" else 12 - d[f"v(c{k})"])
    listed = ", ".join(f"{name} after {end:.4f} s" for name, end in ends.items())
    c.source("numeric", f"Two node equations for each transistor with the Ebers-Moll model, solved with Newton's method. The load is the larger one of current / maxCurrent and power / maxPower: {listed}. Repeated with ngspice.")
    confirm_ends(c, net, 1.8, 1e-3, heats, seen, options=FLOATING)


@circuit("mosfets-overload-break", "breaking", "An N-channel and two P-channel MOSFETs break, from too much current or from too much power.")
def mosfets(c):
    c.part("s1", "dcSupply", voltage=12, internalResistance=0)
    c.part("s2", "dcSupply", voltage=5, internalResistance=0)
    c.part("s3", "dcSupply", voltage=8.2, internalResistance=0)
    c.part("q1", "nmos", threshold=2.4, transconductance=0.35, maxCurrent=0.37)
    c.part("r1", "resistor", resistance=22, maxPower=20)
    c.part("q2", "pmos", threshold=1.7, transconductance=0.16, maxCurrent=0.24)
    c.part("r2", "resistor", resistance=33, maxPower=20)
    c.part("q3", "pmos", threshold=3.1, transconductance=0.12, maxPower=0.19)
    c.part("r3", "resistor", resistance=100)
    c.wire("s1.minus s2.minus s3.minus q1.source r2.b r3.b", "s1.plus r1.a q2.source q3.source")
    c.wire("s2.plus q1.gate q2.gate", "s3.plus q3.gate", "r1.b q1.drain", "q2.drain r2.a", "q3.drain r3.a")
    # Gate voltage from the source, threshold, transconductance, resistor.
    cases = {"q1": (5, 2.4, 0.35, 22), "q2": (7, 1.7, 0.16, 33), "q3": (3.8, 3.1, 0.12, 100)}
    ends = {}
    for name, (gate, threshold, k, ohms) in cases.items():
        volts = brentq(lambda v: (12 - v) / ohms - square_law(gate, v, threshold, k), 0, 12, xtol=1e-15)
        amps = (12 - volts) / ohms
        load = {"q1": amps / 0.37, "q2": amps / 0.24, "q3": amps * volts / 0.19}[name]
        ends[name] = end_of(load)
        before, after = breaks(c, name, ends[name], 2.5)
        c.steady(f"{name}.current", before + after, [amps] * 2 + [0] * 2, scale=0.3)
        c.steady(f"{name}.voltage", before, [volts] * 2)
        c.steady(f"{name}.gateVoltage", before, [gate] * 2)
        c.steady(f"{name}.power", before, [volts * amps] * 2)
    listed = ", ".join(f"{name} after {end:.4f} s" for name, end in ends.items())
    c.source("numeric", f"Root of (12 V - V)/R = I with the square law. The first two carry too much current in their resistive region, the third takes too much power in saturation: {listed}. The gate voltage of a P-channel MOSFET counts as positive in normal use. Repeated with the level 1 MOSFET of ngspice.")
    net = (
        "v1 p 0 12\nv2 g 0 5\nv3 h 0 8.2\nr1 p d1 22\nm1 d1 g 0 0 a l=1u w=1u\nm2 d2 g p p b l=1u w=1u\nr2 d2 0 33\n"
        "m3 d3 h p p c l=1u w=1u\nr3 d3 0 100\n.model a nmos(level=1 vto=2.4 kp=0.35 is=1e-14)\n"
        ".model b pmos(level=1 vto=-1.7 kp=0.16 is=1e-14)\n.model c pmos(level=1 vto=-3.1 kp=0.12 is=1e-14)"
    )
    heats = {
        "(12-v(d1))/22/0.37": ends["q1"],
        "v(d2)/33/0.24": ends["q2"],
        "(12-v(d3))*v(d3)/100/0.19": ends["q3"],
    }
    seen = {
        "q1.voltage": ([0.1], lambda d: d["v(d1)"]),
        "q2.voltage": ([0.1], lambda d: 12 - d["v(d2)"]),
        "q3.voltage": ([0.1], lambda d: 12 - d["v(d3)"]),
    }
    confirm_ends(c, net, 1.8, 1e-3, heats, seen, options=FLOATING)


@circuit("darlingtons-overload-break", "breaking", "Two Darlington pairs with a lower gain break, one from too much power and one from too much current.")
def darlingtons(c):
    c.part("s1", "dcSupply", voltage=9, internalResistance=0)
    stages = {"q1": (3600, 330000, 27, 0.4, 1), "q2": (1500, 100000, 39, 1, 0.085)}
    ends, net, heats, seen = {}, "v1 p 0 9", {}, {}
    for k, (name, (gain, rb, rc, most_power, most_amps)) in enumerate(stages.items(), 1):
        c.part(name, "darlington", gain=gain, maxPower=most_power, maxCurrent=most_amps)
        c.part(f"rb{k}", "resistor", resistance=rb)
        c.part(f"rc{k}", "resistor", resistance=rc)
        c.wire(f"s1.plus rb{k}.a rc{k}.a", f"rb{k}.b {name}.base", f"rc{k}.b {name}.collector", f"{name}.emitter s1.minus")
        each = math.sqrt(1 + gain) - 1

        def flows(x, each=each):
            i1, b1 = ebers_moll(x[0] - x[1], x[0] - x[2], each)
            i2, b2 = ebers_moll(x[1], x[1] - x[2], each)
            return i1, b1, i2, b2

        def residual(x, rb=rb, rc=rc, flows=flows):
            i1, b1, i2, b2 = flows(x)
            return [(9 - x[0]) / rb - b1, i1 + b1 - b2, (9 - x[2]) / rc - i1 - i2]

        x = newton(residual, [1.4, 0.75, 5])
        i1, b1, i2, _ = flows(x)
        amps, power = i1 + i2, x[2] * (i1 + i2) + x[0] * b1
        ends[name] = end_of(max(amps / most_amps, power / most_power))
        before, after = breaks(c, name, ends[name], 2.5)
        c.steady(f"{name}.current", before + after, [amps] * 2 + [0] * 2, scale=0.1)
        c.steady(f"{name}.baseCurrent", before + after, [b1] * 2 + [0] * 2, scale=5e-5)
        c.steady(f"{name}.voltage", before, [x[2]] * 2)
        c.steady(f"{name}.power", before, [power] * 2)
        net += f"\nrb{k} p b{k} {rb}\nrc{k} p c{k} {rc}\nqa{k} c{k} b{k} e{k} m{k}\nqb{k} c{k} e{k} 0 m{k}\n{NPN.format(repr(each)).replace('.model n ', f'.model m{k} ')}"
        amount = f"(9-v(c{k}))/{rc}"
        heats[f"max({amount}/{most_amps},(v(c{k})*{amount}+v(b{k})*(9-v(b{k}))/{rb})/{most_power})"] = ends[name]
        seen[f"{name}.voltage"] = (before, lambda d, k=k: d[f"v(c{k})"])
    c.source("numeric", f"Three node equations for each pair, with two Ebers-Moll transistors of gain sqrt(1 + gain) - 1, solved with Newton's method. They break after {ends['q1']:.4f} s and {ends['q2']:.4f} s. Repeated with ngspice.")
    confirm_ends(c, net, 1.8, 1e-3, heats, seen, options=FLOATING)


@circuit("motor-overload-breaks", "breaking", "A motor with much friction carries too much current. It breaks, and then runs down slowly.")
def motor(c):
    c.part("s1", "dcSupply", voltage=6, internalResistance=0)
    c.part("m1", "motor", resistance=3.3, inductance=0.002, motorConstant=0.02, inertia=9e-5, friction=2.1e-4, maxCurrent=0.8)
    c.wire("s1.plus m1.plus", "m1.minus s1.minus")
    # Unknowns: current, speed, heat and the constant 1. The current never changes its sign.
    a = np.array(
        [
            [-3.3 / 0.002, -0.02 / 0.002, 0, 6 / 0.002],
            [0.02 / 9e-5, -2.1e-4 / 9e-5, 0, 0],
            [1 / 0.8, 0, -1, 0],
            [0, 0, 0, 0],
        ]
    )

    def at(moment):
        return expm(a * moment) @ [0, 0, 0, 1]

    end = brentq(lambda t: at(t)[2] - 1, 0.1, 5, xtol=1e-13)
    assert min(at(x)[0] for x in np.linspace(0, end, 400)) >= 0
    top, fall = at(end)[1], 9e-5 / 2.1e-4
    before, after = breaks(c, "m1", end, 2)
    t = np.array([0, 0.005, 0.02, 0.06, 0.15, 0.3, 0.5, *before[1:], *after[:1], 1.1, 1.3, 1.6, 2])
    states = np.array([at(x) if x < end else [0, top * math.exp(-(x - end) / fall), 0, 0] for x in t])
    fine = np.array([at(x)[:2] for x in np.linspace(0, end, 4001)]).max(axis=0)
    c.changing("m1.current", t, states[:, 0], fine[0])
    c.changing("m1.speed", t, states[:, 1], fine[1])
    c.changing("m1.power", t, 6 * states[:, 0], 6 * fine[0])
    c.changing("m1.torque", t, 0.02 * states[:, 0], 0.02 * fine[0])
    c.source("exact", f"Three linear equations for current, speed and heat, solved with the matrix exponential. The large current at the start counts too, so the motor breaks after {end:.4f} s. Then the friction slows it down with J/b = {fall:.4f} s. Repeated with ngspice.")
    net = "v1 p 0 6\nr1 p x 3.3\nl1 x y 2m ic=0\nbk y 0 v=0.02*v(w)\nbt 0 w i=0.02*i(l1)-2.1e-4*v(w)\nc1 w 0 90u ic=0"
    early = [float(x) for x in t if x < end]
    confirm_ends(c, net, 1, 5e-5, {"i(l1)/0.8": end}, {"m1.current": (early, lambda d: d["i(l1)"]), "m1.speed": (early, lambda d: d["v(w)"])})


@circuit("capacitor-overload-on-current-source", "breaking", "A steady current fills a capacitor until its voltage has been too high for a while. Then the source reaches its highest voltage.")
def capacitor(c):
    c.part("i1", "currentSource", current=0.023, maxVoltage=17)
    c.part("c1", "capacitor", capacitance=0.0022, maxVoltage=7.5)
    c.wire("i1.plus c1.a", "c1.b i1.minus")
    slope = 0.023 / 0.0022
    # Load = slope x t / 7.5 V. The heat is then (slope / 7.5 V) x (t - 1 + exp(-t)).
    end = brentq(lambda t: slope / 7.5 * (t - 1 + math.exp(-t)) - 1, 0.1, 5, xtol=1e-14)
    assert slope * end < 17
    before, after = breaks(c, "c1", end, 2.2)
    t = np.array([0, 0.1, 0.3, 0.6, 0.9, 1.2, before[1]])
    late = np.array([*t, after[0], 1.8, 2.2])
    c.changing("c1.voltage", t, slope * t, slope * end)
    c.changing("c1.power", t, 0.023 * slope * t, 0.023 * slope * end)
    c.changing("c1.energy", t, 0.0011 * (slope * t) ** 2, 0.0011 * (slope * end) ** 2)
    c.changing("i1.energy", late, 0.0011 * (slope * np.minimum(late, end)) ** 2, 0.0011 * (slope * end) ** 2)
    c.steady("i1.current", before + after, [0.023] * 2 + [0] * 2, scale=0.023)
    c.steady("i1.voltage", after, [17 + 0.023 * 0.01] * 2)
    c.source("exact", f"V = I t / C = {slope:.4f} V/s x t. The load V / 7.5 V grows steadily, so the heat is {slope / 7.5:.4f} x (t - 1 + exp(-t)) with t in seconds. It reaches 1 after {end:.4f} s. Repeated with ngspice.")
    confirm_ends(c, "i1 0 p 0.023\nc1 p 0 2.2m ic=0\nr1 p 0 1e12", 1.6, 5e-4, {"v(p)/7.5": end}, {"c1.voltage": (list(t), lambda d: d["v(p)"])})


@circuit("lamp-overload-limit", "breaking", "A 12 V lamp that stands only 1.25 times its rated power burns out on 17 V.")
def lamp(c):
    c.part("s1", "dcSupply", voltage=17, internalResistance=0.05)
    c.part("l1", "lamp", ratedVoltage=12, ratedPower=5, heatingTime=0.12, maxOverload=1.25)
    c.wire("s1.plus l1.a", "l1.b s1.minus")
    lamp = Filament(12, 5, 0.12)

    def rate(_, y):
        r = lamp.ohms(y[0])
        power = (17 / (0.05 + r)) ** 2 * r
        return [(power - lamp.lost(y[0])) / lamp.capacity, power / 6.25 - y[1]]

    def full(_, y):
        return y[1] - 1

    full.terminal = True
    run = solve_ivp(rate, (0, 5), [ROOM, 0], events=full, **EXACT)
    end = run.t_events[0][0]
    amps, (kelvin,) = settled(17, [lamp], 0.05)
    before, after = breaks(c, "l1", end, 2)
    c.steady("l1.current", [0.5, before[1], *after], [amps] * 2 + [0] * 2, scale=0.5)
    c.steady("l1.temperature", [0.5, before[1]], [kelvin] * 2)
    c.steady("l1.power", [0.5, before[1]], [amps**2 * lamp.ohms(kelvin)] * 2)
    c.steady("l1.brightness", [0.5, before[1]], [(kelvin**4 - ROOM**4) / (HOT**4 - ROOM**4)] * 2)
    c.source("numeric", f"The heat equation of the lamp together with 1 s dh/dt = power / (1.25 x 5 W) - h, solved with the Radau method. It burns out after {end:.4f} s. Repeated with ngspice.")
    net = f"v1 e 0 17\nr1 e p 0.05\n{lamp.spice('1', 'p', '0')}"
    seen = {"l1.current": ([0.5], lambda d: -d["i(v1)"]), "l1.temperature": ([0.5], lambda d: d["v(t1)"])}
    confirm_ends(c, net, 1.5, 1e-4, {"-v(p)*i(v1)/6.25": end}, seen)


@circuit("resistor-overload-on-ac", "breaking", "On a.c., the load of a resistor rises and falls. Its average decides when it breaks.")
def on_ac(c):
    c.part("ac1", "acSupply", rmsVoltage=11, frequency=25, internalResistance=0)
    c.part("r1", "resistor", resistance=82, maxPower=1.05)
    c.wire("ac1.plus r1.a", "r1.b ac1.minus")
    load, w = 121 / 82 / 1.05, 2 * math.pi * 50

    def heat(t):
        """1 s dh/dt = load x (1 - cos(wt)) - h, with w = 2 pi x 50 Hz."""
        wave = (np.cos(w * t) + w * np.sin(w * t) - np.exp(-t)) / (1 + w * w)
        return load * (1 - np.exp(-t) - wave)

    fine = np.linspace(0, 3, 300001)
    first = np.argmax(heat(fine) >= 1)
    end = brentq(lambda t: heat(t) - 1, fine[first - 1], fine[first], xtol=1e-14)
    breaks(c, "r1", end, 1.6)
    t = np.array([0, 0.004, 0.013, 0.027, 0.505, 0.93, 1.15, 1.35, 1.5, 1.6])
    volts = 11 * math.sqrt(2) * np.sin(50 * math.pi * t)
    c.changing("r1.current", t, np.where(t < end, volts / 82, 0), 11 * math.sqrt(2) / 82)
    c.changing("r1.power", t, np.where(t < end, volts**2 / 82, 0), 2 * 121 / 82)
    c.source("exact", f"The load is {load:.4f} x (1 - cos(2 pi x 50 Hz x t)). The solution of 1 s dh/dt = load - h reaches 1 after {end:.4f} s. Repeated with ngspice.")
    confirm_ends(
        c,
        f"v1 p 0 sin(0 {11 * math.sqrt(2)!r} 25)\nr1 p 0 82",
        1.4,
        1e-4,
        {"v(p)^2/82/1.05": end},
        {"r1.current": ([0, 0.004, 0.013, 0.027, 0.505, 0.93, 1.15], lambda d: d["v(p)"] / 82)},
    )


@circuit("slow-fuse", "fuse", "A slow fuse takes a while to melt when it carries more than its rated current.")
def slow_fuse(c):
    c.part("b1", "battery")
    c.part("fu1", "fuse", ratedCurrent=0.4, resistance=0.3, meltingTime=0.35)
    c.part("r1", "resistor", resistance=9.1)
    c.wire("b1.plus fu1.a", "fu1.b r1.a", "r1.b b1.minus")
    amps = 6 / (SUPPLY + 0.3 + 9.1)
    load = (amps / 0.4) ** 2
    end = 0.35 * end_of(load)
    before, after = around(end)
    t = [0.02, before, after, 1]
    c.logic("fu1.broken", t, [0, 0, 1, 1])
    c.steady("fu1.current", t, [amps] * 2 + [0] * 2, scale=0.6)
    c.steady("fu1.voltage", t[:2], [0.3 * amps] * 2)
    c.steady("fu1.power", t, [0.3 * amps**2] * 2 + [0] * 2, scale=0.1)
    c.source("exact", f"Load = (I / 0.4 A)^2 = {load:.4f} with I = 6 / 9.41, so it melts after 0.35 s x ln(x / (x - 1)) = {end:.4f} s.")


@circuit("overload-with-a-pause", "breaking", "A resistor cools during a pause, but not completely, so the second overload breaks it sooner than the first would have.")
def pause(c):
    c.part("s1", "dcSupply", voltage=13, internalResistance=0)
    c.part("r1", "resistor", maxPower=0.8)
    c.wire("s1.plus r1.a", "r1.b s1.minus")
    c.edit(0.45, "s1", "voltage", 0)
    c.edit(1.05, "s1", "voltage", 13)
    load = 1.69 / 0.8
    warm = load * (1 - math.exp(-0.45)) * math.exp(-0.6)
    more = math.log((load - warm) / (load - 1))
    assert 0.41 < more < 0.43
    t = [0.2, 0.44, 0.7, 1.041, 1.05 + round(0.98 * more, 3), 1.05 + round(1.02 * more, 3), 2]
    c.logic("r1.broken", t, [0, 0, 0, 0, 0, 1, 1])
    c.steady("r1.current", t, [0.13, 0.13, 0, 0, 0.13, 0, 0], scale=0.13)
    c.steady("s1.voltage", t, [13, 13, 0, 0, 13, 13, 13], scale=13)
    c.source("exact", f"1 s dh/dt = load - h with a load of {load:.4f}, then 0, then {load:.4f} again. After the pause the heat is {warm:.4f}, so the resistor breaks {more:.4f} s later.")
