//! Keeps the open sessions and turns requests into engine calls.

use crate::meter::{Course, Meter, Moment, Sums};
use lab_circuit::CircuitEngine;
use lab_engine::{Engine, EngineError, ErrorCode, Load, Nanos, QuantityId, SceneInput};
use lab_num::selftest;
use lab_placeholder::PlaceholderEngine;
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::collections::BTreeMap;

const MAX_NANOS: f64 = 9_007_199_254_740_991.0;

/// Most jumps in a row that are recorded although they come faster than `interval`.
const MOST_JUMPS: f64 = 16.0;
/// A jump by this part of a value is only rounding.
const ROUNDING: f64 = 1e-9;

/// What the caller wants to know. All names are quantities such as "lamp1.current".
#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Selection {
    /// Values at the end of each call.
    quantities: Vec<String>,
    /// Mean values over each call. Meters show the same quantities.
    averages: Vec<String>,
    /// Sums of some `averages`, each with a factor. They count as further averages.
    /// Such a sum is the current in a wire that joins several others.
    combined: Vec<Vec<(usize, f64)>>,
    /// Whether the means of the squares of everything that is averaged follow.
    squares: bool,
    /// Values at the end of the engine's steps, but not more often than every
    /// `interval` nanoseconds. A jump has two rows, unless jumps are too frequent.
    recorded: Vec<String>,
    interval: u64,
}

struct Session {
    engine: Box<dyn Engine>,
    quantities: Vec<QuantityId>,
    averages: Vec<QuantityId>,
    combined: Vec<Vec<(usize, f64)>>,
    squares: bool,
    recorded: Vec<QuantityId>,
    /// Names of the recorded quantities.
    names: Vec<String>,
    interval: u64,
    last_recorded: Option<u64>,
    /// How many jumps may be recorded now, and when that was counted.
    jumps: (f64, u64),
    /// Values just before the last edit.
    left: Option<Left>,
    meter: Option<Meter>,
    /// What everything that is averaged was like until now.
    course: Option<Course>,
}

struct Left {
    time: u64,
    names: Vec<String>,
    values: Vec<f64>,
}

fn differ(one: &[f64], other: &[f64]) -> bool {
    let far = |(a, b): (&f64, &f64)| (a - b).abs() > ROUNDING * a.abs().max(b.abs());
    one.iter().zip(other).any(far)
}

impl Session {
    fn read(&self, ids: &[QuantityId], values: &mut Vec<f64>) -> Result<(), EngineError> {
        for id in ids {
            values.push(self.engine.read(*id)?);
        }
        Ok(())
    }

    fn read_before(&self, ids: &[QuantityId]) -> Result<Vec<f64>, EngineError> {
        ids.iter().map(|id| self.engine.read_before(*id)).collect()
    }

    fn combine(&self, mut values: Vec<f64>) -> Vec<f64> {
        for terms in &self.combined {
            let parts = terms.iter().map(|(index, factor)| values[*index] * factor);
            values.push(parts.sum());
        }
        values
    }

    /// Everything that is averaged, at this moment.
    fn read_averaged(&self) -> Result<Vec<f64>, EngineError> {
        let mut values = Vec::with_capacity(self.averages.len() + self.combined.len());
        self.read(&self.averages, &mut values)?;
        Ok(self.combine(values))
    }

    /// Adds a row if this moment is worth one.
    fn record(&mut self, rows: &mut Vec<f64>) -> Result<(), EngineError> {
        if self.recorded.is_empty() {
            return Ok(());
        }
        let time = self.engine.time().0;
        if self.last_recorded == Some(time) {
            return Ok(());
        }
        let due = match self.last_recorded {
            None => true,
            Some(last) => self.engine.is_step() && time - last >= self.interval,
        };
        let before = if self.last_recorded.is_some() && self.engine.has_jumped() {
            self.read_before(&self.recorded)?
        } else {
            Vec::new()
        };
        if !due && before.is_empty() {
            return Ok(());
        }
        let mut now = Vec::with_capacity(self.recorded.len());
        self.read(&self.recorded, &mut now)?;
        let jumps = !before.is_empty() && differ(&before, &now) && self.may_jump(time);
        if jumps {
            rows.push(time as f64);
            rows.extend(before);
        }
        if due || jumps {
            self.last_recorded = Some(time);
            rows.push(time as f64);
            rows.extend(now);
        }
        Ok(())
    }

    /// An edit is a jump, too: puts the values just before it above the first row.
    fn show_edit(&mut self, rows: &mut Vec<f64>) {
        let time = self.engine.time().0;
        let Some(left) = self.left.as_ref().filter(|left| left.time == time) else {
            return;
        };
        let values = self.names.iter().map(|name| {
            let mut names = left.names.iter();
            let place = names.position(|other| other == name);
            place.map_or(f64::NAN, |place| left.values[place])
        });
        let before: Vec<f64> = values.collect();
        if rows.get(1..).is_some_and(|now| differ(&before, now)) {
            rows.splice(..0, std::iter::once(time as f64).chain(before));
        }
    }

    /// On average one jump per interval, so that a fast square wave does not fill
    /// the memory. All steps are the same on every device, and so is this.
    fn may_jump(&mut self, time: u64) -> bool {
        let (left, since) = self.jumps;
        let more = (time - since) as f64 / self.interval.max(1) as f64;
        let left = (left + more).min(MOST_JUMPS);
        self.jumps = (left, time);
        if left < 1.0 {
            return false;
        }
        self.jumps.0 = left - 1.0;
        true
    }

    /// Everything that is averaged, with the values before and after a sudden change.
    fn arrive(&self) -> Result<(Moment, Option<Moment>), EngineError> {
        let time = self.engine.time().0;
        let moment = |values| Moment { time, values };
        let now = moment(self.read_averaged()?);
        if !self.engine.has_jumped() {
            return Ok((now, None));
        }
        let before = self.combine(self.read_before(&self.averages)?);
        Ok((moment(before), Some(now)))
    }

    /// Step by step, so that nothing between the ends of the call is missed.
    fn advance(&mut self, by: u64, steps: u32, rows: &mut Vec<f64>) -> Result<Sums, EngineError> {
        let start = self.engine.time().0;
        let count = self.averages.len() + self.combined.len();
        // The call and the meter want the same, but not for the same time.
        let (mut sums, mut latest) = (Sums::new(count), Sums::new(count));
        let known = self.course.take();
        let mut course = match known.filter(|course| course.time() == Some(start)) {
            Some(course) => course,
            None => Course::new(Moment {
                time: start,
                values: self.read_averaged()?,
            }),
        };
        for step in 1.. {
            let now = self.engine.time().0;
            let mut rest = by - (now - start);
            if let Some(meter) = &self.meter {
                rest = rest.min(meter.ends().saturating_sub(now).max(1));
            }
            // The first call also refuses times that are too long.
            self.engine.advance_within(Nanos(rest), 0)?;
            self.record(rows)?;
            let time = self.engine.time().0;
            let done = time - start >= by || step >= steps;
            let is_full = self
                .meter
                .as_ref()
                .is_some_and(|meter| time >= meter.ends());
            let (until, after) = self.arrive()?;
            let ends = done || is_full || after.is_some();
            course.go_on(until, ends, |piece| latest.add(piece));
            if done || is_full {
                sums.join(&latest);
                if let Some(meter) = &mut self.meter {
                    meter.add(time, &latest);
                }
                latest = Sums::new(count);
            }
            if let Some(after) = after {
                course = Course::new(after);
            }
            if done {
                break;
            }
        }
        self.course = Some(course);
        Ok(sums)
    }

    /// Meters begin again if they shall look at another length of time.
    fn look_over(&mut self, window: u64) {
        if self.meter.as_ref().map_or(0, |meter| meter.window) != window {
            let (period, now) = (self.engine.period(), self.engine.time().0);
            let count = self.averages.len() + self.combined.len();
            self.meter = (window > 0).then(|| Meter::new(window, period, now, count));
        }
    }
}

#[derive(Default)]
pub struct Host {
    pub reply: Vec<u8>,
    /// First the quantities, then the averages and, if somebody wants to know them,
    /// the means of their squares. For meters, there follow:
    /// 1. everything that is averaged, at this moment;
    /// 2. 1 if they cover whole periods, otherwise 0;
    /// 3. as soon as they are known, mean values and then effective values.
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
                combined: Vec::new(),
                squares: false,
                recorded: Vec::new(),
                names: Vec::new(),
                interval: 0,
                last_recorded: None,
                jumps: (MOST_JUMPS, 0),
                left: None,
                meter: None,
                course: None,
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
        let before = if session.last_recorded.is_some() {
            let mut values = Vec::new();
            session.read(&session.recorded, &mut values)?;
            values
        } else {
            Vec::new()
        };
        session.engine.apply(&parse(request)?)?;
        // Several edits can happen at one moment. The first one counts.
        let time = session.engine.time().0;
        if session.left.as_ref().is_none_or(|left| left.time != time) {
            session.left = (!before.is_empty()).then(|| Left {
                time,
                names: std::mem::take(&mut session.names),
                values: before,
            });
        }
        session.meter = None;
        session.course = None;
        session.quantities.clear();
        session.averages.clear();
        session.combined.clear();
        session.squares = false;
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
        let count = averages.len();
        let mut places = wanted.combined.iter().flatten();
        if places.any(|(index, factor)| *index >= count || !factor.is_finite()) {
            return Err(EngineError::new(
                ErrorCode::BadInput,
                "A sum refers to a quantity that is not in the list.",
            ));
        }
        session.averages = averages;
        session.combined = wanted.combined;
        session.squares = wanted.squares;
        session.recorded = recorded;
        session.interval = wanted.interval;
        session.names = wanted.recorded;
        session.meter = None;
        session.course = None;
        self.rows.clear();
        session.record(&mut self.rows)?;
        session.show_edit(&mut self.rows);
        Self::measure(session, None, &mut self.values)
    }

    /// Without sums over some time, the present values stand for the means.
    fn measure(
        session: &Session,
        sums: Option<Sums>,
        values: &mut Vec<f64>,
    ) -> Result<(), EngineError> {
        values.clear();
        session.read(&session.quantities, values)?;
        if let Some(sums) = sums.filter(|sums| sums.nanos > 0) {
            values.extend(sums.means());
            if session.squares {
                values.extend(sums.squares());
            }
        } else {
            let now = session.read_averaged()?;
            values.extend(&now);
            if session.squares {
                values.extend(now.iter().map(|value| value * value));
            }
        }
        if let Some(meter) = &session.meter {
            values.extend(session.read_averaged()?);
            values.push(f64::from(u8::from(meter.has_rhythm())));
            meter.read(values);
        }
        Ok(())
    }

    /// Meters show what happened in the last `window` nanoseconds. 0 stands for no
    /// meters.
    pub fn advance(
        &mut self,
        number: u32,
        nanos: f64,
        steps: u32,
        window: f64,
    ) -> Result<(), EngineError> {
        let session = session(&mut self.sessions, number)?;
        let is_time = |time: f64| (0.0..=MAX_NANOS).contains(&time) && time.fract() == 0.0;
        if !is_time(nanos) || !is_time(window) {
            return Err(EngineError::new(
                ErrorCode::BadInput,
                "Time must be a whole number of nanoseconds, zero or more.",
            ));
        }
        self.rows.clear();
        session.look_over(window as u64);
        let sums = if session.averages.is_empty() && session.recorded.is_empty() {
            session.engine.advance_within(Nanos(nanos as u64), steps)?;
            None
        } else {
            Some(session.advance(nanos as u64, steps, &mut self.rows)?)
        };
        Self::measure(session, sums, &mut self.values)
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
        session.meter = None;
        session.course = None;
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
        host.advance(1, 5e8, 1, 0.0).unwrap();
        assert!((host.values[0] + 0.02).abs() < 1e-12);
        host.snapshot(1).unwrap();
        let snapshot = host.reply.clone();
        host.advance(1, 1.0, 1, 0.0).unwrap();
        host.restore(1, &snapshot).unwrap();
        assert!((host.values[0] + 0.02).abs() < 1e-12);
        host.explain(1, br#""a.displacement""#).unwrap();
        assert_eq!(reply(&host)["grade"], "checked");
        host.apply(1, SCENE).unwrap();
        assert!(host.values.is_empty());
        host.close(1).unwrap();
        assert_eq!(
            host.advance(1, 1.0, 1, 0.0).unwrap_err().code,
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
                host.advance(1, frame, 1000, 0.0).unwrap();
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

    /// A generator of 5 V on 100 Ω. Returns the recording, all averages of 1/60 s and
    /// what meters show after half a second.
    fn pulses(signal: &str) -> (Vec<f64>, Vec<Vec<f64>>, Vec<f64>) {
        let scene = format!(
            r#"{{"subject":"circuit","parts":[
            {{"id":"g","type":"circuit.signalGenerator","props":{{"waveform":"sine","amplitude":5,
                "offset":0,"phase":0,"duty":0.5,"internalResistance":0,{signal}}}}},
            {{"id":"r","type":"circuit.resistor","props":{{"resistance":100,"maxPower":100}}}}],
            "connections":[["g.plus","r.a"],["r.b","g.minus"]]}}"#
        );
        let mut host = Host::default();
        host.open(scene.as_bytes())
            .unwrap_or_else(|e| panic!("{e:?}"));
        let wanted = br#"{"averages":["r.voltage","r.power"],"recorded":["r.voltage"],
            "interval":100000}"#;
        host.select(1, wanted).unwrap();
        let (mut rows, mut means) = (host.rows.clone(), Vec::new());
        let mut shown = Vec::new();
        for _ in 0..30 {
            host.advance(1, 16_666_667.0, 100_000, 1e8).unwrap();
            rows.extend(&host.rows);
            means.push(host.values[..2].to_vec());
            shown = host.values[5..].to_vec();
        }
        (rows, means, shown)
    }

    fn area(rows: &[f64]) -> f64 {
        let rows: Vec<&[f64]> = rows.chunks(2).collect();
        let pairs = rows.windows(2);
        pairs
            .map(|two| (two[1][0] - two[0][0]) * 1e-9 * (two[0][1] + two[1][1]) / 2.0)
            .sum()
    }

    #[test]
    fn jumps_are_seen_from_both_sides() {
        for (frequency, duty) in [(100.0, 0.1), (1000.0, 0.01), (1000.0, 0.1), (1000.0, 0.9)] {
            let signal = format!(r#""waveform":"pulse","frequency":{frequency},"duty":{duty}"#);
            let (rows, means, shown) = pulses(&signal);
            let mean = means.iter().map(|two| two[0]).sum::<f64>() / 30.0;
            let expected = 5.0 * duty;
            assert!((mean / expected - 1.0).abs() < 0.02, "{signal}: {mean}");
            assert!(
                (area(&rows) / 0.5 / expected - 1.0).abs() < 0.02,
                "{signal}"
            );
            assert_eq!(shown.len(), 4);
            assert!(
                (shown[0] / expected - 1.0).abs() < 1e-6,
                "{signal} {shown:?}"
            );
            assert!((shown[1] / (0.25 * duty) - 1.0).abs() < 1e-6, "{shown:?}");
            // The direction never changes, so there is no effective value.
            assert!(shown[2].is_nan() && shown[3].is_nan());
        }
        // Straight up and down, not a triangle.
        let (rows, _, shown) = pulses(r#""waveform":"square","frequency":100"#);
        assert!(rows.chunks(2).all(|row| (row[1].abs() - 5.0).abs() < 1e-9));
        assert!(shown[0].abs() < 1e-9 && (shown[2] - 5.0).abs() < 1e-9);
    }

    #[test]
    fn meters_show_whole_periods() {
        for (frequency, offset) in [(50.0, 0.0), (60.0, 0.0), (130.0, 2.0), (9.0, 0.0)] {
            let signal = format!(r#""frequency":{frequency},"offset":{offset}"#);
            let (_, _, shown) = pulses(&signal);
            assert!((shown[0] - offset).abs() < 2e-3, "{signal} {shown:?}");
            let effective = f64::sqrt(12.5 + offset * offset);
            assert!(
                (shown[2] / effective - 1.0).abs() < 1e-3,
                "{signal} {shown:?}"
            );
            assert!((shown[1] / (effective * effective / 100.0) - 1.0).abs() < 2e-3);
        }
        // Slow enough to follow with the eyes.
        let (_, means, shown) = pulses(r#""frequency":1"#);
        assert!(means.iter().any(|two| two[0] > 4.9));
        assert!(shown[2].is_nan());
        // At other speeds, the tenth of a second is longer or shorter.
        let (_, _, shown) = pulses(r#""frequency":50,"offset":7"#);
        assert!(shown[2].is_nan() && (shown[0] - 7.0).abs() < 2e-3);
    }

    /// A generator of 5 V, with a coil of 20 mH and 10 Ω. Returns the recording and what
    /// meters show after half a second.
    fn with_coil(signal: &str) -> (Vec<f64>, Vec<f64>) {
        let scene = format!(
            r#"{{"subject":"circuit","parts":[
            {{"id":"g","type":"circuit.signalGenerator","props":{{"waveform":"square",
                "amplitude":5,"offset":0,"phase":0,"duty":0.5,"internalResistance":0,{signal}}}}},
            {{"id":"l","type":"circuit.inductor","props":{{"inductance":0.02,"resistance":0,
                "initialCurrent":0,"maxCurrent":100}}}},
            {{"id":"r","type":"circuit.resistor","props":{{"resistance":10,"maxPower":100}}}}],
            "connections":[["g.plus","l.a"],["l.b","r.a"],["r.b","g.minus"]]}}"#
        );
        let mut host = Host::default();
        host.open(scene.as_bytes())
            .unwrap_or_else(|e| panic!("{e:?}"));
        let wanted = br#"{"averages":["r.current","r.power"],"recorded":["r.power"]}"#;
        host.select(1, wanted).unwrap();
        host.advance(1, 4.9e8, 1_000_000, 1e8).unwrap();
        host.advance(1, 1e7, 1_000_000, 1e8).unwrap();
        (host.rows.clone(), host.values[5..].to_vec())
    }

    /// Meters show the right values however few steps the engine needs.
    #[test]
    fn every_wave_has_its_own_effective_value() {
        let close = |shown: f64, expected: f64, what: &str| {
            assert!((shown / expected - 1.0).abs() < 1e-4, "{what}: {shown}");
        };
        // A triangle: the amplitude by the root of three.
        for (frequency, offset) in [(50.0, 0.0), (47.0, 0.0), (3000.0, 0.0), (50.0, 2.0)] {
            let signal =
                format!(r#""waveform":"triangle","frequency":{frequency},"offset":{offset}"#);
            let (rows, _, shown) = pulses(&signal);
            let square: f64 = 25.0 / 3.0 + offset * offset;
            close(shown[2], square.sqrt(), &signal);
            close(shown[1], square / 100.0, &signal);
            assert!((shown[0] - offset).abs() < 1e-3, "{signal}: {shown:?}");
            assert!(rows
                .iter()
                .skip(1)
                .step_by(2)
                .all(|volts| *volts <= 7.0 + 1e-9));
        }
        // A coil makes something like a triangle from a square wave, bent a little.
        for frequency in [200.0, 1000.0, 5000.0] {
            let signal = format!(r#""frequency":{frequency}"#);
            let (_, shown) = with_coil(&signal);
            // In half a period, the current goes from -a to a: i = 0.5 (1 - k exp(-x)).
            let half = 10.0 / 0.02 / (2.0 * frequency);
            let k = 2.0 / (1.0 + lab_num::exp(-half));
            let once = (1.0 - lab_num::exp(-half)) / half;
            let twice = (1.0 - lab_num::exp(-2.0 * half)) / (2.0 * half);
            let square = 0.25 * (1.0 - 2.0 * k * once + k * k * twice);
            close(shown[2], square.sqrt(), &signal);
            close(shown[1], 10.0 * square, &signal);
        }
        // Very short pulses: a triangle on top of something nearly constant.
        let (_, shown) = with_coil(r#""waveform":"pulse","frequency":1000,"duty":0.01"#);
        assert!((shown[0] / 0.005 - 1.0).abs() < 1e-4, "{shown:?}");
    }

    /// A graph joins the recorded moments with straight lines.
    #[test]
    fn a_recording_shows_bent_curves() {
        let area = |rows: &[f64]| {
            let rows: Vec<&[f64]> = rows.chunks(2).collect();
            let length = rows[rows.len() - 1][0] - rows[0][0];
            let pairs = rows.windows(2);
            let sum: f64 = pairs
                .map(|two| (two[1][0] - two[0][0]) * (two[0][1] + two[1][1]) / 2.0)
                .sum();
            sum / length
        };
        for frequency in [100.0, 1000.0] {
            let (rows, shown) = with_coil(&format!(r#""frequency":{frequency}"#));
            let mean = area(&rows);
            assert!((mean / shown[1] - 1.0).abs() < 0.01, "{mean} {shown:?}");
        }
    }

    #[test]
    fn mean_squares_follow_the_averages() {
        let scene = br#"{"subject":"circuit","parts":[
            {"id":"g","type":"circuit.signalGenerator","props":{"waveform":"triangle",
                "frequency":50,"amplitude":5,"offset":0,"phase":0,"duty":0.5,
                "internalResistance":0}},
            {"id":"r","type":"circuit.resistor","props":{"resistance":100,"maxPower":100}}],
            "connections":[["g.plus","r.a"],["r.b","g.minus"]]}"#;
        let mut host = Host::default();
        host.open(scene).unwrap();
        let wanted = br#"{"quantities":["r.current"],"averages":["r.voltage","r.power"],
            "squares":true}"#;
        host.select(1, wanted).unwrap();
        assert_eq!(host.values.len(), 5);
        // However the caller divides one period.
        for piece in [2e7f64, 1.3e6, 7e6] {
            let (mut volts, mut squares, mut passed) = (0.0f64, 0.0f64, 0.0);
            while passed < 2e7 {
                let next = piece.min(2e7 - passed);
                host.advance(1, next, 1000, 0.0).unwrap();
                volts += next * host.values[1];
                squares += next * host.values[3];
                passed += next;
            }
            assert!((volts / 2e7).abs() < 1e-6, "{volts}");
            assert!((squares / 2e7 * 3.0 / 25.0 - 1.0).abs() < 1e-6, "{squares}");
        }
    }

    #[test]
    fn sums_are_averaged_like_quantities() {
        let mut host = Host::default();
        host.open(SCENE).unwrap();
        let wanted = br#"{"averages":["a.displacement"],"combined":[[[0,-2],[0,0.5]]]}"#;
        host.select(1, wanted).unwrap();
        assert_eq!(host.values, [0.02, -0.03]);
        host.advance(1, 1e8, 9, 1e9).unwrap();
        // The averages, the present values, no rhythm, and nothing on the meters yet.
        assert_eq!(host.values.len(), 5);
        assert!((host.values[1] + 1.5 * host.values[0]).abs() < 1e-15);
        assert!(host.values[4].abs() < 1e-15);
        let bad = host.select(1, br#"{"averages":[],"combined":[[[0,1]]]}"#);
        assert_eq!(bad.unwrap_err().code, ErrorCode::BadInput);
    }

    #[test]
    fn an_edit_is_a_jump() {
        let scene = |closed: bool| {
            format!(
                r#"{{"subject":"circuit","parts":[
                {{"id":"b","type":"circuit.cell","props":{{"voltage":1.5,"internalResistance":0.01,
                    "limitedCharge":false,"charge":7200}}}},
                {{"id":"s","type":"circuit.switch","props":{{"closed":{closed}}}}},
                {{"id":"r","type":"circuit.resistor","props":{{"resistance":100,"maxPower":100}}}}],
                "connections":[["b.plus","s.a"],["s.b","r.a"],["r.b","b.minus"]]}}"#
            )
        };
        let mut host = Host::default();
        host.open(scene(true).as_bytes()).unwrap();
        let wanted = br#"{"recorded":["r.voltage"],"interval":100000}"#;
        host.select(1, wanted).unwrap();
        host.advance(1, 5e6, 1000, 0.0).unwrap();
        host.apply(1, scene(false).as_bytes()).unwrap();
        let more = br#"{"recorded":["r.voltage","r.current"],"interval":100000}"#;
        host.select(1, more).unwrap();
        let rows = &host.rows;
        assert_eq!(rows.len(), 6);
        assert!((rows[0] - 5e6).abs() < 0.5 && rows[1] > 1.4 && rows[2].is_nan());
        assert!((rows[3] - 5e6).abs() < 0.5 && rows[4].abs() < 1e-3 && rows[5].abs() < 1e-3);
        host.select(1, more).unwrap();
        assert!(host.rows.is_empty());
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
        host.advance(1, 1e6, 9, 0.0).unwrap();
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
            let error = host.advance(1, nanos, 1, 0.0).unwrap_err();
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
