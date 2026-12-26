import { EngineFailure } from "@lab/engine-client";
import {
  COMMON,
  JUNCTION,
  type Part,
  type PartDefinition,
  portsOf,
  problemWith,
  type Scene,
  settingsOf,
  splitEnd,
  type Value,
} from "@lab/model";
import { type Job, shownBy } from "./measuring.ts";
import { Reader } from "./readings.ts";
import { periodOf } from "./simulation.ts";
import { rounded, shown, shownValue } from "./values.ts";
import { joinedTo, type Wiring, wiringOf } from "./warnings.ts";

/** With more parts, measured values would make the text too long. */
const MOST_MEASURED = 60;
/** More lines than this do not help anybody. */
const MOST_LINES = 200;
/** These say most about a part. The others can be measured. */
const TOLD = ["voltage", "current"];
/** Yes/no quantities that are worth telling, and how to say it. */
const STATES: Readonly<Record<string, string>> = {
  broken: "broken",
  closed: "closed",
  attracted: "attracted",
  pulled: "pulled in",
  tripped: "tripped",
  lit: "lit",
  overRange: "over range",
  out: "output high",
};

/** The value of a property in words. Texts that nobody has checked are not repeated. */
function settingText(value: Value, definition: PartDefinition, name: string): string | undefined {
  const prop = Object.hasOwn(definition.props, name) ? definition.props[name] : undefined;
  if (!prop) return undefined;
  const isFree = prop.kind === "value" && typeof value === "string";
  if (problemWith(prop, value) !== undefined || (isFree && !/^[\w.-]{0,64}$/.test(value))) {
    return `${name}: not a possible value`;
  }
  return `${name} ${shownValue(value, prop.kind === "number" ? prop.unit : "") || '""'}`;
}

function settingsText(part: Part, definition: PartDefinition | undefined): string {
  if (!definition) return "unknown type";
  const labels = (definition.labels ?? []).filter((name) => Object.hasOwn(definition.props, name));
  const names = new Set([...labels, ...Object.keys(part.props)]);
  return [...names]
    .map((name) => {
      const value = part.props[name] ?? definition.props[name]?.default;
      return value === undefined ? undefined : settingText(value, definition, name);
    })
    .filter((text) => text !== undefined)
    .join(", ");
}

const few = (ends: readonly string[]) =>
  (ends.length > 12 ? [...ends.slice(0, 12), "others"] : ends).join(", ");

/** First what a point has a wire to, because only that can be removed. */
function wiresText(part: Part, definition: PartDefinition, scene: Scene, wiring: Wiring): string {
  return portsOf(part, definition, scene)
    .map((name) => {
      const end = `${part.id}.${name}`;
      const wires = wiring.wires.get(end) ?? [];
      const further = joinedTo(wiring, end).filter((other) => !wires.includes(other));
      const more = further.length > 0 ? ` (and through them ${few(further)})` : "";
      return `${name} → ${few(wires) || "nothing"}${more}`;
    })
    .join("; ");
}

/** Everything that is known about each part at this moment. */
async function measuredTexts(job: Job): Promise<Map<string, string>> {
  const { lab, scene, parts, simulation, work } = job;
  const told = scene.parts.flatMap(({ id, type }) =>
    Object.entries(parts.find(type)?.quantities ?? {})
      .filter(([name, { unit }]) => TOLD.includes(name) || (unit === "" && name in STATES))
      .map(([name, { unit }]) => ({ name: `${id}.${name}`, unit })),
  );
  const names = told.map(({ name }) => name);
  await simulation.use(lab, scene);
  const ahead = await simulation.meters(names, work, false);
  const reader = new Reader(lab, scene);
  const texts = new Map<string, string[]>();
  for (const [i, quantity] of told.entries()) {
    const [id, name] = splitEnd(quantity.name);
    const { value, shows } = shownBy(ahead, quantity, i);
    const list = texts.get(id) ?? [];
    texts.set(id, list);
    const word = STATES[name];
    if (word !== undefined && quantity.unit === "") {
      const isSo = (ahead.present[i] ?? 0) > 0.5;
      if (name === "closed") list.push(isSo ? "closed" : "open");
      else if (isSo) list.push(word);
      continue;
    }
    const tolerance = ahead.explanations[i]?.tolerance;
    const read = reader.read(quantity, value, simulation.time);
    const number = shown(rounded(read, quantity.unit, tolerance), quantity.unit);
    list.push(`${name} ${number}${shows === "effective" ? " (effective)" : ""}`);
  }
  return new Map([...texts].map(([id, list]) => [id, list.join(", ")]));
}

/**
 * One line for each part, for somebody who does not see the picture. Without a
 * simulation, there are no measured values.
 */
export async function describeScene(
  about: Job | Pick<Job, "lab" | "scene" | "parts">,
): Promise<string> {
  const { lab, scene, parts } = about;
  const job = "simulation" in about ? about : undefined;
  const wiring = wiringOf(scene);
  const shownParts = scene.parts.filter(({ type }) => type !== JUNCTION);
  let measured = new Map<string, string>();
  if (job && shownParts.length <= MOST_MEASURED && shownParts.length > 0) {
    try {
      measured = await measuredTexts(job);
    } catch (error) {
      // A warning says why. The description is useful all the same.
      if (!(error instanceof EngineFailure)) throw error;
    }
  }
  const lines = shownParts.slice(0, MOST_LINES).map((part) => {
    const definition = parts.find(part.type);
    const isNote = definition?.subject === COMMON;
    const pieces = [
      settingsText(part, definition),
      definition && !isNote ? wiresText(part, definition, scene, wiring) : "",
      measured.get(part.id) ?? "",
    ];
    return `${part.id} (${part.type}): ${pieces.filter(Boolean).join(" | ")}`.replace(/: $/, "");
  });
  if (shownParts.length > MOST_LINES) {
    lines.push(`… and ${shownParts.length - MOST_LINES} more parts. export_lab has them all.`);
  }
  for (const { id, type, x, y = [], columns = [] } of scene.displays) {
    const sources = [...y, ...columns.flatMap(({ from }) => from ?? [])];
    lines.push(`${id} (${type}): ${sources.join(", ")}${x === undefined ? "" : ` against ${x}`}`);
  }
  const known = settingsOf(scene.subject);
  const settings = Object.entries(scene.settings).flatMap(([name, value]) => {
    const prop = Object.hasOwn(known, name) ? known[name]?.prop : undefined;
    if (!prop || problemWith(prop, value) !== undefined || value === prop.default) return [];
    return `${name} ${shownValue(value, prop.kind === "number" ? prop.unit : "")}`;
  });
  const time = (job?.simulation.time ?? 0) / 1e9;
  const alternates = periodOf(scene, parts) !== undefined;
  const heading = [
    `Scene ${scene.id} (${scene.subject}, level ${lab.level}) at ${time} s`,
    settings.length > 0 ? `, settings: ${settings.join(", ")}` : "",
    measured.size > 0 && alternates ? ". Values are averages or effective values" : "",
    measured.size === 0 && shownParts.length > MOST_MEASURED
      ? ". So many parts that measured values are left out"
      : "",
  ].join("");
  return [`${heading}.`, ...(lines.length > 0 ? lines : ["It is empty."])].join("\n");
}
