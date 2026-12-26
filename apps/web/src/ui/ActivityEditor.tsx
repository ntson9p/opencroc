import {
  type Activity,
  type Check as ActivityCheck,
  LIMITS,
  parseQuantity,
  portsOf,
  problemWith,
  type Registry,
  type Scene,
  type Step,
  splitEnd,
  type Value,
} from "@lab/model";
import { useState } from "react";
import { chooseImage } from "../files.ts";
import { useTools, useWords, useWorkbench } from "../hooks.ts";
import { useTranslator } from "../i18n.ts";
import {
  around,
  insertStep,
  moveStep,
  newActivity,
  newCheck,
  removeStep,
  sceneOfStep,
  setField,
  setText,
  withStep,
} from "../logic/activities.ts";
import { Button, Check, Choice, Dialog, Field, Menu, TextField, useDraft } from "./controls.tsx";
import { displayName } from "./Panel.tsx";
import { ReferenceChoice, referencesIn } from "./PropInput.tsx";
import { sceneName } from "./SceneTabs.tsx";

/** Writes a guided activity: its steps, and what must be true at the end of each. */
export function ActivityEditor({ onClose }: { onClose: () => void }) {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { activity } = useWorkbench().lab;
  const [chosen, setChosen] = useState(workbench.getProgress().step);
  const set = (next: Activity | null) => workbench.run([{ command: "setLab", activity: next }]);
  const { steps = [] } = activity ?? {};
  const at = Math.min(chosen, steps.length - 1);
  const step = steps[at];
  return (
    <Dialog title={translator.text("activity.title")} onClose={onClose} large>
      {!activity || !step ? (
        <>
          <p>{translator.text("activity.none")}</p>
          <Button
            icon="add"
            label="activity.create"
            wide
            onClick={() => set(newActivity(translator.language))}
          />
        </>
      ) : (
        <>
          <div className="row">
            {steps.map((_, index) => (
              <button
                // biome-ignore lint/suspicious/noArrayIndexKey: steps have no other name than their number
                key={index}
                type="button"
                className="tab"
                aria-current={index === at}
                onClick={() => setChosen(index)}
              >
                {translator.text("activity.step", { number: String(index + 1) })}
              </button>
            ))}
            <Button
              icon="add"
              label="activity.addStep"
              disabled={steps.length >= LIMITS.steps}
              onClick={() => {
                if (set(insertStep(activity, at, translator.language))) setChosen(at + 1);
              }}
            />
          </div>
          <StepEditor
            key={at}
            at={at}
            step={step}
            onChange={(next) => set(withStep(activity, at, next))}
          />
          <div className="row">
            <Button
              icon="left"
              label="activity.earlier"
              disabled={at === 0}
              onClick={() => {
                if (set(moveStep(activity, at, -1))) setChosen(at - 1);
              }}
            />
            <Button
              icon="right"
              label="activity.later"
              disabled={at === steps.length - 1}
              onClick={() => {
                if (set(moveStep(activity, at, 1))) setChosen(at + 1);
              }}
            />
            <Button
              icon="delete"
              label="activity.removeStep"
              wide
              disabled={steps.length === 1}
              onClick={() => set(removeStep(activity, at))}
            />
          </div>
          <h3>{translator.text("activity.about")}</h3>
          <div className="columns">
            <TextField
              label={translator.text("activity.author")}
              value={activity.author ?? ""}
              onCommit={(text) =>
                set(setField(activity, "author", text.trim().slice(0, 200) || undefined))
              }
            />
            <TextField
              label={translator.text("activity.licence")}
              value={activity.licence ?? ""}
              onCommit={(text) =>
                set(setField(activity, "licence", text.trim().slice(0, 200) || undefined))
              }
            />
            <TextField
              label={translator.text("activity.syllabus")}
              value={activity.syllabus?.join("\n") ?? ""}
              lines
              onCommit={(text) => {
                const list = text
                  .split("\n")
                  .map((line) => line.trim().slice(0, 200))
                  .filter(Boolean)
                  .slice(0, 50);
                return set(setField(activity, "syllabus", list.length > 0 ? list : undefined));
              }}
            />
          </div>
        </>
      )}
      <form method="dialog" className="row end">
        {activity && (
          <Button icon="delete" label="activity.remove" wide onClick={() => set(null)} />
        )}
        <button type="submit" className="button main">
          {translator.text("dialog.done")}
        </button>
      </form>
    </Dialog>
  );
}

function StepEditor({
  step,
  at,
  onChange,
}: {
  step: Step;
  /** Its place in the activity. */
  at: number;
  onChange: (step: Step) => boolean;
}) {
  const translator = useTranslator();
  const { workbench, pictures } = useTools();
  const { lab } = useWorkbench();
  const { language } = translator;
  const { text, hint, image, imageText, checks = [] } = step;
  const scene = sceneOfStep(lab, at) ?? workbench.getState().scene;
  const words = useWords(scene);
  const setChecks = (next: readonly ActivityCheck[]) =>
    onChange(setField(step, "checks", next.length > 0 ? next : undefined));

  const known = scene.parts.filter(({ type }) => workbench.parts.find(type)?.group !== undefined);
  const property = referencesIn(scene, workbench.parts, words, "property")[0]?.value;
  const first = {
    quantity: referencesIn(scene, workbench.parts, words, "quantity")[0]?.value,
    property:
      property === undefined
        ? undefined
        : { name: property, value: defaultOf(scene, workbench.parts, property) },
    ends: endsIn(scene, workbench.parts),
    part: known[0]?.type,
    links: linksIn(scene, workbench.parts),
    table: scene.displays.find(({ type }) => type === "table")?.id,
  };
  const addImage = async () => {
    try {
      const chosen = await chooseImage();
      if (chosen) onChange({ ...step, image: workbench.addImage(chosen.data, chosen.kind) });
    } catch (error) {
      workbench.report(error);
    }
  };
  return (
    <div className="fields">
      <TextField
        label={translator.text("activity.text")}
        value={text[language] ?? translator.local(text)}
        lines
        onCommit={(typed) =>
          onChange({ ...step, text: setText(text, language, typed) ?? { [language]: "" } })
        }
      />
      <TextField
        label={translator.text("activity.hintText")}
        value={hint ? translator.local(hint) : ""}
        lines
        onCommit={(typed) => onChange(setField(step, "hint", setText(hint, language, typed)))}
      />
      {lab.scenes.length > 1 && (
        <Choice
          label={translator.text("activity.scene")}
          value={step.scene ?? ""}
          options={[
            { value: "", text: translator.text("activity.sameScene") },
            ...lab.scenes.map((one) => ({
              value: one.id,
              text: sceneName(translator, lab.scenes, one),
            })),
          ]}
          onChange={(id) => onChange(setField(step, "scene", id === "" ? undefined : id))}
        />
      )}
      {image === undefined ? (
        <div>
          <Button icon="open" label="image.choose" wide onClick={() => void addImage()} />
        </div>
      ) : (
        <div className="step-image">
          <img src={pictures.address(image)} alt="" />
          {!imageText && <p className="field-problem">{translator.text("activity.silent")}</p>}
          <TextField
            label={translator.text("properties.description")}
            value={imageText ? translator.local(imageText) : ""}
            onCommit={(typed) =>
              onChange(setField(step, "imageText", setText(imageText, language, typed)))
            }
          />
          <Button
            icon="delete"
            label="activity.removeImage"
            onClick={() =>
              onChange(setField(setField(step, "image", undefined), "imageText", undefined))
            }
          />
        </div>
      )}
      <h3>{translator.text("activity.checks")}</h3>
      <p>{translator.text("activity.checksHelp")}</p>
      {checks.map((check, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: checks have no other name than their place
        <div key={index} className="check-editor">
          <CheckEditor
            check={check}
            scene={scene}
            ends={first.ends}
            onChange={(next) => setChecks(checks.map((one, at) => (at === index ? next : one)))}
          />
          <Button
            icon="delete"
            label="activity.removeCheck"
            onClick={() => setChecks(checks.filter((_, at) => at !== index))}
          />
        </div>
      ))}
      {checks.length < 10 && (
        <Menu icon="add" label="activity.addCheck" wide>
          {CHECKS.map((type) => {
            const check = newCheck(type, first);
            return (
              <button
                key={type}
                type="button"
                className="button"
                disabled={!check}
                onClick={() => check && setChecks([...checks, check])}
              >
                {translator.text(`check.${type}`)}
              </button>
            );
          })}
        </Menu>
      )}
    </div>
  );
}

const CHECKS = ["value", "connected", "loop", "property", "parts", "rows", "whole"] as const;

/** Parts with two connection points. Only they can stand in a loop. */
const linksIn = (scene: Scene, parts: Registry): readonly string[] =>
  scene.parts
    .filter(({ type }) => Object.keys(parts.find(type)?.ports ?? {}).length === 2)
    .map(({ id }) => id);

/** What a property like "switch1.closed" is as long as nobody has set it. */
function defaultOf(scene: Scene, parts: Registry, property: string): Value {
  const [id, name] = splitEnd(property);
  const part = scene.parts.find((one) => one.id === id);
  return (part && parts.find(part.type)?.props[name]?.default) ?? 0;
}

function endsIn(scene: Scene, parts: Registry): readonly string[] {
  return scene.parts.flatMap((part) => {
    const definition = parts.find(part.type);
    if (!definition?.group) return [];
    return portsOf(part, definition, scene).map((name) => `${part.id}.${name}`);
  });
}

function CheckEditor({
  check,
  scene,
  ends,
  onChange,
}: {
  check: ActivityCheck;
  scene: Scene;
  ends: readonly string[];
  onChange: (check: ActivityCheck) => boolean;
}) {
  const translator = useTranslator();
  const { workbench } = useTools();
  const words = useWords(scene);
  switch (check.type) {
    case "value": {
      const { quantity = "", min, max } = check;
      const unit = words.unit(quantity);
      const measured = workbench.measure(quantity)?.value;
      // At least one limit is needed.
      const setLimit = (name: "min" | "max") => (value: number | undefined) =>
        (value !== undefined || (name === "min" ? max : min) !== undefined) &&
        onChange(setField(check, name, value));
      return (
        <div className="columns">
          <ReferenceChoice
            label={translator.text("check.value")}
            kind="quantity"
            scene={scene}
            extra={[{ value: "time", text: translator.text("quantity.time") }]}
            value={quantity}
            onChange={(next) => onChange({ type: "value", quantity: next, min: 0 })}
          />
          <Limit
            label={translator.text("check.atLeast")}
            value={min}
            unit={unit}
            onChange={setLimit("min")}
          />
          <Limit
            label={translator.text("check.atMost")}
            value={max}
            unit={unit}
            onChange={setLimit("max")}
          />
          {measured !== undefined && (
            <button
              type="button"
              className="button outlined"
              onClick={() => onChange({ ...check, ...around(measured, 0.05) })}
            >
              {translator.text("check.asNow", {
                value: translator.quantity(measured, unit, "standard"),
              })}
            </button>
          )}
        </div>
      );
    }
    case "connected":
      return (
        <div className="columns">
          {(["from", "to"] as const).map((name) => (
            <Choice
              key={name}
              label={translator.text(name === "from" ? "check.connected" : "check.with")}
              value={check[name] ?? ""}
              options={ends.map((end) => ({ value: end, text: words.end(end) }))}
              onChange={(end) => onChange({ ...check, [name]: end })}
            />
          ))}
        </div>
      );
    case "property": {
      const { property = "", value } = check;
      const [id, name] = splitEnd(property);
      const part = scene.parts.find((one) => one.id === id);
      const prop = part && workbench.parts.find(part.type)?.props[name];
      return (
        <div className="columns">
          <ReferenceChoice
            label={translator.text("check.property")}
            kind="property"
            scene={scene}
            value={property}
            onChange={(next) => {
              const value = defaultOf(scene, workbench.parts, next);
              onChange({ type: "property", property: next, value });
            }}
          />
          {prop?.kind === "flag" && (
            <Check
              label={translator.text("value.yes")}
              checked={value === true}
              onChange={(next) => onChange({ ...check, value: next })}
            />
          )}
          {prop?.kind === "number" && (
            <Limit
              label={translator.text("check.equals")}
              value={typeof value === "number" ? value : undefined}
              unit={prop.unit}
              onChange={(next) =>
                next !== undefined &&
                problemWith(prop, next) === undefined &&
                onChange({ ...check, value: next })
              }
            />
          )}
          {prop?.kind === "choice" && (
            <Choice
              label={translator.text("check.equals")}
              value={String(value)}
              options={Object.entries(prop.choices).map(([key, text]) => ({
                value: key,
                text: translator.local(text),
              }))}
              onChange={(next) => onChange({ ...check, value: next })}
            />
          )}
        </div>
      );
    }
    case "parts":
      return (
        <div className="columns">
          <Choice
            label={translator.text("check.parts")}
            value={workbench.parts.find(check.part ?? "")?.type ?? check.part ?? ""}
            options={workbench.parts.all
              .filter(
                ({ group, subject }) =>
                  group && (subject === scene.subject || subject === "common"),
              )
              .map(({ type, name }) => ({ value: type, text: translator.local(name) }))}
            onChange={(part) => onChange({ ...check, part })}
          />
          <Limit
            label={translator.text("check.atLeast")}
            value={check.count ?? 1}
            unit=""
            onChange={(count) =>
              count !== undefined &&
              Number.isInteger(count) &&
              count >= 1 &&
              onChange({ ...check, count })
            }
          />
        </div>
      );
    case "loop": {
      const { parts = [] } = check;
      const links = linksIn(scene, workbench.parts);
      const gone = parts.filter((id) => !links.includes(id));
      return (
        <fieldset className="tray">
          <legend>{translator.text("check.loop")}</legend>
          {[...gone, ...links].map((id) => (
            <Check
              key={id}
              label={words.nameOf(id)}
              checked={parts.includes(id)}
              // One part alone is no loop.
              disabled={parts.includes(id) && parts.length <= 2}
              onChange={(next) =>
                onChange({
                  ...check,
                  parts: next ? [...parts, id] : parts.filter((one) => one !== id),
                })
              }
            />
          ))}
          {gone.length > 0 && <p className="field-problem">{translator.text("properties.gone")}</p>}
        </fieldset>
      );
    }
    case "rows": {
      const tables = scene.displays.filter(({ type }) => type === "table");
      const { table = "", count = 1 } = check;
      return (
        <div className="columns">
          <Choice
            label={translator.text("check.rows")}
            value={table}
            options={[
              ...tables.map((one) => ({
                value: one.id,
                text: displayName(translator, scene.displays, one),
              })),
              ...(tables.some(({ id }) => id === table) ? [] : [{ value: table, text: table }]),
            ]}
            onChange={(next) => onChange({ ...check, table: next })}
          />
          <Limit
            label={translator.text("check.atLeast")}
            value={count}
            unit=""
            onChange={(next) =>
              next !== undefined &&
              Number.isInteger(next) &&
              next >= 1 &&
              onChange({ ...check, count: next })
            }
          />
        </div>
      );
    }
    case "whole":
      return <p>{translator.text("check.whole")}</p>;
    default:
      return <p>{translator.text("check.unknown")}</p>;
  }
}

/** A number that may be left out. */
function Limit({
  label,
  value,
  unit,
  onChange,
}: {
  label: string;
  value: number | undefined;
  unit: string;
  onChange: (value: number | undefined) => boolean;
}) {
  const translator = useTranslator();
  const { refused, input } = useDraft(
    value === undefined ? "" : translator.exact(value, unit),
    (text) => {
      if (text.trim() === "") return onChange(undefined);
      const next = parseQuantity(text, unit);
      return next !== undefined && onChange(next);
    },
  );
  return (
    <Field label={label} problem={refused && translator.text("check.wrong")}>
      {(id, describedBy) => (
        <input
          id={id}
          autoComplete="off"
          aria-invalid={refused}
          aria-describedby={describedBy}
          {...input}
        />
      )}
    </Field>
  );
}
