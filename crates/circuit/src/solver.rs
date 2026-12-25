//! Finds the potentials and currents at one moment with Newton's method.

use crate::equations::{flows, write, Guess, Places, Rows, Stage, Values};
use crate::network::{Digital, Network, LEAK};
use lab_num::sparse::{Lu, Order, Pattern};
use std::rc::Rc;

const ROUNDS: usize = 60;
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
    curved: bool,
    is_node: Vec<bool>,
    pattern: Pattern,
    slots: Vec<u32>,
    /// One value per place; the first one belongs to 0 V and is not used.
    values: Vec<f64>,
    factored: Vec<f64>,
    lu: Option<(Rc<Order>, Lu)>,
    memory: Vec<f64>,
    errors: Vec<f64>,
    sizes: Vec<f64>,
    change: Vec<f64>,
    left: Vec<f64>,
}

impl Solver {
    pub fn new(net: &Network, digital: &Digital) -> Self {
        let size = net.is_node.len();
        let mut errors = vec![0.0; size];
        let mut sizes = vec![0.0; size];
        let nothing = vec![0.0; size];
        let mut memory = vec![0.0; net.memories];
        let base = vec![1.0; net.states.len()];
        let stage = Stage {
            dt: 1.0,
            base: &base,
            nanos: 0.0,
            frozen: false,
            strength: 1.0,
            leak: LEAK,
            pins: &vec![0.0; size],
        };
        let mut rows = Rows {
            errors: &mut errors,
            sizes: &mut sizes,
            x: &nothing,
            matrix: Places::default(),
        };
        write(
            net,
            digital,
            &stage,
            &nothing,
            &mut Guess {
                memory: &mut memory,
                first: true,
                moved: false,
            },
            &mut rows,
        );
        let places = rows.matrix.0;
        let inside: Vec<(usize, usize)> = places
            .iter()
            .filter(|(row, column)| *row > 0 && *column > 0)
            .map(|(row, column)| (row - 1, column - 1))
            .collect();
        let (pattern, found) = Pattern::build(size - 1, &inside);
        let mut found = found.into_iter();
        let slots = places
            .iter()
            .map(|(row, column)| {
                if *row > 0 && *column > 0 {
                    found.next().map_or(0, |slot| slot as u32 + 1)
                } else {
                    0
                }
            })
            .collect();
        Self {
            curved: net.is_curved(),
            is_node: net.is_node.clone(),
            values: vec![0.0; pattern.places().len() + 1],
            factored: Vec::new(),
            pattern,
            slots,
            lu: None,
            memory,
            errors,
            sizes,
            change: vec![0.0; size],
            left: vec![0.0; size],
        }
    }

    fn write(
        &mut self,
        net: &Network,
        digital: &Digital,
        stage: &Stage,
        x: &[f64],
        first: bool,
    ) -> bool {
        self.errors.fill(0.0);
        self.sizes.fill(0.0);
        self.values.fill(0.0);
        let mut guess = Guess {
            memory: &mut self.memory,
            first,
            moved: false,
        };
        let mut rows = Rows {
            errors: &mut self.errors,
            sizes: &mut self.sizes,
            x,
            matrix: Values {
                slots: &self.slots,
                values: &mut self.values,
                next: 0,
            },
        };
        write(net, digital, stage, x, &mut guess, &mut rows);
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
            let ready =
                matches!(&self.lu, Some((old, _)) if Rc::ptr_eq(old, &wanted) || *old == wanted);
            if !ready {
                self.factored.clear();
                self.lu =
                    Lu::new(&self.pattern, (*wanted).clone()).map(|lu| (Rc::clone(&wanted), lu));
            }
            *order = Some(wanted);
            let Some((_, lu)) = &mut self.lu else {
                return Err(Failure::NoAnswer);
            };
            let same = self.factored.len() == self.values.len()
                && self
                    .factored
                    .iter()
                    .zip(&self.values)
                    .all(|(a, b)| a.to_bits() == b.to_bits());
            if same {
                return Ok(());
            }
            if lu.factor(&self.values[1..]).is_ok() {
                self.factored.clone_from(&self.values);
                return Ok(());
            }
            // The old order does not suit these numbers.
            self.factored.clear();
        }
        Err(Failure::NoAnswer)
    }

    /// Do all equations hold apart from rounding errors?
    fn is_exact(&self) -> bool {
        let rows = self.errors.iter().zip(&self.sizes).zip(&self.is_node);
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
        self.curved
    }

    /// Improves `x` until all equations hold.
    pub fn solve(
        &mut self,
        net: &Network,
        digital: &Digital,
        stage: &Stage,
        x: &mut [f64],
        order: &mut Option<Rc<Order>>,
    ) -> Result<(), Failure> {
        let mut close = false;
        for round in 0..ROUNDS {
            let moved = self.write(net, digital, stage, x, round == 0);
            if round == ROUNDS / 3 {
                // Perhaps rounding errors spoil the old order of elimination.
                *order = None;
            }
            // Large currents hide small ones, so that the potential of an almost
            // unconnected node can stay a little uncertain.
            if round > EXACT_AFTER && close && !moved && self.is_exact() {
                return Ok(());
            }
            if let Err(failure) = self.factor(order) {
                // A wild guess can also lead to equations without an answer.
                return Err(if round == 0 {
                    failure
                } else {
                    Failure::NoAnswer
                });
            }
            for error in &mut self.errors {
                *error = -*error;
            }
            if let Some((_, lu)) = &mut self.lu {
                lu.solve(&self.errors[1..], &mut self.change[1..]);
            }
            let mut small = true;
            for (x, change) in x.iter_mut().zip(&self.change).skip(1) {
                *x += change;
                small &= change.abs() <= SMALL.0 + SMALL.1 * x.abs();
            }
            let largest = |list: &[f64]| list.iter().fold(0.0f64, |most, x| most.max(x.abs()));
            close = largest(&self.change) <= CLOSE * (1.0 + largest(x));
            if !x.iter().all(|x| x.abs() < ABSURD) {
                return Err(Failure::NoAnswer);
            }
            if !self.curved || (small && !moved) {
                return Ok(());
            }
        }
        Err(Failure::NoAnswer)
    }

    /// How much the solution changes if equation `row` is disturbed by 1, at
    /// the last solved moment. Returns the change of `x[column]`.
    pub fn response(&mut self, row: usize, column: usize) -> f64 {
        self.errors.fill(0.0);
        self.errors[row] = 1.0;
        if let Some((_, lu)) = &mut self.lu {
            lu.solve(&self.errors[1..], &mut self.change[1..]);
        }
        self.change[column]
    }

    /// Guess for curved parts, left by the last solution.
    pub fn memory(&self) -> &[f64] {
        &self.memory
    }

    /// Calculates all currents and checks Kirchhoff's current law.
    pub fn flows(
        &mut self,
        net: &Network,
        digital: &Digital,
        leakage: (f64, &[f64]),
        x: &[f64],
        z: &[f64],
        out: &mut [f64],
    ) -> Result<(), Failure> {
        flows(net, digital, leakage, x, z, out, &mut self.left);
        let largest = out
            .iter()
            .skip(1)
            .fold(0.0f64, |most, amps| most.max(amps.abs()));
        let allowed = KIRCHHOFF.0.max(KIRCHHOFF.1 * largest);
        // A larger leakage than usual must not take away more than that either.
        let extra = leakage.0 - LEAK;
        let nodes = x.iter().zip(&self.is_node).filter(|(_, is_node)| **is_node);
        let highest = nodes.fold(0.0f64, |most, (x, _)| most.max(x.abs()));
        if self.left.iter().all(|left| left.abs() <= allowed) && extra * highest <= allowed {
            Ok(())
        } else {
            Err(Failure::NoAnswer)
        }
    }
}
