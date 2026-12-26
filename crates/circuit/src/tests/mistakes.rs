//! Deliberate mistakes (spec 11): each one below makes the physics a little
//! wrong. The reference circuits must notice all of them; otherwise a real
//! mistake of that kind could stay hidden.

use super::reference::{all, errors, Reference};
use crate::network::{Action, Kind, Level, Network, Reading, Target};
use std::cell::RefCell;
use std::rc::Rc;
use std::sync::atomic::{AtomicUsize, Ordering};

/// Spoils a network. Returns how many things it has changed.
type Spoil = dyn Fn(&mut Network) -> usize;

thread_local! {
    static MISTAKE: RefCell<Option<(Rc<Spoil>, usize)>> = const { RefCell::new(None) };
}

/// Called for every network that is built in a test.
pub fn spoil(net: &mut Network) {
    let mistake = MISTAKE.with_borrow(|m| m.as_ref().map(|(spoil, _)| Rc::clone(spoil)));
    if let Some(spoil) = mistake {
        let changed = spoil(net);
        MISTAKE.with_borrow_mut(|m| {
            if let Some((_, count)) = m {
                *count += changed;
            }
        });
    }
}

/// Changes the elements for which `change` returns true.
fn elements(change: impl Fn(&mut Kind) -> bool + 'static) -> Rc<Spoil> {
    Rc::new(move |net| {
        let list = net.elements.iter_mut();
        list.filter_map(|e| change(&mut e.kind).then_some(()))
            .count()
    })
}

/// Multiplies one number in each element of a kind.
macro_rules! scale {
    ($by:expr, $kind:pat => $($number:expr),+) => {
        elements(|kind| {
            #[allow(irrefutable_let_patterns)]
            let $kind = kind else { return false };
            $(*$number *= $by;)+
            true
        })
    };
}

/// Replaces a function by one that changes its result.
fn wrap(reading: &mut Reading, change: impl Fn(f64) -> f64 + 'static) {
    let old = std::mem::replace(reading, Box::new(|_| 0.0));
    *reading = Box::new(move |view| change(old(view)));
}

fn waves(change: impl Fn(&mut crate::network::Wave) + 'static) -> Rc<Spoil> {
    Rc::new(move |net| {
        net.waves.iter_mut().for_each(&change);
        net.waves.len()
    })
}

/// Changes the delay of slow units (relays) or of fast ones (logic, chips).
fn delays(slow: bool, by: f64) -> Rc<Spoil> {
    Rc::new(move |net| {
        let units = net.units.iter_mut();
        units
            .filter(|unit| (unit.delay > 10_000) == slow)
            .map(|unit| unit.delay = (unit.delay as f64 * by) as u64)
            .count()
    })
}

pub fn mistakes() -> Vec<(&'static str, Rc<Spoil>)> {
    vec![
        // Resistors, supplies and contacts.
        (
            "resistance",
            scale!(1.01, Kind::Resistor { conductance, .. } => conductance),
        ),
        (
            "voltage of a supply",
            scale!(1.01, Kind::Source { level: Level::Constant(volts), .. } => volts),
        ),
        (
            "internal resistance",
            scale!(1.1, Kind::Source { resistance, .. } => resistance),
        ),
        (
            "contact resistance",
            scale!(2.0, Kind::Contact { resistance, .. } => resistance),
        ),
        (
            "fixed current",
            scale!(1.01, Kind::FixedCurrent { amps } => amps),
        ),
        (
            "current source",
            scale!(1.01, Kind::CurrentSource { amps, .. } => amps),
        ),
        (
            "limit of a current source",
            scale!(1.01, Kind::CurrentSource { limit, .. } => limit),
        ),
        (
            "charge of a battery",
            elements(|kind| match kind {
                Kind::Source {
                    charge: Some(charge),
                    ..
                } if charge.limited => {
                    charge.capacity *= 1.1;
                    true
                }
                _ => false,
            }),
        ),
        // Storage.
        (
            "capacitance",
            scale!(1.01, Kind::Capacitor { capacitance, .. } => capacitance),
        ),
        (
            "inductance",
            scale!(1.01, Kind::Coil { inductance, .. } => inductance),
        ),
        (
            "resistance of a coil",
            scale!(1.01, Kind::Coil { resistance, .. } => resistance),
        ),
        (
            "inductance of a transformer",
            scale!(1.02, Kind::Windings { inductance, .. } => inductance),
        ),
        (
            "turns of a transformer",
            scale!(1.01, Kind::Windings { ratio, .. } => ratio),
        ),
        (
            "coupling of a transformer",
            elements(|kind| match kind {
                Kind::Windings { coupling, .. } if *coupling < 1.0 => {
                    *coupling *= 0.99;
                    true
                }
                _ => false,
            }),
        ),
        (
            "resistance of a transformer",
            scale!(1.05, Kind::Windings { resistance, .. } => resistance),
        ),
        (
            "start values",
            Rc::new(|net| {
                let states = net.initial_states.iter_mut();
                let currents = net.initial_currents.iter_mut().map(|(_, amps)| amps);
                let own = states.chain(currents).filter(|value| value.abs() > 0.0);
                own.map(|value| *value *= 1.01).count()
            }),
        ),
        // Semiconductors.
        (
            "saturation current",
            scale!(1.5, Kind::Junction { saturation, .. } => saturation),
        ),
        (
            "ideality of a diode",
            scale!(1.01, Kind::Junction { thermal, .. } => thermal),
        ),
        (
            "Zener voltage",
            scale!(1.01, Kind::Junction { zener: Some(volts), .. } => volts),
        ),
        (
            "gain of a transistor",
            scale!(1.02, Kind::Bipolar { gain, .. } => gain),
        ),
        (
            "PNP instead of NPN",
            scale!(-1.0, Kind::Bipolar { sign, .. } => sign),
        ),
        (
            "transconductance",
            scale!(1.01, Kind::Mosfet { factor, .. } => factor),
        ),
        (
            "threshold of a MOSFET",
            scale!(1.01, Kind::Mosfet { threshold, .. } => threshold),
        ),
        (
            "PMOS instead of NMOS",
            scale!(-1.0, Kind::Mosfet { sign, .. } => sign),
        ),
        // Lamps and motors.
        (
            "resistance of a hot lamp",
            scale!(0.99, Kind::Lamp { filament, .. } => &mut filament.hot_conductance),
        ),
        (
            "radiation of a lamp",
            scale!(1.02, Kind::Lamp { filament, .. } => &mut filament.radiation),
        ),
        (
            "heat capacity of a lamp",
            scale!(0.9, Kind::Lamp { filament, .. } => &mut filament.per_heat),
        ),
        (
            "resistance of a motor",
            scale!(1.01, Kind::Motor { resistance, .. } => resistance),
        ),
        (
            "inductance of a motor",
            scale!(1.5, Kind::Motor { inductance, .. } => inductance),
        ),
        (
            "constant of a motor",
            scale!(1.01, Kind::Motor { constant, .. } => constant),
        ),
        (
            "inertia of a motor",
            scale!(1.05, Kind::Motor { inertia, .. } => inertia),
        ),
        (
            "friction of a motor",
            scale!(1.1, Kind::Motor { friction, .. } => friction),
        ),
        (
            "load of a motor",
            scale!(1.02, Kind::Motor { load, .. } => load),
        ),
        // Chips.
        (
            "rails of an ideal op-amp",
            scale!(1.01, Kind::IdealAmplifier { high, low, .. } => high, low),
        ),
        (
            "rails of an op-amp",
            scale!(1.01, Kind::Amplifier { high, low, .. } => high, low),
        ),
        (
            "bandwidth",
            scale!(1.05, Kind::Amplifier { bandwidth, .. } => bandwidth),
        ),
        (
            "open-loop gain",
            scale!(1.05, Kind::Amplifier { gain, .. } => gain),
        ),
        (
            "slew rate",
            scale!(1.05, Kind::Amplifier { slew, .. } => slew),
        ),
        (
            "output resistance",
            scale!(1.1, Kind::Amplifier { conductance, .. } => conductance),
        ),
        (
            "resistance of an output",
            scale!(1.1, Kind::Drive { conductance, .. } => conductance),
        ),
        (
            "voltage of an output",
            elements(|kind| match kind {
                Kind::Drive {
                    target: Target::Fixed { high, .. },
                    ..
                } => {
                    *high *= 1.01;
                    true
                }
                _ => false,
            }),
        ),
        (
            "voltage of a regulator",
            scale!(1.01, Kind::Regulator { volts, .. } => volts),
        ),
        (
            "dropout of a regulator",
            scale!(1.05, Kind::Regulator { dropout, .. } => dropout),
        ),
        (
            "limit of a regulator",
            scale!(1.01, Kind::Regulator { limit, .. } => limit),
        ),
        // Waves.
        ("frequency", waves(|wave| wave.frequency *= 1.01)),
        ("amplitude", waves(|wave| wave.amplitude *= 1.01)),
        ("phase", waves(|wave| wave.phase += 0.01)),
        (
            "offset",
            Rc::new(|net| {
                let waves = net.waves.iter_mut().filter(|wave| wave.offset.abs() > 0.0);
                waves.map(|wave| wave.offset *= 1.01).count()
            }),
        ),
        // Logic.
        ("delay of a relay", delays(true, 1.1)),
        ("delay of logic", delays(false, 2.0)),
        (
            "opposite outputs",
            Rc::new(|net| {
                for unit in &mut net.units {
                    let old = std::mem::replace(&mut unit.result, Box::new(|_, _| 0));
                    unit.result = Box::new(move |inputs, memory| old(inputs, memory) ^ 1);
                }
                net.units.len()
            }),
        ),
        (
            "memory that forgets",
            Rc::new(|net| {
                let units = net.units.iter_mut().filter(|unit| unit.remember.is_some());
                units
                    .map(|unit| unit.remember = Some(Box::new(|_, _, memory| memory)))
                    .count()
            }),
        ),
        (
            "threshold of an input",
            Rc::new(|net| {
                let inputs = net.detectors.iter_mut();
                inputs
                    .filter(|detector| matches!(detector.action, Action::Input { .. }))
                    .map(|detector| wrap(&mut detector.margin, |margin| margin - 0.1))
                    .count()
            }),
        ),
        // Meters and limits.
        (
            "energy and averages",
            Rc::new(|net| {
                for observer in &mut net.observers {
                    wrap(&mut observer.rate, |rate| 1.01 * rate);
                }
                net.observers.len()
            }),
        ),
        (
            "ratings",
            Rc::new(|net| {
                let ratings = net.parts.iter_mut().flat_map(|part| &mut part.ratings);
                ratings
                    .map(|rating| wrap(&mut rating.load, |load| 1.05 * load))
                    .count()
            }),
        ),
        (
            "time until something breaks",
            Rc::new(|net| {
                let heatings = net.heatings.iter_mut();
                heatings
                    .map(|heating| {
                        heating.seconds *= 1.05;
                        heating.decay /= 1.05;
                    })
                    .count()
            }),
        ),
    ]
}

/// Name of the first reference circuit that notices a mistake.
fn noticed(mistake: &Rc<Spoil>, references: &[Reference]) -> Option<String> {
    let found = references.iter().find(|reference| {
        MISTAKE.set(Some((Rc::clone(mistake), 0)));
        // Most circuits do not contain what the mistake is about.
        let touched = crate::load::build(&reference.scene).is_ok()
            && MISTAKE.with_borrow(|m| m.as_ref().is_some_and(|(_, count)| *count > 0));
        touched && errors(reference).map_or(true, |errors| errors.iter().any(|error| *error > 1.0))
    });
    MISTAKE.set(None);
    found.map(|reference| reference.name.clone())
}

#[test]
fn reference_circuits_notice_every_mistake() {
    let count = mistakes().len();
    let next = AtomicUsize::new(0);
    let threads = std::thread::available_parallelism().map_or(1, usize::from);
    let missed: Vec<&str> = std::thread::scope(|scope| {
        let work = || {
            let (references, mistakes) = (all(), mistakes());
            let mut missed = Vec::new();
            loop {
                let index = next.fetch_add(1, Ordering::Relaxed);
                let Some((name, mistake)) = mistakes.get(index) else {
                    return missed;
                };
                match noticed(mistake, &references) {
                    Some(circuit) => println!("{name}: {circuit}"),
                    None => missed.push(*name),
                }
            }
        };
        let workers: Vec<_> = (0..threads).map(|_| scope.spawn(work)).collect();
        workers
            .into_iter()
            .flat_map(|worker| worker.join().unwrap())
            .collect()
    });
    assert!(count > 50);
    assert!(missed.is_empty(), "nobody notices: {missed:?}");
}
