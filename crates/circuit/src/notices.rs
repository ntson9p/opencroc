//! Hints that explain unexpected behaviour. They never stop a lab.

use crate::network::{Digital, Groups, Kind, Network, Point, Reference, View, ZERO};
use lab_engine::{Notice, NoticeCode};

/// Supplies with less resistance than this can be short-circuited.
const SMALL_RESISTANCE: f64 = 1.0;
/// Stands for the resistance of an ideal supply.
const LEAST_RESISTANCE: f64 = 0.01;
/// With less than this part of its largest current, a supply is not
/// short-circuited, even if its voltage is 0 at this moment.
const SMALL_CURRENT: f64 = 0.05;
/// No usual circuit needs so many amperes.
const HUGE_CURRENT: f64 = 100.0;

pub fn all(net: &Network, view: &View) -> Vec<Notice> {
    let mut notices = Vec::new();
    let lost = without_ground(net, view.digital);
    for (index, part) in net.parts.iter().enumerate() {
        let limit = |rating: u32| part.ratings.get(rating as usize - 1).map(|r| r.limit);
        let broken = view.digital.broken[index];
        if broken > 0 {
            let mut notice = Notice::new(
                NoticeCode::CircuitBroken,
                &part.id,
                format!("'{}' broke, because it was overloaded.", part.id),
            );
            notice.limit = limit(broken);
            notices.push(notice);
        }
        let overloaded = view.digital.overloaded[index];
        if overloaded > 0 {
            let mut notice = Notice::new(
                NoticeCode::CircuitOverloaded,
                &part.id,
                format!(
                    "'{}' is overloaded. Without protection it would break.",
                    part.id
                ),
            );
            notice.limit = limit(overloaded);
            notices.push(notice);
        }
        if is_shorted(net, index, view) {
            notices.push(Notice::new(
                NoticeCode::CircuitShortCircuit,
                &part.id,
                format!("'{}' is short-circuited.", part.id),
            ));
        }
        if let Some(Reference::Floating { plus, minus }) = part.supply {
            let points = [plus, minus];
            if !is_complete(net, index, points, view.digital, false) {
                let mut notice = Notice::new(
                    NoticeCode::CircuitIncomplete,
                    &part.id,
                    format!(
                        "The circuit of '{}' is not complete, so no current flows.",
                        part.id
                    ),
                );
                notice.switched = is_complete(net, index, points, view.digital, true);
                notices.push(notice);
            }
        }
        if lost[index] {
            notices.push(Notice::new(
                NoticeCode::CircuitNoGround,
                &part.id,
                format!(
                    "'{}' works from 0 V, but the circuit at it has no ground.",
                    part.id
                ),
            ));
        }
    }
    notices
}

/// Whether a supply loses more than half of its voltage inside, or delivers a huge
/// current.
fn is_shorted(net: &Network, index: usize, view: &View) -> bool {
    let part = &net.parts[index];
    let Some((largest, ohms)) = part.strength else {
        return false;
    };
    let [plus, minus] = match part.points[..] {
        [(_, plus), (_, minus)] => [plus, minus],
        [(_, out)] => [out, Point::default()],
        _ => return false,
    };
    // Positive if it delivers energy.
    let amps = -view.amps(plus);
    let whole = view.between(plus, minus) + ohms * amps;
    let inside = ohms.max(LEAST_RESISTANCE) * amps;
    ohms < SMALL_RESISTANCE
        && inside * whole > 0.0
        && (amps.abs() > HUGE_CURRENT
            || inside.abs() > whole.abs() / 2.0 && inside.abs() > SMALL_CURRENT * largest)
}

/// Whether something joins the points of a supply, or at least measures its
/// voltage. If `all_closed`, every switch counts as closed.
fn is_complete(
    net: &Network,
    index: usize,
    [plus, minus]: [usize; 2],
    digital: &Digital,
    all_closed: bool,
) -> bool {
    let mut groups = net.groups(digital, |element| element.part != index);
    if all_closed {
        for element in &net.elements {
            if matches!(element.kind, Kind::Contact { .. }) && digital.broken[element.part] == 0 {
                groups.join(element.at[0], element.at[1]);
            }
        }
    }
    for part in &net.parts {
        for [one, other] in &part.senses {
            groups.join(*one, *other);
        }
    }
    groups.find(plus) == groups.find(minus)
}

/// What a piece of circuit consists of, if ways to 0 V do not count.
#[derive(Clone, Default)]
struct Piece {
    nodes: usize,
    /// Whether a supply belongs to it, and whether something measures in it.
    has_supply: bool,
    is_measured: bool,
    /// Grounds and rails, and outputs of chips.
    references: usize,
    outputs: usize,
}

/// For each part, whether it works from 0 V although the circuit at it has no
/// ground.
fn without_ground(net: &Network, digital: &Digital) -> Vec<bool> {
    let mut groups = Groups::new(net.is_node.len());
    let mut ways = Vec::new();
    for element in net.elements.iter().filter(|k| !Network::is_feeble(k)) {
        for (one, other) in net.ways(element, digital) {
            if other == ZERO {
                ways.push((one, element));
            } else {
                groups.join(one, other);
            }
        }
    }
    let mut pieces = vec![Piece::default(); net.is_node.len()];
    for node in (0..net.is_node.len()).filter(|node| net.is_node[*node]) {
        pieces[groups.find(node)].nodes += 1;
    }
    for (node, element) in &ways {
        let piece = &mut pieces[groups.find(*node)];
        match element.kind {
            Kind::Ground { .. } | Kind::Source { .. } => piece.references += 1,
            _ => piece.outputs += 1,
        }
    }
    for part in &net.parts {
        if let Some(Reference::Floating { minus, .. }) = part.supply {
            pieces[groups.find(minus)].has_supply = true;
        }
        for node in part.senses.iter().flatten() {
            pieces[groups.find(*node)].is_measured = true;
        }
    }
    let mut lost = vec![false; net.parts.len()];
    for (part, lost) in net.parts.iter().zip(&mut lost) {
        let from_zero = part.senses.iter().filter(|[_, other]| *other == ZERO);
        *lost = from_zero.into_iter().any(|[node, _]| {
            let piece = &pieces[groups.find(*node)];
            piece.has_supply && piece.references == 0
        });
    }
    for (node, element) in &ways {
        let piece = &pieces[groups.find(*node)];
        // The current of an output or a rail needs a way back.
        let is_only_way = piece.references + piece.outputs == 1;
        let has_no_way_back = is_only_way && piece.nodes > 1 && !piece.is_measured;
        let has_no_zero = piece.has_supply && piece.references == 0;
        if !matches!(element.kind, Kind::Ground { .. }) && (has_no_way_back || has_no_zero) {
            lost[element.part] = true;
        }
    }
    lost
}
