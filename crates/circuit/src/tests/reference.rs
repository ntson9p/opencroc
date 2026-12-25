//! Compares the engine with the trusted values in `tests/reference/circuits`.
//! They were written from the specification by an agent that never saw this
//! code. The tolerances are those of the specification, not of the files.

use super::*;

/// Steady values: 0.1%.
const STEADY: f64 = 1e-3;
/// Changing values: 0.5% of the peak.
const CHANGING: f64 = 5e-3;

pub struct Sample {
    pub quantity: String,
    pub time: u64,
    pub expected: f64,
    pub allowed: f64,
}

pub struct Reference {
    pub name: String,
    pub scene: SceneInput,
    pub edits: Vec<(u64, String, String, Value)>,
    pub samples: Vec<Sample>,
}

pub fn all() -> Vec<Reference> {
    let folder = std::fs::read_dir(root().join("tests/reference/circuits")).unwrap();
    let mut files: Vec<PathBuf> = folder
        .map(|file| file.unwrap().path())
        .filter(|path| path.extension().is_some_and(|ending| ending == "json"))
        .collect();
    files.sort();
    files.into_iter().map(read).collect()
}

fn read(path: PathBuf) -> Reference {
    let name = path.file_stem().unwrap().to_string_lossy().into_owned();
    let json = read_json(path);
    let list = |json: &Json| json.as_array().cloned().unwrap_or_default();
    let mut samples = Vec::new();
    for check in list(&json["checks"]) {
        let quantity = check["quantity"].as_str().unwrap();
        let times = list(&check["times"]);
        let values = list(&check["values"]);
        assert_eq!(times.len(), values.len(), "{name} {quantity}");
        assert!(!times.is_empty(), "{name} {quantity}");
        for (time, value) in times.iter().zip(&values) {
            let expected = value.as_f64().unwrap();
            let allowed = match check["kind"].as_str().unwrap() {
                "steady" => {
                    let scale = check["scale"].as_f64().filter(|_| expected.abs() <= 0.0);
                    STEADY * scale.unwrap_or(expected.abs())
                }
                "changing" => CHANGING * check["peak"].as_f64().unwrap(),
                "logic" => 0.0,
                other => panic!("{name}: unknown kind {other}"),
            };
            samples.push(Sample {
                quantity: quantity.to_owned(),
                time: time.as_u64().unwrap(),
                expected,
                allowed,
            });
        }
    }
    samples.sort_by_key(|sample| sample.time);
    let edits = list(&json["edits"])
        .iter()
        .map(|edit| {
            let text = |name: &str| edit[name].as_str().unwrap().to_owned();
            let value = serde_json::from_value(edit["value"].clone()).unwrap();
            (
                edit["at"].as_u64().unwrap(),
                text("part"),
                text("prop"),
                value,
            )
        })
        .collect();
    Reference {
        scene: scene(json["scene"].clone()),
        name,
        edits,
        samples,
    }
}

/// Runs one reference circuit. Returns the error of each sample as a part of
/// the tolerance.
pub fn errors(reference: &Reference) -> Result<Vec<f64>, EngineError> {
    let mut scene = reference.scene.clone();
    let mut engine = CircuitEngine::load(&scene)?;
    let mut edits = reference.edits.iter().peekable();
    let mut errors = Vec::new();
    for sample in &reference.samples {
        while let Some((at, part, prop, value)) = edits.next_if(|edit| edit.0 <= sample.time) {
            engine.advance(Nanos(at - engine.time().0))?;
            edit(&mut scene, part, prop, value.clone());
            engine.apply(&scene)?;
        }
        engine.advance(Nanos(sample.time - engine.time().0))?;
        let value = engine.read(engine.find(&sample.quantity)?)?;
        let error = (value - sample.expected).abs();
        errors.push(if error <= 0.0 {
            0.0
        } else {
            error / sample.allowed
        });
    }
    Ok(errors)
}

#[test]
fn meets_the_tolerances_of_all_reference_circuits() {
    let references = all();
    assert!(references.len() >= 60, "{}", references.len());
    let mut wrong = String::new();
    for reference in &references {
        match errors(reference) {
            Ok(errors) => {
                for (sample, error) in reference.samples.iter().zip(errors) {
                    if error > 1.0 {
                        wrong += &format!(
                            "\n{}: {} at {} ns is off by {error:.2} tolerances from {}",
                            reference.name, sample.quantity, sample.time, sample.expected
                        );
                    }
                }
            }
            Err(error) => wrong += &format!("\n{}: {error}", reference.name),
        }
    }
    assert!(wrong.is_empty(), "{wrong}");
}

/// `cargo test --release -p lab-circuit margins -- --ignored --nocapture`
#[test]
#[ignore = "prints how close the results are to the tolerances"]
fn margins() {
    let mut worst: Vec<(f64, String)> = Vec::new();
    let mut count = 0;
    for reference in all() {
        let errors = errors(&reference).unwrap();
        count += errors.len();
        let samples = reference.samples.iter().zip(errors);
        let (sample, error) = samples.max_by(|a, b| a.1.total_cmp(&b.1)).unwrap();
        let what = format!("{} {} {} ns", reference.name, sample.quantity, sample.time);
        worst.push((error, what));
    }
    worst.sort_by(|a, b| b.0.total_cmp(&a.0));
    println!("{count} values; largest errors as parts of the tolerance:");
    for (error, what) in worst.iter().take(25) {
        println!("{error:8.4} {what}");
    }
}
