import type { EngineNotice } from "@lab/engine-client";
import type { Registry } from "@lab/model";
import type { TextKey, Translator } from "./translator.ts";
import type { SceneWords } from "./words.ts";

/** Notices stay for at least this long, in milliseconds, so that people can read them. */
const LEAST = 1000;

/** The most important one of a part comes first. */
const ORDER = [
  "circuit.broken",
  "circuit.shortCircuit",
  "circuit.overloaded",
  "circuit.noGround",
  "circuit.incomplete",
];
/** These only help people who wonder why nothing happens. While building they would disturb. */
const LATER = new Set(["circuit.noGround", "circuit.incomplete"]);

const rank = ({ code }: EngineNotice) => {
  const place = ORDER.indexOf(code);
  return place < 0 ? ORDER.length : place;
};

/** Keeps short-lived notices long enough, and one per part. */
export class NoticeBoard {
  readonly #seen = new Map<string, { notice: EngineNotice; at: number }>();
  /** Changes only if there is something else to show. */
  shown: readonly EngineNotice[] = [];

  clear(): void {
    this.#seen.clear();
    this.shown = [];
  }

  /** What the engine said last. */
  #last: readonly EngineNotice[] = [];

  /**
   * `started` tells whether the scene has been running. Returns whether `shown` has
   * changed. While the lab stands still nothing comes and goes, so news counts at once.
   */
  update(
    notices: readonly EngineNotice[],
    now: number,
    { started, running }: { readonly started: boolean; readonly running: boolean },
  ): boolean {
    if (!running && notices !== this.#last) this.#seen.clear();
    this.#last = notices;
    for (const notice of notices) {
      if (LATER.has(notice.code) && !started) continue;
      // An open switch is no mistake.
      if (notice.switched) continue;
      this.#seen.set(`${notice.code} ${notice.part}`, { notice, at: now });
    }
    for (const [key, { at }] of this.#seen) if (now - at >= LEAST) this.#seen.delete(key);
    const all = [...this.#seen.values()].map(({ notice }) => notice);
    // A broken part has opened the circuit. "Not closed" would only distract from that.
    const broken = all.some(({ code }) => code === "circuit.broken");
    const byPart = new Map<string, EngineNotice>();
    for (const notice of all) {
      if (broken && notice.code === "circuit.incomplete") continue;
      const other = byPart.get(notice.part);
      if (!other || rank(notice) < rank(other)) byPart.set(notice.part, notice);
    }
    // Only the first ones are shown on the bench.
    const next = [...byPart.values()].sort((a, b) => rank(a) - rank(b));
    const key = (list: readonly EngineNotice[]) =>
      list.map(({ code, part, limit = "" }) => `${part} ${code} ${limit}`).join();
    if (key(next) === key(this.shown)) return false;
    this.shown = next;
    return true;
  }
}

/** Explains in plain words what is wrong with a part, and what to do about it. */
export function noticeText(
  translator: Translator,
  words: SceneWords,
  parts: Registry,
  { code, part: id, limit }: EngineNotice,
): string {
  const part = words.part(id);
  const name = part ? words.name(part) : id;
  const prop = part && limit !== undefined ? parts.find(part.type)?.props[limit] : undefined;
  if (part && prop && limit !== undefined) {
    const params = { name, limit: translator.local(prop.name), value: words.setting(part, limit) };
    if (code === "circuit.broken") {
      return parts.find(part.type)?.type === "circuit.fuse"
        ? translator.text("notice.fuse", params)
        : translator.text("notice.broken", params);
    }
    if (code === "circuit.overloaded") return translator.text("notice.overloaded", params);
  }
  const texts: Readonly<Record<string, TextKey>> = {
    "circuit.shortCircuit": "notice.shortCircuit",
    "circuit.broken": "notice.brokenPlain",
    "circuit.overloaded": "notice.overloadedPlain",
    "circuit.incomplete": "notice.incomplete",
    "circuit.noGround": "notice.noGround",
  };
  return translator.text(texts[code] ?? "error.unexpected", { name });
}
