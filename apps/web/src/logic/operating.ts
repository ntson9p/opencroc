import {
  type Command,
  isControlled,
  type Part,
  type PropDefinition,
  type Registry,
  type Scene,
  splitEnd,
  type Value,
} from "@lab/model";
import { sliderScale } from "@lab/render";

/** What people do with a part when they use it, instead of building with it. */
export type Operation =
  /** One click changes it. */
  | { readonly kind: "click"; readonly commands: readonly Command[] }
  /** It acts as long as it is held down. */
  | { readonly kind: "hold"; readonly commands: readonly Command[] }
  | ({ readonly kind: "slide" } & Slide);

/** A number that can be set with a slider. */
export interface Slide {
  /** The part whose property changes, and the property. */
  readonly part: Part;
  readonly name: string;
  readonly prop: Extract<PropDefinition, { kind: "number" }>;
  readonly min: number;
  readonly max: number;
  readonly value: number;
}

const presentValue = (part: Part, name: string, prop: PropDefinition): Value =>
  part.props[name] ?? prop.default;

/** How a part is used, or nothing if it only stands there. */
export function operationOf(scene: Scene, part: Part, parts: Registry): Operation | undefined {
  const definition = parts.find(part.type);
  if (!definition) return undefined;
  const set = (target: Part, name: string, value: Value): Command[] => [
    { command: "setProp", scene: scene.id, part: target.id, name, value },
  ];

  if (definition.type === "common.button" || definition.type === "common.slider") {
    const [id, name] = splitEnd(String(part.props.target ?? ""));
    const target = scene.parts.find((one) => one.id === id);
    const prop = target && parts.find(target.type)?.props[name];
    if (!target || !prop) return undefined;
    const present = presentValue(target, name, prop);
    if (definition.type === "common.button") {
      const next = prop.kind === "flag" ? present !== true : valueFor(prop, part.props.value ?? 0);
      return next === undefined ? undefined : { kind: "click", commands: set(target, name, next) };
    }
    if (prop.kind !== "number") return undefined;
    const limit = (key: "min" | "max") => {
      const own = definition.props[key];
      return Number(part.props[key] ?? own?.default ?? 0);
    };
    // A slider must not ask for values that the property cannot have.
    const [min, max] = [Math.max(limit("min"), prop.min), Math.min(limit("max"), prop.max)];
    if (!(min < max)) return undefined;
    return { kind: "slide", part: target, name, prop, min, max, value: Number(present) };
  }

  const name = definition.operate;
  const prop = name === undefined ? undefined : definition.props[name];
  if (name === undefined || !prop) return undefined;
  const present = presentValue(part, name, prop);
  switch (prop.kind) {
    case "flag":
      return name === "pressed"
        ? { kind: "hold", commands: set(part, name, !present) }
        : { kind: "click", commands: set(part, name, !present) };
    case "choice": {
      const choices = Object.keys(prop.choices);
      const next = choices[(choices.indexOf(String(present)) + 1) % choices.length] ?? "";
      return { kind: "click", commands: set(part, name, next) };
    }
    case "number": {
      const { min, max } = prop;
      return { kind: "slide", part, name, prop, min, max, value: Number(present) };
    }
    default:
      return undefined;
  }
}

/** The value of a button, if the property can have it. */
function valueFor(prop: PropDefinition, value: Value): Value | undefined {
  if (prop.kind === "number") {
    return typeof value === "number" && value >= prop.min && value <= prop.max ? value : undefined;
  }
  if (prop.kind === "choice") {
    return typeof value === "string" && Object.hasOwn(prop.choices, value) ? value : undefined;
  }
  return value;
}

/** Commands that move a slider. `fraction` is its place, from 0 to 1. */
export function slideTo(scene: Scene, { part, name, min, max }: Slide, fraction: number): Command {
  const value = sliderScale(min, max).fromFraction(fraction);
  return { command: "setProp", scene: scene.id, part: part.id, name, value };
}

/**
 * Whether a property may be changed on the part itself. In a locked part or scene,
 * that is so if a slider or button of the scene controls it. `editable` is false
 * in labs that can only be viewed.
 */
export function mayChange(
  scene: Scene,
  part: Part,
  name: string,
  parts: Registry,
  editable: boolean,
): boolean {
  if (editable && scene.locked !== true && part.locked !== true) return true;
  return isControlled(scene, `${part.id}.${name}`, parts);
}

/** Whether somebody may use this part although it is locked or can only be viewed. */
export function mayOperate(
  scene: Scene,
  operation: Operation,
  parts: Registry,
  editable: boolean,
): boolean {
  const commands = operation.kind === "slide" ? [slideTo(scene, operation, 0)] : operation.commands;
  return commands.every((command) => {
    if (command.command !== "setProp") return false;
    const target = scene.parts.find(({ id }) => id === command.part);
    return target !== undefined && mayChange(scene, target, command.name, parts, editable);
  });
}
