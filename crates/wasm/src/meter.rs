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

/// Neighbouring steps make a parabola, unless one of them is so many times as long as
/// the other. Then, rounding would count too much.
const ALIKE: f64 = 100.0;

/// What everything was at one moment.
pub struct Moment {
    pub time: u64,
    pub values: Vec<f64>,
}

/// Values during a piece of time in which nothing changes suddenly: how much those at
/// three moments count for it.
pub struct Piece<'a> {
    pub nanos: u64,
    weights: [f64; 3],
    /// At some moment before it or at its beginning, then in between or at its
    /// beginning, and at its end.
    values: [&'a [f64]; 3],
    /// Whether it begins at the first moment.
    is_whole: bool,
}

impl<'a> Piece<'a> {
    /// The parabola through three moments (Simpson's rule).
    fn whole([one, two, three]: [&'a Moment; 3]) -> Self {
        let [first, last] = [two.time - one.time, three.time - two.time].map(|nanos| nanos as f64);
        let sixth = (first + last) / 6.0;
        Self {
            nanos: three.time - one.time,
            weights: [
                sixth * (2.0 - last / first),
                sixth * (first + last) * (first + last) / (first * last),
                sixth * (2.0 - first / last),
            ],
            values: [&one.values, &two.values, &three.values],
            is_whole: true,
        }
    }

    /// The part of the same parabola after the second moment.
    fn rest([one, two, three]: [&'a Moment; 3]) -> Self {
        let [first, last] = [two.time - one.time, three.time - two.time].map(|nanos| nanos as f64);
        let sixth = last / 6.0;
        Self {
            nanos: three.time - two.time,
            weights: [
                -sixth * last * last / (first * (first + last)),
                sixth * (last + 3.0 * first) / first,
                sixth * (2.0 * last + 3.0 * first) / (first + last),
            ],
            values: [&one.values, &two.values, &three.values],
            is_whole: false,
        }
    }

    fn straight(from: &'a Moment, to: &'a Moment) -> Self {
        let nanos = to.time - from.time;
        Self {
            nanos,
            weights: [0.0, nanos as f64 / 2.0, nanos as f64 / 2.0],
            values: [&from.values, &from.values, &to.values],
            is_whole: false,
        }
    }
}

/// Follows everything that is averaged, step by step.
pub struct Course {
    /// A moment before the last piece ended, if nothing has changed suddenly since.
    earlier: Option<Moment>,
    /// The end of the last piece.
    begin: Moment,
    /// The first step after that. It waits for the next one.
    middle: Option<Moment>,
}

fn are_alike(one: &Moment, two: &Moment, three: &Moment) -> bool {
    let [first, last] = [two.time - one.time, three.time - two.time].map(|nanos| nanos as f64);
    first.max(last) <= ALIKE * first.min(last)
}

impl Course {
    pub fn new(begin: Moment) -> Self {
        Self {
            earlier: None,
            begin,
            middle: None,
        }
    }

    /// The last moment, if everything is counted until then.
    pub fn time(&self) -> Option<u64> {
        self.middle.is_none().then_some(self.begin.time)
    }

    /// One more step. `add` gets the pieces that are complete with it.
    /// `is_last`: nothing may wait for the step that follows.
    pub fn go_on(&mut self, now: Moment, is_last: bool, mut add: impl FnMut(&Piece)) {
        if now.time <= self.begin.time {
            return;
        }
        if let Some(middle) = self.middle.take() {
            if are_alike(&self.begin, &middle, &now) {
                add(&Piece::whole([&self.begin, &middle, &now]));
                (self.earlier, self.begin) = (Some(middle), now);
                return;
            }
            self.count(middle, &mut add);
        }
        if is_last {
            self.count(now, &mut add);
        } else {
            self.middle = Some(now);
        }
    }

    /// Counts a single step.
    fn count(&mut self, end: Moment, add: &mut impl FnMut(&Piece)) {
        let known = self.earlier.as_ref();
        let known = known.filter(|earlier| are_alike(earlier, &self.begin, &end));
        let piece = match known {
            Some(earlier) => Piece::rest([earlier, &self.begin, &end]),
            None => Piece::straight(&self.begin, &end),
        };
        add(&piece);
        self.earlier = Some(std::mem::replace(&mut self.begin, end));
    }
}

/// Adds up one or more values and their squares over time.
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

fn dot(weights: [f64; 3], values: [f64; 3]) -> f64 {
    let products = weights.iter().zip(values).map(|(one, other)| one * other);
    products.sum()
}

impl Sum {
    fn add(&mut self, piece: &Piece, values: [f64; 3]) {
        let [_, from, to] = values;
        self.area += dot(piece.weights, values);
        let squares = dot(piece.weights, values.map(|value| value * value));
        let is_straight = piece.weights[0] == 0.0;
        // After a high peak, the parabola of the squares may be below zero.
        self.squares += if is_straight || squares < 0.0 {
            piece.nanos as f64 * (from * from + from * to + to * to) / 3.0
        } else {
            squares
        };
        if piece.is_whole {
            self.see(values[0], from);
        }
        self.see(from, to);
    }

    fn see(&mut self, from: f64, to: f64) {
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

    pub fn add(&mut self, piece: &Piece) {
        self.nanos += piece.nanos;
        let [one, two, three] = piece.values;
        let values = one.iter().zip(two).zip(three);
        for (sum, ((one, two), three)) in self.each.iter_mut().zip(values) {
            sum.add(piece, [*one, *two, *three]);
        }
    }

    pub fn join(&mut self, other: &Self) {
        self.nanos += other.nanos;
        for (sum, other) in self.each.iter_mut().zip(&other.each) {
            sum.join(other);
        }
    }

    pub fn means(&self) -> impl Iterator<Item = f64> + '_ {
        let nanos = self.nanos as f64;
        self.each.iter().map(move |sum| sum.area / nanos)
    }

    /// Means of the squares.
    pub fn squares(&self) -> impl Iterator<Item = f64> + '_ {
        let nanos = self.nanos as f64;
        self.each.iter().map(move |sum| sum.squares / nanos)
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

    /// What follows until this time, which must not be later than `ends`.
    pub fn add(&mut self, time: u64, sums: &Sums) {
        self.now.join(sums);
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
        values.extend(sums.each.iter().zip(sums.squares()).map(|(sum, square)| {
            let turns = self.period.is_some() || sum.turns >= TURNS;
            if turns && sum.has_both_signs() {
                square.sqrt()
            } else {
                f64::NAN
            }
        }));
        true
    }
}
