import { checkLab, type Lab, type LabFile } from "@lab/model";
import { useEffect, useState } from "react";
import { useTranslator } from "../i18n.ts";
import { Dialog } from "./controls.tsx";

/** Guided activities that come with the app. */
export function ExamplesDialog({
  onOpen,
  onClose,
}: {
  onOpen: (file: LabFile) => void;
  onClose: () => void;
}) {
  const translator = useTranslator();
  const [labs, setLabs] = useState<readonly Lab[]>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let wanted = true;
    import("../lessons.ts").then(
      ({ lessons, byLevel }) => {
        if (wanted) setLabs(lessons.map((lesson) => checkLab(lesson)).sort(byLevel));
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
      <ul className="labs">
        {labs?.map((lab) => (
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
              <small>
                {[
                  translator.text(`level.${lab.level}`),
                  lab.activity?.author,
                  lab.activity?.licence,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
            </button>
          </li>
        ))}
      </ul>
      <form method="dialog" className="row end">
        <button type="submit" className="button">
          {translator.text("dialog.close")}
        </button>
      </form>
    </Dialog>
  );
}
