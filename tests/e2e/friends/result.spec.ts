import { expect, test } from "@playwright/test";
import {
  advanceClock,
  checkmateMoves,
  createInvite,
  friendSizes,
  gameView,
  joinInvite,
  move,
  ruleDrawMoves,
  seedMoves,
  twoPhones,
  withPrivateServer,
} from "./helpers.js";

test("give up can be cancelled or confirmed on two phones", async ({
  browser,
}, testInfo) => {
  for (const viewport of friendSizes(testInfo))
    await withPrivateServer(async (url) => {
      const phones = await twoPhones(browser, url, viewport);
      try {
        const host = await createInvite(phones.host.request);
        const guest = await joinInvite(phones.guest.request, host.code);
        for (const [context, player] of [
          [phones.host, host],
          [phones.guest, guest],
        ] as const)
          await context.addInitScript(
            ({ gameId, secret }) =>
              localStorage.setItem(
                `pawnpal.friend.${gameId}`,
                JSON.stringify({ secret, round: 1, analyses: {} }),
              ),
            player,
          );
        const hostPage = await phones.host.newPage();
        const guestPage = await phones.guest.newPage();
        await Promise.all([
          hostPage.goto(`/play/?game=${host.gameId}`),
          guestPage.goto(`/play/?game=${host.gameId}`),
        ]);
        await expect(hostPage.getByText("Your move!")).toBeVisible();
        await expect(guestPage.getByText("Fox is thinking...")).toBeVisible();
        await hostPage
          .getByRole("button", { name: "Give up", exact: true })
          .click();
        await expect(hostPage.getByText("Give up this game?")).toBeVisible();
        await hostPage.getByRole("button", { name: "Keep playing" }).click();
        await expect(hostPage.getByText("Your move!")).toBeVisible();
        await hostPage
          .getByRole("button", { name: "Give up", exact: true })
          .click();
        await hostPage.getByRole("button", { name: "Yes, give up" }).click();
        await expect(
          hostPage.getByRole("heading", { name: "You gave up" }),
        ).toBeVisible();
        await expect(
          guestPage.getByRole("heading", { name: "Fox gave up" }),
        ).toBeVisible();
        await expect(
          hostPage.getByText("Owl wins this game. Good playing, both of you!"),
        ).toBeVisible();
        await expect(
          guestPage.getByText("You win this game. Good playing, both of you!"),
        ).toBeVisible();
      } finally {
        await phones.close();
      }
    });
});

test("timeout result uses the compact warm layout", async ({
  browser,
}, testInfo) => {
  for (const viewport of friendSizes(testInfo)) {
    await withPrivateServer(async (url) => {
      const phones = await twoPhones(browser, url, viewport);
      try {
        const host = await createInvite(phones.host.request);
        const guest = await joinInvite(phones.guest.request, host.code);
        for (const [context, player] of [
          [phones.host, host],
          [phones.guest, guest],
        ] as const)
          await context.addInitScript(
            ({ gameId, secret }) =>
              localStorage.setItem(
                `pawnpal.friend.${gameId}`,
                JSON.stringify({ secret, round: 1, analyses: {} }),
              ),
            player,
          );
        const hostPage = await phones.host.newPage();
        const guestPage = await phones.guest.newPage();
        await Promise.all([
          hostPage.goto(`/play/?game=${host.gameId}`),
          guestPage.goto(`/play/?game=${host.gameId}`),
        ]);
        await expect(hostPage.getByText("Your move!")).toBeVisible();
        await expect(guestPage.getByText("Fox is thinking...")).toBeVisible();
        await move(phones.host.request, host, 1, 0, "e2e4");
        await expect(guestPage.getByText("Your move!")).toBeVisible();
        await advanceClock(phones.host.request, host.gameId, 183_000);
        for (const [page, heading] of [
          [hostPage, "Time ran out for Owl"],
          [guestPage, "Time ran out for you"],
        ] as const) {
          const title = page.getByRole("heading", { name: heading });
          await expect(title).toBeVisible();
          const pip = page.locator(".pp-friend-result__pip");
          await expect(pip).toBeVisible();
          const pipBox = (await pip.boundingBox())!;
          expect(pipBox.width).toBeCloseTo(96, 0);
          expect(pipBox.height).toBeCloseTo(112, 0);
          const resultStyle = await page
            .locator(".pp-friend-result__card")
            .evaluate((element) => ({
              background: getComputedStyle(element).backgroundColor,
              shadow: getComputedStyle(element).boxShadow,
            }));
          expect(resultStyle.shadow).toBe("none");
          expect(resultStyle.background).toBe("rgba(0, 0, 0, 0)");
          if (viewport.width === 390) {
            const metrics = await title.evaluate((element) => ({
              height: element.getBoundingClientRect().height,
              line: parseFloat(getComputedStyle(element).lineHeight),
            }));
            expect(metrics.height).toBeLessThanOrEqual(metrics.line + 1);
            expect(
              await page.evaluate(() => document.documentElement.scrollHeight),
            ).toBeLessThanOrEqual(viewport.height);
          }
        }
      } finally {
        await phones.close();
      }
    });
  }
});

for (const animal of [
  "fox",
  "bear",
  "owl",
  "cat",
  "frog",
  "tiger",
  "panda",
  "rabbit",
  "penguin",
] as const) {
  test(`timeout heading fits for ${animal}`, async ({ browser }) => {
    await withPrivateServer(async (url) => {
      const phones = await twoPhones(browser, url, { width: 390, height: 844 });
      try {
        const host = await createInvite(phones.host.request, animal);
        const guest = await joinInvite(
          phones.guest.request,
          host.code,
          animal === "fox" ? "owl" : "fox",
        );
        await advanceClock(phones.host.request, host.gameId, 183_000);
        await gameView(phones.guest.request, guest);
        await phones.guest.addInitScript(
          ({ gameId, secret }) =>
            localStorage.setItem(
              `pawnpal.friend.${gameId}`,
              JSON.stringify({ secret, round: 1, analyses: {} }),
            ),
          guest,
        );
        const page = await phones.guest.newPage();
        await page.goto(`/play/?game=${host.gameId}`);
        const name = animal[0]!.toUpperCase() + animal.slice(1);
        const heading = page.getByRole("heading", {
          name: `Time ran out for ${name}`,
        });
        await expect(heading).toBeVisible();
        for (const viewport of [
          { width: 390, height: 844 },
          { width: 844, height: 390 },
          { width: 360, height: 640 },
        ]) {
          await page.setViewportSize(viewport);
          const metrics = await heading.evaluate((element) => {
            const rect = element.getBoundingClientRect();
            const card = element.parentElement!.getBoundingClientRect();
            return {
              height: rect.height,
              line: parseFloat(getComputedStyle(element).lineHeight),
              left: rect.left,
              right: rect.right,
              cardLeft: card.left,
              cardRight: card.right,
              scrollWidth: element.scrollWidth,
              clientWidth: element.clientWidth,
            };
          });
          expect(metrics.left).toBeGreaterThanOrEqual(metrics.cardLeft);
          expect(metrics.right).toBeLessThanOrEqual(metrics.cardRight + 1);
          expect(metrics.scrollWidth).toBeLessThanOrEqual(
            metrics.clientWidth + 1,
          );
          if (viewport.width !== 360)
            expect(metrics.height).toBeLessThanOrEqual(metrics.line + 1);
          const pip = (await page
            .locator(".pp-friend-result__pip")
            .boundingBox())!;
          expect(pip.width).toBeCloseTo(96, 0);
          expect(pip.height).toBeCloseTo(112, 0);
          if (viewport.width === 390)
            expect(
              await page.evaluate(() => document.documentElement.scrollHeight),
            ).toBeLessThanOrEqual(viewport.height);
        }
      } finally {
        await phones.close();
      }
    });
  });
}

test("a held resignation shows reconnecting and can be exited", async ({
  browser,
}) => {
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
    try {
      const host = await createInvite(phones.host.request);
      await joinInvite(phones.guest.request, host.code);
      await phones.host.addInitScript(
        ({ gameId, secret }) =>
          localStorage.setItem(
            `pawnpal.friend.${gameId}`,
            JSON.stringify({ secret, round: 1, analyses: {} }),
          ),
        host,
      );
      const page = await phones.host.newPage();
      await page.route("**/api/friends/games/*/resign", async (route) => {
        observed();
        await gate;
        await route.continue().catch(() => {});
      });
      await page.goto(`/play/?game=${host.gameId}`);
      await expect(page.getByText("Your move!")).toBeVisible();
      await page.getByRole("button", { name: "Give up", exact: true }).click();
      await page.getByRole("button", { name: "Yes, give up" }).click();
      await received;
      await expect(page.getByText("Reconnecting...")).toBeVisible({
        timeout: 8000,
      });
      await page.getByRole("button", { name: "Keep playing" }).click();
      await expect(page.getByText("Your move!")).toBeVisible();
    } finally {
      release();
      await phones.close();
    }
  });
});

for (const ending of ["checkmate", "threefold"] as const) {
  test(`${ending} shows the result on both phones`, async ({
    browser,
  }, testInfo) => {
    for (const viewport of friendSizes(testInfo)) {
      await withPrivateServer(async (url) => {
        const phones = await twoPhones(browser, url, viewport);
        try {
          const host = await createInvite(phones.host.request);
          const guest = await joinInvite(phones.guest.request, host.code);
          for (const [context, player] of [
            [phones.host, host],
            [phones.guest, guest],
          ] as const)
            await context.addInitScript(
              ({ gameId, secret }) =>
                localStorage.setItem(
                  `pawnpal.friend.${gameId}`,
                  JSON.stringify({ secret, round: 1, analyses: {} }),
                ),
              player,
            );
          const hostPage = await phones.host.newPage();
          const guestPage = await phones.guest.newPage();
          await Promise.all([
            hostPage.goto(`/play/?game=${host.gameId}`),
            guestPage.goto(`/play/?game=${host.gameId}`),
          ]);
          await expect(hostPage.getByText("Your move!")).toBeVisible();
          await expect(guestPage.getByText("Fox is thinking...")).toBeVisible();
          await seedMoves(
            phones.host.request,
            host,
            guest,
            ending === "checkmate" ? checkmateMoves : ruleDrawMoves,
          );
          for (const page of [hostPage, guestPage]) {
            await expect(
              page.getByRole("heading", {
                name: ending === "checkmate" ? "Checkmate!" : "It's a draw",
              }),
            ).toBeVisible();
            await expect(
              page.getByRole("button", { name: "Home" }),
            ).toBeVisible();
            await expect(
              page.getByRole("button", { name: "Play again" }),
            ).toHaveCount(0);
            await expect(page.getByText("See your moves with Pip")).toHaveCount(
              0,
            );
            await expect(page.getByText(/you lost/i)).toHaveCount(0);
          }
          if (ending === "checkmate") {
            await expect(
              hostPage.getByText(
                "Owl wins this game. Good playing, both of you!",
              ),
            ).toBeVisible();
            await expect(
              guestPage.getByText(
                "You win this game. Good playing, both of you!",
              ),
            ).toBeVisible();
          } else {
            for (const page of [hostPage, guestPage])
              await expect(
                page.getByText(
                  "The same position came up three times. It's a draw!",
                ),
              ).toBeVisible();
          }
        } finally {
          await phones.close();
        }
      });
    }
  });
}
