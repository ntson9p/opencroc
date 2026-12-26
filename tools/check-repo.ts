// Checks rules of this project that no other tool knows. CONTRIBUTING.md explains them.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path/posix";
import {
  LAB_ERROR_CODES,
  type LocalText,
  type PropDefinition,
  settingsOf,
  standardParts,
} from "../packages/model/src/index.ts";

const problems: string[] = [];
const git = (...args: string[]) =>
  execFileSync("git", args, { encoding: "utf8" }).split("\n").filter(Boolean);
const read = (path: string) => readFileSync(path, "utf8");
const json = (path: string) => JSON.parse(read(path));
// Includes new files, and leaves out deleted ones.
const files = git("ls-files", "--cached", "--others", "--exclude-standard").filter(existsSync);

/** Apache folders may be reused by anyone, so they must not depend on AGPL folders. */
function checkLicences(): void {
  const apache =
    /^(crates|data|packages\/(model|engine-client|mcp-server)|tests\/(reference|files))\//;
  const ours = new Map(
    files
      .filter((file) => /^(packages|apps)\/[^/]+\/package\.json$/.test(file))
      .map((file) => [json(file).name as string, dirname(file)]),
  );
  /** Where a quoted text leads, if it is the address of something in this project. */
  const target = (from: string, text: string) => {
    if (/^\.\.?\//.test(text)) return join(dirname(from), text);
    const name = text.split("/").slice(0, 2).join("/");
    return ours.has(name) ? `${ours.get(name)}/` : undefined;
  };
  for (const path of files.filter((file) => apache.test(file))) {
    // Type settings are shared, but are not part of the result.
    if (!/\.(ts|tsx|js|rs|toml|json)$/.test(path) || path.endsWith("tsconfig.json")) continue;
    for (const [, text = ""] of read(path).matchAll(/["'`]([^"'`\n]+)["'`]/g)) {
      const used = target(path, text);
      if (used !== undefined && !apache.test(`${used}/`)) {
        problems.push(`${path} is Apache-2.0 and must not use "${text}".`);
      }
    }
  }
  for (const path of files.filter((file) => /^(packages|apps)\/[^/]+\/package\.json$/.test(file))) {
    const wanted = apache.test(path) ? "Apache-2.0" : "AGPL-3.0-only";
    if (json(path).license !== wanted) problems.push(`${path} must state the licence ${wanted}.`);
  }
}

/** Everything that we use must have a licence that fits ours. */
function checkDependencies(): void {
  const shipped =
    /^(MIT|Apache-2\.0|ISC|0BSD|BSD-[23]-Clause|Zlib|Unicode-3\.0|CC0-1\.0|Unlicense)$/;
  const tools = /^(MPL-2\.0|BlueOak-1\.0\.0|Python-2\.0|CC-BY-4\.0)$/;
  const accepted = (licence: string, dev: boolean) =>
    // "A OR B" lets us choose. "A AND B" needs both.
    licence
      .replace(/[()]/g, "")
      .split(/ OR |\//)
      .some((choice) =>
        choice
          .trim()
          .split(" AND ")
          .every((one) => shipped.test(one) || (dev && tools.test(one))),
      );
  for (const [path, entry] of Object.entries(json("package-lock.json").packages)) {
    const { license = "none", dev = false, link } = entry as Record<string, never>;
    const ours = link || !path.startsWith("node_modules/");
    if (!ours && !accepted(license, dev)) problems.push(`${path} has the licence "${license}".`);
  }
  const metadata = execFileSync("cargo", ["metadata", "--format-version", "1", "--locked"], {
    encoding: "utf8",
    maxBuffer: 2 ** 27,
  });
  for (const { name, license } of JSON.parse(metadata).packages) {
    if (!accepted(license ?? "none", false)) problems.push(`${name} has the licence "${license}".`);
  }
}

/** The name is temporary. It lives in one file, so that replacing it is easy. */
function checkName(): void {
  const { name } = json("brand.json");
  const allowed = /^(brand\.json|README\.md|CLAUDE\.md|CONTRIBUTING\.md|LICENSE\.md|docs\/)/;
  for (const path of files.filter((file) => !allowed.test(file))) {
    if (read(path).toLowerCase().includes(name.toLowerCase())) {
      problems.push(`${path} contains the codename. Use brand.json instead.`);
    }
  }
}

function checkTranslations(): void {
  const languages = Object.keys(json("i18n/languages.json"));
  const english: Record<string, string> = json("i18n/en.json");
  const gaps = (text: string) => [...text.matchAll(/\{\w+\}/g)].map(String).sort().join();

  for (const language of languages) {
    const texts: Record<string, string> = json(`i18n/${language}.json`);
    const keys = Object.keys(texts);
    if (keys.join() !== [...keys].sort().join()) problems.push(`i18n/${language}.json: sort it.`);
    for (const key of new Set([...keys, ...Object.keys(english)])) {
      const text = texts[key];
      if (!text?.trim()) problems.push(`i18n/${language}.json has no "${key}".`);
      else if (english[key] === undefined) problems.push(`"${key}" has no English text.`);
      else if (gaps(text) !== gaps(english[key])) {
        problems.push(`i18n/${language}.json: the {…} in "${key}" differ from English.`);
      }
    }
  }

  const source = files
    .filter((file) => /^(apps\/(web|mcp)|packages\/bench)\/.*\.tsx?$/.test(file))
    .map(read);
  const codes = [...LAB_ERROR_CODES, ...json("data/engine-errors.json"), "unexpected"];
  const errors = new Set(codes.map((code) => `error.${code}`));
  for (const key of errors) {
    if (english[key] === undefined) problems.push(`The error "${key}" has no text.`);
  }
  // Such as `level.${lab.level}` or "method.".
  const beginnings = source.flatMap((text) =>
    [...text.matchAll(/`([a-z][\w.]*\.)\$\{[^`]*`|"([a-z]+\.)"/gi)].map(
      ([, template, plain]) => template ?? plain ?? "",
    ),
  );
  for (const key of Object.keys(english)) {
    const used =
      errors.has(key) ||
      source.some((text) => text.includes(`"${key}"`)) ||
      beginnings.some((beginning) => key.startsWith(beginning));
    if (!used) {
      problems.push(`The text "${key}" is not used.`);
    }
  }

  const complete = (text: LocalText, where: string) => {
    for (const language of languages) {
      if (!text[language]?.trim()) problems.push(`${where} has no name in "${language}".`);
    }
  };
  const completeProp = (prop: PropDefinition, where: string) => {
    complete(prop.name, where);
    if (prop.kind !== "choice") return;
    for (const [choice, text] of Object.entries(prop.choices)) complete(text, `${where} ${choice}`);
  };
  const parts = standardParts.all;
  for (const { type, name, group, words, props, quantities } of parts) {
    complete(name, type);
    for (const language of languages) {
      // The search finds parts by these. An empty list would be a forgotten translation.
      if (group && !words?.[language]?.length)
        problems.push(`${type} has no words in "${language}".`);
    }
    for (const [key, prop] of Object.entries(props)) completeProp(prop, `${type} ${key}`);
    for (const [key, quantity] of Object.entries(quantities)) {
      complete(quantity.name, `${type} ${key}`);
    }
  }
  for (const [name, { prop }] of Object.entries(settingsOf("circuit"))) {
    completeProp(prop, `The setting ${name}`);
  }
  for (const [port, text] of Object.entries(json("data/ports.json"))) {
    complete(text as LocalText, `The connection point ${port}`);
  }
  const folder = files.filter((file) => file.startsWith("data/parts/"));
  if (folder.length !== parts.length) problems.push("A part in data/ is not registered.");
}

/** Requirements that are finished later in the same release, and where that is written. */
const LATER: Readonly<Record<string, string>> = {
  "WB-54": "needed for R1, not for M2 (docs/spec/13-delivery.md)",
};

/** Every requirement of the first release has a test that names it. */
function checkRequirements(): void {
  const wanted = ["03-workbench.md", "04-circuits.md"].flatMap((name) =>
    [...read(`docs/spec/${name}`).matchAll(/^\| ((?:WB|CIR)-\d+) \|(.*)$/gm)]
      .filter(([, , text = ""]) => !/\bR[2-9]\b/.test(text))
      .map(([, id = ""]) => id),
  );
  const titles = files
    .filter((file) => /\.(test|spec)\.ts$|^crates\/.*tests.*\.rs$/.test(file))
    .map(read)
    .join("\n");
  const named = new Set([...titles.matchAll(/\b(?:WB|CIR)-\d+\b/g)].map(String));
  for (const id of wanted) {
    if (!named.has(id) && !Object.hasOwn(LATER, id)) problems.push(`No test names ${id}.`);
  }
}

/**
 * A change to an engine must not also change the trusted values it is compared
 * with. Otherwise a mistake could be hidden by adjusting the answer. New
 * reference files may come together with the engine they test.
 */
function checkReferences(base: string): void {
  // Without this option, a moved file would only appear under its new name.
  const compare = ["diff", "--name-only", "--no-renames"];
  const changed = git(...compare, "--diff-filter=MD", `${base}...HEAD`);
  // The compiler and the libraries decide about results as much as our code.
  const engines = git(...compare, `${base}...HEAD`).filter((path) =>
    /^(crates\/|\.cargo\/|Cargo\.(toml|lock)$|rust-toolchain\.toml$)/.test(path),
  );
  const trusted = changed.filter((path) => path.startsWith("tests/reference/"));
  if (engines.length > 0 && trusted.length > 0) {
    problems.push(`Change engines and reference values separately: ${[...engines, ...trusted]}`);
  }
  for (const path of changed.filter((file) => file.startsWith("tests/files/"))) {
    problems.push(`${path} shows that old files stay readable. Add a new one instead.`);
  }
}

checkLicences();
checkDependencies();
checkName();
checkTranslations();
checkRequirements();
if (process.env.BASE) checkReferences(process.env.BASE);

for (const problem of problems) process.stdout.write(`- ${problem}\n`);
process.stdout.write(problems.length ? `${problems.length} problems\n` : "Repository rules: ok\n");
process.exitCode = problems.length ? 1 : 0;
