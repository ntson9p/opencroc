import {
  embedded,
  LANGUAGES,
  type Language,
  measurable,
  paperBox,
  SceneWords,
  scopeTrace,
  Translator,
} from "@lab/bench";
import colours from "@lab/bench/colours.css?raw";
import type { Drawing } from "@lab/mcp-server";
import { type Registry, settingOf } from "@lab/model";
import {
  COLOUR_NAMES,
  currentIn,
  DEFAULT_SCALE,
  type Look,
  Motion,
  paint,
  prepare,
  SvgPen,
  type Theme,
  type Trace,
} from "@lab/render";
import type { Painter } from "./painter.ts";

/** A pixel of the screen at 100%, twice as fine. */
const SCALE = 2 * DEFAULT_SCALE;
/** Seconds that an oscilloscope shows if nothing repeats. */
const SCREEN = 0.1;

/** Smaller currents are within the error of the calculation, in amperes. */
const NO_CURRENT = 1e-9;

/** The light colours of the app, which pictures always have. */
function paperTheme(): Theme {
  const [, rules = ""] = /\.on-paper \{([^}]*)\}/.exec(colours) ?? [];
  const values = new Map(
    [...rules.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name = "", value = ""]) => [
      name,
      value,
    ]),
  );
  const colour = (name: string): string => {
    const value = values.get(name);
    if (value === undefined) throw new Error(`The style sheet has no colour "${name}".`);
    return value;
  };
  return Object.fromEntries(COLOUR_NAMES.map((name) => [name, colour(name)])) as Theme;
}

/** Widths of texts come from the fonts of the painter, because there is no browser. */
class PrintedWords extends SceneWords {
  readonly #painter: Painter;

  constructor(painter: Painter, ...words: ConstructorParameters<typeof SceneWords>) {
    super(...words);
    this.#painter = painter;
  }

  override width(text: string, size: number, bold: boolean): number {
    return this.#painter.width(text, bold) * size;
  }
}

const languageOf = (wanted: string): Language => LANGUAGES.find((one) => one === wanted) ?? "en";

/** Draws labs like the app does when it exports a picture. */
export function createDrawing(parts: Registry, load: () => Promise<Painter>): Drawing {
  const theme = paperTheme();
  return async ({ lab, scene, title, assets, format, language, pixels, time, ...engine }) => {
    const painter = await load();
    const translator = new Translator(languageOf(language));
    const plan = measurable(scene, parts);
    const shown = await engine.measure(plan.averages, plan.combined);
    const places = new Map(plan.names.map((name, index) => [name, index]));

    const words = new PrintedWords(painter, translator, parts, lab.level, scene, {
      explain: (name) =>
        shown.trends[places.get(name) ?? -1] === 1 ? { grade: "trendOnly" } : undefined,
    });
    // School books combine rectangular resistors with shaped gates, as the app does.
    const style = settingOf(scene, "view", lab.level) === "picture" ? "picture" : "school";
    const drawing = prepare(scene, parts, { style, words });
    const inOrder = (values: ArrayLike<number>) =>
      Float64Array.from(drawing.quantities, (name) => values[places.get(name) ?? -1] ?? 0);
    const values = inOrder(shown.values);

    const traces = new Map<string, Trace>();
    for (const { id, art } of drawing.parts) {
      const screen = art?.screen;
      if (!screen) continue;
      const names = screen.quantities.map((name) => `${id}.${name}`);
      const { times, channels } = await engine.record(names);
      traces.set(id, scopeTrace(times, channels, SCREEN, translator));
    }

    // Arrows show currents, because dots only tell something while they move.
    const motion = new Motion();
    const largest = Math.max(0, ...drawing.wires.map((wire) => Math.abs(currentIn(wire, values))));
    motion.largest = largest > NO_CURRENT ? largest : 0;
    const current = settingOf(scene, "current");
    const look: Look = {
      theme,
      words,
      motion,
      current: current === "conventional" || current === "electrons" ? current : "none",
      still: true,
      voltages: settingOf(scene, "wireColours") === "voltage",
      selection: new Set(),
      focus: undefined,
      editable: false,
      pixel: 1 / DEFAULT_SCALE,
      image: (name) => {
        const data = assets.get(name);
        return data && { source: undefined as never, address: embedded(name, data) };
      },
      trace: (part) => traces.get(part) ?? { lines: [], captions: [] },
      marks: {},
    };
    const pen = new SvgPen((text, size, bold) => words.width(text, size, bold));
    const moment = {
      values,
      readings: inOrder(shown.readings),
      alternating: inOrder(shown.alternating),
      time,
    };
    paint(pen, drawing, moment, look);

    const box = paperBox(drawing);
    const svg = pen.finish(box, theme.paper, title);
    const [across, down] = [box.right - box.left, box.bottom - box.top];
    const scale = Math.min(SCALE, pixels / Math.max(across, down));
    const [width, height] = [Math.floor(across * scale), Math.floor(down * scale)];
    if (format === "svg") return { width, height, data: svg };
    const data = painter.draw(svg, width);
    // The first block of a PNG file tells the size.
    const about = new DataView(data.buffer, data.byteOffset);
    return { width: about.getUint32(16), height: about.getUint32(20), data };
  };
}
