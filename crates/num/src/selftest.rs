//! Calculations whose exact bits are compared between devices.
//!
//! The double pendulum is chaotic: a difference in the last binary digit grows
//! until the results no longer match. That makes it a sensitive test.

use crate::{
    acos, asin, atan, atan2, cbrt, cos, cosh, exp, exp_m1, hypot, ln, ln_1p, log10, log2, pow, sin,
    sinh, sqrt, tan, tanh, Rng,
};

/// FNV-1a, used only to compare results. Not suitable for security.
#[derive(Clone, Debug)]
pub struct BitHash(u64);

impl Default for BitHash {
    fn default() -> Self {
        Self(0xcbf2_9ce4_8422_2325)
    }
}

impl BitHash {
    pub fn add_bytes(&mut self, bytes: &[u8]) {
        for byte in bytes {
            self.0 = (self.0 ^ u64::from(*byte)).wrapping_mul(0x0000_0100_0000_01b3);
        }
    }

    pub fn add(&mut self, x: f64) {
        // Different devices may use different bit patterns for "not a number".
        let bits = if x.is_nan() { u64::MAX } else { x.to_bits() };
        self.add_bytes(&bits.to_le_bytes());
    }

    pub fn finish(&self) -> u64 {
        self.0
    }
}

/// Hash of every maths function at `count` random points.
pub fn functions(count: u32) -> u64 {
    let mut rng = Rng::new(2026);
    let mut hash = BitHash::default();
    for _ in 0..count {
        let unit = rng.next_f64() * 2.0 - 1.0;
        let wide = unit * 700.0;
        let positive = exp(wide);
        for x in [
            sin(wide),
            cos(wide),
            tan(wide),
            asin(unit),
            acos(unit),
            atan(wide),
            atan2(unit, wide),
            sinh(wide),
            cosh(wide),
            tanh(unit),
            positive,
            exp_m1(unit),
            ln(positive),
            ln_1p(unit),
            log10(positive),
            log2(positive),
            pow(positive, unit),
            cbrt(wide),
            hypot(unit, wide),
            sqrt(positive),
        ] {
            hash.add(x);
        }
    }
    hash.finish()
}

/// Angles and speeds of a double pendulum (equal 1 m rods and 1 kg masses).
type State = [f64; 4];

fn slope([a1, a2, w1, w2]: State) -> State {
    const G: f64 = 9.81;
    let d = a1 - a2;
    let (s, c) = (sin(d), cos(d));
    let den = 3.0 - cos(2.0 * d);
    let acc1 =
        (-3.0 * G * sin(a1) - G * sin(a1 - 2.0 * a2) - 2.0 * s * (w2 * w2 + w1 * w1 * c)) / den;
    let acc2 = (2.0 * s * (2.0 * w1 * w1 + 2.0 * G * cos(a1) + w2 * w2 * c)) / den;
    [w1, w2, acc1, acc2]
}

fn step(y: State, h: f64) -> State {
    let shift = |k: State, f: f64| -> State { std::array::from_fn(|i| y[i] + k[i] * f) };
    let k1 = slope(y);
    let k2 = slope(shift(k1, h / 2.0));
    let k3 = slope(shift(k2, h / 2.0));
    let k4 = slope(shift(k3, h));
    std::array::from_fn(|i| y[i] + h / 6.0 * (k1[i] + 2.0 * k2[i] + 2.0 * k3[i] + k4[i]))
}

/// Hash of a double pendulum's path over `steps` steps of 1 ms.
pub fn pendulum(steps: u32) -> u64 {
    pendulum_from(2.0, steps)
}

fn pendulum_from(start: f64, steps: u32) -> u64 {
    let mut y = [start, 2.5, 0.0, 0.0];
    let mut hash = BitHash::default();
    for i in 0..steps {
        y = step(y, 1e-3);
        if i % 100 == 99 {
            y.iter().for_each(|v| hash.add(*v));
        }
    }
    y.iter().for_each(|v| hash.add(*v));
    hash.finish()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_equations_conserve_energy() {
        let energy = |[a1, a2, w1, w2]: State| {
            w1 * w1 + 0.5 * w2 * w2 + w1 * w2 * cos(a1 - a2) - 9.81 * (2.0 * cos(a1) + cos(a2))
        };
        let mut y = [2.0, 2.5, 0.0, 0.0];
        let before = energy(y);
        for _ in 0..10_000 {
            y = step(y, 1e-3);
        }
        assert!((energy(y) - before).abs() < 1e-4, "{}", energy(y) - before);
    }

    #[test]
    fn one_changed_digit_is_noticed() {
        assert_ne!(
            pendulum_from(2.0, 5_000),
            pendulum_from(f64::from_bits(2.0f64.to_bits() + 1), 5_000)
        );
    }
}
