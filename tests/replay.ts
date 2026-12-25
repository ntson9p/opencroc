import { readdirSync, readFileSync } from "node:fs";
import type { EngineScene, Value } from "../packages/model/src/index.ts";

/** One request to the engines, as in packages/engine-client/src/protocol.ts. */
export interface Request {
  readonly name: "open" | "apply" | "advance";
  readonly input: object;
}

/** A reference circuit as a list of requests. */
export interface Replay {
  readonly circuit: string;
  readonly requests: readonly Request[];
  /** Positions of the requests whose values are compared. */
  readonly compared: readonly number[];
  /** Hash of all compared values, recorded from the native build. */
  readonly recorded: string | undefined;
}

type Props = Record<string, Value>;
type Mutable<T> = { -readonly [Key in keyof T]: T[Key] };

interface ShortScene {
  readonly settings?: Props;
  readonly parts: readonly { id: string; type: string; props?: Props }[];
  readonly connections: EngineScene["connections"];
}

interface Reference {
  readonly scene: ShortScene;
  readonly edits?: { at: number; part: string; prop: string; value: Value }[];
  readonly checks: { quantity: string; times: number[] }[];
}

const root = new URL("../", import.meta.url);
const read = (path: string) => JSON.parse(readFileSync(new URL(path, root), "utf8"));
const jsonFiles = (folder: string) =>
  readdirSync(new URL(folder, root)).filter((name) => name.endsWith(".json"));

/** All reference circuits. `crates/circuit/src/tests/reference.rs` does the same in Rust. */
export function replays(): Replay[] {
  const { circuits } = read("tests/recorded/circuits.json");
  const files = jsonFiles("tests/reference/circuits/").sort();
  return files.map((file) => {
    const circuit = file.replace(/\.json$/, "");
    const reference = read(`tests/reference/circuits/${file}`) as Reference;
    return { circuit, ...requestsFor(reference), recorded: circuits[circuit] };
  });
}

/** Fills in the default values of a circuit, as the app does. */
export function sceneOf({ settings = {}, parts, connections }: ShortScene): EngineScene {
  const complete = parts.map(({ id, type, props }) => ({
    id,
    type,
    props: { ...defaultsOf(type), ...props },
  }));
  return { subject: "circuit", seed: 1, settings, parts: complete, connections };
}

function requestsFor({ scene, edits = [], checks }: Reference) {
  let current = sceneOf(scene);
  const selection = { quantities: [...new Set(checks.map(({ quantity }) => quantity))] };
  const times = [...new Set(checks.flatMap((check) => check.times))].sort((a, b) => a - b);

  const requests: Mutable<Request>[] = [{ name: "open", input: { scene: current, selection } }];
  const compared: number[] = [];
  let now = 0;
  const advanceTo = (time: number) => {
    requests.push({ name: "advance", input: { nanos: time - now, budget: 1e9 } });
    now = time;
  };
  let next = 0;
  for (const time of times) {
    for (let edit = edits[next]; edit && edit.at <= time; edit = edits[next]) {
      const { at, part, prop, value } = edit;
      advanceTo(at);
      const parts = current.parts.map((old) =>
        old.id === part ? { ...old, props: { ...old.props, [prop]: value } } : old,
      );
      current = { ...current, parts };
      requests.push({ name: "apply", input: { scene: current, selection } });
      next += 1;
    }
    advanceTo(time);
    compared.push(requests.length - 1);
  }
  return { requests, compared };
}

const known = new Map<string, Props>();

function defaultsOf(type: string): Props {
  let defaults = known.get(type);
  if (!defaults) {
    const { props } = read(`data/parts/${type}.json`) as {
      props: Record<string, { default: Value }>;
    };
    defaults = Object.fromEntries(
      Object.entries(props).map(([name, prop]) => [name, prop.default]),
    );
    known.set(type, defaults);
  }
  return defaults;
}

const MASK = (1n << 64n) - 1n;

/** FNV-1a over the bits of all values, like `BitHash` in `crates/num`. */
export function hashBits(values: Iterable<bigint>): string {
  let hash = 0xcbf29ce484222325n;
  for (const bits of values) {
    for (let shift = 0n; shift < 64n; shift += 8n) {
      hash = ((hash ^ ((bits >> shift) & 255n)) * 0x100000001b3n) & MASK;
    }
  }
  return hash.toString(16).padStart(16, "0");
}
