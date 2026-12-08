import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

import {
  expectNoSidewaysScroll,
  phoneViewports,
  scrollIntoViewLikeAKid,
  openDevFen,
  mateInOneFen,
  playMove,
  expectOnFirstScreen,
} from "../helpers.js";
import { expectOnlySiteRequests, recordRequests } from "./helpers.js";

const zh = JSON.parse(
  readFileSync(
    new URL("../../../src/web/i18n/zh-Hans.json", import.meta.url),
    "utf8",
  ),
) as Record<string, string>;

async function giveUp(page: Page) {
  await page.goto("/play/");
  await page.getByRole("button", { name: "Play!" }).click();
  await expect(page.locator(".pp-board")).toBeVisible();
  await page.getByRole("button", { name: "Give up" }).click();
  await page.getByRole("button", { name: "Yes, give up" }).click();
  await expect(
    page.getByRole("heading", { name: "Computer wins this game." }),
  ).toBeVisible();
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 768, height: 1024 },
]) {
  test(`ends a demo game with Play again and a link to install at ${viewport.width}×${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const requests = recordRequests(page);
    await giveUp(page);

    const stars = page.getByRole("img", { name: "1 out of 3 stars" });
    const playAgain = page.getByRole("button", { name: "Play again" });
    const install = page.getByRole("link", {
      name: "Get Pawnpal for your computer",
    });
    await expect(install).toHaveAttribute("href", "/#install");
    await expectOnFirstScreen(page, [stars, playAgain, install]);
    const [againBox, installBox] = await Promise.all([
      playAgain.boundingBox(),
      install.boundingBox(),
    ]);
    expect(installBox!.height).toBeGreaterThanOrEqual(60);
    expect(installBox!.y, "side by side").toBe(againBox!.y);
    await expect(page.getByRole("button", { name: "Home" })).toHaveCount(0);
    await expect(
      page.getByText(/Game saved|Saving game|Couldn't save/),
    ).toHaveCount(0);

    await playAgain.click();
    await expect(
      page.getByRole("heading", { name: "Let's play chess!" }),
    ).toBeVisible();
    expectOnlySiteRequests(requests, page);
  });
}

test("the install link opens the landing page at the install command", async ({
  page,
}) => {
  await giveUp(page);
  await page
    .getByRole("link", { name: "Get Pawnpal for your computer" })
    .click();
  await expect(page).toHaveURL(/\/#install$/);
  const install = page.getByRole("region", {
    name: "Get Pawnpal for your computer",
  });
  await expect(install.locator("code")).toBeInViewport();
});

test("Home in a demo game goes back to the color and level picker", async ({
  page,
}) => {
  await page.goto("/play/");
  await page.getByRole("button", { name: "Play!" }).click();
  await expect(page.locator(".pp-board")).toBeVisible();
  await page.getByRole("button", { name: "Home" }).click();
  await expect(
    page.getByRole("heading", { name: "Let's play chess!" }),
  ).toBeVisible();
  await expect(page.getByText("Who's playing?")).toHaveCount(0);
});

async function phoneResult(page: Page, firstScreen: boolean) {
  const main = page.getByRole("button", {
    name: "Let's look at your game with Pip",
  });
  const again = page.getByRole("button", { name: "Play again" });
  const install = page.getByRole("link", {
    name: "Get Pawnpal for your computer",
  });
  await expect(install).toHaveAttribute("href", "/#install");
  const m = (await main.boundingBox())!;
  const stats = (await page.locator(".pp-result .pp-stats").boundingBox())!;
  const a = (await again.boundingBox())!;
  const i = (await install.boundingBox())!;
  const group = (await page.locator(".pp-result__secondary").boundingBox())!;
  expect(m.height).toBeCloseTo(56, 0);
  expect(Math.abs(m.width - stats.width)).toBeLessThanOrEqual(1.5);
  for (const b of [a, i]) {
    expect(b.height).toBeCloseTo(48, 0);
    expect(Math.abs(b.width - group.width)).toBeLessThanOrEqual(1.5);
  }
  expect(i.y).toBeGreaterThanOrEqual(a.y + a.height);
  if (firstScreen) await expectOnFirstScreen(page, [main, again, install]);
  else
    for (const item of [main, again, install]) {
      await scrollIntoViewLikeAKid(page, item);
    }
  await expectNoSidewaysScroll(page);
  await expect(page.getByRole("button", { name: "Home" })).toHaveCount(0);
  await expect(
    page.getByText(/Game saved|Saving game|Couldn't save/),
  ).toHaveCount(0);
}
for (const viewport of phoneViewports) {
  test(`ends a demo game on a phone at ${viewport.width}×${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const requests = recordRequests(page);
    await giveUp(page);
    const stars = page.getByRole("img", { name: "1 out of 3 stars" });
    await expect(stars).toBeVisible();
    if (viewport.width === 390) await expectOnFirstScreen(page, [stars]);
    await phoneResult(page, viewport.width === 390);
    expectOnlySiteRequests(requests, page);
  });
}
test("a checkmate win in the demo fits a 390×844 phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openDevFen(page, mateInOneFen, "w", { path: "/play/" });
  await playMove(page, "a1a8");
  await expect(
    page.getByRole("heading", { name: "You win by checkmate!" }),
  ).toBeVisible();
  const stars = page.getByRole("img", { name: "3 out of 3 stars" });
  await expectOnFirstScreen(page, [stars]);
  await expect(page.locator(".pp-result .pp-stat")).toHaveText(
    [/^Great moves\s*1$/, /^Moves\s*1$/],
    { timeout: 10_000 },
  );
  await phoneResult(page, true);
});

test("shows a Chinese demo result and install link", async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem("pawnpal.locale", "zh-Hans"),
  );
  const requests = recordRequests(page);
  await openDevFen(page, mateInOneFen, "w", { path: "/play/" });
  await playMove(page, "a1a8");
  await expect(
    page.getByRole("heading", { name: zh["result.win.checkmate"] }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: zh["game.playAgain"] }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: zh["result.getPawnpal"] }),
  ).toHaveAttribute("href", "/#install");
  expectOnlySiteRequests(requests, page);
});
