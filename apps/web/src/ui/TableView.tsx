import type { Translator } from "@lab/bench";
import {
  type Column,
  cellsOf,
  type Display,
  LIMITS,
  parseQuantity,
  shownUnit,
  unitAfter,
} from "@lab/model";
import { memo, useMemo, useState } from "react";
import { download, fileNameFor } from "../files.ts";
import { useTools, useWords, useWorkbench } from "../hooks.ts";
import { useTranslator } from "../i18n.ts";
import {
  freeColumn,
  toCsv,
  withCell,
  withColumn,
  withoutColumn,
  withoutRow,
  withRow,
} from "../logic/displays.ts";
import { Button, Choice, Dialog, TextField, useDraft } from "./controls.tsx";
import { FormulaField } from "./GraphView.tsx";
import { displayName } from "./Panel.tsx";
import { ReferenceChoice } from "./PropInput.tsx";

/** Values that were recorded, typed or calculated. */
export function TableView({ display }: { display: Display }) {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { scene, lab } = useWorkbench();
  const words = useWords();
  const [edited, setEdited] = useState<string>();
  const { columns = [], rows = [] } = display;
  const editable = workbench.access === "full";
  const set = (next: Display) =>
    workbench.run([{ command: "setDisplay", scene: scene.id, display: next }]);
  const nameOf = (column: Column) => words.quantity(`${display.id}.${column.id}`);
  const stored = columns.map(({ id }) => words.unit(`${display.id}.${id}`));
  const storedUnits = stored.join("\n");
  const cells = useMemo(() => cellsOf(display, storedUnits.split("\n")), [display, storedUnits]);
  const units = stored.map(unitAfter);
  const record = () =>
    set(
      withRow(display, (name) =>
        name === "time" ? workbench.getShown().time : workbench.measure(name)?.value,
      ),
    );
  const csv = () => {
    const header = columns.map((column, at) =>
      words.heading(nameOf(column), shownUnit(units[at] ?? ""), true),
    );
    const name = displayName(translator, scene.displays, display);
    download(
      toCsv(header, cells, translator.decimal),
      fileNameFor(`${translator.local(lab.title)} ${name}`, "csv"),
      "text/csv;charset=utf-8",
    );
  };
  const column = columns.find(({ id }) => id === edited);
  return (
    <div className="display">
      <div className="table-area">
        <table>
          <thead>
            <tr>
              <th scope="col">{translator.text("table.row")}</th>
              {columns.map((one, at) => (
                <th key={one.id} scope="col">
                  <button
                    type="button"
                    className="column"
                    disabled={!editable}
                    title={translator.text("table.editColumn")}
                    onClick={() => setEdited(one.id)}
                  >
                    <span>{nameOf(one)}</span>
                    <small>
                      {one.id}
                      {units[at] && ` · ${shownUnit(units[at])}`}
                      {one.formula !== undefined && ` = ${one.formula}`}
                    </small>
                  </button>
                </th>
              ))}
              <td />
            </tr>
          </thead>
          <tbody>
            {rows.map((_, index) => (
              <Row
                // biome-ignore lint/suspicious/noArrayIndexKey: rows have no other name than their number
                key={index}
                index={index}
                display={display}
                cells={cells[index] ?? []}
                translator={translator}
                editable={editable}
                onChange={set}
              />
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <p className="panel-empty">{translator.text("table.empty")}</p>}
      </div>
      {editable && (
        <div className="readout">
          <Button
            icon="add"
            label="table.record"
            wide
            main
            disabled={rows.length >= LIMITS.rows}
            onClick={record}
          />
          <Button
            icon="add"
            label="table.addColumn"
            wide
            disabled={columns.length >= LIMITS.columns}
            onClick={() => {
              const id = freeColumn(columns);
              if (set(withColumn(display, { id }))) setEdited(id);
            }}
          />
          <Button
            icon="graph"
            label="table.graph"
            wide
            onClick={() => {
              const [across, up] = columns;
              if (!across) return;
              workbench.run([
                {
                  command: "addDisplay",
                  scene: scene.id,
                  display: {
                    type: "graph",
                    x: `${display.id}.${across.id}`,
                    y: [`${display.id}.${(up ?? across).id}`],
                  },
                },
              ]);
            }}
          />
          <Button icon="save" label="table.csv" wide disabled={rows.length === 0} onClick={csv} />
          <Button
            icon="delete"
            label="table.delete"
            wide
            onClick={() =>
              workbench.run([{ command: "removeDisplay", scene: scene.id, display: display.id }])
            }
          />
        </div>
      )}
      {column && (
        <ColumnDialog
          table={display}
          column={column}
          onChange={(next) => set(withColumn(display, next))}
          onRemove={() => {
            const next = withoutColumn(display, column.id);
            if (next && set(next)) setEdited(undefined);
          }}
          onClose={() => setEdited(undefined)}
        />
      )}
    </div>
  );
}

const Row = memo(function Row({
  index,
  display,
  cells,
  translator,
  editable,
  onChange,
}: {
  index: number;
  display: Display;
  cells: readonly (number | undefined)[];
  translator: Translator;
  editable: boolean;
  onChange: (next: Display) => boolean;
}) {
  const { lab } = useWorkbench();
  const words = useWords();
  const level = lab.level === "starter" ? "standard" : lab.level;
  return (
    <tr>
      <th scope="row">{index + 1}</th>
      {display.columns?.map((column, at) => {
        const unit = unitAfter(words.unit(`${display.id}.${column.id}`));
        const value = cells[at];
        const typed = column.formula === undefined && column.from === undefined;
        return (
          <td key={column.id}>
            {typed && editable ? (
              <Cell
                label={translator.text("table.cell", {
                  column: words.quantity(`${display.id}.${column.id}`),
                  row: String(index + 1),
                })}
                value={value}
                unit={unit}
                translator={translator}
                onCommit={(next) => onChange(withCell(display, index, at, next))}
              />
            ) : value === undefined ? (
              "–"
            ) : (
              translator.quantity(value, unit, level)
            )}
          </td>
        );
      })}
      <td>
        {editable && (
          <Button
            icon="delete"
            label="table.deleteRow"
            name={translator.text("table.removeRow", { row: String(index + 1) })}
            onClick={() => onChange(withoutRow(display, index))}
          />
        )}
      </td>
    </tr>
  );
});

function Cell({
  label,
  value,
  unit,
  translator,
  onCommit,
}: {
  label: string;
  value: number | undefined;
  unit: string;
  translator: Translator;
  onCommit: (value: number | null) => boolean;
}) {
  const shown = value === undefined ? "" : translator.exact(value, unit);
  const { refused, input } = useDraft(shown, (text) => {
    if (text.trim() === "") return onCommit(null);
    const next = parseQuantity(text, unit);
    return next !== undefined && Number.isFinite(next) && onCommit(next);
  });
  return <input aria-label={label} aria-invalid={refused} autoComplete="off" {...input} />;
}

type Kind = "measured" | "typed" | "calculated";

function ColumnDialog({
  table,
  column,
  onChange,
  onRemove,
  onClose,
}: {
  table: Display;
  column: Column;
  onChange: (column: Column) => boolean;
  onRemove: () => void;
  onClose: () => void;
}) {
  const translator = useTranslator();
  const { id, name, unit, from, formula } = column;
  const kind: Kind =
    from !== undefined ? "measured" : formula !== undefined ? "calculated" : "typed";
  const named = name ? { name } : {};
  const columns = table.columns ?? [];
  const before = columns
    .slice(
      0,
      columns.findIndex((one) => one.id === id),
    )
    .map((one) => one.id);
  return (
    <Dialog title={translator.text("table.column", { name: id })} onClose={onClose}>
      <Choice<Kind>
        label={translator.text("table.kind")}
        value={kind}
        options={(["measured", "typed", "calculated"] as const).map((value) => ({
          value,
          text: translator.text(`table.kind.${value}`),
        }))}
        onChange={(next) =>
          onChange({
            id,
            ...named,
            ...(next === "measured"
              ? { from: "time" }
              : next === "calculated"
                ? { formula: before.at(-1) ?? "0", unit: unit ?? "" }
                : { unit: unit ?? "" }),
          })
        }
      />
      {kind === "measured" && (
        <ReferenceChoice
          label={translator.text("table.quantity")}
          kind="quantity"
          value={from ?? ""}
          extra={[{ value: "time", text: translator.text("quantity.time") }]}
          onChange={(next) => onChange({ id, ...named, from: next })}
        />
      )}
      {kind === "calculated" && (
        <FormulaField
          label={translator.text("table.formula")}
          value={formula ?? ""}
          names={before}
          onCommit={(next) => next !== "" && onChange({ ...column, formula: next })}
        />
      )}
      <TextField
        label={translator.text("table.columnName")}
        value={name ? translator.local(name) : ""}
        onCommit={(text) => {
          const { name: old, ...rest } = column;
          const plain = text.trim().slice(0, 100);
          return onChange(
            plain === "" ? rest : { ...rest, name: { ...old, [translator.language]: plain } },
          );
        }}
      />
      {kind !== "measured" && (
        <TextField
          label={translator.text("table.unit")}
          value={unit ?? ""}
          onCommit={(text) => onChange({ ...column, unit: text.trim().slice(0, 20) })}
        />
      )}
      <form method="dialog" className="row end">
        <Button
          icon="delete"
          label="table.removeColumn"
          wide
          disabled={columns.length === 1}
          onClick={onRemove}
        />
        <button type="submit" className="button main">
          {translator.text("dialog.done")}
        </button>
      </form>
    </Dialog>
  );
}
