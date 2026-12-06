import { expect, test } from "@playwright/test";
import {
  advanceClock,
  createInvite,
  gamePost,
  gameView,
  joinInvite,
  leave,
  move,
  rematch,
  resign,
} from "./helpers.js";

test("rematches swap colors, preserve the result until paired, and reject stale rounds and leave", async ({
  request,
}) => {
  const host = await createInvite(request);
  const guest = await joinInvite(request, host.code);
  const ended = await resign(request, host, 1);
  const vote = await rematch(request, host, 1);
  expect(vote.result).toEqual(ended.result);
  expect(vote.rematch.you).toBe(true);
  expect((await gameView(request, guest)).rematch.other).toBe(true);
  expect((await rematch(request, host, 1)).version).toBe(vote.version);
  const second = await rematch(request, guest, 1);
  expect(second).toMatchObject({
    round: 2,
    status: "playing",
    you: "w",
    turn: "w",
    moves: [],
  });
  expect(second.deadlineAt).toBeGreaterThan(second.serverTime);
  expect((await gameView(request, host)).you).toBe("b");
  const staleMove = await gamePost(request, host, "moves", {
    round: 1,
    ply: 0,
    uci: "e2e4",
  });
  expect(staleMove.status()).toBe(409);
  expect((await staleMove.json()).version).toBe(second.version);
  const staleLeave = await gamePost(request, guest, "leave", { round: 1 });
  expect(staleLeave.status()).toBe(409);
  expect((await staleLeave.json()).version).toBe(second.version);
  expect(
    (await gamePost(request, host, "rematch", { round: 2 })).status(),
  ).toBe(409);
  await move(request, guest, 2, 0, "e2e4");
  const secondEnd = await resign(request, host, 2);
  const staleVote = await gamePost(request, host, "rematch", { round: 1 });
  expect(staleVote.status()).toBe(409);
  expect((await staleVote.json()).version).toBe(secondEnd.version);
  await rematch(request, host, 2);
  const third = await rematch(request, guest, 2);
  expect(third.round).toBe(3);
  expect(third.you).toBe("b");
  expect((await gameView(request, host)).you).toBe("w");
  await resign(request, guest, 3);
  await rematch(request, host, 3);
  const departed = await leave(request, guest, 3);
  expect(departed.otherLeft).toBe(false);
  const hostView = await gameView(request, host);
  expect(hostView.otherLeft).toBe(true);
  for (const player of [host, guest]) {
    const denied = await gamePost(request, player, "rematch", { round: 3 });
    expect(denied.status()).toBe(409);
    expect((await denied.json()).version).toBe(departed.version);
  }
  expect((await leave(request, guest, 3)).version).toBe(departed.version);
});

test("a stale rematch does not settle an expired newer round", async ({
  request,
}) => {
  const host = await createInvite(request);
  const guest = await joinInvite(request, host.code);
  await resign(request, host, 1);
  await rematch(request, host, 1);
  const second = await rematch(request, guest, 1);
  await advanceClock(request, host.gameId, 183_000);
  const stale = await gamePost(request, host, "rematch", { round: 1 });
  expect(stale.status()).toBe(409);
  const state = await stale.json();
  expect(state.version).toBe(second.version);
  expect(state.status).toBe("playing");
  expect((await gameView(request, host)).result?.reason).toBe("timeout");
});
