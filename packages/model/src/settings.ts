import data from "../../../data/settings.json" with { type: "json" };
import { COMMON, type PropDefinition, propSchema } from "./registry.ts";
import type { Level, Scene, Value } from "./schema.ts";

export interface Setting {
  readonly prop: PropDefinition;
  /** Changes only what is shown. The engines do not get it. */
  readonly view: boolean;
}

/** These change results. All others only change what is shown. */
const FOR_ENGINES = new Set(["protectParts", "logicVoltage", "wiredLogicSupply"]);

const bySubject = new Map(
  Object.entries(data).map(([subject, settings]) => [
    subject,
    Object.fromEntries(
      Object.entries(settings).map(([name, prop]): [string, Setting] => [
        name,
        { prop: propSchema.parse(prop), view: !FOR_ENGINES.has(name) },
      ]),
    ),
  ]),
);

/** The settings that a scene of this subject can have. */
export function settingsOf(subject: string): Readonly<Record<string, Setting>> {
  return { ...bySubject.get(subject), ...bySubject.get(COMMON) };
}

/** The value of a setting, or its usual value if the scene does not have one. */
export function settingOf(scene: Scene, name: string, level?: Level): Value | undefined {
  const known = settingsOf(scene.subject);
  if (scene.settings[name] !== undefined) return scene.settings[name];
  // Beginners see pictures unless the author has decided otherwise.
  if (name === "view" && level === "starter") return "picture";
  return Object.hasOwn(known, name) ? known[name]?.prop.default : undefined;
}
