import { LabError } from "./errors.ts";
import { describeIssue, type Lab, labSchema } from "./schema.ts";

const MAX_DEPTH = 16;
/** These names have a special meaning in JavaScript and never occur in a real lab. */
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function checkPlainData(value: unknown, depth = 0): void {
  if (depth > MAX_DEPTH) throw new LabError("file.invalid", "The data is nested too deeply.");
  if (typeof value === "number" && !Number.isFinite(value)) {
    throw new LabError("file.invalid", "A number is too large.");
  }
  if (typeof value !== "object" || value === null) return;
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new LabError("file.invalid", `The name "${key}" is not allowed.`);
    }
    checkPlainData((value as Record<string, unknown>)[key], depth + 1);
  }
}

function invalid(detail: string): LabError {
  return new LabError("file.invalid", `The lab is not valid: ${detail}`, { detail });
}

const partOf = (end: string) => end.slice(0, end.indexOf("."));

/** Rules that a schema cannot express: names are unique and point to something. */
function checkReferences(lab: Lab): void {
  const sceneIds = new Set<string>();
  for (const scene of lab.scenes) {
    if (sceneIds.has(scene.id)) throw invalid(`two scenes are called "${scene.id}"`);
    sceneIds.add(scene.id);

    const ids = new Set<string>();
    for (const { id } of [...scene.parts, ...scene.displays]) {
      if (ids.has(id)) throw invalid(`scene "${scene.id}" uses the name "${id}" twice`);
      ids.add(id);
    }
    const parts = new Set(scene.parts.map((part) => part.id));
    const ends = [
      ...scene.connections.flat(),
      ...scene.displays.flatMap((display) => [
        ...(display.x === undefined || display.x === "time" ? [] : [display.x]),
        ...display.y,
      ]),
    ];
    for (const end of ends) {
      if (!parts.has(partOf(end))) {
        throw invalid(`"${end}" in scene "${scene.id}" points to a part that does not exist`);
      }
    }
  }
}

/**
 * Checks data of unknown origin. Returns the same object, so nothing is
 * reordered or lost, or throws a `LabError`.
 */
export function checkLab(data: unknown): Lab {
  checkPlainData(data);
  const head = data as { format?: unknown; version?: unknown } | null;
  if (typeof head !== "object" || head === null || head.format !== "lab") {
    throw new LabError("file.notALab", "This is not a lab file.");
  }
  if (typeof head.version === "number" && head.version > 1) {
    throw new LabError("file.newer", "This lab was made with a newer version of the app.");
  }
  const result = labSchema.safeParse(data);
  if (!result.success) throw invalid(describeIssue(result.error));
  const lab = data as Lab;
  checkReferences(lab);
  return lab;
}

export function parseLab(text: string): Lab {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new LabError("file.damaged", "The file is damaged or is not a lab.");
  }
  return checkLab(data);
}

/** The text stored in files. Opening and saving again gives the same text. */
export function formatLab(lab: Lab): string {
  return `${JSON.stringify(lab, null, 2)}\n`;
}
