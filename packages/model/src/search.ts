import type { PartDefinition } from "./registry.ts";

/** Without accents and capitals: "Điện trở" and "dien tro" are the same. */
export function simplified(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** How well one text fits the search: 0 is best, and `undefined` not at all. */
function distance(text: string, wanted: string): number | undefined {
  const plain = simplified(text);
  if (plain === wanted) return 0;
  if (plain.startsWith(wanted)) return 1;
  if (` ${plain}`.includes(` ${wanted}`)) return 2;
  // Two letters occur inside too many words to be meant.
  return wanted.length > 2 && plain.includes(wanted) ? 3 : undefined;
}

/**
 * Finds parts by name, symbol and other usual words, best first. English always
 * works too, because many technical words are only known in English.
 */
export function findParts(
  parts: readonly PartDefinition[],
  text: string,
  language: string,
): PartDefinition[] {
  const wanted = simplified(text);
  if (wanted === "") return [...parts];
  const words = wanted.split(" ");
  const score = ({ name, symbol = "", words: others = {} }: PartDefinition) => {
    const names = [name[language] ?? "", symbol];
    const rest = [name.en ?? "", ...(others[language] ?? []), ...(others.en ?? [])];
    const whole = [
      ...names.map((one) => distance(one, wanted)),
      ...rest.map((one) => (distance(one, wanted) ?? Number.NaN) + 0.5),
    ].filter((one) => one !== undefined && !Number.isNaN(one)) as number[];
    if (whole.length > 0) return Math.min(...whole);
    // The words may be spread over the name and the other words.
    const all = [...names, ...rest];
    return words.every((word) => all.some((one) => distance(one, word) !== undefined))
      ? 9
      : undefined;
  };
  return parts
    .map((part) => ({ part, score: score(part) }))
    .filter((found): found is { part: PartDefinition; score: number } => found.score !== undefined)
    .sort((a, b) => a.score - b.score)
    .map(({ part }) => part);
}
