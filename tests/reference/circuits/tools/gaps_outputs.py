"""Lamps, sound, motors, heaters, relays and solenoids with values that are not the defaults."""

import math

import numpy as np
from scipy.integrate import solve_ivp

from common import CONTACT, SUPPLY, circuit
from outputs import EXACT, HOT, MU_0, ROOM, Filament, two_state


def shine(kelvin):
    return (np.asarray(kelvin) ** 4 - ROOM**4) / (HOT**4 - ROOM**4)


@circuit("lamp-warms-up", "lamp", "A 12 V, 21 W lamp is dark at first and reaches its brightness while its current falls.")
def warms_up(c):
    c.part("b1", "battery", voltage=12, internalResistance=0.05)
    c.part("l1", "lamp", ratedVoltage=12, ratedPower=21, heatingTime=0.15)
    c.wire("b1.plus l1.a", "l1.b b1.minus")
    lamp = Filament(12, 21, 0.15)

    def rate(_, y):
        r = lamp.ohms(y[0])
        return [((12 / (0.05 + r)) ** 2 * r - lamp.lost(y[0])) / lamp.capacity]

    run = solve_ivp(rate, (0, 0.5), [ROOM], **EXACT)
    t = np.array([0, 0.001, 0.003, 0.006, 0.01, 0.014, 0.019, 0.025, 0.035, 0.05, 0.08, 0.13, 0.25, 0.5])
    kelvin, fine = run.sol(t)[0], run.sol(np.linspace(0, 0.5, 50001))[0]

    def flow(k):
        return 12 / (0.05 + lamp.ohms(k))

    c.changing("l1.brightness", t, shine(kelvin), shine(fine.max()))
    c.changing("l1.temperature", t, kelvin, fine.max())
    c.changing("l1.current", t, flow(kelvin), flow(ROOM))
    c.changing("l1.power", t, flow(kelvin) ** 2 * lamp.ohms(kelvin), (flow(fine) ** 2 * lamp.ohms(fine)).max())
    c.source("numeric", "The heat equation of the lamp, solved with the Radau method (relative error 1e-10) from 300 K. Brightness = (T^4 - 300^4) / (2700^4 - 300^4) at every moment. Repeated with ngspice.")
    c.confirm_run(
        f"v1 e 0 12\nr1 e p 0.05\n{lamp.spice('1', 'p', '0')}",
        0.5,
        5e-5,
        {
            "l1.temperature": lambda d: d["v(t1)"],
            "l1.brightness": lambda d: shine(d["v(t1)"]),
            "l1.current": lambda d: d["v(p)"] / lamp.ohms(d["v(t1)"]),
        },
    )


@circuit("lamp-changed-while-hot", "changes while running", "A glowing lamp becomes a stronger one, then one for a higher voltage. It keeps its temperature at each change.")
def changed(c):
    c.part("b1", "battery", internalResistance=0.3)
    c.part("l1", "lamp", heatingTime=0.1)
    c.wire("b1.plus l1.a", "l1.b b1.minus")
    c.edit(0.6, "l1", "ratedPower", 3.1)
    c.edit(0.9, "l1", "ratedVoltage", 9)
    lamps = [Filament(6, 1.2, 0.1), Filament(6, 3.1, 0.1), Filament(9, 3.1, 0.1)]
    starts = [0, 0.6, 0.9, 1.5]
    runs, kelvin = [], ROOM
    for k, lamp in enumerate(lamps):

        def rate(_, y, lamp=lamp):
            r = lamp.ohms(y[0])
            return [((6 / (0.3 + r)) ** 2 * r - lamp.lost(y[0])) / lamp.capacity]

        runs.append(solve_ivp(rate, (starts[k], starts[k + 1]), [kelvin], **EXACT))
        kelvin = runs[-1].y[0][-1]
    t = np.array([0, 0.01, 0.05, 0.3, 0.59, 0.601, 0.62, 0.65, 0.75, 0.89, 0.901, 0.91, 0.93, 0.96, 1, 1.1, 1.5])
    which = np.searchsorted(starts[1:3], t)
    hot = np.array([runs[k].sol(x)[0] for k, x in zip(which, t)])
    ohms = np.array([lamps[k].ohms(x) for k, x in zip(which, hot)])
    amps = 6 / (0.3 + ohms)
    c.changing("l1.temperature", t, hot, max(run.y[0].max() for run in runs))
    c.changing("l1.current", t, amps, 6 / (0.3 + lamps[0].ohms(ROOM)))
    c.changing("l1.voltage", t, amps * ohms, 6)
    c.changing("l1.brightness", t, shine(hot), shine(max(run.y[0].max() for run in runs)))
    c.source("numeric", "The heat equation of the lamp, solved with the Radau method in three pieces. Each piece starts at the temperature at which the one before ended, with the resistance, the radiation and the heat capacity of the new ratings. Repeated with ngspice.")
    watts, volts = "(time<0.6?1.2:3.1)", "(time<0.9?6:9)"
    ratio = f"({volts}^2/{watts}*(max(v(t1),200)/2700)^1.2)"
    c.confirm_run(
        f"v1 e 0 6\nr1 e p 0.3\nb1 p 0 i=v(p)/{ratio}\n"
        f"bh 0 t1 i=(v(p)^2/{ratio}-{watts}/{HOT**4 - ROOM**4!r}*(v(t1)^4-300^4))/({watts}*0.1/2700)\nch t1 0 1 ic=300",
        1.5,
        1e-4,
        {"l1.temperature": lambda d: d["v(t1)"], "l1.voltage": lambda d: d["v(p)"]},
    )


@circuit("bell-behind-a-resistor", "bell", "A bell for 7.2 V behind a resistor. Its power rises with its current, and it falls silent when the voltage drops.")
def bell(c):
    c.part("s1", "dcSupply", voltage=9)
    c.part("r1", "resistor", resistance=4.7)
    c.part("bl1", "bell", resistance=13, inductance=0.31, ratedVoltage=7.2)
    c.wire("s1.plus r1.a", "r1.b bl1.a", "bl1.b s1.minus")
    c.edit(0.12, "s1", "voltage", 4.1)
    ohms = 13 + 4.7 + SUPPLY
    tau = 0.31 / ohms
    t = np.array([0, 2, 5, 9, 12, 18, 25, 35, 50, 80, 118, 123, 130, 138, 145, 170, 220]) * 1e-3
    high, low = 9 / ohms, 4.1 / ohms
    turn = high * (1 - math.exp(-0.12 / tau))
    late = np.maximum(t, 0.12) - 0.12
    amps = np.where(t < 0.12, high * (1 - np.exp(-t / tau)), low + (turn - low) * np.exp(-late / tau))
    volts = np.where(t < 0.12, 9, 4.1) - (4.7 + SUPPLY) * amps
    loud = amps * 13 / 7.2
    assert np.abs(loud - 0.5).min() > 0.02
    c.changing("bl1.current", t, amps, turn)
    c.changing("bl1.voltage", t, volts, 9)
    # The largest power is at v = 9 V - 4.71 ohm x i with i = 9 V / (2 x 4.71 ohm), which is never reached.
    assert high < 9 / (2 * 4.71)
    c.changing("bl1.power", t, volts * amps, turn * (9 - (4.7 + SUPPLY) * turn))
    c.changing("bl1.loudness", t, np.where(loud < 0.5, 0, loud), turn * 13 / 7.2)
    c.source("exact", "Current of a coil with a time constant of 0.31 H / 17.71 ohm. Loudness = |I| x 13 ohm / 7.2 V, and 0 below one half. Repeated with ngspice.")
    c.confirm_run(
        "v1 e 0 pwl(0 9 0.12 9 0.120000001 4.1)\nr1 e p 4.71\nl1 p x 0.31 ic=0\nr2 x 0 13",
        0.22,
        2e-5,
        {"bl1.current": lambda d: -d["i(v1)"], "bl1.voltage": lambda d: d["v(p)"]},
    )


@circuit("buzzer-for-12-volts", "buzzer", "A 12 V buzzer with another lowest voltage, at four supply voltages.")
def buzzer(c):
    c.part("s1", "dcSupply", voltage=3.9)
    c.part("bz1", "buzzer", ratedVoltage=12, ratedCurrent=0.045, minVoltage=4.2)
    c.wire("s1.plus bz1.plus", "bz1.minus s1.minus")
    volts = [3.9, 4.4, 10, 15]
    for k, volt in enumerate(volts[1:], 1):
        c.edit(0.01 * k, "s1", "voltage", volt)
    t = [0.01 * k + 0.005 for k in range(4)]
    ohms = 12 / 0.045
    amps = np.array(volts) / (ohms + SUPPLY)
    c.steady("bz1.current", t, amps)
    c.steady("bz1.voltage", t, amps * ohms)
    c.steady("bz1.power", t, amps**2 * ohms)
    c.steady("bz1.loudness", t, np.where(amps * ohms < 4.2, 0, amps * ohms / 12), scale=1)
    c.source("exact", "A resistor of 12 V / 0.045 A = 266.7 ohm. Loudness = voltage / 12 V, and 0 below 4.2 V.")


@circuit("loudspeaker-power", "loudspeaker", "The power of a loudspeaker is negative for a moment in each half wave, when its coil gives energy back.")
def loudspeaker(c):
    c.part("g1", "signalGenerator", amplitude=3, frequency=400, internalResistance=0.6)
    c.part("ls1", "loudspeaker", resistance=4.2, inductance=0.0017)
    c.wire("g1.plus ls1.a", "ls1.b g1.minus")
    ohms, w = 4.8, 800 * math.pi
    z = complex(ohms, w * 0.0017)
    size, lag, tau = 3 / abs(z), math.atan2(z.imag, z.real), 0.0017 / ohms

    def amps(t):
        return size * (np.sin(w * t - lag) + math.sin(lag) * np.exp(-t / tau))

    def volts(t):
        return 3 * np.sin(w * t) - 0.6 * amps(t)

    t = np.array([0, 0.1, 0.25, 0.4, 0.6, 0.9, 1.2, 1.35, 1.5, 1.8, 2.1, 2.4, 2.7, 3.2, 3.9, 4.6, 5.3, 6.1, 6.9]) * 1e-3
    fine = np.linspace(0, 7e-3, 700001)
    c.changing("ls1.current", t, amps(t), np.abs(amps(fine)).max())
    c.changing("ls1.voltage", t, volts(t), np.abs(volts(fine)).max())
    c.changing("ls1.power", t, volts(t) * amps(t), np.abs(volts(fine) * amps(fine)).max())
    late = [8e-3, 9e-3, 11e-3]
    c.steady("ls1.soundLevel", late, [size**2 / 2 * 4.2] * 3)
    c.source("exact", "I = 3 V / |Z| x (sin(wt - a) + sin(a) exp(-t R/L)) with Z = 4.8 ohm + j w 1.7 mH. Power = voltage x current at each moment; its average is I_rms^2 x 4.2 ohm. Repeated with ngspice.")
    c.confirm_run(
        "v1 e 0 sin(0 3 400)\nr1 e p 0.6\nl1 p x 1.7m ic=0\nr2 x 0 4.2",
        6.9e-3,
        1e-6,
        {
            "ls1.current": lambda d: -d["i(v1)"],
            "ls1.voltage": lambda d: d["v(p)"],
            "ls1.power": lambda d: -d["v(p)"] * d["i(v1)"],
        },
    )


@circuit("electromagnet-with-parallel-resistor", "electromagnet", "The field of a long electromagnet grows, and dies away through a resistor after the switch opens.")
def electromagnet(c):
    c.part("b1", "battery", voltage=9)
    c.part("sw1", "switch", closed=True)
    c.part("em1", "electromagnet", resistance=7.3, inductance=0.9, turns=820, length=0.135)
    c.part("r1", "resistor", resistance=15, maxPower=30)
    c.wire("b1.plus sw1.a", "sw1.b em1.a r1.a", "em1.b r1.b b1.minus")
    c.edit(0.4, "sw1", "closed", False)
    feed = SUPPLY + CONTACT
    source, inside = 9 * 15 / (15 + feed), feed * 15 / (15 + feed)
    top, tau = source / (7.3 + inside), 0.9 / (7.3 + inside)
    turn, back = top * (1 - math.exp(-0.4 / tau)), 0.9 / 22.3
    t = np.array([0, 0.01, 0.03, 0.06, 0.1, 0.16, 0.25, 0.39, 0.401, 0.41, 0.425, 0.45, 0.49, 0.55, 0.65])
    amps = np.where(t < 0.4, top * (1 - np.exp(-t / tau)), turn * np.exp(-(np.maximum(t, 0.4) - 0.4) / back))
    volts = np.where(t < 0.4, source - inside * amps, -15 * amps)
    field = MU_0 * 820 / 0.135
    c.changing("em1.current", t, amps, turn)
    c.changing("em1.voltage", t, volts, 15 * turn)
    c.changing("em1.power", t, volts * amps, 15 * turn**2)
    c.changing("em1.field", t, field * amps, field * turn)
    c.source("exact", "Exponentials with 0.9 H / 7.311 ohm while growing and 0.9 H / 22.3 ohm afterwards. Field = mu0 x 820 turns x I / 0.135 m. After the switch opens, the coil gives power to the resistor. Repeated with ngspice.")
    c.confirm_run(
        "v1 e 0 9\nr1 e p r='time<0.4 ? 0.011 : 1e13'\nr2 p 0 15\nl1 p x 0.9 ic=0\nr3 x 0 7.3",
        0.65,
        5e-5,
        {"em1.current": lambda d: d["i(l1)"], "em1.voltage": lambda d: d["v(p)"]},
    )


@circuit("heater-loses-heat", "heater", "A small heater behind a resistor warms up, then cools down after the voltage is taken away.")
def heater(c):
    c.part("s1", "dcSupply", voltage=5)
    c.part("r1", "resistor", resistance=0.6)
    c.part("h1", "heater", resistance=3.9, heatCapacity=0.11, heatLoss=0.034)
    c.wire("s1.plus r1.a", "r1.b h1.a", "h1.b s1.minus")
    c.edit(3, "s1", "voltage", 0)
    amps = 5 / (SUPPLY + 0.6 + 3.9)
    power, tau = 3.9 * amps**2, 0.11 / 0.034
    t = np.array([0, 0.2, 0.6, 1.2, 2, 2.9, 3.1, 3.6, 4.5, 6, 8])
    on = power / 0.034 * (1 - np.exp(-np.minimum(t, 3) / tau))
    c.changing("h1.temperature", t, 293.15 + on * np.exp(-np.maximum(t - 3, 0) / tau), 293.15 + power / 0.034 * (1 - math.exp(-3 / tau)))
    c.changing("h1.energy", t, power * np.minimum(t, 3), 3 * power)
    few = [0, 1.5, 4, 8]
    c.steady("h1.current", few, [amps, amps, 0, 0], scale=1)
    c.steady("h1.voltage", few, [3.9 * amps, 3.9 * amps, 0, 0], scale=4)
    c.steady("h1.power", few, [power, power, 0, 0], scale=4)
    c.source("exact", "I = 5 / 4.51. Temperature = 293.15 K + (P / 0.034 W/K)(1 - exp(-t / T)) with T = 0.11 J/K / 0.034 W/K, then the same exponential downwards.")


@circuit("motor-with-friction", "motor", "Another motor, with friction, starts and is then braked by its own back-voltage.")
def motor(c):
    c.part("s1", "dcSupply", voltage=4.5, internalResistance=0.4)
    c.part("m1", "motor", resistance=2.4, inductance=0.0035, motorConstant=0.023, inertia=4e-6, friction=2.7e-5)
    c.wire("s1.plus m1.plus", "m1.minus s1.minus")
    c.edit(0.15, "s1", "voltage", 0)
    a = [[-2.8 / 0.0035, -0.023 / 0.0035], [0.023 / 4e-6, -2.7e-5 / 4e-6]]
    first, _ = two_state(a, [4.5 / 0.0035, 0], [0, 0])
    second, _ = two_state(a, [0, 0], first(0.15)[:, 0])
    t = np.array([0, 0.4, 1, 2, 3.5, 6, 10, 18, 30, 60, 149, 150.5, 152, 154, 158, 165, 180, 210]) * 1e-3

    def at(moments):
        moments = np.asarray(moments, dtype=float)
        return np.where(moments < 0.15, first(moments), second(np.maximum(moments, 0.15) - 0.15))

    fine = np.linspace(0, 0.21, 210001)
    many, some = at(fine), at(t)
    supply, all_supply = np.where(t < 0.15, 4.5, 0), np.where(fine < 0.15, 4.5, 0)
    top = np.abs(many).max(axis=1)
    volts, all_volts = supply - 0.4 * some[0], all_supply - 0.4 * many[0]
    c.changing("m1.current", t, some[0], top[0])
    c.changing("m1.speed", t, some[1], top[1])
    c.changing("m1.torque", t, 0.023 * some[0], 0.023 * top[0])
    c.changing("m1.voltage", t, volts, np.abs(all_volts).max())
    c.changing("m1.power", t, volts * some[0], np.abs(all_volts * many[0]).max())
    c.source("exact", "Two linear equations for current and speed, solved with eigenvectors, first with 4.5 V and then with 0 V. While it is braked, the current flows backwards through the 0.4 ohm of the supply. Repeated with ngspice.")
    c.confirm_run(
        "v1 e 0 pwl(0 4.5 0.15 4.5 0.150000001 0)\nr1 e p 0.4\nr2 p x 2.4\nl1 x q 3.5m ic=0\nbk q 0 v=0.023*v(w)\n"
        "bt 0 w i=0.023*i(l1)-2.7e-5*v(w)\nc1 w 0 4u ic=0",
        0.21,
        1e-5,
        {"m1.current": lambda d: -d["i(v1)"], "m1.speed": lambda d: d["v(w)"], "m1.voltage": lambda d: d["v(p)"]},
    )


def grow(top, tau, part):
    """Time until the current of a coil has grown to a value."""
    return -tau * math.log(1 - part / top)


@circuit("relay-reaction-time", "relay", "The armature of a relay is attracted at once, but the contacts move only after the delay. The coil is connected backwards.")
def reaction(c):
    c.part("s1", "dcSupply", voltage=11)
    c.part("re1", "relaySpdt", ratedVoltage=12, coilResistance=180, coilInductance=0.55, delay=0.021)
    c.part("b1", "battery", voltage=9)
    c.part("r1", "resistor", resistance=75)
    c.part("r2", "resistor", resistance=130)
    c.wire("s1.plus re1.coilB", "re1.coilA s1.minus", "b1.plus re1.common", "re1.a r1.a", "re1.b r2.a", "r1.b r2.b b1.minus")
    c.edit(0.08, "s1", "voltage", 0)
    c.edit(0.15, "s1", "voltage", 11)
    c.edit(0.158, "s1", "voltage", 0)
    rated, top, tau = 12 / 180, 11 / 180.01, 0.55 / 180.01
    pull = grow(top, tau, 0.75 * rated)

    def after(length):
        """Current at the end of a pulse, and the time it then takes to fall to 10%."""
        end = top * (1 - math.exp(-length / tau))
        return end, tau * math.log(end / (0.1 * rated))

    (long, fall), (short, soon) = after(0.08), after(0.008)
    assert 0.008 + soon - pull < 0.021  # the second pulse is over before the contacts move
    moves = [pull + 0.021, 0.08 + fall + 0.021]
    changes = [pull, 0.08 + fall, 0.15 + pull, 0.158 + soon]
    t = np.array([0.001, 0.0049, 0.0055, 0.012, 0.0255, 0.027, 0.079, 0.0861, 0.0874, 0.107, 0.1085, 0.154, 0.156, 0.1635, 0.1655, 0.178, 0.2])
    assert min(abs(m - x) for m in t for x in changes + moves) > 2.5e-4, (changes, moves)
    c.logic("re1.attracted", t, [sum(m > x for x in changes) % 2 for m in t])
    working = np.array([moves[0] < m < moves[1] for m in t])
    c.steady("r1.current", t, np.where(working, 9 / 75.011, 0), scale=0.1)
    c.steady("r2.current", t, np.where(working, 0, 9 / 130.011), scale=0.07)
    t = np.array([0, 0.001, 0.003, 0.005, 0.008, 0.015, 0.079, 0.0805, 0.082, 0.086, 0.095, 0.151, 0.154, 0.1575, 0.1585, 0.161, 0.165, 0.18])
    parts = [(0.158, short, 0), (0.15, 0, 1), (0.08, long, 0), (0, 0, 1)]
    amps, volts = [], []
    for m in t:
        begin, first, on = next(p for p in parts if m >= p[0])
        amps.append(on * top + (first - on * top) * math.exp(-(m - begin) / tau))
        volts.append(11 * on - SUPPLY * amps[-1])
    c.changing("re1.coilCurrent", t, -np.array(amps), long)
    c.changing("re1.coilVoltage", t, -np.array(volts), 11)
    c.source("exact", f"The size of the current passes 75% of 12 V / 180 ohm after {pull * 1e3:.3f} ms, and the contacts move at {moves[0] * 1e3:.3f} ms. It falls to 10% at {changes[1] * 1e3:.3f} ms, and they move back at {moves[1] * 1e3:.3f} ms. The second pulse attracts the armature for only {(changes[3] - changes[2]) * 1e3:.2f} ms, less than the delay, so the contacts stay. The coil current is repeated with ngspice.")
    c.confirm_run(
        "v1 e 0 pwl(0 11 0.08 11 0.080000001 0 0.15 0 0.150000001 11 0.158 11 0.158000001 0)\nr1 e p 180.01\nl1 p 0 0.55 ic=0",
        0.18,
        1e-5,
        {"re1.coilCurrent": lambda d: d["i(v1)"]},
    )


@circuit("relay-without-protection-diode", "relay", "A switch cuts off the coil of a relay. Its current is gone at once, and the contacts move back after exactly the delay.")
def cut_off(c):
    c.part("b1", "battery", voltage=22)
    c.part("sw1", "switch")
    c.part("re1", "relayDpdt", ratedVoltage=24, coilResistance=350, coilInductance=1.4, delay=0.013)
    c.part("b2", "battery", voltage=4.5)
    c.part("r1", "resistor", resistance=68)
    c.part("r2", "resistor", resistance=91)
    c.wire("b1.plus sw1.a", "sw1.b re1.coilA", "re1.coilB b1.minus")
    c.wire("b2.plus re1.common1 re1.common2", "re1.a1 r1.a", "re1.b2 r2.a", "r1.b r2.b b2.minus")
    c.edit(0.01, "sw1", "closed", True)
    c.edit(0.06, "sw1", "closed", False)
    c.edit(0.1, "sw1", "closed", True)
    feed = SUPPLY + CONTACT
    top, tau = 22 / (350 + feed), 1.4 / (350 + feed)
    pull = grow(top, tau, 0.75 * 24 / 350)
    changes = [0.01 + pull, 0.06, 0.1 + pull]
    moves = [x + 0.013 for x in changes]
    t = np.array([0.005, 0.0163, 0.0173, 0.0295, 0.0302, 0.059, 0.0605, 0.0727, 0.0733, 0.099, 0.1063, 0.1073, 0.1195, 0.1202, 0.15])
    assert min(abs(m - x) for m in t for x in changes + moves) > 2.5e-4, (changes, moves)
    c.logic("re1.attracted", t, [sum(m > x for x in changes) % 2 for m in t])
    working = np.array([sum(m > x for x in moves) % 2 for m in t])
    c.steady("r1.current", t, np.where(working, 4.5 / 68.011, 0), scale=0.06)
    c.steady("r2.current", t, np.where(working, 0, 4.5 / 91.011), scale=0.05)
    t = np.array([0.005, 0.0105, 0.012, 0.015, 0.02, 0.03, 0.059, 0.0601, 0.061, 0.08, 0.099, 0.101, 0.103, 0.108, 0.12, 0.15])
    begin = np.select([t < 0.01, t < 0.06, t < 0.1], [np.inf, 0.01, np.inf], 0.1)
    amps = np.where(np.isfinite(begin), top * -np.expm1(-(t - np.where(np.isfinite(begin), begin, 0)) / tau), 0)
    c.changing("re1.coilCurrent", t, amps, top)
    c.steady("re1.coilVoltage", [0.02, 0.05, 0.12], 22 - feed * top * -np.expm1(-np.array([0.01, 0.04, 0.02]) / tau))
    c.source("exact", f"The coil passes 75% of its rated current {pull * 1e3:.3f} ms after the switch closes. When the switch opens, the coil has no other path, so its current is 0 at once and the armature lets go. The contacts follow each change 13 ms later. When the switch closes again, the current starts from 0.")


@circuit("solenoid-reaction-time", "solenoid", "A solenoid moves only after its reaction time. A pulse that ends too early does not move it.")
def solenoid(c):
    c.part("s1", "dcSupply", voltage=10)
    c.part("so1", "solenoid", resistance=21, inductance=0.21, ratedVoltage=9, delay=0.027)
    c.wire("s1.plus so1.a", "so1.b s1.minus")
    c.edit(0.1, "s1", "voltage", 0)
    c.edit(0.2, "s1", "voltage", 10)
    c.edit(0.2125, "s1", "voltage", 0)
    rated, top, tau = 9 / 21, 10 / 21.01, 0.21 / 21.01
    pull = grow(top, tau, 0.75 * rated)

    def after(length):
        end = top * (1 - math.exp(-length / tau))
        return end, tau * math.log(end / (0.1 * rated))

    (long, fall), (short, soon) = after(0.1), after(0.0125)
    assert 0.0125 + soon - pull < 0.024  # the armature lets go before the reaction time is over
    moves = [pull + 0.027, 0.1 + fall + 0.027]
    t = np.array([0.005, 0.02, 0.0375, 0.039, 0.09, 0.13, 0.1503, 0.1519, 0.19, 0.22, 0.235, 0.242, 0.27])
    assert min(abs(m - x) for m in t for x in moves) > 5e-4, moves
    c.logic("so1.pulled", t, [int(moves[0] < m < moves[1]) for m in t])
    t = np.array([0, 0.003, 0.008, 0.015, 0.03, 0.09, 0.103, 0.11, 0.125, 0.15, 0.203, 0.208, 0.212, 0.215, 0.225, 0.24])
    parts = [(0.2125, short, 0), (0.2, 0, 1), (0.1, long, 0), (0, 0, 1)]
    amps, volts = [], []
    for m in t:
        begin, first, on = next(p for p in parts if m >= p[0])
        amps.append(on * top + (first - on * top) * math.exp(-(m - begin) / tau))
        volts.append(10 * on - SUPPLY * amps[-1])
    amps, volts = np.array(amps), np.array(volts)
    c.changing("so1.current", t, amps, long)
    c.changing("so1.voltage", t, volts, 10)
    c.changing("so1.power", t, volts * amps, long * (10 - SUPPLY * long))
    c.source("exact", f"The current passes 75% of 9 V / 21 ohm after {pull * 1e3:.3f} ms, and the solenoid moves 27 ms later, at {moves[0] * 1e3:.3f} ms. It returns at {moves[1] * 1e3:.3f} ms. The pulse of 12.5 ms lets go again after {(0.0125 + soon) * 1e3:.3f} ms, before the solenoid would have moved. The current is repeated with ngspice.")
    c.confirm_run(
        "v1 e 0 pwl(0 10 0.1 10 0.100000001 0 0.2 0 0.200000001 10 0.2125 10 0.212500001 0)\nr1 e p 21.01\nl1 p 0 0.21 ic=0",
        0.24,
        1e-5,
        {"so1.current": lambda d: -d["i(v1)"]},
    )
