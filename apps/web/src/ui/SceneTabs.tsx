import type { Translator } from "@lab/bench";
import { type Scene, standardParts } from "@lab/model";
import { useState } from "react";
import { useTools, useWorkbench } from "../hooks.ts";
import { useTranslator } from "../i18n.ts";
import { Button, Check, Dialog, TextField } from "./controls.tsx";

/** Its title, or "Scene 2". */
export function sceneName(translator: Translator, scenes: readonly Scene[], scene: Scene): string {
  const number = scenes.findIndex(({ id }) => id === scene.id) + 1;
  return scene.title
    ? translator.local(scene.title)
    : translator.text("scene.name", { number: String(number) });
}

export function SceneTabs() {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { lab, scene } = useWorkbench();
  const [editing, setEditing] = useState(false);
  const full = workbench.access === "full";
  if (!full && lab.scenes.length === 1) return null;
  return (
    <nav className="scenes" aria-label={translator.text("scene.tabs")}>
      {lab.scenes.map((one) => (
        <button
          key={one.id}
          type="button"
          className="tab"
          aria-current={one.id === scene.id}
          onClick={() => workbench.showScene(one.id)}
          onDoubleClick={() => full && setEditing(true)}
        >
          {sceneName(translator, lab.scenes, one)}
        </button>
      ))}
      {full && (
        <>
          <Button
            icon="add"
            label="scene.add"
            onClick={() => workbench.run([{ command: "addScene", subject: scene.subject }])}
          />
          <Button icon="edit" label="scene.edit" onClick={() => setEditing(true)} />
        </>
      )}
      {editing && <SceneDialog onClose={() => setEditing(false)} />}
    </nav>
  );
}

/** Name, place, lock and part tray of the present scene. */
function SceneDialog({ onClose }: { onClose: () => void }) {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { lab, scene } = useWorkbench();
  const place = lab.scenes.findIndex(({ id }) => id === scene.id);
  const change = (more: object) =>
    workbench.run([{ command: "setScene", scene: scene.id, ...more }]);
  return (
    <Dialog title={sceneName(translator, lab.scenes, scene)} onClose={onClose}>
      <TextField
        label={translator.text("scene.title")}
        value={scene.title ? translator.local(scene.title) : ""}
        onCommit={(text) => {
          const plain = text.trim().slice(0, 200);
          const title = plain === "" ? null : { ...scene.title, [translator.language]: plain };
          return change({ title });
        }}
      />
      <Check
        label={translator.text("scene.lock")}
        checked={scene.locked === true}
        onChange={(locked) => change({ locked })}
      />
      <Tray />
      <div className="row">
        <Button
          icon="left"
          label="scene.earlier"
          disabled={place === 0}
          onClick={() => change({ position: place - 1 })}
        />
        <Button
          icon="right"
          label="scene.later"
          disabled={place === lab.scenes.length - 1}
          onClick={() => change({ position: place + 1 })}
        />
        <Button
          icon="delete"
          label="scene.remove"
          wide
          disabled={lab.scenes.length === 1 || scene.locked === true}
          onClick={() => {
            if (workbench.run([{ command: "removeScene", scene: scene.id }])) onClose();
          }}
        />
      </div>
      <form method="dialog" className="row end">
        <button type="submit" className="button main">
          {translator.text("dialog.done")}
        </button>
      </form>
    </Dialog>
  );
}

/** Which parts students may use. */
function Tray() {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { scene } = useWorkbench();
  const { tray } = scene;
  const set = (next: readonly string[] | null) =>
    workbench.run([
      { command: "setScene", scene: scene.id, tray: next === null ? null : [...next] },
    ]);
  const known = standardParts.all.filter(
    ({ group, subject }) =>
      group !== undefined && (subject === scene.subject || subject === "common"),
  );
  // The parts that are already there are the best first suggestion.
  const present = known
    .filter(({ type }) => scene.parts.some((part) => part.type === type))
    .map(({ type }) => type);
  return (
    <>
      <Check
        label={translator.text("scene.tray")}
        checked={tray !== undefined}
        onChange={(on) => set(on ? present : null)}
      />
      {tray && (
        <fieldset className="tray">
          <legend>{translator.text("scene.trayParts")}</legend>
          {known.map(({ type, name }) => (
            <Check
              key={type}
              label={translator.local(name)}
              checked={tray.includes(type)}
              onChange={(on) => set(on ? [...tray, type] : tray.filter((one) => one !== type))}
            />
          ))}
        </fieldset>
      )}
    </>
  );
}
