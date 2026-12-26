import { LANGUAGES, type Language, Translator } from "@lab/bench";
import { createContext, useContext } from "react";
import { readStored, store } from "./preferences.ts";

const STORAGE_KEY = "language";

export function firstLanguage(): Language {
  const wanted = [readStored(STORAGE_KEY), ...navigator.languages.map((tag) => tag.split("-")[0])];
  return wanted.find((tag): tag is Language => LANGUAGES.includes(tag as Language)) ?? "en";
}

export const saveLanguage = (language: Language): void => store(STORAGE_KEY, language);

/** The page with the results of all tests, which the build puts beside the app. */
export const accuracyPage = (language: Language): string => `./accuracy.${language}.html`;

/** The page with the licences of everything in the app. */
export const LICENCES_PAGE = "./licences.html";

export const TranslatorContext = createContext(new Translator("en"));
export const useTranslator = () => useContext(TranslatorContext);
