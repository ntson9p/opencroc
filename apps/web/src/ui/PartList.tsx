import { type Command, JUNCTION, type Part } from "@lab/model";
import { sliderScale } from "@lab/render";
import { type KeyboardEvent, useEffect, useRef } from "react";
import { partButtonId } from "../bench.ts";
import { useNumbers, useTools, useWords, useWorkbench } from "../hooks.ts";
import { type Translator, useTranslator } from "../i18n.ts";
import { flip, GRID, turn } from "../logic/building.ts";
import { mayOperate, operationOf, slideTo } from "../logic/operating.ts";
import { cornersBetween } from "../logic/wiring.ts";
import type { SceneWords } from "../words.ts";
import { noticeText } from "./notices.ts";

const ARROWS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-GRID, 0],
  ArrowRight: [GRID, 0],
  ArrowUp: [0, -GRID],
  ArrowDown: [0, GRID],
};

/** Moves the selected parts together with the corners between them. */
function moveBy(part: Part, [dx, dy]: readonly [number, number]): readonly [number, number] {
  return [part.at[0] + dx, part.at[1] + dy];
}

/**
 * The bench again, as a list that screen readers and the keyboard can use.
 * The canvas marks the part whose button has the focus.
 */
export function PartList({ onEdit }: { onEdit: (section: "properties" | "connections") => void }) {
  const translator = useTranslator();
  const { workbench, bench } = useTools();
  const { scene, selection, selected, tool } = useWorkbench();
  const words = useWords();
  const list = useRef<HTMLUListElement>(null);

  // A part that was just added can be moved with the keyboard at once.
  // While the user types in a field, the focus stays there.
  const id = selected?.id;
  useEffect(() => {
    const active = document.activeElement;
    const busy = active?.matches("input, select, textarea") || active?.closest("dialog, .side");
    if (id !== undefined && !busy) {
      document.getElementById(partButtonId(id))?.focus({ preventScroll: true });
    }
  }, [id]);

  const editable = workbench.editable;
  const onKeyDown = (event: KeyboardEvent, part: Part) => {
    const ids = selection.has(part.id) ? selection : new Set([part.id]);
    const run = (commands: readonly Command[], group?: string) => workbench.run(commands, group);
    const done = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (event.altKey) return;
    if (event.ctrlKey || event.metaKey) {
      switch (event.key.toLowerCase()) {
        case "a":
          workbench.selectAll(scene.parts.map((one) => one.id));
          break;
        case "c":
          workbench.copy();
          break;
        case "x":
          if (workbench.copy()) workbench.removeSelection();
          list.current?.focus();
          break;
        case "v":
          workbench.paste();
          break;
        case "d":
          workbench.duplicate();
          break;
        default:
          return;
      }
      done();
      return;
    }
    const arrow = ARROWS[event.key];
    if (arrow && editable) {
      const all = new Set([...ids, ...(ids.size > 1 ? cornersBetween(scene, ids) : [])]);
      const moved = scene.parts.filter((one) => all.has(one.id));
      run(
        moved.map((one) => ({
          command: "movePart",
          scene: scene.id,
          part: one.id,
          at: moveBy(one, arrow),
        })),
        `move ${[...ids].join()}`,
      );
      done();
      return;
    }
    switch (event.key) {
      case " ":
        // The key repeats while it is held down.
        if (!event.repeat) workbench.operate(part.id);
        done();
        break;
      case "Enter":
        if (event.shiftKey) workbench.toggle(part.id);
        else if (workbench.access === "full") onEdit("properties");
        else workbench.operate(part.id);
        done();
        break;
      case "Delete":
      case "Backspace":
        if (editable && workbench.removeSelection()) list.current?.focus();
        done();
        break;
      case "Escape":
        if (!bench.current?.cancel()) workbench.select(undefined);
        done();
        break;
      default: {
        if (event.repeat || !editable) return;
        const key = event.key.toLowerCase();
        if (key === "r") run(turn(scene, ids));
        else if (key === "f") run(flip(scene, ids));
        else if (key === "w") onEdit("connections");
        else return;
        done();
      }
    }
  };

  const corners = scene.parts.filter(({ type }) => type === JUNCTION);
  const parts = scene.parts.filter(({ type }) => type !== JUNCTION);
  const placing = tool.kind !== "select";
  return (
    <>
      <p id="bench-keys" className="visually-hidden">
        {translator.text(workbench.access === "full" ? "bench.keys" : "bench.keysView")}
      </p>
      <ul
        ref={list}
        className="visually-hidden"
        tabIndex={-1}
        aria-label={translator.text("app.bench")}
        aria-describedby="bench-keys"
        onKeyDown={(event) => {
          // After a part was removed, the list itself has the focus.
          if (event.key === "Escape" && placing) bench.current?.cancel();
        }}
      >
        {[...parts, ...corners].map((part) => (
          <li key={part.id}>
            <button
              type="button"
              id={partButtonId(part.id)}
              aria-pressed={selection.has(part.id)}
              aria-describedby="part-now"
              onFocus={() => {
                workbench.focusOn(part.id);
                bench.current?.revealPart(part.id);
              }}
              onBlur={() => {
                workbench.release();
                workbench.focusOn(undefined);
              }}
              onClick={() => workbench.select(part.id)}
              onKeyDown={(event) => onKeyDown(event, part)}
              onKeyUp={(event) => event.key === " " && workbench.release()}
            >
              {partText(translator, words, part)}
            </button>
            <PartSlider part={part} />
          </li>
        ))}
      </ul>
      <PartNow />
    </>
  );
}

/** Everything about a part that does not change by itself. */
function partText(translator: Translator, words: SceneWords, part: Part): string {
  if (part.type === JUNCTION) {
    return translator.text("bench.cornerAt", {
      x: translator.number(part.at[0]),
      y: translator.number(part.at[1]),
    });
  }
  return [
    words.connections(part),
    words.state(part),
    part.locked && translator.text("bench.locked"),
  ]
    .filter(Boolean)
    .join(". ");
}

/** Sliders and adjustable parts have a real slider for the keyboard. */
function PartSlider({ part }: { part: Part }) {
  const { workbench } = useTools();
  const { scene } = useWorkbench();
  const words = useWords();
  const operation = operationOf(scene, part, workbench.parts);
  if (operation?.kind !== "slide") return null;
  if (!mayOperate(scene, operation, workbench.parts, workbench.access === "full")) return null;
  const { min, max, value, name, prop, part: target } = operation;
  return (
    <input
      type="range"
      aria-label={words.quantity(`${target.id}.${name}`)}
      aria-valuetext={words.value(target.props[name] ?? prop.default, prop)}
      min={0}
      max={100}
      step={1}
      value={Math.round(sliderScale(min, max).toFraction(value) * 100)}
      onFocus={() => workbench.focusOn(part.id)}
      onChange={(event) =>
        workbench.run(
          [slideTo(scene, operation, Number(event.target.value) / 100)],
          `slide ${part.id}`,
        )
      }
      onPointerUp={() => workbench.endGroup()}
    />
  );
}

/**
 * Values and problems of the part that has the focus. While the lab runs they
 * change all the time, so they are only written anew when it stands still.
 */
function PartNow() {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { scene, focus } = useWorkbench();
  const words = useWords();
  const { notices } = useNumbers();
  const { running } = workbench.getRun();
  const kept = useRef({ focus, text: "" });
  const part = scene.parts.find(({ id }) => id === focus);
  if (part && (!running || kept.current.focus !== focus)) {
    const problems = notices
      .filter((notice) => notice.part === part.id)
      .map((notice) => noticeText(translator, words, workbench.parts, notice));
    kept.current = { focus, text: [...problems, ...words.readingsOf(part, workbench)].join(". ") };
  }
  return (
    <p id="part-now" className="visually-hidden">
      {part ? kept.current.text : ""}
    </p>
  );
}
