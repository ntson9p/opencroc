import type { Point } from "@lab/model";
import type { Box, Size } from "@lab/render";

/** Free space around messages, in CSS pixels. */
const SPACE = 8;
/** Below a part, its name comes first. */
const BELOW = 22;

const clamp = (value: number, least: number, most: number) =>
  Math.max(Math.min(value, most), least);

/**
 * Where messages about parts stand: above their part if there is room, else
 * below or beside it. No message covers another one. Those that find no place
 * near their part go to the nearest free place.
 */
export function placeCallouts(
  callouts: readonly { readonly part: Box; readonly size: Size }[],
  bench: Size,
): Point[] {
  const taken: Box[] = [];
  const isFree = ([x, y]: Point, { width, height }: Size) =>
    !taken.some(
      ({ left, right, top, bottom }) =>
        x < right + SPACE / 2 &&
        x + width > left - SPACE / 2 &&
        y < bottom + SPACE / 2 &&
        y + height > top - SPACE / 2,
    );
  return callouts.map(({ part, size }) => {
    const { width, height } = size;
    const inside = ([x, y]: Point): Point => [
      clamp(x, SPACE / 2, Math.max(bench.width - width - SPACE / 2, SPACE / 2)),
      clamp(y, SPACE / 2, Math.max(bench.height - height - SPACE / 2, SPACE / 2)),
    ];
    const x = (part.left + part.right - width) / 2;
    const y = (part.top + part.bottom - height) / 2;
    const above: Point = [x, part.top - height - SPACE];
    const below: Point = [x, part.bottom + BELOW];
    const near: Point[] = [
      ...(above[1] >= 0 ? [above, below] : [below, above]),
      [part.right + SPACE, y],
      [part.left - width - SPACE, y],
    ];
    // Next to the messages that are there already, the nearest place first.
    const far = taken
      .flatMap((box): Point[] => [
        [x, box.top - height - SPACE],
        [x, box.bottom + SPACE],
        [box.right + SPACE, y],
        [box.left - width - SPACE, y],
      ])
      .sort((a, b) => Math.hypot(a[0] - x, a[1] - y) - Math.hypot(b[0] - x, b[1] - y));
    const places = [...near, ...far].map(inside);
    const at = places.find((place) => isFree(place, size)) ?? inside(above);
    taken.push({ left: at[0], right: at[0] + width, top: at[1], bottom: at[1] + height });
    return at;
  });
}
