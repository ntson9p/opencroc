import { LabError } from "./errors.ts";
import type { Registry } from "./registry.ts";
import type { Lab, Scene, Value } from "./schema.ts";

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

/** Adds the default values. Refuses scenes with parts that we do not know. */
export function toEngineScene(lab: Lab, scene: Scene, parts: Registry): EngineScene {
  return {
    subject: scene.subject,
    seed: lab.seed,
    settings: scene.settings,
    parts: scene.parts.map((part) => {
      const definition = parts.find(part.type);
      if (!definition) {
        throw new LabError(
          "run.unknownType",
          `"${part.id}" has the unknown type "${part.type}", so this scene cannot run.`,
          { id: part.id, type: part.type },
        );
      }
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
