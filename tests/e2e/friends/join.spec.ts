import { expect, test, type Page } from "@playwright/test";
import {
  createInvite,
  joinInvite,
  friendSizes,
  twoPhones,
  withPrivateServer,
} from "./helpers.js";

async function invite(page: Page) {
  await page.goto("/play/");
  await page.getByRole("button", { name: "Play a friend" }).click();
  await page.getByRole("button", { name: "Owl", exact: true }).click();
  await page.getByRole("button", { name: "Invite a friend" }).click();
  await expect(page.locator(".pp-friend-gate__question")).toHaveText(
    /^[6-9] × [6-9] = \?$/,
  );
  const match = /([6-9]) × ([6-9]) = \?/.exec(
    (await page.locator(".pp-friend-gate__question").textContent())!,
  )!;
  for (const digit of String(Number(match[1]) * Number(match[2])))
    await page.getByRole("button", { name: digit, exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Your invite is ready" }),
  ).toBeVisible();
  await expect(page.locator(".pp-friend-share__code")).toHaveText(
    /^\d{3} \d{3}$/,
  );
  return (await page.locator(".pp-friend-share__code").textContent())!.replace(
    " ",
    "",
  );
}
for (const via of ["link", "code"] as const) {
  test(`joins by ${via}`, async ({ browser, baseURL }, testInfo) => {
    for (const viewport of friendSizes(testInfo)) {
      const phones = await twoPhones(browser, baseURL!, viewport);
      try {
        const host = await phones.host.newPage();
        const code = await invite(host);
        const guest = await phones.guest.newPage();
        const requests: string[] = [];
        guest.on("request", (request) => {
          const path = new URL(request.url()).pathname;
          if (path.startsWith("/api/"))
            requests.push(`${request.method()} ${path}`);
        });
        await guest.goto(via === "link" ? `/play/?invite=${code}` : "/play/");
        if (via === "code") {
          await guest.getByRole("button", { name: "Play a friend" }).click();
          await guest.getByRole("button", { name: "Fox", exact: true }).click();
          await guest.getByRole("button", { name: "I have a code" }).click();
          await expect(
            guest.getByRole("heading", { name: "Enter the code" }),
          ).toBeVisible();
          for (const digit of code)
            await guest
              .getByRole("button", { name: digit, exact: true })
              .click();
        }
        await expect(
          guest.getByRole("heading", {
            name: "Owl invited you to play chess!",
          }),
        ).toBeVisible();
        await expect(
          guest.getByRole("heading", { name: "Grown-ups only" }),
        ).toHaveCount(0);
        await guest.getByRole("button", { name: "Fox", exact: true }).click();
        await guest.getByRole("button", { name: "Join the game" }).click();
        await expect(host.getByText("Your move!")).toBeVisible();
        await expect(guest.getByText("Owl is thinking...")).toBeVisible();
        expect(requests[0]).toBe(`GET /api/friends/invites/${code}`);
        expect(requests[1]).toBe(`POST /api/friends/invites/${code}/join`);
        expect(
          requests
            .slice(2)
            .every((line) => line.includes("/api/friends/games/")),
        ).toBe(true);
      } finally {
        await phones.close();
      }
    }
  });
}

test("Back retires a pending code lookup", async ({ browser }) => {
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
          delivered();
        },
      );
      await page.goto("/play/");
      await page.getByRole("button", { name: "Play a friend" }).click();
      await page.getByRole("button", { name: "Fox", exact: true }).click();
      await page.getByRole("button", { name: "I have a code" }).click();
      for (const digit of invite.code)
        await page.getByRole("button", { name: digit, exact: true }).click();
      await Promise.race([
        received,
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error("lookup response not received")),
            5000,
          ),
        ),
      ]);
      await page.getByRole("button", { name: "Back" }).click();
      await expect(
        page.getByRole("heading", { name: "Play a friend" }),
      ).toBeVisible();
      await page.getByRole("button", { name: "Invite a friend" }).click();
      release();
      await finished;
      await expect(
        page.getByRole("heading", { name: "Grown-ups only" }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Join the game" }),
      ).toHaveCount(0);
    } finally {
      release();
      await phones.close();
    }
  });
});

for (const failure of ["used", "missing", "limited"] as const) {
  test(`join reports ${failure} after a successful lookup`, async ({
    browser,
  }) => {
    await withPrivateServer(async (url) => {
      const phones = await twoPhones(browser, url, { width: 390, height: 844 });
      try {
        const host = await createInvite(phones.host.request);
        const page = await phones.guest.newPage();
        await page.goto(`/play/?invite=${host.code}`);
        await expect(
          page.getByRole("button", { name: "Join the game" }),
        ).toBeVisible();
        await page.getByRole("button", { name: "Owl", exact: true }).click();
        if (failure === "used")
          await joinInvite(phones.host.request, host.code);
        if (failure === "missing") {
          const response = await phones.host.request.post(
            `/api/friends/invites/${host.code}/cancel`,
            { data: { secret: host.secret } },
          );
          expect(response.status()).toBe(204);
        }
        if (failure === "limited") {
          const wrong = host.code === "999999" ? "999998" : "999999";
          for (let i = 0; i < 10; i++)
            expect(
              (
                await phones.host.request.get(`/api/friends/invites/${wrong}`)
              ).status(),
            ).toBe(404);
        }
        await page.getByRole("button", { name: "Join the game" }).click();
        const message =
          failure === "used"
            ? "This invite was already used."
            : failure === "missing"
              ? "That code didn't work. Check it with your friend."
              : "Too many tries. Wait a minute and try again.";
        await expect(page.getByRole("alert")).toHaveText(message);
        await expect(page.getByRole("button", { name: "Home" })).toBeVisible();
      } finally {
        await phones.close();
      }
    });
  });
}

test("an invite link stays non-actionable until its lookup returns", async ({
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
      await expect(page.getByRole("status")).toHaveText("Pip is thinking");
      await expect(
        page.getByRole("button", { name: "Fox", exact: true }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Join the game" }),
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

for (const via of ["link", "code"] as const) {
  test(`joining by ${via} is single-flight`, async ({ browser }) => {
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
        await page.goto(
          via === "link" ? `/play/?invite=${invite.code}` : "/play/",
        );
        if (via === "code") {
          await page.getByRole("button", { name: "Play a friend" }).click();
          await page.getByRole("button", { name: "Fox", exact: true }).click();
          await page.getByRole("button", { name: "I have a code" }).click();
          for (const digit of invite.code)
            await page
              .getByRole("button", { name: digit, exact: true })
              .click();
        }
        await page.getByRole("button", { name: "Owl", exact: true }).click();
        const join = page.getByRole("button", { name: "Join the game" });
        await join.click();
        await received;
        await expect(join).toBeDisabled();
        await join.dispatchEvent("click");
        release();
        await expect(page.getByText("Fox is thinking...")).toBeVisible();
        await expect(
          page.getByText("This invite was already used."),
        ).toHaveCount(0);
        expect(requests).toBe(1);
      } finally {
        release();
        await phones.close();
      }
    });
  });
}
