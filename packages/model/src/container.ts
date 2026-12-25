import { LabError } from "./errors.ts";
import { formatLab, parseLab } from "./parse.ts";
import { ASSET_NAME, type Lab } from "./schema.ts";
import { unzip, zip } from "./zip.ts";

export const MAX_FILE_BYTES = 20 * 1024 * 1024;
const LAB_NAME = "lab.json";

/** A lab with its images. Images are stored by name, such as `assets/photo.png`. */
export interface LabFile {
  readonly lab: Lab;
  readonly assets: ReadonlyMap<string, Uint8Array>;
}

/**
 * The lab with only those images that it shows. Images stay in memory as long as
 * their removal can be undone, but nobody expects a removed photo to be sent along.
 */
export function withUsedImages(file: LabFile): LabFile {
  if (file.assets.size === 0) return file;
  // Newer versions of the app may use images in places that this one does not know.
  const text = JSON.stringify(file.lab);
  const kept = [...file.assets].filter(([name]) => text.includes(JSON.stringify(name)));
  return { lab: file.lab, assets: new Map(kept) };
}

const startsWith = (data: Uint8Array, bytes: readonly number[], at = 0) =>
  bytes.every((byte, i) => data[at + i] === byte);

/** Looks at the contents, because the name of a file proves nothing. */
function isImage(name: string, data: Uint8Array): boolean {
  if (name.endsWith(".png")) return startsWith(data, [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]);
  if (name.endsWith(".jpg")) return startsWith(data, [0xff, 0xd8, 0xff]);
  return (
    startsWith(data, [0x52, 0x49, 0x46, 0x46]) && startsWith(data, [0x57, 0x45, 0x42, 0x50], 8)
  );
}

function checkAsset(name: string, data: Uint8Array): void {
  if (!ASSET_NAME.test(name) || !isImage(name, data)) {
    const detail = `"${name}" is not a PNG, JPEG or WebP image`;
    throw new LabError("file.invalid", `The lab is not valid: ${detail}`, { detail });
  }
}

function decode(data: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    throw new LabError("file.damaged", "The file is damaged or is not a lab.");
  }
}

/** Makes a `.lab` file. */
export function packLab(content: LabFile): Uint8Array {
  const { lab, assets } = withUsedImages(content);
  for (const [name, data] of assets) checkAsset(name, data);
  const file = zip(new Map([...assets, [LAB_NAME, new TextEncoder().encode(formatLab(lab))]]));
  if (file.length > MAX_FILE_BYTES) {
    throw new LabError("file.tooLarge", "The lab is too large to save. Remove some images.");
  }
  return file;
}

/** Opens a `.lab` or `.lab.json` file of unknown origin. */
export function openLab(file: Uint8Array): LabFile {
  if (file.length > MAX_FILE_BYTES) throw new LabError("file.tooLarge", "The file is too large.");
  if (!startsWith(file, [0x50, 0x4b])) return { lab: parseLab(decode(file)), assets: new Map() };

  const assets = unzip(file, { entries: 200, bytes: 2 * MAX_FILE_BYTES });
  const json = assets.get(LAB_NAME);
  if (!json) throw new LabError("file.notALab", "This is not a lab file.");
  assets.delete(LAB_NAME);
  for (const [name, data] of assets) {
    // Ordinary ZIP programs also store the folder itself.
    if (name.endsWith("/") && data.length === 0) assets.delete(name);
    else checkAsset(name, data);
  }
  return { lab: parseLab(decode(json)), assets };
}
