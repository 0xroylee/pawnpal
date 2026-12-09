import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { serve } from "@hono/node-server";
import { Chess } from "chess.js";
import { expect, test, type Page } from "@playwright/test";
import { mockOpenAi } from "../../src/server/llm/mockOpenAi.js";
import { gameReducer, initialGame } from "../../src/web/game/reducer.js";
import {
  freshProfile,
  openDevFen,
  pickProfile,
  startServer,
  stopServer,
} from "./helpers.js";
import { loadDetectorFixture, recordingFor } from "./replay.js";
import { recordedAnalysis } from "./coach-review-support.js";
import { selectFact } from "../../src/web/coach/detectors/priority.js";

const isolated = test.extend<{ ownServer: { url: string; home: string } }>({
  ownServer: async ({ browserName }, use) => {
    void browserName;
    const home = await mkdtemp(join(tmpdir(), "pawnpal-promotion-"));
    const server = await startServer(home);
    try {
      await use({ url: server.url, home });
    } finally {
      await stopServer(server.child, "SIGTERM");
      await rm(home, { recursive: true, force: true });
    }
  },
  baseURL: async ({ ownServer }, use) => {
    await use(ownServer.url);
  },
});

async function expectMessageFits(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  const text = page.getByTestId("coach-text");
  const textBox = (await text.boundingBox())!;
  const bubble = page.locator(".pp-feedback:visible, .pp-bubble:visible");
  const bubbleBox = (await bubble.boundingBox())!;
  expect(textBox.x).toBeGreaterThanOrEqual(bubbleBox.x);
  expect(textBox.y).toBeGreaterThanOrEqual(bubbleBox.y);
  expect(textBox.x + textBox.width).toBeLessThanOrEqual(
    bubbleBox.x + bubbleBox.width + 1,
  );
  expect(textBox.y + textBox.height).toBeLessThanOrEqual(
    bubbleBox.y + bubbleBox.height + 1,
  );
  expect(
    await text.evaluate((element) => ({
      width: element.scrollWidth - element.clientWidth,
      height: element.scrollHeight - element.clientHeight,
    })),
  ).toEqual({ width: 0, height: 0 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBeLessThanOrEqual(1);
}

const queen = [
  { ply: 1, fen: "4k3/6Pr/8/8/8/8/8/K7 w - - 1 2", prelude: [] },
  { ply: 2, fen: "4k3/6P1/7r/8/8/8/8/K7 b - - 0 1", prelude: ["h6h7"] },
  {
    ply: 3,
    fen: "4k3/6P1/7r/8/8/8/8/1K6 w - - 0 1",
    prelude: ["b1a1", "h6h7"],
  },
  {
    ply: 4,
    fen: "4k3/6Pr/8/8/8/8/8/1K6 b - - 0 1",
    prelude: ["e8d8", "b1a1", "d8e8"],
  },
];
const cases = [
  ...queen.map((item) => ({
    ...item,
    id: "promotion-fork-queen",
    promoted: "q",
    word: ["queen", "后"],
  })),
  {
    ply: 1,
    fen: "8/4k1P1/7q/8/8/4b3/PP6/K7 w - - 0 1",
    prelude: [],
    id: "promotion-fork-knight",
    promoted: "n",
    word: ["knight", "马"],
  },
  {
    ply: 1,
    fen: "4k3/8/4q3/5N2/8/8/4P3/5R1K w - - 0 1",
    prelude: [],
    id: "missed-fork-e2e-1",
    promoted: undefined,
    word: ["knight", "马"],
  },
];

for (const locale of ["en", "zh-Hans"] as const) {
  for (const scenario of cases) {
    isolated(
      `${locale} full fork messages: ${scenario.id} at ply ${scenario.ply}`,
      async ({ page, ownServer }) => {
        await page.setViewportSize(
          scenario.ply % 2
            ? { width: 1280, height: 800 }
            : { width: 768, height: 1024 },
        );
        const fixture = loadDetectorFixture(scenario.id);
        const lines = fixture.recorded!.white;
        let state = gameReducer(initialGame(), {
          type: "NEW_GAME",
          kidColor: "w",
          fen: scenario.fen,
        });
        const initial = state;
        for (const uci of scenario.prelude) {
          if (new Chess(state.fen).turn() === "w") {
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
        expect(state.fen.split(" ").slice(0, 4)).toEqual(
          fixture.fen.split(" ").slice(0, 4),
        );
        const analysis = recordedAnalysis(
          state.fen,
          fixture.move,
          "w",
          scenario.ply,
          lines.linesBefore,
          lines.linesAfter,
        );
        const fact = selectFact(analysis.facts)!;
        expect(fact.kind).toBe("missed-fork");
        const betterBoard = new Chess(state.fen);
        const better = betterBoard.move(fact.betterMoveUci!);
        if (scenario.promoted) {
          expect(better.promotion).toBe(scenario.promoted);
          expect(betterBoard.get(better.to)?.type).toBe(scenario.promoted);
          expect(fact.betterMover?.type).toBe("p");
          for (const target of fact.targets!)
            expect(betterBoard.attackers(target.square, "w")).toContain(
              better.to,
            );
        }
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
        const profile = await freshProfile(ownServer.url, "owl");
        const createdResponse = await page.request.post("/api/games", {
          data: { profileId: profile.id, state: initial },
        });
        expect(createdResponse.ok()).toBe(true);
        const game = await createdResponse.json();
        const saved = await page.request.put(`/api/games/${game.id}`, {
          data: { revision: game.revision, state },
        });
        expect(saved.ok()).toBe(true);
        await page.addInitScript(
          (locale) => localStorage.setItem("pawnpal.locale", locale),
          locale,
        );
        const requests: {
          mode: string;
          templateText: string;
          fact: unknown;
        }[] = [];
        page.on("request", (request) => {
          if (new URL(request.url()).pathname === "/api/coach/rephrase")
            requests.push(request.postDataJSON());
        });
        const referenceCase =
          locale === "en" && scenario.promoted === "q" && scenario.ply === 2;
        const model = referenceCase
          ? mockOpenAi({
              replies: [
                { text: "Move your knight somewhere safe." },
                { status: 500 },
                { status: 500 },
                { status: 500 },
              ],
            })
          : undefined;
        const mockServer = model
          ? serve({ hostname: "127.0.0.1", port: 0, fetch: model.app.fetch })
          : undefined;
        try {
          if (mockServer) {
            if (!mockServer.listening) await once(mockServer, "listening");
            const address = mockServer.address();
            if (!address || typeof address === "string")
              throw new Error("Mock did not bind");
            await promisify(execFile)(
              process.execPath,
              [
                "bin/pawnpal.js",
                "coach",
                "--url",
                `http://127.0.0.1:${address.port}/v1`,
                "--model",
                "mock-model",
              ],
              { env: { ...process.env, PAWNPAL_HOME: ownServer.home } },
            );
          }
          await pickProfile(page, locale === "en" ? "Owl" : "猫头鹰");
          await page
            .getByRole("button", {
              name: locale === "en" ? "Continue game" : "继续游戏",
            })
            .click();
          const text = page.getByTestId("coach-text");
          await expect(text).toHaveAttribute("data-mode", "nudge");
          if (scenario.promoted)
            await expect(text).toHaveText(
              locale === "en"
                ? "Look for a move that attacks your opponent's pieces at once."
                : "找一步同时攻击对方棋子的走法。",
            );
          await page
            .getByRole("button", {
              name: locale === "en" ? "Show me" : "给我看看",
              exact: true,
            })
            .click();
          const word = scenario.word[locale === "en" ? 0 : 1]!;
          const late =
            locale === "en"
              ? [
                  `You had a chance to fork the opponent's pieces with your ${word}.`,
                  `Your ${word} could have won material with a fork then.`,
                  `Earlier your ${word} had a chance to fork two pieces.`,
                ]
              : [
                  `刚才你的${word}有机会双重攻击对方的棋子。`,
                  `你的${word}刚才能用双重攻击赚子。`,
                  `先前你的${word}有机会同时攻击两个棋子。`,
                ];
          const explanation =
            locale === "en"
              ? [
                  `Your ${word} could have forked two of the opponent's pieces.`,
                  `A fork with your ${word} could have won material.`,
                  `Before that move, your ${word} could have forked two pieces.`,
                  `There was a fork your ${word} could have played.`,
                ]
              : [
                  `你的${word}刚才能同时攻击对方的两个棋子。`,
                  `刚才你的${word}可以用双重攻击赚子。`,
                  `走这步前，你的${word}能同时攻击两个棋子。`,
                  `原来你的${word}刚才有双重攻击的机会。`,
                ];
          const reveals =
            locale === "en"
              ? [
                  `Promote your pawn to a ${word} to start the fork.`,
                  `Your pawn can become a ${word} and attack two pieces.`,
                  `Try promoting to a ${word} to fork two pieces.`,
                  `This promotion makes a ${word} that attacks two pieces at once.`,
                ]
              : [
                  `把你的兵升变成${word}，开始双重攻击。`,
                  `你的兵可以升变成${word}，同时攻击两个棋子。`,
                  `试试升变成${word}，同时攻击两个棋子。`,
                  `这次升变得到的${word}会同时攻击两个棋子。`,
                ];
          const reveal = scenario.promoted
            ? reveals[scenario.ply % 4]!
            : locale === "en"
              ? "Use your knight to attack two of the opponent's pieces."
              : "用你的马同时攻击对方的两个棋子。";
          await expect(text).toHaveAttribute("data-mode", "reveal");
          await expect(text).toHaveText(`${late[scenario.ply % 3]} ${reveal}`);
          await expectMessageFits(page);
          if (referenceCase) {
            await expect
              .poll(() => requests.filter((r) => r.mode === "reveal").length)
              .toBe(1);
            expect(requests.find((r) => r.mode === "reveal")).toEqual({
              fact,
              mode: "reveal",
              templateText:
                "You had a chance to fork the opponent's pieces with your pawn. Move your pawn to a safe square.",
              kidColor: "w",
              language: "en",
            });
            await expect(text).toHaveAttribute("data-source", "template");
          }
          const latest = await (
            await page.request.get(`/api/games/${game.id}`)
          ).json();
          const finished = gameReducer(
            gameReducer(state, { type: "KEEP_MOVE" }),
            { type: "RESIGN" },
          );
          const result = await page.request.post(
            `/api/games/${game.id}/finish`,
            { data: { revision: latest.revision, state: finished } },
          );
          expect(result.ok(), await result.text()).toBe(true);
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
          await expect(page.locator(".pp-review")).toBeVisible();
          await expect(text).toHaveText(
            `${explanation[scenario.ply % 4]} ${reveal}`,
          );
          await expectMessageFits(page);
          if (referenceCase) {
            await expect
              .poll(() => requests.filter((r) => r.mode === "explain").length)
              .toBe(1);
            expect(
              requests.find((r) => r.mode === "explain")?.templateText,
            ).toBe(
              "Your pawn could have forked two of the opponent's pieces. Move your pawn to a safe square.",
            );
          }
          if (locale === "zh-Hans") expect(requests).toHaveLength(0);
        } finally {
          if (mockServer)
            await new Promise<void>((resolve) => {
              mockServer.close(() => resolve());
              if ("closeAllConnections" in mockServer)
                mockServer.closeAllConnections();
            });
        }
      },
    );
  }
}

for (const locale of ["en", "zh-Hans"] as const) {
  for (const id of ["promotion-fork-queen", "promotion-fork-knight"]) {
    test(`${locale} promotion hints keep the resulting piece hidden: ${id}`, async ({
      page,
    }) => {
      const fixture = loadDetectorFixture(id);
      await page.setViewportSize(
        id.endsWith("queen")
          ? { width: 1280, height: 800 }
          : { width: 768, height: 1024 },
      );
      await page.addInitScript(
        ({ locale, recording }) => {
          localStorage.setItem("pawnpal.locale", locale);
          globalThis.__pawnpalReplay = recording;
        },
        { locale, recording: recordingFor(fixture) },
      );
      await openDevFen(page, fixture.fen, fixture.kidColor, { replay: true });
      await page
        .getByRole("button", {
          name: locale === "en" ? "Hint" : "提示",
          exact: true,
        })
        .click();
      const text = page.getByTestId("coach-text");
      await expect(text).toHaveAttribute("data-mode", "hint1");
      await expect(text).toContainText(locale === "en" ? "pawn" : "兵");
      await page
        .getByRole("button", {
          name: locale === "en" ? "More help" : "更多提示",
          exact: true,
        })
        .click();
      await expect(text).toHaveAttribute("data-mode", "hint2");
      await expect(text).toHaveText(
        locale === "en"
          ? "Find a fork that attacks two opposing pieces."
          : "找找能同时攻击两个棋子的走法。",
      );
      await expect(page.locator('[data-arrow-kind="better"]')).toHaveCount(0);
      await expectMessageFits(page);
    });
  }
}
