//! The promises that every engine makes (`lab_engine::conformance`).

use super::*;
use lab_engine::conformance::check;

#[test]
fn a_rectifier_keeps_the_engine_promises() {
    let scene = short(
        json!([
            ["s", "acSupply"],
            ["d", "diode"],
            ["c", "electrolyticCapacitor"],
            ["r", "resistor", {"resistance": 220}],
            ["v", "voltmeter"]
        ]),
        &[
            "s.plus d.anode",
            "d.cathode c.plus r.a v.a",
            "s.minus c.minus r.b v.b",
        ],
    );
    let quantities = [
        "c.voltage",
        "d.current",
        "v.rmsVoltage",
        "s.energy",
        "r.aPotential",
    ];
    check::<CircuitEngine>(&scene, &quantities, Nanos(123_456_789));
}

#[test]
fn logic_and_relays_keep_the_engine_promises() {
    let scene = short(
        json!([
            ["k", "clock", {"frequency": 87}],
            ["n", "binaryCounter"],
            ["t", "npn"],
            ["r", "resistor", {"resistance": 1000}],
            ["y", "relaySpdt"],
            ["b", "battery"],
            ["d", "diode"],
            ["l", "lamp"],
            ["g", "ground"]
        ]),
        &[
            "k.out n.clock",
            "n.q1 r.a",
            "r.b t.base",
            "t.collector y.coilB d.anode",
            "b.plus y.coilA d.cathode y.common",
            "y.a l.a",
            "l.b t.emitter b.minus g.point",
        ],
    );
    let quantities = [
        "n.count",
        "y.attracted",
        "y.coilCurrent",
        "l.temperature",
        "g.current",
    ];
    check::<CircuitEngine>(&scene, &quantities, Nanos(210_000_000));
}

#[test]
fn chips_keep_the_engine_promises() {
    let scene = short(
        json!([
            ["b", "battery", {"voltage": 9}],
            ["i", "timer555"],
            ["r1", "resistor", {"resistance": 10_000}],
            ["r2", "resistor", {"resistance": 47_000}],
            ["c", "capacitor", {"capacitance": 1e-7}],
            ["o", "opAmp"],
            ["q", "opAmpIdeal"],
            ["r3", "resistor", {"resistance": 10_000}],
            ["g", "ground"]
        ]),
        &[
            "b.plus i.vcc r1.a",
            "r1.b i.discharge r2.a",
            "r2.b i.threshold i.trigger c.a o.inPlus q.inPlus",
            "b.minus i.gnd c.b g.point r3.b",
            "o.out o.inMinus",
            "q.out q.inMinus r3.a",
        ],
    );
    let quantities = ["i.out", "c.voltage", "o.outputVoltage", "q.outputVoltage"];
    check::<CircuitEngine>(&scene, &quantities, Nanos(23_456_789));
}
