import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { Chess } from "chess.js";
import { gradeMove } from "../../src/web/coach/grade.js";
import {
  buildContext,
  runDetectors,
} from "../../src/web/coach/detectors/index.js";
import { gameReducer, initialGame } from "../../src/web/game/reducer.js";
import {
  freshProfile,
  expectReplyWithinFiveSeconds,
  pickProfile,
  seedGame,
  startServer,
  stopServer,
} from "./helpers.js";
import { loadDetectorFixture } from "./replay.js";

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

test("resumes the saved board after a server crash and exports the finished game", async ({
  page,
}) => {
  const home = await mkdtemp(join(tmpdir(), "pawnpal-restart-"));
  let server: Awaited<ReturnType<typeof startServer>> | undefined;
  try {
    server = await startServer(home);
    await page.addInitScript(() => {
      if (sessionStorage.getItem("legacy-settings-seeded")) return;
      localStorage.setItem("pawnpal.soundMuted", "true");
      localStorage.setItem("pawnpal.level", "3");
      sessionStorage.setItem("legacy-settings-seeded", "1");
    });
    await page.goto(server.url);
    await page.getByRole("button", { name: "Add a player" }).click();
    await page.getByRole("button", { name: "Fox", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Busy Beaver" }),
    ).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Mighty Lion" }).click();
    await page.getByRole("button", { name: "Play!", exact: true }).click();

    const board = page.locator(".pp-board");
    await board.locator('[data-square="e2"]').click();
    await board.locator('[data-square="e4"]').click();
    await expectReplyWithinFiveSeconds(page, 0);
    await expect(page.getByTestId("debug-grade").first()).toBeVisible();
    await expect(page.getByText("Game saved", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Turn sounds on" }),
    ).toBeVisible();
    const root = server.url;
    const profiles = await (
      await page.request.get(`${root}/api/profiles`)
    ).json();
    expect(profiles).toEqual([
      expect.objectContaining({
        avatar: "fox",
        level: 7,
        soundOn: false,
        activeGameId: expect.any(String),
      }),
    ]);
    const firstGameId = profiles[0].activeGameId;
    const before = JSON.parse(
      (await page.getByTestId("debug-game-record").textContent())!,
    );
    await expect
      .poll(async () => {
        const saved = await (
          await page.request.get(`${root}/api/games/${firstGameId}`)
        ).json();
        return {
          pgn: saved.pgn,
          analyses: saved.state.analyses,
          level: saved.level,
          stateLevel: saved.state.level,
        };
      })
      .toEqual({
        pgn: before.pgn,
        analyses: before.analyses,
        level: 7,
        stateLevel: 7,
      });

    await stopServer(server.child, "SIGKILL");
    server = await startServer(home, new URL(root).port);
    await page.goto(server.url);
    await page.getByRole("button", { name: "Fox", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Continue your game?" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Continue game" }).click();
    await expect(page.getByTestId("move")).toHaveCount(2);
    await expect
      .poll(async () =>
        JSON.parse(
          (await page.getByTestId("debug-game-record").textContent())!,
        ),
      )
      .toEqual(before);
    await expect(
      board.locator('[data-square="e4"] [data-piece="wP"]'),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Turn sounds on" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Give up", exact: true }).click();
    await page.getByRole("button", { name: "Yes, give up" }).click();
    await expect(page.getByText("Game saved", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("img", { name: "1 out of 3 stars" }),
    ).toBeVisible();
    await expect(page.getByText("New badge! First game")).toBeVisible();
    await page.getByRole("button", { name: "Home" }).click();
    await page.getByRole("button", { name: "Fox", exact: true }).click();
    await page.getByRole("button", { name: "Game history" }).click();
    await expect(
      page.getByRole("heading", { name: "Fox's games" }),
    ).toBeVisible();
    await expect(page.getByText("Lost", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Your badges" }),
    ).toBeVisible();
    await expect(page.getByText("First game", { exact: true })).toBeVisible();
    await expect
      .poll(
        async () =>
          (
            await (
              await page.request.get(`${root}/api/games/${firstGameId}`)
            ).json()
          ).status,
      )
      .toBe("finished");
    const currentProfiles = await (
      await page.request.get(`${root}/api/profiles`)
    ).json();
    const currentProfile = currentProfiles.find(
      (profile: { id: string }) => profile.id === profiles[0].id,
    );
    expect(currentProfile).toBeDefined();
    const secondState = gameReducer(initialGame(), {
      type: "NEW_GAME",
      kidColor: "b",
    });
    const created = await page.request.post(`${root}/api/games`, {
      data: {
        profileId: currentProfile.id,
        state: secondState,
        ...(currentProfile.activeGameId
          ? { replaceActiveGameId: currentProfile.activeGameId }
          : {}),
      },
    });
    expect(created.status(), await created.text()).toBe(201);
    const secondGame = await created.json();
    expect(
      (
        await page.request.post(`${root}/api/games/${secondGame.id}/finish`, {
          data: {
            revision: secondGame.revision,
            state: gameReducer(secondGame.state, { type: "RESIGN" }),
          },
        })
      ).ok(),
    ).toBe(true);
    const exportLink = page.getByRole("link", { name: "Download PGN" });
    const exportPath = await exportLink.getAttribute("href");
    expect(exportPath).toBe(`/api/profiles/${profiles[0].id}/export`);
    const historyDownload = page.waitForEvent("download");
    await exportLink.click();
    const downloaded = await historyDownload;
    expect(downloaded.suggestedFilename()).toBe("pawnpal-games.pgn");
    expect(await downloaded.failure()).toBeNull();
    const fresh = await page
      .context()
      .browser()!
      .newContext({ locale: "en-US" });
    try {
      expect(await fresh.cookies()).toEqual([]);
      const response = await fresh.request.get(`${root}${exportPath}`);
      expect(response.ok()).toBe(true);
      const freshPage = await fresh.newPage();
      await freshPage.goto(root);
      await freshPage.getByRole("button", { name: "Fox", exact: true }).click();
      await freshPage.getByRole("button", { name: "Game history" }).click();
      expect(await fresh.cookies()).toEqual([]);
      const freshDownload = freshPage.waitForEvent("download");
      await freshPage.getByRole("link", { name: "Download PGN" }).click();
      const file = await freshDownload;
      expect(file.suggestedFilename()).toBe("pawnpal-games.pgn");
      expect(await file.failure()).toBeNull();
      const games = (await readFile((await file.path())!, "utf8"))
        .trim()
        .split(/(?=^\[Event )/m)
        .filter(Boolean);
      const savedGame = await (
        await page.request.get(`${root}/api/games/${firstGameId}`)
      ).json();
      expect(savedGame.kidColor).toBe("w");
      expect(games).toHaveLength(2);
      expect(secondGame.kidColor).toBe("b");
      for (const [index, pgn] of games.entries()) {
        const board = new Chess();
        board.loadPgn(pgn);
        const headers = board.getHeaders();
        expect(headers.White).toBe(index === 0 ? "Fox" : "pawnpal Level 7");
        expect(headers.Black).toBe(index === 0 ? "pawnpal Level 7" : "Fox");
      }
    } finally {
      await fresh.close();
    }
    await page.reload();
    await page.getByRole("button", { name: "Fox", exact: true }).click();
    await page.getByRole("button", { name: "Game history" }).click();
    const reviewButtons = page.getByRole("button", { name: "Review game" });
    await expect(reviewButtons).toHaveCount(2);
    await reviewButtons.last().click();
    await expect(
      page.getByRole("heading", { name: "Game review" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "See whole game" }).click();
    await expect(page.getByRole("button", { name: /^1\. e4/ })).toBeVisible();
    await page.getByRole("button", { name: "Done", exact: true }).click();
  } finally {
    await page.context().close();
    if (server) await stopServer(server.child, "SIGTERM");
    await rm(home, { recursive: true, force: true });
  }
});

isolatedTest(
  "resumes a waiting nudge and saves its taken-back move",
  async ({ page, ownServer }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, "SpeechSynthesisUtterance", {
        value: class {
          constructor(readonly text: string) {}
        },
      });
      Object.defineProperty(window, "speechSynthesis", {
        value: {
          getVoices: () => [{ lang: "en-GB", localService: true }],
          cancel() {},
          speak() {},
          addEventListener() {},
          removeEventListener() {},
        },
      });
    });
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

    const profile = await freshProfile(ownServer, "owl");
    const game = await (
      await page.request.post("/api/games", {
        data: { profileId: profile.id, state: started },
      })
    ).json();
    const savedNudge = await page.request.put(`/api/games/${game.id}`, {
      data: { revision: game.revision, state: waiting },
    });
    expect(savedNudge.ok()).toBe(true);

    await page.goto("/");
    await page.getByRole("button", { name: "Owl", exact: true }).click();
    await page.getByRole("button", { name: "Continue game" }).click();
    await expect(page.getByTestId("move")).toHaveCount(1);
    await page.getByRole("button", { name: "Mute Pip's voice" }).click();
    await expect(
      page.getByRole("button", { name: "Turn on Pip's voice" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    const board = page.locator(".pp-board");
    await expect(
      board.locator('[data-square="a2"] [data-piece="wP"]'),
    ).toBeVisible();
    await board.locator('[data-square="f5"]').click();
    await board.locator('[data-square="g7"]').click();
    await expect(page.getByTestId("move")).toHaveCount(2);
    await expect(page.getByTestId("debug-grade").first()).toBeVisible();
    await expect(page.getByText("Game saved", { exact: true })).toBeVisible();
    const record = JSON.parse(
      (await page.getByTestId("debug-game-record").textContent())!,
    );
    expect(record.attempts[1]).toMatchObject([
      { moveUci: fixture.move, grade: "blunder" },
    ]);

    await page.reload();
    await page.getByRole("button", { name: "Owl", exact: true }).click();
    await page.getByRole("button", { name: "Continue game" }).click();
    await expect(page.getByTestId("move")).toHaveCount(2);
    await page.getByRole("button", { name: "Hint", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Turn on Pip's voice" }),
    ).toBeVisible();
    await expect
      .poll(async () =>
        JSON.parse(
          (await page.getByTestId("debug-game-record").textContent())!,
        ),
      )
      .toEqual(record);
  },
);

isolatedTest(
  "shows the stored better move after restoring a nudge",
  async ({ page, ownServer }) => {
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
    const profile = await freshProfile(ownServer, "frog");
    const game = await seedGame(page, profile.id, {
      fen: fixture.fen,
      kidColor: fixture.kidColor,
    });
    expect(
      (
        await page.request.put(`/api/games/${game.id}`, {
          data: { revision: game.revision, state: waiting },
        })
      ).ok(),
    ).toBe(true);
    await pickProfile(page, "Frog");
    await page.getByRole("button", { name: "Continue game" }).click();
    await expect(page.getByTestId("coach-text")).toHaveAttribute(
      "data-mode",
      "nudge",
    );
    await page.getByRole("button", { name: "Show me", exact: true }).click();
    await expect(page.getByTestId("coach-text")).toHaveAttribute(
      "data-mode",
      "reveal",
    );
    await expect(
      page.locator('.pp-board [data-square="a2"] [data-piece="wP"]'),
    ).toBeVisible();
    await expect(page.getByTestId("move")).toHaveCount(0);
    const arrow = page.locator(
      '[data-arrow-kind="better"][data-arrow-from="f5"][data-arrow-to="g7"]',
    );
    await expect(
      arrow.locator(
        'line[stroke="var(--pp-arrow-better)"]:not([stroke-dasharray])',
      ),
    ).toBeVisible();
    await expect(
      arrow.locator('line[stroke="var(--pp-arrow-halo)"]'),
    ).toBeVisible();
    await page.getByRole("button", { name: "OK", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Hint", exact: true }),
    ).toBeEnabled();
  },
);

isolatedTest(
  "marks a move that was never graded with the No grade chip in the review",
  async ({ page, ownServer }) => {
    const profile = await freshProfile(ownServer, "frog");
    const game = await seedGame(page, profile.id);
    // The kid gives up while e4 is still being graded, so it has no grade.
    const moved = gameReducer(game.state, {
      type: "KID_MOVE",
      from: "e2",
      to: "e4",
    });
    const finished = await page.request.post(`/api/games/${game.id}/finish`, {
      data: {
        revision: game.revision,
        state: gameReducer(moved, { type: "RESIGN" }),
      },
    });
    expect(finished.ok()).toBe(true);

    await pickProfile(page, "Frog");
    await page.getByRole("button", { name: "Game history" }).click();
    await page.getByRole("button", { name: "Review game" }).click();
    await page.getByRole("button", { name: "See whole game" }).click();
    const move = page.getByRole("button", {
      name: "1. e4 No grade",
      exact: true,
    });
    await expect(move).toBeVisible();
    const chip = await move.locator(".pp-grade").evaluate((element) => {
      const icon = element.querySelector(".pp-grade__icon")!;
      const box = element.getBoundingClientRect();
      const iconBox = icon.getBoundingClientRect();
      return {
        height: box.height,
        background: getComputedStyle(element).backgroundColor,
        icon: {
          text: icon.textContent,
          size: [iconBox.width, iconBox.height],
          fill: getComputedStyle(icon).backgroundColor,
          color: getComputedStyle(icon).color,
        },
      };
    });
    expect(chip).toMatchObject({
      height: 36,
      icon: { text: "–", size: [26, 26] },
    });
    expect(chip.background, "the chip has a fill").not.toBe("rgba(0, 0, 0, 0)");
    expect(chip.icon.fill, "the icon has a fill").not.toBe("rgba(0, 0, 0, 0)");
    expect(chip.icon.color, "the dash shows on its fill").not.toBe(
      chip.icon.fill,
    );
  },
);
