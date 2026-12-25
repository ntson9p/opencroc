import { WorkerLink } from "@lab/engine-client";
import { hashToLab, standardParts } from "@lab/model";
import { StrictMode, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { type Tools, ToolsContext } from "./hooks.ts";
import { firstLanguage, saveLanguage, Translator, TranslatorContext } from "./i18n.ts";
import "./style.css";
import { App } from "./ui/App.tsx";
import { emptyLab, Workbench } from "./workbench.ts";

function start(): Workbench {
  const language = firstLanguage();
  const title = { [language]: new Translator(language).text("file.defaultTitle") };
  let problem: unknown;
  let lab = emptyLab(title);
  try {
    lab = hashToLab(location.hash) ?? lab;
  } catch (error) {
    problem = error;
  }
  const workbench = new Workbench(lab, standardParts, new WorkerLink());
  if (problem !== undefined) workbench.report(problem);
  return workbench;
}

function Root({ tools }: { tools: Tools }) {
  const [language, setLanguage] = useState(firstLanguage);
  const translator = useMemo(() => new Translator(language), [language]);
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);
  const choose = (next: typeof language) => {
    saveLanguage(next);
    setLanguage(next);
  };
  return (
    <TranslatorContext value={translator}>
      <ToolsContext value={tools}>
        <App onLanguage={choose} />
      </ToolsContext>
    </TranslatorContext>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("The page is incomplete.");
createRoot(root).render(
  <StrictMode>
    <Root tools={{ workbench: start(), bench: { current: undefined } }} />
  </StrictMode>,
);
