import { readFile } from "node:fs/promises";
import { Problem } from "@lab/mcp-server";

/** What `crates/picture` offers. */
interface Exports {
  readonly memory: WebAssembly.Memory;
  picture_abi(): number;
  picture_alloc(size: number): number;
  picture_font(ptr: number, size: number): number;
  picture_draw(ptr: number, size: number, width: number): number;
  picture_text_width(ptr: number, size: number, bold: number): number;
  picture_reply_ptr(): number;
  picture_reply_len(): number;
}

const ABI = 2;
const TOO_LARGE = 2;
/** Bytes. Pictures without photos need less than a tenth of it. */
const USUAL_MEMORY = 128 * 1024 * 1024;
/** Usual letters, bold ones, and signs that both do not have. */
const FONTS = ["noto-sans-regular.ttf", "noto-sans-semibold.ttf", "noto-sans-math.ttf"];

/** Turns drawings into PNG pictures, and knows how wide texts are. */
export class Painter {
  readonly #program: WebAssembly.Module;
  readonly #fonts: readonly Uint8Array[];
  readonly #widths = new Map<string, number>();
  #exports: Exports;

  private constructor(program: WebAssembly.Module, fonts: readonly Uint8Array[]) {
    this.#program = program;
    this.#fonts = fonts;
    this.#exports = this.#start();
  }

  static async load(program: string | URL, fonts: URL): Promise<Painter> {
    const [code, ...letters] = await Promise.all([
      readFile(program),
      ...FONTS.map((name) => readFile(new URL(name, fonts))),
    ]);
    return new Painter(await WebAssembly.compile(code), letters);
  }

  #start(): Exports {
    const { exports } = new WebAssembly.Instance(this.#program, {});
    this.#exports = exports as unknown as Exports;
    if (this.#exports.picture_abi() !== ABI) {
      throw new Error("picture.wasm belongs to another version.");
    }
    for (const font of this.#fonts) this.#answer(this.#exports.picture_font(...this.#put(font)));
    return this.#exports;
  }

  /** Bytes that are in use. */
  get memory(): number {
    return this.#exports.memory.buffer.byteLength;
  }

  /** The width of a text whose letters are 1 high. */
  width(text: string, bold: boolean): number {
    const key = `${bold ? "b" : "n"}${text}`;
    let width = this.#widths.get(key);
    if (width === undefined) {
      const [ptr, size] = this.#put(new TextEncoder().encode(text));
      width = this.#exports.picture_text_width(ptr, size, bold ? 1 : 0);
      if (this.#widths.size > 5000) this.#widths.clear();
      this.#widths.set(key, width);
    }
    return width;
  }

  /** A PNG file that is so many pixels wide. */
  draw(svg: string, width: number): Uint8Array {
    let isDone = false;
    try {
      const [ptr, size] = this.#put(new TextEncoder().encode(svg));
      const status = this.#exports.picture_draw(ptr, size, width);
      isDone = true;
      return this.#answer(status);
    } finally {
      // Its memory never shrinks again, and after a crash nothing works any more.
      if (!isDone || this.memory > USUAL_MEMORY) this.#exports = this.#start();
    }
  }

  #put(bytes: Uint8Array): [ptr: number, size: number] {
    const ptr = this.#exports.picture_alloc(bytes.length);
    new Uint8Array(this.#exports.memory.buffer, ptr, bytes.length).set(bytes);
    return [ptr, bytes.length];
  }

  #answer(status: number): Uint8Array {
    const { memory } = this.#exports;
    const [ptr, size] = [this.#exports.picture_reply_ptr(), this.#exports.picture_reply_len()];
    const reply = new Uint8Array(memory.buffer, ptr, size).slice();
    if (status === 0) return reply;
    const reason = new TextDecoder().decode(reply);
    if (status !== TOO_LARGE) throw new Error(reason);
    throw new Problem(`${reason} Use "format": "svg", or ask the user for smaller images.`);
  }
}
