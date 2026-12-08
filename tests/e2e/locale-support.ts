import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { gradeMove } from "../../src/web/coach/grade.js";
import {
  buildContext,
  runDetectors,
} from "../../src/web/coach/detectors/index.js";
import { gameReducer } from "../../src/web/game/reducer.js";
import { seedGame, startServer, stopServer } from "./helpers.js";
import { loadDetectorFixture } from "./replay.js";

export const isolatedTest = test.extend<{ ownServer: string; ownHome: string }>(
  {
    ownHome: async ({ browserName }, use) => {
      void browserName;
      const home = await mkdtemp(join(tmpdir(), "pawnpal-locale-"));
      try {
        await use(home);
      } finally {
        await rm(home, { recursive: true, force: true });
      }
    },
    ownServer: async ({ ownHome }, use) => {
      const server = await startServer(ownHome);
      try {
        await use(server.url);
      } finally {
        await stopServer(server.child, "SIGTERM");
      }
    },
    baseURL: async ({ ownServer }, use) => {
      await use(ownServer);
    },
  },
);

export async function seedBlunder(
  page: Page,
  profileId: string,
  finish: boolean,
) {
  const fixture = loadDetectorFixture("hanging-piece-7");
  const game = await seedGame(page, profileId, {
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
  return game;
}

export async function openHistory(
  page: Page,
  chinese: boolean,
  animal = chinese ? "狐狸" : "Fox",
) {
  await page.goto("/");
  await page.getByRole("button", { name: animal, exact: true }).click();
  await page
    .getByRole("button", { name: chinese ? "游戏记录" : "Game history" })
    .click();
}
