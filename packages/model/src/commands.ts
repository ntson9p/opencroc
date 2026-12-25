import { z } from "zod";
import { LabError, type LabErrorCode } from "./errors.ts";
import { endsOf } from "./parse.ts";
import { JUNCTION, splitEnd } from "./parts.ts";
import {
  COMMON,
  type PartDefinition,
  type PropDefinition,
  problemWith,
  type Registry,
} from "./registry.ts";
import {
  activitySchema,
  type Display,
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
  propNameSchema,
  rotationSchema,
  type Scene,
  seedSchema,
  subjectSchema,
  traySchema,
  typeSchema,
  type Value,
  valueSchema,
  valuesSchema,
} from "./schema.ts";
import { settingsOf } from "./settings.ts";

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
    text: localTextSchema.optional(),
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
    command: z.literal("setPart"),
    ...onPart,
    /** `null` removes it. */
    text: localTextSchema.nullable().optional(),
    locked: z.boolean().optional(),
  }),
  /**
   * Puts another part in the same place and keeps the wires: either a new one of
   * the given type, or `with` a part of the scene that has no wires.
   */
  z.strictObject({
    command: z.literal("replacePart"),
    ...onPart,
    type: typeSchema.optional(),
    /** For a new part. Chosen automatically if left out. */
    id: idSchema.optional(),
    with: idSchema.optional(),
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
  /** Replaces the whole display with this name. */
  z.strictObject({ command: z.literal("setDisplay"), ...inScene, display: displaySchema.strict() }),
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
    title: localTextSchema.nullable().optional(),
    /** Added to the existing settings. `null` returns to the usual value. */
    settings: z.record(propNameSchema, valueSchema.nullable()).optional(),
    locked: z.boolean().optional(),
    /** `null` shows the whole library again. */
    tray: traySchema.nullable().optional(),
    /** New place in the list of scenes; 0 is first. */
    position: z.int().min(0).optional(),
  }),
  z.strictObject({
    command: z.literal("setLab"),
    title: localTextSchema.optional(),
    level: levelSchema.optional(),
    seed: seedSchema.optional(),
    /** `null` removes it. */
    activity: activitySchema.nullable().optional(),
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
function nextId(type: string, taken: ReadonlySet<string>, numbers?: ReadonlySet<number>): string {
  const last = (type.split(".").at(-1) ?? "").slice(0, 40);
  const base = /^[A-Za-z]/.test(last) ? last : `part${last}_`;
  let number = 1;
  while (taken.has(`${base}${number}`) || numbers?.has(number)) number += 1;
  return `${base}${number}`;
}

/** The number in the name of a part, which people see as in "R12". */
export const numberOf = ({ id }: Pick<Part, "id">): number | undefined => {
  const digits = /\d+$/.exec(id)?.[0];
  return digits === undefined ? undefined : Number(digits);
};

/** Two parts with the same letters never get the same number, so that there is only one "R1". */
function numbersOf(scene: Scene, definition: PartDefinition, parts: Registry): Set<number> {
  const { symbol } = definition;
  if (symbol === undefined) return new Set();
  const same = scene.parts.filter(({ type }) => parts.find(type)?.symbol === symbol);
  return new Set(same.map(numberOf).filter((number) => number !== undefined));
}

function chooseId(
  wanted: string | undefined,
  base: string,
  taken: ReadonlySet<string>,
  numbers?: ReadonlySet<number>,
): string {
  if (wanted === undefined) return nextId(base, taken, numbers);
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

function checkEnd(
  scene: Scene,
  end: string,
  kind: "ports" | "quantities" | "props",
  parts: Registry,
) {
  const [id, name] = splitEnd(end);
  const table = kind === "quantities" && scene.displays.find((display) => display.id === id);
  if (table) {
    const known = table.columns?.map((column) => column.id) ?? [];
    if (known.includes(name)) return;
    fail("command.unknownPort", `"${end}" does not exist. "${id}" has: ${known.join(", ")}.`, {
      end,
      known: known.join(", "),
    });
  }
  const definition = parts.find(findPart(scene, id).type);
  if (definition && !Object.hasOwn(definition[kind], name)) {
    const known = Object.keys(definition[kind]).join(", ");
    fail("command.unknownPort", `"${end}" does not exist. "${id}" has: ${known}.`, { end, known });
  }
}

const isReference = (prop: PropDefinition | undefined): boolean =>
  prop?.kind === "quantity" || prop?.kind === "property";

function checkProp(
  scene: Scene,
  definition: PartDefinition,
  name: string,
  value: Value | null,
  parts: Registry,
): void {
  const prop = Object.hasOwn(definition.props, name) ? definition.props[name] : undefined;
  if (!prop) {
    const known = Object.keys(definition.props).join(", ");
    fail("command.unknownProp", `"${definition.type}" has no "${name}". It has: ${known}.`, {
      name,
      known,
    });
  }
  const problem = value === null ? undefined : problemWith(prop, value);
  if (problem) fail("command.badValue", `"${name}" must be ${problem}.`, { name, problem });
  if (isReference(prop) && typeof value === "string" && value !== "") {
    checkEnd(scene, value, prop.kind === "quantity" ? "quantities" : "props", parts);
  }
}

/** Whether a slider or button in the scene changes this property. */
export function isControlled(scene: Scene, property: string, parts: Registry): boolean {
  return scene.parts.some((part) => {
    const props = parts.find(part.type)?.props ?? {};
    return Object.entries(props).some(
      ([name, prop]) => prop.kind === "property" && part.props[name] === property,
    );
  });
}

/** Locks protect against accidents. Anyone can open them. */
function checkSceneLock(scene: Scene): void {
  if (scene.locked) fail("command.sceneLocked", `Scene "${scene.id}" is locked.`);
}

function checkLocks(scene: Scene, part: Part): void {
  checkSceneLock(scene);
  if (part.locked) fail("command.partLocked", `"${part.id}" is locked.`, { id: part.id });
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

/** All names in use. Parts and displays share them. */
const namesIn = (scene: Scene) =>
  new Set([...scene.parts, ...scene.displays].map((item) => item.id));

/** The name that the next part of this type gets. */
export function freeId(scene: Scene, type: string, parts: Registry): string {
  const definition = parts.find(type);
  return nextId(
    definition?.type ?? type,
    namesIn(scene),
    definition && numbersOf(scene, definition, parts),
  );
}

function definitionFor(scene: Scene, type: string, parts: Registry): PartDefinition {
  const definition = parts.find(type);
  if (!definition || ![scene.subject, COMMON].includes(definition.subject)) {
    fail("command.unknownType", `Scene "${scene.id}" cannot use parts of type "${type}".`, {
      type,
    });
  }
  return definition;
}

/**
 * Renames everything that leads to one part, or removes it where `rename` gives
 * nothing. A graph keeps its other lines, and disappears with its last one.
 */
function redirect(
  scene: Scene,
  id: string,
  rename: (name: string, kind: "ports" | "quantities" | "props") => string | undefined,
  parts: Registry,
): Scene {
  const next = (end: string, kind: "ports" | "quantities" | "props") =>
    end.startsWith(`${id}.`) ? rename(end.slice(id.length + 1), kind) : end;
  const shown = (display: Display): Display[] => {
    if (!endsOf(display).some((end) => end.startsWith(`${id}.`))) return [display];
    const { x, y, columns } = display;
    const across = x === undefined || x === "time" ? x : next(x, "quantities");
    if (x !== undefined && across === undefined) return [];
    // Two lines can become the same one.
    const lines = y && [...new Set(y.flatMap((end) => next(end, "quantities") ?? []))];
    if (lines?.length === 0) return [];
    // The numbers of a table stay, even if nothing measures them any more.
    const kept = columns?.map((column) => {
      if (column.from === undefined || column.from === "time") return column;
      const { from, ...rest } = column;
      const source = next(from, "quantities");
      return source === undefined ? rest : { ...rest, from: source };
    });
    return [
      {
        ...display,
        ...(across === undefined ? {} : { x: across }),
        ...(lines === undefined ? {} : { y: lines }),
        ...(kept === undefined ? {} : { columns: kept }),
      },
    ];
  };
  const withReferences = (part: Part): Part[] => {
    const definition = parts.find(part.type);
    let props = part.props;
    for (const [name, prop] of Object.entries(definition?.props ?? {})) {
      const value = props[name];
      if (!isReference(prop) || typeof value !== "string") continue;
      const target = next(value, prop.kind === "quantity" ? "quantities" : "props");
      if (target === undefined) return [];
      if (target !== value) props = { ...props, [name]: target };
    }
    return [props === part.props ? part : { ...part, props }];
  };
  return {
    ...scene,
    parts: scene.parts.flatMap(withReferences),
    connections: scene.connections.flatMap((ends) => {
      const [from, to] = [next(ends[0], "ports"), next(ends[1], "ports")];
      if (from === ends[0] && to === ends[1]) return [ends];
      return from === undefined || to === undefined ? [] : [[from, to] as const];
    }),
    displays: scene.displays.flatMap(shown),
  };
}

/**
 * For each connected point of the old part, the point of the new one: the one
 * with the same name or, between parts with two points, the one in the same
 * place. Gives nothing if a wire would be lost.
 */
export function partnersFor(
  scene: Scene,
  part: Part,
  definition: PartDefinition,
  parts: Registry,
): Map<string, string> | undefined {
  const [before, after] = [
    Object.keys(parts.find(part.type)?.ports ?? {}),
    Object.keys(definition.ports),
  ];
  const used = scene.connections.flat().filter((end) => end.startsWith(`${part.id}.`));
  const partners = new Map<string, string>();
  for (const name of new Set(used.map((end) => splitEnd(end)[1]))) {
    const same = after.includes(name) ? name : undefined;
    const inPlace =
      before.length === 2 && after.length === 2 ? after[before.indexOf(name)] : undefined;
    const partner = same ?? inPlace;
    if (partner === undefined) return undefined;
    partners.set(name, partner);
  }
  return partners;
}

/** The part that takes the place of another one. */
function looseFor(scene: Scene, old: Part, id: string): Part {
  const part = findPart(scene, id);
  checkLocks(scene, part);
  if (part === old || scene.connections.flat().some((end) => splitEnd(end)[0] === id)) {
    const detail = `"${id}" has wires, or is the part itself`;
    fail("command.invalid", `This command is not valid: ${detail}`, { detail });
  }
  return part;
}

function unknownDisplay(id: string): never {
  fail("command.unknownDisplay", `There is no display "${id}".`, { id });
}

function checkDisplay(scene: Scene, display: Display, parts: Registry): void {
  const { type, y, columns, rows = [] } = display;
  const invalid = (detail: string) =>
    fail("command.invalid", `This display is not valid: ${detail}`, { detail });
  if (type === "graph" ? !y : type === "table" ? !columns : true) {
    invalid('it must be a "graph" with "y" or a "table" with "columns"');
  }
  if (new Set(columns?.map(({ id }) => id)).size < (columns?.length ?? 0)) {
    invalid("two columns have the same name");
  }
  if (rows.some((row) => row.length !== columns?.length)) {
    invalid("each row needs one value for each column");
  }
  for (const end of endsOf(display)) checkEnd(scene, end, "quantities", parts);
}

function editScene(scene: Scene, command: SceneCommand, parts: Registry, created: string[]): Scene {
  switch (command.command) {
    case "addPart": {
      checkSceneLock(scene);
      checkRoom(scene.parts.length, LIMITS.parts);
      const { type, at, rotation, flipped, text, props = {} } = command;
      const definition = definitionFor(scene, type, parts);
      for (const [name, value] of Object.entries(props)) {
        checkProp(scene, definition, name, value, parts);
      }
      const numbers = numbersOf(scene, definition, parts);
      const id = chooseId(command.id, definition.type, namesIn(scene), numbers);
      created.push(id);
      const part: Part = {
        id,
        type: definition.type,
        at,
        ...(rotation === undefined ? {} : { rotation }),
        ...(flipped === undefined ? {} : { flipped }),
        ...(text === undefined ? {} : { text }),
        props,
      };
      return { ...scene, parts: [...scene.parts, part] };
    }
    case "removePart": {
      const gone = findPart(scene, command.part);
      checkLocks(scene, gone);
      const rest = { ...scene, parts: scene.parts.filter((part) => part !== gone) };
      return redirect(rest, gone.id, () => undefined, parts);
    }
    case "replacePart": {
      const old = findPart(scene, command.part);
      checkLocks(scene, old);
      const loose = command.with === undefined ? undefined : looseFor(scene, old, command.with);
      const type = loose?.type ?? command.type;
      if (type === undefined || (loose && (command.type ?? command.id) !== undefined)) {
        const detail = 'it needs either "type" or "with"';
        fail("command.invalid", `This command is not valid: ${detail}`, { detail });
      }
      const definition = definitionFor(scene, type, parts);
      const partners = partnersFor(scene, old, definition, parts);
      if (!partners)
        fail("command.doesNotFit", `"${type}" lacks a connection point that is in use.`);
      const others = {
        ...scene,
        parts: scene.parts.filter((part) => part !== old && part !== loose),
      };
      const id =
        loose?.id ??
        chooseId(
          command.id,
          definition.type,
          namesIn(others),
          numbersOf(others, definition, parts),
        );
      if (!loose) created.push(id);
      const {
        rotation: _,
        flipped: __,
        ...rest
      } = loose ?? { id, type: definition.type, props: {} };
      const { rotation, flipped } = old;
      const next: Part = {
        ...rest,
        at: old.at,
        ...(rotation === undefined ? {} : { rotation }),
        ...(flipped === undefined ? {} : { flipped }),
      };
      const swapped = {
        ...scene,
        parts: scene.parts.flatMap((part) => (part === old ? next : part === loose ? [] : part)),
      };
      const rename = (name: string, kind: "ports" | "quantities" | "props") => {
        if (kind === "ports") return `${id}.${partners.get(name)}`;
        return Object.hasOwn(definition[kind], name) ? `${id}.${name}` : undefined;
      };
      return redirect(swapped, old.id, rename, parts);
    }
    case "setPart": {
      const old = findPart(scene, command.part);
      checkSceneLock(scene);
      const { text, locked } = command;
      // Opening the lock and editing can happen in one command.
      if (text !== undefined && locked !== false) checkLocks(scene, old);
      const { text: oldText, locked: oldLock, props, ...rest } = old;
      const nextText = text === undefined ? oldText : text;
      return replacePart(scene, old, {
        ...rest,
        ...((locked ?? oldLock) ? { locked: true } : {}),
        ...(nextText ? { text: nextText } : {}),
        props,
      } as Part);
    }
    case "movePart": {
      const old = findPart(scene, command.part);
      checkLocks(scene, old);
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
      if (!isControlled(scene, `${old.id}.${name}`, parts)) checkLocks(scene, old);
      checkProp(scene, definition, name, value, parts);
      const { [name]: before, ...others } = old.props;
      if (before === (value ?? undefined)) return scene;
      const props = value === null ? others : { ...old.props, [name]: value };
      return replacePart(scene, old, { ...old, props });
    }
    case "connect": {
      const { from, to } = command;
      checkSceneLock(scene);
      if (from === to) fail("command.sameEnds", "A wire needs two different ends.");
      checkEnd(scene, from, "ports", parts);
      checkEnd(scene, to, "ports", parts);
      if (scene.connections.some((ends) => ends.includes(from) && ends.includes(to))) return scene;
      checkRoom(scene.connections.length, LIMITS.connections);
      return { ...scene, connections: [...scene.connections, [from, to]] };
    }
    case "disconnect": {
      const { from, to } = command;
      checkSceneLock(scene);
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
      const id = chooseId(wanted, rest.type, namesIn(scene));
      const display: Display = { id, ...rest };
      checkDisplay(scene, display, parts);
      created.push(id);
      return { ...scene, displays: [...scene.displays, display] };
    }
    case "setDisplay": {
      const { display } = command;
      const old = scene.displays.find(({ id }) => id === display.id);
      if (!old) unknownDisplay(display.id);
      checkDisplay(scene, display, parts);
      const displays = scene.displays.map((item) => (item === old ? display : item));
      // Graphs lose the lines of columns that no longer exist.
      const columns = new Set(display.columns?.map(({ id }) => id));
      const stays = (name: string) => (columns.has(name) ? `${display.id}.${name}` : undefined);
      return redirect({ ...scene, displays }, display.id, stays, parts);
    }
    case "removeDisplay": {
      const displays = scene.displays.filter((display) => display.id !== command.display);
      if (displays.length === scene.displays.length) unknownDisplay(command.display);
      return redirect({ ...scene, displays }, command.display, () => undefined, parts);
    }
  }
}

function findScene(lab: Lab, id: string): Scene {
  return (
    lab.scenes.find((scene) => scene.id === id) ??
    fail("command.unknownScene", `There is no scene "${id}".`, { id })
  );
}

function changeScene(old: Scene, command: Of<"setScene">, parts: Registry): Scene {
  const { title, settings = {}, locked, tray } = command;
  const known = settingsOf(old.subject);
  const next: Record<string, Value> = { ...old.settings };
  for (const [name, value] of Object.entries(settings)) {
    const setting = Object.hasOwn(known, name) ? known[name] : undefined;
    if (!setting) {
      const names = Object.keys(known).join(", ");
      fail("command.unknownSetting", `There is no setting "${name}". There are: ${names}.`, {
        name,
      });
    }
    // How a scene is shown is never locked.
    if (!setting.view && locked !== false) checkSceneLock(old);
    const problem = value === null ? undefined : problemWith(setting.prop, value);
    if (problem) fail("command.badValue", `"${name}" must be ${problem}.`, { name, problem });
    if (value === null) delete next[name];
    else next[name] = value;
  }
  if ((title !== undefined || tray !== undefined) && locked !== false) checkSceneLock(old);
  for (const type of tray ?? []) definitionFor(old, type, parts);

  const edited: Record<string, unknown> = {
    ...old,
    ...(sameFields(old.settings, next) ? {} : { settings: next }),
  };
  const set = (name: string, value: unknown) => {
    if (value === undefined) return;
    if (value === null || value === false) delete edited[name];
    else edited[name] = value;
  };
  set("title", title);
  set("locked", locked);
  set("tray", tray);
  return sameFields(old, edited) ? old : (edited as Scene);
}

/** Corners that have just lost their last wire disappear. */
function tidy(before: Lab, after: Lab): Lab {
  const scenes = after.scenes.map((scene) => {
    const old = before.scenes.find(({ id }) => id === scene.id);
    if (!old || old.connections === scene.connections) return scene;
    const [had, has] = [old, scene].map(
      ({ connections }) => new Set(connections.flat().map((end) => splitEnd(end)[0])),
    );
    const stays = ({ id, type }: Part) => type !== JUNCTION || !had?.has(id) || has?.has(id);
    return scene.parts.every(stays) ? scene : { ...scene, parts: scene.parts.filter(stays) };
  });
  return scenes.every((scene, i) => scene === after.scenes[i]) ? after : { ...after, scenes };
}

function applyOne(lab: Lab, command: Command, parts: Registry, created: string[]): Lab {
  switch (command.command) {
    case "setLab": {
      const { title = lab.title, level = lab.level, seed = lab.seed, activity } = command;
      const next = { ...lab, title, level, seed };
      if (activity) return { ...next, activity };
      if (activity === null) delete next.activity;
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
      checkSceneLock(gone);
      if (lab.scenes.length === 1) fail("command.lastScene", "A lab needs at least one scene.");
      return { ...lab, scenes: lab.scenes.filter((scene) => scene !== gone) };
    }
    case "setScene": {
      const old = findScene(lab, command.scene);
      const edited = changeScene(old, command, parts);
      const from = lab.scenes.indexOf(old);
      const to = Math.min(command.position ?? from, lab.scenes.length - 1);
      if (from === to && edited === old) return lab;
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
  return { lab: tidy(lab, next), created };
}
