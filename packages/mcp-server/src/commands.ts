import {
  applyCommands,
  type Command,
  commandSchema,
  type Lab,
  LabError,
  type PropDefinition,
  type Registry,
  type Scene,
  settingsOf,
  type Value,
} from "@lab/model";
import { z } from "zod";
import { partCalled } from "./library.ts";
import { LIMITS } from "./limits.ts";
import { type Loose, placed } from "./placing.ts";
import { explain, fail, Problem } from "./problem.ts";
import { quantity } from "./values.ts";

type Fields = Record<string, unknown>;

/** Which fields each command has. */
const FIELDS = new Map(
  commandSchema.options.map(({ shape }) => {
    const { command, ...others } = shape as Record<string, z.ZodType>;
    const name = (command as z.ZodLiteral<string>).value;
    return [name, Object.entries(others)] as const;
  }),
);
export const COMMAND_NAMES = [...FIELDS.keys()] as [string, ...string[]];

const text = z.union([z.string(), z.record(z.string(), z.string())]);
const value = z.union([z.number(), z.boolean(), z.string()]);

/**
 * What an agent sees. All commands share one flat form, because agents make fewer
 * mistakes with it than with fifteen different ones.
 */
export const commandInput = z
  .looseObject({
    command: z
      .enum(COMMAND_NAMES)
      .describe(
        "addPart {type, id?, props?, at?, rotation?, flipped?, text?} · removePart {part} · movePart {part, at?, rotation?, flipped?} · setPart {part, text?, locked?} · replacePart {part, type, id?, props?}: a new part with a new name, in the same place, with the same wires, and with the same settings if the type is the same · setProp {part, name, value} · connect {from, to} · disconnect {from, to} · addDisplay / setDisplay {display} · removeDisplay {display: id} · addScene {subject, id?, title?} · removeScene {scene} · setScene {settings?, title?, locked?} · setLab {title?, level?}",
      ),
    scene: z.string().optional().describe("Default: the first scene"),
    type: z.string().optional().describe('Part type such as "circuit.lamp"'),
    id: z.string().optional().describe('Name for the new part, such as "r1". Default: chosen'),
    part: z.string().optional().describe("Name of an existing part"),
    props: z
      .record(z.string(), value)
      .optional()
      .describe('Settings, such as {"resistance": "4.7 kΩ", "maxPower": 0.25}'),
    name: z.string().optional().describe("Name of the setting"),
    value: value.nullable().optional().describe('Number in SI units, or a text such as "20 mA"'),
    from: z.string().optional().describe('Connection point such as "b1.plus"'),
    to: z.string().optional().describe('Connection point such as "r1.a"'),
    at: z
      .array(z.number())
      .optional()
      .describe("[x, y] in mm, y downwards. Leave it out: parts are then laid out by themselves"),
    text: text.nullable().optional().describe("A note, or a name for a part"),
  })
  .describe("One command. Fields that are not listed here belong to commands that are rarely used");

const isObject = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function withUnits(value: unknown, prop: PropDefinition | undefined, what: string): unknown {
  return prop?.kind === "number" && typeof value === "string"
    ? quantity(value, prop.unit, what)
    : value;
}

const allWithUnits = (
  values: unknown,
  propOf: (name: string) => PropDefinition | undefined,
): unknown =>
  isObject(values)
    ? Object.fromEntries(
        Object.entries(values).map(([name, value]) => [name, withUnits(value, propOf(name), name)]),
      )
    : values;

/** A plain text counts as English. */
const localized = (value: unknown): unknown => (typeof value === "string" ? { en: value } : value);

function localizeAll(fields: Fields, names: readonly string[]): Fields {
  const found = names.filter((name) => typeof fields[name] === "string");
  return found.length === 0
    ? fields
    : { ...fields, ...Object.fromEntries(found.map((name) => [name, localized(fields[name])])) };
}

const each = (list: unknown, change: (item: Fields) => Fields): unknown =>
  Array.isArray(list) ? list.map((item) => (isObject(item) ? change(item) : item)) : list;

/** Where a part goes until the layout gives it a place. */
const SOMEWHERE = [0, 0];

/** Turns what an agent has written into a command of the file format. */
function commandFrom(input: Fields, lab: Lab, parts: Registry): Command {
  const { command } = input;
  const fields = FIELDS.get(String(command));
  if (!fields) {
    return fail(
      `"${String(command).slice(0, 40)}" does not exist. Commands: ${COMMAND_NAMES.join(", ")}.`,
    );
  }
  const has = (name: string) => fields.some(([field]) => field === name);
  // An agent may write null for "nothing", also where the format wants the field to be missing.
  const given = Object.entries(input).filter(
    ([name, value]) =>
      value !== undefined &&
      (value !== null ||
        fields.some(([field, type]) => field === name && type.safeParse(null).success)),
  );
  let full: Fields = localizeAll(Object.fromEntries(given), ["text", "title"]);
  if (command !== "removeScene" && has("scene") && full.scene === undefined) {
    full = { ...full, scene: lab.scenes[0]?.id };
  }
  const scene = lab.scenes.find(({ id }) => id === full.scene);
  const definition = (id: unknown) => {
    const type = scene?.parts.find((part) => part.id === id)?.type;
    return type === undefined ? undefined : parts.find(type);
  };
  if (typeof full.type === "string" && has("type")) {
    full = { ...full, type: partCalled(full.type, parts).type };
  }
  switch (command) {
    case "addPart": {
      const props = parts.find(String(full.type))?.props ?? {};
      full = {
        at: SOMEWHERE,
        ...full,
        props: allWithUnits(full.props ?? {}, (name) => props[name]),
      };
      break;
    }
    case "setProp": {
      const prop = definition(full.part)?.props[String(full.name)];
      full = { ...full, value: withUnits(full.value, prop, String(full.name)) };
      break;
    }
    case "setScene": {
      const settings = settingsOf(scene?.subject ?? "");
      if (full.settings !== undefined) {
        full = { ...full, settings: allWithUnits(full.settings, (name) => settings[name]?.prop) };
      }
      break;
    }
    case "addDisplay":
    case "setDisplay":
      if (isObject(full.display)) {
        const display = localizeAll(full.display, ["title"]);
        const columns = each(display.columns, (column) => localizeAll(column, ["name"]));
        full = { ...full, display: columns === undefined ? display : { ...display, columns } };
      }
      break;
    case "setLab":
      if (isObject(full.activity)) {
        const { activity } = full;
        const steps = each(activity.steps, (one) =>
          localizeAll(one, ["text", "hint", "imageText"]),
        );
        full = { ...full, activity: { ...activity, steps } };
      }
      break;
    default:
  }
  const result = commandSchema.safeParse(full);
  if (result.success) return result.data;
  const [issue] = result.error.issues;
  const needed = fields.map(([name, type]) =>
    type.safeParse(undefined).success ? `${name}?` : name,
  );
  const unknown =
    issue?.code === "unrecognized_keys" ? issue.keys.map((key) => key.slice(0, 40)) : [];
  const where = issue?.path.map(String).join(".") ?? "";
  const problem =
    unknown.length > 0
      ? `it has no field ${unknown.map((key) => `"${key}"`).join(", ")}`
      : full[where] === undefined && where !== ""
        ? `"${where}" is missing`
        : `"${where}" is not possible: ${issue?.message}`;
  return fail(`${problem}. Its fields: ${needed.join(", ")} (? means optional).`);
}

/**
 * What an agent expects of a new part in the place of an old one: a new lamp is like the
 * old one, unless somebody says otherwise. The app has other ways to show and set this.
 */
function settingsFor(command: Command, given: unknown, before: Lab, id: string, parts: Registry) {
  if (command.command !== "replacePart" || command.with !== undefined) return [];
  const { scene, part, type } = command;
  const old = before.scenes.find((one) => one.id === scene)?.parts.find((one) => one.id === part);
  const isSame = old !== undefined && old.type === type;
  const props = { ...(isSame ? old.props : {}), ...(isObject(given) ? given : {}) };
  const settings: Fields[] = Object.entries(props).map(([name, value]) => {
    const prop = parts.find(String(type))?.props[name];
    return { command: "setProp", scene, part: id, name, value: withUnits(value, prop, name) };
  });
  if (isSame && old.text) settings.push({ command: "setPart", scene, part: id, text: old.text });
  return settings;
}

/** Descriptions name everything that is joined. Only wires can be removed. */
function wiresAt(end: string, { connections }: Pick<Scene, "connections">): string {
  const others = connections.flatMap(([a, b]) => (a === end ? [b] : b === end ? [a] : []));
  return `Wires of ${end}: ${others.join(", ") || "none"}.`;
}

/** Everything that goes wrong with a command. Some reasons are only clear with the lab. */
function reason(error: unknown, command: Command | undefined, lab: Lab): string {
  const isMissing = error instanceof LabError && error.code === "command.noConnection";
  if (!isMissing || command?.command !== "disconnect") return explain(error);
  const { from, to } = command;
  const scene = lab.scenes.find(({ id }) => id === command.scene) ?? { connections: [] };
  return `There is no wire between "${from}" and "${to}". ${wiresAt(from, scene)} ${wiresAt(to, scene)}`;
}

/** Parts without a place of their own, by scene. */
export type LooseParts = ReadonlyMap<string, Loose>;

export interface Edited {
  readonly lab: Lab;
  readonly created: readonly string[];
  readonly loose: LooseParts;
  /** The scenes that were changed and still exist. */
  readonly scenes: readonly string[];
}

/** Follows which parts somebody has given a place. */
class Places {
  readonly #scenes: Map<string, Map<string, { turned: boolean }>>;

  constructor(loose: LooseParts) {
    this.#scenes = new Map([...loose].map(([scene, parts]) => [scene, new Map(parts)]));
  }

  follow(command: Command, input: Fields, created: readonly string[]): void {
    if (command.command === "removeScene") this.#scenes.delete(command.scene);
    if (!("scene" in command)) return;
    const parts = this.#scenes.get(command.scene) ?? new Map<string, { turned: boolean }>();
    this.#scenes.set(command.scene, parts);
    const [id = ""] = created;
    const turned = (input.rotation ?? input.flipped ?? undefined) !== undefined;
    switch (command.command) {
      case "addPart":
        if (input.at === undefined || input.at === null) parts.set(id, { turned });
        break;
      case "movePart":
        if (command.at) parts.delete(command.part);
        else if (parts.has(command.part)) parts.set(command.part, { turned: true });
        break;
      case "replacePart": {
        const old = parts.get(command.part);
        const next = command.with ?? id;
        if (old && next) parts.set(next, old);
        parts.delete(command.part);
        break;
      }
      case "removePart":
        parts.delete(command.part);
        break;
      default:
    }
  }

  get all(): LooseParts {
    return this.#scenes;
  }
}

/** Carries out all commands, or none and says which one failed. */
export function edit(
  lab: Lab,
  inputs: readonly Fields[],
  parts: Registry,
  loose: LooseParts,
): Edited {
  let next = lab;
  const created: string[] = [];
  const places = new Places(loose);
  const touched = new Set<string>();
  for (const [index, input] of inputs.entries()) {
    let command: Command | undefined;
    try {
      const { props, ...others } = input;
      const isNew = input.command === "replacePart";
      command = commandFrom(isNew ? others : input, next, parts);
      const result = applyCommands(next, [command], parts);
      const [id = ""] = result.created;
      const settings = settingsFor(command, isNew ? props : undefined, next, id, parts);
      next = applyCommands(result.lab, settings as unknown as Command[], parts).lab;
      created.push(...result.created);
      places.follow(command, input, result.created);
      if ("scene" in command) touched.add(command.scene);
    } catch (error) {
      if (!(error instanceof Problem || error instanceof LabError)) throw error;
      const name = String(input.command).slice(0, 40);
      const more = inputs.length > 1 ? " Nothing has been changed." : "";
      const why = reason(error, command, next);
      throw new Problem(`Command ${index + 1} (${name}): ${why}${more}`);
    }
  }
  const scenes = next.scenes.map((scene) => {
    const free = places.all.get(scene.id);
    return free && touched.has(scene.id) ? placed(scene, free, parts) : scene;
  });
  return {
    lab: scenes.some((scene, i) => scene !== next.scenes[i]) ? { ...next, scenes } : next,
    created,
    loose: places.all,
    scenes: next.scenes.map(({ id }) => id).filter((id) => touched.has(id)),
  };
}

export const commandsInput = z
  .array(commandInput)
  .min(1)
  .max(LIMITS.commands)
  .describe("Carried out in this order. All of them count, or none");

/** The scene that a call means. */
export function sceneCalled(lab: Lab, id: string | undefined): Scene {
  const scene = id === undefined ? lab.scenes[0] : lab.scenes.find((one) => one.id === id);
  const known = lab.scenes.map((one) => one.id).join(", ");
  return scene ?? fail(`There is no scene "${id?.slice(0, 64)}". This lab has: ${known}.`);
}

/** The property that `sweep` changes, such as "r1.resistance". */
export function propertyCalled(
  scene: Scene,
  name: string,
  parts: Registry,
): { part: string; prop: string; definition: PropDefinition } {
  const [part = "", prop = ""] = name.split(".");
  const found = scene.parts.find(({ id }) => id === part);
  if (!found) {
    const ids = scene.parts.map(({ id }) => id).join(", ");
    return fail(
      `"${name.slice(0, 130)}" is not a setting. Write it as "part.setting". Parts: ${ids}.`,
    );
  }
  const props = parts.find(found.type)?.props ?? {};
  const definition = Object.hasOwn(props, prop) ? props[prop] : undefined;
  return definition
    ? { part, prop, definition }
    : fail(
        `${part} has no setting "${prop.slice(0, 64)}". It has: ${Object.keys(props).join(", ")}.`,
      );
}

/** A copy of the scene in which one property has another value. */
export function withValue(lab: Lab, scene: Scene, part: string, name: string, value: Value): Lab {
  const parts = scene.parts.map((one) =>
    one.id === part ? { ...one, props: { ...one.props, [name]: value } } : one,
  );
  const next = { ...scene, parts };
  return { ...lab, scenes: lab.scenes.map((one) => (one === scene ? next : one)) };
}
