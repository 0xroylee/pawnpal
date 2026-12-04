import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { expect, test, type Request } from "@playwright/test";
import { playMove, stopServer } from "../helpers.js";
import {
  advanceClock,
  createInvite,
  draw,
  gameView,
  joinInvite,
  move,
  rematch,
  resign,
  ruleDrawMoves,
  seedMoves,
  twoPhones,
  withPrivateServer,
} from "./helpers.js";

// Record requests at the real relay, including requests from both browser and API clients.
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

for (const kind of ["offer", "answer", "resign", "countdown"] as const) {
  test(`Home retires an overdue ${kind} request before it reaches the relay`, async ({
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
        if (kind === "answer") {
          await draw(phones.host.request, host, 1, 0, "offer");
          await move(phones.host.request, host, 1, 0, "e2e4");
        }
        const context = kind === "answer" ? phones.guest : phones.host;
        const player = kind === "answer" ? guest : host;
        await context.addInitScript(({ gameId, secret }) => {
          localStorage.setItem(
            `pawnpal.friend.${gameId}`,
            JSON.stringify({ secret, round: 1, analyses: {} }),
          );
          const now = performance.now.bind(performance);
          const setIntervalOriginal = window.setInterval.bind(window);
          Object.assign(window, {
            clockShift: 0,
            streamStates: 0,
            clockTick: () => {},
          });
          Object.defineProperty(window, "setInterval", {
            value: (
              handler: TimerHandler,
              timeout?: number,
              ...args: unknown[]
            ) => {
              if (timeout === 1000 && typeof handler === "function")
                (window as unknown as { clockTick: () => void }).clockTick =
                  () => handler(...args);
              return setIntervalOriginal(handler, timeout, ...args);
            },
          });
          const addListener = EventSource.prototype.addEventListener;
          Object.defineProperty(EventSource.prototype, "addEventListener", {
            value: function (
              this: EventSource,
              type: string,
              listener: EventListenerOrEventListenerObject,
              options?: boolean | AddEventListenerOptions,
            ) {
              if (type === "state")
                addListener.call(this, "state", () => {
                  (window as unknown as { streamStates: number })
                    .streamStates++;
                });
              return addListener.call(this, type, listener, options);
            },
          });
          Object.defineProperty(performance, "now", {
            value: () =>
              now() + (window as unknown as { clockShift: number }).clockShift,
          });
        }, player);
        const page = await context.newPage();
        await page.goto(`/play/?game=${host.gameId}`);
        await expect(
          page.getByText(
            kind === "answer" ? "Fox offers a draw" : "Your move!",
          ),
        ).toBeVisible();
        const path = `/api/friends/games/${host.gameId}${kind === "offer" || kind === "answer" ? "/draw" : kind === "resign" ? "/resign" : ""}`;
        const method = kind === "countdown" ? "GET" : "POST";
        await page.route(
          (target) => target.pathname === path,
          async (route) => {
            captured = route.request();
            observed();
            await gate;
            try {
              await route.continue();
            } catch {
              /* The retired request has been aborted. */
            } finally {
              delivered();
            }
          },
        );
        if (kind === "offer")
          await page.getByRole("button", { name: "½ Offer a draw" }).click();
        else if (kind === "answer")
          await page.getByRole("button", { name: "Yes, it's a draw" }).click();
        else if (kind === "resign") {
          await page
            .getByRole("button", { name: "Give up", exact: true })
            .click();
          await page.getByRole("button", { name: "Yes, give up" }).click();
        } else
          await page.evaluate(() => {
            const clock = window as unknown as {
              clockShift: number;
              clockTick: () => void;
            };
            clock.clockShift = 184_000;
            clock.clockTick();
          });
        await received;
        let heartbeat = 0;
        if (kind === "countdown") {
          heartbeat = await page.evaluate(
            () => (window as unknown as { streamStates: number }).streamStates,
          );
          await expect
            .poll(() =>
              page.evaluate(
                () =>
                  (window as unknown as { streamStates: number }).streamStates,
              ),
            )
            .toBeGreaterThan(heartbeat);
          await expect(page.getByText("Reconnecting...")).toHaveCount(0);
          heartbeat = await page.evaluate(
            () => (window as unknown as { streamStates: number }).streamStates,
          );
        }
        await expect(page.getByText("Reconnecting...")).toBeVisible({
          timeout: 8000,
        });
        if (kind === "countdown")
          expect(
            await page.evaluate(
              () =>
                (window as unknown as { streamStates: number }).streamStates,
            ),
          ).toBeGreaterThan(heartbeat);
        const baseline = visits(method, path);
        await page.getByRole("button", { name: "Home", exact: true }).click();
        await expect(
          page.getByRole("heading", { name: "Let's play chess!" }),
        ).toBeVisible();
        await expect(page).toHaveURL(/\/play\/\s*$/);
        await expect
          .poll(() =>
            page.evaluate(
              (id) => localStorage.getItem(`pawnpal.friend.${id}`),
              host.gameId,
            ),
          )
          .toBeNull();
        await expect
          .poll(() => captured?.failure()?.errorText)
          .toMatch(/abort|cancel/i);
        release();
        await finished;
        const barrier = "/api/friends/dev/ready";
        const count = visits("GET", barrier);
        await phones.host.request.get(barrier);
        await expect.poll(() => visits("GET", barrier)).toBe(count + 1);
        expect(visits(method, path)).toBe(baseline);
        await expect(
          page.getByRole("heading", { name: "Let's play chess!" }),
        ).toBeVisible();
      } finally {
        release();
        await phones.close();
      }
    });
  });
}

for (const kind of ["resign", "offer", "countdown"] as const) {
  test(`recovery of a missing game retires a held ${kind} request`, async ({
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
        await phones.host.addInitScript(({ gameId, secret }) => {
          localStorage.setItem(
            `pawnpal.friend.${gameId}`,
            JSON.stringify({ secret, round: 1, analyses: {} }),
          );
          const now = performance.now.bind(performance);
          const setIntervalOriginal = window.setInterval.bind(window);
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
              return setIntervalOriginal(handler, timeout, ...args);
            },
          });
          Object.defineProperty(performance, "now", {
            value: () =>
              now() + (window as unknown as { clockShift: number }).clockShift,
          });
        }, host);
        const page = await phones.host.newPage();
        await page.goto(`/play/?game=${host.gameId}`);
        await expect(page.getByText("Your move!")).toBeVisible();
        const path = `/api/friends/games/${host.gameId}${kind === "resign" ? "/resign" : kind === "offer" ? "/draw" : ""}`;
        const method = kind === "countdown" ? "GET" : "POST";
        let held = false;
        await page.route(
          (target) => target.pathname === path,
          async (route) => {
            if (held) {
              await route.continue().catch(() => {});
              return;
            }
            held = true;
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
        if (kind === "resign") {
          await page
            .getByRole("button", { name: "Give up", exact: true })
            .click();
          await page.getByRole("button", { name: "Yes, give up" }).click();
        } else if (kind === "offer") {
          await page.getByRole("button", { name: "½ Offer a draw" }).click();
        } else {
          await page.evaluate(() => {
            const clock = window as unknown as {
              clockShift: number;
              clockTick: () => void;
            };
            clock.clockShift = 184_000;
            clock.clockTick();
          });
        }
        await received;
        await advanceClock(phones.guest.request, host.gameId, 86_400_001);
        await expect(page.getByText("Owl went home.")).toBeVisible({
          timeout: 15_000,
        });
        await expect(page.getByText("Give up this game?")).toHaveCount(0);
        await expect(
          page.locator('.pp-board [data-square="e2"] [data-piece="wP"]'),
        ).toBeVisible();
        await expect(
          page.getByRole("button", { name: "Give up", exact: true }),
        ).toBeDisabled();
        await expect(
          page.getByRole("button", { name: "½ Offer a draw" }),
        ).toBeDisabled();
        const home = page.getByRole("button", { name: "Home", exact: true });
        await expect(home).toBeVisible();
        expect((await home.boundingBox())!.height).toBeGreaterThanOrEqual(48);
        await expect
          .poll(() => captured?.failure()?.errorText)
          .toMatch(/abort|cancel/i);
        const baseline = visits(method, path);
        release();
        await finished;
        const barrier = "/api/friends/dev/ready";
        const count = visits("GET", barrier);
        await phones.guest.request.get(barrier);
        await expect.poll(() => visits("GET", barrier)).toBe(count + 1);
        expect(visits(method, path)).toBe(baseline);
        await expect(page.getByText("Owl went home.")).toBeVisible();
        await expect(
          page.getByRole("button", { name: "Give up", exact: true }),
        ).toBeDisabled();
      } finally {
        release();
        await phones.close();
      }
    });
  });
}

for (const kind of ["offer", "resign"] as const) {
  test(`a retired ${kind} response cannot leave the picker`, async ({
    browser,
  }) => {
    await withPrivateServer(async (url) => {
      const phones = await twoPhones(browser, url, { width: 390, height: 844 });
      let release = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let received = () => {};
      const responseReady = new Promise<void>((resolve) => {
        received = resolve;
      });
      let finished = () => {};
      const delivered = new Promise<void>((resolve) => {
        finished = resolve;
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
        await page.route("**/api/friends/games/*/events?*", async (route) => {
          await gate;
          await route.continue().catch(() => {});
        });
        await page.route(
          `**/api/friends/games/*/${kind === "offer" ? "draw" : "resign"}`,
          async (route) => {
            const response = await route.fetch();
            expect(response.status()).toBe(200);
            received();
            await gate;
            try {
              await route.fulfill({ response });
            } catch {
              /* The retired response cannot be delivered. */
            } finally {
              finished();
            }
          },
        );
        await page.goto(`/play/?game=${host.gameId}`);
        await expect(page.getByText("Your move!")).toBeVisible();
        if (kind === "offer")
          await page.getByRole("button", { name: "½ Offer a draw" }).click();
        else {
          await page
            .getByRole("button", { name: "Give up", exact: true })
            .click();
          await page.getByRole("button", { name: "Yes, give up" }).click();
        }
        await responseReady;
        await expect(page.getByText("Reconnecting...")).toBeVisible({
          timeout: 8000,
        });
        await page.getByRole("button", { name: "Home", exact: true }).click();
        await expect(
          page.getByRole("heading", { name: "Let's play chess!" }),
        ).toBeVisible();
        release();
        await delivered;
        await expect(
          page.getByRole("heading", { name: "Let's play chess!" }),
        ).toBeVisible();
        await expect(page).toHaveURL(/\/play\/\s*$/);
      } finally {
        release();
        await phones.close();
      }
    });
  });
}

test("a delayed link lookup reports reconnecting and then opens the invite", async ({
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
      const invite = await createInvite(phones.host.request);
      const page = await phones.guest.newPage();
      // Pass through the genuine response, delaying delivery without changing it.
      await page.route(
        `**/api/friends/invites/${invite.code}`,
        async (route) => {
          const response = await route.fetch();
          observed();
          await gate;
          await route.fulfill({ response });
        },
      );
      await page.goto(`/play/?invite=${invite.code}`);
      await received;
      await expect(page.getByText("Reconnecting...")).toBeVisible({
        timeout: 8000,
      });
      await expect(
        page.getByRole("button", { name: "Join the game" }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("heading", { name: "Play a friend" }),
      ).toHaveCount(0);
      release();
      await expect(
        page.getByRole("button", { name: "Join the game" }),
      ).toBeVisible();
    } finally {
      release();
      await phones.close();
    }
  });
});

for (const kind of ["link", "saved", "join", "cancel"] as const) {
  test(`an overdue ${kind} request can be exited or retried`, async ({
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
      let requests = 0;
      try {
        const invite = await createInvite(phones.host.request);
        if (kind === "saved" || kind === "cancel") {
          await phones.host.addInitScript(({ gameId, secret, code }) => {
            localStorage.setItem(
              `pawnpal.friend.${gameId}`,
              JSON.stringify({ secret, code, round: 1, analyses: {} }),
            );
          }, invite);
        }
        const page = await (
          kind === "saved" || kind === "cancel" ? phones.host : phones.guest
        ).newPage();
        const pattern =
          kind === "link"
            ? `**/api/friends/invites/${invite.code}`
            : kind === "saved"
              ? `**/api/friends/games/${invite.gameId}*`
              : kind === "join"
                ? `**/api/friends/invites/${invite.code}/join`
                : `**/api/friends/invites/${invite.code}/cancel`;
        const failed = page.waitForEvent("requestfailed", {
          predicate: (request) =>
            request
              .url()
              .includes(
                kind === "saved"
                  ? `/games/${invite.gameId}`
                  : `/invites/${invite.code}`,
              ),
        });
        // Delay only the first real request or response, passing it through unchanged.
        await page.route(pattern, async (route) => {
          if (
            kind === "saved" &&
            new URL(route.request().url()).pathname.endsWith("/events")
          ) {
            await route.continue();
            return;
          }
          requests++;
          if (requests === 1) {
            if (kind === "join") {
              const response = await route.fetch();
              observed();
              await gate;
              await route.fulfill({ response }).catch(() => undefined);
              return;
            }
            observed();
            await gate;
          }
          await route.continue().catch(() => undefined);
        });
        await page.goto(
          kind === "saved" || kind === "cancel"
            ? `/play/?game=${invite.gameId}`
            : `/play/?invite=${invite.code}`,
        );
        if (kind === "join") {
          await page.getByRole("button", { name: "Owl", exact: true }).click();
          await page.getByRole("button", { name: "Join the game" }).click();
        }
        if (kind === "cancel") {
          await expect(
            page.getByRole("heading", { name: "Your invite is ready" }),
          ).toBeVisible();
          await page.getByRole("button", { name: "Cancel" }).click();
          await received;
          await page.getByRole("button", { name: "Cancel" }).click();
          expect(requests).toBe(1);
        }
        await received;
        await expect(page.getByText("Reconnecting...")).toBeVisible({
          timeout: 8000,
        });
        if (kind === "cancel") {
          await page.getByRole("button", { name: "Cancel" }).click();
          await expect.poll(() => requests).toBe(2);
          await expect(
            page.getByRole("heading", { name: "Play a friend" }),
          ).toBeVisible();
          expect(
            (
              await phones.guest.request.get(
                `/api/friends/invites/${invite.code}`,
              )
            ).status(),
          ).toBe(404);
        } else {
          if (kind === "join")
            await expect(
              page.getByRole("button", { name: "Join the game" }),
            ).toBeDisabled();
          const home = page.getByRole("button", { name: "Home" });
          const box = await home.boundingBox();
          expect(box!.width).toBeGreaterThanOrEqual(48);
          expect(box!.height).toBeGreaterThanOrEqual(48);
          await home.click();
          await expect(
            page.getByRole("button", { name: "Play a friend" }),
          ).toBeVisible();
          await expect
            .poll(() =>
              new URL(page.url()).searchParams.has(
                kind === "saved" ? "game" : "invite",
              ),
            )
            .toBe(false);
          if (kind === "saved")
            await expect
              .poll(() =>
                page.evaluate(
                  (id) => localStorage.getItem(`pawnpal.friend.${id}`),
                  invite.gameId,
                ),
              )
              .toBeNull();
        }
        await failed;
        release();
        if (kind === "cancel") {
          await expect(
            page.getByRole("heading", { name: "Play a friend" }),
          ).toBeVisible();
          expect(requests).toBe(2);
        }
        if (kind !== "cancel") {
          await expect(
            page.getByRole("button", { name: "Play a friend" }),
          ).toBeVisible();
          await expect(page.locator(".pp-board")).toHaveCount(0);
        }
      } finally {
        release();
        await phones.close();
      }
    });
  });
}

for (const invite of ["", "abc"]) {
  test(`invalid invite ${JSON.stringify(invite)} shows an error immediately`, async ({
    browser,
  }) => {
    await withPrivateServer(async (url) => {
      const phones = await twoPhones(browser, url, { width: 390, height: 844 });
      try {
        const page = await phones.guest.newPage();
        await page.goto(`/play/?invite=${invite}`);
        await expect(page.getByRole("alert")).toHaveText(
          "That code didn't work. Check it with your friend.",
        );
        await expect(page.getByText("Pip is thinking")).toHaveCount(0);
        await page.getByRole("button", { name: "Home" }).click();
        await expect(
          page.getByRole("button", { name: "Play a friend" }),
        ).toBeVisible();
        await expect
          .poll(() => new URL(page.url()).searchParams.has("invite"))
          .toBe(false);
        await page.getByRole("button", { name: "Play a friend" }).click();
        await expect(
          page.getByRole("heading", { name: "Play a friend" }),
        ).toBeVisible();
        await expect(
          page.getByRole("button", { name: "Fox", exact: true }),
        ).toBeVisible();
        await expect(page.getByRole("alert")).toHaveCount(0);
      } finally {
        await phones.close();
      }
    });
  });
}

test("Home clears an unknown game URL before re-entry", async ({ browser }) => {
  await withPrivateServer(async (url) => {
    const phones = await twoPhones(browser, url, { width: 390, height: 844 });
    try {
      const page = await phones.guest.newPage();
      await page.goto("/play/?game=unknown");
      await page.getByRole("button", { name: "Play a friend" }).click();
      await page.getByRole("button", { name: "Home" }).click();
      await expect(
        page.getByRole("button", { name: "Play a friend" }),
      ).toBeVisible();
      await expect
        .poll(() => new URL(page.url()).searchParams.has("game"))
        .toBe(false);
      await page.getByRole("button", { name: "Play a friend" }).click();
      await expect(
        page.getByRole("button", { name: "Fox", exact: true }),
      ).toBeVisible();
      await expect(page.getByRole("alert")).toHaveCount(0);
    } finally {
      await phones.close();
    }
  });
});

test("a delayed join remains single-flight and reports reconnecting", async ({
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
    let requests = 0;
    try {
      const invite = await createInvite(phones.host.request);
      const page = await phones.guest.newPage();
      // Pass through the genuine response, delaying delivery without changing it.
      await page.route(
        `**/api/friends/invites/${invite.code}/join`,
        async (route) => {
          requests++;
          const response = await route.fetch();
          observed();
          await gate;
          await route.fulfill({ response });
        },
      );
      await page.goto(`/play/?invite=${invite.code}`);
      await page.getByRole("button", { name: "Owl", exact: true }).click();
      const join = page.getByRole("button", { name: "Join the game" });
      await join.click();
      await received;
      await expect(page.getByText("Reconnecting...")).toBeVisible({
        timeout: 8000,
      });
      await join.dispatchEvent("click");
      expect(requests).toBe(1);
      release();
      await expect(page.getByText("Fox is thinking...")).toBeVisible();
    } finally {
      release();
      await phones.close();
    }
  });
});

for (const kind of ["create", "lookup", "cancel"] as const) {
  test(`a delayed ${kind} reports reconnecting${kind === "cancel" ? "" : " and Back retires it"}`, async ({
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
      let routeError: unknown;
      try {
        const invite =
          kind === "lookup"
            ? await createInvite(phones.host.request)
            : undefined;
        const page = await phones.guest.newPage();
        const pattern =
          kind === "create"
            ? "**/api/friends/invites"
            : kind === "lookup"
              ? `**/api/friends/invites/${invite!.code}`
              : "**/api/friends/invites/*/cancel";
        // Delay the real request, then pass it through unchanged.
        await page.route(pattern, async (route) => {
          captured = route.request();
          observed();
          await gate;
          try {
            await route.continue();
          } catch (error) {
            routeError = error;
          } finally {
            delivered();
          }
        });
        await page.goto("/play/");
        await page.getByRole("button", { name: "Play a friend" }).click();
        await page.getByRole("button", { name: "Fox", exact: true }).click();
        if (kind === "lookup") {
          await page.getByRole("button", { name: "I have a code" }).click();
          for (const digit of invite!.code)
            await page
              .getByRole("button", { name: digit, exact: true })
              .click();
        } else {
          await page.getByRole("button", { name: "Invite a friend" }).click();
          await expect(page.locator(".pp-friend-gate__question")).toHaveText(
            /^[6-9] × [6-9] = \?$/,
          );
          const match = /([6-9]) × ([6-9]) = \?/.exec(
            (await page.locator(".pp-friend-gate__question").textContent())!,
          )!;
          for (const digit of String(Number(match[1]) * Number(match[2])))
            await page
              .getByRole("button", { name: digit, exact: true })
              .click();
          if (kind === "cancel") {
            await expect(
              page.getByRole("heading", { name: "Your invite is ready" }),
            ).toBeVisible();
            await page.getByRole("button", { name: "Cancel" }).click();
          }
        }
        await received;
        await expect(page.getByText("Reconnecting...")).toBeVisible({
          timeout: 8000,
        });
        const path =
          kind === "create"
            ? "/api/friends/invites"
            : `/api/friends/invites/${invite?.code}`;
        const method = kind === "create" ? "POST" : "GET";
        const baseline = visits(method, path);
        if (kind !== "cancel") {
          await page.getByRole("button", { name: "Back" }).click();
          await expect(
            page.getByRole("heading", { name: "Play a friend" }),
          ).toBeVisible();
          await expect
            .poll(() => captured?.failure()?.errorText)
            .toMatch(/abort|cancel/i);
        }
        const response =
          kind === "cancel"
            ? page.waitForResponse((result) =>
                new URL(result.url()).pathname.endsWith("/cancel"),
              )
            : undefined;
        release();
        await finished;
        if (routeError) {
          expect(kind).not.toBe("cancel");
          expect(String(routeError)).toMatch(/abort|cancel/i);
          expect(captured?.failure()?.errorText).toMatch(/abort|cancel/i);
        }
        if (kind !== "cancel") {
          // A later relay request is a barrier for the audit output.
          const barrier = "/api/friends/dev/ready";
          const count = visits("GET", barrier);
          await phones.host.request.get(barrier);
          await expect.poll(() => visits("GET", barrier)).toBe(count + 1);
          expect(visits(method, path)).toBe(baseline);
        }
        if (response) await response;
        if (kind === "cancel")
          await expect(
            page.getByRole("heading", { name: "Play a friend" }),
          ).toBeVisible();
        else {
          await expect(
            page.getByRole("heading", { name: "Play a friend" }),
          ).toBeVisible();
          await expect(
            page.getByRole("button", { name: "Join the game" }),
          ).toHaveCount(0);
        }
      } finally {
        release();
        await phones.close();
      }
    });
  });
}

for (const ordering of ["own-204", "joined-before-404"] as const) {
  test(`Cancel respects ${ordering} ordering`, async ({ browser }) => {
    await withAuditedServer(async (url, visits) => {
      const phones = await twoPhones(browser, url, { width: 390, height: 844 });
      let release = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let observed: (status?: number) => void = () => {};
      const received = new Promise<number | undefined>((resolve) => {
        observed = resolve;
      });
      let captured: Request | undefined;
      let routeError: unknown;
      let delivered = () => {};
      const finished = new Promise<void>((resolve) => {
        delivered = resolve;
      });
      try {
        const host = await createInvite(phones.host.request);
        if (ordering === "joined-before-404")
          await advanceClock(phones.host.request, host.gameId, 86_370_000);
        await phones.host.addInitScript(({ gameId, secret, code }) => {
          localStorage.setItem(
            `pawnpal.friend.${gameId}`,
            JSON.stringify({ secret, code, round: 1, analyses: {} }),
          );
        }, host);
        const page = await phones.host.newPage();
        // Delay the real request or its genuine response, passing it through unchanged.
        await page.route(
          `**/api/friends/invites/${host.code}/cancel`,
          async (route) => {
            if (ordering === "own-204") {
              const response = await route.fetch();
              observed(response.status());
              await gate;
              await route.fulfill({ response });
            } else {
              captured = route.request();
              observed();
              await gate;
              try {
                await route.continue();
              } catch (error) {
                routeError = error;
              } finally {
                delivered();
              }
            }
          },
        );
        await page.goto(`/play/?game=${host.gameId}`);
        await expect(
          page.getByRole("heading", { name: "Your invite is ready" }),
        ).toBeVisible();
        await page.getByRole("button", { name: "Cancel" }).click();
        const status = await received;
        if (ordering === "own-204") {
          expect(status).toBe(204);
          await expect(page.getByRole("alert")).toHaveText(
            "This invite has expired.",
            { timeout: 10000 },
          );
        } else {
          await joinInvite(phones.guest.request, host.code);
          await expect(page.getByText("Your move!")).toBeVisible();
          await advanceClock(phones.host.request, host.gameId, 31_000);
          await expect
            .poll(() => captured?.failure()?.errorText)
            .toMatch(/abort|cancel/i);
          expect(
            (
              await phones.guest.request.get(
                `/api/friends/invites/${host.code}`,
              )
            ).status(),
          ).toBe(404);
        }
        const response =
          ordering === "own-204"
            ? page.waitForResponse((result) =>
                new URL(result.url()).pathname.endsWith("/cancel"),
              )
            : undefined;
        release();
        if (response) expect((await response).status()).toBe(204);
        else {
          await finished;
          if (routeError) {
            expect(String(routeError)).toMatch(/abort|cancel/i);
            expect(captured?.failure()?.errorText).toMatch(/abort|cancel/i);
          }
          const barrier = "/api/friends/dev/ready";
          const count = visits("GET", barrier);
          await phones.guest.request.get(barrier);
          await expect.poll(() => visits("GET", barrier)).toBe(count + 1);
          expect(
            visits("POST", `/api/friends/invites/${host.code}/cancel`),
          ).toBe(0);
        }
        if (ordering === "own-204") {
          await expect(
            page.getByRole("heading", { name: "Play a friend" }),
          ).toBeVisible();
        } else {
          await expect(page.getByText("Your move!")).toBeVisible();
          expect((await gameView(phones.host.request, host)).status).toBe(
            "playing",
          );
          await expect
            .poll(() => new URL(page.url()).searchParams.get("game"))
            .toBe(host.gameId);
          await expect
            .poll(() =>
              page.evaluate(
                (id) => localStorage.getItem(`pawnpal.friend.${id}`),
                host.gameId,
              ),
            )
            .toContain(host.secret);
        }
      } finally {
        release();
        await phones.close();
      }
    });
  });
}

test("an unanswered move is retried with the same identity", async ({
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
    const requests: {
      body: { round: number; ply: number; uci: string };
      at: number;
    }[] = [];
    try {
      const host = await createInvite(phones.host.request);
      await joinInvite(phones.guest.request, host.code);
      await phones.host.addInitScript(({ gameId, secret }) => {
        localStorage.setItem(
          `pawnpal.friend.${gameId}`,
          JSON.stringify({ secret, round: 1, analyses: {} }),
        );
      }, host);
      const page = await phones.host.newPage();
      // Delay the first real request, then pass it through unchanged.
      await page.route("**/api/friends/games/*/moves", async (route) => {
        requests.push({ body: route.request().postDataJSON(), at: Date.now() });
        if (requests.length === 1) {
          observed();
          await gate;
        }
        await route.continue().catch(() => undefined);
      });
      await page.goto(`/play/?game=${host.gameId}`);
      await expect(page.getByText("Your move!")).toBeVisible();
      const firstFailed = page.waitForEvent("requestfailed", {
        predicate: (request) => request.url().includes("/moves"),
      });
      await playMove(page, "e2e4");
      await received;
      await expect
        .poll(() => requests.length, { timeout: 3200, intervals: [100] })
        .toBeGreaterThanOrEqual(2);
      expect(requests[1]!.at - requests[0]!.at).toBeLessThan(3100);
      expect(requests[1]!.body).toEqual(requests[0]!.body);
      expect(requests[1]!.body).toMatchObject({
        round: 1,
        ply: 0,
        uci: "e2e4",
      });
      await expect
        .poll(async () => (await gameView(phones.guest.request, host)).moves)
        .toEqual(["e2e4"]);
      await firstFailed;
      release();
      expect((await gameView(phones.guest.request, host)).moves).toEqual([
        "e2e4",
      ]);
    } finally {
      release();
      await phones.close();
    }
  });
});

test("recovery after expiry discards an unaccepted optimistic move", async ({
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
      await phones.host.addInitScript(({ gameId, secret }) => {
        localStorage.setItem(
          `pawnpal.friend.${gameId}`,
          JSON.stringify({ secret, round: 1, analyses: {} }),
        );
      }, host);
      const page = await phones.host.newPage();
      // Delay real move requests, then pass them through unchanged.
      await page.route("**/api/friends/games/*/moves", async (route) => {
        observed();
        await gate;
        await route.continue();
      });
      await page.goto(`/play/?game=${host.gameId}`);
      await expect(page.getByText("Your move!")).toBeVisible();
      await playMove(page, "e2e4");
      await received;
      await expect(
        page.locator('.pp-board [data-square="e4"] [data-piece="wP"]'),
      ).toBeVisible();
      await advanceClock(phones.guest.request, host.gameId, 3_780_001);
      await expect(page.getByText("Owl went home.")).toBeVisible({
        timeout: 10000,
      });
      await expect(
        page.locator('.pp-board [data-square="e2"] [data-piece="wP"]'),
      ).toBeVisible();
      await expect(
        page.locator('.pp-board [data-square="e4"] [data-piece="wP"]'),
      ).toHaveCount(0);
      await expect(page.locator(".pp-board")).toHaveClass(/is-locked/);
      await playMove(page, "e2e4");
      await expect(
        page.locator('.pp-board [data-square="e2"] [data-piece="wP"]'),
      ).toBeVisible();
    } finally {
      release();
      await phones.close();
    }
  });
});

test("the mover hears the end sound on threefold repetition", async ({
  browser,
}) => {
  await withPrivateServer(async (url) => {
    const phones = await twoPhones(browser, url, { width: 390, height: 844 });
    try {
      const host = await createInvite(phones.host.request);
      const guest = await joinInvite(phones.guest.request, host.code);
      await seedMoves(
        phones.host.request,
        host,
        guest,
        ruleDrawMoves.slice(0, 7),
      );
      await phones.guest.addInitScript(({ gameId, secret }) => {
        localStorage.setItem(
          `pawnpal.friend.${gameId}`,
          JSON.stringify({ secret, round: 1, analyses: {} }),
        );
        const observed = window as typeof window & {
          friendFrequencies: number[];
        };
        observed.friendFrequencies = [];
        const start = OscillatorNode.prototype.start;
        OscillatorNode.prototype.start = function (when?: number) {
          observed.friendFrequencies.push(this.frequency.value);
          return start.call(this, when);
        };
      }, guest);
      const page = await phones.guest.newPage();
      await page.goto(`/play/?game=${guest.gameId}`);
      await expect(page.getByText("Your move!")).toBeVisible();
      await playMove(page, "f6g8");
      await expect
        .poll(
          async () =>
            (await gameView(phones.host.request, host)).result?.reason,
        )
        .toBe("threefold");
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              (window as typeof window & { friendFrequencies: number[] })
                .friendFrequencies,
          ),
        )
        .toEqual([523, 659, 784]);
    } finally {
      await phones.close();
    }
  });
});

// Result transitions: idle/received -> asking/starting -> waiting or a newer
// round; Home retires the request; a gone view and an open review retain the
// result. Leave is detached from the screen and never produces a UI response.
for (const mode of ["held ask", "late response", "older round"] as const) {
  test(`rematch ${mode} cannot change a retired or newer screen`, async ({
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
        if (mode === "late response")
          await page.route(
            `**/api/friends/games/${host.gameId}/events?*`,
            async (route) => {
              await gate;
              await route.continue().catch(() => undefined);
            },
          );
        await page.route(
          (target) => target.pathname === path,
          async (route) => {
            captured = route.request();
            try {
              if (mode === "held ask") {
                observed();
                await gate;
                await route.continue();
              } else {
                const response = await route.fetch();
                expect(response.status()).toBe(200);
                observed();
                await gate;
                await route.fulfill({ response });
              }
            } catch {
              /* The machine retired the request. */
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
        if (mode === "older round") {
          await rematch(phones.guest.request, guest, 1);
          await expect(page.getByText("Owl is thinking...")).toBeVisible();
        } else {
          await expect(page.getByText("Reconnecting...")).toBeVisible({
            timeout: 8000,
          });
          await page.getByRole("button", { name: "Home" }).click();
          await expect(
            page.getByRole("heading", { name: "Let's play chess!" }),
          ).toBeVisible();
        }
        await expect
          .poll(() => captured?.failure()?.errorText)
          .toMatch(/abort|cancel/i);
        release();
        await finished;
        const barrier = "/api/friends/dev/ready";
        const count = visits("GET", barrier);
        await phones.host.request.get(barrier);
        await expect.poll(() => visits("GET", barrier)).toBe(count + 1);
        if (mode === "held ask") expect(visits("POST", path)).toBe(0);
        if (mode === "older round") {
          await expect(page.getByText("Owl is thinking...")).toBeVisible();
          expect((await gameView(phones.host.request, host)).round).toBe(2);
        } else {
          await expect(
            page.getByRole("heading", { name: "Let's play chess!" }),
          ).toBeVisible();
          await expect(page).toHaveURL(/\/play\/\s*$/);
        }
      } finally {
        release();
        await phones.close();
      }
    });
  });
}

test("Home exits immediately while a leave request is held", async ({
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
      const path = `/api/friends/games/${host.gameId}/leave`;
      await page.route(
        (target) => target.pathname === path,
        async (route) => {
          captured = route.request();
          observed();
          await gate;
          try {
            await route.continue();
          } catch {
            /* Leave expired. */
          } finally {
            delivered();
          }
        },
      );
      await page.goto(`/play/?game=${host.gameId}`);
      await expect(
        page.getByRole("heading", { name: "You gave up" }),
      ).toBeVisible();
      await page.getByRole("button", { name: "Home" }).click();
      await received;
      await expect(
        page.getByRole("heading", { name: "Let's play chess!" }),
      ).toBeVisible();
      await expect(page).toHaveURL(/\/play\/\s*$/);
      await expect
        .poll(() =>
          page.evaluate(
            (id) => localStorage.getItem(`pawnpal.friend.${id}`),
            host.gameId,
          ),
        )
        .toBeNull();
      await expect
        .poll(() => captured?.failure()?.errorText, { timeout: 8000 })
        .toMatch(/abort|cancel/i);
      release();
      await finished;
      const barrier = "/api/friends/dev/ready";
      const count = visits("GET", barrier);
      await phones.host.request.get(barrier);
      await expect.poll(() => visits("GET", barrier)).toBe(count + 1);
      expect(visits("POST", path)).toBe(0);
      await expect(
        page.getByRole("heading", { name: "Let's play chess!" }),
      ).toBeVisible();
    } finally {
      release();
      await phones.close();
    }
  });
});
