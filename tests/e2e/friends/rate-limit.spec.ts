import { expect, request as api, test } from "@playwright/test";
import { createInvite, joinInvite, withPrivateServer } from "./helpers.js";

test("ten failures block even a good code within the first failure's window", async () => {
  await withPrivateServer(async (baseURL) => {
    const request = await api.newContext({ baseURL });
    try {
      const host = await createInvite(request);
      const start = Date.now();
      for (let i = 0; i < 10; i++) {
        const wrong = host.code === "999999" ? "999998" : "999999";
        expect(
          (await request.get(`/api/friends/invites/${wrong}`)).status(),
        ).toBe(404);
      }
      expect(
        (await request.get(`/api/friends/invites/${host.code}`)).status(),
      ).toBe(429);
      expect(
        (
          await request.post(`/api/friends/invites/${host.code}/join`, {
            data: { animal: "owl" },
          })
        ).status(),
      ).toBe(429);
      expect(Date.now() - start).toBeLessThan(60_000);
    } finally {
      await request.dispose();
    }
  });
});

test("successful lookups do not count toward the rate limit", async () => {
  await withPrivateServer(async (baseURL) => {
    const request = await api.newContext({ baseURL });
    try {
      const host = await createInvite(request);
      for (let i = 0; i < 10; i++)
        expect(
          (await request.get(`/api/friends/invites/${host.code}`)).status(),
        ).toBe(200);
      expect(
        (
          await request.post(`/api/friends/invites/${host.code}/join`, {
            data: { animal: "owl" },
          })
        ).status(),
      ).toBe(200);
    } finally {
      await request.dispose();
    }
  });
});

test("mixed unknown and used codes share the failure limit", async () => {
  await withPrivateServer(async (baseURL) => {
    const request = await api.newContext({ baseURL });
    try {
      const used = await createInvite(request);
      await joinInvite(request, used.code);
      const good = await createInvite(request);
      const unknown = ["999999", "999998", "999997"].find(
        (code) => code !== used.code && code !== good.code,
      )!;
      for (let i = 0; i < 10; i++) {
        const response = await request.get(
          `/api/friends/invites/${i % 2 ? used.code : unknown}`,
        );
        expect(response.status()).toBe(i % 2 ? 409 : 404);
      }
      expect(
        (await request.get(`/api/friends/invites/${good.code}`)).status(),
      ).toBe(429);
    } finally {
      await request.dispose();
    }
  });
});

test("code keypad reports a rate limit even for a good code", async ({
  browser,
}) => {
  await withPrivateServer(async (baseURL) => {
    const context = await browser.newContext({
      locale: "en-US",
      baseURL,
      viewport: { width: 390, height: 844 },
    });
    try {
      const host = await createInvite(context.request);
      const wrong = host.code === "999999" ? "999998" : "999999";
      for (let i = 0; i < 10; i++)
        expect(
          (await context.request.get(`/api/friends/invites/${wrong}`)).status(),
        ).toBe(404);
      const page = await context.newPage();
      await page.goto("/play/");
      await page.getByRole("button", { name: "Play a friend" }).click();
      await page.getByRole("button", { name: "Fox", exact: true }).click();
      await page.getByRole("button", { name: "I have a code" }).click();
      for (const digit of host.code)
        await page.getByRole("button", { name: digit, exact: true }).click();
      await expect(page.getByRole("alert")).toHaveText(
        "Too many tries. Wait a minute and try again.",
      );
    } finally {
      await context.close();
    }
  });
});
