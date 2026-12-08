import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { once } from "node:events";
import { serve } from "@hono/node-server";
import { mockOpenAi } from "../../src/server/llm/mockOpenAi.js";

import { gameReducer } from "../../src/web/game/reducer.js";
import {
  freshProfile,
  mateInOneFen,
  openDevFen,
  playMove,
  seedGame,
} from "./helpers.js";
import { loadDetectorFixture, recordingFor } from "./replay.js";
import { isolatedTest, openHistory, seedBlunder } from "./locale-support.js";

const zh = JSON.parse(
  readFileSync(
    new URL("../../src/web/i18n/zh-Hans.json", import.meta.url),
    "utf8",
  ),
) as Record<string, string>;

async function expectPicker(page: Page, locale: "en" | "zh-Hans") {
  const chinese = locale === "zh-Hans";
  await expect(
    page.getByRole("heading", {
      name: chinese ? "谁来下棋？" : "Who's playing?",
    }),
  ).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await expect(page).toHaveTitle(
    chinese ? "Pawnpal，儿童国际象棋教练" : "Pawnpal",
  );
  await expect(
    page.getByRole("button", { name: chinese ? "中文" : "EN", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
}

for (const [browserLocale, expected] of [
  ["zh-CN", "zh-Hans"],
  ["zh-TW", "zh-Hans"],
  ["zh-Hant", "zh-Hans"],
  ["en-GB", "en"],
  ["fr", "en"],
] as const) {
  test.describe(`browser language ${browserLocale}`, () => {
    test.use({ locale: browserLocale });
    test("chooses the matching language", async ({ page }) => {
      await page.goto("/");
      await expectPicker(page, expected);
    });
  });
}

test("switches immediately and remembers the choice across pages", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await expectPicker(page, "en");
  const url = page.url();
  let loads = 0;
  page.on("load", () => loads++);
  await page.getByRole("button", { name: "中文", exact: true }).click();
  await expectPicker(page, "zh-Hans");
  await expect(page.getByRole("button", { name: "添加玩家" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "以访客身份下棋" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "关于 Pawnpal" }),
  ).toBeVisible();
  expect(page.url()).toBe(url);
  expect(loads).toBe(0);
  expect(
    await page.evaluate(() => localStorage.getItem("pawnpal.locale")),
  ).toBe("zh-Hans");
  await page.reload();
  await expectPicker(page, "zh-Hans");
  const other = await context.newPage();
  await other.goto("/");
  await expectPicker(other, "zh-Hans");
  await other.getByRole("button", { name: "EN", exact: true }).click();
  await expectPicker(other, "en");
  await expect(
    other.getByRole("button", { name: "Add a player" }),
  ).toBeVisible();
  await expect(
    other.getByRole("button", { name: "Play as guest" }),
  ).toBeVisible();
  await other.close();
});

for (const browserLocale of ["zh-CN", "en-US"] as const) {
  test.describe(`invalid storage with ${browserLocale}`, () => {
    test.use({ locale: browserLocale });
    for (const value of ["fr", "", '{"a":1}']) {
      test(`uses browser default for ${JSON.stringify(value)} and overwrites it`, async ({
        page,
      }) => {
        await page.addInitScript(
          (stored) => localStorage.setItem("pawnpal.locale", stored),
          value,
        );
        await page.goto("/");
        await expectPicker(page, browserLocale === "zh-CN" ? "zh-Hans" : "en");
        const next = browserLocale === "zh-CN" ? "en" : "zh-Hans";
        await page
          .getByRole("button", {
            name: next === "en" ? "EN" : "中文",
            exact: true,
          })
          .click();
        await expectPicker(page, next);
        expect(
          await page.evaluate(() => localStorage.getItem("pawnpal.locale")),
        ).toBe(next);
      });
    }
  });
}

test("a stored Chinese choice overrides English browser language", async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem("pawnpal.locale", "zh-Hans"),
  );
  await page.goto("/");
  await expectPicker(page, "zh-Hans");
});

test.describe("unavailable storage", () => {
  test.use({ locale: "zh-CN" });
  test("a failed read still allows the next choice to be written", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const setItem = Storage.prototype.setItem;
      Storage.prototype.getItem = () => {
        throw new Error("read blocked");
      };
      Storage.prototype.setItem = function (key, value) {
        if (key === "pawnpal.locale")
          sessionStorage.setItem("locale-write", value);
        return setItem.call(this, key, value);
      };
    });
    await page.goto("/");
    await expectPicker(page, "zh-Hans");
    await page.getByRole("button", { name: "EN", exact: true }).click();
    await expectPicker(page, "en");
    expect(await page.evaluate(() => sessionStorage["locale-write"])).toBe(
      "en",
    );
  });
  test("a throwing getter keeps the choice for this session", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get() {
          throw new Error("Storage unavailable");
        },
      });
    });
    await page.goto("/");
    await expectPicker(page, "zh-Hans");
    await page.getByRole("button", { name: "EN", exact: true }).click();
    await expectPicker(page, "en");
  });
});

// The following scenarios use a private installed-app server for their profiles.

isolatedTest(
  "switching language preserves the saved game and resumes its board",
  async ({ page, ownServer }) => {
    const profile = await freshProfile(ownServer, "fox");
    const game = await seedGame(page, profile.id, {
      fen: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1",
    });
    await page.goto("/");
    await page.getByRole("button", { name: "中文", exact: true }).click();
    expect(
      (await (await page.request.get(`/api/games/${game.id}`)).json()).revision,
    ).toBe(game.revision);
    await page.getByRole("button", { name: "狐狸", exact: true }).click();
    await page.getByRole("button", { name: "继续游戏" }).click();
    await expect(
      page.locator('[data-square="e4"] [data-piece="wP"]'),
    ).toBeVisible();
    await expect(page.locator(".pp-game__kid .pp-player__status")).toHaveText(
      "该你走了",
    );
  },
);

const san = /^(O-O(-O)?|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](=[QRBN])?)[+#]?$/;
async function expectChineseScreen(page: Page) {
  const text = await page.locator("main").evaluate((main) => {
    const selectors = [
      ".pp-segment",
      '.pp-moves ol [data-testid="move"]',
      ".pp-review__timeline button > span:first-child",
      ".pp-debug-panel",
      ".pp-debug-panel__facts",
      ...(main.querySelector("h1")?.textContent === "关于 Pawnpal"
        ? ["p", "a"]
        : []),
    ];
    const elements = [
      ...main.querySelectorAll<HTMLElement>(selectors.join(",")),
    ];
    const previous = elements.map((element) => element.style.display);
    try {
      elements.forEach((element) => {
        element.style.display = "none";
      });
      return (main as HTMLElement).innerText;
    } finally {
      elements.forEach((element, index) => {
        element.style.display = previous[index]!;
      });
    }
  });
  expect(text.replaceAll("Pawnpal", "")).not.toMatch(/\b[A-Za-z]{2,}\b/);
  for (const item of await page
    .locator('.pp-moves ol [data-testid="move"]')
    .all()) {
    const value = await item.evaluate((element) => {
      const number =
        element.querySelector(".pp-moves__number")?.textContent ?? "";
      return (element.textContent ?? "").replace(number, "").trim();
    });
    expect(value).toMatch(san);
  }
  for (const label of await page
    .locator(".pp-review__timeline button > span:first-child")
    .all())
    expect((await label.innerText()).replace(/^\d+\.\s*/, "")).toMatch(san);
}

isolatedTest(
  "installed screens and review show Chinese text with SAN moves",
  async ({ page, ownServer }) => {
    const profile = await freshProfile(ownServer, "fox");
    await seedBlunder(page, profile.id, true);
    await page.addInitScript(() =>
      localStorage.setItem("pawnpal.locale", "zh-Hans"),
    );
    await page.goto("/");
    await expectChineseScreen(page);
    await page.getByRole("button", { name: "关于 Pawnpal" }).click();
    for (const key of [
      "about.stockfish",
      "about.horsey",
      "about.artLicense",
    ] as const)
      await expect(page.getByText(zh[key], { exact: true })).toBeVisible();
    await expectChineseScreen(page);
    await page.goto("/");
    await page.getByRole("button", { name: "以访客身份下棋" }).click();
    await expect(page.getByRole("button", { name: "开始！" })).toBeVisible();
    await expectChineseScreen(page);
    const fixture = loadDetectorFixture("hanging-piece-7");
    await page.addInitScript((recording) => {
      globalThis.__pawnpalReplay = recording;
    }, recordingFor(fixture));
    await openDevFen(page, fixture.fen, fixture.kidColor, { replay: true });
    await playMove(page, fixture.move);
    await expect(page.getByTestId("coach-text")).toBeVisible();
    await expectChineseScreen(page);
    await page.getByRole("button", { name: "保留这步" }).click();
    await page.getByRole("button", { name: "认输", exact: true }).click();
    await page.getByRole("button", { name: "是的，认输" }).click();
    await expect(
      page.getByRole("heading", { name: zh["result.loss.resign"] }),
    ).toBeVisible();
    await expectChineseScreen(page);
    await openHistory(page, true);
    await page.getByRole("button", { name: "回顾这局" }).click();
    await page.getByRole("button", { name: "查看整局" }).click();
    const chips = page.locator(".pp-review__timeline .pp-grade:visible");
    expect(await chips.count()).toBeGreaterThan(0);
    const label = await chips.first().evaluate((chip) =>
      [...chip.childNodes]
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent)
        .join("")
        .trim(),
    );
    expect(["太棒了", "不错", "哎呀", "哎呀呀", "无评分"]).toContain(label);
    await expectChineseScreen(page);
  },
);

isolatedTest(
  "saved reviews follow the current language",
  async ({ page, ownServer }) => {
    const profile = await freshProfile(ownServer, "fox");
    await seedBlunder(page, profile.id, true);
    await page.goto("/");
    await page.getByRole("button", { name: "中文", exact: true }).click();
    await openHistory(page, true);
    await page.getByRole("button", { name: "回顾这局" }).click();
    const bubble = page.getByTestId("coach-text");
    await expect(bubble).toBeVisible();
    expect(await bubble.innerText()).not.toMatch(/[a-z]/i);
    await page.goto("/");
    await page.getByRole("button", { name: "EN", exact: true }).click();
    await openHistory(page, false);
    await page.getByRole("button", { name: "Review game" }).click();
    await expect(bubble).toContainText(/rook/i);
  },
);

isolatedTest(
  "history and badge dates follow the chosen language",
  async ({ page, ownServer }) => {
    const profile = await freshProfile(ownServer, "fox");
    const game = await seedGame(page, profile.id);
    expect(
      (
        await page.request.post(`/api/games/${game.id}/finish`, {
          data: {
            revision: game.revision,
            state: gameReducer(game.state, { type: "RESIGN" }),
          },
        })
      ).ok(),
    ).toBe(true);
    const games = await (
      await page.request.get(`/api/profiles/${profile.id}/games`)
    ).json();
    const badges = await (
      await page.request.get(`/api/profiles/${profile.id}/badges`)
    ).json();
    const startedAt = games.games[0].startedAt as string;
    const earnedAt = badges.find(
      (badge: { id: string }) => badge.id === "first-game",
    ).earnedAt as string;
    async function dates(locale: "en" | "zh-Hans") {
      const gameDate = page.locator(
        `.pp-library__results time[datetime="${startedAt}"]`,
      );
      const badgeDate = page.locator(
        `.pp-rewards__shelf time[datetime="${earnedAt}"]`,
      );
      const values = await page.evaluate(
        ({ startedAt, earnedAt, locale }) => [
          new Date(startedAt).toLocaleDateString(locale),
          new Date(earnedAt).toLocaleDateString(locale),
        ],
        { startedAt, earnedAt, locale },
      );
      await expect(gameDate).toHaveText(values[0]!);
      await expect(badgeDate).toHaveText(values[1]!);
      return values;
    }
    await openHistory(page, false);
    const english = await dates("en");
    await page.goto("/");
    await page.getByRole("button", { name: "中文", exact: true }).click();
    await openHistory(page, true);
    const chinese = await dates("zh-Hans");
    expect(chinese[0]).not.toBe(english[0]);
    expect(chinese[1]).not.toBe(english[1]);
  },
);

async function enableVoice(page: Page, id: string) {
  expect(
    (
      await page.request.patch(`/api/profiles/${id}/preferences`, {
        data: { voiceOn: true },
      })
    ).ok(),
  ).toBe(true);
  const profiles = await (await page.request.get("/api/profiles")).json();
  expect(
    profiles.find((profile: { id: string }) => profile.id === id).voiceOn,
  ).toBe(true);
}
async function speechStub(page: Page) {
  await page.addInitScript(() => {
    const reader = {
      getVoices: () => [{ lang: "en-US", localService: true }],
      addEventListener: () => {},
      removeEventListener: () => {},
      cancel: () => {},
      speak: (utterance: { text: string; volume: number }) => {
        const calls = JSON.parse(
          sessionStorage.getItem("speech-calls") ?? "[]",
        );
        calls.push({ text: utterance.text, volume: utterance.volume });
        sessionStorage.setItem("speech-calls", JSON.stringify(calls));
      },
    };
    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      value: reader,
    });
    Object.defineProperty(window, "SpeechSynthesisUtterance", {
      configurable: true,
      value: class {
        volume = 1;
        constructor(public text: string) {}
      },
    });
  });
}
async function speechCalls(
  page: Page,
): Promise<Array<{ text: string; volume: number }>> {
  return page.evaluate(() =>
    JSON.parse(sessionStorage.getItem("speech-calls") ?? "[]"),
  );
}

isolatedTest(
  "Chinese Play, reward, review and replay paths make no speech calls",
  async ({ browser, ownServer }) => {
    const setup = await browser.newContext({
      baseURL: ownServer,
      locale: "zh-CN",
    });
    const page = await setup.newPage();
    try {
      await speechStub(page);
      await page.addInitScript(() =>
        localStorage.setItem("pawnpal.voiceOn", "true"),
      );
      await page.goto("/");
      await page.getByRole("button", { name: "以访客身份下棋" }).click();
      await page.getByRole("button", { name: "开始！" }).click();
      await expect(page.locator(".pp-board")).toBeVisible();
      expect(await speechCalls(page)).toEqual([]);
      const rewardProfile = await freshProfile(ownServer, "fox");
      await enableVoice(page, rewardProfile.id);
      await seedGame(page, rewardProfile.id, { fen: mateInOneFen });
      await page.goto("/");
      await page.getByRole("button", { name: "狐狸", exact: true }).click();
      await page.getByRole("button", { name: "继续游戏" }).click();
      await playMove(page, "a1a8");
      await expect(
        page.getByRole("heading", { name: zh["result.win.checkmate"] }),
      ).toBeVisible();
      await expect(page.locator('ul[aria-live="polite"] li')).toHaveCount(3);
      expect(await speechCalls(page)).toEqual([]);
      const reviewProfile = await freshProfile(ownServer, "owl");
      await enableVoice(page, reviewProfile.id);
      await seedBlunder(page, reviewProfile.id, true);
      await openHistory(page, true, "猫头鹰");
      await page.getByRole("button", { name: "回顾这局" }).click();
      await expect(page.getByTestId("coach-text")).toBeVisible();
      expect(await page.getByTestId("coach-text").innerText()).not.toMatch(
        /[a-z]/i,
      );
      await expect(page.locator(".pp-bubble__voice")).toHaveCount(0);
      expect(await speechCalls(page)).toEqual([]);
      const fixture = loadDetectorFixture("hanging-piece-7");
      await page.addInitScript((recording) => {
        globalThis.__pawnpalReplay = recording;
      }, recordingFor(fixture));
      await openDevFen(page, fixture.fen, fixture.kidColor, { replay: true });
      await playMove(page, fixture.move);
      await expect(page.getByTestId("coach-text")).toBeVisible();
      await expect(page.locator(".pp-feedback__voice")).toHaveCount(0);
      expect(await speechCalls(page)).toEqual([]);
    } finally {
      await setup.close();
    }
  },
);

isolatedTest(
  "English speech announces rewards and records the unlock separately",
  async ({ browser, ownServer }) => {
    const context = await browser.newContext({
      baseURL: ownServer,
      locale: "en-US",
    });
    const page = await context.newPage();
    try {
      await speechStub(page);
      const profile = await freshProfile(ownServer, "fox");
      await enableVoice(page, profile.id);
      await seedGame(page, profile.id, { fen: mateInOneFen });
      await page.goto("/");
      await page.getByRole("button", { name: "Fox", exact: true }).click();
      await page.getByRole("button", { name: "Continue game" }).click();
      await playMove(page, "a1a8");
      await expect(
        page.getByRole("heading", { name: "You win by checkmate!" }),
      ).toBeVisible();
      await expect
        .poll(async () =>
          (await speechCalls(page)).some(
            (call) =>
              call.volume === 1 &&
              call.text.includes("New badge! First checkmate"),
          ),
        )
        .toBe(true);
      expect(
        (await speechCalls(page)).some(
          (call) => call.volume === 0 && call.text === "Pip",
        ),
      ).toBe(true);
    } finally {
      await context.close();
    }
  },
);

isolatedTest(
  "Chinese skips the configured coach model while English rewords",
  async ({ browser, ownServer, ownHome }) => {
    const requests: Array<"cli" | "game" | "probe"> = [];
    const mock = mockOpenAi({
      models: ["local-model"],
      replies: [
        { text: "Move your knight somewhere safe." },
        { text: "Take another look." },
      ],
    });
    const server = serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (request) => {
        const body = await request.clone().text();
        requests.push(
          !new URL(request.url).pathname.endsWith("/chat/completions")
            ? "probe"
            : body.includes("a child aged 8")
              ? "cli"
              : "game",
        );
        return mock.app.fetch(request);
      },
    });
    if (!server.listening) await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Mock did not bind");
    const chinese = await browser.newContext({
      baseURL: ownServer,
      locale: "zh-CN",
    });
    const english = await browser.newContext({
      baseURL: ownServer,
      locale: "en-US",
    });
    try {
      await promisify(execFile)(
        process.execPath,
        [
          "bin/pawnpal.js",
          "coach",
          "--url",
          `http://127.0.0.1:${address.port}/v1`,
          "--model",
          "local-model",
        ],
        { env: { ...process.env, PAWNPAL_HOME: ownHome } },
      );
      const page = await chinese.newPage();
      const profile = await freshProfile(ownServer, "fox");
      await seedBlunder(page, profile.id, false);
      const posted: string[] = [];
      chinese.on("request", (request) => {
        if (
          request.method() === "POST" &&
          new URL(request.url()).pathname === "/api/coach/rephrase"
        )
          posted.push(request.url());
      });
      const status = page.waitForResponse((response) =>
        response.url().endsWith("/api/coach/status"),
      );
      await page.goto("/");
      expect(await (await status).json()).toMatchObject({
        enabled: true,
        paused: false,
      });
      await page.getByRole("button", { name: "狐狸", exact: true }).click();
      await page.getByRole("button", { name: "继续游戏" }).click();
      await expect(page.getByTestId("coach-text")).toHaveAttribute(
        "data-source",
        "template",
      );
      expect(await page.getByTestId("coach-text").innerText()).not.toMatch(
        /[a-z]/i,
      );
      expect(posted).toEqual([]);
      expect(requests.filter((kind) => kind === "game")).toHaveLength(0);
      const englishPage = await english.newPage();
      const englishStatus = englishPage.waitForResponse((response) =>
        response.url().endsWith("/api/coach/status"),
      );
      await englishPage.goto("/");
      expect(await (await englishStatus).json()).toMatchObject({
        enabled: true,
        paused: false,
      });
      await englishPage
        .getByRole("button", { name: "Fox", exact: true })
        .click();
      await englishPage.getByRole("button", { name: "Continue game" }).click();
      await expect(englishPage.getByTestId("coach-text")).toHaveAttribute(
        "data-source",
        "llm",
      );
      expect(requests.filter((kind) => kind === "game")).toHaveLength(1);
    } finally {
      await chinese.close();
      await english.close();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        if ("closeAllConnections" in server) server.closeAllConnections();
      });
    }
  },
);
