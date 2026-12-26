//! Random circuits: whatever is wired to whatever, the engine gives finite,
//! consistent values or a named error (spec 11, "Random labs").

use super::*;
use crate::network::LEAK;
use crate::parts::CORNER;
use crate::state::State;

/// Every change of the code runs this many; every night runs all of them:
/// `RANDOM_CIRCUITS=10000 cargo test --profile checked -p lab-circuit random`.
const USUAL: u64 = 300;
/// Each circuit runs until one of these limits is reached.
const NANOS: u64 = 100_000_000;
const STEPS: usize = 150;

/// SplitMix64. Good enough to pick parts, and the same everywhere.
pub struct Random(pub u64);

impl Random {
    pub fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ z >> 30).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ z >> 27).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ z >> 31
    }

    pub fn below(&mut self, count: usize) -> usize {
        (self.next() % count as u64) as usize
    }

    fn part(&mut self) -> f64 {
        (self.next() >> 11) as f64 / (1u64 << 53) as f64
    }

    fn one_in(&mut self, count: usize) -> bool {
        self.below(count) == 0
    }
}

/// A number between the limits. Very different sizes are equally likely.
fn number(random: &mut Random, prop: &Json) -> f64 {
    let limit = |name: &str| prop[name].as_f64().unwrap();
    let (min, max) = (limit("min"), limit("max"));
    let usual = prop["default"].as_f64().unwrap();
    match random.below(20) {
        0 => min,
        1 => max,
        2..=4 => {
            let small = min.max(max * 1e-12).max(1e-12);
            let power = random.part() * lab_num::ln(max / small);
            (small * lab_num::exp(power)).clamp(min, max)
        }
        _ => {
            let factor = lab_num::exp((random.part() - 0.5) * 6.0);
            (usual * factor).clamp(min, max)
        }
    }
}

fn circuit(random: &mut Random, definitions: &BTreeMap<String, Json>) -> SceneInput {
    // Corners of wires have a test of their own.
    let kinds = definitions.keys().filter(|kind| *kind != CORNER);
    let kinds: Vec<&String> = kinds.collect();
    let count = 2 + random.below(14);
    let mut parts = Vec::new();
    let mut points = Vec::new();
    for index in 0..count {
        // Simple parts are more common, as in real labs.
        let kind = match random.below(6) {
            0 => "circuit.resistor",
            1 => ["circuit.battery", "circuit.acSupply", "circuit.dcSupply"][random.below(3)],
            2 => ["circuit.capacitor", "circuit.inductor", "circuit.diode"][random.below(3)],
            _ => kinds[random.below(kinds.len())],
        };
        let definition = &definitions[kind];
        let id = format!("p{index}");
        let mut props = serde_json::Map::new();
        for (name, prop) in definition["props"].as_object().unwrap() {
            if random.one_in(2) {
                continue;
            }
            let value = match prop["kind"].as_str().unwrap() {
                "number" => json!(number(random, prop)),
                "flag" => json!(random.one_in(2)),
                _ => {
                    let choices: Vec<_> = prop["choices"].as_object().unwrap().keys().collect();
                    json!(choices[random.below(choices.len())])
                }
            };
            props.insert(name.clone(), value);
        }
        for point in definition["ports"].as_object().unwrap().keys() {
            points.push(format!("{id}.{point}"));
        }
        parts.push(json!({"id": id, "type": kind, "props": props}));
    }
    let nodes = 2 + random.below(points.len());
    let mut connections = Vec::new();
    let mut firsts: BTreeMap<usize, String> = BTreeMap::new();
    for point in points {
        if random.one_in(12) {
            continue;
        }
        match firsts.entry(random.below(nodes)) {
            std::collections::btree_map::Entry::Vacant(entry) => drop(entry.insert(point)),
            std::collections::btree_map::Entry::Occupied(entry) => {
                connections.push(json!([entry.get(), point]));
            }
        }
    }
    let settings = match random.below(8) {
        0 => json!({"protectParts": true}),
        1 => json!({"wiredLogicSupply": true}),
        2 => json!({"logicVoltage": 12}),
        _ => json!({}),
    };
    let json = json!({"parts": parts, "connections": connections, "settings": settings});
    scene_with(json, definitions)
}

/// Everything that must hold at every moment. Returns what does not.
fn wrong(engine: &CircuitEngine, state: &State, definitions: &BTreeMap<String, Json>) -> String {
    let mut wrong = String::new();
    let net = &engine.simulation.net;
    let view = state.view();
    // Kirchhoff's current law, read from outside: 1 nA, or a millionth.
    let mut sums = vec![0.0; net.is_node.len()];
    let mut sizes = vec![0.0; net.is_node.len()];
    for part in &net.parts {
        for (name, point) in &part.points {
            let amps = view.amps(*point);
            if !amps.is_finite() || !view.volts(*point).is_finite() {
                wrong += &format!(" {}.{name} is not a number.", part.id);
            }
            sums[point.node] += amps;
            sizes[point.node] += amps.abs();
        }
    }
    let largest = view
        .flows
        .iter()
        .fold(0.0f64, |most, amps| most.max(amps.abs()));
    for (node, sum) in sums.iter().enumerate().skip(1) {
        // Leakage and the pins of separate pieces also carry currents.
        let hidden = (view.x[node] * state.ties.to_zero(node, state.leak)).abs();
        let extra = (view.x[node] * (state.leak - LEAK)).abs();
        if extra > 1e-9f64.max(1e-6 * largest) {
            wrong += &format!(" {extra:e} A leak at node {node}.");
        }
        if sum.abs() > 1e-9f64.max(1e-6 * largest) + 1.01 * hidden {
            wrong += &format!(" {sum:e} A are missing at node {node} ({hidden:e}).");
        }
    }
    for (part, input) in net.parts.iter().zip(&engine.scene.parts) {
        for name in definitions[&input.kind]["quantities"]
            .as_object()
            .unwrap()
            .keys()
        {
            let quantity = part.quantities.iter().find(|q| q.name == *name).unwrap();
            if !(quantity.read)(&view).is_finite() {
                wrong += &format!(" {}.{name} is not a number.", part.id);
            }
        }
    }
    wrong
}

#[derive(Default, Debug)]
pub struct Tally {
    pub solved: u32,
    /// Numbers of the circuits.
    errors: BTreeMap<String, Vec<u64>>,
    unbalanced: Vec<u64>,
    pub broken: u32,
    /// Runs that were repeated from a saved state.
    compared: u32,
    wrong: Vec<String>,
    /// Readings with a tolerance, and how many of them are worse than that.
    pub promises: u32,
    pub broken_promises: u32,
    /// Circuits in which one of these is not practically zero.
    noticeable: u32,
    /// Largest error of each circuit, and its number.
    pub errors_found: Vec<(f64, u64)>,
}

impl Tally {
    /// Circuits that the engine gave up without naming a part.
    pub fn unsolved(&self) -> usize {
        self.with("CircuitUnsolved") + self.with("CircuitTooFast")
    }

    /// Circuits with this error.
    pub fn with(&self, code: &str) -> usize {
        let errors = self.errors.iter();
        let same = errors.filter(|(name, _)| name.ends_with(code));
        same.map(|(_, circuits)| circuits.len()).sum()
    }

    fn error(&mut self, seed: u64, when: &str, error: &EngineError) {
        let name = format!("{when} {:?}", error.code);
        self.errors.entry(name).or_default().push(seed);
    }
}

pub fn try_circuit(seed: u64, definitions: &BTreeMap<String, Json>, tally: &mut Tally) {
    let scene = circuit(&mut Random(seed), definitions);
    let mut engine = match CircuitEngine::load(&scene) {
        Ok(engine) => engine,
        Err(error) => {
            tally.error(seed, "load", &error);
            return;
        }
    };
    let mut report = |text: String| {
        if !text.is_empty() {
            tally.wrong.push(format!("circuit {seed}:{text}"));
        }
    };
    report(wrong(&engine, &engine.base, definitions));
    for _ in 0..STEPS {
        let next = match engine.simulation.next(&engine.base) {
            Ok(next) => next,
            Err(trouble) => {
                let error = engine.trouble(trouble);
                tally.error(seed, "run", &error);
                return;
            }
        };
        if next.time <= engine.base.time {
            report(" time stands still.".into());
            return;
        }
        let problem = wrong(&engine, &next, definitions);
        if !problem.is_empty() {
            report(format!(" {} ns:{problem}", next.time));
            return;
        }
        engine.base = next;
        if engine.base.time >= NANOS {
            break;
        }
    }
    tally.solved += 1;
    if !engine.base.balance.holds() {
        tally.unbalanced.push(seed);
    }
    tally.broken += u32::from(engine.base.digital.broken.iter().any(|b| *b > 0));
}

/// Number of the first circuit, and how many there are.
fn numbers() -> (u64, u64) {
    let read = |name: &str, usual| std::env::var(name).map_or(usual, |text| text.parse().unwrap());
    (read("FIRST", 0), read("RANDOM_CIRCUITS", USUAL))
}

/// How many numbers of circuits are listed.
fn shown() -> usize {
    std::env::var("SHOWN").map_or(12, |text| text.parse().unwrap())
}

/// Shares the circuits between all processors. One tally per processor.
pub fn side_by_side(
    (first, count): (u64, u64),
    work: impl Fn(u64, &mut Tally) + Sync,
) -> Vec<Tally> {
    let threads = std::thread::available_parallelism().map_or(1, usize::from);
    std::thread::scope(|scope| {
        let workers: Vec<_> = (0..threads as u64)
            .map(|worker| {
                let work = &work;
                scope.spawn(move || {
                    let mut tally = Tally::default();
                    for seed in (first + worker..first + count).step_by(threads) {
                        work(seed, &mut tally);
                    }
                    tally
                })
            })
            .collect();
        workers
            .into_iter()
            .map(|worker| worker.join().unwrap())
            .collect()
    })
}

#[test]
fn random_circuits_solve_or_give_a_named_error() {
    let (_, count) = numbers();
    let definitions = definitions();
    let tallies = side_by_side(numbers(), |seed, tally| {
        try_circuit(seed, &definitions, tally)
    });
    let solved: u32 = tallies.iter().map(|tally| tally.solved).sum();
    let broken: u32 = tallies.iter().map(|tally| tally.broken).sum();
    println!("{solved} of {count} solved, {broken} of them with broken parts");
    let mut lists: BTreeMap<&str, Vec<u64>> = BTreeMap::new();
    for tally in &tallies {
        let unbalanced = ("unbalanced", &tally.unbalanced);
        let errors = tally
            .errors
            .iter()
            .map(|(name, list)| (name.as_str(), list));
        for (name, circuits) in errors.chain([unbalanced]) {
            lists.entry(name).or_default().extend(circuits);
        }
    }
    for (name, mut circuits) in lists {
        circuits.sort_unstable();
        let first: Vec<_> = circuits.iter().take(shown()).collect();
        println!("{} {name}: {first:?} …", circuits.len());
    }
    let wrong: Vec<&String> = tallies.iter().flat_map(|tally| &tally.wrong).collect();
    println!("{} are wrong", wrong.len());
    for text in wrong.iter().take(20) {
        println!("{}", text.chars().take(300).collect::<String>());
    }
    assert!(wrong.is_empty());
    // Most of the others contain values that contradict each other.
    assert!(u64::from(solved) * 100 >= count * 93);
    let unsolved: usize = tallies.iter().map(Tally::unsolved).sum();
    assert!(
        unsolved as u64 <= 2 + count / 200,
        "{unsolved} without a clear reason"
    );
}

/// Moves on by at most `steps` steps. Returns the time that was reached, or
/// `None` if the circuit cannot go on.
fn step(engine: &mut CircuitEngine, steps: usize) -> Option<u64> {
    let from = engine.time;
    for _ in 0..steps {
        engine.base = engine.simulation.next(&engine.base).ok()?;
        if engine.base.time >= from + NANOS {
            break;
        }
    }
    engine.ahead = None;
    engine.between = None;
    engine.time = engine.base.time;
    Some(engine.time)
}

/// All values that can be read, bit for bit.
fn all_bits(engine: &CircuitEngine) -> Vec<u64> {
    let count = *engine.firsts.last().unwrap();
    let ids = (0..count).map(lab_engine::QuantityId);
    ids.map(|id| engine.read(id).map_or(1, f64::to_bits))
        .collect()
}

/// Changes a property, removes a part or joins two points.
fn change(random: &mut Random, scene: &mut SceneInput, definitions: &BTreeMap<String, Json>) {
    let index = random.below(scene.parts.len());
    match random.below(4) {
        0 if scene.parts.len() > 1 => {
            let gone = scene.parts.remove(index).id + ".";
            let stays =
                |(from, to): &(String, String)| !from.starts_with(&gone) && !to.starts_with(&gone);
            scene.connections.retain(stays);
        }
        1 => {
            let mut point = || {
                let part = &scene.parts[random.below(scene.parts.len())];
                let ports = definitions[&part.kind]["ports"].as_object().unwrap();
                let names: Vec<_> = ports.keys().collect();
                format!("{}.{}", part.id, names[random.below(names.len())])
            };
            let wire = (point(), point());
            scene.connections.push(wire);
        }
        _ => {
            let part = &mut scene.parts[index];
            let props = definitions[&part.kind]["props"].as_object().unwrap();
            for (name, prop) in props {
                let value = part.props.get_mut(name).unwrap();
                match value {
                    Value::Flag(flag) => *flag = !*flag,
                    Value::Number(old) if random.one_in(2) => *old = number(random, prop),
                    _ => {}
                }
            }
        }
    }
}

/// Changes a random circuit while it runs, and saves and restores it.
fn try_edits(seed: u64, definitions: &BTreeMap<String, Json>, tally: &mut Tally) {
    let random = &mut Random(seed);
    let mut scene = circuit(random, definitions);
    let Ok(mut engine) = CircuitEngine::load(&scene) else {
        return;
    };
    let mut report = |text: String| {
        if !text.is_empty() {
            tally.wrong.push(format!("circuit {seed}:{text}"));
        }
    };
    let mut compared = 0;
    for round in 0..4 {
        let before = engine.snapshot();
        let from = engine.time;
        let Some(time) = step(&mut engine, 12) else {
            return;
        };
        // The same time in other pieces, from the saved state. After an edit a
        // circuit may run although it could not start like this.
        if let Ok(mut other) = CircuitEngine::load(&scene) {
            other.restore(&before).unwrap();
            for part in 1..=3 {
                let until = from + (time - from) * part / 3;
                other.advance(Nanos(until - other.time)).unwrap();
            }
            if all_bits(&other) != all_bits(&engine) {
                report(format!(" round {round}: differs after a snapshot."));
                return;
            }
            compared += 1;
        }
        report(wrong(&engine, engine.shown(), definitions));
        // An edit is accepted, or it changes nothing.
        let mut next = scene.clone();
        change(random, &mut next, definitions);
        let before = (engine.snapshot(), all_bits(&engine));
        if engine.apply(&next).is_ok() {
            scene = next;
            if engine.time != time {
                report(format!(" round {round}: an edit changed the time."));
            }
            report(wrong(&engine, engine.shown(), definitions));
            tally.solved += 1;
        } else if (engine.snapshot(), all_bits(&engine)) != before {
            report(format!(" round {round}: a failed edit changed something."));
        }
    }
    tally.compared += compared;
}

#[test]
fn random_circuits_can_be_edited_and_saved() {
    let definitions = definitions();
    let tallies = side_by_side(numbers(), |seed, tally| {
        try_edits(seed, &definitions, tally)
    });
    let edits: u32 = tallies.iter().map(|tally| tally.solved).sum();
    let (_, count) = numbers();
    let compared: u32 = tallies.iter().map(|tally| tally.compared).sum();
    println!("{edits} edits in {count} circuits, {compared} saved states");
    let wrong: Vec<&String> = tallies.iter().flat_map(|tally| &tally.wrong).collect();
    println!("{} are wrong", wrong.len());
    for text in wrong.iter().take(20) {
        println!("{}", text.chars().take(300).collect::<String>());
    }
    assert!(wrong.is_empty());
    assert!(u64::from(edits) > count && u64::from(compared) > count);
}

/// How many times finer the calculation is that serves as the truth.
const FINER: f64 = 100.0;
/// Moments that are compared.
const MOMENTS: u64 = 200;
const GAP: u64 = 100_000;
/// Jumps may come this much earlier or later, in nanoseconds.
const SHIFT: u64 = 200;
/// Circuits that need more, such as fast oscillators, are left out.
const MOST_STEPS: u32 = 10_000;

/// Potentials and branch currents of a circuit, and the largest of each.
struct Course {
    /// Three for each moment: a little before, exactly then, a little after.
    points: Vec<Vec<f64>>,
    /// Everything that can be read at some of these moments.
    readings: Vec<Vec<f64>>,
    /// The error that the engine expects at most in each of these.
    tolerances: Vec<Vec<Option<f64>>>,
    peaks: Vec<f64>,
}

/// Readings are compared at every tenth moment.
const READ_EACH: u64 = 10;

fn course(scene: &SceneInput, finer: f64) -> Option<Course> {
    let mut engine = CircuitEngine::load(scene).ok()?;
    engine.simulation.tolerance /= finer;
    let mut state = engine.base.clone();
    let mut peaks: Vec<f64> = state.x.iter().map(|x| x.abs()).collect();
    let mut next = engine.simulation.next(&state).ok()?;
    let mut points = Vec::new();
    let (mut readings, mut tolerances) = (Vec::new(), Vec::new());
    let mut steps = 0;
    for moment in 1..=MOMENTS {
        for time in [moment * GAP - SHIFT, moment * GAP, moment * GAP + SHIFT] {
            while next.time <= time {
                state = next;
                for (peak, x) in peaks.iter_mut().zip(&state.x) {
                    *peak = peak.max(x.abs());
                }
                next = engine.simulation.next(&state).ok()?;
                steps += 1;
                if steps > MOST_STEPS {
                    return None;
                }
            }
            let shown = if state.time == time {
                state.clone()
            } else {
                engine.simulation.between(&state, &next, time)
            };
            points.push(shown.x.clone());
            if moment % READ_EACH == 0 {
                engine.between = Some(shown);
                let all = (0..*engine.firsts.last().unwrap()).map(lab_engine::QuantityId);
                readings.push(all.clone().map(|id| engine.read(id).unwrap()).collect());
                tolerances.push(if time == moment * GAP {
                    all.map(|id| engine.expected_error(id)).collect()
                } else {
                    Vec::new()
                });
            }
        }
    }
    Some(Course {
        points,
        readings,
        tolerances,
        peaks,
    })
}

/// The distance to the values around one moment, which may come a little earlier
/// or later.
fn distance(value: f64, around: &[Vec<f64>], k: usize) -> f64 {
    let values = || around.iter().map(|x| x[k]);
    let low = values().fold(f64::INFINITY, f64::min);
    let high = values().fold(f64::NEG_INFINITY, f64::max);
    (low - value).max(value - high).max(0.0)
}

/// Readings for which the engine gives a tolerance.
#[derive(Default)]
struct Promises {
    count: u32,
    /// How many are off by more than that.
    broken: u32,
    /// How many of these are not practically zero.
    noticeable: u32,
    /// How many times more the worst one is off, and its number.
    worst: Option<(f64, usize)>,
}

fn promises(usual: &Course, fine: &Course) -> Promises {
    let mut found = Promises::default();
    let moments = usual.readings.chunks(3).zip(usual.tolerances.chunks(3));
    for ((usual, tolerances), fine) in moments.zip(fine.readings.chunks(3)) {
        for (k, tolerance) in tolerances[1].iter().enumerate() {
            let Some(tolerance) = tolerance else { continue };
            let error = distance(usual[1][k], fine, k);
            found.count += 1;
            if error > *tolerance {
                found.broken += 1;
                found.noticeable += u32::from(error > 1e-8);
                let part = error / tolerance;
                if found.worst.is_none_or(|(most, _)| part > most) {
                    found.worst = Some((part, k));
                }
            }
        }
    }
    found
}

/// The largest error of any potential or current, as a part of its peak, and
/// what the engine itself says about its errors.
fn compare(scene: &SceneInput) -> Option<(f64, Promises)> {
    let [usual, fine] = [course(scene, 1.0)?, course(scene, FINER)?];
    let is_node = CircuitEngine::load(scene).ok()?.simulation.net.is_node;
    // A thousandth of the largest potential or current is small enough.
    let mut least = [1e-4f64, 1e-9];
    for (peak, is_node) in fine.peaks.iter().zip(&is_node).skip(1) {
        let least = &mut least[usize::from(!is_node)];
        *least = least.max(1e-3 * peak);
    }
    let sizes: Vec<f64> = fine
        .peaks
        .iter()
        .zip(&is_node)
        .map(|(peak, is_node)| peak.max(least[usize::from(!is_node)]))
        .collect();
    let mut worst = 0.0f64;
    for (usual, fine) in usual.points.chunks(3).zip(fine.points.chunks(3)) {
        for k in 1..is_node.len() {
            worst = worst.max(distance(usual[1][k], fine, k) / sizes[k]);
        }
    }
    Some((worst, promises(&usual, &fine)))
}

/// Compares a tenth of the circuits, because this takes long.
pub fn try_finer(seed: u64, definitions: &BTreeMap<String, Json>, tally: &mut Tally) {
    if !seed.is_multiple_of(10) {
        return;
    }
    let scene = circuit(&mut Random(seed), definitions);
    let Some((error, promises)) = compare(&scene) else {
        return;
    };
    let Promises {
        count,
        broken,
        noticeable,
        worst,
    } = promises;
    tally.errors_found.push((error, seed));
    tally.promises += count;
    tally.broken_promises += broken;
    if let Some((most, k)) = worst {
        let firsts = CircuitEngine::load(&scene).unwrap().firsts;
        let part = firsts.partition_point(|first| *first <= k) - 1;
        let kind = &scene.parts[part].kind;
        let number = k - firsts[part];
        let text = format!(
            "{broken}, {noticeable} of them over 1e-8, {most:.1e} times at most: {kind} reading {number}"
        );
        tally.noticeable += u32::from(noticeable > 0);
        tally.wrong.push(format!("circuit {seed}: {text}"));
    }
}

/// Some random circuits have no exact answer: an unstable balance can tip over at
/// any moment, and a node that only leakage holds next to a short circuit of
/// hundreds of amperes has no certain potential.
#[test]
fn random_circuits_agree_with_a_much_finer_calculation() {
    let definitions = definitions();
    let tallies = side_by_side(numbers(), |seed, tally| {
        try_finer(seed, &definitions, tally);
    });
    let promises: u32 = tallies.iter().map(|tally| tally.promises).sum();
    let broken: u32 = tallies.iter().map(|tally| tally.broken_promises).sum();
    let mut texts: Vec<&String> = tallies.iter().flat_map(|tally| &tally.wrong).collect();
    texts.sort();
    println!(
        "{broken} of {promises} readings are off by more than the engine admits, in {} circuits, \
         and by more than 1e-8 in {} of them",
        texts.len(),
        tallies.iter().map(|tally| tally.noticeable).sum::<u32>()
    );
    for text in texts.iter().take(shown()) {
        println!("  {text}");
    }
    let mut errors: Vec<(f64, u64)> = tallies
        .into_iter()
        .flat_map(|tally| tally.errors_found)
        .collect();
    errors.sort_by(|a, b| b.0.total_cmp(&a.0));
    let over = |limit: f64| errors.iter().filter(|(error, _)| *error > limit).count();
    println!(
        "{} circuits; {} with an error over 0.5% of the peak, {} over 0.1%, {} over 0.01%",
        errors.len(),
        over(5e-3),
        over(1e-3),
        over(1e-4)
    );
    for (error, seed) in errors.iter().take(8) {
        println!("  circuit {seed}: {error:.1e}");
    }
    assert!(errors.len() >= 20);
    assert!(over(5e-3) * 100 <= errors.len());
    assert!(promises > 10_000 && broken * 1000 <= promises);
}

/// Leads every wire around one or two corners. The corners stand between the other
/// parts in the list, as after an insertion.
fn with_corners(scene: &SceneInput) -> SceneInput {
    let mut json = serde_json::to_value(scene).unwrap();
    let mut corners = Vec::new();
    let mut wires = Vec::new();
    for (index, (from, to)) in scene.connections.iter().enumerate() {
        let mut last = from.clone();
        for corner in 0..1 + index % 2 {
            let id = format!("corner{index}x{corner}");
            corners.push(json!({"id": id, "type": CORNER, "props": {}}));
            wires.push(json!([last, format!("{id}.point")]));
            last = format!("{id}.point");
        }
        wires.push(json!([last, to]));
    }
    // A wire that leads nowhere, and a corner without wires.
    if let Some((from, _)) = scene.connections.first() {
        corners.push(json!({"id": "end", "type": CORNER, "props": {}}));
        wires.push(json!([from, "end.point"]));
    }
    corners.push(json!({"id": "alone", "type": CORNER, "props": {}}));
    let parts = json["parts"].as_array_mut().unwrap();
    for (index, corner) in corners.into_iter().enumerate() {
        parts.insert((index * 2).min(parts.len()), corner);
    }
    json["connections"] = wires.into();
    serde_json::from_value(json).unwrap()
}

/// All readings of the parts that are not corners, at several moments, as bits,
/// and the notices.
fn readings(scene: &SceneInput) -> Vec<Result<(Vec<u64>, String), ErrorCode>> {
    let mut engine = match CircuitEngine::load(scene) {
        Ok(engine) => engine,
        Err(error) => return vec![Err(error.code)],
    };
    let parts: Vec<bool> = (scene.parts.iter())
        .map(|part| part.kind != CORNER)
        .collect();
    let mut all = Vec::new();
    for _ in 0..5 {
        if let Err(error) = engine.advance_within(Nanos(2_000_000), 40) {
            all.push(Err(error.code));
            break;
        }
        let mut bits = vec![engine.time().0];
        for (index, _) in parts.iter().enumerate().filter(|(_, wanted)| **wanted) {
            let part = &engine.simulation.net.parts[index];
            let count = part.quantities.len() + 2 * part.points.len();
            let first = engine.firsts[index];
            bits.extend((first..first + count).map(
                |k| match engine.read(lab_engine::QuantityId(k)) {
                    Ok(value) => value.to_bits(),
                    Err(_) => u64::MAX,
                },
            ));
        }
        all.push(Ok((bits, format!("{:?}", engine.notices()))));
    }
    all
}

#[test]
fn corners_of_wires_change_no_reading() {
    let definitions = definitions();
    let mut compared = 0;
    for seed in 0..60 {
        let scene = circuit(&mut Random(seed), &definitions);
        let straight = readings(&scene);
        assert_eq!(straight, readings(&with_corners(&scene)), "circuit {seed}");
        compared += straight.iter().filter(|moment| moment.is_ok()).count();
    }
    assert!(compared > 100, "{compared}");
}

fn outcome(scene: &SceneInput) -> String {
    let mut engine = match CircuitEngine::load(scene) {
        Ok(engine) => engine,
        Err(error) => return format!("load {:?}", error.code),
    };
    for _ in 0..STEPS {
        match engine.simulation.next(&engine.base) {
            Ok(next) => engine.base = next,
            Err(trouble) => return format!("run {:?}", engine.trouble(trouble).code),
        }
        if engine.base.time >= NANOS {
            break;
        }
    }
    if engine.base.balance.holds() {
        "solved".into()
    } else {
        "unbalanced".into()
    }
}

/// Removes everything that does not matter for this outcome.
fn shrink(mut scene: SceneInput, definitions: &BTreeMap<String, Json>) -> SceneInput {
    let wanted = outcome(&scene);
    let mut smaller = true;
    while smaller {
        smaller = false;
        for k in (0..scene.parts.len()).rev() {
            let mut next = scene.clone();
            let gone = next.parts.remove(k).id + ".";
            // Wires that met at this part still join the others.
            let mut lists: BTreeMap<String, Vec<String>> = BTreeMap::new();
            next.connections.retain(|(from, to)| {
                match (from.starts_with(&gone), to.starts_with(&gone)) {
                    (false, false) => true,
                    (true, false) => {
                        lists.entry(from.clone()).or_default().push(to.clone());
                        false
                    }
                    (false, true) => {
                        lists.entry(to.clone()).or_default().push(from.clone());
                        false
                    }
                    (true, true) => false,
                }
            });
            for list in lists.values() {
                for pair in list.windows(2) {
                    next.connections.push((pair[0].clone(), pair[1].clone()));
                }
            }
            if outcome(&next) == wanted {
                scene = next;
                smaller = true;
            }
        }
        for k in (0..scene.connections.len()).rev() {
            let mut next = scene.clone();
            next.connections.remove(k);
            if outcome(&next) == wanted {
                scene = next;
                smaller = true;
            }
        }
        for k in 0..scene.parts.len() {
            let names: Vec<String> = scene.parts[k].props.keys().cloned().collect();
            for name in names {
                let mut next = scene.clone();
                let default = &definitions[&next.parts[k].kind]["props"][&name]["default"];
                let value: Value = serde_json::from_value(default.clone()).unwrap();
                if next.parts[k].props[&name] == value {
                    continue;
                }
                next.parts[k].props.insert(name, value);
                if outcome(&next) == wanted {
                    scene = next;
                    smaller = true;
                }
            }
        }
    }
    scene
}

fn describe(scene: &SceneInput, definitions: &BTreeMap<String, Json>) -> String {
    let mut text = String::new();
    for part in &scene.parts {
        let props = &definitions[&part.kind]["props"];
        text += &format!("  {} {}", part.id, part.kind.trim_start_matches("circuit."));
        for (name, value) in &part.props {
            let default: Value = serde_json::from_value(props[name]["default"].clone()).unwrap();
            if *value != default {
                text += &format!(" {name}={value:?}");
            }
        }
        text += "\n";
    }
    for (from, to) in &scene.connections {
        text += &format!("  {from}–{to}");
    }
    text + &format!("  {:?}\n", scene.settings)
}

/// `CIRCUITS=73,240 cargo test --profile checked -p lab-circuit smallest -- --ignored --nocapture`
#[test]
#[ignore = "for looking at single circuits by hand"]
fn smallest() {
    let definitions = definitions();
    for seed in std::env::var("CIRCUITS").unwrap().split(',') {
        let scene = circuit(&mut Random(seed.parse().unwrap()), &definitions);
        let small = shrink(scene, &definitions);
        let text = describe(&small, &definitions);
        println!("{seed}: {}\n{text}", outcome(&small));
    }
}
