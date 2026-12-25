import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { loadEngines } from "../../packages/engine-client/src/node.ts";
import {
  applyCommands,
  type Command,
  checkHolds,
  formatLab,
  type Lab,
  parseLab,
  portsOf,
  type Scene,
  splitEnd,
  standardParts,
  toEngineScene,
} from "../../packages/model/src/index.ts";
import { type Box, boxOf, LABEL_SIZE, prepare } from "../../packages/render/src/index.ts";

/** What a student does in one step, and how long the lab runs after that. */
interface Work {
  readonly do?: (scene: Scene) => readonly Command[];
  readonly run: number;
  /** Back to time zero first. */
  readonly again?: boolean;
}

const wire = (from: string, to: string): Command => ({
  command: "connect",
  scene: "scene1",
  from,
  to,
});
const set = (part: string, name: string, value: number | boolean): Command => ({
  command: "setProp",
  scene: "scene1",
  part,
  name,
  value,
});

/** One way through each lesson. `undefined` for steps without checks. */
const SOLUTIONS: Record<string, readonly (Work | undefined)[]> = {
  "light-a-lamp": [
    {
      do: () => [
        wire("battery1.plus", "switch1.a"),
        wire("switch1.b", "lamp1.a"),
        wire("lamp1.b", "battery1.minus"),
      ],
      run: 0,
    },
    { do: () => [set("switch1", "closed", true)], run: 1 },
    { do: () => [set("switch1", "closed", false)], run: 0.2 },
    {
      do: () => [
        { command: "disconnect", scene: "scene1", from: "switch1.b", to: "lamp1.a" },
        {
          command: "addPart",
          scene: "scene1",
          id: "lamp2",
          type: "circuit.lamp",
          at: [0, -30],
        },
        wire("switch1.b", "lamp2.a"),
        wire("lamp2.b", "lamp1.a"),
        set("switch1", "closed", true),
      ],
      run: 1,
    },
    undefined,
  ],
  "ohms-law": [
    { do: () => [set("dcSupply1", "voltage", 2)], run: 0.2 },
    { do: () => [set("dcSupply1", "voltage", 10)], run: 0.2 },
    undefined,
    {
      do: () => [set("resistor1", "resistance", 240), set("dcSupply1", "voltage", 6)],
      run: 0.2,
    },
    undefined,
  ],
  "discharging-a-capacitor": [
    { run: 3 },
    undefined,
    undefined,
    // The time constant of 2 s, and a little more.
    { do: () => [set("resistor1", "resistance", 2000)], run: 2.2, again: true },
    undefined,
  ],
};

const folder = new URL("../../lessons/", import.meta.url);
const names = readdirSync(folder).map((name) => name.replace(/\.lab\.json$/, ""));
const read = (name: string) => readFileSync(new URL(`${name}.lab.json`, folder), "utf8");
const engines = await loadEngines();

/** Everything that the checks of a lesson look at. */
const quantitiesOf = (lab: Lab): string[] => [
  ...new Set(
    (lab.activity?.steps ?? [])
      .flatMap(({ checks = [] }) => checks)
      .flatMap(({ quantity }) => (quantity === undefined ? [] : [quantity])),
  ),
];

describe("lessons", () => {
  test("each one has a solution here", () => {
    expect(names.sort()).toEqual(Object.keys(SOLUTIONS).sort());
  });

  test.each(names)("WB-53: %s states level, languages, author, licence and syllabus", (name) => {
    const lab = parseLab(read(name));
    expect(lab.activity?.author).toBeTruthy();
    expect(lab.activity?.licence).toBe("CC BY-SA 4.0");
    expect(lab.activity?.syllabus?.length).toBeGreaterThan(0);
    const texts = [
      lab.title,
      ...(lab.activity?.steps ?? []).flatMap(({ text, hint }) => (hint ? [text, hint] : [text])),
    ];
    for (const text of texts) {
      expect(Object.keys(text).sort()).toEqual(["en", "vi"]);
      // Decimal numbers follow the language, except in formulas for the computer.
      expect(text.en).not.toMatch(/\d,\d/);
      expect(text.vi?.replace(/\d+\*exp\S+/g, "")).not.toMatch(/\d\.\d/);
    }
  });

  test.each(names)("%s names only parts that exist", (name) => {
    const lab = parseLab(read(name));
    const scene = lab.scenes[0] as Scene;
    const known = (part: string) => scene.parts.some(({ id }) => id === part);
    for (const { type, props } of scene.parts) {
      expect(standardParts.find(type)?.type).toBe(type);
      if (typeof props.target === "string") expect(known(splitEnd(props.target)[0])).toBe(true);
    }
    const ends = scene.parts.flatMap((part) => {
      const definition = standardParts.find(part.type);
      return definition ? portsOf(part, definition, scene).map((port) => `${part.id}.${port}`) : [];
    });
    for (const end of scene.connections.flat()) expect(ends).toContain(end);
    // Opening and saving changes nothing.
    expect(parseLab(formatLab(lab))).toEqual(lab);
  });

  test.each(names)("in %s, no text lies on another part or text", (name) => {
    for (const scene of parseLab(read(name)).scenes) {
      const drawing = prepare(scene, standardParts, {
        style: "iec",
        // About as long as in the app. The longest texts count.
        words: {
          title: ({ id }) => id.replace(/[a-z]+/g, ""),
          text: () => "",
          setting: () => "1,000 kΩ",
          reading: () => "-0,0000 mA",
          quantity: () => "",
          time: () => "00:00.00",
          width: (text, size) => text.length * size * 0.6,
        },
      });
      const boxes: [string, Box][] = drawing.parts.flatMap((part) => [
        [part.id, boxOf(part)] as [string, Box],
        ...part.labels.map(({ at: [x, y], align, width }): [string, Box] => {
          const left = align === "middle" ? x - width / 2 : x;
          const half = LABEL_SIZE / 2;
          return [part.id, { left, right: left + width, top: y - half, bottom: y + half }];
        }),
      ]);
      for (const [one, a] of boxes) {
        for (const [other, b] of boxes) {
          if (one >= other) continue;
          const isApart =
            a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
          expect(isApart, `${one} and ${other}`).toBe(true);
        }
      }
    }
  });

  test.each(names)("WB-50, WB-51: every step of %s can be done, and is not done before", (name) => {
    let lab = parseLab(read(name));
    const quantities = quantitiesOf(lab);
    const scene = () => lab.scenes[0] as Scene;
    const open = () => engines.open(toEngineScene(lab, scene(), standardParts));
    let session = open();
    let values: Float64Array = new Float64Array(quantities.length);
    const run = (seconds: number) => {
      session.select({ quantities });
      const end = session.time + Math.round(seconds * 1e9);
      do values = session.advance(end - session.time);
      while (session.time < end);
    };
    const holds = (step: number) =>
      (lab.activity?.steps[step]?.checks ?? []).every((check) =>
        checkHolds(
          check,
          scene(),
          standardParts,
          (quantity) => values[quantities.indexOf(quantity)],
        ),
      );
    run(0);
    for (const [step, work] of (SOLUTIONS[name] ?? []).entries()) {
      expect((lab.activity?.steps[step]?.checks?.length ?? 0) > 0).toBe(work !== undefined);
      if (!work) continue;
      expect(holds(step), `step ${step + 1} before`).toBe(false);
      lab = applyCommands(lab, work.do?.(scene()) ?? [], standardParts).lab;
      if (work.again) {
        // What is left from the step before must not count.
        session.apply(toEngineScene(lab, scene(), standardParts));
        run(0);
        expect(holds(step), `step ${step + 1} without starting again`).toBe(false);
        session = open();
      }
      session.apply(toEngineScene(lab, scene(), standardParts));
      run(work.run);
      expect(holds(step), `step ${step + 1} after`).toBe(true);
    }
    expect(SOLUTIONS[name]?.length).toBe(lab.activity?.steps.length);
  });
});
