import type { Step } from "@lab/model";
import { useEffect, useRef, useState } from "react";
import { useProgress, useTools, useWorkbench } from "../hooks.ts";
import { useTranslator } from "../i18n.ts";
import { withUnits } from "../logic/activities.ts";
import { Button } from "./controls.tsx";
import { Icon } from "./icons.tsx";

/** The steps of a guided activity, one at a time. Nobody is ever stopped by a check. */
export function ActivityPanel() {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { activity, title, level } = useWorkbench().lab;
  const { step: at, done } = useProgress();
  const heading = useRef<HTMLHeadingElement>(null);
  const [moved, setMoved] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the focus follows every step
  useEffect(() => {
    if (moved) heading.current?.focus();
  }, [at, moved]);
  if (!activity) return null;
  const { steps, author, licence, syllabus = [] } = activity;
  const step = steps[at];
  const go = (to: number) => {
    setMoved(true);
    workbench.goToStep(to);
  };
  const checked = step?.checks !== undefined && step.checks.length > 0;
  return (
    <section className="activity" aria-label={translator.text("activity.title")}>
      <ol className="steps">
        {steps.map((_, index) => {
          const number = String(index + 1);
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: steps have no other name than their number
            <li key={index}>
              <button
                type="button"
                aria-current={index === at ? "step" : undefined}
                aria-label={translator.text(done[index] ? "activity.stepDone" : "activity.step", {
                  number,
                })}
                onClick={() => go(index)}
              >
                {done[index] ? <Icon name="done" /> : number}
              </button>
            </li>
          );
        })}
      </ol>
      <h2 ref={heading} tabIndex={-1}>
        {step
          ? translator.text("activity.stepOf", {
              number: String(at + 1),
              count: String(steps.length),
            })
          : translator.text("activity.finished")}
      </h2>
      <div className="step">
        {step ? (
          <StepView key={at} step={step} />
        ) : (
          <>
            <p>
              {translator.text("activity.result", {
                done: String(steps.filter((_, index) => done[index]).length),
                count: String(steps.length),
              })}
            </p>
            <p>
              <small>
                {[
                  translator.local(title),
                  translator.text(`level.${level}`),
                  author,
                  licence,
                  ...syllabus,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
            </p>
          </>
        )}
      </div>
      <p className="step-state" role="status">
        {checked && done[at] && (
          <>
            <Icon name="done" /> {translator.text("activity.done")}
          </>
        )}
      </p>
      <div className="row">
        <Button icon="left" label="activity.back" disabled={at === 0} onClick={() => go(at - 1)} />
        {step && (
          <button
            type="button"
            className={!checked || done[at] ? "button main" : "button"}
            onClick={() => go(at + 1)}
          >
            {translator.text(at === steps.length - 1 ? "activity.finish" : "activity.next")}
          </button>
        )}
      </div>
    </section>
  );
}

function StepView({ step }: { step: Step }) {
  const translator = useTranslator();
  const { pictures } = useTools();
  const address = step.image === undefined ? undefined : pictures.address(step.image);
  return (
    <>
      <p className="step-text">{withUnits(translator.local(step.text))}</p>
      {address !== undefined && (
        <img src={address} alt={step.imageText ? translator.local(step.imageText) : ""} />
      )}
      {step.hint && (
        <details>
          <summary>{translator.text("activity.hint")}</summary>
          <p className="step-text">{withUnits(translator.local(step.hint))}</p>
        </details>
      )}
    </>
  );
}
