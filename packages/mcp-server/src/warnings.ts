import type { EngineNotice } from "@lab/engine-client";
import {
  JUNCTION,
  netsOf,
  type Part,
  portsOf,
  type Registry,
  type Scene,
  splitEnd,
} from "@lab/model";
import { shown } from "./values.ts";

/** More would hide what is important. */
const MOST_WARNINGS = 20;
const MOST_POINTS = 60;

/** The connection points in use, by net, without the corners of wires. */
export interface Wiring {
  readonly nets: ReadonlyMap<string, number>;
  /** The points of parts in each net. */
  readonly ends: readonly (readonly string[])[];
  /** What each point has a wire to, corners included. */
  readonly wires: ReadonlyMap<string, readonly string[]>;
}

export function wiringOf(scene: Scene): Wiring {
  const nets = netsOf(scene);
  const corners = new Set(scene.parts.filter(({ type }) => type === JUNCTION).map(({ id }) => id));
  const ends: string[][] = [];
  for (const [end, net] of nets) {
    ends[net] ??= [];
    if (!corners.has(splitEnd(end)[0])) ends[net].push(end);
  }
  const wires = new Map<string, string[]>();
  for (const [from, to] of scene.connections) {
    wires.set(from, [...(wires.get(from) ?? []), to]);
    wires.set(to, [...(wires.get(to) ?? []), from]);
  }
  return { nets, ends, wires };
}

/** The other points that wires join to this one. */
export const joinedTo = ({ nets, ends }: Wiring, end: string): string[] =>
  (ends[nets.get(end) ?? -1] ?? []).filter((other) => other !== end);

export interface Loose {
  readonly warnings: readonly string[];
  /** Points without a wire. */
  readonly unconnected: readonly string[];
  /** Parts that have such a point. */
  readonly parts: ReadonlySet<string>;
}

const list = (names: readonly string[]) =>
  names.length < 2 ? names.join() : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/** Points that lead nowhere, and parts that wires lead around. */
export function looseEnds(scene: Scene, parts: Registry): Loose {
  const wiring = wiringOf(scene);
  const warnings: string[] = [];
  const unconnected: string[] = [];
  const loose = new Set<string>();
  for (const part of scene.parts) {
    const definition = parts.find(part.type);
    if (!definition || part.type === JUNCTION) continue;
    const ports = portsOf(part, definition, scene).map((name) => `${part.id}.${name}`);
    const free = ports.filter((end) => joinedTo(wiring, end).length === 0);
    const [a = "", b = ""] = ports;
    // Of a supply, the engine says that it is short-circuited.
    const isBypassed =
      ports.length === 2 &&
      free.length === 0 &&
      wiring.nets.get(a) === wiring.nets.get(b) &&
      definition.group !== "supplies";
    if (isBypassed) {
      const which = wiring.wires.get(a)?.includes(b)
        ? `the wire between ${a} and ${b}`
        : "one of them";
      warnings.push(
        `Wires join both points of ${part.id}, so no current flows through it. Remove ${which} with disconnect.`,
      );
    }
    if (free.length === 0) continue;
    unconnected.push(...free);
    loose.add(part.id);
    if (free.length === ports.length) {
      const some = free.length > 4 ? `${free.slice(0, 3).join(", ")} and others` : list(free);
      warnings.push(`${part.id} is not connected. Connect ${some}.`);
    } else if (ports.length === 2) {
      warnings.push(`${free[0]} is not connected. Connect it to complete the circuit.`);
    }
  }
  return { warnings, unconnected, parts: loose };
}

/** What stops the current in a part that works like a switch, and how to change that. */
function openSwitch({ id, type, props }: Part): string | undefined {
  const set = (name: string, value: boolean) =>
    `(setProp with "part": "${id}", "name": "${name}", "value": ${value})`;
  switch (type) {
    case "circuit.switch":
    case "circuit.switchDpst":
      return props.closed === true ? undefined : `${id} is open. Close it ${set("closed", true)}.`;
    case "circuit.circuitBreaker":
      return props.closed === false ? `${id} is open. Close it ${set("closed", true)}.` : undefined;
    case "circuit.pushToMake":
      return props.pressed === true
        ? undefined
        : `${id} is open. Press it ${set("pressed", true)}.`;
    case "circuit.pushToBreak":
      return props.pressed === true
        ? `${id} is open while it is pressed. Release it ${set("pressed", false)}.`
        : undefined;
    default:
      return undefined;
  }
}

/** All parts that wires join to this one, directly or through other parts. */
function circuitOf(scene: Scene, id: string): Part[] {
  const { nets, ends } = wiringOf(scene);
  const netsAt = new Map<string, Set<number>>();
  for (const [end, net] of nets) {
    const [part] = splitEnd(end);
    netsAt.set(part, (netsAt.get(part) ?? new Set()).add(net));
  }
  const found = new Set([id]);
  for (const part of found) {
    for (const net of netsAt.get(part) ?? []) {
      for (const end of ends[net] ?? []) found.add(splitEnd(end)[0]);
    }
  }
  return scene.parts.filter((part) => found.has(part.id));
}

/** "maxCurrent (30 mA)" */
function limitOf(part: Part | undefined, limit: string | undefined, parts: Registry): string {
  const prop = part && limit !== undefined ? parts.find(part.type)?.props[limit] : undefined;
  if (!part || limit === undefined || prop?.kind !== "number") return "its limit";
  const value = part.props[limit];
  return `${limit} (${shown(typeof value === "number" ? value : prop.default, prop.unit)})`;
}

/** Why a part has broken, or will break, without the full stop. */
export function brokenBecause(
  { part: id, limit }: EngineNotice,
  scene: Scene,
  parts: Registry,
  soon = false,
): string {
  const part = scene.parts.find((one) => one.id === id);
  const [is, long] = soon ? ["is", ""] : ["was", " for too long"];
  if (part?.type === "circuit.fuse") {
    const verb = soon ? "will blow" : "blew";
    return `${id} ${verb}, because the current ${is} larger than ${limitOf(part, limit, parts)}`;
  }
  const verb = soon ? "will break" : "broke";
  if (limit === "maxOverload") {
    const rated = limitOf(part, "ratedPower", parts);
    return `${id} ${verb}, because its power ${is} more than ${limitOf(part, limit, parts)} times its ${rated}${long}`;
  }
  return `${id} ${verb}, because ${limitOf(part, limit, parts)} ${is} exceeded${long}`;
}

/** Explains what the engine has noticed, and what to do about it. */
export function noticeText(notice: EngineNotice, scene: Scene, parts: Registry): string {
  const { code, part: id, limit } = notice;
  const part = scene.parts.find((one) => one.id === id);
  switch (code) {
    case "circuit.broken":
      return `${brokenBecause(notice, scene, parts)}. No current flows through it now. Change the cause first. Then replace it (replacePart), or begin again (run_lab with "restart": true).`;
    case "circuit.overloaded":
      return `${id} is overloaded: ${limitOf(part, limit, parts)} is exceeded. A real part would break. Here it does not, because protectParts is on. Change the circuit so that it stays within the limit.`;
    case "circuit.shortCircuit":
      return `${id} is short-circuited: almost nothing limits its current. Put something that uses energy between its points, such as a resistor or a lamp.`;
    case "circuit.noGround":
      return `${id} works from 0 V, but nothing in its circuit says where 0 V is. Add a circuit.ground and connect it, usually to the minus of the supply.`;
    case "circuit.incomplete": {
      const reasons = circuitOf(scene, id)
        .map(openSwitch)
        .filter((reason) => reason !== undefined)
        .slice(0, 5);
      return [
        `The circuit of ${id} is not complete, so no current flows.`,
        ...(reasons.length > 0
          ? reasons
          : [
              "Look for a missing wire, or for a part that does not conduct in this direction or is broken.",
            ]),
      ].join(" ");
    }
    default:
      // From a newer engine. Its messages are written for agents too.
      return notice.message.replaceAll("'", "");
  }
}

export const keyOf = ({ code, part }: EngineNotice): string => `${code} ${part}`;

/** Everything about the circuit that probably does not work as intended. */
export function circuitWarnings(
  scene: Scene,
  parts: Registry,
  notices: readonly EngineNotice[],
): { warnings: string[]; unconnected: string[] } {
  const loose = looseEnds(scene, parts);
  const texts = notices
    // A supply with a free point has a warning already.
    .filter(({ code, part }) => !(code === "circuit.incomplete" && loose.parts.has(part)))
    .map((notice) => noticeText(notice, scene, parts));
  return {
    warnings: limited([...loose.warnings, ...texts]),
    unconnected: shortened(loose.unconnected),
  };
}

export function limited(warnings: readonly string[]): string[] {
  if (warnings.length <= MOST_WARNINGS) return [...warnings];
  const more = warnings.length - MOST_WARNINGS;
  return [
    ...warnings.slice(0, MOST_WARNINGS),
    `There are ${more} more warnings. Solve these first.`,
  ];
}

function shortened(points: readonly string[]): string[] {
  if (points.length <= MOST_POINTS) return [...points];
  return [...points.slice(0, MOST_POINTS), `and ${points.length - MOST_POINTS} more`];
}
