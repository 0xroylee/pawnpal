import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { t } from "../src/web/i18n/t.js";
import { Landing } from "./Landing.js";
import "./site.css";

document.title = t("site.title");
const root = document.getElementById("root");
if (!root) throw new Error("Pawnpal root element was not found");
createRoot(root).render(
  <StrictMode>
    <Landing />
  </StrictMode>,
);
