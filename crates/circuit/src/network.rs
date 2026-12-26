//! A circuit as the solver sees it: nodes, elements and digital units.
//! `parts` translates each part of a lab into these.

use crate::physics::{motor_load, Filament};
use lab_engine::Grade;
use lab_num::sin;
use std::collections::{BTreeMap, BTreeSet};
use std::f64::consts::TAU;

/// Index of 0 V in every list of unknowns.
pub const ZERO: usize = 0;
/// A flag that is always on. Used where nothing can switch an element off.
pub const ALWAYS: usize = 0;
/// No flow is recorded for points that the user cannot see.
pub const HIDDEN: usize = 0;
pub const NEVER: u64 = u64::MAX;
/// Conductance from every node to 0 V.
pub const LEAK: f64 = 1e-12;
/// Where hundreds of amperes flow, rounding errors hide the usual leakage of
/// parts that hardly touch the rest. Then the leakage may grow up to this.
pub const LARGEST_LEAK: f64 = 1e-9;
/// Conductance that holds a separate piece of circuit at 0 V. No current flows
/// through it, except what leaks away from other nodes.
const PIN: f64 = 1.0;
/// Less than this conductance, such as that of a voltmeter, only just joins two
/// pieces of circuit.
const FEEBLE: f64 = 1e-6;
/// The leakage of a piece that only hangs on such parts is smaller by this
/// factor. Otherwise it would cause a noticeable voltage across them.
const HANGING: f64 = 1e-6;

/// How separate pieces of circuit are held. Depends on the contacts.
pub struct Ties {
    /// Part of the usual leakage at each node, and further conductance to 0 V.
    nodes: Vec<(f64, f64)>,
    /// Resistors through which no current can flow, because nothing leads back.
    /// Their conductance does not matter, but a large one is easy to solve.
    idle: Vec<usize>,
}

impl Ties {
    pub fn none(net: &Network) -> Self {
        Self {
            nodes: vec![(1.0, 0.0); net.is_node.len()],
            idle: Vec::new(),
        }
    }

    pub fn to_zero(&self, node: usize, leak: f64) -> f64 {
        let (share, more) = self.nodes[node];
        // What a difficult solution needs in addition is needed everywhere.
        LEAK * share + (leak - LEAK) + more
    }

    /// Conductance of the resistor with this number.
    pub fn resistor(&self, index: usize, conductance: f64) -> f64 {
        if self.idle.contains(&index) {
            PIN
        } else {
            conductance
        }
    }
}

/// A connection point of a part.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Point {
    /// The unknown that holds its potential.
    pub node: usize,
    /// Where the current into the part at this point is kept.
    pub flow: usize,
}

/// Everything that can be observed at one moment.
pub struct View<'a> {
    /// Potentials and branch currents. The first one is 0 V.
    pub x: &'a [f64],
    /// Quantities that need time to change, such as temperatures.
    pub z: &'a [f64],
    pub flows: &'a [f64],
    pub digital: &'a Digital,
    pub means: Means<'a>,
}

#[derive(Clone, Copy)]
pub struct Means<'a> {
    pub finished: &'a [f64],
    pub any_finished: bool,
    /// Seconds since the running period began.
    pub elapsed: f64,
}

impl View<'_> {
    pub fn volts(&self, point: Point) -> f64 {
        self.x[point.node]
    }

    /// Current into the part.
    pub fn amps(&self, point: Point) -> f64 {
        self.flows[point.flow]
    }

    pub fn between(&self, a: Point, b: Point) -> f64 {
        self.x[a.node] - self.x[b.node]
    }

    pub fn power(&self, points: &[Point]) -> f64 {
        points.iter().map(|p| self.volts(*p) * self.amps(*p)).sum()
    }

    pub fn on(&self, mode: usize) -> bool {
        self.digital.modes[mode] == 1
    }

    pub fn senses(&self, sense: usize) -> bool {
        self.digital.sense[sense] == 1
    }

    /// Mean over the last finished period, or over the time so far.
    pub fn mean(&self, average: usize, state: usize, now: f64) -> f64 {
        if self.means.any_finished {
            self.means.finished[average]
        } else if self.means.elapsed > 0.0 {
            self.z[state] / self.means.elapsed
        } else {
            now
        }
    }
}

pub type Reading = Box<dyn Fn(&View) -> f64>;

/// Voltage of a supply.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Level {
    Constant(f64),
    Wave(usize),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Shape {
    Sine,
    Square,
    Triangle,
    /// High during the first part of each period, otherwise 0.
    Pulse,
}

#[derive(Clone, Debug)]
pub struct Wave {
    pub shape: Shape,
    pub frequency: f64,
    pub amplitude: f64,
    pub offset: f64,
    /// Fraction of the period at time 0.
    pub phase: f64,
    /// Sudden changes, as fractions of a period.
    pub breaks: [f64; 2],
    /// A logic output that follows this wave.
    pub drives: Option<usize>,
    /// A supply counts for the averaging period, a clock does not.
    pub supply: bool,
}

impl Wave {
    /// Periods passed since the phase was zero.
    pub fn turns(&self, phase: f64, nanos: f64) -> f64 {
        phase + self.frequency * (nanos / 1e9)
    }

    pub fn has_breaks(&self) -> bool {
        self.shape != Shape::Sine
    }

    fn break_position(&self, index: u64) -> f64 {
        (index / 2) as f64 + self.breaks[(index % 2) as usize]
    }

    /// The first break after `turns`.
    pub fn next_break(&self, turns: f64) -> u64 {
        let mut index = 2 * turns.max(0.0) as u64;
        while self.break_position(index) <= turns + 1e-9 {
            index += 1;
        }
        index
    }

    /// Time of a break in nanoseconds.
    pub fn break_time(&self, phase: f64, index: u64) -> u64 {
        ((self.break_position(index) - phase) / self.frequency * 1e9 + 0.5) as u64
    }

    /// `next` is the next break. It decides on which side of a jump we are.
    pub fn volts(&self, phase: f64, next: u64, nanos: f64) -> f64 {
        let turns = self.turns(phase, nanos);
        let x = turns - turns.floor();
        let first_part = next % 2 == 1;
        self.offset
            + self.amplitude
                * match self.shape {
                    Shape::Sine => sin(TAU * x),
                    Shape::Square if first_part => 1.0,
                    Shape::Square => -1.0,
                    Shape::Triangle if x < 0.25 => 4.0 * x,
                    Shape::Triangle if x < 0.75 => 2.0 - 4.0 * x,
                    Shape::Triangle => 4.0 * x - 4.0,
                    Shape::Pulse if first_part => 1.0,
                    Shape::Pulse => 0.0,
                }
    }

    pub fn largest(&self) -> f64 {
        self.offset.abs() + self.amplitude.abs()
    }
}

/// Where a logic output connects to when it is high or low.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Target {
    Fixed { high: f64, low: f64 },
    Wired,
}

/// `at` in `Element` lists the nodes in the order given here.
#[derive(Clone, Debug)]
pub enum Kind {
    Resistor {
        conductance: f64,
    },
    /// plus, minus. `current` flows out of plus.
    Source {
        current: usize,
        resistance: f64,
        level: Level,
        charge: Option<Charge>,
    },
    /// Conducts while the flag `mode` is on.
    Contact {
        current: usize,
        resistance: f64,
        mode: usize,
    },
    /// Several ground symbols at one node share the current equally.
    Ground {
        current: usize,
        first: usize,
    },
    Capacitor {
        current: usize,
        state: usize,
        capacitance: f64,
    },
    Coil {
        current: usize,
        state: usize,
        inductance: f64,
        resistance: f64,
    },
    /// Ends of the first winding, then of the second.
    Windings {
        currents: [usize; 2],
        /// Flux of the first winding; `n × (1 − k) × L₁ × (n i₂ − i₁)`.
        states: [usize; 2],
        inductance: f64,
        ratio: f64,
        coupling: f64,
        resistance: f64,
    },
    /// Anode, cathode.
    Junction {
        saturation: f64,
        thermal: f64,
        zener: Option<f64>,
        memory: usize,
    },
    /// Collector, base, emitter. `sign` is −1 for PNP.
    Bipolar {
        sign: f64,
        gain: f64,
        memory: usize,
    },
    /// Drain, gate, source. `sign` is −1 for P-channel.
    Mosfet {
        sign: f64,
        factor: f64,
        threshold: f64,
        memory: usize,
    },
    /// From the first point through the element to the second.
    FixedCurrent {
        amps: f64,
    },
    /// plus, minus.
    CurrentSource {
        current: usize,
        amps: f64,
        limit: f64,
    },
    Lamp {
        state: usize,
        filament: Filament,
        memory: usize,
    },
    Motor {
        current: usize,
        speed: usize,
        states: [usize; 2],
        resistance: f64,
        inductance: f64,
        constant: f64,
        inertia: f64,
        friction: f64,
        load: f64,
    },
    /// in+, in−, out. `mode` is one of `amplifier::*`.
    IdealAmplifier {
        current: usize,
        mode: usize,
        high: f64,
        low: f64,
    },
    /// in+, in−, out. `output` is the voltage behind the output resistance.
    Amplifier {
        output: usize,
        state: usize,
        mode: usize,
        memory: usize,
        bandwidth: f64,
        gain: f64,
        slew: f64,
        high: f64,
        low: f64,
        conductance: f64,
    },
    /// out, supply, 0 V of the chip.
    Drive {
        mode: usize,
        powered: usize,
        conductance: f64,
        target: Target,
    },
    /// in, gnd, out.
    Regulator {
        volts: f64,
        dropout: f64,
        limit: f64,
        memory: usize,
    },
}

/// A supply that runs down.
#[derive(Clone, Copy, Debug)]
pub struct Charge {
    pub state: usize,
    pub capacity: f64,
    /// Flag that goes on when nothing is left.
    pub empty: usize,
    /// Detector whose flag is on while a full battery is charged. The charge
    /// that it cannot store is lost.
    pub full: usize,
    pub limited: bool,
    pub memory: usize,
}

/// States of an op-amp's output.
pub mod amplifier {
    pub const FREE: u32 = 0;
    pub const HIGH: u32 = 1;
    pub const LOW: u32 = 2;
    /// Gain of the ideal op-amp.
    pub const GAIN: f64 = 1e6;
}

impl Kind {
    /// True if its equations are not straight lines, so that a solution needs
    /// several rounds.
    pub fn is_curved(&self) -> bool {
        match self {
            Self::Source { charge, .. } => charge.is_some_and(|charge| charge.limited),
            Self::Junction { .. }
            | Self::Bipolar { .. }
            | Self::Mosfet { .. }
            | Self::CurrentSource { .. }
            | Self::Lamp { .. }
            | Self::Motor { .. }
            | Self::Amplifier { .. }
            | Self::Regulator { .. } => true,
            _ => false,
        }
    }
}

#[derive(Clone, Debug)]
pub struct Element {
    pub part: usize,
    pub kind: Kind,
    pub at: [usize; 4],
    pub flow: [usize; 4],
}

/// Needed to judge how large an error is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StateKind {
    Volts,
    Amps,
    Flux,
    Speed,
    Kelvin,
    /// Heating of an overloaded part, 1 = breaks.
    Overheating,
    Coulombs,
    /// Follows from the others, so its error is not controlled.
    Sum,
}

impl StateKind {
    /// Sizes below this do not need to be exact. `None` if errors do not matter.
    pub fn floor(self) -> Option<f64> {
        match self {
            Self::Volts | Self::Speed => Some(1e-3),
            Self::Amps => Some(1e-6),
            Self::Flux => Some(1e-9),
            Self::Kelvin | Self::Coulombs => Some(1.0),
            // Allows an error of 0.0001 in the time until a part breaks.
            Self::Overheating => Some(50.0),
            Self::Sum => None,
        }
    }
}

/// `dz/dt = rate − decay × z`, calculated after each solution. The rate may only
/// use currents of its own part.
pub struct Observer {
    pub part: usize,
    pub state: usize,
    pub rate: Reading,
    pub decay: f64,
    /// Whether charge that moves at once counts. It has an energy, but the square
    /// of its current has no limit.
    pub counts_impulses: bool,
}

/// How a part heats up when it is overloaded: `dz/dt = decay × (load − z)`. It
/// breaks when `z` is above 1.
pub struct Heating {
    pub part: usize,
    pub state: usize,
    /// Time in which it heats up and cools down, and one divided by it.
    pub seconds: f64,
    pub decay: f64,
    /// Never breaks, but the user is told that it would have.
    pub protected: bool,
}

impl Heating {
    pub fn is_idle(&self, digital: &Digital) -> bool {
        digital.broken[self.part] > 0
    }
}

/// What to do when a detector fires.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Action {
    /// Flips the detector's own flag, then asks its unit.
    Input {
        unit: usize,
    },
    /// Flips the detector's own flag, which elements read directly.
    Flip,
    /// The same, for the supply of a chip. Without it the chip forgets.
    Power {
        unit: usize,
    },
    Break {
        part: usize,
    },
    /// Opens a contact at once.
    Trip {
        contact: usize,
        flag: usize,
    },
    /// Switches a mode on.
    Switch {
        mode: usize,
    },
    /// An op-amp reached a rail or left it.
    Rail {
        element: usize,
    },
}

/// Fires as soon as `margin` is positive. Detector k owns the flag `sense[k]`.
pub struct Detector {
    pub margin: Reading,
    pub action: Action,
}

/// Inputs and memory in, outputs out. Each bit is one line.
pub type Outputs = Box<dyn Fn(u32, u32) -> u32>;
/// Inputs before, inputs now, memory. Returns the new memory.
pub type Memory = Box<dyn Fn(u32, u32, u32) -> u32>;

pub struct Unit {
    /// Detectors, lowest bit first.
    pub inputs: Vec<usize>,
    /// Modes, lowest bit first.
    pub outputs: Vec<usize>,
    /// Flag that says whether the supply is enough, if it is wired by hand.
    pub powered: Option<usize>,
    pub delay: u64,
    pub result: Outputs,
    pub remember: Option<Memory>,
    /// Settles at time 0 without delay.
    pub settles: bool,
    /// Positive if the only input is high at time 0. Needed where the usual
    /// detector has no answer before the first change.
    pub at_start: Option<Reading>,
}

pub struct Rating {
    /// Name of the property with the limit.
    pub limit: &'static str,
    /// 1 at the limit.
    pub load: Reading,
}

pub struct Quantity {
    pub name: String,
    pub unit: &'static str,
    pub grade: Grade,
    pub method: &'static str,
    pub read: Reading,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reference {
    /// Defines 0 V, such as a ground or a rail.
    Fixed,
    /// Supplies energy between two points.
    Floating { plus: usize, minus: usize },
}

pub struct Part {
    pub id: String,
    pub kind: String,
    pub points: Vec<(&'static str, Point)>,
    pub ratings: Vec<Rating>,
    pub quantities: Vec<Quantity>,
    pub supply: Option<Reference>,
    /// Largest voltage and the resistance of a supply.
    pub strength: Option<(f64, f64)>,
    /// Pairs of points whose voltage is measured without a current.
    pub senses: Vec<[usize; 2]>,
    /// State that rises to 1 when the part is about to break.
    pub overheating: Option<usize>,
    /// First and last + 1 of everything this part owns.
    pub owns: Owns,
}

impl Part {
    /// The number of the rating that is exceeded most at this moment.
    pub fn worst(&self, view: &View) -> usize {
        let loads = self.ratings.iter().map(|rating| (rating.load)(view));
        let worst = loads.enumerate().fold((0.0, 0), |worst, (number, load)| {
            if load > worst.0 {
                (load, number)
            } else {
                worst
            }
        });
        worst.1
    }

    /// How many readings it has, see `Network::readings`.
    pub fn readings(&self) -> usize {
        self.quantities.len() + 2 * self.points.len()
    }
}

/// What a change of a mode means for the circuit.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Effect {
    /// Nothing but a picture changes.
    None,
    /// The circuit must be solved again.
    Volts,
    /// Pieces of circuit may join or separate.
    Contacts,
}

/// Counts of everything in a network, or the end of one part's share.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Counts {
    pub unknowns: usize,
    pub states: usize,
    pub modes: usize,
    pub detectors: usize,
    pub units: usize,
    pub waves: usize,
    pub averages: usize,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Owns {
    pub from: Counts,
    pub to: Counts,
}

/// Everything that changes suddenly.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Digital {
    pub modes: Vec<u32>,
    pub sense: Vec<u32>,
    pub memory: Vec<u32>,
    /// When a mode flips. `NEVER` if nothing is planned.
    pub planned: Vec<u64>,
    /// Next break of each wave.
    pub breaks: Vec<u64>,
    pub phases: Vec<f64>,
    /// 0, or 1 + the number of the rating that was exceeded.
    pub broken: Vec<u32>,
    /// The same for protected parts that would have broken, as long as they are hot.
    pub overloaded: Vec<u32>,
}

pub struct Network {
    pub parts: Vec<Part>,
    pub elements: Vec<Element>,
    /// True if an unknown is the potential of a node, false for a current.
    /// The first entry stands for 0 V.
    pub is_node: Vec<bool>,
    /// Part that owns an unknown, if any.
    pub owner: Vec<Option<usize>>,
    pub states: Vec<StateKind>,
    pub flows: usize,
    pub memories: usize,
    pub waves: Vec<Wave>,
    pub observers: Vec<Observer>,
    pub heatings: Vec<Heating>,
    /// States that are averaged over each period.
    pub averages: Vec<usize>,
    pub detectors: Vec<Detector>,
    pub units: Vec<Unit>,
    /// Values at the start.
    pub initial_states: Vec<f64>,
    pub initial_currents: Vec<(usize, f64)>,
    pub initial_modes: Vec<u32>,
    pub effects: Vec<Effect>,
    /// Modes that follow a property when a lab is edited.
    pub follows: Vec<usize>,
    /// Contact and "tripped" flag of each circuit breaker.
    pub breakers: Vec<(usize, usize)>,
}

impl Network {
    /// `nodes` is the number of nodes that the user can see.
    pub fn new(nodes: usize) -> Self {
        let mut is_node = vec![true; nodes + 1];
        is_node[ZERO] = false;
        Self {
            parts: Vec::new(),
            elements: Vec::new(),
            owner: vec![None; is_node.len()],
            is_node,
            states: Vec::new(),
            flows: HIDDEN + 1,
            memories: 0,
            waves: Vec::new(),
            observers: Vec::new(),
            heatings: Vec::new(),
            averages: Vec::new(),
            // The first detector and mode belong to `ALWAYS`.
            detectors: vec![Detector {
                margin: Box::new(|_| -1.0),
                action: Action::Flip,
            }],
            units: Vec::new(),
            initial_states: Vec::new(),
            initial_currents: Vec::new(),
            initial_modes: vec![1],
            effects: vec![Effect::None],
            follows: Vec::new(),
            breakers: Vec::new(),
        }
    }

    pub fn counts(&self) -> Counts {
        Counts {
            unknowns: self.is_node.len(),
            states: self.states.len(),
            modes: self.initial_modes.len(),
            detectors: self.detectors.len(),
            units: self.units.len(),
            waves: self.waves.len(),
            averages: self.averages.len(),
        }
    }

    /// Inductance that belongs to each state; 0 for states of other things.
    pub fn inductances(&self) -> Vec<f64> {
        let mut list = vec![0.0; self.states.len()];
        for element in &self.elements {
            match &element.kind {
                Kind::Coil {
                    state, inductance, ..
                } => list[*state] = *inductance,
                Kind::Motor {
                    states: [current, _],
                    inductance,
                    ..
                } => list[*current] = *inductance,
                Kind::Windings {
                    states: [flux, leakage],
                    inductance,
                    coupling,
                    ..
                } => {
                    list[*flux] = *inductance;
                    list[*leakage] = (1.0 - coupling) * inductance;
                }
                _ => {}
            }
        }
        list
    }

    /// States that belong to the same magnetic field: one of each coil and two of
    /// each transformer.
    pub fn fields(&self) -> Vec<Vec<usize>> {
        let states = self.elements.iter().map(|element| match &element.kind {
            Kind::Coil { state, .. } => vec![*state],
            Kind::Motor { states, .. } => vec![states[0]],
            Kind::Windings { states, .. } => states.to_vec(),
            _ => Vec::new(),
        });
        states.filter(|states| !states.is_empty()).collect()
    }

    /// Length of the averaging period in nanoseconds: one period of the slowest
    /// supply, or 0.1 s.
    pub fn period(&self) -> f64 {
        let supplies = self.waves.iter().filter(|wave| wave.supply);
        let slowest = supplies.map(|wave| wave.frequency).fold(f64::NAN, f64::min);
        if slowest.is_nan() {
            1e8
        } else {
            1e9 / slowest
        }
    }

    /// Nanoseconds after which the slowest supply or clock repeats.
    pub fn rhythm(&self) -> Option<f64> {
        let slowest = self.waves.iter().map(|wave| wave.frequency);
        let slowest = slowest
            .filter(|frequency| *frequency > 0.0)
            .reduce(f64::min)?;
        Some(1e9 / slowest)
    }

    /// Frequency of the fastest sine, or 0.
    pub fn fastest_sine(&self) -> f64 {
        let sines = self.waves.iter().filter(|wave| wave.shape == Shape::Sine);
        sines.map(|wave| wave.frequency).fold(0.0, f64::max)
    }

    /// For each wave, how many nanoseconds it goes on without a corner or a jump: before
    /// the breaks with even and with odd numbers. Endless if nothing in this circuit can
    /// bend during this time.
    pub fn sides(&self) -> impl Iterator<Item = [f64; 2]> + '_ {
        let stores = !self.stores().is_empty();
        self.waves.iter().map(move |wave| {
            let bends = wave.has_breaks() && (stores || wave.shape == Shape::Triangle);
            let first = wave.breaks[1] - wave.breaks[0];
            [1.0 - first, first].map(|part| {
                if bends {
                    part / wave.frequency * 1e9
                } else {
                    f64::INFINITY
                }
            })
        })
    }

    pub fn start(&self) -> Digital {
        let waves = &self.waves;
        Digital {
            modes: self.initial_modes.clone(),
            sense: self.initial_sense(),
            memory: vec![0; self.units.len()],
            planned: vec![NEVER; self.initial_modes.len()],
            breaks: waves.iter().map(|w| w.next_break(w.phase)).collect(),
            phases: waves.iter().map(|w| w.phase).collect(),
            broken: vec![0; self.parts.len()],
            overloaded: vec![0; self.parts.len()],
        }
    }

    fn initial_sense(&self) -> Vec<u32> {
        let mut sense = vec![0; self.detectors.len()];
        if let Some(always) = sense.first_mut() {
            *always = 1;
        }
        sense
    }
}

/// Sets of nodes that belong together.
pub struct Groups(Vec<usize>);

impl Groups {
    pub fn new(count: usize) -> Self {
        Self((0..count).collect())
    }

    pub fn find(&mut self, mut item: usize) -> usize {
        while self.0[item] != item {
            self.0[item] = self.0[self.0[item]];
            item = self.0[item];
        }
        item
    }

    /// Returns false if both were together already.
    pub fn join(&mut self, a: usize, b: usize) -> bool {
        let (a, b) = (self.find(a), self.find(b));
        // The smallest member names the group.
        self.0[a.max(b)] = a.min(b);
        a != b
    }
}

impl Network {
    /// Pairs of nodes between which an element lets a current flow.
    pub fn ways(&self, element: &Element, digital: &Digital) -> Vec<(usize, usize)> {
        let [a, b, c, d] = element.at;
        if digital.broken[element.part] > 0 {
            return Vec::new();
        }
        match &element.kind {
            Kind::Contact { mode, .. } if digital.modes[*mode] == 0 => vec![],
            Kind::Resistor { .. }
            | Kind::Source { .. }
            | Kind::Contact { .. }
            | Kind::Ground { .. }
            | Kind::Capacitor { .. }
            | Kind::Coil { .. }
            | Kind::Junction { .. }
            | Kind::FixedCurrent { .. }
            | Kind::CurrentSource { .. }
            | Kind::Lamp { .. }
            | Kind::Motor { .. } => vec![(a, b)],
            Kind::Windings { .. } => vec![(a, b), (c, d)],
            Kind::Bipolar { .. } | Kind::Regulator { .. } => vec![(a, b), (b, c)],
            Kind::Mosfet { .. } => vec![(a, c)],
            Kind::IdealAmplifier { .. } | Kind::Amplifier { .. } => vec![(c, ZERO)],
            Kind::Drive { target, .. } => match target {
                Target::Fixed { .. } => vec![(a, ZERO)],
                Target::Wired => vec![(a, b), (a, c)],
            },
        }
    }

    /// Whether an element hardly conducts at all.
    pub fn is_feeble(element: &Element) -> bool {
        matches!(element.kind, Kind::Resistor { conductance } if conductance < FEEBLE)
    }

    /// Nodes that can exchange current through the elements that are `asked` for.
    pub fn groups(&self, digital: &Digital, asked: impl Fn(&Element) -> bool) -> Groups {
        let mut groups = Groups::new(self.is_node.len());
        for element in self.elements.iter().filter(|element| asked(element)) {
            for (one, other) in self.ways(element, digital) {
                groups.join(one, other);
            }
        }
        groups
    }

    /// A number for each part. Parts with different numbers cannot influence each
    /// other, whatever is switched: they share nothing but 0 V.
    pub fn circuits(&self) -> Vec<usize> {
        let mut groups = Groups::new(self.is_node.len());
        let first = |part: &Part| part.points.first().map_or(ZERO, |(_, point)| point.node);
        for part in &self.parts {
            for (_, point) in &part.points {
                groups.join(first(part), point.node);
            }
        }
        let parts = self.parts.iter();
        parts.map(|part| groups.find(first(part))).collect()
    }

    /// Numbers the states so that those of the same kind in the same circuit get
    /// the same number. Returns also how many numbers there are.
    pub fn peers(&self) -> (Vec<usize>, usize) {
        let mut numbers: BTreeMap<(usize, usize), usize> = BTreeMap::new();
        // The states are in the order of the parts.
        let mut peers = Vec::new();
        for (part, circuit) in self.parts.iter().zip(self.circuits()) {
            for kind in &self.states[part.owns.from.states..part.owns.to.states] {
                let next = numbers.len();
                peers.push(*numbers.entry((circuit, *kind as usize)).or_insert(next));
            }
        }
        (peers, numbers.len())
    }

    /// Everything that can be read, in a fixed order: the quantities of each part,
    /// then the potential and current at each of its points.
    pub fn readings(&self, view: &View, mut each: impl FnMut(f64)) {
        for part in &self.parts {
            for quantity in &part.quantities {
                each((quantity.read)(view));
            }
            for (_, point) in &part.points {
                each(view.volts(*point));
                each(view.amps(*point));
            }
        }
    }

    /// Holds one node of each separate piece of circuit at 0 V: the minus point of
    /// its first supply, otherwise its first point.
    pub fn ties(&self, digital: &Digital) -> Ties {
        let mut groups = self.groups(digital, |_| true);
        let mut firm = self.groups(digital, |element| !Self::is_feeble(element));
        let feeble = (0..self.elements.len()).filter(|k| Self::is_feeble(&self.elements[*k]));
        let feeble: Vec<usize> = feeble.collect();
        // Without an idle resistor, its ends belong to different pieces.
        let is_idle = |k: &usize| {
            let mut others = self.groups(digital, |element| {
                !std::ptr::eq(element, &raw const self.elements[*k])
            });
            let [a, b, ..] = self.elements[*k].at;
            others.find(a) != others.find(b)
        };
        let idle: Vec<usize> = feeble.into_iter().filter(is_idle).collect();
        for k in &idle {
            let [a, b, ..] = self.elements[*k].at;
            firm.join(a, b);
        }
        // The node of each piece that defines its zero.
        let mut zeros: Vec<Option<usize>> = vec![None; self.is_node.len()];
        zeros[groups.find(ZERO)] = Some(ZERO);
        let supplies = self.parts.iter().filter_map(|part| match part.supply {
            Some(Reference::Floating { minus, .. }) => Some(minus),
            _ => None,
        });
        let nodes = (0..self.is_node.len()).filter(|node| self.is_node[*node]);
        for node in supplies.chain(nodes) {
            zeros[groups.find(node)].get_or_insert(node);
        }
        let nodes = zeros.iter().enumerate().map(|(node, _)| {
            let zero = zeros[groups.find(node)].unwrap_or(node);
            let hangs = firm.find(node) != firm.find(zero);
            (
                if hangs { HANGING } else { 1.0 },
                if node == zero { PIN } else { 0.0 },
            )
        });
        Ties {
            nodes: nodes.collect(),
            idle,
        }
    }

    /// Finds a loop of supplies, meters and grounds without any resistance.
    /// Returns the parts in it.
    pub fn conflict(&self, digital: &Digital) -> Option<Vec<usize>> {
        let mut links: Vec<(usize, usize, usize)> = Vec::new();
        for element in &self.elements {
            let ends = match &element.kind {
                Kind::Source { resistance, .. } if *resistance <= 0.0 => {
                    (element.at[0], element.at[1])
                }
                Kind::Contact {
                    resistance, mode, ..
                } if *resistance <= 0.0 && digital.modes[*mode] == 1 => {
                    (element.at[0], element.at[1])
                }
                Kind::Ground { first: 0, .. } => (element.at[0], ZERO),
                Kind::IdealAmplifier { .. } => (element.at[2], ZERO),
                _ => continue,
            };
            if digital.broken[element.part] == 0 {
                links.push((ends.0, ends.1, element.part));
            }
        }
        let mut groups = Groups::new(self.is_node.len());
        for (at, (a, b, part)) in links.iter().enumerate() {
            if !groups.join(*a, *b) {
                return Some(loop_through(&links[..at], *a, *b, *part));
            }
        }
        None
    }
}

/// The parts on the way from `a` to `b`, and the one that closes the loop.
fn loop_through(links: &[(usize, usize, usize)], a: usize, b: usize, closing: usize) -> Vec<usize> {
    let mut paths: Vec<(usize, Vec<usize>)> = vec![(a, Vec::new())];
    let mut next = 0;
    while next < paths.len() {
        let (node, path) = paths[next].clone();
        if node == b {
            let mut parts = path;
            parts.push(closing);
            return parts;
        }
        for (p, q, part) in links {
            let other = match (*p == node, *q == node) {
                (true, _) => *q,
                (_, true) => *p,
                _ => continue,
            };
            if !paths.iter().any(|(seen, _)| *seen == other) {
                let mut longer = path.clone();
                longer.push(*part);
                paths.push((other, longer));
            }
        }
        next += 1;
    }
    vec![closing]
}

impl Network {
    /// The largest load of a part, where 1 is the limit.
    pub fn load(&self, part: usize, view: &View) -> f64 {
        let ratings = self.parts[part].ratings.iter();
        ratings.fold(0.0, |most, rating| most.max((rating.load)(view)))
    }

    /// Transistors with the same input, and those with the same output. They act
    /// together, such as both MOSFETs of an inverter.
    pub fn amplifiers(&self) -> BTreeSet<Vec<usize>> {
        let mut groups: BTreeMap<(bool, usize), Vec<usize>> = BTreeMap::new();
        for (k, element) in self.elements.iter().enumerate() {
            if let Kind::Bipolar { .. } | Kind::Mosfet { .. } = element.kind {
                let [output, input, ..] = element.at;
                for side in [(false, input), (true, output)] {
                    groups.entry(side).or_default().push(k);
                }
            }
        }
        groups.into_values().collect()
    }

    /// Lamps, whose temperature is part of every solution.
    pub fn lamps(&self) -> Vec<usize> {
        let is_lamp = |index: &usize| matches!(self.elements[*index].kind, Kind::Lamp { .. });
        (0..self.elements.len()).filter(is_lamp).collect()
    }

    /// States of all elements that store energy, apart from lamps.
    pub fn stores(&self) -> Vec<usize> {
        let states = |element: &Element| match element.kind {
            Kind::Capacitor { state, .. } | Kind::Coil { state, .. } => vec![state],
            Kind::Windings { states, .. } | Kind::Motor { states, .. } => states.to_vec(),
            _ => Vec::new(),
        };
        self.elements.iter().flat_map(states).collect()
    }

    /// Other elements with something that needs time to change.
    pub fn movers(&self) -> Vec<usize> {
        let moves = |index: &usize| {
            matches!(
                self.elements[*index].kind,
                Kind::Source {
                    charge: Some(_),
                    ..
                } | Kind::Capacitor { .. }
                    | Kind::Coil { .. }
                    | Kind::Windings { .. }
                    | Kind::Motor { .. }
                    | Kind::Amplifier { .. }
            )
        };
        (0..self.elements.len()).filter(moves).collect()
    }

    fn whole_elements<'a>(
        &'a self,
        movers: &'a [usize],
        digital: &'a Digital,
    ) -> impl Iterator<Item = &'a Element> {
        let elements = movers.iter().map(|index| &self.elements[*index]);
        elements.filter(|element| digital.broken[element.part] == 0)
    }

    /// Energy stored in coils, capacitors and moving parts.
    pub fn stored(&self, movers: &[usize], digital: &Digital, x: &[f64]) -> f64 {
        let mut sum = 0.0;
        for element in self.whole_elements(movers, digital) {
            let [a, b, ..] = element.at;
            sum += match &element.kind {
                Kind::Capacitor { capacitance, .. } => {
                    let v = x[a] - x[b];
                    capacitance * v * v
                }
                Kind::Coil {
                    current,
                    inductance,
                    ..
                } => inductance * x[*current] * x[*current],
                Kind::Windings {
                    currents: [i, j],
                    inductance,
                    ratio,
                    coupling,
                    ..
                } => {
                    let (i, j) = (x[*i], ratio * x[*j]);
                    inductance * (i * i + j * j + 2.0 * coupling * i * j)
                }
                Kind::Motor {
                    current,
                    speed,
                    inductance,
                    inertia,
                    ..
                } => inductance * x[*current] * x[*current] + inertia * x[*speed] * x[*speed],
                _ => 0.0,
            };
        }
        sum / 2.0
    }

    /// Power that flows into these stores.
    pub fn storing(&self, movers: &[usize], digital: &Digital, x: &[f64]) -> f64 {
        let mut sum = 0.0;
        for element in self.whole_elements(movers, digital) {
            let [a, b, c, d] = element.at;
            let v = x[a] - x[b];
            sum += match &element.kind {
                Kind::Capacitor { current, .. } => v * x[*current],
                Kind::Coil {
                    current,
                    resistance,
                    ..
                } => (v - resistance * x[*current]) * x[*current],
                Kind::Windings {
                    currents: [i, j],
                    ratio,
                    resistance,
                    ..
                } => {
                    let (i, j) = (x[*i], x[*j]);
                    let second = ratio * ratio * resistance;
                    (v - resistance * i) * i + (x[c] - x[d] - second * j) * j
                }
                Kind::Motor {
                    current,
                    speed,
                    resistance,
                    friction,
                    load,
                    ..
                } => {
                    let (i, w) = (x[*current], x[*speed]);
                    (v - resistance * i) * i - (friction * w + motor_load(*load, w).0) * w
                }
                _ => 0.0,
            };
        }
        sum
    }

    /// Half the sum of the power of all parts, whether taken or delivered.
    pub fn busy(&self, view: &View) -> f64 {
        let points = |part: &Part| -> f64 {
            let powers = part
                .points
                .iter()
                .map(|(_, p)| view.volts(*p) * view.amps(*p));
            powers.sum()
        };
        self.parts
            .iter()
            .map(|part| points(part).abs())
            .sum::<f64>()
            / 2.0
    }
}
