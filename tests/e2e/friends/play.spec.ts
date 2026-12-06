import { expect, test } from "@playwright/test";
import { Chess } from "chess.js";
import { playMove, expectNoSidewaysScroll } from "../helpers.js";
import {
  checkmateMoves,
  createInvite,
  gamePost,
  gameView,
  joinInvite,
  move,
  seedMoves,
  friendSizes,
  twoPhones,
  withPrivateServer,
} from "./helpers.js";

test("moves enforce turn, ply and retry identity and replay to the same FEN", async ({
  request,
}) => {
  const host = await createInvite(request);
  const guest = await joinInvite(request, host.code);
  const first = await move(request, host, 1, 0, "e2e4");
  const guestRetry = await gamePost(request, guest, "moves", {
    round: 1,
    ply: 0,
    uci: "e2e4",
  });
  expect(guestRetry.status()).toBe(409);
  const retry = await move(request, host, 1, 0, "e2e4");
  expect(retry.version).toBe(first.version);
  for (const data of [
    { round: 1, ply: 0, uci: "d2d4" },
    { round: 1, ply: 2, uci: "e7e5" },
    { round: 2, ply: 1, uci: "e7e5" },
  ]) {
    const response = await gamePost(request, guest, "moves", data);
    expect(response.status()).toBe(409);
    expect((await response.json()).version).toBe(first.version);
  }
  const illegal = await gamePost(request, guest, "moves", {
    round: 1,
    ply: 1,
    uci: "e7e4",
  });
  expect(illegal.status()).toBe(422);
  const second = await move(request, guest, 1, 1, "e7e5");
  const chess = new Chess();
  for (const uci of second.moves)
    chess.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci[4],
    });
  expect(second.fen).toBe(chess.fen());
});

test("concurrent moves and offers preserve a single ordered history", async ({
  request,
}) => {
  for (let iteration = 0; iteration < 10; iteration++) {
    const host = await createInvite(request);
    const guest = await joinInvite(request, host.code);
    const first = await move(request, host, 1, 0, "e2e4");
    expect((await gameView(request, guest)).fen).toBe(first.fen);
    const responses = await Promise.all([
      gamePost(request, guest, "moves", { round: 1, ply: 1, uci: "e7e5" }),
      gamePost(request, guest, "moves", { round: 1, ply: 1, uci: "d7d5" }),
    ]);
    expect(responses.map((response) => response.status()).sort()).toEqual([
      200, 409,
    ]);
    const winner = await responses
      .find((response) => response.status() === 200)!
      .json();
    const loser = await responses
      .find((response) => response.status() === 409)!
      .json();
    expect(loser.moves).toEqual(winner.moves);
    expect(loser.version).toBe(winner.version);
    expect(winner.version).toBe(first.version + 1);
    const hostView = await gameView(request, host);
    const guestView = await gameView(request, guest);
    expect(hostView.fen).toBe(guestView.fen);
    const chess = new Chess();
    for (const uci of hostView.moves)
      chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci[4],
      });
    expect(hostView.fen).toBe(chess.fen());

    const replay = await gamePost(request, guest, "moves", {
      round: 1,
      ply: 1,
      uci: winner.moves[1] === "e7e5" ? "d7d5" : "e7e5",
    });
    expect(replay.status()).toBe(409);
    expect((await replay.json()).version).toBe(winner.version);
    const actions = await Promise.all([
      gamePost(request, host, "draw", { round: 1, ply: 2, action: "offer" }),
      gamePost(request, host, "moves", { round: 1, ply: 2, uci: "g1f3" }),
    ]);
    const statuses = actions.map((response) => response.status());
    expect(statuses[1]).toBe(200);
    expect([200, 409]).toContain(statuses[0]);
    const final = await gameView(request, host);
    expect(final.version).toBe(winner.version + (statuses[0] === 200 ? 2 : 1));
    expect(final.moves).toEqual([...winner.moves, "g1f3"]);
    chess.move({ from: "g1", to: "f3" });
    expect(final.fen).toBe(chess.fen());
    expect((await gameView(request, guest)).fen).toBe(final.fen);
    if (statuses[0] === 409) {
      const rejected = await actions[0]!.json();
      expect(rejected.version).toBe(final.version);
      expect(rejected.moves).toEqual(final.moves);
    }
  }
});

test("simultaneous duplicate moves are idempotent", async ({ request }) => {
  const host = await createInvite(request);
  const guest = await joinInvite(request, host.code);
  const first = await move(request, host, 1, 0, "e2e4");
  const data = { round: 1, ply: 1, uci: "e7e5" };
  const responses = await Promise.all([
    gamePost(request, guest, "moves", data),
    gamePost(request, guest, "moves", data),
  ]);
  for (const response of responses) {
    expect(response.status()).toBe(200);
    expect((await response.json()).version).toBe(first.version + 1);
  }
  expect((await gameView(request, host)).moves).toEqual(["e2e4", "e7e5"]);
});

test("moves use the accepted canonical promotion suffix", async ({
  request,
}) => {
  const host = await createInvite(request);
  const guest = await joinInvite(request, host.code);
  const extra = await gamePost(request, host, "moves", {
    round: 1,
    ply: 0,
    uci: "e2e4q",
  });
  expect(extra.status()).toBe(422);
  const unchanged = await gameView(request, host);
  expect(unchanged.moves).toEqual([]);
  expect(unchanged.version).toBe(guest.view.version);

  const setup = [
    "a2a4",
    "h7h5",
    "a4a5",
    "h5h4",
    "a5a6",
    "h4h3",
    "a6b7",
    "h3g2",
  ];
  const before = await seedMoves(request, host, guest, setup);
  const missing = await gamePost(request, host, "moves", {
    round: 1,
    ply: setup.length,
    uci: "b7a8",
  });
  expect(missing.status()).toBe(422);
  const afterMissing = await gameView(request, host);
  expect(afterMissing.moves).toEqual(setup);
  expect(afterMissing.version).toBe(before?.version);
  const uppercase = await gamePost(request, host, "moves", {
    round: 1,
    ply: setup.length,
    uci: "b7a8Q",
  });
  expect(uppercase.status()).toBe(422);
  const afterUppercase = await gameView(request, host);
  expect(afterUppercase.moves).toEqual(setup);
  expect(afterUppercase.version).toBe(before?.version);
  const invalid = await gamePost(request, host, "moves", {
    round: 1,
    ply: setup.length,
    uci: "zzzz",
  });
  expect(invalid.status()).toBe(400);
  const promoted = await move(request, host, 1, setup.length, "b7a8q");
  expect(promoted.moves).toEqual([...setup, "b7a8q"]);
  const retry = await move(request, host, 1, setup.length, "b7a8q");
  expect(retry.version).toBe(promoted.version);
  for (const uci of ["b7a8r", "b7a8Q"]) {
    const replay = await gamePost(request, host, "moves", {
      round: 1,
      ply: setup.length,
      uci,
    });
    expect(replay.status()).toBe(409);
    expect((await replay.json()).version).toBe(promoted.version);
  }
});

test("a mating move can be retried after the game ends", async ({
  request,
}) => {
  const host = await createInvite(request);
  const guest = await joinInvite(request, host.code);
  const ended = await seedMoves(request, host, guest, checkmateMoves);
  expect(ended?.result?.reason).toBe("checkmate");
  const retry = await move(request, guest, 1, 3, "d8h4");
  expect(retry.version).toBe(ended?.version);
  expect(retry.result).toEqual(ended?.result);
});

test("strict bodies reject extra fields and views do not expose player secrets", async ({
  request,
}) => {
  const host = await createInvite(request);
  const guest = await joinInvite(request, host.code);
  const rejected = await gamePost(request, host, "moves", {
    round: 1,
    ply: 0,
    uci: "e2e4",
    analysis: {},
  });
  expect(rejected.status()).toBe(400);
  const played = await move(request, host, 1, 0, "e2e4");
  const state = await gameView(request, guest);
  for (const body of [
    host.view,
    guest.view,
    await rejected.json(),
    played,
    state,
  ]) {
    const text = JSON.stringify(body);
    expect(text).not.toContain(host.secret);
    expect(text).not.toContain(guest.secret);
    expect(text).not.toContain("secretHash");
  }
});

test("two phones show the same game with a quiet friend strip", async ({
  browser,
  baseURL,
}, testInfo) => {
  for (const viewport of friendSizes(testInfo)) {
    const phones = await twoPhones(browser, baseURL!, viewport);
    try {
      const host = await createInvite(phones.host.request, "fox");
      const guest = await joinInvite(phones.guest.request, host.code, "owl");
      for (const [context, player] of [
        [phones.host, host],
        [phones.guest, guest],
      ] as const) {
        await context.addInitScript(({ gameId, secret }) => {
          localStorage.setItem(
            `pawnpal.friend.${gameId}`,
            JSON.stringify({ secret, round: 1, analyses: {} }),
          );
        }, player);
      }
      const hostPage = await phones.host.newPage();
      const guestPage = await phones.guest.newPage();
      await Promise.all([
        hostPage.goto(`/play/?game=${host.gameId}`),
        guestPage.goto(`/play/?game=${guest.gameId}`),
      ]);
      await expect(hostPage.getByText("Your move!")).toBeVisible();
      await expect(guestPage.getByText("Fox is thinking...")).toBeVisible();
      await expect(hostPage.getByText("Fox (you)")).toBeVisible();
      await expect(guestPage.getByText("Owl (you)")).toBeVisible();
      for (const page of [hostPage, guestPage]) {
        await expect(
          page.getByRole("button", { name: "Mute sounds" }),
        ).toBeVisible();
        const strip = page.locator(".pp-friend-strip");
        await expect(strip).toBeVisible();
        if (viewport.width < viewport.height) {
          const stripBox = (await strip.boundingBox())!;
          expect(stripBox.height).toBeLessThan(240);
          expect(stripBox.height).toBeGreaterThanOrEqual(190);
          expect(stripBox.y + stripBox.height).toBeLessThanOrEqual(
            viewport.height,
          );
        }
        const box = (await page.locator(".pp-board").boundingBox())!;
        expect(box.width).toBeCloseTo(374, 0);
        await expectNoSidewaysScroll(page);
        for (const name of ["Hint", "Try again"])
          await expect(page.getByRole("button", { name })).toHaveCount(0);
        await expect(
          page.locator(".pp-bubble, .pp-feedback, [data-testid=debug-grade]"),
        ).toHaveCount(0);
      }
      const moves = ["e2e4", "f7f6", "d1h5", "g7g6"];
      for (const [ply, uci] of moves.entries()) {
        const source = ply % 2 === 0 ? hostPage : guestPage;
        const target = ply % 2 === 0 ? guestPage : hostPage;
        await playMove(source, uci);
        await expect(
          target.locator(
            `.pp-board [data-square="${uci.slice(2, 4)}"] [data-piece]`,
          ),
        ).toBeVisible({ timeout: 3000 });
        await expect
          .poll(
            async () =>
              (await gameView(phones.host.request, host)).moves.length,
            { timeout: 3000 },
          )
          .toBe(ply + 1);
        if (uci === "d1h5") {
          await expect(guestPage.locator(".pp-board .is-last")).toHaveCount(2);
          await expect(
            guestPage.locator('.pp-board [data-square="d1"] .pp-sq'),
          ).toHaveClass(/is-last/);
          await expect(
            guestPage.locator('.pp-board [data-square="h5"] .pp-sq'),
          ).toHaveClass(/is-last/);
          await expect(guestPage.locator(".pp-board .is-check")).toHaveCount(1);
          await expect(
            guestPage.locator('.pp-board [data-square="e8"] .pp-sq'),
          ).toHaveClass(/is-check/);
        }
        const actual = await gameView(phones.host.request, host);
        const chess = new Chess();
        for (const move of actual.moves)
          chess.move({
            from: move.slice(0, 2),
            to: move.slice(2, 4),
            promotion: move[4],
          });
        expect(actual.fen).toBe(chess.fen());
        for (const page of [hostPage, guestPage]) {
          for (const piece of chess
            .board()
            .flat()
            .filter((item) => item !== null)) {
            await expect(
              page.locator(
                `.pp-board [data-square="${piece.square}"] [data-piece="${piece.color}${piece.type.toUpperCase()}"]`,
              ),
            ).toBeVisible({ timeout: 3000 });
          }
          await expect(
            page.locator(".pp-bubble, .pp-feedback, [data-testid=debug-grade]"),
          ).toHaveCount(0);
        }
      }
      await hostPage.getByRole("button", { name: "Mute sounds" }).click();
      await expect(
        hostPage.getByRole("button", { name: "Turn sounds on" }),
      ).toBeVisible();
    } finally {
      await phones.close();
    }
  }
});

test("an older move response cannot discard a newer offline move", async ({
  browser,
}) => {
  await withPrivateServer(async (url) => {
    const phones = await twoPhones(browser, url, { width: 390, height: 844 });
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let observed = () => {};
    const firstResponse = new Promise<void>((resolve) => {
      observed = resolve;
    });
    try {
      const host = await createInvite(phones.host.request);
      const guest = await joinInvite(phones.guest.request, host.code);
      await phones.host.addInitScript(({ gameId, secret }) => {
        localStorage.setItem(
          `pawnpal.friend.${gameId}`,
          JSON.stringify({ secret, round: 1, analyses: {} }),
        );
      }, host);
      const page = await phones.host.newPage();
      // Pass through the genuine response, delaying delivery without changing it.
      await page.route("**/api/friends/games/*/moves", async (route) => {
        if (route.request().postDataJSON().ply !== 0) return route.continue();
        const response = await route.fetch();
        observed();
        await gate;
        await route.fulfill({ response });
      });
      await page.goto(`/play/?game=${host.gameId}`);
      await expect(page.getByText("Your move!")).toBeVisible();
      await playMove(page, "e2e4");
      await firstResponse;
      await move(phones.guest.request, guest, 1, 1, "e7e5");
      await expect(page.getByText("Your move!")).toBeVisible();
      await phones.host.setOffline(true);
      await playMove(page, "g1f3");
      const knight = page.locator(
        '.pp-board [data-square="f3"] [data-piece="wN"]',
      );
      await expect(knight).toBeVisible();
      await phones.host.setOffline(false);
      release();
      await expect(knight).toBeVisible();
      await expect
        .poll(async () => (await gameView(phones.guest.request, guest)).moves, {
          timeout: 5000,
        })
        .toEqual(["e2e4", "e7e5", "g1f3"]);
      await expect(knight).toBeVisible();
    } finally {
      release();
      await phones.close();
    }
  });
});
