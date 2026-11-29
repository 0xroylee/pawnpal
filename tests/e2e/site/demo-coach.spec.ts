import { expect, test } from "@playwright/test";
import type { ReplayRecording } from "../../../src/web/engine/replayTransport.js";
import { openDevFen, playMove } from "../helpers.js";
import { loadDetectorFixture, recordingFor } from "../replay.js";
import { expectOnlySiteRequests, recordRequests } from "./helpers.js";

test("Pip explains a hanging rook in the demo with the built-in wording", async ({
  page,
}) => {
  const requests = recordRequests(page);
  const fixture = loadDetectorFixture("hanging-piece-7");
  await page.addInitScript((replay: ReplayRecording) => {
    globalThis.__pawnpalReplay = replay;
  }, recordingFor(fixture));
  await openDevFen(page, fixture.fen, fixture.kidColor, {
    replay: true,
    path: "/play/",
  });
  await expect(page.locator(".pp-board")).toBeVisible();

  await playMove(page, fixture.move);
  const message = page.locator(
    '[data-testid="coach-text"][data-fact-kind="hanging-piece"]',
  );
  await expect(message).toBeVisible({ timeout: 8_000 });
  await expect(message).toHaveAttribute("data-mode", "nudge");
  await page.getByRole("button", { name: "Keep my move" }).click();
  await expect(message).toHaveAttribute("data-mode", "explain");
  await expect(message).toContainText(/\brook\b/i);
  await expect(message).not.toContainText("Pip is thinking");
  expectOnlySiteRequests(requests, page);
});
