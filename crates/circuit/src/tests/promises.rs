//! The promises that every engine makes (`lab_engine::conformance`).

use super::*;
use lab_engine::conformance::check;

fn rectifier() -> SceneInput {
    short(
        json!([
            ["s", "acSupply"],
            ["d", "diode"],
            ["c", "electrolyticCapacitor"],
            ["r", "resistor", {"resistance": 220}],
            ["v", "voltmeter"]
        ]),
        &[
            "s.plus d.anode",
            "d.cathode c.plus r.a v.a",
            "s.minus c.minus r.b v.b",
        ],
    )
}

#[test]
fn a_rectifier_keeps_the_engine_promises() {
    let quantities = [
        "c.voltage",
        "d.current",
        "v.rmsVoltage",
        "s.energy",
        "r.aPotential",
    ];
    check::<CircuitEngine>(&rectifier(), &quantities, Nanos(123_456_789));
}

fn logic_and_relays() -> SceneInput {
    short(
        json!([
            ["k", "clock", {"frequency": 87}],
            ["n", "binaryCounter"],
            ["t", "npn"],
            ["r", "resistor", {"resistance": 1000}],
            ["y", "relaySpdt"],
            ["b", "battery"],
            ["d", "diode"],
            ["l", "lamp"],
            ["g", "ground"]
        ]),
        &[
            "k.out n.clock",
            "n.q1 r.a",
            "r.b t.base",
            "t.collector y.coilB d.anode",
            "b.plus y.coilA d.cathode y.common",
            "y.a l.a",
            "l.b t.emitter b.minus g.point",
        ],
    )
}

#[test]
fn logic_and_relays_keep_the_engine_promises() {
    let quantities = [
        "n.count",
        "y.attracted",
        "y.coilCurrent",
        "l.temperature",
        "g.current",
    ];
    check::<CircuitEngine>(&logic_and_relays(), &quantities, Nanos(210_000_000));
}

fn chips() -> SceneInput {
    short(
        json!([
            ["b", "battery", {"voltage": 9}],
            ["i", "timer555"],
            ["r1", "resistor", {"resistance": 10_000}],
            ["r2", "resistor", {"resistance": 47_000}],
            ["c", "capacitor", {"capacitance": 1e-7}],
            ["o", "opAmp"],
            ["q", "opAmpIdeal"],
            ["r3", "resistor", {"resistance": 10_000}],
            ["g", "ground"]
        ]),
        &[
            "b.plus i.vcc r1.a",
            "r1.b i.discharge r2.a",
            "r2.b i.threshold i.trigger c.a o.inPlus q.inPlus",
            "b.minus i.gnd c.b g.point r3.b",
            "o.out o.inMinus",
            "q.out q.inMinus r3.a",
        ],
    )
}

#[test]
fn chips_keep_the_engine_promises() {
    let quantities = ["i.out", "c.voltage", "o.outputVoltage", "q.outputVoltage"];
    check::<CircuitEngine>(&chips(), &quantities, Nanos(23_456_789));
}

/// Damage is noticed. Even a snapshot that somebody has forged neither crashes the
/// engine nor keeps it busy for ever.
#[test]
fn damaged_snapshots_do_no_harm() {
    let mut random = random::Random(1);
    let mut accepted = 0;
    for scene in [rectifier(), logic_and_relays(), chips()] {
        let mut engine = load(&scene);
        run(&mut engine, 0.0123);
        let good = engine.snapshot();
        for round in 0..3000 {
            let mut bad = good.clone();
            let at = random.below(bad.len() - 8);
            bad[at] ^= 1 << random.below(8);
            assert_eq!(
                engine.restore(&bad).unwrap_err().code,
                ErrorCode::BadSnapshot
            );
            // Whole numbers of 8 bytes follow the version.
            let word = 1 + at / 8 * 8;
            let Some(place) = bad[..good.len() - 8].get_mut(word..word + 8) else {
                continue;
            };
            let strange = [0, 1, u64::MAX, 1 << 40, random.next()][random.below(5)];
            let number = [1e300, -1e300, 1e12, -1.0, 1e-300][random.below(5)];
            let value = if round % 2 == 0 {
                strange
            } else {
                f64::to_bits(number)
            };
            place.copy_from_slice(&value.to_le_bytes());
            let whole = bad.len() - 8;
            let sum = crate::check_sum(&bad[..whole]);
            bad[whole..].copy_from_slice(&sum.to_le_bytes());
            if engine.restore(&bad).is_ok() {
                accepted += 1;
                let _ = engine.advance_within(Nanos(1_000_000), 20);
                let _ = engine.snapshot();
            }
            engine.restore(&good).unwrap();
        }
    }
    assert!(accepted > 1000);
}
