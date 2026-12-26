import { mayOperate, type Operation, operationOf, type SceneWords, slideTo } from "@lab/bench";
import type { Command, Part, Registry, Scene } from "@lab/model";
import { SLIDER_MARGIN, sliderScale, toCanvas } from "@lab/render";
import type { Placed } from "./bench.ts";

/** What the elements have to know when somebody uses them. */
interface Source {
  readonly scene: Scene | undefined;
  /** `glides` while a slider is being moved. */
  change(commands: readonly Command[], glides?: boolean): void;
  /** What had the focus of the keyboard is not there any more. */
  removed(): void;
}

/**
 * Real buttons and sliders above everything that people can use. So the mouse, fingers,
 * the keyboard and screen readers all work as in any other page.
 */
export class Controls {
  readonly #place: HTMLElement;
  readonly #parts: Registry;
  readonly #source: Source;
  readonly #elements = new Map<string, HTMLButtonElement | HTMLInputElement>();
  /** The button that is held down. */
  #held: string | undefined;

  constructor(place: HTMLElement, parts: Registry, source: Source) {
    this.#place = place;
    this.#parts = parts;
    this.#source = source;
  }

  /** Follows the scene and its picture. */
  update({ drawing, view }: Placed, words: SceneWords): void {
    const { scene } = this.#source;
    const seen = new Set<string>();
    for (const drawn of scene ? drawing.parts : []) {
      const part = scene?.parts.find(({ id }) => id === drawn.id);
      const operation = part && this.#operation(part.id);
      if (!part || !operation) continue;
      const key = `${operation.kind} ${part.id}`;
      seen.add(key);
      let element = this.#elements.get(key);
      if (!element) {
        element = operation.kind === "slide" ? this.#slider(part.id) : this.#button(part.id);
        this.#elements.set(key, element);
        this.#place.append(element);
      }
      this.#name(element, part, operation, words);

      const [x, y] = toCanvas(view, drawn.at);
      const [width, height] = drawn.size;
      const { style } = element;
      style.left = `${x}px`;
      style.top = `${y}px`;
      style.width = `${width * view.scale}px`;
      style.height = `${height * view.scale}px`;
      style.transform = `translate(-50%, -50%) matrix(${drawn.turn.join()}, 0, 0)`;
      style.setProperty("--thumb", `${2 * SLIDER_MARGIN * view.scale}px`);
    }
    for (const [key, element] of this.#elements) {
      if (seen.has(key)) continue;
      const hadFocus = document.activeElement === element;
      element.remove();
      this.#elements.delete(key);
      if (hadFocus) this.#source.removed();
    }
  }

  /** Lets go of a button, for example because the view disappears. */
  release(): void {
    if (this.#held === undefined) return;
    const operation = this.#operation(this.#held);
    this.#held = undefined;
    // Its command always means the opposite of now.
    if (operation?.kind === "hold") this.#source.change(operation.commands);
  }

  #operation(id: string): Operation | undefined {
    const { scene } = this.#source;
    const part = scene?.parts.find((one) => one.id === id);
    const operation = scene && part && operationOf(scene, part, this.#parts);
    return operation && mayOperate(scene, operation, this.#parts, true) ? operation : undefined;
  }

  #name(element: HTMLElement, part: Part, operation: Operation, words: SceneWords): void {
    if (operation.kind === "slide") {
      const { min, max, value, name, prop, part: target } = operation;
      element.setAttribute("aria-label", words.quantity(`${target.id}.${name}`));
      element.setAttribute("aria-valuetext", words.value(target.props[name] ?? prop.default, prop));
      const place = String(Math.round(sliderScale(min, max).toFraction(value) * 100));
      const input = element as HTMLInputElement;
      if (input.value !== place) input.value = place;
    } else {
      const label = [words.name(part), words.state(part)].filter(Boolean).join(". ");
      element.setAttribute("aria-label", label);
    }
  }

  #slider(id: string): HTMLInputElement {
    const input = document.createElement("input");
    Object.assign(input, { type: "range", min: "0", max: "100", step: "1" });
    input.dataset.part = id;
    input.addEventListener("input", () => {
      const { scene } = this.#source;
      const operation = this.#operation(id);
      if (!scene || operation?.kind !== "slide") return;
      this.#source.change([slideTo(scene, operation, Number(input.value) / 100)], true);
    });
    return input;
  }

  #button(id: string): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.part = id;
    const press = () => {
      const operation = this.#operation(id);
      if (operation?.kind !== "hold" || this.#held !== undefined) return;
      this.#held = id;
      this.#source.change(operation.commands);
    };
    const release = () => {
      if (this.#held === id) this.release();
    };
    button.addEventListener("click", () => {
      const operation = this.#operation(id);
      if (operation?.kind === "click") this.#source.change(operation.commands);
    });
    button.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      // Letting go counts wherever the pointer is then.
      button.setPointerCapture(event.pointerId);
      press();
    });
    for (const name of ["pointerup", "pointercancel", "blur"]) {
      button.addEventListener(name, release);
    }
    button.addEventListener("keydown", (event) => {
      if (!event.repeat && (event.key === " " || event.key === "Enter")) press();
    });
    button.addEventListener("keyup", (event) => {
      if (event.key === " " || event.key === "Enter") release();
    });
    return button;
  }
}
