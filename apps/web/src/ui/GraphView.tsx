import { MOMENTS, speedForGraphs } from "@lab/bench";
import { type Display, parseFormula, shownUnit } from "@lab/model";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { download, fileNameFor } from "../files.ts";
import { useNumbers, useOptional, useRun, useTools, useWords, useWorkbench } from "../hooks.ts";
import { useTranslator } from "../i18n.ts";
import { tableOf, toCsv, withAcross, withLine, withoutLine } from "../logic/displays.ts";

import { SeriesSource } from "../logic/series.ts";
import { Plot, type PlotShowing, STRIP_HEIGHT } from "../plot.ts";
import { Button, Choice, ChooseAndDo, Field, useDraft } from "./controls.tsx";
import { displayName } from "./Panel.tsx";
import { ReferenceChoice, References } from "./PropInput.tsx";
import { SPEEDS } from "./Toolbar.tsx";

export function GraphView({ display }: { display: Display }) {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { scene, lab } = useWorkbench();
  const words = useWords();
  const speed = useRun((run) => run.speed);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [plot, setPlot] = useState<Plot>();
  const [editing, setEditing] = useState(false);
  const showing: PlotShowing = { display, translator, words, level: lab.level };
  const latest = useRef(showing);
  latest.current = showing;
  useEffect(() => {
    if (!canvas.current) return;
    const next = new Plot(canvas.current, workbench, latest.current);
    setPlot(next);
    return () => next.dispose();
  }, [workbench]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `showing` is always a new object
  useEffect(() => plot?.show(latest.current), [plot, display, translator, words, lab.level]);
  useOptional(plot?.changes, plot?.getVersion ?? never);

  const units = new Set(display.y?.map((name) => words.unit(name)));
  const slower = tableOf(scene, display.y?.[0] ?? "")
    ? undefined
    : speedForGraphs(scene, speed, MOMENTS, SPEEDS);
  return (
    <div className="display">
      <div className="plot-area">
        {slower !== undefined && (
          <p className="graph-hint">
            {translator.text("graph.tooFast")}{" "}
            <button type="button" className="link" onClick={() => workbench.setSpeed(slower)}>
              {translator.text("graph.slower", { speed: translator.number(slower) })}
            </button>
          </p>
        )}
        <PlotKeys plot={plot} display={display} minHeight={units.size * (STRIP_HEIGHT + 14) + 40}>
          <canvas ref={canvas} />
        </PlotKeys>
      </div>
      <div className="readout">
        <div className="row">
          <Button icon="add" label="graph.zoomIn" onClick={() => plot?.zoomBy(1.5)} />
          <Button icon="minus" label="graph.zoomOut" onClick={() => plot?.zoomBy(1 / 1.5)} />
          <Button
            icon="fit"
            label="graph.everything"
            disabled={!plot?.zoomed}
            onClick={() => plot?.fitAll()}
          />
          <Button
            icon="settings"
            label="graph.edit"
            aria-pressed={editing}
            onClick={() => setEditing(!editing)}
          />
        </div>
        {editing ? (
          <GraphSettings display={display} onDone={() => setEditing(false)} />
        ) : (
          plot && <Numbers plot={plot} display={display} />
        )}
      </div>
    </div>
  );
}

const never = () => 0;

/** The keyboard moves the cursor like a slider, and screen readers read the values there. */
function PlotKeys({
  plot,
  display,
  minHeight,
  children,
}: {
  plot: Plot | undefined;
  display: Display;
  minHeight: number;
  children: ReactNode;
}) {
  const translator = useTranslator();
  const words = useWords();
  const readout = plot?.readout();
  const read = (value: number | undefined, unit: string, name: string) => {
    if (value === undefined) return "";
    const [part = "", key = ""] = name.split(".");
    return `${words.quantity(name)}: ${words.reading(value, unit, part, key)}`;
  };
  const text = readout
    ? [
        read(readout.x, readout.xUnit, display.x ?? "time"),
        ...readout.lines.map(({ name, unit, value }) => read(value, unit, name)),
      ]
        .filter(Boolean)
        .join(". ")
    : "";
  const onKeyDown = (event: KeyboardEvent) => {
    if (!plot || event.ctrlKey || event.metaKey || event.altKey) return;
    const sign = event.key === "ArrowLeft" || event.key === "ArrowDown" ? -1 : 1;
    switch (event.key) {
      case "ArrowLeft":
      case "ArrowRight":
        if (event.shiftKey) plot.panBy(sign * 0.1);
        else plot.moveCursor(sign);
        break;
      case "PageDown":
      case "PageUp":
        plot.moveCursor(event.key === "PageDown" ? -10 : 10);
        break;
      case "+":
      case "=":
        plot.zoomBy(1.5);
        break;
      case "-":
        plot.zoomBy(1 / 1.5);
        break;
      case "0":
        plot.fitAll();
        break;
      case "a":
      case "b":
        plot.mark(event.key);
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <div
      className="plot"
      style={{ minHeight }}
      role="slider"
      tabIndex={0}
      aria-label={translator.text("graph.cursor", {
        list: words.list((display.y ?? []).map((name) => words.quantity(name))),
        across: words.quantity(display.x ?? "time"),
      })}
      aria-description={translator.text("graph.keys")}
      aria-valuenow={readout?.x ?? 0}
      aria-valuetext={text || translator.text("graph.noCursor")}
      onKeyDown={onKeyDown}
    >
      {children}
    </div>
  );
}

/** Values at the cursor, gradients, areas and the best fit. */
function Numbers({ plot, display }: { plot: Plot; display: Display }) {
  const translator = useTranslator();
  const { lab } = useWorkbench();
  const words = useWords();
  useSyncExternalStore(plot.changes.subscribe, plot.getVersion);
  useNumbers();
  const { x, xUnit, a, b, lines, fit } = plot.readout();
  // Differences are small sometimes, so beginners see three digits here too.
  const level = lab.level === "starter" ? "standard" : lab.level;
  const number = (value: number, unit: string) => translator.quantity(value, unit, level);
  const across = shownUnit(xUnit);
  const per = (unit: string) => (across ? `${shownUnit(unit) || "1"}/${across}` : unit);
  const times = (unit: string) => [shownUnit(unit), across].filter(Boolean).join("·");
  const [first] = lines;
  return (
    <>
      <p className="readout-x">
        {x === undefined
          ? translator.text("graph.point")
          : `${words.quantity(display.x ?? "time")}: ${number(x, xUnit)}`}
      </p>
      <ul className="legend">
        {lines.map(({ name, unit, value, gradient, area }, index) => (
          <li key={name}>
            <button
              type="button"
              aria-pressed={plot.active === index}
              onClick={() => {
                plot.active = index;
              }}
            >
              <span className={`key series-${index + 1}`} />
              {lines.length > 1 && <span className="line-number">{index + 1}</span>}
              <span>{words.quantity(name)}</span>
            </button>
            {value !== undefined && <strong>{number(value, unit)}</strong>}
            {plot.active === index && gradient !== undefined && (
              <small>
                {translator.text("graph.gradient", { value: number(gradient, per(unit)) })}
              </small>
            )}
            {area !== undefined && (
              <small>{translator.text("graph.area", { value: number(area, times(unit)) })}</small>
            )}
          </li>
        ))}
      </ul>
      {display.fit && first && (
        <p>
          {fit ? (
            <>
              <strong>{display.fit === "line" ? "y = m x + c" : "y = m x"}</strong>
              <br />m = {number(fit.m, per(first.unit))}
              {display.fit === "line" && (
                <>
                  <br />c = {number(fit.c, first.unit)}
                </>
              )}
              <br />
              R² = {translator.fixed(fit.r2, 4)}
            </>
          ) : (
            translator.text("graph.noFit")
          )}
        </p>
      )}
      <div className="row">
        {(["a", "b"] as const).map((which) => (
          <button
            key={which}
            type="button"
            className="button"
            aria-pressed={plot.marks[which]}
            onClick={() => plot.mark(which)}
          >
            {translator.text("graph.mark", { name: which.toUpperCase() })}
          </button>
        ))}
      </div>
      {a !== undefined && b !== undefined && (
        <p>{translator.text("graph.between", { value: number(Math.abs(b - a), xUnit) })}</p>
      )}
    </>
  );
}

/** What the graph shows. */
function GraphSettings({ display, onDone }: { display: Display; onDone: () => void }) {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { scene, lab } = useWorkbench();
  const words = useWords();
  const { y = [], x = "time", theory = [], fit } = display;
  const set = (next: Display) =>
    workbench.run([{ command: "setDisplay", scene: scene.id, display: next }]);
  const tables = scene.displays
    .filter(({ type }) => type === "table")
    .flatMap((table) =>
      (table.columns ?? []).map(({ id }) => {
        const value = `${table.id}.${id}`;
        const name = `${displayName(translator, scene.displays, table)}: ${words.quantity(value)}`;
        return { value, text: name };
      }),
    );
  const setTheory = (index: number, formula: string) => {
    const next = theory.map((one, at) => (at === index ? formula : one));
    if (index === theory.length) next.push(formula);
    const { theory: _old, ...rest } = display;
    const kept = next.filter((one) => one.trim() !== "");
    return set(kept.length > 0 ? { ...rest, theory: kept } : rest);
  };
  const csv = () => {
    const data = new SeriesSource(workbench.recording, workbench.parts).read(
      scene,
      lab.seed,
      display,
    );
    const columns = [data.x, ...data.lines];
    const header = columns.map(({ name, unit }) => words.heading(name, shownUnit(unit)));
    const rows = data.moments.map((_, row) => columns.map(({ values }) => values[row]));
    const name = displayName(translator, scene.displays, display);
    download(
      toCsv(header, rows, translator.decimal),
      fileNameFor(`${translator.local(lab.title)} ${name}`, "csv"),
      "text/csv;charset=utf-8",
    );
  };
  const editable = workbench.access === "full";
  return (
    <div className="fields">
      <ReferenceChoice
        label={translator.text("graph.across")}
        kind="quantity"
        value={x}
        extra={[{ value: "time", text: translator.text("quantity.time") }, ...tables]}
        disabled={!editable}
        onChange={(next) => set(withAcross(scene, display, next))}
      />
      <div className="field">
        <span>{translator.text("graph.lines")}</span>
        <ul className="chosen-lines">
          {y.map((name) => (
            <li key={name}>
              <span>{words.quantity(name)}</span>
              <Button
                icon="delete"
                label="graph.removeLine"
                name={translator.text("graph.remove", { name: words.quantity(name) })}
                disabled={!editable || y.length === 1}
                onClick={() => {
                  const next = withoutLine(display, name);
                  if (next) set(next);
                }}
              />
            </li>
          ))}
        </ul>
      </div>
      {y.length < 8 && editable && (
        <Field label={translator.text("graph.addLine")}>
          {(id) => (
            <ChooseAndDo
              id={id}
              icon="add"
              action="graph.addThis"
              onDo={(name) => set(withLine(scene, display, name))}
            >
              <References kind="quantity" extra={[{ value: "", text: "…" }, ...tables]} />
            </ChooseAndDo>
          )}
        </Field>
      )}
      <Choice
        label={translator.text("graph.fit")}
        value={fit ?? "none"}
        disabled={!editable}
        options={(["none", "line", "proportional"] as const).map((value) => ({
          value,
          text: translator.text(`graph.fit.${value}`),
        }))}
        onChange={(next) => {
          const { fit: _old, ...rest } = display;
          set(next === "none" ? rest : { ...rest, fit: next });
        }}
      />
      {[...theory, ""].slice(0, 4).map((formula, index) => (
        <FormulaField
          // biome-ignore lint/suspicious/noArrayIndexKey: formulas have no other name than their place
          key={index}
          label={translator.text("graph.theory", {
            unit: shownUnit(words.unit(y[0] ?? "")) || "1",
          })}
          value={formula}
          names={["x", "t"]}
          disabled={!editable}
          onCommit={(next) => setTheory(index, next)}
        />
      ))}
      <div className="row">
        <Button icon="save" label="table.csv" wide onClick={csv} />
        <Button
          icon="delete"
          label="graph.delete"
          wide
          disabled={!editable}
          onClick={() =>
            workbench.run([{ command: "removeDisplay", scene: scene.id, display: display.id }])
          }
        />
        <button type="button" className="button" onClick={onDone}>
          {translator.text("dialog.done")}
        </button>
      </div>
    </div>
  );
}

/** A field for a formula, which is checked before it is taken. */
export function FormulaField({
  label,
  value,
  names,
  disabled = false,
  onCommit,
}: {
  label: string;
  value: string;
  names: readonly string[];
  disabled?: boolean;
  onCommit: (formula: string) => boolean;
}) {
  const translator = useTranslator();
  const valid = (text: string) => text.trim() === "" || parseFormula(text, names) !== undefined;
  const { refused, input } = useDraft(value, (text) => valid(text) && onCommit(text.trim()));
  const wrong = refused || !valid(value);
  const list = names.join(", ") || "–";
  return (
    <Field label={label} problem={wrong && translator.text("formula.wrong", { names: list })}>
      {(id, describedBy) => (
        <input
          id={id}
          autoComplete="off"
          spellCheck={false}
          placeholder={translator.text("formula.example")}
          aria-invalid={wrong}
          aria-describedby={describedBy}
          disabled={disabled}
          {...input}
        />
      )}
    </Field>
  );
}
