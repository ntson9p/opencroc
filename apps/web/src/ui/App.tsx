import type { Language } from "@lab/bench";
import { hashToLab, type LabFile } from "@lab/model";
import { useCallback, useEffect, useRef, useState } from "react";
import brand from "../../../../brand.json" with { type: "json" };
import { forgetLink } from "../address.ts";
import { PART_LIST, partButtonId } from "../bench.ts";
import { printScene, toPng, toSvg } from "../export.ts";
import { chooseFile, download, fileNameFor, saveFile } from "../files.ts";
import { focusButtons, keepFocus, leaveField } from "../focus.ts";
import { useRun, useTools, useWords, useWorkbench } from "../hooks.ts";
import { useTranslator } from "../i18n.ts";
import { emptyLab } from "../labs.ts";
import { usePreferences } from "../preferences.ts";
import { Sound } from "../sound.ts";
import { ActivityEditor } from "./ActivityEditor.tsx";
import { ActivityPanel } from "./ActivityPanel.tsx";
import { BenchView } from "./BenchView.tsx";
import { Button, Dialog } from "./controls.tsx";
import { ExamplesDialog } from "./ExamplesDialog.tsx";
import { type Export, Header } from "./Header.tsx";
import { LabsDialog } from "./LabsDialog.tsx";
import { Library } from "./Library.tsx";
import { Panel } from "./Panel.tsx";
import { Properties } from "./Properties.tsx";
import { SceneTabs } from "./SceneTabs.tsx";
import { SettingsDialog } from "./SettingsDialog.tsx";
import { ShareDialog } from "./ShareDialog.tsx";
import { RunControls, Toolbar } from "./Toolbar.tsx";

type Drawer = "library" | "properties" | undefined;
/** Windows that can be opened from the menu. */
export type Window = "labs" | "examples" | "activity" | "share" | "settings" | undefined;

export function App({ onLanguage }: { onLanguage: (language: Language) => void }) {
  const translator = useTranslator();
  const { workbench, pictures, bench } = useTools();
  const { lab, scene, opened, selected } = useWorkbench();
  const [open, setOpen] = useState<Window>();
  /** On narrow screens the side areas slide in, one at a time. */
  const [drawer, setDrawer] = useState<Drawer>();
  const side = useRef<HTMLDivElement>(null);
  const panel = usePanel(`${opened} ${scene.id}`, scene.displays.length);
  const { waiting, propose, openEntry, answer } = useOpening();
  const { presenting, present } = useFullScreen();
  useEffect(() => {
    const stop = new AbortController();
    keepFocus(stop.signal);
    focusButtons(stop.signal);
    return () => stop.abort();
  }, []);
  usePageKeys();
  useSound();

  const attempt = async (action: () => void | Promise<void>) => {
    try {
      await action();
    } catch (error) {
      workbench.report(error);
    }
  };

  useEffect(() => {
    document.title = `${translator.local(lab.title)} – ${brand.name}`;
  }, [translator, lab.title]);

  const onEdit = useCallback((section: "properties" | "connections") => {
    setDrawer("properties");
    // After the drawer has become visible, so it can take the focus.
    requestAnimationFrame(() => {
      const area = side.current;
      const inside = section === "connections" ? area?.querySelector(".connections") : area;
      inside?.querySelector<HTMLElement>("input, select, textarea, button")?.focus();
    });
  }, []);

  const exportScene = async (kind: Export) => {
    const view = bench.current;
    if (!view) return;
    const title = [lab.title, ...(lab.scenes.length > 1 && scene.title ? [scene.title] : [])]
      .map((text) => translator.local(text))
      .join(" – ");
    if (kind === "print") await printScene(view, pictures, title);
    else if (kind === "png") download(await toPng(view), fileNameFor(title, "png"), "image/png");
    else download(toSvg(view, pictures, title), fileNameFor(title, "svg"), "image/svg+xml");
  };

  const saveAsFile = () =>
    void attempt(() => {
      // What comes now is a new step, so undo leads back to the file.
      workbench.endGroup();
      saveFile(workbench.file, translator.local(lab.title));
      workbench.markSaved();
    });

  const toggle = (wanted: Drawer) => setDrawer(drawer === wanted ? undefined : wanted);
  const closeWindow = useCallback(() => setOpen(undefined), []);

  const toBench = () => {
    const button = selected && document.getElementById(partButtonId(selected.id));
    (button ?? document.getElementById(PART_LIST))?.focus();
  };
  const skip = (
    <button type="button" className="skip button main" onClick={toBench}>
      {translator.text("app.toBench")}
    </button>
  );

  const guided = lab.activity !== undefined;
  if (workbench.access === "view" || presenting) {
    return (
      <div className="app plain">
        {skip}
        <Problem />
        <section className="toolbar" aria-label={translator.text("app.tools")}>
          <RunControls large={presenting} />
          {presenting && (
            <Button
              id={LEAVE}
              icon="close"
              label="present.end"
              wide
              onClick={() => present(false)}
            />
          )}
        </section>
        <main className={guided && !presenting ? "guided" : undefined}>
          <h1 className="visually-hidden">{translator.local(lab.title)}</h1>
          {guided && !presenting && <ActivityPanel />}
          <div className="middle">
            <BenchView />
            <SceneTabs />
            {!presenting && scene.displays.length > 0 && <Panel added={panel.added} />}
          </div>
        </main>
      </div>
    );
  }
  return (
    <div
      className="app"
      data-drawer={drawer}
      data-guided={guided || undefined}
      data-panel={panel.open || undefined}
    >
      {skip}
      <Header
        onLanguage={onLanguage}
        onWindow={setOpen}
        onNew={() => {
          const title = { [translator.language]: translator.text("file.defaultTitle") };
          propose({ lab: emptyLab(title), assets: new Map() });
        }}
        onOpenFile={() =>
          void attempt(async () => {
            const file = await chooseFile();
            if (file) propose(file);
          })
        }
        onSaveFile={saveAsFile}
        onExport={(kind) => void attempt(() => exportScene(kind))}
      />
      <Problem />
      <Toolbar>
        <Button icon="graph" label="panel.title" aria-pressed={panel.open} onClick={panel.toggle} />
        <span className="gap" />
        <Button id={ENTER} icon="fullScreen" label="present.start" onClick={() => present(true)} />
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
      <main className={guided ? "guided" : undefined}>
        {guided && <ActivityPanel />}
        <Library onUsed={() => setDrawer(undefined)} />
        <div className="middle">
          <BenchView onEdit={onEdit} />
          <SceneTabs />
          {panel.open && <Panel added={panel.added} onClose={panel.toggle} />}
        </div>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the keys belong to the fields inside */}
        <div
          ref={side}
          className="side"
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.defaultPrevented) return;
            setDrawer(undefined);
            toBench();
          }}
        >
          <Properties />
        </div>
      </main>
      {waiting && (
        <Dialog
          key={waiting.id}
          title={translator.text("replace.title")}
          onClose={() => answer(waiting.id, false)}
        >
          <p>{translator.text("replace.message")}</p>
          <form method="dialog" className="row end">
            <button type="submit" className="button">
              {translator.text("dialog.cancel")}
            </button>
            <button type="button" className="button main" onClick={() => answer(waiting.id, true)}>
              {translator.text("replace.confirm")}
            </button>
          </form>
        </Dialog>
      )}
      {open === "labs" && <LabsDialog onOpen={openEntry} onClose={closeWindow} />}
      {open === "examples" && <ExamplesDialog onOpen={propose} onClose={closeWindow} />}
      {open === "activity" && <ActivityEditor onClose={closeWindow} />}
      {open === "share" && <ShareDialog onSaveFile={saveAsFile} onClose={closeWindow} />}
      {open === "settings" && <SettingsDialog onClose={closeWindow} onLanguage={onLanguage} />}
    </div>
  );
}

/** Buzzers, bells and loudspeakers can be heard, if the user wants that. */
function useSound() {
  const { workbench } = useTools();
  const { sound } = usePreferences().preferences;
  useEffect(() => {
    if (!sound) return;
    const player = new Sound(workbench);
    return () => player.dispose();
  }, [workbench, sound]);
}

/** Graphs and tables are shown as soon as there are any, until the user closes them. */
function usePanel(scene: string, count: number) {
  const first = { scene, count, open: count > 0, added: false };
  const [state, setState] = useState(first);
  // A graph was added, or another scene is shown.
  if (state.scene !== scene) setState(first);
  else if (state.count !== count) {
    const added = count > state.count;
    setState({ scene, count, open: state.open || added, added: state.added || added });
  }
  return {
    open: state.open,
    added: state.added,
    toggle: () => setState((old) => ({ ...old, open: !old.open })),
  };
}

/** Opens labs from files and links. Work that could not be stored is never replaced unasked. */
function useOpening() {
  const { workbench, shelf } = useTools();
  const { mute } = usePreferences();
  /**
   * Browsers report a closed window a moment later, so the number keeps that
   * from closing the next question.
   */
  const [waiting, setWaiting] = useState<{ id: number; open: () => void }>();
  const ask = useCallback(
    async (action: () => void | Promise<void>) => {
      leaveField();
      await shelf.flush();
      const open = async () => {
        try {
          await action();
        } catch (error) {
          workbench.report(error);
        }
      };
      if (!workbench.getState().unsaved) await open();
      else setWaiting((old) => ({ id: (old?.id ?? 0) + 1, open: () => void open() }));
    },
    [workbench, shelf],
  );
  const propose = useCallback(
    (file: LabFile) =>
      ask(() => {
        forgetLink();
        workbench.open(file);
      }),
    [ask, workbench],
  );
  useEffect(() => {
    const onHash = () => {
      try {
        const lab = hashToLab(location.hash);
        if (!lab) return;
        mute();
        void propose({ lab, assets: new Map() });
      } catch (error) {
        workbench.report(error);
      }
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [workbench, propose, mute]);
  const answer = (id: number, yes: boolean) => {
    if (yes) waiting?.open();
    setWaiting((now) => (now?.id === id ? undefined : now));
  };
  return {
    waiting,
    propose: (file: LabFile) => void propose(file),
    openEntry: (id: string) => ask(() => shelf.open(id)),
    answer,
  };
}

const ENTER = "full-screen";
const LEAVE = "leave-full-screen";

/** Large and without distraction. Where browsers have no such mode, the app fills the window. */
function useFullScreen() {
  const [presenting, setPresenting] = useState(false);
  // The button that was pressed has gone, and the one for the way back stands elsewhere.
  const before = useRef(presenting);
  useEffect(() => {
    if (before.current === presenting) return;
    before.current = presenting;
    document.getElementById(presenting ? LEAVE : ENTER)?.focus();
  }, [presenting]);
  const wanted = useRef(false);
  useEffect(() => {
    const onChange = () => {
      const isFull = document.fullscreenElement !== null;
      // Somebody may have left again before the browser got there.
      if (isFull && !wanted.current) void document.exitFullscreen();
      else setPresenting(isFull);
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  const present = (start: boolean) => {
    wanted.current = start;
    setPresenting(start);
    if (start) document.documentElement.requestFullscreen?.().catch(() => {});
    else if (document.fullscreenElement) void document.exitFullscreen();
  };
  return { presenting, present };
}

/** Keys and events that belong to the whole page. */
function usePageKeys() {
  const { workbench, shelf, embedded, bench } = useTools();
  useEffect(() => {
    const stop = new AbortController();
    const { signal } = stop;
    window.addEventListener(
      "beforeunload",
      (event) => {
        leaveField();
        void shelf.flush();
        // Whether this last change can be stored is not known yet, if one before could not.
        const { available, saving } = shelf.getState();
        const safe = embedded || (available && saving !== "failed");
        if (safe || !workbench.getState().unsaved) return;
        event.preventDefault();
        // Chrome and Edge before 119 need this instead.
        event.returnValue = "unsaved";
      },
      { signal },
    );
    // Phones may close the app any time after it was hidden, without a word.
    const store = () => {
      leaveField();
      void shelf.flush();
    };
    window.addEventListener("pagehide", store, { signal });
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "hidden") store();
      },
      { signal },
    );
    // Before any button does its work.
    document.addEventListener(
      "click",
      (event) => {
        const active = document.activeElement;
        // The bench has done so already, and may have opened a field with this click.
        if (event.target instanceof HTMLCanvasElement) return;
        if (!(event.target instanceof Node && active?.contains(event.target))) leaveField();
      },
      { capture: true, signal },
    );
    window.addEventListener(
      "keydown",
      (event) => {
        // Some browsers go back a page, although the user only wanted to delete a part.
        const at = event.target instanceof Element ? event.target : document.body;
        const field = at.closest("input:not([type=range]), textarea");
        const elsewhere = field ?? at.closest("select, .side, .panel, .activity");
        if (event.key === "Backspace" && !field) event.preventDefault();
        if (document.querySelector("dialog[open]")) return;
        // A part or a wire that was begun is given up, wherever the focus is.
        if (event.key === "Escape" && workbench.getState().tool.kind !== "select") {
          bench.current?.cancel();
        }
        const remove = () => {
          // The next key must not go nowhere.
          if (workbench.editable && workbench.removeSelection()) {
            document.getElementById(PART_LIST)?.focus({ preventScroll: true });
          }
        };
        if ((event.key === "Delete" || event.key === "Backspace") && !elsewhere) remove();
        if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
        const key = event.key.toLowerCase();
        if (key === "y" || (key === "z" && event.shiftKey)) workbench.redo();
        else if (key === "z") workbench.undo();
        // Texts of fields and of the page can be copied as everywhere.
        else if (elsewhere || document.getSelection()?.toString()) return;
        else if (key === "a") workbench.selectAll();
        else if (key === "c") workbench.copy();
        else if (key === "x") {
          if (workbench.copy()) remove();
        } else if (key === "v") workbench.paste(bench.current?.emptyPlace);
        else if (key === "d") workbench.duplicate();
        else return;
        event.preventDefault();
      },
      { signal },
    );
    return () => stop.abort();
  }, [workbench, shelf, embedded, bench]);
}

/** Errors stay until the user has read them, and are announced by screen readers. */
function Problem() {
  const translator = useTranslator();
  const { workbench } = useTools();
  const words = useWords();
  const refused = useWorkbench().problem;
  const stopped = useRun((run) => run.error);
  const problem = refused ?? stopped;
  return (
    <div className="problem" role="alert">
      {problem !== undefined && (
        <>
          <p>{translator.error(problem, words.nameOf)}</p>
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
