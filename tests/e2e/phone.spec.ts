import { holdVoices, expectStableReviewVoice } from "./voice-support.js";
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
  pickProfile,
  mateInOneFen,
  seedGame,
} from "./helpers.js";
import { loadDetectorFixture } from "./replay.js";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { openMissedFork, playMove, startAs } from "./helpers.js";

test.describe.configure({ mode: "serial" });

const isolatedTest = test.extend<{ ownServer: string }>({
  ownServer: async ({ browserName }, use) => {
    void browserName;
    const home = mkdtempSync(join(tmpdir(), "pawnpal-review-"));
    let server: Awaited<ReturnType<typeof startServer>> | undefined;
    try {
      server = await startServer(home);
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

// Some CI browsers (the macOS and Windows runners) appear not to animate
// programmatic smooth scrolls; this is a hypothesis from the failure signature.
// The flag asks the browser to animate. The slide assertion is unchanged and runs
// everywhere; if a runner still cannot animate, it will fail as an open item for the owner.
test.use({
  launchOptions: {
    args: ["--disable-speech-api", "--enable-smooth-scrolling"],
  },
});

async function settledScroll(page: Page) {
  let previous = -1;
  await expect
    .poll(
      async () => {
        const current = await page.evaluate(() => window.scrollY);
        const stable = current === previous;
        previous = current;
        return stable;
      },
      { intervals: [100] },
    )
    .toBe(true);
  return previous;
}

for (const viewport of [
  { width: 667, height: 375 },
  { width: 360, height: 640 },
]) {
  isolatedTest(
    `kid's scroll on the result screen survives praise expiry at ${viewport.width}x${viewport.height}`,
    async ({ page, ownServer }) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ reducedMotion: "reduce" });
      const start = new Date("2030-01-01T00:00:00Z");
      await page.clock.install({ time: start });
      await page.clock.pauseAt(new Date(start.getTime() + 60_000));
      const profile = await freshProfile(ownServer, "rabbit");
      await seedGame(page, profile.id, {
        fen: mateInOneFen,
        ...(profile.activeGameId
          ? { replaceActiveGameId: profile.activeGameId }
          : {}),
      });
      await pickProfile(page, "Rabbit");
      await page.getByRole("button", { name: "Continue game" }).click();
      await playMove(page, "a1a8");
      await expect(
        page.getByRole("heading", { name: "You win by checkmate!" }),
      ).toBeVisible();
      const live = page.locator(".pp-game__live");
      const result = /^\s*You win by checkmate!\s*$/;
      // The clock is paused from the start and advances in 100 ms steps, so
      // praise (2.5 s) has almost its whole lifetime left without a wall-clock gap.
      await expect
        .poll(
          async () => {
            await page.clock.runFor(100);
            return result.test((await live.textContent()) ?? "");
          },
          { intervals: [100], timeout: 10000 },
        )
        .toBe(false);
      const home = page.getByRole("button", { name: "Home" });
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      await expect(home).not.toBeInViewport({ ratio: 1 });
      await page.mouse.move(viewport.width / 2, viewport.height / 2);
      await page.mouse.wheel(0, 1000);
      await expect
        .poll(() => page.evaluate(() => window.scrollY))
        .toBeGreaterThan(0);
      const position = await settledScroll(page);
      await expect(home).toBeInViewport({ ratio: 1 });
      await expect(live).not.toHaveText(result);
      await page.clock.runFor(3000);
      await expect(live).toHaveText(result);
      await page.clock.runFor(1000);
      expect(await settledScroll(page)).toBe(position);
      await expect(home).toBeInViewport({ ratio: 1 });
    },
  );
}

for (const [input, motion] of [
  ["wheel", "reduce"],
  ["wheel", "no-preference"],
  ["keyboard", "reduce"],
  ["touch", "reduce"],
] as const) {
  test(`kid's ${input} scroll after the nudge is kept ${motion}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await page.emulateMedia({ reducedMotion: motion });
    await page.clock.install();
    await page.clock.pauseAt(new Date());
    const { miss } = await openMissedFork(page);
    await playMove(page, miss);
    const card = page.locator('.pp-feedback[data-mode="nudge"]');
    await expect(card).toBeInViewport({ ratio: 1 });
    expect(await settledScroll(page)).toBeGreaterThan(0);
    expect(
      await card.evaluate(
        (el) => el.getBoundingClientRect().bottom <= innerHeight,
      ),
    ).toBe(true);
    if (input === "wheel") {
      await page.mouse.move(180, 320);
      await page.mouse.wheel(0, -1000);
    } else if (input === "keyboard") await page.keyboard.press("Home");
    else {
      // Synthetic touch verifies listener wiring; real devices remain unverified.
      await card.evaluate((el) => {
        el.dispatchEvent(new TouchEvent("touchmove", { bubbles: true }));
        window.scrollTo(0, 0);
      });
    }
    await expect.poll(() => settledScroll(page)).toBe(0);
    await page.clock.runFor(3000);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    expect(
      await card.evaluate(
        (el) => el.getBoundingClientRect().bottom > innerHeight,
      ),
    ).toBe(true);
    if (input === "wheel" && motion === "reduce") {
      await card.getByRole("button", { name: "Try again" }).click();
      await expect(page.locator(".pp-quiet__text")).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollHeight - innerHeight,
        ),
      ).toBeGreaterThanOrEqual(40);
      await page.mouse.wheel(0, 1000);
      // Chrome starts a wheel scroll a frame or more later; on a slow runner
      // two early samples can both read 0. Wait for the move, then settle.
      await expect
        .poll(() => page.evaluate(() => window.scrollY))
        .toBeGreaterThan(0);
      const position = await settledScroll(page);
      expect(position).toBeGreaterThan(0);
      await page.clock.runFor(1000);
      expect(await page.evaluate(() => window.scrollY)).toBe(position);
    }
  });
}

test("a pending return to the top leaves a page that stopped being a phone alone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.install();
  await page.clock.pauseAt(new Date());
  const { miss } = await openMissedFork(page);
  await playMove(page, miss);
  const card = page.locator('.pp-feedback[data-mode="nudge"]');
  await expect(card).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
  await card.getByRole("button", { name: "Try again" }).click();
  await page.setViewportSize({ width: 768, height: 600 });
  const position = await page.evaluate(() => scrollY);
  expect(position).toBeGreaterThan(0);
  await page.clock.runFor(1000);
  expect(await page.evaluate(() => scrollY)).toBe(position);
});

async function waitForStableBox(locator: Locator) {
  await locator.evaluate(
    (element) =>
      new Promise<void>((resolve) => {
        let previous = "";
        let stable = 0;
        const sample = () => {
          const rect = element.getBoundingClientRect();
          const current = `${rect.x},${rect.y},${rect.width},${rect.height}`;
          stable = current === previous ? stable + 1 : 0;
          previous = current;
          if (stable >= 30) resolve();
          else requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      }),
  );
}

test("quiet strip follows the turn while the computer thinks", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install();
  await page.clock.pauseAt(new Date());
  await startAs(page, "Black");
  const strip = page.locator(".pp-quiet__text");
  const coach = page.locator(".pp-game__coach");
  const hint = page.getByRole("button", { name: "Hint", exact: true });
  await expect(strip).toHaveText("Computer is thinking");
  await expect(strip).not.toContainText("Your move");
  await expect(strip).not.toContainText("Tap Hint");
  await expect(hint).toBeDisabled();
  const thinkingHeight = (await coach.boundingBox())!.height;
  await expect
    .poll(async () => {
      await page.clock.runFor(1000);
      return await hint.isEnabled();
    })
    .toBe(true);
  await expect(strip).toHaveText("Your move. Tap Hint if you want help.");
  expect(
    Math.abs((await coach.boundingBox())!.height - thinkingHeight),
  ).toBeLessThanOrEqual(1);
});

test("phone game keeps coaching actions usable", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { miss } = await openMissedFork(page);
  await expect(page.locator(".pp-quiet__text")).toBeVisible();
  await expect(page.locator(".pp-board")).toHaveJSProperty("clientWidth", 374);
  await playMove(page, miss);
  const panel = page.locator('.pp-feedback[data-mode="nudge"]');
  await expect(panel).toBeVisible();
  await expect(page.locator(".pp-game__kid")).toBeHidden();
  await expect(panel.getByTestId("coach-text")).toHaveCSS("font-size", "24px");
  const retry = panel.getByRole("button", { name: "Try again" });
  await expect(retry).toHaveCSS("min-height", "56px");
  await panel.getByRole("button", { name: "Show me" }).click();
  await expect(page.locator(".pp-game__kid")).toBeHidden();
});

test("phone sizing, opponent, actions and hints", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { miss } = await openMissedFork(page);
  const top = page.locator(".pp-game__topbar");
  const opponent = top.locator(".pp-game__opponent--top");
  await expect(page.locator(".pp-quiet__text")).toHaveText(
    "Your move. Tap Hint if you want help.",
  );
  await expect(
    page.getByRole("button", { name: "Hint", exact: true }),
  ).toBeEnabled();
  await waitForStableBox(page.locator(".pp-game__coach"));
  await waitForStableBox(top);
  await expect(opponent).toContainText("Computer");
  const topBox = (await top.boundingBox())!;
  const opponentBox = (await opponent.boundingBox())!;
  expect(
    Math.abs(
      topBox.x + topBox.width / 2 - opponentBox.x - opponentBox.width / 2,
    ),
  ).toBeLessThanOrEqual(2);
  await expect(page.locator(".pp-game__opponent--board")).toBeHidden();
  expect(
    (await page.locator(".pp-game__title").boundingBox())!.width,
  ).toBeLessThanOrEqual(1);
  expect(
    await page
      .getByText("Computer", { exact: true })
      .filter({ visible: true })
      .count(),
  ).toBe(1);
  expect(
    (await page.locator(".pp-iconbtn").first().boundingBox())!.height,
  ).toBeCloseTo(48, 0);
  expect(
    (await page
      .getByRole("button", { name: "Hint", exact: true })
      .boundingBox())!.height,
  ).toBeCloseTo(48, 0);
  expect(
    (await page.locator(".pp-game__coach").boundingBox())!.height,
  ).toBeLessThanOrEqual(80);
  const tree = await page.locator("main").ariaSnapshot();
  expect(tree.match(/\bComputer\b/g)).toHaveLength(1);
  await page.getByRole("button", { name: "Hint", exact: true }).click();
  await expect(page.locator(".pp-game__kid")).toBeVisible();
  await expect(page.getByRole("button", { name: "More help" })).toBeEnabled();
  await playMove(page, miss);
  const panel = page.locator('.pp-feedback[data-mode="nudge"]');
  await expect(panel).toBeVisible();
  const retry = panel.getByRole("button", { name: "Try again" });
  const show = panel.getByRole("button", { name: "Show me" });
  const keep = panel.getByRole("button", { name: "Keep my move" });
  await expect(panel).toBeInViewport({ ratio: 1 });
  await waitForStableBox(panel);
  const [r, s, k, a, pip] = await Promise.all([
    retry.boundingBox(),
    show.boundingBox(),
    keep.boundingBox(),
    panel.locator(".pp-feedback__actions").boundingBox(),
    panel.locator(".pp-feedback__pip").boundingBox(),
  ]);
  expect(r!.height).toBeCloseTo(56, 0);
  expect(s!.height).toBeCloseTo(48, 0);
  expect(k!.height).toBeCloseTo(48, 0);
  expect(r!.width).toBeCloseTo(a!.width, 0);
  expect(s!.width).toBeCloseTo(a!.width, 0);
  expect(k!.width).toBeCloseTo(a!.width, 0);
  expect(k!.y).toBeGreaterThan(s!.y);
  expect(s!.y).toBeGreaterThan(r!.y);
  expect(pip!.width).toBeCloseTo(64, 0);
  expect(pip!.height).toBeCloseTo(75, 0);
  await expect(retry).toHaveCSS("font-size", "20px");
  for (const element of [panel.getByTestId("coach-text"), retry, show, keep])
    await expect(element).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await show.click();
  await expect(page.locator(".pp-game__kid")).toBeHidden();
  await page.getByRole("button", { name: "OK", exact: true }).click();
  await expect(page.locator(".pp-game__kid")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Hint", exact: true }),
  ).toBeEnabled();
});

for (const reduced of [true, false]) {
  test(`hint to nudge stays visible ${reduced ? "without" : "with"} motion`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await page.emulateMedia({
      reducedMotion: reduced ? "reduce" : "no-preference",
    });
    const { miss } = await openMissedFork(page);
    await page.getByRole("button", { name: "Hint", exact: true }).click();
    await expect(page.locator('.pp-feedback[data-mode="hint1"]')).toBeVisible();
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          const started = performance.now();
          let previous = window.scrollY;
          let stable = 0;
          const sample = () => {
            const current = window.scrollY;
            stable = current === previous ? stable + 1 : 0;
            previous = current;
            if (stable >= 30 && performance.now() - started >= 1500) resolve();
            else requestAnimationFrame(sample);
          };
          requestAnimationFrame(sample);
        }),
    );
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    await playMove(page, miss);
    const panel = page.locator('.pp-feedback[data-mode="nudge"]');
    await expect(panel).toBeVisible();
    await panel.evaluate(
      (element) =>
        new Promise<void>((resolve) => {
          const started = performance.now();
          let previous = "";
          let stable = 0;
          const sample = () => {
            const rect = element.getBoundingClientRect();
            const current = `${window.scrollY},${rect.top},${rect.bottom}`;
            stable = current === previous ? stable + 1 : 0;
            previous = current;
            if (stable >= 30 && performance.now() - started >= 1000) resolve();
            else requestAnimationFrame(sample);
          };
          requestAnimationFrame(sample);
        }),
    );
    const bounds = await panel.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return {
        top: rect.top,
        bottom: rect.bottom,
        height: window.innerHeight,
      };
    });
    expect(bounds.top).toBeGreaterThanOrEqual(-0.5);
    expect(bounds.bottom).toBeLessThanOrEqual(bounds.height + 0.5);
    for (const name of ["Try again", "Show me", "Keep my move"])
      await expect(panel.getByRole("button", { name })).toBeInViewport({
        ratio: 1,
      });
  });

  test(`short phone scrolls to Pip ${reduced ? "without" : "with"} motion`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await page.emulateMedia({
      reducedMotion: reduced ? "reduce" : "no-preference",
    });
    await page.addInitScript(() => {
      const records: { api: string; behavior: string }[] = [];
      (window as unknown as { scrollRequests: typeof records }).scrollRequests =
        records;
      const intoView = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = function (
        arg?: boolean | ScrollIntoViewOptions,
      ) {
        records.push({
          api: "scrollIntoView",
          behavior:
            typeof arg === "object" ? (arg.behavior ?? "default") : "default",
        });
        intoView.call(this, arg);
      };
      for (const api of ["scrollTo", "scroll"] as const) {
        const original = window[api];
        window[api] = function (
          ...args: [first?: ScrollToOptions] | [first: number, second: number]
        ) {
          const first = args[0];
          records.push({
            api,
            behavior:
              typeof first === "object"
                ? (first.behavior ?? "default")
                : "default",
          });
          Reflect.apply(original, this, args);
        };
      }
    });
    const { miss } = await openMissedFork(page);
    expect((await page.locator(".pp-board").boundingBox())!.width).toBeCloseTo(
      344,
      0,
    );
    const top = await page.locator(".pp-game__topbar").boundingBox();
    expect(top!.width).toBeLessThanOrEqual(344);
    await page.evaluate(() => {
      const samples: number[] = [window.scrollY];
      (window as unknown as { phoneSamples: number[] }).phoneSamples = samples;
      const sample = () => {
        samples.push(window.scrollY);
        const rect = document
          .querySelector('.pp-feedback[data-mode="nudge"]')
          ?.getBoundingClientRect();
        const boxes = (window as unknown as { phoneBoxes: string[] })
          .phoneBoxes;
        if (rect) boxes.push(`${rect.top},${rect.bottom}`);
        requestAnimationFrame(sample);
      };
      (window as unknown as { phoneBoxes: string[] }).phoneBoxes = [];
      requestAnimationFrame(sample);
    });
    const mark = await page.evaluate(
      () =>
        (window as unknown as { scrollRequests: unknown[] }).scrollRequests
          .length,
    );
    await playMove(page, miss);
    await expect
      .poll(() =>
        page.evaluate(
          (index) =>
            (
              window as unknown as {
                scrollRequests: { api: string; behavior: string }[];
              }
            ).scrollRequests
              .slice(index)
              .find((request) => request.api === "scrollIntoView"),
          mark,
        ),
      )
      .toEqual({
        api: "scrollIntoView",
        behavior: reduced ? "auto" : "smooth",
      });
    const panel = page.locator('.pp-feedback[data-mode="nudge"]');
    await expect(panel).toBeInViewport({ ratio: 1 });
    for (const name of ["Try again", "Show me", "Keep my move"])
      await expect(panel.getByRole("button", { name })).toBeInViewport({
        ratio: 1,
      });
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    // Wait until the card is fully visible and the scroll position has settled.
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const samples = (window as unknown as { phoneSamples: number[] })
            .phoneSamples;
          const tail = samples.slice(-30);
          const boxes = (
            window as unknown as { phoneBoxes: string[] }
          ).phoneBoxes.slice(-30);
          const rect = document
            .querySelector('.pp-feedback[data-mode="nudge"]')
            ?.getBoundingClientRect();
          return (
            tail.length === 30 &&
            tail.every((value) => value === tail[0]) &&
            boxes.length === 30 &&
            boxes.every((value) => value === boxes[0]) &&
            !!rect &&
            rect.top >= -0.5 &&
            rect.bottom <= window.innerHeight + 0.5
          );
        }),
      )
      .toBe(true);
    const bounds = await panel.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return {
        top: rect.top,
        bottom: rect.bottom,
        height: window.innerHeight,
      };
    });
    expect(bounds.top).toBeGreaterThanOrEqual(-0.5);
    expect(bounds.bottom).toBeLessThanOrEqual(bounds.height + 0.5);
    for (const name of ["Try again", "Show me", "Keep my move"])
      await expect(panel.getByRole("button", { name })).toBeInViewport({
        ratio: 1,
      });
    const samples = await page.evaluate(
      () => (window as unknown as { phoneSamples: number[] }).phoneSamples,
    );
    const start = samples[0]!;
    const end = samples.at(-1)!;
    expect(end).toBeGreaterThan(start);
    const runs: number[][] = [];
    let run: number[] = [];
    for (let i = 1; i < samples.length; i++) {
      if (samples[i] !== samples[i - 1]) run.push(samples[i]!);
      else if (run.length) {
        runs.push(run);
        run = [];
      }
    }
    if (run.length) runs.push(run);
    if (reduced) expect(runs.every((values) => values.length === 1)).toBe(true);
    else
      expect(
        runs.some((values) => values.length >= 2 && new Set(values).size >= 2),
      ).toBe(true);
    await panel.getByRole("button", { name: "Try again" }).click();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    await expect(page.locator(".pp-board")).toBeInViewport();
  });
}

test("short phone follows a late increase in coach card height", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { miss } = await openMissedFork(page);
  await playMove(page, miss);
  const panel = page.locator('.pp-feedback[data-mode="nudge"]');
  await expect(panel).toBeInViewport({ ratio: 1 });
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  const before = await page.evaluate(() => window.scrollY);
  await panel.evaluate((element) => {
    const extra = document.createElement("div");
    extra.style.height = "40px";
    element.querySelector(".pp-feedback__body")!.append(extra);
  });
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeGreaterThan(before);
  await expect
    .poll(() =>
      panel.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return rect.top >= -0.5 && rect.bottom <= window.innerHeight + 0.5;
      }),
    )
    .toBe(true);
  for (const name of ["Try again", "Show me", "Keep my move"])
    await expect(panel.getByRole("button", { name })).toBeInViewport({
      ratio: 1,
    });
});

test("short phone follows a late increase in coach card height after the correction", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.install();
  await page.clock.pauseAt(new Date());
  const { miss } = await openMissedFork(page);
  await playMove(page, miss);
  const panel = page.locator('.pp-feedback[data-mode="nudge"]');
  await expect(panel).toBeInViewport({ ratio: 1 });
  const before = await settledScroll(page);
  await page.clock.runFor(800);
  await panel.evaluate((element) => {
    const extra = document.createElement("div");
    extra.style.height = "40px";
    element.querySelector(".pp-feedback__body")!.append(extra);
  });
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeGreaterThan(before);
  await expect
    .poll(() =>
      panel.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return rect.top >= -0.5 && rect.bottom <= window.innerHeight + 0.5;
      }),
    )
    .toBe(true);
  for (const name of ["Try again", "Show me", "Keep my move"])
    await expect(panel.getByRole("button", { name })).toBeInViewport({
      ratio: 1,
    });
});

test("observer cutoff expires outside phone geometry", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.install();
  await page.clock.pauseAt(new Date());
  const { miss } = await openMissedFork(page);
  await playMove(page, miss);
  const panel = page.locator('.pp-feedback[data-mode="nudge"]');
  await expect(panel).toBeInViewport({ ratio: 1 });
  await settledScroll(page);
  await page.setViewportSize({ width: 768, height: 600 });
  await page.clock.runFor(2500);
  await page.setViewportSize({ width: 360, height: 640 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await panel.evaluate((element) => {
    const extra = document.createElement("div");
    extra.style.height = "40px";
    element.querySelector(".pp-feedback__body")!.append(extra);
  });
  const started = Date.now();
  let moved = false;
  await expect
    .poll(
      async () => {
        moved ||= (await page.evaluate(() => window.scrollY)) !== 0;
        return moved || Date.now() - started >= 500;
      },
      { intervals: [50], timeout: 2000 },
    )
    .toBe(true);
  expect(moved).toBe(false);
});

test("rotating keeps the coached move and places the board on the left", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { miss } = await openMissedFork(page);
  await playMove(page, miss);
  const panel = page.locator('.pp-feedback[data-mode="nudge"]');
  await expect(panel).toBeVisible();
  const text = await panel.getByTestId("coach-text").textContent();
  const moves = await page.getByTestId("move").count();
  await page.setViewportSize({ width: 844, height: 390 });
  const board = (await page.locator(".pp-board").boundingBox())!;
  expect(board.x).toBeCloseTo(8, 0);
  expect(board.height).toBeCloseTo(376, 0);
  expect(
    (await page.locator(".pp-game__topbar").boundingBox())!.x,
  ).toBeGreaterThanOrEqual(board.x + board.width);
  expect((await panel.boundingBox())!.x).toBeGreaterThanOrEqual(
    board.x + board.width,
  );
  await expect(panel.getByTestId("coach-text")).toHaveText(text!);
  await expect(panel.getByTestId("coach-text")).toHaveCSS("font-size", "24px");
  expect(await page.getByTestId("move").count()).toBe(moves);
  await expect
    .poll(async () => {
      const card = (await panel.boundingBox())!;
      const list = (await page.locator(".pp-moves").boundingBox())!;
      return list.y - (card.y + card.height);
    })
    .toBeGreaterThanOrEqual(0);
  for (const name of ["Try again", "Show me", "Keep my move"])
    await expect(panel.getByRole("button", { name })).toBeInViewport({
      ratio: 1,
    });
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await panel.getByRole("button", { name: "Show me" }).click();
  await expect(page.locator('.pp-feedback[data-mode="reveal"]')).toBeVisible();
  await expect(
    page.getByRole("button", { name: "OK", exact: true }),
  ).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.pp-feedback[data-mode="reveal"]')).toBeVisible();
});

test("desktop retains its sizes and quiet region", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { miss } = await openMissedFork(page);
  await expect(page.locator(".pp-quiet__text")).toBeVisible();
  expect(
    (await page.locator(".pp-game__coach").boundingBox())!.height,
  ).toBeCloseTo(240, 0);
  await playMove(page, miss);
  const panel = page.locator('.pp-feedback[data-mode="nudge"]');
  await expect(panel).toBeVisible();
  expect(
    (await panel.getByRole("button", { name: "Try again" }).boundingBox())!
      .height,
  ).toBeCloseTo(72, 0);
  expect(
    (await panel.getByRole("button", { name: "Keep my move" }).boundingBox())!
      .height,
  ).toBeCloseTo(72, 0);
  expect(
    (await panel.getByRole("button", { name: "Show me" }).boundingBox())!
      .height,
  ).toBeCloseTo(72, 0);
  await expect(panel.getByRole("button", { name: "Try again" })).toHaveCSS(
    "font-size",
    "22px",
  );
});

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
    ? await freshProfile(ownServer, "rabbit")
    : await ensureProfile(page, "rabbit");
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
  await pickProfile(page, "Rabbit");
  if (review) {
    await page.getByRole("button", { name: "Game history" }).click();
    await page.getByRole("button", { name: "Review game" }).click();
  } else await page.getByRole("button", { name: "Continue game" }).click();
}

isolatedTest("phone review shows two moments", async ({ page, ownServer }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedPhoneGame(page, true, ownServer);
  expect((await page.locator(".pp-board").boundingBox())!.width).toBeCloseTo(
    374,
    0,
  );
  await expect(page.locator(".pp-review__legend")).toBeVisible();
  await expect(page.locator(".pp-bubble__text")).toHaveCSS("font-size", "24px");
  const previous = page.getByRole("button", { name: "Previous" });
  const next = page.getByRole("button", { name: "Next" });
  const a = (await previous.boundingBox())!;
  const b = (await next.boundingBox())!;
  expect(a.height).toBeCloseTo(56, 0);
  expect(b.height).toBeCloseTo(56, 0);
  expect(a.y).toBeCloseTo(b.y, 0);
  await expect(previous).toBeInViewport({ ratio: 1 });
  await expect(next).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await expect(page.getByText("Moment 1 of 2")).toBeVisible();
  await next.click();
  await expect(page.getByText("Moment 2 of 2")).toBeVisible();
});

test("quiet landscape keeps the kid and opponent beside the board", async ({
  page,
}) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await openMissedFork(page);
  const board = (await page.locator(".pp-board").boundingBox())!;
  const kid = page.locator(".pp-game__kid");
  await expect(kid).toBeVisible();
  expect((await kid.boundingBox())!.x).toBeGreaterThanOrEqual(
    board.x + board.width,
  );
  await expect(page.locator(".pp-game__opponent--top")).toContainText(
    "Computer",
  );
  await expect(page.locator(".pp-game__opponent--board")).toBeHidden();
});

test("starting pieces fill their phone squares", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await startAs(page);
  const images = page.locator(".pp-board [data-piece] img");
  await expect(images).toHaveCount(32);
  const ratios = await images.evaluateAll((elements) =>
    elements.map(
      (image) =>
        image.getBoundingClientRect().width /
        image.closest(".pp-sq")!.getBoundingClientRect().width,
    ),
  );
  for (const ratio of ratios) expect(ratio).toBeCloseTo(0.92, 2);
});

test("landscape hint tiers keep the kid row available", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await openMissedFork(page);
  for (let tier = 1; tier <= 3; tier++) {
    await page
      .getByRole("button", {
        name: tier === 1 ? "Hint" : "More help",
        exact: true,
      })
      .click();
    await expect(
      page.locator(`.pp-feedback[data-mode="hint${tier}"]`),
    ).toBeVisible();
    await expect(page.locator(".pp-game__kid")).toBeInViewport({ ratio: 1 });
  }
});

for (const viewport of [
  { width: 360, height: 640 },
  { width: 390, height: 844 },
  { width: 844, height: 390 },
  { width: 667, height: 375 },
]) {
  test(`phone top targets fit at ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await openMissedFork(page);
    for (const locator of [
      page.getByRole("button", { name: "Home", exact: true }),
      page.locator(".pp-game__actions .pp-iconbtn"),
      page.getByRole("button", { name: "Give up", exact: true }),
    ]) {
      const box = (await locator.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(48);
      expect(box.height).toBeGreaterThanOrEqual(48);
    }
  });
}

function separated(
  a: { x: number; y: number; width: number; height: number },
  b: typeof a,
) {
  return (
    a.x + a.width <= b.x + 0.5 ||
    b.x + b.width <= a.x + 0.5 ||
    a.y + a.height <= b.y + 0.5 ||
    b.y + b.height <= a.y + 0.5
  );
}

test("compact landscape keeps each game control inside its column", async ({
  page,
}) => {
  await page.setViewportSize({ width: 667, height: 375 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { miss } = await openMissedFork(page);
  async function check() {
    const side = page.locator(".pp-game__side-column");
    const bounds = (await side.boundingBox())!;
    const dimensions = await side.evaluate((element) => ({
      scroll: element.scrollWidth,
      client: element.clientWidth,
    }));
    expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client);
    const top = page.locator(".pp-game__topbar");
    const controls = [
      top.locator(".pp-game__home"),
      top.locator(".pp-game__opponent--top"),
      top.locator(".pp-iconbtn"),
      top.getByRole("button", { name: "Give up" }),
    ];
    const cardButtons = page.locator(".pp-feedback button");
    const topBoxes = await Promise.all(
      controls.map((item) => item.boundingBox()),
    );
    const buttons = await Promise.all(
      (await cardButtons.all()).map((item) => item.boundingBox()),
    );
    for (const box of [...topBoxes, ...buttons]) {
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(bounds.x - 0.5);
      expect(box!.x + box!.width).toBeLessThanOrEqual(
        bounds.x + bounds.width + 0.5,
      );
    }
    for (const group of [topBoxes, buttons])
      for (let i = 0; i < group.length; i++)
        for (let j = i + 1; j < group.length; j++)
          expect(separated(group[i]!, group[j]!)).toBe(true);
  }
  await check();
  await page.getByRole("button", { name: "Hint", exact: true }).click();
  await expect(page.locator('.pp-feedback[data-mode="hint1"]')).toBeVisible();
  await check();
  await playMove(page, miss);
  await expect(page.locator('.pp-feedback[data-mode="nudge"]')).toBeVisible();
  await check();
  await page.getByRole("button", { name: "Show me" }).click();
  await expect(page.locator('.pp-feedback[data-mode="reveal"]')).toBeVisible();
  await check();
});

for (const viewport of [
  { width: 844, height: 390 },
  { width: 667, height: 375 },
]) {
  isolatedTest(
    `landscape review separates content at ${viewport.width}x${viewport.height}`,
    async ({ page, ownServer }) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await seedPhoneGame(page, true, ownServer);
      const header = page.locator(".pp-game__topbar");
      const summary = page.locator(".pp-review__summary");
      const line = page.locator(".pp-bubble__text");
      const previous = page.getByRole("button", { name: "Previous" });
      const next = page.getByRole("button", { name: "Next" });
      const boxes = await Promise.all(
        [header, summary, line, previous, next].map((locator) =>
          locator.boundingBox(),
        ),
      );
      for (let i = 0; i < boxes.length; i++)
        for (let j = i + 1; j < boxes.length; j++)
          expect(separated(boxes[i]!, boxes[j]!)).toBe(true);
      await previous.scrollIntoViewIfNeeded();
      await expect(previous).toBeInViewport({ ratio: 1 });
      await expect(next).toBeInViewport({ ratio: 1 });
      expect((await previous.boundingBox())!.height).toBeCloseTo(56, 0);
      await page.locator(".pp-review__legend").scrollIntoViewIfNeeded();
      await expect(page.locator(".pp-review__legend")).toBeInViewport({
        ratio: 1,
      });
    },
  );
}

test("non-phone coach transitions preserve page scroll", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 600 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.install();
  await page.clock.pauseAt(new Date());
  const { miss } = await openMissedFork(page);
  const quietMaxScroll = await page.evaluate(() => {
    document.documentElement.style.overflowAnchor = "none";
    return document.documentElement.scrollHeight - window.innerHeight;
  });
  const target = 100;
  expect(quietMaxScroll).toBeGreaterThanOrEqual(target + 20);
  await playMove(page, miss);
  await expect(page.locator('.pp-feedback[data-mode="nudge"]')).toBeVisible();
  const before = await page.evaluate((position) => {
    window.scrollTo(0, position);
    return window.scrollY;
  }, target);
  expect(before).toBeCloseTo(target, 0);
  await page
    .getByRole("button", { name: "Show me" })
    .evaluate((button: HTMLButtonElement) => button.click());
  await expect(page.locator('.pp-feedback[data-mode="reveal"]')).toBeAttached();
  await page.clock.runFor(40);
  expect(await page.evaluate(() => window.scrollY)).toBeCloseTo(before, 0);
  await page
    .getByRole("button", { name: "OK", exact: true })
    .evaluate((button: HTMLButtonElement) => button.click());
  await expect(page.locator('.pp-feedback[data-mode="reveal"]')).toHaveCount(0);
  await page.clock.runFor(40);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollHeight - window.innerHeight,
    ),
  ).toBeGreaterThanOrEqual(before + 20);
  await page.clock.runFor(1000);
  expect(await page.evaluate(() => window.scrollY)).toBeCloseTo(before, 0);
});

for (const viewport of [
  { width: 390, height: 844 },
  { width: 360, height: 640 },
  { width: 844, height: 390 },
  { width: 667, height: 375 },
  { width: 600, height: 900 },
  { width: 599, height: 900 },
]) {
  test(`game toolbar keeps one row and stays clear of the coach at ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await startAs(page);
    const home = page.getByRole("button", { name: "Home" });
    const mute = page.getByRole("button", { name: "Mute sounds" });
    const giveUp = page.getByRole("button", { name: "Give up" });
    const coach = page.locator(".pp-game__coach.pp-quiet");
    for (const el of [home, mute, giveUp, coach])
      await el.evaluate((n) =>
        Promise.all(n.getAnimations({ subtree: true }).map((a) => a.finished)),
      );
    const boxes = await Promise.all(
      [home, mute, giveUp, coach].map((el) => el.boundingBox()),
    );
    const [h, m, g, c] = boxes.map((b) => b!);
    expect(Math.abs(h!.y - m!.y)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(h!.y - g!.y)).toBeLessThanOrEqual(1.5);
    for (const b of [h!, m!, g!])
      expect(b.y + b.height).toBeLessThanOrEqual(c!.y);
    if (viewport.width === 600)
      expect(Math.abs(h!.y - 12)).toBeLessThanOrEqual(1.5);
    else {
      expect(h!.y).toBeGreaterThanOrEqual(8);
      expect(h!.y).toBeLessThanOrEqual(14);
    }
    if (viewport.width > viewport.height)
      expect(
        await giveUp.evaluate((n) => {
          const r = n.getBoundingClientRect();
          const hit = document.elementFromPoint(
            r.x + r.width / 2,
            r.y + r.height / 2,
          );
          return hit === n || n.contains(hit);
        }),
      ).toBe(true);
  });
}

for (const [width, height] of [
  [1280, 800],
  [768, 1024],
  [390, 844],
  [360, 640],
  [844, 390],
  [667, 375],
]) {
  isolatedTest(
    `review stays still when voices arrive late at ${width}x${height}`,
    async ({ page, ownServer }) => {
      const release = await holdVoices(page, false);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width: width!, height: height! });
      await seedPhoneGame(page, true, ownServer);
      await expectStableReviewVoice(page, release);
    },
  );
}
