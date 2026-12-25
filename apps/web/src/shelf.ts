import { checkLab, type Lab, type LabFile, type LocalText, packLab, zip } from "@lab/model";
import { download, fileNameFor } from "./files.ts";
import type { Translator } from "./i18n.ts";
import { Listeners, type Workbench } from "./workbench.ts";

/** One line in the list "My labs". */
export interface Entry {
  readonly id: string;
  readonly title: LocalText;
  /** When it was last changed, in milliseconds since 1970. */
  readonly changed: number;
}

export interface ShelfState {
  /** False if this browser does not let us store anything. */
  readonly available: boolean;
  readonly saving: "nothing" | "waiting" | "saved" | "failed";
  /** The entry of the open lab. A new lab gets one with its first change. */
  readonly id: string | undefined;
}

/** Time without changes after which a lab is stored, in milliseconds. */
const PAUSE = 500;
const TAB_KEY = "lab";
const STORES = ["entries", "labs", "images"] as const;

/** Turns the events of a database request into a promise. */
const done = <Result>(request: IDBRequest<Result>): Promise<Result> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const finished = (transaction: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
    transaction.onerror = () => reject(transaction.error);
  });

function openDatabase(): Promise<IDBDatabase> {
  const request = indexedDB.open("labs", 1);
  request.onupgradeneeded = () => {
    for (const store of STORES) request.result.createObjectStore(store);
  };
  return done(request);
}

/**
 * Stores every lab in this browser by itself. Each has its own entry, so
 * nothing replaces anything else. A lab is only open for changes in one tab.
 */
export class Shelf {
  readonly changes = new Listeners();
  readonly #workbench: Workbench;
  #database: IDBDatabase | undefined;
  #state: ShelfState = { available: false, saving: "nothing", id: undefined };
  /** What was stored last, or was open before the first change. */
  #known: LabFile;
  #opened: number;
  #timer: ReturnType<typeof setTimeout> | undefined;
  /** Writing goes on. The next change waits for it. */
  #writing: Promise<void> = Promise.resolve();
  /** This class itself is opening a lab. */
  #showing = false;
  /** Tells other tabs that the lab is free again. */
  #release: (() => void) | undefined;

  constructor(workbench: Workbench) {
    this.#workbench = workbench;
    this.#known = workbench.file;
    this.#opened = workbench.getState().opened;
  }

  readonly getState = (): ShelfState => this.#state;

  /** Opens the storage. With `restore`, this tab goes on with the lab it had before. */
  async start(restore: boolean): Promise<void> {
    try {
      this.#database = await openDatabase();
    } catch {
      return;
    }
    this.#set({ available: true });
    const last = readTab();
    if (restore && last !== undefined) await this.#restore(last);
    else storeTab(undefined);
    this.#workbench.changes.subscribe(() => this.#changed());
    this.#changed();
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") void this.flush();
    });
    addEventListener("pagehide", () => void this.flush());
  }

  async #restore(id: string): Promise<void> {
    // After a reload, the old page may need a moment to let go.
    const file = await this.#read(id).catch(() => undefined);
    if (file) await this.#show(id, file, 1000);
  }

  async list(): Promise<Entry[]> {
    if (!this.#database) return [];
    const store = this.#database.transaction("entries").objectStore("entries");
    const entries = (await done(store.getAll())) as Entry[];
    return entries.sort((a, b) => b.changed - a.changed);
  }

  /** Opens a stored lab. If another tab has it, this one gets a copy. */
  async open(id: string): Promise<void> {
    await this.flush();
    const file = await this.#read(id);
    await this.#show(id, file, 0);
  }

  async #show(id: string, file: LabFile, patience: number): Promise<void> {
    this.#letGo();
    const free = await this.#hold(id, patience);
    this.#showing = true;
    this.#workbench.open(file);
    this.#showing = false;
    this.#known = this.#workbench.file;
    this.#opened = this.#workbench.getState().opened;
    storeTab(free ? id : undefined);
    this.#set({ id: free ? id : undefined, saving: free ? "saved" : "nothing" });
  }

  async remove(id: string): Promise<void> {
    if (!this.#database) return;
    if (id === this.#state.id) {
      // The open lab stays on the screen. It is stored again after the next change.
      clearTimeout(this.#timer);
      this.#letGo();
      this.#known = this.#workbench.file;
      this.#set({ id: undefined, saving: "nothing" });
      storeTab(undefined);
    }
    const transaction = this.#database.transaction(STORES, "readwrite");
    for (const store of STORES) transaction.objectStore(store).delete(id);
    await finished(transaction);
  }

  /** All labs in one ZIP file, for people who want to be safe. */
  async downloadAll(translator: Translator): Promise<void> {
    await this.flush();
    const files = new Map<string, Uint8Array>();
    for (const { id, title } of await this.list()) {
      const base = fileNameFor(translator.local(title)).replace(/\.lab$/, "");
      let name = `${base}.lab`;
      for (let number = 2; files.has(name); number += 1) name = `${base} ${number}.lab`;
      // A damaged lab must not keep the others from being saved.
      const file = await this.#read(id).catch(() => undefined);
      if (file) files.set(name, packLab(file));
    }
    download(zip(files), fileNameFor(translator.text("labs.title"), "zip"), "application/zip");
  }

  async #read(id: string): Promise<LabFile> {
    if (!this.#database) throw new Error("no storage");
    const transaction = this.#database.transaction(["labs", "images"]);
    const [lab, images] = await Promise.all([
      done(transaction.objectStore("labs").get(id)),
      done(transaction.objectStore("images").get(id)),
    ]);
    // An older version of the app, or somebody curious, may have written it.
    return { lab: checkLab(lab), assets: images instanceof Map ? images : new Map() };
  }

  // ---- Following the workbench ----

  #changed(): void {
    if (this.#showing) return;
    const { opened } = this.#workbench.getState();
    const { file } = this.#workbench;
    if (opened !== this.#opened) {
      // Another lab was opened from a file or a link, or a new one was made.
      this.#opened = opened;
      this.#known = file;
      this.#letGo();
      storeTab(undefined);
      this.#set({ id: undefined, saving: "nothing" });
      return;
    }
    if (file.lab === this.#known.lab && file.assets === this.#known.assets) {
      // Everything was taken back before it was stored.
      if (this.#state.saving === "waiting") {
        clearTimeout(this.#timer);
        this.#set({ saving: this.#state.id === undefined ? "nothing" : "saved" });
      }
      return;
    }
    if (this.#state.saving !== "waiting") this.#set({ saving: "waiting" });
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => void this.flush(), PAUSE);
  }

  /** Stores what has changed at once. */
  async flush(): Promise<void> {
    clearTimeout(this.#timer);
    if (!this.#database) return;
    const file = this.#workbench.file;
    if (file.lab === this.#known.lab && file.assets === this.#known.assets) return this.#writing;
    const known = this.#known;
    this.#known = file;
    const id = this.#state.id ?? crypto.randomUUID();
    const isNew = this.#state.id === undefined;
    if (isNew) {
      this.#set({ id });
      storeTab(id);
      void this.#hold(id, 0);
      // The address would bring back the lab as it was shared.
      if (location.hash) history.replaceState(null, "", location.pathname + location.search);
    }
    const write = this.#write(id, file, isNew || file.assets !== known.assets);
    this.#writing = write;
    try {
      await write;
      if (this.#state.id !== id) return;
      this.#workbench.markSaved(file);
      if (this.#known === file) this.#set({ saving: "saved" });
    } catch {
      // The storage is full, for example. The next change tries again.
      if (this.#known === file) this.#known = known;
      this.#set({ saving: "failed" });
    }
  }

  #write(id: string, { lab, assets }: LabFile, withImages: boolean): Promise<void> {
    if (!this.#database) return Promise.reject(new Error("no storage"));
    const transaction = this.#database.transaction(STORES, "readwrite");
    const entry: Entry = { id, title: lab.title, changed: Date.now() };
    transaction.objectStore("entries").put(entry, id);
    transaction.objectStore("labs").put(lab satisfies Lab, id);
    if (withImages) transaction.objectStore("images").put(new Map(assets), id);
    const written = finished(transaction);
    // Otherwise the browser waits for this page, which may be about to close.
    transaction.commit();
    return written;
  }

  /** Reserves a lab for this tab. Returns whether that was possible. */
  #hold(id: string, patience: number): Promise<boolean> {
    // Without this feature of the browser, the last tab wins.
    if (!navigator.locks) return Promise.resolve(true);
    return new Promise((resolve) => {
      const options =
        patience > 0 ? { signal: AbortSignal.timeout(patience) } : { ifAvailable: true };
      navigator.locks
        .request(`lab ${id}`, options, (lock) => {
          if (!lock) {
            resolve(false);
            return undefined;
          }
          resolve(true);
          return new Promise<void>((release) => {
            this.#release = release;
          });
        })
        .catch(() => resolve(false));
    });
  }

  #letGo(): void {
    this.#release?.();
    this.#release = undefined;
  }

  #set(change: Partial<ShelfState>): void {
    this.#state = { ...this.#state, ...change };
    this.changes.notify();
  }
}

/** A tab remembers its lab, so that nothing is lost when the page is loaded again. */
function readTab(): string | undefined {
  try {
    return sessionStorage.getItem(TAB_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

function storeTab(id: string | undefined): void {
  try {
    if (id === undefined) sessionStorage.removeItem(TAB_KEY);
    else sessionStorage.setItem(TAB_KEY, id);
  } catch {
    // Without it, the lab is still in the list.
  }
}
