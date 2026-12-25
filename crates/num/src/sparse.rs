//! Solves large systems of linear equations in which most coefficients are zero.
//!
//! Finding a good order of elimination is slow, so it happens once (`Order`).
//! The calculation itself (`Lu::factor`, `Lu::solve`) then repeats the same
//! steps with new numbers.

use std::cmp::Reverse;
use std::collections::{BTreeMap, BTreeSet};

/// Which coefficients may differ from zero. Each has a fixed slot in the list
/// of values, so callers can fill in numbers without searching.
#[derive(Clone, Debug, Default)]
pub struct Pattern {
    size: usize,
    /// Row and column by slot.
    places: Vec<(usize, usize)>,
}

impl Pattern {
    pub fn new(size: usize) -> Self {
        Self {
            size,
            places: Vec::new(),
        }
    }

    /// Returns the slot of a coefficient, and adds it if it is new.
    pub fn slot(&mut self, row: usize, column: usize) -> usize {
        debug_assert!(row < self.size && column < self.size);
        let place = (row, column);
        if let Some(slot) = self.places.iter().position(|old| *old == place) {
            return slot;
        }
        self.places.push(place);
        self.places.len() - 1
    }

    /// Builds a pattern from many places at once, much faster than `slot`.
    /// Returns the slot of every given place; equal places share one.
    pub fn build(size: usize, wanted: &[(usize, usize)]) -> (Self, Vec<usize>) {
        let mut sorted: Vec<(usize, usize)> = wanted.to_vec();
        sorted.sort_unstable();
        sorted.dedup();
        let slots = wanted
            .iter()
            .map(|place| sorted.partition_point(|other| other < place))
            .collect();
        (
            Self {
                size,
                places: sorted,
            },
            slots,
        )
    }

    pub fn size(&self) -> usize {
        self.size
    }

    pub fn places(&self) -> &[(usize, usize)] {
        &self.places
    }
}

/// The equations have no single answer. `row` is one of the equations that
/// contradict or repeat others.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Singular {
    pub row: usize,
}

/// A pivot is only rounding noise if it is smaller than this part of the
/// numbers from which it was calculated.
const NOISE: f64 = 8.0 * f64::EPSILON;
/// Only pivots below this part of their row are examined for noise.
const DOUBTFUL: f64 = 1e-10;
/// A pivot must have at least this part of the largest coefficient in its
/// column, so that rounding errors do not grow.
const PREFER: f64 = 0.01;

/// The order in which equations (rows) and unknowns (columns) are eliminated.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Order {
    pub rows: Vec<usize>,
    pub columns: Vec<usize>,
}

fn row_sizes(pattern: &Pattern, values: &[f64]) -> Vec<f64> {
    let mut sizes = vec![0.0f64; pattern.size];
    for ((row, _), value) in pattern.places.iter().zip(values) {
        sizes[*row] = sizes[*row].max(value.abs());
    }
    sizes
}

impl Order {
    /// Chooses pivots that are large enough and create few new coefficients
    /// (Markowitz' rule).
    pub fn choose(pattern: &Pattern, values: &[f64]) -> Result<Self, Singular> {
        let n = pattern.size;
        let sizes = row_sizes(pattern, values);
        // Rows are compared after dividing them by their largest coefficient.
        // Each entry also knows the largest number that went into it.
        let mut rows: Vec<Vec<(usize, f64, f64)>> = vec![Vec::new(); n];
        for ((row, column), value) in pattern.places.iter().zip(values) {
            let scaled = if sizes[*row] > 0.0 {
                value / sizes[*row]
            } else {
                0.0
            };
            rows[*row].push((*column, scaled, scaled.abs()));
        }
        for row in &mut rows {
            row.sort_unstable_by_key(|(column, ..)| *column);
        }
        let mut order = Self::default();
        let mut active: Vec<bool> = vec![true; n];
        for _ in 0..n {
            let mut count = vec![0usize; n];
            let mut largest = vec![0.0f64; n];
            for (row, entries) in rows.iter().enumerate() {
                if active[row] {
                    for (column, value, _) in entries {
                        count[*column] += 1;
                        largest[*column] = largest[*column].max(value.abs());
                    }
                }
            }
            let mut best: Option<(usize, f64, usize, usize)> = None;
            for (row, entries) in rows.iter().enumerate() {
                if !active[row] {
                    continue;
                }
                for (column, value, source) in entries {
                    let size = value.abs();
                    if size <= NOISE * source || size < PREFER * largest[*column] {
                        continue;
                    }
                    let cost = (entries.len() - 1) * (count[*column] - 1);
                    if best.is_none_or(|(c, s, _, _)| cost < c || (cost == c && size > s)) {
                        best = Some((cost, size, row, *column));
                    }
                }
            }
            let Some((_, _, pivot_row, pivot_column)) = best else {
                let row = active.iter().position(|a| *a).unwrap_or(0);
                // Name an equation that has nothing left, if there is one.
                let empty = (0..n).find(|row| {
                    active[*row]
                        && rows[*row]
                            .iter()
                            .all(|(_, v, source)| v.abs() <= NOISE * source)
                });
                return Err(Singular {
                    row: empty.unwrap_or(row),
                });
            };
            active[pivot_row] = false;
            order.rows.push(pivot_row);
            order.columns.push(pivot_column);
            let pivot_entries = std::mem::take(&mut rows[pivot_row]);
            let pivot = pivot_entries
                .iter()
                .find(|(column, ..)| *column == pivot_column)
                .map_or(1.0, |(_, value, _)| *value);
            for (row, entries) in rows.iter_mut().enumerate() {
                if !active[row] {
                    continue;
                }
                let Some(at) = entries.iter().position(|(c, ..)| *c == pivot_column) else {
                    continue;
                };
                let factor = entries.remove(at).1 / pivot;
                for (column, value, _) in &pivot_entries {
                    if *column == pivot_column {
                        continue;
                    }
                    let term = factor * value;
                    match entries.binary_search_by_key(column, |(c, ..)| *c) {
                        Ok(at) => {
                            entries[at].1 -= term;
                            entries[at].2 = entries[at].2.max(term.abs());
                        }
                        Err(at) => entries.insert(at, (*column, -term, term.abs())),
                    }
                }
            }
        }
        Ok(order)
    }

    /// A number that almost surely differs from that of any other order.
    fn mark(&self) -> u64 {
        let places = self.rows.iter().chain(&self.columns);
        places.fold(1, |sum, place| mix(sum, *place as u64))
    }

    fn is_valid(&self, size: usize) -> bool {
        [&self.rows, &self.columns].iter().all(|list| {
            let mut seen = vec![false; size];
            list.len() == size
                && list
                    .iter()
                    .all(|i| *i < size && !std::mem::replace(&mut seen[*i], true))
        })
    }
}

/// The factors L and U of one matrix. All places are known in advance, so that
/// calculating is only arithmetic.
///
/// All entries of L come first, then the pivots, then all entries of U divided by
/// the pivot of their row. L and U are sorted so that `solve` can go through them
/// from the first to the last.
#[derive(Clone, Debug, Default)]
pub struct Lu {
    order: Order,
    rows: Vec<Row>,
    /// Slots of the matrix and the places of the same entries here.
    input: Vec<(u32, u32)>,
    /// Places of entries that are 0 in the matrix.
    empty: Vec<u32>,
    /// One for each entry of L, row by row.
    steps: Vec<Step>,
    /// Places in the current row, and the entries of U in an earlier row that
    /// are subtracted from them.
    pairs: Vec<(u32, u32)>,
    /// Places of the entries of U, row by row.
    scaled: Vec<u32>,
    /// Row and column of each entry of L, column by column.
    lower: Vec<(u32, u32)>,
    /// The same for U, from the last column to the first.
    upper: Vec<(u32, u32)>,
    factors: Vec<f64>,
    /// One divided by the pivot.
    inverse: Vec<f64>,
    work: Vec<f64>,
    /// Stands for the order in `signs`.
    mark: u64,
}

/// Adds a value to a checksum (FNV-1a).
fn mix(sum: u64, value: u64) -> u64 {
    (sum ^ value).wrapping_mul(0x0000_0100_0000_01b3)
}

/// Where the parts of each list end that belong to one row.
#[derive(Clone, Copy, Debug, Default)]
struct Row {
    input: u32,
    empty: u32,
    steps: u32,
    pairs: u32,
    scaled: u32,
    /// Whether its factors depend on slots that change often.
    moves: bool,
}

/// Subtracts a multiple of an earlier row.
#[derive(Clone, Copy, Debug)]
struct Step {
    row: u32,
    /// Place of the entry of L.
    at: u32,
    /// Number of pairs.
    count: u32,
}

/// The items that belong to a row, if the row before ends at `start`.
fn part<T>(list: &[T], start: u32, end: u32) -> &[T] {
    &list[start as usize..end as usize]
}

impl Lu {
    /// Prepares the calculation. `often` tells which slots change often. Returns
    /// `None` if the order does not fit.
    pub fn new(pattern: &Pattern, order: &Order, often: impl Fn(usize) -> bool) -> Option<Self> {
        let n = pattern.size;
        if !order.is_valid(n) {
            return None;
        }
        let mut new_column = vec![0u32; n];
        for (new, old) in (0u32..).zip(&order.columns) {
            new_column[*old] = new;
        }
        let mut by_row: Vec<Vec<(u32, u32)>> = vec![Vec::new(); n];
        for (slot, (row, column)) in (0u32..).zip(&pattern.places) {
            by_row[*row].push((slot, new_column[*column]));
        }
        // Which columns each row will use, including new ones.
        let mut used: Vec<BTreeSet<u32>> = Vec::with_capacity(n);
        for (k, old) in (0u32..).zip(&order.rows) {
            let mut columns: BTreeSet<u32> = by_row[*old].iter().map(|(_, c)| *c).collect();
            columns.insert(k);
            let mut next = columns.first().copied();
            while let Some(column) = next.filter(|column| *column < k) {
                columns.extend(used[column as usize].range(column + 1..));
                next = columns.range(column + 1..).next().copied();
            }
            used.push(columns);
        }
        let entries = || {
            let rows = (0u32..).zip(&used);
            rows.flat_map(|(k, columns)| columns.iter().map(move |column| (k, *column)))
        };
        let mut lower: Vec<(u32, u32)> = entries().filter(|(k, column)| column < k).collect();
        lower.sort_by_key(|(k, column)| (*column, *k));
        let mut upper: Vec<(u32, u32)> = entries().filter(|(k, column)| column > k).collect();
        upper.sort_by_key(|(k, column)| (Reverse(*column), *k));
        let pivots = (0..n as u32).map(|k| (k, k));
        let all = lower
            .iter()
            .copied()
            .chain(pivots)
            .chain(upper.iter().copied());
        let place: BTreeMap<(u32, u32), u32> = all.zip(0u32..).collect();

        let mut lu = Self {
            order: order.clone(),
            factors: vec![0.0; place.len()],
            inverse: vec![0.0; n],
            work: vec![0.0; n],
            mark: order.mark(),
            lower,
            upper,
            ..Self::default()
        };
        for ((k, old), columns) in (0u32..).zip(&order.rows).zip(&used) {
            let input = &by_row[*old];
            let mut moves = input.iter().any(|(slot, _)| often(*slot as usize));
            for column in columns.range(..k) {
                let entries = used[*column as usize].range(column + 1..);
                let before = lu.pairs.len();
                lu.pairs
                    .extend(entries.map(|other| (place[&(k, *other)], place[&(*column, *other)])));
                lu.steps.push(Step {
                    row: *column,
                    at: place[&(k, *column)],
                    count: (lu.pairs.len() - before) as u32,
                });
                moves |= lu.rows[*column as usize].moves;
            }
            let places = input
                .iter()
                .map(|(slot, column)| (*slot, place[&(k, *column)]));
            lu.input.extend(places);
            let is_empty = |column: &&u32| input.iter().all(|(_, used)| used != *column);
            let empty = columns.iter().filter(is_empty);
            lu.empty.extend(empty.map(|column| place[&(k, *column)]));
            let entries = columns.range(k + 1..);
            lu.scaled.extend(entries.map(|column| place[&(k, *column)]));
            lu.rows.push(Row {
                input: lu.input.len() as u32,
                empty: lu.empty.len() as u32,
                steps: lu.steps.len() as u32,
                pairs: lu.pairs.len() as u32,
                scaled: lu.scaled.len() as u32,
                moves,
            });
        }
        Some(lu)
    }

    /// Calculates the factors. Fails if a pivot is lost in rounding noise; then
    /// another order may still work.
    pub fn factor(&mut self, values: &[f64]) -> Result<(), Singular> {
        self.factor_rows(values, true)
    }

    /// Like `factor`, if since the last success only slots changed that change
    /// often.
    pub fn factor_again(&mut self, values: &[f64]) -> Result<(), Singular> {
        self.factor_rows(values, false)
    }

    fn factor_rows(&mut self, values: &[f64], all: bool) -> Result<(), Singular> {
        let mut before = Row::default();
        for (k, row) in self.rows.iter().enumerate() {
            let last = std::mem::replace(&mut before, *row);
            if !(all || row.moves) {
                continue;
            }
            let factors = self.factors.as_mut_slice();
            for place in part(&self.empty, last.empty, row.empty) {
                factors[*place as usize] = 0.0;
            }
            let mut size = 0.0f64;
            for (slot, place) in part(&self.input, last.input, row.input) {
                let value = values[*slot as usize];
                factors[*place as usize] = value;
                if value.abs() > size {
                    size = value.abs();
                }
            }
            let mut pairs = part(&self.pairs, last.pairs, row.pairs).iter();
            for step in part(&self.steps, last.steps, row.steps) {
                let entry = &mut factors[step.at as usize];
                let value = *entry;
                *entry = value * self.inverse[step.row as usize];
                for (target, source) in pairs.by_ref().take(step.count as usize) {
                    factors[*target as usize] -= value * factors[*source as usize];
                }
            }
            let pivot = factors[self.lower.len() + k];
            let is_doubtful = pivot.abs() <= DOUBTFUL * size;
            if pivot.is_nan()
                || (is_doubtful && pivot.abs() <= NOISE * self.largest_in_pivot(values, k))
            {
                return Err(Singular {
                    row: self.order.rows[k],
                });
            }
            let inverse = 1.0 / pivot;
            self.inverse[k] = inverse;
            for place in part(&self.scaled, last.scaled, row.scaled) {
                self.factors[*place as usize] *= inverse;
            }
        }
        Ok(())
    }

    /// Checksum of the signs of all pivots of the last matrix. Between two matrices
    /// whose determinants have different signs it changes.
    pub fn signs(&self) -> u64 {
        let pivots = self.inverse.iter();
        pivots.fold(self.mark, |sum, inverse| {
            mix(sum, u64::from(inverse.is_sign_negative()))
        })
    }

    /// The largest number that went into a pivot. Rarely needed.
    fn largest_in_pivot(&self, values: &[f64], k: usize) -> f64 {
        let place = (self.lower.len() + k) as u32;
        let last = k.checked_sub(1).map_or(Row::default(), |k| self.rows[k]);
        let row = self.rows[k];
        let input = part(&self.input, last.input, row.input).iter();
        let mut largest = input
            .filter(|(_, at)| *at == place)
            .fold(0.0f64, |most, (slot, _)| {
                most.max(values[*slot as usize].abs())
            });
        let mut pairs = part(&self.pairs, last.pairs, row.pairs).iter();
        for step in part(&self.steps, last.steps, row.steps) {
            // Both factors were divided by the same pivot.
            let value = self.factors[step.at as usize] / self.inverse[step.row as usize];
            for (target, source) in pairs.by_ref().take(step.count as usize) {
                if *target == place {
                    largest = largest.max((value * self.factors[*source as usize]).abs());
                }
            }
        }
        largest
    }

    /// Solves for one right-hand side, using the factors of the last matrix.
    pub fn solve(&mut self, right: &[f64], answer: &mut [f64]) {
        let work = self.work.as_mut_slice();
        for (value, old) in work.iter_mut().zip(&self.order.rows) {
            *value = right[*old];
        }
        let (lower, rest) = self.factors.split_at(self.lower.len());
        for ((row, column), factor) in self.lower.iter().zip(lower) {
            work[*row as usize] -= factor * work[*column as usize];
        }
        for (value, inverse) in work.iter_mut().zip(&self.inverse) {
            *value *= inverse;
        }
        for ((row, column), factor) in self.upper.iter().zip(&rest[work.len()..]) {
            work[*row as usize] -= factor * work[*column as usize];
        }
        for (value, old) in work.iter().zip(&self.order.columns) {
            answer[*old] = *value;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Rng;

    fn random_system(rng: &mut Rng, n: usize) -> (Pattern, Vec<f64>) {
        let mut places: Vec<(usize, usize)> = (0..n).map(|i| (i, (i * 7 + 3) % n)).collect();
        for _ in 0..3 * n {
            let pick = |rng: &mut Rng| (rng.next_u64() % n as u64) as usize;
            places.push((pick(rng), pick(rng)));
        }
        let (pattern, _) = Pattern::build(n, &places);
        // Sizes from a thousandth to a thousand, as in real circuits.
        let values = pattern
            .places()
            .iter()
            .map(|_| crate::pow(10.0, rng.next_f64() * 6.0 - 3.0) * (rng.next_f64() - 0.5))
            .collect();
        (pattern, values)
    }

    #[test]
    fn solves_random_systems() {
        let mut rng = Rng::new(5);
        let mut solved = 0;
        for round in 0..400 {
            // 37 is prime to 7, so every unknown appears at least once.
            let n = [3, 10, 37, 120][round % 4];
            let (pattern, values) = random_system(&mut rng, n);
            let Ok(order) = Order::choose(&pattern, &values) else {
                continue;
            };
            let mut lu = Lu::new(&pattern, &order, |_| true).unwrap();
            if lu.factor(&values).is_err() {
                continue;
            }
            solved += 1;
            let exact: Vec<f64> = (0..n).map(|_| rng.next_f64() - 0.5).collect();
            let (mut right, mut sizes) = (vec![0.0; n], vec![0.0; n]);
            for ((row, column), value) in pattern.places().iter().zip(&values) {
                right[*row] += value * exact[*column];
            }
            let mut answer = vec![0.0; n];
            lu.solve(&right, &mut answer);
            // The answer must satisfy the equations up to rounding.
            for ((row, column), value) in pattern.places().iter().zip(&values) {
                right[*row] -= value * answer[*column];
                sizes[*row] += (value * answer[*column]).abs();
            }
            for (left, size) in right.iter().zip(&sizes) {
                assert!(left.abs() <= 1e-9 * size, "{left} of {size}");
            }
        }
        assert!(solved > 350, "{solved}");
    }

    #[test]
    fn a_new_matrix_with_the_same_pattern_reuses_the_order() {
        let mut pattern = Pattern::new(2);
        let slots: Vec<usize> = [(0, 0), (0, 1), (1, 0), (1, 1), (0, 0)]
            .iter()
            .map(|(row, column)| pattern.slot(*row, *column))
            .collect();
        assert_eq!(slots, [0, 1, 2, 3, 0]);
        let order = Order::choose(&pattern, &[2.0, 1.0, 1.0, 3.0]).unwrap();
        let mut lu = Lu::new(&pattern, &order, |_| true).unwrap();
        let mut answer = [0.0; 2];
        for (values, expected) in [
            ([2.0, 1.0, 1.0, 3.0], [1.0, 3.0]),
            ([1.0, 0.0, 0.0, 1.0], [5.0, 10.0]),
        ] {
            lu.factor(&values).unwrap();
            lu.solve(&[5.0, 10.0], &mut answer);
            for (a, b) in answer.iter().zip(expected) {
                assert!((a - b).abs() < 1e-14);
            }
        }
    }

    #[test]
    fn contradictions_are_reported_not_solved() {
        // Two ideal supplies between the same two points.
        let (pattern, _) = Pattern::build(3, &[(0, 1), (0, 2), (1, 0), (2, 0), (0, 0)]);
        let values: Vec<f64> = pattern
            .places()
            .iter()
            .map(|place| if *place == (0, 0) { 1e-12 } else { 1.0 })
            .collect();
        let wrong = Order::choose(&pattern, &values).unwrap_err();
        assert!(wrong.row > 0);
        let zero = Order::choose(&Pattern::build(1, &[(0, 0)]).0, &[0.0]);
        assert_eq!(zero, Err(Singular { row: 0 }));
        let order = Order {
            rows: vec![0, 0],
            columns: vec![0, 1],
        };
        assert!(Lu::new(&Pattern::new(2), &order, |_| true).is_none());
    }

    #[test]
    fn a_determinant_that_changes_its_sign_is_noticed() {
        let (pattern, _) = Pattern::build(2, &[(0, 0), (0, 1), (1, 0), (1, 1)]);
        let order = Order::choose(&pattern, &[1.0, 1.0, 1.0, 2.0]).unwrap();
        let mut lu = Lu::new(&pattern, &order, |_| true).unwrap();
        let mut signs = |values: [f64; 4]| {
            lu.factor(&values).unwrap();
            lu.signs()
        };
        let before = signs([1.0, 1.0, 1.0, 2.0]);
        assert_eq!(signs([1.0, 1.0, 1.0, 1.5]), before);
        assert_ne!(signs([1.0, 1.0, 1.0, 0.5]), before);
    }

    #[test]
    fn a_pivot_that_vanishes_later_is_noticed() {
        let (pattern, _) = Pattern::build(2, &[(0, 0), (0, 1), (1, 0), (1, 1)]);
        let order = Order::choose(&pattern, &[1.0, 1.0, 1.0, 2.0]).unwrap();
        let mut lu = Lu::new(&pattern, &order, |_| true).unwrap();
        lu.factor(&[1.0, 1.0, 1.0, 2.0]).unwrap();
        assert!(lu.factor(&[1.0, 1.0, 1.0, 1.0]).is_err());
        assert!(lu.factor(&[f64::NAN, 1.0, 1.0, 1.0]).is_err());
    }
}
