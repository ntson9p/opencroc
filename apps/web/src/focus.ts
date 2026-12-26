import { PART_LIST } from "./bench.ts";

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

/**
 * Whoever presses on the bench goes on there, also with the keyboard. Otherwise "Delete"
 * would still be meant for the step of an activity that was read before. A part that is
 * chosen with this press takes the focus itself.
 */
export function goToBench(): void {
  const list = document.getElementById(PART_LIST);
  if (list && !list.contains(document.activeElement)) list.focus({ preventScroll: true });
}

/** Without the button that leads to the bench: it would appear on top of others. */
const CAN_HAVE_FOCUS =
  "button:enabled:not(.skip), input:enabled, select:enabled, textarea:enabled, a[href], summary, [tabindex='0']";

/**
 * Other browsers give the focus to a button that is clicked, but Safari does not. Without
 * it, Escape would not close a menu, and windows could not give the focus back.
 */
export function focusButtons(signal: AbortSignal): void {
  let pressed: HTMLElement | undefined;
  const buttonAt = ({ target }: Event) =>
    (target instanceof Element && target.closest<HTMLElement>("button")) || undefined;
  document.addEventListener(
    "mousedown",
    (event) => {
      pressed = event.defaultPrevented ? undefined : buttonAt(event);
    },
    { signal },
  );
  document.addEventListener(
    "click",
    (event) => {
      const button = buttonAt(event);
      if (button && button === pressed && document.activeElement !== button) {
        button.focus({ preventScroll: true });
      }
      pressed = undefined;
    },
    { signal, capture: true },
  );
}

/**
 * When the thing with the focus disappears, for example because it was a button that
 * deletes its own row, browsers put the focus at the start of the page. People who use
 * the keyboard would have to go all the way back. Here, what now stands in its place
 * gets the focus instead, or else its nearest neighbour.
 */
export function keepFocus(signal: AbortSignal): void {
  let last: Element | undefined;
  /** Everything around it, from the inside to the outside, and how much comes before it. */
  let around: { readonly box: Element; readonly before: number }[] = [];
  const inside = (box: Element) => [...box.querySelectorAll<HTMLElement>(CAN_HAVE_FOCUS)];
  document.addEventListener(
    "focusin",
    ({ target }) => {
      if (!(target instanceof Element)) return;
      last = target;
      around = [];
      for (let box = target.parentElement; box; box = box.parentElement) {
        const before = (inside(box) as Element[]).indexOf(target);
        around.push({ box, before: Math.max(before, 0) });
      }
    },
    { signal },
  );
  const observer = new MutationObserver(() => {
    if (!last || last.isConnected || document.activeElement !== document.body) return;
    last = undefined;
    for (const { box, before } of around) {
      if (!box.isConnected) continue;
      const all = inside(box);
      for (const one of [...all.slice(before), ...all.slice(0, before).reverse()]) {
        one.focus({ preventScroll: true });
        // Things that cannot be seen do not take the focus.
        if (document.activeElement === one) return;
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  signal.addEventListener("abort", () => observer.disconnect());
}
