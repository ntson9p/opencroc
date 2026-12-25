//! Keeps the open sessions and turns requests into engine calls.

use lab_circuit::CircuitEngine;
use lab_engine::{Engine, EngineError, ErrorCode, Load, Nanos, QuantityId, SceneInput};
use lab_num::selftest;
use lab_placeholder::PlaceholderEngine;
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::collections::BTreeMap;

const MAX_NANOS: f64 = 9_007_199_254_740_991.0;

/// Averages are taken over at least this many equal parts of each call.
const AVERAGE_PARTS: u64 = 64;

/// What the caller wants to know. All names are quantities such as "lamp1.current".
#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Selection {
    /// Values at the end of each call.
    quantities: Vec<String>,
    /// Mean values over each call.
    averages: Vec<String>,
    /// Values at the end of the engine's steps, but not more often than every
    /// `interval` nanoseconds.
    recorded: Vec<String>,
    interval: u64,
}

struct Session {
    engine: Box<dyn Engine>,
    quantities: Vec<QuantityId>,
    averages: Vec<QuantityId>,
    recorded: Vec<QuantityId>,
    interval: u64,
    last_recorded: Option<u64>,
}

/// The mean of quantities over time, from the values at some moments.
struct Mean {
    time: u64,
    values: Vec<f64>,
    sums: Vec<f64>,
}

impl Session {
    fn read(&self, ids: &[QuantityId], values: &mut Vec<f64>) -> Result<(), EngineError> {
        for id in ids {
            let value = self.engine.read(*id)?;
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

    /// Adds a row if this moment is worth one.
    fn record(&mut self, rows: &mut Vec<f64>) -> Result<(), EngineError> {
        if self.recorded.is_empty() {
            return Ok(());
        }
        let time = self.engine.time().0;
        let due = match self.last_recorded {
            None => true,
            Some(last) => self.engine.is_step() && time - last >= self.interval,
        };
        if due {
            self.last_recorded = Some(time);
            rows.push(time as f64);
            self.read(&self.recorded, rows)?;
        }
        Ok(())
    }

    fn mean(&self) -> Result<Mean, EngineError> {
        let mut values = Vec::with_capacity(self.averages.len());
        self.read(&self.averages, &mut values)?;
        Ok(Mean {
            time: self.engine.time().0,
            sums: vec![0.0; values.len()],
            values,
        })
    }

    /// Counts the time since the last look with the mean of both values.
    fn add_to(&self, mean: &mut Mean) -> Result<(), EngineError> {
        let time = self.engine.time().0;
        let passed = (time - mean.time) as f64;
        let before = std::mem::take(&mut mean.values);
        self.read(&self.averages, &mut mean.values)?;
        for ((sum, old), new) in mean.sums.iter_mut().zip(before).zip(&mean.values) {
            *sum += passed * (old + new) / 2.0;
        }
        mean.time = time;
        Ok(())
    }

    /// Step by step, so that nothing between the ends of the call is missed.
    fn advance(&mut self, by: u64, steps: u32, rows: &mut Vec<f64>) -> Result<Mean, EngineError> {
        let start = self.engine.time().0;
        let mut mean = self.mean()?;
        for step in 1.. {
            let rest = by - (self.engine.time().0 - start);
            // The first call also refuses times that are too long.
            self.engine.advance_within(Nanos(rest), 0)?;
            self.record(rows)?;
            let time = self.engine.time().0;
            let done = time - start >= by || step >= steps;
            if done || time - mean.time >= by / AVERAGE_PARTS {
                self.add_to(&mut mean)?;
            }
            if done {
                break;
            }
        }
        let passed = (self.engine.time().0 - start) as f64;
        if passed > 0.0 {
            mean.values = mean.sums.iter().map(|sum| sum / passed).collect();
        }
        Ok(mean)
    }
}

#[derive(Default)]
pub struct Host {
    pub reply: Vec<u8>,
    /// First the quantities, then the averages.
    pub values: Vec<f64>,
    /// Rows of the simulated time in nanoseconds and the recorded values.
    pub rows: Vec<f64>,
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

impl Host {
    fn answer(&mut self, value: &impl Serialize) {
        // Only fails for types that JSON cannot hold, which we never send.
        self.reply = serde_json::to_vec(value).unwrap_or_default();
    }

    pub fn fail(&mut self, error: &EngineError) {
        self.values.clear();
        self.rows.clear();
        self.answer(error);
    }

    pub fn open(&mut self, request: &[u8]) -> Result<(), EngineError> {
        let engine = open_engine(&parse(request)?)?;
        self.last += 1;
        self.sessions.insert(
            self.last,
            Session {
                engine,
                quantities: Vec::new(),
                averages: Vec::new(),
                recorded: Vec::new(),
                interval: 0,
                last_recorded: None,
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
        session.quantities.clear();
        session.averages.clear();
        session.recorded.clear();
        self.values.clear();
        self.rows.clear();
        Ok(())
    }

    pub fn select(&mut self, number: u32, request: &[u8]) -> Result<(), EngineError> {
        let session = session(&mut self.sessions, number)?;
        let wanted: Selection = parse(request)?;
        let find = |names: &[String]| {
            let ids = names.iter().map(|name| session.engine.find(name));
            ids.collect::<Result<Vec<_>, _>>()
        };
        let quantities = find(&wanted.quantities)?;
        let averages = find(&wanted.averages)?;
        let recorded = find(&wanted.recorded)?;
        // The same recording goes on. A new one begins at this moment.
        if recorded != session.recorded {
            session.last_recorded = None;
        }
        session.quantities = quantities;
        session.averages = averages;
        session.recorded = recorded;
        session.interval = wanted.interval;
        self.rows.clear();
        session.record(&mut self.rows)?;
        Self::measure(session, None, &mut self.values)
    }

    /// Without a mean, the present values stand for it.
    fn measure(
        session: &Session,
        mean: Option<Mean>,
        values: &mut Vec<f64>,
    ) -> Result<(), EngineError> {
        values.clear();
        session.read(&session.quantities, values)?;
        match mean {
            Some(mean) => values.extend(mean.values),
            None => session.read(&session.averages, values)?,
        }
        Ok(())
    }

    pub fn advance(&mut self, number: u32, nanos: f64, steps: u32) -> Result<(), EngineError> {
        let session = session(&mut self.sessions, number)?;
        if !(0.0..=MAX_NANOS).contains(&nanos) || nanos.fract() > 0.0 {
            return Err(EngineError::new(
                ErrorCode::BadInput,
                "Time must be a whole number of nanoseconds, zero or more.",
            ));
        }
        self.rows.clear();
        let mean = if session.averages.is_empty() && session.recorded.is_empty() {
            session.engine.advance_within(Nanos(nanos as u64), steps)?;
            None
        } else {
            Some(session.advance(nanos as u64, steps, &mut self.rows)?)
        };
        Self::measure(session, mean, &mut self.values)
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
        session.last_recorded = None;
        self.rows.clear();
        session.record(&mut self.rows)?;
        Self::measure(session, None, &mut self.values)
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
        host.select(1, br#"{"quantities":["a.displacement"]}"#)
            .unwrap();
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

    /// A 50 Hz supply with a resistor, measured in frames of 1/60 s.
    #[test]
    fn records_between_frames() {
        let scene = br#"{"subject":"circuit","parts":[
            {"id":"s","type":"circuit.acSupply","props":{"rmsVoltage":10,"frequency":50,
                "phase":0,"internalResistance":0}},
            {"id":"r","type":"circuit.resistor","props":{"resistance":10,"maxPower":100}},
            {"id":"c","type":"circuit.junction","props":{}}],
            "connections":[["s.plus","c.point"],["c.point","r.a"],["r.b","s.minus"]]}"#;
        let wanted = br#"{"quantities":["r.current"],"averages":["r.current","r.power"],
            "recorded":["r.current","r.voltage"],"interval":100000}"#;
        let run = |frame: f64, count: usize| {
            let mut host = Host::default();
            host.open(scene).unwrap();
            host.select(1, wanted).unwrap();
            let mut rows = host.rows.clone();
            let mut means = Vec::new();
            for _ in 0..count {
                host.advance(1, frame, 1000).unwrap();
                rows.extend(&host.rows);
                means.push(host.values[1..].to_vec());
            }
            (rows, means)
        };
        // Ten whole periods: no current on average, and 10 W.
        let (rows, means) = run(2e8, 1);
        assert!(means[0][0].abs() < 1e-3, "{means:?}");
        assert!((means[0][1] - 10.0).abs() < 1e-2, "{means:?}");
        let times: Vec<f64> = rows.iter().step_by(3).copied().collect();
        assert_eq!(times[..1], [0.0]);
        assert!(times.len() > 600, "{}", times.len());
        assert!(times.windows(2).all(|pair| pair[1] - pair[0] >= 1e5));
        for row in rows.chunks(3) {
            let volts = std::f64::consts::SQRT_2
                * 10.0
                * lab_num::sin(row[0] * 1e-9 * 100.0 * std::f64::consts::PI);
            assert!((row[2] - volts).abs() < 0.01, "{row:?}");
            assert!((row[1] * 10.0 - row[2]).abs() < 1e-9, "{row:?}");
        }
        // Slower devices ask for shorter times, but record the same moments.
        let (pieces, _) = run(1e6 / 3.0 + 2.0 / 3.0, 599);
        assert!(pieces.len() > 1000);
        assert_eq!(pieces, rows[..pieces.len()]);
    }

    #[test]
    fn a_recording_goes_on_after_an_edit() {
        let mut host = Host::default();
        host.open(SCENE).unwrap();
        let wanted = br#"{"recorded":["a.displacement"],"interval":0}"#;
        host.select(1, wanted).unwrap();
        assert_eq!(host.rows, [0.0, 0.02]);
        host.select(1, wanted).unwrap();
        assert!(host.rows.is_empty());
        // The placeholder has no steps to record.
        host.advance(1, 1e6, 9).unwrap();
        assert!(host.rows.is_empty());
        host.apply(1, SCENE).unwrap();
        host.select(1, wanted).unwrap();
        let displacement = host.rows[1];
        assert_eq!(host.rows, [1e6, displacement]);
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
        let missing = host.select(1, br#"{"averages":["a.mass"]}"#).unwrap_err();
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
