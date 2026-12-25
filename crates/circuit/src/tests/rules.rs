//! Single rules of spec 04a that are easy to break without noticing.

use super::*;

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
