import { LANGUAGES, type Language } from "@lab/bench";
import brand from "../../../../brand.json" with { type: "json" };
import { useShelf, useTools, useWorkbench } from "../hooks.ts";
import { useTranslator } from "../i18n.ts";
import type { Window } from "./App.tsx";
import { Button, Menu, useDraft } from "./controls.tsx";
import { Icon } from "./icons.tsx";

/** Ways to use a scene outside the app. */
export type Export = "png" | "svg" | "print";

/** The name of the lab, and everything that concerns it as a whole. */
export function Header({
  onLanguage,
  onWindow,
  onNew,
  onOpenFile,
  onSaveFile,
  onExport,
}: {
  onLanguage: (language: Language) => void;
  onWindow: (window: Window) => void;
  onNew: () => void;
  onOpenFile: () => void;
  onSaveFile: () => void;
  onExport: (kind: Export) => void;
}) {
  return (
    <header>
      <Menu icon="menu" label="app.menu">
        <Button icon="new" label="file.new" wide onClick={onNew} />
        <Button icon="labs" label="labs.title" wide onClick={() => onWindow("labs")} />
        <Button icon="book" label="examples.title" wide onClick={() => onWindow("examples")} />
        <Button icon="open" label="file.open" wide onClick={onOpenFile} />
        <Button icon="save" label="file.save" wide onClick={onSaveFile} />
        <Button icon="activity" label="activity.edit" wide onClick={() => onWindow("activity")} />
        <Button icon="export" label="export.png" wide onClick={() => onExport("png")} />
        <Button icon="export" label="export.svg" wide onClick={() => onExport("svg")} />
        <Button icon="print" label="export.print" wide onClick={() => onExport("print")} />
        <Button icon="settings" label="settings.title" wide onClick={() => onWindow("settings")} />
      </Menu>
      <h1 className="phone-hidden">{brand.name}</h1>
      <TitleField />
      <SavedState />
      <Button icon="share" label="file.share" wide onClick={() => onWindow("share")} />
      <LanguageChoice onLanguage={onLanguage} />
    </header>
  );
}

export function LanguageChoice({ onLanguage }: { onLanguage: (language: Language) => void }) {
  const translator = useTranslator();
  return (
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

/** Whether the latest changes would survive if the page were closed now. */
function SavedState() {
  const translator = useTranslator();
  const { unsaved } = useWorkbench();
  const { available, saving } = useShelf();
  if (saving === "failed") {
    return (
      <p className="saved failed" role="alert">
        {translator.text("labs.failed")}
      </p>
    );
  }
  if (!available)
    return unsaved && <p className="saved failed">{translator.text("file.unsaved")}</p>;
  if (saving === "nothing") return null;
  const text = translator.text(saving === "saved" ? "labs.saved" : "labs.saving");
  return (
    <p className="saved" title={text}>
      {/* Phones have no room for the text. The bench would move with every change. */}
      <span className="narrow-only">
        <Icon name={saving === "saved" ? "done" : "save"} />
      </span>
      <span className="phone-hidden">{text}</span>
    </p>
  );
}
