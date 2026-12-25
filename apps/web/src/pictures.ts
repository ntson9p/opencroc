import type { Picture } from "@lab/render";
import { Listeners, type Workbench } from "./workbench.ts";

const KINDS: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
};

const typeOf = (name: string) => KINDS[name.split(".").at(-1) ?? ""] ?? "";

interface Loaded {
  readonly data: Uint8Array;
  readonly url: string;
  picture: Picture | undefined;
}

/** Decodes the images of the open lab, so that they can be drawn and shown. */
export class Pictures {
  /** A picture is ready. */
  readonly changes = new Listeners();
  readonly #workbench: Workbench;
  readonly #loaded = new Map<string, Loaded>();

  constructor(workbench: Workbench) {
    this.#workbench = workbench;
  }

  /** The picture, or nothing while it is still being decoded. */
  find(name: string): Picture | undefined {
    return this.#load(name)?.picture;
  }

  /** An address for `<img>`. */
  address(name: string): string | undefined {
    return this.#load(name)?.url;
  }

  /** The picture as text, for files that must not depend on anything else. */
  embedded(name: string): string {
    const data = this.#workbench.file.assets.get(name);
    if (!data) return "";
    let bytes = "";
    // In pieces, because functions cannot take a million arguments.
    for (let at = 0; at < data.length; at += 8192) {
      bytes += String.fromCharCode(...data.subarray(at, at + 8192));
    }
    return `data:${typeOf(name)};base64,${btoa(bytes)}`;
  }

  #load(name: string): Loaded | undefined {
    const data = this.#workbench.file.assets.get(name);
    const old = this.#loaded.get(name);
    if (old && old.data === data) return old;
    if (old) URL.revokeObjectURL(old.url);
    this.#loaded.delete(name);
    if (!data) return undefined;
    const blob = new Blob([data as Uint8Array<ArrayBuffer>], { type: typeOf(name) });
    const url = URL.createObjectURL(blob);
    const entry: Loaded = { data, url, picture: undefined };
    this.#loaded.set(name, entry);
    const image = new Image();
    image.src = url;
    image.decode().then(
      () => {
        entry.picture = { source: image, address: url };
        this.changes.notify();
      },
      // A broken image is drawn as an empty frame.
      () => {},
    );
    return entry;
  }
}
