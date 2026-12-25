import { EngineFailure } from "@lab/engine-client";
import { LabError, type LocalText } from "@lab/model";
import { createContext, useContext } from "react";
import en from "../../../i18n/en.json" with { type: "json" };
import languages from "../../../i18n/languages.json" with { type: "json" };
import vi from "../../../i18n/vi.json" with { type: "json" };

export type Language = keyof typeof languages;
export type TextKey = keyof typeof en;

const TEXTS: Record<Language, Record<TextKey, string>> = { en, vi };
export const LANGUAGES = Object.keys(languages) as Language[];

export type Params = Readonly<Record<string, string>>;

/** Everything that depends on the chosen language. */
export class Translator {
  readonly language: Language;

  constructor(language: Language) {
    this.language = language;
  }

  text(key: TextKey, params: Params = {}): string {
    return TEXTS[this.language][key].replace(/\{(\w+)\}/g, (_, name) => params[name] ?? "");
  }

  /** Picks the best language from text stored in a lab or part. */
  local(text: LocalText): string {
    return text[this.language] ?? text.en ?? Object.values(text)[0] ?? "";
  }

  number(value: number, digits = 4): string {
    const size = Math.abs(value);
    const notation = size !== 0 && (size < 1e-4 || size >= 1e6) ? "scientific" : "standard";
    return new Intl.NumberFormat(this.language, {
      maximumSignificantDigits: digits,
      useGrouping: false,
      // Never "-0".
      signDisplay: "negative",
      notation,
    }).format(value);
  }

  fixed(value: number, decimals: number): string {
    return new Intl.NumberFormat(this.language, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
      useGrouping: false,
      // Never "-0".
      signDisplay: "negative",
    }).format(value);
  }

  error(error: unknown): string {
    if (error instanceof LabError || error instanceof EngineFailure) {
      const key = `error.${error.code}`;
      const params =
        error instanceof LabError ? error.params : error.part ? { part: error.part } : {};
      if (Object.hasOwn(en, key)) return this.text(key as TextKey, params);
    }
    return this.text("error.unexpected");
  }

  languageName(language: Language): string {
    const { name, reviewed } = languages[language];
    return reviewed ? name : TEXTS[language]["app.machineTranslated"].replace("{name}", name);
  }
}

/** Reads "0,05" as well as "0.05". Returns `undefined` for anything unclear. */
export function parseNumber(text: string): number | undefined {
  const plain = text.trim().replace(",", ".").replace("−", "-");
  return /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(plain) ? Number(plain) : undefined;
}

const STORAGE_KEY = "language";

export function firstLanguage(): Language {
  const wanted = [readSaved(), ...navigator.languages.map((tag) => tag.split("-")[0])];
  return wanted.find((tag): tag is Language => LANGUAGES.includes(tag as Language)) ?? "en";
}

function readSaved(): string | undefined {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? undefined;
  } catch {
    // Storage can be blocked. The choice then lasts until the page closes.
    return undefined;
  }
}

export function saveLanguage(language: Language): void {
  try {
    localStorage.setItem(STORAGE_KEY, language);
  } catch {
    // See above.
  }
}

export const TranslatorContext = createContext(new Translator("en"));
export const useTranslator = () => useContext(TranslatorContext);
