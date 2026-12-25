//! Mean and effective values over time, from the values at the engine's steps.

use std::collections::VecDeque;

/// A window has about this many pieces. When one is full, the oldest one goes.
const PIECES: f64 = 8.0;
/// Zero is really crossed if both sides reach this part of the largest value.
const BOTH_SIDES: f64 = 0.01;
/// In volts or amperes. Smaller values change their sign by rounding.
const LEAST: f64 = 1e-9;
/// Changes of direction in one window that make an unknown rhythm alternating.
const TURNS: u32 = 3;

/// Adds up one or more values over time with the trapezium rule. It is nearly exact
/// for whole periods, and the engine makes at least 60 steps per period of a sine.
#[derive(Clone, Default)]
pub struct Sums {
    pub nanos: u64,
    each: Vec<Sum>,
}

#[derive(Clone, Copy, Default)]
struct Sum {
    area: f64,
    squares: f64,
    low: f64,
    high: f64,
    turns: u32,
}

impl Sum {
    fn add(&mut self, nanos: f64, from: f64, to: f64) {
        self.area += nanos * (from + to) / 2.0;
        self.squares += nanos * (from * from + to * to) / 2.0;
        self.low = self.low.min(from).min(to);
        self.high = self.high.max(from).max(to);
        self.turns += u32::from((from < 0.0) != (to < 0.0));
    }

    fn join(&mut self, other: &Self) {
        self.area += other.area;
        self.squares += other.squares;
        self.low = self.low.min(other.low);
        self.high = self.high.max(other.high);
        self.turns += other.turns;
    }

    fn has_both_signs(&self) -> bool {
        let largest = self.high.max(-self.low);
        largest > LEAST && self.high.min(-self.low) > BOTH_SIDES * largest
    }
}

impl Sums {
    pub fn new(count: usize) -> Self {
        Self {
            nanos: 0,
            each: vec![Sum::default(); count],
        }
    }

    pub fn add(&mut self, nanos: u64, from: &[f64], to: &[f64]) {
        self.nanos += nanos;
        for ((sum, from), to) in self.each.iter_mut().zip(from).zip(to) {
            sum.add(nanos as f64, *from, *to);
        }
    }

    fn join(&mut self, other: &Self) {
        self.nanos += other.nanos;
        for (sum, other) in self.each.iter_mut().zip(&other.each) {
            sum.join(other);
        }
    }

    pub fn means(&self) -> impl Iterator<Item = f64> + '_ {
        let nanos = self.nanos as f64;
        self.each.iter().map(move |sum| sum.area / nanos)
    }
}

/// What people read on a meter: values over the last tenth of a second or so. If
/// the circuit has a rhythm, the time is a whole number of periods.
pub struct Meter {
    /// What the caller asked for, in nanoseconds.
    pub window: u64,
    period: Option<f64>,
    start: u64,
    /// Length of a piece. Need not be a whole number.
    piece: f64,
    pieces: usize,
    finished: u64,
    done: VecDeque<Sums>,
    now: Sums,
}

impl Meter {
    pub fn new(window: u64, period: Option<f64>, start: u64, count: usize) -> Self {
        let wanted = window as f64;
        // A longer period cannot be waited for. The values then follow the changes.
        let period = period.filter(|period| *period <= 1.5 * wanted);
        let shortest = wanted / PIECES;
        let piece = match period {
            Some(period) => period * (shortest / period).ceil().max(1.0),
            None => shortest.max(1.0),
        };
        Self {
            window,
            period,
            start,
            piece,
            pieces: (wanted / piece).round().max(1.0) as usize,
            finished: 0,
            done: VecDeque::new(),
            now: Sums::new(count),
        }
    }

    pub fn has_rhythm(&self) -> bool {
        self.period.is_some()
    }

    /// The end of the running piece, in nanoseconds since the start of the lab.
    pub fn ends(&self) -> u64 {
        self.start + ((self.finished + 1) as f64 * self.piece + 0.5) as u64
    }

    pub fn add(&mut self, time: u64, nanos: u64, from: &[f64], to: &[f64]) {
        self.now.add(nanos, from, to);
        if time < self.ends() {
            return;
        }
        let empty = Sums::new(self.now.each.len());
        self.done.push_back(std::mem::replace(&mut self.now, empty));
        self.finished += 1;
        if self.done.len() > self.pieces {
            self.done.pop_front();
        }
    }

    /// Means and then effective values over the last pieces, or nothing if none is
    /// finished. An effective value is "not a number" if the direction stays the
    /// same or changes too slowly for this window.
    pub fn read(&self, values: &mut Vec<f64>) -> bool {
        let Some((first, others)) = self
            .done
            .iter()
            .next()
            .map(|one| (one, self.done.iter().skip(1)))
        else {
            return false;
        };
        let mut sums = first.clone();
        for other in others {
            sums.join(other);
        }
        values.extend(sums.means());
        let nanos = sums.nanos as f64;
        values.extend(sums.each.iter().map(|sum| {
            let turns = self.period.is_some() || sum.turns >= TURNS;
            if turns && sum.has_both_signs() {
                (sum.squares / nanos).sqrt()
            } else {
                f64::NAN
            }
        }));
        true
    }
}
