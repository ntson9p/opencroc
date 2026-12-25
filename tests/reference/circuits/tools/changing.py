"""Capacitors, coils, oscillations, a.c. and transformers. All have exact solutions."""

import math

import numpy as np
from scipy.linalg import expm

from common import CONTACT, SUPPLY, circuit


@circuit("capacitor-charging", "capacitor charging", "A capacitor charges through a resistor after a switch closes.")
def rc_charging(c):
    c.part("b1", "battery", voltage=5)
    c.part("sw1", "switch")
    c.part("r1", "resistor", resistance=1000)
    c.part("c1", "capacitor", capacitance=1e-5)
    c.wire("b1.plus sw1.a", "sw1.b r1.a", "r1.b c1.a", "c1.b b1.minus")
    c.edit(0.002, "sw1", "closed", True)
    ohms = 1000 + SUPPLY + CONTACT
    tau = ohms * 1e-5
    t = np.array([0, 0.001, 0.0025, 0.004, 0.006, 0.009, 0.012, 0.017, 0.022, 0.03, 0.042, 0.062, 0.082])
    on = t > 0.002
    volts = np.where(on, 5 * (1 - np.exp(-(t - 0.002) / tau)), 0)
    c.changing("c1.voltage", t, volts, volts[-1])
    c.changing("c1.current", t, np.where(on, (5 - volts) / ohms, 0), 5 / ohms)
    c.changing("c1.charge", t, volts * 1e-5, volts[-1] * 1e-5)
    c.changing("c1.energy", t, 0.5e-5 * volts**2, 0.5e-5 * volts[-1] ** 2)
    # Energy from the battery: 5 V x charge, less what its own 0.01 ohm uses.
    lost = SUPPLY * (5 / ohms) ** 2 * tau / 2 * np.where(on, -np.expm1(-2 * (t - 0.002) / tau), 0)
    given = 5 * volts * 1e-5 - lost
    c.changing("b1.energy", t, given, given[-1])
    c.source("exact", "V = 5 (1 - exp(-t/RC)) from the moment the switch closes, with R = 1000.011 ohm and C = 10 uF. Repeated with ngspice.")
    c.confirm_run(
        f"v1 e 0 pwl(0 0 2m 0 2.00001m 5)\nr1 e q {ohms}\nc1 q 0 10u ic=0",
        0.082,
        2e-5,
        {"c1.voltage": lambda d: d["v(q)"], "c1.current": lambda d: -d["i(v1)"]},
    )


@circuit("capacitor-discharge", "capacitor discharging", "A charged electrolytic capacitor empties through a resistor.")
def rc_discharge(c):
    c.part("c1", "electrolyticCapacitor", capacitance=2.2e-4, initialVoltage=12)
    c.part("am1", "ammeter")
    c.part("r1", "resistor", resistance=150)
    c.part("vm1", "voltmeter", internalResistance=10000)
    c.wire("c1.plus am1.a vm1.a", "am1.b r1.a", "r1.b vm1.b c1.minus")
    ohms = 1 / (1 / 150.001 + 1 / 10000)
    tau = ohms * 2.2e-4
    t = np.array([0, 0.002, 0.005, 0.01, 0.015, 0.022, 0.033, 0.05, 0.07, 0.095, 0.15])
    volts = 12 * np.exp(-t / tau)
    c.changing("c1.voltage", t, volts, 12)
    c.changing("c1.current", t, -volts / ohms, 12 / ohms)
    c.changing("c1.energy", t, 1.1e-4 * volts**2, 1.1e-4 * 144)
    c.changing("r1.power", t, (volts / 150.001) ** 2 * 150, (12 / 150.001) ** 2 * 150)
    # Before 0.1 s have passed, the r.m.s. values cover the time so far.
    early = t[1:10]
    mean = np.sqrt(tau / (2 * early) * -np.expm1(-2 * early / tau))
    c.changing("am1.rmsCurrent", early, 12 / 150.001 * mean, 12 / 150.001)
    c.changing("vm1.rmsVoltage", early, 12 * mean, 12)
    c.source("exact", "V = 12 exp(-t/RC) with the resistor and the 10 kilohm of the voltmeter in parallel. The r.m.s. value over the time so far is 12 V x sqrt(RC/2t (1 - exp(-2t/RC))). Repeated with ngspice.")
    c.confirm_run(
        "c1 p 0 220u ic=12\nr1 p 0 150.001\nr2 p 0 10k",
        0.15,
        5e-5,
        {"c1.voltage": lambda d: d["v(p)"]},
    )


@circuit("two-capacitors-share-charge", "capacitor charging", "A charged capacitor shares its charge with an empty one through a resistor.")
def share(c):
    c.part("c1", "capacitor", capacitance=1e-4, initialVoltage=10)
    c.part("r1", "resistor", resistance=100)
    c.part("c2", "capacitor", capacitance=5e-5)
    c.wire("c1.a r1.a", "r1.b c2.a", "c1.b c2.b")
    both = 1e-4 * 5e-5 / 1.5e-4
    tau = 100 * both
    t = np.array([0, 0.0005, 0.001, 0.002, 0.003, 0.005, 0.008, 0.012, 0.02, 0.03])
    end = 10 * 1e-4 / 1.5e-4
    fall = np.exp(-t / tau)
    c.changing("c1.voltage", t, end + (10 - end) * fall, 10)
    c.changing("c2.voltage", t, end * (1 - fall), end)
    c.changing("r1.current", t, 0.1 * fall, 0.1)
    c.changing("c2.charge", t, 5e-5 * end * (1 - fall), 5e-5 * end)
    c.source("exact", "The charge of 1 mC stays the same, so both end at 6.667 V, with a time constant of 100 ohm x (C1 and C2 in series). Repeated with ngspice.")
    c.confirm_run(
        "c1 p 0 100u ic=10\nr1 p q 100\nc2 q 0 50u ic=0",
        0.03,
        1e-5,
        {"c1.voltage": lambda d: d["v(p)"], "c2.voltage": lambda d: d["v(q)"]},
    )


@circuit("coil-current-growth", "RL response", "The current in a coil grows slowly, then dies away through a second resistor.")
def rl(c):
    c.part("b1", "battery", voltage=12)
    c.part("sw1", "switchSpdt")
    c.part("l1", "inductor", inductance=0.25, resistance=4)
    c.part("r1", "resistor", resistance=20, maxPower=10)
    c.part("r2", "resistor", resistance=56, maxPower=20)
    c.part("r3", "resistor", resistance=1000)
    # The coil can always discharge through r3, so its current never jumps.
    c.wire("b1.plus sw1.a", "sw1.common r1.a r3.a", "r1.b l1.a", "sw1.b r2.a", "l1.b r2.b r3.b b1.minus")
    c.edit(0.05, "sw1", "position", "b")
    feed = SUPPLY + CONTACT
    source = 12 * 1000 / (1000 + feed)  # supply, switch and r3 as one source
    ohms = 24 + feed * 1000 / (1000 + feed)
    tau1 = 0.25 / ohms
    back = 1 / (1 / (56 + CONTACT) + 1 / 1000)
    tau2 = 0.25 / (24 + back)
    t = np.array([0, 0.001, 0.003, 0.006, 0.01, 0.015, 0.025, 0.04, 0.049, 0.0505, 0.052, 0.054, 0.057, 0.062, 0.07])
    top = source / ohms * (1 - math.exp(-0.05 / tau1))
    amps = np.where(
        t < 0.05,
        source / ohms * (1 - np.exp(-t / tau1)),
        top * np.exp(-(np.maximum(t, 0.05) - 0.05) / tau2),
    )
    # Voltage of the whole coil: what the rest of the loop leaves for it.
    volts = np.where(t < 0.05, source - amps * (ohms - 4), -amps * (20 + back))
    worst = max(source, top * (20 + back))
    c.changing("l1.current", t, amps, top)
    c.changing("l1.voltage", t, volts, worst)
    c.changing("l1.energy", t, 0.125 * amps**2, 0.125 * top**2)
    c.source("exact", "Exponentials with L/R = 0.25 H / 24.01 ohm while growing and 0.25 H / (24 + 56.001 || 1000) ohm while falling. The voltage includes the 4 ohm of the coil. Repeated with ngspice.")
    c.confirm_run(
        "v1 e 0 12\nr1 e s r='time<0.05 ? 0.011 : 1e12'\nr2 s x r='time<0.05 ? 1e12 : 56.001'\nr5 x 0 1u\n"
        "r3 s 0 1000\nr4 s p 20\nl1 p q 0.25 ic=0\nr6 q 0 4",
        0.07,
        1e-5,
        {"l1.current": lambda d: d["i(l1)"], "l1.voltage": lambda d: d["v(p)"]},
    )


def series_rlc(ohms, henry, farad, volts):
    """Capacitor voltage and current after a voltage is applied to R, L and C in series."""
    decay = ohms / (2 * henry)
    root = complex(decay**2 - 1 / (henry * farad)) ** 0.5
    s1, s2 = -decay + root, -decay - root

    def at(t):
        t = np.asarray(t, dtype=float)
        if abs(root) < 1e-6 * decay:
            v = volts * (1 - (1 + decay * t) * np.exp(-decay * t))
            return v, volts / henry * t * np.exp(-decay * t)
        v = volts * (1 + (s2 * np.exp(s1 * t) - s1 * np.exp(s2 * t)) / (s1 - s2))
        i = farad * volts * s1 * s2 * (np.exp(s1 * t) - np.exp(s2 * t)) / (s1 - s2)
        return v.real, i.real

    return at


def rlc_step(c, resistor, times, words):
    c.part("b1", "battery", voltage=10)
    c.part("r1", "resistor", resistance=resistor)
    c.part("l1", "inductor", inductance=0.01)
    c.part("c1", "capacitor", capacitance=1e-6)
    c.wire("b1.plus r1.a", "r1.b l1.a", "l1.b c1.a", "c1.b b1.minus")
    ohms = resistor + SUPPLY
    at = series_rlc(ohms, 0.01, 1e-6, 10)
    t = np.array(times)
    volts, amps = at(t)
    fine_v, fine_i = at(np.linspace(0, times[-1], 200001))
    c.changing("c1.voltage", t, volts, np.abs(fine_v).max())
    c.changing("l1.current", t, amps, np.abs(fine_i).max())
    c.changing("l1.voltage", t, 10 - ohms * amps - volts, 10)
    c.source("exact", f"{words} Roots of s^2 + (R/L) s + 1/(LC) = 0 with R = {ohms:g} ohm. Repeated with ngspice.")
    c.confirm_run(
        f"v1 e 0 10\nr1 e p {ohms}\nl1 p q 10m ic=0\nc1 q 0 1u ic=0",
        times[-1],
        times[-1] / 8000,
        {
            "c1.voltage": lambda d: d["v(q)"],
            "l1.current": lambda d: d["i(l1)"],
            "l1.voltage": lambda d: d["v(p)"] - d["v(q)"],
        },
    )


@circuit("rlc-underdamped", "RLC response", "A step into a coil and a capacitor with little resistance: the voltage overshoots and rings.")
def rlc_under(c):
    times = [0, 1e-4, 2e-4, 3.14e-4, 4e-4, 5e-4, 6.28e-4, 8e-4, 1e-3, 1.25e-3, 1.5e-3, 2e-3, 2.5e-3, 3.2e-3, 4e-3]
    rlc_step(c, 20, times, "Weak damping.")


@circuit("rlc-critically-damped", "RLC response", "A step into a coil and a capacitor with just enough resistance to avoid ringing.")
def rlc_critical(c):
    rlc_step(c, 199.99, [0, 5e-5, 1e-4, 1.5e-4, 2e-4, 3e-4, 4e-4, 6e-4, 8e-4, 1.2e-3], "Critical damping: R = 2 sqrt(L/C).")


@circuit("rlc-overdamped", "RLC response", "A step into a coil and a capacitor with a lot of resistance: a slow rise.")
def rlc_over(c):
    rlc_step(c, 1000, [0, 1e-5, 3e-5, 1e-4, 3e-4, 6e-4, 1e-3, 2e-3, 3e-3, 5e-3], "Strong damping.")


@circuit("lc-oscillation", "free oscillation", "A capacitor and a coil without resistance pass the energy back and forth for five cycles.")
def lc(c):
    c.part("c1", "capacitor", capacitance=1e-5, initialVoltage=10)
    c.part("l1", "inductor", inductance=0.1, initialCurrent=0.05)
    c.wire("c1.a l1.a", "c1.b l1.b")
    w = 1 / math.sqrt(0.1 * 1e-5)
    # v = V cos wt - (I / wC) sin wt, and i = I cos wt + (V / wL) sin wt.
    t = np.array([0, 0.5, 1, 1.6, 2.2, 3, 3.5, 4, 4.4, 5, 7.5, 11, 14.2, 17, 21.3, 24, 27.6, 31]) * 1e-3
    volts = 10 * np.cos(w * t) - 0.05 / (w * 1e-5) * np.sin(w * t)
    amps = 0.05 * np.cos(w * t) + 10 / (w * 0.1) * np.sin(w * t)
    total = 0.5 * 1e-5 * 100 + 0.5 * 0.1 * 0.05**2
    c.changing("c1.voltage", t, volts, math.sqrt(2 * total / 1e-5))
    c.changing("l1.current", t, amps, math.sqrt(2 * total / 0.1))
    c.changing("l1.energy", t, 0.05 * amps**2, total)
    c.changing("c1.energy", t, 0.5e-5 * volts**2, total)
    c.source("exact", "Undamped oscillation at 1/(2 pi sqrt(LC)) = 159.15 Hz, starting with 10 V and 0.05 A. The energy stays 0.625 mJ. Repeated with ngspice.")
    c.confirm_run(
        "c1 p 0 10u ic=10\nl1 p 0 0.1 ic=0.05",
        0.031,
        2e-6,
        {"c1.voltage": lambda d: d["v(p)"], "l1.current": lambda d: d["i(l1)"]},
    )


def driven(matrix, drive, omega, phase, start):
    """Exact solution of y' = A y + b sin(wt + phase): a steady wave plus a transient."""
    a, b = np.array(matrix, dtype=float), np.array(drive, dtype=float)
    size = len(b)
    wave = np.linalg.solve(1j * omega * np.eye(size) - a, b * np.exp(1j * phase))
    rest = np.array(start, dtype=float) - wave.imag

    def at(t):
        t = np.atleast_1d(np.asarray(t, dtype=float))
        steady = (wave[:, None] * np.exp(1j * omega * t)).imag
        return steady + np.array([expm(a * x) @ rest for x in t]).T

    return at, wave


def span(at, stop, points=4001):
    return np.abs(at(np.linspace(0, stop, points))).max(axis=1)


@circuit("rc-low-pass", "a.c.", "A resistor and a capacitor pass low frequencies. The voltage lags behind the supply.")
def low_pass(c):
    c.part("ac1", "acSupply", rmsVoltage=5)
    c.part("r1", "resistor", resistance=1000)
    c.part("c1", "capacitor", capacitance=4.7e-6)
    c.wire("ac1.plus r1.a", "r1.b c1.a", "c1.b ac1.minus")
    peak, w, rc = 5 * math.sqrt(2), 2 * math.pi * 50, (1000 + SUPPLY) * 4.7e-6
    at, _ = driven([[-1 / rc]], [peak / rc], w, 0, [0])
    t = np.array([0, 1, 2.5, 4, 6, 8, 10, 13, 16, 19, 23, 28, 33, 39, 46, 54, 60]) * 1e-3
    volts = at(t)[0]
    c.changing("c1.voltage", t, volts, span(at, 0.06)[0])
    c.changing("r1.current", t, (peak * np.sin(w * t) - volts) / (1000 + SUPPLY), np.abs((peak * np.sin(w * np.linspace(0, 0.06, 4001)) - at(np.linspace(0, 0.06, 4001))[0]) / (1000 + SUPPLY)).max())
    c.source("exact", "Steady wave of size 7.071 V / sqrt(1 + (wRC)^2) plus an exponential that makes the voltage start at 0. Repeated with ngspice.")
    c.confirm_run(
        f"v1 e 0 sin(0 {peak!r} 50)\nr1 e q 1000.01\nc1 q 0 4.7u ic=0",
        0.06,
        1e-5,
        {"c1.voltage": lambda d: d["v(q)"], "r1.current": lambda d: -d["i(v1)"]},
    )


@circuit("rc-high-pass", "a.c.", "A capacitor blocks the constant part of a signal and passes the changing part.")
def high_pass(c):
    c.part("g1", "signalGenerator", amplitude=2, frequency=1000, offset=3)
    c.part("c1", "capacitor", capacitance=1e-7)
    c.part("r1", "resistor", resistance=2200)
    c.wire("g1.plus c1.a", "c1.b r1.a", "r1.b g1.minus")
    w, ohms = 2 * math.pi * 1000, 2200 + SUPPLY
    rc = ohms * 1e-7
    at, _ = driven([[-1 / rc]], [2 / rc], w, 0, [0])

    def across(t):
        """Voltage of the resistor: the source minus the capacitor."""
        cap = at(t)[0] + 3 * (1 - np.exp(-np.asarray(t) / rc))
        return (3 + 2 * np.sin(w * np.asarray(t)) - cap) * 2200 / ohms

    t = np.array([0, 0.1, 0.2, 0.35, 0.5, 0.65, 0.8, 1, 1.2, 1.45, 1.7, 2.2, 2.75, 3.1, 3.6, 4]) * 1e-3
    c.changing("r1.voltage", t, across(t), np.abs(across(np.linspace(0, 4e-3, 40001))).max())
    c.source("exact", "First-order equation for the capacitor, driven by 3 V + 2 V sin(wt). Repeated with ngspice.")
    c.confirm_run(
        "v1 e 0 sin(3 2 1k)\nr0 e p 0.01\nc1 p q 100n ic=0\nr1 q 0 2200", 4e-3, 5e-7, {"r1.voltage": lambda d: d["v(q)"]}
    )


def rlc_driven(c, hertz, stop, times, late):
    """Series circuit of 20 ohm, 0.1 H and 10 uF on 2 V r.m.s."""
    c.part("ac1", "acSupply", rmsVoltage=2, frequency=hertz)
    c.part("am1", "ammeter")
    c.part("r1", "resistor", resistance=20)
    c.part("l1", "inductor")
    c.part("c1", "capacitor", capacitance=1e-5)
    c.part("vm1", "voltmeter")
    c.wire("ac1.plus am1.a", "am1.b r1.a", "r1.b l1.a", "l1.b c1.a vm1.a", "c1.b vm1.b ac1.minus")
    ohms, w = 20 + SUPPLY + 0.001, 2 * math.pi * hertz
    peak = 2 * math.sqrt(2)
    at, wave = driven([[-ohms / 0.1, -1 / 0.1], [1 / 1e-5, 0]], [peak / 0.1, 0], w, 0, [0, 0])
    amps, volts = at(times)
    top = span(at, stop, 20001)
    c.changing("am1.current", times, amps, top[0])
    c.changing("c1.voltage", times, volts, top[1])
    c.steady("am1.rmsCurrent", late, [abs(wave[0]) / math.sqrt(2)] * len(late))
    c.steady("vm1.rmsVoltage", late, [abs(wave[1]) / math.sqrt(2)] * len(late))
    c.confirm_run(
        f"v1 e 0 sin(0 {peak!r} {hertz})\nr1 e p {ohms}\nl1 p q 0.1 ic=0\nc1 q 0 10u ic=0",
        times[-1],
        1 / hertz / 2000,
        {"am1.current": lambda d: -d["i(v1)"], "c1.voltage": lambda d: d["v(q)"]},
    )


@circuit("rlc-resonance", "resonance", "At resonance, the voltage across the capacitor grows to five times that of the supply.")
def resonance(c):
    f = 1 / (2 * math.pi * math.sqrt(0.1 * 1e-5))
    times = np.array([0, 1.5, 3, 4.6, 6, 8, 11, 14, 17.5, 22, 27, 33, 40, 48.5, 55]) * 1e-3
    rlc_driven(c, round(f, 6), 0.126, times, [0.122, 0.126])
    c.source("exact", "Two linear equations driven at 1/(2 pi sqrt(LC)): a steady wave plus a transient with a time constant of 2L/R = 10 ms. Steady current = 2 V / 20.011 ohm. Repeated with ngspice.")


@circuit("rlc-above-resonance", "resonance", "The same circuit at 250 Hz: the current is much smaller and the voltages beat at first.")
def off_resonance(c):
    times = np.array([0, 1, 2, 3.2, 4.4, 6, 8, 10.5, 13, 16, 20, 25, 31, 38, 45]) * 1e-3
    rlc_driven(c, 250, 0.126, times, [0.121, 0.126])
    c.source("exact", "Two linear equations driven at 250 Hz. Steady current = 2 V / |20.011 + j(wL - 1/wC)| ohm. Repeated with ngspice.")


@circuit("parallel-resonance", "resonance", "A coil and a capacitor in parallel take hardly any current from the supply at resonance.")
def parallel_resonance(c):
    c.part("ac1", "acSupply", rmsVoltage=5, frequency=500, phase=90)
    c.part("am1", "ammeter")
    c.part("r1", "resistor", resistance=1000)
    c.part("l1", "inductor", inductance=0.02, resistance=5)
    c.part("c1", "capacitor", capacitance=5e-6)
    c.wire("ac1.plus am1.a", "am1.b r1.a", "r1.b l1.a c1.a", "l1.b c1.b ac1.minus")
    ohms, w, peak = 1000 + SUPPLY + 0.001, 2 * math.pi * 500, 5 * math.sqrt(2)
    # Unknowns: coil current and capacitor voltage.
    a = [[-5 / 0.02, 1 / 0.02], [-1 / 5e-6, -1 / (ohms * 5e-6)]]
    at, wave = driven(a, [0, peak / (ohms * 5e-6)], w, math.pi / 2, [0, 0])
    t = np.array([0, 0.2, 0.5, 0.9, 1.3, 1.8, 2.4, 3, 3.7, 4.5, 5.5, 7, 9, 11.2, 13.5, 16]) * 1e-3
    coil, volts = at(t)
    fine = np.linspace(0, 0.06, 20001)
    top = np.abs(at(fine)).max(axis=1)
    c.changing("l1.current", t, coil, top[0])
    c.changing("c1.voltage", t, volts, top[1])
    supply = (peak * np.cos(w * t) - volts) / ohms
    c.changing("am1.current", t, supply, np.abs((peak * np.cos(w * fine) - at(fine)[1]) / ohms).max())
    drawn = (peak * np.exp(1j * math.pi / 2) - wave[1]) / ohms
    c.steady("am1.rmsCurrent", [0.0565, 0.06], [abs(drawn) / math.sqrt(2)] * 2)
    c.source("exact", "Two linear equations driven by a cosine (phase 90 degrees). Repeated with ngspice.")
    c.confirm_run(
        f"b1 e 0 v={peak!r}*cos({w!r}*time)\nr1 e q {ohms}\nc1 q 0 5u ic=0\nl1 q x 20m ic=0\nr2 x 0 5",
        0.016,
        1e-6,
        {"l1.current": lambda d: d["i(l1)"], "c1.voltage": lambda d: d["v(q)"]},
    )


@circuit("ac-power", "a.c.", "A resistor on 12 V a.c.: effective values, average power and energy.")
def ac_power(c):
    c.part("ac1", "acSupply")
    c.part("am1", "ammeter")
    c.part("wm1", "wattmeter")
    c.part("jm1", "joulemeter")
    c.part("vm1", "voltmeter")
    c.part("r1", "resistor", resistance=48, maxPower=10)
    c.wire("ac1.plus am1.a", "am1.b wm1.in", "wm1.out jm1.in", "jm1.out r1.a wm1.plus jm1.plus vm1.a")
    c.wire("r1.b wm1.minus jm1.minus vm1.b ac1.minus")
    ohms, w = 48 + SUPPLY + 0.003, 2 * math.pi * 50
    peak = 12 * math.sqrt(2) / ohms
    t = np.array([0, 1, 2.5, 5, 7, 10, 13, 15, 18, 20.5, 26, 33, 41, 47, 55]) * 1e-3
    power = 48 * (peak * np.sin(w * t)) ** 2
    energy = 24 * peak**2 * (t - np.sin(2 * w * t) / (2 * w))
    c.changing("am1.current", t, peak * np.sin(w * t), peak)
    c.changing("wm1.power", t, power, 48 * peak**2)
    c.changing("jm1.energy", t, energy, energy[-1])
    c.changing("ac1.energy", t, energy * 48.003 / 48, energy[-1] * 48.003 / 48)
    # Whole periods are complete from 20 ms on. Before that, the time so far counts.
    late = [0.0205, 0.041, 0.055]
    c.steady("am1.rmsCurrent", late, [12 / ohms] * 3)
    c.steady("vm1.rmsVoltage", late, [48 * 12 / ohms] * 3)
    c.steady("wm1.averagePower", late, [48 * (12 / ohms) ** 2] * 3)
    early = np.array([0.0025, 0.005, 0.007, 0.013, 0.015])
    square = 0.5 * (1 - np.sin(2 * w * early) / (2 * w * early))
    c.changing("vm1.rmsVoltage", early, 48 * peak * np.sqrt(square), 48 * peak * np.sqrt(square).max())
    c.source("exact", "I = 12 V / 48.013 ohm r.m.s., average power = I^2 x 48 ohm. During the first period the r.m.s. value is that of the time so far.")


@circuit("waveforms", "signal generator", "The four waveforms of the signal generator side by side.")
def waveforms(c):
    kinds = {"sine": {}, "square": {}, "triangle": {}, "pulse": {"duty": 0.3}}
    c.part("gnd1", "ground")
    for k, (kind, extra) in enumerate(kinds.items(), 1):
        c.part(f"g{k}", "signalGenerator", waveform=kind, amplitude=4, frequency=50, offset=1, **extra)
        c.part(f"r{k}", "resistor", resistance=1000)
        c.wire(f"g{k}.plus r{k}.a", f"r{k}.b g{k}.minus gnd1.point")
    x = np.array([0.02, 0.1, 0.2, 0.28, 0.33, 0.45, 0.55, 0.7, 0.8, 0.95, 1.1, 1.27, 1.4, 1.6, 1.9])
    t = np.round(x * 0.02, 9)
    part = x % 1
    shapes = [
        np.sin(2 * math.pi * x),
        np.where(part < 0.5, 1, -1),
        np.where(part < 0.25, 4 * part, np.where(part < 0.75, 2 - 4 * part, 4 * part - 4)),
        np.where(part < 0.3, 1, 0),
    ]
    for k, shape in enumerate(shapes, 1):
        c.changing(f"g{k}.voltage", t, (1 + 4 * shape) * 1000 / 1000.01, 5 * 1000 / 1000.01)
        c.changing(f"g{k}.current", t, (1 + 4 * shape) / 1000.01, 5 / 1000.01)
    c.source("exact", "The formulas of the four waveforms, with 1 V + 4 V x shape behind 0.01 ohm.")


@circuit("square-wave-into-rc", "RC response", "A square wave charges and discharges a capacitor.")
def square_rc(c):
    c.part("g1", "signalGenerator", waveform="square")
    c.part("r1", "resistor", resistance=1000)
    c.part("c1", "capacitor", capacitance=2e-6)
    c.wire("g1.plus r1.a", "r1.b c1.a", "c1.b g1.minus")
    tau = (1000 + SUPPLY) * 2e-6
    starts = [0.0]
    for half in range(6):
        target = 5 if half % 2 == 0 else -5
        starts.append(target + (starts[-1] - target) * math.exp(-0.005 / tau))
    t = np.array([0, 0.5, 1, 2, 3.5, 4.8, 5.2, 6, 7, 8.5, 9.9, 10.3, 12, 14.5, 16, 19, 21, 23, 26, 29.9]) * 1e-3
    half = np.minimum((t / 0.005 + 1e-9).astype(int), 5)
    target = np.where(half % 2 == 0, 5, -5)
    volts = target + (np.array(starts)[half] - target) * np.exp(-(t - 0.005 * half) / tau)
    c.changing("c1.voltage", t, volts, np.abs(starts).max())
    c.changing("r1.current", t, (target - volts) / (1000 + SUPPLY), (5 + np.abs(starts).max()) / (1000 + SUPPLY))
    c.source("exact", "One exponential after another, each starting where the last one ended. Repeated with ngspice.")
    edges = "0 5 " + " ".join(f"{5 * k}m {5 if k % 2 else -5} {5 * k + 0.00001}m {-5 if k % 2 else 5}" for k in range(1, 6))
    c.confirm_run(
        f"v1 e 0 pwl({edges})\nr1 e q 1000.01\nc1 q 0 2u ic=0",
        0.03,
        2e-6,
        {"c1.voltage": lambda d: d["v(q)"], "r1.current": lambda d: -d["i(v1)"]},
    )


@circuit("triangle-wave-into-rl", "RL response", "A triangular voltage drives a current through a coil and a resistor.")
def triangle_rl(c):
    c.part("g1", "signalGenerator", waveform="triangle", amplitude=6, frequency=200)
    c.part("l1", "inductor", inductance=0.05, resistance=10)
    c.part("r1", "resistor", resistance=40)
    c.wire("g1.plus l1.a", "l1.b r1.a", "r1.b g1.minus")
    ohms = 50 + SUPPLY
    tau = 0.05 / ohms
    period = 0.005
    # On each straight piece v = v0 + s (t - t0): i = (v - s tau) / R + rest x exp(-(t - t0) / tau).
    pieces, start, amps = [], 0.0, 0.0
    for k in range(9):
        length = period / 4 if k == 0 else period / 2
        slope = 24 / period * (1 if k % 2 == 0 else -1)
        v0 = 0 if k == 0 else 6 * (1 if k % 2 == 1 else -1)
        rest = amps - (v0 - slope * tau) / ohms
        pieces.append((start, start + length, v0, slope, rest))
        amps = (v0 + slope * (length - tau)) / ohms + rest * math.exp(-length / tau)
        start += length

    def at(moments):
        result = []
        for x in np.atleast_1d(moments):
            t0, _, v0, slope, rest = next(p for p in pieces if x <= p[1] + 1e-12)
            result.append((v0 + slope * (x - t0 - tau)) / ohms + rest * math.exp(-(x - t0) / tau))
        return np.array(result)

    t = np.array([0, 0.5, 1, 1.5, 2, 3, 3.6, 4.2, 5, 5.8, 6.7, 7.5, 9, 10.4, 11.6, 13, 14.9, 16.3, 18, 20]) * 1e-3
    c.changing("r1.current", t, at(t), np.abs(at(np.linspace(0, 0.02, 20001))).max())
    c.source("exact", "On each straight piece of the triangle, the current is a straight line plus an exponential. Repeated with ngspice.")
    corners = "0 0 " + " ".join(f"{1.25 + 2.5 * k}m {-6 if k % 2 else 6}" for k in range(9))
    c.confirm_run(
        f"v1 e 0 pwl({corners})\nr1 e p {ohms}\nl1 p 0 50m ic=0", 0.02, 1e-6, {"r1.current": lambda d: -d["i(v1)"]}
    )


@circuit("oscilloscope", "meters", "An oscilloscope shows two signals. A probe through 1 megohm reads only half.")
def oscilloscope(c):
    c.part("g1", "signalGenerator", amplitude=3, frequency=250)
    c.part("ac1", "acSupply", rmsVoltage=2, frequency=250, phase=-90)
    c.part("r1", "resistor", resistance=1e6)
    c.part("os1", "oscilloscope")
    c.part("gnd1", "ground")
    c.wire("g1.plus r1.a", "r1.b os1.channel1", "ac1.plus os1.channel2")
    c.wire("g1.minus ac1.minus os1.gnd gnd1.point")
    t = np.array([0, 0.3, 0.7, 1, 1.4, 2, 2.5, 3, 3.6, 4, 5.1, 6.2, 7.3, 8]) * 1e-3
    w = 2 * math.pi * 250
    half = 1e6 / (2e6 + SUPPLY)
    c.changing("os1.channel1", t, 3 * half * np.sin(w * t), 3 * half)
    c.changing("os1.channel2", t, -2 * math.sqrt(2) * np.cos(w * t), 2 * math.sqrt(2))
    c.source("exact", "Each channel is a resistor of 1 megohm to the ground point, so the first one divides its signal by two. A phase of -90 degrees turns the sine into minus a cosine.")


@circuit("transformer", "transformer", "A step-down transformer with a load, from the moment it is switched on.")
def transformer(c):
    c.part("ac1", "acSupply")
    c.part("tr1", "transformer")
    c.part("r1", "resistor", resistance=50)
    c.wire("ac1.plus tr1.primaryA", "tr1.primaryB ac1.minus", "tr1.secondaryA r1.a", "r1.b tr1.secondaryB")
    n, l1 = 0.5, 2.0
    l2, m = n**2 * l1, 0.999 * n * l1
    r2 = n**2 * 2
    # L di/dt + R i = v, with both currents into the first point of their winding.
    inverse = np.linalg.inv([[l1, m], [m, l2]])
    loss = np.diag([2 + SUPPLY, r2 + 50])
    peak, w = 12 * math.sqrt(2), 2 * math.pi * 50
    at, _ = driven(-inverse @ loss, inverse @ [peak, 0], w, 0, [0, 0])
    t = np.array([0, 0.5, 2, 4, 5, 7, 9, 11, 13, 15, 18, 21, 24, 28, 33, 37, 45, 52, 60]) * 1e-3
    first, second = at(t)
    top = span(at, 0.06, 20001)
    c.changing("tr1.primaryCurrent", t, first, top[0])
    c.changing("tr1.secondaryCurrent", t, second, top[1])
    c.changing("r1.voltage", t, -50 * second, 50 * top[1])
    c.changing("tr1.primaryVoltage", t, peak * np.sin(w * t) - SUPPLY * first, peak)
    c.source("exact", "Two coupled linear equations with L1 = 2 H, L2 = 0.5 H, M = 0.999 H, 2 ohm and 0.5 ohm. The magnetising current starts off-centre. Repeated with ngspice.")
    c.confirm_run(
        f"v1 e 0 sin(0 {peak!r} 50)\nr1 e p 2.01\nl1 p 0 2 ic=0\nl2 s 0 0.5 ic=0\nk1 l1 l2 0.999\nr2 s q 0.5\nr3 q 0 50",
        0.06,
        5e-6,
        {
            "tr1.primaryCurrent": lambda d: -d["i(v1)"],
            "tr1.secondaryCurrent": lambda d: d["i(l2)"],
            "r1.voltage": lambda d: d["v(q)"],
        },
    )


@circuit("ideal-transformer", "transformer", "An ideal step-up transformer: the voltage is exactly tripled and power is kept.")
def ideal_transformer(c):
    c.part("ac1", "acSupply", rmsVoltage=4, internalResistance=0.5)
    c.part("tr1", "transformer", primaryTurns=200, secondaryTurns=600, primaryInductance=1, ideal=True)
    c.part("r1", "resistor", resistance=180)
    c.wire("ac1.plus tr1.primaryA", "tr1.primaryB ac1.minus", "tr1.secondaryA r1.a", "r1.b tr1.secondaryB")
    # v2 = 3 v1, i2 = -v2/180, v1 = L1 di_m/dt with i_m = i1 + 3 i2, and v1 = E - 0.5 i1.
    share = 1 / (1 + 0.5 * 9 / 180)
    peak, w = 4 * math.sqrt(2), 2 * math.pi * 50
    at, _ = driven([[-0.5 * share]], [peak * share], w, 0, [0])
    t = np.array([0, 1, 3, 5, 6.5, 8, 10, 12, 14, 15, 18, 22, 26, 31, 35, 38, 40]) * 1e-3

    def values(moments):
        rest = at(moments)[0]
        v1 = (peak * np.sin(w * np.asarray(moments)) - 0.5 * rest) * share
        return v1, rest + 9 * v1 / 180

    v1, i1 = values(t)
    fine_v, fine_i = (np.abs(x).max() for x in values(np.linspace(0, 0.04, 20001)))
    c.changing("tr1.primaryVoltage", t, v1, fine_v)
    c.changing("tr1.secondaryVoltage", t, 3 * v1, 3 * fine_v)
    c.changing("tr1.primaryCurrent", t, i1, fine_i)
    c.changing("tr1.secondaryCurrent", t, -3 * v1 / 180, 3 * fine_v / 180)
    c.changing("r1.power", t, 9 * v1**2 / 180, 9 * fine_v**2 / 180)
    c.source("exact", "V2 = 3 V1. The primary current is the reflected load, 9 V1 / 180 ohm, plus a small magnetising current from V1 = 1 H x dI/dt. Repeated with ngspice as controlled sources with one coil.")
    c.confirm_run(
        f"v1 e 0 sin(0 {peak!r} 50)\nr1 e p 0.5\nl1 p 0 1 ic=0\ne1 s 0 p 0 3\nvs s q 0\nr2 q 0 180\nf1 p 0 vs 3",
        0.04,
        5e-6,
        {
            "tr1.primaryVoltage": lambda d: d["v(p)"],
            "tr1.primaryCurrent": lambda d: -d["i(v1)"],
            "tr1.secondaryVoltage": lambda d: d["v(q)"],
        },
    )
