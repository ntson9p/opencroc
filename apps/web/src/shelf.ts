import type { Translator } from "@lab/bench";
import { checkLab, type LabFile, type LocalText, packLab, withUsedImages, zip } from "@lab/model";
import { forgetLink } from "./address.ts";
import { download, fileNameFor } from "./files.ts";
import { ours } from "./names.ts";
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
  /** After a failure, "failed" stays until something could be stored again. */
  readonly saving: "nothing" | "waiting" | "saved" | "failed";
  /** The entry of the open lab. A new lab gets one with its first change. */
  readonly id: string | undefined;
}

/** Time without changes after which a lab is stored, in milliseconds. */
const PAUSE = 500;
/** After a reload, the old page may need a moment to let go of its lab. */
const PATIENCE = 1000;
const TAB_KEY = ours("lab");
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
  const request = indexedDB.open(ours("labs"), 1);
  request.onupgradeneeded = () => {
    for (const store of STORES) request.result.createObjectStore(store);
  };
  return done(request);
}

/** `crypto.randomUUID` is missing where the app does not come over https. */
const newId = (): string =>
  [...crypto.getRandomValues(new Uint8Array(16))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

const sameLab = (a: LabFile, b: LabFile): boolean => a.lab === b.lab && a.assets === b.assets;

/** Names of images are never used twice, so equal names mean equal images. */
const imagesOf = (file: LabFile): string => [...withUsedImages(file).assets.keys()].join();

/** Only one tab at a time may change a lab. */
interface Hold {
  readonly granted: Promise<boolean>;
  release(): void;
}

/** Reserves a lab for this tab, until it is released or the tab is closed. */
function hold(id: string, patience: number): Hold {
  // Browsers only have this over https. Without it, the last tab wins.
  if (!navigator.locks) return { granted: Promise.resolve(true), release: () => {} };
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const options = patience > 0 ? { signal: AbortSignal.timeout(patience) } : { ifAvailable: true };
  const granted = new Promise<boolean>((resolve) => {
    navigator.locks
      .request(ours(id), options, (lock) => {
        resolve(lock !== null);
        return lock ? released : undefined;
      })
      .catch(() => resolve(false));
  });
  return { granted, release };
}

/**
 * Stores every lab in this browser by itself. Each has its own entry, so
 * nothing replaces anything else. A lab is only open for changes in one tab.
 */
export class Shelf {
  readonly changes = new Listeners();
  readonly #workbench: Workbench;
  /** Missing while the browser has closed it, which it may do at any time. */
  #database: IDBDatabase | undefined;
  #state: ShelfState = { available: false, saving: "nothing", id: undefined };
  /** What is certainly stored, or was open before the first change. */
  #stored: LabFile;
  /** The images that are certainly stored with it, or `undefined` if we cannot be sure. */
  #images: string | undefined;
  /** Whether the open lab has been stored under its number. */
  #kept = false;
  /** What was sent to the database last. It may still refuse. */
  #sent: LabFile;
  #opened: number;
  #timer: ReturnType<typeof setTimeout> | undefined;
  /** Ends when nothing is being written any more. It never fails. */
  #writing: Promise<void> = Promise.resolve();
  /** Labs are opened one after the other. */
  #opening: Promise<void> = Promise.resolve();
  /** This class itself is opening a lab. */
  #showing = false;
  #hold: Hold | undefined;
  /** Tells other tabs which lab was deleted. */
  #news: BroadcastChannel | undefined;

  constructor(workbench: Workbench) {
    this.#workbench = workbench;
    this.#stored = workbench.file;
    this.#sent = this.#stored;
    this.#opened = workbench.getState().opened;
  }

  readonly getState = (): ShelfState => this.#state;

  /** Opens the storage. With `restore`, this tab goes on with the lab it had before. */
  async start(restore: boolean): Promise<void> {
    // People can begin to work before the storage is open.
    const before = this.#workbench.file;
    try {
      await this.#connect();
    } catch {
      return;
    }
    this.#set({ available: true });
    const last = readTab();
    if (restore && last !== undefined) await this.#restore(last, before);
    else storeTab(undefined);
    this.#workbench.changes.subscribe(() => this.#changed());
    this.#changed();
    this.#news = new BroadcastChannel(ours("labs"));
    this.#news.onmessage = ({ data }) => {
      if (data === this.#state.id) this.#forget();
    };
  }

  async #restore(id: string, before: LabFile): Promise<void> {
    const file = await this.#read(id).catch(() => undefined);
    // Somebody who has begun to work in the meantime keeps that. The other lab is in the list.
    const untouched = () => sameLab(before, this.#workbench.file);
    if (!file || !(await this.#show(id, file, PATIENCE, untouched))) storeTab(undefined);
  }

  // ---- The database ----

  /** Tries again for a while, because the browser may still be busy deleting. */
  async #reconnect(): Promise<void> {
    for (const pause of [100, 200, 400, 800]) {
      try {
        return await this.#connect();
      } catch {
        await new Promise((resolve) => setTimeout(resolve, pause));
      }
    }
    await this.#connect();
  }

  async #connect(): Promise<void> {
    const database = await openDatabase();
    this.#database = database;
    // It may be empty now.
    this.#images = undefined;
    // A newer version of the app in another tab may want to change it.
    database.onversionchange = () => database.close();
    database.onclose = () => {
      if (this.#database === database) this.#database = undefined;
      void this.#recover();
    };
  }

  /** Browsers close the database when its data is deleted, and sometimes without a reason. */
  async #recover(): Promise<void> {
    const { id } = this.#state;
    if (id === undefined) return;
    try {
      const known = await this.#use("readonly", (transaction) =>
        done(transaction.objectStore("labs").getKey(id)),
      );
      if (this.#state.id !== id) return;
      const { file } = this.#workbench;
      const changed = !sameLab(file, this.#stored);
      if (known === undefined) this.#forget();
      if (changed) this.#writing = this.#store(file);
    } catch {
      this.#set({ saving: "failed" });
    }
  }

  /** Works with the database, and opens it again if the browser has closed it. */
  async #use<Result>(
    mode: IDBTransactionMode,
    work: (transaction: IDBTransaction) => Promise<Result>,
  ): Promise<Result> {
    if (this.#database) {
      try {
        return await work(this.#database.transaction(STORES, mode));
      } catch (error) {
        const closed = error instanceof DOMException && error.name === "InvalidStateError";
        if (this.#database && !closed) throw error;
      }
    }
    await this.#reconnect();
    return work((this.#database as IDBDatabase).transaction(STORES, mode));
  }

  // ---- The list ----

  /** All stored labs, the last changed one first. */
  async list(): Promise<Entry[]> {
    if (!this.#state.available) return [];
    const entries = await this.#use("readonly", (transaction) =>
      done(transaction.objectStore("entries").getAll()),
    );
    return (entries as Entry[]).sort((a, b) => b.changed - a.changed);
  }

  /**
   * Opens a stored lab. If another tab has it, this one gets a copy. The caller
   * first asks about changes that could not be stored.
   */
  open(id: string): Promise<void> {
    const opened = this.#opening.then(async () => {
      // A second click came before the window was closed.
      if (id === this.#state.id) return;
      const file = await this.#read(id);
      await this.flush();
      await this.#show(id, file, 0);
    });
    this.#opening = opened.catch(() => {});
    return opened;
  }

  /** Returns whether the lab is shown now. */
  async #show(id: string, file: LabFile, patience: number, wanted = () => true): Promise<boolean> {
    const next = hold(id, patience);
    const free = await next.granted;
    if (!wanted()) {
      next.release();
      return false;
    }
    this.#letGo();
    if (free) this.#hold = next;
    forgetLink();
    this.#showing = true;
    this.#workbench.open(file);
    this.#showing = false;
    this.#follow();
    this.#kept = free;
    this.#images = free ? imagesOf(file) : undefined;
    storeTab(free ? id : undefined);
    this.#set({ id: free ? id : undefined, saving: free ? "saved" : "nothing" });
    return true;
  }

  /** Deletes a lab. If it is open in any tab, it stays on the screen there. */
  async remove(id: string): Promise<void> {
    if (id === this.#state.id) this.#forget();
    await this.#use("readwrite", (transaction) => {
      for (const store of STORES) transaction.objectStore(store).delete(id);
      return finished(transaction);
    });
    this.#news?.postMessage(id);
  }

  /** The open lab is no longer stored. With the next change it becomes a new entry. */
  #forget(): void {
    clearTimeout(this.#timer);
    this.#letGo();
    this.#follow();
    storeTab(undefined);
    this.#set({ id: undefined, saving: "nothing" });
  }

  /** What is on the screen now needs no storing. */
  #follow(): void {
    this.#stored = this.#workbench.file;
    this.#sent = this.#stored;
    this.#kept = false;
    this.#images = undefined;
    this.#opened = this.#workbench.getState().opened;
  }

  /**
   * All labs in one ZIP file, for people who want to be safe. Returns the names of
   * those that are missing in it.
   */
  async downloadAll(translator: Translator): Promise<string[]> {
    await this.flush();
    const files = new Map<string, Uint8Array>();
    const missing: string[] = [];
    for (const { id, title } of await this.list()) {
      const name = translator.local(title);
      const base = fileNameFor(name).replace(/\.lab$/, "");
      let free = `${base}.lab`;
      for (let number = 2; files.has(free); number += 1) free = `${base} ${number}.lab`;
      try {
        files.set(free, packLab(await this.#read(id)));
      } catch {
        // A damaged lab must not keep the others from being saved.
        missing.push(name);
      }
    }
    if (files.size > 0) {
      download(zip(files), fileNameFor(translator.text("labs.title"), "zip"), "application/zip");
    }
    return missing;
  }

  async #read(id: string): Promise<LabFile> {
    const [lab, images] = await this.#use("readonly", (transaction) =>
      Promise.all([
        done(transaction.objectStore("labs").get(id)),
        done(transaction.objectStore("images").get(id)),
      ]),
    );
    // An older version of the app, or somebody curious, may have written it.
    return { lab: checkLab(lab), assets: images instanceof Map ? images : new Map() };
  }

  // ---- Following the workbench ----

  #changed(): void {
    if (this.#showing) return;
    if (this.#workbench.getState().opened !== this.#opened) {
      // Another lab was opened from a file or a link, or a new one was made.
      this.#forget();
      return;
    }
    const { saving } = this.#state;
    if (sameLab(this.#workbench.file, this.#sent)) {
      // Everything was taken back before it was stored.
      if (saving === "waiting" || saving === "failed") {
        clearTimeout(this.#timer);
        this.#set({ saving: this.#kept ? "saved" : "nothing" });
      }
      return;
    }
    if (saving !== "waiting" && saving !== "failed") this.#set({ saving: "waiting" });
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => void this.flush(), PAUSE);
  }

  /** Stores what has changed at once. Whether that worked is in the state. */
  flush(): Promise<void> {
    clearTimeout(this.#timer);
    const { file } = this.#workbench;
    if (this.#state.available && !sameLab(file, this.#sent)) this.#writing = this.#store(file);
    return this.#writing;
  }

  async #store(file: LabFile): Promise<void> {
    this.#sent = file;
    let { id } = this.#state;
    if (id === undefined) {
      id = newId();
      this.#hold = hold(id, 0);
      this.#set({ id });
      forgetLink();
    }
    storeTab(id);
    try {
      await this.#write(id, file);
    } catch {
      // The storage is full, for example. The next change tries again.
      if (this.#state.id !== id) return;
      if (this.#sent === file) this.#sent = this.#stored;
      this.#set({ saving: "failed" });
      return;
    }
    if (this.#state.id !== id) return;
    [this.#stored, this.#images, this.#kept] = [file, imagesOf(file), true];
    this.#workbench.markSaved(file);
    if (this.#sent === file) this.#set({ saving: "saved" });
  }

  #write(id: string, file: LabFile): Promise<void> {
    const { lab, assets } = withUsedImages(file);
    const entry: Entry = { id, title: lab.title, changed: Date.now() };
    return this.#use("readwrite", (transaction) => {
      transaction.objectStore("entries").put(entry, id);
      transaction.objectStore("labs").put(lab, id);
      if (this.#images !== imagesOf(file)) transaction.objectStore("images").put(assets, id);
      const written = finished(transaction);
      // Otherwise the browser waits for this page, which may be about to close.
      transaction.commit();
      return written;
    });
  }

  #letGo(): void {
    this.#hold?.release();
    this.#hold = undefined;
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
