import {
  expect,
  test,
  type BrowserContext,
  type Request,
} from "@playwright/test";
import { playMove } from "../helpers.js";
import {
  advanceClock,
  createInvite,
  friendSizes,
  gameView,
  joinInvite,
  leave,
  rematch,
  resign,
  twoPhones,
  withPrivateServer,
} from "./helpers.js";

test("both phones resume the invite, game, draw offer and result without leaking private data", async ({
  browser,
}, testInfo) => {
  for (const viewport of friendSizes(testInfo))
    await withPrivateServer(async (url) => {
      const phones = await twoPhones(browser, url, viewport);
      const requests: { request: Request; other: string }[] = [];
      const record = (context: BrowserContext, other: string) =>
        context.on("request", (request) => requests.push({ request, other }));
      record(phones.host, "owl");
      record(phones.guest, "fox");
      try {
        const host = await phones.host.newPage();
        await host.goto("/play/");
        await host.getByRole("button", { name: "Play a friend" }).click();
        await host.getByRole("button", { name: "Fox", exact: true }).click();
        await host.getByRole("button", { name: "Invite a friend" }).click();
        await expect(host.locator(".pp-friend-gate__question")).toHaveText(
          /^[6-9] × [6-9] = \?$/,
        );
        const question = /([6-9]) × ([6-9]) = \?/.exec(
          (await host.locator(".pp-friend-gate__question").textContent())!,
        )!;
        for (const digit of String(Number(question[1]) * Number(question[2])))
          await host.getByRole("button", { name: digit, exact: true }).click();
        await expect(
          host.getByRole("heading", { name: "Your invite is ready" }),
        ).toBeVisible();
        const codeSlots = host.locator(".pp-friend-share__code");
        await expect(codeSlots).toHaveText(/^\d{3} \d{3}$/);
        const code = (await codeSlots.textContent())!.replace(" ", "");
        await expect
          .poll(() => new URL(host.url()).searchParams.get("game"))
          .toBeTruthy();
        const gameId = new URL(host.url()).searchParams.get("game")!;
        await expect
          .poll(() =>
            host.evaluate(
              (id) => localStorage.getItem(`pawnpal.friend.${id}`),
              gameId,
            ),
          )
          .toBeTruthy();
        await host.reload();
        await expect(
          host.getByRole("heading", { name: "Your invite is ready" }),
        ).toBeVisible();
        await expect(codeSlots).toHaveText(
          `${code.slice(0, 3)} ${code.slice(3)}`,
        );

        const guest = await phones.guest.newPage();
        await guest.goto(`/play/?invite=${code}`);
        await guest.getByRole("button", { name: "Owl", exact: true }).click();
        await guest.getByRole("button", { name: "Join the game" }).click();
        await expect(host.getByText("Your move!")).toBeVisible();
        await expect(guest.getByText("Fox is thinking...")).toBeVisible();
        await expect
          .poll(() => new URL(guest.url()).searchParams.get("game"))
          .toBe(gameId);
        await expect
          .poll(() =>
            guest.evaluate(
              (id) => localStorage.getItem(`pawnpal.friend.${id}`),
              gameId,
            ),
          )
          .toBeTruthy();
        await host.getByRole("button", { name: "½ Offer a draw" }).click();
        await expect(
          host.getByRole("button", { name: "Draw offered" }),
        ).toBeDisabled();
        await playMove(host, "e2e4");
        await expect(guest.getByText("Fox offers a draw")).toBeVisible();
        await advanceClock(phones.host.request, gameId, 151_000);
        await expect(guest.locator(".pp-friend-clock:visible")).toBeVisible();
        for (const page of [host, guest]) {
          await page.reload();
          await expect(
            page.locator('.pp-board [data-square="e4"] [data-piece="wP"]'),
          ).toBeVisible();
          await expect(
            page.locator('.pp-board [data-square="e2"] [data-piece]'),
          ).toHaveCount(0);
          await expect(page.locator(".pp-friend-clock:visible")).toBeVisible();
        }
        await expect(host.getByText("Owl is thinking...")).toBeVisible();
        await expect(
          host.getByRole("button", { name: "Draw offered" }),
        ).toBeDisabled();
        await expect(guest.getByText("Fox offers a draw")).toBeVisible();
        await guest.getByRole("button", { name: "Yes, it's a draw" }).click();
        for (const page of [host, guest]) {
          await expect(
            page.getByRole("heading", { name: "It's a draw" }),
          ).toBeVisible();
          await page.reload();
          await expect(
            page.getByRole("heading", { name: "It's a draw" }),
          ).toBeVisible();
          await expect(
            page.getByText("You both agreed. Good playing, both of you!"),
          ).toBeVisible();
        }

        const fresh = await browser.newContext({
          locale: "en-US",
          baseURL: url,
          viewport,
        });
        try {
          const freshRequests: Request[] = [];
          fresh.on("request", (request) => freshRequests.push(request));
          const page = await fresh.newPage();
          await page.goto(`/play/?game=${gameId}`);
          await expect(
            page.getByRole("heading", { name: "Let's play chess!" }),
          ).toBeVisible();
          expect(
            freshRequests.filter((request) =>
              new URL(request.url()).pathname.startsWith("/api/"),
            ),
          ).toEqual([]);
          for (const request of freshRequests) {
            const target = new URL(request.url());
            expect(target.origin).toBe(url);
            expect(
              target.pathname === "/play/" ||
                target.pathname === "/pawnpal.webmanifest" ||
                target.pathname.startsWith("/icons/") ||
                target.pathname.startsWith("/assets/") ||
                target.pathname.startsWith("/engine/bin/"),
              `Unexpected site path: ${target.pathname}`,
            ).toBe(true);
          }
        } finally {
          await fresh.close();
        }

        expect(requests.length).toBeGreaterThan(0);
        for (const other of ["owl", "fox"]) {
          const paths = requests
            .filter((entry) => entry.other === other)
            .map(
              ({ request }) =>
                `${request.method()} ${new URL(request.url()).pathname}`,
            );
          expect(paths).toContain(`GET /api/friends/games/${gameId}`);
          expect(paths).toContain(`GET /api/friends/games/${gameId}/events`);
        }
        for (const { request, other } of requests) {
          const target = new URL(request.url());
          expect(target.origin).toBe(url);
          expect(
            target.pathname === "/play/" ||
              target.pathname === "/pawnpal.webmanifest" ||
              target.pathname.startsWith("/icons/") ||
              target.pathname.startsWith("/assets/") ||
              target.pathname.startsWith("/engine/bin/") ||
              target.pathname.startsWith("/api/friends/"),
          ).toBe(true);
          if (target.pathname.startsWith("/api/friends/games/"))
            expect(target.pathname).toMatch(
              new RegExp(`^/api/friends/games/${gameId}(?:/|$)`),
            );
          const body = request.postData();
          if (body) {
            expect(body).not.toMatch(/analysis|analyses|grade|engine|line/i);
            expect(body.toLowerCase()).not.toContain(other);
          }
        }
      } finally {
        await phones.close();
      }
    });
});

test("a saved invite that no longer exists returns to the picker", async ({
  browser,
}, testInfo) => {
  for (const viewport of friendSizes(testInfo))
    await withPrivateServer(async (url) => {
      const phones = await twoPhones(browser, url, viewport);
      try {
        const host = await createInvite(phones.host.request);
        expect(
          (
            await phones.host.request.post(
              `/api/friends/invites/${host.code}/cancel`,
              { data: { secret: host.secret } },
            )
          ).status(),
        ).toBe(204);
        await phones.host.addInitScript(
          ({ gameId, secret, code }) =>
            localStorage.setItem(
              `pawnpal.friend.${gameId}`,
              JSON.stringify({ secret, code, round: 1, analyses: {} }),
            ),
          host,
        );
        const page = await phones.host.newPage();
        const missing = page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname ===
              `/api/friends/games/${host.gameId}` && response.status() === 404,
        );
        await page.goto(`/play/?game=${host.gameId}`);
        await missing;
        await expect(
          page.getByRole("heading", { name: "Let's play chess!" }),
        ).toBeVisible();
        await expect(page).toHaveURL(/\/play\/\s*$/);
        await expect
          .poll(() =>
            page.evaluate(
              (id) => localStorage.getItem(`pawnpal.friend.${id}`),
              host.gameId,
            ),
          )
          .toBeNull();
      } finally {
        await phones.close();
      }
    });
});

test("reload restores both rematch votes and the next round", async ({
  browser,
}, testInfo) => {
  for (const viewport of friendSizes(testInfo))
    await withPrivateServer(async (url) => {
      const phones = await twoPhones(browser, url, viewport);
      try {
        const host = await createInvite(phones.host.request);
        const guest = await joinInvite(phones.guest.request, host.code);
        await resign(phones.host.request, host, 1);
        await rematch(phones.host.request, host, 1);
        for (const [context, player] of [
          [phones.host, host],
          [phones.guest, guest],
        ] as const)
          await context.addInitScript(({ gameId, secret }) => {
            const key = `pawnpal.friend.${gameId}`;
            if (!localStorage.getItem(key))
              localStorage.setItem(
                key,
                JSON.stringify({ secret, round: 1, analyses: {} }),
              );
          }, player);
        const hostPage = await phones.host.newPage();
        const guestPage = await phones.guest.newPage();
        await Promise.all([
          hostPage.goto(`/play/?game=${host.gameId}`),
          guestPage.goto(`/play/?game=${host.gameId}`),
        ]);
        await expect(hostPage.getByText("Waiting for Owl...")).toBeVisible();
        await expect(
          guestPage.getByText("Fox wants to play again!"),
        ).toBeVisible();
        await Promise.all([hostPage.reload(), guestPage.reload()]);
        await expect(hostPage.getByText("Waiting for Owl...")).toBeVisible();
        await expect(
          guestPage.getByText("Fox wants to play again!"),
        ).toBeVisible();
        await expect(
          hostPage.getByRole("heading", { name: "You gave up" }),
        ).toBeVisible();
        await guestPage.getByRole("button", { name: "Play again" }).click();
        await expect(guestPage.getByText("Your move!")).toBeVisible();
        await expect(hostPage.getByText("Owl is thinking...")).toBeVisible();
        await expect
          .poll(async () => (await gameView(phones.host.request, host)).round)
          .toBe(2);
        await Promise.all([hostPage.reload(), guestPage.reload()]);
        await expect(guestPage.getByText("Your move!")).toBeVisible();
        await expect(hostPage.getByText("Owl is thinking...")).toBeVisible();
        await expect(
          hostPage.locator('.pp-board [data-square="e2"] [data-piece="wP"]'),
        ).toBeVisible();
        await expect(
          hostPage.getByRole("heading", { name: "You gave up" }),
        ).toHaveCount(0);
        expect(await gameView(phones.host.request, host)).toMatchObject({
          round: 2,
          you: "b",
          moves: [],
          status: "playing",
        });
      } finally {
        await phones.close();
      }
    });
});

test("reload after the friend leaves keeps the result", async ({ browser }) => {
  await withPrivateServer(async (url) => {
    const phones = await twoPhones(browser, url, { width: 390, height: 844 });
    try {
      const host = await createInvite(phones.host.request);
      const guest = await joinInvite(phones.guest.request, host.code);
      await resign(phones.host.request, host, 1);
      await leave(phones.guest.request, guest, 1);
      await phones.host.addInitScript(
        ({ gameId, secret }) =>
          localStorage.setItem(
            `pawnpal.friend.${gameId}`,
            JSON.stringify({ secret, round: 1, analyses: {} }),
          ),
        host,
      );
      const page = await phones.host.newPage();
      await page.goto(`/play/?game=${host.gameId}`);
      await expect(page.getByText("Owl went home.")).toBeVisible();
      await page.reload();
      await expect(
        page.getByRole("heading", { name: "You gave up" }),
      ).toBeVisible();
      await expect(page.getByText("Owl went home.")).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Play again" }),
      ).toHaveCount(0);
    } finally {
      await phones.close();
    }
  });
});

test("a gone result stays readable until reload, then returns to the picker", async ({
  browser,
}) => {
  await withPrivateServer(async (url) => {
    const phones = await twoPhones(browser, url, { width: 390, height: 844 });
    try {
      const host = await createInvite(phones.host.request);
      await joinInvite(phones.guest.request, host.code);
      await resign(phones.host.request, host, 1);
      await phones.host.addInitScript(
        ({ gameId, secret }) =>
          localStorage.setItem(
            `pawnpal.friend.${gameId}`,
            JSON.stringify({ secret, round: 1, analyses: {} }),
          ),
        host,
      );
      const page = await phones.host.newPage();
      await page.goto(`/play/?game=${host.gameId}`);
      await expect(
        page.getByRole("heading", { name: "You gave up" }),
      ).toBeVisible();
      await advanceClock(phones.host.request, host.gameId, 3_600_001);
      await expect(page.getByText("Owl went home.")).toBeVisible({
        timeout: 10000,
      });
      await expect(
        page.getByRole("heading", { name: "You gave up" }),
      ).toBeVisible();
      await page.reload();
      await expect(
        page.getByRole("heading", { name: "Let's play chess!" }),
      ).toBeVisible();
      await expect
        .poll(() => new URL(page.url()).searchParams.has("game"))
        .toBe(false);
      await expect
        .poll(() =>
          page.evaluate(
            (id) => localStorage.getItem(`pawnpal.friend.${id}`),
            host.gameId,
          ),
        )
        .toBeNull();
    } finally {
      await phones.close();
    }
  });
});
