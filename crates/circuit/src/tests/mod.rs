//! Tests from the outside: scenes in, quantities out.

mod accuracy;
mod balance;
mod edits;
mod guards;
pub mod mistakes;
mod notices;
mod parts;
mod promises;
mod random;
mod reference;
mod rules;
mod tipping;

use crate::CircuitEngine;
use lab_engine::{Engine, EngineError, ErrorCode, Grade, Load, Nanos, SceneInput, Value};
use serde_json::{json, Value as Json};
use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn read_json(path: PathBuf) -> Json {
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

/// All definitions in `data/parts`, by type.
fn definitions() -> BTreeMap<String, Json> {
    let folder = std::fs::read_dir(root().join("data/parts")).unwrap();
    let files = folder.map(|file| read_json(file.unwrap().path()));
    files
        .map(|part| (part["type"].as_str().unwrap().to_owned(), part))
        .filter(|(kind, _)| kind.starts_with("circuit."))
        .collect()
}

/// Reads a scene and fills in default values, as the app does.
fn scene(json: Json) -> SceneInput {
    scene_with(json, &definitions())
}

fn scene_with(mut json: Json, definitions: &BTreeMap<String, Json>) -> SceneInput {
    json["subject"] = "circuit".into();
    for part in json["parts"].as_array_mut().unwrap() {
        let kind = part["type"].as_str().unwrap();
        let definition = &definitions[kind];
        let mut props = serde_json::Map::new();
        for (name, prop) in definition["props"].as_object().unwrap() {
            let given = part["props"].get(name);
            props.insert(name.clone(), given.unwrap_or(&prop["default"]).clone());
        }
        for name in part["props"].as_object().into_iter().flat_map(|p| p.keys()) {
            assert!(props.contains_key(name), "{kind} has no property {name}");
        }
        part["props"] = props.into();
    }
    serde_json::from_value(json).unwrap()
}

/// Short form: parts as `[id, type, props]`, wires as `"a.b c.d e.f"` for
/// points that are all joined.
fn short(parts: Json, wires: &[&str]) -> SceneInput {
    let parts: Vec<Json> = parts
        .as_array()
        .unwrap()
        .iter()
        .map(|part| {
            json!({
                "id": part[0],
                "type": format!("circuit.{}", part[1].as_str().unwrap()),
                "props": part.get(2).cloned().unwrap_or(json!({})),
            })
        })
        .collect();
    let mut connections = Vec::new();
    for wire in wires {
        let points: Vec<&str> = wire.split(' ').collect();
        for pair in points.windows(2) {
            connections.push(json!([pair[0], pair[1]]));
        }
    }
    scene(json!({ "parts": parts, "connections": connections }))
}

fn load(scene: &SceneInput) -> CircuitEngine {
    CircuitEngine::load(scene).unwrap()
}

fn value(engine: &CircuitEngine, name: &str) -> f64 {
    engine.read(engine.find(name).unwrap()).unwrap()
}

fn run(engine: &mut CircuitEngine, seconds: f64) {
    engine
        .advance(Nanos((seconds * 1e9).round() as u64))
        .unwrap();
}

fn edit(scene: &mut SceneInput, part: &str, prop: &str, value: Value) {
    let part = scene.parts.iter_mut().find(|p| p.id == part).unwrap();
    *part.props.get_mut(prop).unwrap() = value;
}

#[track_caller]
fn close(value: f64, expected: f64, part: f64) {
    let allowed = part * expected.abs().max(1e-9);
    assert!(
        (value - expected).abs() <= allowed,
        "{value} is not {expected}"
    );
}

fn error_of(scene: &SceneInput) -> EngineError {
    match CircuitEngine::load(scene) {
        Ok(_) => panic!("the scene loaded"),
        Err(error) => error,
    }
}

#[test]
fn a_battery_lights_a_lamp() {
    let scene = short(
        json!([["b", "battery"], ["s", "switch", {"closed": true}], ["l", "lamp"]]),
        &["b.plus s.a", "s.b l.a", "l.b b.minus"],
    );
    let mut engine = load(&scene);
    // Cold filament: 30 Ω × (300 K / 2700 K)^1.2.
    let cold = 30.0 * lab_num::pow(1.0 / 9.0, 1.2);
    close(value(&engine, "l.current"), 6.0 / (cold + 0.011), 1e-9);
    run(&mut engine, 3.0);
    close(value(&engine, "l.current"), 0.2, 1e-3);
    close(value(&engine, "l.temperature"), 2700.0, 1e-3);
    assert!(engine.notices().is_empty());
}

#[test]
fn wrong_wires_and_loops_are_named() {
    let wire = short(json!([["r", "resistor"]]), &["r.a r.c"]);
    assert_eq!(error_of(&wire).code, ErrorCode::BadConnection);
    let ideal = json!({"internalResistance": 0});
    let clash = short(
        json!([
            ["b1", "cell", ideal],
            ["b2", "battery", ideal],
            ["r", "resistor"]
        ]),
        &["b1.plus b2.plus r.a", "b1.minus b2.minus r.b"],
    );
    let error = error_of(&clash);
    assert_eq!(error.code, ErrorCode::CircuitConflict);
    assert!(error.message.contains("'b1'") && error.message.contains("'b2'"));
    assert!(!error.message.contains("'r'"));
}

/// The specification names this limit of the method.
#[test]
fn a_free_oscillation_keeps_its_size_and_rhythm() {
    let scene = short(
        json!([
            ["l", "inductor", {"inductance": 0.1, "resistance": 0}],
            ["c", "capacitor", {"capacitance": 1e-5, "initialVoltage": 10}]
        ]),
        &["l.a c.a", "l.b c.b"],
    );
    let mut engine = load(&scene);
    let turns = 1.0 / (0.1f64 * 1e-5).sqrt();
    let cycle = std::f64::consts::TAU / turns;
    // Whole cycles show most of a loss, a quarter further most of a delay.
    for (cycles, allowed) in [(10.0, 1e-5), (10.25, 1e-5), (1000.0, 1e-4), (1000.25, 1e-3)] {
        let passed = engine.time().0 as f64 / 1e9;
        run(&mut engine, cycles * cycle - passed);
        let expected = 10.0 * lab_num::cos(turns * engine.time().0 as f64 / 1e9);
        let error = (value(&engine, "c.voltage") - expected).abs() / 10.0;
        assert!(error < allowed, "{error} after {cycles} cycles");
    }
}
