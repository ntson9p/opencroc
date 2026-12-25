//! Solves large systems of linear equations in which most coefficients are zero.
//!
//! Finding a good order of elimination is slow, so it happens once (`Order`).
//! The calculation itself (`Lu::factor`, `Lu::solve`) then repeats the same
//! steps with new numbers.

use std::collections::BTreeSet;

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

/// The factors L and U of one matrix, stored row by row in elimination order.
/// All places are known in advance, so that calculating is only arithmetic.
#[derive(Clone, Debug, Default)]
pub struct Lu {
    order: Order,
    rows: Vec<Row>,
    /// Slots of the matrix and their places in the row.
    input: Vec<(u32, u32)>,
    /// Places in the row that are 0 at first.
    empty: Vec<u32>,
    /// One for each entry of L.
    steps: Vec<Step>,
    /// Places in the row from which the entries of U in another row are
    /// subtracted, one after another.
    targets: Vec<u32>,
    /// Columns and values of L and U. In each row, the entries of L come first,
    /// then the pivot, then the entries of U.
    columns: Vec<u32>,
    factors: Vec<f64>,
    /// One divided by the pivot.
    inverse: Vec<f64>,
    work: Vec<f64>,
}

/// How many of each list belong to one row.
#[derive(Clone, Copy, Debug, Default)]
struct Row {
    input: u32,
    empty: u32,
    targets: u32,
    /// Number of entries of L and U.
    lower: u32,
    upper: u32,
    /// Whether its factors depend on slots that change often.
    moves: bool,
}

/// Subtracts a multiple of an earlier row.
#[derive(Clone, Copy, Debug)]
struct Step {
    row: u32,
    /// Where the entries of U of that row start, and their number.
    start: u32,
    length: u32,
}

/// Takes the first items off a list.
fn take<'a, T>(list: &mut &'a [T], count: u32) -> &'a [T] {
    let (first, rest) = list.split_at(count as usize);
    *list = rest;
    first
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
        let mut lu = Self {
            order: order.clone(),
            inverse: vec![0.0; n],
            work: vec![0.0; n],
            ..Self::default()
        };
        // Where the entries of U of each finished row start.
        let mut starts: Vec<usize> = Vec::with_capacity(n);
        // Where the entry of the current row in each column is stored.
        let mut place = vec![0u32; n];
        for (k, old) in (0u32..).zip(&order.rows) {
            let input = &by_row[*old];
            // Which columns of this row will be used, including new ones.
            let mut columns: BTreeSet<u32> = input.iter().map(|(_, column)| *column).collect();
            columns.insert(k);
            let mut next = columns.first().copied();
            while let Some(column) = next.filter(|column| *column < k) {
                columns.extend(lu.upper(&starts, column));
                next = columns.range(column + 1..).next().copied();
            }
            for (at, column) in (0u32..).zip(&columns) {
                place[*column as usize] = at;
            }
            let (steps, targets) = (lu.steps.len(), lu.targets.len());
            let mut moves = input.iter().any(|(slot, _)| often(*slot as usize));
            for column in columns.range(..k) {
                let upper = lu.upper(&starts, *column);
                lu.steps.push(Step {
                    row: *column,
                    start: starts[*column as usize] as u32,
                    length: upper.len() as u32,
                });
                let places = upper.iter().map(|column| place[*column as usize]);
                lu.targets.extend(places);
                moves |= lu.rows[*column as usize].moves;
            }
            let places = input
                .iter()
                .map(|(slot, column)| (*slot, place[*column as usize]));
            lu.input.extend(places);
            let is_empty = |column: &&u32| input.iter().all(|(_, used)| used != *column);
            let empty = columns.iter().filter(is_empty);
            let before = lu.empty.len();
            lu.empty.extend(empty.map(|column| place[*column as usize]));
            let lower = lu.steps.len() - steps;
            lu.rows.push(Row {
                input: input.len() as u32,
                empty: (lu.empty.len() - before) as u32,
                targets: (lu.targets.len() - targets) as u32,
                lower: lower as u32,
                upper: (columns.len() - lower - 1) as u32,
                moves,
            });
            starts.push(lu.columns.len() + lower + 1);
            lu.columns.extend(&columns);
        }
        lu.factors = vec![0.0; lu.columns.len()];
        Some(lu)
    }

    /// Columns of the entries of U in a finished row.
    fn upper(&self, starts: &[usize], row: u32) -> Vec<u32> {
        let start = starts[row as usize];
        let length = self.rows[row as usize].upper as usize;
        self.columns[start..start + length].to_vec()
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
        let (mut input, mut empty) = (self.input.as_slice(), self.empty.as_slice());
        let (mut steps, mut targets) = (self.steps.as_slice(), self.targets.as_slice());
        let mut start = 0;
        for (k, row) in self.rows.iter().enumerate() {
            let input = take(&mut input, row.input);
            let empty = take(&mut empty, row.empty);
            let steps = take(&mut steps, row.lower);
            let mut targets = take(&mut targets, row.targets);
            let (done, rest) = self.factors.split_at_mut(start);
            let lower = row.lower as usize;
            let own = &mut rest[..lower + 1 + row.upper as usize];
            start += own.len();
            if !(all || row.moves) {
                continue;
            }
            for place in empty {
                own[*place as usize] = 0.0;
            }
            let mut size = 0.0f64;
            for (slot, place) in input {
                let value = values[*slot as usize];
                own[*place as usize] = value;
                if value.abs() > size {
                    size = value.abs();
                }
            }
            for (at, step) in steps.iter().enumerate() {
                let targets = take(&mut targets, step.length);
                let f = own[at] * self.inverse[step.row as usize];
                own[at] = f;
                let from = step.start as usize;
                let values = &done[from..from + step.length as usize];
                for (target, value) in targets.iter().zip(values) {
                    own[*target as usize] -= f * value;
                }
            }
            let pivot = own[lower];
            let is_doubtful = pivot.abs() <= DOUBTFUL * size;
            if pivot.is_nan()
                || (is_doubtful && pivot.abs() <= NOISE * self.largest_in_pivot(values, k))
            {
                return Err(Singular {
                    row: self.order.rows[k],
                });
            }
            self.inverse[k] = 1.0 / pivot;
        }
        Ok(())
    }

    /// The largest number that went into a pivot. Rarely needed.
    fn largest_in_pivot(&self, values: &[f64], k: usize) -> f64 {
        let sum = |count: fn(&Row) -> u32| {
            let before = self.rows[..k].iter().map(|row| count(row) as usize);
            before.sum::<usize>()
        };
        let row = self.rows[k];
        let own = sum(|row| row.lower + 1 + row.upper);
        let (input, steps) = (sum(|row| row.input), sum(|row| row.lower));
        let input = &self.input[input..input + row.input as usize];
        let input = input
            .iter()
            .filter(|(_, place)| *place == row.lower)
            .map(|(slot, _)| values[*slot as usize]);
        let steps = &self.steps[steps..steps + row.lower as usize];
        let terms = steps.iter().zip(&self.factors[own..]).map(|(step, f)| {
            let used = step.start as usize..(step.start + step.length) as usize;
            let mut entries = self.columns[used.clone()].iter().zip(&self.factors[used]);
            let value = entries.find(|(column, _)| **column as usize == k);
            value.map_or(0.0, |(_, value)| f * value)
        });
        input
            .chain(terms)
            .fold(0.0, |most, number| most.max(number.abs()))
    }

    /// Solves for one right-hand side, using the factors of the last matrix.
    pub fn solve(&mut self, right: &[f64], answer: &mut [f64]) {
        let work = &mut self.work;
        let (mut columns, mut factors) = (self.columns.as_slice(), self.factors.as_slice());
        for (k, (row, old)) in self.rows.iter().zip(&self.order.rows).enumerate() {
            let mut sum = right[*old];
            let count = row.lower + 1 + row.upper;
            let entries = take(&mut columns, count)
                .iter()
                .zip(take(&mut factors, count));
            for (column, factor) in entries.take(row.lower as usize) {
                sum -= factor * work[*column as usize];
            }
            work[k] = sum;
        }
        let mut end = self.factors.len();
        let rows = self.rows.iter().zip(&self.order.columns).zip(&self.inverse);
        for (k, ((row, old), inverse)) in rows.enumerate().rev() {
            let mut sum = work[k];
            let start = end - row.upper as usize;
            let entries = self.columns[start..end]
                .iter()
                .zip(&self.factors[start..end]);
            for (column, value) in entries {
                sum -= value * work[*column as usize];
            }
            end = start - 1 - row.lower as usize;
            work[k] = sum * inverse;
            answer[*old] = work[k];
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
    fn a_pivot_that_vanishes_later_is_noticed() {
        let (pattern, _) = Pattern::build(2, &[(0, 0), (0, 1), (1, 0), (1, 1)]);
        let order = Order::choose(&pattern, &[1.0, 1.0, 1.0, 2.0]).unwrap();
        let mut lu = Lu::new(&pattern, &order, |_| true).unwrap();
        lu.factor(&[1.0, 1.0, 1.0, 2.0]).unwrap();
        assert!(lu.factor(&[1.0, 1.0, 1.0, 1.0]).is_err());
        assert!(lu.factor(&[f64::NAN, 1.0, 1.0, 1.0]).is_err());
    }
}
