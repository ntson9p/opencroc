import type { Translator } from "@lab/bench";
import type { Display } from "@lab/model";
import { useState } from "react";
import { useTools, useWorkbench } from "../hooks.ts";
import { useTranslator } from "../i18n.ts";
import { isGraph, newTable } from "../logic/displays.ts";
import { Button } from "./controls.tsx";
import { GraphView } from "./GraphView.tsx";
import { TableView } from "./TableView.tsx";

/** Its title, or "Graph 2". */
export function displayName(
  translator: Translator,
  displays: readonly Display[],
  display: Display,
): string {
  if (display.title) return translator.local(display.title);
  const same = displays.filter(({ type }) => type === display.type);
  return translator.text(isGraph(display) ? "graph.name" : "table.name", {
    number: String(same.indexOf(display) + 1),
  });
}

/** Graphs and tables below the bench, one at a time. */
export function Panel({
  added,
  onClose,
}: {
  /** Whether something was added since the scene has been shown. */
  added: boolean;
  /** Left out where nothing could open them again. */
  onClose?: () => void;
}) {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { scene, selected } = useWorkbench();
  const [chosen, setChosen] = useState<{ scene: string; display: string; count: number }>();
  const [large, setLarge] = useState(false);
  const displays = scene.displays.filter(({ type }) => type === "graph" || type === "table");
  // A lab shows its first one. Whatever is added later comes to the front.
  const stays = chosen?.scene === scene.id && chosen.count >= displays.length;
  const display =
    (stays && displays.find(({ id }) => id === chosen.display)) || displays.at(added ? -1 : 0);
  const editable = workbench.access === "full";

  /** What a new graph shows first: something of the selected part, or of the first one. */
  const suggested = (): string | undefined => {
    const useful = (part: (typeof scene.parts)[number]) => {
      const quantities = workbench.parts.find(part.type)?.quantities ?? {};
      const name = ["current", "voltage", ...Object.keys(quantities)].find((one) =>
        Object.hasOwn(quantities, one),
      );
      return name === undefined ? [] : [`${part.id}.${name}`];
    };
    return (selected && useful(selected)[0]) ?? scene.parts.flatMap(useful)[0];
  };
  const first = suggested();
  const addGraph = () => {
    if (first === undefined) return;
    workbench.run([
      { command: "addDisplay", scene: scene.id, display: { type: "graph", x: "time", y: [first] } },
    ]);
  };
  const addTable = () =>
    workbench.run([
      {
        command: "addDisplay",
        scene: scene.id,
        display: newTable(first === undefined ? [] : [first]),
      },
    ]);
  return (
    <section
      className={large ? "panel large" : "panel"}
      aria-label={translator.text("panel.title")}
    >
      <div className="panel-tabs">
        {displays.map((one) => (
          <button
            key={one.id}
            type="button"
            className="tab"
            aria-current={one.id === display?.id}
            onClick={() => setChosen({ scene: scene.id, display: one.id, count: displays.length })}
          >
            {displayName(translator, displays, one)}
          </button>
        ))}
        {editable && (
          <>
            <Button
              icon="graph"
              label="graph.add"
              wide
              disabled={first === undefined}
              onClick={addGraph}
            />
            <Button icon="table" label="table.add" wide onClick={addTable} />
          </>
        )}
        <span className="gap" />
        <Button
          icon={large ? "down" : "up"}
          label={large ? "panel.smaller" : "panel.larger"}
          onClick={() => setLarge(!large)}
        />
        {onClose && <Button icon="close" label="panel.close" onClick={onClose} />}
      </div>
      {!display ? (
        <p className="panel-empty">
          {translator.text(first === undefined ? "panel.noParts" : "panel.empty")}
        </p>
      ) : isGraph(display) ? (
        <GraphView key={`${scene.id} ${display.id}`} display={display} />
      ) : (
        <TableView key={`${scene.id} ${display.id}`} display={display} />
      )}
    </section>
  );
}
