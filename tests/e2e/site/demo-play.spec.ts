import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

import {
  expectNoSidewaysScroll,
  phoneViewports,
  expectReplyWithinFiveSeconds,
  playMove,
} from "../helpers.js";
import { expectOnlySiteRequests, recordRequests } from "./helpers.js";

const zh = JSON.parse(
  readFileSync(
    new URL("../../../src/web/i18n/zh-Hans.json", import.meta.url),
    "utf8",
  ),
) as Record<string, string>;

test("plays the demo in Chinese", async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem("pawnpal.locale", "zh-Hans"),
  );
  const requests = recordRequests(page);
  await page.goto("/play/");
  await expect(
    page.getByRole("button", { name: "中文", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("button", { name: zh["friends.play"] }),
  ).toBeVisible();
  await page.getByRole("button", { name: zh["setup.play"] }).click();
  await expect(page.locator(".pp-board")).toBeVisible();
  await playMove(page, "e2e4");
  const grade = page.locator('tr[data-ply="1"] [data-testid="debug-grade"]');
  await expect
    .poll(async () => grade.textContent(), { timeout: 8_000 })
    .toMatch(
      new RegExp(
        `^(${[zh["debug.gradeBest"], zh["debug.gradeGood"], zh["debug.gradeInaccuracy"], zh["debug.gradeMistake"], zh["debug.gradeBlunder"]].join("|")})$`,
      ),
    );
  let released = false;
  await expect
    .poll(
      async () => {
        const keep = page.getByRole("button", {
          name: zh["coach.keepMove"],
          exact: true,
        });
        if (!released && (await keep.isVisible())) {
          released = true;
          await keep.click();
        }
        return page.getByTestId("move").count();
      },
      { timeout: 5_000 },
    )
    .toBe(2);
  await page.getByRole("button", { name: zh["game.giveUp"] }).click();
  await page.getByRole("button", { name: zh["game.yesGiveUp"] }).click();
  await expect(
    page.getByRole("heading", { name: zh["result.loss.resign"] }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: zh["result.getPawnpal"] }),
  ).toHaveAttribute("href", "/#install");
  expectOnlySiteRequests(requests, page);
});

test("opens the demo on the color and level picker with no profiles or parent settings", async ({
  page,
}) => {
  await page.goto("/play/");
  await expect(
    page.getByRole("heading", { name: "Let's play chess!" }),
  ).toBeVisible();
  await expect(page.locator("button.pp-level")).toHaveCount(8);
  await expect(page.getByRole("button", { name: "Play!" })).toBeEnabled();
  for (const name of [
    "Play as guest",
    "Add a player",
    "Parent settings",
    "Back",
    "Game history",
  ])
    await expect(page.getByRole("button", { name, exact: true })).toHaveCount(
      0,
    );
  await expect(page.getByText("Who's playing?")).toHaveCount(0);
});

test("grades a move with threaded Stockfish and calls no server", async ({
  page,
}) => {
  const requests = recordRequests(page);
  await page.goto("/play/");
  await page.getByRole("button", { name: "Play!" }).click();
  const board = page.locator(".pp-board");
  await expect(board).toHaveAttribute("data-engine-build", "lite");
  await expect(page.evaluate(() => crossOriginIsolated)).resolves.toBe(true);

  await playMove(page, "e2e4");
  await expect(
    page.locator('tr[data-ply="1"] [data-testid="debug-grade"]'),
  ).toHaveText(/^(best|good|inaccuracy|mistake|blunder)$/, { timeout: 8_000 });
  await expectReplyWithinFiveSeconds(page, 0);

  expect(
    requests.some((url) => url.endsWith(".wasm")),
    "the engine's requests are recorded",
  ).toBe(true);
  expectOnlySiteRequests(requests, page);
});

for (const viewport of phoneViewports) {
  test(`the picker fits a phone at ${viewport.width}×${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto("/play/");
    await expect(
      page.getByRole("heading", { name: "Let's play chess!" }),
    ).toBeVisible();
    const play = (await page
      .getByRole("button", { name: "Play!" })
      .boundingBox())!;
    const rail = (await page.locator(".pp-setup__play").boundingBox())!;
    expect(play.height).toBeCloseTo(56, 0);
    expect(Math.abs(play.width - rail.width)).toBeLessThanOrEqual(1.5);
    const xs = await page
      .locator("button.pp-level")
      .evaluateAll((items) =>
        items.map((item) => Math.round(item.getBoundingClientRect().x)),
      );
    expect(xs).toHaveLength(8);
    expect(new Set(xs).size).toBe(2);
    for (const name of [
      "Play as guest",
      "Add a player",
      "Parent settings",
      "Back",
      "Game history",
    ])
      await expect(page.getByRole("button", { name, exact: true })).toHaveCount(
        0,
      );
    await expect(page.getByText("Who's playing?")).toHaveCount(0);
    await expectNoSidewaysScroll(page);
  });
}
