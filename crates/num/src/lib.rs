//! Maths that gives identical results on every device.
//!
//! Browsers and operating systems may round `sin`, `exp` and similar functions
//! differently. Engines must use the functions here instead, so that a shared
//! lab shows the same numbers everywhere.

mod functions;
mod rng;
pub mod selftest;
pub mod sparse;

pub use functions::*;
pub use rng::Rng;
