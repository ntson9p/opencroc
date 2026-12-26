import {
  FONT,
  NoticeBoard,
  noticeText,
  paperBox,
  readTheme,
  SceneWords,
  scopeTrace,
  type Translator,
} from "@lab/bench";
import { hasErrors, type Registry, type Scene, settingOf } from "@lab/model";
import {
  type Drawing,
  fit,
  type Look,
  Motion,
  type Picture,
  prepare,
  Router,
  Stage,
  type Style,
  type View,
} from "@lab/render";
import type { About, Player } from "./player.ts";

/** Seconds that an oscilloscope shows if nothing repeats, as in the app. */
const SCREEN = 0.1;
/** More messages than this would hide what matters. */
const MOST_MESSAGES = 3;
const LESS_MOTION = "(prefers-reduced-motion: reduce)";

/** Where everything is on the screen. */
export interface Placed {
  readonly drawing: Drawing;
  readonly view: View;
}

/** Draws what the player shows. */
export class Bench {
  readonly #canvas: HTMLCanvasElement;
  readonly #player: Player;
  readonly #parts: Registry;
  readonly #stage: Stage;
  readonly #motion = new Motion();
  readonly #router = new Router();
  readonly #board = new NoticeBoard();
  readonly #images = new Map<string, Picture>();
  readonly #stillness = matchMedia(LESS_MOTION);
  readonly #redraw: () => void;
  #translator: Translator;
  #theme: Look["theme"];
  #prepared:
    | { readonly scene: Scene; readonly drawing: Drawing; readonly words: SceneWords }
    | undefined;
  /** What the size of the canvas depends on. */
  #layout = "";
  #view: View = { x: 0, y: 0, scale: 1 };
  #size = { width: 0, height: 0 };
  #room = { width: 0, height: 0 };
  #time = 0;
  /** The scene for which dots were last chosen. */
  #moved: Scene | undefined;

  constructor(options: {
    readonly canvas: HTMLCanvasElement;
    readonly player: Player;
    readonly parts: Registry;
    readonly translator: Translator;
    /** Something arrived later, such as an image. */
    readonly redraw: () => void;
  }) {
    this.#canvas = options.canvas;
    this.#player = options.player;
    this.#parts = options.parts;
    this.#translator = options.translator;
    this.#redraw = options.redraw;
    this.#stage = new Stage(options.canvas, FONT);
    this.#theme = readTheme(options.canvas);
    this.#stillness.addEventListener("change", options.redraw);
  }

  /** The chat app has changed its colours or its language. */
  restyle(translator: Translator): void {
    this.#translator = translator;
    this.#theme = readTheme(this.#canvas);
    this.#prepared = undefined;
  }

  get words(): SceneWords | undefined {
    return this.#prepared?.words;
  }

  /** Whatever makes the numbers different from reality. */
  get banners(): string[] {
    const { scene } = this.#player;
    if (!scene) return [];
    return [
      ...(hasErrors(scene) ? [this.#translator.text("bench.errorsOn")] : []),
      ...(scene.settings.protectParts === true ? [this.#translator.text("bench.protected")] : []),
    ];
  }

  /** The charge for which one moving dot stands, in coulombs. 0 if there are no dots. */
  get dotCharge(): number {
    const { scene } = this.#player;
    const shown = scene && settingOf(scene, "current") !== "none" && !this.#stillness.matches;
    return shown ? this.#motion.charge : 0;
  }

  /** What is wrong, in words. The most important first. */
  get messages(): string[] {
    const words = this.words;
    if (!words) return [];
    const { shown } = this.#board;
    const texts = shown
      .slice(0, MOST_MESSAGES)
      .map((notice) => noticeText(this.#translator, words, this.#parts, notice));
    const more = shown.length - MOST_MESSAGES;
    return more > 0
      ? [...texts, this.#translator.text("notice.more", { number: String(more) })]
      : texts;
  }

  /**
   * Makes the canvas as high as its circuit needs. `width` and `height` are the room
   * that there is.
   */
  resize(room: { readonly width: number; readonly height: number }, fixed: boolean): void {
    this.#room = room;
    const { drawing } = this.#prepared ?? {};
    if (!drawing) return;
    const box = paperBox(drawing);
    const across = box.right - box.left;
    const down = box.bottom - box.top;
    // As large as in the app, or as there is room for.
    const { scale } = fit(box, { width: room.width, height: room.height }, 0);
    const height = fixed ? room.height : Math.ceil(Math.min(down * scale, room.height));
    this.#size = { width: room.width, height };
    const middle = [(box.left + box.right) / 2, (box.top + box.bottom) / 2] as const;
    const least = Math.min(scale, room.width / across);
    this.#view = {
      x: middle[0] - room.width / least / 2,
      y: middle[1] - height / least / 2,
      scale: least,
    };
    // Never stretched, not even while a scroll bar comes and goes.
    this.#canvas.style.width = `${room.width}px`;
    this.#canvas.style.height = `${height}px`;
    const ratio = Math.min(devicePixelRatio, 2);
    const pixels = [Math.round(room.width * ratio), Math.round(height * ratio)] as const;
    if (this.#canvas.width !== pixels[0]) this.#canvas.width = pixels[0];
    if (this.#canvas.height !== pixels[1]) this.#canvas.height = pixels[1];
  }

  /** Draws everything anew. Tells whether parts have other places than before. */
  draw(passed: { readonly simulated: number; readonly real: number }):
    | (Placed & {
        readonly hasMoved: boolean;
      })
    | undefined {
    const player = this.#player;
    const { about, scene } = player;
    if (!about || !scene) return undefined;
    const { drawing, words } = this.#prepare(about, scene);
    const hasMoved = this.#isElsewhere(scene);

    const { names, ...numbers } = player.numbers;
    const places = new Map(names.map((name, index) => [name, index]));
    const inOrder = (values: readonly number[]) =>
      Float64Array.from(drawing.quantities, (name) => values[places.get(name) ?? -1] ?? 0);
    const values = inOrder(numbers.values);

    const time = player.time / 1e9;
    if (time < this.#time) this.#motion.reset();
    if (this.#moved && this.#moved !== about.scene) this.#motion.edited();
    this.#moved = about.scene;
    this.#time = time;
    this.#motion.step(drawing, values, passed.simulated, passed.real);
    this.#board.update(player.notices, performance.now(), {
      started: time > 0,
      running: player.running,
    });

    const current = settingOf(scene, "current");
    const look: Look = {
      theme: this.#theme,
      words,
      motion: this.#motion,
      current: current === "conventional" || current === "electrons" ? current : "none",
      still: this.#stillness.matches,
      voltages: settingOf(scene, "wireColours") === "voltage",
      selection: new Set(),
      focus: undefined,
      editable: false,
      pixel: 1 / this.#view.scale,
      image: (name) => this.#image(name, about),
      trace: (part, quantities) => this.#trace(part, quantities),
      marks: {},
    };
    const moment = {
      values,
      readings: inOrder(numbers.readings),
      alternating: inOrder(numbers.alternating),
      time,
    };
    if (this.#size.width > 0) {
      const place = {
        view: this.#view,
        size: this.#size,
        pixelRatio: Math.min(devicePixelRatio, 2),
      };
      this.#stage.paint(place, drawing, moment, look, false);
    }
    return { drawing, view: this.#view, hasMoved };
  }

  /** What instruments show, in words, for people who do not see the picture. */
  describe(): string[] {
    const { scene, numbers } = this.#player;
    const words = this.words;
    if (!scene || !words) return [];
    const measure = (name: string) => {
      const place = numbers.names.indexOf(name);
      if (place < 0) return undefined;
      const { readings, alternating } = numbers;
      return { value: readings[place] ?? 0, alternating: alternating[place] === 1 };
    };
    return scene.parts
      .filter((part) => this.#parts.find(part.type)?.group !== undefined || part.text)
      .map((part) =>
        [words.connections(part), words.state(part), ...words.readingsOf(part, { measure })]
          .filter(Boolean)
          .join(". "),
      );
  }

  #prepare(about: About, scene: Scene): { drawing: Drawing; words: SceneWords } {
    if (this.#prepared?.scene === scene) return this.#prepared;
    const words = new SceneWords(this.#translator, this.#parts, about.level, scene, {
      explain: (name) => (this.#player.isTrend(name) ? { grade: "trendOnly" } : undefined),
    });
    const style: Style = settingOf(scene, "view", about.level) === "picture" ? "picture" : "school";
    const drawing = prepare(scene, this.#parts, { style, words, router: this.#router });
    this.#prepared = { scene, drawing, words };
    return this.#prepared;
  }

  /** A slider changes numbers all the time. The picture must not jump because of that. */
  #isElsewhere(scene: Scene): boolean {
    const layout = JSON.stringify([
      scene.id,
      this.#room,
      scene.wires,
      scene.parts.map(({ id, type, at, rotation, flipped, text }) => [
        id,
        type,
        at,
        rotation,
        flipped,
        text,
      ]),
    ]);
    const isNew = layout !== this.#layout;
    this.#layout = layout;
    return isNew;
  }

  #image(name: string, { images }: About): Picture | undefined {
    const address = images[name];
    if (address === undefined) return undefined;
    const known = this.#images.get(name);
    if (known?.address === address) {
      return (known.source as HTMLImageElement).naturalWidth > 0 ? known : undefined;
    }
    const source = new Image();
    source.addEventListener("load", this.#redraw);
    source.src = address;
    this.#images.set(name, { source, address });
    return undefined;
  }

  #trace(part: string, quantities: readonly string[]) {
    const { recorded } = this.#player;
    const channels = quantities.map((name) => {
      const place = recorded?.names.indexOf(`${part}.${name}`) ?? -1;
      return recorded?.data.channels[place] ?? [];
    });
    return scopeTrace(recorded?.data.times ?? [], channels, SCREEN, this.#translator);
  }
}
