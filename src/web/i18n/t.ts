import { activeLocale, type Locale } from "./locale.js";
import { messagesFor, type MessageKey } from "./messages.js";

export type { MessageKey } from "./messages.js";
export type MessageParams = Record<string, string | number>;

export function t(
  key: MessageKey,
  params: MessageParams = {},
  locale: Locale = activeLocale(),
): string {
  const message = messagesFor(locale)[key];
  return message.replace(/\{([\w.-]+)\}/g, (placeholder, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name)
      ? String(params[name])
      : placeholder,
  );
}
