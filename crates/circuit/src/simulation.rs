//! Moves a circuit through time: chooses steps, finds switching moments and
//! runs the digital parts.
//!
//! Between two sudden changes everything is smooth. A sudden change is handled
//! in `settle`: capacitors keep their voltage and coils their current, and the
//! rest of the circuit is solved again.

use crate::build::BREAKS;
use crate::equations::{rates, temperatures, Stage};
use crate::method::{CORRECTION, ERROR, GAMMA, GUESSES, STAGES, TIMES, TREND, WEIGHTS};
use crate::network::{
    amplifier, Action, Digital, Effect, Element, Kind, Network, Observer, Part, StateKind, View,
    LARGEST_LEAK, LEAK, NEVER,
};
use crate::solver::{Failure, Orders, Solver, FEW_ROUNDS, REST, ROUNDS};
use crate::state::{fades, Averaging, Balance, State};
use crate::tipping::{is_far, moment};
use lab_num::cbrt;
use std::collections::BTreeSet;
use std::rc::Rc;

/// Steps per period of the fastest sine.
const STEPS_PER_PERIOD: f64 = 60.0;
/// Steps between two corners or jumps of any other wave. The method itself would
/// often need a single one, but the power is a curve, and graphs have to show it.
const STEPS_PER_SIDE: f64 = 12.0;
/// Longest step in nanoseconds, if no supply asks for shorter ones.
const LONGEST_STEP: f64 = 1e7;
/// Allowed error of one step, as a part of the largest recent value.
const TOLERANCE: f64 = 2e-6;
/// A part whose load and heating stay below this does not break soon.
const WARM: f64 = 0.9;
/// The heat of a protected part does not rise further, where 1 is enough to break.
/// So it cools down soon, but not between two peaks of an alternating current.
const HOTTEST: f64 = 1.1;
/// Error in volts that a solution between the ends of a step may have.
const ROUGH: f64 = 1e-6;
/// The same for a solution whose currents did not balance.
const FINE: f64 = 1e-12;
/// Duration in seconds that stands for "at once".
const INSTANT: f64 = 1e-10;
/// So short that nothing at all changes. Too short for impulses.
const MOMENT: f64 = 1e-13;
/// If the current of a coil changes only this much, in amperes, and is final after
/// one of these times, it changes at once.
const TINY_CURRENT: f64 = 1e-6;
/// Times in seconds. A current is final if not more than this part of the voltage
/// of the coil is left. 0.1 ns too early does not matter.
const SETTLED: [(f64, f64); 4] = [(1e-7, 0.5), (1e-7, 0.5), (1e-7, 0.5), (1e-10, 0.99)];
/// A sudden jump of a state by this part of its size is an impulse, such as two
/// charged capacitors that are joined.
const IMPULSE: f64 = 1e-6;
/// A trapped current below this part of its peak is gone.
const GONE: f64 = 1e-14;
/// Leakages that lead to a difficult solution, one after another.
const LEAKS: [f64; 8] = [1e-1, 1e-3, 1e-5, 1e-7, 1e-9, 1e-10, 1e-11, LEAK];
const MOST_ROUNDS: usize = 40;
/// A coil is cut off if it feels at least this part of the resistance of the
/// leakage of one node.
const TRAPPED: f64 = 0.01;
/// What a coil keeps of a trapped current in each round.
const FADES: f64 = 1e-3;
/// How often an unstable balance is left at one single moment.
const MOST_BALANCES: usize = 200;
/// How often something may change at one single moment, and how often in addition
/// for everything that can change.
const MOST_CHANGES: (usize, usize) = (500, 4);
/// Stands for the error of a step in which the circuit jumped. The next try is a
/// quarter as long.
const SOON: f64 = 46.0;
/// Steps after which the engine looks how large everything is.
const LOOKS: u64 = 8;
/// How many steps in a row may miss the tolerance although they are the
/// shortest possible.
const MOST_COARSE: u32 = 1000;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Trouble {
    Failure(Failure),
    /// These parts form a loop without resistance.
    Loop(Vec<usize>),
    TooFast,
}

impl From<Failure> for Trouble {
    fn from(failure: Failure) -> Self {
        Self::Failure(failure)
    }
}

pub struct Simulation {
    pub net: Network,
    pub(super) solver: Solver,
    /// Usually `TOLERANCE`. Tests compare with a finer calculation.
    pub tolerance: f64,
    /// Longest step in nanoseconds.
    longest: u64,
    /// The same for each wave with corners or jumps, see `Network::sides`.
    sides: Vec<[u64; 2]>,
    /// Working memory for one step.
    slopes: [Vec<f64>; STAGES],
    base: Vec<f64>,
    /// Potentials, currents and states in each stage after the first.
    points: [(Vec<f64>, Vec<f64>); STAGES - 1],
    /// Lamps, and all other elements with something that needs time to change.
    lamps: Vec<usize>,
    pub(super) movers: Vec<usize>,
    /// Elements of parts with an observer.
    watched: Vec<usize>,
    /// States of the movers.
    own: Vec<usize>,
    /// States of capacitors, coils and motors.
    stores: Vec<usize>,
    /// States of the same kind in the same circuit have the same number here.
    peers: Vec<usize>,
    /// Largest size for each of these numbers.
    largest: Vec<f64>,
    /// Estimated error and size of each state in the last step.
    judged: Vec<(f64, f64)>,
    /// States that only observe, and heat of parts that may break soon.
    seen: Vec<usize>,
    /// Inductance that belongs to each state, or 0.
    inductances: Vec<f64>,
    fields: Vec<Vec<usize>>,
    /// Transistors that act together.
    pub(super) amplifiers: BTreeSet<Vec<usize>>,
    /// Whether it has parts that amplify, so that it may tip over.
    can_tip: bool,
    /// Whether a solution in the last step was far from what the ones before
    /// suggest.
    jumped: bool,
    /// If something changed suddenly at the end of the last `next`: how the circuit
    /// was just before.
    pub arrival: Option<State>,
    guess: Vec<f64>,
    /// Currents in each stage after the first.
    flows: [Vec<f64>; STAGES - 1],
    found: Vec<f64>,
}

/// Longest step between two corners that are so many nanoseconds apart. A little more,
/// so that nothing is left over because of rounding.
fn side_step(nanos: f64) -> u64 {
    (nanos / STEPS_PER_SIDE).min(LONGEST_STEP) as u64 + 2
}

impl Simulation {
    pub fn new(net: Network) -> Self {
        let digital = net.start();
        let fastest = net.fastest_sine();
        let states = net.states.len();
        let (peers, kinds) = net.peers();
        let seen: Vec<usize> = net.observers.iter().map(|seen| seen.state).collect();
        let heatings = net.heatings.iter().map(|heating| heating.state);
        let mut is_own = vec![true; states];
        for state in heatings.chain(seen.iter().copied()) {
            is_own[state] = false;
        }
        let is_watched = |element: &Element| {
            let mut observers = net.observers.iter();
            observers.any(|observer| observer.part == element.part)
        };
        let amplifies = |element: &Element| {
            matches!(
                element.kind,
                Kind::Bipolar { .. }
                    | Kind::Mosfet { .. }
                    | Kind::Amplifier { .. }
                    | Kind::IdealAmplifier { .. }
            )
        };
        let watched = (0..net.elements.len())
            .filter(|index| is_watched(&net.elements[*index]))
            .collect();
        Self {
            solver: Solver::new(&net, &digital),
            tolerance: TOLERANCE,
            longest: if fastest > 0.0 {
                LONGEST_STEP.min(1e9 / fastest / STEPS_PER_PERIOD) as u64
            } else {
                LONGEST_STEP as u64
            },
            sides: net.sides().map(|two| two.map(side_step)).collect(),
            slopes: std::array::from_fn(|_| vec![0.0; states]),
            base: vec![0.0; states],
            points: std::array::from_fn(|_| (vec![0.0; net.is_node.len()], vec![0.0; states])),
            lamps: net.lamps(),
            movers: net.movers(),
            watched,
            own: (0..states).filter(|state| is_own[*state]).collect(),
            stores: net.stores(),
            peers,
            largest: vec![0.0; kinds],
            judged: vec![(0.0, 1.0); states],
            seen,
            inductances: net.inductances(),
            fields: net.fields(),
            amplifiers: net.amplifiers(),
            can_tip: net.elements.iter().any(amplifies),
            jumped: false,
            arrival: None,
            guess: Vec::new(),
            flows: std::array::from_fn(|_| vec![0.0; net.flows]),
            found: Vec::new(),
            net,
        }
    }

    /// Everything at rest, before anything has been calculated.
    pub fn blank(&self) -> State {
        let net = &self.net;
        let digital = net.start();
        let mut x = vec![0.0; net.is_node.len()];
        for (unknown, amps) in &net.initial_currents {
            x[*unknown] = *amps;
        }
        State {
            time: 0,
            looked: 0,
            next_step: self.longest,
            coarse: 0,
            trend: vec![0.0; x.len()],
            smooth: 0,
            signs: 0,
            x,
            z: net.initial_states.clone(),
            peaks: vec![0.0; net.states.len()],
            rates: vec![0.0; net.states.len()],
            flows: vec![0.0; net.flows],
            ties: Rc::new(net.ties(&digital)),
            digital: Rc::new(digital),
            orders: [None, None],
            reached: vec![0.0; net.parts.iter().map(Part::readings).sum()],
            averaging: Rc::new(Averaging {
                origin: 0,
                period: net.period(),
                finished: 0,
                means: vec![0.0; net.averages.len()],
            }),
            balance: Balance::default(),
            leak: LEAK,
        }
    }

    /// The circuit just after switching on.
    pub fn start(&mut self) -> Result<State, Trouble> {
        let mut state = self.blank();
        self.settle_logic(&mut state)?;
        self.plan_all(&mut state);
        // What an input is at the start is not a change.
        let all = (0..self.net.units.len()).collect();
        self.begin(&mut state, all)?;
        Ok(state)
    }

    /// Continues after an edit that added these chips.
    pub fn resume(&mut self, state: &mut State, added: Vec<usize>) -> Result<(), Trouble> {
        self.plan_all(state);
        self.begin(state, added)
    }

    fn begin(&mut self, state: &mut State, started: Vec<usize>) -> Result<(), Trouble> {
        let before = state.x.clone();
        self.settle_after(state, &before, Effect::Contacts, true, started)
    }

    /// Restores what follows from the saved values.
    pub fn complete(&mut self, state: &mut State) -> Result<(), Trouble> {
        state.ties = Rc::new(self.net.ties(&state.digital));
        self.finish(state)?;
        Ok(())
    }

    // ---- Continuous part ----

    /// Calculates flows and rates from `x` and `z`.
    fn finish(&mut self, state: &mut State) -> Result<(), Failure> {
        let net = &self.net;
        let digital = &state.digital;
        let leakage = (state.leak, state.ties.as_ref());
        let flows = &mut state.flows;
        self.solver
            .flows(net, digital, leakage, &state.x, &state.z, flows);
        self.solver.check(state.leak, &state.x, flows)?;
        let slopes = &mut state.rates;
        for elements in [&self.lamps, &self.movers] {
            rates(
                net,
                elements,
                digital,
                &state.x,
                &mut state.z,
                |_, at, rate| {
                    slopes[at] = rate;
                },
            );
        }
        let view = state.view();
        let observed = net.observers.iter().map(|seen| (seen.rate)(&view));
        self.found.clear();
        self.found.extend(observed);
        let loads = net.heatings.iter().map(|heating| {
            if heating.is_idle(digital) {
                view.z[heating.state]
            } else {
                net.load(heating.part, &view)
            }
        });
        self.found.extend(loads);
        let observed = net.observers.iter().map(|seen| (seen.state, seen.decay));
        for ((k, decay), rate) in observed.zip(&self.found) {
            state.rates[k] = rate - decay * state.z[k];
        }
        let loads = &self.found[net.observers.len()..];
        for (heating, load) in net.heatings.iter().zip(loads) {
            state.rates[heating.state] = heating.decay * (load - state.z[heating.state]);
        }
        Ok(())
    }

    /// One step of the time method, and its estimated error, where 1 is the
    /// largest that is allowed. A step with more than `most` has no result.
    fn step(
        &mut self,
        from: &State,
        nanos: u64,
        most: f64,
    ) -> Result<(Option<State>, f64), Failure> {
        let h = nanos as f64 / 1e9;
        let mut next = from.clone();
        next.time = from.time + nanos;
        self.slopes[0].clone_from(&from.rates);
        self.jumped = false;
        for stage in 1..STAGES {
            self.solve_stage(from, &mut next, stage, nanos, false)?;
        }
        let error = self.judge(&mut next, h, false);
        if error > most {
            return Ok((None, error));
        }
        if self.jumped && most.is_finite() {
            return Ok((None, SOON));
        }
        if self.can_tip {
            let signs = self.solver.signs();
            if signs != from.signs {
                if self.tips(&next, h * GAMMA, 0.0) {
                    return Ok((None, f64::INFINITY));
                }
                next.signs = signs;
            }
        }
        self.balance(from, &mut next, nanos)?;
        let error = error.max(self.observe_step(from, &mut next, h));
        if error > most {
            return Ok((None, error));
        }
        let slopes = &self.slopes[STAGES - 1];
        for k in self.own.iter().chain(&self.seen) {
            next.rates[*k] = slopes[*k];
        }
        // Exactly what `finish` calculates after loading a saved state.
        let State {
            rates: known,
            digital,
            x,
            z,
            ..
        } = &mut next;
        rates(&self.net, &self.lamps, digital, x, z, |_, at, rate| {
            known[at] = rate;
        });
        let points = from.x.iter().zip(&self.points[1].0).zip(&next.x);
        let weights = TREND.map(|weight| weight / h);
        for (trend, ((start, middle), end)) in next.trend.iter_mut().zip(points) {
            *trend = weights[0] * start + weights[1] * middle + weights[2] * end;
        }
        next.smooth = u32::from(!self.jumped);
        if error <= 1.0 && !self.jumped {
            self.correct(&mut next, h);
        }
        // Often enough to see the peak of a wave.
        if next.time - next.looked >= LOOKS * nanos {
            next.look(&self.net);
        }
        Ok((Some(next), error))
    }

    /// Solves one stage of a step: potentials, currents and all states that
    /// they depend on.
    fn solve_stage(
        &mut self,
        from: &State,
        next: &mut State,
        stage: usize,
        nanos: u64,
        refine: bool,
    ) -> Result<(), Failure> {
        let h = nanos as f64 / 1e9;
        let dt = h * GAMMA;
        for k in &self.own {
            self.base[*k] = from.z[*k] + h * earlier(&self.slopes, stage, *k);
        }
        let guesses = if from.smooth == 1 {
            &GUESSES.smooth
        } else {
            &GUESSES.rough
        };
        let [start, rate, first, second] = guesses[stage];
        let known = from.x.iter().zip(&from.trend);
        let points = self.points[0].0.iter().zip(&self.points[1].0);
        let guesses = next.x.iter_mut().zip(known).zip(points);
        for ((x, known), points) in guesses.take(if refine { 0 } else { usize::MAX }) {
            *x = start * known.0 + rate * h * known.1 + first * points.0 + second * points.1;
        }
        if self.can_tip {
            self.guess.clone_from(&next.x);
        }
        let (net, movers, digital) = (&self.net, &self.movers, &from.digital);
        let is_last = stage + 1 == STAGES;
        let (earlier, now) = self.slopes.split_at_mut(stage);
        let setup = Stage {
            dt,
            coil_dt: dt,
            base: &self.base,
            nanos: from.time as f64 + TIMES[stage] * nanos as f64,
            frozen: false,
            follows: stage > 1 && nanos > 1 && !refine,
            slopes: &earlier[stage - 1],
            start: Some(&from.x),
            rest: if refine {
                FINE
            } else if is_last {
                REST
            } else {
                ROUGH
            },
            rounds: if self.can_tip && nanos > 1 {
                FEW_ROUNDS
            } else {
                ROUNDS
            },
            strength: 1.0,
            leak: next.leak,
            ties: &from.ties,
            hold: (0.0, &[]),
        };
        let solver = &mut self.solver;
        let result = solver.solve(net, digital, &setup, &mut next.x, &mut next.orders);
        match result {
            Err(first) if nanos == 1 && !self.can_tip => {
                next.x.clone_from(&from.x);
                let (x, orders) = (&mut next.x, &mut next.orders);
                next.leak = solve_hard(solver, net, digital, &setup, x, orders, first)?;
            }
            result => result?,
        }
        // Without a trend, the first guess was only the start.
        if self.can_tip && (stage > 1 || from.smooth == 1) && !refine {
            self.jumped |= is_far(net, &next.x, &self.guess);
        }
        let memory = self.solver.memory();
        let (z, now) = (&mut next.z, &mut now[0]);
        temperatures(net, &self.lamps, digital, &setup, (&next.x, memory), z, now);
        let base = &self.base;
        rates(net, movers, digital, &next.x, z, |z, at, rate| {
            now[at] = rate;
            z[at] = base[at] + dt * rate;
        });
        let (x, z) = &mut self.points[stage - 1];
        x.clone_from(&next.x);
        z.clone_from(&next.z);
        Ok(())
    }

    /// Calculates the currents at the end of a step. The solver only estimates
    /// how exact it is. If the currents do not balance, it has to go on.
    fn balance(&mut self, from: &State, next: &mut State, nanos: u64) -> Result<(), Failure> {
        let mut result = self.end_flows(from, next);
        if result.is_err() {
            self.solve_stage(from, next, STAGES - 1, nanos, true)?;
            result = self.end_flows(from, next);
        }
        result
    }

    fn end_flows(&mut self, from: &State, next: &State) -> Result<(), Failure> {
        let (x, z) = &self.points[STAGES - 2];
        let flows = &mut self.flows[STAGES - 2];
        let leakage = (next.leak, from.ties.as_ref());
        self.solver
            .flows(&self.net, &from.digital, leakage, x, z, flows);
        self.solver.check(next.leak, x, flows)
    }

    /// Calculates everything that only observes the circuit during a step, such
    /// as heat, energy and averages. Returns the estimated error.
    fn observe_step(&mut self, from: &State, next: &mut State, h: f64) -> f64 {
        let dt = h * GAMMA;
        let (net, digital) = (&self.net, &from.digital);
        let mut arrived = WEIGHTS[STAGES - 1][0] * net.storing(&self.movers, digital, &from.x);
        for stage in 1..STAGES {
            let (x, z) = &self.points[stage - 1];
            let flows = &mut self.flows[stage - 1];
            if stage + 1 < STAGES {
                self.solver
                    .some_flows(net, &self.watched, digital, &from.ties, (x, z), flows);
            }
            let view = View {
                x,
                z,
                flows,
                ..from.view()
            };
            let rates = net.observers.iter().map(|seen| (seen.rate)(&view));
            self.found.clear();
            self.found.extend(rates);
            for (observer, rate) in net.observers.iter().zip(&self.found) {
                let (k, decay) = (observer.state, observer.decay);
                let base = from.z[k] + h * earlier(&self.slopes, stage, k);
                next.z[k] = (base + dt * rate) / (1.0 + dt * decay);
                self.slopes[stage][k] = rate - decay * next.z[k];
            }
            // The weights of the last stage give the result.
            let weight = WEIGHTS[STAGES - 1].get(stage).unwrap_or(&GAMMA);
            arrived += weight * net.storing(&self.movers, digital, x);
        }
        next.flows.clone_from(&self.flows[STAGES - 2]);
        self.heat_step(from, next, h);
        let before = self.net.stored(&self.movers, digital, &from.x);
        let gained = self.net.stored(&self.movers, digital, &next.x) - before;
        next.balance.missing += h * arrived - gained;
        next.balance.moved += h * self.net.busy(&next.view());
        next.balance.stored = next.balance.stored.max(before);
        self.judge(next, h, true)
    }

    /// How far each part heats up towards breaking during a step.
    fn heat_step(&mut self, from: &State, next: &mut State, h: f64) {
        let net = &self.net;
        self.seen.truncate(net.observers.len());
        let (x, z) = &self.points[STAGES - 2];
        let flows = &self.flows[STAGES - 2];
        let end = View {
            x,
            z,
            flows,
            ..from.view()
        };
        let mut warm = Vec::new();
        // Most parts cool down equally fast, and divisions are slow.
        let (mut usual, mut part, mut shrink) = (0.0f64, 0.0, 1.0);
        for heating in &net.heatings {
            let (k, decay) = (heating.state, heating.decay);
            let old = from.z[k];
            if heating.is_idle(&from.digital) {
                (next.z[k], next.rates[k]) = (old, 0.0);
                continue;
            }
            let load = net.load(heating.part, &end);
            let start = from.rates[k] * heating.seconds + old;
            if start.max(load).max(old) > WARM {
                warm.push((heating, load));
                continue;
            }
            // A part that stays cool only needs a rough value. However long the step
            // is, this one lies between the old value and the loads.
            if decay.to_bits() != usual.to_bits() {
                (usual, part) = (decay, (h / 2.0 * decay).min(1.0));
                shrink = 1.0 / (1.0 + part);
            }
            let z = ((1.0 - part) * old + part * (start + load)) * shrink;
            (next.z[k], next.rates[k]) = (z, decay * (load - z));
        }
        if warm.is_empty() {
            return;
        }
        for ((x, z), flows) in self.points.iter().zip(&mut self.flows).take(STAGES - 2) {
            let leakage = (next.leak, from.ties.as_ref());
            self.solver.flows(net, &from.digital, leakage, x, z, flows);
        }
        let dt = h * GAMMA;
        for (heating, end) in warm {
            let (k, decay) = (heating.state, heating.decay);
            for stage in 1..STAGES {
                let (x, z) = &self.points[stage - 1];
                let flows = &self.flows[stage - 1];
                let load = if stage + 1 == STAGES {
                    end
                } else {
                    let middle = View {
                        x,
                        z,
                        flows,
                        ..from.view()
                    };
                    net.load(heating.part, &middle)
                };
                let base = from.z[k] + h * earlier(&self.slopes, stage, k);
                let z = (base + dt * decay * load) / (1.0 + dt * decay);
                self.slopes[stage][k] = decay * (load - z);
                next.z[k] = z;
            }
            next.rates[k] = self.slopes[STAGES - 1][k];
            // A notice does not need shorter steps.
            if !heating.protected {
                self.seen.push(k);
                continue;
            }
            next.z[k] = next.z[k].min(HOTTEST);
            next.rates[k] = decay * (end - next.z[k]);
            let part = heating.part;
            let is_hot = next.z[k] > BREAKS;
            if is_hot != (next.digital.overloaded[part] > 0) {
                let last = View {
                    x: &self.points[STAGES - 2].0,
                    z: &self.points[STAGES - 2].1,
                    flows: &self.flows[STAGES - 2],
                    ..from.view()
                };
                let worst = 1 + net.parts[part].worst(&last) as u32;
                let digital = Rc::make_mut(&mut next.digital);
                digital.overloaded[part] = if is_hot { worst } else { 0 };
            }
        }
    }

    /// Compares the estimated error of each state with its recent size, either
    /// for states that only observe or for all others.
    fn judge(&mut self, next: &mut State, h: f64, observers: bool) -> f64 {
        let states = if observers { &self.seen } else { &self.own };
        self.largest.fill(0.0);
        for k in states {
            let peak = &mut next.peaks[*k];
            *peak = (*peak * fades(h)).max(next.z[*k].abs());
            let largest = &mut self.largest[self.peers[*k]];
            *largest = largest.max(*peak);
        }
        let mut worst = 0.0f64;
        for k in states {
            let Some(floor) = self.net.states[*k].floor() else {
                continue;
            };
            let mut error = 0.0;
            for (weight, slopes) in ERROR.iter().zip(&self.slopes) {
                error += weight * slopes[*k];
            }
            let size = next.peaks[*k]
                .max(0.01 * self.largest[self.peers[*k]])
                .max(floor);
            let error = (h * error).abs() / size;
            self.judged[*k] = (error, size);
            worst = worst.max(error);
        }
        worst / self.tolerance
    }

    /// Makes the end of a step more exact, for the steps that follow.
    fn correct(&mut self, next: &mut State, h: f64) {
        let (mut error, mut change) = (0.0f64, 0.0f64);
        for k in &self.stores {
            let (estimate, size) = self.judged[*k];
            let mut sum = 0.0;
            for (weight, slopes) in CORRECTION.iter().zip(&self.slopes) {
                sum += weight * slopes[*k];
            }
            self.base[*k] = h * sum;
            error = error.max(estimate);
            change = change.max((h * sum).abs() / size);
        }
        let part = if change > error { error / change } else { 1.0 };
        for k in &self.stores {
            next.z[*k] += part * self.base[*k];
        }
    }

    /// Moves to the next moment that the time method or an event chooses.
    pub fn next(&mut self, from: &State) -> Result<State, Trouble> {
        self.arrival = None;
        let until = self.next_change(from);
        let sides = self.sides.iter().zip(&from.digital.breaks);
        let side = sides.map(|(sides, next)| sides[(next % 2) as usize]);
        let longest = side.fold(self.longest, u64::min);
        let wish = from.next_step.min(longest);
        let mut nanos = wish.min(until - from.time).max(1);
        // A step that ends early at a planned moment says nothing against the
        // length that was wished for.
        let usual = if nanos < wish { wish } else { 0 };
        let mut again = false;
        let mut failed = false;
        loop {
            let most = if nanos == 1 { f64::INFINITY } else { 1.0 };
            let result = self.step(from, nanos, most);
            let is_lost = nanos == 1 && self.jumped;
            match result {
                Ok((Some(mut next), error)) if !is_lost => {
                    // Time must not creep along in the shortest steps for ever.
                    let crawls = error > 1.0 || (failed && nanos == 1);
                    next.coarse = if crawls { from.coarse + 1 } else { 0 };
                    if next.coarse > MOST_COARSE {
                        return Err(Trouble::TooFast);
                    }
                    let part = (0.8 / cbrt(error.max(1e-3))).min(5.0);
                    let wanted = (nanos as f64 * part) as u64;
                    let usual = if again { 0 } else { usual };
                    next.next_step = if part >= 1.1 {
                        wanted.max(usual)
                    } else if part >= 1.0 {
                        nanos.max(usual)
                    } else {
                        wanted
                    }
                    .clamp(1, self.longest);
                    if self.any_fires(&next) {
                        match self.locate(from, next, nanos) {
                            Ok(found) => next = found,
                            Err(at) => {
                                (again, failed) = (true, true);
                                nanos = at;
                                continue;
                            }
                        }
                        self.arrival = Some(next.clone());
                        self.settle(&mut next, Effect::None, true)?;
                    } else if next.time == until {
                        self.arrival = Some(next.clone());
                        self.settle(&mut next, Effect::None, true)?;
                    }
                    return Ok(next);
                }
                Ok((None, error)) if nanos > 1 => {
                    // The error does not shrink as usual if something bends
                    // sharply within the step.
                    let most = if again { 0.4 } else { 0.9 };
                    let part = (0.9 / cbrt(error)).clamp(0.1, most);
                    again = true;
                    nanos = ((nanos as f64 * part) as u64).max(1);
                }
                Err(_) if nanos > 1 => {
                    (again, failed) = (true, true);
                    nanos = (nanos / 8).max(1);
                }
                Err(failure) if !self.can_tip => return Err(failure.into()),
                _ => {
                    let mut next = self.cross(from)?;
                    next.coarse = from.coarse + 1;
                    if next.coarse > MOST_COARSE {
                        return Err(Trouble::TooFast);
                    }
                    self.arrival = Some(State {
                        time: next.time,
                        ..from.clone()
                    });
                    self.settle_after(&mut next, &from.x, Effect::Volts, true, Vec::new())?;
                    return Ok(next);
                }
            }
        }
    }

    /// The circuit at a moment that lies between two results of `next`.
    pub fn between(&mut self, from: &State, to: &State, time: u64) -> State {
        // Nearly always, one step is enough.
        let (mut state, mut nanos) = (from.clone(), time - from.time);
        while state.time < time {
            nanos = nanos.min(time - state.time);
            if let Ok((Some(next), _)) = self.step(&state, nanos, f64::INFINITY) {
                state = next;
            } else if nanos > 1 {
                nanos = nanos.div_ceil(8);
            } else {
                return state.straight_to(to, time);
            }
        }
        state
    }

    fn any_fires(&self, state: &State) -> bool {
        let view = state.view();
        let mut detectors = self.net.detectors.iter();
        detectors.any(|detector| (detector.margin)(&view) > 0.0)
    }

    fn margins(&self, state: &State) -> Vec<f64> {
        let view = state.view();
        let detectors = self.net.detectors.iter();
        detectors.map(|detector| (detector.margin)(&view)).collect()
    }

    /// Finds the first moment at which a detector fires. If a moment before that
    /// cannot be calculated, returns how far it is away.
    fn locate(&mut self, from: &State, far: State, nanos: u64) -> Result<State, u64> {
        let mut low = (0, self.margins(from));
        let mut high = (nanos, self.margins(&far), far);
        let mut same_side = 0i32;
        loop {
            // A part of the time until the event, however long the step was.
            let exact = 1 + high.0 / 4096;
            if high.0 - low.0 <= exact {
                break;
            }
            let mut part = 1.0f64;
            for (low, high) in low.1.iter().zip(&high.1) {
                if *high > 0.0 {
                    part = part.min(-low / (high - low));
                }
            }
            if same_side.abs() >= 2 || part.is_nan() {
                part = 0.5;
                same_side = 0;
            }
            // Aims slightly beyond the estimate, so that both ends come close.
            let aim = part * (high.0 - low.0) as f64;
            let aim = if same_side > 0 {
                aim + exact as f64 / 2.0
            } else {
                aim - exact as f64 / 2.0
            };
            let at = (low.0 + aim.max(0.0) as u64).clamp(low.0 + 1, high.0 - 1);
            let Ok((Some(state), _)) = self.step(from, at, f64::INFINITY) else {
                return Err(at);
            };
            let margins = self.margins(&state);
            if margins.iter().any(|margin| *margin > 0.0) {
                high = (at, margins, state);
                same_side = same_side.min(0) - 1;
            } else {
                low = (at, margins);
                same_side = same_side.max(0) + 1;
            }
        }
        let mut state = high.2;
        // The old step length is a good first try after the event.
        state.next_step = state.next_step.max(nanos);
        Ok(state)
    }

    // ---- Sudden changes ----

    /// The next moment at which something is planned.
    fn next_change(&self, state: &State) -> u64 {
        let digital = &state.digital;
        let mut next = if self.net.averages.is_empty() {
            NEVER
        } else {
            state.averaging.ends()
        };
        for planned in &digital.planned {
            next = next.min(*planned);
        }
        for ((wave, phase), index) in self
            .net
            .waves
            .iter()
            .zip(&digital.phases)
            .zip(&digital.breaks)
        {
            if wave.has_breaks() {
                next = next.min(wave.break_time(*phase, *index));
            }
        }
        next.max(state.time + 1)
    }

    /// Does everything that is planned for now.
    fn take_due(&self, state: &mut State) -> Effect {
        let time = state.time;
        let mut effect = Effect::None;
        if state.digital.planned.iter().any(|planned| *planned <= time) {
            let digital = Rc::make_mut(&mut state.digital);
            for (mode, planned) in digital.planned.iter_mut().enumerate() {
                if *planned <= time {
                    *planned = NEVER;
                    digital.modes[mode] ^= 1;
                    effect = effect.max(self.net.effects[mode]);
                }
            }
        }
        for (k, wave) in self.net.waves.iter().enumerate() {
            let phase = state.digital.phases[k];
            while wave.has_breaks() && wave.break_time(phase, state.digital.breaks[k]) <= time {
                let digital = Rc::make_mut(&mut state.digital);
                digital.breaks[k] += 1;
                if let Some(mode) = wave.drives {
                    digital.modes[mode] = (digital.breaks[k] % 2) as u32;
                }
                effect = effect.max(Effect::Volts);
            }
        }
        if !self.net.averages.is_empty() && state.averaging.ends() <= time {
            let averaging = Rc::make_mut(&mut state.averaging);
            let seconds = (time - averaging.starts()) as f64 / 1e9;
            for (mean, z) in averaging.means.iter_mut().zip(&self.net.averages) {
                *mean = state.z[*z] / seconds;
                state.z[*z] = 0.0;
            }
            averaging.finished += 1;
        }
        effect
    }

    /// Applies changes until nothing more happens at this moment.
    fn settle(
        &mut self,
        state: &mut State,
        effect: Effect,
        with_logic: bool,
    ) -> Result<(), Trouble> {
        let before = state.x.clone();
        self.settle_after(state, &before, effect, with_logic, Vec::new())
    }

    /// The same if `state.x` has already changed since the moment before. `started`
    /// are chips that get their supply at this moment.
    fn settle_after(
        &mut self,
        state: &mut State,
        before: &[f64],
        mut effect: Effect,
        with_logic: bool,
        mut started: Vec<usize>,
    ) -> Result<(), Trouble> {
        let mut rescues = 3;
        let mut balances = 0;
        for _ in 0..MOST_CHANGES.0 + MOST_CHANGES.1 * self.net.detectors.len() {
            if with_logic {
                effect = effect.max(self.take_due(state));
            }
            if effect > Effect::None {
                if let Err(trouble) = self.solve_again(state, effect) {
                    let is_failure = matches!(trouble, Trouble::Failure(_));
                    if !is_failure || rescues == 0 || !self.leave_middle(state)? {
                        return Err(trouble);
                    }
                    rescues -= 1;
                    effect = Effect::Volts;
                    continue;
                }
                effect = self.leave_unstable(state, before);
                if effect == Effect::None
                    && balances < MOST_BALANCES
                    && (self.disturb(state) || self.leave_balance(state, before, MOMENT))
                {
                    balances += 1;
                    effect = Effect::Volts;
                }
                if effect > Effect::None {
                    continue;
                }
            }
            let margins = self.margins(state);
            let mut analogue = Vec::new();
            let mut inputs = Vec::new();
            for (k, detector) in self.net.detectors.iter().enumerate() {
                if margins[k] > 0.0 {
                    match detector.action {
                        Action::Input { unit } => inputs.push((k, unit)),
                        _ => analogue.push(k),
                    }
                }
            }
            if !analogue.is_empty() {
                for k in &analogue {
                    if let Action::Power { unit } = self.net.detectors[*k].action {
                        started.push(unit);
                    }
                }
                effect = self.fire(state, &analogue, &margins);
            } else if !inputs.is_empty() && with_logic {
                self.read_inputs(state, &inputs, &started);
            } else {
                return Ok(());
            }
        }
        Err(Trouble::TooFast)
    }

    fn fire(&self, state: &mut State, fired: &[usize], margins: &[f64]) -> Effect {
        // Op-amps leave or reach their rails one at a time, the most decided
        // one first, because each changes the situation of the others.
        let mut rail: Option<(f64, usize)> = None;
        let mut effect = Effect::Volts;
        for k in fired {
            let view = state.view();
            match self.net.detectors[*k].action {
                Action::Rail { element } => {
                    if rail.is_none_or(|(most, _)| margins[*k] > most) {
                        rail = Some((margins[*k], element));
                    }
                }
                Action::Break { part } => {
                    let worst = self.net.parts[part].worst(&view);
                    let digital = Rc::make_mut(&mut state.digital);
                    digital.broken[part] = 1 + worst as u32;
                    effect = Effect::Contacts;
                }
                Action::Trip { contact, flag } => {
                    let digital = Rc::make_mut(&mut state.digital);
                    digital.modes[contact] = 0;
                    digital.modes[flag] = 1;
                    effect = Effect::Contacts;
                }
                Action::Switch { mode } => Rc::make_mut(&mut state.digital).modes[mode] = 1,
                Action::Flip => Rc::make_mut(&mut state.digital).sense[*k] ^= 1,
                Action::Power { unit } => self.power(state, *k, unit),
                Action::Input { .. } => {}
            }
        }
        if let Some((_, element)) = rail {
            self.change_rail(state, element);
        }
        effect
    }

    /// A chip loses its supply and forgets everything, or gets one and begins as
    /// at time 0.
    fn power(&self, state: &mut State, detector: usize, unit: usize) {
        let data = &self.net.units[unit];
        let digital = Rc::make_mut(&mut state.digital);
        digital.sense[detector] ^= 1;
        digital.memory[unit] = 0;
        for k in &data.inputs {
            digital.sense[*k] = 0;
        }
        for mode in &data.outputs {
            digital.modes[*mode] = 0;
            digital.planned[*mode] = NEVER;
        }
        self.plan(digital, state.time, unit);
    }

    fn is_powered(&self, digital: &Digital, unit: usize) -> bool {
        let powered = self.net.units[unit].powered;
        powered.is_none_or(|flag| digital.sense[flag] == 1)
    }

    fn change_rail(&self, state: &mut State, element: usize) {
        let element = &self.net.elements[element];
        let (mode, value, high, low) = match element.kind {
            Kind::IdealAmplifier {
                mode, high, low, ..
            } => (mode, state.x[element.at[2]], high, low),
            Kind::Amplifier {
                output,
                mode,
                high,
                low,
                ..
            } => (mode, state.x[output], high, low),
            _ => return,
        };
        let digital = Rc::make_mut(&mut state.digital);
        let (new, rail) = match digital.modes[mode] {
            amplifier::FREE if value > high => (amplifier::HIGH, Some(high)),
            amplifier::FREE => (amplifier::LOW, Some(low)),
            _ => (amplifier::FREE, None),
        };
        digital.modes[mode] = new;
        if let (Kind::Amplifier { state: z, .. }, Some(rail)) = (&element.kind, rail) {
            state.z[*z] = rail;
        }
    }

    /// Without feedback, the middle state of an ideal op-amp can lie so far
    /// beyond its rails that it cannot be solved. This sends all of them to the
    /// rail that their inputs ask for. Returns false if there are none.
    fn leave_middle(&mut self, state: &mut State) -> Result<bool, Failure> {
        let mut free = Vec::new();
        for (k, element) in self.net.elements.iter().enumerate() {
            if let Kind::IdealAmplifier { mode, high, .. } = element.kind {
                if state.digital.modes[mode] == amplifier::FREE {
                    free.push((k, mode, high));
                }
            }
        }
        if free.is_empty() {
            return Ok(false);
        }
        let digital = Rc::make_mut(&mut state.digital);
        for (_, mode, _) in &free {
            digital.modes[*mode] = amplifier::LOW;
        }
        self.solve_held(state, INSTANT)?;
        let digital = Rc::make_mut(&mut state.digital);
        for (k, mode, high) in free {
            let [plus, minus, ..] = self.net.elements[k].at;
            if amplifier::GAIN * (state.x[plus] - state.x[minus]) > high {
                digital.modes[mode] = amplifier::HIGH;
            }
        }
        Ok(true)
    }

    /// Solves the circuit at once: capacitors keep their voltage, coils their
    /// current. If they cannot, such as when two charged capacitors are joined,
    /// charge moves in an instant.
    fn solve_again(&mut self, state: &mut State, effect: Effect) -> Result<(), Trouble> {
        state.smooth = 0;
        state.signs = 0;
        let (x, z) = (state.x.clone(), state.z.clone());
        let result = self.solve_now(state, effect);
        if result.is_err() {
            (state.x, state.z) = (x, z);
        }
        result
    }

    fn solve_now(&mut self, state: &mut State, effect: Effect) -> Result<(), Trouble> {
        if effect == Effect::Contacts {
            if let Some(parts) = self.net.conflict(&state.digital) {
                return Err(Trouble::Loop(parts));
            }
            state.ties = Rc::new(self.net.ties(&state.digital));
        }
        self.solve_held(state, INSTANT)?;
        let first = self.changes(state);
        if first
            .iter()
            .zip(self.sizes(state))
            .any(|(change, size)| change.abs() > IMPULSE * size)
        {
            let before = (state.z.clone(), state.x.clone());
            let energies = self.impulses(state);
            for (z, change) in state.z.iter_mut().zip(&first) {
                *z += change;
            }
            self.solve_held(state, INSTANT)?;
            let second = self.changes(state);
            // An impulse is over at once. All other changes, however fast they
            // are, go on for a while and are left to the time method.
            let sizes = self.sizes(state);
            let trapped = self.trapped(state, &second);
            let mut any = false;
            for (k, z) in state.z.iter_mut().enumerate() {
                let is_impulse = first[k].abs() > IMPULSE * sizes[k]
                    && (trapped[k] || second[k].abs() < 0.5 * first[k].abs());
                if is_impulse {
                    any = true;
                } else {
                    *z = before.0[k];
                }
            }
            if any {
                self.release(state)?;
                for (seen, energy) in self.net.observers.iter().zip(energies) {
                    state.z[seen.state] += energy;
                }
            } else {
                state.x = before.1;
            }
        }
        if !self.fields.is_empty() {
            self.settle_leaks(state);
        }
        if !self.net.states.is_empty() {
            // The detour through an instant is over. Only if the shortest one is
            // too short for the solver, its result stays.
            let before = (state.x.clone(), state.orders.clone());
            if self.solve_held(state, MOMENT).is_err() {
                (state.x, state.orders) = before;
            }
        }
        if self.finish(state).is_err() {
            self.solve_finely(state)?;
            self.finish(state)?;
        }
        state.look(&self.net);
        Ok(())
    }

    /// What each observer sees of the charge that moves within an instant. `state`
    /// has the potentials at the end of it.
    fn impulses(&mut self, state: &State) -> Vec<f64> {
        let (net, digital) = (&self.net, &state.digital);
        let leakage = (state.leak, state.ties.as_ref());
        let mut flows = state.flows.clone();
        self.solver
            .flows(net, digital, leakage, &state.x, &state.z, &mut flows);
        // The voltages change evenly with the charge that has moved.
        let mut start = state.clone();
        if self.solve_held(&mut start, MOMENT).is_err() {
            start.x.clone_from(&state.x);
        }
        for (x, end) in start.x.iter_mut().zip(&state.x) {
            *x = (*x + end) / 2.0;
        }
        let view = View {
            flows: &flows,
            ..start.view()
        };
        let seen = |seen: &Observer| {
            if seen.counts_impulses {
                INSTANT * (seen.rate)(&view)
            } else {
                0.0
            }
        };
        self.net.observers.iter().map(seen).collect()
    }

    /// The solver only estimates how exact it is. If the currents do not balance,
    /// it has to go on.
    fn solve_finely(&mut self, state: &mut State) -> Result<(), Failure> {
        let (mut x, mut orders) = (state.x.clone(), state.orders.clone());
        let stage = Stage {
            rest: FINE,
            ..moment(state, MOMENT, 0.0)
        };
        let digital = &state.digital;
        self.solver
            .solve(&self.net, digital, &stage, &mut x, &mut orders)?;
        (state.x, state.orders) = (x, orders);
        Ok(())
    }

    /// Solves one moment, with the stored charges and currents as they are.
    pub(super) fn solve_held(&mut self, state: &mut State, dt: f64) -> Result<(), Failure> {
        self.solve_moment(state, dt, dt)
    }

    fn solve_moment(&mut self, state: &mut State, dt: f64, coil_dt: f64) -> Result<(), Failure> {
        state.leak = LEAK;
        let (mut x, mut orders) = (state.x.clone(), state.orders.clone());
        let stage = Stage {
            coil_dt,
            ..moment(state, dt, 0.0)
        };
        let (net, digital) = (&self.net, &state.digital);
        let direct = self.solver.solve(net, digital, &stage, &mut x, &mut orders);
        let Err(first) = direct else {
            (state.x, state.orders) = (x, orders);
            return Ok(());
        };
        if dt.to_bits() == coil_dt.to_bits() && self.solver.is_curved() {
            let mut next = state.clone();
            if self.fall(&mut next, dt).is_ok() {
                *state = next;
                return Ok(());
            }
        }
        self.solve_hard(state, (dt, coil_dt), first)
    }

    /// Tries hard to solve one moment after a direct attempt has failed: raises all
    /// supplies gradually, then tries a larger leakage that shrinks to the usual
    /// one.
    pub(super) fn solve_hard(
        &mut self,
        state: &mut State,
        (dt, coil_dt): (f64, f64),
        first: Failure,
    ) -> Result<(), Failure> {
        state.leak = LEAK;
        let (mut x, mut orders) = (state.x.clone(), state.orders.clone());
        let stage = Stage {
            coil_dt,
            ..moment(state, dt, 0.0)
        };
        let (net, digital, solver) = (&self.net, &state.digital, &mut self.solver);
        let leak = solve_hard(solver, net, digital, &stage, &mut x, &mut orders, first)?;
        (state.x, state.orders, state.leak) = (x, orders, leak);
        Ok(())
    }

    /// Lets the current through blocked diodes and very large resistors flow in
    /// coils at once. It takes only nanoseconds, but until then the whole voltage
    /// would seem to be at the coil and not at the diode.
    fn settle_leaks(&mut self, state: &mut State) {
        let before = (state.x.clone(), state.orders.clone());
        for (seconds, left) in SETTLED {
            if self.solve_moment(state, MOMENT, MOMENT).is_err() {
                break;
            }
            let fast = self.changes(state);
            if self.solve_moment(state, MOMENT, seconds).is_err() {
                break;
            }
            let slow = self.changes(state);
            let change = |k: usize| slow[k] * (seconds / INSTANT);
            let amps = |k: usize| match self.net.states[k] {
                StateKind::Flux => change(k) / self.inductances[k],
                _ => change(k),
            };
            for field in &self.fields {
                let is_final = field.iter().any(|k| slow[*k].abs() < left * fast[*k].abs());
                if is_final && field.iter().all(|k| amps(*k).abs() < TINY_CURRENT) {
                    for k in field {
                        state.z[*k] += change(*k);
                    }
                }
            }
        }
        (state.x, state.orders) = before;
    }

    /// How much each state changes within the next instant.
    fn changes(&self, state: &mut State) -> Vec<f64> {
        let net = &self.net;
        let mut changes = vec![0.0; net.states.len()];
        rates(
            net,
            &self.movers,
            &state.digital,
            &state.x,
            &mut state.z,
            |_, at, rate| {
                let kind = net.states[at];
                if kind.floor().is_some() && kind != StateKind::Kelvin {
                    changes[at] = INSTANT * rate;
                }
            },
        );
        changes
    }

    /// Usual size of each state.
    fn sizes(&self, state: &State) -> Vec<f64> {
        let kinds = self.net.states.iter().zip(&state.peaks);
        kinds
            .map(|(kind, peak)| peak.max(kind.floor().unwrap_or(1.0)))
            .collect()
    }

    /// Coils whose current has no path apart from the leakage of the wires. In
    /// reality a spark uses up their energy; here the current is gone at once.
    fn trapped(&self, state: &State, changes: &[f64]) -> Vec<bool> {
        let sizes = self.sizes(state);
        let limit = TRAPPED / state.leak;
        let each = self.inductances.iter().zip(changes).zip(&state.z);
        each.zip(&sizes)
            .map(|(((inductance, change), z), size)| {
                // Voltage of the coil, divided by the current that is left.
                let volts = inductance * change.abs() / INSTANT;
                let left = (z + change).abs().max(GONE * size);
                volts > limit * left && z.abs() > GONE * size
            })
            .collect()
    }

    /// After an impulse: removes trapped currents. Coils in series lose theirs
    /// one after another.
    fn release(&mut self, state: &mut State) -> Result<(), Failure> {
        for _ in 0..MOST_ROUNDS {
            self.solve_held(state, INSTANT)?;
            let changes = self.changes(state);
            let trapped = self.trapped(state, &changes);
            if !trapped.contains(&true) {
                return Ok(());
            }
            for ((z, change), trapped) in state.z.iter_mut().zip(changes).zip(trapped) {
                if trapped {
                    *z += change;
                    *z *= FADES;
                }
            }
        }
        self.solve_held(state, INSTANT)
    }

    // ---- Digital part ----

    fn bits(&self, digital: &Digital, unit: usize) -> u32 {
        let inputs = self.net.units[unit].inputs.iter().enumerate();
        inputs.fold(0, |bits, (bit, k)| bits | digital.sense[*k] << bit)
    }

    /// Inputs have crossed their thresholds.
    /// What the inputs of a chip are when it has just `started` is not a change.
    fn read_inputs(&self, state: &mut State, fired: &[(usize, usize)], started: &[usize]) {
        let digital = Rc::make_mut(&mut state.digital);
        let mut units: Vec<(usize, u32)> = Vec::new();
        for (_, unit) in fired {
            if units.last().is_none_or(|(last, _)| last != unit) {
                units.push((*unit, self.bits(digital, *unit)));
            }
        }
        for (k, _) in fired {
            digital.sense[*k] ^= 1;
        }
        for (unit, before) in units {
            let now = self.bits(digital, unit);
            let before = if started.contains(&unit) { now } else { before };
            if let Some(remember) = &self.net.units[unit].remember {
                digital.memory[unit] = remember(before, now, digital.memory[unit]);
            }
            self.plan(digital, state.time, unit);
        }
    }

    /// Plans changes of a unit's outputs. An output that changes its mind
    /// before the delay has passed does not move.
    fn plan(&self, digital: &mut Digital, time: u64, unit: usize) {
        if !self.is_powered(digital, unit) {
            return;
        }
        let bits = self.bits(digital, unit);
        let unit_data = &self.net.units[unit];
        let wanted = (unit_data.result)(bits, digital.memory[unit]);
        for (bit, mode) in unit_data.outputs.iter().enumerate() {
            let planned = &mut digital.planned[*mode];
            if wanted >> bit & 1 == digital.modes[*mode] {
                *planned = NEVER;
            } else if *planned == NEVER {
                *planned = time + unit_data.delay;
            }
        }
    }

    fn plan_all(&self, state: &mut State) {
        let digital = Rc::make_mut(&mut state.digital);
        for unit in 0..self.net.units.len() {
            self.plan(digital, state.time, unit);
        }
    }

    /// Logic at time 0: parts take their values one after another, in the order
    /// of the file, until nothing changes. If that never ends, all outputs
    /// start low.
    fn settle_logic(&mut self, state: &mut State) -> Result<(), Trouble> {
        self.settle(state, Effect::Contacts, false)?;
        let units: Vec<usize> = (0..self.net.units.len())
            .filter(|unit| self.net.units[*unit].settles)
            .collect();
        for _ in 0..units.len() + 2 {
            let mut changed = false;
            for unit in &units {
                if !self.is_powered(&state.digital, *unit) {
                    continue;
                }
                let data = &self.net.units[*unit];
                let view = state.view();
                let read = |k: &usize| match &data.at_start {
                    Some(first) => u32::from(first(&view) > 0.0),
                    None => {
                        let flips = (self.net.detectors[*k].margin)(&view) > 0.0;
                        state.digital.sense[*k] ^ u32::from(flips)
                    }
                };
                let sense: Vec<u32> = data.inputs.iter().map(read).collect();
                let digital = Rc::make_mut(&mut state.digital);
                for (k, value) in data.inputs.iter().zip(sense) {
                    digital.sense[*k] = value;
                }
                let bits = self.bits(digital, *unit);
                if let Some(remember) = &data.remember {
                    digital.memory[*unit] = remember(bits, bits, digital.memory[*unit]);
                }
                let wanted = (data.result)(bits, digital.memory[*unit]);
                let mut moved = false;
                for (bit, mode) in data.outputs.iter().enumerate() {
                    let wanted = wanted >> bit & 1;
                    moved |= digital.modes[*mode] != wanted;
                    digital.modes[*mode] = wanted;
                }
                if moved {
                    changed = true;
                    self.settle(state, Effect::Volts, false)?;
                }
            }
            if !changed {
                return Ok(());
            }
        }
        let digital = Rc::make_mut(&mut state.digital);
        for unit in units {
            digital.memory[unit] = 0;
            for k in &self.net.units[unit].inputs {
                digital.sense[*k] = 0;
            }
            for mode in &self.net.units[unit].outputs {
                digital.modes[*mode] = 0;
            }
        }
        self.settle(state, Effect::Volts, false)
    }
}

/// Weighted sum of the slopes of a state in the stages before this one.
#[inline]
fn earlier(slopes: &[Vec<f64>; STAGES], stage: usize, k: usize) -> f64 {
    let slopes = WEIGHTS[stage].iter().zip(slopes).take(stage);
    slopes.fold(0.0, |sum, (weight, slopes)| sum + weight * slopes[k])
}

/// Tries hard to solve after a direct attempt has failed: raises all supplies
/// gradually, then tries a larger leakage that shrinks to the usual one. Returns
/// the leakage of the solution.
fn solve_hard(
    solver: &mut Solver,
    net: &Network,
    digital: &Digital,
    stage: &Stage,
    x: &mut Vec<f64>,
    orders: &mut Orders,
    first: Failure,
) -> Result<f64, Failure> {
    let start = x.clone();
    if solver.is_curved() {
        x.fill(0.0);
        let (mut strength, mut rise) = (0.0f64, 0.1f64);
        while strength < 1.0 && rise > 1e-6 {
            let mut trial = x.clone();
            let weaker = Stage {
                strength: (strength + rise).min(1.0),
                ..*stage
            };
            let result = solver.solve(net, digital, &weaker, &mut trial, orders);
            if result.is_ok() {
                *x = trial;
                strength = weaker.strength;
                rise *= 2.0;
            } else {
                rise /= 4.0;
            }
        }
        if strength >= 1.0 {
            return Ok(stage.leak);
        }
    }
    x.clone_from(&start);
    let mut best = None;
    for leak in LEAKS {
        let leak = stage.leak.max(leak);
        let helped = Stage { leak, ..*stage };
        let mut trial = x.clone();
        if solver
            .solve(net, digital, &helped, &mut trial, orders)
            .is_err()
        {
            break;
        }
        *x = trial;
        best = Some(leak);
    }
    best.filter(|leak| *leak <= LARGEST_LEAK).ok_or(first)
}
