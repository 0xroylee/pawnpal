import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, expect, it } from "vitest";
import { finalizeFact } from "../../shared/coach/types.ts";
import { createApp } from "../app.ts";
import { openLibrary } from "../db/library.ts";
import { llmSettingsSchema } from "../db/schemas.ts";
import { CoachBrain, suggestModel } from "./brain.ts";
import { mockOpenAi } from "./mockOpenAi.ts";

const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const close of cleanup.splice(0)) close();
});

function setup(
  dependencies: NonNullable<
    Parameters<typeof createApp>[0]["apiDependencies"]
  > = {},
) {
  const home = mkdtempSync(join(tmpdir(), "pawnpal-coach-"));
  const library = openLibrary({ home });
  cleanup.push(() => {
    library.close();
    rmSync(home, { recursive: true, force: true });
  });
  const app = createApp({
    staticDir: resolve("tests/fixtures/site"),
    dev: false,
    version: "test",
    library,
    apiDependencies: dependencies,
  });
  const api = (path: string, method = "GET", data?: unknown) =>
    app.request(`/api/${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    });
  return { api, library };
}

it("detects Ollama, lists models and tests rewording", async () => {
  const mock = mockOpenAi({
    models: ["qwen3:1.7b-q4_K_M", "qwen3:14b"],
    replies: [{ text: "Move your knight somewhere safe." }],
  });
  let ollamaAvailable = true;
  const { library } = setup();
  const brain = new CoachBrain(library, async (input, opts) => {
    if (String(input).endsWith("/api/version"))
      return new Response(null, { status: ollamaAvailable ? 200 : 404 });
    return mock.app.request(String(input), opts);
  });
  const settings = llmSettingsSchema.parse({
    enabled: true,
    model: "qwen3:1.7b-q4_K_M",
    apiKey: "private-test-key",
  });
  expect(await brain.models(settings)).toMatchObject({
    connected: true,
    models: ["qwen3:1.7b-q4_K_M", "qwen3:14b"],
    suggested: suggestModel(),
  });
  expect(await brain.test(settings)).toMatchObject({
    source: "llm",
    text: "Move your knight somewhere safe.",
    elapsedMs: expect.any(Number),
  });
  expect(
    JSON.parse(mock.requests.find(({ method }) => method === "POST")!.body),
  ).toMatchObject({ reasoning_effort: "none" });
  ollamaAvailable = false;
  expect(await brain.models(settings)).toMatchObject({
    connected: false,
    models: [],
  });
  for (const ram of [8, 12, 24, 40])
    expect(suggestModel(ram * 1024 ** 3)).toBe("qwen3:1.7b-q4_K_M");
});

it("makes no disabled requests, rejects unknown squares and pauses after three failures", async () => {
  const mock = mockOpenAi({
    replies: [
      { text: "Your knight needs a new spot." },
      { text: "Move your knight to h7." },
      { delayMs: 125 },
      { status: 500 },
      { status: 500 },
    ],
  });
  const { api, library } = setup({
    fetch: (input, opts) => mock.app.request(String(input), opts),
  });
  const phrase = () =>
    api("coach/rephrase", "POST", {
      templateText: "Your knight needs a safer spot.",
      mode: "explain",
      kidColor: "w",
      kidAge: 8,
      language: "en",
      profileName: "Private Name",
      fact: finalizeFact({
        kind: "hanging-piece",
        subject: { type: "n", color: "w", square: "f3" },
      }),
    }).then((response) => response.json());
  expect(await phrase()).toMatchObject({ source: "template" });
  expect(mock.requests).toHaveLength(0);
  library.setSetting(
    "llm",
    JSON.stringify({ model: "mock-model", timeoutMs: 50, enabled: true }),
  );
  expect(await phrase()).toMatchObject({ source: "llm" });
  expect(await phrase()).toMatchObject({
    source: "template",
    reason: "unknown-square",
  });
  expect(await phrase()).toMatchObject({ reason: "timeout" });
  expect(await phrase()).toMatchObject({ reason: "http" });
  expect(await phrase()).toMatchObject({ reason: "http" });
  expect(await phrase()).toMatchObject({ source: "template" });
  expect(mock.requests).toHaveLength(5);
  expect(
    mock.requests.every(({ body }) => !body.includes("Private Name")),
  ).toBe(true);
  expect(await (await api("coach/status")).json()).toMatchObject({
    paused: true,
  });
});
