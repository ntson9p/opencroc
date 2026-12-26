import type { LabFile } from "@lab/model";
import { useEffect, useState } from "react";
import { useTranslator } from "../i18n.ts";
import { Dialog } from "./controls.tsx";

type Lessons = ReturnType<typeof import("../lessons.ts").lessons>;

/** Guided activities that come with the app. */
export function ExamplesDialog({
  onOpen,
  onClose,
}: {
  onOpen: (file: LabFile) => void;
  onClose: () => void;
}) {
  const translator = useTranslator();
  const [groups, setGroups] = useState<Lessons>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let wanted = true;
    import("../lessons.ts").then(
      ({ lessons }) => {
        if (wanted) setGroups(lessons());
      },
      () => setFailed(true),
    );
    return () => {
      wanted = false;
    };
  }, []);
  return (
    <Dialog title={translator.text("examples.title")} onClose={onClose} large>
      <p>{translator.text(failed ? "examples.failed" : "examples.about")}</p>
      <div className="lab-groups">
        {groups.map(({ level, labs }) => (
          <section key={level} aria-labelledby={`examples-${level}`}>
            <h3 id={`examples-${level}`}>{translator.text(`level.${level}`)}</h3>
            <ul className="labs">
              {labs.map(({ lab, sections }) => (
                <li key={translator.local(lab.title)}>
                  <button
                    type="button"
                    className="lab-name button"
                    onClick={() => {
                      onOpen({ lab, assets: new Map() });
                      onClose();
                    }}
                  >
                    <span>{translator.local(lab.title)}</span>
                    <small>{sections.join(" · ")}</small>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <form method="dialog" className="row end">
        <button type="submit" className="button">
          {translator.text("dialog.close")}
        </button>
      </form>
    </Dialog>
  );
}
