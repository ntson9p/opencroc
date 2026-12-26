import { LabError, type LabFile, MAX_FILE_BYTES, openLab, packLab } from "@lab/model";

/** Lets the user choose a file. Gives `undefined` if nothing was chosen. */
async function choose(accept?: string): Promise<File | undefined> {
  const input = document.createElement("input");
  input.type = "file";
  if (accept) input.accept = accept;
  return new Promise((resolve) => {
    input.addEventListener("change", () => resolve(input.files?.[0]));
    input.addEventListener("cancel", () => resolve(undefined));
    input.click();
  });
}

/** Lets the user choose a lab file. */
export async function chooseFile(): Promise<LabFile | undefined> {
  // There is no filter by type: iPads would grey out ".lab" files.
  const file = await choose();
  if (!file) return undefined;
  if (file.size > MAX_FILE_BYTES) throw new LabError("file.tooLarge", "The file is too large.");
  return openLab(new Uint8Array(await file.arrayBuffer()));
}

/** Wider or higher images are made smaller, in pixels. */
const MOST_PIXELS = 2000;
const KINDS = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" } as const;

export interface ChosenImage {
  readonly data: Uint8Array;
  readonly kind: "png" | "jpg" | "webp";
  readonly width: number;
  readonly height: number;
}

/**
 * What a canvas shows, as a file. `toBlob` would be shorter, but Chrome only does that when
 * the page has nothing else to do. Sometimes people would wait for seven seconds.
 */
export function encoded(canvas: HTMLCanvasElement, wanted: string): Blob {
  const [head = "", data = ""] = canvas.toDataURL(wanted, 0.9).split(",");
  if (!data) throw new LabError("file.noPicture", "This browser could not make the picture.");
  const bytes = Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0));
  // Browsers that cannot write a format write PNG instead.
  return new Blob([bytes], { type: /^data:([^;]*)/.exec(head)?.[1] ?? "" });
}

/**
 * Lets the user choose an image. It is always drawn anew. So the file no longer
 * tells where and when a photo was taken, which must not be shared by accident.
 */
export async function chooseImage(): Promise<ChosenImage | undefined> {
  const file = await choose("image/png,image/jpeg,image/webp");
  if (!file) return undefined;
  const image = new Image();
  image.src = URL.createObjectURL(file);
  try {
    await image.decode();
    const { naturalWidth, naturalHeight } = image;
    const factor = Math.min(MOST_PIXELS / Math.max(naturalWidth, naturalHeight), 1);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(Math.round(naturalWidth * factor), 1);
    canvas.height = Math.max(Math.round(naturalHeight * factor), 1);
    canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
    const wanted = Object.hasOwn(KINDS, file.type) ? file.type : "image/png";
    const blob = encoded(canvas, wanted);
    const kind = KINDS[blob.type as keyof typeof KINDS];
    if (!kind) throw new Error("no image");
    const data = new Uint8Array(await blob.arrayBuffer());
    return { data, kind, width: canvas.width, height: canvas.height };
  } catch {
    throw new LabError("file.invalid", "This file is not an image that can be used.");
  } finally {
    URL.revokeObjectURL(image.src);
  }
}

/** Keeps letters of every language, but nothing that a file system forbids. */
export function fileNameFor(title: string, ending = "lab"): string {
  const plain = title
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}\\/:*?"<>|]/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/^[ .]+|[ .]+$/g, "")
    .slice(0, 80)
    .trim();
  return `${plain || "lab"}.${ending}`;
}

/** Gives a file to the user. */
export function download(data: Uint8Array | string | Blob, name: string, type: string): void {
  const blob = new Blob([data as Uint8Array<ArrayBuffer> | string | Blob], { type });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  // Safari starts the download a moment later.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

export const saveFile = (file: LabFile, title: string): void =>
  download(packLab(file), fileNameFor(title), "application/octet-stream");
