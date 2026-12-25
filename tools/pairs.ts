// Shows what the chemistry data say about pairs of chemicals.
// Usage: node tools/pairs.ts <chemical> [other chemical], or node tools/pairs.ts --gaps [number]

import { checkChemistry } from "./chemistry/check.ts";
import { readChemistry } from "./chemistry/read.ts";

const { coverage, problems } = checkChemistry(readChemistry());
const [first = "", second = ""] = process.argv.slice(2);
if (!coverage) throw new Error(`The data have problems:\n${problems.join("\n")}`);

const print = (line: string) => process.stdout.write(`${line}\n`);
const pairs = coverage.pairs();
if (first === "--gaps") {
  const gaps = new Map<string, number>();
  for (const { meeting } of pairs) {
    if (meeting.result === "unknown") gaps.set(meeting.by, (gaps.get(meeting.by) ?? 0) + 1);
  }
  const sorted = [...gaps].sort(([, one], [, other]) => other - one);
  for (const [gap, number] of sorted.slice(0, Number(second || 40))) print(`${number}\t${gap}`);
} else {
  for (const { a, b, meeting } of pairs) {
    const both = [a.id, b.id];
    if (!both.includes(first) || (second !== "" && !both.includes(second))) continue;
    const needs = meeting.needs ? `, needs ${meeting.needs.join(" and ")}` : "";
    print(`${a.id} + ${b.id}: ${meeting.result}${needs} (${meeting.by})`);
  }
}
