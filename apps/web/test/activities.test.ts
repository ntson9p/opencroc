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
  };
  const checks = ["value", "connected", "property", "parts"].map((type) => newCheck(type, first));
  expect(checks).toEqual([
    { type: "value", quantity: "lamp1.current", min: 0 },
    { type: "connected", from: "lamp1.a", to: "lamp1.b" },
    { type: "property", property: "battery1.voltage", value: 6 },
    { type: "parts", part: "circuit.lamp", count: 1 },
  ]);
  const steps = [{ text: { en: "" }, checks: checks.flatMap((check) => check ?? []) }];
  expect(run(lab, { command: "setLab", activity: { steps } }).activity?.steps).toEqual(steps);
  // Where there is nothing to check, no check is offered.
  expect(newCheck("value", { ends: [] })).toBeUndefined();
  expect(newCheck("connected", { ends: ["lamp1.a"] })).toBeUndefined();
});

test("a text in one language keeps the others", () => {
  expect(setText({ en: "Hello", vi: "Chào" }, "en", "Hi")).toEqual({ en: "Hi", vi: "Chào" });
  expect(setText({ en: "Hello", vi: "Chào" }, "en", " ")).toEqual({ vi: "Chào" });
  expect(setText({ en: "Hello" }, "en", "")).toBeUndefined();
});
