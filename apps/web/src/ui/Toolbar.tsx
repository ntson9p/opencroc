import type { ReactNode } from "react";
import { useReadings, useRun, useTools, useWorkbench } from "../hooks.ts";
import { useTranslator } from "../i18n.ts";
import { Button } from "./controls.tsx";

const SPEEDS = [0.01, 0.1, 0.25, 0.5, 1, 2, 5, 10];

export function Toolbar({ children }: { children: ReactNode }) {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { canUndo, canRedo } = useWorkbench();
  const running = useRun((run) => run.running);
  const speed = useRun((run) => run.speed);
  const stopped = useRun((run) => run.error !== undefined);
  const { runner } = workbench;
  return (
    <section className="toolbar" aria-label={translator.text("run.controls")}>
      <Button icon="undo" label="edit.undo" disabled={!canUndo} onClick={() => workbench.undo()} />
      <Button icon="redo" label="edit.redo" disabled={!canRedo} onClick={() => workbench.redo()} />
      <span className="gap" />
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
      <Button icon="reset" label="run.reset" onClick={() => workbench.reset()} />
      <label className="speed">
        <span>{translator.text("run.speed")}</span>
        <select
          aria-label={translator.text("run.speed")}
          value={speed}
          onChange={(event) => runner.setSpeed(Number(event.target.value))}
        >
          {SPEEDS.map((value) => (
            <option key={value} value={value}>
              {translator.number(value)}×
            </option>
          ))}
        </select>
      </label>
      <Clock />
      {children}
    </section>
  );
}

function Clock() {
  const translator = useTranslator();
  const { time, speed, running, achieved } = useReadings();
  // In slow motion, more decimals show that time is moving.
  const decimals = Math.min(Math.max(1 - Math.floor(Math.log10(speed)), 1), 4);
  const shown = Math.floor((time / 1e9) * 10 ** decimals) / 10 ** decimals;
  // Small dips are normal. Only a lasting slowdown is worth a message.
  const behind = running && achieved < 0.9 ? achieved * speed : 0;
  return (
    <>
      <span className="clock">
        {translator.text("run.time", { time: translator.fixed(shown, decimals) })}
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
