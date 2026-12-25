//! Single rules of spec 04a that are easy to break without noticing.

use super::*;
use lab_engine::NoticeCode;

#[test]
fn voltmeters_are_only_large_resistors() {
    let between = |ohms: f64, wires: &[&str]| {
        let meter = json!({"internalResistance": ohms});
        load(&short(
            json!([
                ["b", "battery", {"voltage": 6}],
                ["c", "cell"],
                ["v", "voltmeter", meter],
                ["w", "voltmeter", meter]
            ]),
            wires,
        ))
    };
    for ohms in [1e4, 1e7, 1e12] {
        // Two in series share the voltage.
        let engine = between(ohms, &["b.plus v.a", "v.b w.a", "w.b b.minus"]);
        close(value(&engine, "v.voltage"), 3.0, 1e-5);
        close(value(&engine, "w.voltage"), 3.0, 1e-5);
        close(value(&engine, "w.aCurrent"), 3.0 / ohms, 1e-5);
        assert_eq!(engine.explain("v.voltage").unwrap().grade, Grade::Checked);
        // With one free lead, or between two separate circuits, nothing can flow.
        for wires in [&["b.plus v.a"][..], &["b.plus v.a", "v.b c.plus"]] {
            let engine = between(ohms, wires);
            assert!(value(&engine, "v.voltage").abs() < 1e-4);
            assert!(value(&engine, "b.current").abs() < 1e-10);
        }
    }
    // The second lead of the pair joins the circuits.
    let engine = between(
        1e12,
        &["b.plus v.a", "v.b c.plus", "b.minus w.a", "w.b c.minus"],
    );
    close(value(&engine, "v.voltage"), 2.25, 1e-5);
    close(value(&engine, "w.voltage"), -2.25, 1e-5);
}

#[test]
fn energy_counts_charge_that_moves_at_once() {
    let mut scene = short(
        json!([
            ["b", "battery", {"voltage": 6, "internalResistance": 0}],
            ["s", "switch"],
            ["j", "joulemeter"],
            ["c", "capacitor", {"capacitance": 1e-3}],
            ["d", "capacitor", {"capacitance": 1e-3}]
        ]),
        &["b.plus s.a", "s.b c.a", "c.b b.minus"],
    );
    let mut engine = load(&scene);
    run(&mut engine, 0.01);
    edit(&mut scene, "s", "closed", Value::Flag(true));
    engine.apply(&scene).unwrap();
    // A contact has 1 mΩ, so this takes 1 µs.
    run(&mut engine, 0.01);
    close(value(&engine, "b.energy"), 36e-3, 1e-4);
    close(value(&engine, "c.energy"), 18e-3, 1e-6);
    // Without any resistance, at once. The supply gives CV², the capacitor
    // stores half of it.
    let direct = short(
        json!([
            ["b", "battery", {"voltage": 6, "internalResistance": 0}],
            ["c", "capacitor", {"capacitance": 1e-3}]
        ]),
        &["b.plus c.a", "c.b b.minus"],
    );
    let engine = load(&direct);
    close(value(&engine, "b.energy"), 36e-3, 1e-6);
    close(value(&engine, "c.energy"), 18e-3, 1e-6);
}

#[test]
fn a_chip_works_from_exactly_1_5_v() {
    for (volts, works) in [(1.5, true), (1.4999, false)] {
        let mut scene = short(
            json!([
                ["s", "dcSupply", {"voltage": volts, "internalResistance": 0}],
                ["n", "not"]
            ]),
            &["s.plus n.vcc", "s.minus n.gnd n.in1"],
        );
        scene
            .settings
            .insert("wiredLogicSupply".into(), Value::Flag(true));
        let engine = load(&scene);
        assert_eq!(value(&engine, "n.out") > 0.0, works, "{volts} V");
    }
}

#[test]
fn inputs_that_are_high_at_the_start_have_not_just_risen() {
    // Three inverters in a ring never settle. The clock elsewhere is high.
    let with_ring = json!([
        ["n1", "not"],
        ["n2", "not"],
        ["n3", "not"],
        ["h", "logicInput", {"high": true}],
        ["c", "binaryCounter"],
        ["t", "tFlipFlop"]
    ]);
    let wires = [
        "n1.out n2.in1",
        "n2.out n3.in1",
        "n3.out n1.in1",
        "h.out c.clock t.clock t.toggle",
    ];
    let mut engine = load(&short(with_ring, &wires));
    for _ in 0..2 {
        assert!(value(&engine, "c.count") < 0.5);
        assert!(value(&engine, "t.q") < 0.5);
        run(&mut engine, 1e-6);
    }
    // The same for a counter that is added later.
    let mut engine = load(&short(json!([["h", "logicInput", {"high": true}]]), &[]));
    run(&mut engine, 0.01);
    let added = short(
        json!([
            ["h", "logicInput", {"high": true}],
            ["c", "binaryCounter"]
        ]),
        &["h.out c.clock"],
    );
    engine.apply(&added).unwrap();
    run(&mut engine, 0.01);
    assert!(value(&engine, "c.count") < 0.5);
}

/// A swinging circuit without resistance next to another circuit that is much
/// larger. Its voltage is `volts` × cos(1000 t).
fn beside(volts: f64, supply: f64) -> CircuitEngine {
    load(&short(
        json!([
            ["l", "inductor", {"inductance": 0.1, "resistance": 0}],
            ["c", "capacitor", {"capacitance": 1e-5, "initialVoltage": volts}],
            ["s", "dcSupply", {"voltage": supply}],
            ["r", "resistor", {"resistance": 1e6}],
            ["k", "capacitor", {"capacitance": 1e-9, "maxVoltage": 1e4}]
        ]),
        &["l.a c.a", "l.b c.b", "s.plus r.a", "r.b k.a", "k.b s.minus"],
    ))
}

#[test]
fn separate_circuits_do_not_affect_each_other() {
    let mut small = beside(0.01, 1000.0);
    run(&mut small, 1.0);
    let expected = 0.01 * lab_num::cos(1000.0);
    assert!((value(&small, "c.voltage") - expected).abs() < 1e-5);
}

#[test]
fn promised_errors_follow_the_circuit_itself() {
    let promise = |engine: &CircuitEngine, name: &str| engine.explain(name).unwrap().tolerance;
    for supply in [1.0, 1000.0] {
        let mut engine = beside(10.0, supply);
        // Close to a quarter period the voltage is nearly 0. That does not make
        // it more exact.
        for time in [0.1, 0.001, 0.000_531] {
            run(&mut engine, time);
            close(promise(&engine, "c.voltage").unwrap(), 0.05, 0.02);
            close(promise(&engine, "l.current").unwrap(), 5e-4, 0.02);
        }
        assert!(promise(&engine, "s.voltage").unwrap() <= 5.1e-3 * supply);
        assert_eq!(engine.explain("k.broken").unwrap().tolerance, None);
    }
    // Direct current: a thousandth of the value itself.
    let engine = load(&short(
        json!([["b", "battery", {"voltage": 9}], ["r", "resistor", {"resistance": 90}]]),
        &["b.plus r.a", "r.b b.minus"],
    ));
    close(promise(&engine, "r.voltage").unwrap(), 9e-3, 2e-3);
    close(promise(&engine, "r.current").unwrap(), 1e-4, 2e-3);
}

/// The moment of an event is exact, however long the step is in which it lies.
#[test]
fn a_fuse_blows_after_the_time_of_the_formula() {
    for ohms in [0.01, 0.1, 1.0, 4.0] {
        let mut engine = load(&short(
            json!([["b", "battery"], ["f", "fuse", {"resistance": ohms}]]),
            &["b.plus f.a", "b.minus f.b"],
        ));
        let current: f64 = 6.0 / (0.01 + ohms);
        let load = current * current;
        let expected = 0.1 * lab_num::ln(load / (load - 1.0));
        let state = loop {
            let next = engine.simulation.next(&engine.base).unwrap();
            if next.digital.broken[1] > 0 {
                break next;
            }
            engine.base = next;
        };
        let found = state.time as f64 * 1e-9;
        assert!((found / expected - 1.0).abs() < 2e-3, "{found} {expected}");
    }
}

/// The moment of breaking is an illustration, and so is everything that follows
/// from it.
#[test]
fn readings_are_only_a_trend_after_a_part_broke() {
    let mut engine = load(&short(
        json!([
            ["b", "battery"],
            ["f", "fuse", {"meltingTime": 1}],
            ["r", "resistor", {"resistance": 2}],
            ["other", "battery"]
        ]),
        &["b.plus f.a", "f.b r.a", "r.b b.minus"],
    ));
    let grade = |engine: &CircuitEngine, name: &str| engine.explain(name).unwrap().grade;
    for name in ["b.energy", "b.voltage", "other.voltage"] {
        assert_eq!(grade(&engine, name), Grade::Checked);
    }
    run(&mut engine, 1.0);
    assert!(value(&engine, "f.broken") > 0.5);
    for name in ["b.energy", "b.voltage"] {
        let after = engine.explain(name).unwrap();
        assert_eq!((after.grade, after.tolerance), (Grade::TrendOnly, None));
    }
    assert_eq!(grade(&engine, "other.voltage"), Grade::Checked);
}

#[test]
fn a_fast_fuse_carries_its_rated_current() {
    for (part, blows) in [(0.8, false), (0.98, false), (1.05, true)] {
        let mut scene = short(
            json!([
                ["s", "dcSupply", {"voltage": 10}],
                ["k", "switch"],
                ["f", "fuse", {"ratedCurrent": 1, "meltingTime": 0.001}],
                ["r", "resistor", {"resistance": 10.0 / part, "maxPower": 1000}]
            ]),
            &["s.plus k.a", "k.b f.a", "f.b r.a", "r.b s.minus"],
        );
        let mut engine = load(&scene);
        run(&mut engine, 0.5);
        edit(&mut scene, "k", "closed", Value::Flag(true));
        engine.apply(&scene).unwrap();
        run(&mut engine, 5.0);
        assert_eq!(value(&engine, "f.broken") > 0.5, blows, "{part} A");
    }
}

#[test]
fn an_ideal_supply_destroys_a_diode() {
    let across = |part: Json, plus: &str, minus: &str| {
        short(
            json!([
                ["s", "dcSupply", {"voltage": 9, "internalResistance": 0}],
                part,
                ["l", "lamp"]
            ]),
            &[
                &format!("s.plus d.{plus} l.a"),
                &format!("s.minus d.{minus} l.b"),
            ],
        )
    };
    for (part, plus, minus) in [
        (json!(["d", "diode"]), "anode", "cathode"),
        (json!(["d", "led"]), "anode", "cathode"),
        (
            json!(["d", "zenerDiode", {"zenerVoltage": 3}]),
            "cathode",
            "anode",
        ),
        (json!(["d", "npn"]), "base", "emitter"),
        (json!(["d", "darlington"]), "base", "emitter"),
    ] {
        let scene = across(part.clone(), plus, minus);
        let mut engine = load(&scene);
        run(&mut engine, 1.0);
        assert!(value(&engine, "d.broken") > 0.5, "{part}");
        // Everything else goes on.
        close(value(&engine, "l.voltage"), 9.0, 1e-9);
        // Without breaking, a short circuit is left.
        let mut scene = scene;
        let protect = ("protectParts".into(), Value::Flag(true));
        scene.settings.extend([protect]);
        let mut engine = load(&scene);
        run(&mut engine, 0.1);
        let codes: Vec<_> = engine.notices().iter().map(|n| n.code).collect();
        assert!(
            codes.contains(&NoticeCode::CircuitShortCircuit),
            "{part}: {codes:?}"
        );
        assert!(
            codes.contains(&NoticeCode::CircuitOverloaded),
            "{part}: {codes:?}"
        );
    }
}

#[test]
fn many_op_amps_can_switch_together() {
    let count = 300;
    let mut parts = vec![
        json!(["s", "acSupply", {"frequency": 1000}]),
        json!(["g", "ground"]),
    ];
    let (mut signal, mut zero) = (String::from("s.plus"), String::from("s.minus g.point"));
    for k in 0..count {
        parts.push(json!([format!("o{k}"), "opAmpIdeal"]));
        signal += &format!(" o{k}.inPlus");
        zero += &format!(" o{k}.inMinus");
    }
    let mut engine = load(&short(parts.into(), &[&signal, &zero]));
    run(&mut engine, 0.000_25);
    assert!(value(&engine, "o299.outputVoltage") > 1.0);
    run(&mut engine, 0.000_5);
    assert!(value(&engine, "o0.outputVoltage") < -1.0);
}
