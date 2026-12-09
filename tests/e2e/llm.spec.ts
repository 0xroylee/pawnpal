import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { serve } from "@hono/node-server";
import { expect, test, type BrowserContext } from "@playwright/test";
import {
  mockOpenAi,
  type MockOpenAiReply,
} from "../../src/server/llm/mockOpenAi.js";
import { gradeMove } from "../../src/web/coach/grade.js";
import {
  buildContext,
  runDetectors,
} from "../../src/web/coach/detectors/index.js";
import { gameReducer, initialGame } from "../../src/web/game/reducer.js";
import {
  freshProfile,
  seedGame,
  startServer,
  stopServer,
  openDevFen,
  playMove,
} from "./helpers.js";
import { loadDetectorFixture, recordingFor } from "./replay.js";
import {
  chosenLine,
  matchesEscape,
  recordedAnalysis,
  reviewLines,
  slotsFor,
} from "./coach-review-support.js";
import { selectFact } from "../../src/web/coach/detectors/priority.js";

const exec = promisify(execFile);

type ScriptedReply = {
  reply: MockOpenAiReply;
  hold?: Promise<void>;
  received?: () => void;
};
async function openMock() {
  const requests: {
    path: string;
    body: string;
    kind: "cli" | "game" | "probe";
  }[] = [];
  const cli: ScriptedReply[] = [];
  const game: ScriptedReply[] = [];
  const models = mockOpenAi({ models: ["local-model", "alternate-model"] });
  const server = serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => {
      const path = new URL(request.url).pathname;
      const body = await request.clone().text();
      const completion =
        request.method === "POST" && path.endsWith("/chat/completions");
      const kind = completion
        ? body.includes("a child aged 8")
          ? "cli"
          : "game"
        : "probe";
      requests.push({ path, body, kind });
      if (kind === "probe") return models.app.fetch(request);
      const scripted = (kind === "cli" ? cli : game).shift();
      if (!scripted) throw new Error(`No scripted ${kind} reply`);
      scripted.received?.();
      if (scripted.hold) await scripted.hold;
      return mockOpenAi({ replies: [scripted.reply] }).app.fetch(request);
    },
  });
  if (!server.listening) await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Mock did not bind");
  return {
    url: `http://127.0.0.1:${address.port}/v1`,
    requests,
    cli,
    game,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        if ("closeAllConnections" in server) server.closeAllConnections();
      }),
  };
}

async function coach(home: string, url: string, model: string) {
  return exec(
    process.execPath,
    ["bin/pawnpal.js", "coach", "--url", url, "--model", model],
    {
      env: { ...process.env, PAWNPAL_HOME: home },
    },
  );
}

test("connects with pawnpal coach, rewords a blunder, and keeps the kid private", async ({
  browser,
}) => {
  const home = await mkdtemp(join(tmpdir(), "pawnpal-llm-"));
  const mock = await openMock();
  let server: Awaited<ReturnType<typeof startServer>> | undefined;
  let context: BrowserContext | undefined;
  try {
    server = await startServer(home);
    const root = server.url;
    context = await browser.newContext({ locale: "en-US", baseURL: root });
    const page = await context.newPage();
    mock.cli.push({ reply: { text: "Move your knight somewhere safe." } });
    const command = await coach(home, mock.url, "local-model");
    expect(command.stdout).toMatch(
      /Model reply · \d+\.\d seconds: Move your knight somewhere safe\./,
    );
    expect(
      await (await page.request.get(`${root}/api/coach/status`)).json(),
    ).toMatchObject({ enabled: true, paused: false });
    const profile = await freshProfile(root, "fox");
    const fixture = loadDetectorFixture("missed-fork-1");
    await page.goto(root);
    const game = await seedGame(page, profile.id, {
      fen: fixture.fen,
      kidColor: fixture.kidColor,
    });
    const moved = gameReducer(game.state, {
      type: "KID_MOVE",
      from: fixture.move.slice(0, 2),
      to: fixture.move.slice(2, 4),
    });
    const analysis = gradeMove({
      ply: 1,
      fenBefore: fixture.fen,
      kidColor: fixture.kidColor,
      move: { uci: fixture.move, san: moved.history[0]!.san },
      linesBefore: fixture.recorded!.white.linesBefore,
      linesAfter: fixture.recorded!.white.linesAfter,
    });
    const waiting = gameReducer(moved, {
      type: "GRADE_READY",
      ply: 1,
      turnToken: moved.turnToken,
      analysis: {
        ...analysis,
        facts: runDetectors(
          buildContext({ analysis, kidColor: fixture.kidColor }),
        ),
      },
    });
    expect(waiting.phase).toBe("nudge");
    expect(
      (
        await page.request.put(`${root}/api/games/${game.id}`, {
          data: { revision: game.revision, state: waiting },
        })
      ).ok(),
    ).toBe(true);
    mock.game.push(
      { reply: { text: "Take another look." } },
      { reply: { text: "Look at h7." } },
    );
    await page.reload();
    await page.getByRole("button", { name: "Fox", exact: true }).click();
    await page.getByRole("button", { name: "Continue game" }).click();
    const bubble = page.locator('[data-testid="coach-text"]');
    await expect(bubble).toHaveAttribute("data-source", "llm");
    await expect(bubble).toHaveText("Take another look.");
    await page.getByRole("button", { name: "Keep my move" }).click();
    await expect(bubble).toHaveAttribute("data-source", "template");
    await expect(bubble).toHaveAttribute("data-reason", "unknown-square");
    expect(mock.requests.filter(({ kind }) => kind === "cli")).toHaveLength(1);
    expect(mock.requests.filter(({ kind }) => kind === "game")).toHaveLength(2);
    expect(mock.requests.find(({ kind }) => kind === "cli")!.body).toContain(
      "a child aged 8",
    );
    for (const request of mock.requests) {
      if (request.kind === "game")
        expect(request.body).toContain("a child aged about 8");
      expect(request.body).not.toContain(profile.id);
      expect(request.body).not.toMatch(/\bfox\b/i);
    }
  } finally {
    await context?.close();
    if (server) await stopServer(server.child, "SIGTERM");
    await mock.close();
    await rm(home, { recursive: true, force: true });
  }
});

test("pauses after three counted failures until restart", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const home = await mkdtemp(join(tmpdir(), "pawnpal-breaker-"));
  const mock = await openMock();
  let server: Awaited<ReturnType<typeof startServer>> | undefined;
  let context: BrowserContext | undefined;
  let releaseHeld: (() => void) | undefined;
  try {
    server = await startServer(home);
    const root = server.url;
    context = await browser.newContext({ locale: "en-US", baseURL: root });
    const page = await context.newPage();
    const fixture = loadDetectorFixture("missed-fork-1");
    const started = gameReducer(initialGame(), {
      type: "NEW_GAME",
      kidColor: fixture.kidColor,
      fen: fixture.fen,
    });
    const moved = gameReducer(started, {
      type: "KID_MOVE",
      from: fixture.move.slice(0, 2),
      to: fixture.move.slice(2, 4),
    });
    const analysis = gradeMove({
      ply: 1,
      fenBefore: fixture.fen,
      kidColor: fixture.kidColor,
      move: { uci: fixture.move, san: moved.history[0]!.san },
      linesBefore: fixture.recorded!.white.linesBefore,
      linesAfter: fixture.recorded!.white.linesAfter,
    });
    const fact = runDetectors(
      buildContext({ analysis, kidColor: fixture.kidColor }),
    )[0]!;
    expect(fact).toBeDefined();
    const body = {
      fact,
      mode: "explain",
      templateText: "Take another look.",
      kidColor: fixture.kidColor,
      language: "en",
    };
    const post = () =>
      page.request.post(`${root}/api/coach/rephrase`, { data: body });
    const status = async () =>
      (await page.request.get(`${root}/api/coach/status`)).json();
    const configure = async (model: string) => {
      mock.cli.push({ reply: { text: "Move your knight somewhere safe." } });
      const result = await coach(home, mock.url, model);
      expect(result.stdout).toContain("Model reply");
    };
    await configure("local-model");
    mock.game.push(
      { reply: { status: 500 } },
      { reply: { text: "Look at h7." } },
      { reply: { text: "Take another look.", delayMs: 5000 } },
      { reply: { status: 500 } },
      { reply: { status: 500 } },
    );
    const reasons = ["http", "unknown-square", "timeout", "http", "http"];
    for (const [index, reason] of reasons.entries()) {
      const count = mock.requests.length;
      const start = performance.now();
      const response = await post();
      const elapsed = performance.now() - start;
      expect(response.ok()).toBe(true);
      expect(await response.json()).toMatchObject({
        source: "template",
        reason,
      });
      if (index === 2) {
        expect(elapsed).toBeGreaterThanOrEqual(2900);
        expect(elapsed).toBeLessThan(3700);
      }
      expect(mock.requests).toHaveLength(count + 1);
      expect(await status()).toMatchObject({ paused: index === 4 });
    }
    expect(await status()).toMatchObject({ paused: true });
    const countAtPause = mock.requests.length;
    const sent: string[] = [];
    page.on("request", (request) => {
      if (
        request.method() === "POST" &&
        new URL(request.url()).pathname === "/api/coach/rephrase"
      )
        sent.push(request.url());
    });
    await page.addInitScript((recording) => {
      globalThis.__pawnpalReplay = recording;
    }, recordingFor(fixture));
    const statusResponse = page.waitForResponse((response) =>
      response.url().endsWith("/api/coach/status"),
    );
    await page.goto(
      `${root}/?${new URLSearchParams({ fen: fixture.fen, analyst: "replay" })}`,
    );
    expect(await (await statusResponse).json()).toMatchObject({ paused: true });
    await page.locator(`[data-square="${fixture.move.slice(0, 2)}"]`).click();
    await page.locator(`[data-square="${fixture.move.slice(2, 4)}"]`).click();
    await expect(page.getByTestId("coach-text")).toHaveAttribute(
      "data-source",
      "template",
    );
    expect(sent).toEqual([]);
    expect(mock.requests).toHaveLength(countAtPause);

    await configure("alternate-model");
    expect(await status()).toMatchObject({ enabled: true, paused: true });
    await exec(process.execPath, ["bin/pawnpal.js", "coach", "--off"], {
      env: { ...process.env, PAWNPAL_HOME: home },
    });
    expect(await status()).toMatchObject({ enabled: false, paused: true });
    await configure("alternate-model");
    expect(await status()).toMatchObject({ enabled: true, paused: true });
    mock.game.push({ reply: { text: "Take another look." } });
    let count = mock.requests.length;
    expect(await (await post()).json()).toMatchObject({ source: "template" });
    expect(mock.requests).toHaveLength(count);
    expect(await status()).toMatchObject({ paused: true });

    await exec(process.execPath, ["bin/pawnpal.js", "reset", "--yes"], {
      env: { ...process.env, PAWNPAL_HOME: home },
    });
    const db = new DatabaseSync(join(home, "pawnpal.db"), { readOnly: true });
    try {
      expect(
        db.prepare("SELECT value FROM settings WHERE key = 'llm'").get(),
      ).toBeUndefined();
    } finally {
      db.close();
    }
    expect(await status()).toMatchObject({ enabled: false, paused: true });
    count = mock.requests.length;
    expect(await (await post()).json()).toMatchObject({ source: "template" });
    expect(mock.requests).toHaveLength(count);
    await configure("local-model");
    expect(await status()).toMatchObject({ enabled: true, paused: true });
    count = mock.requests.length;
    expect(await (await post()).json()).toMatchObject({ source: "template" });
    expect(mock.requests).toHaveLength(count);
    expect(await status()).toMatchObject({ paused: true });

    await stopServer(server.child, "SIGTERM");
    server = await startServer(home, new URL(root).port);
    expect(server.url).toBe(root);
    expect(await status()).toMatchObject({ enabled: true, paused: false });
    count = mock.requests.length;
    expect(await (await post()).json()).toMatchObject({
      source: "llm",
      text: "Take another look.",
    });
    expect(mock.requests).toHaveLength(count + 1);

    mock.game.push({ reply: { status: 500 } }, { reply: { status: 500 } });
    for (let index = 0; index < 2; index++) {
      count = mock.requests.length;
      expect(await (await post()).json()).toMatchObject({
        source: "template",
        reason: "http",
      });
      expect(mock.requests).toHaveLength(count + 1);
      expect(await status()).toMatchObject({ paused: false });
    }
    let markReceived: () => void = () => undefined;
    const received = new Promise<void>((resolve) => {
      markReceived = resolve;
    });
    const hold = new Promise<void>((resolve) => {
      releaseHeld = resolve;
    });
    mock.game.push(
      { reply: { text: "Take another look." }, hold, received: markReceived },
      { reply: { status: 500 } },
    );
    count = mock.requests.length;
    const requestA = post();
    await received;
    expect(mock.requests).toHaveLength(count + 1);
    expect(await (await post()).json()).toMatchObject({
      source: "template",
      reason: "http",
    });
    expect(mock.requests).toHaveLength(count + 2);
    expect(await status()).toMatchObject({ paused: true });
    releaseHeld!();
    releaseHeld = undefined;
    expect(await (await requestA).json()).toMatchObject({
      source: "llm",
      text: "Take another look.",
    });
    count = mock.requests.length;
    expect(await (await post()).json()).toMatchObject({ source: "template" });
    expect(mock.requests).toHaveLength(count);
    expect(await status()).toMatchObject({ paused: true });
  } finally {
    releaseHeld?.();
    await context?.close();
    if (server) await stopServer(server.child, "SIGTERM");
    await mock.close();
    await rm(home, { recursive: true, force: true });
  }
});

test("sends fixed references while displaying chooser text on fallbacks", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const home = await mkdtemp(join(tmpdir(), "pawnpal-reference-"));
  const mock = await openMock();
  let server: Awaited<ReturnType<typeof startServer>> | undefined;
  let context: BrowserContext | undefined;
  let release: (() => void) | undefined;
  try {
    server = await startServer(home);
    mock.cli.push({ reply: { text: "Move your knight somewhere safe." } });
    await coach(home, mock.url, "local-model");
    context = await browser.newContext({
      locale: "en-US",
      baseURL: server.url,
    });
    const page = await context.newPage();
    const bodies: Array<Record<string, unknown>> = [];
    page.on("request", (request) => {
      if (
        request.method() === "POST" &&
        new URL(request.url()).pathname === "/api/coach/rephrase"
      ) {
        bodies.push(request.postDataJSON() as Record<string, unknown>);
      }
    });
    const fixture = loadDetectorFixture("hanging-piece-7");
    const recorded = fixture.recorded!.white;
    const analysis = recordedAnalysis(
      fixture.fen,
      fixture.move,
      fixture.kidColor,
      1,
      recorded.linesBefore,
      recorded.linesAfter,
    );
    const fact = selectFact(analysis.facts)!;
    expect(fact.kind).toBe("hanging-piece");
    expect(matchesEscape(fact, fixture.move, fixture.kidColor)).toBe(true);
    const nudgeSlots = slotsFor(fact, fixture.kidColor);
    const nudgeReference = chosenLine(
      "coach.hanging-piece.nudge",
      nudgeSlots,
      0,
    );
    const nudgeDisplay = chosenLine("coach.hanging-piece.nudge", nudgeSlots, 1);
    const lateReference = chosenLine("coach.hanging-piece.late", nudgeSlots, 0);
    const lateDisplay = chosenLine("coach.hanging-piece.late", nudgeSlots, 1);
    const revealSlots = slotsFor(fact, fixture.kidColor, fixture.move);
    const revealReference = chosenLine("coach.reveal.escape", revealSlots, 0);
    const revealDisplay = chosenLine("coach.reveal.escape", revealSlots, 1);
    const review = reviewLines(analysis, fixture.kidColor);
    const explainReference = chosenLine(
      "coach.hanging-piece.explain",
      nudgeSlots,
      0,
    );
    const references = [
      nudgeReference.text,
      `${lateReference.text} ${revealReference.text}`,
      `${explainReference.text} ${revealReference.text}`,
    ];
    expect(nudgeDisplay.key).toBe("coach.hanging-piece.nudge.2");
    expect(nudgeDisplay.text).not.toBe(references[0]);
    expect(`${lateDisplay.text} ${revealDisplay.text}`).not.toBe(references[1]);
    expect(review.text).not.toBe(references[2]);
    const seed = async (animal: "fox" | "owl", finish: boolean) => {
      const profile = await freshProfile(server!.url, animal);
      const game = await seedGame(page, profile.id, {
        fen: fixture.fen,
        kidColor: fixture.kidColor,
      });
      const moved = gameReducer(game.state, {
        type: "KID_MOVE",
        from: fixture.move.slice(0, 2),
        to: fixture.move.slice(2, 4),
      });
      const waiting = gameReducer(moved, {
        type: "GRADE_READY",
        ply: 1,
        turnToken: moved.turnToken,
        analysis,
      });
      expect(waiting.phase).toBe("nudge");
      const response = finish
        ? await page.request.post(`/api/games/${game.id}/finish`, {
            data: {
              revision: game.revision,
              state: gameReducer(waiting, { type: "RESIGN" }),
            },
          })
        : await page.request.put(`/api/games/${game.id}`, {
            data: { revision: game.revision, state: waiting },
          });
      expect(response.ok()).toBe(true);
    };
    await seed("fox", false);
    mock.game.push(
      { reply: { text: "Take another look." } },
      { reply: { text: "Look at h7." } },
    );
    await page.goto("/");
    await page.getByRole("button", { name: "Fox", exact: true }).click();
    await page.getByRole("button", { name: "Continue game" }).click();
    const bubble = page.getByTestId("coach-text");
    await expect(bubble).toHaveAttribute("data-source", "llm");
    await expect(bubble).toHaveText("Take another look.");
    await page.getByRole("button", { name: "Show me", exact: true }).click();
    await expect(bubble).toHaveAttribute("data-source", "template");
    await expect(bubble).toHaveAttribute("data-reason", "unknown-square");
    await expect(bubble).toHaveText(
      `${lateDisplay.text} ${revealDisplay.text}`,
    );
    await seed("owl", true);
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    let responseReady = false;
    let released = false;
    let routeFinished = false;
    let responseBody: unknown;
    let responseStatus = 0;
    let routeError: unknown;
    await page.route("**/api/coach/rephrase", async (route) => {
      try {
        const response = await route.fetch();
        responseStatus = response.status();
        responseBody = await response.json();
        responseReady = true;
        await hold;
        try {
          await route.fulfill({ response });
        } catch (error) {
          if (
            !/ABORTED|CANCELED/i.test(
              route.request().failure()?.errorText ?? "",
            )
          )
            throw error;
        }
      } catch (error) {
        routeError = error;
      } finally {
        routeFinished = true;
      }
    });
    mock.game.push({ reply: { text: "Take another look." } });
    await page.goto("/");
    await page.getByRole("button", { name: "Owl", exact: true }).click();
    await page.getByRole("button", { name: "Game history" }).click();
    await page.getByRole("button", { name: "Review game" }).click();
    await expect.poll(() => responseReady).toBe(true);
    expect(responseStatus).toBe(200);
    expect(responseBody).toMatchObject({
      text: "Take another look.",
      source: "llm",
    });
    expect(released).toBe(false);
    await expect(bubble).toHaveAttribute("data-source", "template", {
      timeout: 8_000,
    });
    await expect(bubble).toHaveAttribute("data-reason", "timeout");
    await expect(bubble).toHaveText(review.text);
    expect(released).toBe(false);
    released = true;
    release?.();
    release = undefined;
    await expect.poll(() => routeFinished).toBe(true);
    expect(routeError).toBeUndefined();
    await expect.poll(() => bodies.length).toBe(3);
    const outbound = mock.requests.filter(({ kind }) => kind === "game");
    expect(outbound).toHaveLength(3);
    for (const [index, body] of bodies.entries()) {
      expect(Object.keys(body).sort()).toEqual(
        ["fact", "kidColor", "language", "mode", "templateText"].sort(),
      );
      expect(body.templateText).toBe(references[index]);
      const prompt = JSON.parse(outbound[index]!.body) as {
        messages: Array<{ role: string; content: string }>;
      };
      expect(
        prompt.messages.find(({ role }) => role === "user")?.content,
      ).toContain(`Reference note: ${references[index]}`);
    }
  } finally {
    release?.();
    await context?.close();
    if (server) await stopServer(server.child, "SIGTERM");
    await mock.close();
    await rm(home, { recursive: true, force: true });
  }
});

test("Chinese coaching stays silent and skips a connected model", async ({
  browser,
}) => {
  const home = await mkdtemp(join(tmpdir(), "pawnpal-chinese-model-"));
  const mock = await openMock();
  let server: Awaited<ReturnType<typeof startServer>> | undefined;
  let context: BrowserContext | undefined;
  try {
    server = await startServer(home);
    mock.cli.push({ reply: { text: "Move your knight somewhere safe." } });
    await coach(home, mock.url, "local-model");
    context = await browser.newContext({
      locale: "en-US",
      baseURL: server.url,
    });
    const page = await context.newPage();
    const requests: string[] = [];
    page.on("request", (request) => requests.push(request.url()));
    const fixture = loadDetectorFixture("hanging-piece-7");
    await page.addInitScript((recording) => {
      localStorage.setItem("pawnpal.locale", "zh-Hans");
      localStorage.setItem("pawnpal.voiceOn", "true");
      globalThis.__pawnpalReplay = recording;
      Object.defineProperty(window, "speechSynthesis", {
        configurable: true,
        value: {
          getVoices: () => [{ lang: "en-US", localService: true }],
          addEventListener() {},
          removeEventListener() {},
          cancel() {},
          speak: () => sessionStorage.setItem("spoken", "yes"),
        },
      });
      Object.defineProperty(window, "SpeechSynthesisUtterance", {
        configurable: true,
        value: class {
          constructor(public text: string) {}
        },
      });
    }, recordingFor(fixture));
    expect(
      (await (await page.request.get("/api/coach/status")).json()).enabled,
    ).toBe(true);
    await openDevFen(page, fixture.fen, fixture.kidColor, { replay: true });
    await playMove(page, fixture.move);
    await expect(
      page.locator('[data-testid="coach-text"][data-mode="nudge"]'),
    ).toBeVisible({ timeout: 8_000 });
    await page.getByRole("button", { name: "保留这步" }).click();
    await expect(
      page.locator('[data-testid="coach-text"][data-mode="explain"]'),
    ).toBeVisible();
    expect(
      requests.filter((url) => new URL(url).pathname === "/api/coach/rephrase"),
    ).toEqual([]);
    expect(mock.requests.filter(({ kind }) => kind === "game")).toHaveLength(0);
    expect(
      await page.evaluate(() => sessionStorage.getItem("spoken")),
    ).toBeNull();
  } finally {
    await context?.close();
    if (server) await stopServer(server.child, "SIGTERM");
    await mock.close();
    await rm(home, { recursive: true, force: true });
  }
});
