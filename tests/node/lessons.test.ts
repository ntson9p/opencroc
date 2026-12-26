// The activities that come with the app: docs/spec/03b-activities.md
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import en from "../../i18n/en.json" with { type: "json" };
import vi from "../../i18n/vi.json" with { type: "json" };
import {
  type Activity,
  formatLab,
  type Lab,
  type Level,
  type LocalText,
  parseLab,
  portsOf,
  type Scene,
  splitEnd,
  standardParts,
} from "../../packages/model/src/index.ts";
import {
  type Box,
  boundsOf,
  boxOf,
  fit as fitInto,
  LABEL_SIZE,
  prepare,
} from "../../packages/render/src/index.ts";
import { numbersIn, type Quantity, quantitiesIn, quotesIn } from "../lessons/numbers.ts";
import { type Fact, SOLUTIONS } from "../lessons/solutions.ts";
import { Student } from "../lessons/student.ts";

const LEVELS: readonly Level[] = ["starter", "standard", "advanced"];
const folder = new URL("../../lessons/", import.meta.url);
const json = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const order: Record<Level, string[]> = json("../../lessons/order.json");
const settings = json("../../data/settings.json");
const { syllabuses } = json("../../data/syllabuses.json") as {
  syllabuses: readonly { name: string; sections: readonly string[] }[];
};
const names = readdirSync(folder)
  .filter((name) => name.endsWith(".lab.json"))
  .map((name) => name.replace(/\.lab\.json$/, ""))
  .sort();

const read = (name: string): Lab & { activity: Activity } => {
  const lab = parseLab(readFileSync(new URL(`${name}.lab.json`, folder), "utf8"));
  if (!lab.activity) throw new Error(`${name} has no activity.`);
  return { ...lab, activity: lab.activity };
};
const solutionOf = (name: string) => SOLUTIONS[name] ?? [];

/** Every text that students can read, with the place where it stands. */
function textsOf({ title, activity, scenes }: Lab): [string, LocalText][] {
  const own = (scene: Scene): [string, LocalText | undefined][] => [
    [`${scene.id}`, scene.title],
    ...scene.parts.map(({ id, text }) => [id, text] as [string, LocalText | undefined]),
    ...scene.displays.flatMap(({ id, title: name, columns = [] }) =>
      [name, ...columns.map((column) => column.name)].map(
        (text) => [id, text] as [string, LocalText | undefined],
      ),
    ),
  ];
  const all: [string, LocalText | undefined][] = [
    ["title", title],
    ...(activity?.steps ?? []).flatMap(({ text, hint }, index) => [
      [`step ${index + 1}`, text] as [string, LocalText],
      [`hint ${index + 1}`, hint] as [string, LocalText | undefined],
    ]),
    ...scenes.flatMap(own),
  ];
  return all.filter((one): one is [string, LocalText] => one[1] !== undefined);
}

/** A scene as the app draws it. Words are about as long as there: the longest texts count. */
const drawingOf = (scene: Scene, language: string) =>
  prepare(scene, standardParts, {
    style: "iec",
    words: {
      title: ({ id, text }) => text?.[language] ?? id.replace(/[a-z]+/gi, "R"),
      text: ({ text }) => text?.[language] ?? "",
      setting: () => "1,000 kΩ",
      reading: () => "-0,0000 mA",
      quantity: () => "",
      time: () => "00:00.00",
      width: (text, size) => text.length * size * 0.6,
    },
  });

/** Everything that the app writes on the screen, from English to Vietnamese. */
const words = new Map<string, Set<string>>();
{
  const know = (english: string, vietnamese: string) =>
    words.set(english, (words.get(english) ?? new Set()).add(vietnamese));
  for (const key of Object.keys(en) as (keyof typeof en)[]) know(en[key], vi[key]);
  const search = (value: unknown): void => {
    if (typeof value !== "object" || value === null) return;
    const { en: english, vi: vietnamese } = value as Record<string, unknown>;
    if (typeof english === "string" && typeof vietnamese === "string") know(english, vietnamese);
    for (const inner of Object.values(value)) search(inner);
  };
  search(settings);
  for (const part of standardParts.all) search(part);
}

test("WB-54: the app has at least 8 activities per level, and knows their order", () => {
  expect(LEVELS.flatMap((level) => order[level]).sort()).toEqual(names);
  for (const level of LEVELS) {
    expect(order[level].length, level).toBeGreaterThanOrEqual(8);
    for (const name of order[level]) expect(read(name).level, name).toBe(level);
  }
  const titles = names.map((name) => read(name).title);
  expect(new Set(titles.map((title) => title.en)).size).toBe(names.length);
  expect(new Set(titles.map((title) => title.vi)).size).toBe(names.length);
});

test("the specification lists the activities as they are", () => {
  const spec = readFileSync(new URL("../../docs/spec/03b-activities.md", import.meta.url), "utf8");
  const rows = [...spec.matchAll(/^\| `([a-z-]+)` \|.*\| ([^|]+) \|$/gm)];
  expect(rows.map(([, name]) => name)).toEqual(LEVELS.flatMap((level) => order[level]));
  for (const [, name = "", cell = ""] of rows) {
    // "0625: 4.3.1, 4.3.2; 0478: 10"
    const sections = cell.split("; ").flatMap((part) => {
      const [code = "", numbers = ""] = part.split(": ");
      const syllabus = syllabuses.find((one) => one.name.endsWith(` ${code}`));
      return numbers.split(", ").map((number) => `${syllabus?.name}: ${number}`);
    });
    expect([...(read(name).activity.syllabus ?? [])].sort(), name).toEqual(sections.sort());
  }
});

test("each activity has a solution here", () => {
  expect(Object.keys(SOLUTIONS).sort()).toEqual(names);
});

describe.each(names)("%s", (name) => {
  const lab = read(name);
  const { steps } = lab.activity;

  test("WB-53: states level, languages, author, licence and syllabus", () => {
    expect(lab.activity.author).toBeTruthy();
    expect(lab.activity.licence).toBe("CC BY-SA 4.0");
    const sections = syllabuses.flatMap((one) =>
      one.sections.map((section) => `${one.name}: ${section}`),
    );
    expect(lab.activity.syllabus?.length).toBeGreaterThan(0);
    for (const section of lab.activity.syllabus ?? []) expect(sections).toContain(section);
    for (const [, text] of textsOf(lab)) expect(Object.keys(text).sort()).toEqual(["en", "vi"]);
  });

  test("names only parts that exist, and opening and saving changes nothing", () => {
    for (const scene of lab.scenes) {
      const known = (part: string) => scene.parts.some(({ id }) => id === part);
      for (const { type, props } of scene.parts) {
        expect(standardParts.find(type)?.type).toBe(type);
        if (typeof props.target === "string") expect(known(splitEnd(props.target)[0])).toBe(true);
      }
      const ends = scene.parts.flatMap((part) => {
        const definition = standardParts.find(part.type);
        return definition
          ? portsOf(part, definition, scene).map((port) => `${part.id}.${port}`)
          : [];
      });
      for (const end of scene.connections.flat()) expect(ends).toContain(end);
    }
    expect(parseLab(formatLab(lab))).toEqual(lab);
  });

  test("uses only parts of its level", () => {
    const allowed = LEVELS.slice(0, LEVELS.indexOf(lab.level) + 1);
    for (const { parts, tray = [] } of lab.scenes) {
      for (const type of [...parts.map((part) => part.type), ...tray]) {
        expect(allowed, type).toContain(standardParts.find(type)?.level);
      }
    }
  });

  test("texts are short enough", () => {
    for (const [place, { en: english = "", vi: vietnamese = "" }] of textsOf(lab)) {
      const most = place.startsWith("step") ? 320 : 220;
      expect(english.length, `${place}: ${english}`).toBeLessThanOrEqual(most);
      expect(vietnamese.length, `${place}: ${vietnamese}`).toBeLessThanOrEqual(most);
      if (lab.level !== "starter") continue;
      for (const sentence of english.split(/[.?!:](?:\s|$)|\n/)) {
        const count = sentence.split(/\s+/).filter((word) => /\p{L}/u.test(word)).length;
        expect(count, sentence).toBeLessThanOrEqual(20);
      }
    }
  });

  test("both languages have the same numbers, each in its own way of writing", () => {
    for (const [place, { en: english = "", vi: vietnamese = "" }] of textsOf(lab)) {
      expect(numbersIn(vietnamese).sort(), place).toEqual(numbersIn(english).sort());
      // Formulas for the computer always have a point.
      const plain = (text: string) => text.replace(/\S*\*\S*/g, "");
      expect(plain(english)).not.toMatch(/\d,\d/);
      expect(plain(vietnamese)).not.toMatch(/\d\.\d/);
    }
  });

  test("buttons and parts are called what they are called in the app", () => {
    const own = lab.scenes
      .flatMap(({ parts }) => parts)
      .flatMap(({ text }) => (text ? [text] : []));
    for (const [place, { en: english = "", vi: vietnamese = "" }] of textsOf(lab)) {
      const known = (text: string) => {
        // "Table 1" is "{name}" with a number.
        const [, start = "", number] = /^(.*?)( \d+)?$/.exec(text) ?? [];
        const named = number ? words.get(`${start} {number}`) : undefined;
        return named
          ? [...named].map((one) => one.replace(" {number}", number ?? ""))
          : [
              ...(words.get(text) ?? []),
              ...own.flatMap(({ en, vi }) => (en === text && vi ? [vi] : [])),
            ];
      };
      const [ours, theirs] = [quotesIn(english), quotesIn(vietnamese)];
      expect(theirs.length, place).toBe(ours.length);
      for (const quote of ours) {
        expect(known(quote), `“${quote}” in ${place} is in the app`).not.toEqual([]);
        expect(
          known(quote).some((one) => theirs.includes(one)),
          `${known(quote).join(" or ")} in ${place}: ${vietnamese}`,
        ).toBe(true);
      }
    }
  });

  test.each(lab.scenes.map((scene) => [scene.id, scene] as const))(
    "in %s, all letters can be read on the reference laptop",
    (_, scene) => {
      // The bench without library, activity and properties, with and without the lower panel
      const room = { width: 767, height: scene.displays.length > 0 ? 287 : 510 };
      for (const language of ["en", "vi"]) {
        const { scale } = fitInto(boundsOf(drawingOf(scene, language)), room);
        expect(scale * LABEL_SIZE).toBeGreaterThanOrEqual(8);
      }
    },
  );

  test.each(lab.scenes.map((scene) => [scene.id, scene] as const))(
    "in %s, no text lies on another part or text",
    (_, scene) => {
      for (const language of ["en", "vi"]) {
        const drawing = drawingOf(scene, language);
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
    },
  );

  // ---- Somebody works through it ----

  const solution = solutionOf(name);

  /** Somebody who has done all steps before this one. */
  async function at(step: number): Promise<Student> {
    const me = await Student.open(lab);
    for (let before = 0; before < step; before += 1) {
      await solution[before]?.does?.(me);
      await me.goTo(before + 1);
    }
    return me;
  }

  test("WB-50, WB-51: every step can be done, and is not done before", async () => {
    expect(solution.length).toBe(steps.length);
    const me = await Student.open(lab);
    for (const [step, { does, problems = [] }] of solution.entries()) {
      await me.goTo(step);
      const hasCheck = (steps[step]?.checks?.length ?? 0) > 0;
      expect(me.isDone(step), `step ${step + 1} before`).toBe(false);
      if (hasCheck) expect(does, `step ${step + 1}`).toBeDefined();
      await does?.(me);
      expect(me.isDone(step), `step ${step + 1} after`).toBe(hasCheck);
      expect([...me.problems].sort(), `step ${step + 1}`).toEqual([...problems].sort());
    }
  });

  test("says when to press “Run”", async () => {
    const me = await Student.open(lab);
    for (const [step, { does }] of solution.entries()) {
      await me.goTo(step);
      const { text, hint } = steps[step] ?? {};
      const { starts } = me;
      await does?.(me);
      if (me.starts > starts) {
        expect(quotesIn(text?.en ?? ""), `step ${step + 1}: ${text?.en}`).toContain("Run");
      }
      // Whoever has followed a hint may have paused.
      if (`${text?.en} ${hint?.en}`.includes("Pause")) me.stop();
    }
  });

  test.each([10, 20])("can also be done at %s times the normal speed", async (speed) => {
    const me = await Student.open(lab, speed);
    for (const [step, { does }] of solution.entries()) {
      await me.goTo(step);
      await does?.(me);
      const hasCheck = (steps[step]?.checks?.length ?? 0) > 0;
      expect(me.isDone(step), `step ${step + 1}`).toBe(hasCheck);
    }
  });

  test("other right ways count, and wrong ones do not", async () => {
    for (const [step, { also = [], wrong = [], onlyRun = false }] of solution.entries()) {
      if ((steps[step]?.checks?.length ?? 0) === 0) continue;
      for (const [index, work] of also.entries()) {
        const me = await at(step);
        await work(me);
        expect(me.isDone(step), `way ${index + 2} of step ${step + 1}`).toBe(true);
      }
      for (const [index, work] of wrong.entries()) {
        const me = await at(step);
        await work(me);
        expect(me.isDone(step), `mistake ${index + 1} in step ${step + 1}`).toBe(false);
      }
      // Whoever just lets it run has not done anything yet.
      const me = await at(step);
      await me.run(1);
      if (!onlyRun) expect(me.isDone(step), `step ${step + 1} by itself`).toBe(false);
    }
  });

  test("every number in the texts is true", async () => {
    const me = await Student.open(lab);
    for (const [step, { does, says = {} }] of solution.entries()) {
      await me.goTo(step);
      const { text, hint } = steps[step] ?? {};
      const stated = [
        ...(step === 0 ? quantitiesIn(lab.title.en ?? "") : []),
        ...quantitiesIn(text?.en ?? ""),
        ...quantitiesIn(hint?.en ?? ""),
      ];
      const holds = (quantity: Quantity, value: number, share = 0) =>
        Math.abs(value - quantity.value) <=
        quantity.tolerance * (1 + 1e-9) + share * Math.abs(quantity.value);
      const isSet = (quantity: Quantity) =>
        settingsOf(me.scene).some(
          ([unit, value]) =>
            unit === quantity.unit &&
            Math.abs(value - quantity.value) < 1e-9 * Math.abs(value) + 1e-15,
        );
      const before = new Map(stated.map((one) => [one.text, isSet(one)]));
      const early = measured(me, says);
      await does?.(me);
      const late = measured(me, says);
      for (const quantity of stated) {
        const fact = says[quantity.text];
        if (fact === undefined) {
          const known = before.get(quantity.text) || isSet(quantity);
          expect(known, `${quantity.text} in step ${step + 1} is a setting`).toBe(true);
          continue;
        }
        const [source, share] = typeof fact === "object" ? fact : [fact, 0];
        const values =
          typeof source === "number"
            ? [source]
            : typeof source === "function"
              ? [source(me)]
              : [early.get(source), late.get(source)];
        expect(
          values.some((value) => value !== undefined && holds(quantity, value, share)),
          `${quantity.text} in step ${step + 1}, but it is ${values.join(" or ")}`,
        ).toBe(true);
      }
      const unused = Object.keys(says).filter((key) => !stated.some((one) => one.text === key));
      expect(unused, `not in step ${step + 1}`).toEqual([]);
    }
  });
});

/** The present values of all quantities that facts name. */
function measured(me: Student, says: Readonly<Record<string, Fact>>): Map<string, number> {
  const values = new Map<string, number>();
  for (const fact of Object.values(says)) {
    const source = typeof fact === "object" ? fact[0] : fact;
    if (typeof source !== "string") continue;
    const value = me.workbench.readings.exact(source);
    if (value !== undefined) values.set(source, value);
  }
  return values;
}

/** All numbers that are set in a scene, with their units. */
const settingsOf = (scene: Scene): [string, number][] =>
  scene.parts.flatMap((part) =>
    Object.entries(standardParts.find(part.type)?.props ?? {}).flatMap(([key, prop]) => {
      if (prop.kind !== "number") return [];
      const value = Number(part.props[key] ?? prop.default);
      return [prop.unit === "K" ? ["°C", value - 273.15] : [prop.unit, value]] as [
        string,
        number,
      ][];
    }),
  );
