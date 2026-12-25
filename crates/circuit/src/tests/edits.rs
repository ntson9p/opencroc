//! What happens when the user changes a running lab, and what the lab tells.

use super::*;
use lab_engine::NoticeCode;

const E: f64 = std::f64::consts::E;

/// Codes of all notices, with the part that each one is about.
fn notices(engine: &CircuitEngine) -> Vec<(NoticeCode, String)> {
    let notices = engine.notices().into_iter();
    notices.map(|n| (n.code, n.part)).collect()
}

fn is_on(engine: &CircuitEngine, name: &str) -> bool {
    value(engine, name) > 0.5
}

fn coil_circuit(diode: bool) -> SceneInput {
    let mut parts = json!([
        ["b", "battery"],
        ["s", "switch", {"closed": true}],
        ["l", "inductor", {"inductance": 0.5, "resistance": 20}]
    ]);
    let mut wires = vec!["b.plus s.a", "s.b l.a", "l.b b.minus"];
    if diode {
        let list = parts.as_array_mut().unwrap();
        list.push(json!(["d", "diode"]));
        wires = vec!["b.plus s.a", "s.b l.a d.cathode", "l.b b.minus d.anode"];
    }
    short(parts, &wires)
}

#[test]
fn a_coil_that_is_switched_off_loses_its_current_at_once() {
    let mut scene = coil_circuit(false);
    let mut engine = load(&scene);
    run(&mut engine, 1.0);
    close(value(&engine, "l.current"), 0.3, 1e-3);
    edit(&mut scene, "s", "closed", Value::Flag(false));
    engine.apply(&scene).unwrap();
    assert!(value(&engine, "l.current").abs() < 1e-9);
    // The gap of the switch now carries the whole voltage.
    run(&mut engine, 0.1);
    close(value(&engine, "s.voltage"), 6.0, 1e-3);
    assert!(value(&engine, "l.voltage").abs() < 1e-6);
    // It still works.
    edit(&mut scene, "s", "closed", Value::Flag(true));
    engine.apply(&scene).unwrap();
    assert!(value(&engine, "l.current").abs() < 1e-9);
    // i = V/R (1 − e^(−t/τ)) with τ = L/R.
    let ohms = 20.0 + 0.01 + 0.001;
    run(&mut engine, 0.5 / ohms);
    close(
        value(&engine, "l.current"),
        6.0 / ohms * (1.0 - 1.0 / E),
        2e-3,
    );
}

#[test]
fn a_diode_lets_the_current_of_a_coil_go_on() {
    let mut scene = coil_circuit(true);
    let mut engine = load(&scene);
    run(&mut engine, 1.0);
    let before = value(&engine, "l.current");
    edit(&mut scene, "s", "closed", Value::Flag(false));
    engine.apply(&scene).unwrap();
    close(value(&engine, "l.current"), before, 1e-6);
    close(value(&engine, "d.current"), before, 1e-6);
    // After τ = L/R less than 1/e is left, because the diode brakes too.
    run(&mut engine, 0.025);
    let left = value(&engine, "l.current") / before;
    assert!(left > 0.2 && left < 1.0 / E, "{left}");
    run(&mut engine, 0.5);
    assert!(value(&engine, "l.current").abs() < 1e-6);
}

#[test]
fn an_edit_keeps_the_charge_of_a_capacitor() {
    let mut scene = short(
        json!([
            ["b", "battery"],
            ["r", "resistor", {"resistance": 1000}],
            ["c", "capacitor", {"capacitance": 1e-4}]
        ]),
        &["b.plus r.a", "r.b c.a", "c.b b.minus"],
    );
    let mut engine = load(&scene);
    run(&mut engine, 0.1);
    let reached = 6.0 * (1.0 - lab_num::exp(-0.1 / (1000.01 * 1e-4)));
    close(value(&engine, "c.voltage"), reached, 1e-3);
    edit(&mut scene, "r", "resistance", Value::Number(2000.0));
    engine.apply(&scene).unwrap();
    close(value(&engine, "c.voltage"), reached, 1e-3);
    run(&mut engine, 0.2);
    let left = (6.0 - reached) * lab_num::exp(-0.2 / (2000.01 * 1e-4));
    close(value(&engine, "c.voltage"), 6.0 - left, 1e-3);
    // The other parts may go; time goes on.
    scene.parts.retain(|part| part.id == "c");
    scene.connections.clear();
    engine.apply(&scene).unwrap();
    assert_eq!(engine.time(), Nanos(300_000_000));
    close(value(&engine, "c.voltage"), 6.0 - left, 1e-3);
    assert_eq!(
        engine.find("r.current").unwrap_err().code,
        ErrorCode::UnknownQuantity
    );
}

#[test]
fn a_new_frequency_does_not_make_the_voltage_jump() {
    let mut scene = short(
        json!([
            ["s", "acSupply", {"rmsVoltage": 10, "frequency": 50, "internalResistance": 0}],
            ["r", "resistor"]
        ]),
        &["s.plus r.a", "s.minus r.b"],
    );
    let mut engine = load(&scene);
    run(&mut engine, 0.0123);
    let peak = 10.0 * std::f64::consts::SQRT_2;
    let turn = std::f64::consts::TAU;
    let phase = turn * 50.0 * 0.0123;
    close(
        value(&engine, "r.voltage"),
        peak * lab_num::sin(phase),
        1e-9,
    );
    edit(&mut scene, "s", "frequency", Value::Number(80.0));
    engine.apply(&scene).unwrap();
    close(
        value(&engine, "r.voltage"),
        peak * lab_num::sin(phase),
        1e-9,
    );
    run(&mut engine, 0.002);
    let later = phase + turn * 80.0 * 0.002;
    close(
        value(&engine, "r.voltage"),
        peak * lab_num::sin(later),
        1e-9,
    );
}

#[test]
fn an_edit_that_fails_changes_nothing() {
    let ideal = json!({"internalResistance": 0});
    let mut scene = short(
        json!([
            ["b", "battery", ideal],
            ["s", "switch"],
            ["r", "resistor"],
            ["c", "capacitor", {"capacitance": 1e-4}],
            ["o", "opAmpIdeal"],
            ["g", "ground"]
        ]),
        &[
            "b.plus r.a s.a",
            "r.b c.a",
            "c.b b.minus g.point",
            "o.out s.b",
        ],
    );
    let mut engine = load(&scene);
    run(&mut engine, 0.01);
    let before = engine.snapshot();
    // The op-amp and the battery now demand different voltages. Its switch has
    // a little resistance, so an ideal wire is needed for a real conflict.
    let good = scene.clone();
    scene.connections.push(("s.a".into(), "s.b".into()));
    assert_eq!(
        engine.apply(&scene).unwrap_err().code,
        ErrorCode::CircuitConflict
    );
    edit(&mut scene, "r", "resistance", Value::Number(-1.0));
    assert_eq!(engine.apply(&scene).unwrap_err().code, ErrorCode::BadValue);
    assert_eq!(engine.snapshot(), before);
    let mut other = load(&good);
    run(&mut other, 0.02);
    run(&mut engine, 0.01);
    assert_eq!(engine.snapshot(), other.snapshot());
}

#[test]
fn an_overloaded_part_breaks_after_the_time_in_the_specification() {
    let mut scene = short(
        json!([
            ["b", "battery", {"voltage": 10, "internalResistance": 0}],
            ["r", "resistor", {"resistance": 100, "maxPower": 0.25}],
            ["a", "ammeter"]
        ]),
        &["b.plus r.a", "r.b a.a", "a.b b.minus"],
    );
    let mut engine = load(&scene);
    // 1 W where 0.25 W is allowed: θ = 1 after τ ln(4/3), with τ = 1 s.
    let expected = lab_num::ln(4.0 / 3.0);
    run(&mut engine, expected * 0.99);
    assert!(!is_on(&engine, "r.broken"));
    assert!(notices(&engine).is_empty());
    run(&mut engine, expected * 0.02);
    assert!(is_on(&engine, "r.broken"));
    assert!(value(&engine, "a.current").abs() < 1e-9);
    // Nothing closes the circuit of the battery now.
    let expected = [
        (NoticeCode::CircuitIncomplete, "b".into()),
        (NoticeCode::CircuitBroken, "r".into()),
    ];
    assert_eq!(notices(&engine), expected);
    assert_eq!(engine.notices()[1].limit, Some("maxPower"));
    // It stays broken, also after an edit.
    edit(&mut scene, "b", "voltage", Value::Number(1.0));
    engine.apply(&scene).unwrap();
    run(&mut engine, 1.0);
    assert!(is_on(&engine, "r.broken"));
    // A new start mends it.
    assert!(!is_on(&load(&scene), "r.broken"));
}

#[test]
fn protected_parts_only_give_a_notice() {
    let mut scene = short(
        json!([
            ["b", "battery", {"voltage": 10}],
            ["r", "resistor", {"resistance": 100, "maxPower": 0.25}]
        ]),
        &["b.plus r.a", "r.b b.minus"],
    );
    let settings = json!({"protectParts": true});
    scene.settings = serde_json::from_value(settings).unwrap();
    let mut engine = load(&scene);
    run(&mut engine, 100.0);
    close(value(&engine, "r.current"), 10.0 / 100.01, 1e-3);
    assert_eq!(
        notices(&engine),
        [(NoticeCode::CircuitOverloaded, "r".into())]
    );
}

#[test]
fn notices_name_short_circuits_and_open_circuits() {
    let mut scene = short(
        json!([["b", "battery"], ["s", "switch"], ["r", "resistor"]]),
        &["b.plus s.a", "s.b r.a", "r.b b.minus"],
    );
    let mut engine = load(&scene);
    assert_eq!(
        notices(&engine),
        [(NoticeCode::CircuitIncomplete, "b".into())]
    );
    edit(&mut scene, "s", "closed", Value::Flag(true));
    engine.apply(&scene).unwrap();
    assert!(notices(&engine).is_empty());
    scene.connections.push(("r.a".into(), "r.b".into()));
    engine.apply(&scene).unwrap();
    assert_eq!(
        notices(&engine),
        [(NoticeCode::CircuitShortCircuit, "b".into())]
    );
    // 6 V over the battery's 10 mΩ and the switch's 1 mΩ.
    close(value(&engine, "b.current"), 6.0 / 0.011, 1e-6);
}

#[test]
fn a_chip_without_a_common_ground_gives_a_notice() {
    let mut scene = short(
        json!([
            ["b", "battery"],
            ["s", "switch", {"closed": true}],
            ["r", "resistor"],
            ["n", "not"],
            ["g", "ground"]
        ]),
        &["b.plus s.a", "s.b r.a n.in1", "r.b b.minus"],
    );
    let mut engine = load(&scene);
    assert_eq!(
        notices(&engine),
        [(NoticeCode::CircuitNoGround, "n".into())]
    );
    scene.connections.push(("b.minus".into(), "g.point".into()));
    engine.apply(&scene).unwrap();
    assert!(notices(&engine).is_empty());
    run(&mut engine, 1e-6);
    assert!(!is_on(&engine, "n.out"));
}

#[test]
fn a_lamp_glows_while_its_filament_is_hot() {
    let mut scene = short(
        json!([["b", "battery"], ["s", "switch", {"closed": true}], ["l", "lamp"]]),
        &["b.plus s.a", "s.b l.a", "l.b b.minus"],
    );
    let mut engine = load(&scene);
    // Cold at first, in spite of the high power.
    assert!(value(&engine, "l.power") > 2.0);
    assert!(value(&engine, "l.brightness").abs() < 1e-12);
    run(&mut engine, 3.0);
    close(value(&engine, "l.brightness"), 1.0, 2e-3);
    edit(&mut scene, "s", "closed", Value::Flag(false));
    engine.apply(&scene).unwrap();
    assert!(value(&engine, "l.power").abs() < 1e-9);
    let after = value(&engine, "l.brightness");
    assert!(after > 0.99, "{after}");
    run(&mut engine, 5.0);
    assert!(value(&engine, "l.brightness") < 0.1);
}

#[test]
fn a_full_battery_does_not_take_more_charge() {
    let mut scene = short(
        json!([
            ["b", "cell", {"voltage": 1.5, "limitedCharge": true, "charge": 10}],
            ["s", "dcSupply", {"voltage": 3}],
            ["r", "resistor", {"resistance": 1, "maxPower": 100}]
        ]),
        &["s.plus r.a", "r.b b.plus", "b.minus s.minus"],
    );
    let mut engine = load(&scene);
    run(&mut engine, 10.0);
    close(value(&engine, "b.chargeLeft"), 10.0, 1e-6);
    // It is used again at once: I = 1.5 V / (1 Ω + 2 × 0.01 Ω) for 1 s.
    edit(&mut scene, "s", "voltage", Value::Number(0.0));
    engine.apply(&scene).unwrap();
    run(&mut engine, 1.0);
    close(value(&engine, "b.chargeLeft"), 10.0 - 1.5 / 1.02, 1e-6);
    // Partly empty, it takes the charge until it is full.
    edit(&mut scene, "s", "voltage", Value::Number(3.0));
    engine.apply(&scene).unwrap();
    run(&mut engine, 0.5);
    close(
        value(&engine, "b.chargeLeft"),
        10.0 - 0.5 * 1.5 / 1.02,
        1e-6,
    );
    run(&mut engine, 1.0);
    close(value(&engine, "b.chargeLeft"), 10.0, 1e-6);
}

#[test]
fn a_transformer_that_loses_one_path_keeps_its_flux() {
    let mut scene = short(
        json!([
            ["b", "battery"],
            ["s", "switch", {"closed": true}],
            ["t", "transformer", {"coupling": 0.9}],
            ["r", "resistor", {"resistance": 10}]
        ]),
        &[
            "b.plus s.a",
            "s.b t.primaryA",
            "t.primaryB b.minus",
            "t.secondaryA r.a",
            "r.b t.secondaryB",
        ],
    );
    let mut engine = load(&scene);
    run(&mut engine, 30.0);
    let before = value(&engine, "t.primaryACurrent");
    assert!(value(&engine, "t.secondaryACurrent").abs() < 1e-6);
    edit(&mut scene, "s", "closed", Value::Flag(false));
    engine.apply(&scene).unwrap();
    assert!(value(&engine, "t.primaryACurrent").abs() < 0.01 * before);
    // M i₁ = L₂ i₂ with M = k n L₁ and L₂ = n² L₁.
    let after = value(&engine, "t.secondaryACurrent");
    close(after, 0.9 * before / 0.5, 5e-3);
}

/// Every reading of every part.
fn readings(engine: &CircuitEngine) -> Vec<u64> {
    let count = *engine.firsts.last().unwrap();
    let ids = (0..count).map(lab_engine::QuantityId);
    ids.map(|id| engine.read(id).map_or(1, f64::to_bits))
        .collect()
}

fn two_loads() -> SceneInput {
    short(
        json!([
            ["b", "battery"],
            ["c", "circuitBreaker", {"tripCurrent": 1.1}],
            ["one", "switch", {"closed": true}],
            ["two", "switch"],
            ["r", "resistor", {"resistance": 8}],
            ["q", "resistor", {"resistance": 7, "maxPower": 10}],
            ["p", "resistor", {"resistance": 100}],
            ["k", "capacitor", {"capacitance": 1e-3}]
        ]),
        &[
            "b.plus c.a p.a",
            "p.b k.a",
            "c.b one.a two.a",
            "one.b r.a",
            "two.b q.a",
            "r.b q.b k.b b.minus",
        ],
    )
}

#[test]
fn edits_at_the_same_moment_act_together() {
    let mut scene = two_loads();
    let mut start = load(&scene);
    run(&mut start, 0.1);
    let mut both = scene.clone();
    edit(&mut both, "one", "closed", Value::Flag(false));
    edit(&mut both, "two", "closed", Value::Flag(true));
    let mut expected = load(&scene);
    run(&mut expected, 0.1);
    expected.apply(&both).unwrap();
    // First both loads at once, which would trip the breaker.
    edit(&mut scene, "two", "closed", Value::Flag(true));
    start.apply(&scene).unwrap();
    assert!(is_on(&start, "c.tripped"));
    start.apply(&both).unwrap();
    assert!(!is_on(&start, "c.tripped"));
    assert_eq!(readings(&start), readings(&expected));
    // As soon as time has passed, the order counts.
    run(&mut start, 1e-6);
    edit(&mut both, "one", "closed", Value::Flag(true));
    start.apply(&both).unwrap();
    run(&mut start, 1e-6);
    edit(&mut both, "one", "closed", Value::Flag(false));
    start.apply(&both).unwrap();
    assert!(is_on(&start, "c.tripped"));
}

#[test]
fn an_edit_that_is_taken_back_at_the_same_moment_leaves_no_trace() {
    let scene = two_loads();
    let mut engine = load(&scene);
    run(&mut engine, 0.1);
    let before = (readings(&engine), engine.snapshot());
    // A short circuit that would discharge the capacitor.
    let mut wrong = scene.clone();
    wrong.connections.push(("k.a".into(), "k.b".into()));
    engine.apply(&wrong).unwrap();
    assert!(value(&engine, "k.voltage").abs() < 1e-3);
    engine.apply(&scene).unwrap();
    assert!((readings(&engine), engine.snapshot()) == before);
}

#[test]
fn an_edit_at_time_0_is_a_new_start() {
    let mut scene = two_loads();
    let mut engine = load(&scene);
    edit(&mut scene, "k", "initialVoltage", Value::Number(3.0));
    engine.apply(&scene).unwrap();
    assert_eq!(readings(&engine), readings(&load(&scene)));
    close(value(&engine, "k.charge"), 3e-3, 1e-9);
    // Later, starting values wait for the next start.
    run(&mut engine, 0.1);
    let charge = value(&engine, "k.charge");
    edit(&mut scene, "k", "initialVoltage", Value::Number(0.0));
    engine.apply(&scene).unwrap();
    close(value(&engine, "k.charge"), charge, 1e-6);
}

#[test]
fn a_chip_that_loses_its_supply_forgets() {
    let mut scene = short(
        json!([
            ["s", "dcSupply", {"voltage": 5}],
            ["g", "ground"],
            ["clock", "logicInput"],
            ["f", "tFlipFlop"],
            ["n", "binaryCounter"]
        ]),
        &[
            "s.plus clock.vcc f.vcc n.vcc f.toggle",
            "s.minus g.point clock.gnd f.gnd n.gnd",
            "clock.out f.clock n.clock",
        ],
    );
    scene
        .settings
        .insert("wiredLogicSupply".into(), Value::Flag(true));
    let mut engine = load(&scene);
    run(&mut engine, 1e-3);
    let mut change = |part: &str, prop: &str, to: Value, engine: &mut CircuitEngine| {
        edit(&mut scene, part, prop, to);
        engine.apply(&scene).unwrap();
        run(engine, 1e-3);
    };
    change("clock", "high", Value::Flag(true), &mut engine);
    assert!(is_on(&engine, "f.q") && !is_on(&engine, "f.notQ"));
    close(value(&engine, "n.count"), 1.0, 1e-9);
    change("s", "voltage", Value::Number(0.5), &mut engine);
    for name in ["f.q", "f.notQ", "n.q0", "n.count", "clock.out"] {
        assert!(!is_on(&engine, name), "{name}");
    }
    // The clock is high when the supply comes back. That is not an edge.
    change("s", "voltage", Value::Number(5.0), &mut engine);
    assert!(is_on(&engine, "clock.out"));
    assert!(!is_on(&engine, "f.q") && is_on(&engine, "f.notQ"));
    close(value(&engine, "n.count") + 1.0, 1.0, 1e-9);
}

#[test]
fn a_battery_without_limited_charge_is_full() {
    let mut scene = short(
        json!([
            ["b", "battery", {"voltage": 6, "charge": 10, "limitedCharge": true}],
            ["r", "resistor", {"resistance": 1, "maxPower": 100}]
        ]),
        &["b.plus r.a", "r.b b.minus"],
    );
    let mut engine = load(&scene);
    run(&mut engine, 1.0);
    let left = value(&engine, "b.chargeLeft");
    assert!((4.0..4.1).contains(&left), "{left}");
    for limited in [false, true] {
        edit(&mut scene, "b", "limitedCharge", Value::Flag(limited));
        engine.apply(&scene).unwrap();
        close(value(&engine, "b.chargeLeft"), 10.0, 1e-12);
        run(&mut engine, if limited { 1.0 } else { 0.5 });
    }
    // The second one lost as much as the first.
    close(value(&engine, "b.chargeLeft"), left, 1e-6);
}

#[test]
fn averages_start_again_only_if_a_period_or_a_meter_changes() {
    // The slow supply decides the period of 0.5 s.
    let parts = |frequency: f64, more: &[Json]| {
        let mut parts = vec![
            json!(["slow", "acSupply", {"frequency": 2, "rmsVoltage": 10}]),
            json!(["fast", "acSupply", {"frequency": frequency, "rmsVoltage": 10}]),
            json!(["r", "resistor", {"resistance": 100}]),
            json!(["v", "voltmeter"]),
        ];
        parts.extend_from_slice(more);
        short(
            parts.into(),
            &["slow.plus r.a v.a", "r.b v.b slow.minus fast.minus"],
        )
    };
    let after = |scene: &SceneInput| {
        let mut engine = load(&parts(50.0, &[]));
        run(&mut engine, 0.6);
        engine.apply(scene).unwrap();
        let reading = value(&engine, "v.rmsVoltage");
        close(value(&engine, "slow.voltage"), 10.0, 1.0);
        reading
    };
    // At 0.6 s, sin(2π · 1.2) = 0.951.
    let now = 0.951_056_516 * 10.0 * 2.0f64.sqrt();
    close(after(&parts(50.0, &[json!(["b", "battery"])])), 10.0, 1e-3);
    close(after(&parts(60.0, &[])), now, 1e-3);
    close(
        after(&parts(50.0, &[json!(["i", "signalGenerator"])])),
        now,
        1e-3,
    );
    close(after(&parts(50.0, &[json!(["w", "voltmeter"])])), now, 1e-3);
}
