macro_rules! functions {
    ($($name:ident($($arg:ident),+) = $libm:ident;)+) => {
        $(
            #[inline]
            pub fn $name($($arg: f64),+) -> f64 {
                libm::$libm($($arg),+)
            }
        )+
    };
}

functions! {
    sin(x) = sin;
    cos(x) = cos;
    tan(x) = tan;
    asin(x) = asin;
    acos(x) = acos;
    atan(x) = atan;
    atan2(y, x) = atan2;
    sinh(x) = sinh;
    cosh(x) = cosh;
    tanh(x) = tanh;
    exp(x) = exp;
    exp_m1(x) = expm1;
    ln(x) = log;
    ln_1p(x) = log1p;
    log10(x) = log10;
    log2(x) = log2;
    pow(x, y) = pow;
    cbrt(x) = cbrt;
    hypot(x, y) = hypot;
    sqrt(x) = sqrt;
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::{E, PI};

    fn close(a: f64, b: f64) {
        assert!((a - b).abs() <= 1e-15 * b.abs().max(1.0), "{a} is not {b}");
    }

    #[test]
    fn known_values() {
        close(sin(PI / 6.0), 0.5);
        close(cos(PI / 3.0), 0.5);
        close(tan(PI / 4.0), 1.0);
        close(asin(1.0), PI / 2.0);
        close(acos(-1.0), PI);
        close(atan(1.0), PI / 4.0);
        close(atan2(-1.0, -1.0), -3.0 * PI / 4.0);
        close(exp(1.0), E);
        close(exp_m1(1e-10), 1.000_000_000_05e-10);
        close(ln(E), 1.0);
        close(ln_1p(1e-10), 9.999_999_999_5e-11);
        close(log10(1000.0), 3.0);
        close(log2(8.0), 3.0);
        close(pow(2.0, 0.5), std::f64::consts::SQRT_2);
        close(cbrt(27.0), 3.0);
        close(hypot(3.0, 4.0), 5.0);
        close(sqrt(2.0), std::f64::consts::SQRT_2);
        close(sinh(1.0), (E - 1.0 / E) / 2.0);
        close(cosh(1.0), (E + 1.0 / E) / 2.0);
        close(tanh(1.0), sinh(1.0) / cosh(1.0));
    }
}
