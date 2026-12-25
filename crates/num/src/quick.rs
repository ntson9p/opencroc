//! An exponential function for places where it is calculated millions of times
//! per second.

use crate::exp;
use std::f64::consts::LN_2;

/// The table has this many values for each doubling.
const PARTS: usize = 64;
/// e to the power of j ln 2 / 64.
const TABLE: [f64; PARTS] = {
    let mut table = [1.0; PARTS];
    let mut j = 1;
    while j < PARTS {
        // 1 + x (1 + x/2 (1 + x/3 …)), from the innermost bracket.
        let x = j as f64 * LN_2 / PARTS as f64;
        let mut n = 24;
        let mut sum = 1.0;
        while n > 0 {
            sum = 1.0 + x / n as f64 * sum;
            n -= 1;
        }
        table[j] = sum;
        j += 1;
    }
    table
};
/// ln 2 in two parts. The first has so few digits that its multiples are exact.
const LN_2_HIGH: f64 = f64::from_bits(0x3fe6_2e42_fee0_0000);
const LN_2_LOW: f64 = f64::from_bits(0x3dea_39ef_3579_3c76);
/// After adding this number, the last bits are the nearest whole number.
const WHOLE: f64 = 1.5 * (1u64 << 52) as f64;
/// Within this range, the result is an ordinary number.
const RANGE: f64 = 700.0;

/// Like `exp`, with fewer operations. The relative error is below 10⁻¹⁵.
#[inline(always)]
pub fn exp_quick(x: f64) -> f64 {
    if x.abs() < RANGE {
        // x = (whole / 64) ln 2 + r, where r is at most 0.0055.
        let shifted = x * (PARTS as f64 / LN_2) + WHOLE;
        let whole = shifted - WHOLE;
        let index = shifted.to_bits() as i32;
        let r = x - whole * (LN_2_HIGH / PARTS as f64) - whole * (LN_2_LOW / PARTS as f64);
        let rest = r + r * r * (0.5 + r * (1.0 / 6.0 + r * (1.0 / 24.0 + r * (1.0 / 120.0))));
        let known = TABLE[index as usize % PARTS];
        let doublings = i64::from(index >> 6) + 1023;
        f64::from_bits((doublings as u64) << 52) * (known + known * rest)
    } else {
        exp(x)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Rng;

    #[test]
    fn agrees_with_the_exact_function() {
        let mut rng = Rng::new(1);
        let mut worst = 0.0f64;
        for range in [1e-9, 0.01, 1.0, 40.0, 699.0, 760.0] {
            for _ in 0..100_000 {
                let x = range * (2.0 * rng.next_f64() - 1.0);
                worst = worst.max((exp_quick(x) / exp(x) - 1.0).abs());
            }
        }
        assert!(worst < 1e-15, "{worst:e}");
        assert_eq!(exp_quick(0.0).to_bits(), 1.0f64.to_bits());
        assert!(exp_quick(f64::NAN).is_nan());
        assert!(exp_quick(f64::INFINITY) > f64::MAX);
        assert_eq!(exp_quick(-1e9).to_bits(), 0);
    }

    /// Newton's method needs a function that never falls.
    #[test]
    fn never_falls() {
        let mut last = 0.0;
        for step in 0..400_000 {
            let now = exp_quick(f64::from(step) * 1e-4 - 20.0);
            assert!(now >= last);
            last = now;
        }
    }
}
