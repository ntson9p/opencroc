import type { Language } from "@lab/bench";
import brand from "../../../../brand.json" with { type: "json" };
import { accuracyPage, LICENCES_PAGE, useTranslator } from "../i18n.ts";
import { SYMBOLS, usePreferences } from "../preferences.ts";
import { Check, Choice, Dialog } from "./controls.tsx";
import { LanguageChoice } from "./Header.tsx";

/** What a person chooses for all labs on this device, and what they should know about the app. */
export function SettingsDialog({
  onClose,
  onLanguage,
}: {
  onClose: () => void;
  onLanguage: (language: Language) => void;
}) {
  const translator = useTranslator();
  const { preferences, change } = usePreferences();
  return (
    <Dialog title={translator.text("settings.title")} onClose={onClose}>
      <div className="fields">
        <div className="field">
          <span aria-hidden="true">{translator.text("app.language")}</span>
          <LanguageChoice onLanguage={onLanguage} />
        </div>
        <Choice
          label={translator.text("settings.symbols")}
          value={preferences.symbols}
          options={SYMBOLS.map((value) => ({
            value,
            text: translator.text(`settings.symbols.${value}`),
          }))}
          onChange={(symbols) => change({ symbols })}
        />
        <Check
          label={translator.text("settings.sound")}
          checked={preferences.sound}
          onChange={(sound) => change({ sound })}
        />
      </div>
      <h3>{translator.text("about.title", { name: brand.name })}</h3>
      <p>
        {translator.text("accuracy.reviewed")}{" "}
        <a href={accuracyPage(translator.language)} target="_blank" rel="noreferrer">
          {translator.text("accuracy.tests")}
        </a>
      </p>
      <p>{translator.text("about.privacy")}</p>
      <p>
        {translator.text("about.free")}{" "}
        <a href={brand.repository} target="_blank" rel="noreferrer">
          {translator.text("about.source")}
        </a>{" "}
        <a href={LICENCES_PAGE} target="_blank" rel="noreferrer">
          {translator.text("licences.title")}
        </a>
      </p>
      <form method="dialog" className="row end">
        <button type="submit" className="button">
          {translator.text("dialog.close")}
        </button>
      </form>
    </Dialog>
  );
}
