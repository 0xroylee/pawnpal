import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import { followLocale } from "./i18n/documentLocale.js";
import { startLocale } from "./i18n/locale.js";
import { safeStorage } from "./safeStorage.js";
import "./styles/app.css";

startLocale({
  storage: safeStorage(),
  languages: navigator.languages.length
    ? navigator.languages
    : [navigator.language],
});
followLocale(document, "app.title");
const root = document.getElementById("root");
if (!root) throw new Error("Pawnpal root element was not found");
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
