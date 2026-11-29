import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { licenseCopies, licenseFiles } from "./vite.config.ts";

const repositoryRoot = fileURLToPath(new URL(".", import.meta.url));
const pages = {
  "site/index.html": "index.html",
  "src/web/index.html": "play/index.html",
} as const;

const sitePages: Plugin = {
  name: "pawnpal-site-pages",
  apply: "build",
  enforce: "post",
  generateBundle(_options, bundle) {
    for (const [source, destination] of Object.entries(pages)) {
      const page = bundle[source];
      if (page?.type !== "asset")
        throw new Error(`The site build did not emit ${source}`);
      delete bundle[source];
      this.emitFile({
        type: "asset",
        fileName: destination,
        source: page.source,
      });
    }
  },
};

export default defineConfig({
  root: repositoryRoot,
  publicDir: "public",
  plugins: [
    react(),
    sitePages,
    licenseCopies("site-dist", [
      ...licenseFiles,
      { source: "LICENSE", destination: "licenses/LICENSE.txt" },
      {
        source: "THIRD_PARTY_NOTICES",
        destination: "licenses/THIRD_PARTY_NOTICES.txt",
      },
    ]),
  ],
  define: {
    "import.meta.env.VITE_PAWNPAL_BACKEND": JSON.stringify("browser"),
  },
  build: {
    outDir: "site-dist",
    emptyOutDir: true,
    rolldownOptions: {
      input: Object.keys(pages).map((page) => resolve(repositoryRoot, page)),
    },
  },
});
