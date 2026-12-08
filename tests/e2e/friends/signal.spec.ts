import { randomBytes } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { friendRoutes } from "../../../src/server/friends/routes.ts";
import { memoryStore } from "../../../src/server/friends/memoryStore.ts";
import { createUpstashStore } from "../../../src/server/friends/upstashStore.ts";
import type {
  GameView,
  SignalReport,
} from "../../../src/shared/friends/types.ts";
import {
  advanceClock,
  createInvite,
  freezeClock,
  gamePost,
  gameView,
  joinInvite,
  move,
  rematch,
  resign,
  type Player,
} from "./helpers.ts";

const signal = (
  request: APIRequestContext,
  player: Player,
  data: Record<string, unknown>,
) => gamePost(request, player, "signal", { round: 1, ...data });

test("relay reports preserve game state and stay scoped to the current playing round", async ({
  request,
}) => {
  const host = await createInvite(request);
  expect((await signal(request, host, { link: "live" })).status()).toBe(204);
  const guest = await joinInvite(request, host.code);
  expect((await gameView(request, guest)).otherSignal).toBeUndefined();
  const before = await gameView(request, host);
  const posted = await signal(request, host, { link: "live", rttMs: 40 });
  expect(posted.status()).toBe(204);
  expect(await posted.text()).toBe("");
  const after = await gameView(request, host);
  for (const key of [
    "version",
    "moves",
    "turn",
    "deadlineAt",
    "status",
  ] as const)
    expect(after[key]).toEqual(before[key]);
  expect(after.otherSignal).toBeUndefined();
  for (const data of [
    { link: "live", extra: 1 },
    ...[60001, -1, 1.5].map((rttMs) => ({ link: "live", rttMs })),
  ])
    expect((await signal(request, guest, data)).status()).toBe(400);
  expect(
    (
      await signal(
        request,
        { ...guest, secret: "0".repeat(32) },
        { link: "live" },
      )
    ).status(),
  ).toBe(403);
  const wrong = await signal(request, guest, { round: 2, link: "live" });
  expect(wrong.status()).toBe(409);
  expect(await wrong.json()).toEqual({ error: "conflict" });
  expect((await gameView(request, host)).otherSignal).toBeUndefined();
  expect(
    (await signal(request, guest, { link: "recovering", rttMs: 80 })).status(),
  ).toBe(204);
  const received = await gameView(request, host);
  expect(received.otherSignal).toMatchObject({ link: "recovering", rttMs: 80 });
  expect(received.otherSignal!.at).toBeLessThanOrEqual(received.serverTime);
  await resign(request, guest, 1);
  expect((await signal(request, guest, { link: "live" })).status()).toBe(204);
  expect((await gameView(request, host)).otherSignal).toBeUndefined();
  await rematch(request, host, 1);
  await rematch(request, guest, 1);
  expect((await gameView(request, host)).otherSignal).toBeUndefined();
  expect((await signal(request, guest, { link: "live" })).status()).toBe(409);
  expect(
    (
      await signal(request, guest, { round: 2, link: "live", rttMs: 22 })
    ).status(),
  ).toBe(204);
  expect((await gameView(request, host)).otherSignal?.rttMs).toBe(22);
  const timed = await createInvite(request);
  const timedGuest = await joinInvite(request, timed.code);
  await advanceClock(request, timed.gameId, 183000);
  expect((await signal(request, timedGuest, { link: "live" })).status()).toBe(
    204,
  );
  const rejected = await gamePost(request, timed, "moves", {
    round: 2,
    ply: 0,
    uci: "e2e4",
  });
  expect(rejected.status()).toBe(409);
  expect(await rejected.json()).toMatchObject({
    status: "playing",
    version: timedGuest.view.version,
  });
  const settled = await gameView(request, timed);
  expect(settled.result?.reason).toBe("timeout");
  expect(settled.otherSignal).toBeUndefined();
});

test("newest receipt wins and ties keep the stored report", async ({
  request,
}) => {
  const host = await createInvite(request);
  await freezeClock(request, host.gameId);
  const guest = await joinInvite(request, host.code);
  await advanceClock(request, host.gameId, 1000);
  await signal(request, guest, { link: "recovering" });
  await advanceClock(request, host.gameId, -1000);
  await signal(request, guest, { link: "live", rttMs: 40 });
  expect((await gameView(request, host)).otherSignal?.link).toBe("recovering");
  await advanceClock(request, host.gameId, 1000);
  await signal(request, guest, { link: "live", rttMs: 50 });
  expect((await gameView(request, host)).otherSignal?.link).toBe("recovering");
  await advanceClock(request, host.gameId, 1);
  await signal(request, guest, { link: "live", rttMs: 60 });
  expect((await gameView(request, host)).otherSignal).toMatchObject({
    link: "live",
    rttMs: 60,
  });
});

test("signal expiry leaves a live board playing", async ({ request }) => {
  const host = await createInvite(request);
  await freezeClock(request, host.gameId);
  const guest = await joinInvite(request, host.code);
  await signal(request, guest, { link: "live", rttMs: 300 });
  await advanceClock(request, host.gameId, 150000);
  await move(request, host, 1, 0, "e2e4");
  await move(request, guest, 1, 1, "e7e5");
  await advanceClock(request, host.gameId, 149999);
  const before = await gameView(request, host);
  expect(before.serverTime - before.otherSignal!.at).toBe(299999);
  expect(before.deadlineAt! - before.serverTime).toBe(30001);
  await advanceClock(request, host.gameId, 1);
  const after = await gameView(request, host);
  expect(after.otherSignal).toBeUndefined();
  expect(after.status).toBe("playing");
  expect(after.deadlineAt! - after.serverTime).toBe(30000);
});

function localGame() {
  let now = 1000;
  const clock = () => now;
  const store = memoryStore(clock);
  const app = friendRoutes({
    store,
    now: clock,
    random: randomBytes,
    newCode: () => "123456",
    rateKey: () => "test",
  });
  const post = (path: string, data: object) =>
    app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(data),
    });
  return {
    app,
    store,
    post,
    setNow: (value: number) => {
      now = value;
    },
  };
}
async function localPlayers(game: ReturnType<typeof localGame>) {
  const host = (await (
    await game.post("/invites", { animal: "fox" })
  ).json()) as { gameId: string; code: string; secret: string };
  const guest = (await (
    await game.post(`/invites/${host.code}/join`, { animal: "owl" })
  ).json()) as { secret: string };
  return { host, guest, path: `/games/${host.gameId}` };
}

test("memory signal eligibility and crossing with a committed resign", async () => {
  const game = localGame();
  const { host, guest, path } = await localPlayers(game);
  expect(
    (
      await game.post(`${path}/signal`, {
        secret: guest.secret,
        round: 1,
        link: "live",
      })
    ).status,
  ).toBe(204);
  expect((await game.store.getWithSignals(host.gameId))!.signals.b?.link).toBe(
    "live",
  );
  const extendedReport = { at: 1001, link: "live" as const, extra: "discard" };
  expect(
    await game.store.putSignal(host.gameId, {
      round: 1,
      color: "b",
      report: extendedReport,
      ttlMs: 300000,
    }),
  ).toBe("stored");
  expect((await game.store.getWithSignals(host.gameId))!.signals.b).toEqual({
    at: 1001,
    link: "live",
  });
  const objectWithToJSON = {
    at: 1002,
    link: "live" as const,
    toJSON: () => ({ at: 42, link: "recovering" }),
  };
  expect(
    await game.store.putSignal(host.gameId, {
      round: 1,
      color: "b",
      report: objectWithToJSON,
      ttlMs: 300000,
    }),
  ).toBe("stored");
  expect((await game.store.getWithSignals(host.gameId))!.signals.b).toEqual({
    at: 1002,
    link: "live",
  });
  const invalidReports = [
    Object.assign([], { at: 1002, link: "live" as const }),
    Object.assign([], {
      at: 1003,
      link: "live" as const,
      toJSON: () => ({ at: 1003, link: "live" }),
    }),
    7 as unknown as SignalReport,
  ];
  for (const report of invalidReports) {
    await expect(
      game.store.putSignal(host.gameId, {
        round: 1,
        color: "b",
        report,
        ttlMs: 300000,
      }),
    ).rejects.toThrow("friend store unavailable");
    expect((await game.store.getWithSignals(host.gameId))!.signals.b).toEqual({
      at: 1002,
      link: "live",
    });
    expect(
      await game.store.putSignal(host.gameId, {
        round: 2,
        color: "b",
        report,
        ttlMs: 300000,
      }),
    ).toBe("wrong-round");
  }
  let releaseRead: (() => void) | undefined;
  let readDone: (() => void) | undefined;
  const readStarted = new Promise<void>((resolve) => {
    readDone = resolve;
  });
  const crossingStore = {
    ...game.store,
    async putSignal(...args: Parameters<typeof game.store.putSignal>) {
      readDone!();
      await new Promise<void>((resolve) => {
        releaseRead = resolve;
      });
      return game.store.putSignal(...args);
    },
  };
  const crossing = friendRoutes({
    store: crossingStore,
    now: () => 1001,
    random: randomBytes,
    rateKey: () => "test",
  });
  const pending = crossing.request(`${path}/signal`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ secret: host.secret, round: 1, link: "live" }),
  });
  await readStarted;
  await game.post(`${path}/resign`, { secret: guest.secret, round: 1 });
  releaseRead!();
  expect((await pending).status).toBe(204);
  expect(
    (await game.store.getWithSignals(host.gameId))!.signals.w,
  ).toBeUndefined();
  expect(
    (
      await game.post(`${path}/signal`, {
        secret: host.secret,
        round: 1,
        link: "live",
      })
    ).status,
  ).toBe(204);
  await game.post(`${path}/rematch`, { secret: host.secret, round: 1 });
  await game.post(`${path}/rematch`, { secret: guest.secret, round: 1 });
  expect(
    (
      await game.post(`${path}/signal`, {
        secret: host.secret,
        round: 1,
        link: "live",
      })
    ).status,
  ).toBe(409);
  expect((await game.store.getWithSignals(host.gameId))!.signals).toEqual({});
  const resigned = localGame();
  const ended = await localPlayers(resigned);
  await resigned.post(`${ended.path}/resign`, {
    secret: ended.guest.secret,
    round: 1,
  });
  expect(
    (await resigned.store.getWithSignals(ended.host.gameId))!.signals,
  ).toEqual({});
  expect(
    (
      await resigned.post(`${ended.path}/signal`, {
        secret: ended.host.secret,
        round: 1,
        link: "live",
      })
    ).status,
  ).toBe(204);
  expect(
    (await resigned.store.getWithSignals(ended.host.gameId))!.signals,
  ).toEqual({});
  const expired = localGame();
  const fresh = await localPlayers(expired);
  const version = (await expired.store.get(fresh.host.gameId))!.version;
  expired.setNow(184000);
  expect(
    (
      await expired.post(`${fresh.path}/signal`, {
        secret: fresh.guest.secret,
        round: 1,
        link: "live",
      })
    ).status,
  ).toBe(204);
  expect(
    (await expired.store.getWithSignals(fresh.host.gameId))!.signals,
  ).toEqual({});
  expect(await expired.store.get(fresh.host.gameId)).toMatchObject({
    status: "playing",
    version,
  });
  const settled = await expired.app.request(
    `${fresh.path}?secret=${fresh.host.secret}`,
  );
  expect(((await settled.json()) as GameView).result?.reason).toBe("timeout");
});

async function frameReader(response: Response) {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  return {
    async next(): Promise<GameView> {
      while (!buffer.includes("\n\n")) {
        const part = await reader.read();
        if (part.done) throw new Error("stream ended");
        buffer += decoder.decode(part.value, { stream: true });
      }
      const end = buffer.indexOf("\n\n");
      const raw = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const data = raw.split("\n").find((line) => line.startsWith("data: "));
      if (!data) throw new Error("missing frame");
      return JSON.parse(data.slice(6)) as GameView;
    },
    cancel: () => reader.cancel(),
  };
}

async function withinTwoSeconds<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("frame timed out")), 2000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

test("stream emits changed and absent signals at equal clock and version", async () => {
  const game = localGame();
  const { host, guest, path } = await localPlayers(game);
  const stream = await frameReader(
    await game.app.request(`${path}/events?secret=${host.secret}`),
  );
  try {
    const initial = await stream.next();
    for (const [at, link, rttMs] of [
      [1001, "live", 300],
      [1002, "recovering", undefined],
    ] as const) {
      game.setNow(at);
      const clock = await stream.next();
      expect(clock.serverTime).toBe(at);
      expect(
        (
          await game.post(`${path}/signal`, {
            secret: guest.secret,
            round: 1,
            link,
            ...(rttMs === undefined ? {} : { rttMs }),
          })
        ).status,
      ).toBe(204);
      const next = await withinTwoSeconds(stream.next());
      expect(next.version).toBe(initial.version);
      expect(next.serverTime).toBe(clock.serverTime);
      expect(next.otherSignal).toMatchObject({
        link,
        ...(rttMs === undefined ? {} : { rttMs }),
      });
    }
  } finally {
    await stream.cancel();
  }
  const record = (await game.store.get(host.gameId))!;
  let present = true;
  const remote = createUpstashStore({
    url: "http://fake.invalid",
    token: "test",
    fetch: async () =>
      new Response(
        JSON.stringify({
          result: [
            JSON.stringify(record),
            false,
            present ? JSON.stringify({ at: 1002, link: "live" }) : false,
          ],
        }),
      ),
  });
  const app = friendRoutes({
    store: remote,
    now: () => 1002,
    random: randomBytes,
    rateKey: () => "test",
  });
  const other = await frameReader(
    await app.request(`${path}/events?secret=${host.secret}`),
  );
  try {
    const first = await other.next();
    expect(first.otherSignal?.link).toBe("live");
    present = false;
    const next = await withinTwoSeconds(other.next());
    expect(next.otherSignal).toBeUndefined();
    expect(next.serverTime).toBe(first.serverTime);
    expect(next.version).toBe(first.version);
    const pending = other.next();
    expect(
      await Promise.race([
        pending.then(() => "frame"),
        new Promise<string>((resolve) =>
          setTimeout(() => resolve("silent"), 1500),
        ),
      ]),
    ).toBe("silent");
    void pending.catch(() => {});
  } finally {
    await other.cancel();
  }
});
