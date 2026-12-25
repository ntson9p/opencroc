//! Circuits that switch over by themselves, such as flip-flops, flashers and
//! triggers.
//!
//! Where a small change of a voltage causes a larger change of the same voltage,
//! nothing can rest. A real circuit leaves such a balance at once and falls to
//! another state. Three things need care:
//!
//! - A time method with long steps does not see it. Mathematically it even rests
//!   in the balance. So each step looks at the signs of the pivots of its matrix.
//!   If a disturbance grows faster than the step can follow, one of them changes.
//! - There may be several other states. The circuit falls as if every node had
//!   the same small capacitance (`fall`).
//! - A symmetric circuit can rest in an exact balance. Then rules decide (spec
//!   04a, "Unstable balance").

use crate::equations::{amplifies, rates, Amplifies, Stage};
use crate::network::{amplifier, Effect, Kind, Network, LEAK};
use crate::simulation::{Simulation, Trouble};
use crate::solver::{Failure, Solver, REST, ROUNDS};
use crate::state::State;
use std::rc::Rc;

/// The output voltage of an op-amp in an unstable balance is disturbed by this.
const DISTURBANCE: f64 = 1e-3;
/// Differences between two currents that do not count, in amperes and as a part
/// of the larger one.
const EQUAL: (f64, f64) = (1e-9, 1e-6);
/// With loop gains above the inverse of this, rounding errors hide the sign.
const ENDLESS: f64 = 1e-9;
/// Such transistors are examined with this part of their slope at every node.
const LOADED: f64 = 1e-4;
/// Weaker effects of one transistor on another do not count, as a part of its
/// strongest one.
const NOTICED: f64 = 0.01;
/// Largest change of a potential in one part of a fall, in volts and as a part of
/// the highest potential.
const FAR: (f64, f64) = (0.2, 0.02);
/// Largest conductance that stands for the small capacitances.
const FIRMEST: f64 = 1e9;
const MOST_PARTS: usize = 1000;
/// How many parts of a fall may be too large.
const MOST_MISSED: usize = 200;
/// Most corrections in one part of a fall.
const PART_ROUNDS: usize = 12;
/// A circuit that tips over but moves less than this, in volts, rests in an exact
/// balance.
const RESTING: f64 = 1e-9;
/// The shortest step in seconds.
const SHORTEST: f64 = 1e-9;

impl Simulation {
    /// Whether a small disturbance would grow so fast that a solution with this
    /// `dt` hides it. Belongs to the last solved moment.
    pub(super) fn tips(&mut self, state: &State, dt: f64, hold: f64) -> bool {
        for element in &self.net.elements {
            let (output, row, mode) = match element.kind {
                Kind::Amplifier { output, mode, .. } => (output, output, mode),
                Kind::IdealAmplifier { current, mode, .. } => (element.at[2], current, mode),
                _ => continue,
            };
            if state.digital.modes[mode] == amplifier::FREE
                && self.solver.response(&[(row, 1.0)])[output] < 0.0
            {
                return true;
            }
        }
        !self.unstable(state, dt, hold).is_empty()
    }

    /// Transistors whose loop gain is above 1, at the last solved moment.
    fn unstable(&mut self, state: &State, dt: f64, hold: f64) -> Vec<usize> {
        let (net, solver) = (&self.net, &mut self.solver);
        let mut found = Vec::new();
        for group in &self.amplifiers {
            let alive = group.iter().filter_map(|index| {
                let element = &net.elements[*index];
                let is_alive = state.digital.broken[element.part] == 0;
                is_alive.then(|| amplifies(element, &state.x)).flatten()
            });
            let alive: Vec<Amplifies> = alive.filter(|at| at.slope > 0.0).collect();
            let mut part = without_loop(solver, &alive);
            if part.abs() < ENDLESS {
                let slope = alive.iter().fold(0.0f64, |most, at| most.max(at.slope));
                if examine(solver, net, state, dt, hold.max(LOADED * slope)).is_ok() {
                    part = without_loop(solver, &alive);
                }
                if examine(solver, net, state, dt, hold).is_err() {
                    break;
                }
            }
            if part < 0.0 {
                found.extend(group);
            }
        }
        found.sort_unstable();
        found.dedup();
        found
    }

    /// Follows a circuit from the potentials in `state` to the first state in
    /// which it can rest, as if every node had the same small capacitance.
    /// Returns false if it rests in an exact balance.
    pub(super) fn fall(&mut self, state: &mut State, dt: f64) -> Result<bool, Failure> {
        // The last conductance that worked, and how much smaller the next one is.
        let (mut good, mut hold, mut part) = (1.0, 1.0, 10.0);
        let mut missed = 0;
        for _ in 0..MOST_PARTS {
            let is_last = hold < LEAK;
            if is_last {
                hold = 0.0;
            }
            let mut next = state.clone();
            next.leak = LEAK;
            let stage = Stage {
                rounds: PART_ROUNDS,
                ..moment(state, dt, hold)
            };
            let (net, digital) = (&self.net, &state.digital);
            let solved = self
                .solver
                .solve(net, digital, &stage, &mut next.x, &mut next.orders)
                .is_ok();
            let change = distance(&self.net, &next.x, &state.x);
            let limit = far(&self.net, &state.x);
            let tips = solved && self.tips(&next, dt, hold);
            if solved && !tips && change <= limit {
                *state = next;
                if is_last {
                    return Ok(true);
                }
                good = hold;
                if change < 0.3 * limit {
                    hold /= part;
                    part = (2.0f64 * part).min(10.0);
                }
                continue;
            }
            if tips && change < RESTING {
                return Ok(false);
            }
            missed += 1;
            if missed > MOST_MISSED {
                break;
            }
            part = 1.5;
            hold = (2.0 * hold).max(0.7 * good);
            if hold > FIRMEST {
                break;
            }
        }
        Err(Failure::NoAnswer)
    }

    /// The shortest step, for a circuit that falls. Everything that stores energy
    /// goes on slowly meanwhile.
    pub(super) fn cross(&mut self, from: &State) -> Result<State, Trouble> {
        let mut next = from.clone();
        next.time += 1;
        if let Err(failure) = self.fall(&mut next, SHORTEST) {
            next.x.clone_from(&from.x);
            self.solve_hard(&mut next, (SHORTEST, SHORTEST), failure)?;
        }
        for (z, rate) in next.z.iter_mut().zip(&from.rates) {
            *z += SHORTEST * rate;
        }
        let State { digital, x, z, .. } = &mut next;
        rates(&self.net, &self.movers, digital, x, z, |z, at, rate| {
            z[at] = from.z[at] + SHORTEST * rate;
        });
        Ok(next)
    }

    /// An ideal op-amp between its rails must be stable: if its output rose a
    /// little, the circuit must push it back. Otherwise it goes to a rail.
    pub(super) fn leave_unstable(&mut self, state: &mut State, before: &[f64]) -> Effect {
        for element in &self.net.elements {
            let Kind::IdealAmplifier {
                current, mode, low, ..
            } = element.kind
            else {
                continue;
            };
            let output = element.at[2];
            if state.digital.modes[mode] == amplifier::FREE
                && self.solver.response(&[(current, 1.0)])[output] <= 0.0
            {
                // The solution is a tipping point. The output moves away from it,
                // starting where it was before, or at the negative rail.
                let from = if state.time == 0 { low } else { before[output] };
                let rises = from > state.x[output];
                Rc::make_mut(&mut state.digital).modes[mode] = if rises {
                    amplifier::HIGH
                } else {
                    amplifier::LOW
                };
                return Effect::Volts;
            }
        }
        Effect::None
    }

    /// A real op-amp with positive feedback cannot rest between its rails. If it
    /// does so by chance, its output is disturbed a little. The rest follows from
    /// its equation. Returns false if nothing had to be done.
    pub(super) fn disturb(&mut self, state: &mut State) -> bool {
        for element in &self.net.elements {
            let Kind::Amplifier {
                output,
                state: z,
                mode,
                bandwidth,
                gain,
                slew,
                ..
            } = element.kind
            else {
                continue;
            };
            let [plus, minus, ..] = element.at;
            let x = &state.x;
            let rate = bandwidth * (x[plus] - x[minus]) - bandwidth / gain * x[output];
            if state.digital.modes[mode] != amplifier::FREE || rate.abs() >= slew {
                continue;
            }
            let change = self.solver.response(&[(output, 1.0)]);
            let feedback = (change[plus] - change[minus]) / change[output];
            let growth = bandwidth * (feedback - 1.0 / gain);
            if growth > 0.0 && rate.abs() < 0.5 * DISTURBANCE * growth {
                state.z[z] += if rate > 0.0 {
                    DISTURBANCE
                } else {
                    -DISTURBANCE
                };
                return true;
            }
        }
        false
    }

    /// Transistors that switch each other off, as in a flip-flop, can hold an
    /// exact balance. One of them switches off:
    ///
    /// 1. the one with less current just before,
    /// 2. otherwise, as at the start, the one with more current in the balance:
    ///    it needs more only because the circuit pushes it off more,
    /// 3. otherwise the last one.
    ///
    /// The circuit falls without it, and from there with it. It stays off if the
    /// others hold it off. Returns false if there is no such balance.
    pub(super) fn leave_balance(&mut self, state: &mut State, before: &[f64], dt: f64) -> bool {
        let unstable = self.unstable(state, dt, 0.0);
        if unstable.is_empty() {
            return false;
        }
        let circles = self.circles(state, &unstable, dt);
        let amps = |k: usize, x: &[f64]| {
            amplifies(&self.net.elements[k], x).map_or(0.0, |at| at.amps.abs())
        };
        let is_less = |a: f64, b: f64| b - a > EQUAL.0.max(EQUAL.1 * b);
        let starts = state.time == 0;
        let is_sooner = |a: usize, b: usize| {
            let (a_before, b_before) = (amps(a, before), amps(b, before));
            if !starts && (is_less(a_before, b_before) || is_less(b_before, a_before)) {
                a_before < b_before
            } else {
                is_less(amps(b, &state.x), amps(a, &state.x))
            }
        };
        let mut off = Vec::new();
        for circle in circles {
            let mut first = circle[0];
            for k in &circle[1..] {
                if !is_sooner(first, *k) {
                    first = *k;
                }
            }
            off.push(first);
        }
        let mut trial = self.without(state, &off);
        if self.fall(&mut trial, dt).is_err() {
            return false;
        }
        trial.digital = Rc::clone(&state.digital);
        let is_free = self.fall(&mut trial, dt).is_ok();
        if is_free && self.unstable(&trial, dt, 0.0).len() < unstable.len() {
            (state.x, state.leak) = (trial.x, trial.leak);
            return true;
        }
        false
    }

    /// The same moment without some transistors.
    fn without(&self, state: &State, off: &[usize]) -> State {
        let mut state = state.clone();
        let digital = Rc::make_mut(&mut state.digital);
        for k in off {
            digital.broken[self.net.elements[*k].part] = 1;
        }
        state
    }

    /// Divides transistors into those that influence each other in a circle, such
    /// as the ones of each flip-flop. A common supply hardly counts.
    fn circles(&mut self, state: &State, all: &[usize], dt: f64) -> Vec<Vec<usize>> {
        let still = self.without(state, all);
        if examine(&mut self.solver, &self.net, &still, dt, 0.0).is_err() {
            return vec![all.to_vec()];
        }
        let amplify = |k: &usize| amplifies(&self.net.elements[*k], &state.x);
        let list: Vec<Amplifies> = all.iter().filter_map(amplify).collect();
        // Which others the output of each one reaches directly.
        let mut reached: Vec<Vec<bool>> = Vec::new();
        for at in &list {
            let [from, to] = at.path;
            let change = self.solver.response(&[(from, -1.0), (to, 1.0)]);
            let effects = list.iter().map(|other| {
                let [plus, minus] = other.input;
                (other.slope * (change[plus] - change[minus])).abs()
            });
            let effects: Vec<f64> = effects.collect();
            let largest = effects
                .iter()
                .fold(0.0f64, |most, effect| most.max(*effect));
            let counts = |effect: &f64| *effect > NOTICED * largest;
            reached.push(effects.iter().map(counts).collect());
        }
        // Then indirectly (Warshall's algorithm).
        for middle in 0..reached.len() {
            let further = reached[middle].clone();
            for row in reached.iter_mut().filter(|row| row[middle]) {
                for (known, further) in row.iter_mut().zip(&further) {
                    *known |= further;
                }
            }
        }
        let mut circles: Vec<Vec<usize>> = Vec::new();
        let mut found = vec![false; list.len()];
        for k in 0..list.len() {
            if found[k] {
                continue;
            }
            let is_same = |other: &usize| *other == k || (reached[k][*other] && reached[*other][k]);
            let circle: Vec<usize> = (0..list.len()).filter(is_same).collect();
            for member in &circle {
                found[*member] = true;
            }
            circles.push(circle.iter().map(|member| all[*member]).collect());
        }
        circles
    }
}

/// Whether the largest difference between two solutions is a jump.
pub fn is_far(net: &Network, x: &[f64], from: &[f64]) -> bool {
    distance(net, x, from) > far(net, from)
}

fn distance(net: &Network, x: &[f64], from: &[f64]) -> f64 {
    let nodes = x.iter().zip(from).zip(&net.is_node);
    nodes
        .filter(|(_, is_node)| **is_node)
        .fold(0.0, |most, ((x, from), _)| most.max((x - from).abs()))
}

fn far(net: &Network, x: &[f64]) -> f64 {
    let nodes = x.iter().zip(&net.is_node).filter(|(_, is_node)| **is_node);
    let highest = nodes.fold(0.0f64, |most, (x, _)| most.max(x.abs()));
    FAR.0.max(FAR.1 * highest)
}

/// One moment with everything that is known about it.
pub fn moment(state: &State, dt: f64, hold: f64) -> Stage<'_> {
    Stage {
        dt,
        coil_dt: dt,
        base: &state.z,
        nanos: state.time as f64,
        frozen: true,
        follows: false,
        slopes: &state.rates,
        start: None,
        rest: REST,
        rounds: ROUNDS,
        strength: 1.0,
        leak: state.leak,
        ties: &state.ties,
        hold: (hold, &state.x),
    }
}

fn examine(
    solver: &mut Solver,
    net: &Network,
    state: &State,
    dt: f64,
    hold: f64,
) -> Result<(), Failure> {
    let stage = moment(state, dt, hold);
    let mut orders = state.orders.clone();
    solver.examine(net, &state.digital, &stage, &state.x, &mut orders)
}

/// How much smaller the determinant of the equations is without the amplification
/// of these transistors. With one of them and the loop gain g, it is 1 / (1 − g).
/// Below 0, a disturbance grows.
fn without_loop(solver: &mut Solver, alive: &[Amplifies]) -> f64 {
    let mut rows = Vec::new();
    for (row, at) in alive.iter().enumerate() {
        // The voltages at all inputs if 1 A more flows through this one.
        let [from, to] = at.path;
        let change = solver.response(&[(from, -1.0), (to, 1.0)]);
        let effect = |(column, other): (usize, &Amplifies)| {
            let [plus, minus] = other.input;
            let own = if row == column { 1.0 } else { 0.0 };
            own + other.slope * (change[plus] - change[minus])
        };
        rows.push(alive.iter().enumerate().map(effect).collect());
    }
    determinant(rows)
}

/// By Gauss' elimination, for a few rows.
fn determinant(mut rows: Vec<Vec<f64>>) -> f64 {
    let mut product = 1.0;
    while !rows.is_empty() {
        let mut at = 0;
        for k in 1..rows.len() {
            if rows[k][0].abs() > rows[at][0].abs() {
                at = k;
            }
        }
        let pivot = rows.remove(at);
        product *= if at.is_multiple_of(2) {
            pivot[0]
        } else {
            -pivot[0]
        };
        if pivot[0].abs() <= 0.0 {
            return 0.0;
        }
        for row in &mut rows {
            let factor = row[0] / pivot[0];
            for (value, above) in row.iter_mut().zip(&pivot) {
                *value -= factor * above;
            }
            row.remove(0);
        }
    }
    product
}
