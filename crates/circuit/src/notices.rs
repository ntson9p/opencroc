//! Hints that explain unexpected behaviour. They never stop a lab.

use crate::network::{Network, Reference, View, ZERO};
use lab_engine::{Notice, NoticeCode};

/// Supplies with less resistance than this can be short-circuited.
const SMALL_RESISTANCE: f64 = 1.0;
/// Stands for the resistance of an ideal supply.
const LEAST_RESISTANCE: f64 = 0.01;

pub fn all(net: &Network, view: &View) -> Vec<Notice> {
    let mut notices = Vec::new();
    for (index, part) in net.parts.iter().enumerate() {
        let broken = view.digital.broken[index];
        if broken > 0 {
            let limit = part.ratings.get(broken as usize - 1).map(|r| r.limit);
            let mut notice = Notice::new(
                NoticeCode::CircuitBroken,
                &part.id,
                format!("'{}' broke, because it was overloaded.", part.id),
            );
            notice.limit = limit;
            notices.push(notice);
        }
        if net.protect && broken == 0 {
            let loads = part.ratings.iter().map(|r| ((r.load)(view), r.limit));
            let worst = loads.fold((1.0, None), |worst, (load, limit)| {
                if load > worst.0 {
                    (load, Some(limit))
                } else {
                    worst
                }
            });
            if worst.1.is_some() {
                let mut notice = Notice::new(
                    NoticeCode::CircuitOverloaded,
                    &part.id,
                    format!(
                        "'{}' is overloaded. Without protection it would break.",
                        part.id
                    ),
                );
                notice.limit = worst.1;
                notices.push(notice);
            }
        }
        if let (Some((volts, ohms)), Some((_, plus))) = (part.strength, part.points.first()) {
            let largest = volts / ohms.max(LEAST_RESISTANCE);
            if ohms < SMALL_RESISTANCE && volts > 0.0 && view.amps(*plus).abs() > largest / 2.0 {
                notices.push(Notice::new(
                    NoticeCode::CircuitShortCircuit,
                    &part.id,
                    format!("'{}' is short-circuited.", part.id),
                ));
            }
        }
        if let Some(Reference::Floating { plus, minus }) = part.supply {
            let mut groups = net.groups(view.digital, Some(index));
            if groups.find(plus) != groups.find(minus) {
                notices.push(Notice::new(
                    NoticeCode::CircuitIncomplete,
                    &part.id,
                    format!(
                        "The circuit of '{}' is not complete, so no current flows.",
                        part.id
                    ),
                ));
            }
        }
    }
    // Points measured from 0 V, although their supply has another zero.
    let mut groups = net.groups(view.digital, None);
    let zero = groups.find(ZERO);
    let mut supplied = Vec::new();
    for part in &net.parts {
        if let Some(Reference::Floating { minus, .. }) = part.supply {
            supplied.push(groups.find(minus));
        }
    }
    for part in &net.parts {
        let lost = part.measured_from_zero.iter().any(|node| {
            let group = groups.find(*node);
            group != zero && supplied.contains(&group)
        });
        if lost {
            notices.push(Notice::new(
                NoticeCode::CircuitNoGround,
                &part.id,
                format!(
                    "'{}' measures from 0 V, but its input comes from a circuit without a ground.",
                    part.id
                ),
            ));
        }
    }
    notices
}
