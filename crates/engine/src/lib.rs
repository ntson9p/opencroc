//! The interface that every engine implements (spec 02, "Engine interface").
//!
//! Three promises make results repeatable:
//!
//! 1. Time is a whole number of nanoseconds, so adding it up never rounds.
//! 2. The size of the requests does not matter: `advance(a)` then `advance(b)`
//!    gives exactly the same bits as `advance(a + b)`. Fast and slow devices
//!    ask for different amounts per frame, but must agree on the result.
//! 3. If an engine cannot answer, it returns an error. It never guesses.
//!
//! `conformance::check` tests these promises for any engine.

#[cfg(any(test, feature = "conformance"))]
pub mod conformance;
mod error;
mod notice;
mod scene;

pub use error::{EngineError, ErrorCode};
pub use notice::{Notice, NoticeCode};
pub use scene::{PartInput, SceneInput, Value};

use serde::Serialize;

/// Simulated time in whole nanoseconds.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord)]
pub struct Nanos(pub u64);

impl Nanos {
    pub fn seconds(self) -> f64 {
        self.0 as f64 / 1e9
    }
}

/// Points to one quantity. Only valid until the next `apply`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct QuantityId(pub usize);

/// How far a number can be trusted (spec 11).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Grade {
    Checked,
    TrendOnly,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Explanation {
    pub grade: Grade,
    /// Largest expected error, in the quantity's own unit.
    pub tolerance: Option<f64>,
    /// SI unit, such as "m" or "A".
    pub unit: &'static str,
    pub method: &'static str,
    pub sources: Vec<&'static str>,
}

pub trait Engine {
    /// Replaces the scene while running. Parts that still exist keep their
    /// state. Applying an unchanged scene changes nothing. Edits at the same
    /// moment act together: only the last scene counts. If it cannot be applied,
    /// the engine stays as it was.
    fn apply(&mut self, scene: &SceneInput) -> Result<(), EngineError>;

    /// Moves simulated time forward. See the promises above.
    fn advance(&mut self, by: Nanos) -> Result<(), EngineError>;

    /// The same, but may stop earlier after about this many steps of calculation.
    /// `time` tells how far it came: always a little, if `by` is not zero. So one
    /// call never takes long, however fast something changes. With 0, it stops at
    /// the end of the next step. Engines that need no steps never stop earlier.
    fn advance_within(&mut self, by: Nanos, steps: u32) -> Result<(), EngineError> {
        let _ = steps;
        self.advance(by)
    }

    fn time(&self) -> Nanos;

    /// Whether the present moment is the end of a step. The steps do not depend on
    /// how the caller divides time, so these moments are the same on every device.
    fn is_step(&self) -> bool {
        false
    }

    /// Whether something changed suddenly at this moment, such as a square wave.
    /// `read_before` then gives the values that everything had until now.
    fn has_jumped(&self) -> bool {
        false
    }

    /// The value just before a sudden change at this moment.
    fn read_before(&self, quantity: QuantityId) -> Result<f64, EngineError> {
        self.read(quantity)
    }

    /// Nanoseconds after which the slowest supply or clock repeats, if there is one.
    fn period(&self) -> Option<f64> {
        None
    }

    /// Finds a quantity such as `lamp1.current`.
    fn find(&self, quantity: &str) -> Result<QuantityId, EngineError>;

    /// Returns a value in SI units. Never returns "not a number".
    fn read(&self, quantity: QuantityId) -> Result<f64, EngineError>;

    /// The exact state, as bytes that `restore` understands. If another edit
    /// follows at the same moment, the restored engine no longer knows what was
    /// before the first one.
    fn snapshot(&self) -> Vec<u8>;

    /// Returns to a snapshot taken from the same scene.
    fn restore(&mut self, snapshot: &[u8]) -> Result<(), EngineError>;

    fn explain(&self, quantity: &str) -> Result<Explanation, EngineError>;

    /// Hints about the present state, such as "short circuit". They never stop
    /// the lab.
    fn notices(&self) -> Vec<Notice> {
        Vec::new()
    }
}

pub trait Load: Engine + Sized {
    fn load(scene: &SceneInput) -> Result<Self, EngineError>;
}
