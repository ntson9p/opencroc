//! Finds the potentials and currents at one moment with Newton's method.

use crate::equations::{
    flows, write, write_leakage, Guess, NoMatrix, NoSizes, Places, Rows, Stage, Values,
};
use crate::network::{Digital, Kind, Network, Ties, LEAK};
use lab_num::sparse::{Lu, Order, Pattern};
use std::rc::Rc;

/// Most corrections, if there is no easier way to the solution.
pub const ROUNDS: usize = 60;
/// The same if there is one, such as a shorter step.
pub const FEW_ROUNDS: usize = 20;
/// Kirchhoff's current law must hold to this many amperes, or to this part of
/// the largest current. The specification allows twice as much.
const KIRCHHOFF: (f64, f64) = (5e-10, 5e-7);
/// Largest rounding error of an equation, as a part of the sum of its terms.
const NOISE: f64 = 16.0 * f64::EPSILON;
/// Larger guesses are wrong, and their squares could overflow.
const ABSURD: f64 = 1e60;
/// Usual solutions are final before this round.
const EXACT_AFTER: usize = 5;
/// A solution is final when the last correction was this small. Diodes respond
/// to millivolts even where the potential is very large.
const SMALL: (f64, f64) = (1e-6, 1e-10);
/// Stands for the correction before the first one.
const QUICK_START: f64 = 0.05;
/// With the factors of the matrix itself, the error after a correction is about
/// its square divided by this. About the thermal voltage of a diode, the
/// sharpest bend of all parts.
const BEND: f64 = 0.025;
/// A solution is also final when the remaining error should be this small. The
/// currents of a diode then have an error of a few ten-millionths.
pub const REST: f64 = 5e-9;
/// Old factors are used only if no conductance has changed by more than this.
const SIMILAR: f64 = 4.0;
/// Largest correction before a solution that is exact apart from rounding, as a
/// part of the largest value. Only wild guesses need larger ones.
const CLOSE: f64 = 0.1;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Failure {
    /// This equation contradicts or repeats others.
    Contradiction {
        row: usize,
    },
    NoAnswer,
}

pub struct Solver {
    /// Elements whose equations are straight lines, the resistors last, and all
    /// others.
    straight: Vec<usize>,
    curved: Vec<usize>,
    /// Position of the first resistor in `straight`.
    first_resistor: usize,
    /// Ends and conductance of every resistor. Its current is calculated from
    /// the difference of the potentials, taken from one node and given to the
    /// other. So the rounding errors cancel, and even a piece of the circuit that
    /// only leakage joins to the rest gets an exact potential.
    resistors: Vec<(u32, u32, f64)>,
    is_node: Vec<bool>,
    pattern: Pattern,
    slots: Vec<u32>,
    /// Number of slots that belong to leakage and straight elements.
    straight_slots: usize,
    /// One value per place; the first one belongs to 0 V and is not used.
    values: Vec<f64>,
    /// Values and constant terms of the straight elements at this moment.
    straight_values: Vec<f64>,
    constants: Vec<f64>,
    /// Counts how often `straight_values` changed.
    version: u64,
    /// Coefficients of leakage and straight elements without the resistors, with
    /// their rows and columns, and their slots.
    straight_terms: Vec<(u32, u32, f64)>,
    straight_places: Vec<u32>,
    /// Straight elements with constant terms.
    fixed: Vec<usize>,
    /// Whether curved elements write into this slot.
    often: Vec<bool>,
    /// Slots for the conductances of all nodes with curved elements.
    bends: Vec<u32>,
    nothing: Vec<f64>,
    /// For single moments and for steps.
    factors: [Factors; 2],
    /// Which of them were used last.
    last: usize,
    memory: Vec<f64>,
    errors: Vec<f64>,
    sizes: Vec<f64>,
    change: Vec<f64>,
    left: Vec<f64>,
}

/// The orders of elimination for single moments and for steps. A capacitor is
/// like an ideal supply in a moment, but like a resistor in a step.
pub type Orders = [Option<Rc<Order>>; 2];

/// The factors of the matrix that was solved last.
#[derive(Default)]
struct Factors {
    order: Rc<Order>,
    lu: Option<Lu>,
    /// The matrix; empty if the factors cannot be used.
    values: Vec<f64>,
    version: u64,
}

impl Solver {
    pub fn new(net: &Network, digital: &Digital) -> Self {
        let size = net.is_node.len();
        let mut errors = vec![0.0; size];
        let nothing = vec![0.0; size];
        let mut memory = vec![0.0; net.memories];
        let base = vec![1.0; net.states.len()];
        let stage = Stage {
            dt: 1.0,
            coil_dt: 1.0,
            base: &base,
            nanos: 0.0,
            frozen: false,
            follows: false,
            start: None,
            slopes: &base,
            rest: REST,
            rounds: ROUNDS,
            strength: 1.0,
            leak: LEAK,
            ties: &Ties::none(net),
            hold: (0.0, &[]),
        };
        let all = 0..net.elements.len();
        let (curved, mut straight): (Vec<usize>, Vec<usize>) =
            all.partition(|index| net.elements[*index].kind.is_curved());
        let is_resistor =
            |index: &usize| matches!(net.elements[*index].kind, Kind::Resistor { .. });
        straight.sort_by_key(is_resistor);
        let first_resistor = straight.partition_point(|index| !is_resistor(index));
        let mut rows = Rows {
            errors: &mut errors,
            sizes: NoSizes,
            x: &nothing,
            matrix: Places::default(),
        };
        let mut guess = Guess {
            memory: &mut memory,
            first: true,
            start: None,
            moved: false,
        };
        write_leakage(net, &stage, &nothing, &mut rows);
        let (others, resistors) = straight.split_at(first_resistor);
        write(
            net, others, digital, &stage, &nothing, &mut guess, &mut rows,
        );
        let term_slots = rows.matrix.0.len();
        write(
            net, resistors, digital, &stage, &nothing, &mut guess, &mut rows,
        );
        let straight_slots = rows.matrix.0.len();
        write(
            net, &curved, digital, &stage, &nothing, &mut guess, &mut rows,
        );
        let places = rows.matrix.0;
        let inside: Vec<(usize, usize)> = places
            .iter()
            .filter(|(row, column)| *row > 0 && *column > 0)
            .map(|(row, column)| (row - 1, column - 1))
            .collect();
        let (pattern, found) = Pattern::build(size - 1, &inside);
        let mut found = found.into_iter();
        let slots: Vec<u32> = places
            .iter()
            .map(|(row, column)| {
                if *row > 0 && *column > 0 {
                    found.next().map_or(0, |slot| slot as u32 + 1)
                } else {
                    0
                }
            })
            .collect();
        let length = pattern.places().len() + 1;
        let mut is_term = vec![false; length];
        for slot in &slots[..term_slots] {
            is_term[*slot as usize] = true;
        }
        let mut often = vec![false; length];
        for slot in &slots[straight_slots..] {
            often[*slot as usize] = true;
        }
        let bends = (1u32..)
            .zip(pattern.places())
            .filter(|(slot, (row, column))| {
                row == column && net.is_node[row + 1] && often[*slot as usize]
            })
            .map(|(slot, _)| slot)
            .collect();
        let mut straight_places = Vec::new();
        let mut straight_terms = Vec::new();
        for (slot, (row, column)) in (1u32..).zip(pattern.places()) {
            if !is_term[slot as usize] {
                continue;
            }
            straight_places.push(slot);
            straight_terms.push((*row as u32 + 1, *column as u32 + 1, 0.0));
        }
        let has_constants = |index: &usize| {
            !matches!(
                net.elements[*index].kind,
                Kind::Resistor { .. } | Kind::Contact { .. } | Kind::Ground { .. }
            )
        };
        Self {
            fixed: straight.iter().copied().filter(has_constants).collect(),
            straight,
            curved,
            first_resistor,
            resistors: Vec::new(),
            is_node: net.is_node.clone(),
            straight_slots,
            values: vec![0.0; length],
            straight_values: vec![0.0; length],
            constants: vec![0.0; size],
            version: 0,
            straight_terms,
            straight_places,
            often,
            bends,
            nothing,
            factors: Default::default(),
            last: 0,
            pattern,
            slots,
            memory,
            errors,
            sizes: vec![0.0; size],
            change: vec![0.0; size],
            left: vec![0.0; size],
        }
    }

    /// Writes the straight elements once for a whole solution.
    fn prepare(&mut self, net: &Network, digital: &Digital, stage: &Stage) {
        self.constants.fill(0.0);
        let mut guess = Guess {
            memory: &mut [],
            first: true,
            start: None,
            moved: false,
        };
        if stage.follows {
            #[cfg(debug_assertions)]
            assert_eq!(self.straight(net, digital, stage), self.straight_values);
            let mut rows = Rows {
                errors: &mut self.constants,
                sizes: NoSizes,
                x: &self.nothing,
                matrix: NoMatrix,
            };
            let x = &self.nothing;
            write(net, &self.fixed, digital, stage, x, &mut guess, &mut rows);
            return;
        }
        // The matrix goes to `values` first, to compare it with the old one.
        self.values.fill(0.0);
        let mut rows = Rows {
            errors: &mut self.constants,
            sizes: NoSizes,
            x: &self.nothing,
            matrix: Values {
                slots: self.slots.iter(),
                values: &mut self.values,
            },
        };
        let x = &self.nothing;
        let (others, resistors) = self.straight.split_at(self.first_resistor);
        write_leakage(net, stage, x, &mut rows);
        write(net, others, digital, stage, x, &mut guess, &mut rows);
        for (term, slot) in self.straight_terms.iter_mut().zip(&self.straight_places) {
            term.2 = rows.matrix.values[*slot as usize];
        }
        write(net, resistors, digital, stage, x, &mut guess, &mut rows);
        self.resistors.clear();
        self.resistors.extend(resistors.iter().filter_map(|index| {
            let element = &net.elements[*index];
            match element.kind {
                Kind::Resistor { conductance } if digital.broken[element.part] == 0 => {
                    let conductance = stage.ties.resistor(*index, conductance);
                    Some((element.at[0] as u32, element.at[1] as u32, conductance))
                }
                _ => None,
            }
        }));
        if !same_bits(&self.values, &self.straight_values) {
            std::mem::swap(&mut self.values, &mut self.straight_values);
            self.version += 1;
        }
    }

    /// The matrix of the straight elements.
    #[cfg(debug_assertions)]
    fn straight(&self, net: &Network, digital: &Digital, stage: &Stage) -> Vec<f64> {
        let mut values = vec![0.0; self.values.len()];
        let mut rows = Rows {
            errors: &mut self.nothing.clone(),
            sizes: NoSizes,
            x: &self.nothing,
            matrix: Values {
                slots: self.slots.iter(),
                values: &mut values,
            },
        };
        let mut guess = Guess {
            memory: &mut [],
            first: true,
            start: None,
            moved: false,
        };
        let x = &self.nothing;
        write_leakage(net, stage, x, &mut rows);
        write(
            net,
            &self.straight,
            digital,
            stage,
            x,
            &mut guess,
            &mut rows,
        );
        values
    }

    /// Writes all equations for the guess `x`, after `prepare`. Returns true if
    /// curved elements were examined somewhere else than at `x`.
    fn write(
        &mut self,
        net: &Network,
        digital: &Digital,
        stage: &Stage,
        x: &[f64],
        first: bool,
    ) -> bool {
        self.values.copy_from_slice(&self.straight_values);
        self.errors.copy_from_slice(&self.constants);
        for (row, column, factor) in &self.straight_terms {
            self.errors[*row as usize] += factor * x[*column as usize];
        }
        for (a, b, conductance) in &self.resistors {
            let amps = conductance * (x[*a as usize] - x[*b as usize]);
            self.errors[*a as usize] += amps;
            self.errors[*b as usize] -= amps;
        }
        let mut guess = Guess {
            memory: &mut self.memory,
            first,
            start: stage.start,
            moved: false,
        };
        let mut rows = Rows {
            errors: &mut self.errors,
            sizes: NoSizes,
            x,
            matrix: Values {
                slots: self.slots[self.straight_slots..].iter(),
                values: &mut self.values,
            },
        };
        write(net, &self.curved, digital, stage, x, &mut guess, &mut rows);
        guess.moved
    }

    fn choose(&mut self) -> Result<Rc<Order>, Failure> {
        Order::choose(&self.pattern, &self.values[1..])
            .map(Rc::new)
            .map_err(|wrong| Failure::Contradiction { row: wrong.row + 1 })
    }

    /// Prepares the matrix for solving. Keeps the old factors if nothing changed.
    fn factor(&mut self, order: &mut Option<Rc<Order>>) -> Result<(), Failure> {
        for attempt in 0..2 {
            let wanted = match order {
                Some(order) if attempt == 0 => Rc::clone(order),
                _ => self.choose()?,
            };
            let old = &mut self.factors[self.last];
            if old.lu.is_none() || !(Rc::ptr_eq(&old.order, &wanted) || old.order == wanted) {
                old.values.clear();
                let often = |slot: usize| self.often[slot + 1];
                old.lu = Lu::new(&self.pattern, &wanted, often);
            }
            old.order = Rc::clone(&wanted);
            *order = Some(wanted);
            let Some(lu) = &mut old.lu else {
                return Err(Failure::NoAnswer);
            };
            if same_bits(&old.values, &self.values) {
                return Ok(());
            }
            let result = if !old.values.is_empty() && old.version == self.version {
                lu.factor_again(&self.values[1..])
            } else {
                lu.factor(&self.values[1..])
            };
            if result.is_ok() {
                old.values.clone_from(&self.values);
                old.version = self.version;
                return Ok(());
            }
            // The old order does not suit these numbers.
            old.values.clear();
        }
        Err(Failure::NoAnswer)
    }

    /// Whether the conductance at every node is about the same as in the last
    /// factors. If a diode there has stopped to conduct since, corrections with
    /// these factors are far too small and look as if the solution were found.
    fn is_similar(&self) -> bool {
        let old = &self.factors[self.last].values;
        self.bends.iter().all(|slot| {
            let (now, before) = (
                self.values[*slot as usize],
                old.get(*slot as usize).copied().unwrap_or(0.0),
            );
            now < SIMILAR * before && before < SIMILAR * now
        })
    }

    /// Do all equations hold apart from rounding errors?
    fn is_exact(&mut self, net: &Network, digital: &Digital, stage: &Stage, x: &[f64]) -> bool {
        self.left.fill(0.0);
        self.sizes.fill(0.0);
        let mut guess = Guess {
            memory: &mut self.memory,
            first: false,
            start: None,
            moved: false,
        };
        let mut rows = Rows {
            errors: &mut self.left,
            sizes: self.sizes.as_mut_slice(),
            x,
            matrix: NoMatrix,
        };
        write_leakage(net, stage, x, &mut rows);
        for elements in [&self.straight, &self.curved] {
            write(net, elements, digital, stage, x, &mut guess, &mut rows);
        }
        let rows = self.left.iter().zip(&self.sizes).zip(&self.is_node);
        // Kirchhoff's current law, for the nodes.
        let largest = rows
            .clone()
            .filter(|(_, is_node)| **is_node)
            .fold(0.0f64, |most, ((_, size), _)| most.max(*size));
        rows.skip(1).all(|((error, size), is_node)| {
            error.abs() <= NOISE * if *is_node { largest } else { *size }
        })
    }

    pub fn is_curved(&self) -> bool {
        !self.curved.is_empty()
    }

    /// Improves `x` until all equations hold.
    pub fn solve(
        &mut self,
        net: &Network,
        digital: &Digital,
        stage: &Stage,
        x: &mut [f64],
        orders: &mut Orders,
    ) -> Result<(), Failure> {
        self.prepare(net, digital, stage);
        self.last = usize::from(!stage.frozen);
        let order = &mut orders[self.last];
        let curved = self.is_curved();
        let mut close = false;
        // Whether the last factors suit this moment too.
        let mut useful = stage.follows && curved;
        let mut is_new;
        let mut last = QUICK_START;
        for round in 0..stage.rounds {
            let moved = self.write(net, digital, stage, x, round == 0);
            if round == ROUNDS / 3 {
                // Perhaps rounding errors spoil the old order of elimination.
                *order = None;
            }
            // Large currents hide small ones, so that the potential of an almost
            // unconnected node can stay a little uncertain.
            if round > EXACT_AFTER && close && !moved && self.is_exact(net, digital, stage, x) {
                return Ok(());
            }
            is_new = !useful || round >= EXACT_AFTER || !self.is_similar();
            if is_new {
                if let Err(failure) = self.factor(order) {
                    // A wild guess can also lead to equations without an answer.
                    return Err(if round == 0 {
                        failure
                    } else {
                        Failure::NoAnswer
                    });
                }
            }
            for error in &mut self.errors {
                *error = -*error;
            }
            if let Some(lu) = &mut self.factors[self.last].lu {
                lu.solve(&self.errors[1..], &mut self.change[1..]);
            }
            let (mut largest, mut highest) = (0.0f64, 0.0f64);
            let mut sensible = true;
            for (x, change) in x[1..].iter_mut().zip(&self.change[1..]) {
                *x += change;
                let (change, size) = (change.abs(), x.abs());
                // Faster than `max`, which has to think of numbers that are none.
                largest = if change > largest { change } else { largest };
                highest = if size > highest { size } else { highest };
                // This is also false for a guess that is not a number.
                sensible &= size < ABSURD;
            }
            if !sensible {
                return Err(Failure::NoAnswer);
            }
            if !curved {
                return Ok(());
            }
            close = largest <= CLOSE * (1.0 + highest);
            // Old factors only make the way to the same solution longer: every
            // correction is about the same part of the one before.
            let shrinks = (largest / last).min(1.0);
            let rest = largest * if is_new { largest / BEND } else { shrinks };
            if !moved && (rest <= stage.rest || (is_new && is_small(&self.change, x))) {
                return Ok(());
            }
            let next = if is_new {
                largest / (BEND / 2.0)
            } else {
                shrinks
            };
            useful = !moved && rest * next * next <= stage.rest;
            last = largest;
        }
        Err(Failure::NoAnswer)
    }

    /// Prepares `response` for a guess instead of a solution.
    pub fn examine(
        &mut self,
        net: &Network,
        digital: &Digital,
        stage: &Stage,
        x: &[f64],
        orders: &mut Orders,
    ) -> Result<(), Failure> {
        self.prepare(net, digital, stage);
        self.last = usize::from(!stage.frozen);
        self.write(net, digital, stage, x, true);
        self.factor(&mut orders[self.last])
    }

    /// Changes if the equations at the last solved moment become unstable or
    /// stable. Almost no work, but it can also change without any reason.
    pub fn signs(&self) -> u64 {
        self.factors[self.last].lu.as_ref().map_or(0, Lu::signs)
    }

    /// How much the solution changes if some equations are disturbed, at the last
    /// solved moment. Disturbing the equation of a node by 1 means that 1 A flows
    /// into it from outside.
    pub fn response(&mut self, disturbances: &[(usize, f64)]) -> &[f64] {
        self.errors.fill(0.0);
        for (row, size) in disturbances {
            self.errors[*row] += size;
        }
        if let Some(lu) = &mut self.factors[self.last].lu {
            lu.solve(&self.errors[1..], &mut self.change[1..]);
        }
        &self.change
    }

    /// Guess for curved parts, left by the last solution.
    pub fn memory(&self) -> &[f64] {
        &self.memory
    }

    /// Calculates all currents.
    pub fn flows(
        &mut self,
        net: &Network,
        digital: &Digital,
        leakage: (f64, &Ties),
        x: &[f64],
        z: &[f64],
        out: &mut [f64],
    ) {
        let all = 0..net.elements.len();
        flows(net, all, digital, leakage, (x, z), out, &mut self.left);
    }

    /// Calculates only the currents of some elements.
    pub fn some_flows(
        &mut self,
        net: &Network,
        elements: &[usize],
        digital: &Digital,
        ties: &Ties,
        (x, z): (&[f64], &[f64]),
        out: &mut [f64],
    ) {
        let some = elements.iter().copied();
        flows(
            net,
            some,
            digital,
            (LEAK, ties),
            (x, z),
            out,
            &mut self.left,
        );
    }

    /// Checks Kirchhoff's current law for the currents calculated last.
    pub fn check(&self, leak: f64, x: &[f64], flows: &[f64]) -> Result<(), Failure> {
        let largest = flows
            .iter()
            .skip(1)
            .fold(0.0f64, |most, amps| most.max(amps.abs()));
        let allowed = KIRCHHOFF.0.max(KIRCHHOFF.1 * largest);
        // A larger leakage than usual must not take away more than that either.
        let extra = leak - LEAK;
        let nodes = x.iter().zip(&self.is_node).filter(|(_, is_node)| **is_node);
        let highest = nodes.fold(0.0f64, |most, (x, _)| most.max(x.abs()));
        if self.left.iter().all(|left| left.abs() <= allowed) && extra * highest <= allowed {
            Ok(())
        } else {
            Err(Failure::NoAnswer)
        }
    }
}

/// Whether a correction is so small that the solution `x` is final.
fn is_small(change: &[f64], x: &[f64]) -> bool {
    let mut both = change.iter().zip(x).skip(1);
    both.all(|(change, x)| change.abs() <= SMALL.0 + SMALL.1 * x.abs())
}

fn same_bits(a: &[f64], b: &[f64]) -> bool {
    a.len() == b.len() && a.iter().zip(b).all(|(a, b)| a.to_bits() == b.to_bits())
}
