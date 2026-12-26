import type { Box, Drawing, Trace } from "@lab/render";
import { boundsOf } from "@lab/render";
import { autoScope } from "./scope.ts";
import type { Translator } from "./translator.ts";

/** Around everything, in millimetres. */
const MARGIN = 8;

/** What a picture of the whole scene covers. */
export function paperBox(drawing: Drawing): Box {
  const box = boundsOf(drawing) ?? { left: -20, top: -20, right: 20, bottom: 20 };
  return {
    left: box.left - MARGIN,
    top: box.top - MARGIN,
    right: box.right + MARGIN,
    bottom: box.bottom + MARGIN,
  };
}

const KINDS: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
};

/** The kind of an image in a lab, from the ending of its name. */
export const imageType = (name: string): string => KINDS[name.split(".").at(-1) ?? ""] ?? "";

/** An image as text, for files that must not depend on anything else. */
export function embedded(name: string, data: Uint8Array): string {
  let bytes = "";
  // In pieces, because functions cannot take a million arguments.
  for (let at = 0; at < data.length; at += 8192) {
    bytes += String.fromCharCode(...data.subarray(at, at + 8192));
  }
  return `data:${imageType(name)};base64,${btoa(bytes)}`;
}

/** The screen of an oscilloscope. `usual` is its width in seconds if nothing repeats. */
export function scopeTrace(
  times: readonly number[],
  channels: readonly (readonly number[])[],
  usual: number,
  translator: Translator,
): Trace {
  const screen = autoScope(times, channels, usual);
  if (!screen) return { lines: [], captions: [] };
  const [first = 1, second = first] = screen.scales;
  return {
    lines: screen.lines,
    captions: [
      `${translator.exact(first, "V")}, ${translator.exact(second, "V")}`,
      translator.exact(screen.time, "s"),
    ],
  };
}
