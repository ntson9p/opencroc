//! Hints: when they come, and just as important, when they do not.

use super::*;
use lab_engine::NoticeCode as Code;

/// The notices of a lab as "code part".
fn notices(engine: &CircuitEngine) -> Vec<(Code, String)> {
    let all = engine.notices().into_iter();
    all.map(|notice| (notice.code, notice.part)).collect()
}

/// The notices of a lab at the start.
fn at_start(parts: Json, wires: &[&str]) -> Vec<(Code, String)> {
    notices(&load(&short(parts, wires)))
}

fn one(code: Code, part: &str) -> Vec<(Code, String)> {
    vec![(code, part.to_owned())]
}

#[test]
fn a_supply_is_short_circuited_if_it_loses_half_its_voltage_inside() {
    let short_circuit = |ohms: f64, inside: f64| {
        at_start(
            json!([
                ["b", "battery", {"voltage": 6, "internalResistance": inside}],
                ["r", "resistor", {"resistance": ohms, "maxPower": 1e6}]
            ]),
            &["b.plus r.a", "r.b b.minus"],
        )
    };
    let named = one(Code::CircuitShortCircuit, "b");
    for (ohms, inside, expected) in [
        (0.9 * 0.01, 0.01, true),
        (0.9 * 0.5, 0.5, true),
        (1.1 * 0.5, 0.5, false),
        // More than 100 A are never usual.
        (0.045, 0.01, true),
        (0.055, 0.01, false),
        // An ideal supply counts as 0.01 Ω.
        (0.009, 0.0, true),
        (0.1, 0.0, false),
        // A weak supply is made for this.
        (0.5, 1.1, false),
    ] {
        let found = short_circuit(ohms, inside);
        let wanted = if expected { named.clone() } else { Vec::new() };
        assert_eq!(found, wanted, "{ohms} Ω at {inside} Ω");
    }
}

#[test]
fn the_supply_that_delivers_is_short_circuited_and_not_the_other_one() {
    let found = at_start(
        json!([
            ["weak", "battery", {"voltage": 1.5}],
            ["strong", "battery", {"voltage": 9}]
        ]),
        &["weak.plus strong.plus", "weak.minus strong.minus"],
    );
    assert_eq!(found, one(Code::CircuitShortCircuit, "strong"));
    // Turning a hand generator backwards also delivers energy.
    let found = at_start(
        json!([
            ["g", "handGenerator", {"speed": -2, "voltsPerTurn": 3, "internalResistance": 0.1}],
            ["s", "switch", {"closed": true}]
        ]),
        &["g.plus s.a", "s.b g.minus"],
    );
    assert_eq!(found, one(Code::CircuitShortCircuit, "g"));
}

#[test]
fn a_circuit_is_complete_if_something_joins_or_measures_the_supply() {
    let battery = json!(["b", "battery"]);
    let open = at_start(
        json!([battery, ["r", "resistor"], ["s", "switch"]]),
        &["b.plus r.a", "r.b s.a", "s.b b.minus"],
    );
    assert_eq!(open, one(Code::CircuitIncomplete, "b"));
    for (part, wires) in [
        (
            json!(["x", "resistor", {"resistance": 1e12}]),
            ["b.plus x.a", "x.b b.minus"],
        ),
        (json!(["x", "voltmeter"]), ["b.plus x.a", "x.b b.minus"]),
        (json!(["x", "nmos"]), ["b.plus x.gate", "x.source b.minus"]),
    ] {
        let found = at_start(json!([battery, part]), &wires);
        assert!(found.is_empty(), "{part}: {found:?}");
    }
    let signal = at_start(
        json!([
            ["i", "signalGenerator"],
            ["a", "opAmpIdeal"],
            ["g", "ground"]
        ]),
        &["i.plus a.inPlus", "a.inMinus a.out", "i.minus g.point"],
    );
    assert!(signal.is_empty(), "{signal:?}");
}

#[test]
fn what_works_from_0_v_needs_a_ground() {
    let battery = json!(["b", "battery"]);
    let transistor = (
        json!([
            ["h", "logicInput", {"high": true}],
            ["r", "resistor"],
            ["q", "npn"],
            ["l", "lamp"],
            battery
        ]),
        vec![
            "h.out r.a",
            "r.b q.base",
            "b.plus l.a",
            "l.b q.collector",
            "q.emitter b.minus",
        ],
        "h",
    );
    let amplifier = (
        json!([
            ["a", "opAmpIdeal"],
            ["r1", "resistor"],
            ["r2", "resistor"],
            battery
        ]),
        vec![
            "b.plus r1.a",
            "r1.b a.inMinus r2.a",
            "r2.b a.out",
            "a.inPlus b.minus",
        ],
        "a",
    );
    let rail = (
        json!([["v", "rail"], ["r", "resistor"], ["d", "led"]]),
        vec!["v.out r.a", "r.b d.anode"],
        "v",
    );
    for ((parts, wires, lost), end) in
        [transistor, amplifier, rail]
            .into_iter()
            .zip(["b.minus", "b.minus", "d.cathode"])
    {
        assert_eq!(
            at_start(parts.clone(), &wires),
            one(Code::CircuitNoGround, lost)
        );
        let mut parts = parts.as_array().unwrap().clone();
        parts.push(json!(["g", "ground"]));
        let ground = format!("{end} g.point");
        let mut wires = wires.clone();
        wires.push(&ground);
        let found = at_start(parts.into(), &wires);
        assert!(found.is_empty(), "{lost}: {found:?}");
    }
}

#[test]
fn rails_need_no_ground_if_no_current_has_to_return() {
    // Two rails, or a rail that only holds an input.
    let found = at_start(
        json!([
            ["p", "rail", {"voltage": 5}],
            ["n", "rail", {"voltage": -5}],
            ["r", "resistor"],
            ["k", "resistor"],
            ["u", "rail", {"voltage": 2}],
            ["c", "opAmpIdeal"]
        ]),
        &[
            "p.out r.a",
            "r.b n.out",
            "u.out k.a",
            "k.b c.inPlus",
            "c.inMinus c.out",
        ],
    );
    assert!(found.is_empty(), "{found:?}");
}

#[test]
fn protected_parts_are_overloaded_but_a_fuse_still_blows() {
    let mut scene = short(
        json!([
            ["b", "battery", {"voltage": 6}],
            ["f", "fuse", {"ratedCurrent": 1, "meltingTime": 0.1}],
            ["r", "resistor", {"resistance": 4, "maxPower": 0.3}],
            ["s", "switch", {"closed": false}]
        ]),
        &["b.plus f.a", "f.b r.a", "r.b b.minus"],
    );
    scene
        .settings
        .insert("protectParts".into(), Value::Flag(true));
    let mut engine = load(&scene);
    // The load of the fuse is 2.25, so it blows after 0.1 s × ln(2.25 / 1.25) = 0.0588 s.
    // That of the resistor is 30, so it would break after 1 s × ln(30 / 29) = 0.0339 s.
    assert!(notices(&engine).is_empty());
    // An edit elsewhere cools neither of them down.
    for step in 1..=8 {
        let whole = step % 2 == 1;
        edit(&mut scene, "s", "closed", Value::Flag(whole));
        engine.apply(&scene).unwrap();
        run(&mut engine, 0.01);
        let is_blown = value(&engine, "f.broken") > 0.0;
        assert_eq!(is_blown, step >= 6, "after {step} steps");
        let is_overloaded = notices(&engine).contains(&(Code::CircuitOverloaded, "r".to_owned()));
        // It was less than 1.1 times as hot as it may be, so it soon cools down.
        assert!(is_overloaded == (4..=6).contains(&step) || step > 6);
    }
    run(&mut engine, 0.1);
    let mut found = notices(&engine);
    found.sort_by_key(|(_, part)| part.clone());
    assert_eq!(
        found,
        [
            (Code::CircuitIncomplete, "b".to_owned()),
            (Code::CircuitBroken, "f".to_owned())
        ]
    );
}

/// A supply with a protected resistor. 12 V at 12 Ω are 12 W on average.
fn protected(supply: &str, props: &Json, watts: f64) -> SceneInput {
    let mut scene = short(
        json!([
            ["s", supply, props],
            ["w", "switch", {"closed": true}],
            ["r", "resistor", {"resistance": 12, "maxPower": watts}]
        ]),
        &["s.plus w.a", "w.b r.a", "r.b s.minus"],
    );
    scene
        .settings
        .insert("protectParts".into(), Value::Flag(true));
    scene
}

/// The notice appears when the part would break, and stays.
#[test]
fn a_protected_part_is_overloaded_when_it_would_break() {
    let ac = |frequency: f64| {
        let props = json!({"rmsVoltage": 12, "frequency": frequency, "internalResistance": 0});
        ("acSupply", props)
    };
    let supplies = [
        ("battery", json!({"voltage": 12, "internalResistance": 0})),
        ac(10.0),
        ac(50.0),
        ac(400.0),
    ];
    for (supply, props) in supplies {
        for load_now in [0.6, 0.95, 1.25, 2.0, 30.0] {
            let what = format!("{supply} {props} {load_now}");
            let mut engine = load(&protected(supply, &props, 12.0 / load_now));
            // Without protection, it breaks at the same moment.
            let mut scene = protected(supply, &props, 12.0 / load_now);
            scene.settings.clear();
            let mut other = load(&scene);
            let mut began = None;
            for step in 1..=3000 {
                run(&mut engine, 0.001);
                run(&mut other, 0.001);
                let found = notices(&engine);
                let is_broken = value(&other, "r.broken") > 0.5;
                if is_broken && began.is_none() {
                    began = Some(step);
                }
                let expected = if is_broken {
                    one(Code::CircuitOverloaded, "r")
                } else {
                    Vec::new()
                };
                // At first, it is only hot enough at the peaks of 10 Hz.
                let is_sure = began.is_none_or(|began| step > began + 100);
                assert!(!is_sure || found == expected, "{what} {step}: {found:?}");
                assert!(value(&engine, "r.broken") < 0.5);
            }
            // The ripple of 10 Hz only matters if the load is very close to 1.
            assert_eq!(began.is_some(), load_now > 1.0, "{what}");
        }
    }
}

/// An open switch is no mistake, but a gap beside it is.
#[test]
fn an_incomplete_circuit_says_whether_only_a_switch_is_open() {
    let switched = |parts: Json, wires: &[&str]| {
        let found = load(&short(parts, wires)).notices();
        let [notice] = &found[..] else {
            panic!("{found:?}")
        };
        assert_eq!(notice.code, Code::CircuitIncomplete);
        notice.switched
    };
    let loop_with = |part: &str, props: Json, ports: [&str; 2]| {
        switched(
            json!([["b", "battery"], ["r", "resistor"], ["x", part, props]]),
            &[
                "b.plus r.a",
                &format!("r.b x.{}", ports[0]),
                &format!("x.{} b.minus", ports[1]),
            ],
        )
    };
    assert!(loop_with("switch", json!({}), ["a", "b"]));
    assert!(loop_with("pushToMake", json!({}), ["a", "b"]));
    assert!(loop_with("switchSpdt", json!({}), ["common", "b"]));
    assert!(loop_with("relaySpdt", json!({}), ["common", "a"]));
    assert!(loop_with(
        "circuitBreaker",
        json!({"closed": false}),
        ["a", "b"]
    ));
    // A wire is missing beside the open switch.
    let gap = json!([["b", "battery"], ["r", "resistor"], ["s", "switch"]]);
    assert!(!switched(gap.clone(), &["b.plus r.a", "r.b s.a"]));
    assert!(!switched(gap, &["b.plus r.a", "s.b b.minus"]));
}

#[test]
fn an_overloaded_part_cools_down() {
    let battery = json!({"voltage": 12, "internalResistance": 0});
    let mut scene = protected("battery", &battery, 1.0);
    let mut engine = load(&scene);
    run(&mut engine, 5.0);
    assert_eq!(notices(&engine), one(Code::CircuitOverloaded, "r"));
    edit(&mut scene, "w", "closed", Value::Flag(false));
    engine.apply(&scene).unwrap();
    assert!(notices(&engine).contains(&(Code::CircuitOverloaded, "r".to_owned())));
    run(&mut engine, 0.2);
    assert_eq!(notices(&engine), one(Code::CircuitIncomplete, "s"));
}

/// A cold lamp takes ten times its usual power for some hundredths of a second.
#[test]
fn switching_on_a_protected_lamp_is_no_overload() {
    let mut scene = short(
        json!([
            ["b", "battery", {"voltage": 6}],
            ["l", "lamp", {"ratedVoltage": 6, "ratedPower": 3}]
        ]),
        &["b.plus l.a", "l.b b.minus"],
    );
    scene
        .settings
        .insert("protectParts".into(), Value::Flag(true));
    let mut engine = load(&scene);
    for _ in 0..200 {
        assert!(notices(&engine).is_empty());
        run(&mut engine, 0.005);
    }
}

/// Both limits of an LED are exceeded in turn. It is always the same one that counts.
#[test]
fn an_overloaded_part_has_one_limit() {
    let mut scene = short(
        json!([
            ["s", "acSupply", {"rmsVoltage": 24, "internalResistance": 0}],
            ["r", "resistor", {"resistance": 100, "maxPower": 100}],
            ["d", "led"]
        ]),
        &["s.plus r.a", "r.b d.anode", "d.cathode s.minus"],
    );
    scene
        .settings
        .insert("protectParts".into(), Value::Flag(true));
    let mut engine = load(&scene);
    run(&mut engine, 2.0);
    let limit = engine.notices()[0].limit;
    assert!(limit.is_some());
    for _ in 0..200 {
        run(&mut engine, 0.001);
        let found = engine.notices();
        assert_eq!(found.len(), 1, "{found:?}");
        assert_eq!(found[0].limit, limit);
        assert_eq!(found[0].code, Code::CircuitOverloaded);
    }
    // It is still so after a saved state has been loaded.
    let mut other = load(&scene);
    other.restore(&engine.snapshot()).unwrap();
    assert_eq!(other.notices()[0].limit, limit);
}
