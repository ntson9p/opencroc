import { COLOUR_NAMES, type Theme } from "@lab/render";

/** The colours are defined once, in the style sheet. Canvases read them from there. */
export function readTheme(element: Element): Theme {
  const style = getComputedStyle(element);
  const entries = COLOUR_NAMES.map((name) => [name, style.getPropertyValue(`--${name}`).trim()]);
  return Object.fromEntries(entries) as Theme;
}

/** Calls back when the user switches between light, dark and high contrast. */
export function onThemeChange(callback: () => void, signal: AbortSignal): void {
  for (const query of ["(prefers-color-scheme: dark)", "(forced-colors: active)"]) {
    matchMedia(query).addEventListener("change", callback, { signal });
  }
}
