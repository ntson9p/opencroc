import { SceneWords } from "@lab/bench";
import type { RunnerState } from "@lab/engine-client";
import type { Scene } from "@lab/model";
import { createContext, useContext, useMemo, useSyncExternalStore } from "react";
import type { Bench } from "./bench.ts";
import { useTranslator } from "./i18n.ts";
import type { Pictures } from "./pictures.ts";
import type { Shelf } from "./shelf.ts";

import type { Listeners, Workbench } from "./workbench.ts";

export interface Tools {
  readonly workbench: Workbench;
  readonly pictures: Pictures;
  /** Labs in the storage of this browser. */
  readonly shelf: Shelf;
  /** The app is part of another page. */
  readonly embedded: boolean;
  /** Filled in once the bench is on the screen. */
  readonly bench: { current: Bench | undefined };
}

export const ToolsContext = createContext<Tools | undefined>(undefined);

export function useTools(): Tools {
  const tools = useContext(ToolsContext);
  if (!tools) throw new Error("ToolsContext is missing.");
  return tools;
}

export function useWorkbench() {
  const { workbench } = useTools();
  return useSyncExternalStore(workbench.changes.subscribe, workbench.getState);
}

/** Draws again whenever there are new numbers to read, about ten times per second. */
export function useNumbers() {
  const { workbench } = useTools();
  return useSyncExternalStore(workbench.numbers.subscribe, workbench.getShown);
}

export function useProgress() {
  const { workbench } = useTools();
  return useSyncExternalStore(workbench.steps.subscribe, workbench.getProgress);
}

export function useShelf() {
  const { shelf } = useTools();
  return useSyncExternalStore(shelf.changes.subscribe, shelf.getState);
}

/** Follows one simple value of the running simulation. Others cause no work. */
export function useRun<Result extends string | number | boolean | object | undefined>(
  select: (state: RunnerState) => Result,
): Result {
  const { workbench } = useTools();
  return useSyncExternalStore(workbench.runs.subscribe, () => select(workbench.getRun()));
}

/** Names of parts, quantities and connection points in the present scene, or in another one. */
export function useWords(other?: Scene): SceneWords {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { scene: present, lab } = useWorkbench();
  const scene = other ?? present;
  return useMemo(
    () => new SceneWords(translator, workbench.parts, lab.level, scene, workbench),
    [translator, workbench, scene, lab.level],
  );
}

const never = () => () => {};
/** Follows something that may not exist yet. */
export function useOptional<Value>(listeners: Listeners | undefined, get: () => Value): Value {
  return useSyncExternalStore(listeners?.subscribe ?? never, get);
}
