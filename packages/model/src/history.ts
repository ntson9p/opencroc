import type { Lab } from "./schema.ts";

/**
 * Undo and redo. Labs are never changed in place, so remembering a whole lab
 * costs little: unchanged parts are shared between versions.
 */
export class History {
  #past: Lab[] = [];
  #future: Lab[] = [];
  #current: Lab;
  #group: string | undefined;

  constructor(lab: Lab) {
    this.#current = lab;
  }

  get current(): Lab {
    return this.#current;
  }

  get canUndo(): boolean {
    return this.#past.length > 0;
  }

  get canRedo(): boolean {
    return this.#future.length > 0;
  }

  /**
   * Records a new version. Changes in a row with the same `group`, such as
   * repeated arrow keys on one part, are undone together.
   */
  push(lab: Lab, group?: string): void {
    if (lab === this.#current) return;
    if (group === undefined || group !== this.#group) this.#past.push(this.#current);
    this.#current = lab;
    this.#future = [];
    this.#group = group;
  }

  /** The next change is undone on its own, whatever its group. */
  endGroup(): void {
    this.#group = undefined;
  }

  undo(): Lab {
    const lab = this.#past.pop();
    if (lab) {
      this.#future.push(this.#current);
      this.#current = lab;
    }
    this.#group = undefined;
    return this.#current;
  }

  redo(): Lab {
    const lab = this.#future.pop();
    if (lab) {
      this.#past.push(this.#current);
      this.#current = lab;
    }
    this.#group = undefined;
    return this.#current;
  }
}
