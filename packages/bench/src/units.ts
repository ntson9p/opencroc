import { KELVINS, type Registry, type Scene, splitEnd } from "@lab/model";

/** The unit in which a quantity or a column of a table is stored. */
export function unitOf(scene: Scene, parts: Registry, name: string): string {
  if (name === "time") return "s";
  const [id, key] = splitEnd(name);
  const column = scene.displays
    .find((display) => display.id === id)
    ?.columns?.find((one) => one.id === key);
  // Somebody who writes "K" above a column means kelvin.
  const typed = column?.unit === "K" ? KELVINS : (column?.unit ?? "");
  if (column) return column.from ? unitOf(scene, parts, column.from) : typed;
  const part = scene.parts.find((one) => one.id === id);
  return (part && parts.find(part.type)?.quantities[key]?.unit) ?? "";
}
