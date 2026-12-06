import { expect, test } from "@playwright/test";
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
} from "./helpers.js";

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
