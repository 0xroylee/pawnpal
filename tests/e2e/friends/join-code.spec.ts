import { expect, request as api, test } from "@playwright/test";
import {
  advanceClock,
  createInvite,
  gameView,
  joinInvite,
  rematch,
  resign,
  withPrivateServer,
} from "./helpers.js";

test("codes distinguish unknown, used, cancelled and gone records", async () => {
  await withPrivateServer(async (baseURL) => {
    const request = await api.newContext({ baseURL });
    try {
      expect(
        (
          await request.post("/api/friends/dev/next-code", {
            data: { code: "123456" },
          })
        ).status(),
      ).toBe(200);
      const host = await createInvite(request);
      expect(host.code).toBe("123456");
      expect((await request.get("/api/friends/invites/999999")).status()).toBe(
        404,
      );
      await joinInvite(request, host.code);
      expect(
        (await request.get(`/api/friends/invites/${host.code}`)).status(),
      ).toBe(409);
      expect(
        (
          await request.post(`/api/friends/invites/${host.code}/join`, {
            data: { animal: "cat" },
          })
        ).status(),
      ).toBe(409);
      await resign(request, host, 1);
      await advanceClock(request, host.gameId, 3_600_001);
      expect(
        (await request.get(`/api/friends/invites/${host.code}`)).status(),
      ).toBe(409);
      expect(
        (
          await request.post(`/api/friends/invites/${host.code}/join`, {
            data: { animal: "cat" },
          })
        ).status(),
      ).toBe(409);
      expect(
        (
          await request.post(`/api/friends/invites/${host.code}/cancel`, {
            data: { secret: host.secret },
          })
        ).status(),
      ).toBe(404);
      const cancelled = await createInvite(request);
      expect(
        (
          await request.post(`/api/friends/invites/${cancelled.code}/cancel`, {
            data: { secret: cancelled.secret },
          })
        ).status(),
      ).toBe(204);
      expect(
        (await request.get(`/api/friends/invites/${cancelled.code}`)).status(),
      ).toBe(404);
      expect(
        (
          await request.post(`/api/friends/invites/${cancelled.code}/join`, {
            data: { animal: "owl" },
          })
        ).status(),
      ).toBe(404);
    } finally {
      await request.dispose();
    }
  });
});

test("cancel and join races have one winner", async () => {
  await withPrivateServer(async (baseURL) => {
    const request = await api.newContext({ baseURL });
    try {
      const host = await createInvite(request);
      const [cancel, join] = await Promise.all([
        request.post(`/api/friends/invites/${host.code}/cancel`, {
          data: { secret: host.secret },
        }),
        request.post(`/api/friends/invites/${host.code}/join`, {
          data: { animal: "owl" },
        }),
      ]);
      if (cancel.status() === 204) {
        expect(join.status()).toBe(404);
        expect(
          (await request.get(`/api/friends/invites/${host.code}`)).status(),
        ).toBe(404);
      } else {
        expect(cancel.status()).toBe(409);
        expect((await cancel.json()).status).toBe("playing");
        expect(join.status()).toBe(200);
      }
    } finally {
      await request.dispose();
    }
  });
});

test("an untouched invite disappears when its code expires", async () => {
  await withPrivateServer(async (baseURL) => {
    const request = await api.newContext({ baseURL });
    try {
      const host = await createInvite(request);
      await advanceClock(request, host.gameId, 24 * 60 * 60 * 1000 - 1000);
      expect(
        (await request.get(`/api/friends/invites/${host.code}`)).status(),
      ).toBe(200);
      await advanceClock(request, host.gameId, 2000);
      expect(
        (await request.get(`/api/friends/invites/${host.code}`)).status(),
      ).toBe(404);
      expect(
        (
          await request.post(`/api/friends/invites/${host.code}/join`, {
            data: { animal: "owl" },
          })
        ).status(),
      ).toBe(404);
    } finally {
      await request.dispose();
    }
  });
});

test("a code expires after 24 hours even if rematches keep its record alive", async () => {
  await withPrivateServer(async (baseURL) => {
    const request = await api.newContext({ baseURL });
    try {
      const host = await createInvite(request);
      const guest = await joinInvite(request, host.code);
      let round = 1;
      for (let i = 0; i < 25; i++) {
        await advanceClock(request, host.gameId, 3_540_000);
        expect((await gameView(request, host)).result?.reason).toBe("timeout");
        await rematch(request, host, round);
        await rematch(request, guest, round);
        round++;
      }
      expect((await gameView(request, host)).status).toBe("playing");
      expect(
        (await request.get(`/api/friends/invites/${host.code}`)).status(),
      ).toBe(404);
      expect(
        (
          await request.post(`/api/friends/invites/${host.code}/join`, {
            data: { animal: "cat" },
          })
        ).status(),
      ).toBe(404);
    } finally {
      await request.dispose();
    }
  });
});

test("a reissued code refers only to its new invite", async () => {
  await withPrivateServer(async (baseURL) => {
    const request = await api.newContext({ baseURL });
    try {
      await request.post("/api/friends/dev/next-code", {
        data: { code: "654321" },
      });
      const old = await createInvite(request);
      expect(
        (
          await request.post(`/api/friends/invites/${old.code}/cancel`, {
            data: { secret: old.secret },
          })
        ).status(),
      ).toBe(204);
      await request.post("/api/friends/dev/next-code", {
        data: { code: old.code },
      });
      const replacement = await createInvite(request);
      expect(replacement.gameId).not.toBe(old.gameId);
      const guest = await joinInvite(request, replacement.code);
      expect(guest.gameId).toBe(replacement.gameId);
      expect(
        (
          await request.get(`/api/friends/games/${old.gameId}`, {
            params: { secret: old.secret },
          })
        ).status(),
      ).toBe(404);
    } finally {
      await request.dispose();
    }
  });
});

test("code keypad reports wrong, used and expired invites", async ({
  browser,
}) => {
  await withPrivateServer(async (baseURL) => {
    const context = await browser.newContext({
      locale: "en-US",
      baseURL,
      viewport: { width: 390, height: 844 },
    });
    try {
      const request = context.request;
      const used = await createInvite(request);
      await joinInvite(request, used.code);
      const expired = await createInvite(request);
      await advanceClock(request, expired.gameId, 86_400_001);
      const wrong = ["999999", "999998", "999997"].find(
        (code) => code !== used.code && code !== expired.code,
      )!;
      const page = await context.newPage();
      await page.goto("/play/");
      await page.getByRole("button", { name: "Play a friend" }).click();
      await page.getByRole("button", { name: "Fox", exact: true }).click();
      await page.getByRole("button", { name: "I have a code" }).click();
      for (const [code, message] of [
        [wrong, "That code didn't work. Check it with your friend."],
        [used.code, "This invite was already used."],
        [expired.code, "That code didn't work. Check it with your friend."],
      ]) {
        for (const digit of code)
          await page.getByRole("button", { name: digit, exact: true }).click();
        await expect(page.getByRole("alert")).toHaveText(message);
        await expect(page.locator(".pp-friend-code span")).toHaveText([
          "·",
          "·",
          "·",
          "·",
          "·",
          "·",
        ]);
      }
    } finally {
      await context.close();
    }
  });
});

test("the next code slot has the blue inset at phone sizes", async ({
  browser,
  baseURL,
}) => {
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 844, height: 390 },
  ]) {
    const context = await browser.newContext({
      locale: "en-US",
      baseURL,
      viewport,
    });
    try {
      const page = await context.newPage();
      await page.goto("/play/");
      await page.getByRole("button", { name: "Play a friend" }).click();
      await page.getByRole("button", { name: "Fox", exact: true }).click();
      await page.getByRole("button", { name: "I have a code" }).click();
      for (const digit of "4829")
        await page.getByRole("button", { name: digit, exact: true }).click();
      const slots = page.locator(".pp-friend-code span");
      await expect(page.locator(".pp-friend-code span.is-next")).toHaveCount(1);
      await expect(slots.nth(4)).toHaveClass("is-next");
      const styles = await slots.evaluateAll((elements) => {
        const sample = document.createElement("span");
        sample.style.color = "var(--pp-blue)";
        elements[0]!.appendChild(sample);
        const blue = getComputedStyle(sample).color;
        sample.remove();
        return elements.map((element) => {
          const box = element.getBoundingClientRect();
          return {
            width: box.width,
            height: box.height,
            shadow: getComputedStyle(element).boxShadow,
            blue,
          };
        });
      });
      for (const slot of styles) {
        expect(slot.width).toBeCloseTo(46, 0);
        expect(slot.height).toBeCloseTo(60, 0);
      }
      expect(styles[4]!.shadow).toContain(styles[4]!.blue);
      expect(styles[4]!.shadow).toContain("inset");
      expect(styles[5]!.shadow).toBe("none");
    } finally {
      await context.close();
    }
  }
});
