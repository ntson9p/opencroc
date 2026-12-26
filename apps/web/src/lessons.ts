import { checkLab, type Lab, type Level } from "@lab/model";
import order from "../../../lessons/order.json" with { type: "json" };

/** Labs from the folder "lessons". They are only loaded when somebody asks for them. */
const FILES = import.meta.glob<unknown>("../../../lessons/*.lab.json", {
  eager: true,
  import: "default",
});

const LEVELS: readonly Level[] = ["starter", "standard", "advanced"];

/** "Physics 1: 4.1" and "Physics 1: 4.2" become "Physics 1: 4.1, 4.2". */
export function shortSections(sections: readonly string[]): string[] {
  const bySyllabus = new Map<string, string[]>();
  for (const section of sections) {
    const end = section.lastIndexOf(": ");
    const [name, number] =
      end < 0 ? [section, ""] : [section.slice(0, end), section.slice(end + 2)];
    bySyllabus.set(name, [...(bySyllabus.get(name) ?? []), ...(number ? [number] : [])]);
  }
  return [...bySyllabus].map(([name, numbers]) =>
    numbers.length > 0 ? `${name}: ${numbers.join(", ")}` : name,
  );
}

export interface Lesson {
  readonly lab: Lab;
  /** Where it belongs in syllabuses. */
  readonly sections: readonly string[];
}

/** The activities of each level, in the order in which they build on each other. */
export const lessons = (): { level: Level; labs: readonly Lesson[] }[] =>
  LEVELS.map((level) => ({
    level,
    labs: order[level].map((name) => {
      const lab = checkLab(FILES[`../../../lessons/${name}.lab.json`]);
      return { lab, sections: shortSections(lab.activity?.syllabus ?? []) };
    }),
  }));
