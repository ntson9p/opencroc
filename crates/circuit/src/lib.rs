//! Electric circuits, electronics and logic (spec 04 and 04a).
//!
//! | File | Task |
//! |---|---|
//! | `load` | Scene → network; keeps the state after an edit |
//! | `parts`, `build` | What each part consists of |
//! | `network` | The circuit as nodes, elements and digital units |
//! | `physics`, `equations` | Formulas, and the system of equations |
//! | `solver` | One moment: Newton's method |
//! | `method`, `simulation` | Time: steps, events, logic |
//! | `tipping` | Circuits that switch over by themselves |
//! | `state` | Everything that changes, and how it is saved |
//! | `notices` | Hints such as "short circuit" |

mod build;
mod equations;
mod load;
mod method;
mod network;
mod notices;
mod parts;
mod physics;
mod simulation;
mod solver;
mod state;
mod tipping;

use lab_engine::{
    Engine, EngineError, ErrorCode, Explanation, Grade, Load, Nanos, Notice, QuantityId, SceneInput,
};
use network::{Level, Network, StateKind};
use simulation::{Simulation, Trouble};
use solver::Failure;
use state::State;

const SNAPSHOT_VERSION: u8 = 2;
/// A small value may be off by this part of the largest in the same circuit.
const ROUNDING: f64 = 1e-3;
/// Amperes. Currents only have to balance to this.
const BALANCE: f64 = 1e-9;
/// Times beyond this could not be written as exact numbers.
const LONGEST: u64 = 1 << 53;

pub struct CircuitEngine {
    scene: SceneInput,
    simulation: Simulation,
    /// Result of the last whole step that is not in the future.
    base: State,
    /// Result of the next step, if it has been calculated. Steps do not depend
    /// on how much time the caller asks for, so they may end in the future.
    ahead: Option<State>,
    /// How the circuit was just before a sudden change at the time of `base` or of
    /// `ahead`.
    arrivals: [Option<State>; 2],
    /// The circuit at `time`, if that lies between `base` and `ahead`.
    between: Option<State>,
    time: u64,
    /// Number of the first quantity of each part.
    firsts: Vec<usize>,
    /// Part of each quantity.
    owners: Vec<usize>,
    /// The engine before the last edits, because edits at the same moment act
    /// together. A snapshot does not contain it.
    before: Option<Box<Self>>,
}

enum Item<'a> {
    Quantity(&'a network::Quantity),
    Potential(network::Point),
    Current(network::Point),
}

impl Item<'_> {
    fn unit(&self) -> &'static str {
        match self {
            Self::Quantity(quantity) => quantity.unit,
            Self::Potential(_) => "V",
            Self::Current(_) => "A",
        }
    }
}

fn explain_trouble(net: &Network, trouble: Trouble) -> EngineError {
    let names = |parts: &[usize]| {
        let names: Vec<String> = parts
            .iter()
            .map(|part| format!("'{}'", net.parts[*part].id))
            .collect();
        names.join(", ")
    };
    match trouble {
        Trouble::Loop(parts) => {
            let error = EngineError::new(
                ErrorCode::CircuitConflict,
                format!(
                    "These parts form a loop without any resistance, so the current has no single value: {}.",
                    names(&parts)
                ),
            );
            match parts.last() {
                Some(part) => error.at(&net.parts[*part].id),
                None => error,
            }
        }
        Trouble::Failure(Failure::Contradiction { row }) => {
            let near = net.owner[row].or_else(|| {
                let mut parts = net.parts.iter();
                parts.position(|part| part.points.iter().any(|(_, point)| point.node == row))
            });
            let error = EngineError::new(
                ErrorCode::CircuitConflict,
                "Two parts demand different voltages or currents at the same place.",
            );
            match near {
                Some(part) => error.at(&net.parts[part].id),
                None => error,
            }
        }
        Trouble::Failure(Failure::NoAnswer) => EngineError::new(
            ErrorCode::CircuitUnsolved,
            "No solution for this circuit could be found.",
        ),
        Trouble::TooFast => EngineError::new(
            ErrorCode::CircuitTooFast,
            "This circuit changes faster than one nanosecond.",
        ),
    }
}

impl CircuitEngine {
    fn item(&self, id: QuantityId) -> Option<Item<'_>> {
        let part = *self.owners.get(id.0)?;
        let part_data = self.simulation.net.parts.get(part)?;
        let mut offset = id.0 - self.firsts[part];
        if let Some(quantity) = part_data.quantities.get(offset) {
            return Some(Item::Quantity(quantity));
        }
        offset -= part_data.quantities.len();
        let (_, point) = part_data.points.get(offset / 2)?;
        Some(if offset.is_multiple_of(2) {
            Item::Potential(*point)
        } else {
            Item::Current(*point)
        })
    }

    /// The circuit at `time`. Most often this is the end of a step, which needs no copy.
    fn shown(&self) -> &State {
        self.between.as_ref().unwrap_or(&self.base)
    }

    #[cfg(test)]
    fn shown_mut(&mut self) -> &mut State {
        self.between.get_or_insert_with(|| self.base.clone())
    }

    fn value(&self, item: &Item) -> f64 {
        Self::value_in(self.shown(), item)
    }

    fn value_in(state: &State, item: &Item) -> f64 {
        let view = state.view();
        match item {
            Item::Quantity(quantity) => (quantity.read)(&view),
            Item::Potential(point) => view.volts(*point),
            Item::Current(point) => view.amps(*point),
        }
    }

    fn trouble(&self, trouble: Trouble) -> EngineError {
        explain_trouble(&self.simulation.net, trouble)
    }

    /// Finds the state at `time`, which must not lie before `base`, or an earlier
    /// one if that needs more steps.
    fn catch_up(&mut self, time: u64, most: u32) -> Result<(), Trouble> {
        let mut steps = 0;
        loop {
            if self.base.time >= time {
                self.between = None;
                return Ok(());
            }
            if steps >= most && self.base.time > self.time {
                self.between = None;
                return Ok(());
            }
            let ahead = match self.ahead.take() {
                Some(ahead) => ahead,
                None => {
                    steps += 1;
                    let next = self.simulation.next(&self.base)?;
                    self.arrivals[1] = self.simulation.arrival.take();
                    next
                }
            };
            if ahead.time <= time {
                self.base = ahead;
                self.arrivals[0] = self.arrivals[1].take();
            } else {
                self.between = Some(self.simulation.between(&self.base, &ahead, time));
                self.ahead = Some(ahead);
                return Ok(());
            }
        }
    }

    /// Does nothing in this lab change with time?
    fn is_steady(&self) -> bool {
        let net = &self.simulation.net;
        let state = self.shown();
        net.waves.is_empty()
            && state
                .digital
                .planned
                .iter()
                .all(|time| *time == network::NEVER)
            && net.states.iter().enumerate().all(|(k, kind)| {
                matches!(kind, StateKind::Sum | StateKind::Overheating)
                    || state.rates[k].abs() <= 1e-3 * state.peaks[k].max(1e-6)
            })
    }

    /// Whether this reading is not only a trend. It is one if the energy does not
    /// balance, a battery is nearly empty, or a part of the same circuit broke,
    /// because the moment of breaking is an illustration.
    fn is_sure(&self, id: QuantityId) -> bool {
        self.shown().balance.holds() && !self.runs_down() && !self.has_broken_part(id)
    }

    fn has_broken_part(&self, id: QuantityId) -> bool {
        let broken = &self.shown().digital.broken;
        broken.iter().any(|rating| *rating > 0) && self.neighbours(id).any(|part| broken[part] > 0)
    }

    /// All parts of the circuit to which this reading belongs.
    fn neighbours(&self, id: QuantityId) -> impl Iterator<Item = usize> {
        let circuits = self.simulation.net.circuits();
        let part = self.owners[id.0];
        (0..circuits.len()).filter(move |other| circuits[*other] == circuits[part])
    }

    /// What `explain` promises about a reading, if anything.
    #[cfg(test)]
    fn expected_error(&self, id: QuantityId) -> Option<f64> {
        let item = self.item(id)?;
        let is_checked = match &item {
            Item::Quantity(quantity) => quantity.grade == Grade::Checked,
            _ => true,
        };
        if is_checked && self.is_sure(id) {
            self.tolerance(id, item.unit())
        } else {
            None
        }
    }

    /// Largest expected error of the reading with this number.
    fn tolerance(&self, id: QuantityId, unit: &str) -> Option<f64> {
        if unit.is_empty() {
            return None;
        }
        let value = self.item(id).map_or(0.0, |item| self.value(&item)).abs();
        // The same small part of everything that acts in this circuit.
        let parts = self.neighbours(id);
        let readings = parts.flat_map(|part| self.firsts[part]..self.firsts[part + 1]);
        let largest = readings
            .filter(|at| {
                // What a battery still holds does not act on anything else.
                self.item(QuantityId(*at)).is_some_and(|item| match item {
                    Item::Quantity(quantity) if quantity.name == "chargeLeft" => false,
                    _ => item.unit() == unit,
                })
            })
            .fold(value, |most, at| most.max(self.shown().reached[at]));
        let least = if unit == "A" { BALANCE } else { 0.0 };
        Some(if self.is_steady() {
            least + 1e-3 * (value + ROUNDING * largest)
        } else {
            least + 5e-3 * (value.max(self.shown().reached[id.0]) + ROUNDING * largest)
        })
    }
}

/// Changes if any byte changes (FNV-1a). Notices damage, not bad intentions.
fn check_sum(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0xcbf2_9ce4_8422_2325, |sum, byte| {
        (sum ^ u64::from(*byte)).wrapping_mul(0x0100_0000_01b3)
    })
}

impl Load for CircuitEngine {
    fn load(scene: &SceneInput) -> Result<Self, EngineError> {
        let mut simulation = Simulation::new(load::build(scene)?);
        let start = simulation.start();
        let state = start.map_err(|trouble| explain_trouble(&simulation.net, trouble))?;
        Ok(Self {
            scene: scene.clone(),
            firsts: load::first_readings(&simulation.net),
            owners: load::owners(&simulation.net),
            simulation,
            between: None,
            base: state,
            ahead: None,
            arrivals: [None, None],
            time: 0,
            before: None,
        })
    }
}

impl Engine for CircuitEngine {
    fn apply(&mut self, scene: &SceneInput) -> Result<(), EngineError> {
        if *scene == self.scene {
            return Ok(());
        }
        if self.time == 0 {
            *self = Self::load(scene)?;
            return Ok(());
        }
        let now = self.time;
        self.before.take_if(|before| before.time < now);
        if let Some(before) = self.before.take_if(|before| before.scene == *scene) {
            *self = *before;
            return Ok(());
        }
        let mut simulation = Simulation::new(load::build(scene)?);
        let mut state = simulation.blank();
        let from = self.before.as_deref().unwrap_or(self);
        let added = load::carry_over(
            &from.simulation.net,
            from.shown(),
            &simulation.net,
            &mut state,
        );
        simulation
            .resume(&mut state, added)
            .map_err(|trouble| explain_trouble(&simulation.net, trouble))?;
        let edited = Self {
            scene: scene.clone(),
            firsts: load::first_readings(&simulation.net),
            owners: load::owners(&simulation.net),
            simulation,
            between: None,
            base: state,
            ahead: None,
            arrivals: [None, None],
            time: self.time,
            before: None,
        };
        let mut last = std::mem::replace(self, edited);
        self.before = last.before.take().or_else(|| Some(Box::new(last)));
        Ok(())
    }

    fn advance(&mut self, by: Nanos) -> Result<(), EngineError> {
        self.advance_within(by, u32::MAX)
    }

    fn advance_within(&mut self, by: Nanos, steps: u32) -> Result<(), EngineError> {
        let time = self.time.checked_add(by.0).filter(|time| *time <= LONGEST);
        let time =
            time.ok_or_else(|| EngineError::new(ErrorCode::BadInput, "That is too much time."))?;
        let result = self.catch_up(time, steps);
        if result.is_err() {
            // Shows the last moment that could be calculated.
            self.between = None;
        }
        self.time = self.shown().time;
        result.map_err(|trouble| self.trouble(trouble))
    }

    fn time(&self) -> Nanos {
        Nanos(self.time)
    }

    fn is_step(&self) -> bool {
        self.base.time == self.time
    }

    fn find(&self, quantity: &str) -> Result<QuantityId, EngineError> {
        let found = quantity.rsplit_once('.').and_then(|(part, name)| {
            let parts = &self.simulation.net.parts;
            let index = parts.iter().position(|other| other.id == part)?;
            let part = &parts[index];
            let first = self.firsts[index];
            if let Some(at) = part.quantities.iter().position(|q| q.name == name) {
                return Some(first + at);
            }
            // "base:current" always means the connection point, even if the part has
            // a reading called "baseCurrent".
            if let Some((point, what)) = name.split_once(':') {
                let k = part.points.iter().position(|(other, _)| *other == point)?;
                let offset = ["potential", "current"]
                    .iter()
                    .position(|one| *one == what)?;
                return Some(first + part.quantities.len() + 2 * k + offset);
            }
            let point = |ending: &str| {
                let name = name.strip_suffix(ending)?;
                part.points.iter().position(|(other, _)| *other == name)
            };
            let points = first + part.quantities.len();
            point("Potential")
                .map(|k| points + 2 * k)
                .or_else(|| point("Current").map(|k| points + 2 * k + 1))
        });
        found.map(QuantityId).ok_or_else(|| {
            EngineError::new(
                ErrorCode::UnknownQuantity,
                format!("There is nothing called '{quantity}' to measure."),
            )
        })
    }

    fn has_jumped(&self) -> bool {
        self.arrivals[0].is_some() && self.is_step()
    }

    fn read_before(&self, quantity: QuantityId) -> Result<f64, EngineError> {
        match &self.arrivals[0] {
            Some(arrival) if self.is_step() => self.read_in(arrival, quantity),
            _ => self.read(quantity),
        }
    }

    fn period(&self) -> Option<f64> {
        self.simulation.net.rhythm()
    }

    fn read(&self, quantity: QuantityId) -> Result<f64, EngineError> {
        self.read_in(self.shown(), quantity)
    }

    fn snapshot(&self) -> Vec<u8> {
        let mut bytes = vec![SNAPSHOT_VERSION];
        bytes.extend(self.time.to_le_bytes());
        bytes.extend(self.base.save());
        bytes.extend(check_sum(&bytes).to_le_bytes());
        bytes
    }

    fn restore(&mut self, snapshot: &[u8]) -> Result<(), EngineError> {
        let bad = || {
            EngineError::new(
                ErrorCode::BadSnapshot,
                "This saved state does not belong to this lab.",
            )
        };
        let (whole, sum) = snapshot.split_last_chunk().ok_or_else(bad)?;
        if check_sum(whole) != u64::from_le_bytes(*sum) {
            return Err(bad());
        }
        let (version, body) = whole.split_first().ok_or_else(bad)?;
        let (time, body) = body.split_first_chunk().ok_or_else(bad)?;
        let time = u64::from_le_bytes(*time);
        let mut base = self.base.load(body).ok_or_else(bad)?;
        if *version != SNAPSHOT_VERSION
            || !base.fits(&self.simulation.net)
            || base.time > time
            || time > LONGEST
        {
            return Err(bad());
        }
        self.simulation.complete(&mut base).map_err(|_| bad())?;
        // A real snapshot lies less than one step behind.
        let mut arrival = None;
        let ahead = if base.time < time {
            let next = self.simulation.next(&base).map_err(|_| bad())?;
            if next.time <= time {
                return Err(bad());
            }
            arrival = self.simulation.arrival.take();
            Some(next)
        } else {
            None
        };
        let ends = ahead.as_ref();
        self.between = ends.map(|ahead| self.simulation.between(&base, ahead, time));
        self.base = base;
        self.ahead = ahead;
        self.arrivals = [None, arrival];
        self.time = time;
        self.before = None;
        Ok(())
    }

    fn explain(&self, quantity: &str) -> Result<Explanation, EngineError> {
        let id = self.find(quantity)?;
        let item = self.item(id).ok_or_else(|| {
            EngineError::new(ErrorCode::UnknownQuantity, "That part no longer exists.")
        })?;
        let (grade, method) = match &item {
            Item::Quantity(quantity) => (quantity.grade, quantity.method),
            _ => (Grade::Checked, build::KIRCHHOFF),
        };
        let unit = item.unit();
        let grade = if self.is_sure(id) {
            grade
        } else {
            Grade::TrendOnly
        };
        Ok(Explanation {
            grade,
            tolerance: match grade {
                Grade::Checked => self.tolerance(id, unit),
                Grade::TrendOnly => None,
            },
            unit,
            method,
            sources: vec![
                "docs/spec/04a-circuit-models.md",
                "tests/reference/circuits",
            ],
        })
    }

    fn notices(&self) -> Vec<Notice> {
        notices::all(&self.simulation.net, &self.shown().view())
    }
}

impl CircuitEngine {
    fn read_in(&self, state: &State, quantity: QuantityId) -> Result<f64, EngineError> {
        let item = self.item(quantity).ok_or_else(|| {
            EngineError::new(ErrorCode::UnknownQuantity, "That part no longer exists.")
        })?;
        let value = Self::value_in(state, &item);
        if value.is_finite() {
            // Turns −0 into 0.
            Ok(value + 0.0)
        } else {
            Err(EngineError::new(
                ErrorCode::NotModelled,
                "The engine could not work out this value.",
            ))
        }
    }

    /// A battery is so empty that its voltage falls. That is only a trend.
    fn runs_down(&self) -> bool {
        let net = &self.simulation.net;
        net.elements.iter().any(|element| {
            matches!(&element.kind, network::Kind::Source { charge: Some(charge), level: Level::Constant(_), .. }
                if charge.limited
                    && self.shown().z[charge.state] < equations::LOW_CHARGE * charge.capacity)
        })
    }
}

#[cfg(test)]
mod tests;
