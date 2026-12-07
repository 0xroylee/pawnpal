import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { Chess } from "chess.js";
import { gradeMove } from "../../src/web/coach/grade.js";
import {
  buildContext,
  runDetectors,
} from "../../src/web/coach/detectors/index.js";
import { gameReducer, initialGame } from "../../src/web/game/reducer.js";
import { loadDetectorFixture } from "./replay.js";
import {
  freshProfile,
  expectOnFirstScreen,
  seedGame,
  mateInOneFen,
  pickProfile,
  startServer,
  stopServer,
} from "./helpers.js";

const isolatedTest = test.extend<{ ownServer: string }>({
  ownServer: async ({ browserName }, use) => {
    void browserName;
    const home = await mkdtemp(join(tmpdir(), "pawnpal-spec-"));
    let server: Awaited<ReturnType<typeof startServer>> | undefined;
    try {
      server = await startServer(home);
      await use(server.url);
    } finally {
      if (server) await stopServer(server.child, "SIGTERM");
      await rm(home, { recursive: true, force: true });
    }
  },
  baseURL: async ({ ownServer }, use) => {
    await use(ownServer);
  },
});

for (const viewport of [
  { width: 390, height: 844 },
  { width: 360, height: 640 },
  { width: 320, height: 568 },
  { width: 844, height: 390 },
]) {
  test(`setup fits phone width ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto("/");
    await page.getByRole("button", { name: "Play as guest" }).click();
    const colors = page.locator(".pp-setup__colors");
    await colors.evaluate((n) =>
      Promise.all(n.getAnimations({ subtree: true }).map((a) => a.finished)),
    );
    const boxes = await colors.locator("button").evaluateAll((nodes) =>
      nodes.map((n) => {
        const r = n.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width };
      }),
    );
    const levels = page.locator(".pp-setup__levels");
    await levels.evaluate((n) =>
      Promise.all(n.getAnimations({ subtree: true }).map((a) => a.finished)),
    );
    const levelBoxes = await levels.locator("button").evaluateAll((nodes) =>
      nodes.map((n) => {
        const r = n.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      }),
    );
    expect(levelBoxes).toHaveLength(8);
    for (let i = 0; i < 8; i += 2) {
      const left = levelBoxes[i]!;
      const right = levelBoxes[i + 1]!;
      expect(Math.abs(left.y - right.y)).toBeLessThanOrEqual(1);
      expect(right.x).toBeGreaterThanOrEqual(left.x + left.width);
      expect(Math.abs(left.width - right.width)).toBeLessThanOrEqual(1);
      if (i >= 2) {
        expect(left.y).toBeGreaterThanOrEqual(
          levelBoxes[i - 2]!.y + levelBoxes[i - 2]!.height,
        );
        expect(Math.abs(left.x - levelBoxes[i - 2]!.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(right.x - levelBoxes[i - 1]!.x)).toBeLessThanOrEqual(1);
      }
    }
    const hello = page.locator(".pp-hello");
    const bubble = hello.locator(".pp-bubble");
    const play = page.getByRole("button", { name: "Play!", exact: true });
    const playGroup = page.locator(".pp-setup__play");
    for (const el of [hello, playGroup])
      await el.evaluate((n) =>
        Promise.all(n.getAnimations({ subtree: true }).map((a) => a.finished)),
      );
    expect(
      Math.abs(
        (await hello.boundingBox())!.width -
          (await bubble.boundingBox())!.width,
      ),
    ).toBeLessThanOrEqual(1);
    expect((await bubble.boundingBox())!.y).toBeGreaterThanOrEqual(
      (await hello.locator(".pp-hello__pip").boundingBox())!.y +
        (await hello.locator(".pp-hello__pip").boundingBox())!.height,
    );
    expect((await play.boundingBox())!.height).toBe(56);
    expect(
      Math.abs(
        (await play.boundingBox())!.width -
          (await playGroup.boundingBox())!.width,
      ),
    ).toBeLessThanOrEqual(1);
    const group = (await colors.boundingBox())!;
    const rail = (await bubble.boundingBox())!;
    for (const element of [colors, levels, play]) {
      const rect = (await element.boundingBox())!;
      expect(Math.abs(rect.x - rail.x)).toBeLessThanOrEqual(1);
      expect(
        Math.abs(rect.x + rect.width - rail.x - rail.width),
      ).toBeLessThanOrEqual(1);
    }
    expect(boxes[1]!.x).toBeGreaterThanOrEqual(boxes[0]!.x + boxes[0]!.width);
    expect(Math.abs(boxes[0]!.y - boxes[1]!.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(boxes[0]!.width - boxes[1]!.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(boxes[2]!.width - group.width)).toBeLessThanOrEqual(1);
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      ),
    ).toBe(true);
  });
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 360, height: 640 },
  { width: 320, height: 568 },
]) {
  isolatedTest(
    `picker has two equal columns at ${viewport.width}x${viewport.height}`,
    async ({ page, ownServer }) => {
      await page.setViewportSize(viewport);
      for (const avatar of ["bear", "fox", "owl", "cat"] as const)
        await freshProfile(ownServer, avatar);
      await page.goto("/");
      const container = page.locator(".pp-picker__tiles");
      await container.evaluate((n) =>
        Promise.all(n.getAnimations({ subtree: true }).map((a) => a.finished)),
      );
      const tiles = container.locator(".pp-profile:not(.pp-profile--guest)");
      expect(await tiles.count()).toBeGreaterThanOrEqual(4);
      const guest = page.getByRole("button", {
        name: "Play as guest",
        exact: true,
      });
      await expect(guest).toBeVisible();
      const boxes = await tiles.evaluateAll((nodes) =>
        nodes.map((n) => {
          const r = n.getBoundingClientRect();
          return { x: r.x, y: r.y, width: r.width };
        }),
      );
      const guestBox = (await guest.boundingBox())!;
      const allBoxes = [...boxes, guestBox];
      const columns: number[] = [];
      for (const [index, box] of allBoxes.entries()) {
        if (index > 0)
          expect(Math.abs(box.width - boxes[0]!.width)).toBeLessThanOrEqual(1);
        if (!columns.some((x) => Math.abs(x - box.x) <= 1)) columns.push(box.x);
      }
      expect(columns).toHaveLength(2);
      for (let i = 0; i + 1 < allBoxes.length; i += 2) {
        expect(
          Math.abs(allBoxes[i]!.y - allBoxes[i + 1]!.y),
        ).toBeLessThanOrEqual(1);
        expect(allBoxes[i + 1]!.x).toBeGreaterThanOrEqual(
          allBoxes[i]!.x + allBoxes[i]!.width,
        );
      }
      // Check the first four player tiles on the initial phone screen.
      if (viewport.width === 390)
        await expectOnFirstScreen(page, [
          tiles.nth(0),
          tiles.nth(1),
          tiles.nth(2),
          tiles.nth(3),
        ]);
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
      ).toBe(true);
    },
  );
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 768, height: 1024 },
]) {
  test(`setup retains desktop geometry at ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto("/");
    await page.getByRole("button", { name: "Play as guest" }).click();
    const setup = page.locator(".pp-setup");
    await setup.evaluate((n) =>
      Promise.all(n.getAnimations({ subtree: true }).map((a) => a.finished)),
    );
    const play = page.getByRole("button", { name: "Play!", exact: true });
    expect((await play.boundingBox())!.height).toBe(88);
    expect(await play.evaluate((n) => getComputedStyle(n).fontSize)).toBe(
      "32px",
    );
    // Tile widths follow the opponent names, which render differently per
    // platform, so check main's rules instead of pixel values: a centred,
    // wrapping row of content-sized tiles, each max(min-width, name + 24 px).
    const row = (await page.locator(".pp-setup__levels").boundingBox())!;
    const levels = await page
      .locator(".pp-setup__levels button")
      .evaluateAll((nodes) =>
        nodes.map((n) => {
          const r = n.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(n);
          return {
            x: r.x,
            y: r.y,
            width: r.width,
            text: range.getBoundingClientRect().width,
            min: parseFloat(getComputedStyle(n).minWidth),
          };
        }),
      );
    expect(levels).toHaveLength(8);
    expect(Math.abs(levels[0]!.y - 398.2)).toBeLessThanOrEqual(1.5);
    const lines: (typeof levels)[] = [];
    for (const tile of levels) {
      expect(
        Math.abs(tile.width - Math.max(tile.min, tile.text + 24)),
      ).toBeLessThanOrEqual(1);
      const line = lines.at(-1);
      if (line && Math.abs(line[0]!.y - tile.y) <= 1) line.push(tile);
      else lines.push([tile]);
    }
    if (viewport.width === 1280) expect(lines).toHaveLength(1);
    for (const line of lines) {
      for (let i = 1; i < line.length; i++)
        expect(
          Math.abs(line[i]!.x - (line[i - 1]!.x + line[i - 1]!.width) - 12),
        ).toBeLessThanOrEqual(1);
      const left = line[0]!.x - row.x;
      const last = line.at(-1)!;
      const right = row.x + row.width - (last.x + last.width);
      expect(Math.abs(left - right)).toBeLessThanOrEqual(1.5);
    }
    const colors = await page
      .locator(".pp-setup__colors button")
      .evaluateAll((nodes) =>
        nodes.map((n) => n.getBoundingClientRect().width),
      );
    expect(colors).toHaveLength(3);
    for (const width of colors) expect(width).toBe(168);
  });
}

async function seedPhoneGame(page: Page, ownServer: string) {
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
  {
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
  const profile = await freshProfile(ownServer, "frog");
  const created = await page.request.post("/api/games", {
    data: { profileId: profile.id, state: started },
  });
  expect(created.ok()).toBe(true);
  const game = await created.json();
  const saved = await page.request.post(`/api/games/${game.id}/finish`, {
    data: { revision: game.revision, state },
  });
  expect(saved.ok()).toBe(true);
  await pickProfile(page, "Frog");
  await page.getByRole("button", { name: "Game history" }).click();
  await page.getByRole("button", { name: "Review game" }).click();
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 360, height: 640 },
  { width: 320, height: 568 },
  { width: 844, height: 500 },
  { width: 844, height: 501 },
  { width: 599, height: 900 },
  { width: 600, height: 900 },
  { width: 1280, height: 800 },
  { width: 768, height: 1024 },
]) {
  isolatedTest(
    `continue actions retain geometry at ${viewport.width}x${viewport.height}`,
    async ({ page, ownServer }) => {
      await page.setViewportSize(viewport);
      const profile = await freshProfile(ownServer, "frog");
      await seedGame(page, profile.id, { fen: mateInOneFen });
      await pickProfile(page, "Frog");
      const group = page.locator(".pp-continue__actions");
      await group.evaluate((n) =>
        Promise.all(n.getAnimations({ subtree: true }).map((a) => a.finished)),
      );
      const main = (await page
        .getByRole("button", { name: "Continue game" })
        .boundingBox())!;
      const secondary = (await page
        .getByRole("button", { name: "Start a new game" })
        .boundingBox())!;
      if (
        viewport.width <= 599 ||
        (viewport.width > viewport.height && viewport.height <= 500)
      ) {
        const box = (await group.boundingBox())!;
        expect(main.height).toBe(56);
        expect(secondary.height).toBe(48);
        expect(Math.abs(main.width - box.width)).toBeLessThanOrEqual(1);
        expect(Math.abs(secondary.width - box.width)).toBeLessThanOrEqual(1);
        expect(secondary.y).toBeGreaterThanOrEqual(main.y + main.height);
        const rail = (await page.locator(".pp-hero").boundingBox())!;
        const padding = await page.locator(".pp-hero").evaluate((n) => ({
          left: parseFloat(getComputedStyle(n).paddingLeft),
          right: parseFloat(getComputedStyle(n).paddingRight),
        }));
        for (const button of [main, secondary]) {
          expect(
            Math.abs(button.x - (rail.x + padding.left)),
          ).toBeLessThanOrEqual(1);
          expect(
            Math.abs(
              button.x + button.width - (rail.x + rail.width - padding.right),
            ),
          ).toBeLessThanOrEqual(1);
        }
        expect(
          await page.evaluate(
            () =>
              document.documentElement.scrollWidth <=
              document.documentElement.clientWidth,
          ),
        ).toBe(true);
      } else {
        expect(Math.abs(main.width - 221.1)).toBeLessThanOrEqual(1.5);
        expect(Math.abs(secondary.width - 249.7)).toBeLessThanOrEqual(1.5);
        expect(main.height).toBe(72);
        expect(secondary.height).toBe(72);
        expect(Math.abs(main.y - secondary.y)).toBeLessThanOrEqual(1.5);
        expect(secondary.x).toBeGreaterThanOrEqual(main.x + main.width);
      }
    },
  );
}
for (const viewport of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
]) {
  isolatedTest(
    `review navigation stays in one row at ${viewport.width}x${viewport.height}`,
    async ({ page, ownServer }) => {
      await page.setViewportSize(viewport);
      await seedPhoneGame(page, ownServer);
      const group = page.locator(".pp-review .pp-library__actions");
      await group.evaluate((n) =>
        Promise.all(n.getAnimations({ subtree: true }).map((a) => a.finished)),
      );
      const previous = (await page
        .getByRole("button", { name: "Previous" })
        .boundingBox())!;
      const next = (await page
        .getByRole("button", { name: "Next" })
        .boundingBox())!;
      expect(previous.height).toBe(56);
      expect(next.height).toBe(56);
      expect(Math.abs(previous.y - next.y)).toBeLessThanOrEqual(1);
      expect(next.x).toBeGreaterThanOrEqual(previous.x + previous.width);
    },
  );
}

test("four players, Add and Guest fit the first phone screen", async ({
  page,
}) => {
  const home = await mkdtemp(join(tmpdir(), "pawnpal-picker-"));
  let server: Awaited<ReturnType<typeof startServer>> | undefined;
  try {
    server = await startServer(home);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(server.url);
    for (const avatar of ["bear", "fox", "owl", "cat"] as const)
      await freshProfile(server.url, avatar);
    await page.goto(server.url);
    const tiles = page.locator(".pp-picker__tiles .pp-profile");
    await expect(tiles).toHaveCount(6);
    await tiles
      .first()
      .evaluate((n) =>
        Promise.all(n.getAnimations({ subtree: true }).map((a) => a.finished)),
      );
    await expectOnFirstScreen(page, await tiles.all());
    for (let i = 0; i < 4; i += 2) {
      const left = (await tiles.nth(i).boundingBox())!;
      const right = (await tiles.nth(i + 1).boundingBox())!;
      expect(Math.abs(left.y - right.y)).toBeLessThanOrEqual(1);
      expect(right.x).toBeGreaterThanOrEqual(left.x + left.width);
    }
  } finally {
    if (server) await stopServer(server.child, "SIGTERM");
    await rm(home, { recursive: true, force: true });
  }
});

// The kid setup's phone width rule must not reach the parent-area card
// (About, History and Parent settings share ProfileCard).
for (const viewport of [
  { width: 844, height: 500 },
  { width: 844, height: 501 },
  { width: 390, height: 844 },
]) {
  test(`profile card keeps its own width at ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto("/");
    await page.getByRole("button", { name: "About pawnpal" }).click();
    await expect(
      page.getByRole("heading", { name: "About pawnpal" }),
    ).toBeVisible();
    const card = (await page.locator(".pp-setup__card").boundingBox())!;
    const main = (await page.locator("main.pp-setup").boundingBox())!;
    const padding = await page.locator("main.pp-setup").evaluate((el) => {
      const style = getComputedStyle(el);
      return parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    });
    expect(
      Math.abs(card.width - Math.min(760, main.width - padding)),
    ).toBeLessThanOrEqual(1);
  });
}
