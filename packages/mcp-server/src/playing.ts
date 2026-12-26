import { EngineFailure, type EngineNotice } from "@lab/engine-client";
import { type Lab, LabError, type LabFile, type Scene } from "@lab/model";
import type { Recorded, Sum } from "./drawing.ts";
import type { Job } from "./measuring.ts";
import { explain, fail } from "./problem.ts";
import { Reader } from "./readings.ts";
import { recordFor, shownFor, unitIn } from "./showing.ts";
import type { Film } from "./simulation.ts";
import { rounded } from "./values.ts";

/** Frames per second. Less if there is a lot to send. Both give whole milliseconds. */
const RATE = 25;
const SLOW_RATE = 10;
const MANY = 500;
const SECOND = 1e9;
/** Milliseconds of calculation per piece. Then the view plays what there is. */
const PATIENCE = 1500;

/** More points than this cannot be seen on the small screen of an oscilloscope. */
const SCREEN_POINTS = 500;

/** One number if it stays the same, otherwise one for each frame. */
type Course = number | readonly number[];

/** What the live view shows next. All lists follow the quantities, and then the sums. */
export interface Piece {
  /** Simulated nanoseconds at the beginning. */
  readonly time: number;
  /** Nanoseconds of each frame. */
  readonly every: number;
  readonly frames: number;
  /** For everything that moves or shines. */
  readonly values: readonly Course[];
  /** For numbers that people read. A new one after every third frame. */
  readonly readings: readonly Course[];
  readonly alternating: readonly Course[];
  /** Places of quantities of which only the trend is right. Missing if it is as before. */
  readonly trends?: readonly number[];
  readonly notices: readonly EngineNotice[];
  /** What oscilloscopes see from the end of this piece on. */
  readonly recorded?: Recorded;
}

export interface PlayInput {
  readonly quantities: readonly string[];
  readonly sums: readonly Sum[];
  readonly recorded: readonly string[];
  /** 0 shows this moment. */
  readonly seconds: number;
}

function courses(rows: readonly ArrayLike<number>[], units: readonly string[]): Course[] {
  return units.map((unit, i) => {
    const all = rows.map((row) => rounded(row[i] ?? 0, unit));
    return all.every((one) => one === all[0]) ? (all[0] ?? 0) : all;
  });
}

/** At most so many moments, at equal distances. */
function thinned({ times, channels }: Recorded): Recorded {
  const [first = 0, last = 0] = [times[0], times.at(-1)];
  if (times.length <= SCREEN_POINTS) return tidy(times, channels);
  const step = (last - first) / (SCREEN_POINTS - 1);
  let at = 0;
  const places = Array.from({ length: SCREEN_POINTS }, (_, i) => {
    while ((times[at + 1] ?? Number.POSITIVE_INFINITY) <= first + i * step) at += 1;
    return at;
  });
  const chosen = (list: readonly number[]) => places.map((place) => list[place] ?? 0);
  return tidy(chosen(times), channels.map(chosen));
}

const tidy = (times: readonly number[], channels: readonly (readonly number[])[]): Recorded => ({
  // More digits, because a late moment and a short period need them.
  times: times.map((time) => Number(time.toPrecision(12))),
  channels: channels.map((values) => values.map((value) => rounded(value, "V"))),
});

/** Calculates what the live view plays next. */
export async function play(job: Job, input: PlayInput): Promise<Piece> {
  const piece = await piecePlayed(job, input);
  if (input.recorded.length === 0) return piece;
  return { ...piece, recorded: thinned(await recordFor(job, input.recorded)) };
}

async function piecePlayed(job: Job, { quantities, sums, seconds }: PlayInput): Promise<Piece> {
  const { lab, scene, parts, simulation, work } = job;
  const units = [
    ...quantities.map((name) => unitIn(name, scene, parts)),
    // Currents that divide.
    ...sums.map(() => "A"),
  ];
  const count = units.length;
  await simulation.use(lab, scene);
  const time = simulation.time;
  if (seconds === 0) {
    const { values, readings, alternating, trends } = await shownFor(job, quantities, sums);
    return {
      time,
      every: 0,
      frames: 1,
      values: courses([values], units),
      readings: courses([readings], units),
      alternating: courses([alternating], units),
      trends: [...trends.keys()].filter((i) => trends[i] === 1),
      notices: simulation.notices(),
    };
  }
  const rate = count > MANY ? SLOW_RATE : RATE;
  const every = Math.round(SECOND / rate);
  const start = work.now();
  const film = await simulation.play(
    { averages: quantities, combined: sums },
    every,
    Math.max(Math.round(seconds * rate), 1),
    work,
    () => work.now() - start < PATIENCE,
  );
  const { readings, alternating } = readingsIn(film, job, time, every);
  return {
    time,
    every,
    frames: film.frames.length,
    values: courses(film.frames, units),
    readings: courses(readings, units),
    alternating: courses(alternating, units),
    notices: simulation.notices(),
  };

  /** The same rules as in the app: effective values for voltages and currents. */
  function readingsIn({ frames, meters }: Film, { scene }: Job, begin: number, step: number) {
    const reader = new Reader(lab, scene);
    const alternating: Uint8Array[] = [];
    const readings = meters.map(({ means, effective }, k) => {
      const at = Math.min(3 * k + 2, frames.length - 1);
      const isAlternating = Uint8Array.from({ length: count }, (_, i) =>
        effective && /^[VA]$/.test(units[i] ?? "") && !Number.isNaN(effective[i]) ? 1 : 0,
      );
      alternating.push(isAlternating);
      return Float64Array.from({ length: count }, (_, i) => {
        const value = (isAlternating[i] ? effective?.[i] : means?.[i]) ?? frames[at]?.[i] ?? 0;
        const [name, unit] = [quantities[i], units[i]];
        // Wires have no instrument.
        if (name === undefined || unit === undefined) return value;
        return reader.read({ name, unit }, value, begin + (at + 1) * step);
      });
    });
    return { readings, alternating };
  }
}

/** Why a scene cannot run, for a view that has its own words for each code. */
export function problemOf(error: unknown) {
  if (error instanceof EngineFailure) {
    const { code, part } = error;
    return { code, ...(part ? { params: { part } } : {}), message: explain(error) };
  }
  if (error instanceof LabError) {
    return { code: error.code, params: error.params, message: explain(error) };
  }
  throw error;
}

/** What people do with a lab in the view: only settings, no building. */
export function checkOperation(commands: readonly { command?: unknown }[]): void {
  if (commands.some(({ command }) => command !== "setProp")) {
    fail("In the live view, only settings can be changed (setProp).");
  }
}

const KINDS: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
};

/** Everything that a view needs to draw a scene. */
export function sceneFor(lab: Lab, scene: Scene, assets: LabFile["assets"]) {
  const used = new Set(scene.parts.flatMap(({ props }) => Object.values(props)));
  const images = [...assets].filter(([name]) => used.has(name));
  return {
    level: lab.level,
    seed: lab.seed,
    title: lab.title,
    scene,
    images: Object.fromEntries(
      images.map(([name, data]) => {
        const kind = KINDS[name.split(".").at(-1) ?? ""] ?? "";
        return [name, `data:${kind};base64,${Buffer.from(data).toString("base64")}`];
      }),
    ),
  };
}
