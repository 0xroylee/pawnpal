import { activeLocale, subscribe } from "./locale.js";
import { t, type MessageKey } from "./t.js";

export function followLocale(document: Document, titleKey: MessageKey): void {
  const update = () => {
    document.documentElement.lang = activeLocale();
    document.title = t(titleKey);
  };
  update();
  subscribe(update);
}
