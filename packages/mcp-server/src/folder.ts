import { randomBytes } from "node:crypto";
import { lstat, mkdir, open, readdir, realpath, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, join, relative, sep } from "node:path";
import { MAX_FILE_BYTES } from "@lab/model";
import { fail } from "./problem.ts";

/** Which kinds of files each action may touch. */
const LABS = [".lab.json", ".lab"] as const;
export const PICTURES = { png: [".png"], svg: [".svg"] } as const;

export interface Folder {
  /** Reads a lab. */
  read(file: string): Promise<Uint8Array>;
  /** Writes a lab or a picture. An existing file is only replaced if `overwrite` is true. */
  write(file: string, data: Uint8Array | string, options: WriteOptions): Promise<void>;
}

export interface WriteOptions {
  readonly endings: readonly string[];
  readonly overwrite: boolean;
}

export const LAB_ENDINGS: readonly string[] = LABS;

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code;

/** Checks a name without looking at the disk. Gives its pieces. */
function piecesOf(file: string, endings: readonly string[]): string[] {
  const shown = JSON.stringify(file.slice(0, 100));
  const pieces = file.split("/");
  // biome-ignore lint/suspicious/noControlCharactersInRegex: such characters are what we look for.
  const isOdd = /[\\:*?"<>|\u0000-\u001f\u007f]/.test(file) || file.length > 200;
  // Windows ignores dots and spaces at the end, and has names that are devices.
  const isTrap = (piece: string) =>
    /[. ]$/.test(piece) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(piece);
  if (file === "" || isOdd || pieces.some((piece) => piece === "" || isTrap(piece))) {
    fail(
      `The file name ${shown} is not possible. Use a name inside the chosen folder, such as "lamps.lab.json" or "week 3/lamps.lab.json".`,
    );
  }
  const last = pieces.at(-1) ?? "";
  if (!endings.some((ending) => last.endsWith(ending) && last.length > ending.length)) {
    fail(`The file name ${shown} must end in ${endings.join(" or ")}.`);
  }
  return pieces;
}

/** Windows and macOS find a file also if its name was written a little differently. */
const isSame = (one: string, other: string) =>
  one.normalize().toLowerCase() === other.normalize().toLowerCase();

/** Writes a new file, or nothing at all. */
async function create(place: string, data: Uint8Array | string): Promise<void> {
  const handle = await open(place, "wx");
  try {
    await handle.writeFile(data);
    await handle.sync();
  } catch (error) {
    await rm(place, { force: true });
    throw error;
  } finally {
    await handle.close();
  }
}

/** Gives access to the files of one folder, and to nothing else. */
export async function openFolder(path: string): Promise<Folder> {
  const root = await realpath(path).catch(() => {
    throw new Error(`The folder "${path}" does not exist.`);
  });
  if (!(await stat(root)).isDirectory()) throw new Error(`"${path}" is not a folder.`);

  /** Refuses everything that leads out of the folder. `place` must exist. */
  const inside = async (place: string, file: string): Promise<string> => {
    const real = await realpath(place);
    const way = relative(root, real);
    if (
      way === ".." ||
      way.startsWith(`..${sep}`) ||
      join(root, way) !== real ||
      !isSame(real, place)
    ) {
      fail(`"${file}" leads out of the chosen folder, or through a link. Use another name.`);
    }
    return real;
  };

  /**
   * Where a file is, or would be. An "à" may be stored as one character or as two, which
   * nobody can see, and most systems take these for different names.
   */
  const placeOf = async (file: string, endings: readonly string[]): Promise<string> => {
    let at = root;
    for (const piece of piecesOf(file, endings)) {
      const next = join(at, piece);
      const isThere = await lstat(next).then(
        () => true,
        () => false,
      );
      const names = isThere ? [] : await readdir(at).catch(() => []);
      const twin = names.find((name) => name.normalize() === piece.normalize());
      at = twin === undefined ? next : join(at, twin);
      // Nothing behind a link is even looked at.
      if (isThere || twin !== undefined) await inside(at, file);
    }
    return at;
  };

  return {
    async read(file) {
      try {
        const place = await placeOf(file, LABS);
        const real = await inside(place, file);
        const handle = await open(real, "r");
        try {
          const about = await handle.stat();
          if (!about.isFile()) fail(`"${file}" is not a file.`);
          if (about.size > MAX_FILE_BYTES) fail(`"${file}" is larger than 20 MB.`);
          return await handle.readFile();
        } finally {
          await handle.close();
        }
      } catch (error) {
        if (codeOf(error) === undefined) throw error;
        return fail(
          codeOf(error) === "ENOENT"
            ? `There is no file "${file}" in the chosen folder. Ask the user for its name.`
            : `"${file}" cannot be read (${codeOf(error)}).`,
        );
      }
    },

    async write(file, data, { endings, overwrite }) {
      try {
        const place = await placeOf(file, endings);
        const folder = dirname(place);
        // Step by step, so that no folder is made behind a link.
        let at = root;
        for (const piece of relative(root, folder).split(sep).filter(Boolean)) {
          at = join(at, piece);
          await mkdir(at).catch((error) => {
            if (codeOf(error) !== "EEXIST") throw error;
          });
          await inside(at, file);
        }
        const old = await realpath(place).catch(() => undefined);
        if (old !== undefined) {
          await inside(place, file);
          if (!(await stat(place)).isFile()) fail(`"${file}" is not a file.`);
        }
        if (!overwrite) {
          // The system refuses this if there is a file, also one that was not there just now.
          await create(place, data).catch((error) => {
            if (codeOf(error) !== "EEXIST") throw error;
            fail(
              `The file "${file}" exists already. Choose another name, or use "overwrite": true if the user agrees.`,
            );
          });
          return;
        }
        // First to another file, so that a full disk never destroys the old one.
        const next = join(folder, `.${basename(place)}.${randomBytes(6).toString("hex")}.tmp`);
        await create(next, data);
        await rename(next, place).catch(async (error) => {
          await rm(next, { force: true });
          throw error;
        });
      } catch (error) {
        if (codeOf(error) === undefined) throw error;
        fail(`"${file}" cannot be written (${codeOf(error)}).`);
      }
    },
  };
}
