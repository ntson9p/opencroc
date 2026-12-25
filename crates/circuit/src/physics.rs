//! Current and conductance of parts that do not follow Ohm's law. The formulas
//! are those of the specification, `docs/spec/04a-circuit-models.md`.
//!
//! These functions run millions of times per second. Without a call for each of
//! them, the whole engine is about a twentieth faster in WebAssembly.

use lab_num::{exp_m1, exp_quick, ln, tanh};

const BOLTZMANN: f64 = 1.380_649e-23;
const ELEMENTARY_CHARGE: f64 = 1.602_176_634e-19;
/// Thermal voltage at 27 °C.
pub const THERMAL: f64 = BOLTZMANN * 300.15 / ELEMENTARY_CHARGE;
pub const TRANSISTOR_SATURATION: f64 = 1e-14;
/// Current of a Zener diode at its Zener voltage.
pub const ZENER_CURRENT: f64 = 5e-3;
/// Above this current, the curve of a junction goes on as a straight line. No
/// part survives so much, but until it breaks its current must be a number.
const STRAIGHT: f64 = 1000.0;
/// Keeps the exponential function away from overflow.
const LARGEST_EXPONENT: f64 = 600.0;
/// Below this exponent, the current is the saturation current, apart from
/// rounding.
const BLOCKED: f64 = -40.0;

/// Saturation current of a junction that carries `current` at `voltage`.
pub fn saturation(current: f64, voltage: f64, thermal: f64) -> f64 {
    current / exp_m1(voltage / thermal)
}

/// Current and slope of a junction.
#[inline(always)]
pub fn junction(v: f64, saturation: f64, thermal: f64) -> (f64, f64) {
    let per_volt = 1.0 / thermal;
    let exponent = v * per_volt;
    if exponent < BLOCKED {
        return (-saturation, 0.0);
    }
    let forward = saturation * exp_quick(exponent.min(LARGEST_EXPONENT));
    if forward > STRAIGHT {
        let slope = STRAIGHT * per_volt;
        return (STRAIGHT + slope * (v - bend(saturation, thermal)), slope);
    }
    (forward - saturation, forward * per_volt)
}

/// Voltage above which the curve is straight.
fn bend(saturation: f64, thermal: f64) -> f64 {
    thermal * ln(STRAIGHT / saturation)
}

/// Extra current of a Zener diode, which flows backwards.
#[inline(always)]
pub fn breakdown(v: f64, zener: f64) -> (f64, f64) {
    let size = ZENER_CURRENT * exp_quick(((-v - zener) / THERMAL).min(LARGEST_EXPONENT));
    if size > STRAIGHT {
        let bend = THERMAL * ln(STRAIGHT / ZENER_CURRENT);
        let slope = STRAIGHT / THERMAL;
        return (-STRAIGHT - slope * (-v - zener - bend), slope);
    }
    (-size, size / THERMAL)
}

/// Moves a junction voltage only as far as the exponential function allows, as
/// all SPICE programs do. Without this, one large step could overflow.
#[inline(always)]
pub fn limit_junction(new: f64, old: f64, saturation: f64, thermal: f64) -> f64 {
    if (new - old).abs() <= 2.0 * thermal {
        return new;
    }
    // Then the voltage below which nothing is limited is above 0. Most diodes that
    // block need no logarithm.
    if new <= 0.0 && saturation < 0.5 * thermal {
        return new;
    }
    let critical = thermal * ln(thermal / (std::f64::consts::SQRT_2 * saturation));
    if new <= critical {
        return new;
    }
    let bend = bend(saturation, thermal);
    let part = 1.0 + (new - old) / thermal;
    if old > bend {
        // Nothing is curved up there.
        new.max(bend)
    } else if old > 0.0 {
        let next = old + thermal * ln(part);
        if part <= 0.0 {
            critical
        } else if next > bend {
            new
        } else {
            next
        }
    } else {
        thermal * ln(new / thermal)
    }
}

/// Collector and base current of an NPN transistor, and their slopes with
/// respect to the voltages base–emitter and base–collector.
pub struct Bipolar {
    pub collector: f64,
    pub base: f64,
    pub collector_slopes: [f64; 2],
    pub base_slopes: [f64; 2],
}

pub const REVERSE_GAIN: f64 = 1.0;

#[inline(always)]
pub fn bipolar(emitter_voltage: f64, collector_voltage: f64, gain: f64) -> Bipolar {
    let (forward, forward_slope) = junction(emitter_voltage, TRANSISTOR_SATURATION, THERMAL);
    let (reverse, reverse_slope) = junction(collector_voltage, TRANSISTOR_SATURATION, THERMAL);
    let back = 1.0 + 1.0 / REVERSE_GAIN;
    Bipolar {
        collector: forward - reverse * back,
        base: forward / gain + reverse / REVERSE_GAIN,
        collector_slopes: [forward_slope, -reverse_slope * back],
        base_slopes: [forward_slope / gain, reverse_slope / REVERSE_GAIN],
    }
}

/// Drain current of an N-channel MOSFET, and its slopes with respect to the
/// potentials of drain, gate and source.
#[inline(always)]
pub fn mosfet(drain: f64, gate: f64, source: f64, factor: f64, threshold: f64) -> (f64, [f64; 3]) {
    let swapped = drain < source;
    let (high, low) = if swapped {
        (source, drain)
    } else {
        (drain, source)
    };
    let (v, u) = (high - low, gate - low - threshold);
    let (current, by_gate, by_high) = if u <= 0.0 {
        (0.0, 0.0, 0.0)
    } else if v < u {
        (factor * (u - v / 2.0) * v, factor * v, factor * (u - v))
    } else {
        (factor * u * u / 2.0, factor * u, 0.0)
    };
    let by_low = -by_gate - by_high;
    if swapped {
        (-current, [-by_low, -by_gate, -by_high])
    } else {
        (current, [by_high, by_gate, by_low])
    }
}

const ROOM: f64 = 300.0;
const FILAMENT: f64 = 2700.0;
const LAMP_EXPONENT: f64 = 1.2;

/// Relative difference of two temperatures for which `POWER_SERIES` is exact.
const NEARBY: f64 = 1e-3;
/// Coefficients of (1 + x) to the power of −1.2, from x to x⁴.
const POWER_SERIES: [f64; 4] = [-1.2, 1.32, -1.408, 1.4784];

/// A temperature of a filament and the conductance that belongs to it.
#[derive(Clone, Copy, Debug)]
pub struct Warmth {
    pub temperature: f64,
    pub conductance: f64,
}

/// A filament that heats up and cools down.
#[derive(Clone, Debug, PartialEq)]
pub struct Filament {
    pub hot_conductance: f64,
    /// Radiated power divided by the fourth power of the temperature.
    pub radiation: f64,
    /// One divided by the heat capacity.
    pub per_heat: f64,
}

impl Filament {
    pub const START: f64 = ROOM;

    pub fn new(voltage: f64, power: f64, heating_time: f64) -> Self {
        Self {
            hot_conductance: power / (voltage * voltage),
            radiation: power / (fourth(FILAMENT) - fourth(ROOM)),
            per_heat: FILAMENT / (power * heating_time),
        }
    }

    pub fn conductance(&self, temperature: f64) -> f64 {
        // Much faster than `pow`, and exact enough for these numbers.
        self.hot_conductance * exp_quick(-LAMP_EXPONENT * ln(temperature / FILAMENT))
    }

    /// The same, if the conductance at another temperature is known. Most of the
    /// time that one is near, and then no logarithm is needed. `part` is the
    /// relative difference.
    #[inline(always)]
    fn conductance_near(&self, temperature: f64, part: f64, known: f64) -> f64 {
        if part.abs() <= NEARBY {
            // (1 + part) to the power of −1.2, exact apart from rounding.
            let [a, b, c, d] = POWER_SERIES;
            known * (1.0 + part * (a + part * (b + part * (c + part * d))))
        } else {
            self.conductance(temperature)
        }
    }

    /// Change of temperature per second.
    pub fn heating(&self, v: f64, temperature: f64) -> f64 {
        let radiated = self.radiation * (fourth(temperature) - fourth(ROOM));
        (v * v * self.conductance(temperature) - radiated) * self.per_heat
    }

    /// Solves `T = base + dt × heating(v, T)`. The left side minus the right
    /// side always rises with T, so there is one answer. `known` is the result of
    /// an earlier calculation, if there is one.
    #[inline(always)]
    pub fn settle(&self, v: f64, base: f64, dt: f64, guess: f64, known: Option<Warmth>) -> Warmth {
        let share = dt * self.per_heat;
        let mut t = guess.max(1.0);
        let mut conductance = match known {
            Some(known) if known.temperature.to_bits() == t.to_bits() => known.conductance,
            Some(known) => {
                let part = (t - known.temperature) / known.temperature;
                self.conductance_near(t, part, known.conductance)
            }
            None => self.conductance(t),
        };
        for _ in 0..60 {
            let per_t = 1.0 / t;
            let electric = v * v * conductance;
            let cube = self.radiation * t * t * t;
            let slope = electric * LAMP_EXPONENT * per_t + 4.0 * cube;
            let gained = electric - cube * t + self.radiation * fourth(ROOM);
            let error = t - base - share * gained;
            let next = (t - error / (1.0 + share * slope)).clamp(t / 3.0, t * 3.0);
            let change = (next - t) * per_t;
            t = next;
            conductance = self.conductance_near(t, change, conductance);
            // The next correction would be about the square of this one, times
            // how much heating depends on the temperature.
            if change * change * (share * slope).min(1.0) <= 1e-13 && change.abs() <= 1e-5 {
                break;
            }
        }
        Warmth {
            temperature: t,
            conductance,
        }
    }

    /// Current and slope of the current at a voltage, with the result of `settle`
    /// that belongs to it.
    #[inline(always)]
    pub fn current(&self, v: f64, warmth: Warmth, dt: f64) -> (f64, f64) {
        let Warmth {
            temperature,
            conductance,
        } = warmth;
        let share = dt * self.per_heat;
        let current = v * conductance;
        let by_t = LAMP_EXPONENT * current / temperature;
        let slope = v * by_t + 4.0 * self.radiation * temperature * temperature * temperature;
        let t_by_v = 2.0 * share * current / (1.0 + share * slope);
        (current, conductance - by_t * t_by_v)
    }
}

/// Radiated power of a filament, as a part of that at its rated power.
pub fn brightness(temperature: f64) -> f64 {
    (fourth(temperature) - fourth(ROOM)) / (fourth(FILAMENT) - fourth(ROOM))
}

fn fourth(x: f64) -> f64 {
    let square = x * x;
    square * square
}

/// Load of a motor, and its slope. It never pushes the motor backwards.
pub fn motor_load(torque: f64, speed: f64) -> (f64, f64) {
    let part = tanh(speed);
    (torque * part, torque * (1.0 - part * part))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Compares a slope with the difference between two nearby points.
    fn check_slope(f: impl Fn(f64) -> f64, x: f64, slope: f64) {
        let d = 1e-6 * x.abs().max(0.1);
        let measured = (f(x + d) - f(x - d)) / (2.0 * d);
        let size = measured.abs().max(slope.abs()).max(1e-12);
        assert!((measured - slope).abs() < 1e-5 * size, "{measured} {slope}");
    }

    #[test]
    fn slopes_belong_to_the_currents() {
        for v in [-7.0, -0.3, 0.0, 0.45, 0.7] {
            check_slope(
                |v| junction(v, 1e-12, THERMAL).0,
                v,
                junction(v, 1e-12, THERMAL).1,
            );
            check_slope(|v| breakdown(v, 5.0).0, v - 4.0, breakdown(v - 4.0, 5.0).1);
        }
        for (e, c) in [(0.6, -3.0), (0.65, 0.6), (-1.0, 0.55)] {
            let at = bipolar(e, c, 50.0);
            check_slope(|e| bipolar(e, c, 50.0).collector, e, at.collector_slopes[0]);
            check_slope(|c| bipolar(e, c, 50.0).collector, c, at.collector_slopes[1]);
            check_slope(|e| bipolar(e, c, 50.0).base, e, at.base_slopes[0]);
            check_slope(|c| bipolar(e, c, 50.0).base, c, at.base_slopes[1]);
        }
        for (d, g, s) in [
            (5.0, 4.0, 0.0),
            (0.5, 4.0, 0.0),
            (0.0, 4.0, 1.0),
            (-6.0, 1.0, 0.0),
        ] {
            let (_, slopes) = mosfet(d, g, s, 0.1, 2.0);
            check_slope(|d| mosfet(d, g, s, 0.1, 2.0).0, d, slopes[0]);
            check_slope(|g| mosfet(d, g, s, 0.1, 2.0).0, g, slopes[1]);
            check_slope(|s| mosfet(d, g, s, 0.1, 2.0).0, s, slopes[2]);
        }
        let lamp = Filament::new(6.0, 1.2, 0.2);
        for (v, base, dt) in [
            (6.0, 300.0, 1e-3),
            (-4.0, 1500.0, 0.05),
            (9.0, 2700.0, 10.0),
        ] {
            let at = |v: f64| {
                let warmth = lamp.settle(v, base, dt, base, None);
                let t = warmth.temperature;
                assert!((warmth.conductance / lamp.conductance(t) - 1.0).abs() < 1e-14);
                assert!((t - base - dt * lamp.heating(v, t)).abs() < 1e-6 * t);
                lamp.current(v, warmth, dt)
            };
            check_slope(|v| at(v).0, v, at(v).1);
        }
        for w in [-3.0, 0.0, 0.7] {
            check_slope(|w| motor_load(2.0, w).0, w, motor_load(2.0, w).1);
        }
    }

    #[test]
    fn a_known_conductance_nearby_gives_the_same_as_the_formula() {
        let lamp = Filament::new(6.0, 1.2, 0.2);
        for start in [280.0, 300.0, 1234.5, 2700.0, 4000.0] {
            for part in [-1e-3, -2e-5, 0.0, 3e-7, 0.9e-3, 0.5] {
                let t = start * (1.0 + part);
                let found = lamp.conductance_near(t, part, lamp.conductance(start));
                assert!((found / lamp.conductance(t) - 1.0).abs() < 1e-14);
            }
        }
    }

    #[test]
    fn a_lamp_reaches_its_rated_power() {
        let lamp = Filament::new(6.0, 1.2, 0.2);
        assert!((lamp.conductance(2700.0) * 30.0 - 1.0).abs() < 1e-14);
        assert!(lamp.heating(6.0, 2700.0).abs() < 1e-9);
        assert!(lamp.heating(0.0, 300.0).abs() < 1e-12);
    }
}
