import { describe, expect, test } from "vitest";
import {
  applyCommands,
  type Check,
  type Command,
  checkHolds,
  checkLab,
  circuitParts,
  findParts,
  freeId,
  type Lab,
  netsOf,
  type Part,
  portsOf,
  type Scene,
  settingOf,
  sizeOf,
  standardParts,
  toEngineScene,
} from "../src/index.ts";
import { emptyLab, expectError } from "./helpers.ts";

const circuit: Lab = {
  ...emptyLab,
  scenes: [{ ...(emptyLab.scenes[0] as Scene), subject: "circuit" }],
};
const run = (lab: Lab, ...commands: Command[]) => {
  const result = applyCommands(lab, commands, standardParts);
  // Whatever commands do, the lab can be saved and opened.
  checkLab(JSON.parse(JSON.stringify(result.lab)));
  return result;
};
const scene = (lab: Lab) => lab.scenes[0] as Scene;
const in1 = { scene: "s1" } as const;
const add = (id: string, type: string, props = {}, at: [number, number] = [0, 0]): Command => ({
  command: "addPart",
  ...in1,
  id,
  type: type.includes(".") ? type : `circuit.${type}`,
  at,
  props,
});
const join = (from: string, to: string): Command => ({ command: "connect", ...in1, from, to });
const part = (lab: Lab, id: string) => scene(lab).parts.find((one) => one.id === id) as Part;

const lampCircuit = run(
  circuit,
  add("b1", "battery"),
  add("s", "switch"),
  add("l1", "lamp"),
  join("b1.plus", "s.a"),
  join("s.b", "l1.a"),
  join("l1.b", "b1.minus"),
).lab;

describe("WB-10 locks", () => {
  const lock = (id: string): Command => ({ command: "setPart", ...in1, part: id, locked: true });
  const lockScene: Command = { command: "setScene", ...in1, locked: true };
  const close: Command = { command: "setProp", ...in1, part: "s", name: "closed", value: true };
  const forbidden: Command[] = [
    { command: "movePart", ...in1, part: "s", at: [10, 0] },
    { command: "movePart", ...in1, part: "s", rotation: 90 },
    { command: "removePart", ...in1, part: "s" },
    { command: "replacePart", ...in1, part: "s", type: "circuit.fuse" },
    { command: "setPart", ...in1, part: "s", text: { en: "Main switch" } },
    close,
  ];

  test("a locked part cannot be moved, changed or removed, but wired", () => {
    const { lab } = run(lampCircuit, lock("s"));
    expect(part(lab, "s").locked).toBe(true);
    for (const command of forbidden) expectError("command.partLocked", () => run(lab, command));
    const wired = run(lab, join("s.a", "l1.b"), {
      command: "disconnect",
      ...in1,
      from: "s.a",
      to: "l1.b",
    });
    expect(wired.lab).toEqual(lab);
    // Other parts are free, and the lock can be opened.
    run(lab, { command: "removePart", ...in1, part: "l1" });
    expect(run(lab, { ...lock("s"), locked: false } as Command).lab).toEqual(lampCircuit);
  });

  test("in a locked scene nothing changes except through controls", () => {
    const slider = add("c", "common.button", { target: "s.closed" });
    const { lab } = run(lampCircuit, slider, lockScene);
    for (const command of forbidden.filter((one) => one !== close)) {
      expectError("command.sceneLocked", () => run(lab, command));
    }
    const others: Command[] = [
      add("x", "resistor"),
      join("s.a", "l1.b"),
      { command: "disconnect", ...in1, from: "s.b", to: "l1.a" },
      { command: "removeScene", ...in1 },
      { command: "setScene", ...in1, settings: { protectParts: true } },
      { command: "setScene", ...in1, title: { en: "Mine" } },
      { command: "setProp", ...in1, part: "l1", name: "ratedVoltage", value: 3 },
    ];
    for (const command of others) expectError("command.sceneLocked", () => run(lab, command));
    expect(part(run(lab, close).lab, "s").props).toEqual({ closed: true });
  });

  test("measuring and the way of showing are never locked", () => {
    const { lab } = run(lampCircuit, lockScene);
    const shown = run(
      lab,
      { command: "addDisplay", ...in1, display: { type: "graph", x: "time", y: ["l1.current"] } },
      { command: "setScene", ...in1, settings: { view: "picture", current: "electrons" } },
    ).lab;
    expect(scene(shown).displays).toHaveLength(1);
    expect(run(lab, { ...lockScene, locked: false }).lab).toEqual(lampCircuit);
  });
});

describe("WB-07 replacing a part", () => {
  const replace = (id: string, type: string): Command => ({
    command: "replacePart",
    ...in1,
    part: id,
    type: `circuit.${type}`,
  });

  test("keeps the place, the wires and what still exists", () => {
    const { lab, created } = run(
      lampCircuit,
      { command: "movePart", ...in1, part: "l1", at: [50, 60], rotation: 90 },
      {
        command: "addDisplay",
        ...in1,
        display: { type: "graph", y: ["l1.current", "l1.brightness"] },
      },
      add("n", "common.number", { quantity: "l1.voltage" }),
      add("m", "common.number", { quantity: "l1.temperature" }),
      replace("l1", "led"),
    );
    expect(created.at(-1)).toBe("led1");
    expect(part(lab, "led1")).toEqual({
      id: "led1",
      type: "circuit.led",
      at: [50, 60],
      rotation: 90,
      props: {},
    });
    // The first point of a lamp becomes the first point of the LED.
    expect(scene(lab).connections).toEqual([
      ["b1.plus", "s.a"],
      ["s.b", "led1.anode"],
      ["led1.cathode", "b1.minus"],
    ]);
    expect(scene(lab).displays[0]?.y).toEqual(["led1.current", "led1.brightness"]);
    expect(part(lab, "n").props).toEqual({ quantity: "led1.voltage" });
    expect(part(lab, "m")).toBeUndefined();
  });

  test("is refused if a wire would be lost", () => {
    expectError("command.doesNotFit", () => run(lampCircuit, replace("l1", "ground")));
    expectError("command.doesNotFit", () => run(lampCircuit, replace("l1", "npn")));
    // A part without wires can become anything.
    const lone = run(lampCircuit, add("r", "resistor")).lab;
    expect(run(lone, replace("r", "npn")).created).toEqual(["npn1"]);
  });
});

describe("corners of wires", () => {
  const bend = [
    add("j", "junction"),
    { command: "disconnect", ...in1, from: "b1.plus", to: "s.a" },
    join("b1.plus", "j.point"),
    join("j.point", "s.a"),
  ] as Command[];

  test("disappear with their last wire", () => {
    const { lab } = run(lampCircuit, ...bend);
    expect(part(lab, "j")).toBeDefined();
    const half = run(lab, { command: "disconnect", ...in1, from: "j.point", to: "s.a" }).lab;
    expect(part(half, "j")).toBeDefined();
    const none = run(half, { command: "removePart", ...in1, part: "b1" }).lab;
    expect(part(none, "j")).toBeUndefined();
  });

  test("join what they connect", () => {
    const nets = netsOf(scene(run(lampCircuit, ...bend).lab));
    expect(nets.get("b1.plus")).toBe(nets.get("s.a"));
    expect(nets.get("b1.plus")).not.toBe(nets.get("l1.a"));
    expect(nets.get("l1.a")).toBe(nets.get("s.b"));
    expect(nets.get("b1.nothing")).toBeUndefined();
  });

  test("are not found by the engine to be anything but a point", () => {
    const { lab } = run(lampCircuit, ...bend);
    expect(toEngineScene(lab, scene(lab), standardParts).parts.at(-1)).toEqual({
      id: "j",
      type: "circuit.junction",
      props: {},
    });
  });
});

describe("references", () => {
  test("displays and controls disappear with what they show", () => {
    const { lab } = run(
      lampCircuit,
      add("n", "common.number", { quantity: "l1.voltage" }),
      add("c", "common.slider", { target: "b1.voltage" }),
      { command: "removePart", ...in1, part: "l1" },
    );
    expect(scene(lab).parts.map(({ id }) => id)).toEqual(["b1", "s", "c"]);
  });

  test("must lead to something", () => {
    const set = (name: string, value: string): Command => ({
      command: "setProp",
      ...in1,
      part: "n",
      name,
      value,
    });
    const { lab } = run(lampCircuit, add("n", "common.number"), add("i", "common.image"));
    expectError("command.unknownPart", () => run(lab, set("quantity", "x.voltage")));
    expectError("command.unknownPort", () => run(lab, set("quantity", "l1.mass")));
    expectError("command.badValue", () => run(lab, set("quantity", "l1")));
    run(lab, set("quantity", ""));
    const image = (value: string): Command => ({ ...set("image", value), part: "i" }) as Command;
    expectError("command.badValue", () => run(lab, image("https://example.org/a.png")));
    run(lab, image("assets/photo.png"));
  });

  test("a graph can show columns of a table, and loses them with the table", () => {
    const table = {
      id: "t",
      type: "table",
      columns: [
        { id: "c1", from: "l1.voltage" },
        { id: "c2", from: "l1.current" },
      ],
      rows: [[1, 2]],
    };
    const { lab } = run(
      lampCircuit,
      { command: "addDisplay", ...in1, display: table },
      {
        command: "addDisplay",
        ...in1,
        display: { type: "graph", x: "t.c1", y: ["t.c2", "s.current"] },
      },
    );
    expect(scene(lab).displays[1]?.y).toHaveLength(2);
    const fewer = { ...table, columns: table.columns.slice(0, 1), rows: [[1]] };
    const one = run(lab, { command: "setDisplay", ...in1, display: fewer }).lab;
    expect(scene(one).displays[1]?.y).toEqual(["s.current"]);
    const none = run(lab, { command: "removeDisplay", ...in1, display: "t" }).lab;
    expect(scene(none).displays).toEqual([]);
    // The measured numbers stay when the lamp goes.
    const dark = run(lab, { command: "removePart", ...in1, part: "l1" }).lab;
    expect(scene(dark).displays[0]).toEqual({ ...table, columns: [{ id: "c1" }, { id: "c2" }] });
  });

  test.each([
    ["a graph of nothing", { type: "graph" }],
    ["a table without columns", { type: "table" }],
    ["something else", { type: "pie", y: ["l1.current"] }],
    ["equal columns", { type: "table", columns: [{ id: "c1" }, { id: "c1" }] }],
    ["a short row", { type: "table", columns: [{ id: "c1" }, { id: "c2" }], rows: [[1]] }],
  ])("%s is refused", (_, display) => {
    expectError("command.invalid", () =>
      run(lampCircuit, { command: "addDisplay", ...in1, display }),
    );
  });
});

describe("scenes and labs", () => {
  test("settings are checked and can return to the usual", () => {
    const set = (settings: Record<string, never>): Command => ({
      command: "setScene",
      ...in1,
      settings,
    });
    expectError("command.unknownSetting", () => run(circuit, set({ gravity: 9.8 } as never)));
    expectError("command.badValue", () => run(circuit, set({ logicVoltage: 0 } as never)));
    expectError("command.badValue", () => run(circuit, set({ view: "3d" } as never)));
    const { lab } = run(circuit, set({ view: "picture", logicVoltage: 9 } as never));
    // The way of showing does not concern the engine.
    expect(toEngineScene(lab, scene(lab), standardParts).settings).toEqual({ logicVoltage: 9 });
    expect(run(lab, set({ view: null, logicVoltage: null } as never)).lab).toEqual(circuit);
  });

  test("beginners see pictures, unless the author decided otherwise", () => {
    expect(settingOf(scene(circuit), "view", "starter")).toBe("picture");
    expect(settingOf(scene(circuit), "view", "advanced")).toBe("symbol");
    const chosen = { ...scene(circuit), settings: { view: "symbol" } };
    expect(settingOf(chosen, "view", "starter")).toBe("symbol");
    expect(settingOf(chosen, "gravity")).toBeUndefined();
  });

  test("WB-42 a tray lists the parts that students may use", () => {
    const tray = ["circuit.lamp", "common.text"];
    const { lab } = run(circuit, { command: "setScene", ...in1, tray });
    expect(scene(lab).tray).toEqual(tray);
    expect(run(lab, { command: "setScene", ...in1, tray: null }).lab).toEqual(circuit);
    expectError("command.unknownType", () =>
      run(circuit, { command: "setScene", ...in1, tray: ["circuit.unheardOf"] }),
    );
  });

  test("an activity can be added, changed and removed", () => {
    const activity = { licence: "CC BY-SA 4.0", steps: [{ text: { en: "Close the switch." } }] };
    const { lab } = run(circuit, { command: "setLab", activity });
    expect(lab.activity).toEqual(activity);
    expect(run(lab, { command: "setLab", activity: null }).lab).toEqual(circuit);
    const empty = { steps: [] };
    expectError("command.invalid", () => run(circuit, { command: "setLab", activity: empty }));
    const vague = { steps: [{ text: { en: "?" }, checks: [{ type: "value" }] }] };
    expectError("command.invalid", () => run(circuit, { command: "setLab", activity: vague }));
  });

  test("texts and controls are not sent to the engine", () => {
    const { lab } = run(lampCircuit, add("t", "common.text"), add("c", "common.slider"));
    expect(toEngineScene(lab, scene(lab), standardParts)).toEqual(
      toEngineScene(lampCircuit, scene(lampCircuit), standardParts),
    );
  });

  test("free names never collide", () => {
    expect(freeId(scene(lampCircuit), "circuit.lamp", standardParts)).toBe("lamp1");
    // All transistors are "Q", so the second one is Q2, whatever its type.
    const at = [0, 0] as const;
    const add = (type: string) => ({ command: "addPart", scene: "s1", type, at }) as const;
    const types = ["circuit.npn", "circuit.pnp", "circuit.npn", "circuit.resistor"];
    expect(run(lampCircuit, ...types.map(add)).created).toEqual([
      "npn1",
      "pnp2",
      "npn3",
      "resistor1",
    ]);
  });
});

describe("WB-51 checks of an activity", () => {
  const holds = (check: Check, values: Record<string, number> = {}, lab = lampCircuit) =>
    checkHolds(check, scene(lab), standardParts, (quantity) => values[quantity]);

  test("a value lies between limits", () => {
    const check = { type: "value", quantity: "l1.current", min: 0.19, max: 0.21 };
    expect(holds(check, { "l1.current": 0.2 })).toBe(true);
    expect(holds(check, { "l1.current": 0.21 })).toBe(true);
    expect(holds(check, { "l1.current": 0.22 })).toBe(false);
    // The part does not exist yet, or the lab has not been calculated.
    expect(holds(check)).toBe(false);
    expect(holds({ type: "value", quantity: "l1.current", min: 0 }, { "l1.current": 9 })).toBe(
      true,
    );
  });

  test("two points are connected, directly or through others", () => {
    const check = (from: string, to: string) => holds({ type: "connected", from, to });
    expect(check("b1.plus", "s.a")).toBe(true);
    expect(check("s.a", "b1.plus")).toBe(true);
    expect(check("b1.plus", "l1.a")).toBe(false);
    expect(check("ghost.a", "ghost.b")).toBe(false);
  });

  test("a property has a value, also if it is the usual one", () => {
    expect(holds({ type: "property", property: "s.closed", value: false })).toBe(true);
    expect(holds({ type: "property", property: "s.closed", value: true })).toBe(false);
    expect(holds({ type: "property", property: "ghost.closed", value: false })).toBe(false);
  });

  test("there are enough parts of a type", () => {
    expect(holds({ type: "parts", part: "circuit.lamp", count: 1 })).toBe(true);
    expect(holds({ type: "parts", part: "circuit.lamp", count: 2 })).toBe(false);
  });

  test("time since the start counts like a quantity", () => {
    const check = { type: "value", quantity: "time", max: 4 };
    expect(holds(check, { time: 3 })).toBe(true);
    expect(holds(check, { time: 5 })).toBe(false);
  });

  test("parts form a loop, in any order and either way round", () => {
    const loop = (lab: Lab, ...parts: string[]) => holds({ type: "loop", parts }, {}, lab);
    expect(loop(lampCircuit, "b1", "s", "l1")).toBe(true);
    expect(loop(lampCircuit, "l1", "b1", "s")).toBe(true);
    // Something in between is missing in the list, or in the circuit.
    expect(loop(lampCircuit, "b1", "s")).toBe(false);
    expect(loop(lampCircuit, "b1", "ghost")).toBe(false);
    const cut = (from: string, to: string): Command => ({
      command: "disconnect",
      ...in1,
      from,
      to,
    });
    const open = run(lampCircuit, cut("l1.b", "b1.minus")).lab;
    expect(loop(open, "b1", "s", "l1")).toBe(false);
    const turned = run(lampCircuit, cut("b1.plus", "s.a"), cut("s.b", "l1.a")).lab;
    const other = run(turned, join("b1.plus", "s.b"), join("s.a", "l1.a")).lab;
    expect(loop(other, "b1", "s", "l1")).toBe(true);
    // The wire to the lamp begins before the switch.
    const past = run(turned, join("b1.plus", "s.a"), join("s.a", "l1.a")).lab;
    expect(loop(past, "b1", "s", "l1")).toBe(false);
    // Both ends of the lamp are at the same place.
    const short = run(lampCircuit, join("l1.a", "l1.b")).lab;
    expect(loop(short, "b1", "s", "l1")).toBe(false);
    // Two parts side by side are a loop as well.
    const more = run(lampCircuit, add("l2", "lamp"), join("l2.a", "l1.b"), join("l2.b", "l1.a"));
    expect(loop(more.lab, "l1", "l2")).toBe(true);
    expect(loop(more.lab, "b1", "s", "l2")).toBe(true);
    expect(loop(more.lab, "b1", "s", "l1", "l2")).toBe(false);
    // Two loops are not one.
    const pairs = run(more.lab, add("r1", "resistor"), add("r2", "resistor"));
    const two = run(pairs.lab, join("r1.a", "r2.a"), join("r1.b", "r2.b")).lab;
    expect(loop(two, "l1", "l2", "r1", "r2")).toBe(false);
    // A closed switch joins its two points like a wire, but only if nobody asks for it.
    const set = (part: string, value: boolean): Command => ({
      command: "setProp",
      ...in1,
      part,
      name: "closed",
      value,
    });
    expect(loop(run(more.lab, set("s", false)).lab, "b1", "l1")).toBe(false);
    const closed = run(more.lab, set("s", true)).lab;
    expect(loop(closed, "b1", "l1")).toBe(true);
    expect(loop(closed, "b1", "s", "l1")).toBe(true);
    const beside = run(closed, add("s2", "switch"), join("s2.a", "l1.a"), join("s2.b", "l1.b"));
    expect(loop(beside.lab, "b1", "l1")).toBe(true);
    expect(loop(run(beside.lab, set("s2", true)).lab, "b1", "l1")).toBe(false);
    // Parts with three points have no two sides.
    const three = run(lampCircuit, add("p", "potentiometer")).lab;
    expect(loop(three, "p", "l1")).toBe(false);
  });

  test("nothing is broken", () => {
    expect(holds({ type: "whole" }, { "l1.broken": 0, "s.broken": 0 })).toBe(true);
    expect(holds({ type: "whole" }, { "l1.broken": 1 })).toBe(false);
    // Instruments show averages. It has just broken.
    expect(holds({ type: "whole" }, { "l1.broken": 0.1 })).toBe(false);
    // Nobody knows, for example because the engine cannot calculate the circuit.
    expect(holds({ type: "whole" }, {})).toBe(false);
  });

  test("a table has enough rows", () => {
    const table = (rows: (number | null)[][]) =>
      run(circuit, {
        command: "addDisplay",
        ...in1,
        display: { id: "table1", type: "table", columns: [{ id: "c1" }, { id: "c2" }], rows },
      }).lab;
    const check = { type: "rows", table: "table1", count: 2 };
    expect(holds(check, {}, table([[1, 2]]))).toBe(false);
    expect(
      holds(
        check,
        {},
        table([
          [1, 2],
          [3, null],
        ]),
      ),
    ).toBe(true);
    // Neither empty rows count, nor the same row again.
    expect(
      holds(
        check,
        {},
        table([
          [1, 2],
          [null, null],
          [1, 2],
        ]),
      ),
    ).toBe(false);
    expect(
      holds(
        { ...check, table: "table2" },
        {},
        table([
          [1, 2],
          [3, 4],
        ]),
      ),
    ).toBe(false);
  });

  test("a check that lacks something is refused", () => {
    const lab = (check: Check): Lab => ({
      ...circuit,
      activity: { steps: [{ text: { en: "" }, checks: [check] }] },
    });
    for (const check of [
      { type: "loop" },
      { type: "loop", parts: ["l1"] },
      { type: "rows", count: 1 },
      { type: "rows", table: "table1" },
    ]) {
      expectError("file.invalid", () => checkLab(lab(check)));
    }
    expect(checkLab(lab({ type: "whole" }))).toEqual(lab({ type: "whole" }));
  });

  test("a check from a newer app is never true", () => {
    expect(holds({ type: "smell" })).toBe(false);
  });
});

describe("WB-02 search", () => {
  const find = (text: string, language: string) =>
    findParts(circuitParts.all, text, language).map(({ type }) => type.replace("circuit.", ""));

  test("finds Vietnamese names with and without accents", () => {
    expect(find("điện trở", "vi")[0]).toBe("resistor");
    expect(find("dien tro", "vi")[0]).toBe("resistor");
    expect(find("DIEN TRO", "vi")).toContain("variableResistor");
    expect(find("den", "vi")).toEqual(expect.arrayContaining(["lamp", "led", "logicIndicator"]));
    expect(find("mach lat", "vi")).toContain("dFlipFlop");
  });

  test("finds synonyms and symbols", () => {
    expect(find("bulb", "en")[0]).toBe("lamp");
    expect(find("rheostat", "en")[0]).toBe("variableResistor");
    expect(find("R", "en")[0]).toBe("resistor");
    expect(find("earth", "en")[0]).toBe("ground");
    expect(find("555", "en")[0]).toBe("timer555");
    expect(find("two way", "en")[0]).toBe("switchSpdt");
    // English words work in every language.
    expect(find("relay", "vi")).toContain("relaySpdt");
  });

  test("the words may be in any order", () => {
    expect(find("transistor npn", "en")[0]).toBe("npn");
  });

  test("finds nothing for nonsense, and everything for nothing", () => {
    expect(find("xyzzy", "en")).toEqual([]);
    expect(find("  ", "en")).toHaveLength(circuitParts.all.length);
  });
});

describe("the shape of parts", () => {
  const define = (type: string) => {
    const definition = standardParts.find(type);
    if (!definition) throw new Error(type);
    return definition;
  };
  const make = (type: string, props = {}): Part => ({ id: "p", type, at: [0, 0], props });

  test("some parts have properties for their size", () => {
    const size = (type: string, props = {}) => sizeOf(make(type, props), define(type));
    expect(size("circuit.lamp")).toEqual([40, 40]);
    expect(size("common.rectangle")).toEqual([60, 40]);
    expect(size("common.rectangle", { width: 100 })).toEqual([100, 40]);
    expect(size("common.arrow", { length: 80 })).toEqual([80, 10]);
    expect(size("common.protractor")).toEqual([100, 50]);
    expect(size("circuit.and")).toEqual([60, 40]);
    expect(size("circuit.and", { inputs: "four" })).toEqual([60, 80]);
  });

  test("CIR-08 gates show only the connection points in use", () => {
    const and = (props = {}, settings = {}, connections: Scene["connections"] = []) =>
      portsOf(make("circuit.and", props), define("circuit.and"), { settings, connections });
    expect(and()).toEqual(["in1", "in2", "out"]);
    expect(and({ inputs: "three" })).toEqual(["in1", "in2", "in3", "out"]);
    expect(and({}, { wiredLogicSupply: true })).toEqual(["in1", "in2", "out", "vcc", "gnd"]);
    expect(and({}, {}, [["p.in4", "x.a"]])).toEqual(["in1", "in2", "in4", "out"]);
    // The supply of a 555 is always wired.
    expect(
      portsOf(make("circuit.timer555"), define("circuit.timer555"), {
        settings: {},
        connections: [],
      }),
    ).toHaveLength(8);
  });
});
