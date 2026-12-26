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
/** Below this share of the normal speed, a message says so. */
const SLOW = 0.9;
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
const messages = find("messages");
const list = find("parts");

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
  onResult: (result) => void begin(result),
  onContext(next) {
    context = { ...context, ...next };
    restyle();
  },
  async onEnd() {
    controls.release();
    await player.pause();
  },
});

async function callPlay(question: PlayInput & { readonly link?: boolean }): Promise<PlayReply> {
  const { lab, scene } = input;
  const { isError, structuredContent } = await host.callTool("play_lab", {
    lab,
    ...(scene === undefined ? {} : { scene }),
    ...question,
  });
  if (isError || !structuredContent) throw new Error("The program does not know this lab.");
  return structuredContent as unknown as PlayReply;
}

const player = new Player({
  parts: standardParts,
  call: callPlay,
  changed: () => schedule(),
  clock: () => performance.now(),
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
});

// ---- What the agent should know ----

const changes = new Map<string, Value>();
let hasPlayed = false;
let telling: ReturnType<typeof setTimeout> | undefined;

function tellLater(): void {
  clearTimeout(telling);
  telling = setTimeout(tell, QUIET);
}

/** While the lab is running, the time would be wrong at once. */
function tell(): void {
  if (player.running || (changes.size === 0 && !hasPlayed)) return;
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
  canvas.ariaLabel = translator.text("app.bench");
  bar.ariaLabel = translator.text("run.controls");
  timeText.ariaLabel = translator.text("run.time");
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

/** How much room the bench has. */
function room(): { size: { width: number; height: number }; fixed: boolean } {
  const { height, maxHeight } = context.containerDimensions ?? {};
  const width = document.documentElement.clientWidth;
  const around = document.body.scrollHeight - canvas.clientHeight;
  if (height !== undefined) {
    const free = document.documentElement.clientHeight - around;
    return { size: { width, height: Math.max(free, LEAST_HEIGHT) }, fixed: true };
  }
  const most = Math.min(maxHeight ?? Number.POSITIVE_INFINITY, USUAL_HEIGHT + around);
  return { size: { width, height: Math.max(most - around, LEAST_HEIGHT) }, fixed: false };
}

// ---- Showing ----

let frame = 0;
let mustResize = true;

function schedule(resize = false): void {
  mustResize ||= resize;
  if (frame === 0) frame = requestAnimationFrame(show);
}

/** Texts change only if there is something new, or screen readers would talk all the time. */
function fill(place: HTMLElement, texts: readonly string[], quiet: ReadonlySet<string>): void {
  if ([...place.children].map((one) => one.textContent).join("\n") === texts.join("\n")) return;
  place.replaceChildren(
    ...texts.map((text) => {
      const item = document.createElement("li");
      item.textContent = text;
      item.classList.toggle("quiet", quiet.has(text));
      return item;
    }),
  );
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

function show(): void {
  frame = 0;
  const passed = player.tick();
  const { about, running, problem, lost } = player;
  if (lost) {
    showPicture();
    return;
  }
  const placed = bench.draw(passed);
  const words = bench.words;
  if (!placed || !words || !about) {
    fill(messages, [translator.text("view.loading")], new Set([translator.text("view.loading")]));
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

  const slow =
    running && player.achieved < SLOW
      ? [
          translator.text("run.behind", {
            speed: translator.number(player.achieved, 1),
            wanted: translator.number(1),
          }),
        ]
      : [];
  const texts = [
    ...(problem ? [errorText(problem)] : bench.messages),
    ...(linkProblem ? [errorText(linkProblem)] : []),
    ...slow,
  ];
  fill(messages, texts, new Set(slow));
  if (!running) fill(list, bench.describe(), new Set());

  if (placed.hasMoved || mustResize) {
    mustResize = false;
    const { size, fixed } = room();
    bench.resize(size, fixed);
    const next = bench.draw({ simulated: 0, real: 0 });
    if (next) controls.update(next, words);
  } else {
    controls.update(placed, words);
  }
  if (running) schedule();
}

/** The last picture of the agent, if the lab itself is not there any more. */
function showPicture(): void {
  canvas.hidden = true;
  bar.hidden = true;
  find("controls").replaceChildren();
  picture.hidden = picture.src === "";
  const text = translator.text("view.gone");
  fill(messages, [text], new Set([text]));
}

// ---- Beginning ----

async function begin(result: ToolResult): Promise<void> {
  const image = result.content?.find(({ type }) => type === "image");
  if (image) picture.src = `data:${image.mimeType};base64,${image.data}`;
  picture.alt = String(result.structuredContent?.description ?? "");
  if (result.isError || typeof input.lab !== "string") {
    // The agent has made a mistake and will try again. There is nothing to see.
    fill(messages, [], new Set());
    return;
  }
  if (!host.can("serverTools")) {
    showPicture();
    return;
  }
  player.start();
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
  const { link, linkProblem: reason } = (await callPlay({ link: true })) as {
    readonly link?: string;
    readonly linkProblem?: Problem;
  };
  linkProblem = reason;
  if (link) await host.openLink(link).catch(() => {});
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
let widthBefore = 0;
window.addEventListener("resize", () => {
  // Our own message about the height comes back as another size.
  const { clientWidth, clientHeight } = document.documentElement;
  const isFixed = context.containerDimensions?.height !== undefined;
  const size = isFixed ? clientWidth + clientHeight / 1e5 : clientWidth;
  if (size !== widthBefore) schedule(true);
  widthBefore = size;
});

restyle();
host.begin(BRAND, VERSION).catch((error: unknown) => console.error(error));
