import en from "./en.json";
import zh from "./zh-Hans.json";
import type { Locale } from "./locale.js";

export type MessageKey = keyof typeof en;
const zhComplete: Record<MessageKey, string> = zh;
const enComplete: Record<keyof typeof zh, string> = en;

export function messagesFor(locale: Locale): Record<MessageKey, string> {
  return locale === "zh-Hans" ? zhComplete : enComplete;
}
