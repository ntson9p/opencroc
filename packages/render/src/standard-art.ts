import placeholder from "../art/bench.placeholder.svg?raw";
import { type Art, parseArt } from "./art.ts";

/** Artwork by part type. A test checks that every part has some. */
export const standardArt: ReadonlyMap<string, Art> = new Map([
  ["bench.placeholder", parseArt(placeholder)],
]);
