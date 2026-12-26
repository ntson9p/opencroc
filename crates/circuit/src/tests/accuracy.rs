//! How accurate the engine is, for the accuracy page (spec 11).

use super::mistakes::mistakes;
use super::random::{side_by_side, try_circuit, try_finer, Tally};
use super::reference::{all, errors, hashes, CHANGING, STEADY};
use super::*;
use lab_num::selftest::BitHash;

/// Enough to find rare cases, and few enough to try them after every change.
const CIRCUITS: u64 = 10_000;

fn recorded_file() -> PathBuf {
    root().join("tests/recorded/accuracy.json")
}

/// Two digits say enough, and do not change with every detail.
fn short_number(value: f64) -> Json {
    format!("{value:.1e}").parse::<f64>().unwrap().into()
}

/// Values and largest error of each kind of check. An error is a part of the
/// value, or of the peak if the value changes.
fn circuits() -> Json {
    let mut circuits = serde_json::Map::new();
    for reference in all() {
        let mut kinds: BTreeMap<&str, (u32, f64)> = BTreeMap::new();
        let shares = errors(&reference).unwrap();
        for (sample, share) in reference.samples.iter().zip(shares) {
            let allowed = match sample.kind.as_str() {
                "steady" => STEADY,
                "changing" => CHANGING,
                // Any difference is a mistake.
                _ => 1.0,
            };
            let (count, worst) = kinds.entry(&sample.kind).or_default();
            *count += 1;
            *worst = worst.max(share * allowed);
        }
        let kinds = kinds.into_iter().map(|(kind, (values, error))| {
            let found = json!({ "values": values, "error": short_number(error) });
            (kind.to_owned(), found)
        });
        circuits.insert(reference.name.clone(), Json::Object(kinds.collect()));
    }
    circuits.into()
}

/// How many kinds of readings are checked, and which ones are not.
fn grades() -> Json {
    let mut checked = 0;
    let mut trends = Vec::new();
    for (kind, definition) in definitions() {
        let scene = scene(json!({
            "seed": 1, "settings": {}, "connections": [],
            "parts": [{ "id": "part", "type": kind }],
        }));
        let engine = load(&scene);
        for name in definition["quantities"].as_object().unwrap().keys() {
            match engine.explain(&format!("part.{name}")).unwrap().grade {
                Grade::Checked => checked += 1,
                Grade::TrendOnly => trends.push(format!("{kind}.{name}")),
            }
        }
    }
    json!({ "checked": checked, "trendOnly": trends })
}

/// Changes with the last digit of any result.
fn engine() -> String {
    let mut hash = BitHash::default();
    for bits in hashes().values() {
        hash.add(f64::from_bits(u64::from_str_radix(bits, 16).unwrap()));
    }
    format!("{:016x}", hash.finish())
}

fn random() -> Json {
    let definitions = definitions();
    let tallies = side_by_side((0, CIRCUITS), |seed, tally| {
        try_circuit(seed, &definitions, tally);
        try_finer(seed, &definitions, tally);
    });
    let sum = |count: &dyn Fn(&Tally) -> usize| tallies.iter().map(count).sum::<usize>();
    let over = |limit: f64| {
        sum(&|tally| {
            let errors = tally.errors_found.iter();
            errors.filter(|(error, _)| *error > limit).count()
        })
    };
    json!({
        "circuits": CIRCUITS,
        "solved": sum(&|tally| tally.solved as usize),
        "unsolved": sum(&Tally::unsolved),
        // Settings that do not fit together, and wires around supplies.
        "contradictory": sum(&|tally| tally.with("BadValue") + tally.with("CircuitConflict")),
        "withBrokenParts": sum(&|tally| tally.broken as usize),
        "compared": sum(&|tally| tally.errors_found.len()),
        "overHalfPercent": over(5e-3),
        "overTenthPercent": over(1e-3),
        "overHundredthPercent": over(1e-4),
        "readings": sum(&|tally| tally.promises as usize),
        "worseThanStated": sum(&|tally| tally.broken_promises as usize),
    })
}

/// If this fails, the accuracy has changed. See `record_accuracy`.
#[test]
fn the_recorded_accuracy_is_that_of_the_engine() {
    let recorded = read_json(recorded_file());
    assert_eq!(recorded["grades"], grades());
    assert_eq!(recorded["mistakes"], mistakes().len());
    let circuits = circuits();
    for (name, found) in circuits.as_object().unwrap() {
        assert_eq!(&recorded["circuits"][name], found, "{name}");
    }
    let count = |json: &Json| json.as_object().unwrap().len();
    assert_eq!(count(&recorded["circuits"]), count(&circuits));
    // Random circuits take longer. If no bit has changed, they have not either.
    assert_eq!(recorded["engine"], engine());
}

/// `cargo test --profile checked -p lab-circuit accuracy -- --ignored`
#[test]
#[ignore = "takes long, so it only runs every night"]
fn random_circuits_are_as_accurate_as_the_page_says() {
    assert_eq!(read_json(recorded_file())["random"], random());
}

/// `cargo test --profile checked -p lab-circuit record -- --ignored`
///
/// Writes what the accuracy page shows. Larger errors need a reason.
#[test]
#[ignore = "writes tests/recorded/accuracy.json"]
fn record_accuracy() {
    let json = json!({
        "about": "How far the circuit engine is off, for the accuracy page. Errors are parts of the value, or of the peak if the value changes. Written by crates/circuit/src/tests/accuracy.rs.",
        "engine": engine(),
        "grades": grades(),
        "mistakes": mistakes().len(),
        "random": random(),
        "circuits": circuits(),
    });
    let text = serde_json::to_string_pretty(&json).unwrap() + "\n";
    std::fs::write(recorded_file(), text).unwrap();
}
