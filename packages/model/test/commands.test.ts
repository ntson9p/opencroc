import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import {
  applyCommands,
  type Command,
  checkLab,
  formatLab,
  History,
  type Lab,
  LabError,
  LIMITS,
  Registry,
  standardParts,
  toEngineScene,
} from "../src/index.ts";
import { emptyLab, expectError } from "./helpers.ts";

const run = (lab: Lab, ...commands: Command[]) => applyCommands(lab, commands, standardParts);
const add = (id?: string): Command => ({
  command: "addPart",
  scene: "s1",
  type: "bench.placeholder",
  at: [0, 0],
  ...(id === undefined ? {} : { id }),
});
const scene = (lab: Lab) => {
  const [first] = lab.scenes;
  if (!first) throw new Error("no scene");
  return first;
};
const pair = run(
  emptyLab,
  add("a"),
  add("b"),
  { command: "connect", scene: "s1", from: "a.b", to: "b.a" },
  {
    command: "addDisplay",
    scene: "s1",
    display: { type: "graph", x: "time", y: ["a.displacement", "b.velocity"] },
  },
).lab;

describe("commands", () => {
  test("parts get the next free name", () => {
    const result = run(emptyLab, add(), add("placeholder2"), add());
    expect(result.created).toEqual(["placeholder1", "placeholder2", "placeholder3"]);
  });

  test("names are valid even if the type is a number, like a chip", () => {
    const [chip] = standardParts.all.map((part) => ({ ...part, type: "bench.4017" }));
    const add4017 = { ...add(), type: "bench.4017" } as Command;
    const { lab, created } = applyCommands(emptyLab, [add4017, add4017], new Registry([chip]));
    expect(created).toEqual(["part4017_1", "part4017_2"]);
    expect(() => checkLab(lab)).not.toThrow();
  });

  test("removing a part also removes its wires and graph lines", () => {
    const one = scene(run(pair, { command: "removePart", scene: "s1", part: "a" }).lab);
    expect(one.connections).toEqual([]);
    expect(one.displays.map((display) => display.y)).toEqual([["b.velocity"]]);
    const both = run(
      pair,
      { command: "removePart", scene: "s1", part: "a" },
      { command: "removePart", scene: "s1", part: "b" },
    );
    expect(scene(both.lab).displays).toEqual([]);
  });

  test("a loose part can take the place of another one, and keeps its name", () => {
    const { lab, created } = run(
      pair,
      add("c"),
      { command: "setProp", scene: "s1", part: "c", name: "amplitude", value: 0.02 },
      { command: "movePart", scene: "s1", part: "a", at: [40, 50], rotation: 90, flipped: true },
      { command: "movePart", scene: "s1", part: "c", at: [900, 0], rotation: 45 },
      { command: "replacePart", scene: "s1", part: "a", with: "c" },
    );
    const { parts, connections } = scene(lab);
    expect(parts.map(({ id }) => id)).toEqual(["c", "b"]);
    const place = { at: [40, 50], rotation: 90, flipped: true };
    expect(parts[0]).toMatchObject({ ...place, props: { amplitude: 0.02 } });
    expect(connections.flat().filter((end) => end.startsWith("c."))).toHaveLength(
      scene(pair).connections.length,
    );
    expect(created).toEqual(["c"]);
    const locked: Command = { command: "setPart", scene: "s1", part: "c", locked: true };
    const swap: Command = { command: "replacePart", scene: "s1", part: "a", with: "c" };
    expectError("command.partLocked", () => run(pair, add("c"), locked, swap));
  });

  test("a value can be set and returned to its default", () => {
    const set: Command = {
      command: "setProp",
      scene: "s1",
      part: "a",
      name: "amplitude",
      value: 0.05,
    };
    const changed = run(pair, set).lab;
    expect(scene(changed).parts[0]?.props).toEqual({ amplitude: 0.05 });
    expect(run(changed, { ...set, value: null }).lab).toEqual(pair);
  });

  test("scenes can be added, edited, moved and removed", () => {
    const { lab, created } = run(
      emptyLab,
      { command: "addScene", subject: "bench", title: { en: "Second" } },
      { command: "setScene", scene: "scene1", position: 0, settings: { randomError: 0.1 } },
    );
    expect(created).toEqual(["scene1"]);
    expect(lab.scenes.map(({ id }) => id)).toEqual(["scene1", "s1"]);
    expect(scene(lab).settings).toEqual({ randomError: 0.1 });
    expect(run(lab, { command: "removeScene", scene: "scene1" }).lab).toEqual(emptyLab);
  });

  test("commands that change nothing return the same lab", () => {
    const nothing: Command[] = [
      { command: "movePart", scene: "s1", part: "a", at: [0, 0] },
      { command: "setProp", scene: "s1", part: "a", name: "amplitude", value: null },
      { command: "connect", scene: "s1", from: "b.a", to: "a.b" },
      { command: "setScene", scene: "s1", position: 5 },
      { command: "setLab", level: "starter" },
    ];
    for (const command of nothing) expect(run(pair, command).lab).toBe(pair);
  });

  test("every refusal has its own code", () => {
    const at = { scene: "s1" } as const;
    const part = { ...at, part: "a" } as const;
    const cases: [Parameters<typeof expectError>[0], Command][] = [
      ["command.duplicateId", add("a")],
      ["command.unknownType", { ...add(), type: "bench.unheardOf" } as Command],
      ["command.unknownScene", { ...add(), scene: "nowhere" } as Command],
      ["command.unknownPart", { command: "removePart", ...at, part: "ghost" }],
      ["command.unknownProp", { command: "setProp", ...part, name: "mass", value: 1 }],
      ["command.unknownProp", { command: "setProp", ...part, name: "toString", value: 1 }],
      ["command.badValue", { command: "setProp", ...part, name: "amplitude", value: 5 }],
      ["command.badValue", { command: "setProp", ...part, name: "amplitude", value: "big" }],
      ["command.unknownPort", { command: "connect", ...at, from: "a.z", to: "b.a" }],
      ["command.sameEnds", { command: "connect", ...at, from: "a.a", to: "a.a" }],
      ["command.noConnection", { command: "disconnect", ...at, from: "a.a", to: "b.a" }],
      ["command.noConnection", { command: "disconnect", ...at, from: "a.b", to: "a.b" }],
      ["command.unknownDisplay", { command: "removeDisplay", ...at, display: "g9" }],
      ["command.lastScene", { command: "removeScene", ...at }],
      ["command.invalid", { command: "explode" } as unknown as Command],
      ["command.invalid", { command: "replacePart", ...part }],
      ["command.invalid", { command: "replacePart", ...part, with: "a" }],
      // It has wires of its own.
      ["command.invalid", { command: "replacePart", ...part, with: "b" }],
      ["command.invalid", { ...add(), at: [Number.NaN, 0] } as Command],
      ["command.invalid", { command: "setScene", ...at, settings: { constructor: true } }],
    ];
    for (const [code, command] of cases) expectError(code, () => run(pair, command));
  });

  test("a scene cannot grow past its limit", () => {
    const full = run(emptyLab, ...Array.from({ length: LIMITS.parts }, () => add())).lab;
    expectError("command.limit", () => run(full, add()));
  });

  test("if one command fails, none is applied", () => {
    const before = formatLab(pair);
    expectError("command.unknownPart", () =>
      run(pair, add("c"), { command: "removePart", scene: "s1", part: "ghost" }),
    );
    expect(formatLab(pair)).toBe(before);
  });
});

describe("undo", () => {
  test("goes back and forward, and forgets the future after an edit", () => {
    const history = new History(emptyLab);
    const one = run(emptyLab, add()).lab;
    const two = run(one, add()).lab;
    history.push(one);
    history.push(two);
    history.push(two);
    expect(history.undo()).toBe(one);
    expect(history.undo()).toBe(emptyLab);
    expect(history.canUndo).toBe(false);
    expect(history.undo()).toBe(emptyLab);
    expect(history.redo()).toBe(one);
    history.push(emptyLab);
    expect(history.canRedo).toBe(false);
  });

  test("changes in the same group are undone together", () => {
    const history = new History(pair);
    let lab = pair;
    for (const x of [1, 2, 3]) {
      lab = run(lab, { command: "movePart", scene: "s1", part: "a", at: [x, 0] }).lab;
      history.push(lab, "move a");
    }
    expect(history.undo()).toBe(pair);
    expect(history.redo()).toBe(lab);
    history.push(run(lab, add()).lab, "move a");
    expect(history.undo()).toBe(lab);
    // Something else happened in between, such as saving.
    const more = run(lab, add()).lab;
    history.push(more, "move a");
    history.endGroup();
    history.push(run(more, add()).lab, "move a");
    expect(history.undo()).toBe(more);
  });
});

/** Commands that are sometimes right and sometimes wrong. */
const id = fc.constantFrom("a", "b", "c", "s1", "scene1", "ghost");
const end = fc.constantFrom("a.a", "a.b", "b.a", "b.b", "c.a", "ghost.a", "a.z");
const point = fc.tuple(fc.integer({ min: -500, max: 500 }), fc.integer({ min: -500, max: 500 }));
const quantity = fc.constantFrom("a.displacement", "b.velocity", "c.velocity", "a.mass", "t.c1");
const sceneId = fc.constantFrom("s1", "scene1");
const maybe = fc.constantFrom(true, false);
const anyCommand = fc.oneof(
  fc.record({
    command: fc.constant("addPart"),
    scene: sceneId,
    id,
    type: fc.constantFrom("bench.placeholder", "bench.unheardOf"),
    at: point,
  }),
  fc.record({ command: fc.constant("removePart"), scene: sceneId, part: id }),
  fc.record({ command: fc.constant("movePart"), scene: sceneId, part: id, at: point }),
  fc.record({
    command: fc.constant("setProp"),
    scene: sceneId,
    part: id,
    name: fc.constantFrom("amplitude", "frequency", "mass"),
    value: fc.option(fc.double({ min: -0.05, max: 0.15 })),
  }),
  fc.record({
    command: fc.constantFrom("connect", "disconnect"),
    scene: sceneId,
    from: end,
    to: end,
  }),
  fc.record({
    command: fc.constant("addDisplay"),
    scene: sceneId,
    display: fc.record({ type: fc.constant("graph"), y: fc.array(quantity, { maxLength: 3 }) }),
  }),
  fc.record({
    command: fc.constantFrom("addDisplay", "setDisplay"),
    scene: sceneId,
    display: fc.record({
      id: fc.constant("t"),
      type: fc.constant("table"),
      columns: fc.array(fc.record({ id: fc.constantFrom("c1", "c2"), from: quantity }), {
        minLength: 1,
        maxLength: 2,
      }),
    }),
  }),
  fc.record({
    command: fc.constant("addPart"),
    scene: sceneId,
    id,
    type: fc.constantFrom("common.slider", "common.text"),
    at: point,
  }),
  fc.record({
    command: fc.constant("setProp"),
    scene: sceneId,
    part: id,
    name: fc.constant("target"),
    value: fc.constantFrom("a.amplitude", "b.frequency", "c.nothing"),
  }),
  fc.record({
    command: fc.constant("replacePart"),
    scene: sceneId,
    part: id,
    type: fc.constantFrom("bench.placeholder", "common.text"),
  }),
  fc.record({ command: fc.constant("replacePart"), scene: sceneId, part: id, with: id }),
  fc.record({ command: fc.constant("setPart"), scene: sceneId, part: id, locked: maybe }),
  fc.record({ command: fc.constant("setScene"), scene: sceneId, locked: maybe }),
  fc.record({ command: fc.constant("removeDisplay"), scene: sceneId, display: fc.constant("t") }),
  fc.record({ command: fc.constant("removeScene"), scene: sceneId }),
  fc.record({ command: fc.constant("addScene"), subject: fc.constant("bench") }),
) as fc.Arbitrary<Command>;

test("any sequence of commands keeps the lab valid, and undo returns to the start", async () => {
  await fc.assert(
    fc.property(fc.array(anyCommand, { maxLength: 40 }), (commands) => {
      const history = new History(pair);
      for (const command of commands) {
        const before = history.current;
        const text = formatLab(before);
        try {
          history.push(run(before, command).lab);
        } catch (error) {
          expect(error).toBeInstanceOf(LabError);
          expect(history.current).toBe(before);
        }
        expect(formatLab(before)).toBe(text);
        expect(() => checkLab(JSON.parse(formatLab(history.current)))).not.toThrow();
      }
      while (history.canUndo) history.undo();
      expect(history.current).toBe(pair);
    }),
    { numRuns: 500 },
  );
});

describe("preparing a scene for an engine", () => {
  test("default values are filled in", () => {
    const lab = run(pair, {
      command: "setProp",
      scene: "s1",
      part: "a",
      name: "frequency",
      value: 2,
    }).lab;
    const input = toEngineScene(lab, scene(lab), standardParts);
    expect(input.parts[0]?.props).toEqual({ amplitude: 0.01, frequency: 2 });
  });

  test("a scene with an unknown part cannot run", () => {
    const lab = checkLab(JSON.parse(formatLab(pair).replace("bench.placeholder", "bench.newer")));
    expectError("run.unknownType", () => toEngineScene(lab, scene(lab), standardParts));
  });
});
