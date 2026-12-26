import { expect, test } from "vitest";
import { emptyLab } from "../src/labs.ts";
import {
  insertStep,
  moveStep,
  newActivity,
  newCheck,
  removeStep,
  sceneOfStep,
  setText,
  withUnits,
} from "../src/logic/activities.ts";
import { run } from "./helpers.ts";

const lab = emptyLab({ en: "Test" });

test("WB-52 a new activity and every new step can be stored in a lab", () => {
  let activity = newActivity("vi");
  for (let step = 0; step < 3; step += 1) activity = insertStep(activity, step, "vi");
  const stored = run(lab, { command: "setLab", activity }).activity;
  expect(stored?.steps.map(({ text }) => text)).toEqual([
    { vi: "" },
    { vi: "" },
    { vi: "" },
    { vi: "" },
  ]);
});

test("WB-52 steps are added after the present one, moved and removed", () => {
  const texts = (activity: ReturnType<typeof newActivity>) =>
    activity.steps.map(({ text }) => text.en);
  const start = {
    ...newActivity("en"),
    steps: ["a", "b", "c"].map((en) => ({ text: { en } })),
  };
  expect(texts(insertStep(start, 0, "en"))).toEqual(["a", "", "b", "c"]);
  expect(texts(moveStep(start, 0, 1))).toEqual(["b", "a", "c"]);
  expect(texts(moveStep(start, 0, -1))).toEqual(["a", "b", "c"]);
  expect(texts(removeStep(start, 1))).toEqual(["a", "c"]);
});

test("WB-50 a step without a scene belongs to that of the step before it", () => {
  const scene = lab.scenes[0];
  if (!scene) throw new Error("a lab has a scene");
  const scenesOf = (...steps: (string | undefined)[]) => {
    const activity = {
      steps: steps.map((name) => ({ text: { en: "" }, ...(name ? { scene: name } : {}) })),
    };
    const scenes = ["one", "two", "three"].map((id) => ({ ...scene, id }));
    return steps.map((_, step) => sceneOfStep({ ...lab, scenes, activity }, step)?.id);
  };
  expect(scenesOf("two", undefined, "three", undefined)).toEqual(["two", "two", "three", "three"]);
  // Before the first one that is named, everybody begins with the first scene.
  expect(scenesOf(undefined, "two")).toEqual(["one", "two"]);
  // A scene that has been removed is like none.
  expect(scenesOf("two", "gone")).toEqual(["two", "two"]);
  // If no step names one, students may do everything where they are.
  expect(scenesOf(undefined, "gone")).toEqual([undefined, undefined]);
});

test("WB-51 every kind of check begins complete, so the lab takes it", () => {
  const first = {
    quantity: "lamp1.current",
    ends: ["lamp1.a", "lamp1.b"],
    property: { name: "battery1.voltage", value: 6 },
    part: "circuit.lamp",
    links: ["battery1", "lamp1", "lamp2"],
    table: "table1",
  };
  const types = ["value", "connected", "loop", "property", "parts", "rows", "whole"];
  const checks = types.map((type) => newCheck(type, first));
  expect(checks).toEqual([
    { type: "value", quantity: "lamp1.current", min: 0 },
    { type: "connected", from: "lamp1.a", to: "lamp1.b" },
    { type: "loop", parts: ["battery1", "lamp1"] },
    { type: "property", property: "battery1.voltage", value: 6 },
    { type: "parts", part: "circuit.lamp", count: 1 },
    { type: "rows", table: "table1", count: 1 },
    { type: "whole" },
  ]);
  const steps = [{ text: { en: "" }, checks: checks.flatMap((check) => check ?? []) }];
  expect(run(lab, { command: "setLab", activity: { steps } }).activity?.steps).toEqual(steps);
  // Where there is nothing to check, no check is offered.
  expect(newCheck("value", { ends: [], links: [] })).toBeUndefined();
  expect(newCheck("connected", { ends: ["lamp1.a"], links: [] })).toBeUndefined();
  expect(newCheck("loop", { ends: [], links: ["lamp1"] })).toBeUndefined();
  expect(newCheck("rows", { ends: [], links: [] })).toBeUndefined();
});

test("numbers stay on one line with their units", () => {
  const shown = (text: string) => withUnits(text).replaceAll("\u00a0", "~");
  expect(shown("It takes 4.2 W, 15 kΩ or −3 °C (2 V). So 100 times, 50 Hz.")).toBe(
    "It takes 4.2~W, 15~kΩ or −3~°C (2~V). So 100 times, 50~Hz.",
  );
  expect(shown("4200 J/kg, 1 V·s")).toBe("4200~J/kg, 1~V·s");
});

test("a text in one language keeps the others", () => {
  expect(setText({ en: "Hello", vi: "Chào" }, "en", "Hi")).toEqual({ en: "Hi", vi: "Chào" });
  expect(setText({ en: "Hello", vi: "Chào" }, "en", " ")).toEqual({ vi: "Chào" });
  expect(setText({ en: "Hello" }, "en", "")).toBeUndefined();
});
