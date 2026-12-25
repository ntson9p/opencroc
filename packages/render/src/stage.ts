import { CanvasPen, contextOf } from "./canvas-pen.ts";
import {
  type Look,
  type Moment,
  paint,
  paintAbove,
  paintBelow,
  type Split,
  splitOf,
} from "./painter.ts";
import type { Drawing } from "./scene.ts";
import type { Size, View } from "./view.ts";

/** Preparing takes as long as a few pictures, so it has to be worth it. */
const PATIENCE = 3;

/**
 * Draws a scene on the screen, picture after picture. While only time goes on,
 * most of a circuit stays as it is. That is painted once, and from then on only
 * what moves. See docs/decisions/0001.
 */
export class Stage {
  readonly #canvas: HTMLCanvasElement;
  readonly #pen: CanvasPen;
  readonly #below = document.createElement("canvas");
  readonly #above = document.createElement("canvas");
  #split: Split | undefined;
  #before: { readonly drawing: Drawing; readonly look: Look } | undefined;
  /** Pictures in a row in which only time has gone on. */
  #calm = 0;

  constructor(canvas: HTMLCanvasElement, font?: string) {
    this.#canvas = canvas;
    this.#pen = new CanvasPen(contextOf(canvas), font);
  }

  /** `calm` promises that nothing but time has changed since the last picture. */
  paint(
    { view, size, pixelRatio }: { view: View; size: Size; pixelRatio: number },
    drawing: Drawing,
    moment: Moment,
    look: Look,
    calm: boolean,
  ): void {
    const pen = this.#pen;
    pen.begin(view, size, pixelRatio, look.theme);
    this.#calm = calm && this.#isSame(drawing, look) ? this.#calm + 1 : 0;
    this.#before = { drawing, look };
    if (this.#calm < PATIENCE) {
      this.#split = undefined;
      paint(pen, drawing, moment, look);
      return;
    }
    if (!this.#split) {
      const split = splitOf(drawing);
      this.#prepare(this.#below, () => paintBelow(pen, drawing, moment, look, "still"));
      this.#prepare(this.#above, () => paintAbove(pen, drawing, moment, look, "still", split));
      this.#split = split;
    }
    pen.copy(this.#below);
    paintBelow(pen, drawing, moment, look, "moving");
    pen.copy(this.#above);
    paintAbove(pen, drawing, moment, look, "moving", this.#split);
  }

  #isSame(drawing: Drawing, look: Look): boolean {
    const before = this.#before;
    return (
      before?.drawing === drawing &&
      before.look.selection === look.selection &&
      before.look.focus === look.focus &&
      before.look.editable === look.editable &&
      before.look.voltages === look.voltages
    );
  }

  #prepare(canvas: HTMLCanvasElement, work: () => void): void {
    // Setting the size also clears it.
    canvas.width = this.#canvas.width;
    canvas.height = this.#canvas.height;
    this.#pen.on(contextOf(canvas), work);
  }
}
