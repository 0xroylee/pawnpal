import { browserBackend } from "./browser.js";
import { httpBackend } from "./http.js";

export const backend =
  import.meta.env.VITE_PAWNPAL_BACKEND === "browser"
    ? browserBackend
    : httpBackend;

export type { BrainStatus } from "./types.js";
