import { deflateSync } from "fflate";
import type { LabFile } from "./container.ts";
import { LabError } from "./errors.ts";
import { parseLab } from "./parse.ts";
import type { Lab } from "./schema.ts";
import { inflate } from "./zip.ts";

export const MAX_LINK_CHARS = 8000;
const PREFIX = "#lab=1.";

const damaged = () => new LabError("link.damaged", "The link is incomplete or damaged.");

function toBase64Url(data: Uint8Array): string {
  let text = "";
  for (const byte of data) text += String.fromCharCode(byte);
  return btoa(text).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) throw damaged();
  try {
    const bytes = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
    return Uint8Array.from(bytes, (char) => char.charCodeAt(0));
  } catch {
    throw damaged();
  }
}

/**
 * The part of an address after "#". Browsers never send it to a server, so a
 * shared lab stays between the people who have the link.
 */
export function labToHash({ lab, assets }: LabFile): string {
  if (assets.size > 0) {
    throw new LabError("link.hasImages", "A lab with images cannot be a link. Send the file.");
  }
  const json = new TextEncoder().encode(JSON.stringify(lab));
  const hash = PREFIX + toBase64Url(deflateSync(json, { level: 9 }));
  if (hash.length > MAX_LINK_CHARS) {
    throw new LabError("link.tooLong", "This lab is too large for a link. Send the file.");
  }
  return hash;
}

/** Returns `undefined` if the address holds no lab. */
export function hashToLab(hash: string): Lab | undefined {
  if (!hash.startsWith("#lab=")) return undefined;
  if (!hash.startsWith(PREFIX)) {
    throw new LabError("file.newer", "This link was made with a newer version of the app.");
  }
  if (hash.length > MAX_LINK_CHARS) throw damaged();
  const data = fromBase64Url(hash.slice(PREFIX.length));
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(inflate(data, 8 * 1024 * 1024));
  } catch {
    throw damaged();
  }
  return parseLab(text);
}
