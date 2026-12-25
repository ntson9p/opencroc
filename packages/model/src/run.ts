import { LabError } from "./errors.ts";
import { COMMON, type Registry } from "./registry.ts";
import type { Lab, Scene, Value } from "./schema.ts";
import { settingsOf } from "./settings.ts";

/** What an engine receives: one scene with every property filled in. */
export interface EngineScene {
  readonly subject: string;
  readonly seed: number;
  readonly settings: Readonly<Record<string, Value>>;
  readonly parts: readonly {
    readonly id: string;
    readonly type: string;
    readonly props: Readonly<Record<string, Value>>;
  }[];
  readonly connections: Scene["connections"];
}

/** Only what changes a result. How a scene is shown does not concern an engine. */
function engineSettings({ subject, settings }: Scene): Record<string, Value> {
  const known = settingsOf(subject);
  const counts = ([name]: [string, Value]) => !(Object.hasOwn(known, name) && known[name]?.view);
  return Object.fromEntries(Object.entries(settings).filter(counts));
}

/** Leaves out texts, controls and such, and adds the default values. Refuses scenes with parts that we do not know. */
export function toEngineScene(lab: Lab, scene: Scene, parts: Registry): EngineScene {
  return {
    subject: scene.subject,
    seed: lab.seed,
    settings: engineSettings(scene),
    parts: scene.parts.flatMap((part) => {
      const definition = parts.find(part.type);
      if (!definition) {
        throw new LabError(
          "run.unknownType",
          `"${part.id}" has the unknown type "${part.type}", so this scene cannot run.`,
          { id: part.id, type: part.type },
        );
      }
      if (definition.subject === COMMON) return [];
      const defaults = Object.entries(definition.props).map(([name, prop]) => [name, prop.default]);
      return {
        id: part.id,
        type: definition.type,
        props: { ...Object.fromEntries(defaults), ...part.props },
      };
    }),
    connections: scene.connections,
  };
}
