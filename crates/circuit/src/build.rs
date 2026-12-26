//! Tools with which `parts` describes each part.

use crate::network::{
    Action, Detector, Effect, Element, Heating, Kind, Level, Memory, Network, Observer, Outputs,
    Part, Point, Quantity, Rating, Reading, Reference, StateKind, Unit, View, Wave, ALWAYS, HIDDEN,
    ZERO,
};
use lab_engine::{EngineError, ErrorCode, Grade, PartInput, SceneInput, Value};

pub const CONTACT_RESISTANCE: f64 = 1e-3;

/// Settings of a scene.
pub struct Settings {
    pub protect: bool,
    pub logic_volts: f64,
    pub wired: bool,
}

impl Settings {
    pub fn read(scene: &SceneInput) -> Result<Self, EngineError> {
        let wrong = |name: &str| {
            EngineError::new(
                ErrorCode::BadValue,
                format!("The setting '{name}' has an unsuitable value."),
            )
        };
        let flag = |name: &str| match scene.settings.get(name) {
            None => Ok(false),
            Some(Value::Flag(flag)) => Ok(*flag),
            Some(_) => Err(wrong(name)),
        };
        Ok(Self {
            protect: flag("protectParts")?,
            logic_volts: match scene.settings.get("logicVoltage") {
                None => 5.0,
                Some(Value::Number(volts)) if (1.0..=100.0).contains(volts) => *volts,
                Some(_) => return Err(wrong("logicVoltage")),
            },
            wired: flag("wiredLogicSupply")?,
        })
    }
}

/// Supply of a logic chip.
#[derive(Clone, Copy)]
pub enum ChipSupply {
    Automatic(f64),
    Wired {
        vcc: Point,
        gnd: Point,
        powered: usize,
    },
}

impl ChipSupply {
    /// Potential of the chip's 0 V, and the supply voltage above it.
    pub fn span(self, view: &View) -> (f64, f64) {
        match self {
            Self::Automatic(volts) => (0.0, volts),
            Self::Wired { vcc, gnd, .. } => (view.volts(gnd), view.between(vcc, gnd)),
        }
    }

    pub fn works(self, view: &View) -> bool {
        match self {
            Self::Automatic(_) => true,
            Self::Wired { powered, .. } => view.senses(powered),
        }
    }
}

/// Adds one part to a network.
pub struct Builder<'a> {
    pub net: &'a mut Network,
    pub input: &'a PartInput,
    pub settings: &'a Settings,
    pub index: usize,
    /// For each point: is it joined to another one?
    pub connected: &'a [bool],
}

impl Builder<'_> {
    // ---- Properties ----

    pub fn number(&self, name: &str, min: f64, max: f64) -> Result<f64, EngineError> {
        self.input.number(name, min, max)
    }

    pub fn flag(&self, name: &str) -> Result<bool, EngineError> {
        match self.input.props.get(name) {
            Some(Value::Flag(flag)) => Ok(*flag),
            other => Err(self.unsuitable(name, other.is_none())),
        }
    }

    pub fn choice(&self, name: &str, choices: &[&str]) -> Result<usize, EngineError> {
        let value = self.input.props.get(name);
        if let Some(Value::Text(text)) = value {
            if let Some(index) = choices.iter().position(|choice| choice == text) {
                return Ok(index);
            }
        }
        Err(self.unsuitable(name, value.is_none()))
    }

    fn unsuitable(&self, name: &str, missing: bool) -> EngineError {
        let id = &self.input.id;
        if missing {
            EngineError::new(
                ErrorCode::MissingProperty,
                format!("Part '{id}' has no value for '{name}'."),
            )
        } else {
            self.wrong(format!("'{name}' of part '{id}' has an unsuitable value."))
        }
        .at(id)
    }

    pub fn wrong(&self, message: impl Into<String>) -> EngineError {
        EngineError::new(ErrorCode::BadValue, message).at(&self.input.id)
    }

    // ---- Points and unknowns ----

    fn part(&mut self) -> &mut Part {
        &mut self.net.parts[self.index]
    }

    /// The points of this part in the order of its data file.
    pub fn points<const N: usize>(&self) -> [Point; N] {
        let points = &self.net.parts[self.index].points;
        std::array::from_fn(|k| points.get(k).map_or(Point::default(), |(_, point)| *point))
    }

    pub fn is_connected(&self, point: Point) -> bool {
        self.connected[point.flow]
    }

    fn unknown(&mut self, is_node: bool) -> usize {
        self.net.is_node.push(is_node);
        self.net.owner.push(Some(self.index));
        self.net.is_node.len() - 1
    }

    pub fn branch(&mut self) -> usize {
        self.unknown(false)
    }

    /// A node inside the part that the user cannot see.
    pub fn inner_node(&mut self) -> Point {
        Point {
            node: self.unknown(true),
            flow: HIDDEN,
        }
    }

    pub fn state(&mut self, kind: StateKind, start: f64) -> usize {
        self.net.states.push(kind);
        self.net.initial_states.push(start);
        self.net.states.len() - 1
    }

    pub fn mode(&mut self, start: bool, effect: Effect) -> usize {
        self.net.initial_modes.push(start.into());
        self.net.effects.push(effect);
        self.net.initial_modes.len() - 1
    }

    /// A mode that follows a property of the part.
    pub fn following(&mut self, start: bool, effect: Effect) -> usize {
        let mode = self.mode(start, effect);
        self.net.follows.push(mode);
        mode
    }

    pub fn memory(&mut self, count: usize) -> usize {
        self.net.memories += count;
        self.net.memories - count
    }

    // ---- Elements ----

    fn element<const N: usize>(&mut self, kind: Kind, points: [Point; N]) -> usize {
        let (mut at, mut flow) = ([ZERO; 4], [HIDDEN; 4]);
        for (k, point) in points.iter().enumerate() {
            at[k] = point.node;
            flow[k] = point.flow;
        }
        self.net.elements.push(Element {
            part: self.index,
            kind,
            at,
            flow,
        });
        self.net.elements.len() - 1
    }

    pub fn resistor(&mut self, a: Point, b: Point, ohms: f64) {
        let kind = Kind::Resistor {
            conductance: 1.0 / ohms,
        };
        self.element(kind, [a, b]);
    }

    pub fn contact(&mut self, a: Point, b: Point, resistance: f64, mode: usize) {
        let kind = Kind::Contact {
            current: self.unknown(false),
            resistance,
            mode,
        };
        self.element(kind, [a, b]);
    }

    /// A meter's current path.
    pub fn path(&mut self, a: Point, b: Point, resistance: f64) {
        self.contact(a, b, resistance, ALWAYS);
    }

    pub fn source(&mut self, plus: Point, minus: Point, resistance: f64, level: Level) {
        let kind = Kind::Source {
            current: self.unknown(false),
            resistance,
            level,
            charge: None,
        };
        self.element(kind, [plus, minus]);
    }

    /// A supply that can run down. Returns the state with the charge left.
    pub fn battery(
        &mut self,
        plus: Point,
        minus: Point,
        resistance: f64,
        volts: f64,
        capacity: f64,
        limited: bool,
    ) -> usize {
        let state = self.state(StateKind::Coulombs, capacity);
        let empty = self.mode(false, Effect::Volts);
        let current = self.unknown(false);
        self.detect(Action::Switch { mode: empty }, move |v| {
            if v.on(empty) || !limited {
                -1.0
            } else {
                1e-9 * capacity - v.z[state]
            }
        });
        let full = self.net.detectors.len();
        self.detect(Action::Flip, move |v| {
            if v.senses(full) {
                v.x[current] - NO_CURRENT
            } else if limited && v.x[current] < -NO_CURRENT {
                v.z[state] - capacity
            } else {
                -1.0
            }
        });
        let kind = Kind::Source {
            current,
            resistance,
            level: Level::Constant(volts),
            charge: Some(crate::network::Charge {
                state,
                capacity,
                empty,
                full,
                limited,
                memory: self.memory(1),
            }),
        };
        self.element(kind, [plus, minus]);
        state
    }

    pub fn wave(&mut self, wave: Wave) -> usize {
        self.net.waves.push(wave);
        self.net.waves.len() - 1
    }

    pub fn ground(&mut self, point: Point) {
        let current = self.unknown(false);
        let first = self
            .net
            .elements
            .iter()
            .find_map(|element| match element.kind {
                Kind::Ground { current, .. } if element.at[0] == point.node => Some(current),
                _ => None,
            });
        let kind = Kind::Ground {
            current,
            first: first.unwrap_or(0),
        };
        self.element(kind, [point]);
    }

    pub fn capacitor(&mut self, a: Point, b: Point, capacitance: f64, volts: f64) {
        let kind = Kind::Capacitor {
            current: self.unknown(false),
            state: self.state(StateKind::Volts, volts),
            capacitance,
        };
        self.element(kind, [a, b]);
    }

    /// Returns the unknown that holds the current.
    pub fn coil(&mut self, a: Point, b: Point, inductance: f64, ohms: f64, amps: f64) -> usize {
        let current = self.unknown(false);
        let kind = Kind::Coil {
            current,
            state: self.state(StateKind::Amps, amps),
            inductance,
            resistance: ohms,
        };
        self.net.initial_currents.push((current, amps));
        self.element(kind, [a, b]);
        current
    }

    pub fn windings(
        &mut self,
        ends: [Point; 4],
        inductance: f64,
        ratio: f64,
        coupling: f64,
        resistance: f64,
    ) {
        let kind = Kind::Windings {
            currents: [self.unknown(false), self.unknown(false)],
            states: [
                self.state(StateKind::Flux, 0.0),
                self.state(StateKind::Flux, 0.0),
            ],
            inductance,
            ratio,
            coupling,
            resistance,
        };
        self.element(kind, ends);
    }

    pub fn junction(
        &mut self,
        anode: Point,
        cathode: Point,
        saturation: f64,
        thermal: f64,
        zener: Option<f64>,
    ) {
        let kind = Kind::Junction {
            saturation,
            thermal,
            zener,
            memory: self.memory(2),
        };
        self.element(kind, [anode, cathode]);
    }

    pub fn bipolar(&mut self, collector: Point, base: Point, emitter: Point, sign: f64, gain: f64) {
        let kind = Kind::Bipolar {
            sign,
            gain,
            memory: self.memory(2),
        };
        self.element(kind, [collector, base, emitter]);
    }

    pub fn simple<const N: usize>(&mut self, kind: Kind, points: [Point; N]) -> usize {
        self.element(kind, points)
    }

    pub fn lamp(&mut self, a: Point, b: Point, filament: crate::physics::Filament) -> usize {
        let state = self.state(StateKind::Kelvin, crate::physics::Filament::START);
        let kind = Kind::Lamp {
            state,
            filament,
            memory: self.memory(2),
        };
        self.element(kind, [a, b]);
        state
    }

    /// Returns the unknown that holds the speed.
    #[allow(clippy::too_many_arguments)]
    pub fn motor(
        &mut self,
        plus: Point,
        minus: Point,
        resistance: f64,
        inductance: f64,
        constant: f64,
        inertia: f64,
        friction: f64,
        load: f64,
    ) -> usize {
        let speed = self.unknown(false);
        let kind = Kind::Motor {
            current: self.unknown(false),
            speed,
            states: [
                self.state(StateKind::Amps, 0.0),
                self.state(StateKind::Speed, 0.0),
            ],
            resistance,
            inductance,
            constant,
            inertia,
            friction,
            load,
        };
        self.element(kind, [plus, minus]);
        speed
    }

    pub fn ideal_amplifier(&mut self, points: [Point; 3], high: f64, low: f64) {
        let mode = self.mode(false, Effect::Volts);
        let kind = Kind::IdealAmplifier {
            current: self.unknown(false),
            mode,
            high,
            low,
        };
        let element = self.element(kind, points);
        let [plus, minus, out] = points;
        self.rails(
            element,
            mode,
            crate::network::amplifier::GAIN,
            [high, low],
            move |v| (v.between(plus, minus), v.volts(out)),
        );
    }

    #[allow(clippy::too_many_arguments)]
    pub fn amplifier(
        &mut self,
        points: [Point; 3],
        high: f64,
        low: f64,
        bandwidth: f64,
        gain: f64,
        slew: f64,
        output_ohms: f64,
    ) {
        let mode = self.mode(false, Effect::Volts);
        let output = self.unknown(false);
        let kind = Kind::Amplifier {
            output,
            state: self.state(StateKind::Volts, 0.0f64.clamp(low, high)),
            mode,
            memory: self.memory(1),
            bandwidth,
            gain,
            slew,
            high,
            low,
            conductance: 1.0 / output_ohms,
        };
        let element = self.element(kind, points);
        let [plus, minus, _] = points;
        self.rails(element, mode, gain, [high, low], move |v| {
            (v.between(plus, minus), v.x[output])
        });
    }

    /// Notices when an op-amp reaches a rail or leaves it.
    fn rails(
        &mut self,
        element: usize,
        mode: usize,
        gain: f64,
        [high, low]: [f64; 2],
        look: impl Fn(&View) -> (f64, f64) + 'static,
    ) {
        use crate::network::amplifier::{HIGH, LOW};
        let slack = 1e-9 * (high - low);
        self.detect(Action::Rail { element }, move |v| {
            let (input, output) = look(v);
            match v.digital.modes[mode] {
                HIGH => high / gain - input,
                LOW => input - low / gain,
                _ => (output - high).max(low - output) - slack,
            }
        });
    }

    pub fn regulator(&mut self, points: [Point; 3], volts: f64, dropout: f64, limit: f64) {
        let kind = Kind::Regulator {
            volts,
            dropout,
            limit,
            memory: self.memory(2),
        };
        self.element(kind, points);
    }

    // ---- Things to observe ----

    pub fn quantity(
        &mut self,
        name: &str,
        unit: &'static str,
        grade: Grade,
        method: &'static str,
        read: impl Fn(&View) -> f64 + 'static,
    ) {
        self.part().quantities.push(Quantity {
            name: name.to_owned(),
            unit,
            grade,
            method,
            read: Box::new(read),
        });
    }

    /// Checked quantity that follows from Kirchhoff's laws.
    pub fn checked(
        &mut self,
        name: &str,
        unit: &'static str,
        read: impl Fn(&View) -> f64 + 'static,
    ) {
        self.quantity(name, unit, Grade::Checked, KIRCHHOFF, read);
    }

    pub fn trend(
        &mut self,
        name: &str,
        unit: &'static str,
        method: &'static str,
        read: impl Fn(&View) -> f64 + 'static,
    ) {
        self.quantity(name, unit, Grade::TrendOnly, method, read);
    }

    pub fn all_points(&self) -> Vec<Point> {
        let points = &self.net.parts[self.index].points;
        points.iter().map(|(_, point)| *point).collect()
    }

    /// `voltage` from the first point to the second, `current` into the first,
    /// and `power` of the whole part. `sign` turns voltage and current round.
    pub fn standard(&mut self, a: Point, b: Point, sign: f64) {
        self.checked("voltage", "V", move |v| sign * v.between(a, b));
        self.checked("current", "A", move |v| sign * v.amps(a));
        self.taken_power();
    }

    pub fn taken_power(&mut self) {
        let points = self.all_points();
        self.checked("power", "W", move |v| v.power(&points));
    }

    /// The voltage between these points matters, although no current flows.
    pub fn senses(&mut self, point: Point, other: Point) {
        self.part().senses.push([point.node, other.node]);
    }

    /// The quantities of a supply, whose current flows out of `plus`.
    pub fn supply(&mut self, plus: Point, minus: Point, strength: Option<(f64, f64)>) {
        self.checked("voltage", "V", move |v| v.between(plus, minus));
        self.checked("current", "A", move |v| -v.amps(plus));
        let points = [plus, minus];
        self.checked("power", "W", move |v| -v.power(&points));
        self.energy(move |v| -v.power(&points));
        let reference = if minus.node == ZERO {
            Reference::Fixed
        } else {
            Reference::Floating {
                plus: plus.node,
                minus: minus.node,
            }
        };
        let part = self.part();
        part.supply = Some(reference);
        part.strength = strength;
    }

    /// `energy` as the sum of a power over time.
    pub fn energy(&mut self, power: impl Fn(&View) -> f64 + 'static) {
        let state = self.state(StateKind::Sum, 0.0);
        self.observe(state, 0.0, power);
        self.checked("energy", "J", move |v| v.z[state]);
    }

    pub fn observe(&mut self, state: usize, decay: f64, rate: impl Fn(&View) -> f64 + 'static) {
        let part = self.index;
        self.net.observers.push(Observer {
            part,
            state,
            rate: Box::new(rate),
            decay,
            counts_impulses: true,
        });
    }

    /// Mean of a value over each period. Returns a function that reads it.
    pub fn average(
        &mut self,
        value: impl Fn(&View) -> f64 + Clone + 'static,
    ) -> impl Fn(&View) -> f64 + 'static {
        let state = self.state(StateKind::Sum, 0.0);
        self.observe(state, 0.0, value.clone());
        self.net.averages.push(state);
        let average = self.net.averages.len() - 1;
        move |v: &View| v.mean(average, state, value(v))
    }

    pub fn root_mean_square(
        &mut self,
        name: &str,
        unit: &'static str,
        value: impl Fn(&View) -> f64 + Clone + 'static,
    ) {
        let mean = self.average(move |v| {
            let value = value(v);
            value * value
        });
        if let Some(square) = self.net.observers.last_mut() {
            square.counts_impulses = false;
        }
        self.checked(name, unit, move |v| mean(v).max(0.0).sqrt());
    }

    // ---- Breaking ----

    /// The part breaks if `load` stays above 1 for too long.
    pub fn rating(&mut self, limit: &'static str, load: impl Fn(&View) -> f64 + 'static) {
        self.part().ratings.push(Rating {
            limit,
            load: Box::new(load),
        });
    }

    pub fn power_rating(&mut self, limit: &'static str, largest: f64) {
        let points = self.all_points();
        self.rating(limit, move |v| v.power(&points).abs() / largest);
    }

    pub fn current_rating(&mut self, largest: f64) {
        let [first] = self.points();
        self.rating("maxCurrent", move |v| v.amps(first).abs() / largest);
    }

    /// Call this after all ratings are known.
    pub fn breaks(&mut self) {
        let protect = self.settings.protect;
        self.breaks_after(1.0, protect);
    }

    pub fn breaks_after(&mut self, seconds: f64, protected: bool) {
        let part = self.index;
        let state = self.state(StateKind::Overheating, 0.0);
        self.part().overheating = Some(state);
        self.net.heatings.push(Heating {
            part,
            state,
            seconds,
            decay: 1.0 / seconds,
            protected,
        });
        self.quantity(
            "broken",
            "",
            Grade::TrendOnly,
            "Breaks after overheating for a while; the time is an illustration",
            move |v| f64::from(v.digital.broken[part] > 0),
        );
        self.detect(Action::Break { part }, move |v| {
            if protected || v.digital.broken[part] > 0 {
                -1.0
            } else {
                v.z[state] - BREAKS
            }
        });
    }

    // ---- Logic ----

    pub fn detect(&mut self, action: Action, margin: impl Fn(&View) -> f64 + 'static) -> usize {
        self.net.detectors.push(Detector {
            margin: Box::new(margin),
            action,
        });
        self.net.detectors.len() - 1
    }

    /// Adds an input of the unit that will be added next. It is high once
    /// `value` exceeds `up(…)` and low once it falls below `down(…)`.
    pub fn sense(
        &mut self,
        value: impl Fn(&View) -> f64 + 'static,
        bounds: impl Fn(&View) -> (f64, f64) + 'static,
    ) -> usize {
        let unit = self.net.units.len();
        let own = self.net.detectors.len();
        self.detect(Action::Input { unit }, move |v| {
            let (down, up) = bounds(v);
            if v.senses(own) {
                down - value(v)
            } else {
                value(v) - up
            }
        })
    }

    pub fn unit(
        &mut self,
        inputs: Vec<usize>,
        outputs: Vec<usize>,
        delay: f64,
        settles: bool,
        remember: Option<Memory>,
        result: Outputs,
    ) -> usize {
        let unit = self.net.units.len();
        let supply = |detector: &Detector| detector.action == Action::Power { unit };
        let powered = self.net.detectors.iter().rposition(supply);
        let powered = powered.filter(|_| self.settings.wired);
        self.net.units.push(Unit {
            inputs,
            outputs,
            powered,
            delay: ((delay * 1e9 + 0.5) as u64).max(1),
            result,
            remember,
            settles,
            at_start: None,
        });
        unit
    }

    pub fn starts_with(&mut self, unit: usize, input: impl Fn(&View) -> f64 + 'static) {
        let start: Reading = Box::new(input);
        self.net.units[unit].at_start = Some(start);
    }
}

pub const KIRCHHOFF: &str = "Kirchhoff's laws with the equations of each part";
/// Current of a battery that counts as none.
const NO_CURRENT: f64 = 1e-9;
/// Slightly above 1, so that a part exactly at its limit lasts for ever.
pub const BREAKS: f64 = 1.0 + 1e-6;
