import { expect, test, type Page } from "@playwright/test";
import { ensureProfile, pickProfile, playMove, seedGame } from "./helpers.js";
import { loadDetectorFixture } from "./replay.js";

async function continueAndWaitForSave(page: Page, name: string, id: string) {
  await pickProfile(page, name);
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/games/${id}`) &&
      response.request().method() === "PUT" &&
      response.ok(),
  );
  await page.getByRole("button", { name: "Continue game" }).click();
  await saved;
  await expect(
    page.getByRole("button", { name: "Hint", exact: true }),
  ).toBeEnabled();
}

test("a stale tab cannot overwrite a newer game", async ({ page, context }) => {
  const profile = await ensureProfile(page, "owl");
  const fixture = loadDetectorFixture("missed-fork-1");
  const game = await seedGame(page, profile.id, {
    fen: fixture.fen,
    ...(profile.activeGameId
      ? { replaceActiveGameId: profile.activeGameId }
      : {}),
  });
  const stale = await context.newPage();
  await continueAndWaitForSave(stale, "Owl", game.id);
  await continueAndWaitForSave(page, "Owl", game.id);
  await playMove(page, fixture.move);
  await expect(page.getByTestId("coach-text")).toHaveAttribute(
    "data-mode",
    "nudge",
  );
  await expect(page.getByText("Game saved", { exact: true })).toBeVisible();
  const saved = await (await page.request.get(`/api/games/${game.id}`)).json();
  await playMove(stale, "a1b1");
  await expect(
    stale.getByRole("status").filter({ hasText: "Couldn't save the game" }),
  ).toBeVisible();
  // Pip may also nudge a1b1 with its own Try again, so look in the save area.
  await expect(
    stale
      .locator(".pp-library__save")
      .getByRole("button", { name: "Try again", exact: true }),
  ).toBeVisible();
  const after = await (await page.request.get(`/api/games/${game.id}`)).json();
  expect(after).toEqual(saved);
  await stale.close();
});
