import { describe, expect, test } from "vitest";
import example from "../../../tests/files/version-1.lab.json" with { type: "json" };
import { add, type Data, desk, LOOP, wire, wires } from "./helpers.ts";

const { ask, refused, build } = desk();

describe("create_lab", () => {
  test("an empty lab has one scene for circuits", async () => {
    const lab = await ask("create_lab", { title: "Two lamps" });
    expect(lab).toMatchObject({ version: 1, scenes: [{ id: "s1", subject: "circuit" }] });
    expect(lab.lab).toMatch(/^lab-[a-z0-9]{8,}$/);
    const { json } = await ask("export_lab", { lab: lab.lab });
    expect(json).toMatchObject({ title: { en: "Two lamps" }, level: "standard" });
  });

  test("handles are never equal and cannot be guessed", async () => {
    const all = await Promise.all(Array.from({ length: 20 }, () => ask("create_lab")));
    expect(new Set(all.map(({ lab }) => lab)).size).toBe(20);
  });

  test("opens a lab in the file format, as an object or as text", async () => {
    for (const lab of [example, JSON.stringify(example)]) {
      const created = await ask("create_lab", { lab });
      expect(created.contents).toContain(example.scenes[0]?.parts[0]?.id);
      const { json } = await ask("export_lab", { lab: created.lab });
      expect(json).toEqual(example);
    }
  });

  test("a damaged lab is refused with the place of the first mistake", async () => {
    const [first] = example.scenes;
    const lab = { ...example, scenes: [{ ...first, connections: [["x9.a", "x8.b"]] }] };
    expect(await refused("create_lab", { lab })).toMatch(/x9\.a/);
    expect(await refused("create_lab", { lab: "{" })).toMatch(/JSON/);
  });

  test("an unknown handle says what to do", async () => {
    expect(await refused("measure", { lab: "lab-00000000", quantities: ["a.b"] })).toMatch(
      /create_lab/,
    );
  });

  test("the labs used last are kept", async () => {
    const small = desk({ limits: { labs: 3 } });
    const labs: string[] = [];
    for (let i = 0; i < 3; i += 1) labs.push((await small.ask("create_lab")).lab);
    await small.ask("export_lab", { lab: labs[0] });
    await small.ask("create_lab");
    await small.ask("export_lab", { lab: labs[0] });
    expect(await small.refused("export_lab", { lab: labs[1] })).toMatch(/create_lab/);
  });
});

describe("edit_lab", () => {
  test("builds a circuit in one call, with names and units", async () => {
    const edit = await build(LOOP);
    expect(edit).toMatchObject({ version: 2, created: ["b1", "r1"] });
    expect(edit.warnings ?? []).toEqual([]);
    const { quantities } = await ask("measure", { lab: edit.lab, quantities: ["r1.current"] });
    expect(quantities["r1.current"].value).toBeCloseTo(6 / 100.01, 6);
  });

  test("chooses names itself", async () => {
    const { created } = await build([
      { command: "addPart", type: "circuit.lamp" },
      { command: "addPart", type: "circuit.lamp" },
    ]);
    expect(created).toEqual(["lamp1", "lamp2"]);
  });

  test("values can be numbers in SI units or texts with units", async () => {
    const { lab } = await build([
      add("r1", "resistor", { resistance: "4.7 kΩ" }),
      add("r2", "resistor", { resistance: "4k7" }),
      add("r3", "resistor", { resistance: 4700 }),
      add("t1", "ntcThermistor", { temperature: "25 °C" }),
      add("c1", "capacitor", { capacitance: "10 µF" }),
      { command: "setProp", part: "c1", name: "initialVoltage", value: "50 mV" },
      { command: "setScene", settings: { logicVoltage: "3.3 V" } },
    ]);
    const { json } = await ask("export_lab", { lab });
    const [scene] = json.scenes;
    const props = Object.fromEntries(scene.parts.map((part: Data) => [part.id, part.props]));
    for (const id of ["r1", "r2", "r3"]) expect(props[id].resistance).toBe(4700);
    expect(props.t1.temperature).toBe(298.15);
    expect(props.c1).toEqual({ capacitance: 1e-5, initialVoltage: 0.05 });
    expect(scene.settings.logicVoltage).toBe(3.3);
  });

  test("a wrong unit is refused, and the message names the right one", async () => {
    const { lab } = await ask("create_lab");
    const commands = [add("r1", "resistor", { resistance: "10 V" })];
    expect(await refused("edit_lab", { lab, commands })).toMatch(/Ω/);
  });

  test("all commands count or none, and the message says which one failed", async () => {
    const { lab, version } = await build(LOOP);
    const message = await refused("edit_lab", {
      lab,
      commands: [
        { command: "setProp", part: "r1", name: "resistance", value: 5 },
        wire("r1.a", "r9.b"),
      ],
    });
    expect(message).toMatch(/Command 2 \(connect\)/);
    expect(message).toMatch(/r9/);
    const { json } = await ask("export_lab", { lab });
    expect(json.scenes[0].parts[1].props.resistance).toBe(100);
    const next = await ask("edit_lab", {
      lab,
      commands: [{ command: "removePart", part: "r1" }],
    });
    expect(next.version).toBe(version + 1);
  });

  test("a wrong command tells which fields it has", async () => {
    const { lab } = await ask("create_lab");
    expect(await refused("edit_lab", { lab, commands: [{ command: "add" }] })).toMatch(/addPart/);
    expect(
      await refused("edit_lab", { lab, commands: [{ command: "connect", from: "a.b" }] }),
    ).toMatch(/Command 1 \(connect\).*to/);
    expect(await refused("edit_lab", { lab, commands: [] })).toMatch(/at least/i);
  });

  test("an unknown point or setting lists those that exist", async () => {
    const { lab } = await build(LOOP);
    expect(await refused("edit_lab", { lab, commands: [wire("r1.left", "b1.plus")] })).toMatch(
      /a, b/,
    );
    const set = { command: "setProp", part: "r1", name: "ohms", value: 5 };
    expect(await refused("edit_lab", { lab, commands: [set] })).toMatch(/resistance/);
  });

  test("plain texts count as English", async () => {
    const { lab } = await build([
      { command: "addPart", type: "common.text", text: "Close the switch" },
      { command: "addScene", subject: "circuit", title: "Second" },
      { command: "setLab", title: "My lab" },
    ]);
    const { json } = await ask("export_lab", { lab });
    expect(json.title).toEqual({ en: "My lab" });
    expect(json.scenes[0].parts[0].text).toEqual({ en: "Close the switch" });
    expect(json.scenes[1].title).toEqual({ en: "Second" });
  });

  test("another scene can be named", async () => {
    const { lab, created } = await build([
      { command: "addScene", id: "s2", subject: "circuit" },
      { ...add("r1", "resistor", { resistance: 7 }), scene: "s2" },
    ]);
    expect(created).toEqual(["s2", "r1"]);
    const { json } = await ask("export_lab", { lab });
    expect(json.scenes[1].parts).toHaveLength(1);
    const wrong = { lab, scene: "s9", quantities: ["r1.current"] };
    expect(await refused("measure", wrong)).toMatch(/s1, s2/);
  });

  test("a new part in the place of a broken one", async () => {
    const { lab } = await build([
      add("b1", "battery", { voltage: 12 }),
      add("l1", "lamp", { ratedVoltage: 3, ratedPower: 1 }),
      ...wires("b1.plus - l1.a", "l1.b - b1.minus"),
    ]);
    const run = await ask("run_lab", { lab, seconds: 5, quantities: ["l1.current"] });
    expect(run.events[0]).toMatchObject({ part: "l1" });
    const { created } = await ask("edit_lab", {
      lab,
      commands: [
        { command: "setProp", part: "b1", name: "voltage", value: 3 },
        { command: "replacePart", part: "l1", type: "circuit.lamp" },
      ],
    });
    const after = await ask("measure", { lab, wait: 5, quantities: [`${created[0]}.current`] });
    expect(after.quantities[`${created[0]}.current`].value).toBeGreaterThan(0.1);
  });
});

describe("warnings while building", () => {
  test("a part without wires", async () => {
    const { warnings, unconnected } = await build([add("l1", "lamp")]);
    expect(warnings).toEqual(["l1 is not connected. Connect l1.a and l1.b."]);
    expect(unconnected).toEqual(["l1.a", "l1.b"]);
  });

  test("a loose end of a part with two points", async () => {
    const { warnings } = await build([
      add("b1", "battery"),
      add("l1", "lamp"),
      ...wires("b1.plus - l1.a"),
    ]);
    expect(warnings.join("\n")).toMatch(
      /l1\.b is not connected\. Connect it to complete the circuit\./,
    );
    expect(warnings.join("\n")).toMatch(/b1\.minus is not connected/);
  });

  test("free points of larger parts are only listed", async () => {
    const { warnings, unconnected } = await build([
      ...LOOP,
      add("q1", "npn"),
      ...wires("q1.collector - r1.a", "q1.emitter - r1.b"),
    ]);
    expect(warnings ?? []).toEqual([]);
    expect(unconnected).toEqual(["q1.base"]);
  });

  test("an open switch explains why no current flows", async () => {
    const { warnings } = await build([
      add("b1", "battery"),
      add("sw1", "switch"),
      add("l1", "lamp"),
      ...wires("b1.plus - sw1.a", "sw1.b - l1.a", "l1.b - b1.minus"),
    ]);
    expect(warnings.join()).toMatch(/b1.*not complete/);
    expect(warnings.join()).toMatch(/sw1 is open/);
  });

  test("a short circuit", async () => {
    const { warnings } = await build([
      add("b1", "battery", { internalResistance: 0.5 }),
      ...wires("b1.plus - b1.minus"),
    ]);
    expect(warnings.join()).toMatch(/b1.*short/i);
  });

  test("a circuit that is impossible for a moment can still be built", async () => {
    const ideal = { internalResistance: 0 };
    const { lab, version, warnings } = await build([
      add("b1", "battery", { voltage: 6, ...ideal }),
      add("b2", "battery", { voltage: 9, ...ideal }),
      ...wires("b1.plus - b2.plus", "b1.minus - b2.minus"),
    ]);
    expect(version).toBe(2);
    expect(warnings.join()).toMatch(/b1|b2/);
    expect(await refused("measure", { lab, quantities: ["b1.current"] })).toMatch(/resist/i);
    const { quantities } = await (async () => {
      await ask("edit_lab", { lab, commands: [{ command: "removePart", part: "b2" }] });
      return ask("measure", { lab, quantities: ["b1.voltage"] });
    })();
    expect(quantities["b1.voltage"].value).toBe(6);
  });
});
