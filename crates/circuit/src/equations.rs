//! Writes Kirchhoff's laws and the equations of all parts as one system.
//!
//! Unknowns are the potentials of all nodes and the currents of some branches.
//! For quantities that need time to change, every step of the time method has
//! the same form: `z = base + dt × dz/dt`.

use crate::network::{amplifier, Digital, Element, Kind, Level, Network, Target, Ties, ZERO};
use crate::physics::{
    bipolar, breakdown, junction, limit_junction, mosfet, motor_load, Warmth, THERMAL,
    TRANSISTOR_SATURATION, ZENER_CURRENT,
};

/// Beyond its largest voltage, a current source has this resistance.
const GIVE_WAY: f64 = 0.01;
/// Output conductance of a voltage regulator.
const REGULATION: f64 = 100.0;
/// Current that a voltage regulator needs for itself.
const REGULATOR_SUPPLY: f64 = 5e-3;

/// Receives coefficients. Every call writes the same places in the same order.
pub trait Coefficients {
    fn add(&mut self, row: usize, column: usize, value: f64);

    /// A conductance between two nodes.
    #[inline]
    fn conductance(&mut self, a: usize, b: usize, value: f64) {
        self.add(a, a, value);
        self.add(a, b, -value);
        self.add(b, a, -value);
        self.add(b, b, value);
    }
}

/// For checks that only need the errors.
pub struct NoMatrix;

impl Coefficients for NoMatrix {
    #[inline]
    fn add(&mut self, _: usize, _: usize, _: f64) {}
}

/// Notes where coefficients can appear.
#[derive(Default)]
pub struct Places(pub Vec<(usize, usize)>);

impl Coefficients for Places {
    fn add(&mut self, row: usize, column: usize, _: f64) {
        self.0.push((row, column));
    }
}

/// Fills numbers into a prepared pattern. Slot 0 collects what belongs to 0 V.
pub struct Values<'a> {
    /// Slots of the coefficients that follow.
    pub slots: std::slice::Iter<'a, u32>,
    pub values: &'a mut [f64],
}

impl Coefficients for Values<'_> {
    #[inline]
    fn add(&mut self, _: usize, _: usize, value: f64) {
        if let Some(slot) = self.slots.next() {
            self.values[*slot as usize] += value;
        }
    }

    #[inline]
    fn conductance(&mut self, _: usize, _: usize, value: f64) {
        if let Some((slots, rest)) = self.slots.as_slice().split_first_chunk() {
            let [aa, ab, ba, bb] = slots.map(|slot| slot as usize);
            self.values[aa] += value;
            self.values[ab] -= value;
            self.values[ba] -= value;
            self.values[bb] += value;
            self.slots = rest.iter();
        }
    }
}

/// Adds up the sizes of all terms of each equation. Rounding errors are a tiny
/// part of these sums. Usually nobody needs them.
pub trait Sizes {
    /// Whether somebody needs them.
    const WANTED: bool;
    fn add(&mut self, row: usize, value: f64);
}

pub struct NoSizes;

impl Sizes for NoSizes {
    const WANTED: bool = false;
    #[inline]
    fn add(&mut self, _: usize, _: f64) {}
}

impl Sizes for &mut [f64] {
    const WANTED: bool = true;
    #[inline]
    fn add(&mut self, row: usize, value: f64) {
        self[row] += value.abs();
    }
}

/// Left side minus right side of every equation, and the coefficients.
pub struct Rows<'a, C, S> {
    pub errors: &'a mut [f64],
    pub sizes: S,
    pub x: &'a [f64],
    pub matrix: C,
}

impl<C: Coefficients, S: Sizes> Rows<'_, C, S> {
    #[inline]
    fn term(&mut self, row: usize, value: f64) {
        self.errors[row] += value;
        self.sizes.add(row, value);
    }

    #[inline]
    fn size(&mut self, row: usize, column: usize, value: f64) {
        if S::WANTED {
            self.sizes.add(row, value * self.x[column]);
        }
    }

    #[inline]
    fn add(&mut self, row: usize, column: usize, value: f64) {
        self.size(row, column, value);
        self.matrix.add(row, column, value);
    }

    /// Adds `factor × x[column]` to an equation.
    #[inline]
    fn linear(&mut self, row: usize, column: usize, factor: f64, x: &[f64]) {
        self.term(row, factor * x[column]);
        self.matrix.add(row, column, factor);
    }

    /// A known current from `a` through an element to `b`.
    #[inline]
    fn current(&mut self, a: usize, b: usize, amps: f64) {
        self.term(a, amps);
        self.term(b, -amps);
    }

    /// The current of a branch, which is an unknown itself.
    #[inline]
    fn branch(&mut self, a: usize, b: usize, current: usize, x: &[f64]) {
        // A short-circuited current must not drown the small ones here.
        let amps = if a == b { 0.0 } else { x[current] };
        self.current(a, b, amps);
        self.add(a, current, 1.0);
        self.add(b, current, -1.0);
    }

    /// `amps` flows from `a` to `b` and changes by `slope` per volt.
    #[inline(always)]
    fn slope(&mut self, a: usize, b: usize, amps: f64, slope: f64) {
        self.current(a, b, amps);
        for (row, column) in [(a, a), (a, b), (b, a), (b, b)] {
            self.size(row, column, slope);
        }
        self.matrix.conductance(a, b, slope);
    }
}

/// One solution to find.
pub struct Stage<'a> {
    /// See the top of this file.
    pub dt: f64,
    /// The same for the currents of coils. Only `settle_leaks` needs another one.
    pub coil_dt: f64,
    pub base: &'a [f64],
    pub nanos: f64,
    /// Solves a single moment: lamps keep their temperature.
    pub frozen: bool,
    /// Follows a similar moment of the same step, so that the factors of its
    /// matrix are still useful.
    pub follows: bool,
    /// Rates of change of all states a little earlier, or 0.
    pub slopes: &'a [f64],
    /// The solution at the start of the step.
    pub start: Option<&'a [f64]>,
    /// The solution is final when its error should be smaller than this.
    pub rest: f64,
    /// Gives up after so many corrections.
    pub rounds: usize,
    /// Below 1, all supplies are weaker. A way to reach difficult solutions.
    pub strength: f64,
    /// Conductance from every node to 0 V.
    pub leak: f64,
    /// Further conductance from each node to 0 V, for separate pieces.
    pub ties: &'a Ties,
    /// Conductance that holds every node where it was, and its old potential.
    /// Stands for a small capacitance.
    pub hold: (f64, &'a [f64]),
}

#[inline(always)]
fn source_volts(net: &Network, digital: &Digital, level: Level, nanos: f64) -> f64 {
    match level {
        Level::Constant(volts) => volts,
        Level::Wave(wave) => {
            net.waves[wave].volts(digital.phases[wave], digital.breaks[wave], nanos)
        }
    }
}

/// Part of a supply's charge below which its voltage falls.
pub const LOW_CHARGE: f64 = 0.05;

/// Where each curved part was last examined.
pub struct Guess<'a> {
    pub memory: &'a mut [f64],
    /// Starts afresh from the given solution.
    pub first: bool,
    /// The last known solution, if the given one is only a guess.
    pub start: Option<&'a [f64]>,
    /// A part was examined somewhere else than at the given solution, so the
    /// solution is not final.
    pub moved: bool,
}

impl Guess<'_> {
    /// `past` calculates the same voltage from an earlier solution.
    #[inline(always)]
    fn junction(
        &mut self,
        slot: usize,
        v: f64,
        past: impl Fn(&[f64]) -> f64,
        saturation: f64,
        thermal: f64,
    ) -> f64 {
        let old = if self.first {
            self.start.map_or(v, past)
        } else {
            self.memory[slot]
        };
        let at = limit_junction(v, old, saturation, thermal);
        self.moved |= (at - v).abs() > 1e-9;
        self.memory[slot] = at;
        at
    }

    /// Does not follow very large jumps at once.
    #[inline(always)]
    fn nearer(&mut self, slot: usize, v: f64) -> f64 {
        let mut at = v;
        if !self.first {
            let old = self.memory[slot];
            let room = 2.0 * old.abs() + 1.0;
            at = v.clamp(old - room, old + room);
        }
        self.moved |= (at - v).abs() > 1e-9;
        self.memory[slot] = at;
        at
    }

    /// Region of a value that is cut off at both ends: −1, 0 or 1. It moves one
    /// region at a time, otherwise strong feedback would jump from end to end.
    #[inline(always)]
    fn region(&mut self, slot: usize, value: f64, low: f64, high: f64) -> f64 {
        let wanted = if value > high {
            1.0
        } else if value < low {
            -1.0
        } else {
            0.0
        };
        let now = if !self.first && (wanted - self.memory[slot]).abs() > 1.5 {
            self.moved = true;
            0.0
        } else {
            wanted
        };
        self.memory[slot] = now;
        now
    }
}

struct Regulation {
    input: f64,
    output: f64,
    input_slope: f64,
    /// With respect to the potentials of input, ground and output.
    output_slopes: [f64; 3],
}

/// `region` gets a value and its limits, and returns where it lies: −1 below,
/// 0 between, 1 above. First for the input voltage, then for the output current.
#[inline(always)]
fn regulator(
    [input, gnd, output]: [f64; 3],
    [volts, dropout, limit]: [f64; 3],
    mut region: impl FnMut(usize, f64, f64, f64) -> f64,
) -> Regulation {
    let v = input - gnd;
    let short = v - dropout < volts;
    let target = volts.min(v - dropout);
    let (own, input_slope) = match region(0, v, 0.0, 1.0) {
        now if now.abs() < 0.5 => (REGULATOR_SUPPLY * v, REGULATOR_SUPPLY),
        now if now > 0.0 => (REGULATOR_SUPPLY, 0.0),
        _ => (0.0, 0.0),
    };
    let wanted = REGULATION * (target - (output - gnd));
    let (output, slope) = match region(1, wanted, 0.0, limit) {
        now if now.abs() < 0.5 => (wanted, REGULATION),
        now if now > 0.0 => (limit, 0.0),
        _ => (0.0, 0.0),
    };
    Regulation {
        input: own,
        output,
        input_slope,
        output_slopes: if short {
            [slope, 0.0, -slope]
        } else {
            [0.0, slope, -slope]
        },
    }
}

/// Where a value lies, without memory of the last guess.
fn plain_region(_: usize, value: f64, low: f64, high: f64) -> f64 {
    if value > high {
        1.0
    } else if value < low {
        -1.0
    } else {
        0.0
    }
}

/// A transistor as an amplifier: its current and how much more flows for each
/// volt at its input. `at` has the points where this current enters and leaves,
/// and those between which the input lies. `None` for all other elements.
pub fn amplifies(element: &Element, x: &[f64]) -> Option<Amplifies> {
    let [a, b, c, _] = element.at;
    let (sign, amps, slope) = match element.kind {
        Kind::Bipolar { sign, gain, .. } => {
            let at = bipolar(sign * (x[b] - x[c]), sign * (x[b] - x[a]), gain);
            // The rest of the slopes is that of ordinary conductances.
            let back = at.collector_slopes[1] + at.base_slopes[1];
            (sign, at.collector, at.collector_slopes[0] + back)
        }
        Kind::Mosfet {
            sign,
            factor,
            threshold,
            ..
        } => {
            let [v, u] = [x[a] - x[c], x[b] - x[c]].map(|volts| sign * volts);
            let (amps, slopes) = mosfet(v, u, 0.0, factor, threshold);
            (sign, amps, slopes[1])
        }
        _ => return None,
    };
    Some(Amplifies {
        amps: sign * amps,
        slope,
        path: [a, c],
        input: [b, c],
    })
}

pub struct Amplifies {
    pub amps: f64,
    pub slope: f64,
    pub path: [usize; 2],
    pub input: [usize; 2],
}

/// Writes the leakage of all nodes.
pub fn write_leakage<C: Coefficients, S: Sizes>(
    net: &Network,
    stage: &Stage,
    x: &[f64],
    rows: &mut Rows<C, S>,
) {
    for node in 1..x.len() {
        if net.is_node[node] {
            let (hold, old) = stage.hold;
            rows.linear(node, node, stage.ties.to_zero(node, stage.leak) + hold, x);
            if hold > 0.0 {
                rows.term(node, -hold * old[node]);
            }
        }
    }
}

/// Writes the equations of some elements for the guess `x`.
pub fn write<C: Coefficients, S: Sizes>(
    net: &Network,
    elements: &[usize],
    digital: &Digital,
    stage: &Stage,
    x: &[f64],
    guess: &mut Guess,
    rows: &mut Rows<C, S>,
) {
    for index in elements {
        let element = &net.elements[*index];
        let alive = digital.broken[element.part] == 0;
        let [a, b, c, d] = element.at;
        match &element.kind {
            Kind::Resistor { conductance, .. } => {
                let conductance = stage.ties.resistor(*index, *conductance);
                let g = if alive { conductance } else { 0.0 };
                rows.slope(a, b, g * (x[a] - x[b]), g);
            }
            Kind::Source {
                current,
                resistance,
                level,
                charge,
            } => {
                let i = *current;
                let mut volts = source_volts(net, digital, *level, stage.nanos);
                let mut r = *resistance;
                if let Some(charge) = charge.filter(|charge| charge.limited) {
                    if digital.modes[charge.empty] == 1 {
                        volts = 0.0;
                    } else {
                        let full = LOW_CHARGE * charge.capacity;
                        let base = stage.base[charge.state];
                        let left = base - stage.dt * x[i];
                        let region = guess.region(charge.memory, left, 0.0, full);
                        if region < -0.5 {
                            volts = 0.0;
                        } else if region < 0.5 {
                            // E = V × left / full, and `left` depends on the current.
                            r += volts * stage.dt / full;
                            volts *= base / full;
                        }
                    }
                }
                rows.linear(i, a, 1.0, x);
                rows.linear(i, b, -1.0, x);
                rows.linear(i, i, r, x);
                rows.term(i, -volts * stage.strength);
                rows.branch(b, a, i, x);
            }
            Kind::Contact {
                current,
                resistance,
                mode,
            } => {
                let i = *current;
                let on = alive && digital.modes[*mode] == 1;
                let (volt, amp) = if on { (1.0, -resistance) } else { (0.0, 1.0) };
                rows.linear(i, a, volt, x);
                rows.linear(i, b, -volt, x);
                rows.linear(i, i, amp, x);
                rows.branch(a, b, i, x);
            }
            Kind::Ground { current, first } => {
                let i = *current;
                let (volt, amp) = if *first == 0 { (1.0, 0.0) } else { (0.0, 1.0) };
                rows.linear(i, a, volt, x);
                rows.linear(i, i, amp, x);
                rows.linear(i, *first, -amp, x);
                rows.branch(a, ZERO, i, x);
            }
            Kind::Capacitor {
                current,
                state,
                capacitance,
            } => {
                let i = *current;
                let (volt, amp) = if alive {
                    (1.0, -stage.dt / capacitance)
                } else {
                    (0.0, 1.0)
                };
                rows.linear(i, a, volt, x);
                rows.linear(i, b, -volt, x);
                rows.linear(i, i, amp, x);
                rows.term(i, -volt * stage.base[*state] * stage.strength);
                rows.branch(a, b, i, x);
            }
            Kind::Coil {
                current,
                state,
                inductance,
                resistance,
            } => {
                let i = *current;
                let part = if alive {
                    stage.coil_dt / inductance
                } else {
                    0.0
                };
                rows.linear(i, a, -part, x);
                rows.linear(i, b, part, x);
                rows.linear(i, i, 1.0 + part * resistance, x);
                let start = if alive { stage.base[*state] } else { 0.0 };
                rows.term(i, -start * stage.strength);
                rows.branch(a, b, i, x);
            }
            Kind::Windings {
                currents: [i, j],
                states: [flux, leakage],
                inductance,
                ratio,
                coupling,
                resistance,
            } => {
                let (i, j, n, dt) = (*i, *j, *ratio, stage.coil_dt);
                // v₁ = R₁ i₁ + d(flux)/dt with flux = L₁ (i₁ + k n i₂).
                rows.linear(i, a, -dt, x);
                rows.linear(i, b, dt, x);
                rows.linear(i, i, inductance + dt * resistance, x);
                rows.linear(i, j, inductance * coupling * n, x);
                rows.term(i, -stage.base[*flux] * stage.strength);
                // v₂ − R₂ i₂ − n (v₁ − R₁ i₁) = d(leakage)/dt with
                // leakage = n (1 − k) L₁ (n i₂ − i₁).
                let loose = n * (1.0 - coupling) * inductance;
                rows.linear(j, c, -dt, x);
                rows.linear(j, d, dt, x);
                rows.linear(j, a, dt * n, x);
                rows.linear(j, b, -dt * n, x);
                rows.linear(j, i, -loose - dt * n * resistance, x);
                rows.linear(j, j, n * loose + dt * n * n * resistance, x);
                rows.term(j, -stage.base[*leakage] * stage.strength);
                rows.branch(a, b, i, x);
                rows.branch(c, d, j, x);
            }
            Kind::Junction {
                saturation,
                thermal,
                zener,
                memory: slot,
            } => {
                let v = x[a] - x[b];
                let (mut amps, mut slope) = (0.0, 0.0);
                if alive {
                    // The bend for forward current has the first slot, the one
                    // for breakdown the second.
                    let at = match zener {
                        Some(zener) if v < -zener / 2.0 => {
                            guess.memory[*slot] = 0.0;
                            let beyond = -v - zener;
                            let past = |x: &[f64]| x[b] - x[a] - zener;
                            -zener - guess.junction(slot + 1, beyond, past, ZENER_CURRENT, THERMAL)
                        }
                        _ => {
                            if zener.is_some() {
                                guess.memory[slot + 1] = 0.0;
                            }
                            let past = |x: &[f64]| x[a] - x[b];
                            guess.junction(*slot, v, past, *saturation, *thermal)
                        }
                    };
                    (amps, slope) = junction(at, *saturation, *thermal);
                    if let Some(zener) = zener {
                        let (more, steeper) = breakdown(at, *zener);
                        amps += more;
                        slope += steeper;
                    }
                    amps += slope * (v - at);
                }
                rows.slope(a, b, amps, slope);
            }
            Kind::Bipolar {
                sign,
                gain,
                memory: slot,
            } => {
                let to_emitter = |x: &[f64]| sign * (x[b] - x[c]);
                let to_collector = |x: &[f64]| sign * (x[b] - x[a]);
                let (by_emitter, by_collector) = (to_emitter(x), to_collector(x));
                let (mut ic, mut ib) = (0.0, 0.0);
                let (mut cs, mut bs) = ([0.0; 2], [0.0; 2]);
                if alive {
                    let mut junction = |slot, v, past: &dyn Fn(&[f64]) -> f64| {
                        guess.junction(slot, v, past, TRANSISTOR_SATURATION, THERMAL)
                    };
                    let e = junction(*slot, by_emitter, &to_emitter);
                    let k = junction(slot + 1, by_collector, &to_collector);
                    let at = bipolar(e, k, *gain);
                    (cs, bs) = (at.collector_slopes, at.base_slopes);
                    let (de, dk) = (by_emitter - e, by_collector - k);
                    ic = sign * (at.collector + cs[0] * de + cs[1] * dk);
                    ib = sign * (at.base + bs[0] * de + bs[1] * dk);
                }
                rows.term(a, ic);
                rows.term(b, ib);
                rows.term(c, -ic - ib);
                // The signs of current and voltage cancel in the slopes.
                for (row, [e, k]) in [(a, cs), (b, bs), (c, [-cs[0] - bs[0], -cs[1] - bs[1]])] {
                    rows.add(row, a, -k);
                    rows.add(row, b, e + k);
                    rows.add(row, c, -e);
                }
            }
            Kind::Mosfet {
                sign,
                factor,
                threshold,
                memory: slot,
            } => {
                let (amps, slopes) = if alive {
                    let across = sign * (x[a] - x[c]);
                    let control = sign * (x[b] - x[c]);
                    let v = guess.nearer(*slot, across);
                    let u = guess.nearer(slot + 1, control);
                    let (amps, slopes) = mosfet(v, u, 0.0, *factor, *threshold);
                    let rest = slopes[0] * (across - v) + slopes[1] * (control - u);
                    (amps + rest, slopes)
                } else {
                    (0.0, [0.0; 3])
                };
                rows.current(a, c, sign * amps);
                for (column, slope) in [a, b, c].into_iter().zip(slopes) {
                    rows.add(a, column, slope);
                    rows.add(c, column, -slope);
                }
            }
            Kind::FixedCurrent { amps } => {
                rows.current(a, b, amps * stage.strength);
            }
            Kind::CurrentSource {
                current,
                amps,
                limit,
            } => {
                let i = *current;
                let over = x[a] - x[b] > limit * stage.strength;
                // Beyond the limit: v = limit + 0.01 Ω × (amps − i).
                let (volt, ohm, start) = if over {
                    (1.0, GIVE_WAY, limit + GIVE_WAY * amps)
                } else {
                    (0.0, 1.0, *amps)
                };
                rows.linear(i, a, volt, x);
                rows.linear(i, b, -volt, x);
                rows.linear(i, i, ohm, x);
                rows.term(i, -start * stage.strength);
                rows.branch(b, a, i, x);
            }
            Kind::Lamp {
                state,
                filament,
                memory: slot,
            } => {
                let v = x[a] - x[b];
                let (mut amps, mut slope) = (0.0, 0.0);
                if alive {
                    let base = stage.base[*state];
                    let known = warmth(guess.memory, *slot);
                    let start = if guess.first {
                        base + stage.dt * stage.slopes[*state]
                    } else {
                        known.temperature
                    };
                    // What is left from before this step must not matter.
                    let known = (!guess.first || stage.follows).then_some(known);
                    let dt = if stage.frozen { 0.0 } else { stage.dt };
                    let found = filament.settle(v, base, dt, start, known);
                    guess.memory[*slot] = found.temperature;
                    guess.memory[slot + 1] = found.conductance;
                    (amps, slope) = filament.current(v, found, dt);
                }
                rows.slope(a, b, amps, slope);
            }
            Kind::Motor {
                current,
                speed,
                states,
                resistance,
                inductance,
                constant,
                inertia,
                friction,
                load,
            } => {
                let (i, w) = (*current, *speed);
                let part = if alive {
                    stage.coil_dt / inductance
                } else {
                    0.0
                };
                rows.linear(i, a, -part, x);
                rows.linear(i, b, part, x);
                rows.linear(i, w, part * constant, x);
                rows.linear(i, i, 1.0 + part * resistance, x);
                let start = if alive { stage.base[states[0]] } else { 0.0 };
                rows.term(i, -start * stage.strength);
                let part = stage.dt / inertia;
                let (torque, slope) = motor_load(*load, x[w]);
                rows.linear(w, i, -part * constant, x);
                rows.linear(w, w, 1.0 + part * friction, x);
                rows.term(w, part * torque);
                rows.add(w, w, part * slope);
                rows.term(w, -stage.base[states[1]] * stage.strength);
                rows.branch(a, b, i, x);
            }
            Kind::IdealAmplifier {
                current,
                mode,
                high,
                low,
            } => {
                let i = *current;
                let (gain, volts) = match digital.modes[*mode] {
                    amplifier::HIGH => (0.0, *high),
                    amplifier::LOW => (0.0, *low),
                    _ => (amplifier::GAIN, 0.0),
                };
                rows.linear(i, c, 1.0, x);
                rows.linear(i, a, -gain, x);
                rows.linear(i, b, gain, x);
                rows.term(i, -volts * stage.strength);
                rows.branch(c, ZERO, i, x);
            }
            Kind::Amplifier {
                output,
                state,
                mode,
                memory: slot,
                bandwidth,
                gain,
                slew,
                high,
                low,
                conductance,
            } => {
                let y = *output;
                let dt = stage.dt;
                let mut slopes = [1.0, 0.0];
                let known = match digital.modes[*mode] {
                    amplifier::HIGH => *high,
                    amplifier::LOW => *low,
                    _ => {
                        let wanted = bandwidth * (x[a] - x[b]) - bandwidth / gain * x[y];
                        let now = guess.region(*slot, wanted, -slew, *slew);
                        if now.abs() < 0.5 {
                            slopes = [1.0 + dt * bandwidth / gain, dt * bandwidth];
                        }
                        stage.base[*state] + dt * slew * now
                    }
                };
                rows.linear(y, y, slopes[0], x);
                rows.linear(y, a, -slopes[1], x);
                rows.linear(y, b, slopes[1], x);
                rows.term(y, -known * stage.strength);
                // The other end of the output resistance is an ideal supply, so
                // only the output node feels the current.
                rows.term(c, conductance * (x[c] - x[y]));
                rows.add(c, c, *conductance);
                rows.add(c, y, -conductance);
            }
            Kind::Drive {
                mode,
                powered,
                conductance,
                target,
            } => {
                let g = *conductance;
                let on = digital.modes[*mode] == 1 && digital.sense[*powered] == 1;
                match target {
                    Target::Fixed { high, low } => {
                        let volts = if on { *high } else { *low };
                        rows.slope(a, ZERO, g * (x[a] - volts * stage.strength), g);
                    }
                    Target::Wired => {
                        let (up, down) = if on { (g, 0.0) } else { (0.0, g) };
                        rows.slope(a, b, up * (x[a] - x[b]), up);
                        rows.slope(a, c, down * (x[a] - x[c]), down);
                    }
                }
            }
            Kind::Regulator {
                volts,
                dropout,
                limit,
                memory: slot,
            } => {
                let at = regulator(
                    [x[a], x[b], x[c]],
                    [*volts, *dropout, *limit],
                    |k, value, low, high| guess.region(slot + k, value, low, high),
                );
                rows.term(a, at.input + at.output);
                rows.term(b, -at.input);
                rows.term(c, -at.output);
                let [out_in, out_gnd, out_out] = at.output_slopes;
                let own = at.input_slope;
                for (column, out, own) in [(a, out_in, own), (b, out_gnd, -own), (c, out_out, 0.0)]
                {
                    rows.add(a, column, out + own);
                    rows.add(b, column, -own);
                    rows.add(c, column, -out);
                }
            }
        }
    }
}

/// Rates of change of everything that needs time to change, as (state, rate).
/// `z` is only read for temperatures.
pub fn rates(
    net: &Network,
    elements: &[usize],
    digital: &Digital,
    x: &[f64],
    z: &mut [f64],
    mut found: impl FnMut(&mut [f64], usize, f64),
) {
    for index in elements {
        let element = &net.elements[*index];
        let alive = digital.broken[element.part] == 0;
        let [a, b, c, d] = element.at;
        let v = x[a] - x[b];
        let live = |rate: f64| if alive { rate } else { 0.0 };
        match &element.kind {
            Kind::Source {
                current,
                charge: Some(charge),
                ..
            } => {
                let runs = charge.limited
                    && digital.modes[charge.empty] == 0
                    && digital.sense[charge.full] == 0;
                found(z, charge.state, if runs { -x[*current] } else { 0.0 });
            }
            Kind::Capacitor {
                current,
                state,
                capacitance,
            } => found(z, *state, live(x[*current] / capacitance)),
            Kind::Coil {
                current,
                state,
                inductance,
                resistance,
            } => found(z, *state, live((v - resistance * x[*current]) / inductance)),
            Kind::Windings {
                currents: [i, j],
                states: [flux, leakage],
                ratio,
                resistance,
                ..
            } => {
                let first = v - resistance * x[*i];
                let second = x[c] - x[d] - ratio * ratio * resistance * x[*j];
                found(z, *flux, first);
                found(z, *leakage, second - ratio * first);
            }
            Kind::Lamp {
                state, filament, ..
            } => {
                // A broken filament only cools down.
                let rate = filament.heating(live(v), z[*state]);
                found(z, *state, rate);
            }
            Kind::Motor {
                current,
                speed,
                states,
                resistance,
                inductance,
                constant,
                inertia,
                friction,
                load,
            } => {
                let (i, w) = (x[*current], x[*speed]);
                let volts = v - resistance * i - constant * w;
                found(z, states[0], live(volts / inductance));
                let torque = constant * i - friction * w - motor_load(*load, w).0;
                found(z, states[1], torque / inertia);
            }
            Kind::Amplifier {
                output,
                state,
                mode,
                bandwidth,
                gain,
                slew,
                ..
            } => {
                let wanted = bandwidth * v - bandwidth / gain * x[*output];
                let free = digital.modes[*mode] == amplifier::FREE;
                found(
                    z,
                    *state,
                    if free {
                        wanted.clamp(-slew, *slew)
                    } else {
                        0.0
                    },
                );
            }
            _ => {}
        }
    }
}

/// Currents into all points of all parts, and what is left over at each node.
/// Kirchhoff's current law says that nothing may be left.
pub fn flows(
    net: &Network,
    elements: impl Iterator<Item = usize>,
    digital: &Digital,
    (leak, ties): (f64, &Ties),
    (x, z): (&[f64], &[f64]),
    flows: &mut [f64],
    left: &mut [f64],
) {
    flows.fill(0.0);
    for (node, (left, x)) in left.iter_mut().zip(x).enumerate() {
        *left = if net.is_node[node] {
            ties.to_zero(node, leak) * x
        } else {
            0.0
        };
    }
    for index in elements {
        let element = &net.elements[index];
        let [a, b, c, _] = element.at;
        let v = x[a] - x[b];
        let alive = digital.broken[element.part] == 0;
        let amps: [f64; 4] = match &element.kind {
            Kind::Source { current, .. } | Kind::CurrentSource { current, .. } => {
                [-x[*current], x[*current], 0.0, 0.0]
            }
            Kind::IdealAmplifier { current, .. } => [0.0, 0.0, x[*current], 0.0],
            Kind::Drive {
                mode,
                powered,
                conductance: g,
                target,
            } => {
                let on = digital.modes[*mode] == 1 && digital.sense[*powered] == 1;
                match target {
                    Target::Fixed { high, low } => {
                        let volts = if on { *high } else { *low };
                        [g * (x[a] - volts), 0.0, 0.0, 0.0]
                    }
                    Target::Wired if on => [g * v, -g * v, 0.0, 0.0],
                    Target::Wired => [g * (x[a] - x[c]), 0.0, -g * (x[a] - x[c]), 0.0],
                }
            }
            Kind::Regulator {
                volts,
                dropout,
                limit,
                ..
            } => {
                let at = regulator([x[a], x[b], x[c]], [*volts, *dropout, *limit], plain_region);
                [at.input + at.output, -at.input, -at.output, 0.0]
            }
            Kind::Amplifier {
                output,
                conductance,
                ..
            } => [0.0, 0.0, conductance * (x[c] - x[*output]), 0.0],
            _ if !alive => [0.0; 4],
            Kind::Resistor { conductance } => through(ties.resistor(index, *conductance) * v),
            Kind::Contact { current, .. }
            | Kind::Capacitor { current, .. }
            | Kind::Coil { current, .. }
            | Kind::Motor { current, .. } => through(x[*current]),
            Kind::Ground { current, .. } => [x[*current], 0.0, 0.0, 0.0],
            Kind::Windings {
                currents: [i, j], ..
            } => [x[*i], -x[*i], x[*j], -x[*j]],
            Kind::Junction {
                saturation,
                thermal,
                zener,
                ..
            } => {
                let more = zener.map_or(0.0, |zener| breakdown(v, zener).0);
                through(junction(v, *saturation, *thermal).0 + more)
            }
            Kind::Bipolar { sign, gain, .. } => {
                let at = bipolar(sign * (x[b] - x[c]), sign * (x[b] - x[a]), *gain);
                let (collector, base) = (sign * at.collector, sign * at.base);
                [collector, base, -collector - base, 0.0]
            }
            Kind::Mosfet {
                sign,
                factor,
                threshold,
                ..
            } => {
                let at = mosfet(sign * x[a], sign * x[b], sign * x[c], *factor, *threshold);
                [sign * at.0, 0.0, -sign * at.0, 0.0]
            }
            Kind::FixedCurrent { amps } => through(*amps),
            Kind::Lamp {
                state, filament, ..
            } => through(v * filament.conductance(z[*state])),
        };
        for ((node, flow), amps) in element.at.iter().zip(&element.flow).zip(amps) {
            left[*node] += amps;
            flows[*flow] += amps;
        }
    }
    left[ZERO] = 0.0;
}

fn through(amps: f64) -> [f64; 4] {
    [amps, -amps, 0.0, 0.0]
}

/// Where a lamp was examined last.
#[inline(always)]
fn warmth(memory: &[f64], slot: usize) -> Warmth {
    Warmth {
        temperature: memory[slot],
        conductance: memory[slot + 1],
    }
}

/// Temperatures of all lamps after a solution.
pub fn temperatures(
    net: &Network,
    elements: &[usize],
    digital: &Digital,
    stage: &Stage,
    (x, memory): (&[f64], &[f64]),
    z: &mut [f64],
    slopes: &mut [f64],
) {
    for index in elements {
        let element = &net.elements[*index];
        if let Kind::Lamp {
            state,
            filament,
            memory: slot,
        } = &element.kind
        {
            let alive = digital.broken[element.part] == 0;
            let v = if alive {
                x[element.at[0]] - x[element.at[1]]
            } else {
                0.0
            };
            let base = stage.base[*state];
            let known = alive.then(|| warmth(memory, *slot));
            let guess = known.map_or(base, |known| known.temperature);
            let t = filament.settle(v, base, stage.dt, guess, known).temperature;
            z[*state] = t;
            slopes[*state] = (t - base) / stage.dt;
        }
    }
}
