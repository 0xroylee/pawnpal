import type { StorageLike } from "./sound/sounds.js";

export function safeStorage(): StorageLike {
  return {
    getItem(key) {
      try {
        return window.localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    setItem(key, value) {
      try {
        window.localStorage.setItem(key, value);
      } catch {
        // The choice remains available for this session.
      }
    },
  };
}
