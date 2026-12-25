import { createServer, type EngineLink } from "@lab/engine-client";
import { loadEngines } from "@lab/engine-client/node";
import { type Command, checkLab, LabError, standardParts } from "@lab/model";
import { describe, expect, test } from "vitest";
import { fileNameFor } from "../src/files.ts";
import { parseNumber, Translator } from "../src/i18n.ts";
import { emptyLab } from "../src/labs.ts";
import { Workbench } from "../src/workbench.ts";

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
