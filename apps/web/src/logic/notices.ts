import type { EngineNotice } from "@lab/engine-client";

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

  /** `started` tells whether the scene has been running. Returns whether `shown` has changed. */
  update(notices: readonly EngineNotice[], now: number, started: boolean): boolean {
    for (const notice of notices) {
      if (LATER.has(notice.code) && !started) continue;
      this.#seen.set(`${notice.code} ${notice.part}`, { notice, at: now });
    }
    for (const [key, { at }] of this.#seen) if (now - at >= LEAST) this.#seen.delete(key);
    const byPart = new Map<string, EngineNotice>();
    for (const { notice } of this.#seen.values()) {
      const other = byPart.get(notice.part);
      if (!other || rank(notice) < rank(other)) byPart.set(notice.part, notice);
    }
    const next = [...byPart.values()];
    const key = (list: readonly EngineNotice[]) =>
      list.map(({ code, part, limit = "" }) => `${part} ${code} ${limit}`).join();
    if (key(next) === key(this.shown)) return false;
    this.shown = next;
    return true;
  }
}
