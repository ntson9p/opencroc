import { FONT, paperBox, readTheme } from "@lab/bench";
import {
  type Box,
  CanvasPen,
  DEFAULT_SCALE,
  type Look,
  type Picture,
  paint,
  SvgPen,
} from "@lab/render";
import type { Bench } from "./bench.ts";
import { encoded } from "./files.ts";
import type { Pictures } from "./pictures.ts";

/** Browsers refuse larger canvases: pixels along one side, and all pixels on iPhones and iPads. */
const LONGEST = 8000;
const MOST_PIXELS = 2 ** 24;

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
  return {
    box: paperBox(bench.drawing),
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
export function toPng(bench: Bench): Blob {
  const { box, look } = prepared(bench);
  const [width, height] = [box.right - box.left, box.bottom - box.top];
  const scale = Math.min(
    2 * DEFAULT_SCALE,
    LONGEST / Math.max(width, height),
    Math.sqrt(MOST_PIXELS / (width * height)),
  );
  const canvas = document.createElement("canvas");
  canvas.width = Math.floor(width * scale);
  canvas.height = Math.floor(height * scale);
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
  return encoded(canvas, "image/png");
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
