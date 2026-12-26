//! Turns a scene into a network, and carries the state over after an edit.

use crate::build::{Builder, Settings};
use crate::network::{Groups, Kind, Network, Owns, Part, Point, StateKind, Wave};
use crate::parts;
use crate::state::State;
use lab_engine::{EngineError, ErrorCode, SceneInput};
use std::collections::BTreeMap;
use std::ops::Range;
use std::rc::Rc;

pub fn build(scene: &SceneInput) -> Result<Network, EngineError> {
    let settings = Settings::read(scene)?;
    let mut names = Vec::new();
    for part in &scene.parts {
        let points = parts::points(&part.kind).ok_or_else(|| {
            EngineError::new(
                ErrorCode::UnknownPart,
                format!("This lab cannot run parts of type '{}'.", part.kind),
            )
            .at(&part.id)
        })?;
        names.push(points);
    }
    // Position of a part's first point in the list of all points. Corners of wires
    // come last, so that they change nothing, not even how numbers are rounded.
    let mut firsts: BTreeMap<&str, (usize, usize)> = BTreeMap::new();
    let mut count = 0;
    let mut real = 0;
    for corners in [false, true] {
        for (index, part) in scene.parts.iter().enumerate() {
            if (part.kind == parts::CORNER) != corners {
                continue;
            }
            if firsts.insert(&part.id, (index, count)).is_some() {
                let message = format!("Two parts have the name '{}'.", part.id);
                return Err(EngineError::new(ErrorCode::BadInput, message).at(&part.id));
            }
            count += names[index].len();
        }
        if !corners {
            real = count;
        }
    }
    let find = |name: &str| -> Result<usize, EngineError> {
        name.rsplit_once('.')
            .and_then(|(part, point)| {
                let (index, first) = firsts.get(part)?;
                Some(first + names[*index].iter().position(|name| *name == point)?)
            })
            .ok_or_else(|| {
                EngineError::new(
                    ErrorCode::BadConnection,
                    format!("A wire leads to '{name}', which does not exist."),
                )
            })
    };
    let mut groups = Groups::new(count);
    for (from, to) in &scene.connections {
        groups.join(find(from)?, find(to)?);
    }
    // A wire that ends at a corner leads nowhere.
    let mut sizes = vec![0; count];
    for point in 0..real {
        sizes[groups.find(point)] += 1;
    }
    let joined: Vec<bool> = (0..count)
        .map(|point| sizes[groups.find(point)] > 1)
        .collect();
    // Nodes are numbered in the order in which their points appear.
    let mut numbers = vec![0; count];
    let mut nodes = 0;
    for point in 0..count {
        let group = groups.find(point);
        if group == point {
            nodes += 1;
            numbers[point] = nodes;
        } else {
            numbers[point] = numbers[group];
        }
    }
    let mut net = Network::new(nodes);
    // Entry 0 of all lists of flows is not used.
    let mut connected = vec![false];
    connected.extend(joined);
    net.flows = connected.len();
    for (index, (input, names)) in scene.parts.iter().zip(&names).enumerate() {
        let first = firsts.get(input.id.as_str()).map_or(0, |(_, first)| *first);
        let from = net.counts();
        net.parts.push(Part {
            id: input.id.clone(),
            kind: input.kind.clone(),
            points: names
                .iter()
                .enumerate()
                .map(|(k, name)| {
                    let point = Point {
                        node: numbers[first + k],
                        flow: first + k + 1,
                    };
                    (*name, point)
                })
                .collect(),
            ratings: Vec::new(),
            quantities: Vec::new(),
            supply: None,
            strength: None,
            senses: Vec::new(),
            overheating: None,
            owns: Owns::default(),
        });
        parts::describe(&mut Builder {
            net: &mut net,
            input,
            settings: &settings,
            index,
            connected: &connected,
        })?;
        net.parts[index].owns = Owns {
            from,
            to: net.counts(),
        };
    }
    #[cfg(test)]
    crate::tests::mistakes::spoil(&mut net);
    Ok(net)
}

/// Number of the first reading of each part, and how many there are.
pub fn first_readings(net: &Network) -> Vec<usize> {
    let mut next = 0;
    let mut firsts = Vec::new();
    for part in &net.parts {
        firsts.push(next);
        next += part.readings();
    }
    firsts.push(next);
    firsts
}

/// The part to which each reading belongs.
pub fn owners(net: &Network) -> Vec<usize> {
    let parts = net.parts.iter().enumerate();
    parts
        .flat_map(|(index, part)| std::iter::repeat_n(index, part.readings()))
        .collect()
}

/// Copies the share of one part from an old list to a new one.
fn copy<T: Clone>(old: &[T], from: Range<usize>, new: &mut [T], to: Range<usize>) {
    new[to].clone_from_slice(&old[from]);
}

/// Parts that still exist keep their state. `fresh` is the new network's state
/// before its start; it takes over the values of `state`. Returns the chips that
/// are new.
pub fn carry_over(old: &Network, state: &State, new: &Network, fresh: &mut State) -> Vec<usize> {
    let now = state.time;
    fresh.time = now;
    fresh.looked = now;
    fresh.next_step = fresh.next_step.min(state.next_step);
    fresh.balance = state.balance;
    let digital = Rc::make_mut(&mut fresh.digital);
    let mut known = vec![false; new.is_node.len()];
    // Capacitance of each old state, and of the state before each new one.
    let mut capacitances = vec![0.0; old.states.len()];
    for element in &old.elements {
        if let Kind::Capacitor {
            state, capacitance, ..
        } = element.kind
        {
            capacitances[state] = capacitance;
        }
    }
    let mut earlier = vec![0.0; new.states.len()];
    let old_parts: BTreeMap<&str, usize> = old
        .parts
        .iter()
        .enumerate()
        .map(|(index, part)| (part.id.as_str(), index))
        .collect();
    let mut same_averages = rhythms(old) == rhythms(new);
    let mut same_meters = 0;
    let mut added = Vec::new();
    let (firsts, new_firsts) = (first_readings(old), first_readings(new));
    for (index, part) in new.parts.iter().enumerate() {
        let known_part = old_parts.get(part.id.as_str()).copied();
        let same_part = known_part.filter(|index| old.parts[*index].kind == part.kind);
        let Some(old_index) = same_part else {
            added.extend(part.owns.from.units..part.owns.to.units);
            continue;
        };
        let before = &old.parts[old_index];
        for ((_, was), (_, is)) in before.points.iter().zip(&part.points) {
            if !std::mem::replace(&mut known[is.node], true) {
                fresh.x[is.node] = state.x[was.node];
            }
        }
        // Parts of the same type own the same number of everything.
        let (a, z) = (before.owns.from, before.owns.to);
        let (c, d) = (part.owns.from, part.owns.to);
        same_averages &= a.averages == c.averages;
        same_meters += d.averages - c.averages;
        copy(
            &state.x,
            a.unknowns..z.unknowns,
            &mut fresh.x,
            c.unknowns..d.unknowns,
        );
        let (from, to) = (a.states..z.states, c.states..d.states);
        copy(&state.z, from.clone(), &mut fresh.z, to.clone());
        copy(&state.peaks, from.clone(), &mut fresh.peaks, to.clone());
        copy(&capacitances, from.clone(), &mut earlier, to.clone());
        let count = part.readings();
        copy(
            &state.reached,
            firsts[old_index]..firsts[old_index] + count,
            &mut fresh.reached,
            new_firsts[index]..new_firsts[index] + count,
        );
        for (was, is) in from.zip(to) {
            let (first, now) = (old.initial_states[was], new.initial_states[is]);
            // A new battery is full.
            if new.states[is] == StateKind::Coulombs && first.to_bits() != now.to_bits() {
                fresh.z[is] = now;
            }
        }
        let was = &state.digital;
        let (from, to) = (a.modes..z.modes, c.modes..d.modes);
        copy(&was.modes, from.clone(), &mut digital.modes, to.clone());
        copy(&was.planned, from, &mut digital.planned, to);
        let (from, to) = (a.detectors..z.detectors, c.detectors..d.detectors);
        copy(&was.sense, from, &mut digital.sense, to);
        let (from, to) = (a.units..z.units, c.units..d.units);
        copy(&was.memory, from, &mut digital.memory, to);
        digital.broken[index] = was.broken[old_index];
        digital.overloaded[index] = was.overloaded[old_index];
        for (from, to) in (a.waves..z.waves).zip(c.waves..d.waves) {
            let (before, after) = (&old.waves[from], &new.waves[to]);
            let (phase, next) = follow(before, after, was.phases[from], was.breaks[from], now);
            digital.phases[to] = phase;
            digital.breaks[to] = next;
            if let Some(mode) = after.drives {
                digital.modes[mode] = (next % 2) as u32;
            }
        }
    }
    for mode in &new.follows {
        digital.modes[*mode] = new.initial_modes[*mode];
    }
    for (contact, tripped) in &new.breakers {
        if digital.modes[*contact] == 0 {
            // Switching it off resets it.
            digital.modes[*tripped] = 0;
        } else if digital.modes[*tripped] == 1 {
            digital.modes[*contact] = 0;
        }
    }
    for element in &new.elements {
        match &element.kind {
            Kind::Source {
                charge: Some(charge),
                ..
            } => {
                if !charge.limited {
                    fresh.z[charge.state] = charge.capacity;
                }
                if fresh.z[charge.state] > 0.0 {
                    digital.modes[charge.empty] = 0;
                }
            }
            Kind::Capacitor {
                state, capacitance, ..
            } if earlier[*state] > 0.0 => {
                // The charge stays, so the voltage jumps.
                let ratio = earlier[*state] / capacitance;
                fresh.z[*state] *= ratio;
                fresh.peaks[*state] *= ratio;
            }
            Kind::Windings {
                currents: [i, j],
                states: [flux, leakage],
                inductance,
                ratio,
                coupling,
                ..
            } => {
                // The current goes on, even if the coil has changed.
                let (i, j) = (fresh.x[*i], ratio * fresh.x[*j]);
                fresh.z[*flux] = inductance * (i + coupling * j);
                fresh.z[*leakage] = ratio * (1.0 - coupling) * inductance * (j - i);
            }
            _ => {}
        }
    }
    // Without its protection, a part begins to heat up from the start.
    let mut protected = old.heatings.iter().filter(|heating| heating.protected);
    if protected.next().is_some() {
        for heating in new.heatings.iter().filter(|heating| !heating.protected) {
            if new.parts[heating.part].kind != "circuit.fuse" {
                fresh.z[heating.state] = 0.0;
                digital.overloaded[heating.part] = 0;
            }
        }
    }
    // New parts begin with a new wave now, not at the start of the lab.
    let averaging = Rc::make_mut(&mut fresh.averaging);
    if same_averages && [old.averages.len(), new.averages.len()] == [same_meters; 2] {
        averaging.clone_from(&state.averaging);
    } else {
        averaging.origin = now;
        for z in &new.averages {
            fresh.z[*z] = 0.0;
        }
    }
    added
}

/// Frequency and phase of all supplies that have a period.
fn rhythms(net: &Network) -> Vec<(&str, u64, u64)> {
    let mut found = Vec::new();
    for part in &net.parts {
        for wave in &net.waves[part.owns.from.waves..part.owns.to.waves] {
            if wave.supply {
                let (frequency, phase) = (wave.frequency.to_bits(), wave.phase.to_bits());
                found.push((part.id.as_str(), frequency, phase));
            }
        }
    }
    found.sort_unstable();
    found
}

/// Phase and next break of a supply after an edit. A new frequency starts from
/// the phase that was reached, so that the voltage does not jump.
fn follow(before: &Wave, after: &Wave, phase: f64, next: u64, now: u64) -> (f64, u64) {
    let same = |a: f64, b: f64| a.to_bits() == b.to_bits();
    let steady = same(before.frequency, after.frequency) && same(before.phase, after.phase);
    let phase = if steady {
        phase
    } else {
        let turns = before.turns(phase, now as f64) + after.phase - before.phase;
        turns - after.frequency * (now as f64 / 1e9)
    };
    let [first, second] = [0, 1].map(|k| same(before.breaks[k], after.breaks[k]));
    if steady && first && second {
        (phase, next)
    } else {
        (phase, after.next_break(after.turns(phase, now as f64)))
    }
}
