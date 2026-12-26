import { Translator } from "@lab/bench";
import { WorkerLink } from "@lab/engine-client";
import { hashToLab, standardParts } from "@lab/model";
import { StrictMode, useCallback, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { type Tools, ToolsContext } from "./hooks.ts";
import { firstLanguage, saveLanguage, TranslatorContext } from "./i18n.ts";
import { emptyLab } from "./labs.ts";
import { Pictures } from "./pictures.ts";
import {
  firstPreferences,
  type Preferences,
  PreferencesContext,
  savePreferences,
} from "./preferences.ts";
import { Shelf } from "./shelf.ts";
import "./style.css";
import { App } from "./ui/App.tsx";
import { Workbench } from "./workbench.ts";

/** Another page can show a lab with `?embed=view` or `?embed=full`. */
const embed = new URLSearchParams(location.search).get("embed");
const embedded = embed === "view" || embed === "full";
let shared = false;

function start(): Tools {
  const language = firstLanguage();
  let problem: unknown;
  let lab = emptyLab({ [language]: new Translator(language).text("file.defaultTitle") });
  try {
    const linked = hashToLab(location.hash);
    shared = linked !== undefined;
    lab = linked ?? lab;
  } catch (error) {
    problem = error;
  }
  const access = embed === "view" ? "view" : "full";
  const workbench = new Workbench(lab, standardParts, new WorkerLink(), access);
  if (problem !== undefined) workbench.report(problem);
  const shelf = new Shelf(workbench);
  if (!embedded) void shelf.start(!shared && problem === undefined);
  return {
    workbench,
    pictures: new Pictures(workbench),
    shelf,
    embedded,
    bench: { current: undefined },
  };
}

function Root({ tools }: { tools: Tools }) {
  const [language, setLanguage] = useState(firstLanguage);
  const [stored, setStored] = useState(firstPreferences);
  const [muted, setMuted] = useState(shared || embedded);
  const translator = useMemo(() => new Translator(language), [language]);
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);
  const change = useCallback((next: Partial<Preferences>) => {
    if (next.sound !== undefined) setMuted(false);
    setStored((old) => {
      const all = { ...old, ...next };
      savePreferences(all);
      return all;
    });
  }, []);
  const mute = useCallback(() => setMuted(true), []);
  const preferences = useMemo(
    () => ({ preferences: { ...stored, sound: stored.sound && !muted }, change, mute }),
    [stored, muted, change, mute],
  );
  return (
    <TranslatorContext value={translator}>
      <PreferencesContext value={preferences}>
        <ToolsContext value={tools}>
          <App
            onLanguage={(next) => {
              saveLanguage(next);
              setLanguage(next);
            }}
          />
        </ToolsContext>
      </PreferencesContext>
    </TranslatorContext>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("The page is incomplete.");
createRoot(root).render(
  <StrictMode>
    <Root tools={start()} />
  </StrictMode>,
);

// From now on the app also works without a network. The browser may not allow that.
if (import.meta.env.PROD && !embedded && "serviceWorker" in navigator) {
  navigator.serviceWorker.register("./service-worker.js").catch(() => {});
}
