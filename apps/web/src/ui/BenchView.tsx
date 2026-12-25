import type { Command, Part } from "@lab/model";
import { type KeyboardEvent, useEffect, useRef } from "react";
import { Bench, GRID, partButtonId } from "../bench.ts";
import { useTools, useWorkbench } from "../hooks.ts";
import { useTranslator } from "../i18n.ts";
import { Button } from "./controls.tsx";

const ARROWS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-GRID, 0],
  ArrowRight: [GRID, 0],
  ArrowUp: [0, -GRID],
  ArrowDown: [0, GRID],
};

export function BenchView({ onEdit }: { onEdit: () => void }) {
  const translator = useTranslator();
  const { workbench, bench } = useTools();
  const { scene } = useWorkbench();
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!canvas.current) return;
    const current = new Bench(canvas.current, workbench);
    bench.current = current;
    return () => {
      current.dispose();
      bench.current = undefined;
    };
  }, [bench, workbench]);

  return (
    <section className="bench" aria-label={translator.text("app.bench")}>
      {/* biome-ignore lint/a11y/noAriaHiddenOnFocusable: a canvas without tabindex takes no focus */}
      <canvas ref={canvas} aria-hidden="true" />
      <PartList onEdit={onEdit} />
      {scene.parts.length === 0 && <p className="hint">{translator.text("bench.empty")}</p>}
      <div className="zoom">
        <Button icon="add" label="bench.zoomIn" onClick={() => bench.current?.zoomBy(1.25)} />
        <Button icon="minus" label="bench.zoomOut" onClick={() => bench.current?.zoomBy(0.8)} />
        <Button icon="fit" label="bench.fit" onClick={() => bench.current?.fitAll()} />
      </div>
    </section>
  );
}

/**
 * The bench again, as a list that screen readers and the keyboard can use.
 * The canvas marks the part whose button has the focus.
 */
function PartList({ onEdit }: { onEdit: () => void }) {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { scene, selection } = useWorkbench();
  const list = useRef<HTMLUListElement>(null);

  // A part that was just added can be moved with the keyboard at once.
  // While the user types in a field, the focus stays there.
  const selected = selection?.id;
  useEffect(() => {
    const busy = document.activeElement?.matches("input, select");
    if (selected !== undefined && !busy) {
      document.getElementById(partButtonId(selected))?.focus({ preventScroll: true });
    }
  }, [selected]);

  const onKeyDown = (event: KeyboardEvent, part: Part) => {
    const edit = (command: Command, group?: string) => {
      event.preventDefault();
      workbench.run([command], group);
    };
    const target = { scene: scene.id, part: part.id };
    const arrow = ARROWS[event.key];
    if (event.ctrlKey || event.metaKey) return;
    if (arrow) {
      const at = [part.at[0] + arrow[0], part.at[1] + arrow[1]] as const;
      edit({ command: "movePart", ...target, at }, `move ${scene.id} ${part.id}`);
    } else if (event.key === "Delete" || event.key === "Backspace") {
      edit({ command: "removePart", ...target });
      list.current?.focus();
    } else if (event.key === "Enter") {
      event.preventDefault();
      onEdit();
    }
  };

  return (
    <ul
      ref={list}
      className="visually-hidden"
      tabIndex={-1}
      aria-label={translator.text("app.bench")}
    >
      {scene.parts.map((part) => {
        const definition = workbench.parts.find(part.type);
        const label = translator.text("bench.part", {
          name: definition ? translator.local(definition.name) : part.type,
          id: part.id,
          x: translator.number(part.at[0]),
          y: translator.number(part.at[1]),
        });
        return (
          <li key={part.id}>
            <button
              type="button"
              id={partButtonId(part.id)}
              aria-pressed={part.id === selected}
              onFocus={() => workbench.select(part.id)}
              onClick={() => workbench.select(part.id)}
              onKeyDown={(event) => onKeyDown(event, part)}
            >
              {label}
            </button>
          </li>
        );
      })}
      {scene.connections.map(([from, to]) => (
        <li key={`${from} ${to}`}>{translator.text("bench.wire", { from, to })}</li>
      ))}
    </ul>
  );
}
