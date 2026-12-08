import type { Locale } from "./locale.js";

const DATE_TAGS = { en: "en", "zh-Hans": "zh-Hans" } as const satisfies Record<
  Locale,
  string
>;

export function formatDate(iso: string, locale: Locale): string {
  return new Date(iso).toLocaleDateString(DATE_TAGS[locale]);
}
