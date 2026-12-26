import { mayChange, reachedFrom, type TextKey } from "@lab/bench";
import {
  type Command,
  JUNCTION,
  type Level,
  type Part,
  type PartDefinition,
  portsOf,
  type Setting,
  settingOf,
  settingsOf,
  splitEnd,
  unitAfter,
  type Value,
} from "@lab/model";
import { useId, useState } from "react";
import brand from "../../../../brand.json" with { type: "json" };
import { useNumbers, useTools, useWords, useWorkbench } from "../hooks.ts";
import { accuracyPage, useTranslator } from "../i18n.ts";
import { graphOf } from "../logic/displays.ts";

import { removeWire, type Wire } from "../logic/wiring.ts";
import { Button, Check, Choice, ChooseAndDo, TextField } from "./controls.tsx";
import { Icon } from "./icons.tsx";
import { NumberInput, PropInput } from "./PropInput.tsx";

/** The selected part, or the scene and the lab if nothing is selected. */
export function Properties() {
  const translator = useTranslator();
  const { selected, selection, wire } = useWorkbench();
  return (
    <section className="properties" aria-labelledby="properties-title">
      <h2 id="properties-title">{translator.text("properties.title")}</h2>
      {selected && selected.type !== JUNCTION ? (
        <Selected key={selected.id} part={selected} />
      ) : wire ? (
        <SelectedWire wire={wire.wire} />
      ) : selection.size > 1 ? (
        <p>{translator.text("bench.count", { number: String(selection.size) })}</p>
      ) : (
        <SceneProperties />
      )}
    </section>
  );
}

function Selected({ part }: { part: Part }) {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { scene } = useWorkbench();
  const words = useWords();
  const definition = workbench.parts.find(part.type);
  if (!definition) return <p>{translator.text("properties.unknown")}</p>;
  const disabled = !workbench.editable || part.locked === true;
  const { language } = translator;
  const isText = definition.type === "common.text";
  const isSilent =
    definition.type === "common.image" && !part.text && part.props.decoration !== true;
  const nameKey: TextKey = isText
    ? "properties.text"
    : definition.type === "common.image"
      ? "properties.description"
      : "properties.name";
  return (
    <>
      <p className="part-name">
        <strong>{words.name(part)}</strong>
        {definition.symbol && <span>{words.title(part)}</span>}
      </p>
      <TextField
        label={translator.text(nameKey)}
        value={part.text ? translator.local(part.text) : ""}
        lines={isText}
        disabled={disabled}
        onCommit={(typed) => {
          const plain = isText ? typed : typed.trim().slice(0, 200);
          const text = plain === "" ? null : { ...part.text, [language]: plain };
          return workbench.run([{ command: "setPart", scene: scene.id, part: part.id, text }]);
        }}
      />
      {isSilent && <p className="field-problem">{translator.text("image.silent")}</p>}
      {Object.entries(definition.props).map(([name, prop]) => (
        <PropInput
          key={name}
          part={part}
          name={name}
          prop={prop}
          disabled={!mayChange(scene, part, name, workbench.parts, workbench.access === "full")}
        />
      ))}
      <Readings part={part} definition={definition} />
      <Connections key={part.id} part={part} definition={definition} />
    </>
  );
}

function SelectedWire({ wire }: { wire: Wire }) {
  const words = useWords();
  const translator = useTranslator();
  return (
    <>
      <p className="part-name">
        <strong>
          {translator.text("bench.wireBetween", {
            from: words.end(wire[0]),
            to: words.end(wire[1]),
          })}
        </strong>
      </p>
      <p className="wire-values">
        <WireValues wire={wire} />
      </p>
    </>
  );
}

/** What can also be seen with the mouse on the wire. */
function WireValues({ wire }: { wire: Wire }) {
  const { bench } = useTools();
  useNumbers();
  return (bench.current?.readWire(wire) ?? []).map((line) => (
    <span key={line.split(":")[0]}>{line}</span>
  ));
}

function Readings({ part, definition }: { part: Part; definition: PartDefinition }) {
  const translator = useTranslator();
  const names = Object.keys(definition.quantities);
  if (names.length === 0) return null;
  return (
    <section className="readings">
      <h3>{translator.text("properties.readings")}</h3>
      <dl>
        {names.map((name) => (
          <ReadingRow key={name} part={part} name={name} definition={definition} />
        ))}
      </dl>
    </section>
  );
}

/** One measured value. The button tells how far it can be trusted. */
function ReadingRow({
  part,
  name,
  definition,
}: {
  part: Part;
  name: string;
  definition: PartDefinition;
}) {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { scene, lab } = useWorkbench();
  const words = useWords();
  const [open, setOpen] = useState(false);
  const id = useId();
  useNumbers();
  const quantity = `${part.id}.${name}`;
  const { name: label, unit } = definition.quantities[name] ?? { name: {}, unit: "" };
  const measured = workbench.measure(quantity);
  const about = workbench.explain(quantity);
  const shown = measured ? words.reading(measured.value, unit, part.id, name) : "–";
  const tolerance =
    about?.tolerance == null
      ? undefined
      : translator.quantity(about.tolerance, unitAfter(unit), "standard");
  return (
    <div className="reading">
      <dt>{translator.local(label)}</dt>
      <dd>
        {/* Numbers and units keep their order in languages that are written from the right. */}
        <bdi dir="ltr">
          {measured?.alternating && "~ "}
          {shown}
          {lab.level === "advanced" && tolerance && ` ± ${tolerance}`}
        </bdi>
        <button
          type="button"
          className="about"
          aria-expanded={open}
          aria-controls={id}
          aria-label={translator.text("accuracy.show", { quantity: translator.local(label) })}
          onClick={() => setOpen(!open)}
        >
          {about?.grade === "trendOnly" ? "≈" : "✓"}
        </button>
        <button
          type="button"
          className="about"
          title={translator.text("graph.show")}
          aria-label={translator.text("graph.showOf", { quantity: translator.local(label) })}
          onClick={() => workbench.run([graphOf(scene, quantity)])}
        >
          <Icon name="graph" />
        </button>
      </dd>
      {open && (
        <dd id={id} className="accuracy">
          {!about ? (
            translator.text("accuracy.unknown")
          ) : (
            <>
              <p>
                {about.grade === "checked"
                  ? translator.text("accuracy.checked", { tolerance: tolerance ?? "–" })
                  : translator.text("accuracy.trendOnly")}
              </p>
              {measured?.alternating && <p>{translator.text("accuracy.effective")}</p>}
              <p>
                {translator.text("accuracy.method", { method: translator.method(about.method) })}
              </p>
              <p>
                {about.sources.map((source) => {
                  const isTest = source.startsWith("tests/");
                  return (
                    <a
                      key={source}
                      href={
                        isTest
                          ? accuracyPage(translator.language)
                          : `${brand.repository}/blob/HEAD/${source}`
                      }
                      target="_blank"
                      rel="noreferrer"
                    >
                      {translator.text(isTest ? "accuracy.tests" : "accuracy.source")}
                    </a>
                  );
                })}
              </p>
              <p>{translator.text("accuracy.reviewed")}</p>
            </>
          )}
        </dd>
      )}
    </div>
  );
}

/** Wiring without a mouse: every connection point has a list of everything it can lead to. */
function Connections({ part, definition }: { part: Part; definition: PartDefinition }) {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { scene } = useWorkbench();
  const words = useWords();
  const [news, setNews] = useState("");
  const ports = portsOf(part, definition, scene);
  if (ports.length === 0) return null;
  const others = scene.parts.flatMap((other) => {
    const known = other.id === part.id ? undefined : workbench.parts.find(other.type);
    if (!known || other.type === JUNCTION) return [];
    return portsOf(other, known, scene).map((name) => `${other.id}.${name}`);
  });
  const run = (commands: Command[]) => workbench.run(commands);
  return (
    <section className="connections" data-section="connections">
      <h3>{translator.text("properties.connections")}</h3>
      {/* The list stays where it is, so people who do not see it must hear what has changed. */}
      <p className="visually-hidden" role="status">
        {news}
      </p>
      {ports.map((name) => {
        const end = `${part.id}.${name}`;
        const reached = reachedFrom(scene, end);
        const label = translator.text("properties.connect", { port: words.port(name) });
        return (
          <div key={name} className="field">
            <label htmlFor={`connect-${name}`}>{label}</label>
            <ul>
              {reached.map((to) => {
                const piece = pieceBetween(end, to);
                return (
                  <li key={to}>
                    <span>
                      {words.end(to)}
                      <small className="wire-values">{piece && <WireValues wire={piece} />}</small>
                    </span>
                    {workbench.editable && (
                      <Button
                        icon="delete"
                        label="properties.disconnect"
                        name={translator.text("properties.disconnectFrom", { end: words.end(to) })}
                        onClick={() => {
                          if (run(piece ? removeWire(scene, piece) : [])) {
                            setNews(
                              translator.text("properties.disconnected", { end: words.end(to) }),
                            );
                          }
                          document.getElementById(`connect-${name}`)?.focus();
                        }}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
            {workbench.editable && (
              <ChooseAndDo
                id={`connect-${name}`}
                icon="wire"
                action="properties.connectNow"
                onDo={(to) => {
                  if (run([{ command: "connect", scene: scene.id, from: end, to }]))
                    setNews(translator.text("properties.connected", { end: words.end(to) }));
                }}
              >
                <option value="">{translator.text("properties.connectTo")}</option>
                {others
                  .filter((to) => !reached.includes(to))
                  .map((to) => (
                    <option key={to} value={to}>
                      {words.end(to)}
                    </option>
                  ))}
              </ChooseAndDo>
            )}
          </div>
        );
      })}
    </section>
  );

  /** The wire that begins here and leads to the other point, or a piece of it. */
  function pieceBetween(end: string, to: string): Wire | undefined {
    const direct = scene.connections.find((wire) => wire.includes(end) && wire.includes(to));
    if (direct) return direct;
    // Past corners: the piece next to the other point belongs to it alone or ends in a branch.
    return scene.connections.find(
      (wire) =>
        wire.includes(to) &&
        wire.some((one) => one !== to && reachedFrom(scene, one).includes(end)) &&
        wire.some(
          (one) => scene.parts.find(({ id }) => id === splitEnd(one)[0])?.type === JUNCTION,
        ),
    );
  }
}

const LEVELS: readonly Level[] = ["starter", "standard", "advanced"];

function SceneProperties() {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { scene, lab } = useWorkbench();
  const disabled = workbench.access === "view";
  const set = (name: string, value: Value) =>
    workbench.run([{ command: "setScene", scene: scene.id, settings: { [name]: value } }]);
  const all = Object.entries(settingsOf(scene.subject));
  // Few people need the numbers and switches.
  const isChoice = ([, { prop }]: [string, Setting]) => prop.kind === "choice";
  const field = ([name, { prop }]: [string, Setting]) => {
    const label = translator.local(prop.name);
    const value = settingOf(scene, name, lab.level) ?? prop.default;
    switch (prop.kind) {
      case "number":
        return (
          <NumberInput
            key={name}
            label={label}
            prop={prop}
            value={value}
            disabled={disabled}
            onChange={(next) => set(name, next)}
          />
        );
      case "flag":
        return (
          <Check
            key={name}
            label={label}
            checked={value === true}
            disabled={disabled}
            onChange={(next) => set(name, next)}
          />
        );
      case "choice":
        return (
          <Choice
            key={name}
            label={label}
            value={String(value)}
            disabled={disabled}
            options={Object.entries(prop.choices).map(([choice, text]) => ({
              value: choice,
              text: translator.local(text),
            }))}
            onChange={(next) => set(name, next)}
          />
        );
      default:
        return null;
    }
  };
  return (
    <>
      <p>{translator.text("properties.none")}</p>
      <h3>{translator.text("properties.scene")}</h3>
      {all.filter(isChoice).map(field)}
      <details>
        <summary>{translator.text("properties.more")}</summary>
        {all.filter((one) => !isChoice(one)).map(field)}
      </details>
      <h3>{translator.text("properties.lab")}</h3>
      <Choice
        label={translator.text("lab.level")}
        value={lab.level}
        disabled={disabled}
        options={LEVELS.map((level) => ({ value: level, text: translator.text(`level.${level}`) }))}
        onChange={(level) => workbench.run([{ command: "setLab", level }])}
      />
    </>
  );
}
