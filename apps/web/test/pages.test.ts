import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { LANGUAGES, type Language, Translator } from "@lab/bench";
import { describe, expect, test } from "vitest";
import { builtInto, crates, packages, standardLibrary, terms } from "../../../tools/licences.ts";
import { type Accuracy, accuracyFile, accuracyPage } from "../pages/accuracy.ts";
import { html } from "../pages/html.ts";
import { LICENCES_FILE, licencesPage } from "../pages/licences.ts";
import { accuracyPage as addressInApp, LICENCES_PAGE } from "../src/i18n.ts";

const root = new URL("../../../", import.meta.url);
const read = (path: string) => JSON.parse(readFileSync(new URL(path, root), "utf8"));
const recorded: Accuracy = read("tests/recorded/accuracy.json");
const names = readdirSync(new URL("tests/reference/circuits/", root))
  .filter((name) => name.endsWith(".json"))
  .map((name) => name.slice(0, -5))
  .sort();
const text = (source: string) =>
  source
    .replace(/<[^>]*>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
/** One row for each kind of check, one body for each circuit. */
const bodies = (page: string) =>
  [...page.matchAll(/<tbody>(.*?)<\/tbody>/gs)].map(([, body]) => text(body ?? "").trim());

test("text cannot become part of the page", () => {
  const piece = html`<p title="${'"<b>'}">${"<script>"} & ${[html`<i>${1}</i>`, "&"]}</p>`;
  expect(piece.source).toBe('<p title="&quot;&lt;b&gt;">&lt;script&gt; & <i>1</i>&amp;</p>');
});

test("results of every reference circuit are recorded", () => {
  expect(Object.keys(recorded.circuits).sort()).toEqual(names);
});

test("the texts of all reference circuits are translated, with the same numbers", () => {
  const numbers = (text: string) => (text.match(/\d+(?:[.,]\d+)?/g) ?? []).map(String);
  for (const language of LANGUAGES.filter((one) => one !== "en")) {
    const texts = read(`tests/reference/translations/circuits.${language}.json`);
    expect(Object.keys(texts)).toEqual(names);
    for (const name of names) {
      const { about } = read(`tests/reference/circuits/${name}.json`);
      const found = numbers(texts[name]).map((number) => number.replace(",", "."));
      // "nothing" and "ones" may become 0 and 1.
      const others = found.filter((number) => !["0", "1"].includes(number)).sort();
      const wanted = numbers(about).filter((number) => !["0", "1"].includes(number));
      expect(others, `${language} ${name}`).toEqual(wanted.sort());
    }
  }
});

describe.each(LANGUAGES)("accuracy page in %s", (language: Language) => {
  const page = accuracyPage(language);
  const translator = new Translator(language);

  test("is where the app looks for it", () => {
    expect(addressInApp(language)).toBe(`./${accuracyFile(language)}`);
    expect(page).toContain(`<html lang="${language}">`);
  });

  test("shows every reference circuit, the least accurate first", () => {
    const found = bodies(page);
    expect(found).toHaveLength(names.length);
    const shares = Object.values(recorded.circuits).map(({ steady, changing }) =>
      Math.max((steady?.error ?? 0) / 1e-3, (changing?.error ?? 0) / 5e-3),
    );
    const percent = new Intl.NumberFormat(language, {
      style: "percent",
      maximumSignificantDigits: 2,
    });
    const worst = Object.values(recorded.circuits)[shares.indexOf(Math.max(...shares))];
    const error = worst?.changing?.error ?? worst?.steady?.error ?? 0;
    expect(found[0]).toContain(percent.format(error));
  });

  test("shows how many values were compared", () => {
    const all = Object.values(recorded.circuits).flatMap((kinds) => Object.values(kinds));
    const sum = all.reduce((total, { values }) => total + values, 0);
    expect(text(page)).toContain(new Intl.NumberFormat(language).format(sum));
  });

  test("names every reading that is a trend only", () => {
    expect(recorded.grades.trendOnly.length).toBeGreaterThan(0);
    for (const reading of recorded.grades.trendOnly) {
      const [subject, part, quantity = ""] = reading.split(".");
      const { name, quantities } = read(`data/parts/${subject}.${part}.json`);
      const line = [...page.matchAll(/<li><b>(.*?)<\/li>/gs)]
        .map(([, one]) => text(one ?? ""))
        .find((one) => one.startsWith(translator.local(quantities[quantity].name)));
      expect(line, reading).toContain(translator.local(name));
    }
  });

  test("says that nobody has reviewed it", () => {
    expect(text(page)).toContain(translator.text("tests.limits.people"));
  });

  test("has nothing that was left empty", () => {
    expect(page).not.toMatch(/undefined|NaN|\[object|\{\w+\}|<(td|th|p|li|dd|dt)[^>]*>\s*<\/\1>/);
  });
});

test("an error that is too large is not hidden", () => {
  const worse = {
    ...recorded,
    circuits: { "ohms-law": { steady: { values: 10, error: 0.02 } } },
  };
  const page = accuracyPage("en", worse);
  expect(bodies(page)[0]).toMatch(/10 0\.1% 2%$/);
  expect(text(page)).toMatch(/0% within the allowed error|within the allowed error 0%/);
});

describe("licences", () => {
  test("everything that others have made is there, with its text", () => {
    const web = packages("apps/web");
    expect(web.map(({ name }) => name)).toEqual(expect.arrayContaining(["react", "zod"]));
    const engines = crates("lab-wasm");
    expect(engines.map(({ name }) => name)).toEqual(expect.arrayContaining(["libm", "serde_json"]));
    // It only paints the pictures of the other program.
    expect(engines.map(({ name }) => name)).not.toContain("resvg");
    expect(crates("lab-picture").map(({ name }) => name)).toContain("resvg");

    const page = licencesPage();
    for (const { name, version, licence, text } of [...web, ...engines, ...standardLibrary()]) {
      expect(licence, name).not.toBe("");
      expect(text.length, name).toBeGreaterThan(300);
      expect(page, name).toContain(`${name} ${version}`);
    }
    // Our own.
    expect(page).toContain("GNU AFFERO GENERAL PUBLIC LICENSE");
    for (const heading of page.match(/<h[12]>.*?<\/h[12]>/gs) ?? []) {
      expect(heading.match(/lang="\w+"/g)).toEqual(LANGUAGES.map((one) => `lang="${one}"`));
    }
    expect(LICENCES_PAGE).toBe(`./${LICENCES_FILE}`);
  });

  test("notices inside single files are there, whoever they come from", () => {
    const textOf = (name: string) => crates("lab-wasm").find((one) => one.name === name)?.text;
    // Code by others, with terms of its own, and with another author than the rest.
    expect(textOf("libm")).toMatch(/provided that this notice\s+is preserved/);
    expect(textOf("serde_json")).toContain("copyright Alexander Huszagh");
    // Only what the comments say, not the program.
    expect(textOf("libm")).not.toContain("pub fn");
  });

  test("what others have built into their own package is found", () => {
    const folder = mkdtempSync(`${tmpdir()}/licences-`);
    try {
      const file = `${folder}/a.js`;
      const from = "//#region ../../node_modules/.pnpm/";
      writeFileSync(
        file,
        `${from}fast-uri@3.1.9/node_modules/fast-uri/index.js\nlet a;\n` +
          `${from}ajv-formats@3.0.1_ajv@8.18.0/node_modules/ajv-formats/dist/index.js\nlet b;\n`,
      );
      const found = builtInto([file]);
      expect(found.map(({ name, version }) => `${name} ${version}`)).toEqual([
        "fast-uri 3.1.9",
        "ajv-formats 3.0.1",
      ]);
      expect(found[0]?.text).toContain("The Fastify team");
      // Nobody has looked for the licence of this one yet.
      writeFileSync(
        file,
        "// node_modules/.pnpm/@some+thing@1.2.3/node_modules/@some/thing/a.js\n",
      );
      expect(() => builtInto([file])).toThrow("@some/thing@1.2.3");
      writeFileSync(file, "// node_modules/unknown/a.js\n");
      expect(() => builtInto([file])).toThrow("unknown@");
    } finally {
      rmSync(folder, { recursive: true });
    }
    // Nothing in the packages of the app itself.
    const files = packages("apps/web").flatMap(({ name }) => {
      const at = new URL(`node_modules/${name}/`, root);
      return readdirSync(at, { recursive: true, encoding: "utf8" })
        .filter((path) => /\.[cm]?js$/.test(path))
        .map((path) => fileURLToPath(new URL(path, at)));
    });
    expect(files.length).toBeGreaterThan(20);
    expect(builtInto(files)).toEqual([]);
  });

  test("the same text appears once, for everything that has it", () => {
    const work = { version: "1", licence: "MIT", text: "Free  for\nall" };
    const same = { ...work, text: "Free for all" };
    const found = terms([
      { ...work, name: "b" },
      { ...same, name: "a" },
      { ...same, name: "c", licence: "ISC" },
      { ...work, name: "b" },
    ]);
    expect(found.map(({ names }) => names)).toEqual([["a 1", "b 1"], ["c 1"]]);
  });
});
