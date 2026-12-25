import {
  type Part,
  type PartDefinition,
  type PropDefinition,
  parseQuantity,
  problemWith,
  type Scene,
  splitEnd,
  type Value,
} from "@lab/model";
import { useRef } from "react";
import { chooseImage } from "../files.ts";
import { useTools, useWords, useWorkbench } from "../hooks.ts";
import { type Translator, useTranslator } from "../i18n.ts";
import { limitsOf, setting } from "../logic/setting.ts";
import type { SceneWords } from "../words.ts";
import { Button, Check, Choice, Field, useDraft } from "./controls.tsx";

type NumberProp = Extract<PropDefinition, { kind: "number" }>;

/** What a field says if a number does not fit. */
export const rangeText = (translator: Translator, { min, max, unit }: NumberProp): string =>
  translator.text("properties.range", {
    min: translator.exact(min, unit),
    max: translator.exact(max, unit),
  });

/** Reads numbers as people type them, such as "4k7" or "10 µF". */
export function readNumber(text: string, prop: NumberProp): number | undefined {
  const value = parseQuantity(text, prop.unit);
  return value === undefined || problemWith(prop, value) ? undefined : value;
}

/** Everything of one kind that parts of the scene have, such as "Lamp 1: current". */
export function referencesIn(
  scene: Scene,
  parts: { find(type: string): PartDefinition | undefined },
  words: SceneWords,
  kind: "quantity" | "property",
): { readonly value: string; readonly text: string; readonly group: string }[] {
  return scene.parts.flatMap((part) => {
    const definition = parts.find(part.type);
    if (!definition) return [];
    const usable =
      kind === "quantity"
        ? Object.keys(definition.quantities)
        : Object.entries(definition.props)
            .filter(([, prop]) => ["number", "flag", "choice"].includes(prop.kind))
            // Sliders do not control other notes, only parts that do something.
            .filter(() => definition.subject !== "common")
            .map(([name]) => name);
    return usable.map((name) => {
      const value = `${part.id}.${name}`;
      return { value, text: words.quantity(value), group: words.name(part) };
    });
  });
}

/** A choice between all quantities or properties of the scene, by part. */
export function ReferenceChoice({
  label,
  kind,
  value,
  extra = [],
  disabled = false,
  scene: wanted,
  onChange,
}: {
  label: string;
  kind: "quantity" | "property";
  value: string;
  /** Another scene than the one on the bench. */
  scene?: Scene;
  /** Further choices, such as "time". */
  extra?: readonly { readonly value: string; readonly text: string }[];
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const translator = useTranslator();
  const { workbench } = useTools();
  const present = useWorkbench().scene;
  const scene = wanted ?? present;
  const known = referencesIn(scene, workbench.parts, useWords(scene), kind);
  const isKnown = [...extra, ...known].some((one) => one.value === value);
  return (
    <Field label={label} problem={!isKnown && translator.text("properties.gone")}>
      {(id, describedBy) => (
        <select
          id={id}
          value={value}
          disabled={disabled}
          aria-invalid={!isKnown}
          aria-describedby={describedBy}
          onChange={(event) => onChange(event.target.value)}
        >
          {!isKnown && <option value={value}>{value}</option>}
          <References kind={kind} extra={extra} scene={wanted} />
        </select>
      )}
    </Field>
  );
}

/** The options of a list with everything that can be measured or set. */
export function References({
  kind,
  extra = [],
  scene: wanted,
}: {
  kind: "quantity" | "property";
  extra?: readonly { readonly value: string; readonly text: string }[];
  scene?: Scene | undefined;
}) {
  const { workbench } = useTools();
  const present = useWorkbench().scene;
  const scene = wanted ?? present;
  const words = useWords(scene);
  const all = referencesIn(scene, workbench.parts, words, kind);
  const groups = new Map<string, typeof all>();
  for (const one of all) groups.set(one.group, [...(groups.get(one.group) ?? []), one]);
  return (
    <>
      {extra.map((one) => (
        <option key={one.value} value={one.value}>
          {one.text}
        </option>
      ))}
      {[...groups].map(([group, list]) => (
        <optgroup key={group} label={group}>
          {list.map((one) => (
            <option key={one.value} value={one.value}>
              {one.text}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}

/** The field for one property of a part, whatever kind it is. */
export function PropInput({
  part,
  name,
  prop,
  disabled = false,
}: {
  part: Part;
  name: string;
  prop: PropDefinition;
  disabled?: boolean;
}) {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { scene } = useWorkbench();
  const label = translator.local(prop.name);
  const stored = part.props[name] ?? prop.default;
  const set = (value: Value) => {
    const present = prop.kind === "quantity" ? workbench.measure(String(value))?.value : undefined;
    return workbench.run(setting(scene, workbench.parts, part, name, value, present));
  };
  switch (prop.kind) {
    case "number": {
      const field = limitsOf(scene, workbench.parts, part, name) ?? prop;
      return (
        <NumberInput label={label} prop={field} value={stored} disabled={disabled} onChange={set} />
      );
    }
    case "flag":
      return <Check label={label} checked={stored === true} disabled={disabled} onChange={set} />;
    case "choice":
      return (
        <Choice
          label={label}
          value={String(stored)}
          disabled={disabled}
          options={Object.entries(prop.choices).map(([value, text]) => ({
            value,
            text: translator.local(text),
          }))}
          onChange={set}
        />
      );
    case "quantity":
    case "property":
      return (
        <ReferenceChoice
          label={label}
          kind={prop.kind}
          value={String(stored)}
          extra={[{ value: "", text: translator.text("properties.nothing") }]}
          disabled={disabled}
          onChange={set}
        />
      );
    case "image":
      return <ImageInput part={part} name={name} disabled={disabled} />;
    default:
      return <TargetValue part={part} stored={stored} disabled={disabled} onChange={set} />;
  }
}

export function NumberInput({
  label,
  prop,
  value,
  disabled = false,
  onChange,
}: {
  label: string;
  prop: NumberProp;
  value: Value;
  disabled?: boolean;
  onChange: (value: number) => boolean;
}) {
  const translator = useTranslator();
  // A file from elsewhere can hold anything. It is shown as it is, and marked.
  const shown = typeof value === "number" ? translator.exact(value, prop.unit) : String(value);
  const { refused, input } = useDraft(shown, (text) => {
    const next = readNumber(text, prop);
    return next !== undefined && onChange(next);
  });
  const wrong = refused || problemWith(prop, value) !== undefined;
  return (
    <Field label={label} problem={wrong && rangeText(translator, prop)}>
      {(id, describedBy) => (
        <input
          id={id}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={wrong}
          aria-describedby={describedBy}
          disabled={disabled}
          {...input}
        />
      )}
    </Field>
  );
}

function ImageInput({ part, name, disabled }: { part: Part; name: string; disabled: boolean }) {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { scene } = useWorkbench();
  const choosing = useRef(false);
  const choose = async () => {
    if (choosing.current) return;
    choosing.current = true;
    try {
      const image = await chooseImage();
      if (!image) return;
      const value = workbench.addImage(image.data, image.kind);
      const target = { scene: scene.id, part: part.id };
      // The width stays, and nothing is stretched.
      const width = Number(part.props.width ?? 80);
      const height = Math.min(Math.max((width * image.height) / image.width, 5), 2000);
      workbench.run([
        { command: "setProp", ...target, name, value },
        { command: "setProp", ...target, name: "height", value: Math.round(height * 10) / 10 },
      ]);
    } catch (error) {
      workbench.report(error);
    } finally {
      choosing.current = false;
    }
  };
  return (
    <div className="field">
      <Button
        icon="open"
        label="image.choose"
        name={translator.text("image.choose")}
        wide
        disabled={disabled}
        onClick={() => void choose()}
      />
    </div>
  );
}

/** The value that a button gives to the property it controls. */
function TargetValue({
  part,
  stored,
  disabled,
  onChange,
}: {
  part: Part;
  stored: Value;
  disabled: boolean;
  onChange: (value: Value) => boolean;
}) {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { scene } = useWorkbench();
  const [id, name] = splitEnd(String(part.props.target ?? ""));
  const target = scene.parts.find((one) => one.id === id);
  const prop = target && workbench.parts.find(target.type)?.props[name];
  const label = translator.text("properties.setsTo");
  if (prop?.kind === "number") {
    const value = problemWith(prop, stored) ? prop.default : stored;
    return (
      <NumberInput
        label={label}
        prop={prop}
        value={value}
        disabled={disabled}
        onChange={onChange}
      />
    );
  }
  if (prop?.kind === "choice") {
    return (
      <Choice
        label={label}
        value={problemWith(prop, stored) ? prop.default : String(stored)}
        disabled={disabled}
        options={Object.entries(prop.choices).map(([value, text]) => ({
          value,
          text: translator.local(text),
        }))}
        onChange={onChange}
      />
    );
  }
  // Yes and no are switched over, so there is nothing to choose.
  return prop?.kind === "flag" ? <p>{translator.text("properties.switches")}</p> : null;
}
