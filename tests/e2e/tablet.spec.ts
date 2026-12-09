import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Chess } from "chess.js";
import { gradeMove } from "../../src/web/coach/grade.js";
import {
  buildContext,
  runDetectors,
} from "../../src/web/coach/detectors/index.js";
import { gameReducer, initialGame } from "../../src/web/game/reducer.js";
import {
  ensureProfile,
  freshProfile,
  startServer,
  stopServer,
  expectNoSidewaysScroll,
  pickProfile,
} from "./helpers.js";
import { loadDetectorFixture } from "./replay.js";
import { expect, test, type Page } from "@playwright/test";
import { expectReplyWithinFiveSeconds, startAs } from "./helpers.js";

test.describe.configure({ mode: "serial" });

const isolatedTest = test.extend<{ ownServer: string }>({
  ownServer: async ({ browserName }, use) => {
    void browserName;
    const home = mkdtempSync(join(tmpdir(), "pawnpal-review-"));
    let server: Awaited<ReturnType<typeof startServer>> | undefined;
    try {
      server = await startServer(home, { env: { PAWNPAL_NO_COI: "1" } });
      await use(server.url);
    } finally {
      if (server) await stopServer(server.child, "SIGTERM");
      rmSync(home, { recursive: true, force: true });
    }
  },
  baseURL: async ({ ownServer }, use) => {
    await use(ownServer);
  },
});

// Keeps the screenshot from depending on when the images arrive: every image
// on the screen, the 32 pieces and Pip, is loaded and decoded first.
async function waitForImages(page: Page) {
  await expect(page.locator(".pp-board [data-piece] img")).toHaveCount(32);
  const images = page.locator("main img");
  await images.evaluateAll((elements) =>
    Promise.all(
      elements.map((element) => (element as HTMLImageElement).decode()),
    ),
  );
  expect(
    await images.evaluateAll((elements) =>
      elements.map((element) => {
        const image = element as HTMLImageElement;
        return image.complete && image.naturalWidth > 0;
      }),
    ),
    "every image is loaded",
  ).not.toContain(false);
  // The snapshot's pixel tolerance can hide a few missing pieces.
  const pieceRatios = await page
    .locator(".pp-board [data-piece] img")
    .evaluateAll((elements) =>
      elements.map((element) => {
        const square = element.closest(".pp-sq")!.getBoundingClientRect();
        const { width, height } = element.getBoundingClientRect();
        return Math.min(width / square.width, height / square.height);
      }),
    );
  for (const ratio of pieceRatios)
    expect(ratio, "every piece fills 92% of its square").toBeCloseTo(0.92, 2);
}

for (const viewport of [
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
]) {
  test(`lays out the board and coach at ${viewport.width}×${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await startAs(page);
    const board = page.locator(".pp-board");
    await expect(board).toHaveAttribute("data-engine-build", "lite-single");
    const boardBox = await board.boundingBox();
    const panelBox = await page.locator(".pp-game__side-column").boundingBox();
    if (viewport.width < viewport.height)
      expect(panelBox!.y).toBeGreaterThan(boardBox!.y + boardBox!.height);
    else expect(panelBox!.x).toBeGreaterThan(boardBox!.x + boardBox!.width);
    await waitForImages(page);
    // toHaveScreenshot's own capture leaves some SVG pieces unpainted in
    // WebKit, so compare a regular screenshot instead.
    const shot = await page.screenshot({
      animations: "disabled",
      caret: "hide",
      scale: "css",
    });
    expect(shot).toMatchSnapshot(`tablet-${viewport.width}.png`, {
      maxDiffPixelRatio: 0.025,
    });
  });
}

test("plays by touch tap and drag without scrolling the tablet board", async ({
  page,
}) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await startAs(page);
  const board = page.locator(".pp-board");
  await expect(board).toHaveCSS("touch-action", "none");
  await board.locator('[data-square="e2"]').tap();
  await board.locator('[data-square="e4"]').tap();
  await expect(page.getByTestId("move").first()).toContainText("e4");
  await expectReplyWithinFiveSeconds(page, 0);
  const source = board.locator('[data-square="g1"] [data-piece="wN"]');
  const target = board.locator('[data-square="f3"]');
  const from = await source.boundingBox();
  const to = await target.boundingBox();
  const scrollY = await page.evaluate(() => window.scrollY);
  await touchDrag(page, from!, to!);
  await expect(page.getByTestId("move").nth(2)).toContainText("Nf3");
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);
});

async function touchDrag(
  page: Page,
  from: { x: number; y: number; width: number; height: number },
  to: typeof from,
) {
  const start = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
  const end = { x: to.x + to.width / 2, y: to.y + to.height / 2 };
  await page.evaluate(
    async ({ start, end }) => {
      const target = document.elementFromPoint(start.x, start.y);
      if (!target) throw new Error("Could not find the touched piece");
      const emit = (type: string, clientX: number, clientY: number) => {
        target.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId: 1,
            isPrimary: true,
            pointerType: "touch",
            button: 0,
            buttons: type === "pointerup" ? 0 : 1,
            clientX,
            clientY,
          }),
        );
      };
      emit("pointerdown", start.x, start.y);
      for (let step = 1; step <= 6; step++) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        emit(
          "pointermove",
          start.x + ((end.x - start.x) * step) / 6,
          start.y + ((end.y - start.y) * step) / 6,
        );
      }
      await new Promise((resolve) => requestAnimationFrame(resolve));
      emit("pointerup", end.x, end.y);
      await new Promise((resolve) => requestAnimationFrame(resolve));
    },
    { start, end },
  );
}

async function seedPhoneGame(page: Page, review: boolean, ownServer?: string) {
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
  let state = waiting;
  if (review) {
    state = gameReducer(state, { type: "KEEP_MOVE" });
    const opponent = new Chess(state.fen).moves({ verbose: true })[0]!;
    state = gameReducer(state, {
      type: "OPPONENT_MOVE",
      uci: opponent.from + opponent.to + (opponent.promotion ?? ""),
      turnToken: state.turnToken,
    });
    const before = state.fen;
    const moves = new Chess(before).moves({ verbose: true });
    const best = moves[0]!;
    const chosen = moves[1]!;
    state = gameReducer(state, {
      type: "KID_MOVE",
      from: chosen.from,
      to: chosen.to,
      promotion: chosen.promotion,
    });
    const uci = chosen.from + chosen.to + (chosen.promotion ?? "");
    const second = gradeMove({
      ply: 3,
      fenBefore: before,
      kidColor: fixture.kidColor,
      move: { uci, san: chosen.san },
      linesBefore: [
        {
          uci: best.from + best.to + (best.promotion ?? ""),
          san: best.san,
          cp: 300,
          pv: [],
          depth: 15,
        },
      ],
      linesAfter: [{ uci: "a1a2", san: "a2", cp: 200, pv: [], depth: 15 }],
    });
    state = gameReducer(state, {
      type: "GRADE_READY",
      ply: 3,
      turnToken: state.turnToken,
      analysis: second,
    });
    state = gameReducer(state, { type: "RESIGN" });
  }
  const profile = ownServer
    ? await freshProfile(ownServer, "fox")
    : await ensureProfile(page, "fox");
  const created = await page.request.post("/api/games", {
    data: {
      profileId: profile.id,
      state: started,
      ...(profile.activeGameId
        ? { replaceActiveGameId: profile.activeGameId }
        : {}),
    },
  });
  expect(created.ok()).toBe(true);
  const game = await created.json();
  const saved = review
    ? await page.request.post(`/api/games/${game.id}/finish`, {
        data: { revision: game.revision, state },
      })
    : await page.request.put(`/api/games/${game.id}`, {
        data: { revision: game.revision, state },
      });
  expect(saved.ok()).toBe(true);
  await pickProfile(page, "Fox");
  if (review) {
    await page.getByRole("button", { name: "Game history" }).click();
    await page.getByRole("button", { name: "Review game" }).click();
  } else {
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      const samples: number[] = [window.scrollY];
      (window as unknown as { phoneSamples: number[] }).phoneSamples = samples;
      const boxes: string[] = [];
      (window as unknown as { phoneBoxes: string[] }).phoneBoxes = boxes;
      const sample = () => {
        samples.push(window.scrollY);
        const rect = document
          .querySelector('.pp-feedback[data-mode="nudge"]')
          ?.getBoundingClientRect();
        if (rect) boxes.push(`${rect.top},${rect.bottom}`);
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    await page
      .getByRole("button", { name: "Continue game" })
      .evaluate((button: HTMLButtonElement) => button.click());
  }
}

test("phone nudge and reduced-motion scroll in WebKit", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await seedPhoneGame(page, false);
  const panel = page.locator('.pp-feedback[data-mode="nudge"]');
  await expect(panel).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
  expect(
    (await panel.getByRole("button", { name: "Try again" }).boundingBox())!
      .height,
  ).toBeCloseTo(56, 0);
  await expect(page.locator(".pp-game__kid")).toBeHidden();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const values = (
          window as unknown as { phoneSamples: number[] }
        ).phoneSamples.slice(-30);
        const boxes = (
          window as unknown as { phoneBoxes: string[] }
        ).phoneBoxes.slice(-30);
        const rect = document
          .querySelector('.pp-feedback[data-mode="nudge"]')
          ?.getBoundingClientRect();
        return (
          values.length === 30 &&
          values.every((value) => value === values[0]) &&
          boxes.length === 30 &&
          boxes.every((value) => value === boxes[0]) &&
          !!rect &&
          rect.top >= -0.5 &&
          rect.bottom <= window.innerHeight + 0.5
        );
      }),
    )
    .toBe(true);
  const samples = await page.evaluate(
    () => (window as unknown as { phoneSamples: number[] }).phoneSamples,
  );
  const end = samples.at(-1)!;
  expect(end).toBeGreaterThan(0);
  for (const name of ["Try again", "Show me", "Keep my move"])
    await expect(panel.getByRole("button", { name })).toBeInViewport({
      ratio: 1,
    });
  let changing = 0;
  for (let i = 1; i < samples.length; i++) {
    changing = samples[i] !== samples[i - 1] ? changing + 1 : 0;
    expect(changing).toBeLessThanOrEqual(1);
  }
  await panel.getByRole("button", { name: "Show me" }).click();
  await expect(page.locator('.pp-feedback[data-mode="reveal"]')).toBeInViewport(
    { ratio: 1 },
  );
  await page.setViewportSize({ width: 667, height: 375 });
  await expect(page.locator('.pp-feedback[data-mode="reveal"]')).toBeVisible();
  const side = page.locator(".pp-game__side-column");
  const dimensions = await side.evaluate((element) => ({
    scroll: element.scrollWidth,
    client: element.clientWidth,
  }));
  expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client);
  await page.setViewportSize({ width: 360, height: 640 });
  await expect(page.locator(".pp-game__kid")).toBeHidden();
  await page.getByRole("button", { name: "OK", exact: true }).click();
  await expect(page.locator(".pp-game__kid")).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page.locator(".pp-board")).toBeInViewport();
});

async function holdVoices(page: Page, atLoad: boolean) {
  await page.addInitScript((atLoad) => {
    const voiceWindow = window as unknown as {
      __voiceListeners: Set<() => void>;
      __releaseVoices: () => void;
    };
    let voices: { lang: string; localService: boolean }[] = [];
    voiceWindow.__voiceListeners = new Set();
    voiceWindow.__releaseVoices = () => {
      voices = [{ lang: "en-US", localService: true }];
      for (const listener of voiceWindow.__voiceListeners) listener();
    };
    Object.defineProperty(window, "SpeechSynthesisUtterance", {
      value: class {
        constructor(readonly text: string) {}
      },
    });
    Object.defineProperty(window, "speechSynthesis", {
      value: {
        getVoices: () => voices,
        cancel() {},
        speak() {},
        addEventListener(type: string, listener: () => void) {
          if (type === "voiceschanged")
            voiceWindow.__voiceListeners.add(listener);
        },
        removeEventListener(type: string, listener: () => void) {
          if (type === "voiceschanged")
            voiceWindow.__voiceListeners.delete(listener);
        },
      },
    });
    if (atLoad) voiceWindow.__releaseVoices();
  }, atLoad);

  return async () => {
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (window as unknown as { __voiceListeners: Set<() => void> })
              .__voiceListeners.size,
        ),
      )
      .toBeGreaterThan(0);
    await page.evaluate(() =>
      (window as unknown as { __releaseVoices: () => void }).__releaseVoices(),
    );
    await expect(page.locator(".pp-bubble__voice")).toBeVisible();
  };
}

for (const arrival of ["at load", "in portrait", "in landscape"]) {
  isolatedTest(
    `phone review and landscape in WebKit (voices arrive ${arrival})`,
    async ({ page, ownServer }) => {
      const release = await holdVoices(page, arrival === "at load");
      await page.setViewportSize({ width: 360, height: 640 });
      await seedPhoneGame(page, true, ownServer);
      await expect(page.getByText("Moment 1 of 2")).toBeVisible();
      if (arrival === "in portrait") {
        await expect(page.locator(".pp-bubble__voice")).toHaveCount(0);
        await release();
      } else if (arrival === "at load") {
        await expect(page.locator(".pp-bubble__voice")).toBeVisible();
      }
      await expect(page.locator(".pp-review__legend")).toBeVisible();
      await page.getByRole("button", { name: "Next" }).scrollIntoViewIfNeeded();
      await expect(page.getByRole("button", { name: "Next" })).toBeInViewport({
        ratio: 1,
      });
      await page.getByRole("button", { name: "Next" }).click();
      await expect(page.getByText("Moment 2 of 2")).toBeVisible();
      await page.setViewportSize({ width: 844, height: 390 });
      const board = (await page.locator(".pp-board").boundingBox())!;
      expect(board.height).toBeCloseTo(376, 0);
      if (arrival === "in landscape") {
        await expect(page.locator(".pp-bubble__voice")).toHaveCount(0);
        await release();
      }
      await page
        .getByRole("button", { name: "Previous" })
        .scrollIntoViewIfNeeded();
      await expect(
        page.getByRole("button", { name: "Previous" }),
      ).toBeInViewport({
        ratio: 1,
      });
      await expect(page.getByRole("button", { name: "Next" })).toBeInViewport({
        ratio: 1,
      });
      await page.setViewportSize({ width: 667, height: 375 });
      await page.getByRole("button", { name: "Next" }).scrollIntoViewIfNeeded();
      await expect(page.getByRole("button", { name: "Next" })).toBeInViewport({
        ratio: 1,
      });
    },
  );
}

test("WebKit keeps the kid's touch scroll after the nudge", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.clock.install();
  await page.clock.pauseAt(new Date());
  await seedPhoneGame(page, false);
  const card = page.locator('.pp-feedback[data-mode="nudge"]');
  await expect(card).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
  // Synthetic touch verifies wiring; real devices remain unverified.
  await card.evaluate((el) => {
    el.dispatchEvent(new TouchEvent("touchmove", { bubbles: true }));
    window.scrollTo(0, 0);
  });
  await page.clock.runFor(3000);
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

test("phone result remains usable after rotation in WebKit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await seedPhoneGame(page, false);
  await page.getByRole("button", { name: "Keep my move" }).click();
  await page.getByRole("button", { name: "Give up" }).click();
  await page.getByRole("button", { name: "Yes, give up" }).click();
  for (const viewport of [
    { width: 360, height: 640 },
    { width: 667, height: 375 },
  ]) {
    await page.setViewportSize(viewport);
    const main = (await page
      .getByRole("button", { name: "Let's look at your game with Pip" })
      .boundingBox())!;
    const stats = (await page.locator(".pp-result .pp-stats").boundingBox())!;
    const again = (await page
      .getByRole("button", { name: "Play again" })
      .boundingBox())!;
    expect(main.height).toBeCloseTo(56, 0);
    expect(Math.abs(main.width - stats.width)).toBeLessThanOrEqual(1.5);
    expect(again.height).toBeCloseTo(48, 0);
    await expectNoSidewaysScroll(page);
  }
});
