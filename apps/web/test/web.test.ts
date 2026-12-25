import { createServer, EngineFailure, type EngineLink } from "@lab/engine-client";
import { loadEngines } from "@lab/engine-client/node";
import {
  applyCommands,
  type Command,
  checkLab,
  LabError,
  type Scene,
  standardParts,
} from "@lab/model";
import { describe, expect, test } from "vitest";
import { fileNameFor } from "../src/files.ts";
import { parseNumber, Translator } from "../src/i18n.ts";
import { emptyLab } from "../src/labs.ts";
import { SceneWords } from "../src/words.ts";
import { Workbench } from "../src/workbench.ts";

const [emptyScene] = emptyLab({ en: "Test" }).scenes as [Scene];

describe("numbers", () => {
  test("are read with a comma or a point, and nothing is guessed", () => {
    const good = { "0,05": 0.05, "0.05": 0.05, " -2 ": -2, "−3": -3, ".5": 0.5, "1e-5": 1e-5 };
    for (const [text, value] of Object.entries(good)) expect(parseNumber(text)).toBe(value);
    for (const text of ["", "abc", "1,000.5", "1 000", "0x10", "Infinity", "--1", "1e", "5 m"]) {
      expect(parseNumber(text), text).toBeUndefined();
    }
  });

  test("are written so that they can be read again", () => {
    for (const language of ["en", "vi"] as const) {
      const translator = new Translator(language);
      for (const value of [0, 0.1, -0.05, 123456, 1e-7, 6.02214076e23, 1 / 3]) {
        const back = parseNumber(translator.number(value, 15));
        expect(Math.abs((back ?? Number.NaN) - value)).toBeLessThanOrEqual(Math.abs(value) * 1e-14);
      }
      expect(translator.fixed(-1e-9, 2)).toBe(translator.fixed(0, 2));
    }
  });
});

describe("measured values", () => {
  const read = (value: number, unit = "A") =>
    (["starter", "standard", "advanced"] as const).map((level) =>
      new Translator("en").quantity(value, unit, level).replace("\u00a0", " "),
    );
  test("take the next prefix without changing", () => {
    expect(read(0.9997)).toEqual(["1 A", "1.00 A", "999.7 mA"]);
    expect(read(0.99997)).toEqual(["1 A", "1.00 A", "1.000 A"]);
    expect(read(-0.99996)).toEqual(["-1 A", "-1.00 A", "-1.000 A"]);
    expect(read(999.96)).toEqual(["1 kA", "1.00 kA", "1.000 kA"]);
    // There is no larger prefix, so the number grows.
    expect(read(999.96e9, "Ω")[2]).toBe("1000 GΩ");
  });
});

test("the stopwatch shows the hundredth that has begun", () => {
  const words = new SceneWords(new Translator("en"), standardParts, "standard", emptyScene);
  const expected = {
    "00:00.00": 0,
    "00:00.29": 0.29,
    "00:00.57": 0.5799,
    "00:01.13": 1.13,
    "01:00.00": 60,
    "00:59.99": 59.999,
    "61:01.07": 3661.07,
  };
  for (const [text, seconds] of Object.entries(expected)) expect(words.time(seconds)).toBe(text);
});

test("messages use the names that people see", () => {
  const { lab } = applyCommands(
    emptyLab({ en: "Test" }),
    [{ command: "addPart", scene: "scene1", type: "circuit.battery", at: [0, 0] }],
    standardParts,
  );
  const words = new SceneWords(
    new Translator("vi"),
    standardParts,
    "standard",
    lab.scenes[0] ?? emptyScene,
  );
  const error = new EngineFailure({ code: "circuit.conflict", message: "", part: "battery1" });
  expect(new Translator("vi").error(error, words.nameOf)).toContain("“Bộ pin 1”");
});

test("file names keep every language but nothing dangerous", () => {
  expect(fileNameFor("Con lắc đơn")).toBe("Con lắc đơn.lab");
  expect(fileNameFor("../../etc/passwd")).toBe("etc passwd.lab");
  expect(fileNameFor('a<b>:"c"|d?*\u0000\u202e')).toBe("a b c d.lab");
  expect(fileNameFor(" . ")).toBe("lab.lab");
  expect(fileNameFor("x".repeat(500))).toHaveLength(84);
});

describe("the workbench", () => {
  const add: Command = {
    command: "addPart",
    scene: "scene1",
    type: "circuit.resistor",
    at: [0, 0],
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

  async function start() {
    const engines = await loadEngines();
    const server = createServer(
      async () => engines,
      () => 0,
    );
    const requests: string[] = [];
    const link: EngineLink = {
      request: (name, input) => {
        requests.push(name);
        return server(name, input);
      },
    };
    const workbench = new Workbench(emptyLab({ en: "Test" }), standardParts, link);
    await settle();
    return { workbench, requests };
  }

  test("an empty lab is valid", () => {
    expect(() => checkLab(JSON.parse(JSON.stringify(emptyLab({ en: "Test" }))))).not.toThrow();
  });

  test("only edits that matter reach the engine", async () => {
    const { workbench, requests } = await start();
    workbench.run([add]);
    await settle();
    expect(requests).toEqual(["open", "apply"]);
    expect(workbench.getState().selected?.id).toBe("resistor1");
    workbench.run([{ command: "movePart", scene: "scene1", part: "resistor1", at: [50, 0] }]);
    workbench.run([{ command: "setLab", title: { en: "Renamed" } }]);
    await settle();
    expect(requests).toHaveLength(2);
    workbench.undo();
    workbench.undo();
    workbench.undo();
    await settle();
    expect(requests).toEqual(["open", "apply", "apply"]);
    expect(workbench.getState()).toMatchObject({ unsaved: false, selected: undefined });
  });

  test("a refused edit changes nothing and says why", async () => {
    const { workbench } = await start();
    const before = workbench.getState().lab;
    expect(workbench.run([add, { ...add, scene: "nowhere" } as Command])).toBe(false);
    expect(workbench.getState().lab).toBe(before);
    expect(workbench.getState().problem).toBeInstanceOf(LabError);
    workbench.run([add]);
    expect(workbench.getState().problem).toBeUndefined();
  });

  test("a scene with an unknown part is explained, and runs again without it", async () => {
    const { workbench } = await start();
    const lab = emptyLab({ en: "Test" });
    const [scene] = lab.scenes;
    if (!scene) throw new Error("no scene");
    const stranger = { id: "x", type: "bench.unheardOf", at: [0, 0] as const, props: {} };
    workbench.open({
      lab: { ...lab, scenes: [{ ...scene, parts: [stranger] }] },
      assets: new Map(),
    });
    await settle();
    expect(workbench.getRun().error?.code).toBe("run.unknownType");
    workbench.run([{ command: "removePart", scene: "scene1", part: "x" }]);
    await settle();
    expect(workbench.getRun().error).toBeUndefined();
  });
});
