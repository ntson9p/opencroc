// Checks the chemistry data: complete, balanced, with a source for every value (docs/spec/08-chemistry.md).
import { readFileSync } from "node:fs";
import { checkChemistry } from "./chemistry/check.ts";
import { readChemistry } from "./chemistry/read.ts";

const raw = readChemistry();
const report = checkChemistry(raw);
const problems = [...report.problems];
const sources = Object.keys((raw.sources as { sources: object }).sources);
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
if (report.coverage) {
  // The coverage table of the specification, as shares. `tools/pairs.ts` shows single pairs.
  const pairs = report.coverage.pairs();
  const share = (result: string) => {
    const number = pairs.filter(({ meeting }) => meeting.result === result).length;
    return `${number} (${((100 * number) / pairs.length).toFixed(1)}%)`;
  };
  process.stdout.write(
    `Pairs of chemicals: ${pairs.length}. React: ${share("reacts")}. ` +
      `No visible change: ${share("nothing")}. No data: ${share("unknown")}\n`,
  );
}
for (const problem of problems) process.stdout.write(`- ${problem}\n`);
process.stdout.write(problems.length ? `${problems.length} problems\n` : "Chemistry data: ok\n");
process.exitCode = problems.length ? 1 : 0;
