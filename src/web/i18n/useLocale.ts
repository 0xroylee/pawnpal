import { useSyncExternalStore } from "react";
import { activeLocale, subscribe } from "./locale.js";

export function useLocale() {
  return useSyncExternalStore(subscribe, activeLocale);
}
