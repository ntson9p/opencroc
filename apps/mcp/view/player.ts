import { type Measurable, measurable } from "@lab/bench";
import type { EngineNotice } from "@lab/engine-client";
import type { Command, Level, LocalText, Registry, Scene, Value } from "@lab/model";
import { artFor } from "@lab/render";

/** Simulated seconds that are asked for at once, and what is left when more is needed. */
const PIECE = 1;
const AHEAD = 0.6e9;
/** Longest real time that one picture may catch up, in milliseconds. */
const MOST_PASSED = 100;
/** Pictures between two readings, see `play_lab`. */
const PER_READING = 3;
/** A question that was not answered is asked once more. */
const TRIES = 2;
/**
 * Milliseconds that this waits for an answer. The program may still be busy with
 * something that the agent wants, or the chat app has lost the question or the answer.
 */
const PATIENCE = 15_000;
/** The speed is an average over about so many milliseconds. */
const SPEED_TIME = 2000;

type Course = number | readonly number[];
type SetProp = Extract<Command, { command: "setProp" }>;

export interface Problem {
  readonly code: string;
  readonly params?: Readonly<Record<string, string>>;
  readonly message: string;
}

export interface Recorded {
  readonly times: readonly number[];
  readonly channels: readonly (readonly number[])[];
}

/** What `play_lab` takes and gives. See docs/spec/10a-mcp-details.md. */
export interface PlayInput {
  readonly version?: number;
  readonly view?: string;
  readonly now?: number;
  readonly goesOn?: boolean;
  readonly again?: boolean;
  readonly quantities?: readonly string[];
  readonly sums?: Measurable["combined"];
  readonly recorded?: readonly string[];
  readonly commands?: readonly Command[];
  readonly restart?: boolean;
  readonly seconds?: number;
}
export interface PlayReply {
  /** The program does not know this lab any more. Then, there is nothing else. */
  readonly gone?: boolean;
  /** Another view has used the clock since then. */
  readonly taken?: boolean;
  readonly version: number;
  readonly level?: Level;
  readonly seed?: number;
  readonly title?: LocalText;
  readonly scene?: Scene;
  readonly images?: Readonly<Record<string, string>>;
  readonly hasLink?: boolean;
  readonly time: number;
  readonly problem?: Problem;
  readonly every?: number;
  readonly frames?: number;
  readonly values?: readonly Course[];
  readonly readings?: readonly Course[];
  readonly alternating?: readonly Course[];
  readonly trends?: readonly number[];
  readonly notices?: readonly Noticed[];
  readonly recorded?: Recorded;
}
interface Noticed {
  /** Nanoseconds after the beginning of the piece. */
  readonly after: number;
  readonly notices: readonly EngineNotice[];
}

/** The lab as the program has it. */
export interface About {
  readonly level: Level;
  readonly scene: Scene;
  readonly images: Readonly<Record<string, string>>;
  readonly hasLink: boolean;
}

/** What to ask for, so that everything in a scene can be drawn. */
interface Plan extends Measurable {
  readonly recorded: readonly string[];
}

/** A piece of time that has been calculated. */
interface Piece {
  readonly names: readonly string[];
  readonly begin: number;
  /** Earlier than calculated, if the user has changed something meanwhile. */
  end: number;
  readonly every: number;
  readonly values: readonly Course[];
  readonly readings: readonly Course[];
  readonly alternating: readonly Course[];
  readonly notices: readonly Noticed[];
  readonly recorded: { readonly names: readonly string[]; readonly data: Recorded } | undefined;
}

/** Numbers at the moment that is shown, in the order of `names`. */
export interface Numbers {
  readonly names: readonly string[];
  readonly values: readonly number[];
  readonly readings: readonly number[];
  readonly alternating: readonly number[];
}

const NO_NUMBERS: Numbers = { names: [], values: [], readings: [], alternating: [] };

const at = (course: Course | undefined, place: number): number =>
  typeof course === "object" ? (course[place] ?? course.at(-1) ?? 0) : (course ?? 0);

/** What was wrong at this moment, as far as this piece knows. */
const noticedIn = ({ begin, notices }: Piece, time: number) =>
  notices.findLast(({ after }) => begin + after <= time)?.notices;

function withProps(scene: Scene, commands: readonly SetProp[]): Scene {
  if (commands.length === 0) return scene;
  const parts = scene.parts.map((part) => {
    const own = commands.filter((command) => command.part === part.id);
    if (own.length === 0) return part;
    const changes = own.map(({ name, value }) => [name, value as Value] as const);
    return { ...part, props: { ...part.props, ...Object.fromEntries(changes) } };
  });
  return { ...scene, parts };
}

function planFor(scene: Scene, parts: Registry): Plan {
  // Artwork knows which parts have a screen.
  const recorded = scene.parts.flatMap(({ id, type }) => {
    const definition = parts.find(type);
    const screen = definition && artFor(definition.type, definition.group, "school")?.screen;
    return (screen?.quantities ?? []).map((name) => `${id}.${name}`);
  });
  return { ...measurable(scene, parts), recorded };
}

/**
 * Plays what the program calculates, one piece after the other, and tells it what
 * the user does. It knows nothing about the screen.
 *
 * A change by the user acts a moment later, because the program has to answer first.
 * This moment is chosen before asking, so that time goes on evenly until then.
 */
export class Player {
  readonly #parts: Registry;
  readonly #call: (input: PlayInput) => Promise<PlayReply>;
  readonly #changed: () => void;
  readonly #clock: () => number;
  readonly #wait: (milliseconds: number) => Promise<void>;
  /** By this, the program knows which view has used the clock. */
  readonly #name = Math.random().toString(36).slice(2);
  #about: About | undefined;
  #version: number | undefined;
  #plan: Plan | undefined;
  #pieces: Piece[] = [];
  /** Simulated nanoseconds that are shown. */
  #time = 0;
  #running = false;
  #problem: Problem | undefined;
  #started = false;
  #gone = false;
  #silent = false;
  #busy = false;
  #restart = false;
  /** The clock of the program has to come to the moment that is shown. */
  #sync = true;
  /** Except if it is that of the program that counts. */
  #follow = true;
  /** Changes that the program does not know yet, those of one moment together. */
  #waiting: SetProp[][] = [];
  /** How many of them are older than the last question without an answer. */
  #old = 0;
  /** Time stands still here, until the program has answered. */
  #limit = Number.POSITIVE_INFINITY;
  /** Milliseconds that an answer usually takes. */
  #delay = 50;
  #last: number | undefined;
  #achieved = 1;
  /** The first piece is still being calculated. */
  #beginning = false;
  #trends = new Set<string>();
  #scene: { readonly from: unknown; readonly scene: Scene } | undefined;

  constructor(options: {
    readonly parts: Registry;
    readonly call: (input: PlayInput) => Promise<PlayReply>;
    readonly changed: () => void;
    readonly clock: () => number;
    readonly wait: (milliseconds: number) => Promise<void>;
  }) {
    this.#parts = options.parts;
    this.#call = options.call;
    this.#changed = options.changed;
    this.#clock = options.clock;
    this.#wait = options.wait;
  }

  // ---- What there is to see ----

  get about(): About | undefined {
    return this.#about;
  }

  /** With the changes of the user, also if the program does not know them yet. */
  get scene(): Scene | undefined {
    if (!this.#about) return undefined;
    const from = this.#about.scene;
    if (this.#waiting.length === 0) return from;
    if (this.#scene?.from !== from) {
      this.#scene = { from, scene: withProps(from, this.#waiting.flat()) };
    }
    return this.#scene.scene;
  }

  get time(): number {
    return this.#time;
  }

  get running(): boolean {
    return this.#running;
  }

  /** Why this scene cannot be calculated. */
  get problem(): Problem | undefined {
    return this.#problem;
  }

  /** The program does not know this lab any more. */
  get gone(): boolean {
    return this.#gone;
  }

  /** The program has not answered. `refresh` and everything that people do tries it again. */
  get silent(): boolean {
    return this.#silent;
  }

  /** The program knows everything that people have done. */
  get settled(): boolean {
    return !this.#busy && this.#next() === undefined;
  }

  /** Share of the normal speed that the program manages. */
  get achieved(): number {
    return this.#running ? this.#achieved : 1;
  }

  get #piece(): Piece | undefined {
    return this.#pieces.findLast(({ begin }) => begin <= this.#time) ?? this.#pieces[0];
  }

  get numbers(): Numbers {
    const piece = this.#piece;
    if (!piece) return NO_NUMBERS;
    const passed = Math.max(this.#time - piece.begin, 0);
    const frame = piece.every > 0 ? Math.floor(passed / piece.every) : 0;
    const reading = Math.floor(frame / PER_READING);
    return {
      names: piece.names,
      values: piece.values.map((course) => at(course, frame)),
      readings: piece.readings.map((course) => at(course, reading)),
      alternating: piece.alternating.map((course) => at(course, reading)),
    };
  }

  /** Nothing is told before it has happened. */
  get notices(): readonly EngineNotice[] {
    for (const piece of [...this.#pieces].reverse()) {
      const found = noticedIn(piece, this.#time);
      if (found) return found;
    }
    return this.#notices;
  }
  #notices: readonly EngineNotice[] = [];

  get recorded(): Piece["recorded"] {
    return this.#piece?.recorded;
  }

  isTrend(name: string): boolean {
    return this.#trends.has(name);
  }

  // ---- What people do ----

  start(): void {
    this.#started = true;
    void this.#work();
  }

  play(): void {
    if (this.#running || this.#problem || this.#gone || !this.#about) return;
    this.#running = true;
    this.#beginning = true;
    // If another view has used the clock, this one goes on from there.
    this.#sync = true;
    this.#last = undefined;
    this.#achieved = 1;
    void this.#work();
    this.#changed();
  }

  /** The clock of the program stops at the moment that is shown, too. */
  async pause(): Promise<void> {
    if (this.#running) {
      this.#running = false;
      this.#sync = true;
      this.#changed();
    }
    await this.#work();
  }

  restart(): void {
    this.#running = false;
    this.#restart = true;
    void this.#work();
    this.#changed();
  }

  /** Looks whether the agent has changed something. */
  refresh(): void {
    if (!this.#started || this.#running || this.#busy || this.#gone) return;
    this.#sync = true;
    void this.#work();
  }

  /** `glides`: only the newest value counts, because a slider is being moved. */
  change(commands: readonly Command[], glides = false): void {
    const changes = commands.filter((one): one is SetProp => one.command === "setProp");
    if (changes.length === 0 || this.#gone) return;
    const last = this.#waiting.at(-1);
    const isSame =
      glides &&
      last &&
      last !== this.#sent &&
      last.every(({ part, name }, i) => changes[i]?.part === part && changes[i]?.name === name);
    if (isSame) this.#waiting.pop();
    this.#old = Math.min(this.#old, this.#waiting.length);
    this.#waiting.push(changes);
    this.#scene = undefined;
    void this.#work();
    this.#changed();
  }
  /** The changes that the program is just told. */
  #sent: SetProp[] | undefined;

  /**
   * Real time goes on. Returns simulated and real seconds that have passed since the
   * last call, for everything that moves.
   */
  tick(): { readonly simulated: number; readonly real: number } {
    const now = this.#clock();
    const passed = now - (this.#last ?? now);
    this.#last = now;
    if (!this.#running || passed <= 0) return { simulated: 0, real: 0 };
    const before = this.#time;
    const real = Math.min(passed, MOST_PASSED);
    const end = this.#pieces.at(-1)?.end ?? before;
    // Whole nanoseconds, as the program counts them, or it would seem to go back a little.
    const goal = Math.round(Math.max(Math.min(before + real * 1e6, end, this.#limit), before));
    this.#time = goal;
    this.#forget();
    if (goal > before) this.#beginning = false;
    if (!this.#beginning) {
      const share = Math.min(real / SPEED_TIME, 1);
      this.#achieved += ((goal - before) / (real * 1e6) - this.#achieved) * share;
    }
    void this.#work();
    return { simulated: (goal - before) / 1e9, real: real / 1000 };
  }

  /** Pieces that are over. What was known at their end still counts. */
  #forget(): void {
    while (this.#pieces.length > 1 && (this.#pieces[1]?.begin ?? 0) <= this.#time) {
      const [old] = this.#pieces.splice(0, 1);
      if (old) this.#notices = noticedIn(old, old.end) ?? this.#notices;
    }
  }

  // ---- Talking with the program ----

  /** Asks for whatever is missing, one question after the other. */
  async #work(): Promise<void> {
    if (this.#busy) {
      // Whoever waits for `pause` must wait for the questions that are already asked.
      await this.#idle;
      return;
    }
    if (this.#gone || !this.#next()) return;
    this.#busy = true;
    this.#idle = this.#ask().finally(() => {
      this.#busy = false;
      this.#limit = Number.POSITIVE_INFINITY;
      this.#changed();
    });
    await this.#idle;
  }
  #idle: Promise<void> = Promise.resolve();

  async #ask(): Promise<void> {
    for (let kind = this.#next(); kind; kind = this.#next()) {
      const input = this.#question(kind);
      const begin = this.#clock();
      const reply = await this.#answer(input);
      if (!reply) {
        this.#giveUp(input);
        return;
      }
      this.#silent = false;
      if (reply.gone) {
        this.#gone = true;
        this.#running = false;
        return;
      }
      this.#delay += (Math.min(this.#clock() - begin, 1000) - this.#delay) / 4;
      this.#take(reply, input);
      this.#changed();
    }
  }

  /**
   * Nobody knows whether a question without an answer has reached the program. So the
   * same one is asked again, about the same moment: all of it can be said twice.
   */
  async #answer(input: PlayInput): Promise<PlayReply | undefined> {
    for (let i = 0; i < TRIES; i += 1) {
      try {
        const reply = await Promise.race([
          this.#call(i === 0 ? input : { ...input, again: true }),
          this.#wait(PATIENCE),
        ]);
        if (reply) return reply;
      } catch {
        // Whatever the reason was, it may have passed.
      }
    }
    return undefined;
  }

  /** Waits until somebody does something. */
  #giveUp({ now, restart }: PlayInput): void {
    this.#silent = true;
    this.#running = false;
    this.#sent = undefined;
    this.#old = this.#waiting.length;
    this.#sync = true;
    this.#restart ||= restart ?? false;
    this.#follow ||= now === undefined;
  }

  #next(): "change" | "more" | undefined {
    if (this.#restart || this.#sync || this.#waiting.length > 0) return "change";
    const left = (this.#pieces.at(-1)?.end ?? 0) - this.#time;
    return this.#running && left < AHEAD ? "more" : undefined;
  }

  #question(kind: "change" | "more"): PlayInput {
    const { averages = [], combined = [], recorded = [] } = this.#plan ?? {};
    const seconds = this.#running ? PIECE : 0;
    const usual = {
      ...(this.#version === undefined ? {} : { version: this.#version }),
      quantities: averages,
      sums: combined,
      recorded,
      seconds,
      view: this.#name,
    };
    const end = this.#pieces.at(-1)?.end ?? this.#time;
    if (kind === "more") return { ...usual, now: end, goesOn: true };
    const [commands] = this.#waiting;
    this.#sent = commands;
    const restart = this.#restart;
    this.#restart = false;
    this.#sync = false;
    // The user sees time going on until the answer comes.
    const wait = this.#running ? 1.2 * this.#delay * 1e6 : 0;
    const now = Math.round(Math.max(Math.min(this.#time + wait, end), this.#time));
    const follow = this.#follow;
    this.#follow = false;
    if (!follow) this.#limit = now;
    return {
      ...usual,
      ...(follow ? {} : { now }),
      ...(commands ? { commands } : {}),
      ...(commands && this.#old > 0 ? { again: true } : {}),
      ...(restart ? { restart } : {}),
    };
  }

  #take(reply: PlayReply, { now, restart, commands, seconds = 0 }: PlayInput): void {
    this.#limit = Number.POSITIVE_INFINITY;
    if (commands) {
      this.#waiting.shift();
      this.#old = Math.max(this.#old - 1, 0);
      this.#sent = undefined;
      this.#scene = undefined;
    }
    this.#version = reply.version;
    const asked = this.#plan;
    if (reply.scene) {
      const { scene, level = "standard", images = {}, hasLink = false } = reply;
      this.#about = { scene, level, images, hasLink };
      const next = planFor(scene, this.#parts);
      if (JSON.stringify(next) !== JSON.stringify(asked)) this.#plan = next;
    }

    if (reply.taken) {
      // Only one view at a time lets the clock run.
      this.#running = false;
      this.#sync = true;
      this.#follow = true;
      return;
    }
    this.#problem = reply.problem;
    if (reply.problem) {
      this.#running = false;
      this.#jump(reply.time);
      return;
    }
    const { time: begin, every = 0, frames = 1, notices = [], values = [] } = reply;
    if (this.#plan !== asked || !asked || values.length !== asked.names.length) {
      // Somebody else has changed the lab. Now it is clear what to ask for.
      this.#sync = true;
      this.#follow = true;
      return;
    }
    // Meanwhile, the user has stopped the clock. The next question tells the program.
    if (seconds > 0 && !this.#running) {
      this.#sync = true;
      return;
    }
    this.#trends = new Set(reply.trends?.map((place) => asked.names[place] ?? ""));
    const piece: Piece = {
      names: asked.names,
      begin,
      end: begin + every * frames,
      every,
      values,
      readings: reply.readings ?? [],
      alternating: reply.alternating ?? [],
      notices,
      recorded: reply.recorded && { names: asked.recorded, data: reply.recorded },
    };
    const goesOn = begin === now && begin >= this.#time;
    if (!goesOn || restart || seconds === 0) {
      this.#jump(begin);
    } else {
      // What was calculated for later has not happened.
      this.#pieces = this.#pieces.filter((one) => one.begin < begin || one.end <= begin);
      for (const one of this.#pieces) one.end = Math.min(one.end, begin);
    }
    this.#pieces.push(piece);
  }

  /** Forgets what was calculated, because it is about something else. */
  #jump(time: number): void {
    this.#time = time;
    this.#pieces = [];
    this.#notices = [];
  }
}
