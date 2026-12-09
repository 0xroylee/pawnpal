import { randomBytes } from "node:crypto";
import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type Page,
  type Request,
} from "@playwright/test";
import { playMove } from "../helpers.js";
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
  twoPhones,
  withAuditedServer,
  withPrivateServer,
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

type SignalWindow = {
  signalFrames: GameView[];
  signalFrameTimes: number[];
  clockShift: number;
  clockFrozen?: number;
  clockRaw: () => number;
  clockTick: () => void;
  ticks: number;
  manualTicks?: boolean;
  signalStarts: { at: number; tick: number }[];
  signalAnswers: { index: number; at: number }[];
  signalAborts: { index: number; at: number; tick: number }[];
  signalBodies: string[];
  noticeEvents: string[];
};
async function browserGame(
  browser: Browser,
  url: string,
  options?: { frozenAt?: number },
) {
  const phones = await twoPhones(browser, url, { width: 390, height: 844 });
  const host = await createInvite(phones.host.request);
  const guest = await joinInvite(phones.guest.request, host.code);
  await phones.host.addInitScript(
    ({ gameId, secret, frozenAt }) => {
      localStorage.setItem(
        `pawnpal.friend.${gameId}`,
        JSON.stringify({ secret, round: 1, analyses: {} }),
      );
      const w = window as unknown as SignalWindow;
      w.signalFrames = [];
      w.signalFrameTimes = [];
      w.signalBodies = [];
      w.signalStarts = [];
      w.signalAnswers = [];
      w.signalAborts = [];
      w.ticks = 0;
      w.noticeEvents = [];
      if (frozenAt !== undefined) w.clockFrozen = frozenAt;
      const fetchOriginal = window.fetch.bind(window);
      window.fetch = async (...args) => {
        const input = args[0];
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        const index = url.includes("/signal")
          ? w.signalStarts.push({ at: performance.now(), tick: w.ticks }) - 1
          : undefined;
        let response: Response;
        try {
          response = await fetchOriginal(...args);
        } catch (error) {
          if (
            index !== undefined &&
            error instanceof Error &&
            error.name === "AbortError"
          )
            w.signalAborts.push({
              index,
              at: performance.now(),
              tick: w.ticks,
            });
          throw error;
        }
        if (response.url.includes("/signal")) {
          try {
            w.signalBodies.push(await response.clone().text());
          } catch {
            // A failed body read must not prevent the response reaching the app.
          }
        }
        if (index !== undefined)
          w.signalAnswers.push({ index, at: performance.now() });
        return response;
      };
      w.clockShift = 0;
      w.clockTick = () => {};
      const now = performance.now.bind(performance);
      w.clockRaw = now;
      Object.defineProperty(performance, "now", {
        value: () => w.clockFrozen ?? now() + w.clockShift,
      });
      const interval = window.setInterval.bind(window);
      Object.defineProperty(window, "setInterval", {
        value: (
          handler: TimerHandler,
          timeout?: number,
          ...args: unknown[]
        ) => {
          if (timeout === 1000 && typeof handler === "function") {
            const run = (...a: unknown[]) => {
              w.ticks++;
              handler(...a);
            };
            const automatic = (...a: unknown[]) => {
              if (!w.manualTicks) run(...a);
            };
            w.clockTick = () => run(...args);
            return interval(automatic, timeout, ...args);
          }
          return interval(handler, timeout, ...args);
        },
      });
      const add = EventSource.prototype.addEventListener;
      Object.defineProperty(EventSource.prototype, "addEventListener", {
        value: function (
          this: EventSource,
          type: string,
          listener: EventListenerOrEventListenerObject,
          options?: boolean | AddEventListenerOptions,
        ) {
          if (type === "state")
            add.call(this, "state", (event: Event) => {
              w.signalFrames.push(
                JSON.parse((event as MessageEvent<string>).data) as GameView,
              );
              w.signalFrameTimes.push(Date.now());
            });
          return add.call(this, type, listener, options);
        },
      });
    },
    { ...host, frozenAt: options?.frozenAt },
  );
  const page = await phones.host.newPage();
  return { phones, host, guest, page };
}
const indicator = (page: Page) =>
  page.locator(".pp-game__opponent:visible .pp-signal");
const frames = (page: Page) =>
  page.evaluate(() => (window as unknown as SignalWindow).signalFrames);
async function nextFrame(page: Page, count: number) {
  await expect
    .poll(async () => (await frames(page)).length, { timeout: 3000 })
    .toBeGreaterThan(count);
  return (await frames(page)).at(-1)!;
}
async function tick(page: Page, shift: number) {
  await page.evaluate((value) => {
    const w = window as unknown as SignalWindow;
    w.clockShift += value;
    w.clockTick();
  }, shift);
}
async function setPageClock(page: Page, value: number) {
  return page.evaluate((frozenAt) => {
    const w = window as unknown as SignalWindow;
    const counts = { frames: w.signalFrames.length, ticks: w.ticks };
    w.clockFrozen = frozenAt;
    w.clockTick();
    return counts;
  }, value);
}
async function manualTicks(page: Page): Promise<number> {
  return page.evaluate(() => {
    const w = window as unknown as SignalWindow;
    w.manualTicks = true;
    return w.ticks;
  });
}
async function freezePageClock(page: Page): Promise<number> {
  return page.evaluate(() => {
    const w = window as unknown as SignalWindow;
    const at = performance.now();
    w.clockFrozen = at;
    return at;
  });
}
async function thawPageClock(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as SignalWindow;
    if (w.clockFrozen !== undefined) {
      w.clockShift = w.clockFrozen - w.clockRaw();
      w.clockFrozen = undefined;
    }
  });
}
async function painted(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}
async function recordNotice(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as SignalWindow;
    const status = document.querySelector(
      '.pp-friend-strip__status [role="status"]',
    );
    if (!status) throw new Error("Friend status not mounted");
    w.noticeEvents = [];
    const text = (node: Node) =>
      node.textContent?.includes("Reconnecting...") ?? false;
    new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === "characterData") {
          if (record.oldValue?.includes("Reconnecting..."))
            w.noticeEvents.push("hidden");
          if (text(record.target)) w.noticeEvents.push("shown");
        } else {
          for (const node of record.removedNodes)
            if (text(node)) w.noticeEvents.push("hidden");
          for (const node of record.addedNodes)
            if (text(node)) w.noticeEvents.push("shown");
        }
      }
    }).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      characterDataOldValue: true,
    });
  });
}
const noticeEvents = (page: Page) =>
  page.evaluate(() => (window as unknown as SignalWindow).noticeEvents);
async function opened(page: Page, host: Player) {
  await page.goto(`/play/?game=${host.gameId}`);
  await expect(page.getByText("Your move!")).toBeVisible();
  await expect.poll(async () => (await frames(page)).length).toBeGreaterThan(0);
}

test("phone reports after its first frame and at the specified cadence", async ({
  browser,
}) => {
  test.setTimeout(30000);
  await withPrivateServer(async (url) => {
    const { phones, host, guest, page } = await browserGame(browser, url, {
      frozenAt: 100000,
    });
    try {
      await phones.guest.addInitScript(
        ({ gameId, secret }) =>
          localStorage.setItem(
            `pawnpal.friend.${gameId}`,
            JSON.stringify({ secret, round: 1, analyses: {} }),
          ),
        guest,
      );
      const other = await phones.guest.newPage();
      const path = `/api/friends/games/${host.gameId}/signal`;
      const observed: {
        request: Request;
        start: number;
        end?: number;
        status?: number;
      }[] = [];
      page.on("request", (request) => {
        if (
          new URL(request.url()).pathname === path &&
          request.method() === "POST"
        )
          observed.push({ request, start: Date.now() });
      });
      page.on("response", (response) => {
        const item = observed.find(
          (entry) => entry.request === response.request(),
        );
        if (item) {
          item.end = Date.now();
          item.status = response.status();
        }
      });
      await Promise.all([
        opened(page, host),
        other.goto(`/play/?game=${host.gameId}`),
      ]);
      await expect
        .poll(() => observed[0]?.status, { timeout: 15000 })
        .toBe(204);
      expect(observed[0]!.request.postDataJSON()).toEqual({
        secret: host.secret,
        round: 1,
        link: "live",
      });
      const firstFrameAt = await page.evaluate(
        () => (window as unknown as SignalWindow).signalFrameTimes[0]!,
      );
      expect(observed[0]!.start - firstFrameAt).toBeGreaterThanOrEqual(0);
      expect(observed[0]!.start - firstFrameAt).toBeLessThanOrEqual(2000);
      await expect
        .poll(
          () =>
            page.evaluate(
              () => (window as unknown as SignalWindow).signalAnswers.length,
            ),
          { timeout: 15000 },
        )
        .toBeGreaterThanOrEqual(1);
      let lastTick = await manualTicks(page);
      for (let i = 1; i <= 2; i++) {
        const base = 100000 + 5000 * i;
        const before = await setPageClock(page, base - 1);
        await nextFrame(page, before.frames);
        await setPageClock(page, base - 1);
        await painted(page);
        expect(
          await page.evaluate(() => {
            const w = window as unknown as SignalWindow;
            return { starts: w.signalStarts.length, ticks: w.ticks };
          }),
        ).toEqual({ starts: i, ticks: lastTick + 2 });
        const crossingTick = lastTick + 3;
        await setPageClock(page, base);
        await expect
          .poll(
            () =>
              page.evaluate(
                () => (window as unknown as SignalWindow).signalStarts.length,
              ),
            { timeout: 5000 },
          )
          .toBe(i + 1);
        expect(
          await page.evaluate((index) => {
            const w = window as unknown as SignalWindow;
            return { start: w.signalStarts[index], ticks: w.ticks };
          }, i),
        ).toEqual({
          start: { at: base, tick: crossingTick },
          ticks: crossingTick,
        });
        lastTick = crossingTick;
        await expect
          .poll(
            () =>
              page.evaluate(
                () => (window as unknown as SignalWindow).signalAnswers.length,
              ),
            { timeout: 15000 },
          )
          .toBeGreaterThanOrEqual(i + 1);
        await expect
          .poll(
            () => observed.filter((item) => item.status !== undefined).length,
            {
              timeout: 15000,
            },
          )
          .toBeGreaterThanOrEqual(i + 1);
        const { starts, answers } = await page.evaluate(() => {
          const w = window as unknown as SignalWindow;
          return { starts: w.signalStarts, answers: w.signalAnswers };
        });
        const delta = starts[i]!.at - starts[i - 1]!.at;
        const latency =
          answers.find((answer) => answer.index === i - 1)!.at -
          starts[i - 1]!.at;
        expect(starts[i]!.at).toBe(base);
        expect(delta).toBeGreaterThanOrEqual(5000);
        expect(delta).toBeLessThanOrEqual(5000 + latency + 1000);
        expect(delta).toBeLessThanOrEqual(6500);
      }
      await expect
        .poll(() =>
          page.evaluate(
            () => (window as unknown as SignalWindow).signalBodies.length,
          ),
        )
        .toBeGreaterThanOrEqual(3);
      expect(
        (
          await page.evaluate(
            () => (window as unknown as SignalWindow).signalBodies,
          )
        ).slice(0, 3),
      ).toEqual(["", "", ""]);
      for (const [i, item] of observed.slice(0, 3).entries()) {
        expect(item.status).toBe(204);
        if (i) {
          const data = item.request.postDataJSON();
          expect(data).toEqual({
            secret: host.secret,
            round: 1,
            link: "live",
            rttMs: expect.any(Number),
          });
          expect(Number.isInteger(data.rttMs)).toBe(true);
          expect(data.rttMs).toBeGreaterThanOrEqual(0);
          expect(data.rttMs).toBeLessThanOrEqual(60000);
        }
      }
    } finally {
      await phones.close();
    }
  });
});

test("friend signal shows good, measuring, delay and slow", async ({
  browser,
}) => {
  await withPrivateServer(async (url) => {
    const { phones, host, guest, page } = await browserGame(browser, url);
    try {
      await opened(page, host);
      await signal(phones.guest.request, guest, { link: "live" });
      await expect(indicator(page)).toHaveAttribute("data-signal", "good", {
        timeout: 3000,
      });
      const button = indicator(page).getByRole("button", {
        name: "Owl's connection is good",
      });
      await button.click();
      await expect(indicator(page)).toContainText("Measuring...");
      await button.click();
      await expect(indicator(page).locator(".pp-signal__label")).toHaveCount(0);
      for (const rttMs of [320, 999, 1000]) {
        await signal(phones.guest.request, guest, { link: "live", rttMs });
        await expect
          .poll(async () => (await frames(page)).at(-1)?.otherSignal?.rttMs)
          .toBe(rttMs);
        await expect(indicator(page)).toHaveAttribute(
          "data-signal",
          rttMs === 1000 ? "slow" : "good",
        );
        if (rttMs === 320) {
          await button.click();
          await expect(indicator(page)).toContainText("320 ms");
          await button.click();
        }
      }
      await indicator(page)
        .getByRole("button", { name: "Owl's connection is slow" })
        .click();
      await expect(indicator(page)).toContainText("1000 ms");
    } finally {
      await phones.close();
    }
  });
});

test("same-time stream frames update the friend signal", async ({
  browser,
}) => {
  await withPrivateServer(async (url) => {
    const { phones, host, guest, page } = await browserGame(browser, url);
    try {
      await freezeClock(phones.host.request, host.gameId);
      await opened(page, host);
      await signal(phones.guest.request, guest, { link: "live", rttMs: 300 });
      await expect(indicator(page)).toHaveAttribute("data-signal", "good");
      for (const link of ["recovering", "live"] as const) {
        let count = (await frames(page)).length;
        await advanceClock(phones.host.request, host.gameId, 1);
        const clock = await nextFrame(page, count);
        count = (await frames(page)).length;
        await signal(phones.guest.request, guest, {
          link,
          ...(link === "live" ? { rttMs: 300 } : {}),
        });
        const changed = await nextFrame(page, count);
        expect(changed.version).toBe(clock.version);
        expect(changed.serverTime).toBe(clock.serverTime);
        expect(changed.otherSignal?.link).toBe(link);
        await expect(indicator(page)).toHaveAttribute(
          "data-signal",
          link === "live" ? "good" : "reconnecting",
        );
      }
    } finally {
      await phones.close();
    }
  });
});

test("friend recovering closes the delay label", async ({ browser }) => {
  await withPrivateServer(async (url) => {
    const { phones, host, guest, page } = await browserGame(browser, url);
    try {
      await opened(page, host);
      await signal(phones.guest.request, guest, { link: "live", rttMs: 300 });
      await expect(indicator(page)).toHaveAttribute("data-signal", "good");
      await indicator(page).getByRole("button").click();
      await expect(indicator(page)).toContainText("300 ms");
      await signal(phones.guest.request, guest, {
        link: "recovering",
        rttMs: 50,
      });
      await expect(indicator(page)).toHaveAttribute(
        "data-signal",
        "reconnecting",
      );
      await expect(indicator(page).locator(".pp-signal__label")).toHaveCount(0);
      await indicator(page)
        .getByRole("button", { name: "Owl is reconnecting" })
        .click();
      await expect(indicator(page)).toContainText("Reconnecting...");
    } finally {
      await phones.close();
    }
  });
});

test("retired reports stay quiet, record the timeout floor and never reach the relay", async ({
  browser,
}) => {
  test.setTimeout(90000);
  await withAuditedServer(async (url, visits) => {
    const { phones, host, guest, page } = await browserGame(browser, url);
    let releaseA = () => {};
    let releaseB = () => {};
    let releaseLast = () => {};
    const gateA = new Promise<void>((r) => {
      releaseA = r;
    });
    const gateB = new Promise<void>((r) => {
      releaseB = r;
    });
    const gateLast = new Promise<void>((r) => {
      releaseLast = r;
    });
    const held: Request[] = [];
    const starts: number[] = [];
    const failures = new Map<Request, number>();
    const finished: Promise<void>[] = [];
    try {
      const path = `/api/friends/games/${host.gameId}/signal`;
      const matcher = (url: URL) => url.pathname === path;
      let signalCount = 0;
      await page.route(matcher, async (route) => {
        signalCount++;
        if (signalCount === 2) {
          const delay = route.request().postDataJSON().rttMs + 1000;
          await new Promise<void>((resolve) => setTimeout(resolve, delay));
        }
        await route.continue();
      });
      const first = page.waitForResponse(
        (r) => new URL(r.url()).pathname === path && r.status() === 204,
      );
      await opened(page, host);
      await first;
      const second = await page.waitForResponse(
        (r) => new URL(r.url()).pathname === path && r.status() === 204,
      );
      await page.unroute(matcher);
      const firstSample = second.request().postDataJSON().rttMs;
      const baseline = visits("POST", path);
      await recordNotice(page);
      page.on("requestfailed", (request) => failures.set(request, Date.now()));
      await page.route(
        (url) => url.pathname === path,
        async (route) => {
          const index = held.push(route.request()) - 1;
          starts.push(Date.now());
          let done = () => {};
          finished.push(
            new Promise<void>((r) => {
              done = r;
            }),
          );
          await (index < 3 ? gateA : index === 3 ? gateB : gateLast);
          try {
            await route.continue();
          } catch {
            // The browser may reject continuation after aborting the request.
          } finally {
            done();
          }
        },
      );
      await expect
        .poll(() => held.length, { timeout: 35000 })
        .toBeGreaterThanOrEqual(1);
      const initial = held[0]!.postDataJSON().rttMs;
      expect(initial).toBeLessThan(5000);
      await playMove(page, "e2e4");
      await expect
        .poll(async () => (await gameView(phones.guest.request, guest)).moves)
        .toEqual(["e2e4"]);
      await expect
        .poll(() => held.length, { timeout: 35000 })
        .toBeGreaterThanOrEqual(4);
      for (const request of held.slice(0, 3))
        await expect
          .poll(() => request.failure()?.errorText)
          .toMatch(/abort|cancel/i);
      for (const [index, request] of held.slice(0, 3).entries()) {
        await expect.poll(() => failures.has(request)).toBe(true);
        const retiredAt = failures.get(request)!;
        expect(retiredAt - starts[index]!).toBeGreaterThanOrEqual(4900);
        expect(retiredAt - starts[index]!).toBeLessThan(6500);
        expect(starts[index + 1]! - retiredAt).toBeGreaterThanOrEqual(0);
        expect(starts[index + 1]! - retiredAt).toBeLessThan(2500);
      }
      await expect
        .poll(() =>
          page.evaluate(
            () => (window as unknown as SignalWindow).signalAborts.length,
          ),
        )
        .toBeGreaterThanOrEqual(3);
      const { signalStarts, signalAborts } = await page.evaluate(() => {
        const w = window as unknown as SignalWindow;
        return { signalStarts: w.signalStarts, signalAborts: w.signalAborts };
      });
      expect(signalStarts).toHaveLength(held.length + 2);
      for (let j = 0; j < 3; j++) {
        const k = j + 2;
        const abort = signalAborts.find((item) => item.index === k)!;
        expect(signalStarts[k + 1]!.tick - abort.tick).toBe(1);
        expect(signalStarts[k + 1]!.at - abort.at).toBeGreaterThanOrEqual(0);
      }
      const values = held.map((request) => request.postDataJSON().rttMs);
      expect(values[0]).toBe(firstSample);
      expect(values[1]).toBeGreaterThanOrEqual(firstSample + 1000);
      expect(values[1]).toBeGreaterThanOrEqual(values[0]);
      expect(values[0]).toBeLessThanOrEqual(firstSample);
      expect(values[1]).toBeGreaterThanOrEqual(firstSample);
      expect([values[0], values[1]]).toContain(firstSample);
      expect(values[1]).toBeLessThan(5000);
      expect(values[2]).toBe(5000);
      expect(values[3]).toBe(5000);
      expect(
        await page.getByText("Reconnecting...", { exact: true }).count(),
      ).toBe(0);
      expect(await noticeEvents(page)).not.toContain("shown");
      releaseA();
      await Promise.all(finished.slice(0, 3));
      const barrier = "/api/friends/dev/ready";
      const count = visits("GET", barrier);
      await phones.host.request.get(barrier);
      await expect.poll(() => visits("GET", barrier)).toBe(count + 1);
      expect(visits("POST", path)).toBe(baseline);
      const response = page.waitForResponse(
        (r) => new URL(r.url()).pathname === path && r.status() === 204,
      );
      expect(Date.now() - starts[3]!).toBeLessThan(5000);
      releaseB();
      await response;
      await expect.poll(() => visits("POST", path)).toBe(baseline + 1);
      expect(
        (await gameView(phones.guest.request, guest)).otherSignal,
      ).toMatchObject({ rttMs: 5000, link: "live" });
      await expect
        .poll(() => held.length, { timeout: 8000 })
        .toBeGreaterThanOrEqual(5);
      await resign(phones.guest.request, guest, 1);
      await expect(
        page.getByRole("button", { name: "Play again" }),
      ).toBeVisible();
      const resultAt = Date.now();
      await expect
        .poll(() => held[4]?.failure()?.errorText, { timeout: 2000 })
        .toMatch(/abort|cancel/i);
      await expect.poll(() => failures.has(held[4]!)).toBe(true);
      expect(failures.get(held[4]!)! - starts[4]!).toBeLessThan(5000);
      expect(failures.get(held[4]!)! - resultAt).toBeLessThan(2000);
      expect(await noticeEvents(page)).not.toContain("shown");
    } finally {
      releaseA();
      releaseB();
      releaseLast();
      await phones.close();
    }
  });
});

test("a held report retires on the first tick at its 5 s deadline", async ({
  browser,
}) => {
  test.setTimeout(30000);
  await withPrivateServer(async (url) => {
    const { phones, host, page } = await browserGame(browser, url, {
      frozenAt: 100000,
    });
    let release = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    try {
      const path = `/api/friends/games/${host.gameId}/signal`;
      let seen = 0;
      await page.route(
        (url) => url.pathname === path,
        async (route) => {
          const first = seen++ === 0;
          if (first) await gate;
          await route.continue().catch(() => undefined);
        },
      );
      await opened(page, host);
      await expect
        .poll(
          () =>
            page.evaluate(
              () => (window as unknown as SignalWindow).signalStarts.length,
            ),
          { timeout: 15000 },
        )
        .toBe(1);
      expect(
        await page.evaluate(
          () => (window as unknown as SignalWindow).signalStarts[0]!.at,
        ),
      ).toBe(100000);
      const initialTick = await manualTicks(page);
      await setPageClock(page, 104999);
      await painted(page);
      await setPageClock(page, 104999);
      await painted(page);
      expect(
        await page.evaluate(() => {
          const w = window as unknown as SignalWindow;
          return {
            aborts: w.signalAborts.length,
            starts: w.signalStarts.length,
            ticks: w.ticks,
          };
        }),
      ).toEqual({ aborts: 0, starts: 1, ticks: initialTick + 2 });
      const crossingTick = initialTick + 3;
      await setPageClock(page, 105000);
      await expect
        .poll(
          () =>
            page.evaluate(
              () => (window as unknown as SignalWindow).signalAborts.length,
            ),
          { timeout: 5000 },
        )
        .toBe(1);
      expect(
        await page.evaluate(() => {
          const w = window as unknown as SignalWindow;
          return {
            abort: w.signalAborts[0],
            starts: w.signalStarts.length,
            ticks: w.ticks,
          };
        }),
      ).toEqual({
        abort: { index: 0, at: 105000, tick: crossingTick },
        starts: 1,
        ticks: crossingTick,
      });
      await setPageClock(page, 105000);
      await expect
        .poll(
          () =>
            page.evaluate(
              () => (window as unknown as SignalWindow).signalStarts.length,
            ),
          { timeout: 5000 },
        )
        .toBe(2);
      expect(
        await page.evaluate(() => {
          const w = window as unknown as SignalWindow;
          return { retry: w.signalStarts[1], ticks: w.ticks };
        }),
      ).toEqual({
        retry: { at: 105000, tick: crossingTick + 1 },
        ticks: crossingTick + 1,
      });
    } finally {
      release();
      await phones.close();
    }
  });
});

test("friend signal ages at twelve seconds and disappears on expiry", async ({
  browser,
}) => {
  await withPrivateServer(async (url) => {
    const { phones, host, guest, page } = await browserGame(browser, url);
    try {
      await freezeClock(phones.host.request, host.gameId);
      await opened(page, host);
      await signal(phones.guest.request, guest, { link: "live", rttMs: 300 });
      await expect(indicator(page)).toHaveAttribute("data-signal", "good");
      await indicator(page).getByRole("button").click();
      await expect(indicator(page)).toContainText("300 ms");
      let count = (await frames(page)).length;
      await advanceClock(phones.host.request, host.gameId, 12000);
      let view = await nextFrame(page, count);
      expect(view.serverTime - view.otherSignal!.at).toBe(12000);
      await expect(indicator(page)).toHaveAttribute("data-signal", "good");
      count = (await frames(page)).length;
      await advanceClock(phones.host.request, host.gameId, 1);
      view = await nextFrame(page, count);
      expect(view.serverTime - view.otherSignal!.at).toBe(12001);
      await expect(indicator(page)).toHaveAttribute(
        "data-signal",
        "reconnecting",
      );
      await expect(indicator(page).locator(".pp-signal__label")).toHaveCount(0);
      await indicator(page)
        .getByRole("button", { name: "Owl is reconnecting" })
        .click();
      await expect(indicator(page)).toContainText("Reconnecting...");
      await signal(phones.guest.request, guest, { link: "live", rttMs: 300 });
      await expect(indicator(page)).toHaveAttribute("data-signal", "good");
    } finally {
      await phones.close();
    }
  });
  await withPrivateServer(async (url) => {
    const { phones, host, guest, page } = await browserGame(browser, url);
    try {
      await freezeClock(phones.host.request, host.gameId);
      await opened(page, host);
      await signal(phones.guest.request, guest, { link: "live", rttMs: 300 });
      await expect(indicator(page)).toHaveAttribute("data-signal", "good");
      await advanceClock(phones.host.request, host.gameId, 150000);
      await playMove(page, "e2e4");
      await move(phones.guest.request, guest, 1, 1, "e7e5");
      let count = (await frames(page)).length;
      await advanceClock(phones.host.request, host.gameId, 149999);
      let view = await nextFrame(page, count);
      expect(view.serverTime - view.otherSignal!.at).toBe(299999);
      await expect(indicator(page)).toHaveAttribute(
        "data-signal",
        "reconnecting",
      );
      count = (await frames(page)).length;
      await advanceClock(phones.host.request, host.gameId, 1);
      view = await nextFrame(page, count);
      expect(view.otherSignal).toBeUndefined();
      await expect(indicator(page)).toHaveCount(0);
      await expect(page.getByText("Your move!")).toBeVisible();
    } finally {
      await phones.close();
    }
  });
});

test("a reloaded board waits for its stream to seed the signal", async ({
  browser,
}) => {
  await withPrivateServer(async (url) => {
    const { phones, host, guest, page } = await browserGame(browser, url);
    let release = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    try {
      await resign(phones.guest.request, guest, 1);
      await rematch(phones.host.request, host, 1);
      await rematch(phones.guest.request, guest, 1);
      await signal(phones.guest.request, guest, {
        round: 2,
        link: "live",
        rttMs: 450,
      });
      await page.route("**/api/friends/games/*/events?*", async (route) => {
        await gate;
        await route.continue().catch(() => undefined);
      });
      const answer = page.waitForResponse(
        (r) =>
          r.request().method() === "GET" &&
          new URL(r.url()).pathname === `/api/friends/games/${host.gameId}`,
      );
      await page.goto(`/play/?game=${host.gameId}`);
      expect((await (await answer).json()).otherSignal.rttMs).toBe(450);
      await expect(page.getByText("Owl is thinking...")).toBeVisible();
      expect(await indicator(page).count()).toBe(0);
      expect(
        await page.getByText("Reconnecting...", { exact: true }).count(),
      ).toBe(0);
      release();
      await expect(indicator(page)).toHaveAttribute("data-signal", "good", {
        timeout: 2000,
      });
      await indicator(page).getByRole("button").click();
      await expect(indicator(page)).toContainText("450 ms");
    } finally {
      release();
      await phones.close();
    }
  });
});

test("a newer round action clears the signal until the reopened stream", async ({
  browser,
}) => {
  await withPrivateServer(async (url) => {
    const { phones, host, guest, page } = await browserGame(browser, url);
    let release = () => {};
    let seen = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const held = new Promise<void>((r) => {
      seen = r;
    });
    try {
      await opened(page, host);
      await signal(phones.guest.request, guest, { link: "live", rttMs: 300 });
      await expect(indicator(page)).toHaveAttribute("data-signal", "good");
      await indicator(page).getByRole("button").click();
      await expect(indicator(page)).toContainText("300 ms");
      await page.route(
        (url) => url.pathname === `/api/friends/games/${host.gameId}`,
        async (route) => {
          if (route.request().method() !== "GET") return route.continue();
          seen();
          await gate;
          await route.continue().catch(() => undefined);
        },
      );
      expect(
        (
          await phones.host.request.post("/api/friends/dev/close-streams", {
            data: { gameId: host.gameId },
          })
        ).status(),
      ).toBe(200);
      await held;
      await expect(indicator(page)).toContainText("300 ms");
      await page.getByRole("button", { name: "Give up", exact: true }).click();
      await page.getByRole("button", { name: "Yes, give up" }).click();
      await expect(
        page.getByRole("button", { name: "Play again" }),
      ).toBeVisible();
      await rematch(phones.guest.request, guest, 1);
      await page.getByRole("button", { name: "Play again" }).click();
      await expect(page.getByText("Owl is thinking...")).toBeVisible();
      expect(await indicator(page).count()).toBe(0);
      expect(
        await page.getByText("Reconnecting...", { exact: true }).count(),
      ).toBe(0);
      await signal(phones.guest.request, guest, {
        round: 2,
        link: "live",
        rttMs: 450,
      });
      release();
      await expect(indicator(page)).toHaveAttribute("data-signal", "good", {
        timeout: 2000,
      });
      await indicator(page).getByRole("button").click();
      await expect(indicator(page)).toContainText("450 ms");
      const wrong = await signal(phones.guest.request, guest, {
        round: 1,
        link: "live",
      });
      expect(wrong.status()).toBe(409);
      expect(await wrong.json()).toEqual({ error: "conflict" });
      await expect(indicator(page)).toContainText("450 ms");
    } finally {
      release();
      await phones.close();
    }
  });
});

test("own stream recovery reports recovering without clearing its notice", async ({
  browser,
}) => {
  test.setTimeout(40000);
  await withPrivateServer(async (url) => {
    const { phones, host, guest, page } = await browserGame(browser, url);
    let release = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let releaseReport = () => {};
    const reportGate = new Promise<void>((r) => {
      releaseReport = r;
    });
    let refresh: ReturnType<typeof setInterval> | undefined;
    try {
      const path = `/api/friends/games/${host.gameId}/signal`;
      const first = page.waitForRequest(
        (r) =>
          new URL(r.url()).pathname === path &&
          r.postDataJSON().link === "live",
      );
      await opened(page, host);
      await first;
      await signal(phones.guest.request, guest, { link: "live", rttMs: 300 });
      refresh = setInterval(
        () =>
          void signal(phones.guest.request, guest, {
            link: "live",
            rttMs: 300,
          }),
        4000,
      );
      await expect(indicator(page)).toHaveAttribute("data-signal", "good");
      await recordNotice(page);
      const observedReports: { request: Request; at: number }[] = [];
      page.on("request", (request) => {
        if (
          new URL(request.url()).pathname === path &&
          request.method() === "POST"
        )
          observedReports.push({ request, at: Date.now() });
      });
      let navigations = 0;
      page.on("framenavigated", (frame) => {
        if (frame === page.mainFrame()) navigations++;
      });
      const baseline = navigations;
      await page.route("**/api/friends/games/*/events?*", async (route) => {
        await gate;
        await route.continue().catch(() => undefined);
      });
      expect(
        (
          await phones.host.request.post("/api/friends/dev/close-streams", {
            data: { gameId: host.gameId },
          })
        ).status(),
      ).toBe(200);
      await expect(
        page.getByText("Reconnecting...", { exact: true }),
      ).toBeVisible({ timeout: 7000 });
      const noticeAt = Date.now();
      expect(await indicator(page).count()).toBe(0);
      await page.route(
        (url) => url.pathname === path,
        async (route) => {
          await reportGate;
          await route.continue().catch(() => undefined);
        },
      );
      const report = page.waitForRequest(
        (r) =>
          new URL(r.url()).pathname === path &&
          r.method() === "POST" &&
          r.postDataJSON().link === "recovering",
        { timeout: 8000 },
      );
      await tick(page, 6000);
      expect(
        await page.getByText("Reconnecting...", { exact: true }).isVisible(),
      ).toBe(true);
      expect(await noticeEvents(page)).not.toContain("hidden");
      await tick(page, 1000);
      const sent = await report;
      expect(
        observedReports.find((entry) => entry.request === sent)!.at - noticeAt,
      ).toBeLessThan(8000);
      expect(sent.postDataJSON().link).toBe("recovering");
      expect(
        await page.getByText("Reconnecting...", { exact: true }).isVisible(),
      ).toBe(true);
      const answered = await page.evaluate(
        () => (window as unknown as SignalWindow).signalAnswers.length,
      );
      const frozenAt = await freezePageClock(page);
      const response = page.waitForResponse((r) => r.request() === sent);
      releaseReport();
      expect((await response).status()).toBe(204);
      await expect
        .poll(
          async () =>
            page.evaluate(
              () => (window as unknown as SignalWindow).signalAnswers.length,
            ),
          { timeout: 10000 },
        )
        .toBeGreaterThan(answered);
      const snapshot = await page.evaluate(() => {
        const w = window as unknown as SignalWindow;
        return { answers: w.signalAnswers.length, ticks: w.ticks };
      });
      expect(snapshot.answers).toBeGreaterThan(answered);
      await expect
        .poll(
          async () =>
            page.evaluate(() => (window as unknown as SignalWindow).ticks),
          { timeout: 10000 },
        )
        .toBeGreaterThanOrEqual(snapshot.ticks + 2);
      await painted(page);
      expect(
        await page.getByText("Reconnecting...", { exact: true }).isVisible(),
      ).toBe(true);
      expect(await noticeEvents(page)).not.toContain("hidden");
      const starts = await page.evaluate(
        () => (window as unknown as SignalWindow).signalStarts.length,
      );
      await setPageClock(page, frozenAt + 4999);
      await painted(page);
      expect(
        await page.getByText("Reconnecting...", { exact: true }).isVisible(),
      ).toBe(true);
      expect(await noticeEvents(page)).not.toContain("hidden");
      expect(
        await page.evaluate(
          () => (window as unknown as SignalWindow).signalStarts.length,
        ),
      ).toBe(starts);
      expect(
        (await gameView(phones.guest.request, guest)).otherSignal?.link,
      ).toBe("recovering");
      const afterAnswer = page.waitForRequest(
        (r) =>
          new URL(r.url()).pathname === path &&
          r !== sent &&
          r.method() === "POST",
        { timeout: 2000 },
      );
      await setPageClock(page, frozenAt + 5000);
      const nextReport = await afterAnswer;
      expect(nextReport.postDataJSON().link).toBe("recovering");
      expect(
        await page.getByText("Reconnecting...", { exact: true }).isVisible(),
      ).toBe(true);
      expect(await noticeEvents(page)).toContain("shown");
      expect(await noticeEvents(page)).not.toContain("hidden");
      await thawPageClock(page);
      release();
      await expect(
        page.getByText("Reconnecting...", { exact: true }),
      ).toHaveCount(0, { timeout: 1000 });
      await expect(indicator(page)).toHaveAttribute("data-signal", "good", {
        timeout: 1000,
      });
      const live = page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === path &&
          r.request().postDataJSON().link === "live" &&
          r.status() === 204,
        { timeout: 7000 },
      );
      await tick(page, 6000);
      await tick(page, 1000);
      await live;
      expect(
        (await gameView(phones.guest.request, guest)).otherSignal?.link,
      ).toBe("live");
      expect(navigations).toBe(baseline);
    } finally {
      if (refresh) clearInterval(refresh);
      releaseReport();
      release();
      await phones.close();
    }
  });
});

test("a healthy reload only requests state, stream and signal reports", async ({
  browser,
}) => {
  await withPrivateServer(async (url) => {
    const { phones, host, page } = await browserGame(browser, url);
    try {
      const requests: { request: Request; at: number }[] = [];
      page.on("request", (request) => {
        if (new URL(request.url()).pathname.startsWith("/api/"))
          requests.push({ request, at: Date.now() });
      });
      const startedAt = Date.now();
      await opened(page, host);
      await page.waitForTimeout(Math.max(0, startedAt + 7000 - Date.now()));
      const captured = requests
        .filter((item) => item.at <= startedAt + 7000)
        .map((item) => item.request);
      expect(
        captured.filter((r) => new URL(r.url()).pathname.endsWith("/signal"))
          .length,
      ).toBeGreaterThan(0);
      const base = `/api/friends/games/${host.gameId}`;
      expect(
        captured
          .slice(0, 2)
          .map((r) => [r.method(), new URL(r.url()).pathname]),
      ).toEqual([
        ["GET", base],
        ["GET", `${base}/events`],
      ]);
      for (const request of captured.slice(2)) {
        expect(request.method()).toBe("POST");
        expect(new URL(request.url()).pathname).toBe(`${base}/signal`);
        expect(Object.keys(request.postDataJSON()).sort()).toEqual(
          expect.arrayContaining(["link", "round", "secret"]),
        );
        expect(
          Object.keys(request.postDataJSON()).every((key) =>
            ["secret", "round", "link", "rttMs"].includes(key),
          ),
        ).toBe(true);
      }
    } finally {
      await phones.close();
    }
  });
});

test("friend game request bodies contain only the permitted fields", async ({
  browser,
}) => {
  await withPrivateServer(async (url) => {
    const { phones, host, guest, page } = await browserGame(browser, url);
    const requests: Request[] = [];
    phones.host.on("request", (request) => requests.push(request));
    phones.guest.on("request", (request) => requests.push(request));
    try {
      await phones.guest.addInitScript(
        ({ gameId, secret }) =>
          localStorage.setItem(
            `pawnpal.friend.${gameId}`,
            JSON.stringify({ secret, round: 1, analyses: {} }),
          ),
        guest,
      );
      const other = await phones.guest.newPage();
      const firstSignal = page.waitForResponse(
        (response) =>
          response.url().endsWith("/signal") && response.status() === 204,
      );
      await Promise.all([
        opened(page, host),
        other.goto(`/play/?game=${host.gameId}`),
      ]);
      await firstSignal;
      await page.getByRole("button", { name: "½ Offer a draw" }).click();
      await playMove(page, "e2e4");
      await expect(other.getByText("Fox offers a draw")).toBeVisible();
      await other.getByRole("button", { name: "Keep playing" }).click();
      await playMove(other, "e7e5");
      await expect(page.getByText("Your move!")).toBeVisible();
      await page.getByRole("button", { name: "Give up", exact: true }).click();
      await page.getByRole("button", { name: "Yes, give up" }).click();
      await expect(
        page.getByRole("heading", { name: "You gave up" }),
      ).toBeVisible();
      const allowed: Record<string, string[]> = {
        signal: ["secret", "round", "link", "rttMs"],
        moves: ["secret", "round", "ply", "uci"],
        draw: ["secret", "round", "ply", "action"],
        resign: ["secret", "round"],
      };
      const posts = requests.filter(
        (request) =>
          request.method() === "POST" &&
          new URL(request.url()).pathname.startsWith("/api/"),
      );
      expect(posts.some((request) => request.url().endsWith("/moves"))).toBe(
        true,
      );
      expect(posts.some((request) => request.url().endsWith("/signal"))).toBe(
        true,
      );
      expect(posts.some((request) => request.url().endsWith("/draw"))).toBe(
        true,
      );
      expect(posts.some((request) => request.url().endsWith("/resign"))).toBe(
        true,
      );
      for (const request of posts) {
        const route = new URL(request.url()).pathname.split("/").at(-1)!;
        expect(allowed[route], `Unexpected POST ${route}`).toBeDefined();
        const keys = Object.keys(request.postDataJSON());
        expect(keys.every((key) => allowed[route]!.includes(key))).toBe(true);
        expect(keys).toEqual(expect.arrayContaining(["secret", "round"]));
      }
    } finally {
      await phones.close();
    }
  });
});
