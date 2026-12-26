import {
  COMMON,
  JUNCTION,
  type Level,
  numberOf,
  type Part,
  type Registry,
  type Scene,
  splitEnd,
  type Value,
} from "@lab/model";
import type { Words } from "@lab/render";
import ports from "../../../data/ports.json" with { type: "json" };
import type { Measurement } from "./readings.ts";
import type { Translator } from "./translator.ts";
import { unitOf } from "./units.ts";
import { reachedFrom } from "./wires.ts";

/** Quantities that are 1 for yes and 0 for no. */
const YES_NO: ReadonlySet<string> = new Set([
  "broken",
  "closed",
  "attracted",
  "pulled",
  "tripped",
  "lit",
  "overRange",
]);

const OHMMETER = "circuit.ohmmeter";
/** An ohmmeter measures no more than this. */
const MOST_OHMS = 1e9;

export interface Accuracy {
  /** How accurate a quantity such as "lamp1.current" is, if this is known. */
  explain(quantity: string): { readonly grade: "checked" | "trendOnly" } | undefined;
}

export interface Measures {
  measure(quantity: string): Measurement | undefined;
}

/** Everything that is written on the bench and about it, in one language and at one level. */
export class SceneWords implements Words {
  readonly #translator: Translator;
  readonly #parts: Registry;
  readonly #level: Level;
  readonly #scene: Scene;
  readonly #accuracy: Accuracy;

  constructor(
    translator: Translator,
    parts: Registry,
    level: Level,
    scene: Scene,
    accuracy: Accuracy = { explain: () => undefined },
  ) {
    this.#translator = translator;
    this.#parts = parts;
    this.#level = level;
    this.#scene = scene;
    this.#accuracy = accuracy;
  }

  /** "R1", or a name that somebody chose. */
  title(part: Part): string {
    if (part.text && !this.#isText(part)) return this.#translator.local(part.text);
    const symbol = this.#parts.find(part.type)?.symbol;
    const number = numberOf(part);
    if (symbol === undefined || number === undefined) return this.name(part);
    return `${symbol}${number}`;
  }

  /** "Resistor R1" or "Filament lamp 1" */
  name(part: Part): string {
    if (part.text && !this.#isText(part)) return this.#translator.local(part.text);
    const definition = this.#parts.find(part.type);
    if (!definition) return part.type;
    const number = numberOf(part);
    const kind = this.#translator.local(definition.name);
    return number === undefined ? kind : `${kind} ${number}`;
  }

  /** The text of a note is not its name. */
  #isText(part: Part): boolean {
    return part.type === "common.text" || part.type === "common.image";
  }

  text(part: Part): string {
    return part.text ? this.#translator.local(part.text) : this.#translator.text("note.empty");
  }

  setting(part: Part, name: string): string {
    const prop = this.#parts.find(part.type)?.props[name];
    const value = part.props[name] ?? (prop?.default as Value | undefined);
    return this.value(value, prop);
  }

  /** The value of a property, in words. */
  value(
    value: Value | undefined,
    prop: { kind: string; unit?: string; choices?: Record<string, object> } | undefined,
  ): string {
    if (typeof value === "number") return this.#translator.exact(value, prop?.unit ?? "");
    if (typeof value === "boolean") return this.#translator.text(value ? "value.yes" : "value.no");
    const choice = value === undefined ? undefined : prop?.choices?.[value];
    return choice ? this.#translator.local(choice as Record<string, string>) : (value ?? "");
  }

  reading(value: number, unit: string, part: string, name: string): string {
    if (unit === "" && YES_NO.has(name)) {
      return this.#translator.text(value > 0.5 ? "value.yes" : "value.no");
    }
    const text = this.#translator.quantity(value, unit, this.#level);
    // Nothing joins the ends of an ohmmeter, or hardly anything.
    if (name === "resistance" && value >= MOST_OHMS && this.part(part)?.type === OHMMETER) {
      return `>\u00a0${text}`;
    }
    const trend = this.#accuracy.explain(`${part}.${name}`)?.grade === "trendOnly";
    return trend ? `≈${text}` : text;
  }

  /** "Lamp 1: current" */
  quantity(name: string): string {
    if (name === "time") return this.#translator.text("quantity.time");
    const [id, key] = splitEnd(name);
    const table = this.#scene.displays.find((display) => display.id === id);
    const column = table?.columns?.find((one) => one.id === key);
    if (column?.name) return this.#translator.local(column.name);
    if (column) return column.from ? this.quantity(column.from) : key;
    const part = this.part(id);
    const definition = part && this.#parts.find(part.type);
    const about = definition?.quantities[key] ?? definition?.props[key];
    if (!part || !about) return name;
    return this.#translator.text("quantity.of", {
      part: this.name(part),
      quantity: this.#translator.local(about.name),
    });
  }

  /** The unit in which something like "lamp1.current" is stored. */
  unit(name: string): string {
    return unitOf(this.#scene, this.#parts, name);
  }

  /** The heading of a column of numbers, such as "Lamp 1: current (A)". */
  heading(name: string, unit: string, isText = false): string {
    const text = isText ? name : name === "" ? "" : this.quantity(name);
    return unit === "" ? text : `${text} (${unit})`;
  }

  time(seconds: number): string {
    // 0.29 s is stored as a little less, but it must not be shown as 0.28 s.
    const hundredths = Math.floor(seconds * 100 + 1e-4);
    const whole = Math.floor(hundredths / 6000);
    const rest = this.#translator.fixed((hundredths % 6000) / 100, 2);
    return `${String(whole).padStart(2, "0")}:${rest.padStart(5, "0")}`;
  }

  width(text: string, size: number, bold: boolean): number {
    return measureText(text, bold) * size;
  }

  /** The name of a connection point, such as "+". */
  port(name: string): string {
    const text = (ports as Record<string, Record<string, string>>)[name];
    return text ? this.#translator.local(text) : name;
  }

  /** "Battery 1 +", or "wire" for a corner. */
  end(end: string): string {
    const [id, name] = splitEnd(end);
    const part = this.part(id);
    if (!part) return end;
    if (part.type === JUNCTION) return this.#translator.text("bench.corner");
    const definition = this.#parts.find(part.type);
    const only = Object.keys(definition?.ports ?? {}).length === 1;
    return only ? this.name(part) : `${this.name(part)} ${this.port(name)}`;
  }

  /** What a part is connected to, for people who cannot see the wires. */
  connections(part: Part): string {
    const names = Object.keys(this.#parts.find(part.type)?.ports ?? {});
    const reached = names
      .map((name) => ({ name, to: reachedFrom(this.#scene, `${part.id}.${name}`) }))
      .filter(({ to }) => to.length > 0)
      .map(({ name, to }) => ({ name, to: this.list(to.map((end) => this.end(end))) }));
    const [first, second] = reached;
    const name = this.name(part);
    if (names.length === 0) return name;
    if (!first) return this.#translator.text("describe.loose", { name });
    if (names.length === 2 && second) {
      return this.#translator.text("describe.between", { name, from: first.to, to: second.to });
    }
    const each = reached.map((one) =>
      this.#translator.text("describe.port", { port: this.port(one.name), to: one.to }),
    );
    return this.#translator.text("describe.ports", { name, list: this.list(each) });
  }

  /** The name of a part that is known only by its internal name. */
  readonly nameOf = (id: string): string => {
    const part = this.part(id);
    return part ? this.name(part) : id;
  };

  part(id: string): Part | undefined {
    return this.#scene.parts.find((one) => one.id === id);
  }

  /** What a note says, or how a part is set that can be operated, such as "Closed: yes". */
  state(part: Part): string {
    const definition = this.#parts.find(part.type);
    if (this.#isText(part)) {
      if (part.props.decoration === true)
        return this.#translator.local(definition?.props.decoration?.name ?? {});
      return part.text ? this.#translator.local(part.text) : "";
    }
    if (definition?.subject === COMMON) {
      const { quantity, target } = part.props;
      if (typeof target === "string" && target !== "") {
        const [id, name] = splitEnd(target);
        const controlled = this.part(id);
        const present = controlled ? this.setting(controlled, name) : "";
        return present === "" ? this.quantity(target) : `${this.quantity(target)} = ${present}`;
      }
      return typeof quantity === "string" && quantity !== "" ? this.quantity(quantity) : "";
    }
    const name = definition?.operate;
    const prop = name === undefined ? undefined : definition?.props[name];
    if (name === undefined || !prop || prop.kind === "number") return "";
    return `${this.#translator.local(prop.name)}: ${this.setting(part, name)}`;
  }

  /** All measured values of a part, such as "Current: 0.2 A", or what a display shows. */
  readingsOf(part: Part, source: Measures): string[] {
    const definition = this.#parts.find(part.type);
    const { quantity } = part.props;
    if (definition?.subject === COMMON && typeof quantity === "string") {
      const [id, name] = splitEnd(quantity);
      const measured = source.measure(quantity);
      return measured ? [this.#plain(measured, this.unit(quantity), id, name)] : [];
    }
    return Object.entries(definition?.quantities ?? {}).flatMap(([name, { name: label, unit }]) => {
      const measured = source.measure(`${part.id}.${name}`);
      if (!measured) return [];
      return `${this.#translator.local(label)}: ${this.#plain(measured, unit, part.id, name)}`;
    });
  }

  /** A reading without signs, because not every screen reader reads them out. */
  #plain({ value, alternating }: Measurement, unit: string, part: string, name: string): string {
    const text = this.reading(value, unit, part, name);
    const more = alternating ? ` (${this.#translator.text("reading.effective")})` : "";
    return `${text.replace("≈", `${this.#translator.text("reading.about")} `)}${more}`;
  }

  list(items: readonly string[]): string {
    return new Intl.ListFormat(this.#translator.language, { type: "conjunction" }).format(items);
  }
}

const widths = new Map<string, number>();
let context: CanvasRenderingContext2D | null | undefined;

/** Width of a text whose letters are 1 high. */
function measureText(text: string, bold: boolean): number {
  const key = `${bold ? "b" : "n"}${text}`;
  let width = widths.get(key);
  if (width === undefined) {
    context ??= document.createElement("canvas").getContext("2d");
    if (!context) return text.length / 2;
    context.font = `${bold ? "600 " : ""}100px ${FONT}`;
    width = context.measureText(text).width / 100;
    // Running numbers give many different texts.
    if (widths.size > 5000) widths.clear();
    widths.set(key, width);
  }
  return width;
}

/** The letters of the page, which `style.css` uses too. */
export const FONT = 'system-ui, "Segoe UI", Roboto, "Noto Sans", sans-serif';
