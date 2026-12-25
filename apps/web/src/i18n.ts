import { EngineFailure } from "@lab/engine-client";
import { LabError, type Level, type LocalText, scaled } from "@lab/model";
import { createContext, useContext } from "react";
import en from "../../../i18n/en.json" with { type: "json" };
import languages from "../../../i18n/languages.json" with { type: "json" };
import vi from "../../../i18n/vi.json" with { type: "json" };
import { readStored, store } from "./preferences.ts";

export type Language = keyof typeof languages;
export type TextKey = keyof typeof en;

const TEXTS: Record<Language, Record<TextKey, string>> = { en, vi };
export const LANGUAGES = Object.keys(languages) as Language[];

export type Params = Readonly<Record<string, string>>;

/**
 * Smaller readings are shown as 0. For voltages and currents this is what the
 * engine promises at best: see "Accuracy targets" in docs/spec/04-circuits.md.
 */
const nothing = (unit: string) => (unit === "V" || unit === "A" ? 1e-9 : 0.5e-12);

/** Beginners read whole numbers, and one decimal below 10. */
function roundFor(value: number, level: Level): number {
  if (level !== "starter") return Number(value.toPrecision(level === "standard" ? 3 : 4));
  const tenths = Math.round(value * 10) / 10;
  return Math.abs(tenths) < 10 ? tenths : Math.round(value);
}

export const withUnit = (number: string, unit: string): string =>
  unit === "" ? number : unit === "°" ? `${number}°` : `${number}\u00a0${unit}`;

/** Everything that depends on the chosen language. */
export class Translator {
  readonly language: Language;
  readonly #formats = new Map<string, Intl.NumberFormat>();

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
    const scientific = size !== 0 && (size < 1e-4 || size >= 1e6);
    return this.#format(`${scientific ? "e" : "s"}${digits}`, {
      maximumSignificantDigits: digits,
      notation: scientific ? "scientific" : "standard",
    }).format(value);
  }

  fixed(value: number, decimals: number): string {
    return this.#format(`f${decimals}`, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(value);
  }

  /** Creating formats is slow, so each is kept. */
  #format(key: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
    let format = this.#formats.get(key);
    if (!format) {
      format = new Intl.NumberFormat(this.language, {
        ...options,
        useGrouping: false,
        // Never "-0".
        signDisplay: "negative",
      });
      this.#formats.set(key, format);
    }
    return format;
  }

  /** What somebody has typed, with nothing rounded: "4.7 kΩ". */
  exact(value: number, unit: string): string {
    const shown = scaled(value, unit);
    return withUnit(this.number(shown.value, 15), shown.unit);
  }

  /** A measured value, with as many digits as suit the level: "0.2 A". */
  quantity(value: number, unit: string, level: Level): string {
    if (!Number.isFinite(value)) return "–";
    const base = scaled(Math.abs(value) < nothing(unit) ? 0 : value, unit);
    const rounded = roundFor(base.value, level);
    // 999.7 mA is shown as 1 A, not as 1000 mA.
    const next = Math.abs(rounded) >= 1000 ? scaled(value * (1 + 1e-3), unit).unit : base.unit;
    return withUnit(this.#digits(next === base.unit ? base.value : base.value / 1000, level), next);
  }

  #digits(value: number, level: Level): string {
    const rounded = roundFor(value, level);
    if (level === "starter") {
      return Math.abs(rounded) >= 1e6 ? this.number(rounded, 3) : this.#starter.format(rounded);
    }
    const digits = level === "standard" ? 3 : 4;
    if (rounded === 0) return this.number(0);
    const size = Math.abs(rounded);
    if (size < 1e-4 || size >= 1e6) return this.number(rounded, digits);
    return this.fixed(rounded, Math.max(digits - 1 - Math.floor(Math.log10(size) + 1e-9), 0));
  }

  get #starter(): Intl.NumberFormat {
    return this.#format("starter", { maximumFractionDigits: 1 });
  }

  /** The decimal sign of this language. */
  get decimal(): "." | "," {
    return this.number(0.5).includes(",") ? "," : ".";
  }

  /** When something was changed, in the time of this device. */
  date(moment: Date): string {
    const format = { dateStyle: "medium", timeStyle: "short" } as const;
    return new Intl.DateTimeFormat(this.language, format).format(moment);
  }

  /** What an engine says about its calculation, which it only knows in English. */
  method(text: string): string {
    const key = Object.keys(en).find(
      (one) => one.startsWith("method.") && en[one as TextKey] === text,
    );
    return key === undefined ? text : this.text(key as TextKey);
  }

  /** `nameOf` gives a part the name that people know. */
  error(error: unknown, nameOf: (part: string) => string = (part) => part): string {
    if (error instanceof LabError || error instanceof EngineFailure) {
      const key = `error.${error.code}`;
      const { part, ...others }: Params =
        error instanceof LabError ? error.params : error.part ? { part: error.part } : {};
      const params = part === undefined ? others : { ...others, part: nameOf(part) };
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
  const wanted = [readStored(STORAGE_KEY), ...navigator.languages.map((tag) => tag.split("-")[0])];
  return wanted.find((tag): tag is Language => LANGUAGES.includes(tag as Language)) ?? "en";
}

export const saveLanguage = (language: Language): void => store(STORAGE_KEY, language);

export const TranslatorContext = createContext(new Translator("en"));
export const useTranslator = () => useContext(TranslatorContext);
