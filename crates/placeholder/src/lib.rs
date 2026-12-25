//! A stand-in engine for the `bench` subject.
//!
//! It exists to prove the path from lab file to screen before the circuit
//! engine is written. Each placeholder swings back and forth:
//! `displacement = amplitude * cos(phase)`.
//!
//! It also shows the pattern that keeps results independent of request size:
//! the stored state only moves in whole internal steps, and a value between
//! two steps is worked out when it is read, without changing the state.

use lab_engine::{
    Engine, EngineError, ErrorCode, Explanation, Grade, Load, Nanos, PartInput, QuantityId,
    SceneInput,
};
use lab_num::{cos, sin};
use std::f64::consts::TAU;

const STEP: u64 = 1_000_000;
/// Nanoseconds in an hour.
const HOUR: f64 = 3.6e12;
const SNAPSHOT_VERSION: u8 = 1;

#[derive(Clone, Debug, PartialEq)]
struct Swing {
    id: String,
    amplitude: f64,
    frequency: f64,
    /// Cosine and sine of the phase at the last whole step.
    phase: (f64, f64),
    /// Cosine and sine of the angle turned in one step.
    turn: (f64, f64),
}

fn rotate((c, s): (f64, f64), (dc, ds): (f64, f64)) -> (f64, f64) {
    (c * dc - s * ds, s * dc + c * ds)
}

impl Swing {
    fn new(part: &PartInput) -> Result<Self, EngineError> {
        if part.kind != "bench.placeholder" {
            return Err(EngineError::new(
                ErrorCode::UnknownPart,
                format!("This lab cannot run parts of type '{}'.", part.kind),
            )
            .at(&part.id));
        }
        let frequency = part.number("frequency", 0.0, 10.0)?;
        Ok(Self {
            id: part.id.clone(),
            amplitude: part.number("amplitude", 0.0, 0.1)?,
            frequency,
            phase: (1.0, 0.0),
            turn: Self::angle(frequency, Nanos(STEP)),
        })
    }

    fn angle(frequency: f64, time: Nanos) -> (f64, f64) {
        let angle = TAU * frequency * time.seconds();
        (cos(angle), sin(angle))
    }

    fn phase_after(&self, rest: Nanos) -> (f64, f64) {
        if rest.0 == 0 {
            self.phase
        } else {
            rotate(self.phase, Self::angle(self.frequency, rest))
        }
    }
}

#[derive(Clone, Debug)]
pub struct PlaceholderEngine {
    swings: Vec<Swing>,
    time: Nanos,
    /// Time since the last whole step; always less than `STEP`.
    rest: Nanos,
}

impl PlaceholderEngine {
    fn split(quantity: &str) -> Option<(&str, usize)> {
        let (part, name) = quantity.rsplit_once('.')?;
        match name {
            "displacement" => Some((part, 0)),
            "velocity" => Some((part, 1)),
            _ => None,
        }
    }

    fn parts(scene: &SceneInput) -> Result<Vec<Swing>, EngineError> {
        scene.parts.iter().map(Swing::new).collect()
    }
}

impl Load for PlaceholderEngine {
    fn load(scene: &SceneInput) -> Result<Self, EngineError> {
        Ok(Self {
            swings: Self::parts(scene)?,
            time: Nanos(0),
            rest: Nanos(0),
        })
    }
}

impl Engine for PlaceholderEngine {
    fn apply(&mut self, scene: &SceneInput) -> Result<(), EngineError> {
        let mut next = Self::parts(scene)?;
        let same = next.len() == self.swings.len()
            && next.iter().zip(&self.swings).all(|(new, old)| {
                (&new.id, new.amplitude.to_bits(), new.frequency.to_bits())
                    == (&old.id, old.amplitude.to_bits(), old.frequency.to_bits())
            });
        if same {
            return Ok(());
        }
        for swing in &mut next {
            if let Some(old) = self.swings.iter().find(|old| old.id == swing.id) {
                swing.phase = old.phase_after(self.rest);
            }
        }
        // Whole steps are counted from this moment on.
        self.swings = next;
        self.rest = Nanos(0);
        Ok(())
    }

    fn advance(&mut self, by: Nanos) -> Result<(), EngineError> {
        let too_long = || EngineError::new(ErrorCode::BadInput, "That is too much time.");
        self.time = Nanos(self.time.0.checked_add(by.0).ok_or_else(too_long)?);
        let total = self.rest.0.checked_add(by.0).ok_or_else(too_long)?;
        for _ in 0..total / STEP {
            for swing in &mut self.swings {
                swing.phase = rotate(swing.phase, swing.turn);
            }
        }
        self.rest = Nanos(total % STEP);
        Ok(())
    }

    fn time(&self) -> Nanos {
        self.time
    }

    fn find(&self, quantity: &str) -> Result<QuantityId, EngineError> {
        Self::split(quantity)
            .and_then(|(part, offset)| {
                let index = self.swings.iter().position(|swing| swing.id == part)?;
                Some(QuantityId(index * 2 + offset))
            })
            .ok_or_else(|| {
                EngineError::new(
                    ErrorCode::UnknownQuantity,
                    format!("There is nothing called '{quantity}' to measure."),
                )
            })
    }

    fn read(&self, quantity: QuantityId) -> Result<f64, EngineError> {
        let swing = self.swings.get(quantity.0 / 2).ok_or_else(|| {
            EngineError::new(ErrorCode::UnknownQuantity, "That part no longer exists.")
        })?;
        let (c, s) = swing.phase_after(self.rest);
        Ok(if quantity.0.is_multiple_of(2) {
            swing.amplitude * c
        } else {
            -swing.amplitude * TAU * swing.frequency * s
        })
    }

    fn snapshot(&self) -> Vec<u8> {
        let mut bytes = vec![SNAPSHOT_VERSION];
        bytes.extend(self.time.0.to_le_bytes());
        bytes.extend(self.rest.0.to_le_bytes());
        for swing in &self.swings {
            bytes.extend(swing.phase.0.to_le_bytes());
            bytes.extend(swing.phase.1.to_le_bytes());
        }
        bytes
    }

    fn restore(&mut self, snapshot: &[u8]) -> Result<(), EngineError> {
        let bad = || {
            EngineError::new(
                ErrorCode::BadSnapshot,
                "This saved state does not belong to this lab.",
            )
        };
        let (version, body) = snapshot.split_first().ok_or_else(bad)?;
        let words: Vec<u64> = body
            .chunks(8)
            .map(|chunk| chunk.try_into().map(u64::from_le_bytes))
            .collect::<Result<_, _>>()
            .map_err(|_| bad())?;
        let [time, rest, phases @ ..] = words.as_slice() else {
            return Err(bad());
        };
        if *version != SNAPSHOT_VERSION || phases.len() != self.swings.len() * 2 || *rest >= STEP {
            return Err(bad());
        }
        let phases: Vec<f64> = phases.iter().map(|word| f64::from_bits(*word)).collect();
        if !phases.iter().all(|x| x.is_finite()) {
            return Err(bad());
        }
        for (swing, phase) in self.swings.iter_mut().zip(phases.chunks_exact(2)) {
            swing.phase = (phase[0], phase[1]);
        }
        self.time = Nanos(*time);
        self.rest = Nanos(*rest);
        Ok(())
    }

    fn explain(&self, quantity: &str) -> Result<Explanation, EngineError> {
        let id = self.find(quantity)?;
        let swing = &self.swings[id.0 / 2];
        let speed = TAU * swing.frequency;
        let (unit, size) = if id.0.is_multiple_of(2) {
            ("m", swing.amplitude)
        } else {
            ("m/s", swing.amplitude * speed)
        };
        Ok(Explanation {
            grade: Grade::Checked,
            // Rounding adds up: measured at most 0.12e-9 per simulated hour.
            tolerance: Some(size * 1e-9 * (1.0 + self.time.0 as f64 / HOUR)),
            unit,
            method: "Exact rotation in steps of 1 ms",
            sources: vec!["Compared with amplitude × cos(2π × frequency × time)"],
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use lab_engine::Value;

    fn scene(parts: &[(&str, f64, f64)]) -> SceneInput {
        SceneInput {
            subject: "bench".into(),
            seed: 1,
            settings: Default::default(),
            connections: vec![],
            parts: parts
                .iter()
                .map(|(id, amplitude, frequency)| PartInput {
                    id: (*id).into(),
                    kind: "bench.placeholder".into(),
                    props: [
                        ("amplitude".to_owned(), Value::Number(*amplitude)),
                        ("frequency".to_owned(), Value::Number(*frequency)),
                    ]
                    .into(),
                })
                .collect(),
        }
    }

    fn value(engine: &PlaceholderEngine, name: &str) -> f64 {
        engine.read(engine.find(name).unwrap()).unwrap()
    }

    #[test]
    fn keeps_the_engine_promises() {
        lab_engine::conformance::check::<PlaceholderEngine>(
            &scene(&[("a", 0.02, 1.0), ("b", 0.05, 3.7)]),
            &["a.displacement", "a.velocity", "b.displacement"],
            Nanos(2_345_678_901),
        );
    }

    #[test]
    fn matches_the_exact_answer_for_a_day() {
        let mut engine = PlaceholderEngine::load(&scene(&[("a", 0.05, 0.7)])).unwrap();
        for step in 1..=96u64 {
            let quarter = 900_000_000_123;
            engine.advance(Nanos(quarter)).unwrap();
            // Whole turns are removed first, so the reference itself stays exact.
            let turns = 7 * step * quarter % 10_000_000_000;
            let phase = TAU * turns as f64 / 1e10;
            let tolerance = engine.explain("a.displacement").unwrap().tolerance.unwrap();
            assert!((value(&engine, "a.displacement") - 0.05 * cos(phase)).abs() <= tolerance);
            let tolerance = engine.explain("a.velocity").unwrap().tolerance.unwrap();
            let exact = -0.05 * TAU * 0.7 * sin(phase);
            assert!((value(&engine, "a.velocity") - exact).abs() <= tolerance);
        }
    }

    #[test]
    fn editing_while_running_keeps_the_phase() {
        let mut engine = PlaceholderEngine::load(&scene(&[("a", 0.02, 1.0)])).unwrap();
        engine.advance(Nanos(125_300_000)).unwrap();
        let before = value(&engine, "a.displacement");
        engine
            .apply(&scene(&[("new", 0.01, 2.0), ("a", 0.04, 1.0)]))
            .unwrap();
        assert!((value(&engine, "a.displacement") - 2.0 * before).abs() < 1e-15);
        assert_eq!(
            value(&engine, "new.displacement").to_bits(),
            0.01f64.to_bits()
        );
        assert_eq!(engine.time(), Nanos(125_300_000));
    }

    #[test]
    fn refuses_what_it_does_not_know() {
        let mut other = scene(&[("a", 0.02, 1.0)]);
        other.parts[0].kind = "circuit.lamp".into();
        let error = PlaceholderEngine::load(&other).unwrap_err();
        assert_eq!(error.code, ErrorCode::UnknownPart);
        assert_eq!(error.part.as_deref(), Some("a"));
        for (amplitude, frequency) in [(-0.01, 1.0), (0.01, 11.0), (f64::NAN, 1.0)] {
            let error = PlaceholderEngine::load(&scene(&[("a", amplitude, frequency)]));
            assert_eq!(error.unwrap_err().code, ErrorCode::BadValue);
        }
    }

    #[test]
    fn a_failed_edit_changes_nothing() {
        let mut engine = PlaceholderEngine::load(&scene(&[("a", 0.02, 1.0)])).unwrap();
        engine.advance(Nanos(1_500_000)).unwrap();
        let before = engine.snapshot();
        assert!(engine.apply(&scene(&[("a", 0.02, 99.0)])).is_err());
        assert_eq!(engine.snapshot(), before);
    }
}
