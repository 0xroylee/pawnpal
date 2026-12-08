import type { StorageLike } from "../sound/sounds.js";

export type Locale = "en" | "zh-Hans";
export const AVAILABLE_LOCALES: readonly Locale[] = ["en", "zh-Hans"];
export const LOCALE_KEY = "pawnpal.locale";

let current: Locale = "en";
let storage: StorageLike | undefined;
const listeners = new Set<() => void>();

export function browserLocale(languages: readonly string[]): Locale {
  for (const language of languages) {
    const primary = language.split("-")[0]?.toLowerCase();
    if (primary === "en") return "en";
    if (primary === "zh") {
      return AVAILABLE_LOCALES.includes("zh-Hans") ? "zh-Hans" : "en";
    }
  }
  return "en";
}

export function readStoredLocale(storage: StorageLike): Locale | undefined {
  const value = storage.getItem(LOCALE_KEY);
  return AVAILABLE_LOCALES.find((locale) => locale === value);
}

export function startLocale(options: {
  storage: StorageLike;
  languages: readonly string[];
}): Locale {
  storage = options.storage;
  current = readStoredLocale(storage) ?? browserLocale(options.languages);
  listeners.forEach((listener) => listener());
  return current;
}

export function activeLocale(): Locale {
  return current;
}

export function setLocale(locale: Locale): void {
  if (!AVAILABLE_LOCALES.includes(locale)) return;
  current = locale;
  storage?.setItem(LOCALE_KEY, locale);
  listeners.forEach((listener) => listener());
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
