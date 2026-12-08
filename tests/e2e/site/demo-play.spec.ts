import { expect, test } from "@playwright/test";
import {
  expectNoSidewaysScroll,
  phoneViewports,
  expectReplyWithinFiveSeconds,
  playMove,
} from "../helpers.js";
import { expectOnlySiteRequests, recordRequests } from "./helpers.js";

test("hides the language picker on the demo setup", async ({ page }) => {
  await page.goto("/play/");
  await expect(
    page.getByRole("heading", { name: "Let's play chess!" }),
  ).toBeVisible();
  await expect(page.getByRole("group", { name: "Language" })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "中文", exact: true }),
  ).toHaveCount(0);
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
