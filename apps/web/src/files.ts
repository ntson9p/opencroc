import { LabError, type LabFile, MAX_FILE_BYTES, openLab, packLab } from "@lab/model";

/** Lets the user choose a lab file. Gives `undefined` if nothing was chosen. */
export async function chooseFile(): Promise<LabFile | undefined> {
  // There is no filter by type: iPads would grey out ".lab" files.
  const input = document.createElement("input");
  input.type = "file";
  const file = await new Promise<File | undefined>((resolve) => {
    input.addEventListener("change", () => resolve(input.files?.[0]));
    input.addEventListener("cancel", () => resolve(undefined));
    input.click();
  });
  if (!file) return undefined;
  if (file.size > MAX_FILE_BYTES) throw new LabError("file.tooLarge", "The file is too large.");
  return openLab(new Uint8Array(await file.arrayBuffer()));
}

/** Keeps letters of every language, but nothing that a file system forbids. */
export function fileNameFor(title: string): string {
  const plain = title
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}\\/:*?"<>|]/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/^[ .]+|[ .]+$/g, "")
    .slice(0, 80)
    .trim();
  return `${plain || "lab"}.lab`;
}

export function saveFile(file: LabFile, title: string): void {
  const blob = new Blob([packLab(file) as Uint8Array<ArrayBuffer>], {
    type: "application/octet-stream",
  });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = fileNameFor(title);
  link.click();
  // Safari starts the download a moment later.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
