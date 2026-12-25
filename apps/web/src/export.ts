import {
  type Box,
  boundsOf,
  CanvasPen,
  DEFAULT_SCALE,
  type Look,
  type Picture,
  paint,
  SvgPen,
} from "@lab/render";
import type { Bench } from "./bench.ts";
import type { Pictures } from "./pictures.ts";
import { readTheme } from "./theme.ts";
import { FONT } from "./words.ts";

/** Around everything, in millimetres. */
const MARGIN = 8;
/** Browsers refuse larger canvases, in pixels. */
const MOST_PIXELS = 8000;

/** The colours for paper, whatever the screen shows at the moment. */
function paperTheme() {
  const sample = document.createElement("div");
  sample.className = "on-paper";
  document.body.append(sample);
  const theme = readTheme(sample);
  sample.remove();
  return theme;
}

function prepared(bench: Bench): { box: Box; look: Look } {
  const box = boundsOf(bench.drawing) ?? { left: -20, top: -20, right: 20, bottom: 20 };
  return {
    box: {
      left: box.left - MARGIN,
      top: box.top - MARGIN,
      right: box.right + MARGIN,
      bottom: box.bottom + MARGIN,
    },
    look: { ...bench.look(), theme: paperTheme(), pixel: 1 / DEFAULT_SCALE },
  };
}

/** The whole scene as it is at this moment, as a drawing without loss. */
export function toSvg(bench: Bench, pictures: Pictures, title: string): string {
  const { box, look } = prepared(bench);
  const pen = new SvgPen((text, size, bold) => bench.words.width(text, size, bold));
  // The file must not depend on anything outside.
  const image = (name: string): Picture | undefined => {
    const found = pictures.find(name);
    return found && { ...found, address: pictures.embedded(name) };
  };
  paint(pen, bench.drawing, bench.moment(bench.drawing), { ...look, image });
  return pen.finish(box, look.theme.paper, title);
}

/** The same as pixels, at twice the size of the bench at 100%. */
export async function toPng(bench: Bench): Promise<Blob> {
  const { box, look } = prepared(bench);
  const [width, height] = [box.right - box.left, box.bottom - box.top];
  const scale = Math.min(2 * DEFAULT_SCALE, MOST_PIXELS / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser cannot draw.");
  const size = { width: canvas.width, height: canvas.height };
  const pen = new CanvasPen(context, FONT);
  pen.begin({ x: box.left, y: box.top, scale }, size, 1, look.theme);
  paint(pen, bench.drawing, bench.moment(bench.drawing), look);
  // Behind everything, because `begin` clears the canvas.
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.globalCompositeOperation = "destination-over";
  context.fillStyle = look.theme.paper;
  context.fillRect(0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("no image"))));
  });
}

/** Prints the scene on a page of its own. */
export async function printScene(bench: Bench, pictures: Pictures, title: string): Promise<void> {
  const svg = toSvg(bench, pictures, title);
  const image = new Image();
  image.className = "print-only";
  image.alt = title;
  image.src = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  await image.decode();
  document.body.append(image);
  const finish = () => {
    image.remove();
    URL.revokeObjectURL(image.src);
  };
  addEventListener("afterprint", finish, { once: true });
  print();
}
