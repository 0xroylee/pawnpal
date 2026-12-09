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
import { loadDetectorFixture, recordingFor } from "./replay.js";
import {
  matchesEscape,
  recordedAnalysis,
  reviewLines,
  slotsFor,
} from "./coach-review-support.js";
import { selectFact } from "../../src/web/coach/detectors/priority.js";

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

isolatedTest(
  "review choices stay fixed when navigating between recorded moments",
  async ({ page, ownServer }) => {
    const fixture = JSON.parse(
      await readFile(
        new URL("../fixtures/coach/chooser-review.json", import.meta.url),
        "utf8",
      ),
    ) as { startFen: string; moves: string[]; fixtureIds: string[] };
    const [beforeOne, afterOne, beforeThree, afterThree] =
      fixture.fixtureIds.flatMap(
        (id) => recordingFor(loadDetectorFixture(id)).positions,
      );
    const first = recordedAnalysis(
      beforeOne!.fen,
      fixture.moves[0]!,
      "w",
      1,
      beforeOne!.lines,
      afterOne!.lines,
    );
    const third = recordedAnalysis(
      beforeThree!.fen,
      fixture.moves[2]!,
      "w",
      3,
      beforeThree!.lines,
      afterThree!.lines,
    );
    expect([first.grade, third.grade]).toEqual(["blunder", "blunder"]);
    const expectedFirst = reviewLines(first, "w");
    const expectedThird = reviewLines(third, "w");
    expect(expectedFirst.explain.key).toBe("coach.hanging-piece.explain.2");
    expect(expectedThird.explain.key).toBe("coach.hanging-piece.explain.4");
    let state = gameReducer(initialGame(), {
      type: "NEW_GAME",
      kidColor: "w",
      fen: fixture.startFen,
      offerTryAgain: false,
    });
    const started = state;
    for (const analysis of [first, third]) {
      if (analysis.ply === 3)
        state = gameReducer(state, {
          type: "OPPONENT_MOVE",
          uci: fixture.moves[1]!,
          turnToken: state.turnToken,
        });
      state = gameReducer(state, {
        type: "KID_MOVE",
        from: analysis.moveUci.slice(0, 2),
        to: analysis.moveUci.slice(2, 4),
      });
      state = gameReducer(state, {
        type: "GRADE_READY",
        ply: analysis.ply,
        turnToken: state.turnToken,
        analysis,
      });
    }
    expect(state.history.map((move) => move.uci)).toEqual(fixture.moves);
    const finished = gameReducer(state, { type: "RESIGN" });
    const profile = await freshProfile(ownServer, "owl");
    const createdResponse = await page.request.post("/api/games", {
      data: { profileId: profile.id, state: started },
    });
    expect(createdResponse.ok()).toBe(true);
    const created = await createdResponse.json();
    const finishResponse = await page.request.post(
      `/api/games/${created.id}/finish`,
      { data: { revision: created.revision, state: finished } },
    );
    expect(finishResponse.ok(), await finishResponse.text()).toBe(true);
    await pickProfile(page, "Owl");
    await page.getByRole("button", { name: "Game history" }).click();
    await page.getByRole("button", { name: "Review game" }).click();
    const bubble = page.getByTestId("coach-text");
    await expect(bubble).toHaveText(expectedFirst.text);
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(bubble).toHaveText(expectedThird.text);
    await page.getByRole("button", { name: "Previous", exact: true }).click();
    await expect(bubble).toHaveText(expectedFirst.text);
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(bubble).toHaveText(expectedThird.text);
  },
);

for (const locale of ["en", "zh-Hans"] as const) {
  for (const [id, prelude, traded] of [
    ["missed-capture-7", ["a1b2", "g8f8", "b2a1", "f8g8"], true],
    ["hanging-piece-7", ["a1b1", "h8h7", "b1a1", "h7h8"], false],
  ] as const) {
    isolatedTest(
      `${locale} review escape wording for ${traded ? "a trade" : "a quiet move"}`,
      async ({ page, ownServer }) => {
        const fixture = loadDetectorFixture(id);
        const lines = fixture.recorded!.white;
        let state = gameReducer(initialGame(), {
          type: "NEW_GAME",
          kidColor: "w",
          fen: fixture.fen,
          offerTryAgain: false,
        });
        const initial = state;
        for (const [index, uci] of prelude.entries()) {
          state =
            index % 2 === 0
              ? gameReducer(state, {
                  type: "KID_MOVE",
                  from: uci.slice(0, 2),
                  to: uci.slice(2, 4),
                })
              : gameReducer(state, {
                  type: "OPPONENT_MOVE",
                  uci,
                  turnToken: state.turnToken,
                });
          if (index % 2 === 0)
            state = gameReducer(state, {
              type: "GRADE_TIMEOUT",
              ply: state.history.length,
              turnToken: state.turnToken,
            });
        }
        expect(state.history.map((move) => move.uci)).toEqual([...prelude]);
        const analysis = recordedAnalysis(
          state.fen,
          fixture.move,
          "w",
          5,
          lines.linesBefore,
          lines.linesAfter,
        );
        const fact = selectFact(analysis.facts)!;
        expect(analysis.grade).toBe("blunder");
        expect(fact.kind).toBe("hanging-piece");
        expect(matchesEscape(fact, fixture.move, "w")).toBe(true);
        expect(fact.betterMoveUci).toBe(lines.linesBefore[0]!.uci);
        const bestLine = lines.linesBefore[0]!;
        const board = new Chess(state.fen);
        const best = board.move(bestLine.pv[0]!);
        const reply = board.move(bestLine.pv[1]!);
        expect(best.piece).toBe("r");
        expect(reply.captured === "r" && reply.to === best.to).toBe(traded);
        if (!traded) expect(board.get(best.to)?.type).toBe("r");
        state = gameReducer(state, {
          type: "KID_MOVE",
          from: fixture.move.slice(0, 2),
          to: fixture.move.slice(2, 4),
        });
        state = gameReducer(state, {
          type: "GRADE_READY",
          ply: 5,
          turnToken: state.turnToken,
          analysis,
        });
        const finished = gameReducer(state, { type: "RESIGN" });
        const profile = await freshProfile(ownServer, "owl");
        const createdResponse = await page.request.post("/api/games", {
          data: { profileId: profile.id, state: initial },
        });
        expect(createdResponse.ok()).toBe(true);
        const created = await createdResponse.json();
        const saved = await page.request.post(
          `/api/games/${created.id}/finish`,
          { data: { revision: created.revision, state: finished } },
        );
        expect(saved.ok(), await saved.text()).toBe(true);
        if (locale === "zh-Hans")
          await page.addInitScript(() =>
            localStorage.setItem("pawnpal.locale", "zh-Hans"),
          );
        await pickProfile(page, locale === "en" ? "Owl" : "猫头鹰");
        await page
          .getByRole("button", {
            name: locale === "en" ? "Game history" : "游戏记录",
          })
          .click();
        await page
          .getByRole("button", {
            name: locale === "en" ? "Review game" : "回顾这局",
          })
          .click();
        const text = page.getByTestId("coach-text");
        await expect(text).toHaveAttribute("data-fact-kind", "hanging-piece");
        await expect(text).toContainText(
          locale === "en"
            ? "If your rook is in danger, try this move."
            : "要是你的车有危险，试试这一步。",
        );
        await expect(
          page.locator(
            `[data-arrow-kind="better"][data-arrow-from="${best.from}"][data-arrow-to="${best.to}"]`,
          ),
        ).toBeVisible();
      },
    );
  }

  isolatedTest(
    `${locale} review describes a missed mate ending in stalemate`,
    async ({ page, ownServer }) => {
      const fixture = loadDetectorFixture("chooser-stalemate-review");
      const initialFen = "1k6/2Q5/2K5/8/8/8/8/8 b - - 0 1";
      const board = new Chess(initialFen);
      expect(board.moves({ verbose: true }).map((move) => move.lan)).toEqual([
        "b8a8",
      ]);
      board.move("b8a8");
      expect(board.fen()).toBe(fixture.fen);
      expect(new Chess(board.fen()).move("c7b7").san).toBe("Qb7#");
      board.move(fixture.move);
      expect(board.isStalemate()).toBe(true);
      expect(board.moves()).toHaveLength(0);
      let state = gameReducer(initialGame(), {
        type: "NEW_GAME",
        kidColor: "w",
        fen: initialFen,
      });
      const initial = state;
      state = gameReducer(state, {
        type: "OPPONENT_MOVE",
        uci: "b8a8",
        turnToken: state.turnToken,
      });
      state = gameReducer(state, { type: "KID_MOVE", from: "c7", to: "b6" });
      expect(state.result).toEqual({ winner: "draw", reason: "stalemate" });
      expect(state.history).toHaveLength(2);
      const raw = gradeMove({
        ply: 2,
        fenBefore: fixture.fen,
        move: { uci: fixture.move, san: state.history[1]!.san },
        kidColor: "w",
        linesBefore: fixture.recorded!.white.linesBefore,
        linesAfter: [],
        ending: "stalemate",
      });
      const analysis = { ...raw, facts: [] };
      expect(analysis.grade).toBe("blunder");
      expect(analysis.facts).toEqual([]);
      state = gameReducer(state, {
        type: "GRADE_READY",
        ply: 2,
        turnToken: state.turnToken,
        analysis,
      });
      expect(state.analyses[2]).toMatchObject({ grade: "blunder", facts: [] });
      const profile = await freshProfile(ownServer, "owl");
      const createdResponse = await page.request.post("/api/games", {
        data: { profileId: profile.id, state: initial },
      });
      expect(createdResponse.ok()).toBe(true);
      const created = await createdResponse.json();
      const saved = await page.request.post(`/api/games/${created.id}/finish`, {
        data: { revision: created.revision, state },
      });
      expect(saved.ok(), await saved.text()).toBe(true);
      if (locale === "zh-Hans")
        await page.addInitScript(() =>
          localStorage.setItem("pawnpal.locale", "zh-Hans"),
        );
      await pickProfile(page, locale === "en" ? "Owl" : "猫头鹰");
      await page
        .getByRole("button", {
          name: locale === "en" ? "Game history" : "游戏记录",
        })
        .click();
      await page
        .getByRole("button", {
          name: locale === "en" ? "Review game" : "回顾这局",
        })
        .click();
      await expect(
        page.getByRole("heading", {
          name:
            locale === "en"
              ? "It's a stalemate. Good game!"
              : "逼和了。下得好！",
          level: 2,
        }),
      ).toBeVisible();
      const text = page.getByTestId("coach-text");
      await expect(text).toHaveAttribute("data-mode", "explain");
      await expect(text).not.toHaveAttribute("data-fact-kind", /.+/);
      await expect(text).toContainText(
        locale === "en"
          ? "With that move, you missed a chance to do better."
          : "走了这一步，你就错过了更好的机会。",
      );
    },
  );

  isolatedTest(
    `${locale} Show me describes a nonterminal no-fact mistake`,
    async ({ page, ownServer }) => {
      const fixture = loadDetectorFixture("quiet-pawns-1");
      const prelude = ["a1b1", "h8g8", "b1a1", "g8h8"];
      let state = gameReducer(initialGame(), {
        type: "NEW_GAME",
        kidColor: "w",
        fen: fixture.fen,
      });
      const initial = state;
      for (const [index, uci] of prelude.entries()) {
        state =
          index % 2 === 0
            ? gameReducer(state, {
                type: "KID_MOVE",
                from: uci.slice(0, 2),
                to: uci.slice(2, 4),
              })
            : gameReducer(state, {
                type: "OPPONENT_MOVE",
                uci,
                turnToken: state.turnToken,
              });
        if (index % 2 === 0)
          state = gameReducer(state, {
            type: "GRADE_TIMEOUT",
            ply: state.history.length,
            turnToken: state.turnToken,
          });
      }
      expect(state.history.map((move) => move.uci)).toEqual(prelude);
      const analysis = recordedAnalysis(
        state.fen,
        fixture.move,
        "w",
        5,
        fixture.recorded!.white.linesBefore,
        fixture.recorded!.white.linesAfter,
      );
      expect(analysis.grade).toBe("blunder");
      expect(analysis.facts).toEqual([]);
      state = gameReducer(state, { type: "KID_MOVE", from: "a2", to: "a3" });
      expect(state.result).toBeUndefined();
      state = gameReducer(state, {
        type: "GRADE_READY",
        ply: 5,
        turnToken: state.turnToken,
        analysis,
      });
      expect(state.phase).toBe("nudge");
      const profile = await freshProfile(ownServer, "owl");
      const createdResponse = await page.request.post("/api/games", {
        data: { profileId: profile.id, state: initial },
      });
      expect(createdResponse.ok()).toBe(true);
      const created = await createdResponse.json();
      const saved = await page.request.put(`/api/games/${created.id}`, {
        data: { revision: created.revision, state },
      });
      expect(saved.ok(), await saved.text()).toBe(true);
      if (locale === "zh-Hans")
        await page.addInitScript(() =>
          localStorage.setItem("pawnpal.locale", "zh-Hans"),
        );
      await pickProfile(page, locale === "en" ? "Owl" : "猫头鹰");
      await page
        .getByRole("button", {
          name: locale === "en" ? "Continue game" : "继续游戏",
        })
        .click();
      await page
        .getByRole("button", {
          name: locale === "en" ? "Show me" : "给我看看",
          exact: true,
        })
        .click();
      const text = page.getByTestId("coach-text");
      await expect(text).toHaveAttribute("data-mode", "reveal");
      await expect(text).not.toHaveAttribute("data-fact-kind", /.+/);
      await expect(text).toContainText(
        locale === "en"
          ? "Earlier, you had a better move."
          : "刚才还有更好的走法。",
      );
    },
  );
}

for (const locale of ["en", "zh-Hans"] as const) {
  for (const scenario of [
    {
      name: "rook loss at ply 2",
      fen: "2q5/4k3/5np1/3P3P/3N1K2/2R5/6R1/3r4 b - - 0 1",
      prelude: ["f6h5"],
      fixture: "chooser-r3-rook-loss",
      kind: "hanging-piece",
      ply: 2,
      better: "f4g5",
      pointer:
        locale === "en"
          ? "Try this move with your king."
          : "试试用你的王走这一步。",
      proof: "rook",
    },
    {
      name: "rook loss at ply 3",
      fen: "2q5/4k3/5np1/3P2KP/3N4/2R5/6R1/3r4 w - - 0 1",
      prelude: ["g5f4", "f6h5"],
      fixture: "chooser-r3-rook-loss",
      kind: "hanging-piece",
      ply: 3,
      better: "f4g5",
      pointer:
        locale === "en"
          ? "Here's a move for your king."
          : "这一步可以走你的王。",
      proof: "rook",
    },
    {
      name: "shared knight threat at ply 3",
      fen: new Chess().fen(),
      prelude: ["e2e4", "e7e5"],
      fixture: "chooser-r3-threat",
      kind: "threat",
      ply: 3,
      better: "g1f3",
      pointer:
        locale === "en"
          ? "Here's another move to try."
          : "这里还有一步可以试试。",
      proof: "threat",
    },
    {
      name: "quiet alternative at ply 2",
      fen: "Q3K3/8/8/4k3/3q4/8/1N3r2/8 b - - 0 1",
      prelude: ["d4c3"],
      fixture: "missed-fork-nonchecking-1",
      kind: "hanging-piece",
      ply: 2,
      better: "b2d1",
      pointer:
        locale === "en"
          ? "Try this move with your knight."
          : "试试用你的马走这一步。",
      proof: "quiet",
    },
  ] as const) {
    isolatedTest(
      `${locale} round 3 reveal: ${scenario.name}`,
      async ({ page, ownServer }) => {
        const fixture = loadDetectorFixture(scenario.fixture);
        const recorded = fixture.recorded!.white;
        const board = new Chess(scenario.fen);
        const sans: string[] = [];
        let state = gameReducer(initialGame(), {
          type: "NEW_GAME",
          kidColor: "w",
          fen: scenario.fen,
        });
        const initial = state;
        for (const uci of scenario.prelude) {
          const turn = board.turn();
          const move = board.move(uci);
          sans.push(move.san);
          if (turn === "w") {
            state = gameReducer(state, {
              type: "KID_MOVE",
              from: uci.slice(0, 2),
              to: uci.slice(2, 4),
            });
            state = gameReducer(state, {
              type: "GRADE_TIMEOUT",
              ply: state.history.length,
              turnToken: state.turnToken,
            });
          } else
            state = gameReducer(state, {
              type: "OPPONENT_MOVE",
              uci,
              turnToken: state.turnToken,
            });
        }
        expect(board.fen().split(" ").slice(0, 4)).toEqual(
          fixture.fen.split(" ").slice(0, 4),
        );
        expect(state.fen).toBe(board.fen());
        expect(state.history.map((move) => move.uci)).toEqual([
          ...scenario.prelude,
        ]);
        const analysis = recordedAnalysis(
          board.fen(),
          fixture.move,
          "w",
          scenario.ply,
          recorded.linesBefore,
          recorded.linesAfter,
        );
        const fact = selectFact(analysis.facts)!;
        expect(
          analysis.grade === "mistake" || analysis.grade === "blunder",
        ).toBe(true);
        expect(fact.kind).toBe(scenario.kind);
        expect(fact.betterMoveUci).toBe(scenario.better);
        expect(recorded.linesBefore[0]!.uci).toBe(scenario.better);
        expect(matchesEscape(fact, fixture.move, "w")).toBe(false);
        const catalog = JSON.parse(
          await readFile(
            new URL("../../src/web/i18n/en.json", import.meta.url),
            "utf8",
          ),
        ) as Record<string, string>;
        const prefix = `coach.${scenario.kind}.reveal.`;
        const keys = Object.keys(catalog)
          .filter((key) => key.startsWith(prefix))
          .sort(
            (a, b) =>
              Number(a.slice(prefix.length)) - Number(b.slice(prefix.length)),
          );
        const slots = slotsFor(fact, "w", fixture.move);
        const eligible = keys.filter((key) =>
          [...catalog[key]!.matchAll(/\{(\w+)\}/g)].every(
            (match) => slots[match[1]!] !== undefined,
          ),
        );
        expect(eligible).toEqual(keys);
        expect(eligible).toHaveLength(4);
        expect(eligible[scenario.ply % eligible.length]).toBe(
          `${prefix}${scenario.ply === 2 ? 3 : 4}`,
        );

        const played = new Chess(board.fen());
        const playedMove = played.move(fixture.move);
        const playedReply = played.move(recorded.linesAfter[0]!.uci);
        const better = new Chess(board.fen());
        const betterMove = better.move(scenario.better);
        const betterReply = better.move(recorded.linesBefore[0]!.pv[1]!);
        expect(playedMove.color).toBe("w");
        expect(betterMove.color).toBe("w");
        if (scenario.proof === "rook") {
          expect(fact.subject).toMatchObject({
            type: "r",
            color: "w",
            square: "c3",
          });
          expect(fact.betterMover).toMatchObject({
            type: "k",
            color: "w",
            square: "f4",
          });
          expect([playedReply.lan, betterReply.lan]).toEqual(["c8c3", "c8c3"]);
          expect([playedReply.captured, betterReply.captured]).toEqual([
            "r",
            "r",
          ]);
          expect(played.get("c3")).toMatchObject({ type: "q", color: "b" });
          expect(better.get("c3")).toMatchObject({ type: "q", color: "b" });
        } else if (scenario.proof === "threat") {
          expect(fact.betterMover).toMatchObject({
            type: "n",
            color: "w",
            square: "g1",
          });
          expect(fact.attacker).toMatchObject({
            type: "n",
            color: "b",
            square: "g8",
          });
          expect(fact.targets).toContainEqual({
            type: "p",
            color: "w",
            square: "e4",
          });
          expect([playedReply.lan, betterReply.lan]).toEqual(["g8f6", "g8f6"]);
          for (const position of [played, better]) {
            expect(position.get("e4")).toMatchObject({ type: "p", color: "w" });
            expect(position.get("f6")).toMatchObject({ type: "n", color: "b" });
            expect(position.attackers("e4", "b")).toContain("f6");
          }
        } else {
          expect(fact.subject).toMatchObject({
            type: "q",
            color: "w",
            square: "c8",
          });
          expect(fact.betterMover).toMatchObject({
            type: "n",
            color: "w",
            square: "b2",
          });
          expect(playedReply.lan).toBe("c3c8");
          expect(playedReply.captured).toBe("q");
          expect(betterReply.lan).toBe("c3b4");
          expect(betterReply.captured).toBeUndefined();
          expect(better.get("a8")).toMatchObject({ type: "q", color: "w" });
        }
        sans.push(playedMove.san);
        state = gameReducer(state, {
          type: "KID_MOVE",
          from: fixture.move.slice(0, 2),
          to: fixture.move.slice(2, 4),
        });
        state = gameReducer(state, {
          type: "GRADE_READY",
          ply: scenario.ply,
          turnToken: state.turnToken,
          analysis,
        });
        expect(state.phase).toBe("nudge");
        expect(state.history.map((move) => move.uci)).toEqual([
          ...scenario.prelude,
          fixture.move,
        ]);
        const profile = await freshProfile(ownServer, "owl");
        const createdResponse = await page.request.post("/api/games", {
          data: { profileId: profile.id, state: initial },
        });
        expect(createdResponse.ok()).toBe(true);
        const created = await createdResponse.json();
        const saved = await page.request.put(`/api/games/${created.id}`, {
          data: { revision: created.revision, state },
        });
        expect(saved.ok(), await saved.text()).toBe(true);
        if (locale === "zh-Hans")
          await page.addInitScript(() =>
            localStorage.setItem("pawnpal.locale", "zh-Hans"),
          );
        await pickProfile(page, locale === "en" ? "Owl" : "猫头鹰");
        await page
          .getByRole("button", {
            name: locale === "en" ? "Continue game" : "继续游戏",
          })
          .click();
        const moveList = page.getByTestId("move");
        await expect(moveList).toHaveCount(scenario.ply);
        const visibleMoves = await moveList.evaluateAll((moves) =>
          moves.map((move) =>
            (move.textContent ?? "").replace(/^\s*\d+\s*/, "").trim(),
          ),
        );
        expect(visibleMoves).toEqual(sans);
        const text = page.getByTestId("coach-text");
        await expect(text).toHaveAttribute("data-mode", "nudge");
        await expect(text).toHaveAttribute("data-fact-kind", scenario.kind);
        await page
          .getByRole("button", {
            name: locale === "en" ? "Show me" : "给我看看",
            exact: true,
          })
          .click();
        await expect(text).toHaveAttribute("data-mode", "reveal");
        await expect(text).toHaveAttribute("data-fact-kind", scenario.kind);
        await expect(
          page.locator(
            `[data-arrow-kind="better"][data-arrow-from="${betterMove.from}"][data-arrow-to="${betterMove.to}"]`,
          ),
        ).toBeVisible();
        await expect(text).toContainText(scenario.pointer);
      },
    );
  }
}
