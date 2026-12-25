//! Circuits that switch over by themselves although nothing in them is digital.
//! The time method must notice the moment, and the circuit must then fall to the
//! right state.

use super::*;

/// Follows a quantity in short steps and returns its values.
fn trace(engine: &mut CircuitEngine, name: &str, seconds: f64, count: usize) -> Vec<f64> {
    let each = seconds / count as f64;
    let values = (0..count).map(|_| {
        run(engine, each);
        value(engine, name)
    });
    values.collect()
}

/// How often the values cross the middle between their extremes.
fn swings(values: &[f64]) -> usize {
    let most = values.iter().fold(f64::MIN, |most, v| most.max(*v));
    let least = values.iter().fold(f64::MAX, |least, v| least.min(*v));
    let is_high = |v: f64| v > (most + least) / 2.0;
    let pairs = values.windows(2);
    pairs.filter(|k| is_high(k[0]) != is_high(k[1])).count()
}

/// Two transistors that switch each other off after a while.
fn flasher(kind: &str, load: Json, [gate, farads, volts]: [f64; 3]) -> SceneInput {
    let [input, output, end] = if kind == "npn" {
        ["base", "collector", "emitter"]
    } else {
        ["gate", "drain", "source"]
    };
    short(
        json!([
            ["b", "battery", {"voltage": volts}],
            ["q1", kind],
            ["q2", kind],
            ["r1", load[0], load[1]],
            ["r2", load[0], load[1]],
            ["rg1", "resistor", {"resistance": gate}],
            ["rg2", "resistor", {"resistance": gate}],
            ["c1", "capacitor", {"capacitance": farads}],
            ["c2", "capacitor", {"capacitance": farads}]
        ]),
        &[
            "b.plus r1.a r2.a rg1.a rg2.a",
            &format!("r1.b q1.{output} c1.a"),
            &format!("r2.b q2.{output} c2.a"),
            &format!("c1.b rg2.b q2.{input}"),
            &format!("c2.b rg1.b q1.{input}"),
            &format!("q1.{end} q2.{end} b.minus"),
        ],
    )
}

#[test]
fn flashers_with_field_effect_transistors_keep_their_rhythm() {
    for ohms in [330.0, 1000.0, 4700.0] {
        for volts in [4.5, 6.0, 9.0] {
            let load = json!(["resistor", {"resistance": ohms}]);
            let mut scene = flasher("nmos", load, [1e5, 1e-6, volts]);
            let threshold = 0.65 * volts;
            for transistor in ["q1", "q2"] {
                edit(
                    &mut scene,
                    transistor,
                    "threshold",
                    Value::Number(threshold),
                );
            }
            let mut engine = load_scene(&scene);
            trace(&mut engine, "q1.voltage", 0.5, 500);
            let values = trace(&mut engine, "q1.voltage", 2.0, 4000);
            // Nothing holds a gate back when it is pushed above the supply. If the
            // circuit tips at the gate voltage p, half a period is
            // RC ln(p / (V − p)), and it only goes on if p > V / 2.
            let half = |p: f64| 0.1 * lab_num::ln(p / (volts - p));
            let found = 2.0 / swings(&values) as f64;
            assert!(
                found > 0.96 * half(threshold) && found < 1.04 * half(threshold + 0.3),
                "{ohms} Ω, {volts} V: {found} s"
            );
        }
    }
}

#[test]
fn a_flasher_with_lamps_keeps_its_rhythm() {
    let load = json!(["lamp", {"ratedVoltage": 6, "ratedPower": 0.36}]);
    let mut engine = load_scene(&flasher("npn", load, [2200.0, 1e-4, 6.0]));
    let values = trace(&mut engine, "q1.voltage", 3.0, 3000);
    // About 0.7 RC for each half.
    assert!((17..=22).contains(&swings(&values)), "{}", swings(&values));
}

fn load_scene(scene: &SceneInput) -> CircuitEngine {
    CircuitEngine::load(scene).unwrap()
}

#[test]
fn a_flasher_starts_when_its_smoothed_supply_has_risen() {
    // The balance only becomes unstable while the capacitor charges.
    let load = json!(["resistor", {"resistance": 1000}]);
    let mut scene = flasher("npn", load, [47e3, 1e-6, 6.0]);
    let more = short(
        json!([
            ["cs", "capacitor", {"capacitance": 1e-4}],
            ["rs", "resistor", {"resistance": 100}]
        ]),
        &[],
    );
    scene.parts.extend(more.parts);
    for (from, _) in &mut scene.connections {
        if from.as_str() == "b.plus" {
            *from = "rs.b".to_string();
        }
    }
    for (from, to) in [("b.plus", "rs.a"), ("rs.b", "cs.a"), ("cs.b", "b.minus")] {
        scene.connections.push((from.into(), to.into()));
    }
    let mut engine = load_scene(&scene);
    trace(&mut engine, "q1.voltage", 0.1, 100);
    let values = trace(&mut engine, "q1.voltage", 0.4, 800);
    assert!((9..=13).contains(&swings(&values)), "{}", swings(&values));
}

/// Two transistors with a common resistor. A slow triangle is at the input.
fn schmitt(kind: &str) -> SceneInput {
    let [input, output, end] = if kind == "npn" {
        ["base", "collector", "emitter"]
    } else {
        ["gate", "drain", "source"]
    };
    short(
        json!([
            ["b", "battery", {"voltage": 9}],
            ["i", "signalGenerator",
                {"waveform": "triangle", "amplitude": 4.5, "offset": 4.5, "frequency": 1}],
            ["q1", kind],
            ["q2", kind],
            ["r1", "resistor", {"resistance": 1000}],
            ["r2", "resistor", {"resistance": 1000}],
            ["re", "resistor", {"resistance": 100}],
            ["ra", "resistor", {"resistance": 10000}],
            ["rb", "resistor", {"resistance": 22000}],
            ["ri", "resistor", {"resistance": 10000}]
        ]),
        &[
            "b.plus r1.a r2.a",
            "b.minus re.b i.minus rb.b",
            &format!("r1.b q1.{output} ra.a"),
            &format!("ra.b rb.a q2.{input}"),
            &format!("r2.b q2.{output}"),
            &format!("q1.{end} q2.{end} re.a"),
            "i.plus ri.a",
            &format!("ri.b q1.{input}"),
        ],
    )
}

#[test]
fn a_trigger_of_two_transistors_has_two_thresholds() {
    for kind in ["npn", "nmos"] {
        let output = if kind == "npn" {
            "q2.collectorPotential"
        } else {
            "q2.drainPotential"
        };
        let mut engine = load_scene(&schmitt(kind));
        let (mut rising, mut falling) = (Vec::new(), Vec::new());
        let mut before = (value(&engine, "i.voltage"), value(&engine, output));
        for _ in 0..12_000 {
            run(&mut engine, 2.5e-4);
            let now = (value(&engine, "i.voltage"), value(&engine, output));
            // It jumps within one sample, or not at all.
            if (now.1 - before.1).abs() > 2.0 {
                let list = if now.0 > before.0 {
                    &mut rising
                } else {
                    &mut falling
                };
                list.push(now.0);
            }
            before = now;
        }
        assert_eq!((rising.len(), falling.len()), (3, 3), "{kind}");
        for (up, down) in rising.iter().zip(&falling) {
            assert!(up - down > 0.1, "{kind}: {rising:?} {falling:?}");
        }
        assert!((rising[2] - rising[1]).abs() < 5e-3, "{kind}: {rising:?}");
        assert!(
            (falling[2] - falling[1]).abs() < 5e-3,
            "{kind}: {falling:?}"
        );
    }
}

#[test]
fn a_pnp_and_an_npn_transistor_discharge_a_capacitor_again_and_again() {
    let (ohms, farads, volts) = (470e3, 1e-7, 9.0);
    let scene = short(
        json!([
            ["b", "battery", {"voltage": volts}],
            ["r", "resistor", {"resistance": ohms}],
            ["c", "capacitor", {"capacitance": farads}],
            ["p", "pnp"],
            ["n", "npn"],
            ["r1", "resistor", {"resistance": 1000}],
            ["r2", "resistor", {"resistance": 1000}],
            ["rl", "resistor", {"resistance": 47}]
        ]),
        &[
            "b.plus r.a r1.a",
            "r.b c.a p.emitter",
            "p.base n.collector r1.b r2.a",
            "p.collector n.base",
            "n.emitter rl.a",
            "rl.b r2.b c.b b.minus",
        ],
    );
    let mut engine = load_scene(&scene);
    trace(&mut engine, "c.voltage", 0.2, 200);
    let values = trace(&mut engine, "c.voltage", 0.6, 6000);
    let most = values.iter().fold(f64::MIN, |most, v| most.max(*v));
    let least = values.iter().fold(f64::MAX, |least, v| least.min(*v));
    // Half the supply and one junction, down to about two of them.
    assert!((4.9..5.3).contains(&most), "{most}");
    assert!((0.6..1.8).contains(&least), "{least}");
    let period = ohms * farads * lab_num::ln((volts - least) / (volts - most));
    let count = swings(&values) as f64 / 2.0;
    assert!((0.6 / period - count).abs() < 1.5, "{period} s, {count}");
}

/// Memory cells that hold one of two states, with two outputs and the edits that
/// set them.
fn cells() -> Vec<(&'static str, SceneInput, [&'static str; 2])> {
    let cmos = short(
        json!([
            ["b", "battery", {"voltage": 5}],
            ["p1", "pmos"], ["n1", "nmos"], ["p2", "pmos"], ["n2", "nmos"],
            ["s1", "pushToMake"], ["s2", "pushToMake"]
        ]),
        &[
            "b.plus p1.source p2.source",
            "b.minus n1.source n2.source s1.b s2.b",
            "p1.drain n1.drain p2.gate n2.gate s1.a",
            "p2.drain n2.drain p1.gate n1.gate s2.a",
        ],
    );
    // Two gates from four transistors each. Both free inputs are high.
    let nand = short(
        json!([
            ["b", "battery", {"voltage": 5}],
            ["pa", "pmos"], ["pb", "pmos"], ["na", "nmos"], ["nb", "nmos"],
            ["pc", "pmos"], ["pd", "pmos"], ["nc", "nmos"], ["nd", "nmos"],
            ["r1", "resistor", {"resistance": 10000}],
            ["r2", "resistor", {"resistance": 10000}],
            ["s1", "pushToMake"], ["s2", "pushToMake"]
        ]),
        &[
            "b.plus pa.source pb.source pc.source pd.source r1.a r2.a",
            "r1.b pb.gate nb.gate s2.a",
            "r2.b pd.gate nd.gate s1.a",
            "pa.drain pb.drain na.drain pc.gate nc.gate",
            "na.source nb.drain",
            "nb.source nd.source s1.b s2.b b.minus",
            "pc.drain pd.drain nc.drain pa.gate na.gate",
            "nc.source nd.drain",
        ],
    );
    let parallel = short(
        json!([
            ["b", "battery"],
            ["q1", "npn"], ["q2", "npn"], ["q3", "npn"], ["q4", "npn"],
            ["rc1", "resistor", {"resistance": 1000}],
            ["rc2", "resistor", {"resistance": 1000}],
            ["rb1", "resistor", {"resistance": 10000}],
            ["rb2", "resistor", {"resistance": 10000}],
            ["s1", "pushToMake"], ["s2", "pushToMake"]
        ]),
        &[
            "b.plus rc1.a rc2.a",
            "rc1.b q1.collector q3.collector rb2.a",
            "rc2.b q2.collector q4.collector rb1.a",
            "rb1.b q1.base q3.base s2.a",
            "rb2.b q2.base q4.base s1.a",
            "q1.emitter q2.emitter q3.emitter q4.emitter s1.b s2.b b.minus",
        ],
    );
    vec![
        ("CMOS", cmos, ["n1.drainPotential", "n2.drainPotential"]),
        ("NAND", nand, ["na.drainPotential", "nc.drainPotential"]),
        (
            "parallel",
            parallel,
            ["q1.collectorPotential", "q2.collectorPotential"],
        ),
    ]
}

#[test]
fn memory_cells_of_many_transistors_choose_a_state_and_keep_it() {
    for (name, mut scene, outputs) in cells() {
        let mut engine = load_scene(&scene);
        // Whether the first output is low.
        let state = |engine: &CircuitEngine| {
            let [one, two] = outputs.map(|output| value(engine, output));
            assert!((one < 0.2) != (two < 0.2), "{name}: {one} {two}");
            assert!(one.max(two) > 4.5, "{name}: {one} {two}");
            one < 0.2
        };
        let first = state(&engine);
        run(&mut engine, 0.01);
        assert_eq!(state(&engine), first, "{name}");
        // A button pulls its side down. That side stays low afterwards.
        for (button, is_low) in [("s1", true), ("s2", false), ("s2", false), ("s1", true)] {
            for pressed in [true, false] {
                edit(&mut scene, button, "pressed", Value::Flag(pressed));
                engine.apply(&scene).unwrap();
                assert_eq!(state(&engine), is_low, "{name} {button}");
                run(&mut engine, 0.01);
                assert_eq!(state(&engine), is_low, "{name} {button}");
            }
        }
    }
}
