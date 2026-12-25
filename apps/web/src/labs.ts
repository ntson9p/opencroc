import type { Lab, LocalText } from "@lab/model";

/** What a new lab begins with. */
export function emptyLab(title: LocalText, subject = "circuit"): Lab {
  return {
    format: "lab",
    version: 1,
    title,
    level: "starter",
    seed: 1,
    scenes: [{ id: "scene1", subject, settings: {}, parts: [], connections: [], displays: [] }],
  };
}
