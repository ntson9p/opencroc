//! Every circuit part: its points, its equations and what can be measured.
//!
//! Names, limits and default values are those of `data/parts/circuit.*.json`
//! (a test compares them); the behaviour is that of
//! `docs/spec/04a-circuit-models.md`.

use crate::build::{Builder, ChipSupply, CONTACT_RESISTANCE};
use crate::network::{
    Action, Effect, Kind, Level, Memory, Outputs, Point, Shape, StateKind, Target, View, Wave,
    ALWAYS,
};
use crate::physics::{brightness, junction, saturation, Filament, THERMAL, TRANSISTOR_SATURATION};
use lab_engine::{EngineError, ErrorCode, Grade};
use lab_num::{exp, pow, sqrt};
use std::f64::consts::{SQRT_2, TAU};

const GATE_DELAY: f64 = 1e-8;
const TIMER_DELAY: f64 = 1e-7;
const LOGIC_RESISTANCE: f64 = 50.0;
const LED_IDEALITY: f64 = 2.0;
const ROOM: f64 = 293.15;
const VACUUM_PERMEABILITY: f64 = 1.256_637_061_27e-6;
const VOLTMETER: f64 = 1e12;
/// A chip with a wired supply starts and stops working at these voltages.
const SUPPLY_WORKS: f64 = 1.5;
const SUPPLY_STOPS: f64 = 1.0;
/// Between the supply pins of a chip.
const SUPPLY_RESISTANCE: f64 = 1e6;
/// Smaller differences in volts are rounding errors, not signals.
const EQUAL: f64 = 1e-9;
/// An ohmmeter shows nothing above this.
const LARGEST_READING: f64 = 1e9;
/// Part of the rated current at which a relay pulls and lets go.
const PULLS: f64 = 0.75;
const LETS_GO: f64 = 0.1;
/// Reverse voltage that an electrolytic capacitor survives.
const ELECTROLYTIC_REVERSE: f64 = 1.0;

const PLUS_MINUS: &[&str] = &["plus", "minus"];
const A_B: &[&str] = &["a", "b"];
const DIODE: &[&str] = &["anode", "cathode"];
const TRANSISTOR: &[&str] = &["collector", "base", "emitter"];
const MOSFET: &[&str] = &["drain", "gate", "source"];
const AMPLIFIER: &[&str] = &["inPlus", "inMinus", "out"];
const GATE: &[&str] = &["in1", "in2", "in3", "in4", "out", "vcc", "gnd"];
const INVERTER: &[&str] = &["in1", "out", "vcc", "gnd"];
const LOGIC_SOURCE: &[&str] = &["out", "vcc", "gnd"];
const COUNTER: &[&str] = &[
    "clock", "reset", "q0", "q1", "q2", "q3", "carry", "vcc", "gnd",
];
const POWER_METER: &[&str] = &["in", "out", "plus", "minus"];

/// Names of the connection points. `None` if there is no such part.
pub fn points(kind: &str) -> Option<&'static [&'static str]> {
    Some(match kind.strip_prefix("circuit.")? {
        "cell"
        | "battery"
        | "dcSupply"
        | "acSupply"
        | "signalGenerator"
        | "currentSource"
        | "solarCell"
        | "handGenerator"
        | "electrolyticCapacitor"
        | "motor"
        | "buzzer" => PLUS_MINUS,
        "rail" => &["out"],
        "ground" => &["point"],
        "switch" | "pushToMake" | "pushToBreak" | "fuse" | "circuitBreaker" | "resistor"
        | "variableResistor" | "ldr" | "ntcThermistor" | "ptcThermistor" | "capacitor"
        | "inductor" | "lamp" | "heater" | "bell" | "loudspeaker" | "electromagnet"
        | "solenoid" | "ammeter" | "voltmeter" | "ohmmeter" | "galvanometer" => A_B,
        "switchSpdt" => &["common", "a", "b"],
        "switchDpst" => &["a1", "b1", "a2", "b2"],
        "switchDpdt" => &["common1", "a1", "b1", "common2", "a2", "b2"],
        "relaySpdt" => &["coilA", "coilB", "common", "a", "b"],
        "relayDpdt" => &[
            "coilA", "coilB", "common1", "a1", "b1", "common2", "a2", "b2",
        ],
        "potentiometer" => &["a", "b", "wiper"],
        "transformer" => &["primaryA", "primaryB", "secondaryA", "secondaryB"],
        "led" | "diode" | "zenerDiode" | "schottkyDiode" => DIODE,
        "bridgeRectifier" => &["ac1", "ac2", "plus", "minus"],
        "npn" | "pnp" | "darlington" => TRANSISTOR,
        "nmos" | "pmos" => MOSFET,
        "opAmpIdeal" | "opAmp" | "comparator" => AMPLIFIER,
        "timer555" => &[
            "vcc",
            "gnd",
            "trigger",
            "threshold",
            "discharge",
            "reset",
            "control",
            "out",
        ],
        "voltageRegulator" => &["input", "gnd", "output"],
        "not" | "schmittInverter" => INVERTER,
        "and" | "or" | "nand" | "nor" | "xor" | "xnor" => GATE,
        "logicInput" | "clock" => LOGIC_SOURCE,
        "logicIndicator" => &["in1", "vcc", "gnd"],
        "srLatch" => &["set", "reset", "q", "notQ", "vcc", "gnd"],
        "dFlipFlop" => &["data", "clock", "q", "notQ", "set", "reset", "vcc", "gnd"],
        "jkFlipFlop" => &["j", "clock", "k", "q", "notQ", "set", "reset", "vcc", "gnd"],
        "tFlipFlop" => &["toggle", "clock", "q", "notQ", "set", "reset", "vcc", "gnd"],
        "binaryCounter" | "decadeCounter" => COUNTER,
        "shiftRegister" => &[
            "data", "clock", "reset", "q0", "q1", "q2", "q3", "q4", "q5", "q6", "q7", "vcc", "gnd",
        ],
        "adder" => &[
            "a0", "a1", "a2", "a3", "b0", "b1", "b2", "b3", "carryIn", "s0", "s1", "s2", "s3",
            "carryOut", "vcc", "gnd",
        ],
        "wattmeter" | "joulemeter" => POWER_METER,
        "oscilloscope" => &["channel1", "channel2", "gnd"],
        _ => return None,
    })
}

pub fn describe(b: &mut Builder) -> Result<(), EngineError> {
    match b.input.kind.strip_prefix("circuit.").unwrap_or_default() {
        "cell" | "battery" => battery(b),
        "dcSupply" => {
            let volts = b.number("voltage", 0.0, 1000.0)?;
            simple_supply(b, Level::Constant(volts), volts)
        }
        "acSupply" => {
            let peak = SQRT_2 * b.number("rmsVoltage", 0.0, 1e6)?;
            let wave = Wave {
                shape: Shape::Sine,
                frequency: b.number("frequency", 1e-3, 1e6)?,
                amplitude: peak,
                offset: 0.0,
                phase: b.number("phase", -360.0, 360.0)? / 360.0,
                breaks: [0.0, 0.5],
                drives: None,
                supply: true,
            };
            let level = Level::Wave(b.wave(wave));
            simple_supply(b, level, peak)
        }
        "signalGenerator" => signal_generator(b),
        "rail" => {
            let [out] = b.points();
            let volts = b.number("voltage", -1000.0, 1000.0)?;
            let ohms = b.number("internalResistance", 0.0, 1e6)?;
            b.source(out, Point::default(), ohms, Level::Constant(volts));
            b.supply(out, Point::default(), Some((volts.abs(), ohms)));
            measured_from_zero(b, &[]);
            Ok(())
        }
        "ground" => {
            let [point] = b.points();
            b.ground(point);
            b.checked("current", "A", move |v| v.amps(point));
            Ok(())
        }
        "currentSource" => {
            let [plus, minus] = b.points();
            let kind = Kind::CurrentSource {
                current: b.branch(),
                amps: b.number("current", 0.0, 1000.0)?,
                limit: b.number("maxVoltage", 1e-3, 1e6)?,
            };
            b.simple(kind, [plus, minus]);
            b.supply(plus, minus, None);
            Ok(())
        }
        "solarCell" => solar_cell(b),
        "handGenerator" => {
            let [plus, _] = b.points();
            let turns = b.number("speed", -100.0, 100.0)?;
            let per_turn = b.number("voltsPerTurn", 0.0, 100.0)?;
            simple_supply(b, Level::Constant(turns * per_turn), turns * per_turn)?;
            b.checked("torque", "N m", move |v| per_turn * -v.amps(plus) / TAU);
            Ok(())
        }
        "switch" => {
            let closed = b.flag("closed")?;
            one_contact(b, closed)
        }
        "pushToMake" => {
            let pressed = b.flag("pressed")?;
            one_contact(b, pressed)
        }
        "pushToBreak" => {
            let pressed = b.flag("pressed")?;
            one_contact(b, !pressed)
        }
        "switchDpst" => {
            let [a1, b1, a2, b2] = b.points();
            let closed = b.flag("closed")?;
            let mode = b.following(closed, Effect::Contacts);
            b.contact(a1, b1, CONTACT_RESISTANCE, mode);
            b.contact(a2, b2, CONTACT_RESISTANCE, mode);
            b.checked("closed", "", move |v| f64::from(v.on(mode)));
            Ok(())
        }
        "switchSpdt" => {
            let [common, one, two] = b.points();
            two_way(b, &[[common, one, two]])
        }
        "switchDpdt" => {
            let [c1, a1, b1, c2, a2, b2] = b.points();
            two_way(b, &[[c1, a1, b1], [c2, a2, b2]])
        }
        "relaySpdt" => {
            let [ca, cb, common, one, two] = b.points();
            relay(b, [ca, cb], &[[common, one, two]])
        }
        "relayDpdt" => {
            let [ca, cb, c1, a1, b1, c2, a2, b2] = b.points();
            relay(b, [ca, cb], &[[c1, a1, b1], [c2, a2, b2]])
        }
        "fuse" => {
            let [one, two] = b.points();
            let limit = b.number("ratedCurrent", 1e-3, 1000.0)?;
            let ohms = b.number("resistance", 1e-6, 1e12)?;
            let time = b.number("meltingTime", 1e-6, 1000.0)?;
            b.path(one, two, ohms);
            b.standard(one, two, 1.0);
            b.rating("ratedCurrent", move |v| {
                let part = v.amps(one) / limit;
                part * part
            });
            b.breaks_after(time, false);
            Ok(())
        }
        "circuitBreaker" => circuit_breaker(b),
        "resistor" => {
            let ohms = b.number("resistance", 1e-3, 1e12)?;
            let limit = b.number("maxPower", 1e-3, 1e6)?;
            plain_resistor(b, ohms, limit)
        }
        "variableResistor" => {
            let most = b.number("maxResistance", 1e-3, 1e12)?;
            let ohms = (most * b.number("position", 0.0, 1.0)?).max(CONTACT_RESISTANCE);
            let limit = b.number("maxPower", 1e-3, 1e6)?;
            shown_resistor(b, ohms, limit)
        }
        "potentiometer" => {
            let [one, two, wiper] = b.points();
            let all = b.number("resistance", 1e-3, 1e12)?;
            let position = b.number("position", 0.0, 1.0)?;
            let limit = b.number("maxPower", 1e-3, 1e6)?;
            b.resistor(one, wiper, (position * all).max(CONTACT_RESISTANCE));
            b.resistor(wiper, two, ((1.0 - position) * all).max(CONTACT_RESISTANCE));
            b.standard(one, two, 1.0);
            b.power_rating("maxPower", limit);
            b.breaks();
            Ok(())
        }
        "ldr" => {
            let light = b.number("illuminance", 1e-3, 2e5)?;
            let at_ten = b.number("resistanceAt10Lux", 1.0, 1e9)?;
            let gamma = b.number("gamma", 0.1, 2.0)?;
            let dark = b.number("darkResistance", 1.0, 1e12)?;
            let limit = b.number("maxPower", 1e-3, 1e6)?;
            let lit = at_ten * pow(light / 10.0, -gamma);
            shown_resistor(b, 1.0 / (1.0 / lit + 1.0 / dark), limit)
        }
        "ntcThermistor" => {
            let t = b.number("temperature", 200.0, 600.0)?;
            let warm = b.number("resistanceAt25C", 0.1, 1e9)?;
            let beta = b.number("beta", 100.0, 10_000.0)?;
            let limit = b.number("maxPower", 1e-3, 1e6)?;
            let ohms = warm * exp(beta * (1.0 / t - 1.0 / 298.15));
            shown_resistor(b, ohms, limit)
        }
        "ptcThermistor" => {
            let t = b.number("temperature", 218.15, 423.15)?;
            let warm = b.number("resistanceAt25C", 0.1, 1e9)?;
            let limit = b.number("maxPower", 1e-3, 1e6)?;
            let d = t - 298.15;
            let above = (t - 373.15).max(0.0);
            // KTY81-1 data sheet.
            let bend = 3.42e-8 * pow(above, 3.7);
            let ohms = warm * (1.0 + 7.874e-3 * d + 1.874e-5 * d * d - bend);
            shown_resistor(b, ohms, limit)
        }
        "capacitor" => capacitor(b, false),
        "electrolyticCapacitor" => capacitor(b, true),
        "inductor" => {
            let [one, two] = b.points();
            let inductance = b.number("inductance", 1e-9, 1000.0)?;
            let ohms = b.number("resistance", 0.0, 1e12)?;
            let amps = b.number("initialCurrent", -1000.0, 1000.0)?;
            b.coil(one, two, inductance, ohms, amps);
            b.standard(one, two, 1.0);
            b.checked("energy", "J", move |v| {
                inductance * v.amps(one) * v.amps(one) / 2.0
            });
            Ok(())
        }
        "transformer" => transformer(b),
        "lamp" => lamp(b),
        "led" => {
            let at_20_ma = b.number("forwardVoltage", 0.5, 10.0)?;
            b.choice(
                "colour",
                &["red", "orange", "yellow", "green", "blue", "white"],
            )?;
            let thermal = LED_IDEALITY * THERMAL;
            let [anode, _] = b.points();
            diode(b, saturation(0.02, at_20_ma, thermal), thermal)?;
            b.trend(
                "brightness",
                "",
                "In proportion to the current; 1 at 20 mA",
                move |v| (v.amps(anode) / 0.02).max(0.0),
            );
            Ok(())
        }
        "motor" => motor(b),
        "buzzer" => {
            let [plus, minus] = b.points();
            let rated = b.number("ratedVoltage", 0.1, 1000.0)?;
            let amps = b.number("ratedCurrent", 1e-6, 100.0)?;
            let least = b.number("minVoltage", 0.0, 1000.0)?;
            let limit = b.number("maxCurrent", 1e-6, 1e6)?;
            b.resistor(plus, minus, rated / amps);
            b.standard(plus, minus, 1.0);
            b.trend("loudness", "", "In proportion to the voltage", move |v| {
                let volts = v.between(plus, minus);
                let works = volts >= least && v.amps(plus).abs() > 0.0;
                if works {
                    volts / rated
                } else {
                    0.0
                }
            });
            b.current_rating(limit);
            b.breaks();
            Ok(())
        }
        "heater" => {
            let [one, two] = b.points();
            let ohms = b.number("resistance", 1e-3, 1e12)?;
            let capacity = b.number("heatCapacity", 1e-3, 1e7)?;
            let loss = b.number("heatLoss", 0.0, 1e6)?;
            let limit = b.number("maxCurrent", 1e-6, 1e6)?;
            b.resistor(one, two, ohms);
            b.standard(one, two, 1.0);
            let ends = [one, two];
            b.energy(move |v| v.power(&ends));
            let state = b.state(StateKind::Kelvin, ROOM);
            b.observe(state, loss / capacity, move |v| {
                (v.power(&ends) + loss * ROOM) / capacity
            });
            b.checked("temperature", "K", move |v| v.z[state]);
            b.current_rating(limit);
            b.breaks();
            Ok(())
        }
        "bell" | "loudspeaker" | "electromagnet" | "solenoid" => coil(b),
        "diode" | "schottkyDiode" => {
            let at_10_ma = b.number("forwardVoltage", 0.1, 5.0)?;
            diode(b, saturation(0.01, at_10_ma, THERMAL), THERMAL)
        }
        "zenerDiode" => {
            let [anode, cathode] = b.points();
            let at_10_ma = b.number("forwardVoltage", 0.1, 5.0)?;
            let zener = b.number("zenerVoltage", 1.0, 1000.0)?;
            let limit = b.number("maxPower", 1e-3, 1e6)?;
            let size = saturation(0.01, at_10_ma, THERMAL);
            b.junction(anode, cathode, size, THERMAL, Some(zener));
            b.standard(anode, cathode, 1.0);
            b.power_rating("maxPower", limit);
            b.breaks();
            Ok(())
        }
        "bridgeRectifier" => bridge(b),
        "npn" => transistor(b, 1.0),
        "pnp" => transistor(b, -1.0),
        "darlington" => {
            let [collector, base, emitter] = b.points();
            let both = b.number("gain", 1.0, 1e6)?;
            // Together: g × g + 2 × g.
            let gain = sqrt(1.0 + both) - 1.0;
            let middle = b.inner_node();
            b.bipolar(collector, base, middle, 1.0, gain);
            b.bipolar(collector, middle, emitter, 1.0, gain);
            transistor_quantities(b, 1.0)
        }
        "nmos" => mosfet(b, 1.0),
        "pmos" => mosfet(b, -1.0),
        "opAmpIdeal" => {
            let points = b.points();
            let [low, high] = rails(b)?;
            b.ideal_amplifier(points, high, low);
            amplifier_quantities(b, points);
            Ok(())
        }
        "opAmp" => {
            let points = b.points();
            let [low, high] = rails(b)?;
            let gain = b.number("openLoopGain", 10.0, 1e9)?;
            let bandwidth = TAU * b.number("gainBandwidth", 1000.0, 1e9)?;
            let slew = b.number("slewRate", 1.0, 1e10)?;
            let input = b.number("inputResistance", 1000.0, 1e13)?;
            let output = b.number("outputResistance", 1e-3, 1e4)?;
            b.resistor(points[0], points[1], input);
            b.amplifier(points, high, low, bandwidth, gain, slew, output);
            amplifier_quantities(b, points);
            Ok(())
        }
        "comparator" => comparator(b),
        "timer555" => timer(b),
        "voltageRegulator" => {
            let points = b.points();
            let volts = b.number("outputVoltage", 0.5, 1000.0)?;
            let dropout = b.number("dropout", 0.0, 10.0)?;
            let limit = b.number("maxCurrent", 1e-6, 1e6)?;
            b.regulator(points, volts, dropout, limit);
            let [_, gnd, output] = points;
            b.checked("voltage", "V", move |v| v.between(output, gnd));
            b.checked("current", "A", move |v| -v.amps(output));
            b.taken_power();
            Ok(())
        }
        "ammeter" => {
            let [one, two] = b.points();
            let ohms = b.number("internalResistance", 0.0, 1e6)?;
            b.path(one, two, ohms);
            b.checked("current", "A", move |v| v.amps(one));
            b.root_mean_square("rmsCurrent", "A", move |v| v.amps(one));
            Ok(())
        }
        "voltmeter" => {
            let [one, two] = b.points();
            let ohms = b.number("internalResistance", 1.0, VOLTMETER)?;
            b.sensing_resistor(one, two, ohms);
            b.checked("voltage", "V", move |v| v.between(one, two));
            b.root_mean_square("rmsVoltage", "V", move |v| v.between(one, two));
            Ok(())
        }
        "galvanometer" => {
            let [one, two] = b.points();
            let ohms = b.number("internalResistance", 0.0, 1e6)?;
            let full = b.number("fullScale", 1e-9, 1000.0)?;
            b.path(one, two, ohms);
            b.checked("current", "A", move |v| v.amps(one));
            b.checked("deflection", "", move |v| {
                (v.amps(one) / full).clamp(-1.0, 1.0)
            });
            Ok(())
        }
        "ohmmeter" => {
            let [one, two] = b.points();
            b.source(one, two, 1000.0, Level::Constant(1.0));
            let ratio = move |v: &View| {
                let amps = v.amps(one).abs();
                // Without any current, the resistance is beyond every limit.
                if amps > 0.0 {
                    v.between(one, two).abs() / amps
                } else {
                    f64::MAX
                }
            };
            b.checked("resistance", "Ω", move |v| ratio(v).min(LARGEST_READING));
            b.checked("overRange", "", move |v| {
                f64::from(ratio(v) > LARGEST_READING)
            });
            Ok(())
        }
        "wattmeter" | "joulemeter" => {
            let [input, output, plus, minus] = b.points();
            b.path(input, output, CONTACT_RESISTANCE);
            b.sensing_resistor(plus, minus, VOLTMETER);
            let power = move |v: &View| v.between(plus, minus) * v.amps(input);
            b.checked("power", "W", power);
            if b.input.kind == "circuit.wattmeter" {
                let mean = b.average(power);
                b.checked("averagePower", "W", mean);
            } else {
                b.energy(power);
            }
            Ok(())
        }
        "oscilloscope" => {
            let [one, two, gnd] = b.points();
            b.resistor(one, gnd, 1e6);
            b.resistor(two, gnd, 1e6);
            b.checked("channel1", "V", move |v| v.between(one, gnd));
            b.checked("channel2", "V", move |v| v.between(two, gnd));
            Ok(())
        }
        "logicIndicator" => {
            let [input, vcc, gnd] = b.points();
            let supply = chip_supply(b, vcc, gnd);
            let sense = logic_input(b, input, supply, HALF);
            b.unit(
                vec![sense],
                vec![],
                GATE_DELAY,
                true,
                None,
                Box::new(|_, _| 0),
            );
            exact(b, "lit", move |v| f64::from(v.senses(sense)));
            Ok(())
        }
        "logicInput" | "clock" => logic_source(b),
        _ => logic(b),
    }
}

// ---- Supplies ----

fn simple_supply(b: &mut Builder, level: Level, volts: f64) -> Result<(), EngineError> {
    let [plus, minus] = b.points();
    let ohms = b.number("internalResistance", 0.0, 1e6)?;
    b.source(plus, minus, ohms, level);
    b.supply(plus, minus, Some((volts.abs(), ohms)));
    Ok(())
}

fn battery(b: &mut Builder) -> Result<(), EngineError> {
    let [plus, minus] = b.points();
    let volts = b.number("voltage", 0.0, 1000.0)?;
    let ohms = b.number("internalResistance", 0.0, 1e6)?;
    let capacity = b.number("charge", 1e-3, 1e7)?;
    let limited = b.flag("limitedCharge")?;
    let state = b.battery(plus, minus, ohms, volts, capacity, limited);
    b.supply(plus, minus, Some((volts, ohms)));
    b.checked("chargeLeft", "C", move |v| v.z[state].max(0.0));
    Ok(())
}

fn signal_generator(b: &mut Builder) -> Result<(), EngineError> {
    let shapes = ["sine", "square", "triangle", "pulse"];
    let duty = b.number("duty", 1e-3, 0.999)?;
    let (shape, breaks) = match b.choice("waveform", &shapes)? {
        0 => (Shape::Sine, [0.0, 0.5]),
        1 => (Shape::Square, [0.0, 0.5]),
        2 => (Shape::Triangle, [0.25, 0.75]),
        _ => (Shape::Pulse, [0.0, duty]),
    };
    let wave = Wave {
        shape,
        frequency: b.number("frequency", 1e-3, 1e6)?,
        amplitude: b.number("amplitude", 0.0, 1000.0)?,
        offset: b.number("offset", -1000.0, 1000.0)?,
        phase: 0.0,
        breaks,
        drives: None,
        supply: true,
    };
    let largest = wave.largest();
    let level = Level::Wave(b.wave(wave));
    simple_supply(b, level, largest)
}

fn solar_cell(b: &mut Builder) -> Result<(), EngineError> {
    let [plus, minus] = b.points();
    let light = b.number("irradiance", 0.0, 2000.0)? / 1000.0;
    let short = b.number("shortCircuitCurrent", 1e-6, 100.0)?;
    let open = b.number("openCircuitVoltage", 0.1, 1.0)?;
    let amps = short * light;
    b.simple(Kind::FixedCurrent { amps }, [minus, plus]);
    b.junction(plus, minus, saturation(short, open, THERMAL), THERMAL, None);
    b.supply(plus, minus, None);
    Ok(())
}

fn measured_from_zero(b: &mut Builder, points: &[Point]) {
    let nodes = points.iter().map(|point| point.node).collect();
    b.net.parts[b.index].measured_from_zero = nodes;
}

// ---- Switches ----

fn one_contact(b: &mut Builder, closed: bool) -> Result<(), EngineError> {
    let [one, two] = b.points();
    let mode = b.following(closed, Effect::Contacts);
    b.contact(one, two, CONTACT_RESISTANCE, mode);
    b.standard(one, two, 1.0);
    b.checked("closed", "", move |v| f64::from(v.on(mode)));
    Ok(())
}

fn two_way(b: &mut Builder, contacts: &[[Point; 3]]) -> Result<(), EngineError> {
    let position = b.choice("position", &["a", "b"])?;
    let up = b.following(position == 0, Effect::Contacts);
    let down = b.following(position == 1, Effect::Contacts);
    for [common, one, two] in contacts {
        b.contact(*common, *one, CONTACT_RESISTANCE, up);
        b.contact(*common, *two, CONTACT_RESISTANCE, down);
    }
    Ok(())
}

/// Adds the sense of an armature that a coil attracts. Returns its flag.
fn armature(b: &mut Builder, coil: usize, rated: f64) -> usize {
    b.sense(
        move |v| v.x[coil].abs(),
        move |_| (LETS_GO * rated, PULLS * rated),
    )
}

fn relay(b: &mut Builder, ends: [Point; 2], contacts: &[[Point; 3]]) -> Result<(), EngineError> {
    let volts = b.number("ratedVoltage", 0.1, 1000.0)?;
    let ohms = b.number("coilResistance", 0.01, 1e6)?;
    let inductance = b.number("coilInductance", 1e-6, 100.0)?;
    let delay = b.number("delay", 1e-6, 1.0)?;
    let limit = b.number("maxCurrent", 1e-6, 1e6)?;
    let coil = b.coil(ends[0], ends[1], inductance, ohms, 0.0);
    let up = b.mode(false, Effect::Contacts);
    let down = b.mode(true, Effect::Contacts);
    for [common, one, two] in contacts {
        b.contact(*common, *one, CONTACT_RESISTANCE, up);
        b.contact(*common, *two, CONTACT_RESISTANCE, down);
    }
    let sense = armature(b, coil, volts / ohms);
    let result: Outputs = Box::new(|attracted, _| attracted | (attracted ^ 1) << 1);
    b.unit(vec![sense], vec![up, down], delay, false, None, result);
    let [start, end] = ends;
    b.checked("coilVoltage", "V", move |v| v.between(start, end));
    b.checked("coilCurrent", "A", move |v| v.amps(start));
    b.checked("attracted", "", move |v| f64::from(v.senses(sense)));
    b.current_rating(limit);
    b.breaks();
    Ok(())
}

fn circuit_breaker(b: &mut Builder) -> Result<(), EngineError> {
    let [one, two] = b.points();
    let limit = b.number("tripCurrent", 1e-3, 1000.0)?;
    let closed = b.flag("closed")?;
    let contact = b.following(closed, Effect::Contacts);
    let flag = b.mode(false, Effect::None);
    b.net.breakers.push((contact, flag));
    b.contact(one, two, CONTACT_RESISTANCE, contact);
    b.standard(one, two, 1.0);
    b.checked("tripped", "", move |v| f64::from(v.on(flag)));
    b.detect(Action::Trip { contact, flag }, move |v| {
        if v.on(contact) {
            // Already at the limit, not only above it.
            v.amps(one).abs() - limit * (1.0 - 1e-9)
        } else {
            -1.0
        }
    });
    Ok(())
}

// ---- Resistors, storage, outputs ----

fn plain_resistor(b: &mut Builder, ohms: f64, limit: f64) -> Result<(), EngineError> {
    let [one, two] = b.points();
    b.resistor(one, two, ohms);
    b.standard(one, two, 1.0);
    b.power_rating("maxPower", limit);
    b.breaks();
    Ok(())
}

/// A resistor whose resistance is worth showing.
fn shown_resistor(b: &mut Builder, ohms: f64, limit: f64) -> Result<(), EngineError> {
    b.checked("resistance", "Ω", move |_| ohms);
    plain_resistor(b, ohms, limit)
}

fn capacitor(b: &mut Builder, electrolytic: bool) -> Result<(), EngineError> {
    let [one, two] = b.points();
    let capacitance = b.number("capacitance", 1e-12, 100.0)?;
    let volts = b.number("initialVoltage", -1e5, 1e5)?;
    let limit = b.number("maxVoltage", 0.1, 1e6)?;
    b.capacitor(one, two, capacitance, volts);
    b.standard(one, two, 1.0);
    let part = b.index;
    let held = move |v: &View| {
        if v.digital.broken[part] > 0 {
            0.0
        } else {
            v.between(one, two)
        }
    };
    b.checked("charge", "C", move |v| capacitance * held(v));
    b.checked("energy", "J", move |v| {
        capacitance * held(v) * held(v) / 2.0
    });
    b.rating("maxVoltage", move |v| {
        let volts = v.between(one, two);
        if electrolytic {
            (volts / limit).max(-volts / ELECTROLYTIC_REVERSE)
        } else {
            volts.abs() / limit
        }
    });
    b.breaks();
    Ok(())
}

fn transformer(b: &mut Builder) -> Result<(), EngineError> {
    let ends = b.points();
    let first = b.number("primaryTurns", 1.0, 1e6)?;
    let second = b.number("secondaryTurns", 1.0, 1e6)?;
    let inductance = b.number("primaryInductance", 1e-6, 1000.0)?;
    let coupling = b.number("coupling", 0.0, 1.0)?;
    let ohms = b.number("primaryResistance", 0.0, 1e6)?;
    let (coupling, ohms) = if b.flag("ideal")? {
        (1.0, 0.0)
    } else {
        (coupling, ohms)
    };
    b.windings(ends, inductance, second / first, coupling, ohms);
    let [a, z, c, d] = ends;
    b.checked("primaryVoltage", "V", move |v| v.between(a, z));
    b.checked("primaryCurrent", "A", move |v| v.amps(a));
    b.checked("secondaryVoltage", "V", move |v| v.between(c, d));
    b.checked("secondaryCurrent", "A", move |v| v.amps(c));
    b.taken_power();
    Ok(())
}

fn lamp(b: &mut Builder) -> Result<(), EngineError> {
    let [one, two] = b.points();
    let volts = b.number("ratedVoltage", 0.1, 1000.0)?;
    let watts = b.number("ratedPower", 1e-3, 10_000.0)?;
    let time = b.number("heatingTime", 1e-3, 100.0)?;
    let overload = b.number("maxOverload", 1.01, 1000.0)?;
    let state = b.lamp(one, two, Filament::new(volts, watts, time));
    b.standard(one, two, 1.0);
    b.trend(
        "brightness",
        "",
        "In proportion to the radiated power; 1 at the rated power",
        move |v| brightness(v.z[state]),
    );
    b.checked("temperature", "K", move |v| v.z[state]);
    b.power_rating("maxOverload", watts * overload);
    b.breaks();
    Ok(())
}

fn motor(b: &mut Builder) -> Result<(), EngineError> {
    let [plus, minus] = b.points();
    let ohms = b.number("resistance", 1e-3, 1e6)?;
    let inductance = b.number("inductance", 1e-9, 1000.0)?;
    let constant = b.number("motorConstant", 1e-6, 1000.0)?;
    let inertia = b.number("inertia", 1e-12, 1000.0)?;
    let friction = b.number("friction", 0.0, 1000.0)?;
    let load = b.number("loadTorque", 0.0, 1000.0)?;
    let limit = b.number("maxCurrent", 1e-6, 1e6)?;
    let speed = b.motor(
        plus, minus, ohms, inductance, constant, inertia, friction, load,
    );
    b.standard(plus, minus, 1.0);
    b.checked("speed", "rad/s", move |v| v.x[speed]);
    b.checked("torque", "N m", move |v| constant * v.amps(plus));
    b.current_rating(limit);
    b.breaks();
    Ok(())
}

/// Bell, loudspeaker, electromagnet and solenoid.
fn coil(b: &mut Builder) -> Result<(), EngineError> {
    let [one, two] = b.points();
    let ohms = b.number("resistance", 1e-3, 1e12)?;
    let inductance = b.number("inductance", 1e-9, 1000.0)?;
    let limit = b.number("maxCurrent", 1e-6, 1e6)?;
    let current = b.coil(one, two, inductance, ohms, 0.0);
    b.standard(one, two, 1.0);
    match b.input.kind.as_str() {
        "circuit.bell" => {
            let rated = b.number("ratedVoltage", 0.1, 1000.0)?;
            let method = "In proportion to the current; silent below half";
            b.trend("loudness", "", method, move |v| {
                let part = v.amps(one).abs() * ohms / rated;
                if part < 0.5 {
                    0.0
                } else {
                    part
                }
            });
        }
        "circuit.loudspeaker" => {
            let ends = [one, two];
            let mean = b.average(move |v| v.power(&ends));
            let method = "Electric power, averaged over a period";
            b.trend("soundLevel", "W", method, mean);
        }
        "circuit.electromagnet" => {
            let turns = b.number("turns", 1.0, 1e6)?;
            let length = b.number("length", 1e-3, 10.0)?;
            let factor = VACUUM_PERMEABILITY * turns / length;
            b.checked("field", "T", move |v| factor * v.amps(one));
        }
        _ => {
            let rated = b.number("ratedVoltage", 0.1, 1000.0)?;
            let delay = b.number("delay", 1e-6, 1.0)?;
            let sense = armature(b, current, rated / ohms);
            let pulled = b.mode(false, Effect::None);
            let result: Outputs = Box::new(|attracted, _| attracted);
            b.unit(vec![sense], vec![pulled], delay, false, None, result);
            b.checked("pulled", "", move |v| f64::from(v.on(pulled)));
        }
    }
    b.current_rating(limit);
    b.breaks();
    Ok(())
}

// ---- Semiconductors ----

fn diode(b: &mut Builder, size: f64, thermal: f64) -> Result<(), EngineError> {
    let [anode, cathode] = b.points();
    let amps = b.number("maxCurrent", 1e-6, 1e6)?;
    let volts = b.number("maxReverseVoltage", 0.1, 1e6)?;
    b.junction(anode, cathode, size, thermal, None);
    b.standard(anode, cathode, 1.0);
    b.current_rating(amps);
    b.rating("maxReverseVoltage", move |v| {
        v.between(cathode, anode) / volts
    });
    b.breaks();
    Ok(())
}

fn bridge(b: &mut Builder) -> Result<(), EngineError> {
    let [ac1, ac2, plus, minus] = b.points();
    let size = saturation(0.01, b.number("forwardVoltage", 0.1, 5.0)?, THERMAL);
    let amps = b.number("maxCurrent", 1e-6, 1e6)?;
    let volts = b.number("maxReverseVoltage", 0.1, 1e6)?;
    let diodes = [(ac1, plus), (ac2, plus), (minus, ac1), (minus, ac2)];
    for (anode, cathode) in diodes {
        b.junction(anode, cathode, size, THERMAL, None);
    }
    b.standard(plus, minus, 1.0);
    // Here the current flows out of plus.
    b.net.parts[b.index]
        .quantities
        .retain(|q| q.name != "current");
    b.checked("current", "A", move |v| -v.amps(plus));
    let largest = |value: fn(f64, f64) -> f64, size: f64| {
        move |v: &View| {
            let each = diodes.iter().map(|(a, k)| value(v.between(*a, *k), size));
            each.fold(0.0, f64::max)
        }
    };
    let forward = largest(|v, size| junction(v, size, THERMAL).0, size);
    b.rating("maxCurrent", move |v| forward(v) / amps);
    let reverse = largest(|v, _| -v, 0.0);
    b.rating("maxReverseVoltage", move |v| reverse(v) / volts);
    b.breaks();
    Ok(())
}

fn transistor(b: &mut Builder, sign: f64) -> Result<(), EngineError> {
    let [collector, base, emitter] = b.points();
    let gain = b.number("gain", 1.0, 1e4)?;
    b.bipolar(collector, base, emitter, sign, gain);
    transistor_quantities(b, sign)
}

fn transistor_quantities(b: &mut Builder, sign: f64) -> Result<(), EngineError> {
    let [collector, base, emitter] = b.points();
    let amps = b.number("maxCurrent", 1e-6, 1e6)?;
    let watts = b.number("maxPower", 1e-3, 1e6)?;
    b.standard(collector, emitter, sign);
    b.checked("baseCurrent", "A", move |v| sign * v.amps(base));
    b.power_rating("maxPower", watts);
    b.current_rating(amps);
    b.breaks();
    Ok(())
}

fn mosfet(b: &mut Builder, sign: f64) -> Result<(), EngineError> {
    let [drain, gate, source] = b.points();
    let kind = Kind::Mosfet {
        sign,
        factor: b.number("transconductance", 1e-6, 1000.0)?,
        threshold: b.number("threshold", 0.1, 20.0)?,
        memory: b.memory(2),
    };
    let amps = b.number("maxCurrent", 1e-6, 1e6)?;
    let watts = b.number("maxPower", 1e-3, 1e6)?;
    b.simple(kind, [drain, gate, source]);
    let (anode, cathode) = if sign > 0.0 {
        (source, drain)
    } else {
        (drain, source)
    };
    b.junction(anode, cathode, TRANSISTOR_SATURATION, THERMAL, None);
    b.standard(drain, source, sign);
    b.checked("gateVoltage", "V", move |v| sign * v.between(gate, source));
    b.power_rating("maxPower", watts);
    b.current_rating(amps);
    b.breaks();
    Ok(())
}

// ---- Analogue chips ----

/// Negative and positive supply.
fn rails(b: &mut Builder) -> Result<[f64; 2], EngineError> {
    let high = b.number("positiveRail", -1000.0, 1000.0)?;
    let low = b.number("negativeRail", -1000.0, 1000.0)?;
    if low < high {
        let [plus, minus] = b.points();
        measured_from_zero(b, &[plus, minus]);
        Ok([low, high])
    } else {
        Err(b.wrong(format!(
            "The positive supply of part '{}' must be higher than its negative supply.",
            b.input.id
        )))
    }
}

fn amplifier_quantities(b: &mut Builder, [plus, minus, out]: [Point; 3]) {
    b.checked("outputVoltage", "V", move |v| v.volts(out));
    b.checked("inputDifference", "V", move |v| v.between(plus, minus));
}

fn comparator(b: &mut Builder) -> Result<(), EngineError> {
    let points = b.points();
    let [plus, minus, out] = points;
    let [low, high] = rails(b)?;
    let half = b.number("hysteresis", 0.0, 1000.0)? / 2.0;
    let delay = b.number("delay", 1e-8, 1.0)?;
    let mode = b.mode(false, Effect::Volts);
    let kind = Kind::Drive {
        mode,
        powered: ALWAYS,
        conductance: 1.0 / LOGIC_RESISTANCE,
        target: Target::Fixed { high, low },
    };
    b.simple(kind, [out]);
    let sense = b.sense(move |v| v.between(plus, minus), move |_| (-half, half));
    let result: Outputs = Box::new(|above, _| above);
    let unit = b.unit(vec![sense], vec![mode], delay, true, None, result);
    b.starts_with(unit, move |v| v.between(plus, minus) - EQUAL);
    amplifier_quantities(b, points);
    exact(b, "out", move |v| f64::from(v.on(mode)));
    Ok(())
}

fn timer(b: &mut Builder) -> Result<(), EngineError> {
    let [vcc, gnd, trigger, threshold, discharge, reset, control, out] = b.points();
    let inner = b.inner_node();
    for (from, to) in [(vcc, control), (control, inner), (inner, gnd)] {
        b.resistor(from, to, 5000.0);
    }
    b.resistor(reset, vcc, 1e5);
    let high = b.mode(false, Effect::Volts);
    let empties = b.mode(true, Effect::Contacts);
    let kind = Kind::Drive {
        mode: high,
        powered: ALWAYS,
        conductance: 0.1,
        target: Target::Wired,
    };
    b.simple(kind, [out, vcc, gnd]);
    b.contact(discharge, gnd, 10.0, empties);
    let upper = move |v: &View| v.between(control, gnd);
    let level = |_: &View| (0.0, 0.0);
    let sets = b.sense(move |v| upper(v) / 2.0 - v.between(trigger, gnd), level);
    let resets = b.sense(move |v| v.between(threshold, gnd) - upper(v), level);
    let stops = b.sense(move |v| 0.7 - v.between(reset, gnd), level);
    let remember: Memory = Box::new(|_, now, memory| match now {
        bits if bits & 4 > 0 => 0,
        bits if bits & 1 > 0 => 1,
        bits if bits & 2 > 0 => 0,
        _ => memory,
    });
    b.unit(
        vec![sets, resets, stops],
        vec![high, empties],
        TIMER_DELAY,
        false,
        Some(remember),
        Box::new(|_, memory| memory | (memory ^ 1) << 1),
    );
    exact(b, "out", move |v| f64::from(v.on(high)));
    Ok(())
}

// ---- Logic ----

fn exact(b: &mut Builder, name: &str, read: impl Fn(&View) -> f64 + 'static) {
    b.quantity(name, "", Grade::Checked, "Truth table", read);
}

/// Thresholds of an input as parts of the supply: falling, rising.
type Thresholds = (f64, f64);
const HALF: Thresholds = (0.5, 0.5);

/// Supply of the unit that will be added next.
fn chip_supply(b: &mut Builder, vcc: Point, gnd: Point) -> ChipSupply {
    let unit = b.net.units.len();
    supply_for(b, vcc, gnd, Action::Power { unit })
}

fn supply_for(b: &mut Builder, vcc: Point, gnd: Point, action: Action) -> ChipSupply {
    let own = b.net.detectors.len();
    let wired = b.settings.wired;
    let powered = b.detect(action, move |v| {
        if !wired {
            return -1.0;
        }
        let volts = v.between(vcc, gnd);
        if v.senses(own) {
            SUPPLY_STOPS - volts
        } else {
            volts - SUPPLY_WORKS
        }
    });
    if wired {
        b.resistor(vcc, gnd, SUPPLY_RESISTANCE);
        ChipSupply::Wired { vcc, gnd, powered }
    } else {
        ChipSupply::Automatic(b.settings.logic_volts)
    }
}

/// An input of the unit that will be added next.
fn logic_input(b: &mut Builder, point: Point, supply: ChipSupply, bounds: Thresholds) -> usize {
    let connected = b.is_connected(point);
    if connected && matches!(supply, ChipSupply::Automatic(_)) {
        let part = &mut b.net.parts[b.index];
        part.measured_from_zero.push(point.node);
    }
    let unit = b.net.units.len();
    let own = b.net.detectors.len();
    b.detect(Action::Input { unit }, move |v| {
        let high = v.senses(own);
        if !connected {
            return if high { 1.0 } else { -1.0 };
        }
        if !supply.works(v) {
            return -1.0;
        }
        let (zero, volts) = supply.span(v);
        let value = v.volts(point) - zero;
        let beyond = if high {
            bounds.0 * volts - value
        } else {
            value - bounds.1 * volts
        };
        beyond - EQUAL
    })
}

/// Connects a mode to an output point.
fn logic_output(b: &mut Builder, point: Point, supply: ChipSupply, mode: usize) {
    let conductance = 1.0 / LOGIC_RESISTANCE;
    match supply {
        ChipSupply::Automatic(high) => {
            let kind = Kind::Drive {
                mode,
                powered: ALWAYS,
                conductance,
                target: Target::Fixed { high, low: 0.0 },
            };
            b.simple(kind, [point]);
        }
        ChipSupply::Wired { vcc, gnd, powered } => {
            let kind = Kind::Drive {
                mode,
                powered,
                conductance,
                target: Target::Wired,
            };
            b.simple(kind, [point, vcc, gnd]);
        }
    }
}

/// Input that sets the level, and clock, which sets it by time.
fn logic_source(b: &mut Builder) -> Result<(), EngineError> {
    let [out, vcc, gnd] = b.points();
    let supply = supply_for(b, vcc, gnd, Action::Flip);
    let mode = if b.input.kind == "circuit.clock" {
        let mode = b.mode(true, Effect::Volts);
        let frequency = b.number("frequency", 1e-3, 1e6)?;
        b.wave(Wave {
            shape: Shape::Pulse,
            frequency,
            amplitude: 1.0,
            offset: 0.0,
            phase: 0.0,
            breaks: [0.0, 0.5],
            drives: Some(mode),
            supply: false,
        });
        mode
    } else {
        let high = b.flag("high")?;
        b.following(high, Effect::Volts)
    };
    logic_output(b, out, supply, mode);
    exact(b, "out", move |v| f64::from(v.on(mode) && supply.works(v)));
    Ok(())
}

/// Adds inputs, outputs and what connects them. Outputs become quantities.
fn chip(
    b: &mut Builder,
    [vcc, gnd]: [Point; 2],
    inputs: &[Point],
    outputs: &[(&'static str, Point)],
    remember: Option<Memory>,
    result: Outputs,
) -> Vec<usize> {
    let supply = chip_supply(b, vcc, gnd);
    chip_with(b, supply, HALF, inputs, outputs, remember, result)
}

fn chip_with(
    b: &mut Builder,
    supply: ChipSupply,
    bounds: Thresholds,
    inputs: &[Point],
    outputs: &[(&'static str, Point)],
    remember: Option<Memory>,
    result: Outputs,
) -> Vec<usize> {
    let mut modes = Vec::new();
    for (name, point) in outputs {
        let mode = b.mode(false, Effect::Volts);
        logic_output(b, *point, supply, mode);
        exact(b, name, move |v| f64::from(v.on(mode)));
        modes.push(mode);
    }
    let senses = inputs
        .iter()
        .map(|point| logic_input(b, *point, supply, bounds))
        .collect();
    b.unit(senses, modes.clone(), GATE_DELAY, true, remember, result);
    modes
}

fn bit(bits: u32, number: u32) -> bool {
    bits >> number & 1 == 1
}

fn memory_quantity(b: &mut Builder, name: &'static str) {
    let unit = b.net.units.len() - 1;
    exact(b, name, move |v| f64::from(v.digital.memory[unit]));
}

fn logic(b: &mut Builder) -> Result<(), EngineError> {
    let kind = b.input.kind.strip_prefix("circuit.").unwrap_or_default();
    match kind {
        "not" => {
            let [input, out, vcc, gnd] = b.points();
            let result: Outputs = Box::new(|bits, _| bits ^ 1);
            chip(b, [vcc, gnd], &[input], &[("out", out)], None, result);
        }
        "schmittInverter" => {
            let [input, out, vcc, gnd] = b.points();
            let up = b.number("upperThreshold", 0.01, 0.99)?;
            let down = b.number("lowerThreshold", 0.01, 0.99)?;
            if down > up {
                return Err(b.wrong(format!(
                    "The upper threshold of part '{}' must not be below its lower one.",
                    b.input.id
                )));
            }
            let supply = chip_supply(b, vcc, gnd);
            let result: Outputs = Box::new(|bits, _| bits ^ 1);
            chip_with(
                b,
                supply,
                (down, up),
                &[input],
                &[("out", out)],
                None,
                result,
            );
        }
        "and" | "or" | "nand" | "nor" | "xor" | "xnor" => {
            let [i1, i2, i3, i4, out, vcc, gnd] = b.points();
            let count = 2 + b.choice("inputs", &["two", "three", "four"])?;
            let all = (1u32 << count) - 1;
            let basic: fn(u32, u32) -> bool = match kind {
                "and" | "nand" => |bits, all| bits == all,
                "or" | "nor" => |bits, _| bits > 0,
                _ => |bits, _| bits.count_ones() % 2 == 1,
            };
            let inverted = matches!(kind, "nand" | "nor" | "xnor");
            let result: Outputs =
                Box::new(move |bits, _| (basic(bits & all, all) != inverted).into());
            let inputs = [i1, i2, i3, i4];
            chip(b, [vcc, gnd], &inputs, &[("out", out)], None, result);
        }
        "srLatch" => {
            let [set, reset, q, not_q, vcc, gnd] = b.points();
            let remember: Memory = Box::new(|_, now, memory| match now & 3 {
                0 => memory,
                1 => 1,
                // Both together: the latch forgets.
                _ => 0,
            });
            let result: Outputs = Box::new(|bits, memory| {
                if bits & 3 == 3 {
                    0
                } else {
                    memory | (memory ^ 1) << 1
                }
            });
            let outputs = [("q", q), ("notQ", not_q)];
            chip(
                b,
                [vcc, gnd],
                &[set, reset],
                &outputs,
                Some(remember),
                result,
            );
        }
        "dFlipFlop" => {
            let [data, clock, q, not_q, set, reset, vcc, gnd] = b.points();
            let inputs = [clock, set, reset, data];
            flip_flop(b, [vcc, gnd], &inputs, [q, not_q], |data, _| data & 1);
        }
        "jkFlipFlop" => {
            let [j, clock, k, q, not_q, set, reset, vcc, gnd] = b.points();
            let inputs = [clock, set, reset, j, k];
            flip_flop(b, [vcc, gnd], &inputs, [q, not_q], |data, q| {
                match data & 3 {
                    0 => q,
                    1 => 1,
                    2 => 0,
                    _ => q ^ 1,
                }
            });
        }
        "tFlipFlop" => {
            let [toggle, clock, q, not_q, set, reset, vcc, gnd] = b.points();
            let inputs = [clock, set, reset, toggle];
            flip_flop(b, [vcc, gnd], &inputs, [q, not_q], |data, q| q ^ (data & 1));
        }
        "binaryCounter" => counter(b, 16),
        "decadeCounter" => counter(b, 10),
        "shiftRegister" => {
            let [data, clock, reset, q0, q1, q2, q3, q4, q5, q6, q7, vcc, gnd] = b.points();
            let remember: Memory = Box::new(|before, now, memory| {
                if bit(now, 1) {
                    0
                } else if bit(now, 0) && !bit(before, 0) {
                    (memory << 1 | before >> 2 & 1) & 0xff
                } else {
                    memory
                }
            });
            let outputs = [
                ("q0", q0),
                ("q1", q1),
                ("q2", q2),
                ("q3", q3),
                ("q4", q4),
                ("q5", q5),
                ("q6", q6),
                ("q7", q7),
            ];
            let result: Outputs = Box::new(|_, memory| memory);
            let inputs = [clock, reset, data];
            chip(b, [vcc, gnd], &inputs, &outputs, Some(remember), result);
            memory_quantity(b, "value");
        }
        "adder" => {
            let points: [Point; 16] = b.points();
            let outputs = [
                ("s0", points[9]),
                ("s1", points[10]),
                ("s2", points[11]),
                ("s3", points[12]),
                ("carryOut", points[13]),
            ];
            let result: Outputs =
                Box::new(|bits, _| (bits & 15) + (bits >> 4 & 15) + (bits >> 8 & 1));
            let supply = [points[14], points[15]];
            let modes = chip(b, supply, &points[..9], &outputs, None, result);
            exact(b, "sum", move |v| {
                let weights = [1.0, 2.0, 4.0, 8.0, 16.0];
                let on = modes.iter().map(|mode| f64::from(v.on(*mode)));
                on.zip(weights).map(|(on, weight)| on * weight).sum()
            });
        }
        _ => {
            return Err(EngineError::new(
                ErrorCode::UnknownPart,
                format!("This lab cannot run parts of type '{}'.", b.input.kind),
            )
            .at(&b.input.id))
        }
    }
    Ok(())
}

/// `inputs` are clock, set, reset and then the data inputs. `next` gets the
/// data as they were before the clock edge, and the old state.
fn flip_flop(
    b: &mut Builder,
    supply: [Point; 2],
    inputs: &[Point],
    [q, not_q]: [Point; 2],
    next: fn(u32, u32) -> u32,
) {
    let remember: Memory = Box::new(move |before, now, memory| {
        if bit(now, 2) {
            0
        } else if bit(now, 1) {
            1
        } else if bit(now, 0) && !bit(before, 0) {
            next(before >> 3, memory)
        } else {
            memory
        }
    });
    let result: Outputs = Box::new(|_, memory| memory | (memory ^ 1) << 1);
    let outputs = [("q", q), ("notQ", not_q)];
    chip(b, supply, inputs, &outputs, Some(remember), result);
}

fn counter(b: &mut Builder, numbers: u32) {
    let [clock, reset, q0, q1, q2, q3, carry, vcc, gnd] = b.points();
    let remember: Memory = Box::new(move |before, now, memory| {
        if bit(now, 1) {
            0
        } else if bit(now, 0) && !bit(before, 0) {
            (memory + 1) % numbers
        } else {
            memory
        }
    });
    let result: Outputs = Box::new(move |_, memory| memory | u32::from(memory + 1 == numbers) << 4);
    let outputs = [
        ("q0", q0),
        ("q1", q1),
        ("q2", q2),
        ("q3", q3),
        ("carry", carry),
    ];
    let inputs = [clock, reset];
    chip(b, [vcc, gnd], &inputs, &outputs, Some(remember), result);
    memory_quantity(b, "count");
}
