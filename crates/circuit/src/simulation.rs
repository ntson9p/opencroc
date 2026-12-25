//! Moves a circuit through time: chooses steps, finds switching moments and
//! runs the digital parts.
//!
//! Between two sudden changes everything is smooth. A sudden change is handled
//! in `settle`: capacitors keep their voltage and coils their current, and the
//! rest of the circuit is solved again.

use crate::equations::{amplifies, rates, temperatures, Stage};
use crate::method::{CORRECTION, ERROR, GAMMA, GUESSES, STAGES, TIMES, TREND, WEIGHTS};
use crate::network::{
    amplifier, Action, Digital, Effect, Element, Kind, Network, StateKind, View, LARGEST_LEAK,
    LEAK, NEVER,
};
use crate::solver::{Failure, Orders, Solver, REST};
use crate::state::{Averaging, Balance, State};
use lab_num::cbrt;
use std::rc::Rc;

/// Steps per period of the fastest sine.
const STEPS_PER_PERIOD: f64 = 60.0;
/// Longest step in nanoseconds, if no supply asks for shorter ones.
const LONGEST_STEP: f64 = 1e7;
/// Allowed error of one step, as a part of the largest recent value.
const TOLERANCE: f64 = 2e-6;
/// A part whose load and heating stay below this does not break soon.
const WARM: f64 = 0.9;
/// Error in volts that a solution between the ends of a step may have.
const ROUGH: f64 = 1e-7;
/// The same for a solution whose currents did not balance.
const FINE: f64 = 1e-12;
/// Duration in seconds that stands for "at once".
const INSTANT: f64 = 1e-10;
/// So short that nothing at all changes. Too short for impulses.
const MOMENT: f64 = 1e-13;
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
const MOST_BALANCES: usize = 20;
/// The output voltage of an op-amp in an unstable balance is disturbed by this.
const DISTURBANCE: f64 = 1e-3;
/// Differences between two currents that do not count, in amperes and as a part
/// of the larger one.
const EQUAL: (f64, f64) = (1e-9, 1e-6);
/// How often something may change at one single moment.
const MOST_CHANGES: usize = 500;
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
    solver: Solver,
    /// Usually `TOLERANCE`. Tests compare with a finer calculation.
    pub tolerance: f64,
    /// Longest step in nanoseconds.
    longest: u64,
    /// Working memory for one step.
    slopes: [Vec<f64>; STAGES],
    base: Vec<f64>,
    /// Potentials, currents and states in each stage after the first.
    points: [(Vec<f64>, Vec<f64>); STAGES - 1],
    /// Lamps, and all other elements with something that needs time to change.
    lamps: Vec<usize>,
    movers: Vec<usize>,
    /// Elements of parts with an observer.
    watched: Vec<usize>,
    /// States of the movers.
    own: Vec<usize>,
    /// States of capacitors, coils and motors.
    stores: Vec<usize>,
    /// Estimated error and size of each state in the last step.
    judged: Vec<(f64, f64)>,
    /// States that only observe, and heat of parts that may break soon.
    seen: Vec<usize>,
    /// Inductance that belongs to each state, or 0.
    inductances: Vec<f64>,
    /// Currents in each stage after the first.
    flows: [Vec<f64>; STAGES - 1],
    found: Vec<f64>,
}

impl Simulation {
    pub fn new(net: Network) -> Self {
        let digital = net.start();
        let fastest = net.fastest_sine();
        let states = net.states.len();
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
            slopes: std::array::from_fn(|_| vec![0.0; states]),
            base: vec![0.0; states],
            points: std::array::from_fn(|_| (vec![0.0; net.is_node.len()], vec![0.0; states])),
            lamps: net.lamps(),
            movers: net.movers(),
            watched,
            own: (0..states).filter(|state| is_own[*state]).collect(),
            stores: net.stores(),
            judged: vec![(0.0, 1.0); states],
            seen,
            inductances: net.inductances(),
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
            next_step: self.longest,
            coarse: 0,
            trend: vec![0.0; x.len()],
            smooth: 0,
            x,
            z: net.initial_states.clone(),
            peaks: vec![0.0; net.states.len()],
            rates: vec![0.0; net.states.len()],
            flows: vec![0.0; net.flows],
            pins: Rc::new(net.pins(&digital)),
            digital: Rc::new(digital),
            orders: [None, None],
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
        self.settle(&mut state, Effect::Contacts, true)?;
        Ok(state)
    }

    /// Continues after an edit.
    pub fn resume(&mut self, state: &mut State) -> Result<(), Trouble> {
        self.plan_all(state);
        self.settle(state, Effect::Contacts, true)
    }

    /// Restores what follows from the saved values.
    pub fn complete(&mut self, state: &mut State) -> Result<(), Trouble> {
        state.pins = Rc::new(self.net.pins(&state.digital));
        self.finish(state)?;
        Ok(())
    }

    // ---- Continuous part ----

    /// Calculates flows and rates from `x` and `z`.
    fn finish(&mut self, state: &mut State) -> Result<(), Failure> {
        let net = &self.net;
        let digital = &state.digital;
        let leakage = (state.leak, state.pins.as_slice());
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
        for stage in 1..STAGES {
            self.solve_stage(from, &mut next, stage, nanos, false)?;
        }
        let error = self.judge(&mut next, h, false);
        if error > most {
            return Ok((None, error));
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
        for (trend, ((start, middle), end)) in next.trend.iter_mut().zip(points) {
            *trend = (TREND[0] * start + TREND[1] * middle + TREND[2] * end) / h;
        }
        next.smooth = 1;
        if error <= 1.0 {
            self.correct(&mut next, h);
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
        let (net, movers, digital) = (&self.net, &self.movers, &from.digital);
        let is_last = stage + 1 == STAGES;
        let (earlier, now) = self.slopes.split_at_mut(stage);
        let setup = Stage {
            dt,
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
            strength: 1.0,
            leak: next.leak,
            pins: &from.pins,
        };
        let solver = &mut self.solver;
        if nanos == 1 {
            next.leak = solve_hard(solver, net, digital, &setup, &mut next.x, &mut next.orders)?;
        } else {
            solver.solve(net, digital, &setup, &mut next.x, &mut next.orders)?;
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
        let leakage = (next.leak, from.pins.as_slice());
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
                    .some_flows(net, &self.watched, digital, x, z, flows);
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
        let (mut usual, mut shrink) = (0.0f64, 1.0);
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
            // A part that stays cool only needs a rough value.
            if decay.to_bits() != usual.to_bits() {
                (usual, shrink) = (decay, 1.0 / (1.0 + h / 2.0 * decay));
            }
            let z = (old + h / 2.0 * (from.rates[k] + decay * load)) * shrink;
            (next.z[k], next.rates[k]) = (z, decay * (load - z));
        }
        if warm.is_empty() {
            return;
        }
        for ((x, z), flows) in self.points.iter().zip(&mut self.flows).take(STAGES - 2) {
            let leakage = (next.leak, from.pins.as_slice());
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
            self.seen.push(k);
        }
    }

    /// Compares the estimated error of each state with its recent size, either
    /// for states that only observe or for all others.
    fn judge(&mut self, next: &mut State, h: f64, observers: bool) -> f64 {
        let states = if observers { &self.seen } else { &self.own };
        let mut largest = [0.0f64; StateKind::COUNT];
        for k in states {
            let peak = &mut next.peaks[*k];
            // Forgets old sizes within some seconds.
            *peak = (*peak * (1.0 - (h / 2.0).min(1.0))).max(next.z[*k].abs());
            let largest = &mut largest[self.net.states[*k] as usize];
            *largest = largest.max(*peak);
        }
        let mut worst = 0.0f64;
        for k in states {
            let kind = self.net.states[*k];
            let Some(floor) = kind.floor() else {
                continue;
            };
            let mut error = 0.0;
            for (weight, slopes) in ERROR.iter().zip(&self.slopes) {
                error += weight * slopes[*k];
            }
            let size = next.peaks[*k].max(0.01 * largest[kind as usize]).max(floor);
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
        let until = self.next_change(from);
        let wish = from.next_step.min(self.longest);
        let mut nanos = wish.min(until - from.time).max(1);
        // A step that ends early at a planned moment says nothing against the
        // length that was wished for.
        let usual = if nanos < wish { wish } else { 0 };
        let mut again = false;
        let mut failed = false;
        let (mut next, error) = loop {
            let most = if nanos == 1 { f64::INFINITY } else { 1.0 };
            match self.step(from, nanos, most) {
                Ok((Some(next), error)) => break (next, error),
                Ok((None, error)) => {
                    // The error does not shrink as usual if something bends
                    // sharply within the step.
                    let most = if again { 0.4 } else { 0.9 };
                    let part = (0.9 / cbrt(error)).clamp(0.1, most);
                    again = true;
                    nanos = ((nanos as f64 * part) as u64).max(1);
                }
                Err(failure) if nanos == 1 => return Err(failure.into()),
                Err(_) => {
                    (again, failed) = (true, true);
                    nanos = (nanos / 8).max(1);
                }
            }
        };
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
            next = self.locate(from, next, nanos)?;
            self.settle(&mut next, Effect::None, true)?;
        } else if next.time == until {
            self.settle(&mut next, Effect::None, true)?;
        }
        Ok(next)
    }

    /// The circuit at a moment that lies between two results of `next`.
    pub fn between(&mut self, from: &State, to: &State, time: u64) -> State {
        if let Ok((Some(state), _)) = self.step(from, time - from.time, f64::INFINITY) {
            return state;
        }
        // Very unlikely, because the longer step worked. A straight line is
        // still far more accurate than the promise.
        let part = (time - from.time) as f64 / (to.time - from.time) as f64;
        let mut state = from.clone();
        state.time = time;
        for (list, end) in [
            (&mut state.x, &to.x),
            (&mut state.z, &to.z),
            (&mut state.flows, &to.flows),
            (&mut state.rates, &to.rates),
        ] {
            for (value, end) in list.iter_mut().zip(end) {
                *value += part * (end - *value);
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

    /// Finds the first moment at which a detector fires.
    fn locate(&mut self, from: &State, far: State, nanos: u64) -> Result<State, Trouble> {
        let exact = 1 + nanos / 4096;
        let mut low = (0, self.margins(from));
        let mut high = (nanos, self.margins(&far), far);
        let mut same_side = 0i32;
        while high.0 - low.0 > exact {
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
            let (Some(state), _) = self.step(from, at, f64::INFINITY)? else {
                return Err(Failure::NoAnswer.into());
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
        mut effect: Effect,
        with_logic: bool,
    ) -> Result<(), Trouble> {
        let outputs = state.x.clone();
        let mut rescues = 3;
        let mut balances = 0;
        // Chips that get their supply at this moment.
        let mut started = Vec::new();
        for _ in 0..MOST_CHANGES {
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
                effect = self.leave_unstable(state, &outputs);
                if effect == Effect::None
                    && balances < MOST_BALANCES
                    && (self.disturb(state) || self.leave_balance(state, &outputs))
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
                    let mut worst = (0.0, 0);
                    for (number, rating) in self.net.parts[part].ratings.iter().enumerate() {
                        let load = (rating.load)(&view);
                        if load > worst.0 {
                            worst = (load, number);
                        }
                    }
                    let digital = Rc::make_mut(&mut state.digital);
                    digital.broken[part] = 1 + worst.1 as u32;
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

    /// An ideal op-amp between its rails must be stable: if its output rose a
    /// little, the circuit must push it back. Otherwise it goes to a rail.
    fn leave_unstable(&mut self, state: &mut State, before: &[f64]) -> Effect {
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
    fn disturb(&mut self, state: &mut State) -> bool {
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

    /// Transistors whose loop gain is above 1, at the last solved moment. The
    /// smallest disturbance would make them switch over.
    fn unstable(&mut self, state: &State) -> Vec<usize> {
        let mut found = Vec::new();
        for (k, element) in self.net.elements.iter().enumerate() {
            if state.digital.broken[element.part] > 0 {
                continue;
            }
            let Some(at) = amplifies(element, &state.x) else {
                continue;
            };
            let ([from, to], [plus, minus]) = (at.path, at.input);
            // The voltage at the input if 1 A more flows. With the loop gain g it
            // is 1 / (1 − g) times as large as without this transistor.
            let change = self.solver.response(&[(from, -1.0), (to, 1.0)]);
            if at.slope * (change[plus] - change[minus]) < -1.0 {
                found.push(k);
            }
        }
        found
    }

    /// Transistors that switch each other off, as in a flip-flop, can hold an
    /// exact balance that no real circuit could keep. One of them switches off:
    ///
    /// 1. the one with less current just before,
    /// 2. otherwise, as at the start, the one with more current in the balance:
    ///    it needs more only because the circuit pushes it off more,
    /// 3. otherwise the last one.
    ///
    /// Returns false if there is no such balance.
    fn leave_balance(&mut self, state: &mut State, before: &[f64]) -> bool {
        let mut waiting = self.unstable(state);
        let count = waiting.len();
        let starts = state.time == 0;
        while !waiting.is_empty() {
            let amps = |k: usize, x: &[f64]| {
                amplifies(&self.net.elements[k], x).map_or(0.0, |at| at.amps.abs())
            };
            let is_less = |a: f64, b: f64| b - a > EQUAL.0.max(EQUAL.1 * b);
            let is_sooner = |a: usize, b: usize| {
                let (a_before, b_before) = (amps(a, before), amps(b, before));
                if !starts && (is_less(a_before, b_before) || is_less(b_before, a_before)) {
                    a_before < b_before
                } else {
                    is_less(amps(b, &state.x), amps(a, &state.x))
                }
            };
            let mut first = 0;
            for k in 1..waiting.len() {
                if !is_sooner(waiting[first], waiting[k]) {
                    first = k;
                }
            }
            let part = self.net.elements[waiting.remove(first)].part;
            // The circuit is solved without this transistor, and from there with
            // it. It stays off if the others hold it off.
            let mut trial = state.clone();
            Rc::make_mut(&mut trial.digital).broken[part] = 1;
            if self.solve_held(&mut trial, MOMENT).is_err() {
                continue;
            }
            trial.digital = Rc::clone(&state.digital);
            if self.solve_held(&mut trial, MOMENT).is_ok() && self.unstable(&trial).len() < count {
                state.x = trial.x;
                return true;
            }
        }
        false
    }

    /// Solves the circuit at once: capacitors keep their voltage, coils their
    /// current. If they cannot, such as when two charged capacitors are joined,
    /// charge moves in an instant.
    fn solve_again(&mut self, state: &mut State, effect: Effect) -> Result<(), Trouble> {
        state.smooth = 0;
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
            state.pins = Rc::new(self.net.pins(&state.digital));
        }
        self.solve_held(state, INSTANT)?;
        let first = self.changes(state);
        if first
            .iter()
            .zip(self.sizes(state))
            .any(|(change, size)| change.abs() > IMPULSE * size)
        {
            let before = (state.z.clone(), state.x.clone());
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
            } else {
                state.x = before.1;
            }
        }
        if !self.net.states.is_empty() {
            // The detour through an instant is over. Only if the shortest one is
            // too short for the solver, its result stays.
            let before = (state.x.clone(), state.orders.clone());
            if self.solve_held(state, MOMENT).is_err() {
                (state.x, state.orders) = before;
            }
        }
        self.finish(state)?;
        Ok(())
    }

    /// Solves one moment, with the stored charges and currents as they are.
    fn solve_held(&mut self, state: &mut State, dt: f64) -> Result<(), Failure> {
        let stage = Stage {
            dt,
            base: &state.z,
            nanos: state.time as f64,
            frozen: true,
            follows: false,
            slopes: &state.rates,
            start: None,
            rest: REST,
            strength: 1.0,
            leak: LEAK,
            pins: &state.pins,
        };
        state.leak = solve_hard(
            &mut self.solver,
            &self.net,
            &state.digital,
            &stage,
            &mut state.x,
            &mut state.orders,
        )?;
        Ok(())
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

/// Solves even if a direct attempt fails: raises all supplies gradually, then
/// tries a larger leakage that shrinks to the usual one. Returns the leakage of
/// the solution.
fn solve_hard(
    solver: &mut Solver,
    net: &Network,
    digital: &Digital,
    stage: &Stage,
    x: &mut Vec<f64>,
    orders: &mut Orders,
) -> Result<f64, Failure> {
    let start = x.clone();
    let Err(first) = solver.solve(net, digital, stage, x, orders) else {
        return Ok(stage.leak);
    };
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
