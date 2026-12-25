//! The engine and the data files must describe the same parts.

use super::*;
use crate::parts::points;

fn alone(kind: &str, props: &serde_json::Map<String, Json>) -> Result<CircuitEngine, EngineError> {
    let parts = json!([{"id": "p", "type": kind, "props": props}]);
    CircuitEngine::load(&scene(json!({ "parts": parts })))
}

#[test]
fn all_79_parts_exist_with_the_same_points_and_quantities() {
    let definitions = definitions();
    // And the corner of a wire, which is not in the library.
    assert!(definitions.contains_key("circuit.junction"));
    assert_eq!(definitions.len(), 79 + 1);
    for (kind, definition) in &definitions {
        // Object keys keep no order here, so only the names are compared. The
        // order matters for `voltage`; reference circuits check that.
        let mut names: Vec<&str> = points(kind).unwrap().to_vec();
        names.sort_unstable();
        let listed: Vec<&String> = definition["ports"].as_object().unwrap().keys().collect();
        assert_eq!(names, listed, "{kind}");
        let mut engine = alone(kind, &serde_json::Map::new()).unwrap();
        run(&mut engine, 0.05);
        for (name, quantity) in definition["quantities"].as_object().unwrap() {
            let name = format!("p.{name}");
            assert!(value(&engine, &name).is_finite(), "{kind} {name}");
            let unit = engine.explain(&name).unwrap().unit;
            assert_eq!(unit, quantity["unit"], "{kind} {name}");
        }
        for name in listed {
            assert!(value(&engine, &format!("p.{name}Potential")).is_finite());
            assert!(value(&engine, &format!("p.{name}Current")).is_finite());
        }
        let count = engine.simulation.net.parts[0].quantities.len();
        let expected = definition["quantities"].as_object().unwrap().len();
        assert_eq!(count, expected, "{kind} offers other quantities");
    }
    assert!(points("circuit.magic").is_none());
}

#[test]
fn limits_are_the_same_as_in_the_data_files() {
    for (kind, definition) in definitions() {
        for (name, prop) in definition["props"].as_object().unwrap() {
            let check = |value: Json, accepted: bool| {
                let mut props = serde_json::Map::new();
                props.insert(name.clone(), value.clone());
                // Values that belong together.
                match name.as_str() {
                    "positiveRail" => drop(props.insert("negativeRail".into(), json!(-1000))),
                    "negativeRail" => drop(props.insert("positiveRail".into(), json!(1000))),
                    "upperThreshold" => drop(props.insert("lowerThreshold".into(), json!(0.01))),
                    "lowerThreshold" => drop(props.insert("upperThreshold".into(), json!(0.99))),
                    _ => {}
                }
                let equal_rails = name.ends_with("Rail")
                    && props["positiveRail"].as_f64() == props["negativeRail"].as_f64();
                match alone(&kind, &props) {
                    Ok(_) => assert!(accepted && !equal_rails, "{kind} {name} {value}"),
                    Err(error) if equal_rails => assert_eq!(error.code, ErrorCode::BadValue),
                    Err(error) => {
                        assert!(!accepted, "{kind} {name} {value}: {error}");
                        assert_eq!(error.code, ErrorCode::BadValue, "{kind} {name} {value}");
                    }
                }
            };
            match prop["kind"].as_str().unwrap() {
                "number" => {
                    let (min, max) = (prop["min"].as_f64().unwrap(), prop["max"].as_f64().unwrap());
                    check(json!(min), true);
                    check(json!(max), true);
                    check(json!(min - 1e-9 * min.abs().max(1e-6)), false);
                    check(json!(max + 1e-9 * max.abs()), false);
                    check(json!(true), false);
                }
                "flag" => {
                    check(json!(true), true);
                    check(json!(false), true);
                    check(json!(1), false);
                }
                _ => {
                    for choice in prop["choices"].as_object().unwrap().keys() {
                        check(json!(choice), true);
                    }
                    check(json!("magic"), false);
                }
            }
        }
    }
}
