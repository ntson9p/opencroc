//! Everything that changes while a circuit runs, and how it is saved.

use crate::network::{Digital, Means, Network, Ties, View, LARGEST_LEAK, LEAK};
use crate::solver::Orders;
use lab_num::sparse::Order;
use std::rc::Rc;

/// The circuit at one moment. Cheap to copy, because rarely changing data is
/// shared.
#[derive(Clone)]
pub struct State {
    /// Nanoseconds since the start.
    pub time: u64,
    /// How long the next step should be.
    pub next_step: u64,
    /// Steps in a row that were too coarse although they were the shortest.
    pub coarse: u32,
    pub x: Vec<f64>,
    /// Rate of change of each `x`, for a good guess in the next step.
    pub trend: Vec<f64>,
    /// 1 if `trend` is known, 0 after a sudden change.
    pub smooth: u32,
    /// The solver's `signs` when the circuit was last found to be stable, or 0.
    pub signs: u64,
    pub z: Vec<f64>,
    /// Largest recent size of each `z`, to judge errors.
    pub peaks: Vec<f64>,
    /// Rate of change of each `z`. Follows from the values above.
    pub rates: Vec<f64>,
    /// Follows from the values above.
    pub flows: Vec<f64>,
    pub digital: Rc<Digital>,
    /// Follows from `digital`.
    pub ties: Rc<Ties>,
    /// Kept, because they affect the last digits.
    pub orders: Orders,
    pub averaging: Rc<Averaging>,
    pub balance: Balance,
    /// Leakage of every node, in siemens. Usually `LEAK`; see `solve_hard`.
    pub leak: f64,
}

/// Periods over which meters average.
#[derive(Clone, Debug, PartialEq)]
pub struct Averaging {
    /// Periods are counted from here.
    pub origin: u64,
    /// Length in nanoseconds; need not be a whole number.
    pub period: f64,
    pub finished: u64,
    /// Means over the last finished period.
    pub means: Vec<f64>,
}

impl Averaging {
    pub fn starts(&self) -> u64 {
        self.origin + (self.finished as f64 * self.period + 0.5) as u64
    }

    pub fn ends(&self) -> u64 {
        self.origin + ((self.finished + 1) as f64 * self.period + 0.5) as u64
    }
}

/// Compares energy stored with energy that flowed into the stores.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Balance {
    pub missing: f64,
    /// Energy moved by all parts together.
    pub moved: f64,
    /// Largest energy that was stored so far.
    pub stored: f64,
}

impl Balance {
    pub fn holds(&self) -> bool {
        self.missing.abs() <= 1e-3 * (self.moved + self.stored) + 1e-12
    }
}

impl State {
    pub fn view(&self) -> View<'_> {
        View {
            x: &self.x,
            z: &self.z,
            flows: &self.flows,
            digital: &self.digital,
            means: Means {
                finished: &self.averaging.means,
                any_finished: self.averaging.finished > 0,
                elapsed: self.time.saturating_sub(self.averaging.starts()) as f64 / 1e9,
            },
        }
    }

    /// Writes or reads everything that does not follow from something else.
    fn visit(&mut self, words: &mut impl Words) -> Option<()> {
        words.whole(&mut self.time)?;
        words.whole(&mut self.next_step)?;
        words.small(&mut self.coarse)?;
        words.small(&mut self.smooth)?;
        words.whole(&mut self.signs)?;
        for list in [&mut self.x, &mut self.trend, &mut self.z, &mut self.peaks] {
            words.numbers(list)?;
        }
        let digital = Rc::make_mut(&mut self.digital);
        for list in [
            &mut digital.modes,
            &mut digital.sense,
            &mut digital.memory,
            &mut digital.broken,
        ] {
            for item in list {
                words.small(item)?;
            }
        }
        for item in digital.planned.iter_mut().chain(&mut digital.breaks) {
            words.whole(item)?;
        }
        words.numbers(&mut digital.phases)?;
        let averaging = Rc::make_mut(&mut self.averaging);
        words.whole(&mut averaging.origin)?;
        words.number(&mut averaging.period)?;
        words.whole(&mut averaging.finished)?;
        words.numbers(&mut averaging.means)?;
        words.number(&mut self.balance.missing)?;
        words.number(&mut self.balance.moved)?;
        words.number(&mut self.balance.stored)?;
        words.number(&mut self.leak)?;
        for known in &mut self.orders {
            let mut order = Order::clone(known.as_deref().unwrap_or(&Order::default()));
            words.places(&mut order.rows)?;
            words.places(&mut order.columns)?;
            *known = (!order.rows.is_empty()).then(|| Rc::new(order));
        }
        Some(())
    }

    pub fn save(&self) -> Vec<u8> {
        let mut writer = Writer(Vec::new());
        // Writing cannot fail.
        let _ = self.clone().visit(&mut writer);
        writer.0
    }

    /// Reads a state that belongs to the same network as `self`.
    pub fn load(&self, bytes: &[u8]) -> Option<Self> {
        let mut state = self.clone();
        let mut reader = Reader(bytes);
        state.visit(&mut reader)?;
        reader.0.is_empty().then_some(state)
    }

    /// True if all flags have values that the network knows.
    pub fn fits(&self, net: &Network) -> bool {
        let digital = &self.digital;
        let binary = |list: &[u32]| list.iter().all(|flag| *flag <= 1);
        let ratings = |part: usize| net.parts[part].ratings.len() as u32;
        digital.modes.iter().all(|mode| *mode <= 2)
            && binary(&digital.sense)
            && digital.modes.first() == Some(&1)
            && digital.sense.first() == Some(&1)
            && (0..net.parts.len()).all(|part| digital.broken[part] <= ratings(part))
            && self.averaging.period > 0.0
            && self.next_step > 0
            && (LEAK..=LARGEST_LEAK).contains(&self.leak)
    }
}

trait Words {
    fn whole(&mut self, value: &mut u64) -> Option<()>;

    fn small(&mut self, value: &mut u32) -> Option<()> {
        let mut wide = u64::from(*value);
        self.whole(&mut wide)?;
        *value = wide.try_into().ok()?;
        Some(())
    }

    fn number(&mut self, value: &mut f64) -> Option<()> {
        let mut bits = value.to_bits();
        self.whole(&mut bits)?;
        *value = f64::from_bits(bits);
        value.is_finite().then_some(())
    }

    fn numbers(&mut self, list: &mut [f64]) -> Option<()> {
        list.iter_mut().try_for_each(|value| self.number(value))
    }

    /// A list whose length is saved too.
    fn places(&mut self, list: &mut Vec<usize>) -> Option<()> {
        let mut length = list.len() as u64;
        self.whole(&mut length)?;
        list.resize(usize::try_from(length).ok().filter(|n| *n < 1 << 20)?, 0);
        for item in list {
            let mut wide = *item as u64;
            self.whole(&mut wide)?;
            *item = wide.try_into().ok()?;
        }
        Some(())
    }
}

struct Writer(Vec<u8>);

impl Words for Writer {
    fn whole(&mut self, value: &mut u64) -> Option<()> {
        self.0.extend(value.to_le_bytes());
        Some(())
    }
}

struct Reader<'a>(&'a [u8]);

impl Words for Reader<'_> {
    fn whole(&mut self, value: &mut u64) -> Option<()> {
        let (word, rest) = self.0.split_first_chunk()?;
        *value = u64::from_le_bytes(*word);
        self.0 = rest;
        Some(())
    }
}
