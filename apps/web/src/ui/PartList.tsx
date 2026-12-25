import { type Command, JUNCTION, type Part } from "@lab/model";
import { sliderScale } from "@lab/render";
import { type KeyboardEvent, useEffect, useRef } from "react";
import { PART_LIST, partButtonId } from "../bench.ts";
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
export function PartList({ onEdit }: { onEdit?: (section: "properties" | "connections") => void }) {
  const translator = useTranslator();
  const { workbench, bench } = useTools();
  const { scene, selection, tool } = useWorkbench();
  const words = useWords();

  // Parts that were just added or chosen with the mouse can be moved with the
  // keyboard at once. While the user types in a field, the focus stays there.
  useEffect(() => {
    const buttons = [...selection].map((id) => document.getElementById(partButtonId(id)));
    const active = document.activeElement;
    const busy = active?.matches("input, select, textarea") || active?.closest("dialog, .side");
    if (busy || buttons.some((button) => button === active)) return;
    buttons.findLast((button) => button !== null)?.focus({ preventScroll: true });
  }, [selection]);

  const editable = workbench.editable;
  const onKeyDown = (event: KeyboardEvent, part: Part) => {
    const ids = selection.has(part.id) ? selection : new Set([part.id]);
    const run = (commands: readonly Command[], group?: string) => workbench.run(commands, group);
    const done = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    // Those keys work wherever the focus is: see App.tsx.
    if (event.altKey || event.ctrlKey || event.metaKey) return;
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
        else if (onEdit) onEdit("properties");
        else workbench.operate(part.id);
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
        else if (key === "w" && onEdit) onEdit("connections");
        else return;
        done();
      }
    }
  };

  const corners = scene.parts.filter(({ type }) => type === JUNCTION);
  const parts = scene.parts.filter(
    ({ type, props }) =>
      type !== JUNCTION &&
      // Whoever builds must be able to reach pictures that only decorate.
      (props.decoration !== true || workbench.access === "full"),
  );
  const placing = tool.kind !== "select";
  return (
    <>
      <p id="bench-keys" className="visually-hidden">
        {translator.text(
          onEdit ? "bench.keys" : workbench.editable ? "bench.keysFull" : "bench.keysView",
        )}
      </p>
      <ul
        id={PART_LIST}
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
              aria-describedby={nowId(part.id)}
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
      <PartsNow />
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

const nowId = (part: string) => `now-${part}`;

/**
 * Values and problems of all parts. While the lab runs they change all the time, and
 * screen readers would never stop talking. So they are only written anew when it stands
 * still, or when the focus moves on.
 */
function PartsNow() {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { scene, focus } = useWorkbench();
  const words = useWords();
  const { notices, time } = useNumbers();
  const { running } = workbench.getRun();
  const kept = useRef({ focus, words, texts: new Map<string, string>() });
  if (!running || kept.current.focus !== focus || kept.current.words !== words) {
    const texts = new Map<string, string>();
    for (const part of scene.parts) {
      const problems = notices
        .filter((notice) => notice.part === part.id)
        .map((notice) => noticeText(translator, words, workbench.parts, notice));
      const isWatch = part.type === "common.stopwatch";
      const values = isWatch ? [words.time(time)] : words.readingsOf(part, workbench);
      texts.set(part.id, [...problems, ...values].join(". "));
    }
    kept.current = { focus, words, texts };
  }
  return [...kept.current.texts].map(([part, text]) => (
    <p key={part} id={nowId(part)} hidden>
      {text}
    </p>
  ));
}
