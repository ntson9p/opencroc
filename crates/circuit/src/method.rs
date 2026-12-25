//! The time method: ESDIRK3(2)4L[2]SA by Kennedy and Carpenter.
//!
//! Each step solves the circuit at three moments. The method is of third order
//! and damps very fast changes instead of ringing (it is "L-stable"). That
//! matters here: supplies and switches have almost no resistance, so nearly
//! every capacitor circuit contains changes much faster than the step.
//!
//! The coefficients below follow from the order conditions, which the test
//! checks. Decision 0002 compares the method with others.

pub const STAGES: usize = 4;

/// Diagonal coefficient: the middle root of 6γ³ − 18γ² + 9γ − 1 = 0.
pub const GAMMA: f64 = 0.435_866_521_508_459;

/// When each stage happens, as a part of the step.
pub const TIMES: [f64; STAGES] = [0.0, 2.0 * GAMMA, 0.6, 1.0];

/// Weights of the earlier rates in each stage. The last row is the result.
pub const WEIGHTS: [[f64; 3]; STAGES] = [
    [0.0, 0.0, 0.0],
    [GAMMA, 0.0, 0.0],
    [0.257_648_246_066_427_2, -0.093_514_767_574_886_25, 0.0],
    [
        0.187_641_024_346_723_83,
        -0.595_297_473_576_955,
        0.971_789_927_721_772_1,
    ],
];

/// Difference between the result and one of second order: the error estimate.
pub const ERROR: [f64; STAGES] = [
    0.027_099_261_876_665_315,
    0.110_135_209_692_015_86,
    -0.103_064_925_201_384_57,
    -0.034_169_546_367_296_6,
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn meets_the_order_conditions() {
        let full = |stage: usize| {
            let mut row = [0.0; STAGES];
            row[..3].copy_from_slice(&WEIGHTS[stage]);
            if stage > 0 {
                row[stage] = GAMMA;
            }
            row
        };
        let sum = |row: [f64; STAGES], f: &dyn Fn(usize) -> f64| -> f64 {
            row.iter().enumerate().map(|(i, w)| w * f(i)).sum()
        };
        let close = |a: f64, b: f64| assert!((a - b).abs() < 1e-15, "{a} is not {b}");
        for (stage, time) in TIMES.iter().enumerate() {
            close(sum(full(stage), &|_| 1.0), *time);
        }
        let result = full(3);
        close(sum(result, &|i| TIMES[i]), 1.0 / 2.0);
        close(sum(result, &|i| TIMES[i] * TIMES[i]), 1.0 / 3.0);
        close(sum(result, &|i| sum(full(i), &|j| TIMES[j])), 1.0 / 6.0);
        // The estimate compares with a method of second order.
        close(sum(ERROR, &|_| 1.0), 0.0);
        close(sum(ERROR, &|i| TIMES[i]), 0.0);
        assert!(sum(ERROR, &|i| TIMES[i] * TIMES[i]).abs() > 0.01);
    }
}
