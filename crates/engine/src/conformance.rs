//! Checks that every engine must pass. Call `check` from the engine's tests.
#![allow(clippy::expect_used, clippy::panic, clippy::unwrap_used)]

use crate::{Engine, EngineError, ErrorCode, Load, Nanos, SceneInput};

fn bits(engine: &impl Engine, quantities: &[&str]) -> Vec<u64> {
    quantities
        .iter()
        .map(|name| {
            let id = engine.find(name).expect("quantity exists");
            let value = engine.read(id).expect("quantity can be read");
            assert!(value.is_finite(), "{name} is {value}");
            value.to_bits()
        })
        .collect()
}

fn run(engine: &mut impl Engine, pieces: &[u64]) {
    for piece in pieces {
        engine.advance(Nanos(*piece)).expect("time moves forward");
    }
}

/// `total` is the simulated time to test. Choose one long enough for
/// interesting things to happen in the scene.
pub fn check<E: Load>(scene: &SceneInput, quantities: &[&str], total: Nanos) {
    let load = || E::load(scene).expect("scene loads");
    let Nanos(total) = total;

    let mut whole = load();
    assert_eq!(whole.time(), Nanos(0));
    let start = bits(&whole, quantities);
    assert_eq!(start, bits(&load(), quantities), "loading is repeatable");
    run(&mut whole, &[total]);
    let end = bits(&whole, quantities);
    assert_eq!(whole.time(), Nanos(total));

    // The size of the requests does not matter.
    for piece in [16_666_667, 33_333_333, total / 7 + 1, total / 1000 + 1] {
        let mut engine = load();
        let mut left = total;
        while left > 0 {
            let now = piece.min(left);
            run(&mut engine, &[now, 0]);
            // Reading must not disturb anything.
            bits(&engine, quantities);
            left -= now;
        }
        assert_eq!(bits(&engine, quantities), end, "pieces of {piece} ns");
    }

    // Nor does it matter how often the engine takes a rest.
    let mut engine = load();
    while engine.time() < Nanos(total) {
        let Nanos(before) = engine.time();
        let result = engine.advance_within(Nanos(total - before), 7);
        result.expect("time moves forward");
        assert!(engine.time() > Nanos(before), "it always comes further");
    }
    assert_eq!(engine.time(), Nanos(total));
    assert_eq!(bits(&engine, quantities), end, "a few steps at a time");

    // A snapshot continues exactly where it was taken.
    let mut engine = load();
    run(&mut engine, &[total / 3]);
    let snapshot = engine.snapshot();
    run(&mut engine, &[total - total / 3]);
    assert_eq!(bits(&engine, quantities), end);
    let mut restored = load();
    restored.restore(&snapshot).expect("snapshot is accepted");
    assert_eq!(restored.snapshot(), snapshot);
    run(&mut restored, &[total - total / 3]);
    assert_eq!(bits(&restored, quantities), end, "after restore");

    // Applying an unchanged scene changes nothing.
    let mut engine = load();
    run(&mut engine, &[total / 3]);
    engine.apply(scene).expect("same scene is accepted");
    run(&mut engine, &[total - total / 3]);
    assert_eq!(bits(&engine, quantities), end, "after an unchanged apply");

    // Wrong requests give named errors and leave the engine unharmed.
    let code = |result: Result<(), EngineError>| result.expect_err("must fail").code;
    for name in ["", "nothing", "nothing.at.all"] {
        assert_eq!(
            code(engine.find(name).map(|_| ())),
            ErrorCode::UnknownQuantity
        );
        assert!(engine.explain(name).is_err());
    }
    let before = engine.snapshot();
    for damaged in [&[][..], &[0; 3], &before[..before.len() - 1]] {
        assert_eq!(code(engine.restore(damaged)), ErrorCode::BadSnapshot);
    }
    assert_eq!(engine.snapshot(), before, "a bad snapshot changes nothing");
    for name in quantities {
        let about = engine.explain(name).expect("quantity is explained");
        assert!(!about.method.is_empty());
    }
}
