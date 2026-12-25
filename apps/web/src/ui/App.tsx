import { hashToLab, type LabFile, labToHash } from "@lab/model";
import { useCallback, useEffect, useRef, useState } from "react";
import brand from "../../../../brand.json" with { type: "json" };
import { chooseFile, saveFile } from "../files.ts";
import { leaveField } from "../focus.ts";
import { useRun, useTools, useWorkbench } from "../hooks.ts";
import { LANGUAGES, type Language, useTranslator } from "../i18n.ts";
import { emptyLab } from "../workbench.ts";
import { BenchView } from "./BenchView.tsx";
import { Button, Dialog, useDraft } from "./controls.tsx";
import { Library } from "./Library.tsx";
import { Properties } from "./Properties.tsx";
import { SceneTabs } from "./SceneTabs.tsx";
import { ShareDialog } from "./ShareDialog.tsx";
import { Toolbar } from "./Toolbar.tsx";

type Drawer = "library" | "properties" | undefined;

export function App({ onLanguage }: { onLanguage: (language: Language) => void }) {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { lab, unsaved } = useWorkbench();
  /**
   * The lab that would replace unsaved work. Browsers report a closed window a
   * moment later, so the number keeps that from closing the next question.
   */
  const [waiting, setWaiting] = useState<{ id: number; file: LabFile }>();
  const [link, setLink] = useState<string>();
  /** On narrow screens the side areas slide in, one at a time. */
  const [drawer, setDrawer] = useState<Drawer>();
  const side = useRef<HTMLDivElement>(null);

  const open = useCallback(
    (file: LabFile) => {
      workbench.open(file);
      setWaiting(undefined);
    },
    [workbench],
  );
  /** Never replaces unsaved work without asking. */
  const propose = useCallback(
    (file: LabFile) => {
      if (workbench.getState().unsaved) setWaiting((old) => ({ id: (old?.id ?? 0) + 1, file }));
      else open(file);
    },
    [workbench, open],
  );
  const attempt = async (action: () => void | Promise<void>) => {
    try {
      await action();
    } catch (error) {
      workbench.report(error);
    }
  };
  const forgetLink = () => history.replaceState(null, "", location.pathname + location.search);

  useEffect(() => {
    const onHash = () => {
      try {
        const shared = hashToLab(location.hash);
        if (shared) propose({ lab: shared, assets: new Map() });
      } catch (error) {
        workbench.report(error);
      }
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [workbench, propose]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      leaveField();
      if (!workbench.getState().unsaved) return;
      event.preventDefault();
      // Chrome and Edge before 119 need this instead.
      event.returnValue = "unsaved";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [workbench]);

  useEffect(() => {
    // Before any button does its work.
    const onClick = (event: MouseEvent) => {
      const active = document.activeElement;
      if (!(event.target instanceof Node && active?.contains(event.target))) leaveField();
    };
    document.addEventListener("click", onClick, { capture: true });
    return () => document.removeEventListener("click", onClick, { capture: true });
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // Some browsers go back a page, although the user only wanted to delete a part.
      const typing = event.target instanceof HTMLInputElement && !event.target.readOnly;
      if (event.key === "Backspace" && !typing) event.preventDefault();
      if (!(event.ctrlKey || event.metaKey) || document.querySelector("dialog[open]")) return;
      const key = event.key.toLowerCase();
      if (key === "y" || (key === "z" && event.shiftKey)) workbench.redo();
      else if (key === "z") workbench.undo();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [workbench]);

  useEffect(() => {
    document.title = `${translator.local(lab.title)} – ${brand.name}`;
  }, [translator, lab.title]);

  const toggle = (wanted: Drawer) => setDrawer(drawer === wanted ? undefined : wanted);
  return (
    <div className="app" data-drawer={drawer}>
      <header>
        <h1>{brand.name}</h1>
        <TitleField />
        {unsaved && (
          <span className="unsaved" role="img" aria-label={translator.text("file.unsaved")}>
            •
          </span>
        )}
        <div className="row">
          <Button
            icon="new"
            label="file.new"
            wide
            onClick={() => {
              const title = { [translator.language]: translator.text("file.defaultTitle") };
              forgetLink();
              propose({ lab: emptyLab(title), assets: new Map() });
            }}
          />
          <Button
            icon="open"
            label="file.open"
            wide
            onClick={() =>
              void attempt(async () => {
                const file = await chooseFile();
                if (!file) return;
                forgetLink();
                propose(file);
              })
            }
          />
          <Button
            icon="save"
            label="file.save"
            wide
            onClick={() =>
              void attempt(() => {
                saveFile(workbench.file, translator.local(lab.title));
                workbench.markSaved();
              })
            }
          />
          <Button
            icon="share"
            label="file.share"
            wide
            onClick={() =>
              void attempt(() => {
                const page = location.origin + location.pathname + location.search;
                setLink(page + labToHash(workbench.file));
              })
            }
          />
        </div>
        <select
          className="language"
          aria-label={translator.text("app.language")}
          value={translator.language}
          onChange={(event) => onLanguage(event.target.value as Language)}
        >
          {LANGUAGES.map((language) => (
            <option key={language} value={language} lang={language}>
              {translator.languageName(language)}
            </option>
          ))}
        </select>
      </header>
      <Problem />
      <Toolbar>
        <div className="drawer-buttons">
          <button
            type="button"
            className="button"
            aria-expanded={drawer === "library"}
            onClick={() => toggle("library")}
          >
            {translator.text("library.title")}
          </button>
          <button
            type="button"
            className="button"
            aria-expanded={drawer === "properties"}
            onClick={() => toggle("properties")}
          >
            {translator.text("properties.title")}
          </button>
        </div>
      </Toolbar>
      <main>
        <Library onAdded={() => setDrawer(undefined)} />
        <BenchView
          onEdit={() => {
            setDrawer("properties");
            // After the drawer has become visible, so it can take the focus.
            requestAnimationFrame(() => side.current?.querySelector("input")?.focus());
          }}
        />
        <div ref={side} className="side">
          <Properties />
        </div>
      </main>
      <SceneTabs />
      {waiting && (
        <Dialog
          key={waiting.id}
          title={translator.text("replace.title")}
          onClose={() => setWaiting((now) => (now?.id === waiting.id ? undefined : now))}
        >
          <p>{translator.text("replace.message")}</p>
          <form method="dialog" className="row end">
            <button type="submit" className="button">
              {translator.text("dialog.cancel")}
            </button>
            <button type="button" className="button main" onClick={() => open(waiting.file)}>
              {translator.text("replace.confirm")}
            </button>
          </form>
        </Dialog>
      )}
      {link && <ShareDialog link={link} onClose={() => setLink(undefined)} />}
    </div>
  );
}

function TitleField() {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { lab } = useWorkbench();
  const { input } = useDraft(translator.local(lab.title), (text) => {
    const title = { ...lab.title, [translator.language]: text.trim().slice(0, 200) };
    return text.trim() === "" || workbench.run([{ command: "setLab", title }]);
  });
  return <input className="title" aria-label={translator.text("file.title")} {...input} />;
}

/** Errors stay until the user has read them, and are announced by screen readers. */
function Problem() {
  const translator = useTranslator();
  const { workbench } = useTools();
  const refused = useWorkbench().problem;
  const stopped = useRun((run) => run.error);
  const problem = refused ?? stopped;
  return (
    <div className="problem" role="alert">
      {problem !== undefined && (
        <>
          <p>{translator.error(problem)}</p>
          {refused !== undefined && (
            <button type="button" className="button" onClick={() => workbench.dismissProblem()}>
              {translator.text("dialog.dismiss")}
            </button>
          )}
        </>
      )}
    </div>
  );
}
