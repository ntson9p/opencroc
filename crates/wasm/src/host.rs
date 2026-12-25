//! Keeps the open sessions and turns requests into engine calls.

use lab_circuit::CircuitEngine;
use lab_engine::{Engine, EngineError, ErrorCode, Load, Nanos, QuantityId, SceneInput};
use lab_num::selftest;
use lab_placeholder::PlaceholderEngine;
use serde::{de::DeserializeOwned, Serialize};
use std::collections::BTreeMap;

const MAX_NANOS: f64 = 9_007_199_254_740_991.0;

struct Session {
    engine: Box<dyn Engine>,
    selection: Vec<QuantityId>,
}

#[derive(Default)]
pub struct Host {
    pub reply: Vec<u8>,
    pub values: Vec<f64>,
    sessions: BTreeMap<u32, Session>,
    last: u32,
}

fn open_engine(scene: &SceneInput) -> Result<Box<dyn Engine>, EngineError> {
    match scene.subject.as_str() {
        "bench" => Ok(Box::new(PlaceholderEngine::load(scene)?)),
        "circuit" => Ok(Box::new(CircuitEngine::load(scene)?)),
        other => Err(EngineError::new(
            ErrorCode::UnknownSubject,
            format!("There is no engine for '{other}' yet."),
        )),
    }
}

fn parse<T: DeserializeOwned>(request: &[u8]) -> Result<T, EngineError> {
    serde_json::from_slice(request)
        .map_err(|error| EngineError::new(ErrorCode::BadInput, error.to_string()))
}

fn session(
    sessions: &mut BTreeMap<u32, Session>,
    number: u32,
) -> Result<&mut Session, EngineError> {
    sessions.get_mut(&number).ok_or_else(|| {
        EngineError::new(
            ErrorCode::BadInput,
            format!("Session {number} is not open."),
        )
    })
}

fn measure(session: &Session, values: &mut Vec<f64>) -> Result<(), EngineError> {
    values.clear();
    for id in &session.selection {
        let value = session.engine.read(*id)?;
        if !value.is_finite() {
            return Err(EngineError::new(
                ErrorCode::NotModelled,
                "The engine could not work out a value.",
            ));
        }
        values.push(value);
    }
    Ok(())
}

impl Host {
    fn answer(&mut self, value: &impl Serialize) {
        // Only fails for types that JSON cannot hold, which we never send.
        self.reply = serde_json::to_vec(value).unwrap_or_default();
    }

    pub fn fail(&mut self, error: &EngineError) {
        self.values.clear();
        self.answer(error);
    }

    pub fn open(&mut self, request: &[u8]) -> Result<(), EngineError> {
        let engine = open_engine(&parse(request)?)?;
        self.last += 1;
        self.sessions.insert(
            self.last,
            Session {
                engine,
                selection: Vec::new(),
            },
        );
        self.answer(&BTreeMap::from([("session", self.last)]));
        Ok(())
    }

    pub fn close(&mut self, number: u32) -> Result<(), EngineError> {
        session(&mut self.sessions, number)?;
        self.sessions.remove(&number);
        Ok(())
    }

    pub fn apply(&mut self, number: u32, request: &[u8]) -> Result<(), EngineError> {
        let session = session(&mut self.sessions, number)?;
        session.engine.apply(&parse(request)?)?;
        session.selection.clear();
        self.values.clear();
        Ok(())
    }

    pub fn select(&mut self, number: u32, request: &[u8]) -> Result<(), EngineError> {
        let session = session(&mut self.sessions, number)?;
        let names: Vec<String> = parse(request)?;
        session.selection = names
            .iter()
            .map(|name| session.engine.find(name))
            .collect::<Result<_, _>>()?;
        measure(session, &mut self.values)
    }

    pub fn advance(&mut self, number: u32, nanos: f64, steps: u32) -> Result<(), EngineError> {
        let session = session(&mut self.sessions, number)?;
        if !(0.0..=MAX_NANOS).contains(&nanos) || nanos.fract() > 0.0 {
            return Err(EngineError::new(
                ErrorCode::BadInput,
                "Time must be a whole number of nanoseconds, zero or more.",
            ));
        }
        session.engine.advance_within(Nanos(nanos as u64), steps)?;
        measure(session, &mut self.values)
    }

    /// Nanoseconds since the start, or -1 if there is no such session.
    pub fn time(&self, number: u32) -> f64 {
        let session = self.sessions.get(&number);
        session.map_or(-1.0, |session| session.engine.time().0 as f64)
    }

    pub fn snapshot(&mut self, number: u32) -> Result<(), EngineError> {
        self.reply = session(&mut self.sessions, number)?.engine.snapshot();
        Ok(())
    }

    pub fn restore(&mut self, number: u32, request: &[u8]) -> Result<(), EngineError> {
        let session = session(&mut self.sessions, number)?;
        session.engine.restore(request)?;
        measure(session, &mut self.values)
    }

    pub fn explain(&mut self, number: u32, request: &[u8]) -> Result<(), EngineError> {
        let name: String = parse(request)?;
        let about = session(&mut self.sessions, number)?.engine.explain(&name)?;
        self.answer(&about);
        Ok(())
    }

    pub fn notices(&mut self, number: u32) -> Result<(), EngineError> {
        let notices = session(&mut self.sessions, number)?.engine.notices();
        self.answer(&notices);
        Ok(())
    }

    pub fn selftest(&mut self) -> Result<(), EngineError> {
        let hex = |hash: u64| format!("{hash:016x}");
        self.answer(&BTreeMap::from([
            ("functions", hex(selftest::functions(20_000))),
            ("pendulum", hex(selftest::pendulum(100_000))),
        ]));
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCENE: &[u8] = br#"{"subject":"bench","parts":[
        {"id":"a","type":"bench.placeholder","props":{"amplitude":0.02,"frequency":1}}]}"#;

    fn reply(host: &Host) -> serde_json::Value {
        serde_json::from_slice(&host.reply).unwrap()
    }

    #[test]
    fn runs_a_session() {
        let mut host = Host::default();
        host.open(SCENE).unwrap();
        assert_eq!(reply(&host)["session"], 1);
        host.select(1, br#"["a.displacement"]"#).unwrap();
        assert_eq!(host.values, [0.02]);
        host.advance(1, 5e8, 1).unwrap();
        assert!((host.values[0] + 0.02).abs() < 1e-12);
        host.snapshot(1).unwrap();
        let snapshot = host.reply.clone();
        host.advance(1, 1.0, 1).unwrap();
        host.restore(1, &snapshot).unwrap();
        assert!((host.values[0] + 0.02).abs() < 1e-12);
        host.explain(1, br#""a.displacement""#).unwrap();
        assert_eq!(reply(&host)["grade"], "checked");
        host.apply(1, SCENE).unwrap();
        assert!(host.values.is_empty());
        host.close(1).unwrap();
        assert_eq!(
            host.advance(1, 1.0, 1).unwrap_err().code,
            ErrorCode::BadInput
        );
    }

    #[test]
    fn runs_circuits_and_reports_notices() {
        let mut host = Host::default();
        let supply = r#"{"id":"b","type":"circuit.cell","props":{"voltage":1.5,
            "internalResistance":0.01,"limitedCharge":false,"charge":7200}}"#;
        let wires = r#"[["b.plus","b.minus"]]"#;
        let open = format!(r#"{{"subject":"circuit","parts":[{supply}]}}"#);
        host.open(open.as_bytes()).unwrap();
        host.notices(1).unwrap();
        assert_eq!(reply(&host)[0]["code"], "circuit.incomplete");
        let short = format!(r#"{{"subject":"circuit","parts":[{supply}],"connections":{wires}}}"#);
        host.apply(1, short.as_bytes()).unwrap();
        host.notices(1).unwrap();
        assert_eq!(reply(&host)[0]["code"], "circuit.shortCircuit");
        assert_eq!(reply(&host)[0]["part"], "b");
    }

    #[test]
    fn refuses_bad_requests() {
        let mut host = Host::default();
        assert_eq!(host.open(b"{").unwrap_err().code, ErrorCode::BadInput);
        let unknown = host.open(br#"{"subject":"magic","parts":[]}"#).unwrap_err();
        assert_eq!(unknown.code, ErrorCode::UnknownSubject);
        host.open(SCENE).unwrap();
        for nanos in [-1.0, 0.5, f64::NAN, f64::INFINITY, 1e300] {
            let error = host.advance(1, nanos, 1).unwrap_err();
            assert_eq!(error.code, ErrorCode::BadInput, "{nanos}");
        }
        let missing = host.select(1, br#"["a.mass"]"#).unwrap_err();
        assert_eq!(missing.code, ErrorCode::UnknownQuantity);
    }

    /// The same file is checked in Node.js and in every browser.
    #[test]
    fn selftest_matches_the_recorded_bits() {
        let mut host = Host::default();
        host.selftest().unwrap();
        let recorded: serde_json::Value =
            serde_json::from_str(include_str!("../../../tests/reference/repeatability.json"))
                .unwrap();
        assert_eq!(reply(&host), recorded["hashes"]);
    }
}
