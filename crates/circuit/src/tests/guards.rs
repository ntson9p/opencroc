//! Checks that watch over the engine itself. Each of these tests notices a
//! mistake that no other test would notice.

use super::*;
use crate::state::State;
use std::rc::Rc;

/// A clock drives a counter, next to a circuit with a coil.
fn busy() -> SceneInput {
    short(
        json!([
            ["k", "clock", {"frequency": 1000}],
            ["n", "binaryCounter"],
            ["s", "acSupply"],
            ["r", "resistor", {"resistance": 100}],
            ["l", "inductor"],
            ["c", "capacitor", {"capacitance": 1e-6}],
            ["m", "ammeter"],
            ["g", "ground"]
        ]),
        &[
            "k.out n.clock",
            "s.plus m.a",
            "m.b r.a",
            "r.b l.a",
            "l.b c.a",
            "c.b s.minus g.point",
        ],
    )
}

#[test]
fn a_saved_state_forgets_nothing() {
    let mut engine = load(&busy());
    run(&mut engine, 0.0123);
    let mut state = engine.base.clone();
    state.coarse = 7;
    state.leak *= 3.0;
    state.balance.missing = -0.1;
    state.balance.moved = 0.2;
    state.balance.stored = 0.3;
    let blank = load(&busy()).base;
    let State {
        time,
        next_step,
        coarse,
        x,
        trend,
        smooth,
        signs,
        z,
        peaks,
        reached,
        looked,
        digital,
        orders,
        averaging,
        balance,
        leak,
        // These follow from the others.
        rates: _,
        flows: _,
        ties: _,
    } = blank.load(&state.save()).unwrap();
    assert_eq!(
        [time, next_step, signs],
        [state.time, state.next_step, state.signs]
    );
    assert_eq!([looked, coarse.into()], [state.looked, 7]);
    assert_eq!(smooth, state.smooth);
    assert_eq!([&x, &trend, &z], [&state.x, &state.trend, &state.z]);
    assert_eq!([&peaks, &reached], [&state.peaks, &state.reached]);
    assert_eq!(digital, state.digital);
    assert_eq!(orders, state.orders);
    assert_eq!(averaging, state.averaging);
    assert_eq!(balance, state.balance);
    assert_eq!(leak.to_bits(), state.leak.to_bits());
}

#[test]
fn between_two_moments_everything_moves() {
    let mut engine = load(&busy());
    run(&mut engine, 0.001);
    let from = engine.base.clone();
    run(&mut engine, 0.002);
    let to = engine.base.clone();
    let time = from.time + (to.time - from.time) / 4;
    let state = from.straight_to(&to, time);
    assert_eq!(state.time, time);
    for (from, state, to) in [
        (&from.x, &state.x, &to.x),
        (&from.z, &state.z, &to.z),
        (&from.flows, &state.flows, &to.flows),
        (&from.rates, &state.rates, &to.rates),
    ] {
        assert!(from != to);
        for ((from, state), to) in from.iter().zip(state).zip(to) {
            let expected = from + (to - from) / 4.0;
            assert!((state - expected).abs() <= 1e-6 * (from.abs() + to.abs()));
        }
    }
}

#[test]
fn impossible_states_are_refused() {
    let mut engine = load(&busy());
    run(&mut engine, 0.0123);
    let net = &engine.simulation.net;
    assert!(engine.base.fits(net));
    type Change = fn(&mut State);
    let changes: [(&str, Change); 11] = [
        ("contact", |s| Rc::make_mut(&mut s.digital).modes[1] = 3),
        ("rest", |s| Rc::make_mut(&mut s.digital).modes[0] = 0),
        ("input", |s| Rc::make_mut(&mut s.digital).sense[1] = 2),
        ("memory", |s| Rc::make_mut(&mut s.digital).memory[0] = 256),
        ("broken", |s| Rc::make_mut(&mut s.digital).broken[0] = 9),
        ("planned", |s| {
            let now = s.time;
            Rc::make_mut(&mut s.digital).planned[0] = now;
        }),
        ("wave", |s| Rc::make_mut(&mut s.digital).breaks[0] += 9),
        ("period", |s| Rc::make_mut(&mut s.averaging).period *= 2.0),
        ("finished", |s| Rc::make_mut(&mut s.averaging).finished += 1),
        ("step", |s| s.next_step = 0),
        ("leak", |s| s.leak = 1.0),
    ];
    for (name, change) in changes {
        let mut state = engine.base.clone();
        change(&mut state);
        assert!(!state.fits(net), "{name}");
    }
}

#[test]
fn a_saved_state_is_less_than_a_step_old() {
    let mut engine = load(&busy());
    run(&mut engine, 0.0123);
    let mut bytes = engine.snapshot();
    let late = engine.time().0 + 1_000_000_000;
    bytes[1..9].copy_from_slice(&late.to_le_bytes());
    let whole = bytes.len() - 8;
    let sum = crate::check_sum(&bytes[..whole]);
    bytes[whole..].copy_from_slice(&sum.to_le_bytes());
    let error = engine.restore(&bytes).unwrap_err();
    assert_eq!(error.code, ErrorCode::BadSnapshot);
}

#[test]
fn nothing_is_promised_if_energy_is_missing() {
    let mut engine = load(&busy());
    run(&mut engine, 0.0123);
    let promise = |engine: &CircuitEngine| engine.explain("c.voltage").unwrap().tolerance;
    assert!(promise(&engine).is_some());
    let balance = &mut engine.shown_mut().balance;
    balance.missing = 2e-3 * (balance.moved + balance.stored);
    assert_eq!(promise(&engine), None);
}

/// A battery holds thousands of coulombs, and a capacitor only a few millicoulombs.
#[test]
fn the_charge_in_a_battery_does_not_blur_other_charges() {
    let circuit = |limited: bool| {
        let mut engine = load(&short(
            json!([
                ["b", "battery", {"voltage": 6, "charge": 10_000, "limitedCharge": limited}],
                ["r", "resistor", {"resistance": 1000}],
                ["c", "capacitor", {"capacitance": 1e-3}]
            ]),
            &["b.plus r.a", "r.b c.a", "c.b b.minus"],
        ));
        run(&mut engine, 1.0);
        engine.explain("c.charge").unwrap().tolerance.unwrap()
    };
    for limited in [false, true] {
        assert!(circuit(limited) < 0.01 * 6e-3, "{}", circuit(limited));
    }
}

#[test]
fn values_that_are_no_numbers_are_never_shown() {
    let mut engine = load(&busy());
    let voltage = engine.find("c.voltage").unwrap();
    assert!(engine.read(voltage).is_ok());
    engine.shown_mut().x.fill(f64::NAN);
    assert_eq!(
        engine.read(voltage).unwrap_err().code,
        ErrorCode::NotModelled
    );
}

/// The currents may balance only because much of them leaks away.
#[test]
fn a_large_leak_is_no_solution() {
    let engine = load(&busy());
    let solver = &engine.simulation.solver;
    let x: Vec<f64> = engine.base.x.iter().map(|_| 100.0).collect();
    let flows = &engine.base.flows;
    assert!(solver.check(engine.base.leak, &x, flows).is_ok());
    assert!(solver.check(1e-6, &x, flows).is_err());
}

#[test]
fn the_broken_limit_is_named() {
    for (above, below, limit) in [
        ("cathode", "anode", "maxReverseVoltage"),
        ("anode", "cathode", "maxCurrent"),
    ] {
        let mut engine = load(&short(
            json!([
                ["s", "dcSupply", {"voltage": 1000}],
                ["d", "diode", {"maxReverseVoltage": 100}],
                ["r", "resistor", {"resistance": 10, "maxPower": 1e6}]
            ]),
            &[
                &format!("s.plus d.{above}"),
                &format!("d.{below} r.a"),
                "r.b s.minus",
            ],
        ));
        run(&mut engine, 5.0);
        let notices = engine.notices();
        let broken: Vec<_> = notices.iter().filter(|n| n.part == "d").collect();
        assert_eq!(broken[0].limit, Some(limit));
    }
}

#[test]
fn protection_lets_a_part_cool_down() {
    let mut scene = short(
        json!([
            ["b", "battery", {"voltage": 10, "internalResistance": 0}],
            ["r", "resistor", {"resistance": 100, "maxPower": 0.25}]
        ]),
        &["b.plus r.a", "r.b b.minus"],
    );
    let protect = |scene: &mut SceneInput, on| {
        scene
            .settings
            .insert("protectParts".into(), Value::Flag(on));
    };
    // θ = 1 after τ ln(4/3), with τ = 1 s.
    let lifetime = lab_num::ln(4.0 / 3.0);
    let mut engine = load(&scene);
    run(&mut engine, 0.9 * lifetime);
    protect(&mut scene, true);
    engine.apply(&scene).unwrap();
    run(&mut engine, 1.0);
    protect(&mut scene, false);
    engine.apply(&scene).unwrap();
    run(&mut engine, 0.98 * lifetime);
    assert!(value(&engine, "r.broken") < 0.5);
    run(&mut engine, 0.04 * lifetime);
    assert!(value(&engine, "r.broken") > 0.5);
}

#[test]
fn a_supply_between_two_grounds_is_a_conflict() {
    let error = error_of(&short(
        json!([
            ["b", "battery", {"internalResistance": 0}],
            ["g", "ground"],
            ["h", "ground"]
        ]),
        &["b.plus g.point", "b.minus h.point"],
    ));
    assert_eq!(error.code, ErrorCode::CircuitConflict);
    for part in ["'b'", "'g'", "'h'"] {
        assert!(error.message.contains(part), "{}", error.message);
    }
}

#[test]
fn a_real_op_amp_goes_on_in_the_direction_in_which_it_moves() {
    for (plus, minus, rail) in [("minus", "plus", 1.0), ("plus", "minus", -1.0)] {
        let mut engine = load(&short(
            json!([
                ["a", "opAmp"],
                ["s", "dcSupply", {"voltage": 1e-5}],
                ["g", "ground"],
                ["r1", "resistor"],
                ["r2", "resistor"]
            ]),
            &[
                "a.out r1.a",
                "r1.b r2.a a.inPlus",
                &format!("s.{plus} a.inMinus"),
                &format!("s.{minus} r2.b g.point"),
            ],
        ));
        run(&mut engine, 0.01);
        assert!(value(&engine, "a.outputVoltage") * rail > 10.0, "{rail}");
    }
}

/// Switches over again and again after less than a nanosecond.
#[test]
fn a_circuit_that_is_much_too_fast_stops_at_its_last_moment() {
    let scene = short(
        json!([
            ["a", "opAmpIdeal"],
            ["g", "ground"],
            ["r", "resistor", {"resistance": 1}],
            ["c", "capacitor", {"capacitance": 3e-10, "initialVoltage": 1}],
            ["r1", "resistor"],
            ["r2", "resistor"]
        ]),
        &[
            "a.out r.a r1.a",
            "r.b c.a a.inMinus",
            "r1.b r2.a a.inPlus",
            "r2.b c.b g.point",
        ],
    );
    let mut engine = load(&scene);
    let error = engine.advance(Nanos(1_000_000)).unwrap_err();
    assert_eq!(error.code, ErrorCode::CircuitTooFast);
    let last = engine.time();
    // It still shows that moment, the same one as an engine that stops there.
    let mut other = load(&scene);
    other.advance(last).unwrap();
    for name in ["c.voltage", "a.outputVoltage", "r.current"] {
        assert_eq!(
            value(&engine, name).to_bits(),
            value(&other, name).to_bits()
        );
    }
    // It does not go on by itself.
    assert!(engine.advance(Nanos(1)).is_err());
    assert_eq!(engine.time(), last);
}

/// This circuit is only solved if all supplies rise gradually.
#[test]
fn supplies_rise_gradually_if_a_direct_attempt_fails() {
    let scene = short(
        json!([
            ["l", "inductor", {"initialCurrent": -1000}],
            ["u", "voltageRegulator"]
        ]),
        &["l.b u.gnd u.output"],
    );
    // One end of the coil is not connected.
    assert!(value(&load(&scene), "l.current").abs() < 1e-9);
}

/// The first solution of this circuit looks exact, but its currents do not
/// balance.
#[test]
fn a_solution_without_balance_is_improved() {
    let coil = load(&short(
        json!([["l", "inductor", {"inductance": 1e-9}], ["s", "solarCell"]]),
        &["l.a s.plus", "l.b s.minus"],
    ));
    let alone = load(&short(json!([["s", "solarCell"]]), &[]));
    // At the start, there is almost no current through the coil.
    let (loaded, open) = (value(&coil, "s.voltage"), value(&alone, "s.voltage"));
    assert!((loaded / open - 1.0).abs() < 1e-3, "{loaded} {open}");
    let (through, from) = (value(&coil, "l.current"), value(&coil, "s.current"));
    assert!((through - from).abs() < 1e-9, "{through} {from}");
}
