import { expect } from "vitest";
import { type Lab, LabError, type LabErrorCode, parseLab } from "../src/index.ts";

export const emptyLab: Lab = parseLab(`{
  "format": "lab", "version": 1, "title": { "en": "Test" }, "level": "starter", "seed": 1,
  "scenes": [{ "id": "s1", "subject": "bench", "settings": {}, "parts": [],
               "connections": [], "displays": [] }]
}`);

export function expectError(code: LabErrorCode, action: () => unknown): LabError {
  try {
    action();
  } catch (error) {
    if (!(error instanceof LabError)) throw error;
    expect(error.code).toBe(code);
    return error;
  }
  throw new Error(`Expected "${code}", but nothing was refused.`);
}
