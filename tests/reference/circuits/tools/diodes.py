"""Diodes: curves, rectifiers, Zener circuits, protection of coils, a complete power supply."""

import math

import numpy as np
from scipy.integrate import solve_ivp
from scipy.optimize import brentq
from scipy.special import wrightomega

from common import CONTACT, FLOATING, SUPPLY, VT, circuit


def saturation(forward):
    """Saturation current of a diode that has this voltage at 10 mA."""
    return 0.01 / math.expm1(forward / VT)


def through(volts, ohms, dark, ideality=1.0):
    """Current through a resistor and a diode in series: exact, with Lambert's W function."""
    v = ideality * VT
    volts = np.asarray(volts, dtype=float)
    return v / ohms * wrightomega(math.log(dark * ohms / v) + (volts + dark * ohms) / v) - dark


def drop(amps, dark, ideality=1.0):
    return ideality * VT * np.log1p(np.asarray(amps) / dark)


SILICON = saturation(0.7)


@circuit("diode-current-voltage-curve", "current-voltage curve", "A silicon and a Schottky diode with series resistors at seven voltages, and one diode the wrong way round.")
def diode_curve(c):
    c.part("s1", "dcSupply", voltage=0.4, internalResistance=0)
    parts = {"d1": ("diode", SILICON), "d2": ("schottkyDiode", saturation(0.3))}
    for k, (name, (kind, _)) in enumerate(parts.items(), 1):
        c.part(f"r{k}", "resistor", resistance=100)
        c.part(name, kind)
        c.wire(f"s1.plus r{k}.a", f"r{k}.b {name}.anode", f"{name}.cathode s1.minus")
    c.part("r3", "resistor", resistance=100)
    c.part("d3", "diode")
    c.wire("s1.plus r3.a", "r3.b d3.cathode", "d3.anode s1.minus")
    volts = [0.4, 0.6, 0.8, 1, 2, 5, 12]
    for k, volt in enumerate(volts[1:], 1):
        c.edit(0.01 * k, "s1", "voltage", volt)
    t = [0.01 * k + 0.005 for k in range(7)]
    nets = [
        f"v1 p 0 {v}\nr1 p x 100\nd1 x 0 si\nr2 p y 100\nd2 y 0 sc\n.model si d(is={SILICON!r})\n"
        f".model sc d(is={saturation(0.3)!r})"
        for v in volts
    ]
    seen = {}
    for name, node in (("d1", "x"), ("d2", "y")):
        amps = through(volts, 100, parts[name][1])
        c.steady(f"{name}.current", t, amps)
        c.steady(f"{name}.voltage", t, drop(amps, parts[name][1]))
        c.steady(f"{name}.power", t, amps * drop(amps, parts[name][1]))
        seen[f"{name}.voltage"] = lambda d, node=node: d[f"v({node})"]
        seen[f"{name}.current"] = lambda d, node=node: (d["v(p)"] - d[f"v({node})"]) / 100
    c.steady("d3.current", t[5:], [0, 0], scale=0.05)
    c.steady("d3.voltage", t[5:], [-5, -12])
    c.source("exact", "I = (V_T/R) W(...) - I_S with Lambert's W function, and I_S from the forward voltage at 10 mA. Repeated with the diode model of ngspice.")
    c.confirm_points(nets, t, seen)


@circuit("half-wave-rectifier", "half-wave rectifier", "One diode lets only the positive halves of an a.c. voltage through.")
def half_wave(c):
    c.part("ac1", "acSupply", rmsVoltage=6)
    c.part("d1", "diode")
    c.part("r1", "resistor", resistance=220)
    c.wire("ac1.plus d1.anode", "d1.cathode r1.a", "r1.b ac1.minus")
    peak, w = 6 * math.sqrt(2), 2 * math.pi * 50
    t = np.array([0, 0.4, 0.8, 1.5, 3, 5, 7, 8.6, 9.5, 12, 15, 19, 21, 24, 26, 29.3, 35, 40.6, 43]) * 1e-3
    amps = through(peak * np.sin(w * t), 220 + SUPPLY, SILICON)
    top = through(peak, 220 + SUPPLY, SILICON)
    c.changing("r1.voltage", t, 220 * amps, 220 * top)
    c.changing("d1.current", t, amps, top)
    c.changing("d1.voltage", t, peak * np.sin(w * t) - amps * (220 + SUPPLY), peak)
    c.source("exact", "Lambert's W function for a diode and 220.01 ohm in series, at each moment. Repeated with ngspice.")
    c.confirm_run(
        f"v1 e 0 sin(0 {peak!r} 50)\nr1 e p 0.01\nd1 p q si\nr2 q 0 220\n.model si d(is={SILICON!r})",
        0.043,
        5e-6,
        {"r1.voltage": lambda d: d["v(q)"], "d1.voltage": lambda d: d["v(p)"] - d["v(q)"]},
    )


@circuit("half-wave-rectifier-smoothed", "smoothed rectifier", "A capacitor smooths the output of a half-wave rectifier.")
def half_wave_smoothed(c):
    c.part("ac1", "acSupply", rmsVoltage=7, internalResistance=2)
    c.part("d1", "diode")
    c.part("c1", "electrolyticCapacitor", capacitance=2.2e-4)
    c.part("r1", "resistor", resistance=470)
    c.wire("ac1.plus d1.anode", "d1.cathode c1.plus r1.a", "c1.minus r1.b ac1.minus")
    peak, w = 7 * math.sqrt(2), 2 * math.pi * 50

    def amps(t, v):
        return through(peak * np.sin(w * t) - v, 2, SILICON)

    run = solve_ivp(
        lambda t, y: [(amps(t, y[0]) - y[0] / 470) / 2.2e-4], (0, 0.1), [0], method="Radau", rtol=1e-10, atol=1e-12, max_step=5e-5, dense_output=True
    )
    t = np.array([0, 1, 2, 3, 4, 5, 8, 14, 20, 22.5, 24, 25, 32, 40, 43.5, 44.6, 50, 62, 71, 84, 91, 100]) * 1e-3
    fine = np.linspace(0, 0.1, 100001)
    volts = run.sol(fine)[0]
    c.changing("r1.voltage", t, run.sol(t)[0], volts.max())
    c.changing("d1.current", t, amps(t, run.sol(t)[0]), amps(fine, volts).max())
    c.source("numeric", "C dV/dt = I_diode - V/470 ohm, solved with the Radau method (relative error 1e-10). The current of the diode with 2 ohm in series comes from Lambert's W function. Repeated with ngspice.")
    c.confirm_run(
        f"v1 e 0 sin(0 {peak!r} 50)\nr1 e p 2\nd1 p q si\nc1 q 0 220u ic=0\nr2 q 0 470\n.model si d(is={SILICON!r})",
        0.1,
        5e-6,
        {"r1.voltage": lambda d: d["v(q)"], "d1.current": lambda d: -d["i(v1)"]},
    )


@circuit("bridge-rectifier", "full-wave rectifier", "A bridge rectifier turns both halves of an a.c. voltage the same way.")
def bridge(c):
    c.part("ac1", "acSupply", rmsVoltage=9, frequency=60)
    c.part("br1", "bridgeRectifier")
    c.part("r1", "resistor", resistance=330)
    c.wire("ac1.plus br1.ac1", "ac1.minus br1.ac2", "br1.plus r1.a", "r1.b br1.minus")
    peak, w = 9 * math.sqrt(2), 2 * math.pi * 60
    t = np.array([0, 0.3, 0.7, 1.5, 3, 4.2, 6, 7.5, 8.1, 9.5, 11, 12.5, 14, 15.8, 17.2, 18.6, 21, 23, 27]) * 1e-3
    volts = np.abs(peak * np.sin(w * t))
    amps = through(volts, 330 + SUPPLY, SILICON, 2)
    top = through(peak, 330 + SUPPLY, SILICON, 2)
    c.changing("br1.voltage", t, 330 * amps, 330 * top)
    c.changing("br1.current", t, amps, top)
    c.changing("ac1.current", t, np.sign(np.sin(w * t)) * amps, top)
    # Power lost in the diodes: two in series at any moment.
    c.changing("br1.power", t, amps * drop(amps, SILICON, 2), top * drop(top, SILICON, 2))
    c.source("exact", "At any moment two of the diodes are in series with 330.01 ohm, which is one diode with an ideality of 2 in Lambert's W function. Repeated with ngspice and four diodes.")
    c.confirm_run(
        f"v1 e m sin(0 {peak!r} 60)\nr1 e a 0.01\nd1 a p si\nd2 m p si\nd3 0 a si\nd4 0 m si\nr2 p 0 330\nc1 a 0 1p\nc2 m 0 1p\n.model si d(is={SILICON!r})",
        0.027,
        5e-6,
        {"br1.voltage": lambda d: d["v(p)"], "ac1.current": lambda d: -d["i(v1)"]},
        options=FLOATING,
    )


@circuit("bridge-rectifier-smoothed", "smoothed rectifier", "A bridge rectifier with a smoothing capacitor and a load of 50 mA.")
def bridge_smoothed(c):
    c.part("ac1", "acSupply", rmsVoltage=9, internalResistance=3)
    c.part("br1", "bridgeRectifier")
    c.part("c1", "electrolyticCapacitor", capacitance=4.7e-4)
    c.part("r1", "resistor", resistance=220)
    c.part("am1", "ammeter")
    c.wire("ac1.plus br1.ac1", "ac1.minus br1.ac2", "br1.plus c1.plus am1.a", "am1.b r1.a", "r1.b c1.minus br1.minus")
    peak, w, load = 9 * math.sqrt(2), 2 * math.pi * 50, 220.001

    def amps(t, v):
        return through(np.abs(peak * np.sin(w * t)) - v, 3, SILICON, 2)

    run = solve_ivp(
        lambda t, y: [(amps(t, y[0]) - y[0] / load) / 4.7e-4], (0, 0.1), [0], method="Radau", rtol=1e-10, atol=1e-12, max_step=5e-5, dense_output=True
    )
    t = np.array([0, 1, 2, 3, 5, 8, 11, 13, 15, 18, 24, 25.5, 32, 34.5, 41, 55, 63.7, 75, 84.4, 97]) * 1e-3
    fine = np.linspace(0, 0.1, 100001)
    volts = run.sol(fine)[0]
    current = amps(fine, volts)
    assert current.max() / 2 < 3 and current.mean() < 0.3  # far from breaking
    c.changing("c1.voltage", t, run.sol(t)[0], volts.max())
    c.changing("am1.current", t, run.sol(t)[0] / load, volts.max() / load)
    c.changing("br1.current", t, amps(t, run.sol(t)[0]), current.max())
    c.source("numeric", "C dV/dt = I_bridge - V/220 ohm, solved with the Radau method (relative error 1e-10). The bridge is two diodes in series with the 3 ohm of the supply. Repeated with ngspice and four diodes.")
    c.confirm_run(
        f"v1 e m sin(0 {peak!r} 50)\nr1 e a 3\nd1 a p si\nd2 m p si\nd3 0 a si\nd4 0 m si\nc1 p 0 470u ic=0\nr2 p 0 {load}\nr3 a 0 1e10\nr4 m 0 1e10\n.model si d(is={SILICON!r})",
        0.1,
        5e-6,
        {"c1.voltage": lambda d: d["v(p)"], "br1.current": lambda d: np.abs(d["i(v1)"])},
        options=FLOATING,
    )


@circuit("voltage-doubler", "smoothed rectifier", "Two diodes and two capacitors make nearly twice the peak of an a.c. voltage.")
def doubler(c):
    c.part("ac1", "acSupply", rmsVoltage=5, internalResistance=10)
    c.part("d1", "diode")
    c.part("d2", "diode")
    c.part("c1", "capacitor", capacitance=4.7e-5)
    c.part("c2", "capacitor", capacitance=4.7e-5)
    c.part("r1", "resistor", resistance=4700)
    c.wire("ac1.plus d1.anode d2.cathode", "d1.cathode c1.a r1.a", "c1.b c2.a ac1.minus", "c2.b d2.anode r1.b")
    peak, w = 5 * math.sqrt(2), 2 * math.pi * 50

    def flows(t, up, low):
        """Currents of the two diodes. The other one only leaks 1e-14 A, which is left out."""
        e = peak * np.sin(w * t)
        return through(e - up, 10, SILICON), through(-e - low, 10, SILICON)

    def rate(t, y):
        a, b = flows(t, y[0], y[1])
        load = (y[0] + y[1]) / 4700
        return [(a - load) / 4.7e-5, (b - load) / 4.7e-5]

    run = solve_ivp(rate, (0, 0.12), [0, 0], method="Radau", rtol=1e-10, atol=1e-12, max_step=5e-5, dense_output=True)
    t = np.array([0, 1, 2, 4, 8, 11, 13, 16, 22, 25, 34, 43, 55, 66, 78, 90, 103, 114, 120]) * 1e-3
    fine = np.linspace(0, 0.12, 60001)
    up, low = run.sol(t)
    top = run.sol(fine)
    c.changing("r1.voltage", t, up + low, top.sum(axis=0).max())
    c.changing("c1.voltage", t, up, top[0].max())
    c.changing("c2.voltage", t, low, top[1].max())
    c.source("numeric", "Two capacitor equations, solved with the Radau method (relative error 1e-10). The diode currents through 10 ohm come from Lambert's W function. Repeated with ngspice.")
    c.confirm_run(
        f"v1 e 0 sin(0 {peak!r} 50)\nr1 e a 10\nd1 a p si\nd2 m a si\nc1 p 0 47u ic=0\nc2 0 m 47u ic=0\nr2 p m 4700\n.model si d(is={SILICON!r})",
        0.12,
        5e-6,
        {"c1.voltage": lambda d: d["v(p)"], "c2.voltage": lambda d: -d["v(m)"], "r1.voltage": lambda d: d["v(p)"] - d["v(m)"]},
    )


def zener_amps(volts, forward, breakdown):
    """Current from anode to cathode at a voltage from anode to cathode."""
    return saturation(forward) * math.expm1(volts / VT) - 0.005 * math.exp((-volts - breakdown) / VT)


def zener_spice(name, anode, cathode, forward, breakdown):
    v = f"v({anode},{cathode})"
    return (
        f"b{name} {anode} {cathode} i={saturation(forward)!r}*(exp({v}/{VT!r})-1)"
        f"-0.005*exp((-{v}-{breakdown})/{VT!r})"
    )


@circuit("zener-diode-curve", "current-voltage curve", "A Zener diode in reverse and forwards, at seven currents.")
def zener_curve(c):
    c.part("g1", "signalGenerator", waveform="square", amplitude=0, offset=-12)
    c.part("r1", "resistor", resistance=220)
    c.part("d1", "zenerDiode", zenerVoltage=5.6)
    c.wire("g1.plus r1.a", "r1.b d1.anode", "d1.cathode g1.minus")
    volts = [-12, -8, -6, -5.6, 0.7, 2, 9]
    for k, volt in enumerate(volts[1:], 1):
        c.edit(0.01 * k, "g1", "offset", volt)
    t = [0.01 * k + 0.005 for k in range(7)]
    ohms = 220 + SUPPLY
    across = [brentq(lambda v: (e - v) / ohms - zener_amps(v, 0.7, 5.6), -6, 0.9, xtol=1e-15) for e in volts]
    amps = (np.array(volts) - across) / ohms
    c.steady("d1.voltage", t, across)
    c.steady("d1.current", t, amps)
    c.steady("d1.power", t, amps * across)
    c.source("numeric", "Root of (E - V)/220.01 = I_S (exp(V/V_T) - 1) - 5 mA exp((-V - 5.6 V)/V_T). Repeated with ngspice: first with the same formula, then with its own diode model with breakdown.")
    nets = [f"v1 e 0 {e}\nr1 e x {ohms}\n{zener_spice('d1', 'x', '0', 0.7, 5.6)}" for e in volts]
    c.confirm_points(nets, t, {"d1.voltage": lambda d: d["v(x)"]})
    nets = [f"v1 e 0 {e}\nr1 e x {ohms}\nd1 x 0 z\n.model z d(is={SILICON!r} bv=5.6 ibv=5m)" for e in volts]
    c.confirm_points(nets, t, {"d1.voltage": lambda d: d["v(x)"]})


@circuit("zener-regulator", "Zener regulator", "A Zener diode keeps the output near 5.1 V while the supply and the load change.")
def zener_regulator(c):
    c.part("s1", "dcSupply", voltage=9)
    c.part("r1", "resistor", resistance=150)
    c.part("d1", "zenerDiode")
    c.part("r2", "resistor", resistance=1000)
    c.wire("s1.plus r1.a", "r1.b d1.cathode r2.a", "d1.anode r2.b s1.minus")
    states = [(9, 1000), (12, 1000), (12, 470), (12, 270), (7, 1000), (7, 220)]
    for k in range(1, len(states)):
        for index, (part, prop) in enumerate((("s1", "voltage"), ("r2", "resistance"))):
            if states[k][index] != states[k - 1][index]:
                c.edit(0.01 * k, part, prop, states[k][index])
    t = [0.01 * k + 0.005 for k in range(len(states))]
    out = [
        brentq(lambda v: (e - v) / (150 + SUPPLY) - v / load + zener_amps(-v, 0.7, 5.1), 0, 5.4, xtol=1e-15)
        for e, load in states
    ]
    amps = [zener_amps(-v, 0.7, 5.1) for v in out]
    c.steady("r2.voltage", t, out)
    c.steady("d1.current", t[:5], amps[:5])  # in the last state the diode hardly conducts
    c.steady("s1.current", t, [(e - v) / 150.01 for (e, _), v in zip(states, out)])
    c.source("numeric", "Root of (E - V)/150.01 = V/R + 5 mA exp((V - 5.1 V)/V_T). In the last state the load takes too much and the voltage drops. Repeated with ngspice: once with the same formula and once with its own diode model.")
    nets = [f"v1 e 0 {e}\nr1 e x 150.01\nr2 x 0 {r}\n{zener_spice('d1', '0', 'x', 0.7, 5.1)}" for e, r in states]
    c.confirm_points(nets, t, {"r2.voltage": lambda d: d["v(x)"], "s1.current": lambda d: -d["i(v1)"]})
    nets = [f"v1 e 0 {e}\nr1 e x 150.01\nr2 x 0 {r}\nd1 0 x z\n.model z d(is={SILICON!r} bv=5.1 ibv=5m)" for e, r in states]
    c.confirm_points(nets, t, {"r2.voltage": lambda d: d["v(x)"], "s1.current": lambda d: -d["i(v1)"]})


@circuit("zener-clipper", "Zener regulator", "Two Zener diodes back to back cut off the tops of a sine wave.")
def clipper(c):
    c.part("g1", "signalGenerator", amplitude=10, frequency=200)
    c.part("r1", "resistor", resistance=1000)
    c.part("d1", "zenerDiode", zenerVoltage=4.7)
    c.part("d2", "zenerDiode", zenerVoltage=3.3)
    c.wire("g1.plus r1.a", "r1.b d1.anode", "d1.cathode d2.cathode", "d2.anode g1.minus")
    t = np.array([0, 0.2, 0.4, 0.7, 1, 1.25, 1.6, 2, 2.3, 2.7, 3, 3.4, 3.8, 4.2, 4.6, 5.3, 6.2, 7.2, 8.7]) * 1e-3

    def inner(amps, breakdown):
        """Voltage from anode to cathode at a given current."""
        return brentq(lambda v: zener_amps(v, 0.7, breakdown) - amps, -6, 1, xtol=1e-15)

    def solve(e):
        return brentq(lambda i: e - 1000.01 * i - inner(i, 4.7) + inner(-i, 3.3), -0.011, 0.011, xtol=1e-17)

    drive = 10 * np.sin(2 * math.pi * 200 * t)
    amps = np.array([solve(e) for e in drive])
    # Forwards through the first diode the second one breaks down, and the other way round.
    c.changing("d1.current", t, amps, solve(10) if solve(10) > -solve(-10) else -solve(-10))
    c.changing("d1.anodePotential", t, drive - 1000.01 * amps, 10 + 1000.01 * solve(-10))
    c.changing("g1.voltage", t, drive - SUPPLY * amps, 10)
    c.source("numeric", "Root of E = 1000.01 I + V1(I) + V2(I) with the Zener formula, at each moment. Repeated with ngspice.")
    c.confirm_run(
        f"v1 e 0 sin(0 10 200)\nr1 e x 1000.01\n{zener_spice('d1', 'x', 'y', 0.7, 4.7)}\n{zener_spice('d2', '0', 'y', 0.7, 3.3)}",
        0.0087,
        2e-6,
        {"d1.anodePotential": lambda d: d["v(x)"], "d1.current": lambda d: -d["i(v1)"]},
    )


@circuit("coil-with-protection-diode", "protection diode", "When the switch opens, the current of the coil goes on through a diode and dies away.")
def flyback(c):
    c.part("b1", "battery", voltage=12)
    c.part("sw1", "switch", closed=True)
    c.part("l1", "inductor", inductance=0.05, resistance=48)
    c.part("d1", "diode")
    c.wire("b1.plus sw1.a", "sw1.b l1.a d1.cathode", "l1.b d1.anode b1.minus")
    c.edit(0.008, "sw1", "closed", False)
    feed = 48 + SUPPLY + CONTACT
    tau = 0.05 / feed
    start = 12 / feed * (1 - math.exp(-0.008 / tau))
    run = solve_ivp(
        lambda _, y: [-(48 * y[0] + drop(max(y[0], 0), SILICON)) / 0.05], (0, 0.007), [start], method="Radau", rtol=1e-10, atol=1e-13, max_step=1e-5, dense_output=True
    )
    t = np.array([0, 0.3, 0.7, 1.2, 2, 3.5, 6, 7.9, 8.1, 8.4, 8.8, 9.3, 9.8, 10.4, 11.2, 12, 15]) * 1e-3
    after = t > 0.008
    amps = np.where(after, run.sol(np.maximum(t - 0.008, 0))[0], 12 / feed * (1 - np.exp(-t / tau)))
    freed = np.where(after, np.maximum(amps, 0), 0)
    c.changing("l1.current", t, amps, start)
    c.changing("d1.current", t, freed, start)
    on = np.where(after, 0, 12 - (SUPPLY + CONTACT) * amps)
    c.changing("l1.voltage", t[:-2], (on - np.where(after, drop(freed, SILICON), 0))[:-2], 12)
    c.source("numeric", "Growth: 12 V / 48.011 ohm x (1 - exp(-t R/L)). Decay: L dI/dt = -48 I - V_T ln(1 + I/I_S), solved with the Radau method. Repeated with ngspice.")
    c.confirm_run(
        f"v1 e 0 12\nr1 e p r='time<8m ? 0.011 : 1e13'\nl1 p q 50m ic=0\nr2 q 0 48\nd1 0 p si\n.model si d(is={SILICON!r})",
        0.015,
        2e-6,
        {"l1.current": lambda d: d["i(l1)"], "l1.voltage": lambda d: d["v(p)"]},
    )


@circuit("mains-power-supply", "power supply", "A complete power supply: transformer, bridge rectifier, capacitor, voltage regulator and load.")
def power_supply(c):
    c.part("ac1", "acSupply", rmsVoltage=24)
    c.part("tr1", "transformer", primaryTurns=800, secondaryTurns=400)
    c.part("br1", "bridgeRectifier")
    c.part("c1", "electrolyticCapacitor", capacitance=1e-3)
    c.part("u1", "voltageRegulator")
    c.part("r1", "resistor", resistance=50)
    c.part("gnd1", "ground")
    c.wire("ac1.plus tr1.primaryA", "ac1.minus tr1.primaryB", "tr1.secondaryA br1.ac1", "tr1.secondaryB br1.ac2")
    c.wire("br1.plus c1.plus u1.input", "u1.output r1.a", "br1.minus c1.minus u1.gnd r1.b gnd1.point")
    l1, l2, m = 2.0, 0.5, 0.999
    inverse = np.linalg.inv([[l1, m], [m, l2]])
    peak, w = 24 * math.sqrt(2), 2 * math.pi * 50
    # A path of 1 megohm across the secondary keeps this solution tame while the bridge blocks.
    leak = 1e6

    def bridge_volts(amps, volts):
        """Voltage between the a.c. points that gives this current, with four diodes."""
        def excess(v):
            pair = 2 * VT
            return v / leak + SILICON * (math.exp(min((v - volts) / pair, 200)) - math.exp(min((-v - volts) / pair, 200))) - amps

        return brentq(excess, -volts - 4, volts + 4, xtol=1e-13)

    def output(volts):
        target = min(5, volts - 2)
        amps = min(max(100 * target / (1 + 100 * 50), 0), 1.5)
        return amps, amps + 0.005 * min(1, max(volts, 0))

    def rate(t, y):
        i1, i2, volts = y
        across = bridge_volts(-i2, volts)
        di = inverse @ [peak * math.sin(w * t) - (2 + SUPPLY) * i1, across - 0.5 * i2]
        charging = abs(-i2 - across / leak)
        return [di[0], di[1], (charging - output(volts)[1]) / 1e-3]

    run = solve_ivp(rate, (0, 0.06), [0, 0, 0], method="LSODA", rtol=1e-8, atol=1e-10, max_step=1e-5, dense_output=True)
    t = np.array([0, 1.5, 3, 4, 5, 7, 11, 13, 14.5, 16, 20, 24, 25, 30, 33.5, 35, 40, 44, 47, 52, 55, 60]) * 1e-3
    fine = np.linspace(0, 0.06, 60001)
    volts = run.sol(t)[2]
    full = run.sol(fine)
    c.changing("c1.voltage", t, volts, full[2].max())
    c.changing("tr1.primaryCurrent", t, run.sol(t)[0], np.abs(full[0]).max())
    c.changing("tr1.secondaryCurrent", t, run.sol(t)[1], np.abs(full[1]).max())
    out = np.array([output(v)[0] for v in volts])
    c.changing("r1.voltage", t, 50 * out, 50 * output(full[2].max())[0])
    c.changing("u1.power", t, [v * output(v)[1] - 50 * output(v)[0] ** 2 for v in volts], max(v * output(v)[1] - 50 * output(v)[0] ** 2 for v in full[2]))
    c.source("numeric", "Three equations (both winding currents and the capacitor), solved with LSODA (relative error 1e-8). Repeated with ngspice with coupled coils, four diodes and the regulator as controlled sources.")
    c.confirm_run(
        f"v1 e 0 sin(0 {peak!r} 50)\nr1 e p 2.01\nl1 p 0 2 ic=0\nl2 s a2 0.5 ic=0\nk1 l1 l2 0.999\nr2 s a1 0.5\n"
        f"d1 a1 c si\nd2 a2 c si\nd3 0 a1 si\nd4 0 a2 si\n.model si d(is={SILICON!r})\nc1 c 0 1m ic=0\n"
        "r4 a1 0 1e9\nr5 a2 0 1e9\n"
        "b1 t 0 v=max(min(5,v(c)-2),0)\nr6 t o 0.01\nr3 o 0 50\nb2 c 0 i=v(o)/50+5m*min(1,max(v(c),0))",
        0.06,
        1e-5,
        {
            "c1.voltage": lambda d: d["v(c)"],
            "tr1.primaryCurrent": lambda d: -d["i(v1)"],
            "tr1.secondaryCurrent": lambda d: d["i(l2)"],
            "r1.voltage": lambda d: d["v(o)"],
        },
        options=FLOATING,
    )
