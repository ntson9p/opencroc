import { fromShown, type Point } from "@lab/model";
import { type Note, SLIDER_MARGIN } from "./notes.ts";
import { type Look, type Moment, readingText } from "./painter.ts";
import type { Frame, Pen } from "./pen.ts";
import { type DrawnPart, place } from "./scene.ts";

const rounded = (x: number, y: number, w: number, h: number, r: number) =>
  `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}Z`;

/** Draws texts, instruments, displays and controls. */
export function drawNote(
  pen: Pen,
  part: DrawnPart,
  note: Note,
  moment: Moment,
  { theme, words, image }: Look,
): void {
  const [w, h] = part.size;
  const [a, b, c, d] = part.turn;
  const frame: Frame = [a, b, c, d, part.at[0], part.at[1]];
  const at = (x: number, y: number): Point => place(part, [x, y]);
  const card = () =>
    pen.path(frame, rounded(-w / 2, -h / 2, w, h, 3), {
      fill: theme.paper,
      stroke: theme.soft,
      width: 0.6,
    });
  const title = (text: string, y: number) =>
    pen.text(text, at(0, y), { size: 4.2, colour: theme.soft, align: "middle", room: w - 4 });

  switch (note.kind) {
    case "text": {
      const { letters, lines, colour } = note;
      for (const [row, line] of lines.entries()) {
        const y = -h / 2 + (row + 0.5) * letters * 1.3;
        pen.text(line, at(-w / 2, y), { size: letters, colour: theme[colour] });
      }
      break;
    }
    case "image": {
      const picture = image(note.name);
      if (picture) pen.image(picture, frame, part.size);
      else {
        const box = `M${-w / 2} ${-h / 2}h${w}v${h}h${-w}Z`;
        pen.path(frame, `${box}M${-w / 2} ${-h / 2}l${w} ${h}M${w / 2} ${-h / 2}l${-w} ${h}`, {
          fill: theme.paper,
          stroke: theme.soft,
          width: 0.6,
        });
      }
      break;
    }
    case "arrow":
    case "line": {
      const { thickness, colour } = note;
      const head = note.kind === "arrow" ? Math.min(3.5 * thickness + 2, w) : 0;
      pen.path(frame, `M${-w / 2} 0H${w / 2 - head / 2}`, {
        stroke: theme[colour],
        width: thickness,
      });
      if (head > 0) {
        const outline = `M${w / 2} 0l${-head} ${-head / 2}v${head}Z`;
        pen.path(frame, outline, { fill: theme[colour] });
      }
      break;
    }
    case "rectangle":
    case "ellipse": {
      const { thickness, colour, filled } = note;
      const [rx, ry] = [w / 2, h / 2];
      const outline =
        note.kind === "rectangle"
          ? `M${-rx} ${-ry}h${w}v${h}h${-w}Z`
          : `M${-rx} 0a${rx} ${ry} 0 1 0 ${w} 0a${rx} ${ry} 0 1 0 ${-w} 0Z`;
      // Filled shapes let the grid and what lies below shine through.
      if (filled) pen.path(frame, outline, { fill: theme[colour], opacity: 0.18 });
      pen.path(frame, outline, { stroke: theme[colour], width: thickness });
      break;
    }
    case "ruler":
      drawRuler(pen, frame, at, w, h, theme.ink, theme.tan);
      break;
    case "protractor":
      drawProtractor(pen, frame, at, w, theme.ink, theme.glass);
      break;
    case "stopwatch":
      pen.path(frame, rounded(-w / 2, -h / 2, w, h, 5), {
        fill: theme.dark,
        stroke: theme.ink,
        width: 0.8,
      });
      pen.path(frame, rounded(-w / 2 + 4, -7, w - 8, 14, 2), { fill: theme.paper });
      pen.text(words.time(moment.time), at(0, 0), {
        size: 8,
        colour: theme.ink,
        align: "middle",
        room: w - 10,
        small: words.time(moment.time),
      });
      break;
    case "number": {
      card();
      title(note.title, -h / 2 + 5);
      const shown = note.reading ? readingText(note.reading, moment, words) : "–";
      pen.text(shown, at(0, 3.5), {
        size: 7.5,
        colour: theme.ink,
        align: "middle",
        bold: true,
        room: w - 4,
        small: shown,
      });
      break;
    }
    case "bar": {
      card();
      title(note.title, -h / 2 + 5);
      const { min, max, reading } = note;
      const [top, bottom] = [-h / 2 + 11, h / 2 - 10];
      const height = (value: number) => {
        const share = (value - min) / (max - min || 1);
        return bottom - (bottom - top) * Math.min(Math.max(share, 0), 1);
      };
      const value = reading ? (moment.readings[reading.index] ?? 0) : 0;
      // The bar begins at zero if zero is on the scale.
      const zero = fromShown(0, reading?.unit ?? "");
      const [from, to] = [height(Math.min(Math.max(zero, min), max)), height(value)];
      pen.path(frame, `M-6 ${top}h12V${bottom}h-12Z`, {
        fill: theme.white,
        stroke: theme.soft,
        width: 0.5,
      });
      if (reading && from !== to) {
        pen.path(frame, `M-6 ${from}h12V${to}h-12Z`, { fill: theme.accent });
      }
      pen.path(frame, `M-6 ${from}h12`, { stroke: theme.ink, width: 0.8 });
      const shown = reading ? readingText(reading, moment, words) : "–";
      pen.text(shown, at(0, h / 2 - 5), {
        size: 5,
        colour: theme.ink,
        align: "middle",
        bold: true,
        room: w - 4,
        small: shown,
      });
      break;
    }
    case "slider": {
      card();
      const [left, right] = [-w / 2 + SLIDER_MARGIN, w / 2 - SLIDER_MARGIN];
      const knob = left + (right - left) * note.fraction;
      const heading = [note.title, note.value].filter(Boolean).join(" = ");
      pen.text(heading, at(0, -h / 2 + 5.5), {
        size: 4.6,
        colour: theme.ink,
        align: "middle",
        room: w - 4,
        small: note.value,
      });
      pen.path(frame, `M${left} 4H${right}`, { stroke: theme.soft, width: 1.2 });
      pen.path(frame, `M${left} 4H${knob}`, { stroke: theme.accent, width: 1.8 });
      pen.path(frame, `M${knob - 3} 4a3 3 0 1 0 6 0a3 3 0 1 0 -6 0Z`, {
        fill: theme.accent,
        stroke: theme.paper,
        width: 0.6,
      });
      break;
    }
    case "button": {
      const outline = rounded(-w / 2, -h / 2, w, h, 4);
      pen.path(frame, outline, {
        fill: note.pressed ? theme.accent : theme.paper,
        stroke: theme.accent,
        width: 1,
      });
      pen.text([note.title, note.value].filter(Boolean).join(" = "), at(0, 0), {
        size: 5.5,
        colour: note.pressed ? theme.paper : theme.accent,
        align: "middle",
        bold: true,
        room: w - 6,
        small: note.value || note.title,
      });
    }
  }
}

/** One centimetre is 10 mm on the bench. */
function drawRuler(
  pen: Pen,
  frame: Frame,
  at: (x: number, y: number) => Point,
  w: number,
  h: number,
  ink: string,
  body: string,
): void {
  pen.path(frame, `M${-w / 2} ${-h / 2}h${w}v${h}h${-w}Z`, { fill: body, stroke: ink, width: 0.5 });
  let marks = "";
  for (let mm = 0; mm <= w; mm += 1) {
    const length = mm % 10 === 0 ? 6 : mm % 5 === 0 ? 4.5 : 3;
    marks += `M${mm - w / 2} ${-h / 2}v${length}`;
  }
  pen.path(frame, marks, { stroke: ink, width: 0.25 });
  for (let mm = 0; mm <= w; mm += 10) {
    const align = mm === 0 ? "start" : mm + 5 > w ? "end" : "middle";
    const x = mm - w / 2 + (align === "start" ? 0.8 : align === "end" ? -0.8 : 0);
    pen.text(String(mm / 10), at(x, -h / 2 + 9), { size: 4, colour: ink, align });
  }
  pen.text("cm", at(w / 2 - 1.5, h / 2 - 3), { size: 4, colour: ink, align: "end" });
}

function drawProtractor(
  pen: Pen,
  frame: Frame,
  at: (x: number, y: number) => Point,
  w: number,
  ink: string,
  body: string,
): void {
  const r = w / 2;
  const base = r / 2;
  const on = (degrees: number, radius: number): [number, number] => {
    const angle = (degrees * Math.PI) / 180;
    return [Math.cos(angle) * radius, base - Math.sin(angle) * radius];
  };
  const outline = `M${-r} ${base}A${r} ${r} 0 0 1 ${r} ${base}Z`;
  pen.path(frame, outline, { fill: body, opacity: 0.75 });
  let marks = `${outline}M0 ${base}v-4M-3 ${base}h6`;
  for (let degrees = 0; degrees <= 180; degrees += 1) {
    const length = degrees % 10 === 0 ? 0.12 : degrees % 5 === 0 ? 0.09 : 0.05;
    const [[x1, y1], [x2, y2]] = [on(degrees, r), on(degrees, r * (1 - length))];
    marks += `M${x1.toFixed(3)} ${y1.toFixed(3)}L${x2.toFixed(3)} ${y2.toFixed(3)}`;
  }
  pen.path(frame, marks, { stroke: ink, width: 0.25 });
  for (let degrees = 10; degrees <= 170; degrees += 20) {
    const [x, y] = on(degrees, r * 0.8);
    pen.text(String(degrees), at(x, y), { size: r * 0.08, colour: ink, align: "middle" });
  }
}
