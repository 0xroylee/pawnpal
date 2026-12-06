import { expect, test } from "@playwright/test";
import { playMove } from "../helpers.js";
import {
  advanceClock,
  checkmateMoves,
  createInvite,
  draw,
  gamePost,
  gameView,
  joinInvite,
  move,
  resign,
  ruleDrawMoves,
  seedMoves,
  friendSizes,
  twoPhones,
  withPrivateServer,
} from "./helpers.js";

for (const outcome of ["accept", "decline", "move"] as const) {
  test(`draw offer ${outcome} on both phones`, async ({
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
          await hostPage
            .getByRole("button", { name: "½ Offer a draw" })
            .click();
          await expect(
            hostPage.getByRole("button", { name: "Draw offered" }),
          ).toBeDisabled();
          await expect(guestPage.getByText("Fox offers a draw")).toHaveCount(0);
          await playMove(hostPage, "e2e4");
          await expect(
            hostPage.getByRole("button", { name: "Draw offered" }),
          ).toBeDisabled();
          await expect(guestPage.getByText("Fox offers a draw")).toBeVisible();
          const offerStyle = await guestPage
            .locator(".pp-friend-offer")
            .evaluate((card) => {
              const token = document.createElement("span");
              token.style.backgroundColor = "var(--pp-sun-soft)";
              card.append(token);
              const result = {
                background: getComputedStyle(card).backgroundColor,
                sun: getComputedStyle(token).backgroundColor,
                shadow: getComputedStyle(card).boxShadow,
                weight: getComputedStyle(
                  card.querySelector(".pp-friend-offer__title")!,
                ).fontWeight,
              };
              token.remove();
              return result;
            });
          expect(offerStyle.background).toBe(offerStyle.sun);
          expect(offerStyle.shadow).toBe("none");
          expect(Number(offerStyle.weight)).toBeGreaterThanOrEqual(900);
          if (outcome === "accept") {
            await guestPage
              .getByRole("button", { name: "Yes, it's a draw" })
              .click();
            for (const page of [hostPage, guestPage]) {
              await expect(
                page.getByRole("heading", { name: "It's a draw" }),
              ).toBeVisible();
              await expect(
                page.getByText("You both agreed. Good playing, both of you!"),
              ).toBeVisible();
            }
          } else {
            if (outcome === "decline") {
              await guestPage
                .getByRole("button", { name: "Keep playing" })
                .click();
              await expect(guestPage.getByText("Your move!")).toBeVisible();
            }
            await playMove(guestPage, "e7e5");
            await expect(hostPage.getByText("Your move!")).toBeVisible();
            await expect(
              hostPage.getByRole("button", { name: "½ Offer a draw" }),
            ).toBeDisabled();
            await expect(guestPage.getByText("Fox offers a draw")).toHaveCount(
              0,
            );
            expect(
              (await gameView(phones.host.request, host)).drawOffer,
            ).toBeUndefined();
          }
        } finally {
          await phones.close();
        }
      });
    }
  });
}

test("a pending offer blocks moves until recorded, and a failed offer permits retry", async ({
  browser,
}, testInfo) => {
  for (const viewport of friendSizes(testInfo)) {
    for (const fail of [false, true]) {
      await withPrivateServer(async (url) => {
        const phones = await twoPhones(browser, url, viewport);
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
          const guest = await joinInvite(phones.guest.request, host.code);
          for (const [context, player] of [
            [phones.host, host],
            [phones.guest, guest],
          ] as const)
            await context.addInitScript(({ gameId, secret }) => {
              localStorage.setItem(
                `pawnpal.friend.${gameId}`,
                JSON.stringify({ secret, round: 1, analyses: {} }),
              );
            }, player);
          const hostPage = await phones.host.newPage();
          const guestPage = await phones.guest.newPage();
          await hostPage.route("**/api/friends/games/*/draw", async (route) => {
            observed();
            await gate;
            await route.continue().catch(() => undefined);
          });
          await Promise.all([
            hostPage.goto(`/play/?game=${host.gameId}`),
            guestPage.goto(`/play/?game=${host.gameId}`),
          ]);
          await expect(hostPage.getByText("Your move!")).toBeVisible();
          await hostPage
            .getByRole("button", { name: "½ Offer a draw" })
            .click();
          await received;
          await expect(
            hostPage.getByRole("progressbar", { name: "½ Offer a draw" }),
          ).toBeVisible();
          await expect(
            hostPage.getByRole("button", { name: "Draw offered" }),
          ).toHaveCount(0);
          await playMove(hostPage, "e2e4");
          expect((await gameView(phones.guest.request, host)).moves).toEqual(
            [],
          );
          if (fail) await phones.host.setOffline(true);
          release();
          if (fail) {
            await expect(
              hostPage.getByText("Something went wrong. Try again."),
            ).toBeVisible();
            await expect(hostPage.getByRole("progressbar")).toHaveCount(0);
            await phones.host.setOffline(false);
          } else {
            await expect(
              hostPage.getByRole("button", { name: "Draw offered" }),
            ).toBeDisabled();
          }
          await playMove(hostPage, "e2e4");
          await expect
            .poll(
              async () => (await gameView(phones.guest.request, host)).moves,
            )
            .toEqual(["e2e4"]);
          if (!fail)
            await expect(
              guestPage.getByText("Fox offers a draw"),
            ).toBeVisible();
        } finally {
          release();
          await phones.close();
        }
      });
    }
  }
});

test("offers persist through the offerer's move and decline preserves the recipient's turn", async ({
  request,
}) => {
  const host = await createInvite(request);
  const guest = await joinInvite(request, host.code);
  const offered = await draw(request, host, 1, 0, "offer");
  expect(offered.drawOffer?.by).toBe("w");
  expect(
    (
      await gamePost(request, guest, "draw", {
        round: 1,
        ply: 0,
        action: "accept",
      })
    ).status(),
  ).toBe(409);
  expect(
    (
      await gamePost(request, host, "draw", {
        round: 1,
        ply: 0,
        action: "offer",
      })
    ).status(),
  ).toBe(409);
  expect((await move(request, host, 1, 0, "e2e4")).drawOffer?.by).toBe("w");
  const declined = await draw(request, guest, 1, 1, "decline");
  expect(declined.drawOffer).toBeUndefined();
  expect((await move(request, guest, 1, 1, "e7e5")).moves).toEqual([
    "e2e4",
    "e7e5",
  ]);
  expect(
    (
      await gamePost(request, host, "draw", {
        round: 1,
        ply: 2,
        action: "offer",
      })
    ).status(),
  ).toBe(409);
  for (const [ply, uci] of [
    "g1f3",
    "b8c6",
    "f1c4",
    "g8f6",
    "d2d3",
    "f8c5",
  ].entries())
    await move(request, ply % 2 === 0 ? host : guest, 1, ply + 2, uci);
  expect((await draw(request, host, 1, 8, "offer")).drawOffer?.by).toBe("w");
});

test("a move expires an offer and a later decline is refused; racing them keeps the move", async ({
  request,
}) => {
  for (const race of [false, true]) {
    const host = await createInvite(request);
    const guest = await joinInvite(request, host.code);
    await draw(request, host, 1, 0, "offer");
    await move(request, host, 1, 0, "e2e4");
    if (race) {
      const [played, declined] = await Promise.all([
        gamePost(request, guest, "moves", { round: 1, ply: 1, uci: "e7e5" }),
        gamePost(request, guest, "draw", {
          round: 1,
          ply: 1,
          action: "decline",
        }),
      ]);
      expect(played.status()).toBe(200);
      expect([200, 409]).toContain(declined.status());
    } else {
      await move(request, guest, 1, 1, "e7e5");
      expect(
        (
          await gamePost(request, guest, "draw", {
            round: 1,
            ply: 1,
            action: "decline",
          })
        ).status(),
      ).toBe(409);
    }
    const view = await gameView(request, host);
    expect(view.moves).toEqual(["e2e4", "e7e5"]);
    expect(view.drawOffer).toBeUndefined();
  }
});

test("accept, resignation, timeout, checkmate and rule draws clear offers", async ({
  request,
}) => {
  for (const ending of [
    "accept",
    "resign",
    "timeout",
    "checkmate",
    "threefold",
  ] as const) {
    const host = await createInvite(request);
    const guest = await joinInvite(request, host.code);
    if (ending === "checkmate") {
      await seedMoves(request, host, guest, checkmateMoves.slice(0, 3));
      await draw(request, guest, 1, 3, "offer");
      const result = await move(request, guest, 1, 3, checkmateMoves[3]!);
      expect(result.result?.reason).toBe("checkmate");
    } else if (ending === "threefold") {
      await seedMoves(request, host, guest, ruleDrawMoves.slice(0, 7));
      await draw(request, guest, 1, 7, "offer");
      const result = await move(request, guest, 1, 7, ruleDrawMoves[7]!);
      expect(result.result?.reason).toBe("threefold");
    } else {
      await draw(request, host, 1, 0, "offer");
      if (ending === "accept") {
        await move(request, host, 1, 0, "e2e4");
        expect(
          (await draw(request, guest, 1, 1, "accept")).result?.reason,
        ).toBe("agreed");
      } else if (ending === "resign")
        expect((await resign(request, guest, 1)).result?.reason).toBe("resign");
      else {
        await advanceClock(request, host.gameId, 183_000);
        expect((await gameView(request, host)).result?.reason).toBe("timeout");
      }
    }
    const final = await gameView(request, host);
    expect(final.status).toBe("over");
    expect(final.drawOffer).toBeUndefined();
    expect(
      (
        await gamePost(request, host, "draw", {
          round: 1,
          ply: final.moves.length,
          action: "offer",
        })
      ).status(),
    ).toBe(409);
  }
});
