import { expect, test } from "@playwright/test";
import { playMove } from "../helpers.js";
import {
  advanceClock,
  createInvite,
  gameView,
  joinInvite,
  ruleDrawMoves,
  seedMoves,
  twoPhones,
  withPrivateServer,
} from "./helpers.js";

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
        await expect(page.getByRole("button", { name: "Home" })).toBeVisible();
        await expect(page.getByText("Pip is thinking")).toHaveCount(0);
      } finally {
        await phones.close();
      }
    });
  });
}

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
      let delivered = () => {};
      const finished = new Promise<void>((resolve) => {
        delivered = resolve;
      });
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
          observed();
          await gate;
          await route.continue();
          delivered();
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
        if (kind !== "cancel") {
          await page.getByRole("button", { name: "Back" }).click();
          await expect(
            page.getByRole("heading", { name: "Play a friend" }),
          ).toBeVisible();
        }
        const response = page.waitForResponse((result) => {
          const path = new URL(result.url()).pathname;
          return kind === "create"
            ? path === "/api/friends/invites" &&
                result.request().method() === "POST"
            : kind === "lookup"
              ? path === `/api/friends/invites/${invite!.code}`
              : path.endsWith("/cancel");
        });
        release();
        await finished;
        await response;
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
        await route.continue();
      });
      await page.goto(`/play/?game=${host.gameId}`);
      await expect(page.getByText("Your move!")).toBeVisible();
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
      const firstResponse = page.waitForResponse(
        (response) =>
          response.url().includes("/moves") &&
          response.request().postDataJSON().ply === 0,
      );
      release();
      await firstResponse;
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
