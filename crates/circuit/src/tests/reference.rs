//! Compares the engine with the trusted values in `tests/reference/circuits`.
//! They were written from the specification by an agent that never saw this
//! code. The tolerances are those of the specification, not of the files.

use super::*;
use lab_num::selftest::BitHash;

/// Steady values: 0.1%.
pub const STEADY: f64 = 1e-3;
/// Changing values: 0.5% of the peak.
pub const CHANGING: f64 = 5e-3;

pub struct Sample {
    pub quantity: String,
    /// `steady`, `changing` or `logic`.
    pub kind: String,
    pub time: u64,
    pub expected: f64,
    pub allowed: f64,
}

pub struct Reference {
    pub name: String,
    pub scene: SceneInput,
    pub edits: Vec<(u64, String, String, Value)>,
    pub samples: Vec<Sample>,
    /// In the order of the file.
    pub quantities: Vec<String>,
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
    let mut quantities = Vec::new();
    for check in list(&json["checks"]) {
        let quantity = check["quantity"].as_str().unwrap();
        let kind = check["kind"].as_str().unwrap();
        quantities.push(quantity.to_owned());
        let times = list(&check["times"]);
        let values = list(&check["values"]);
        assert_eq!(times.len(), values.len(), "{name} {quantity}");
        assert!(!times.is_empty(), "{name} {quantity}");
        for (time, value) in times.iter().zip(&values) {
            let expected = value.as_f64().unwrap();
            let allowed = match kind {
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
                kind: kind.to_owned(),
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
        quantities,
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

/// Hash of the exact bits of all quantities at all times of a circuit.
/// `tests/replay.ts` does the same with the WebAssembly build.
fn bits(reference: &Reference) -> String {
    let mut quantities: Vec<&str> = Vec::new();
    for quantity in &reference.quantities {
        if !quantities.contains(&quantity.as_str()) {
            quantities.push(quantity);
        }
    }
    let mut times: Vec<u64> = reference.samples.iter().map(|sample| sample.time).collect();
    times.dedup();
    let mut scene = reference.scene.clone();
    let mut engine = load(&scene);
    let mut edits = reference.edits.iter().peekable();
    let mut hash = BitHash::default();
    for time in times {
        while let Some((at, part, prop, value)) = edits.next_if(|edit| edit.0 <= time) {
            engine.advance(Nanos(at - engine.time().0)).unwrap();
            edit(&mut scene, part, prop, value.clone());
            engine.apply(&scene).unwrap();
        }
        engine.advance(Nanos(time - engine.time().0)).unwrap();
        for quantity in &quantities {
            hash.add(value(&engine, quantity));
        }
    }
    format!("{:016x}", hash.finish())
}

pub fn hashes() -> BTreeMap<String, String> {
    let circuits = all().into_iter();
    circuits.map(|r| (r.name.clone(), bits(&r))).collect()
}

fn recorded_file() -> PathBuf {
    root().join("tests/recorded/circuits.json")
}

/// The same file is checked in Node.js and in every browser.
#[test]
fn gives_exactly_the_recorded_bits() {
    let recorded = read_json(recorded_file());
    let recorded = recorded["circuits"].as_object().unwrap();
    let now = hashes();
    let names = now.keys().chain(recorded.keys());
    let changed: BTreeSet<&String> = names
        .filter(|name| {
            now.get(*name).map(String::as_str) != recorded.get(*name).and_then(Json::as_str)
        })
        .collect();
    assert!(changed.is_empty(), "see `record` below: {changed:?}");
}

/// `cargo test --profile checked -p lab-circuit record -- --ignored`
///
/// Needed after every change that affects the last digits. That is allowed,
/// because these are not physical values. Say in the change why they differ.
#[test]
#[ignore = "writes tests/recorded/circuits.json"]
fn record() {
    let json = json!({
        "about": "Exact results that every device must reproduce, one hash for each file in tests/reference/circuits. These are not physical reference values.",
        "origin": "Recorded from the native x86-64 build, then confirmed in WebAssembly.",
        "circuits": hashes(),
    });
    let text = serde_json::to_string_pretty(&json).unwrap() + "\n";
    std::fs::write(recorded_file(), text).unwrap();
}
