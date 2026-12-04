import { expect, test } from "@playwright/test";
import {
  advanceClock,
  checkmateMoves,
  createInvite,
  friendSizes,
  gameView,
  joinInvite,
  leave,
  rematch,
  resign,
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
          if (viewport.width === 360)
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
            const playAgain = page.getByRole("button", { name: "Play again" });
            await expect(playAgain).toBeVisible();
            await expect(playAgain).toBeEnabled();
            await expect(playAgain).toHaveClass(/pp-btn--primary/);
            await expect(
              page.getByRole("button", { name: "See your moves with Pip" }),
            ).toBeVisible();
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

test("Home leaves the finished game and tells the other phone", async ({
  browser,
}) => {
  await withPrivateServer(async (url) => {
    const phones = await twoPhones(browser, url, { width: 390, height: 844 });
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
      await hostPage
        .getByRole("button", { name: "Give up", exact: true })
        .click();
      await hostPage.getByRole("button", { name: "Yes, give up" }).click();
      await expect(
        guestPage.getByRole("heading", { name: "Fox gave up" }),
      ).toBeVisible();
      await hostPage.getByRole("button", { name: "Home" }).click();
      await expect(guestPage.getByText("Fox went home.")).toBeVisible({
        timeout: 5000,
      });
      await expect(
        guestPage.getByRole("button", { name: "Play again" }),
      ).toHaveCount(0);
      await guestPage.getByRole("button", { name: "Home" }).click();
      await expect(
        guestPage.getByRole("heading", { name: "Let's play chess!" }),
      ).toBeVisible();
      await expect(
        guestPage.getByRole("button", { name: "Play a friend" }),
      ).toBeVisible();
      await expect
        .poll(() =>
          guestPage.evaluate(
            (id) => localStorage.getItem(`pawnpal.friend.${id}`),
            host.gameId,
          ),
        )
        .toBeNull();
      await expect
        .poll(() => new URL(guestPage.url()).searchParams.has("game"))
        .toBe(false);
    } finally {
      await phones.close();
    }
  });
});

test("a deleted finished game keeps its result and offers Home", async ({
  browser,
}) => {
  await withPrivateServer(async (url) => {
    const phones = await twoPhones(browser, url, { width: 390, height: 844 });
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
      await page.goto(`/play/?game=${host.gameId}`);
      await expect(page.getByText("Your move!")).toBeVisible();
      await page.getByRole("button", { name: "Give up", exact: true }).click();
      await page.getByRole("button", { name: "Yes, give up" }).click();
      await expect(
        page.getByRole("heading", { name: "You gave up" }),
      ).toBeVisible();
      await page.getByRole("button", { name: "Play again" }).click();
      await expect(page.getByText("Waiting for Owl...")).toBeVisible();
      await advanceClock(phones.host.request, host.gameId, 3_600_001);
      await expect(page.getByText("Owl went home.")).toBeVisible({
        timeout: 10000,
      });
      await expect(
        page.getByRole("heading", { name: "You gave up" }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Play again" }),
      ).toHaveCount(0);
      await page.getByRole("button", { name: "Home" }).click();
      await expect(
        page.getByRole("heading", { name: "Let's play chess!" }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Play a friend" }),
      ).toBeVisible();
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

for (const status of ["received", "waiting", "left"] as const) {
  test(`result fits each animal with ${status} status`, async ({
    browser,
  }, testInfo) => {
    test.setTimeout(120000);
    const viewports =
      testInfo.project.name === "friends-webkit"
        ? [
            { width: 390, height: 844 },
            { width: 844, height: 390 },
          ]
        : [
            { width: 390, height: 844 },
            { width: 360, height: 640 },
            { width: 844, height: 390 },
            { width: 667, height: 375 },
          ];
    await withPrivateServer(async (url) => {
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
        const phones = await twoPhones(browser, url, viewports[0]!);
        try {
          const host = await createInvite(phones.host.request, animal);
          const guest = await joinInvite(
            phones.guest.request,
            host.code,
            animal === "owl" ? "fox" : "owl",
          );
          await resign(phones.host.request, host, 1);
          if (status === "received")
            await rematch(phones.host.request, host, 1);
          else if (status === "waiting")
            await rematch(phones.guest.request, guest, 1);
          else await leave(phones.host.request, host, 1);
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
            name: `${name} gave up`,
          });
          const line = page.getByText(
            status === "received"
              ? `${name} wants to play again!`
              : status === "waiting"
                ? `Waiting for ${name}...`
                : `${name} went home.`,
          );
          await expect(heading).toBeVisible();
          await expect(line).toBeVisible();
          for (const viewport of viewports) {
            await page.setViewportSize(viewport);
            const metrics = await page.evaluate(() => {
              const card = document.querySelector(".pp-friend-result__card")!;
              const heading = card.querySelector("h1")!;
              const rect = (element: Element) => {
                const r = element.getBoundingClientRect();
                return {
                  left: r.left,
                  right: r.right,
                  height: r.height,
                  width: r.width,
                };
              };
              const buttons = [...card.querySelectorAll("button")].map(
                (button) => ({ ...rect(button), text: button.textContent }),
              );
              const title = rect(heading);
              return {
                title,
                lineHeight: parseFloat(getComputedStyle(heading).lineHeight),
                card: rect(card),
                buttons,
                scrollWidth: document.documentElement.scrollWidth,
                scrollHeight: document.documentElement.scrollHeight,
              };
            });
            expect(
              metrics.title.height,
              `${animal} ${viewport.width}`,
            ).toBeLessThanOrEqual(metrics.lineHeight + 1);
            expect(metrics.scrollWidth).toBeLessThanOrEqual(viewport.width);
            expect(metrics.card.left).toBeGreaterThanOrEqual(0);
            expect(metrics.card.right).toBeLessThanOrEqual(viewport.width);
            const lineBox = (await line.boundingBox())!;
            expect(lineBox.x).toBeGreaterThanOrEqual(0);
            expect(lineBox.x + lineBox.width).toBeLessThanOrEqual(
              viewport.width + 1,
            );
            expect(
              await line.evaluate(
                (element) => element.scrollWidth <= element.clientWidth,
              ),
            ).toBe(true);
            for (const button of metrics.buttons) {
              expect(button.left).toBeGreaterThanOrEqual(0);
              expect(button.right).toBeLessThanOrEqual(viewport.width);
              expect(button.height).toBeGreaterThanOrEqual(
                button.text?.trim() === "Home" ? 48 : 56,
              );
            }
            if (viewport.width === 844) {
              expect(metrics.scrollHeight).toBeLessThanOrEqual(viewport.height);
              for (const button of await page
                .locator(".pp-friend-result__actions button")
                .all()) {
                const box = (await button.boundingBox())!;
                expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
              }
            }
            expect(metrics.buttons.length).toBe(status === "received" ? 3 : 2);
            if (status === "waiting") {
              const strip = page.locator(".pp-friend-share__waiting");
              await expect(strip).toBeVisible();
              await expect(
                strip.locator(".pp-friend-share__dots i"),
              ).toHaveCount(3);
              await expect(
                page.getByRole("button", { name: "Play again" }),
              ).toHaveCount(0);
            }
            if (viewport.width === 390)
              expect(metrics.scrollHeight).toBeLessThanOrEqual(viewport.height);
          }
        } finally {
          await phones.close();
        }
      }
    });
  });
}

test("result actions match the phone layout in portrait and landscape", async ({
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
      const card = page.locator(".pp-friend-result__card");
      const reward = page.getByRole("button", {
        name: "See your moves with Pip",
      });
      const again = page.getByRole("button", { name: "Play again" });
      const home = page.getByRole("button", { name: "Home", exact: true });
      for (const viewport of [
        { width: 390, height: 844 },
        { width: 844, height: 390 },
        { width: 667, height: 375 },
        { width: 360, height: 640 },
      ]) {
        await page.setViewportSize(viewport);
        await expect(reward).toBeVisible();
        const cardBox = (await card.boundingBox())!;
        const rewardBox = (await reward.boundingBox())!;
        const againBox = (await again.boundingBox())!;
        const homeBox = (await home.boundingBox())!;
        expect(Math.abs(rewardBox.width - cardBox.width)).toBeLessThanOrEqual(
          2,
        );
        expect(Math.abs(againBox.y - homeBox.y)).toBeLessThanOrEqual(2);
        await expect(reward.locator("svg")).toHaveCount(1);
        await expect(home.locator("svg")).toHaveCount(1);
        if (viewport.width === 844) {
          expect(againBox.y + againBox.height).toBeLessThanOrEqual(
            viewport.height,
          );
          expect(homeBox.y + homeBox.height).toBeLessThanOrEqual(
            viewport.height,
          );
        }
        await home.scrollIntoViewIfNeeded();
        await expect(home).toBeInViewport();
        await expect(again).toBeInViewport();
      }
      await again.click();
      const strip = page.locator(".pp-friend-share__waiting");
      await expect(strip).toContainText("Waiting for Owl...");
      await expect(strip.locator(".pp-friend-share__dots i")).toHaveCount(3);
      expect(
        await strip
          .locator("i")
          .first()
          .evaluate((el) => getComputedStyle(el).animationName),
      ).toBe("pp-typing");
      await expect(again).toHaveCount(0);
      await expect(home).toBeVisible();
    } finally {
      await phones.close();
    }
  });
});

test("landscape result actions fit through live rematch statuses", async ({
  browser,
}) => {
  await withPrivateServer(async (url) => {
    const viewport = { width: 844, height: 390 };
    const phones = await twoPhones(browser, url, viewport);
    try {
      const host = await createInvite(phones.host.request, "fox");
      const guest = await joinInvite(
        phones.guest.request,
        host.code,
        "penguin",
      );
      for (const [context, player] of [
        [phones.host, host],
        [phones.guest, guest],
      ] as const) {
        await context.addInitScript(
          ({ gameId, secret }) =>
            localStorage.setItem(
              `pawnpal.friend.${gameId}`,
              JSON.stringify({ secret, round: 1, analyses: {} }),
            ),
          player,
        );
      }
      const hostPage = await phones.host.newPage();
      const guestPage = await phones.guest.newPage();
      await Promise.all([
        hostPage.goto(`/play/?game=${host.gameId}`),
        guestPage.goto(`/play/?game=${host.gameId}`),
      ]);
      await expect(hostPage.getByText("Your move!")).toBeVisible();
      await advanceClock(phones.host.request, host.gameId, 183_000);
      await expect(
        hostPage.getByRole("heading", { name: "Time ran out for you" }),
      ).toBeVisible();
      await expect(
        guestPage.getByRole("heading", { name: "Time ran out for Fox" }),
      ).toBeVisible();
      const check = async (page: typeof hostPage, status?: string) => {
        if (status) {
          const line = page.getByText(status, { exact: true });
          await expect(line).toBeVisible();
          const box = (await line.boundingBox())!;
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
          expect(
            await line.evaluate((el) => el.scrollWidth <= el.clientWidth),
          ).toBe(true);
        }
        const dimensions = await page.evaluate(() => ({
          height: document.documentElement.scrollHeight,
          width: document.documentElement.scrollWidth,
        }));
        expect(dimensions.height).toBeLessThanOrEqual(viewport.height);
        expect(dimensions.width).toBeLessThanOrEqual(viewport.width);
        for (const button of await page
          .locator(".pp-friend-result__actions button")
          .all()) {
          await expect(button).toBeVisible();
          const box = (await button.boundingBox())!;
          expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
        }
      };
      await check(hostPage);
      await check(guestPage);
      await hostPage.getByRole("button", { name: "Play again" }).click();
      await check(hostPage, "Waiting for Penguin...");
      await check(guestPage, "Fox wants to play again!");
      await guestPage
        .getByRole("button", { name: "Home", exact: true })
        .click();
      await check(hostPage, "Penguin went home.");
      await expect(
        hostPage.getByRole("button", { name: "Play again" }),
      ).toHaveCount(0);
    } finally {
      await phones.close();
    }
  });
});

test("expired landscape results keep Home in the viewport on both phones", async ({
  browser,
}) => {
  await withPrivateServer(async (url) => {
    const viewport = { width: 844, height: 390 };
    const phones = await twoPhones(browser, url, viewport);
    try {
      const host = await createInvite(phones.host.request, "fox");
      const guest = await joinInvite(
        phones.guest.request,
        host.code,
        "penguin",
      );
      for (const [context, player] of [
        [phones.host, host],
        [phones.guest, guest],
      ] as const) {
        await context.addInitScript(
          ({ gameId, secret }) =>
            localStorage.setItem(
              `pawnpal.friend.${gameId}`,
              JSON.stringify({ secret, round: 1, analyses: {} }),
            ),
          player,
        );
      }
      const hostPage = await phones.host.newPage();
      const guestPage = await phones.guest.newPage();
      await Promise.all([
        hostPage.goto(`/play/?game=${host.gameId}`),
        guestPage.goto(`/play/?game=${host.gameId}`),
      ]);
      await expect(hostPage.getByText("Your move!")).toBeVisible();
      await advanceClock(phones.host.request, host.gameId, 183_000);
      await expect(
        hostPage.getByRole("heading", { name: "Time ran out for you" }),
      ).toBeVisible();
      await expect(
        guestPage.getByRole("heading", { name: "Time ran out for Fox" }),
      ).toBeVisible();
      await hostPage.getByRole("button", { name: "Play again" }).click();
      await expect(hostPage.getByText("Waiting for Penguin...")).toBeVisible();
      await expect(
        guestPage.getByText("Fox wants to play again!"),
      ).toBeVisible();
      const goneResponses = [hostPage, guestPage].map((page) =>
        page.waitForResponse(
          (response) =>
            response.request().method() === "GET" &&
            response.url().includes(`/api/friends/games/${host.gameId}`) &&
            response.status() === 404,
          { timeout: 10000 },
        ),
      );
      await advanceClock(phones.host.request, host.gameId, 3_600_001);
      await Promise.all(goneResponses);
      for (const [page, status] of [
        [hostPage, "Penguin went home."],
        [guestPage, "Fox went home."],
      ] as const) {
        await expect(page.getByText(status)).toBeVisible();
        await expect(
          page.getByRole("button", { name: "Play again" }),
        ).toHaveCount(0);
        const home = page.getByRole("button", { name: "Home", exact: true });
        await expect(home).toBeVisible();
        const box = (await home.boundingBox())!;
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
        expect(box.height).toBeGreaterThanOrEqual(48);
        const dimensions = await page.evaluate(() => ({
          height: document.documentElement.scrollHeight,
          width: document.documentElement.scrollWidth,
        }));
        expect(dimensions.height).toBeLessThanOrEqual(viewport.height);
        expect(dimensions.width).toBeLessThanOrEqual(viewport.width);
      }
    } finally {
      await phones.close();
    }
  });
});
