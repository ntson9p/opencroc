//! Circuits that switch over. In theory they could rest in an exact balance; no
//! real circuit does (spec 04a, "Unstable balance").

use super::*;

/// Two transistors that switch each other off after a while. `kind` is the type
/// of the transistors, `parts` are the properties of their base resistors.
fn flasher(prefix: &str, kind: &str, [first, second]: [f64; 2]) -> (Vec<Json>, Vec<String>) {
    let name = |id: &str| format!("{prefix}{id}");
    let mut parts = vec![
        json!([name("q1"), kind]),
        json!([name("q2"), kind]),
        json!([name("rb1"), "resistor", {"resistance": first}]),
        json!([name("rb2"), "resistor", {"resistance": second}]),
    ];
    for id in ["rc1", "rc2"] {
        parts.push(json!([name(id), "resistor", {"resistance": 1000}]));
    }
    for id in ["c1", "c2"] {
        parts.push(json!([name(id), "capacitor", {"capacitance": 1e-6}]));
    }
    let [plus, minus] = if kind == "pnp" {
        ["b.minus", "b.plus"]
    } else {
        ["b.plus", "b.minus"]
    };
    let wires = [
        format!("{plus} @rc1.a @rc2.a @rb1.a @rb2.a"),
        "@rc1.b @q1.collector @c1.a".into(),
        "@rc2.b @q2.collector @c2.a".into(),
        "@c1.b @rb2.b @q2.base".into(),
        "@c2.b @rb1.b @q1.base".into(),
        format!("@q1.emitter @q2.emitter {minus}"),
    ];
    let wires = wires.map(|wire| wire.replace('@', prefix));
    (parts, wires.into())
}

fn on_battery(circuits: Vec<(Vec<Json>, Vec<String>)>) -> SceneInput {
    let mut parts = vec![json!(["b", "battery", {"voltage": 6}])];
    let mut wires = Vec::new();
    for (more, joins) in circuits {
        parts.extend(more);
        wires.extend(joins);
    }
    let wires: Vec<&str> = wires.iter().map(String::as_str).collect();
    short(parts.into(), &wires)
}

/// The moments in milliseconds at which a transistor switches on or off.
fn switches(engine: &mut CircuitEngine, transistor: &str, seconds: f64) -> Vec<f64> {
    let quantity = format!("{transistor}.voltage");
    let mut found = Vec::new();
    let mut conducts = value(engine, &quantity).abs() < 1.0;
    while (engine.time().0 as f64) < seconds * 1e9 {
        run(engine, 1e-4);
        let now = value(engine, &quantity).abs() < 1.0;
        if now != conducts {
            found.push(engine.time().0 as f64 / 1e6);
            conducts = now;
        }
    }
    found
}

#[test]
fn a_flasher_with_equal_halves_starts_and_keeps_its_rhythm() {
    for kind in ["npn", "pnp"] {
        let scene = on_battery(vec![flasher("", kind, [47e3, 47e3])]);
        let mut engine = load(&scene);
        // The last transistor is off at the start.
        assert!(value(&engine, "q1.voltage").abs() < 0.2);
        assert!(value(&engine, "q2.voltage").abs() > 0.5);
        let found = switches(&mut engine, "q1", 0.5);
        let halves: Vec<f64> = found.windows(2).skip(1).map(|k| k[1] - k[0]).collect();
        assert!(halves.len() >= 10, "{kind}: {found:?}");
        // The base starts 5.88 V below 0.68 V and rises towards 6 V. The other
        // transistor loses control when the loop gain reaches 1. That is at
        // V_T / 1 kΩ = 26 µA, so at 0.56 V:
        // t = RC ln((6 + 5.2) / (6 − 0.56)) = 33.9 ms.
        for half in &halves {
            assert!((half - 33.9).abs() < 0.5, "{kind}: {halves:?}");
        }
        assert!((halves[8] - halves[6]).abs() < 0.11, "{halves:?}");
    }
}

#[test]
fn unequal_halves_decide_who_starts() {
    // More current for the base of one transistor lets it win.
    for (resistances, on, off) in [([47e3, 33e3], "q2", "q1"), ([33e3, 47e3], "q1", "q2")] {
        let scene = on_battery(vec![flasher("", "npn", resistances)]);
        let mut engine = load(&scene);
        assert!(value(&engine, &format!("{on}.current")) > 5e-3);
        assert!(value(&engine, &format!("{off}.current")).abs() < 1e-6);
        assert!(switches(&mut engine, "q1", 0.3).len() >= 8);
    }
}

#[test]
fn several_flashers_in_one_lab_all_start() {
    let halves = [[47e3, 47e3], [30e3, 30e3], [22e3, 22e3]];
    let circuits = ["x", "y", "z"].into_iter().zip(halves);
    let scene = on_battery(
        circuits
            .map(|(name, halves)| flasher(name, "npn", halves))
            .collect(),
    );
    for transistor in ["xq1", "yq1", "zq1"] {
        let mut engine = load(&scene);
        assert!(switches(&mut engine, transistor, 0.3).len() >= 7);
    }
}

#[test]
fn a_flip_flop_of_two_transistors_remembers_the_last_button() {
    for kind in ["npn", "nmos"] {
        let [input, output, end] = if kind == "npn" {
            ["base", "collector", "emitter"]
        } else {
            ["gate", "drain", "source"]
        };
        let mut scene = short(
            json!([
                ["b", "battery", {"voltage": 6}],
                ["q1", kind],
                ["q2", kind],
                ["rc1", "resistor", {"resistance": 1000}],
                ["rc2", "resistor", {"resistance": 1000}],
                ["rb1", "resistor", {"resistance": 10000}],
                ["rb2", "resistor", {"resistance": 10000}],
                ["s1", "pushToMake"],
                ["s2", "pushToMake"]
            ]),
            &[
                "b.plus rc1.a rc2.a",
                &format!("rc1.b q1.{output} rb2.a"),
                &format!("rc2.b q2.{output} rb1.a"),
                &format!("rb1.b q1.{input} s1.a"),
                &format!("rb2.b q2.{input} s2.a"),
                &format!("q1.{end} q2.{end} s1.b s2.b b.minus"),
            ],
        );
        let mut engine = load(&scene);
        let is_first_on = |engine: &CircuitEngine| {
            let [one, two] =
                ["q1.voltage", "q2.voltage"].map(|name| value(engine, name).abs() < 1.0);
            assert_ne!(one, two, "{kind}");
            one
        };
        assert!(is_first_on(&engine), "{kind}");
        // A button switches one transistor off. It stays off afterwards.
        for (button, first_on) in [("s2", true), ("s1", false), ("s1", false), ("s2", true)] {
            for pressed in [true, false] {
                edit(&mut scene, button, "pressed", Value::Flag(pressed));
                engine.apply(&scene).unwrap();
                assert_eq!(is_first_on(&engine), first_on, "{kind} {button}");
                run(&mut engine, 0.01);
                assert_eq!(is_first_on(&engine), first_on, "{kind} {button}");
            }
        }
    }
}

#[test]
fn a_flip_flop_starts_when_its_supply_is_raised_later() {
    let mut scene = short(
        json!([
            ["s", "dcSupply", {"voltage": 0}],
            ["q1", "npn"],
            ["q2", "npn"],
            ["rc1", "resistor", {"resistance": 1000}],
            ["rc2", "resistor", {"resistance": 1000}],
            ["rb1", "resistor", {"resistance": 10000}],
            ["rb2", "resistor", {"resistance": 10000}]
        ]),
        &[
            "s.plus rc1.a rc2.a",
            "rc1.b q1.collector rb2.a",
            "rc2.b q2.collector rb1.a",
            "rb1.b q1.base",
            "rb2.b q2.base",
            "q1.emitter q2.emitter s.minus",
        ],
    );
    let mut engine = load(&scene);
    run(&mut engine, 0.1);
    edit(&mut scene, "s", "voltage", Value::Number(6.0));
    engine.apply(&scene).unwrap();
    assert!(value(&engine, "q1.voltage") < 0.2 && value(&engine, "q2.voltage") > 5.0);
}

/// An op-amp that charges a capacitor until its output switches over.
fn relaxation(kind: &str) -> SceneInput {
    short(
        json!([
            ["a", kind],
            ["g", "ground"],
            ["r", "resistor", {"resistance": 10000}],
            ["c", "capacitor", {"capacitance": 1e-7}],
            ["r1", "resistor", {"resistance": 10000}],
            ["r2", "resistor", {"resistance": 10000}]
        ]),
        &[
            "a.out r.a r1.a",
            "r.b c.a a.inMinus",
            "r1.b r2.a a.inPlus",
            "c.b r2.b g.point",
        ],
    )
}

#[test]
fn a_real_op_amp_leaves_its_balance_like_an_ideal_one() {
    let mut halves = Vec::new();
    for kind in ["opAmpIdeal", "opAmp"] {
        let mut engine = load(&relaxation(kind));
        run(&mut engine, 1e-4);
        // Towards the negative rail, because nothing else decides.
        assert!(value(&engine, "a.outputVoltage") < -14.0);
        let mut rising = Vec::new();
        let mut was_high = false;
        while engine.time().0 < 20_000_000 {
            run(&mut engine, 1e-5);
            let is_high = value(&engine, "a.outputVoltage") > 0.0;
            if is_high && !was_high {
                rising.push(engine.time().0 as f64 / 1e6);
            }
            was_high = is_high;
        }
        halves.push((rising[5] - rising[1]) / 8.0);
    }
    // Half a period is RC ln 3. A real op-amp also needs time to swing.
    close(halves[0], lab_num::ln(3.0), 5e-3);
    assert!(
        halves[1] > halves[0] && halves[1] < 1.1 * halves[0],
        "{halves:?}"
    );
}

#[test]
fn negative_feedback_is_left_alone() {
    // The disturbance only belongs to a balance that cannot last.
    let mut engine = load(&short(
        json!([
            ["a", "opAmp"],
            ["g", "ground"],
            ["r1", "resistor", {"resistance": 1000}],
            ["r2", "resistor", {"resistance": 10000}]
        ]),
        &["a.out r2.b", "r2.a r1.b a.inMinus", "r1.a a.inPlus g.point"],
    ));
    run(&mut engine, 1e-3);
    assert!(value(&engine, "a.outputVoltage").abs() < 1e-9);
}
