import { expect, test } from "@playwright/test";
import { expectReplyWithinFiveSeconds, playMove } from "../helpers.js";
import {
  advanceClock,
  createInvite,
  friendSizes,
  joinInvite,
  twoPhones,
  withPrivateServer,
} from "./helpers.js";

test("friend entry and computer play stay private", async ({
  browser,
  baseURL,
}, testInfo) => {
  for (const viewport of friendSizes(testInfo)) {
    const phones = await twoPhones(browser, baseURL!, viewport);
    try {
      const page = await phones.host.newPage();
      const requests: string[] = [];
      page.on("request", (request) =>
        requests.push(new URL(request.url()).pathname),
      );
      await page.goto("/play/");
      const entry = page.getByRole("button", { name: "Play a friend" });
      await expect(entry).toBeVisible();
      await entry.click();
      await expect(
        page.getByRole("heading", { name: "Play a friend" }),
      ).toBeVisible();
      await expect(
        page.getByText(
          "Pick your animal. Your friend will see it, not your name.",
        ),
      ).toBeVisible();
      const homeBox = (await page
        .getByRole("button", { name: "Home" })
        .boundingBox())!;
      expect(homeBox.x).toBeLessThanOrEqual(24);
      expect(homeBox.width).toBeGreaterThanOrEqual(48);
      const invite = page.getByRole("button", { name: "Invite a friend" });
      const code = page.getByRole("button", { name: "I have a code" });
      await expect(invite).toBeDisabled();
      await expect(code).toBeDisabled();
      await expect(page.locator(".pp-friend-start__pip")).toBeVisible();
      const columns = await page
        .locator(".pp-friend-start__animals button")
        .evaluateAll((tiles) =>
          tiles.map((tile) => Math.round(tile.getBoundingClientRect().x)),
        );
      expect(new Set(columns).size).toBe(3);
      for (const name of [
        "Fox",
        "Bear",
        "Owl",
        "Cat",
        "Frog",
        "Tiger",
        "Panda",
        "Rabbit",
        "Penguin",
      ])
        await expect(
          page.getByRole("button", { name, exact: true }),
        ).toBeVisible();
      for (const name of ["Koala", "Dog", "Mouse"])
        await expect(
          page.getByRole("button", { name, exact: true }),
        ).toHaveCount(0);
      await page.getByRole("button", { name: "Fox", exact: true }).click();
      await expect(invite).toBeEnabled();
      await expect(code).toBeEnabled();
      await invite.click();
      const gateBack = (await page
        .getByRole("button", { name: "Back" })
        .boundingBox())!;
      expect(gateBack.x).toBeLessThanOrEqual(24);
      expect(gateBack.width).toBeGreaterThanOrEqual(48);
      await page.getByRole("button", { name: "Back" }).click();
      await page.getByRole("button", { name: "I have a code" }).click();
      const codeBack = (await page
        .getByRole("button", { name: "Back" })
        .boundingBox())!;
      expect(codeBack.x).toBeLessThanOrEqual(24);
      expect(codeBack.width).toBeGreaterThanOrEqual(48);
      await page.getByRole("button", { name: "Back" }).click();
      await page.getByRole("button", { name: "Home" }).click();
      await expect(
        page.getByRole("heading", { name: "Let's play chess!" }),
      ).toBeVisible();
      await page.getByRole("button", { name: "Play!" }).click();
      await expect(page.locator(".pp-board")).toBeVisible();
      await playMove(page, "e2e4");
      await expectReplyWithinFiveSeconds(page, 0);
      expect(requests.filter((path) => path.startsWith("/api/"))).toEqual([]);
    } finally {
      await phones.close();
    }
  }
});

test("missing or expired saved games return to the guest picker", async ({
  browser,
}) => {
  await withPrivateServer(async (baseURL) => {
    const phones = await twoPhones(browser, baseURL, {
      width: 390,
      height: 844,
    });
    try {
      const host = await createInvite(phones.host.request);
      const guest = await joinInvite(phones.guest.request, host.code);
      const fresh = await phones.host.newPage();
      const requests: string[] = [];
      fresh.on("request", (request) => {
        const path = new URL(request.url()).pathname;
        if (path.startsWith("/api/")) requests.push(path);
      });
      await fresh.goto(`/play/?game=${guest.gameId}`);
      await expect(
        fresh.getByRole("heading", { name: "Let's play chess!" }),
      ).toBeVisible();
      await expect(fresh.locator(".pp-friend-start")).toHaveCount(0);
      expect(requests).toEqual([]);
      await advanceClock(phones.host.request, guest.gameId, 3_780_001);
      await phones.guest.addInitScript(({ gameId, secret }) => {
        localStorage.setItem(
          `pawnpal.friend.${gameId}`,
          JSON.stringify({ secret, round: 1, analyses: {} }),
        );
      }, guest);
      const returning = await phones.guest.newPage();
      const response = returning.waitForResponse(
        (result) =>
          new URL(result.url()).pathname ===
            `/api/friends/games/${guest.gameId}` && result.status() === 404,
      );
      await returning.goto(`/play/?game=${guest.gameId}`);
      await response;
      await expect(
        returning.getByRole("heading", { name: "Let's play chess!" }),
      ).toBeVisible();
      await expect(returning.locator(".pp-friend-start")).toHaveCount(0);
      await expect(returning).toHaveURL(/\/play\/\s*$/);
      await expect
        .poll(() =>
          returning.evaluate(
            (id) => localStorage.getItem(`pawnpal.friend.${id}`),
            guest.gameId,
          ),
        )
        .toBeNull();
    } finally {
      await phones.close();
    }
  });
});
