import { z } from "zod";
import { LabError, type LabErrorCode } from "./errors.ts";
import { type PartDefinition, problemWith, type Registry } from "./registry.ts";
import {
  describeIssue,
  displaySchema,
  endSchema,
  idSchema,
  type Lab,
  LIMITS,
  levelSchema,
  localTextSchema,
  type Part,
  pointSchema,
  rotationSchema,
  type Scene,
  seedSchema,
  subjectSchema,
  typeSchema,
  valueSchema,
  valuesSchema,
} from "./schema.ts";

const inScene = { scene: idSchema };
const onPart = { ...inScene, part: idSchema };
const newDisplaySchema = displaySchema.extend({ id: idSchema.optional() }).strict();

/** Every edit, whether it comes from the mouse, the keyboard or an AI agent. */
export const commandSchema = z.discriminatedUnion("command", [
  z.strictObject({
    command: z.literal("addPart"),
    ...inScene,
    /** Chosen automatically if left out. */
    id: idSchema.optional(),
    type: typeSchema,
    at: pointSchema,
    rotation: rotationSchema.optional(),
    flipped: z.boolean().optional(),
    props: valuesSchema.optional(),
  }),
  z.strictObject({ command: z.literal("removePart"), ...onPart }),
  z.strictObject({
    command: z.literal("movePart"),
    ...onPart,
    at: pointSchema.optional(),
    rotation: rotationSchema.optional(),
    flipped: z.boolean().optional(),
  }),
  z.strictObject({
    command: z.literal("setProp"),
    ...onPart,
    name: z.string(),
    /** `null` returns to the default. */
    value: valueSchema.nullable(),
  }),
  z.strictObject({ command: z.literal("connect"), ...inScene, from: endSchema, to: endSchema }),
  z.strictObject({ command: z.literal("disconnect"), ...inScene, from: endSchema, to: endSchema }),
  z.strictObject({ command: z.literal("addDisplay"), ...inScene, display: newDisplaySchema }),
  z.strictObject({ command: z.literal("removeDisplay"), ...inScene, display: idSchema }),
  z.strictObject({
    command: z.literal("addScene"),
    id: idSchema.optional(),
    subject: subjectSchema,
    title: localTextSchema.optional(),
  }),
  z.strictObject({ command: z.literal("removeScene"), ...inScene }),
  z.strictObject({
    command: z.literal("setScene"),
    ...inScene,
    title: localTextSchema.optional(),
    /** Added to the existing settings. */
    settings: valuesSchema.optional(),
    /** New place in the list of scenes; 0 is first. */
    position: z.int().min(0).optional(),
  }),
  z.strictObject({
    command: z.literal("setLab"),
    title: localTextSchema.optional(),
    level: levelSchema.optional(),
    seed: seedSchema.optional(),
  }),
]);

export type Command = Readonly<z.infer<typeof commandSchema>>;
type Of<Name extends Command["command"]> = Extract<Command, { command: Name }>;
type SceneCommand = Exclude<
  Command,
  Of<"addScene"> | Of<"removeScene"> | Of<"setScene"> | Of<"setLab">
>;

export interface Applied {
  readonly lab: Lab;
  /** Names of the parts, displays and scenes that were added, in order. */
  readonly created: readonly string[];
}

function fail(code: LabErrorCode, message: string, params?: Record<string, string>): never {
  throw new LabError(code, message, params);
}

/** "circuit.lamp" gives "lamp1", and "circuit.4017" gives "part4017_1". */
function nextId(type: string, taken: ReadonlySet<string>): string {
  const last = (type.split(".").at(-1) ?? "").slice(0, 40);
  const base = /^[A-Za-z]/.test(last) ? last : `part${last}_`;
  let number = 1;
  while (taken.has(`${base}${number}`)) number += 1;
  return `${base}${number}`;
}

function chooseId(wanted: string | undefined, base: string, taken: ReadonlySet<string>): string {
  if (wanted === undefined) return nextId(base, taken);
  if (taken.has(wanted)) {
    fail("command.duplicateId", `The name "${wanted}" is already used.`, { id: wanted });
  }
  return wanted;
}

function checkRoom(count: number, limit: number): void {
  if (count >= limit) {
    fail("command.limit", `Only ${limit} are allowed.`, { limit: String(limit) });
  }
}

function findPart(scene: Scene, id: string): Part {
  return (
    scene.parts.find((part) => part.id === id) ??
    fail("command.unknownPart", `There is no part "${id}" in scene "${scene.id}".`, { id })
  );
}

function checkEnd(scene: Scene, end: string, kind: "ports" | "quantities", parts: Registry) {
  const [id = "", name = ""] = end.split(".");
  const definition = parts.find(findPart(scene, id).type);
  if (definition && !Object.hasOwn(definition[kind], name)) {
    const known = Object.keys(definition[kind]).join(", ");
    fail("command.unknownPort", `"${end}" does not exist. "${id}" has: ${known}.`, { end, known });
  }
}

function checkProp(definition: PartDefinition, name: string, value: unknown): void {
  const prop = Object.hasOwn(definition.props, name) ? definition.props[name] : undefined;
  if (!prop) {
    const known = Object.keys(definition.props).join(", ");
    fail("command.unknownProp", `"${definition.type}" has no "${name}". It has: ${known}.`, {
      name,
      known,
    });
  }
  const problem = value === null ? undefined : problemWith(prop, value as never);
  if (problem) fail("command.badValue", `"${name}" must be ${problem}.`, { name, problem });
}

/** True if both hold the same fields with the same values. */
function sameFields(a: object, b: object): boolean {
  const [x, y] = [a, b] as Record<string, unknown>[];
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length && keys.every((key) => Object.is(x?.[key], y?.[key]))
  );
}

function replacePart(scene: Scene, old: Part, next: Part): Scene {
  if (sameFields(old, next)) return scene;
  return { ...scene, parts: scene.parts.map((part) => (part === old ? next : part)) };
}

function editScene(scene: Scene, command: SceneCommand, parts: Registry, created: string[]): Scene {
  const names = () => new Set([...scene.parts, ...scene.displays].map((item) => item.id));
  switch (command.command) {
    case "addPart": {
      checkRoom(scene.parts.length, LIMITS.parts);
      const { type, at, rotation, flipped, props = {} } = command;
      const definition = parts.find(type);
      if (!definition || definition.subject !== scene.subject) {
        fail("command.unknownType", `Scene "${scene.id}" cannot use parts of type "${type}".`, {
          type,
        });
      }
      for (const [name, value] of Object.entries(props)) checkProp(definition, name, value);
      const id = chooseId(command.id, definition.type, names());
      created.push(id);
      const part: Part = {
        id,
        type: definition.type,
        at,
        ...(rotation === undefined ? {} : { rotation }),
        ...(flipped === undefined ? {} : { flipped }),
        props,
      };
      return { ...scene, parts: [...scene.parts, part] };
    }
    case "removePart": {
      const gone = findPart(scene, command.part);
      const stays = (end: string) => !end.startsWith(`${gone.id}.`);
      return {
        ...scene,
        parts: scene.parts.filter((part) => part !== gone),
        connections: scene.connections.filter((ends) => ends.every(stays)),
        // A graph keeps its other lines, and disappears with its last one.
        displays: scene.displays
          .filter((display) => display.x === undefined || stays(display.x))
          .map((display) =>
            display.y.every(stays) ? display : { ...display, y: display.y.filter(stays) },
          )
          .filter((display) => display.y.length > 0),
      };
    }
    case "movePart": {
      const old = findPart(scene, command.part);
      const { at = old.at, rotation, flipped } = command;
      const moved = at[0] !== old.at[0] || at[1] !== old.at[1];
      return replacePart(scene, old, {
        ...old,
        at: moved ? at : old.at,
        ...(rotation === undefined ? {} : { rotation }),
        ...(flipped === undefined ? {} : { flipped }),
      });
    }
    case "setProp": {
      const old = findPart(scene, command.part);
      const { name, value } = command;
      const definition = parts.find(old.type);
      if (!definition) {
        fail("command.unknownType", `Parts of type "${old.type}" cannot be edited.`, {
          type: old.type,
        });
      }
      checkProp(definition, name, value);
      const { [name]: before, ...others } = old.props;
      if (before === (value ?? undefined)) return scene;
      const props = value === null ? others : { ...old.props, [name]: value };
      return replacePart(scene, old, { ...old, props });
    }
    case "connect": {
      const { from, to } = command;
      if (from === to) fail("command.sameEnds", "A wire needs two different ends.");
      checkEnd(scene, from, "ports", parts);
      checkEnd(scene, to, "ports", parts);
      if (scene.connections.some((ends) => ends.includes(from) && ends.includes(to))) return scene;
      checkRoom(scene.connections.length, LIMITS.connections);
      return { ...scene, connections: [...scene.connections, [from, to]] };
    }
    case "disconnect": {
      const { from, to } = command;
      const connections = scene.connections.filter(
        (ends) => !(from !== to && ends.includes(from) && ends.includes(to)),
      );
      if (connections.length === scene.connections.length) {
        fail("command.noConnection", `"${from}" and "${to}" are not connected.`, { from, to });
      }
      return { ...scene, connections };
    }
    case "addDisplay": {
      checkRoom(scene.displays.length, LIMITS.displays);
      const { id: wanted, ...rest } = command.display;
      const ends = rest.x === undefined || rest.x === "time" ? rest.y : [rest.x, ...rest.y];
      for (const end of ends) checkEnd(scene, end, "quantities", parts);
      const id = chooseId(wanted, rest.type, names());
      created.push(id);
      return { ...scene, displays: [...scene.displays, { id, ...rest }] };
    }
    case "removeDisplay": {
      const displays = scene.displays.filter((display) => display.id !== command.display);
      if (displays.length === scene.displays.length) {
        const id = command.display;
        fail("command.unknownDisplay", `There is no display "${id}".`, { id });
      }
      return { ...scene, displays };
    }
  }
}

function findScene(lab: Lab, id: string): Scene {
  return (
    lab.scenes.find((scene) => scene.id === id) ??
    fail("command.unknownScene", `There is no scene "${id}".`, { id })
  );
}

function applyOne(lab: Lab, command: Command, parts: Registry, created: string[]): Lab {
  switch (command.command) {
    case "setLab": {
      const { title = lab.title, level = lab.level, seed = lab.seed } = command;
      const next = { ...lab, title, level, seed };
      return sameFields(lab, next) ? lab : next;
    }
    case "addScene": {
      checkRoom(lab.scenes.length, LIMITS.scenes);
      const { subject, title } = command;
      const id = chooseId(command.id, "scene", new Set(lab.scenes.map((scene) => scene.id)));
      created.push(id);
      const scene: Scene = {
        id,
        ...(title === undefined ? {} : { title }),
        subject,
        settings: {},
        parts: [],
        connections: [],
        displays: [],
      };
      return { ...lab, scenes: [...lab.scenes, scene] };
    }
    case "removeScene": {
      const gone = findScene(lab, command.scene);
      if (lab.scenes.length === 1) fail("command.lastScene", "A lab needs at least one scene.");
      return { ...lab, scenes: lab.scenes.filter((scene) => scene !== gone) };
    }
    case "setScene": {
      const old = findScene(lab, command.scene);
      const { title, settings, position } = command;
      const edited: Scene = {
        ...old,
        ...(title === undefined ? {} : { title }),
        ...(settings === undefined ? {} : { settings: { ...old.settings, ...settings } }),
      };
      const from = lab.scenes.indexOf(old);
      const to = Math.min(position ?? from, lab.scenes.length - 1);
      if (from === to && title === undefined && settings === undefined) return lab;
      const scenes = lab.scenes.filter((scene) => scene !== old);
      scenes.splice(to, 0, edited);
      return { ...lab, scenes };
    }
    default: {
      const old = findScene(lab, command.scene);
      const next = editScene(old, command, parts, created);
      if (next === old) return lab;
      return { ...lab, scenes: lab.scenes.map((scene) => (scene === old ? next : scene)) };
    }
  }
}

/**
 * Applies all commands, or none: if one is refused, a `LabError` is thrown and
 * the lab stays as it was. If nothing changes, the same lab object is returned.
 */
export function applyCommands(lab: Lab, commands: readonly Command[], parts: Registry): Applied {
  const created: string[] = [];
  const next = commands.reduce((current, command) => {
    const result = commandSchema.safeParse(command);
    if (!result.success) {
      const detail = describeIssue(result.error);
      fail("command.invalid", `This command is not valid: ${detail}`, { detail });
    }
    return applyOne(current, command, parts, created);
  }, lab);
  return { lab: next, created };
}
