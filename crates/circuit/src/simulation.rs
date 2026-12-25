//! Moves a circuit through time: chooses steps, finds switching moments and
//! runs the digital parts.
//!
//! Between two sudden changes everything is smooth. A sudden change is handled
//! in `settle`: capacitors keep their voltage and coils their current, and the
//! rest of the circuit is solved again.

use crate::equations::{rates, temperatures, Stage};
use crate::method::{ERROR, GAMMA, STAGES, TIMES, WEIGHTS};
use crate::network::{
    amplifier, Action, Digital, Effect, Kind, Network, StateKind, View, LARGEST_LEAK, LEAK, NEVER,
};
use crate::solver::{Failure, Solver};
use crate::state::{Averaging, Balance, State};
use lab_num::cbrt;
use std::rc::Rc;

/// Steps per period of the fastest sine.
const STEPS_PER_PERIOD: f64 = 60.0;
/// Longest step in nanoseconds, if no supply asks for shorter ones.
const LONGEST_STEP: f64 = 1e7;
/// Allowed error of one step, as a part of the largest recent value.
const TOLERANCE: f64 = 2e-6;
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
    /// Longest step in nanoseconds.
    longest: u64,
    /// Working memory for one step.
    slopes: [Vec<f64>; STAGES],
    base: Vec<f64>,
    /// Inductance that belongs to each state, or 0.
    inductances: Vec<f64>,
    found: Vec<(usize, f64, f64)>,
}

impl Simulation {
    pub fn new(net: Network) -> Self {
        let digital = net.start();
        let fastest = net.fastest_sine();
        let states = net.states.len();
        Self {
            solver: Solver::new(&net, &digital),
            longest: if fastest > 0.0 {
                LONGEST_STEP.min(1e9 / fastest / STEPS_PER_PERIOD) as u64
            } else {
                LONGEST_STEP as u64
            },
            slopes: std::array::from_fn(|_| vec![0.0; states]),
            base: vec![0.0; states],
            inductances: net.inductances(),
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
            x,
            z: net.initial_states.clone(),
            peaks: vec![0.0; net.states.len()],
            rates: vec![0.0; net.states.len()],
            flows: vec![0.0; net.flows],
            pins: Rc::new(net.pins(&digital)),
            digital: Rc::new(digital),
            order: None,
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
        self.solver.flows(
            net,
            digital,
            (state.leak, &state.pins),
            &state.x,
            &state.z,
            &mut state.flows,
        )?;
        let slopes = &mut state.rates;
        rates(net, digital, &state.x, &mut state.z, |_, at, rate| {
            slopes[at] = rate;
        });
        observe(net, &state.view(), |at, rate, decay| {
            self.found.push((at, rate, decay));
        });
        for (at, rate, decay) in self.found.drain(..) {
            state.rates[at] = rate - decay * state.z[at];
        }
        Ok(())
    }

    /// One step of the time method. Also returns the estimated error, where 1
    /// is the largest that is allowed.
    fn step(&mut self, from: &State, nanos: u64) -> Result<(State, f64), Failure> {
        let h = nanos as f64 / 1e9;
        let dt = h * GAMMA;
        let mut next = from.clone();
        next.time = from.time + nanos;
        self.slopes[0].clone_from(&from.rates);
        let mut stored = [0.0; STAGES];
        stored[0] = self.net.storing(&from.digital, &from.x);
        let mut middle: Vec<f64> = Vec::new();
        for stage in 1..STAGES {
            for (k, base) in self.base.iter_mut().enumerate() {
                let mut sum = 0.0;
                for (weight, slopes) in WEIGHTS[stage].iter().zip(&self.slopes).take(stage) {
                    sum += weight * slopes[k];
                }
                *base = from.z[k] + h * sum;
            }
            // A straight line through the solutions so far is a good guess.
            if stage == 2 {
                middle.clone_from(&next.x);
            }
            if stage > 1 {
                let ahead = if stage == 2 {
                    TIMES[2] / TIMES[1]
                } else {
                    1.0 / TIMES[1]
                };
                for ((x, start), middle) in next.x.iter_mut().zip(&from.x).zip(&middle) {
                    *x = start + ahead * (middle - start);
                }
            }
            let setup = Stage {
                dt,
                base: &self.base,
                nanos: from.time as f64 + TIMES[stage] * nanos as f64,
                frozen: false,
                strength: 1.0,
                leak: next.leak,
                pins: &from.pins,
            };
            let net = &self.net;
            let digital = &from.digital;
            let solver = &mut self.solver;
            if nanos == 1 {
                next.leak = solve_hard(solver, net, digital, &setup, &mut next.x, &mut next.order)?;
            } else {
                solver.solve(net, digital, &setup, &mut next.x, &mut next.order)?;
            }
            temperatures(
                net,
                digital,
                &setup,
                &next.x,
                self.solver.memory(),
                &mut next.z,
            );
            let (slopes, base) = (&mut self.slopes[stage], &self.base);
            rates(net, digital, &next.x, &mut next.z, |z, at, rate| {
                slopes[at] = rate;
                if net.states[at] != StateKind::Kelvin {
                    z[at] = base[at] + dt * rate;
                }
            });
            self.solver.flows(
                net,
                digital,
                (next.leak, &from.pins),
                &next.x,
                &next.z,
                &mut next.flows,
            )?;
            observe(net, &next.view(), |at, rate, decay| {
                self.found.push((at, rate, decay));
            });
            for (at, rate, decay) in self.found.drain(..) {
                next.z[at] = (base[at] + dt * rate) / (1.0 + dt * decay);
                slopes[at] = rate - decay * next.z[at];
            }
            stored[stage] = net.storing(digital, &next.x);
        }
        next.rates.clone_from(&self.slopes[STAGES - 1]);
        let error = self.judge(&mut next, h);
        let mut arrived = GAMMA * stored[3];
        for (weight, power) in WEIGHTS[3].iter().zip(stored) {
            arrived += weight * power;
        }
        let digital = &from.digital;
        let before = self.net.stored(digital, &from.x);
        let gained = self.net.stored(digital, &next.x) - before;
        next.balance.missing += h * arrived - gained;
        next.balance.moved += h * self.net.busy(&next.view());
        next.balance.stored = next.balance.stored.max(before);
        Ok((next, error))
    }

    /// Compares the estimated error of each state with its recent size.
    fn judge(&self, next: &mut State, h: f64) -> f64 {
        let mut largest = [0.0f64; StateKind::COUNT];
        for ((peak, z), kind) in next.peaks.iter_mut().zip(&next.z).zip(&self.net.states) {
            // Forgets old sizes within some seconds.
            *peak = (*peak * (1.0 - (h / 2.0).min(1.0))).max(z.abs());
            let largest = &mut largest[*kind as usize];
            *largest = largest.max(*peak);
        }
        let mut worst = 0.0f64;
        for (k, kind) in self.net.states.iter().enumerate() {
            let Some(floor) = kind.floor() else {
                continue;
            };
            let mut error = 0.0;
            for (weight, slopes) in ERROR.iter().zip(&self.slopes) {
                error += weight * slopes[k];
            }
            let size = next.peaks[k].max(0.01 * largest[*kind as usize]).max(floor);
            worst = worst.max((h * error).abs() / (TOLERANCE * size));
        }
        worst
    }

    /// Moves to the next moment that the time method or an event chooses.
    pub fn next(&mut self, from: &State) -> Result<State, Trouble> {
        let until = self.next_change(from);
        let mut nanos = from
            .next_step
            .min(self.longest)
            .min(until - from.time)
            .max(1);
        let mut failed = false;
        let (mut next, error) = loop {
            match self.step(from, nanos) {
                Ok((next, error)) if error <= 1.0 || nanos == 1 => break (next, error),
                Ok((_, error)) => {
                    let part = (0.9 / cbrt(error)).max(0.1);
                    nanos = ((nanos as f64 * part) as u64).max(1);
                }
                Err(failure) if nanos == 1 => return Err(failure.into()),
                Err(_) => {
                    failed = true;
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
        let part = (0.9 / cbrt(error.max(1e-3))).min(5.0);
        let wanted = (nanos as f64 * part) as u64;
        next.next_step = if part >= 1.3 {
            wanted.max(from.next_step)
        } else if part >= 1.0 {
            nanos.max(from.next_step)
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
        if let Ok((state, _)) = self.step(from, time - from.time) {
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
            let (state, _) = self.step(from, at)?;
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
                effect = self.fire(state, &analogue, &margins);
            } else if !inputs.is_empty() && with_logic {
                self.read_inputs(state, &inputs);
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
                Action::Input { .. } => {}
            }
        }
        if let Some((_, element)) = rail {
            self.change_rail(state, element);
        }
        effect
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
            let Kind::IdealAmplifier { current, mode, .. } = element.kind else {
                continue;
            };
            let output = element.at[2];
            if state.digital.modes[mode] == amplifier::FREE
                && self.solver.response(current, output) <= 0.0
            {
                // The solution is a tipping point. The output moves away from it,
                // starting where it was before.
                let rises = before[output] > state.x[output];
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

    /// Solves the circuit at once: capacitors keep their voltage, coils their
    /// current. If they cannot, such as when two charged capacitors are joined,
    /// charge moves in an instant.
    fn solve_again(&mut self, state: &mut State, effect: Effect) -> Result<(), Trouble> {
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
            let before = (state.x.clone(), state.order.clone());
            if self.solve_held(state, MOMENT).is_err() {
                (state.x, state.order) = before;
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
            &mut state.order,
        )?;
        Ok(())
    }

    /// How much each state changes within the next instant.
    fn changes(&self, state: &mut State) -> Vec<f64> {
        let net = &self.net;
        let mut changes = vec![0.0; net.states.len()];
        rates(
            net,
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
    fn read_inputs(&self, state: &mut State, fired: &[(usize, usize)]) {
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
            if let Some(remember) = &self.net.units[unit].remember {
                digital.memory[unit] = remember(before, now, digital.memory[unit]);
            }
            self.plan(digital, state.time, unit);
        }
    }

    /// Plans changes of a unit's outputs. An output that changes its mind
    /// before the delay has passed does not move.
    fn plan(&self, digital: &mut Digital, time: u64, unit: usize) {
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

/// Everything that is calculated after each solution, as state, rate and decay:
/// `dz/dt = rate − decay × z`.
fn observe(net: &Network, view: &View, mut found: impl FnMut(usize, f64, f64)) {
    for observer in &net.observers {
        found(observer.state, (observer.rate)(view), observer.decay);
    }
    for (part, state, seconds, protected) in &net.overheats {
        if *protected || view.digital.broken[*part] > 0 {
            found(*state, 0.0, 0.0);
        } else {
            let ratings = net.parts[*part].ratings.iter();
            let load = ratings.fold(0.0f64, |most, rating| most.max((rating.load)(view)));
            found(*state, load / seconds, 1.0 / seconds);
        }
    }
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
    order: &mut Option<Rc<lab_num::sparse::Order>>,
) -> Result<f64, Failure> {
    let start = x.clone();
    let Err(first) = solver.solve(net, digital, stage, x, order) else {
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
            let result = solver.solve(net, digital, &weaker, &mut trial, order);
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
            .solve(net, digital, &helped, &mut trial, order)
            .is_err()
        {
            break;
        }
        *x = trial;
        best = Some(leak);
    }
    best.filter(|leak| *leak <= LARGEST_LEAK).ok_or(first)
}
