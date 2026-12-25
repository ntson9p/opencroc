import type { ReactNode } from "react";
import { useNumbers, useRun, useTools, useWorkbench } from "../hooks.ts";
import { useTranslator } from "../i18n.ts";
import { usePreferences } from "../preferences.ts";
import { Button } from "./controls.tsx";

/** 0.001× to 100× in steps of 1, 2 and 5. */
export const SPEEDS = [
  0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100,
];

/** Everything that runs the lab. Projectors and touch boards get large buttons. */
export function RunControls({ large = false }: { large?: boolean }) {
  const translator = useTranslator();
  const { workbench } = useTools();
  const running = useRun((run) => run.running);
  const speed = useRun((run) => run.speed);
  const stopped = useRun((run) => run.error !== undefined);
  const { preferences, change } = usePreferences();
  const { runner } = workbench;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a <fieldset> cannot be laid out as a row everywhere
    <div
      role="group"
      className={large ? "run large" : "run"}
      aria-label={translator.text("run.controls")}
    >
      {running ? (
        <Button icon="pause" label="run.pause" wide main onClick={() => runner.pause()} />
      ) : (
        <Button
          icon="play"
          label="run.play"
          wide
          main
          disabled={stopped}
          onClick={() => runner.play()}
        />
      )}
      <Button
        icon="step"
        label="run.step"
        disabled={stopped || running}
        onClick={() => void runner.step()}
      />
      <Button icon="reset" label="run.reset" onClick={() => workbench.reset()} />
      <label className="speed">
        <span className="phone-hidden">{translator.text("run.speed")}</span>
        <select
          aria-label={translator.text("run.speed")}
          value={speed}
          onChange={(event) => workbench.setSpeed(Number(event.target.value))}
        >
          {SPEEDS.map((value) => (
            <option key={value} value={value}>
              {translator.number(value)}×
            </option>
          ))}
        </select>
      </label>
      <Button
        icon={preferences.sound ? "soundOn" : "soundOff"}
        label={preferences.sound ? "sound.on" : "sound.off"}
        aria-pressed={preferences.sound}
        onClick={() => change({ sound: !preferences.sound })}
      />
      <Clock />
    </div>
  );
}

export function Toolbar({ children }: { children: ReactNode }) {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { canUndo, canRedo } = useWorkbench();
  return (
    <section className="toolbar" aria-label={translator.text("app.tools")}>
      {workbench.access === "full" && (
        <div className="row">
          <Button
            icon="undo"
            label="edit.undo"
            disabled={!canUndo}
            onClick={() => workbench.undo()}
          />
          <Button
            icon="redo"
            label="edit.redo"
            disabled={!canRedo}
            onClick={() => workbench.redo()}
          />
        </div>
      )}
      <RunControls />
      {children}
    </section>
  );
}

function Clock() {
  const translator = useTranslator();
  const { workbench } = useTools();
  useNumbers();
  const { time, speed, running, achieved } = workbench.getRun();
  // In slow motion, more decimals show that time is moving.
  const decimals = Math.min(Math.max(1 - Math.floor(Math.log10(speed)), 1), 4);
  const shown = Math.floor((time / 1e9) * 10 ** decimals + 1e-6) / 10 ** decimals;
  // Small dips are normal. Only a lasting slowdown is worth a message.
  const behind = running && achieved < 0.9 ? achieved * speed : 0;
  return (
    <>
      <span className="clock">
        <span className="phone-hidden">{translator.text("run.time")}: </span>
        {translator.fixed(shown, decimals)} s
      </span>
      <span className="behind" role="status">
        {behind > 0 &&
          translator.text("run.behind", {
            speed: translator.number(behind, 2),
            wanted: translator.number(speed),
          })}
      </span>
    </>
  );
}
