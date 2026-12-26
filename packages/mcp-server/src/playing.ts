import { EngineFailure, type EngineNotice } from "@lab/engine-client";
import { hasAverage, type Lab, LabError, type LabFile, type Scene } from "@lab/model";
import { counting, Diary, listed } from "./diary.ts";
import type { Recorded, Sum } from "./drawing.ts";
import type { Job } from "./measuring.ts";
import { explain, fail } from "./problem.ts";
import { Reader } from "./readings.ts";
import { recordFor, shownFor, unitIn } from "./showing.ts";
import { type Film, TRIPPED } from "./simulation.ts";
import { rounded } from "./values.ts";
import { keyOf } from "./warnings.ts";

/**
 * Nanoseconds of a frame, and if there is a lot to send. Whole periods of 50 or 60 Hz do
 * not fit, because then the dots would stand still.
 */
const FRAME = 45e6;
const LONG_FRAME = 90e6;
const MANY = 500;
const SECOND = 1e9;
/** Frames for each reading. */
const PER_READING = 3;
/** Milliseconds of calculation per piece. Then the view plays what there is. */
const PATIENCE = 1500;

/** More points than this cannot be seen on the small screen of an oscilloscope. */
const SCREEN_POINTS = 1000;
/** All oscilloscopes together. */
const ALL_POINTS = 16_000;
/** An oscilloscope shows less than eight periods, and looks at some more for its trigger. */
const SCREEN_PERIODS = 12;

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
  /** Places of quantities of which only the trend is right. */
  readonly trends: readonly number[];
  /** What is wrong, whenever that changes, and how many nanoseconds after the beginning. */
  readonly notices: readonly Noticed[];
  /** What oscilloscopes see from the beginning of this piece on. */
  readonly recorded?: Recorded;
}

interface Noticed {
  readonly after: number;
  readonly notices: readonly EngineNotice[];
}

export interface PlayInput {
  /** The view that uses the clock now. */
  readonly view?: string | undefined;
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

/** Where the first line that changes at all rises through its middle, latest first. */
function rises(channels: Recorded["channels"], most: number): number[] {
  for (const values of channels) {
    const [low, high] = values.reduce(
      ([least, largest], one) => [Math.min(least, one), Math.max(largest, one)],
      [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY],
    );
    if (!(high - low > 1e-9)) continue;
    const found: number[] = [];
    // Small ripples do not count: before each rise, the line has to be clearly above.
    let isHigh = true;
    for (let i = values.length - 1; i > 0 && found.length < most; i -= 1) {
      const [before = 0, now = 0] = [values[i - 1], values[i]];
      const middle = (low + high) / 2;
      if (now > middle + (high - low) / 10) isHigh = true;
      if (!isHigh || !(before <= middle && now > middle)) continue;
      found.push(i);
      isHigh = false;
    }
    return found;
  }
  return [];
}

/**
 * At most so many moments, at equal distances. They must be close enough for each period
 * that is shown, or the screen would show a wave that does not exist.
 */
export function thinned({ times, channels }: Recorded): Recorded {
  const points = Math.max(Math.min(SCREEN_POINTS, Math.floor(ALL_POINTS / channels.length)), 100);
  if (times.length <= points) return tidy(times, channels);
  const found = rises(channels, SCREEN_PERIODS + 1);
  const begin = found.length > SCREEN_PERIODS ? (found.at(-1) ?? 0) : 0;
  const [first = 0, last = 0] = [times[begin], times.at(-1)];
  const step = (last - first) / (points - 1);
  let at = begin;
  const places = Array.from({ length: points }, (_, i) => {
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
  if (input.recorded.length === 0) return piecePlayed(job, input);
  const recorded = thinned(await recordFor(job, input.recorded));
  return { ...(await piecePlayed(job, input)), recorded };
}

async function piecePlayed(
  job: Job,
  { view, quantities, sums, seconds }: PlayInput,
): Promise<Piece> {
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
      notices: [{ after: 0, notices: await noticesNow() }],
    };
  }
  const every = count > MANY ? LONG_FRAME : FRAME;
  const start = work.now();
  const film = await simulation.play(
    view,
    { averages: quantities, combined: sums },
    every,
    Math.max(Math.round((seconds * SECOND) / every), 1),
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
    trends: quantities.flatMap((name, i) =>
      simulation.explain(name).grade === "trendOnly" ? [i] : [],
    ),
    notices: noticesIn(film),
  };

  /** While the clock stands still, an alternating supply may just give no voltage. */
  async function noticesNow(): Promise<readonly EngineNotice[]> {
    const { lasting } = await Diary.begin(simulation, work);
    // The breaker itself shows that it is open.
    return lasting.filter(({ code }) => code !== TRIPPED);
  }

  function noticesIn({ frames, looks }: Film): Noticed[] {
    const all = looks.map((some, k) => ({
      after: Math.min(PER_READING * (k + 1), frames.length) * every,
      notices: [...counting(some.map(listed)).values()],
    }));
    const keys = all.map(({ notices }) => notices.map(keyOf).join());
    return all.filter((_, k) => k === 0 || keys[k] !== keys[k - 1]);
  }

  /** The same rules as in the app: effective values for voltages and currents. */
  function readingsIn({ frames, meters }: Film, { scene }: Job, begin: number, step: number) {
    const reader = new Reader(lab, scene);
    const alternating: Uint8Array[] = [];
    const readings = meters.map(({ present, means, effective }, k) => {
      const at = Math.min(PER_READING * (k + 1), frames.length) - 1;
      const isAlternating = Uint8Array.from({ length: count }, (_, i) =>
        effective && /^[VA]$/.test(units[i] ?? "") && !Number.isNaN(effective[i]) ? 1 : 0,
      );
      alternating.push(isAlternating);
      return Float64Array.from({ length: count }, (_, i) => {
        const average = (isAlternating[i] ? effective?.[i] : means?.[i]) ?? frames[at]?.[i] ?? 0;
        const [name, unit] = [quantities[i], units[i]];
        // Wires have no instrument.
        if (name === undefined || unit === undefined) return average;
        const value = hasAverage(name, unit) ? average : (present[i] ?? average);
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
