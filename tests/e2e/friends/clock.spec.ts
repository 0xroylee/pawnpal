import { expect, test } from "@playwright/test";
import {
  advanceClock,
  createInvite,
  freezeClock,
  gamePost,
  gameView,
  joinInvite,
  move,
  friendSizes,
  twoPhones,
  withPrivateServer,
} from "./helpers.js";

test("both phones show a silent countdown for the player to move", async ({
  browser,
}, testInfo) => {
  const sizes = friendSizes(testInfo);
  if (testInfo.project.name !== "friends-webkit")
    sizes.push({ width: 667, height: 375 });
  for (const viewport of sizes) {
    await withPrivateServer(async (url) => {
      const phones = await twoPhones(browser, url, viewport);
      try {
        const host = await createInvite(phones.host.request);
        await freezeClock(phones.host.request, host.gameId);
        const guest = await joinInvite(phones.guest.request, host.code);
        for (const [context, player] of [
          [phones.host, host],
          [phones.guest, guest],
        ] as const) {
          await context.addInitScript(({ gameId, secret }) => {
            localStorage.setItem(
              `pawnpal.friend.${gameId}`,
              JSON.stringify({ secret, round: 1, analyses: {} }),
            );
            const counts = { oscillator: 0, audio: 0 };
            Object.assign(window, { clockSounds: counts });
            const start = OscillatorNode.prototype.start;
            OscillatorNode.prototype.start = function (...args) {
              counts.oscillator++;
              return start.apply(this, args);
            };
            const play = HTMLMediaElement.prototype.play;
            HTMLMediaElement.prototype.play = function () {
              counts.audio++;
              return play.call(this);
            };
          }, player);
        }
        const hostPage = await phones.host.newPage();
        const guestPage = await phones.guest.newPage();
        await Promise.all([
          hostPage.goto(`/play/?game=${host.gameId}`),
          guestPage.goto(`/play/?game=${host.gameId}`),
        ]);
        await expect(hostPage.getByText("Your move!")).toBeVisible();
        await expect(guestPage.getByText("Fox is thinking...")).toBeVisible();
        for (const page of [hostPage, guestPage]) {
          await expect(page.locator(".pp-friend-clock:visible")).toHaveCount(0);
          await expect(page.getByText(/^0:\d\d$/)).toHaveCount(0);
        }
        const checkRemaining = async (remaining: number) => {
          const view = await gameView(phones.host.request, host);
          expect(view.status).toBe("playing");
          expect(typeof view.deadlineAt).toBe("number");
          expect(view.deadlineAt! - view.serverTime).toBe(remaining);
        };
        const armClockObservers = async () => {
          await Promise.all(
            [hostPage, guestPage].map((page) =>
              page.evaluate(() => {
                const state = window as unknown as {
                  firstClockText?: string;
                  clockObserver?: MutationObserver;
                };
                state.clockObserver?.disconnect();
                state.firstClockText = undefined;
                const capture = () => {
                  if (state.firstClockText !== undefined) return;
                  for (const element of document.querySelectorAll(
                    ".pp-friend-clock__time",
                  )) {
                    // Ignore hidden duplicates, including the portrait top-bar clock.
                    const visible = element.checkVisibility
                      ? element.checkVisibility({ visibilityProperty: true })
                      : element.getClientRects().length > 0 &&
                        getComputedStyle(element).visibility !== "hidden";
                    if (!visible) continue;
                    const text = element.textContent;
                    if (text && /^\d+:\d\d$/.test(text)) {
                      state.firstClockText = text;
                      break;
                    }
                  }
                };
                state.clockObserver = new MutationObserver(capture);
                state.clockObserver.observe(document, {
                  childList: true,
                  subtree: true,
                  characterData: true,
                });
                capture();
              }),
            ),
          );
        };
        await checkRemaining(180_000);
        await armClockObservers();
        await advanceClock(phones.host.request, host.gameId, 155_500);
        await checkRemaining(24_500);
        // At 24.5 s, the first frame shows 0:25 (0:24 if over half a second late);
        // criterion 12’s 25 s ring is shown as 0:25.
        const checkClock = async (hostTurn: boolean) => {
          for (const page of [hostPage, guestPage])
            await expect
              .poll(() =>
                page.evaluate(
                  () =>
                    (window as unknown as { firstClockText?: string })
                      .firstClockText,
                ),
              )
              .toMatch(/^(0:24|0:25)$/);
          for (const [page, isOwn] of [
            [hostPage, hostTurn],
            [guestPage, !hostTurn],
          ] as const) {
            const ring = page.locator(".pp-friend-clock__ring:visible");
            const clock = page.locator(".pp-friend-clock:visible");
            await expect(clock).toHaveCount(1);
            const ringBox = (await ring.boundingBox())!;
            expect(ringBox).not.toBeNull();
            const container =
              viewport.height < 500
                ? page.locator(".pp-game__topbar")
                : page.locator(
                    isOwn
                      ? ".pp-game__kid:visible"
                      : ".pp-game__opponent:visible",
                  );
            const containerBox = (await container.boundingBox())!;
            expect(containerBox).not.toBeNull();
            expect(ringBox.x).toBeGreaterThanOrEqual(containerBox.x);
            expect(ringBox.y).toBeGreaterThanOrEqual(containerBox.y);
            expect(ringBox.x + ringBox.width).toBeLessThanOrEqual(
              containerBox.x + containerBox.width,
            );
            expect(ringBox.y + ringBox.height).toBeLessThanOrEqual(
              containerBox.y + containerBox.height,
            );
            if (viewport.height < 500) {
              const top = page.locator(".pp-game__topbar");
              const opponent = top.locator(".pp-game__opponent--top");
              await expect(
                opponent.locator(".pp-profile-avatar"),
              ).toBeVisible();
              await expect(opponent.locator(".pp-player__name")).toHaveText(
                page === hostPage ? "Owl" : "Fox",
              );
              const fit = await opponent
                .locator(".pp-player__name")
                .evaluate((element) => {
                  const range = document.createRange();
                  range.selectNodeContents(element);
                  return {
                    available: element.getBoundingClientRect().width,
                    required: range.getBoundingClientRect().width,
                    scroll: element.scrollWidth,
                    client: element.clientWidth,
                  };
                });
              expect(fit.scroll).toBeLessThanOrEqual(fit.client);
              expect(fit.available).toBeGreaterThanOrEqual(fit.required + 8);
              const localAvatar = page.locator(
                ".pp-game__kid:visible .pp-profile-avatar:visible",
              );
              await expect(localAvatar).toHaveCount(1);
              const localMarkup = await localAvatar.innerHTML();
              const matching = await page
                .locator(".pp-profile-avatar:visible")
                .evaluateAll(
                  (avatars, markup) =>
                    avatars.filter((avatar) => avatar.innerHTML === markup)
                      .length,
                  localMarkup,
                );
              expect(matching).toBe(1);
              const elements = [
                opponent.locator(".pp-profile-avatar"),
                opponent.locator(".pp-player__name"),
                ring,
                clock.locator(".pp-friend-clock__time"),
                top.getByRole("button", { name: "Mute sounds" }),
              ];
              const boxes = await Promise.all(
                elements.map((element) => element.boundingBox()),
              );
              for (const b of boxes) {
                expect(b).not.toBeNull();
                expect(b!.x).toBeGreaterThanOrEqual(containerBox.x);
                expect(b!.y).toBeGreaterThanOrEqual(containerBox.y);
                expect(b!.x + b!.width).toBeLessThanOrEqual(
                  containerBox.x + containerBox.width + 1,
                );
                expect(b!.y + b!.height).toBeLessThanOrEqual(
                  containerBox.y + containerBox.height + 1,
                );
              }
              for (let i = 0; i < boxes.length; i++)
                for (let j = i + 1; j < boxes.length; j++) {
                  if (!isOwn && i === 0 && j === 2) continue;
                  const a = boxes[i]!;
                  const b = boxes[j]!;
                  expect(
                    a.x + a.width <= b.x + 1 ||
                      b.x + b.width <= a.x + 1 ||
                      a.y + a.height <= b.y + 1 ||
                      b.y + b.height <= a.y + 1,
                  ).toBe(true);
                }
            }
            if (viewport.height < 500 && isOwn) {
              await expect(clock.locator(".pp-profile-avatar")).toHaveCount(0);
            } else {
              const avatar = (await clock
                .locator(".pp-profile-avatar")
                .boundingBox())!;
              expect(ringBox.x).toBeCloseTo(avatar.x, 0);
              expect(ringBox.y).toBeCloseTo(avatar.y, 0);
            }
            expect(
              await clock
                .locator(
                  isOwn && viewport.height >= 500
                    ? "xpath=ancestor::*[contains(@class, 'pp-game__kid')]"
                    : isOwn
                      ? "xpath=ancestor::*[contains(@class, 'pp-friend-own-clock--top')]"
                      : "xpath=ancestor::*[contains(@class, 'pp-game__opponent')]",
                )
                .count(),
            ).toBe(1);
            expect(
              await page.evaluate(
                () =>
                  (
                    window as unknown as {
                      clockSounds: { oscillator: number; audio: number };
                    }
                  ).clockSounds,
              ),
            ).toEqual({ oscillator: 0, audio: 0 });
          }
        };
        await checkClock(true);
        await move(phones.host.request, host, 1, 0, "e2e4");
        await expect(guestPage.getByText("Your move!")).toBeVisible();
        await expect(hostPage.getByText("Owl is thinking...")).toBeVisible();
        for (const page of [hostPage, guestPage])
          await page.evaluate(() =>
            Object.assign(
              (window as unknown as { clockSounds: object }).clockSounds,
              { oscillator: 0, audio: 0 },
            ),
          );
        await checkRemaining(180_000);
        await armClockObservers();
        await advanceClock(phones.host.request, host.gameId, 155_500);
        await checkRemaining(24_500);
        await checkClock(false);
      } finally {
        await phones.close();
      }
    });
  }
});

test("timeout shows the same winner on both phones and rejects a late move", async ({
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
        await advanceClock(phones.host.request, host.gameId, 183_000);
        await expect(
          hostPage.getByRole("heading", { name: "Time ran out for you" }),
        ).toBeVisible();
        await expect(
          guestPage.getByRole("heading", { name: "Time ran out for Fox" }),
        ).toBeVisible();
        await expect(
          hostPage.getByText("Owl wins this game. Good playing, both of you!"),
        ).toBeVisible();
        await expect(
          guestPage.getByText("You win this game. Good playing, both of you!"),
        ).toBeVisible();
        const late = await gamePost(hostPage.request, host, "moves", {
          round: 1,
          ply: 0,
          uci: "e2e4",
        });
        expect(late.status()).toBe(409);
        expect((await late.json()).result).toEqual({
          winner: "b",
          reason: "timeout",
        });
      } finally {
        await phones.close();
      }
    });
});

test("dev hooks reject invalid request bodies", async ({ request }) => {
  const host = await createInvite(request);
  for (const data of [
    { gameId: host.gameId, advanceMs: 10, extra: true },
    { gameId: host.gameId, advanceMs: "10" },
    { gameId: host.gameId, advanceMs: 0, freeze: "yes" },
  ]) {
    expect(
      (await request.post("/api/friends/dev/clock", { data })).status(),
    ).toBe(400);
  }
  expect(
    (
      await request.post("/api/friends/dev/clock", {
        data: { gameId: "unknown-game", advanceMs: 0, freeze: true },
      })
    ).status(),
  ).toBe(404);
  expect(
    (
      await request.post("/api/friends/dev/clock", {
        headers: { "content-type": "text/plain" },
        data: "not json",
      })
    ).status(),
  ).toBe(400);
  expect(
    (
      await request.post("/api/friends/dev/next-code", {
        data: { code: "123456", extra: true },
      })
    ).status(),
  ).toBe(400);
});

test("a frozen dev clock advances only when requested", async ({ request }) => {
  const host = await createInvite(request);
  await freezeClock(request, host.gameId);
  await joinInvite(request, host.code);
  const first = await gameView(request, host);
  // Wait in real time to prove the game clock stays frozen.
  await new Promise((resolve) => setTimeout(resolve, 300));
  await freezeClock(request, host.gameId);
  const second = await gameView(request, host);
  expect(second.serverTime).toBe(first.serverTime);
  await advanceClock(request, host.gameId, 5_000);
  const advanced = await gameView(request, host);
  expect(advanced.serverTime).toBe(first.serverTime + 5_000);
});

test("the clock grants the grace period and settles only after checks", async ({
  request,
}) => {
  const control = await createInvite(request);
  await joinInvite(request, control.code);
  await advanceClock(request, control.gameId, 181_000);
  expect((await move(request, control, 1, 0, "e2e4")).status).toBe("playing");

  const host = await createInvite(request);
  const guest = await joinInvite(request, host.code);
  const version = guest.view.version;
  await advanceClock(request, host.gameId, 183_000);
  const wrong = await gamePost(request, host, "moves", {
    round: 2,
    ply: 0,
    uci: "e2e4",
  });
  expect(wrong.status()).toBe(409);
  const unchanged = await wrong.json();
  expect(unchanged.version).toBe(version);
  expect(unchanged.status).toBe("playing");
  const late = await gamePost(request, host, "moves", {
    round: 1,
    ply: 0,
    uci: "e2e4",
  });
  expect(late.status()).toBe(409);
  const final = await late.json();
  expect(final.version).toBe(version + 1);
  expect(final.result.reason).toBe("timeout");
  expect((await gameView(request, guest)).result?.reason).toBe("timeout");
  const idle = await createInvite(request);
  await joinInvite(request, idle.code);
  await advanceClock(request, idle.gameId, 183_000);
  const settledByGet = await gameView(request, idle);
  expect(settledByGet.status).toBe("over");
  expect(settledByGet.result?.reason).toBe("timeout");
});

test("both players see the same timeout and rejected moves", async ({
  request,
}) => {
  const host = await createInvite(request);
  const guest = await joinInvite(request, host.code);
  await advanceClock(request, host.gameId, 183_000);
  const wrongTurn = await gamePost(request, guest, "moves", {
    round: 1,
    ply: 0,
    uci: "e7e5",
  });
  expect(wrongTurn.status()).toBe(409);
  const before = await wrongTurn.json();
  expect(before.status).toBe("playing");
  expect(before.version).toBe(guest.view.version);

  const hostView = await gameView(request, host);
  const guestView = await gameView(request, guest);
  expect(hostView.status).toBe("over");
  expect(hostView.result).toEqual({ winner: "b", reason: "timeout" });
  expect(guestView.result).toEqual(hostView.result);
  for (const data of [
    { round: 2, ply: 0, uci: "e2e4" },
    { round: 1, ply: 0, uci: "e2e4" },
  ]) {
    const rejected = await gamePost(request, host, "moves", data);
    expect(rejected.status()).toBe(409);
    const state = await rejected.json();
    expect(state.status).toBe(hostView.status);
    expect(state.result).toEqual(hostView.result);
    expect(state.version).toBe(hostView.version);
    expect(state.moves).toEqual(hostView.moves);
    expect(state.fen).toBe(hostView.fen);
  }
});

test("expired rematch and leave settle before their action", async ({
  request,
}) => {
  for (const action of ["rematch", "leave"]) {
    const host = await createInvite(request);
    const guest = await joinInvite(request, host.code);
    await advanceClock(request, host.gameId, 183_000);
    const response = await gamePost(request, host, action, { round: 1 });
    expect(response.status()).toBe(200);
    const state = await response.json();
    expect(state.version).toBe(guest.view.version + 2);
    expect(state.result).toEqual({ winner: "b", reason: "timeout" });
    if (action === "rematch") expect(state.rematch.you).toBe(true);
    else expect((await gameView(request, guest)).otherLeft).toBe(true);
  }
});

test("an idle stream settles timeout without exposing secrets", async ({
  request,
  page,
}) => {
  const host = await createInvite(request);
  const guest = await joinInvite(request, host.code);
  await page.goto("/");
  const header = await page.evaluate(async ({ gameId, secret }) => {
    const controller = new AbortController();
    const response = await fetch(
      `/api/friends/games/${gameId}/events?secret=${secret}`,
      { signal: controller.signal },
    );
    Object.assign(window, {
      idleStream: {
        controller,
        reader: response.body!.getReader(),
        buffer: "",
      },
    });
    return response.headers.get("cache-control");
  }, host);
  expect(header).toBe("no-store");
  const nextEvent = () =>
    page.evaluate(async () => {
      const state = (
        window as unknown as {
          idleStream: {
            reader: ReadableStreamDefaultReader<Uint8Array>;
            buffer: string;
          };
        }
      ).idleStream;
      const decoder = new TextDecoder();
      while (!state.buffer.includes("\n\n")) {
        const chunk = await state.reader.read();
        if (chunk.done) throw new Error("Stream ended");
        state.buffer += decoder.decode(chunk.value, { stream: true });
      }
      const end = state.buffer.indexOf("\n\n");
      const raw = state.buffer.slice(0, end);
      state.buffer = state.buffer.slice(end + 2);
      const data = raw.split("\n").find((line) => line.startsWith("data: "));
      if (!raw.includes("event: state") || !data)
        throw new Error("Missing state event");
      return {
        raw,
        state: JSON.parse(data.slice(6)) as {
          status: string;
          result?: { winner: string; reason: string };
        },
        receivedAt: performance.now(),
      };
    });
  const checkSecret = (raw: string) => {
    expect(raw).not.toContain(host.secret);
    expect(raw).not.toContain(guest.secret);
    expect(raw).not.toContain("secretHash");
  };
  try {
    const first = await nextEvent();
    checkSecret(first.raw);
    const started = await page.evaluate(() => performance.now());
    await advanceClock(request, host.gameId, 183_000);
    let event = first;
    while (event.state.status !== "over") {
      event = await Promise.race([
        nextEvent(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("Timeout event missing")), 3000),
        ),
      ]);
      checkSecret(event.raw);
      expect(event.receivedAt - started).toBeLessThanOrEqual(3000);
    }
    expect(event.state.result).toEqual({ winner: "b", reason: "timeout" });
  } finally {
    await page.evaluate(() =>
      (
        window as unknown as { idleStream: { controller: AbortController } }
      ).idleStream.controller.abort(),
    );
  }
});

test("a genuine retry does not settle the opponent's expired turn", async ({
  request,
}) => {
  const host = await createInvite(request);
  await joinInvite(request, host.code);
  const first = await move(request, host, 1, 0, "e2e4");
  await advanceClock(request, host.gameId, 183_000);
  const retry = await move(request, host, 1, 0, "e2e4");
  expect(retry.version).toBe(first.version);
  expect(retry.status).toBe("playing");
  const settled = await gameView(request, host);
  expect(settled.status).toBe("over");
  expect(settled.result?.reason).toBe("timeout");
});

test("the stream sends state and a heartbeat after the clock advances", async ({
  request,
  page,
}) => {
  const host = await createInvite(request);
  await joinInvite(request, host.code);
  await page.goto("/");
  const cacheControl = await page.evaluate(async ({ gameId, secret }) => {
    const controller = new AbortController();
    const response = await fetch(
      `/api/friends/games/${gameId}/events?secret=${secret}`,
      { signal: controller.signal },
    );
    const reader = response.body!.getReader();
    const state = { controller, reader, buffer: "" };
    Object.assign(window, { friendStream: state });
    return response.headers.get("cache-control");
  }, host);
  expect(cacheControl).toBe("no-store");
  const nextEvent = () =>
    page.evaluate(async () => {
      const state = (
        window as unknown as {
          friendStream: {
            reader: ReadableStreamDefaultReader<Uint8Array>;
            buffer: string;
          };
        }
      ).friendStream;
      const decoder = new TextDecoder();
      while (!state.buffer.includes("\n\n")) {
        const chunk = await state.reader.read();
        if (chunk.done) throw new Error("Stream ended");
        state.buffer += decoder.decode(chunk.value, { stream: true });
      }
      const end = state.buffer.indexOf("\n\n");
      const event = state.buffer.slice(0, end);
      state.buffer = state.buffer.slice(end + 2);
      const data = event.split("\n").find((line) => line.startsWith("data: "));
      if (!event.includes("event: state") || !data)
        throw new Error(`Unexpected event: ${event}`);
      return {
        ...(JSON.parse(data.slice(6)) as {
          serverTime: number;
          version: number;
        }),
        receivedAt: performance.now(),
      };
    });
  try {
    const first = await Promise.race([
      nextEvent(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("Initial event timed out")), 3000),
      ),
    ]);
    const heartbeat = await Promise.race([
      nextEvent(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("Heartbeat timed out")), 3000),
      ),
    ]);
    expect(heartbeat.version).toBe(first.version);
    expect(heartbeat.receivedAt - first.receivedAt).toBeLessThanOrEqual(3000);
    const beforeAdvance = await page.evaluate(() => performance.now());
    await advanceClock(request, host.gameId, 10_000);
    let next = heartbeat;
    while (next.serverTime < heartbeat.serverTime + 10_000) {
      next = await Promise.race([
        nextEvent(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("Clock update timed out")), 3000),
        ),
      ]);
      expect(next.receivedAt - beforeAdvance).toBeLessThanOrEqual(3000);
    }
  } finally {
    await page.evaluate(() =>
      (
        window as unknown as { friendStream: { controller: AbortController } }
      ).friendStream.controller.abort(),
    );
  }
});
