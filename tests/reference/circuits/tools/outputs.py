"""Lamps, LEDs, motors, heaters and coils, and parts that break."""

import math

import numpy as np
from scipy.integrate import solve_ivp
from scipy.optimize import brentq

from common import CONTACT, OPTIONS, SUPPLY, VT, circuit, sample

HOT, ROOM = 2700.0, 300.0
MU_0 = 1.25663706127e-6
EXACT = {"method": "Radau", "rtol": 1e-10, "atol": 1e-12, "dense_output": True}


class Filament:
    """The lamp equations of the model page."""

    def __init__(self, volts=6.0, watts=1.2, heating=0.2):
        self.watts = watts
        self.hot = volts**2 / watts
        self.sigma = watts / (HOT**4 - ROOM**4)
        self.capacity = watts * heating / HOT

    def ohms(self, kelvin):
        return self.hot * (kelvin / HOT) ** 1.2

    def lost(self, kelvin):
        return self.sigma * (kelvin**4 - ROOM**4)

    def spice(self, name, a, b):
        """The same equations, with the temperature as the voltage of a node."""
        ohms = f"({self.hot!r}*(max(v(t{name}),200)/2700)^1.2)"
        return (
            f"b{name} {a} {b} i=v({a},{b})/{ohms}\n"
            f"bh{name} 0 t{name} i=v({a},{b})^2/{ohms}-{self.sigma!r}*(v(t{name})^4-300^4)\n"
            f"ch{name} t{name} 0 {self.capacity!r} ic=300"
        )


def settled(volts, lamps, series=SUPPLY):
    """Current and temperatures of lamps in series once they have warmed up.

    For a given current, i^2 R(T) = heat lost fixes the temperature of each lamp.
    """

    def kelvins(amps):
        return [brentq(lambda t: amps**2 * x.ohms(t) - x.lost(t), ROOM, 1e6, xtol=1e-10) for x in lamps]

    def excess(amps):
        return amps * (series + sum(x.ohms(t) for x, t in zip(lamps, kelvins(amps)))) - volts

    amps = brentq(excess, 1e-6, 100, xtol=1e-15, rtol=1e-14)
    return amps, kelvins(amps)


LAMP_NOTE = "The lamp settles where V^2/R(T) = sigma (T^4 - 300^4), solved with Brent's method."


@circuit("lamps-in-series", "lamps in series", "Two different lamps in series on a 6 V battery. The weaker lamp is the brighter one.")
def lamps_series(c):
    c.part("b1", "battery", voltage=6)
    c.part("l1", "lamp", heatingTime=0.02)
    c.part("l2", "lamp", ratedPower=0.6, heatingTime=0.02)
    c.wire("b1.plus l1.a", "l1.b l2.a", "l2.b b1.minus")
    lamps = [Filament(heating=0.02), Filament(watts=0.6, heating=0.02)]
    amps, kelvins = settled(6, lamps)
    t = [0.8, 0.9]
    c.steady("b1.current", t, [amps] * 2)
    for name, lamp, kelvin in zip(("l1", "l2"), lamps, kelvins):
        volts = amps * lamp.ohms(kelvin)
        c.steady(f"{name}.voltage", t, [volts] * 2)
        c.steady(f"{name}.temperature", t, [kelvin] * 2)
        c.steady(f"{name}.brightness", t, [volts * amps / lamp.watts] * 2)
    c.source("numeric", LAMP_NOTE + " Both lamps carry the same current. Repeated with ngspice, starting cold.")
    net = f"v1 e 0 6\nr1 e p 0.01\n{lamps[0].spice('1', 'p', 'q')}\n{lamps[1].spice('2', 'q', '0')}\nr2 q 0 1e12"
    c.confirm_run(
        net,
        0.9,
        2e-4,
        {
            "b1.current": lambda d: -d["i(v1)"],
            "l1.voltage": lambda d: d["v(p)"] - d["v(q)"],
            "l1.temperature": lambda d: d["v(t1)"],
            "l2.temperature": lambda d: d["v(t2)"],
        },
    )


@circuit("lamps-in-parallel", "lamps in parallel", "Two 6 V, 0.2 A lamps in parallel. One is then switched off, and the other hardly changes.")
def lamps_parallel(c):
    c.part("b1", "battery", voltage=6)
    c.part("sw1", "switch", closed=True)
    c.part("l1", "lamp", heatingTime=0.02)
    c.part("l2", "lamp", heatingTime=0.02)
    c.wire("b1.plus l1.a sw1.a", "sw1.b l2.a", "l1.b l2.b b1.minus")
    c.edit(0.2, "sw1", "closed", False)
    lamp = Filament(heating=0.02)
    one, _ = settled(6, [lamp])
    volts = np.array([5.99, 5.99])

    # Both lamps: the battery voltage falls by 0.01 ohm x the sum of both currents.
    def at(volt, series):
        return settled(volt, [lamp], series)[0]

    for _ in range(30):
        first, second = at(volts[0], 0), at(volts[0], CONTACT)
        volts[0] = 6 - SUPPLY * (first + second)
    t = [0.15, 0.19, 0.35, 0.4]
    c.steady("l1.current", t, [first, first, one, one])
    c.steady("l2.current", t, [second, second, 0, 0], scale=0.2)
    c.steady("b1.current", t, [first + second] * 2 + [one] * 2)
    c.steady("b1.voltage", t, [volts[0]] * 2 + [6 - SUPPLY * one] * 2)
    c.steady("l1.power", t, [volts[0] * first] * 2 + [(6 - SUPPLY * one) * one] * 2)
    c.source("numeric", LAMP_NOTE + " The battery voltage is found by repeating V = 6 - 0.01 x total current. The first part is repeated with ngspice.")
    net = f"v1 e 0 6\nr1 e p 0.01\nr2 p q 0.001\n{lamp.spice('1', 'p', '0')}\n{lamp.spice('2', 'q', '0')}"
    run = c.spice.run([f"* lamps\n.options reltol=1e-7\n{net}\n.tran 0.1m 0.19 0 0.1m uic\n.end"])[0]
    c.confirm("ngspice", "b1.current", [0.19], [-run["i(v1)"][-1]])
    c.confirm("ngspice", "b1.voltage", [0.19], [run["v(p)"][-1]])


@circuit("lamp-current-voltage-curve", "current-voltage curve", "The current of a filament lamp at six voltages rises less and less.")
def lamp_curve(c):
    c.part("s1", "dcSupply", voltage=1)
    c.part("am1", "ammeter")
    c.part("l1", "lamp", heatingTime=0.02)
    c.wire("s1.plus am1.a", "am1.b l1.a", "l1.b s1.minus")
    lamp = Filament(heating=0.02)
    volts = [1, 2, 3, 4, 5, 6]
    for k, volt in enumerate(volts[1:], 1):
        c.edit(0.4 * k, "s1", "voltage", volt)
    t = [0.4 * k + 0.39 for k in range(6)]
    solved = [settled(volt, [lamp], SUPPLY + 0.001) for volt in volts]
    amps = np.array([a for a, _ in solved])
    kelvin = np.array([k[0] for _, k in solved])
    c.steady("am1.current", t, amps)
    c.steady("l1.voltage", t, amps * lamp.ohms(kelvin))
    c.steady("l1.temperature", t, kelvin)
    c.steady("l1.brightness", t, amps**2 * lamp.ohms(kelvin) / 1.2)
    c.source("numeric", LAMP_NOTE + " Repeated with ngspice as one run through all six voltages.")
    pwl = "0 1 " + " ".join(f"{0.4 * k:.6g} {v - 1} {0.4 * k + 1e-5:.6g} {v}" for k, v in enumerate(volts) if k)
    c.confirm_run(
        f"v1 e 0 pwl({pwl})\nr1 e p 0.011\n{lamp.spice('1', 'p', '0')}",
        2.4,
        5e-4,
        {
            "am1.current": lambda d: -d["i(v1)"],
            "l1.temperature": lambda d: d["v(t1)"],
            "l1.voltage": lambda d: d["v(p)"],
        },
    )


@circuit("lamp-switch-on", "lamp", "A cold filament takes about 14 times its normal current for a moment.")
def lamp_on(c):
    c.part("b1", "battery", voltage=6, internalResistance=0.1)
    c.part("l1", "lamp")
    c.wire("b1.plus l1.a", "l1.b b1.minus")
    lamp = Filament()

    def rate(_, y):
        r = lamp.ohms(y[0])
        return [((6 / (0.1 + r)) ** 2 * r - lamp.lost(y[0])) / lamp.capacity]

    run = solve_ivp(rate, (0, 0.6), [ROOM], **EXACT)
    t = np.array([0, 0.0005, 0.001, 0.002, 0.004, 0.006, 0.01, 0.015, 0.02, 0.03, 0.05, 0.08, 0.12, 0.2, 0.4, 0.6])
    kelvin = run.sol(t)[0]
    amps = 6 / (0.1 + lamp.ohms(kelvin))
    fine = run.sol(np.linspace(0, 0.6, 60001))[0]
    c.changing("l1.current", t, amps, 6 / (0.1 + lamp.ohms(ROOM)))
    c.changing("l1.temperature", t, kelvin, fine.max())
    c.changing("l1.voltage", t, amps * lamp.ohms(kelvin), 6 - 0.1 * amps.min())
    c.source("numeric", "The heat equation of the lamp, solved with the Radau method (relative error 1e-10) from 300 K. Repeated with ngspice.")
    c.confirm_run(
        f"v1 e 0 6\nr1 e p 0.1\n{lamp.spice('1', 'p', '0')}",
        0.6,
        5e-5,
        {
            "l1.current": lambda d: d["v(p)"] / lamp.ohms(d["v(t1)"]),
            "l1.temperature": lambda d: d["v(t1)"],
        },
    )


def led_saturation(volts):
    return 0.02 / math.expm1(volts / (2 * VT))


def led_volts(amps, forward):
    return 2 * VT * math.log1p(amps / led_saturation(forward))


@circuit("led-with-resistor", "LED", "A red and a blue LED with series resistors, at three supply voltages.")
def led(c):
    c.part("s1", "dcSupply", voltage=5)
    c.part("r1", "resistor", resistance=330)
    c.part("d1", "led")
    c.part("r2", "resistor", resistance=330)
    c.part("d2", "led", colour="blue", forwardVoltage=3.1)
    c.wire("s1.plus r1.a r2.a", "r1.b d1.anode", "r2.b d2.anode", "d1.cathode d2.cathode s1.minus")
    volts = [5, 9, 3.3, 0]
    for k, volt in enumerate(volts[1:], 1):
        c.edit(0.01 * k, "s1", "voltage", volt)
    t = [0.005, 0.015, 0.025]
    first, second, nets = [], [], []
    for volt in volts[:3]:
        # The supply falls by 0.01 ohm x both currents.
        a = b = 0.0
        for _ in range(60):
            p = volt - SUPPLY * (a + b)
            a = brentq(lambda i: led_volts(i, 2) + 330 * i - p, 0, 1, xtol=1e-16)
            b = brentq(lambda i: led_volts(i, 3.1) + 330 * i - p, 0, 1, xtol=1e-16)
        first.append(a)
        second.append(b)
        nets.append(
            f"v1 e 0 {volt}\nr0 e p 0.01\nr1 p x 330\nr2 p y 330\nd1 x 0 red\nd2 y 0 blue\n"
            f".model red d(is={led_saturation(2)!r} n=2)\n.model blue d(is={led_saturation(3.1)!r} n=2)"
        )
    c.steady("d1.current", t, first)
    c.steady("d1.voltage", t, [led_volts(i, 2) for i in first])
    c.steady("d1.brightness", t, np.array(first) / 0.02)
    c.steady("d2.current", t, second)
    c.steady("d2.voltage", t, [led_volts(i, 3.1) for i in second])
    c.steady("d1.brightness", [0.035], [0], scale=1)
    c.source("numeric", "Root of V = 2 V_T ln(1 + I/I_S) + 330 I, with I_S from the forward voltage at 20 mA. Repeated with the diode model of ngspice.")
    c.confirm_points(
        nets,
        t,
        {
            "d1.voltage": lambda d: d["v(x)"],
            "d2.voltage": lambda d: d["v(y)"],
            "d1.current": lambda d: (d["v(p)"] - d["v(x)"]) / 330,
            "d2.current": lambda d: (d["v(p)"] - d["v(y)"]) / 330,
        },
    )


@circuit("led-overload-breaks", "breaking", "An LED with too small a resistor glows too brightly, then breaks after about a second and a half.")
def led_breaks(c):
    c.part("b1", "battery", voltage=6)
    c.part("r1", "resistor", resistance=100)
    c.part("d1", "led")
    c.wire("b1.plus r1.a", "r1.b d1.anode", "d1.cathode b1.minus")
    amps = brentq(lambda i: led_volts(i, 2) + (100 + SUPPLY) * i - 6, 0, 1, xtol=1e-16)
    load = amps / 0.03
    end = math.log(load / (load - 1))  # 1.43 s
    assert 1.4 < end < 1.45
    t = [0.5, 1.4, 1.46, 2]
    c.logic("d1.broken", t, [0, 0, 1, 1])
    c.steady("d1.current", t, [amps, amps, 0, 0], scale=0.03)
    c.steady("d1.brightness", t, [amps / 0.02, amps / 0.02, 0, 0], scale=1)
    c.steady("r1.voltage", t, [100 * amps, 100 * amps, 0, 0], scale=4)
    c.source("exact", f"Load = I / 30 mA = {load:.4f}, so the LED breaks after 1 s x ln(x / (x - 1)) = {end:.4f} s. The current is the root of the diode equation.")


@circuit("resistor-overload-breaks", "breaking", "A resistor above its highest power breaks. A second one, within its rating, does not.")
def resistor_breaks(c):
    c.part("b1", "battery", voltage=10)
    c.part("r1", "resistor", resistance=50, maxPower=1)
    c.part("r2", "resistor", resistance=100, maxPower=1.01)
    c.wire("b1.plus r1.a r2.a", "r1.b r2.b b1.minus")
    both = 10 / (1 + SUPPLY * (1 / 50 + 1 / 100))
    load = both**2 / 50
    end = math.log(load / (load - 1))
    after = 10 / (1 + SUPPLY / 100)
    t = [0.2, 0.67, 0.72, 3]
    assert 0.67 < end < 0.72
    c.logic("r1.broken", t, [0, 0, 1, 1])
    c.logic("r2.broken", t, [0, 0, 0, 0])
    c.steady("r1.current", t, [both / 50, both / 50, 0, 0], scale=0.2)
    c.steady("r2.current", t, [both / 100, both / 100, after / 100, after / 100])
    c.steady("b1.voltage", t, [both, both, after, after])
    c.source("exact", f"Load = V^2 / (50 ohm x 1 W) = {load:.4f}, so it breaks after 1 s x ln(x / (x - 1)) = {end:.4f} s. The other resistor has a load below 1.")


@circuit("protected-parts", "breaking", "The same overload with protected parts: nothing breaks.")
def protected(c):
    c.settings["protectParts"] = True
    c.part("b1", "battery", voltage=10)
    c.part("r1", "resistor", resistance=50, maxPower=1)
    c.part("fu1", "fuse", ratedCurrent=0.5, resistance=0.02)
    c.part("r2", "resistor", resistance=12, maxPower=0.5)
    c.part("sw1", "switch")
    c.wire("b1.plus r1.a sw1.a", "sw1.b fu1.a", "fu1.b r2.a", "r1.b r2.b b1.minus")
    c.edit(2, "sw1", "closed", True)
    # 10 V / 12.02 ohm = 0.83 A melts the fuse, protected or not.
    one = 10 / (1 + SUPPLY / 50)
    second = CONTACT + 0.02 + 12
    both = 10 / (1 + SUPPLY * (1 / 50 + 1 / second))
    load = (both / second / 0.5) ** 2
    end = 0.1 * math.log(load / (load - 1))
    assert 0.042 < end < 0.048
    t = [1, 1.9, 2.02, 2.06, 3]
    c.logic("r1.broken", t, [0] * 5)
    c.logic("r2.broken", t, [0] * 5)
    c.logic("fu1.broken", t, [0, 0, 0, 1, 1])
    c.steady("r1.current", t, [one / 50, one / 50, both / 50, one / 50, one / 50])
    c.steady("r2.current", t, [0, 0, both / second, 0, 0], scale=0.8)
    c.source("exact", f"Ohm's law. The fuse still works: load = (I / 0.5 A)^2 = {load:.4f}, so it melts {end:.4f} s after the switch closes.")


@circuit("fuse", "fuse", "A fuse carries a little less than its rated current for as long as you like, but melts soon after an overload.")
def fuse(c):
    c.part("b1", "battery", voltage=6)
    c.part("fu1", "fuse", resistance=0.05)
    c.part("r1", "resistor", resistance=6.94, maxPower=50)
    c.wire("b1.plus fu1.a", "fu1.b r1.a", "r1.b b1.minus")
    c.edit(1, "r1", "resistance", 3.94)
    small, large = 6 / 7, 6 / 4
    warm = small**2 * (1 - math.exp(-1 / 0.1))
    load = large**2
    end = 0.1 * math.log((load - warm) / (load - 1))  # 19.2 ms after the edit
    assert 0.0190 < end < 0.0195
    t = [0.5, 0.99, 1.0185, 1.02, 1.5]
    c.logic("fu1.broken", t, [0, 0, 0, 1, 1])
    c.steady("fu1.current", t, [small, small, large, 0, 0], scale=1)
    c.steady("fu1.voltage", t[:3], [0.05 * small, 0.05 * small, 0.05 * large])
    c.source("exact", f"Heating follows 0.1 s dh/dt = (I / 1 A)^2 - h. At {small:.4f} A it stays at {warm:.4f}. At 1.5 A it reaches 1 after {end:.5f} s.")


@circuit("capacitor-overvoltage-breaks", "breaking", "Two electrolytic capacitors break: one gets too much voltage, the other is connected backwards.")
def capacitor_breaks(c):
    c.part("b1", "battery", voltage=10)
    c.part("b2", "battery", voltage=2.5)
    c.part("r1", "resistor", resistance=100)
    c.part("r2", "resistor", resistance=100)
    c.part("c1", "electrolyticCapacitor", capacitance=1e-4, maxVoltage=6.3)
    c.part("c2", "electrolyticCapacitor", capacitance=1e-4, maxVoltage=25)
    c.part("gnd1", "ground")
    c.wire("b1.plus r1.a", "r1.b c1.plus", "b2.plus r2.a", "r2.b c2.minus")
    c.wire("b1.minus b2.minus c1.minus c2.plus gnd1.point")
    rc = 100.01 * 1e-4

    def heat(t, load):
        """1 s dh/dt = load x (1 - exp(-t/RC)) - h, starting at 0."""
        return load * (1 - math.exp(-t)) - load * (math.exp(-t / rc) - math.exp(-t)) / (1 - 1 / rc)

    ends = [brentq(lambda t: heat(t, load) - 1, 0.05, 5) for load in (10 / 6.3, 2.5)]
    assert 0.99 < ends[0] < 1.02 and 0.50 < ends[1] < 0.53
    t = [0.48, 0.54, 0.97, 1.04, 1.5]
    c.logic("c1.broken", t, [0, 0, 0, 1, 1])
    c.logic("c2.broken", t, [0, 1, 1, 1, 1])
    c.steady("c1.voltage", t[:3], [10, 10, 10])
    c.steady("c2.voltage", t[:1], [-2.5])
    c.source("exact", f"The load is the voltage over 6.3 V, or over 1 V in reverse. With a charging time constant of 10 ms, they break after {ends[0]:.4f} s and {ends[1]:.4f} s.")


@circuit("lamp-overload-breaks", "breaking", "A 6 V lamp on 12 V shines very brightly for about a second and then burns out.")
def lamp_breaks(c):
    c.part("b1", "battery", voltage=12)
    c.part("l1", "lamp")
    c.wire("b1.plus l1.a", "l1.b b1.minus")
    lamp = Filament()

    def rate(_, y):
        r = lamp.ohms(y[0])
        power = (12 / (SUPPLY + r)) ** 2 * r
        return [(power - lamp.lost(y[0])) / lamp.capacity, power / 2.4 - y[1]]

    def full(_, y):
        return y[1] - 1

    full.terminal = True
    end = solve_ivp(rate, (0, 5), [ROOM, 0], events=full, **EXACT).t_events[0][0]
    assert 1.10 < end < 1.14
    amps, (kelvin,) = settled(12, [lamp])
    t = [0.3, 1.05, 1.2, 1.6]
    c.logic("l1.broken", t, [0, 0, 1, 1])
    c.steady("l1.current", t, [amps, amps, 0, 0], scale=0.3)
    c.steady("l1.temperature", t[1:2], [kelvin])
    c.source("numeric", f"The heat equation of the lamp together with 1 s dh/dt = power / 2.4 W - h, solved with the Radau method. It burns out after {end:.4f} s, sooner than the steady load alone would give, because of the surge at the start. Repeated with ngspice.")
    net = f"v1 e 0 12\nr1 e p 0.01\n{lamp.spice('1', 'p', '0')}\nbh 0 h i=-v(p)*i(v1)/2.4-v(h)\nch h 0 1 ic=0"
    run = c.spice.run([f"* overload\n{OPTIONS}\n{net}\n.tran 0.1m 1.2 0 0.1m uic\n.end"])[0]
    c.confirm("ngspice", "l1.current", t[:2], sample(run, -run["i(v1)"], np.array(t[:2])))
    assert abs(np.interp(1, run["v(h)"], run["time"]) - end) < 1e-4


@circuit("heater-temperature", "heater", "A heater warms up while a wattmeter and a joulemeter measure it.")
def heater(c):
    c.part("b1", "battery", voltage=12)
    c.part("wm1", "wattmeter")
    c.part("jm1", "joulemeter")
    c.part("h1", "heater", heatCapacity=0.5)
    c.wire("b1.plus wm1.in", "wm1.out jm1.in", "jm1.out h1.a wm1.plus jm1.plus")
    c.wire("h1.b wm1.minus jm1.minus b1.minus")
    amps = 12 / (SUPPLY + 2 * 0.001 + 10)
    power = amps**2 * 10
    t = np.array([0, 0.25, 0.5, 1, 1.5, 2, 3, 4, 6])
    c.changing("h1.temperature", t, 293.15 + power / 0.5 * (1 - np.exp(-t)), 293.15 + power / 0.5)
    c.changing("h1.energy", t, power * t, power * 6)
    c.changing("jm1.energy", t, power * t, power * 6)
    c.steady("wm1.power", [0, 1, 6], [power] * 3)
    c.steady("jm1.power", [0, 1, 6], [power] * 3)
    c.steady("wm1.averagePower", [0.05, 1, 6], [power] * 3)
    c.steady("h1.power", [0, 1, 6], [power] * 3)
    c.source("exact", "Power = I^2 x 10 ohm with I = 12 / 10.012. Temperature = 293.15 K + (P / 0.5 W/K)(1 - exp(-t / 1 s)), as heat capacity / heat loss = 1 s.")


def two_state(a, b, y0):
    """Exact solution of y' = A y + b for two unknowns, by eigenvectors."""
    values, vectors = np.linalg.eig(np.array(a, dtype=float))
    rest = np.linalg.solve(np.array(a, dtype=float), -np.array(b, dtype=float))
    weights = np.linalg.solve(vectors.astype(complex), np.array(y0, dtype=complex) - rest)

    def at(t):
        t = np.atleast_1d(np.asarray(t, dtype=float))
        return (rest[:, None] + vectors @ (weights[:, None] * np.exp(np.outer(values, t)))).real

    return at, rest


@circuit("motor-start", "motor", "A small motor starts without load: a large current first, then speed and back-voltage grow.")
def motor_start(c):
    c.part("b1", "battery", voltage=6)
    c.part("m1", "motor")
    c.wire("b1.plus m1.plus", "m1.minus b1.minus")
    # Unknowns: current and speed.
    a = [[-(5 + SUPPLY) / 1e-3, -0.01 / 1e-3], [0.01 / 2e-6, -1e-6 / 2e-6]]
    at, rest = two_state(a, [6 / 1e-3, 0], [0, 0])
    t = np.array([0, 1e-4, 2e-4, 5e-4, 1e-3, 3e-3, 0.01, 0.02, 0.04, 0.07, 0.1, 0.15, 0.2, 0.3, 0.5, 0.8])
    amps, speed = at(t)
    fine = at(np.linspace(0, 0.8, 800001))
    c.changing("m1.current", t, amps, fine[0].max())
    c.changing("m1.speed", t, speed, fine[1].max())
    c.changing("m1.torque", t, 0.01 * amps, 0.01 * fine[0].max())
    c.changing("m1.voltage", t, 6 - SUPPLY * amps, 6)
    c.source("exact", "Two linear equations for current and speed, solved with eigenvectors. Repeated with ngspice, with the speed as the voltage of a capacitor.")
    c.confirm_run(
        "v1 e 0 6\nr1 e p 5.01\nl1 p q 1m ic=0\nbk q 0 v=0.01*v(w)\nbt 0 w i=0.01*i(l1)\nc1 w 0 2u ic=0\nr2 w 0 1meg",
        0.8,
        5e-5,
        {"m1.current": lambda d: -d["i(v1)"], "m1.speed": lambda d: d["v(w)"]},
    )


@circuit("motor-with-load", "motor", "A loaded motor runs, is reversed, and nearly stands still when the load is too heavy.")
def motor_load(c):
    c.part("s1", "dcSupply", voltage=6)
    c.part("sw1", "switchDpdt")
    c.part("m1", "motor", loadTorque=0.004, inertia=2e-7)
    c.wire("s1.plus sw1.a1 sw1.b2", "s1.minus sw1.a2 sw1.b1", "sw1.common1 m1.plus", "sw1.common2 m1.minus")
    c.edit(0.15, "sw1", "position", "b")
    c.edit(0.3, "m1", "loadTorque", 0.02)
    ohms = 5 + SUPPLY + 2 * CONTACT

    def balance(load):
        """k I = b w + T tanh(w) with I = (6 - k w) / R."""
        speed = brentq(lambda w: 0.01 * (6 - 0.01 * w) / ohms - 1e-6 * w - load * math.tanh(w), 0, 600, xtol=1e-13)
        return (6 - 0.01 * speed) / ohms, speed

    (amps, speed), (stall, creep) = balance(0.004), balance(0.02)
    t = [0.14, 0.29, 0.44]
    c.steady("m1.current", t, [amps, -amps, -stall])
    c.steady("m1.speed", t, [speed, -speed, -creep])
    c.steady("m1.torque", t, [0.01 * amps, -0.01 * amps, -0.01 * stall])
    c.steady("s1.current", t, [amps, amps, stall])
    c.source("numeric", "Root of 0.01 I = 1e-6 w + T tanh(w) with I = (6 - 0.01 w) / 5.012. Repeated with ngspice from a standstill.")
    net = (
        "v1 e 0 pwl(0 6 0.15 6 0.150001 -6)\nr1 e p 5.012\nl1 p q 1m ic=0\nbk q 0 v=0.01*v(w)\n"
        "bt 0 w i=0.01*i(l1)-1e-6*v(w)-(time<0.3?0.004:0.02)*tanh(v(w))\nc1 w 0 0.2u ic=0"
    )
    c.confirm_run(net, 0.44, 1e-5, {"m1.current": lambda d: d["i(l1)"], "m1.speed": lambda d: d["v(w)"]})


@circuit("bell", "bell", "The current of a bell grows in its coil. It rings only above half its rated voltage.")
def bell(c):
    c.part("s1", "dcSupply", voltage=6)
    c.part("bl1", "bell")
    c.wire("s1.plus bl1.a", "bl1.b s1.minus")
    c.edit(0.02, "s1", "voltage", 2.5)
    tau = 0.01 / 10.01
    t1 = np.array([0, 0.0003, 0.0005, 0.001, 0.0015, 0.002, 0.003, 0.005, 0.01, 0.019])
    t2 = np.array([0.0203, 0.0205, 0.0215, 0.023, 0.025, 0.03])
    top = 6 / 10.01
    amps = top * (1 - np.exp(-t1 / tau))
    start = top * (1 - math.exp(-0.02 / tau))
    later = 2.5 / 10.01 + (start - 2.5 / 10.01) * np.exp(-(t2 - 0.02) / tau)
    t, amps = np.concatenate([t1, t2]), np.concatenate([amps, later])
    c.changing("bl1.current", t, amps, top)
    loud = amps * 10 / 6
    c.changing("bl1.loudness", t, np.where(loud < 0.5, 0, loud), 10 * top / 6)
    c.source("exact", "Current of a coil: time constant 0.01 H / 10.01 ohm. Loudness = |I| x 10 ohm / 6 V, and 0 below one half. Repeated with ngspice.")
    c.confirm_run(
        "v1 e 0 pwl(0 6 0.02 6 0.020000001 2.5)\nr1 e p 10.01\nl1 p 0 0.01 ic=0",
        0.03,
        1e-5,
        {"bl1.current": lambda d: -d["i(v1)"]},
    )


@circuit("electromagnet", "electromagnet", "The magnetic field of a long coil, for two currents and two directions.")
def electromagnet(c):
    c.part("s1", "signalGenerator", waveform="square", amplitude=6, frequency=10, offset=3)
    c.part("em1", "electromagnet")
    c.wire("s1.plus em1.a", "em1.b s1.minus")
    ohms, tau = 5.01, 0.02 / 5.01
    # 9 V for 50 ms, then -3 V for 50 ms: the coil settles within each half.
    t = np.array([0, 0.001, 0.003, 0.006, 0.01, 0.02, 0.049, 0.051, 0.053, 0.056, 0.06, 0.07, 0.099])
    high, low = 9 / ohms, -3 / ohms
    turn = high * (1 - math.exp(-0.05 / tau))
    amps = np.where(
        t < 0.05,
        high * (1 - np.exp(-t / tau)),
        low + (turn - low) * np.exp(-(np.maximum(t, 0.05) - 0.05) / tau),
    )
    c.changing("em1.current", t, amps, turn)
    c.changing("em1.field", t, MU_0 * 500 / 0.05 * amps, MU_0 * 500 / 0.05 * turn)
    c.changing("em1.voltage", t, np.where(t < 0.05, 9, -3) - SUPPLY * amps, 9)
    c.source("exact", "Exponentials with a time constant of 0.02 H / 5.01 ohm. Field = mu0 x 500 turns x I / 0.05 m. Repeated with ngspice.")
    c.confirm_run(
        "v1 e 0 pwl(0 9 0.05 9 0.050000001 -3)\nr1 e p 0.01\nr2 p q 5\nl1 q 0 0.02 ic=0",
        0.099,
        2e-5,
        {"em1.current": lambda d: -d["i(v1)"], "em1.voltage": lambda d: d["v(p)"]},
    )


@circuit("solenoid", "solenoid", "A solenoid pulls in at 75% of its rated current and lets go at 10%.")
def solenoid(c):
    c.part("s1", "dcSupply", voltage=4)
    c.part("so1", "solenoid")
    c.wire("s1.plus so1.a", "so1.b s1.minus")
    volts = [4, 5, 4, 1, 0.5]
    for k, volt in enumerate(volts[1:], 1):
        c.edit(0.05 * k, "s1", "voltage", volt)
    # Rated current 0.5 A: pulls in at 0.375 A, lets go at 0.05 A.
    t = [0.045 + 0.05 * k for k in range(5)]
    c.logic("so1.pulled", t, [0, 1, 1, 1, 0])
    amps = np.array(volts) / 12.01
    c.steady("so1.current", t, amps)
    c.steady("so1.power", t, amps**2 * 12)
    c.source("exact", "I = V / 12.01 after many time constants of 2.5 ms: 0.333, 0.416, 0.333, 0.083 and 0.042 A, compared with 0.375 A and 0.05 A.")


@circuit("loudspeaker", "loudspeaker", "A loudspeaker on a 1 kHz sine wave. Its coil makes the current lag.")
def loudspeaker(c):
    c.part("g1", "signalGenerator", amplitude=4, frequency=1000)
    c.part("am1", "ammeter")
    c.part("ls1", "loudspeaker")
    c.wire("g1.plus am1.a", "am1.b ls1.a", "ls1.b g1.minus")
    ohms, w = 8 + SUPPLY + 0.001, 2 * math.pi * 1000
    z = complex(ohms, w * 0.0005)
    size, lag, tau = 4 / abs(z), math.atan2(z.imag, z.real), 0.0005 / ohms

    def amps(t):
        return size * (np.sin(w * t - lag) + math.sin(lag) * np.exp(-t / tau))

    t = np.array([0, 5e-5, 1e-4, 2e-4, 3e-4, 4e-4, 6e-4, 8e-4, 1.1e-3, 2.25e-3, 4.7e-3, 6.35e-3, 7.8e-3])
    fine = np.linspace(0, 8e-3, 800001)
    c.changing("ls1.current", t, amps(t), np.abs(amps(fine)).max())
    late = [5.3e-3, 6.5e-3, 7.7e-3]
    c.steady("am1.rmsCurrent", late, [size / math.sqrt(2)] * 3)
    c.steady("ls1.soundLevel", late, [size**2 / 2 * 8] * 3)
    c.source("exact", "I = 4 V / |Z| x (sin(wt - a) + sin(a) exp(-t R/L)) with Z = 8.011 ohm + j w 0.5 mH. Average power = I_rms^2 x 8 ohm. Repeated with ngspice.")
    c.confirm_run(
        "v1 e 0 sin(0 4 1k)\nr1 e p 8.011\nl1 p 0 0.5m ic=0", 8e-3, 1e-6, {"ls1.current": lambda d: -d["i(v1)"]}
    )


@circuit("relay-thresholds", "relay", "A relay with two poles is attracted at 75% of its rated current and lets go at 10%.")
def relay_thresholds(c):
    c.part("s1", "dcSupply", voltage=3)
    c.part("re1", "relayDpdt")
    c.part("b1", "battery", voltage=9)
    c.part("b2", "cell")
    for k, r in enumerate((90, 180, 15), 1):
        c.part(f"r{k}", "resistor", resistance=r)
    c.wire("s1.plus re1.coilA", "re1.coilB s1.minus")
    c.wire("b1.plus re1.common1", "re1.a1 r1.a", "re1.b1 r2.a", "r1.b r2.b b1.minus")
    c.wire("b2.plus re1.common2", "re1.a2 r3.a", "r3.b b2.minus")
    volts = [3, 4.5, 3, 1, 0.3]
    for k, volt in enumerate(volts[1:], 1):
        c.edit(0.06 * k, "s1", "voltage", volt)
    # Rated current 5 V / 70 ohm. The steps reach 60, 90, 60, 20 and 6% of it.
    on = np.array([0, 1, 1, 1, 0])
    t = [0.05 + 0.06 * k for k in range(5)]
    c.logic("re1.attracted", t, on)
    c.steady("re1.coilCurrent", t, np.array(volts) / 70.01)
    c.steady("re1.coilVoltage", t, np.array(volts) * 70 / 70.01)
    c.steady("r1.current", t, on * 9 / 90.011, scale=0.1)
    c.steady("r2.current", t, (1 - on) * 9 / 180.011, scale=0.05)
    c.steady("r3.current", t, on * 1.5 / 15.011, scale=0.1)
    c.source("exact", "Coil current = V / 70.01 ohm after many time constants of 1.4 ms, compared with 53.57 mA and 7.14 mA. Loads: I = E / (R + 0.011 ohm).")


@circuit("relay-that-holds-itself", "relay", "A start button switches a relay on, one of its contacts keeps it on, and a stop button releases it.")
def holding_relay(c):
    c.part("b1", "battery", voltage=5)
    c.part("pb1", "pushToBreak")
    c.part("pm1", "pushToMake")
    c.part("re1", "relayDpdt")
    c.part("d1", "diode")
    c.part("b2", "battery", voltage=12)
    c.part("r1", "resistor", resistance=100)
    c.part("r2", "resistor", resistance=300)
    c.wire("b1.plus pb1.a", "pb1.b pm1.a re1.common1", "pm1.b re1.a1 re1.coilA d1.cathode", "re1.coilB d1.anode b1.minus")
    c.wire("b2.plus re1.common2", "re1.a2 r1.a", "re1.b2 r2.a", "r1.b r2.b b2.minus")
    c.edit(0.01, "pm1", "pressed", True)
    c.edit(0.05, "pm1", "pressed", False)
    c.edit(0.1, "pb1", "pressed", True)
    c.edit(0.15, "pb1", "pressed", False)
    t = [0.005, 0.045, 0.095, 0.145, 0.195]
    on = np.array([0, 1, 1, 0, 0])
    c.logic("re1.attracted", t, on)
    # While the button is held, it is in parallel with the contact of the relay.
    coil = [0, 5 / (70 + SUPPLY + 1.5 * CONTACT), 5 / (70 + SUPPLY + 2 * CONTACT), 0, 0]
    c.steady("re1.coilCurrent", t, coil, scale=0.07)
    c.steady("r1.current", t, on * 12 / 100.011, scale=0.1)
    c.steady("r2.current", t, (1 - on) * 12 / 300.011, scale=0.04)
    c.source("exact", "Coil current = 5 V / 70.012 ohm, above the 53.57 mA at which the relay is attracted. After the stop button it dies away through the diode, and the holding contact opens.")


@circuit("semiconductor-overload-breaks", "breaking", "A diode breaks from too much reverse voltage, and a MOSFET from too much power.")
def semiconductor_breaks(c):
    c.part("b1", "battery", voltage=10)
    c.part("r1", "resistor", resistance=1000)
    c.part("d1", "schottkyDiode", maxReverseVoltage=6)
    c.part("r2", "resistor", resistance=1000)
    c.part("d2", "schottkyDiode", maxReverseVoltage=10.5)
    c.part("s1", "dcSupply", voltage=3)
    c.part("r3", "resistor", resistance=10)
    c.part("q1", "nmos", maxPower=0.6)
    c.wire("b1.plus r1.a r2.a r3.a", "r1.b d1.cathode", "r2.b d2.cathode", "r3.b q1.drain", "s1.plus q1.gate")
    c.wire("d1.anode d2.anode q1.source s1.minus b1.minus")
    # In saturation the MOSFET carries 0.1 A, which leaves 9 V - 1 mV for it.
    volts = 10 - 0.1 * (10 + SUPPLY)
    power = 0.1 * volts
    ends = [math.log(x / (x - 1)) for x in ((10 - 0.1 * SUPPLY) / 6, power / 0.6)]
    assert 0.90 < ends[0] < 0.93 and 1.08 < ends[1] < 1.12, ends
    t = [0.5, 0.88, 0.96, 1.05, 1.15, 2]
    c.logic("d1.broken", t, [0, 0, 1, 1, 1, 1])
    c.logic("d2.broken", t, [0] * 6)
    c.logic("q1.broken", t, [0, 0, 0, 0, 1, 1])
    c.steady("q1.current", t, [0.1] * 4 + [0] * 2, scale=0.1)
    c.steady("q1.power", t[:4], [power] * 4)
    c.steady("d2.voltage", t[:4], [-10 + 0.1 * SUPPLY] * 4)
    c.source("exact", f"Loads of 10 V / 6 V and {power:.4f} W / 0.6 W break the parts after ln(x / (x - 1)) = {ends[0]:.4f} s and {ends[1]:.4f} s. The second diode has a load of 0.95.")


@circuit("relay-short-pulse", "relay", "A short pulse attracts the relay but ends before its contacts have moved. A long pulse moves them.")
def relay_pulse(c):
    c.part("s1", "dcSupply", voltage=5)
    c.part("re1", "relaySpdt")
    c.part("b1", "battery")
    c.part("r1", "resistor", resistance=60)
    c.part("r2", "resistor", resistance=120)
    c.wire("s1.plus re1.coilA", "re1.coilB s1.minus", "b1.plus re1.common", "re1.a r1.a", "re1.b r2.a", "r1.b r2.b b1.minus")
    c.edit(0.0025, "s1", "voltage", 0)
    c.edit(0.03, "s1", "voltage", 5)
    c.edit(0.05, "s1", "voltage", 0)
    top, tau, rated = 5 / 70.01, 0.1 / 70.01, 5 / 70

    def fall(start, length):
        """Time until the current has fallen to 10%, after growing for some time."""
        return start + length + tau * math.log(top * (1 - math.exp(-length / tau)) / (0.1 * rated))

    pull = -tau * math.log(1 - 0.75 * rated / top)
    assert pull < 0.0025 and fall(0, 0.0025) < pull + 0.005  # let go before the contacts moved
    move, back = 0.03 + pull + 0.005, fall(0.03, 0.02) + 0.005
    t = np.array([1, 7.2, 8, 10, 12, 29, 36.5, 37.5, 45, 57.8, 58.8, 65]) * 1e-3
    assert min(abs(m - x) for m in t for x in (move, back)) > 4e-4, (move, back)
    on = (t > move) & (t < back)
    c.steady("r1.current", t, np.where(on, 6 / 60.011, 0), scale=0.1)
    c.steady("r2.current", t, np.where(on, 0, 6 / 120.011), scale=0.05)
    c.logic("re1.attracted", [0.001, 0.029, 0.045, 0.065], [0, 0, 1, 0])
    c.source("exact", f"The coil passes 75% after {pull * 1e3:.3f} ms and lets go {fall(0, 0.0025) * 1e3:.3f} ms after the start, within the delay of 5 ms. The long pulse moves the contacts at {move * 1e3:.3f} ms and {back * 1e3:.3f} ms.")
