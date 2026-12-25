/**
 * Fields store their text when they lose the focus. Actions that must not miss
 * what was typed last call this first. A click alone is not enough: on iPads,
 * buttons do not take the focus.
 */
export function leaveField(): void {
  const active = document.activeElement;
  if (active instanceof HTMLElement && active.matches("input:not([readonly]), textarea"))
    active.blur();
}
