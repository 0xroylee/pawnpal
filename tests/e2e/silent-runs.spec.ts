import { expect, test } from "@playwright/test";
import { openMissedFork, playMove } from "./helpers.js";

// A test run must not speak through the computer's speakers. Every Chrome
// project starts without the Web Speech API (playwright.config.ts), so the
// lines Pip would read aloud have no voice to play through. The game goes on
// as it does on a computer with no English voice.
test("shows Pip's nudge without a speech voice and without page errors", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const { miss } = await openMissedFork(page);
  expect(
    await page.evaluate(() => ({
      speechSynthesis: typeof window.speechSynthesis,
      utterance: typeof window.SpeechSynthesisUtterance,
    })),
    "the browser has no speech API to speak with",
  ).toEqual({ speechSynthesis: "undefined", utterance: "undefined" });

  await playMove(page, miss);
  const panel = page.locator('.pp-feedback[data-mode="nudge"]');
  await expect(panel.getByTestId("coach-text")).not.toBeEmpty();
  await expect(
    panel.getByRole("button", { name: "Turn on Pip's voice" }),
  ).toHaveCount(0);
  expect(errors).toEqual([]);
});
