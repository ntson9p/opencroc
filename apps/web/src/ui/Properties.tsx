import { type Part, type PartDefinition, type PropDefinition, problemWith } from "@lab/model";
import { useId } from "react";
import { useReadings, useTools, useWorkbench } from "../hooks.ts";
import { parseNumber, useTranslator } from "../i18n.ts";
import { Button, useDraft } from "./controls.tsx";

export function Properties() {
  const translator = useTranslator();
  const { selection } = useWorkbench();
  return (
    <section className="properties" aria-labelledby="properties-title">
      <h2 id="properties-title">{translator.text("properties.title")}</h2>
      {selection ? (
        <Selected key={selection.id} part={selection} />
      ) : (
        <p>{translator.text("properties.none")}</p>
      )}
    </section>
  );
}

function Selected({ part }: { part: Part }) {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { scene } = useWorkbench();
  const definition = workbench.parts.find(part.type);
  const target = { scene: scene.id, part: part.id };
  const remove = () => workbench.run([{ command: "removePart", ...target }]);
  if (!definition) {
    return (
      <>
        <p>{translator.text("properties.unknown")}</p>
        <Button icon="delete" label="properties.delete" wide onClick={remove} />
      </>
    );
  }
  const rotation = ((part.rotation ?? 0) + 90) % 360;
  return (
    <>
      <p className="part-name">
        <strong>{translator.local(definition.name)}</strong> <span>{part.id}</span>
      </p>
      {Object.entries(definition.props).map(
        ([name, prop]) =>
          prop.kind === "number" && <NumberField key={name} part={part} name={name} prop={prop} />,
      )}
      <Readings part={part} definition={definition} />
      <div className="row">
        <Button
          icon="rotate"
          label="properties.rotate"
          onClick={() => workbench.run([{ command: "movePart", ...target, rotation }])}
        />
        <Button
          icon="flip"
          label="properties.flip"
          onClick={() =>
            workbench.run([{ command: "movePart", ...target, flipped: !part.flipped }])
          }
        />
        <Button icon="delete" label="properties.delete" wide onClick={remove} />
      </div>
    </>
  );
}

function NumberField({
  part,
  name,
  prop,
}: {
  part: Part;
  name: string;
  prop: Extract<PropDefinition, { kind: "number" }>;
}) {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { scene } = useWorkbench();
  const id = useId();
  // A file from elsewhere can hold anything. It is shown as it is, and marked.
  const stored = part.props[name] ?? prop.default;
  const shown = typeof stored === "number" ? translator.number(stored, 15) : String(stored);
  const { refused: refusedDraft, input } = useDraft(shown, (text) => {
    const next = parseNumber(text);
    if (next === undefined || problemWith(prop, next)) return false;
    return workbench.run([
      { command: "setProp", scene: scene.id, part: part.id, name, value: next },
    ]);
  });
  const refused = refusedDraft || problemWith(prop, stored) !== undefined;
  return (
    <div className="field">
      <label htmlFor={id}>{translator.local(prop.name)}</label>
      <span className="with-unit">
        <input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          aria-invalid={refused}
          aria-describedby={`${id}-unit ${id}-problem`}
          {...input}
        />
        <span id={`${id}-unit`}>{prop.unit}</span>
      </span>
      <p id={`${id}-problem`} className="field-problem" role="alert">
        {refused &&
          translator.text("properties.range", {
            min: translator.number(prop.min),
            max: translator.number(prop.max),
            unit: prop.unit,
          })}
      </p>
    </div>
  );
}

function Readings({ part, definition }: { part: Part; definition: PartDefinition }) {
  const translator = useTranslator();
  const { quantities, values } = useReadings();
  return (
    <>
      <h3>{translator.text("properties.readings")}</h3>
      <dl>
        {Object.entries(definition.quantities).map(([name, { name: label, unit }]) => {
          const value = values[quantities.indexOf(`${part.id}.${name}`)];
          return (
            <div key={name}>
              <dt>{translator.local(label)}</dt>
              <dd>{value === undefined ? "–" : `${translator.fixed(value, 4)} ${unit}`}</dd>
            </div>
          );
        })}
      </dl>
    </>
  );
}
