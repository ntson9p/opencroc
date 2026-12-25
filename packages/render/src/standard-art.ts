import { type Art, parseArt } from "./art.ts";

/** How circuit parts are drawn. */
export type Style =
  /** As pictures. */
  | "picture"
  /** Symbols of IEC 60617. */
  | "iec"
  /** The same, but logic gates and amplifiers have their well-known shapes, as in most school books. */
  | "school"
  /** Symbols that are usual in the USA. */
  | "ansi";

const files = import.meta.glob<string>("../art/*.svg", {
  query: "?raw",
  import: "default",
  eager: true,
});

/** By file name without its ending: "circuit.lamp", "circuit.lamp.picture", "circuit.and.ansi". */
const all = new Map(
  Object.entries(files).map(([path, text]) => {
    const name = path.replace(/^.*\/|\.svg$/g, "");
    try {
      return [name, parseArt(text)];
    } catch (error) {
      throw new Error(`${name}: ${error instanceof Error ? error.message : error}`);
    }
  }),
);

export const artNames: readonly string[] = [...all.keys()];

const SHAPED = new Set(["logic", "chips"]);

/** The artwork of a part. Parts without a picture or a second symbol show the usual symbol. */
export function artFor(type: string, group: string | undefined, style: Style): Art | undefined {
  const american = style === "ansi" || (style !== "iec" && SHAPED.has(group ?? ""));
  return (
    (style === "picture" ? all.get(`${type}.picture`) : undefined) ??
    (american ? all.get(`${type}.ansi`) : undefined) ??
    all.get(type)
  );
}
