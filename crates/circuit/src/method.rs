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

/// Turns the result into one of fourth order for circuits without curved parts.
/// The method itself takes a little energy out of every free oscillation: 0.006%
/// in each cycle. With this it is two thousand times less.
///
/// The correction joins the next step, whose solutions damp it like everything
/// else. So the method stays stable without any further solution. For free
/// oscillations that are far too fast for the step it would be too strong, so it
/// must not be larger than the error estimate.
pub const CORRECTION: [f64; STAGES] = [
    0.032_066_739_245_770_5,
    0.552_012_366_014_173_6,
    -0.257_179_214_128_599_56,
    -0.326_899_891_131_344_5,
];

/// Guesses the solution of a stage from what is known: the solution at the start,
/// its rate of change times the step, and the first two stages.
pub struct Guesses {
    /// Used if the rate of change is known. Rows belong to stages.
    pub smooth: [[f64; 4]; STAGES],
    /// Used after a sudden change.
    pub rough: [[f64; 4]; STAGES],
}

pub const GUESSES: Guesses = {
    let [_, c, d, _] = TIMES;
    // Highest powers of the curve through both stages.
    let cubic = 1.0 / (c - d);
    Guesses {
        smooth: [
            [1.0, 0.0, 0.0, 0.0],
            [1.0, c, 0.0, 0.0],
            [1.0 - d * d / (c * c), d - d * d / c, d * d / (c * c), 0.0],
            {
                // x = start + rate × t + a t² + b t³ with t = 1.
                let first = (1.0 + (1.0 - c) * cubic) / (c * c);
                let second = -(1.0 - c) * cubic / (d * d);
                [
                    1.0 - first - second,
                    1.0 - first * c - second * d,
                    first,
                    second,
                ]
            },
        ],
        rough: [
            [1.0, 0.0, 0.0, 0.0],
            [1.0, 0.0, 0.0, 0.0],
            [1.0 - d / c, 0.0, d / c, 0.0],
            {
                // The parabola through start, first and second stage.
                let first = (1.0 - d) / (c * (c - d));
                let second = (1.0 - c) / (d * (d - c));
                [1.0 - first - second, 0.0, first, second]
            },
        ],
    }
};

/// Rate of change at the end of a step, times the step, from the solutions at
/// its start, in the second stage and at its end.
pub const TREND: [f64; 3] = {
    let d = TIMES[2];
    [(1.0 - d) / d, -1.0 / (d * (1.0 - d)), (2.0 - d) / (1.0 - d)]
};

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
        // The correction keeps the third order and adds what is missing to the
        // fourth in linear circuits.
        let second = |i: usize| sum(full(i), &|j| TIMES[j]);
        let third = |i: usize| sum(full(i), &second);
        close(sum(CORRECTION, &|_| 1.0), 0.0);
        close(sum(CORRECTION, &|i| TIMES[i]), 0.0);
        close(sum(CORRECTION, &|i| TIMES[i] * TIMES[i]), 0.0);
        close(sum(CORRECTION, &second), 0.0);
        close(sum(result, &third) + sum(CORRECTION, &third), 1.0 / 24.0);
    }

    #[test]
    fn guesses_are_exact_for_simple_curves() {
        let close = |a: f64, b: f64| assert!((a - b).abs() < 1e-14, "{a} is not {b}");
        // The curve 2 + 3 t^power, whose rate at the start is 0 or 3.
        for power in 0..=3i32 {
            let curve = |t: f64| 2.0 + 3.0 * (0..power).fold(1.0, |product, _| product * t);
            let rate = if power == 1 { 3.0 } else { 0.0 };
            let known = [curve(0.0), rate, curve(TIMES[1]), curve(TIMES[2])];
            let guess = |row: [f64; 4]| row.iter().zip(known).map(|(w, x)| w * x).sum::<f64>();
            for (stage, time) in (0i32..).zip(TIMES).skip(1) {
                if power <= stage {
                    close(guess(GUESSES.smooth[stage as usize]), curve(time));
                }
                if power < stage {
                    close(guess(GUESSES.rough[stage as usize]), curve(time));
                }
            }
            if power <= 2 {
                let known = [curve(0.0), curve(TIMES[2]), curve(1.0)];
                let trend = TREND.iter().zip(known).map(|(w, x)| w * x).sum::<f64>();
                close(trend, 3.0 * f64::from(power));
            }
        }
    }
}
