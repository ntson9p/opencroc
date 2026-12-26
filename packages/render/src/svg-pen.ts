import type { Point } from "@lab/model";
import type { Layer } from "./art.ts";
import {
  type Frame,
  type Ink,
  type Letters,
  type Pen,
  type Picture,
  placesOf,
  type Row,
} from "./pen.ts";
import type { Box } from "./view.ts";

/** Characters that XML does not allow at all. One of them would spoil the whole file. */
const IMPOSSIBLE = /[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu;

const safe = (text: string) =>
  text.replace(IMPOSSIBLE, "\ufffd").replace(/[&<>"]/g, (letter) => `&#${letter.charCodeAt(0)};`);

const round = (value: number) => String(Math.round(value * 1000) / 1000 + 0);

/** Writes an SVG file. */
export class SvgPen implements Pen {
  readonly #lines: string[] = [];
  readonly #width: (text: string, size: number, bold: boolean) => number;

  /** `width` tells how wide a text is. */
  constructor(width: (text: string, size: number, bold: boolean) => number) {
    this.#width = width;
  }

  finish(box: Box, paper: string, title: string): string {
    const [width, height] = [box.right - box.left, box.bottom - box.top];
    const view = [box.left, box.top, width, height].map(round).join(" ");
    return [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${view}" width="${round(width)}mm" height="${round(height)}mm" stroke-linecap="round" stroke-linejoin="round" font-family="system-ui, 'Segoe UI', Roboto, 'Noto Sans', sans-serif">`,
      `<title>${safe(title)}</title>`,
      `<rect x="${round(box.left)}" y="${round(box.top)}" width="${round(width)}" height="${round(height)}" fill="${safe(paper)}"/>`,
      ...this.#lines,
      "</svg>",
      "",
    ].join("\n");
  }

  path(frame: Frame, outline: string, ink: Ink): void {
    this.#lines.push(`<path${place(frame)} d="${safe(outline)}"${style(ink)}/>`);
  }

  lines(lines: readonly (readonly Point[])[], ink: Ink): void {
    const outline = lines
      .map((points) => `M${points.map(([x, y]) => `${round(x)} ${round(y)}`).join("L")}`)
      .join("");
    if (outline) this.#lines.push(`<path d="${outline}"${style(ink)}/>`);
  }

  rows(rows: readonly Row[], radius: number, ink: Ink): void {
    this.discs(rows.flatMap(placesOf), radius, ink);
  }

  discs(places: readonly number[], radius: number, ink: Ink): void {
    let outline = "";
    for (let i = 0; i + 1 < places.length; i += 2) {
      const [x, y] = [places[i] ?? 0, places[i + 1] ?? 0];
      const [r, across] = [round(radius), round(2 * radius)];
      outline += `M${round(x - radius)} ${round(y)}a${r} ${r} 0 1 0 ${across} 0a${r} ${r} 0 1 0 -${across} 0Z`;
    }
    if (outline) this.#lines.push(`<path d="${outline}"${style(ink)}/>`);
  }

  text(text: string, [x, y]: Point, letters: Letters): void {
    const { size, colour, align = "start", bold = false, opacity = 1, room } = letters;
    const isWide = room !== undefined && this.#width(text, size, bold) > room;
    // 0.35 of the letter size puts the middle of small letters on the line.
    const attributes = [
      `x="${round(x)}" y="${round(y + size * 0.35)}" font-size="${round(size)}"`,
      `fill="${safe(colour)}" text-anchor="${align}"`,
      bold ? 'font-weight="600"' : "",
      opacity < 1 ? `opacity="${round(opacity)}"` : "",
      isWide ? `textLength="${round(room)}" lengthAdjust="spacingAndGlyphs"` : "",
      /^ | {2}| $/.test(text) ? 'xml:space="preserve"' : "",
    ];
    this.#lines.push(`<text ${attributes.filter(Boolean).join(" ")}>${safe(text)}</text>`);
  }

  image({ address }: Picture, frame: Frame, [width, height]: Point): void {
    this.#lines.push(
      `<image${place(frame)} x="${round(-width / 2)}" y="${round(-height / 2)}" width="${round(width)}" height="${round(height)}" preserveAspectRatio="none" href="${safe(address)}"/>`,
    );
  }

  layer(
    { shapes }: Layer,
    _size: Point,
    [a, b, c, d, x, y]: Frame,
    shift: Point,
    colours: (name: string) => string,
    _variant: string,
    opacity: number,
  ): void {
    const frame: Frame = [a, b, c, d, x + shift[0], y + shift[1]];
    for (const shape of shapes) {
      this.path(frame, shape.d, {
        fill: shape.fill && colours(shape.fill),
        stroke: shape.stroke && colours(shape.stroke),
        width: shape.width,
        opacity: shape.opacity * opacity,
      });
    }
  }
}

function place(frame: Frame): string {
  const isBench = frame.every((value, index) => value === (index === 0 || index === 3 ? 1 : 0));
  return isBench ? "" : ` transform="matrix(${frame.map((value) => round(value)).join(" ")})"`;
}

function style({ fill, stroke, width = 1, opacity = 1, dash }: Ink): string {
  return [
    ` fill="${fill ? safe(fill) : "none"}"`,
    stroke ? ` stroke="${safe(stroke)}" stroke-width="${round(width)}"` : "",
    opacity < 1 ? ` opacity="${round(opacity)}"` : "",
    dash ? ` stroke-dasharray="${dash.map(round).join(" ")}"` : "",
  ].join("");
}
