import type { Level } from "@lab/model";

/** Labs from the folder "lessons". They are only loaded when somebody asks for them. */
const FILES = import.meta.glob<unknown>("../../../lessons/*.lab.json", {
  eager: true,
  import: "default",
});

const LEVELS: readonly Level[] = ["starter", "standard", "advanced"];

/** Whether a lesson for beginners comes before one for others. */
export const byLevel = (a: { level: Level }, b: { level: Level }): number =>
  LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level);

export const lessons: readonly unknown[] = Object.values(FILES);
