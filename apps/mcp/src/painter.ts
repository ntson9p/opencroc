import { readFile } from "node:fs/promises";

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

const ABI = 1;
/** Usual letters, bold ones, and signs that both do not have. */
const FONTS = ["noto-sans-regular.ttf", "noto-sans-semibold.ttf", "noto-sans-math.ttf"];

/** Turns drawings into PNG pictures, and knows how wide texts are. */
export class Painter {
  readonly #exports: Exports;
  readonly #widths = new Map<string, number>();

  private constructor(exports: Exports) {
    this.#exports = exports;
  }

  static async load(program: string | URL, fonts: URL): Promise<Painter> {
    const [code, ...letters] = await Promise.all([
      readFile(program),
      ...FONTS.map((name) => readFile(new URL(name, fonts))),
    ]);
    const { instance } = await WebAssembly.instantiate(code, {});
    const exports = instance.exports as unknown as Exports;
    if (exports.picture_abi() !== ABI) throw new Error("picture.wasm belongs to another version.");
    const painter = new Painter(exports);
    for (const font of letters) painter.#answer(exports.picture_font(...painter.#put(font)));
    return painter;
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
    const [ptr, size] = this.#put(new TextEncoder().encode(svg));
    return this.#answer(this.#exports.picture_draw(ptr, size, width));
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
    if (status !== 0) throw new Error(new TextDecoder().decode(reply));
    return reply;
  }
}
