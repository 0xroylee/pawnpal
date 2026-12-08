import { expect, type Page } from "@playwright/test";
import { freshProfile, openDevFen, playMove } from "./helpers.js";
import { loadDetectorFixture, recordingFor } from "./replay.js";
import { isolatedTest, openHistory, seedBlunder } from "./locale-support.js";

async function fits(page: Page) {
  const problems = await page.locator("main").evaluate((main) => {
    const errors: string[] = [];
    for (const element of main.querySelectorAll<HTMLElement>(
      "button, .pp-tile",
    )) {
      if (!element.getClientRects().length) continue;
      if (
        element.scrollWidth > element.clientWidth ||
        element.scrollHeight > element.clientHeight
      )
        errors.push(`overflow: ${element.innerText}`);
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (!node.textContent?.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) {
          if (rect.width > element.getBoundingClientRect().width - 4)
            errors.push(`text width: ${element.innerText}`);
        }
      }
    }
    if (document.documentElement.scrollWidth > window.innerWidth)
      errors.push("sideways scroll");
    return errors;
  });
  expect(problems).toEqual([]);
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
]) {
  isolatedTest(
    `Chinese screens fit at ${viewport.width}×${viewport.height}`,
    async ({ page, ownServer }) => {
      await page.setViewportSize(viewport);
      const profile = await freshProfile(ownServer, "fox");
      await seedBlunder(page, profile.id, true);
      await page.addInitScript(() =>
        localStorage.setItem("pawnpal.locale", "zh-Hans"),
      );
      await page.goto("/");
      await expect(
        page.getByRole("heading", { name: "谁来下棋？" }),
      ).toBeVisible();
      await fits(page);
      await page.getByRole("button", { name: "以访客身份下棋" }).click();
      await fits(page);
      const fixture = loadDetectorFixture("hanging-piece-7");
      await page.addInitScript((recording) => {
        globalThis.__pawnpalReplay = recording;
      }, recordingFor(fixture));
      await openDevFen(page, fixture.fen, fixture.kidColor, { replay: true });
      await playMove(page, fixture.move);
      await expect(page.getByTestId("coach-text")).toBeVisible();
      await fits(page);
      await page.getByRole("button", { name: "保留这步" }).click();
      await page.getByRole("button", { name: "认输", exact: true }).click();
      await page.getByRole("button", { name: "是的，认输" }).click();
      await expect(
        page.getByRole("heading", { name: "电脑赢了这局。" }),
      ).toBeVisible();
      await fits(page);
      await openHistory(page, true);
      await expect(
        page.getByRole("button", { name: "回顾这局" }),
      ).toBeVisible();
      await fits(page);
      await page.getByRole("button", { name: "回顾这局" }).click();
      await expect(
        page.getByRole("heading", { name: "对局回顾", exact: true }),
      ).toBeVisible();
      await fits(page);
    },
  );
}
