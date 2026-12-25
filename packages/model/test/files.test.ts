import { readdirSync, readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import * as fc from "fast-check";
import { deflateSync, strToU8, zipSync } from "fflate";
import { describe, expect, test } from "vitest";
import {
  applyCommands,
  checkLab,
  formatLab,
  hashToLab,
  jsonSchema,
  type Lab,
  LabError,
  labToHash,
  openLab,
  packLab,
  parseLab,
  standardParts,
} from "../src/index.ts";
import { inflate } from "../src/zip.ts";
import { emptyLab, expectError } from "./helpers.ts";

const folder = new URL("../../../tests/files/", import.meta.url);
const samples = readdirSync(folder).filter((name) => name.endsWith(".lab.json"));
const sample = parseLab(readFileSync(new URL("version-1.lab.json", folder), "utf8"));
const none = new Map<string, Uint8Array>();
const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 1, 2, 3);

/** A copy that a test may damage. */
// biome-ignore lint/suspicious/noExplicitAny: tests change files in ways the types forbid
const copy = (lab: Lab): any => structuredClone(lab);

const showing = (lab: Lab, image: string): Lab => {
  const changed = copy(lab);
  changed.scenes[0].parts.push({
    id: "image1",
    type: "common.image",
    at: [0, 0],
    props: { image },
  });
  return checkLab(changed);
};

describe("saving and opening", () => {
  test.each(samples)("%s from an earlier version still opens", (name) => {
    const lab = parseLab(readFileSync(new URL(name, folder), "utf8"));
    expect(lab.version).toBe(Number(/version-(\d+)/.exec(name)?.[1]));
  });

  test("saving, opening and saving again gives an identical file", () => {
    const lab = showing(sample, "assets/photo.png");
    const file = packLab({ lab, assets: new Map([["assets/photo.png", png]]) });
    const opened = openLab(file);
    expect(opened.lab).toEqual(lab);
    expect(opened.assets.get("assets/photo.png")).toEqual(png);
    expect(packLab(opened)).toEqual(file);
  });

  test("only images that the lab shows are saved, wherever they are used", () => {
    const names = ["part", "step", "newer", "removed"].map((name) => `assets/${name}.png`);
    const assets = new Map(names.map((name) => [name, png]));
    const newer = copy(showing(sample, "assets/part.png"));
    newer.activity = { steps: [{ text: { en: "Look." }, image: "assets/step.png" }] };
    newer.scenes[0].background = { photo: "assets/newer.png" };
    const lab = checkLab(newer);
    const kept = [...openLab(packLab({ lab, assets })).assets.keys()];
    expect(kept.sort()).toEqual(["assets/newer.png", "assets/part.png", "assets/step.png"]);
    // A removed photo is not sent along.
    expect(packLab({ lab: sample, assets })).toEqual(packLab({ lab: sample, assets: none }));
    expect(hashToLab(labToHash({ lab: sample, assets }))).toEqual(sample);
  });

  test("a file made with an ordinary ZIP program opens", () => {
    const entries = { "lab.json": strToU8(formatLab(sample)), "assets/": new Uint8Array() };
    const opened = openLab(zipSync({ ...entries, "assets/photo.png": png }));
    expect(opened.lab).toEqual(sample);
    expect([...opened.assets.keys()]).toEqual(["assets/photo.png"]);
  });

  test("plain JSON opens too", () => {
    expect(openLab(strToU8(formatLab(sample))).lab).toEqual(sample);
  });

  test("fields from a newer app are kept", () => {
    const newer = copy(sample);
    newer.mood = "good";
    newer.scenes[0].parts[0].glow = { colour: "red" };
    newer.scenes[0].parts[1].type = "bench.unheardOf";
    expect(openLab(packLab({ lab: checkLab(newer), assets: none })).lab).toEqual(newer);
  });
});

describe("share links", () => {
  test("a lab survives the trip", () => {
    const hash = labToHash({ lab: sample, assets: none });
    expect(hash).toMatch(/^#lab=1\.[A-Za-z0-9_-]+$/);
    expect(hashToLab(hash)).toEqual(sample);
  });

  test("other addresses are ignored", () => {
    expect(hashToLab("")).toBeUndefined();
    expect(hashToLab("#help")).toBeUndefined();
  });

  test("a cut or changed link is refused", () => {
    const hash = labToHash({ lab: sample, assets: none });
    for (let length = 7; length < hash.length; length += 1) {
      expect(() => hashToLab(hash.slice(0, length))).toThrow(LabError);
    }
    expectError("link.damaged", () => hashToLab(`${hash.slice(0, -4)}%%%%`));
    expectError("file.newer", () => hashToLab("#lab=2.abc"));
  });

  test("no single wrong character can open a different lab", () => {
    const hash = labToHash({ lab: sample, assets: none });
    const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    for (let at = 7; at < hash.length; at += 1) {
      for (const letter of letters) {
        let lab: Lab | undefined;
        try {
          lab = hashToLab(hash.slice(0, at) + letter + hash.slice(at + 1));
        } catch (error) {
          expect(error).toBeInstanceOf(LabError);
        }
        // The last character has bits that mean nothing.
        if (lab && formatLab(lab) !== formatLab(sample)) throw new Error(`${at} ${letter}`);
      }
    }
  });

  test("labs that do not fit are refused", () => {
    const image = new Map([["assets/photo.png", png]]);
    expectError("link.hasImages", () =>
      labToHash({ lab: showing(sample, "assets/photo.png"), assets: image }),
    );
    let state = 1;
    const noise = () => {
      state = (state * 48_271) % 2_147_483_647;
      return state / 2_147_483_647;
    };
    const add = () =>
      ({
        command: "addPart",
        scene: "s1",
        type: "bench.placeholder",
        at: [noise(), noise()],
        props: { amplitude: noise() / 10 },
      }) as const;
    const { lab } = applyCommands(emptyLab, Array.from({ length: 500 }, add), standardParts);
    expectError("link.tooLong", () => labToHash({ lab, assets: none }));
  });
});

describe("files from strangers", () => {
  const change = (edit: (lab: ReturnType<typeof copy>) => void) => () => {
    const lab = copy(sample);
    edit(lab);
    return checkLab(lab);
  };

  test("anything that is not a lab is refused", () => {
    expectError("file.damaged", () => openLab(new Uint8Array()));
    expectError("file.damaged", () => openLab(strToU8("hello")));
    expectError("file.damaged", () => openLab(Uint8Array.of(0xff, 0xfe, 0xfd)));
    expectError("file.notALab", () => openLab(strToU8("{}")));
    expectError("file.notALab", () => openLab(strToU8("null")));
    expectError("file.notALab", () => openLab(zipSync({ "readme.txt": strToU8("hi") })));
    expectError(
      "file.newer",
      change((lab) => (lab.version = 2)),
    );
  });

  test("broken labs are refused, saying where the problem is", () => {
    const at = expectError(
      "file.invalid",
      change((lab) => (lab.scenes[0].parts[1].at = [0])),
    );
    expect(at.message).toContain("scenes[0].parts[1].at");
    const cases: ((lab: ReturnType<typeof copy>) => void)[] = [
      (lab) => (lab.scenes = []),
      (lab) => (lab.title = {}),
      (lab) => (lab.seed = 1.5),
      (lab) => (lab.scenes[0].parts[1].id = "a"),
      (lab) => (lab.scenes[0].displays[0].id = "a"),
      (lab) => lab.scenes.push(lab.scenes[0]),
      (lab) => (lab.scenes[0].connections[0][1] = "ghost.a"),
      (lab) => (lab.scenes[0].displays[0].y = ["ghost.speed"]),
      (lab) => (lab.scenes[0].parts[0].at = [Number.POSITIVE_INFINITY, 0]),
      (lab) => (lab.scenes[0].parts[0].at = [1e9, 0]),
      (lab) => (lab.scenes[0].parts[0].props.amplitude = { nested: true }),
      (lab) => (lab.scenes[0].parts = Array(501).fill(lab.scenes[0].parts[0])),
    ];
    for (const edit of cases) expectError("file.invalid", change(edit));
  });

  test("names with a special meaning in JavaScript are refused", () => {
    for (const key of ["__proto__", "constructor", "prototype"]) {
      const text = formatLab(sample).replace('"amplitude"', `"${key}"`);
      expectError("file.invalid", () => parseLab(text));
    }
    expect(({} as { amplitude?: number }).amplitude).toBeUndefined();
  });

  test("very deep data is refused without crashing", () => {
    const deep = `{"format":"lab","a":${"[".repeat(5000)}${"]".repeat(5000)}}`;
    expectError("file.invalid", () => parseLab(deep));
  });

  test("a small file that unpacks to something huge is stopped early", () => {
    const bomb = zipSync({ "lab.json": new Uint8Array(200 * 1024 * 1024) }, { level: 9 });
    expect(bomb.length).toBeLessThan(1024 * 1024);
    expectError("file.tooLarge", () => openLab(bomb));
    // The same file, claiming to be small.
    const liar = bomb.slice();
    const view = new DataView(liar.buffer);
    view.setUint32(22, 10, true);
    view.setUint32(view.getUint32(liar.length - 6, true) + 24, 10, true);
    expectError("file.tooLarge", () => openLab(liar));
    // Unpacking itself gives up. It does not fill the memory and check afterwards.
    const packed = deflateSync(new Uint8Array(10_000));
    expect(inflate(packed, 10_000)).toHaveLength(10_000);
    expectError("file.tooLarge", () => inflate(packed, 9_999));
    // Two seconds alone, more if other tests need the processor.
  }, 30_000);

  test("only real images with safe names are accepted", () => {
    const json = strToU8(formatLab(sample));
    const svg = strToU8("<svg onload='alert(1)'/>");
    for (const [name, data] of [
      ["assets/a.svg", svg],
      ["assets/a.png", svg],
      ["assets/../a.png", png],
      ["/etc/a.png", png],
      ["a.js", svg],
    ] as const) {
      expectError("file.invalid", () => openLab(zipSync({ "lab.json": json, [name]: data })));
    }
  });

  test("damage is always noticed and never crashes the app", async () => {
    const file = packLab({ lab: sample, assets: none });
    await fc.assert(
      fc.property(fc.nat(file.length - 1), fc.integer({ min: 1, max: 255 }), (at, mask) => {
        const damaged = file.slice();
        damaged[at] = (damaged[at] ?? 0) ^ mask;
        try {
          // Some bytes, such as the date, do not matter.
          expect(openLab(damaged).lab).toEqual(sample);
        } catch (error) {
          expect(error).toBeInstanceOf(LabError);
        }
      }),
      { numRuns: 3000 },
    );
    await fc.assert(
      fc.property(fc.uint8Array({ maxLength: 300 }), (noise) => {
        expect(() => openLab(noise)).toThrow(LabError);
        expect(() => openLab(Uint8Array.of(0x50, 0x4b, ...noise))).toThrow(LabError);
      }),
    );
  });
});

test("the published format description is current and accepts our sample", () => {
  const path = new URL("../schema/lab-1.schema.json", import.meta.url);
  const published = JSON.parse(readFileSync(path, "utf8"));
  expect(published, "run: npm run build:schema").toEqual(jsonSchema());
  const accepts = new Ajv2020().compile(published);
  expect(accepts(sample), JSON.stringify(accepts.errors)).toBe(true);
  expect(accepts({ ...sample, level: "expert" })).toBe(false);
});
