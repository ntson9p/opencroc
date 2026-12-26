import { FONT } from "@lab/bench";
import type { Registry } from "@lab/model";
import {
  boundsOf,
  CanvasPen,
  Motion,
  paint,
  prepare,
  type Style,
  type Theme,
  type View,
  type Words,
} from "@lab/render";

/** Small pictures have no room for letters. */
const NO_WORDS: Words = {
  title: () => "",
  text: () => "Aa",
  setting: () => "",
  reading: () => "",
  quantity: () => "",
  time: () => "00:00",
  width: () => 0,
};

const NOWHERE = { left: 0, top: 0, right: 0, bottom: 0 };
/** In millimetres of the bench. */
const SMALL = 36;
const MARGIN = 3;

/** Draws one part with the same artwork and colours as the bench. */
export function drawThumbnail(
  canvas: HTMLCanvasElement,
  type: string,
  style: Style,
  parts: Registry,
  theme: Theme,
): void {
  const context = canvas.getContext("2d");
  if (!context) return;
  // Letters of a usual size would be tiny, so a text gets a narrow box.
  const props = type === "common.text" ? { width: 10 } : {};
  const part = { id: "picture1", type, at: [0, 0] as const, props };
  const drawing = prepare(
    { id: "s", subject: "", settings: {}, connections: [], displays: [], parts: [part] },
    parts,
    { style, words: NO_WORDS },
  );
  const size = { width: canvas.width, height: canvas.height };
  const { left, top, right, bottom } = boundsOf(drawing) ?? NOWHERE;
  // Small parts are drawn at the same scale, and large ones just fit.
  const scale = size.width / (Math.max(right - left, bottom - top, SMALL) + 2 * MARGIN);
  const view: View = {
    x: (left + right - size.width / scale) / 2,
    y: (top + bottom - size.height / scale) / 2,
    scale,
  };
  const pen = new CanvasPen(context, FONT);
  pen.begin(view, size, 1, theme);
  const none = new Float64Array(drawing.quantities.length);
  paint(
    pen,
    drawing,
    { values: none, readings: none, alternating: none, time: 0 },
    {
      theme,
      words: NO_WORDS,
      motion: new Motion(),
      current: "none",
      still: true,
      voltages: false,
      selection: new Set(),
      focus: undefined,
      editable: false,
      pixel: 1 / view.scale,
      image: () => undefined,
      trace: () => ({ lines: [], captions: [] }),
      marks: {},
    },
  );
}
