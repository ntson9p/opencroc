import { Inflate, zipSync } from "fflate";
import { LabError } from "./errors.ts";

const damaged = () => new LabError("file.damaged", "The file is damaged or is not a lab.");
const tooLarge = () => new LabError("file.tooLarge", "The file is too large.");

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, byte) => {
  let crc = byte;
  for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  return crc;
});

/** Finds every change of up to 32 neighbouring bits, and nearly all others. */
export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = (crc >>> 8) ^ (CRC_TABLE[(crc ^ byte) & 255] ?? 0);
  return ~crc >>> 0;
}

/**
 * Unpacks data, but stops as soon as it grows past `limit`. A tiny file can
 * otherwise unpack to gigabytes and freeze the browser.
 */
export function inflate(data: Uint8Array, limit: number): Uint8Array {
  const pieces: Uint8Array[] = [];
  let size = 0;
  let finished = false;
  const stream = new Inflate((piece, final) => {
    size += piece.length;
    if (size > limit) throw tooLarge();
    pieces.push(piece);
    finished = final;
  });
  const STEP = 4096;
  try {
    for (let at = 0; at < data.length; at += STEP) {
      stream.push(data.subarray(at, at + STEP), at + STEP >= data.length);
    }
  } catch (error) {
    throw error instanceof LabError ? error : damaged();
  }
  if (!finished) throw damaged();
  const whole = new Uint8Array(size);
  let at = 0;
  for (const piece of pieces) {
    whole.set(piece, at);
    at += piece.length;
  }
  return whole;
}

/**
 * Reads a ZIP file. fflate can do this too, but it trusts the sizes written in
 * the file and ignores checksums, so damage could go unnoticed.
 */
export function unzip(
  file: Uint8Array,
  limits: { entries: number; bytes: number },
): Map<string, Uint8Array> {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const end = findEnd(view);
  const count = view.getUint16(end + 10, true);
  if (count > limits.entries) throw tooLarge();

  const entries = new Map<string, Uint8Array>();
  let left = limits.bytes;
  let at = view.getUint32(end + 16, true);
  try {
    for (let i = 0; i < count; i += 1) {
      if (view.getUint32(at, true) !== 0x02014b50) throw damaged();
      const method = view.getUint16(at + 10, true);
      const crc = view.getUint32(at + 16, true);
      const packedSize = view.getUint32(at + 20, true);
      const nameLength = view.getUint16(at + 28, true);
      const header = view.getUint32(at + 42, true);
      const name = new TextDecoder().decode(file.subarray(at + 46, at + 46 + nameLength));
      at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);

      const start =
        header + 30 + view.getUint16(header + 26, true) + view.getUint16(header + 28, true);
      const packed = file.subarray(start, start + packedSize);
      if (packed.length !== packedSize || entries.has(name)) throw damaged();
      if (method !== 0 && method !== 8) throw damaged();
      const data = method === 0 ? packed.slice() : inflate(packed, left);
      if (data.length > left) throw tooLarge();
      if (crc32(data) !== crc) throw damaged();
      left -= data.length;
      entries.set(name, data);
    }
  } catch (error) {
    // Reading outside the file throws a RangeError.
    throw error instanceof LabError ? error : damaged();
  }
  return entries;
}

function findEnd(view: DataView): number {
  const last = view.byteLength - 22;
  for (let at = last; at >= 0 && at >= last - 65535; at -= 1) {
    if (view.getUint32(at, true) === 0x06054b50) return at;
  }
  throw damaged();
}

/** Writes a ZIP file. The date is fixed, so equal contents give equal files. */
export function zip(entries: ReadonlyMap<string, Uint8Array>): Uint8Array {
  const names = [...entries.keys()].sort();
  const files = Object.fromEntries(names.map((name) => [name, entries.get(name) as Uint8Array]));
  return zipSync(files, { level: 9, mtime: "2000-01-01T00:00:00" });
}
