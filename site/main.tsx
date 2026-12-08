import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { followLocale } from "../src/web/i18n/documentLocale.js";
import { startLocale } from "../src/web/i18n/locale.js";
import { safeStorage } from "../src/web/safeStorage.js";
import { Landing } from "./Landing.js";
import "./site.css";

startLocale({
  storage: safeStorage(),
  languages: navigator.languages.length
    ? navigator.languages
    : [navigator.language],
});
followLocale(document, "site.title");
const root = document.getElementById("root");
if (!root) throw new Error("Pawnpal root element was not found");
createRoot(root).render(
  <StrictMode>
    <Landing />
  </StrictMode>,
);
