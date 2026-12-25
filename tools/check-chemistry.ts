// Checks the chemistry data: complete, balanced, with a source for every value (docs/spec/08-chemistry.md).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { checkChemistry, FOLDERS, type Folder } from "./chemistry/check.ts";

const root = "data/chemistry";
const json = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));
const folders = Object.fromEntries(
  FOLDERS.map((folder) => {
    const path = `${root}/${folder}`;
    const files = existsSync(path) ? readdirSync(path).sort() : [];
    return [folder, new Map(files.map((file) => [file, json(`${path}/${file}`)]))];
  }),
) as unknown as Record<Folder, Map<string, unknown>>;

const report = checkChemistry({
  sources: json(`${root}/sources.json`),
  elements: json(`${root}/elements.json`),
  shelf: json(`${root}/shelf.json`),
  folders,
});
const problems = [...report.problems];
const sources = Object.keys((json(`${root}/sources.json`) as { sources: object }).sources);
const text = readFileSync("data/SOURCES.md", "utf8");
for (const id of sources) {
  if (!text.includes(`\`${id}\``)) problems.push(`data/SOURCES.md does not explain "${id}".`);
}

const long = process.argv.includes("--all");
const only = process.argv.slice(2).filter((word) => !word.startsWith("--"));
const print = (title: string, lines: readonly string[]) => {
  const shown =
    only.length > 0 ? lines.filter((line) => only.some((o) => line.includes(o))) : lines;
  process.stdout.write(`${title}: ${shown.length}\n`);
  if (long || only.length > 0) for (const line of shown) process.stdout.write(`  ${line}\n`);
};
const { a, all } = report.graded;
print("Not collected yet", report.waiting);
print("Without a usable source", report.missing);
print("Not confirmed (grade B)", report.unconfirmed);
process.stdout.write(`Confirmed by independent sources: ${a} of ${all} values\n`);
for (const problem of problems) process.stdout.write(`- ${problem}\n`);
process.stdout.write(problems.length ? `${problems.length} problems\n` : "Chemistry data: ok\n");
process.exitCode = problems.length ? 1 : 0;
