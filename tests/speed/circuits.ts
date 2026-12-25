import type { EngineScene } from "../../packages/model/src/index.ts";
import { sceneOf } from "../replay.ts";

/** Builds a circuit from parts whose points are named after their nodes. */
class Builder {
  readonly #parts: { id: string; type: string; props?: Record<string, number | boolean> }[] = [];
  readonly #connections: [string, string][] = [];
  readonly #nodes = new Map<string, string>();

  add(id: string, type: string, points: Record<string, string>, props = {}): void {
    this.#parts.push({ id, type: `circuit.${type}`, props });
    for (const [point, node] of Object.entries(points)) {
      const first = this.#nodes.get(node);
      if (first) this.#connections.push([first, `${id}.${point}`]);
      else this.#nodes.set(node, `${id}.${point}`);
    }
  }

  resistor(id: string, a: string, b: string, resistance: number): void {
    this.add(id, "resistor", { a, b }, { resistance, maxPower: 100 });
  }

  capacitor(id: string, a: string, b: string, capacitance: number): void {
    this.add(id, "capacitor", { a, b }, { capacitance, maxVoltage: 400 });
  }

  finish(): { scene: EngineScene; nodes: number } {
    const scene = sceneOf({ parts: this.#parts, connections: this.#connections });
    return { scene, nodes: this.#nodes.size };
  }
}

/**
 * What a class may build: a power supply with regulator that feeds lamps, LEDs, a
 * motor and two transistor switches, next to lamps and filters on the mains side.
 */
export function ordinaryCircuit(): { scene: EngineScene; nodes: number } {
  const c = new Builder();
  c.add("mains", "acSupply", { plus: "source", minus: "neutral" }, { rmsVoltage: 12 });
  c.add("fuse", "fuse", { a: "source", b: "fused" }, { ratedCurrent: 5 });
  c.add("ammeter", "ammeter", { a: "fused", b: "live" });
  c.add("bridge", "bridgeRectifier", { ac1: "live", ac2: "neutral", plus: "dc", minus: "zero" });
  c.add("ground", "ground", { point: "zero" });
  c.capacitor("smoothing", "dc", "zero", 4.7e-3);
  c.add("regulator", "voltageRegulator", { input: "dc", gnd: "zero", output: "five" });
  c.add("voltmeter", "voltmeter", { a: "five", b: "zero" });
  for (let k = 0; k < 6; k += 1) {
    c.resistor(`led${k}r`, "five", `led${k}`, 220 + 100 * k);
    c.add(`led${k}`, "led", { anode: `led${k}`, cathode: "zero" });
  }
  // Pairs of lamps in series, on the side of the mains.
  for (let k = 0; k < 4; k += 1) {
    c.add(`switch${k}`, "switch", { a: "live", b: `on${k}` }, { closed: k < 3 });
    c.add(`lamp${k}a`, "lamp", { a: `on${k}`, b: `pair${k}` });
    c.add(`lamp${k}b`, "lamp", { a: `pair${k}`, b: "neutral" });
  }
  // Two transistor switches: one for a lamp, one for a motor.
  for (const [k, load] of ["lamp", "motor"].entries()) {
    c.add(`pot${k}`, "potentiometer", { a: "five", b: "zero", wiper: `wiper${k}` });
    c.resistor(`base${k}`, `wiper${k}`, `base${k}`, 1000);
    c.add(`npn${k}`, "npn", { base: `base${k}`, collector: `collector${k}`, emitter: "zero" });
    c.add(`load${k}`, load, { [k ? "plus" : "a"]: "five", [k ? "minus" : "b"]: `collector${k}` });
    c.add(`back${k}`, "diode", { anode: `collector${k}`, cathode: "five" });
  }
  // Three filters, each with a load.
  for (let k = 0; k < 3; k += 1) {
    c.resistor(`filter${k}a`, "live", `filter${k}a`, 1000);
    c.capacitor(`filter${k}b`, `filter${k}a`, "neutral", 1e-6);
    c.resistor(`filter${k}c`, `filter${k}a`, `filter${k}b`, 4700);
    c.capacitor(`filter${k}d`, `filter${k}b`, "neutral", 1e-6);
    c.resistor(`filter${k}e`, `filter${k}b`, `filter${k}c`, 10_000);
    c.resistor(`filter${k}f`, `filter${k}c`, "neutral", 10_000);
  }
  // A smoothed half-wave rectifier.
  c.add("half", "diode", { anode: "live", cathode: "peak" });
  c.capacitor("halfC", "peak", "neutral", 1e-4);
  c.resistor("halfR", "peak", "neutral", 1000);
  // Dividers on the direct voltage.
  for (let k = 0; k < 4; k += 1) {
    c.resistor(`divider${k}a`, "dc", `divider${k}a`, 1000);
    c.resistor(`divider${k}b`, `divider${k}a`, `divider${k}b`, 2200);
    c.resistor(`divider${k}c`, `divider${k}b`, "zero", 3300);
  }
  return c.finish();
}

/**
 * The same size, but with everything that costs time: eight half-wave rectifiers
 * that switch at different moments, seven transistor amplifiers that amplify
 * their ripple, and a chain of filters.
 */
export function hardCircuit(): { scene: EngineScene; nodes: number } {
  const c = new Builder();
  c.add("mains", "acSupply", { plus: "live", minus: "neutral" }, { rmsVoltage: 12 });
  c.add("bridge", "bridgeRectifier", { ac1: "live", ac2: "neutral", plus: "dc", minus: "zero" });
  c.add("ground", "ground", { point: "zero" });
  c.capacitor("smoothing", "dc", "zero", 1e-3);
  c.resistor("load", "dc", "zero", 220);
  for (let k = 0; k < 8; k += 1) {
    c.resistor(`rs${k}`, "live", `s${k}`, 47 * (k + 1));
    c.add(`d${k}`, "diode", { anode: `s${k}`, cathode: `p${k}` });
    c.capacitor(`cs${k}`, `p${k}`, "zero", 1e-5 * (k + 1));
    c.resistor(`rl${k}`, `p${k}`, "zero", 1000 * (k + 1));
  }
  for (let k = 0; k < 7; k += 1) {
    c.capacitor(`ci${k}`, `p${k}`, `b${k}`, 1e-6);
    c.resistor(`ra${k}`, "dc", `b${k}`, 47_000);
    c.resistor(`rb${k}`, `b${k}`, "zero", 10_000);
    c.resistor(`rc${k}`, "dc", `c${k}`, 2200);
    c.resistor(`re${k}`, `e${k}`, "zero", 470);
    c.add(`q${k}`, "npn", { base: `b${k}`, collector: `c${k}`, emitter: `e${k}` });
  }
  for (let k = 0; k < 9; k += 1) {
    c.resistor(`rf${k}`, k === 0 ? "live" : `f${k - 1}`, `f${k}`, 1000);
    c.capacitor(`cf${k}`, `f${k}`, "zero", 1e-7 * (k + 1));
  }
  return c.finish();
}
