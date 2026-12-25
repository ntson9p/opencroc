import type { Point } from "@lab/model";

/** Which piece of the bench is visible. The bench is measured in millimetres. */
export interface View {
  /** Bench position shown in the top left corner of the canvas. */
  readonly x: number;
  readonly y: number;
  /** CSS pixels per millimetre. */
  readonly scale: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export const MIN_SCALE = 0.25;
export const MAX_SCALE = 16;
export const DEFAULT_SCALE = 2.5;

export const toBench = (view: View, [x, y]: Point): Point => [
  view.x + x / view.scale,
  view.y + y / view.scale,
];

export const toCanvas = (view: View, [x, y]: Point): Point => [
  (x - view.x) * view.scale,
  (y - view.y) * view.scale,
];

/** Moves the bench by a distance in CSS pixels. */
export const pan = (view: View, dx: number, dy: number): View => ({
  ...view,
  x: view.x - dx / view.scale,
  y: view.y - dy / view.scale,
});

/** Changes the scale while `anchor`, in CSS pixels, stays where it is. */
export function zoom(view: View, factor: number, anchor: Point): View {
  const scale = Math.min(Math.max(view.scale * factor, MIN_SCALE), MAX_SCALE);
  const [x, y] = toBench(view, anchor);
  return { x: x - anchor[0] / scale, y: y - anchor[1] / scale, scale };
}

/** Shows all of `box`, or the origin if there is nothing to show. */
export function fit(box: Box | undefined, size: Size, margin = 20): View {
  const { left, top, right, bottom } = box ?? { left: 0, top: 0, right: 0, bottom: 0 };
  const scale = Math.min(
    size.width / (right - left + 2 * margin),
    size.height / (bottom - top + 2 * margin),
    DEFAULT_SCALE,
  );
  const bounded = Math.max(scale, MIN_SCALE);
  return {
    x: (left + right - size.width / bounded) / 2,
    y: (top + bottom - size.height / bounded) / 2,
    scale: bounded,
  };
}
