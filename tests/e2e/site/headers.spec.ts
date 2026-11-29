import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const engineFiles = JSON.parse(
  readFileSync(
    new URL("../../../src/web/engine/engine-files.json", import.meta.url),
    "utf8",
  ),
) as Record<"lite" | "lite-single", { js: string; wasm: string }>;
const everyPath = {
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-embedder-policy": "require-corp",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

test("serves the isolation, privacy and cache headers from vercel.json", async ({
  page,
}) => {
  await page.goto("/play/");
  const script = await page
    .locator('script[type="module"]')
    .getAttribute("src");
  expect(script).toMatch(/^\/assets\//);
  const cases: Array<[string, string | undefined]> = [
    ["/", undefined],
    ["/play/", undefined],
    [script!, "public, max-age=31536000, immutable"],
    [`/engine/bin/${engineFiles.lite.js}`, "public, max-age=3600"],
    [`/engine/bin/${engineFiles["lite-single"].wasm}`, "public, max-age=3600"],
  ];
  for (const [path, cache] of cases) {
    const response = await page.request.get(path);
    expect(response.status(), path).toBe(200);
    const headers = response.headers();
    expect(headers, path).toMatchObject(everyPath);
    expect(headers["cache-control"], path).toBe(cache);
  }
});
