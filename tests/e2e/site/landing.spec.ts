import { readFileSync } from "node:fs";
import { expect, test, type Locator } from "@playwright/test";

import {
  expectNoSidewaysScroll,
  phoneViewports,
  expectOnFirstScreen,
} from "../helpers.js";
import { expectOnlySiteRequests, recordRequests } from "./helpers.js";

const zh = JSON.parse(
  readFileSync(
    new URL("../../../src/web/i18n/zh-Hans.json", import.meta.url),
    "utf8",
  ),
) as Record<string, string>;

test("shows the Chinese landing and shares the choice with the demo", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const requests = recordRequests(page);
  await page.goto("/");
  await page.getByRole("button", { name: "中文", exact: true }).click();
  const hero = page.locator(".pp-landing__hero");
  await expect(
    hero.getByRole("button", { name: "中文", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    hero.getByRole("heading", { name: zh["site.heading"] }),
  ).toBeVisible();
  await expect(hero).toContainText(zh["site.tagline"]);
  await expect(hero).toContainText(zh["site.lead"]);
  await expect(page).toHaveTitle(zh["site.title"]);
  const install = page.getByRole("region", { name: zh["site.install.title"] });
  await expect(install.locator("code")).toHaveText("npx pawnpal");
  await install.getByRole("button", { name: zh["site.install.copy"] }).click();
  await expect(
    page.evaluate(() => navigator.clipboard.readText()),
  ).resolves.toBe("npx pawnpal");
  const privacy = page.getByRole("region", { name: zh["site.privacy.title"] });
  for (const key of [
    "site.privacy.noAccount",
    "site.privacy.demo",
    "site.privacy.app",
    "site.privacy.host",
    "site.privacy.friends",
    "site.privacy.friendsKeeps",
  ] as const) {
    await expect(privacy).toContainText(zh[key]);
  }
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 768, height: 1024 },
    ...phoneViewports,
  ]) {
    await page.setViewportSize(viewport);
    await expectNoSidewaysScroll(page);
  }
  await page.reload();
  await expect(
    hero.getByRole("button", { name: "中文", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const secondPage = await context.newPage();
  await secondPage.goto("/play/");
  await expect(
    secondPage.getByRole("button", { name: zh["setup.play"] }),
  ).toBeVisible();
  await secondPage.close();
  await page.goto("/play/");
  await expect(
    page.getByRole("button", { name: zh["setup.play"] }),
  ).toBeVisible();
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "EN", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  expectOnlySiteRequests(requests, page);
});

async function box(locator: Locator) {
  const measured = await locator.boundingBox();
  expect(measured, "the element is rendered").not.toBeNull();
  return measured!;
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 768, height: 1024 },
]) {
  test(`shows Pawnpal, the demo link and the install command at ${viewport.width}×${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const requests = recordRequests(page);
    await page.goto("/");
    await expect(page).toHaveTitle("Pawnpal, a chess coach for kids");

    const title = page.getByRole("heading", { level: 1, name: "Pawnpal" });
    const tryDemo = page.getByRole("link", { name: "Try the demo" });
    await expect(tryDemo).toHaveAttribute("href", "/play/");
    await expectOnFirstScreen(page, [title, tryDemo]);
    expect((await box(tryDemo)).height).toBeGreaterThanOrEqual(72);

    const install = page.getByRole("region", {
      name: "Get Pawnpal for your computer",
    });
    const command = install.locator("code");
    const copy = install.getByRole("button", { name: "Copy command" });
    await expect(command).toHaveText("npx pawnpal");
    const card = await box(install);
    for (const part of [command, copy]) {
      const inside = await box(part);
      expect(inside.x).toBeGreaterThanOrEqual(card.x);
      expect(inside.x + inside.width).toBeLessThanOrEqual(card.x + card.width);
    }
    expect((await box(copy)).height).toBeGreaterThanOrEqual(60);

    const main = await box(page.getByRole("main"));
    expect(main.width).toBeLessThanOrEqual(960);
    expect(
      Math.abs(main.x - (viewport.width - main.x - main.width)),
      "the column is centered",
    ).toBeLessThanOrEqual(1);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      "nothing scrolls sideways",
    ).toBe(viewport.width);

    await expect(
      page.getByRole("region", { name: "What your kid gets" }),
    ).toBeVisible();
    await expect(page.getByRole("region", { name: "Privacy" })).toContainText(
      "saves no games",
    );
    await expect(
      page.getByRole("region", { name: "Credits and licenses" }),
    ).toBeVisible();
    expectOnlySiteRequests(requests, page);
  });
}

test("the install section does not mention a PIN", async ({ page }) => {
  await page.goto("/#install");
  const install = page.getByRole("region", {
    name: "Get Pawnpal for your computer",
  });
  await expect(install).toBeVisible();
  await expect(install).not.toContainText(/\bPIN\b/i);
});

test("explains friend game privacy", async ({ page }) => {
  await page.goto("/");
  const privacy = page.getByRole("region", { name: "Privacy" });
  await expect(privacy).toContainText(
    "The demo runs in your browser tab and saves no games. It only remembers the level, sound, read-aloud and language choices in this browser. Stockfish runs on your device, not on a server.",
  );
  await expect(privacy).toContainText(
    "Friend games use a small Pawnpal server to pass moves between the two phones. It receives each player's animal, the moves of the game, a few numbers about each phone's connection delay during the game, and the usual request details such as IP address. It never receives a name, a game history or anything Pip says.",
  );
  await expect(privacy).toContainText(
    "The server deletes a friend game within an hour after it ends, every invite 24 hours after it was made, and the connection numbers within five minutes.",
  );
});

test("copies the install command", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await page.getByRole("button", { name: "Copy command" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  await expect(
    page.evaluate(() => navigator.clipboard.readText()),
  ).resolves.toBe("npx pawnpal");
});

test("opens the demo from Try the demo", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Try the demo" }).click();
  await expect(page).toHaveURL(/\/play\/$/);
  await expect(
    page.getByRole("heading", { name: "Let's play chess!" }),
  ).toBeVisible();
});

test("serves every license the credits link to", async ({ page }) => {
  await page.goto("/");
  const links = page
    .getByRole("region", { name: "Credits and licenses" })
    .getByRole("link");
  const hrefs = await links.evaluateAll((anchors) =>
    anchors.map((anchor) => anchor.getAttribute("href") ?? ""),
  );
  expect(hrefs).toEqual([
    "https://github.com/0xroylee/pawnpal",
    "/licenses/LICENSE.txt",
    "/licenses/THIRD_PARTY_NOTICES.txt",
    "/licenses/horsey/LICENSE.md",
    "/licenses/nunito/OFL-Nunito.txt",
  ]);
  const expected = [
    "GNU GENERAL PUBLIC LICENSE",
    "Pawnpal third-party notices",
    "CC BY-NC-SA 4.0",
    "SIL OPEN FONT LICENSE",
  ];
  for (const [index, href] of hrefs.slice(1).entries()) {
    const response = await page.request.get(href);
    expect(response.status(), href).toBe(200);
    expect(await response.text(), href).toContain(expected[index]);
  }
});

for (const viewport of phoneViewports) {
  test(`shows Pawnpal, the demo link and the install command on a phone at ${viewport.width}×${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const requests = recordRequests(page);
    await page.goto("/");
    await expect(page).toHaveTitle("Pawnpal, a chess coach for kids");
    const title = page.getByRole("heading", { level: 1, name: "Pawnpal" });
    const demo = page.getByRole("link", { name: "Try the demo" });
    if (viewport.width < viewport.height)
      await expectOnFirstScreen(page, [title, demo]);
    else await demo.scrollIntoViewIfNeeded();
    const group = await box(page.locator(".pp-landing__actions"));
    const first = await box(demo);
    expect(first.height).toBeCloseTo(56, 0);
    expect(Math.abs(first.width - group.width)).toBeLessThanOrEqual(1.5);
    expect(
      await demo.evaluate(
        (e) =>
          e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight,
      ),
    ).toBe(true);
    const second = await box(
      page.getByRole("link", { name: "Get Pawnpal", exact: true }),
    );
    expect(second.height).toBeCloseTo(48, 0);
    expect(Math.abs(second.width - group.width)).toBeLessThanOrEqual(1.5);
    expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
    const install = page.getByRole("region", {
      name: "Get Pawnpal for your computer",
    });
    const card = await box(install);
    const code = install.locator("code");
    const copy = install.getByRole("button", { name: "Copy command" });
    for (const part of [code, copy]) {
      const b = await box(part);
      expect(b.x).toBeGreaterThanOrEqual(card.x);
      expect(b.x + b.width).toBeLessThanOrEqual(card.x + card.width);
    }
    expect(await code.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(
      true,
    );
    expect((await box(copy)).height).toBeCloseTo(48, 0);
    const main = await box(page.getByRole("main"));
    expect(main.width).toBeLessThanOrEqual(viewport.width);
    expect(
      Math.abs(main.x - (viewport.width - main.x - main.width)),
    ).toBeLessThanOrEqual(1);
    await expectNoSidewaysScroll(page);
    expectOnlySiteRequests(requests, page);
  });
}

for (const viewport of [
  { width: 360, height: 640 },
  { width: 390, height: 844 },
]) {
  test(`Chinese landing hero fits the first screen at ${viewport.width}×${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.addInitScript(() =>
      localStorage.setItem("pawnpal.locale", "zh-Hans"),
    );
    await page.goto("/");
    const hero = page.locator(".pp-landing__hero");
    const picker = hero.getByRole("group", { name: zh["locale.pick"] });
    await expectOnFirstScreen(page, [
      hero.getByRole("heading", { name: "Pawnpal" }),
      hero.getByRole("link", { name: zh["site.try"] }),
      picker,
    ]);
    const pipBox = await hero.locator(".pp-landing__pip").boundingBox();
    const pickerBox = await picker.boundingBox();
    expect(pipBox).not.toBeNull();
    expect(pickerBox).not.toBeNull();
    expect(pickerBox!.x + pickerBox!.width).toBeLessThanOrEqual(pipBox!.x);
    for (const button of await picker.getByRole("button").all()) {
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    }
    await expectNoSidewaysScroll(page);
  });
}
