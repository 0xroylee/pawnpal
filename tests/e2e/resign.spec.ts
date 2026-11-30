import { expect, test } from "@playwright/test";
import { Chess } from "chess.js";
import type { ReplayRecording } from "../../src/web/engine/replayTransport.js";
import { openDevFen, playMove, startAs } from "./helpers.js";
import { loadGradingFixture, recordingFor } from "./replay.js";

test("resigning requires confirmation", async ({ page }) => {
  await startAs(page, "White");
  await page.getByRole("button", { name: "Give up" }).click();
  await expect(page.getByText("Really give up?")).toBeVisible();
  await page.getByRole("button", { name: "Keep playing" }).click();
  await expect(page.getByRole("button", { name: "Give up" })).toBeVisible();

  await page.getByRole("button", { name: "Give up" }).click();
  await page.getByRole("button", { name: "Yes, give up" }).click();
  await expect(
    page.getByRole("heading", { name: "Computer wins this game." }),
  ).toBeVisible();
  await expect(page.locator(".pp-game__live")).toContainText(
    "Computer wins this game.",
  );
});

test("resigning during the opponent delay keeps the final record unchanged", async ({
  page,
}) => {
  const fixture = loadGradingFixture("cap-missed-mate-knight-c8-e1d1");
  await page.addInitScript((recording: ReplayRecording) => {
    globalThis.__pawnpalReplay = recording;
  }, recordingFor(fixture));
  await openDevFen(page, fixture.fen, fixture.kidColor, { replay: true });
  await expect(page.locator(".pp-board")).toBeVisible();
  const clockStart = Date.now();
  await page.clock.install({ time: clockStart });
  await page.clock.pauseAt(clockStart + 1_000);
  await playMove(page, fixture.move);
  await expect(page.getByTestId("debug-grade").first()).toBeVisible();
  await expect(page.getByTestId("move")).toHaveCount(1);
  const before = JSON.parse(
    (await page.getByTestId("debug-game-record").textContent())!,
  ) as { analyses: unknown };
  const coachBefore = await page.getByTestId("coach-text").allTextContents();
  await page.getByRole("button", { name: "Give up" }).click();
  expect(await page.getByTestId("coach-text").allTextContents()).toEqual(
    coachBefore,
  );
  await page.evaluate(() => {
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (
          record.target instanceof Element &&
          record.target.closest('[data-testid="coach-text"]')
        ) {
          document.documentElement.dataset.coachAppeared = "yes";
        }
        for (const node of record.addedNodes) {
          if (
            node instanceof Element &&
            (node.matches('[data-testid="coach-text"]') ||
              node.querySelector('[data-testid="coach-text"]'))
          ) {
            document.documentElement.dataset.coachAppeared = "yes";
          }
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  await page.getByRole("button", { name: "Yes, give up" }).click();
  const result = page.getByRole("heading", {
    name: "Computer wins this game.",
  });
  await expect(result).toBeVisible();
  const record = await page.getByTestId("debug-game-record").textContent();
  const chess = new Chess(fixture.fen);
  chess.loadPgn((JSON.parse(record!) as { pgn: string }).pgn);
  expect(chess.history()).toHaveLength(1);
  expect((JSON.parse(record!) as { analyses: unknown }).analyses).toEqual(
    before.analyses,
  );
  await expect(page.getByTestId("coach-text")).toHaveCount(0);
  await page.clock.runFor(3_000);
  await expect(result).toBeVisible();
  await expect(page.getByTestId("debug-game-record")).toHaveText(record!);
  await expect(page.getByTestId("coach-text")).toHaveCount(0);
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-coach-appeared",
    "yes",
  );
});

test("keeps the guest opponent choice for another game and after reload", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Play as guest" }).click();
  const level = page.getByRole("button", { name: "Dragon" });
  await expect(page.locator("button.pp-level")).toHaveCount(8);
  await expect(level.getByRole("img", { name: "Level 8 of 8" })).toBeVisible();
  await level.click();
  await expect(level).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Black", exact: true }).click();
  await page.getByRole("button", { name: "Play!", exact: true }).click();
  await expect(page.getByTestId("move")).toHaveCount(1);
  await page.getByRole("button", { name: "Give up", exact: true }).click();
  await page.getByRole("button", { name: "Yes, give up" }).click();
  await page.getByRole("button", { name: "Play again" }).click();
  await expect(level).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await page.getByRole("button", { name: "Play as guest" }).click();
  await expect(level).toHaveAttribute("aria-pressed", "true");
});
