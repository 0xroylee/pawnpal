import { expect, test, type Request } from "@playwright/test";
import { playMove } from "../helpers.js";
import { twoPhones, withPrivateServer } from "./helpers.js";

for (const guestLanguage of ["zh-Hans", "en"] as const) {
  test(`friend flow keeps Chinese host and ${guestLanguage} guest in their own languages`, async ({
    browser,
  }) => {
    await withPrivateServer(async (url) => {
      const phones = await twoPhones(browser, url, { width: 390, height: 844 });
      try {
        await phones.host.addInitScript(() =>
          localStorage.setItem("pawnpal.locale", "zh-Hans"),
        );
        await phones.guest.addInitScript(
          (language) => localStorage.setItem("pawnpal.locale", language),
          guestLanguage,
        );
        const requests: Request[] = [];
        for (const context of [phones.host, phones.guest])
          context.on("request", (request) => {
            if (new URL(request.url()).pathname.startsWith("/api/friends/"))
              requests.push(request);
          });
        const host = await phones.host.newPage();
        const guest = await phones.guest.newPage();
        await host.goto("/play/");
        await expect(
          host.getByRole("button", { name: "和朋友下棋" }),
        ).toBeVisible();
        await host.getByRole("button", { name: "和朋友下棋" }).click();
        await expect(
          host.getByRole("heading", { name: "和朋友下棋" }),
        ).toBeVisible();
        await host.getByRole("button", { name: "狐狸", exact: true }).click();
        await host.getByRole("button", { name: "邀请朋友" }).click();
        await expect(
          host.getByRole("heading", { name: "仅限大人" }),
        ).toBeVisible();
        await expect(
          host.getByText("邀请会发给另一个家庭。请大人回答。"),
        ).toBeVisible();
        const question = (await host
          .locator(".pp-friend-gate__question")
          .textContent())!;
        const match = /([6-9]) × ([6-9]) = \?/.exec(question);
        expect(match).not.toBeNull();
        for (const digit of String(Number(match![1]) * Number(match![2])))
          await host.getByRole("button", { name: digit, exact: true }).click();
        await expect(
          host.getByRole("heading", { name: "邀请已准备好" }),
        ).toBeVisible();
        await expect(host.getByText("邀请码", { exact: true })).toBeVisible();
        await expect(host.getByText("正在等待朋友……")).toBeVisible();
        const code = (await host
          .locator(".pp-friend-share__code")
          .textContent())!.replace(/\s/g, "");
        expect(code).toMatch(/^\d{6}$/);
        await guest.goto(`/play/?invite=${code}`);
        const chinese = guestLanguage === "zh-Hans";
        await expect(
          guest.getByRole("heading", {
            name: chinese
              ? "狐狸邀请你下棋！"
              : "Fox invited you to play chess!",
          }),
        ).toBeVisible();
        await guest
          .getByRole("button", {
            name: chinese ? "猫头鹰" : "Owl",
            exact: true,
          })
          .click();
        await guest
          .getByRole("button", { name: chinese ? "加入对局" : "Join the game" })
          .click();
        await expect(
          host.getByText("该你走了！", { exact: true }),
        ).toBeVisible();
        await expect(
          guest.getByText(chinese ? "狐狸正在思考……" : "Fox is thinking...", {
            exact: true,
          }),
        ).toBeVisible();
        await expect(host.locator(".pp-friend-strip")).toContainText("认输");
        await expect(guest.locator(".pp-friend-strip")).toContainText(
          chinese ? "认输" : "Give up",
        );
        await playMove(host, "e2e4");
        await expect(
          guest.getByText(chinese ? "该你走了！" : "Your move!", {
            exact: true,
          }),
        ).toBeVisible();
        await guest
          .getByRole("button", {
            name: chinese ? "认输" : "Give up",
            exact: true,
          })
          .click();
        await guest
          .getByRole("button", {
            name: chinese ? "是的，认输" : "Yes, give up",
          })
          .click();
        await expect(
          host.getByRole("heading", { name: "猫头鹰认输了" }),
        ).toBeVisible();
        await expect(
          guest.getByRole("heading", {
            name: chinese ? "你认输了" : "You gave up",
          }),
        ).toBeVisible();
        const writes = requests.filter(
          (request) => request.method() === "POST",
        );
        expect(writes.length).toBeGreaterThanOrEqual(4);
        for (const request of requests) {
          const body = request.postData();
          if (!body) {
            expect(request.method()).toBe("GET");
            continue;
          }
          const path = new URL(request.url()).pathname;
          const data = JSON.parse(body) as Record<string, unknown>;
          if (path.endsWith("/signal")) {
            expect(Object.keys(data).sort(), path).toEqual(
              "rttMs" in data
                ? ["link", "round", "rttMs", "secret"]
                : ["link", "round", "secret"],
            );
            continue;
          }
          const expected = /\/invites(?:\/\d{6}\/join)?$/.test(path)
            ? ["animal"]
            : path.endsWith("/moves")
              ? ["ply", "round", "secret", "uci"]
              : /\/(resign|rematch|leave)$/.test(path)
                ? ["round", "secret"]
                : path.endsWith("/draw")
                  ? ["action", "ply", "round", "secret"]
                  : path.endsWith("/cancel")
                    ? ["secret"]
                    : [];
          expect(expected, `known request ${path}`).not.toEqual([]);
          expect(Object.keys(data).sort(), path).toEqual(expected);
        }
      } finally {
        await phones.close();
      }
    });
  });
}
