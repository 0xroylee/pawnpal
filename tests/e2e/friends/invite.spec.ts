import { expect, test } from "@playwright/test";
import { expectNoSidewaysScroll } from "../helpers.js";
import {
  advanceClock,
  createInvite,
  friendSizes,
  twoPhones,
  withPrivateServer,
} from "./helpers.js";

for (const sharing of [true, false]) {
  test(`creates and ${sharing ? "shares" : "copies"} an invite after the grown-up check`, async ({
    browser,
  }, testInfo) => {
    await withPrivateServer(async (baseURL) => {
      for (const viewport of friendSizes(testInfo)) {
        const phones = await twoPhones(browser, baseURL!, viewport);
        try {
          await phones.host.addInitScript((enabled) => {
            Object.defineProperty(navigator, "share", {
              configurable: true,
              value: enabled
                ? async (data: ShareData) => {
                    (window as unknown as { shared: ShareData }).shared = data;
                  }
                : undefined,
            });
            Object.defineProperty(navigator, "clipboard", {
              configurable: true,
              value: {
                writeText: async (text: string) => {
                  (window as unknown as { copied: string }).copied = text;
                },
              },
            });
          }, sharing);
          const host = await phones.host.newPage();
          const requests: string[] = [];
          host.on("request", (request) => {
            const path = new URL(request.url()).pathname;
            if (path.startsWith("/api/"))
              requests.push(`${request.method()} ${path}`);
          });
          await host.goto("/play/");
          await host.getByRole("button", { name: "Play a friend" }).click();
          await host.getByRole("button", { name: "Fox", exact: true }).click();
          await host.getByRole("button", { name: "Invite a friend" }).click();
          await expect(
            host.getByRole("heading", { name: "Grown-ups only" }),
          ).toBeVisible();
          await expect(host.locator("input")).toHaveCount(0);
          await expect(host.locator(".pp-friend-gate__question")).toHaveText(
            /^[6-9] × [6-9] = \?$/,
          );
          const question = (await host
            .locator(".pp-friend-gate__question")
            .textContent())!;
          const match = /([6-9]) × ([6-9]) = \?/.exec(question)!;
          expect(match).not.toBeNull();
          const answer = String(Number(match[1]) * Number(match[2]));
          await expect(host.locator(".pp-friend-gate__answer")).toHaveText(
            "__",
          );
          await host
            .getByRole("button", { name: answer[0], exact: true })
            .click();
          await expect(host.locator(".pp-friend-gate__answer")).toHaveText(
            `${answer[0]}_`,
          );
          await host.getByRole("button", { name: "Delete" }).click();
          await expectNoSidewaysScroll(host);
          const wrong = answer === "99" ? "98" : "99";
          for (const digit of wrong)
            await host
              .getByRole("button", { name: digit, exact: true })
              .click();
          await expect(host.locator(".pp-friend-gate__answer")).toHaveText(
            "__",
          );
          await expect(host.locator(".pp-friend-gate__question")).toHaveText(
            question,
          );
          expect(requests).toEqual([]);
          for (const digit of answer)
            await host
              .getByRole("button", { name: digit, exact: true })
              .click();
          await expect(
            host.getByRole("heading", { name: "Your invite is ready" }),
          ).toBeVisible();
          expect(requests[0]).toBe("POST /api/friends/invites");
          await expect(
            host.getByText("Waiting for your friend..."),
          ).toBeVisible();
          const slots = host.locator(".pp-friend-share__code span");
          await expect(slots).toHaveCount(6);
          const boxes = await slots.evaluateAll((nodes) =>
            nodes.map((node) => {
              const box = node.getBoundingClientRect();
              return {
                x: box.x,
                y: box.y,
                width: box.width,
                height: box.height,
              };
            }),
          );
          for (const box of boxes) {
            expect(box.width).toBeCloseTo(46, 0);
            expect(box.height).toBeCloseTo(60, 0);
          }
          for (let i = 1; i < boxes.length; i++)
            expect(boxes[i]!.x).toBeGreaterThanOrEqual(
              boxes[i - 1]!.x + boxes[i - 1]!.width,
            );
          const cancel = (await host
            .getByRole("button", { name: "Cancel" })
            .boundingBox())!;
          expect(viewport.width - cancel.x - cancel.width).toBeLessThanOrEqual(
            24,
          );
          expect(cancel.y).toBeLessThanOrEqual(24);
          const card = (await host
            .locator(".pp-friend-share__card")
            .boundingBox())!;
          const waiting = (await host
            .locator(".pp-friend-share__waiting")
            .boundingBox())!;
          expect(waiting.y).toBeGreaterThanOrEqual(card.y + card.height);
          expect(cancel.y + cancel.height).toBeLessThanOrEqual(card.y);
          const dots = host.locator(".pp-friend-share__dots i");
          await expect(dots).toHaveCount(3);
          const animation = await dots.evaluateAll((nodes) =>
            nodes.map((node) => getComputedStyle(node).animationName),
          );
          expect(animation.every((name) => name !== "none")).toBe(true);
          await expectNoSidewaysScroll(host);
          await expect(host.locator(".pp-friend-share__code")).toHaveText(
            /^\d{3} \d{3}$/,
          );
          const grouped = (await host
            .locator(".pp-friend-share__code")
            .textContent())!;
          expect(grouped).toMatch(/^\d{3} \d{3}$/);
          await host
            .getByRole("button", {
              name: sharing ? "Share invite" : "Copy link",
            })
            .click();
          const link = new URL(
            `/play/?invite=${grouped.replace(" ", "")}`,
            baseURL,
          ).href;
          if (sharing) {
            await expect
              .poll(() =>
                host.evaluate(
                  () => (window as unknown as { shared: ShareData }).shared,
                ),
              )
              .toEqual({
                url: link,
                text: `Play chess with me on Pawnpal! Code ${grouped}`,
              });
          } else {
            await expect(
              host.getByRole("button", { name: "Copied" }),
            ).toBeVisible();
            expect(
              await host.evaluate(
                () => (window as unknown as { copied: string }).copied,
              ),
            ).toBe(link);
            await expect(
              host.getByRole("button", { name: "Copy link" }),
            ).toBeVisible({ timeout: 4000 });
          }
          await host.getByRole("button", { name: "Cancel" }).click();
          await expect(
            host.getByRole("heading", { name: "Play a friend" }),
          ).toBeVisible();
          const guest = await phones.guest.newPage();
          await guest.goto(link);
          await expect(guest.getByRole("alert")).toHaveText(
            "That code didn't work. Check it with your friend.",
          );
        } finally {
          await phones.close();
        }
      }
    });
  });
}

test("Back retires a pending invite creation", async ({ browser }) => {
  await withPrivateServer(async (url) => {
    const phones = await twoPhones(browser, url, { width: 390, height: 844 });
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let observed = () => {};
    const received = new Promise<void>((resolve) => {
      observed = resolve;
    });
    let delivered = () => {};
    const finished = new Promise<void>((resolve) => {
      delivered = resolve;
    });
    try {
      const page = await phones.host.newPage();
      // Pass through the genuine response, delaying delivery without changing it.
      await page.route("**/api/friends/invites", async (route) => {
        const response = await route.fetch();
        observed();
        await gate;
        await route.fulfill({ response });
        delivered();
      });
      await page.goto("/play/");
      await page.getByRole("button", { name: "Play a friend" }).click();
      await page.getByRole("button", { name: "Fox", exact: true }).click();
      await page.getByRole("button", { name: "Invite a friend" }).click();
      await expect(page.locator(".pp-friend-gate__question")).toHaveText(
        /^[6-9] × [6-9] = \?$/,
      );
      const question = (await page
        .locator(".pp-friend-gate__question")
        .textContent())!;
      const match = /([6-9]) × ([6-9]) = \?/.exec(question)!;
      for (const digit of String(Number(match[1]) * Number(match[2])))
        await page.getByRole("button", { name: digit, exact: true }).click();
      await received;
      await page.getByRole("button", { name: "Back" }).click();
      await expect(
        page.getByRole("heading", { name: "Play a friend" }),
      ).toBeVisible();
      release();
      await finished;
      await expect(
        page.getByRole("heading", { name: "Play a friend" }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "Your invite is ready" }),
      ).toHaveCount(0);
    } finally {
      release();
      await phones.close();
    }
  });
});

test("an offline create explains the failure and allows a retry", async ({
  browser,
}) => {
  await withPrivateServer(async (url) => {
    const phones = await twoPhones(browser, url, { width: 390, height: 844 });
    try {
      const page = await phones.host.newPage();
      await page.goto("/play/");
      await page.getByRole("button", { name: "Play a friend" }).click();
      await page.getByRole("button", { name: "Fox", exact: true }).click();
      await page.getByRole("button", { name: "Invite a friend" }).click();
      await expect(page.locator(".pp-friend-gate__question")).toHaveText(
        /^[6-9] × [6-9] = \?$/,
      );
      const question = (await page
        .locator(".pp-friend-gate__question")
        .textContent())!;
      const match = /([6-9]) × ([6-9]) = \?/.exec(question)!;
      const answer = String(Number(match[1]) * Number(match[2]));
      await phones.host.setOffline(true);
      for (const digit of answer)
        await page.getByRole("button", { name: digit, exact: true }).click();
      await expect(page.getByRole("alert")).toHaveText(
        "Something went wrong. Try again.",
      );
      await phones.host.setOffline(false);
      for (const digit of answer)
        await page.getByRole("button", { name: digit, exact: true }).click();
      await expect(
        page.getByRole("heading", { name: "Your invite is ready" }),
      ).toBeVisible();
    } finally {
      await phones.close();
    }
  });
});

test("an expired waiting invite cannot be shared and returns to the picker", async ({
  browser,
}) => {
  await withPrivateServer(async (url) => {
    const phones = await twoPhones(browser, url, { width: 390, height: 844 });
    try {
      const page = await phones.host.newPage();
      await page.goto("/play/");
      await page.getByRole("button", { name: "Play a friend" }).click();
      await page.getByRole("button", { name: "Fox", exact: true }).click();
      await page.getByRole("button", { name: "Invite a friend" }).click();
      await expect(page.locator(".pp-friend-gate__question")).toHaveText(
        /^[6-9] × [6-9] = \?$/,
      );
      const question = (await page
        .locator(".pp-friend-gate__question")
        .textContent())!;
      const match = /([6-9]) × ([6-9]) = \?/.exec(question)!;
      for (const digit of String(Number(match[1]) * Number(match[2])))
        await page.getByRole("button", { name: digit, exact: true }).click();
      await expect(
        page.getByRole("heading", { name: "Your invite is ready" }),
      ).toBeVisible();
      await expect(page).toHaveURL(/[?&]game=[a-f0-9]{32}(?:&|$)/);
      const gameId = new URL(page.url()).searchParams.get("game");
      if (gameId === null) throw new Error("Invite URL is missing its game ID");
      await advanceClock(phones.host.request, gameId, 86_400_001);
      await expect(page.getByRole("alert")).toHaveText(
        "This invite has expired.",
        { timeout: 10000 },
      );
      await expect(page.locator(".pp-friend-share__code")).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: /Share invite|Copy link/ }),
      ).toHaveCount(0);
      await page.getByRole("button", { name: "Play a friend" }).click();
      await expect(
        page.getByRole("heading", { name: "Play a friend" }),
      ).toBeVisible();
    } finally {
      await phones.close();
    }
  });
});

test("restoring a waiting invite shows reconnecting when offline", async ({
  browser,
}) => {
  await withPrivateServer(async (url) => {
    const phones = await twoPhones(browser, url, { width: 390, height: 844 });
    try {
      const invite = await createInvite(phones.host.request);
      await phones.host.addInitScript((game) => {
        localStorage.setItem(
          `pawnpal.friend.${game.gameId}`,
          JSON.stringify({
            secret: game.secret,
            round: game.view.round,
            code: game.code,
            analyses: {},
          }),
        );
      }, invite);
      const page = await phones.host.newPage();
      let release = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let observed = () => {};
      const received = new Promise<void>((resolve) => {
        observed = resolve;
      });
      // Delay the real request without altering its response.
      await page.route(
        `**/api/friends/games/${invite.gameId}*`,
        async (route) => {
          observed();
          await gate;
          await route.continue();
        },
      );
      await page.goto(`/play/?game=${invite.gameId}`);
      await received;
      await phones.host.setOffline(true);
      release();
      await expect(page.getByRole("status")).toHaveText("Reconnecting...", {
        timeout: 10000,
      });
      await expect(
        page.getByRole("button", { name: "Fox", exact: true }),
      ).toHaveCount(0);
    } finally {
      await phones.close();
    }
  });
});

test("failed cancellation can be retried after reconnecting", async ({
  browser,
}) => {
  await withPrivateServer(async (url) => {
    const phones = await twoPhones(browser, url, { width: 390, height: 844 });
    try {
      const invite = await createInvite(phones.host.request);
      await phones.host.addInitScript((game) => {
        localStorage.setItem(
          `pawnpal.friend.${game.gameId}`,
          JSON.stringify({
            secret: game.secret,
            round: game.view.round,
            code: game.code,
            analyses: {},
          }),
        );
      }, invite);
      const host = await phones.host.newPage();
      await host.goto(`/play/?game=${invite.gameId}`);
      await expect(
        host.getByRole("heading", { name: "Your invite is ready" }),
      ).toBeVisible();
      await phones.host.setOffline(true);
      await host.getByRole("button", { name: "Cancel" }).click();
      await expect(host.getByRole("alert")).toHaveText(
        "Something went wrong. Try again.",
      );
      await expect(host.locator(".pp-friend-share__code")).toBeVisible();
      await phones.host.setOffline(false);
      await host.getByRole("button", { name: "Cancel" }).click();
      await expect(
        host.getByRole("heading", { name: "Play a friend" }),
      ).toBeVisible();
      const guest = await phones.guest.newPage();
      await guest.goto(`/play/?invite=${invite.code}`);
      await expect(guest.getByRole("alert")).toHaveText(
        "That code didn't work. Check it with your friend.",
      );
    } finally {
      await phones.close();
    }
  });
});
