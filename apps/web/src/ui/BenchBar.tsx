import { type Command, JUNCTION, type Part, type Scene } from "@lab/model";
import { sliderScale } from "@lab/render";
import { useEffect, useRef } from "react";
import { useTools, useWords, useWorkbench } from "../hooks.ts";
import { useTranslator } from "../i18n.ts";
import { align, flip, type Plan, type Side, turn } from "../logic/building.ts";
import {
  mayOperate,
  operationOf,
  type Slide as SlideOperation,
  slideTo,
} from "../logic/operating.ts";
import type { Workbench } from "../workbench.ts";
import { Button } from "./controls.tsx";
import type { IconName } from "./icons.tsx";

/** What can be done with the thing that was chosen on the bench. It lies above the bench. */
export function BenchBar({ onEdit }: { onEdit?: () => void }) {
  const translator = useTranslator();
  const { workbench, bench } = useTools();
  const { tool, question, wire, selection, using, several } = useWorkbench();
  if (question) return <Question plan={question} />;
  if (tool.kind !== "select") {
    return (
      <div className="bench-bar">
        <p role="status">
          {translator.text(tool.kind === "place" ? "bench.placeHint" : "bench.wireHint")}
        </p>
        <Button icon="close" label="dialog.cancel" wide onClick={() => bench.current?.cancel()} />
      </div>
    );
  }
  if (wire && workbench.editable) {
    return (
      <div className="bench-bar" role="toolbar" aria-label={translator.text("bench.wireBar")}>
        <Button
          icon="wire"
          label="bench.branch"
          wide
          onClick={() =>
            workbench.setTool({
              kind: "wire",
              from: { kind: "wire", wire: wire.wire, at: wire.at },
              corners: [],
            })
          }
        />
        <Button
          icon="delete"
          label="properties.delete"
          wide
          onClick={() => workbench.removeSelection()}
        />
      </div>
    );
  }
  if (several && selection.size === 0) {
    return (
      <div className="bench-bar">
        <p role="status">{translator.text("bench.severalHint")}</p>
        <Button icon="close" label="dialog.done" wide onClick={() => workbench.setSeveral(false)} />
      </div>
    );
  }
  return selection.size > 0 && !using ? <SelectionBar {...(onEdit && { onEdit })} /> : null;
}

const SIDES: readonly { readonly side: Side; readonly icon: IconName }[] = [
  { side: "left", icon: "alignLeft" },
  { side: "centre", icon: "alignCentre" },
  { side: "right", icon: "alignRight" },
  { side: "top", icon: "alignTop" },
  { side: "middle", icon: "alignMiddle" },
  { side: "bottom", icon: "alignBottom" },
];

function SelectionBar({ onEdit }: { onEdit?: () => void }) {
  const translator = useTranslator();
  const { workbench, bench } = useTools();
  const { scene, selection, selected, several } = useWorkbench();
  const words = useWords();
  const parts = scene.parts.filter(({ id }) => selection.has(id));
  const locked = parts.every((part) => part.locked);
  const corner = selected?.type === JUNCTION;
  const lock = (): Command[] =>
    parts.map(({ id }) => ({
      command: "setPart",
      scene: scene.id,
      part: id,
      locked: !locked,
    }));
  const changeable = workbench.editable && !locked;
  const slide = selected && slideOf(scene, selected, workbench);
  if (!workbench.editable && !slide) return null;
  return (
    <div className="bench-bar" role="toolbar" aria-label={translator.text("bench.partBar")}>
      <span className="bench-bar-name">
        {selected
          ? corner
            ? translator.text("bench.corner")
            : words.name(selected)
          : translator.text("bench.count", { number: String(selection.size) })}
      </span>
      {selected && slide && <Slide part={selected} operation={slide} />}
      {changeable && (
        <>
          {corner && (
            <Button
              icon="wire"
              label="bench.branch"
              onClick={() =>
                workbench.setTool({
                  kind: "wire",
                  from: { kind: "port", end: `${selected.id}.point` },
                  corners: [],
                })
              }
            />
          )}
          {!corner && (
            <>
              <Button
                icon="rotate"
                label="properties.rotate"
                onClick={() => workbench.run(turn(scene, selection))}
              />
              <Button
                icon="flip"
                label="properties.flip"
                onClick={() => workbench.run(flip(scene, selection))}
              />
              <Button icon="twice" label="edit.duplicate" onClick={() => workbench.duplicate()} />
              <Button icon="copy" label="edit.copy" onClick={() => workbench.copy()} />
            </>
          )}
          {selection.size > 1 &&
            SIDES.map(({ side, icon }) => (
              <Button
                key={side}
                icon={icon}
                label={`align.${side}`}
                onClick={() => {
                  if (bench.current) {
                    workbench.run(align(scene, bench.current.drawing, selection, side));
                  }
                }}
              />
            ))}
        </>
      )}
      {workbench.editable && !corner && (
        <Button
          icon={locked ? "unlock" : "lock"}
          label={locked ? "properties.unlock" : "properties.lock"}
          onClick={() => workbench.run(lock())}
        />
      )}
      {changeable && (
        <Button
          icon="delete"
          label="properties.delete"
          onClick={() => workbench.removeSelection()}
        />
      )}
      {selected && !corner && onEdit && (
        <span className="narrow-only">
          <Button icon="edit" label="properties.title" onClick={onEdit} />
        </span>
      )}
      {several && (
        <Button
          icon="close"
          label="dialog.done"
          onClick={() => {
            workbench.setSeveral(false);
            workbench.select(undefined);
          }}
        />
      )}
    </div>
  );
}

/** For parts that have a slider in reality, such as a potentiometer. */
function slideOf(scene: Scene, part: Part, { parts, access }: Workbench): SlideOperation | false {
  const operation = operationOf(scene, part, parts);
  // A slider on the bench is moved there.
  if (operation?.kind !== "slide" || part.type === "common.slider") return false;
  return mayOperate(scene, operation, parts, access === "full") && operation;
}

function Slide({ part, operation }: { part: Part; operation: SlideOperation }) {
  const { workbench } = useTools();
  const { scene } = useWorkbench();
  const words = useWords();
  const { min, max, value, name, prop } = operation;
  return (
    <label className="slide">
      <input
        type="range"
        aria-label={words.quantity(`${part.id}.${name}`)}
        aria-valuetext={words.setting(part, name)}
        min={0}
        max={100}
        value={Math.round(sliderScale(min, max).toFraction(value) * 100)}
        onChange={(event) =>
          workbench.run(
            [slideTo(scene, operation, Number(event.target.value) / 100)],
            `slide ${part.id}`,
          )
        }
        onPointerUp={() => workbench.endGroup()}
      />
      <span aria-hidden="true">{words.value(value, prop)}</span>
    </label>
  );
}

/** A part was dropped on another one. */
function Question({ plan }: { plan: Plan }) {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { scene } = useWorkbench();
  const words = useWords();
  const first = useRef<HTMLDivElement>(null);
  useEffect(() => first.current?.querySelector("button")?.focus(), []);
  const old = scene.parts.find(({ id }) => id === plan.replaces);
  const definition = workbench.parts.find(plan.parts[0]?.type ?? "");
  const answer = (commands: Plan["commands"]) => {
    workbench.ask(undefined);
    workbench.run(commands);
  };
  if (!old || !definition) return null;
  const message = translator.text("bench.replace", {
    old: words.name(old),
    next: translator.local(definition.name),
  });
  return (
    <div
      ref={first}
      className="bench-bar"
      role="alertdialog"
      aria-label={message}
      onKeyDown={(event) => event.key === "Escape" && workbench.ask(undefined)}
    >
      <p>{message}</p>
      <button type="button" className="button main" onClick={() => answer(plan.commands)}>
        {translator.text("bench.replaceYes")}
      </button>
      <button type="button" className="button" onClick={() => answer(plan.otherwise ?? [])}>
        {translator.text("bench.replaceNo")}
      </button>
      <Button icon="close" label="dialog.cancel" onClick={() => workbench.ask(undefined)} />
    </div>
  );
}
