import { createContext, useContext } from "react";
import { ours } from "./names.ts";

/** How circuit symbols look. School books combine rectangular resistors with shaped gates. */
export const SYMBOLS = ["school", "iec", "ansi"] as const;
export type Symbols = (typeof SYMBOLS)[number];

/** What a person has chosen for all labs on this device. */
export interface Preferences {
  readonly symbols: Symbols;
  readonly sound: boolean;
  /** Part types that were used last, newest first. */
  readonly recent: readonly string[];
}

const STORAGE_KEY = "preferences";
/** Many devices outside the USA have American English, so the time zone counts too. */
const isAmerican = () =>
  /-US$/i.test(navigator.languages[0] ?? "") &&
  /^((America|US)\/|Pacific\/Honolulu$)/.test(Intl.DateTimeFormat().resolvedOptions().timeZone);

/** Storage can be blocked. Choices then last until the page closes. */
export function readStored(key: string): string | undefined {
  try {
    return localStorage.getItem(ours(key)) ?? undefined;
  } catch {
    return undefined;
  }
}

export function store(key: string, value: string): void {
  try {
    localStorage.setItem(ours(key), value);
  } catch {
    // See above.
  }
}

export function firstPreferences(): Preferences {
  const usual: Preferences = { symbols: isAmerican() ? "ansi" : "school", sound: true, recent: [] };
  try {
    const stored = JSON.parse(readStored(STORAGE_KEY) ?? "{}");
    return {
      symbols: SYMBOLS.find((one) => one === stored.symbols) ?? usual.symbols,
      sound: typeof stored.sound === "boolean" ? stored.sound : usual.sound,
      recent: Array.isArray(stored.recent)
        ? stored.recent.filter((type: unknown) => typeof type === "string").slice(0, 8)
        : usual.recent,
    };
  } catch {
    return usual;
  }
}

export const savePreferences = (preferences: Preferences): void =>
  store(STORAGE_KEY, JSON.stringify(preferences));

export interface PreferencesTool {
  readonly preferences: Preferences;
  readonly change: (change: Partial<Preferences>) => void;
  /** Keeps a lab from somebody else quiet until the user wants to hear it. */
  readonly mute: () => void;
}

export const PreferencesContext = createContext<PreferencesTool>({
  preferences: { symbols: "school", sound: true, recent: [] },
  change: () => {},
  mute: () => {},
});
export const usePreferences = () => useContext(PreferencesContext);
