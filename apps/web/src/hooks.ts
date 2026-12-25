import type { RunnerState } from "@lab/engine-client";
import { createContext, useContext, useSyncExternalStore } from "react";
import type { Bench } from "./bench.ts";
import type { Workbench } from "./workbench.ts";

export interface Tools {
  readonly workbench: Workbench;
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

/** Follows the measured values, at a pace that people can read. */
export function useReadings(): RunnerState {
  const { workbench } = useTools();
  return useSyncExternalStore(workbench.readings.subscribe, workbench.getRun);
}

/** Follows one simple value of the running simulation. Others cause no work. */
export function useRun<Result extends string | number | boolean | object | undefined>(
  select: (state: RunnerState) => Result,
): Result {
  const { workbench } = useTools();
  return useSyncExternalStore(workbench.runs.subscribe, () => select(workbench.getRun()));
}
