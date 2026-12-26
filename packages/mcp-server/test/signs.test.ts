import { circuitParts, type Lab, toEngineScene } from "@lab/model";
import { describe, expect, test } from "vitest";
import { loadEngines } from "../../engine-client/src/node.ts";
import { signsOf } from "../src/signs.ts";

const engines = await loadEngines();

/**
 * Joins each point of a part to 0 V through a battery of another voltage and a
 * resistor, so that all of them carry different currents.
 */
function network(type: string, ports: readonly string[]): Lab {
  const parts = [
    { id: "x", type, at: [0, 0] as const, props: {} },
    { id: "zero", type: "circuit.ground", at: [0, 0] as const, props: {} },
  ];
  const connections: [string, string][] = [];
  for (const [i, port] of ports.entries()) {
    parts.push(
      { id: `b${i}`, type: "circuit.battery", at: [0, 0], props: { voltage: 1 + ((7 * i) % 5) } },
      { id: `r${i}`, type: "circuit.resistor", at: [0, 0], props: { resistance: 200 + 100 * i } },
    );
    connections.push(
      [`x.${port}`, `r${i}.a`],
      [`r${i}.b`, `b${i}.plus`],
      [`b${i}.minus`, "zero.point"],
    );
  }
  return {
    format: "lab",
    version: 1,
    title: { en: "" },
    level: "standard",
    seed: 1,
    scenes: [
      {
        id: "s1",
        subject: "circuit",
        settings: { protectParts: true, wiredLogicSupply: true },
        parts,
        connections,
        displays: [],
      },
    ],
  };
}

describe("what describe_part says about directions is what the engine does", () => {
  const all = circuitParts.all.filter((definition) => Object.keys(signsOf(definition)).length > 0);
  test.each(all.map((definition) => [definition.type, definition] as const))("%s", (type, part) => {
    const ports = Object.keys(part.ports);
    const lab = network(type, ports);
    const [scene] = lab.scenes;
    if (!scene) throw new Error("no scene");
    const session = engines.open(toEngineScene(lab, scene, circuitParts));
    // Coils need some time.
    session.advance(1e6);
    const read = (name: string) => session.select({ quantities: [`x.${name}`] })[0] ?? Number.NaN;
    // What flows into a point must flow out of the others. The `baseCurrent` of a
    // transistor has the same name as a quantity, so it cannot be read directly.
    const currentInto = (point: string): number =>
      Object.hasOwn(part.quantities, `${point}Current`)
        ? -ports.filter((one) => one !== point).reduce((sum, one) => sum + currentInto(one), 0)
        : read(`${point}Current`);
    for (const [name, sign] of Object.entries(signsOf(part))) {
      const value = read(name);
      const expected =
        sign.kind === "current"
          ? currentInto(sign.point) * (sign.way === "into" ? 1 : -1)
          : read(`${sign.from}Potential`) -
            (sign.to === undefined ? 0 : read(`${sign.to}Potential`));
      expect(value, name).toBeCloseTo(expected, 9);
    }
    session.close();
  });

  test("every direction is told", () => {
    // Direction makes no difference to these, or another sentence tells it.
    const others = /^(rmsCurrent|rmsVoltage|averagePower)$/;
    for (const { type, quantities, ...definition } of circuitParts.all) {
      const signs = signsOf({ type, quantities, ...definition });
      for (const [name, { unit }] of Object.entries(quantities)) {
        if ((unit === "A" || unit === "V") && !others.test(name)) {
          expect(signs[name], `${type} ${name}`).toBeDefined();
        }
      }
    }
  });
});
