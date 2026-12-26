import "@lab/bench/colours.css";
import "./view.css";
import { LANGUAGES, type Language, Translator } from "@lab/bench";
import { EngineFailure } from "@lab/engine-client";
import { LabError, type LabErrorCode, standardParts, type Value } from "@lab/model";
import { Bench } from "./bench.ts";
import { Controls } from "./controls.ts";
import { Host, type HostContext, type ToolResult } from "./host.ts";
import { Player, type PlayInput, type PlayReply, type Problem } from "./player.ts";

declare const BRAND: string;
declare const VERSION: string;

/** Height of the bench if the chat app sets no limit, in CSS pixels. */
const USUAL_HEIGHT = 520;
const LEAST_HEIGHT = 120;
/** Below this share of the normal speed, a message says so, until it is really better. */
const SLOW = 0.9;
const FAST_AGAIN = 0.97;
/** While the lab is running, screen readers get new values so often, in milliseconds. */
const READING = 1000;
/** The agent is told what the user has changed when nothing more follows, in milliseconds. */
const QUIET = 400;

/** Drawn for the app on a 20 × 20 grid. */
const ICONS = {
  play: "M6 4L16 10L6 16Z",
  pause: "M7 4V16M13 4V16",
  reset: "M5 4V16M16 4L8 10L16 16Z",
  open: "M11 4H16V9M16 4L9 11M13 12V16H4V7H8",
};

const find = <Kind extends HTMLElement>(id: string) => document.getElementById(id) as Kind;
const canvas = document.querySelector("canvas") as HTMLCanvasElement;
const picture = find<HTMLImageElement>("picture");
const bar = find("bar");
const playButton = find<HTMLButtonElement>("play");
const resetButton = find<HTMLButtonElement>("reset");
const openButton = find<HTMLButtonElement>("open");
const timeText = find("time");
const slowText = find("slow");
const dotText = find("dot");
const messages = find("messages");
const list = find("parts");

/**
 * What the chat app has told so far: nothing, that nothing was drawn, that only the
 * picture can be shown, or that the lab is there.
 */
let stage: "waiting" | "failed" | "picture" | "live" = "waiting";

let context: HostContext = {};
let input: { readonly lab?: unknown; readonly scene?: unknown; readonly language?: unknown } = {};
let translator = new Translator("en");
/** What to say about opening the app, if it did not work. */
let linkProblem: Problem | undefined;

const host = new Host({
  onInput(given) {
    input = given;
    restyle();
  },
  onResult: begin,
  onCancel() {
    stage = "failed";
    schedule();
  },
  onContext(next) {
    context = { ...context, ...next };
    restyle();
  },
  async onEnd() {
    controls.release();
    await player.pause();
  },
});

interface LinkReply {
  readonly link?: string;
  readonly linkProblem?: Problem;
}

async function callPlay(
  question: PlayInput & { readonly link?: boolean },
): Promise<PlayReply & LinkReply> {
  const { lab, scene } = input;
  const { isError, structuredContent } = await host.callTool("play_lab", {
    lab,
    ...(scene === undefined ? {} : { scene }),
    ...question,
  });
  if (isError || !structuredContent) throw new Error("There is no answer.");
  return structuredContent as unknown as PlayReply & LinkReply;
}

const player = new Player({
  parts: standardParts,
  call: callPlay,
  changed() {
    tell();
    schedule();
  },
  clock: () => performance.now(),
  wait: (milliseconds) => new Promise((ring) => setTimeout(ring, milliseconds)),
});
const bench = new Bench({
  canvas,
  player,
  parts: standardParts,
  translator,
  redraw: () => schedule(),
});
const controls = new Controls(find("controls"), standardParts, {
  get scene() {
    return player.scene;
  },
  change(commands, glides) {
    player.change(commands, glides);
    for (const command of commands) {
      if (command.command === "setProp") {
        changes.set(`${command.part}.${command.name}`, command.value ?? "");
      }
    }
    tellLater();
  },
  // Whoever uses the keyboard goes on with the next thing that is always there.
  removed: () => playButton.focus(),
});

// ---- What the agent should know ----

const changes = new Map<string, Value>();
let hasPlayed = false;
let telling: ReturnType<typeof setTimeout> | undefined;
let mustTell = false;

function tellLater(): void {
  clearTimeout(telling);
  telling = setTimeout(() => {
    mustTell = true;
    tell();
  }, QUIET);
}

/** Only what the program knows as well. While the lab is running, the time would be wrong at once. */
function tell(): void {
  if (!mustTell || player.running || !player.settled) return;
  mustTell = false;
  // What the agent has changed since then is not from the user any more.
  for (const [name, value] of changes) {
    const [part, prop = ""] = name.split(".");
    const props = player.scene?.parts.find(({ id }) => id === part)?.props;
    if (props?.[prop] !== value) changes.delete(name);
  }
  if (changes.size === 0 && !hasPlayed) return;
  // A text could be one that somebody has written into the lab, so it is not repeated.
  const shown = (value: Value) =>
    typeof value === "string" && !/^[\w.-]{1,64}$/.test(value) ? "another text" : String(value);
  const settings = [...changes].map(([name, value]) => `${name} = ${shown(value)}`);
  host.tellAgent(
    [
      `The user has used the live view of ${String(input.lab)}, which is the same lab as yours.`,
      settings.length > 0 ? `Changed since it was drawn (SI units): ${settings.join(", ")}.` : "",
      `The clock stands at ${Number((player.time / 1e9).toPrecision(6))} s.`,
    ]
      .filter(Boolean)
      .join(" "),
  );
}

// ---- Look ----

/** Colours and language of the chat app, unless the agent has asked for a language. */
function restyle(): void {
  for (const { cssRules } of document.styleSheets) {
    for (const rule of cssRules) {
      if (rule instanceof CSSMediaRule && darkRule(rule) && context.theme) {
        rule.media.mediaText = context.theme === "dark" ? "all" : "not all";
      }
    }
  }
  const wanted = [input.language, context.locale?.split("-")[0]];
  const language: Language =
    wanted
      .map((one) => LANGUAGES.find((known) => known === one))
      .find((one) => one !== undefined) ?? "en";
  if (language !== translator.language) translator = new Translator(language);
  document.documentElement.lang = language;
  canvas.setAttribute("aria-label", translator.text("app.bench"));
  bar.setAttribute("aria-label", translator.text("run.controls"));
  timeText.setAttribute("aria-label", translator.text("run.time"));
  label(resetButton, "reset", translator.text("run.reset"));
  label(openButton, "open", translator.text("view.open"));
  shownPlay = undefined;
  bench.restyle(translator);
  schedule(true);
}

const dark = new WeakSet<CSSMediaRule>();
function darkRule(rule: CSSMediaRule): boolean {
  if (rule.media.mediaText.includes("prefers-color-scheme: dark")) dark.add(rule);
  return dark.has(rule);
}

function label(button: HTMLButtonElement, icon: keyof typeof ICONS, text: string): void {
  const svg = `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="${ICONS[icon]}"/></svg>`;
  button.innerHTML = svg;
  button.append(text);
}

let shownPlay: boolean | undefined;

interface Room {
  readonly width: number;
  readonly height: number;
  /** All of it must be filled. */
  readonly fixed: boolean;
}
/** The one for which the bench was drawn. */
let used: Room | undefined;

/** How much room the bench has. */
function room(): Room {
  const { height, maxHeight } = context.containerDimensions ?? {};
  const width = document.documentElement.clientWidth;
  const around = document.body.scrollHeight - canvas.clientHeight;
  if (height !== undefined) {
    const free = document.documentElement.clientHeight - around;
    return { width, height: Math.max(free, LEAST_HEIGHT), fixed: true };
  }
  const most = Math.min(maxHeight ?? Number.POSITIVE_INFINITY, USUAL_HEIGHT + around);
  return { width, height: Math.max(most - around, LEAST_HEIGHT), fixed: false };
}

// ---- Showing ----

let frame = 0;
let mustResize = true;

function schedule(resize = false): void {
  mustResize ||= resize;
  if (frame === 0) frame = requestAnimationFrame(show);
}

/**
 * Texts change only if there is something new, or screen readers would talk all the time.
 * Tells whether they have changed.
 */
function fill(place: HTMLElement, texts: readonly string[], isQuiet = false): boolean {
  if ([...place.children].map((one) => one.textContent).join("\n") === texts.join("\n")) {
    return false;
  }
  place.replaceChildren(
    ...texts.map((text) => {
      const item = document.createElement("li");
      item.textContent = text;
      item.classList.toggle("quiet", isQuiet);
      return item;
    }),
  );
  return true;
}

/** Texts in the bar come and go, so it may need another line for them. */
function write(place: HTMLElement, text: string): void {
  if (place.textContent === text) return;
  mustResize ||= (place.textContent === "") !== (text === "");
  place.textContent = text;
}

function errorText(problem: Problem): string {
  const { code, message, params = {} } = problem;
  const error = /^(circuit|engine)\./.test(code)
    ? new EngineFailure({ code, message, ...params })
    : new LabError(code as LabErrorCode, message, params);
  return translator.error(error, (id) => {
    const part = player.scene?.parts.find((one) => one.id === id);
    return part && bench.words ? bench.words.name(part) : id;
  });
}

let isSlow = false;
let listed = Number.NEGATIVE_INFINITY;

function show(): void {
  frame = 0;
  if (stage === "waiting") {
    fill(messages, [translator.text("view.loading")], true);
    return;
  }
  if (stage === "failed") {
    // The agent will try again. There is nothing to see.
    fill(messages, []);
    return;
  }
  const passed = player.tick();
  const { about, running, problem, gone, silent } = player;
  if (stage === "picture" || gone) {
    showPicture(translator.text("view.gone"));
    return;
  }
  const placed = bench.draw(passed);
  const words = bench.words;
  if (!placed || !words || !about) {
    if (silent) showPicture(translator.text("view.silent"));
    else fill(messages, [translator.text("view.loading")], true);
    return;
  }
  picture.hidden = true;
  canvas.hidden = false;
  bar.hidden = false;

  if (shownPlay !== running) {
    label(
      playButton,
      running ? "pause" : "play",
      translator.text(running ? "run.pause" : "run.play"),
    );
    shownPlay = running;
  }
  playButton.disabled = problem !== undefined;
  openButton.hidden = !(about.hasLink && host.can("openLinks"));
  timeText.textContent = words.time(player.time / 1e9);
  isSlow = running && player.achieved < (isSlow ? FAST_AGAIN : SLOW);
  const speed = translator.number(player.achieved, 1);
  const wanted = translator.number(1);
  write(slowText, isSlow ? translator.text("run.behind", { speed, wanted }) : "");
  const charge = bench.dotCharge;
  write(
    dotText,
    charge > 0 ? translator.text("bench.dot", { charge: translator.exact(charge, "C") }) : "",
  );

  const texts = [
    ...bench.banners,
    ...(silent ? [translator.text("view.silent")] : []),
    ...(problem ? [errorText(problem)] : bench.messages),
    ...(linkProblem ? [errorText(linkProblem)] : []),
  ];
  // Messages need room.
  if (fill(messages, texts)) mustResize = true;
  const now = performance.now();
  if (!running || now - listed > READING) {
    listed = running ? now : Number.NEGATIVE_INFINITY;
    fill(list, bench.describe());
  }

  if (placed.hasMoved || mustResize) {
    mustResize = false;
    used = room();
    bench.resize(used, used.fixed);
    const next = bench.draw({ simulated: 0, real: 0 });
    if (next) controls.update(next, words);
  } else {
    controls.update(placed, words);
  }
  if (running) schedule();
}

/** The last picture of the agent, if the lab itself cannot be shown. */
function showPicture(text: string): void {
  canvas.hidden = true;
  bar.hidden = true;
  dotText.textContent = "";
  find("controls").replaceChildren();
  picture.hidden = picture.src === "";
  fill(messages, [text], true);
}

// ---- Beginning ----

function begin(result: ToolResult): void {
  const image = result.content?.find(({ type }) => type === "image");
  if (image) picture.src = `data:${image.mimeType};base64,${image.data}`;
  picture.alt = String(result.structuredContent?.description ?? "");
  if (result.isError || typeof input.lab !== "string") stage = "failed";
  else stage = host.can("serverTools") ? "live" : "picture";
  if (stage === "live") player.start();
  schedule();
}

playButton.addEventListener("click", () => {
  if (player.running) void pause();
  else {
    hasPlayed = true;
    player.play();
  }
});
async function pause(): Promise<void> {
  await player.pause();
  tellLater();
}
resetButton.addEventListener("click", () => {
  hasPlayed = true;
  player.restart();
  tellLater();
});
openButton.addEventListener("click", async () => {
  linkProblem = undefined;
  try {
    const { link, linkProblem: reason } = await callPlay({ link: true });
    linkProblem = reason;
    // The chat app may ask the user, who may say no.
    if (link) await host.openLink(link).catch(() => {});
  } catch {
    // Finds out what is wrong, and says it.
    player.refresh();
  }
  schedule();
});

// Nobody sees it, so time must not go on.
const hide = () => {
  controls.release();
  if (player.running) void pause();
};
document.addEventListener("visibilitychange", () => {
  if (document.hidden) hide();
  else player.refresh();
});
new IntersectionObserver(([entry]) => {
  if (entry?.isIntersecting === false) hide();
}).observe(find("bench"));
// The agent may have changed the lab since then.
document.documentElement.addEventListener("pointerenter", () => player.refresh());
window.addEventListener("focus", () => player.refresh());

let told = "";
new ResizeObserver(() => {
  const width = Math.ceil(document.documentElement.clientWidth);
  const height = Math.ceil(document.body.getBoundingClientRect().height);
  const next = `${width} ${height}`;
  if (next !== told) host.tellSize(width, height);
  told = next;
}).observe(document.body);
window.addEventListener("resize", () => {
  // Our own message about the height comes back as another size. It may have been measured
  // beside a scroll bar, which is not there any more.
  const { width, height } = room();
  if (width !== used?.width || (used.fixed && height !== used.height)) schedule(true);
});

restyle();
host.begin(BRAND, VERSION).catch((error: unknown) => console.error(error));
