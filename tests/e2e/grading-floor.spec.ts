import { expect, test, type Page } from "@playwright/test";
import type { ReplayRecording } from "../../src/web/engine/replayTransport.js";
import {
  expectReplyWithinFiveSeconds,
  openDevFen,
  playMove,
} from "./helpers.js";
import { loadGradingFixture, recordingFor } from "./replay.js";

async function openFixture(page: Page, id: string) {
  const fixture = loadGradingFixture(id);
  await page.addInitScript((recording: ReplayRecording) => {
    globalThis.__pawnpalReplay = recording;
  }, recordingFor(fixture));
  await openDevFen(page, fixture.fen, fixture.kidColor, { replay: true });
  await expect(page.locator(".pp-board")).toBeVisible();
  return fixture;
}

async function grade(page: Page) {
  const text = await page.getByTestId("debug-game-record").textContent();
  return (
    JSON.parse(text ?? "{}") as { analyses?: Record<string, { grade: string }> }
  ).analyses?.["1"]?.grade;
}

test("speaks when a rook is lost in a lopsided game", async ({ page }) => {
  const fixture = await openFixture(page, "floor-losing-rook-hang-a7");
  await playMove(page, fixture.move);
  await expect(page.locator('.pp-feedback[data-mode="nudge"]')).toBeVisible();
  await expect(page.locator(".pp-grade--bigoops")).toBeVisible();
  await page.getByRole("button", { name: "Keep my move" }).click();
  await expect.poll(() => grade(page)).toBe("blunder");
});

test("stays quiet after a capped missed mate", async ({ page }) => {
  const fixture = await openFixture(page, "cap-missed-mate-knight-c8-e1d1");
  await page.evaluate(() => {
    const seen = { value: false };
    Object.assign(window, { __floorCoachSeen: seen });
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="coach-text"]'))
        seen.value = true;
    }).observe(document.body, { childList: true, subtree: true });
  });
  await playMove(page, fixture.move);
  await expectReplyWithinFiveSeconds(page, 0);
  await expect.poll(() => grade(page)).toBe("inaccuracy");
  expect(
    await page.evaluate(
      () =>
        (window as Window & { __floorCoachSeen?: { value: boolean } })
          .__floorCoachSeen?.value,
    ),
  ).toBe(false);
});
