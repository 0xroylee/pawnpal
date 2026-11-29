import { expect, test, type Page } from "@playwright/test";
import { expectOnFirstScreen } from "../helpers.js";
import { expectOnlySiteRequests, recordRequests } from "./helpers.js";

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
