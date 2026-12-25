//! Solves large systems of linear equations in which most coefficients are zero.
//!
//! Finding a good order of elimination is slow, so it happens once (`Order`).
//! The calculation itself (`Lu::factor`, `Lu::solve`) then repeats the same
//! steps with new numbers.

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
#[derive(Clone, Debug, Default)]
pub struct Lu {
    order: Order,
    /// For each row in order: slots of the matrix and their new column.
    input: Vec<(u32, u32)>,
    input_start: Vec<u32>,
    lower: Vec<(u32, f64)>,
    lower_start: Vec<u32>,
    upper: Vec<(u32, f64)>,
    upper_start: Vec<u32>,
    /// One divided by the pivot.
    inverse: Vec<f64>,
    work: Vec<f64>,
}

impl Lu {
    /// Prepares the calculation. Returns `None` if the order does not fit.
    pub fn new(pattern: &Pattern, order: Order) -> Option<Self> {
        let n = pattern.size;
        if !order.is_valid(n) {
            return None;
        }
        let mut new_column = vec![0usize; n];
        for (new, old) in order.columns.iter().enumerate() {
            new_column[*old] = new;
        }
        let mut by_row: Vec<Vec<(u32, u32)>> = vec![Vec::new(); n];
        for (slot, (row, column)) in pattern.places.iter().enumerate() {
            by_row[*row].push((slot as u32, new_column[*column] as u32));
        }
        let mut lu = Self {
            input_start: vec![0],
            lower_start: vec![0],
            upper_start: vec![0],
            inverse: vec![0.0; n],
            work: vec![0.0; n],
            ..Self::default()
        };
        let mut upper_rows: Vec<Vec<u32>> = Vec::with_capacity(n);
        for (k, old) in order.rows.iter().enumerate() {
            lu.input.extend(&by_row[*old]);
            lu.input_start.push(lu.input.len() as u32);
            // Which places of this row will be used, including new ones.
            let mut columns: std::collections::BTreeSet<u32> =
                by_row[*old].iter().map(|(_, column)| *column).collect();
            columns.insert(k as u32);
            let mut next = columns.first().copied();
            while let Some(column) = next.filter(|column| (*column as usize) < k) {
                lu.lower.push((column, 0.0));
                for more in &upper_rows[column as usize] {
                    columns.insert(*more);
                }
                next = columns.range(column + 1..).next().copied();
            }
            lu.lower_start.push(lu.lower.len() as u32);
            let row: Vec<u32> = columns.range(k as u32 + 1..).copied().collect();
            lu.upper.extend(row.iter().map(|column| (*column, 0.0)));
            lu.upper_start.push(lu.upper.len() as u32);
            upper_rows.push(row);
        }
        lu.order = order;
        Some(lu)
    }

    pub fn order(&self) -> &Order {
        &self.order
    }

    /// Calculates the factors. Fails if a pivot is lost in rounding noise; then
    /// another order may still work.
    pub fn factor(&mut self, values: &[f64]) -> Result<(), Singular> {
        let work = &mut self.work;
        for k in 0..self.inverse.len() {
            let range = |start: &[u32]| start[k] as usize..start[k + 1] as usize;
            let (input, lower, upper) = (
                range(&self.input_start),
                range(&self.lower_start),
                range(&self.upper_start),
            );
            for (column, _) in &self.lower[lower.clone()] {
                work[*column as usize] = 0.0;
            }
            work[k] = 0.0;
            for (column, _) in &self.upper[upper.clone()] {
                work[*column as usize] = 0.0;
            }
            let mut size = 0.0f64;
            for (slot, column) in &self.input[input] {
                let value = values[*slot as usize];
                work[*column as usize] = value;
                size = size.max(value.abs());
            }
            for (column, factor) in &mut self.lower[lower.clone()] {
                let row = *column as usize;
                let f = work[row] * self.inverse[row];
                *factor = f;
                if f.abs() > 0.0 {
                    let used = self.upper_start[row] as usize..self.upper_start[row + 1] as usize;
                    for (at, value) in &self.upper[used] {
                        work[*at as usize] -= f * value;
                    }
                }
            }
            let pivot = work[k];
            let noise = || {
                // The largest number that went into the pivot.
                let own = self.input[range(&self.input_start)]
                    .iter()
                    .filter(|(_, column)| *column as usize == k)
                    .fold(0.0f64, |sum, (slot, _)| {
                        sum.max(values[*slot as usize].abs())
                    });
                self.lower[lower].iter().fold(own, |most, (row, f)| {
                    let row = *row as usize;
                    let used = self.upper_start[row] as usize..self.upper_start[row + 1] as usize;
                    let mut entries = self.upper[used].iter();
                    let value = entries.find(|(at, _)| *at as usize == k);
                    most.max(value.map_or(0.0, |(_, value)| (f * value).abs()))
                })
            };
            if pivot.is_nan() || (pivot.abs() <= DOUBTFUL * size && pivot.abs() <= NOISE * noise())
            {
                return Err(Singular {
                    row: self.order.rows[k],
                });
            }
            self.inverse[k] = 1.0 / pivot;
            for (column, value) in &mut self.upper[upper] {
                *value = work[*column as usize];
            }
        }
        Ok(())
    }

    /// Solves for one right-hand side, using the factors of the last matrix.
    pub fn solve(&mut self, right: &[f64], answer: &mut [f64]) {
        let work = &mut self.work;
        for (k, old) in self.order.rows.iter().enumerate() {
            let mut sum = right[*old];
            let used = self.lower_start[k] as usize..self.lower_start[k + 1] as usize;
            for (column, factor) in &self.lower[used] {
                sum -= factor * work[*column as usize];
            }
            work[k] = sum;
        }
        for (k, old) in self.order.columns.iter().enumerate().rev() {
            let mut sum = work[k];
            let used = self.upper_start[k] as usize..self.upper_start[k + 1] as usize;
            for (column, value) in &self.upper[used] {
                sum -= value * work[*column as usize];
            }
            work[k] = sum * self.inverse[k];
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
            let mut lu = Lu::new(&pattern, order).unwrap();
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
        let mut lu = Lu::new(&pattern, order).unwrap();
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
        assert!(Lu::new(&Pattern::new(2), order).is_none());
    }

    #[test]
    fn a_pivot_that_vanishes_later_is_noticed() {
        let (pattern, _) = Pattern::build(2, &[(0, 0), (0, 1), (1, 0), (1, 1)]);
        let order = Order::choose(&pattern, &[1.0, 1.0, 1.0, 2.0]).unwrap();
        let mut lu = Lu::new(&pattern, order).unwrap();
        lu.factor(&[1.0, 1.0, 1.0, 2.0]).unwrap();
        assert!(lu.factor(&[1.0, 1.0, 1.0, 1.0]).is_err());
        assert!(lu.factor(&[f64::NAN, 1.0, 1.0, 1.0]).is_err());
    }
}
