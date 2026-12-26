import { niceAbove } from "@lab/bench";
import {
  type Command,
  fromShown,
  type Part,
  type PropDefinition,
  problemWith,
  type Registry,
  type Scene,
  splitEnd,
  toShown,
  type Value,
} from "@lab/model";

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
 * The ends of a slider or a bar are values of what it controls or shows, so they are
 * typed in the same unit.
 */
export function limitsOf(
  scene: Scene,
  parts: Registry,
  part: Part,
  name: string,
): NumberProp | undefined {
  if (name !== "min" && name !== "max") return undefined;
  const definition = parts.find(part.type);
  const own = definition?.props[name];
  const about = part.props.target ?? part.props.quantity;
  if (own?.kind !== "number" || typeof about !== "string") return undefined;
  const [id, key] = splitEnd(about);
  const target = scene.parts.find((one) => one.id === id);
  const targetDefinition = target && parts.find(target.type);
  if (definition?.type === "common.bar") {
    const unit = targetDefinition?.quantities[key]?.unit;
    return unit === undefined ? undefined : { ...own, unit };
  }
  const prop = targetDefinition?.props[key];
  return prop?.kind === "number" ? { ...prop, name: own.name } : undefined;
}

type NumberProp = Extract<PropDefinition, { kind: "number" }>;

/** From freezing to boiling water, in kelvin. */
const WATER = [273.15, 373.15] as const;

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
  const unit = () => {
    const [id, key] = splitEnd(String(value));
    const target = scene.parts.find((one) => one.id === id);
    return target && parts.find(target.type)?.quantities[key]?.unit;
  };
  if (type === "common.bar" && name === "quantity" && unit() === "K") {
    const most = present === undefined ? 0 : fromShown(niceAbove(1.5 * toShown(present, "K")), "K");
    commands.push(set("min", WATER[0]), set("max", Math.max(most, WATER[1])));
  } else if (type === "common.bar" && name === "quantity" && present) {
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
      if (prop.unit === "K") {
        const [cold, hot] = [Math.max(prop.min, WATER[0]), Math.min(prop.max, WATER[1])];
        return [...commands, set("min", cold), set("max", hot)];
      }
      const least = prop.min <= 0 ? 0 : Math.max(prop.min, niceAbove(now / 100));
      const most = Math.min(niceAbove(2 * Math.abs(now)), prop.max);
      commands.push(set("min", whole ? prop.min : least), set("max", whole ? prop.max : most));
    }
  }
  return commands;
}
