import {
  type Command,
  type Part,
  problemWith,
  type Registry,
  type Scene,
  splitEnd,
  type Value,
} from "@lab/model";
import { niceAbove } from "./scope.ts";

/**
 * Volts at 20 mA that are typical for the colour of an LED. They lie in the
 * ranges of https://en.wikipedia.org/wiki/Light-emitting_diode_physics
 */
export const LED_VOLTAGES: Readonly<Record<string, number>> = {
  red: 2,
  orange: 2.1,
  yellow: 2.1,
  green: 2.2,
  blue: 3.2,
  white: 3.2,
};

/**
 * Sets a property together with others that people expect to follow: a slider
 * gets useful limits for what it controls, and an LED the voltage of its colour.
 * `present` is the measured value of a quantity, if there is one.
 */
export function setting(
  scene: Scene,
  parts: Registry,
  part: Part,
  name: string,
  value: Value,
  present?: number,
): Command[] {
  const set = (key: string, next: Value): Command => ({
    command: "setProp",
    scene: scene.id,
    part: part.id,
    name: key,
    value: next,
  });
  const commands = [set(name, value)];
  const type = parts.find(part.type)?.type;
  if (type === "circuit.led" && name === "colour") {
    const voltage = LED_VOLTAGES[String(value)];
    if (voltage !== undefined) commands.push(set("forwardVoltage", voltage));
  }
  if (type === "common.bar" && name === "quantity" && present) {
    const most = niceAbove(1.5 * Math.abs(present));
    commands.push(set("min", present < 0 ? -most : 0), set("max", most));
  }
  if (name === "target" && (type === "common.slider" || type === "common.button")) {
    const [id, key] = splitEnd(String(value));
    const target = scene.parts.find((one) => one.id === id);
    const definition = target && parts.find(target.type);
    const prop = definition?.props[key];
    if (!target || !prop) return commands;
    if (type === "common.button") {
      if (problemWith(prop, part.props.value ?? 0)) commands.push(set("value", prop.default));
    } else if (prop.kind === "number") {
      const now = Number(target.props[key] ?? prop.default);
      // Properties made for operating have limits that make sense. Others allow almost anything.
      const whole = definition?.operate === key || prop.max - prop.min <= 1;
      const least = prop.min <= 0 ? 0 : Math.max(prop.min, niceAbove(now / 100));
      const most = Math.min(niceAbove(2 * Math.abs(now)), prop.max);
      commands.push(set("min", whole ? prop.min : least), set("max", whole ? prop.max : most));
    }
  }
  return commands;
}
