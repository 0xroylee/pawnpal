import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { stopServer } from "../helpers.js";
import { expect, test, type Request } from "@playwright/test";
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
  twoPhones,
  withPrivateServer,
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

test("two phones agree to rematches in the same game", async ({ browser }) => {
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
      await expect
        .poll(() => new URL(hostPage.url()).searchParams.get("game"))
        .toBe(host.gameId);
      await expect
        .poll(() => new URL(guestPage.url()).searchParams.get("game"))
        .toBe(host.gameId);
      const urls = [hostPage.url(), guestPage.url()];
      await hostPage.getByRole("button", { name: "Play again" }).click();
      await expect(hostPage.getByText("Waiting for Owl...")).toBeVisible();
      await expect(
        hostPage.getByRole("heading", { name: "You gave up" }),
      ).toBeVisible();
      await expect(
        guestPage.getByText("Fox wants to play again!"),
      ).toBeVisible();
      await guestPage.getByRole("button", { name: "Play again" }).click();
      await expect(guestPage.getByText("Your move!")).toBeVisible();
      await expect(hostPage.getByText("Owl is thinking...")).toBeVisible();
      await expect
        .poll(async () => (await gameView(phones.host.request, host)).round)
        .toBe(2);
      const second = await gameView(phones.host.request, host);
      expect(second).toMatchObject({
        you: "b",
        turn: "w",
        moves: [],
        status: "playing",
      });
      expect(second.deadlineAt).toBeGreaterThan(second.serverTime);
      expect([hostPage.url(), guestPage.url()]).toEqual(urls);
      await expect(hostPage.getByText("Grown-up check")).toHaveCount(0);
      await hostPage
        .getByRole("button", { name: "Give up", exact: true })
        .click();
      await hostPage.getByRole("button", { name: "Yes, give up" }).click();
      await expect(
        guestPage.getByRole("heading", { name: "Fox gave up" }),
      ).toBeVisible();
      await hostPage.getByRole("button", { name: "Play again" }).click();
      await expect(
        guestPage.getByText("Fox wants to play again!"),
      ).toBeVisible();
      await guestPage.getByRole("button", { name: "Play again" }).click();
      await expect(hostPage.getByText("Your move!")).toBeVisible();
      await expect
        .poll(async () => (await gameView(phones.host.request, host)).round)
        .toBe(3);
      const third = await gameView(phones.host.request, host);
      expect(third).toMatchObject({
        you: "w",
        turn: "w",
        moves: [],
        status: "playing",
      });
      expect(third.deadlineAt).toBeGreaterThan(third.serverTime);
      expect([hostPage.url(), guestPage.url()]).toEqual(urls);
    } finally {
      await phones.close();
    }
  });
});

async function withAuditedServer(
  run: (
    url: string,
    visits: (method: string, path: string) => number,
  ) => Promise<void>,
) {
  const audit = `import { Server } from "node:http";
const emit = Server.prototype.emit;
Server.prototype.emit = function(event, ...args) {
  if (event === "request" && args[0]?.url?.startsWith("/api/friends/"))
    console.log("AUDIT " + args[0].method + " " + args[0].url.split("?")[0]);
  return emit.call(this, event, ...args);
};`;
  const child = spawn(process.execPath, [
    "--import",
    `data:text/javascript,${encodeURIComponent(audit)}`,
    "scripts/serve-friends.mjs",
    "site-dist",
    "--port",
    "0",
  ]);
  const lines: string[] = [];
  const output = createInterface({ input: child.stdout });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (data: string) => {
    stderr += data;
  });
  try {
    const url = await new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error(`Friend server did not start: ${stderr}`)),
        10_000,
      );
      child.once("error", reject);
      child.once("exit", (code) =>
        reject(new Error(`Friend server exited: ${code} ${stderr}`)),
      );
      output.on("line", (line) => {
        if (line.startsWith("AUDIT ")) lines.push(line.slice(6));
        const match = / at (http:\/\/127\.0\.0\.1:\d+)/.exec(line);
        if (match?.[1]) {
          clearTimeout(timeout);
          resolve(match[1]);
        }
      });
    });
    await run(
      url,
      (method, path) =>
        lines.filter((line) => line === `${method} ${path}`).length,
    );
  } finally {
    output.close();
    await stopServer(child, "SIGTERM");
  }
}

test("Home retires a held rematch before it reaches the relay", async ({
  browser,
}) => {
  await withAuditedServer(async (url, visits) => {
    const phones = await twoPhones(browser, url, { width: 390, height: 844 });
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let observed = () => {};
    const received = new Promise<void>((resolve) => {
      observed = resolve;
    });
    let delivered = () => {};
    const finished = new Promise<void>((resolve) => {
      delivered = resolve;
    });
    let captured: Request | undefined;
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
      const path = `/api/friends/games/${host.gameId}/rematch`;
      await page.route(
        (target) => target.pathname === path,
        async (route) => {
          captured = route.request();
          observed();
          await gate;
          try {
            await route.continue();
          } catch {
            /* Retired request. */
          } finally {
            delivered();
          }
        },
      );
      await page.goto(`/play/?game=${host.gameId}`);
      await expect(
        page.getByRole("heading", { name: "You gave up" }),
      ).toBeVisible();
      await page.getByRole("button", { name: "Play again" }).click();
      await received;
      await expect(page.getByText("Reconnecting...")).toBeVisible({
        timeout: 8000,
      });
      await page.getByRole("button", { name: "Home" }).click();
      await expect(
        page.getByRole("heading", { name: "Let's play chess!" }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Play a friend" }),
      ).toBeVisible();
      await expect
        .poll(() => captured?.failure()?.errorText)
        .toMatch(/abort|cancel/i);
      release();
      await finished;
      const barrier = "/api/friends/dev/ready";
      const count = visits("GET", barrier);
      await phones.host.request.get(barrier);
      await expect.poll(() => visits("GET", barrier)).toBe(count + 1);
      expect(visits("POST", path)).toBe(0);
    } finally {
      release();
      await phones.close();
    }
  });
});

for (const mode of ["asking", "starting"] as const) {
  test(`friend departure retires a held ${mode} rematch`, async ({
    browser,
  }) => {
    await withAuditedServer(async (url, visits) => {
      const phones = await twoPhones(browser, url, { width: 390, height: 844 });
      let release = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let observed = () => {};
      const received = new Promise<void>((resolve) => {
        observed = resolve;
      });
      let delivered = () => {};
      const finished = new Promise<void>((resolve) => {
        delivered = resolve;
      });
      let captured: Request | undefined;
      try {
        const host = await createInvite(phones.host.request);
        const guest = await joinInvite(phones.guest.request, host.code);
        await resign(phones.host.request, host, 1);
        if (mode === "starting") await rematch(phones.guest.request, guest, 1);
        for (const [context, player] of [
          [phones.host, host],
          [phones.guest, guest],
        ] as const)
          await context.addInitScript(({ gameId, secret }) => {
            localStorage.setItem(
              `pawnpal.friend.${gameId}`,
              JSON.stringify({ secret, round: 1, analyses: {} }),
            );
            const now = performance.now.bind(performance);
            const interval = window.setInterval.bind(window);
            Object.assign(window, { clockShift: 0, clockTick: () => {} });
            Object.defineProperty(window, "setInterval", {
              value: (
                handler: TimerHandler,
                timeout?: number,
                ...args: unknown[]
              ) => {
                if (timeout === 1000 && typeof handler === "function")
                  (window as unknown as { clockTick: () => void }).clockTick =
                    () => handler(...args);
                return interval(handler, timeout, ...args);
              },
            });
            Object.defineProperty(performance, "now", {
              value: () =>
                now() +
                (window as unknown as { clockShift: number }).clockShift,
            });
          }, player);
        const page = await phones.host.newPage();
        const guestPage = await phones.guest.newPage();
        const path = `/api/friends/games/${host.gameId}/rematch`;
        const baseline = visits("POST", path);
        await page.route(
          (target) => target.pathname === path,
          async (route) => {
            captured = route.request();
            observed();
            await gate;
            try {
              await route.continue();
            } catch {
              /* Retired request. */
            } finally {
              delivered();
            }
          },
        );
        await Promise.all([
          page.goto(`/play/?game=${host.gameId}`),
          guestPage.goto(`/play/?game=${host.gameId}`),
        ]);
        if (mode === "starting")
          await expect(
            page.getByText("Owl wants to play again!"),
          ).toBeVisible();
        await page.getByRole("button", { name: "Play again" }).click();
        await received;
        await guestPage
          .getByRole("button", { name: "Home", exact: true })
          .click();
        await expect(page.getByText("Owl went home.")).toBeVisible();
        await expect
          .poll(() => captured?.failure()?.errorText)
          .toMatch(/abort|cancel/i);
        await page.evaluate(() => {
          const clock = window as unknown as {
            clockShift: number;
            clockTick: () => void;
          };
          clock.clockShift = 6000;
          clock.clockTick();
        });
        await expect(page.getByText("Reconnecting...")).toHaveCount(0);
        await expect(page.getByText("Owl went home.")).toBeVisible();
        await expect(
          page.getByRole("button", { name: "Play again" }),
        ).toHaveCount(0);
        release();
        await finished;
        const barrier = "/api/friends/dev/ready";
        const count = visits("GET", barrier);
        await phones.host.request.get(barrier);
        await expect.poll(() => visits("GET", barrier)).toBe(count + 1);
        expect(visits("POST", path)).toBe(baseline);
      } finally {
        release();
        await phones.close();
      }
    });
  });
}

test("a rematch 404 keeps the result and retires the missing record", async ({
  browser,
}) => {
  await withAuditedServer(async (url, visits) => {
    const phones = await twoPhones(browser, url, { width: 390, height: 844 });
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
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
      await page.route(
        `**/api/friends/games/${host.gameId}/events?*`,
        async (route) => {
          await gate;
          await route.continue().catch(() => {});
        },
      );
      await page.goto(`/play/?game=${host.gameId}`);
      await expect(
        page.getByRole("heading", { name: "You gave up" }),
      ).toBeVisible();
      await advanceClock(phones.guest.request, host.gameId, 86_400_001);
      const path = `/api/friends/games/${host.gameId}/rematch`;
      const response = page.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === path &&
          res.request().method() === "POST",
      );
      await page.getByRole("button", { name: "Play again" }).click();
      expect((await response).status()).toBe(404);
      await expect.poll(() => visits("POST", path)).toBe(1);
      await expect(page.getByText("Owl went home.")).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "You gave up" }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Play again" }),
      ).toHaveCount(0);
      await page.getByRole("button", { name: "Home", exact: true }).click();
      await expect(
        page.getByRole("heading", { name: "Let's play chess!" }),
      ).toBeVisible();
    } finally {
      release();
      await phones.close();
    }
  });
});
