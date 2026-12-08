import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { avatars } from "../../src/shared/game/library.js";
import { freshProfile, seedGame, startServer, stopServer } from "./helpers.js";

const isolatedTest = test.extend<{ ownServer: string }>({
  ownServer: async ({ browserName }, use) => {
    void browserName;
    const home = await mkdtemp(join(tmpdir(), "pawnpal-first-run-"));
    let server: Awaited<ReturnType<typeof startServer>> | undefined;
    try {
      server = await startServer(home);
      await use(server.url);
    } finally {
      if (server) await stopServer(server.child, "SIGTERM");
      await rm(home, { recursive: true, force: true });
    }
  },
  baseURL: async ({ ownServer }, use) => {
    await use(ownServer);
  },
});

async function addPlayer(page: Page, animal: string) {
  await page.getByRole("button", { name: "Add a player", exact: true }).click();
  await page.getByRole("button", { name: animal, exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Let's play chess!" }),
  ).toBeVisible();
}

isolatedTest("opens on Who's playing with Add a player", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Who's playing?" }),
  ).toBeVisible();
  await expect(page.locator(".pp-hero__pip")).toBeVisible();
  await expect(
    page.getByText("Your games stay on this computer."),
  ).toBeVisible();
  for (const name of ["Add a player", "Play as guest", "About pawnpal"])
    await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
  const language = page.getByRole("group", { name: "Language" });
  await expect(language.getByRole("button")).toHaveCount(2);
  await expect(
    language.getByRole("button", { name: "EN", exact: true }),
  ).toBeVisible();
  await expect(
    language.getByRole("button", { name: "中文", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button")).toHaveCount(5);
  await addPlayer(page, "Fox");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Fox", exact: true }),
  ).toBeVisible();
  await expect(
    language.getByRole("button", { name: "EN", exact: true }),
  ).toBeVisible();
  await expect(
    language.getByRole("button", { name: "中文", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button")).toHaveCount(6);
  await expect(page.getByText("Your games stay on this computer.")).toHaveCount(
    0,
  );
});

isolatedTest(
  "Add a player creates Fox and hides it from the grid",
  async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await page.getByRole("button", { name: "Add a player" }).click();
    await expect(
      page.getByRole("heading", { name: "Pick your animal" }),
    ).toBeVisible();
    const tiles = page.locator(".pp-picker__tiles").getByRole("button");
    await expect(tiles).toHaveCount(12);
    for (const tile of await tiles.all())
      expect((await tile.boundingBox())!.height).toBeGreaterThanOrEqual(72);
    await tiles.getByText("Fox", { exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Let's play chess!" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Fox", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Add a player" }).click();
    await expect(tiles).toHaveCount(11);
    await expect(tiles.filter({ hasText: "Fox" })).toHaveCount(0);
  },
);

isolatedTest(
  "the animal grid never offers an animal another browser just took",
  async ({ page, ownServer }) => {
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Who's playing?" }),
    ).toBeVisible();
    await freshProfile(ownServer, "fox");
    await page.getByRole("button", { name: "Add a player" }).click();
    const tiles = page.locator(".pp-picker__tiles").getByRole("button");
    await expect(tiles).toHaveCount(11);
    await expect(tiles.getByText("Fox", { exact: true })).toHaveCount(0);
  },
);

isolatedTest(
  "a late profile list never puts a taken animal back in the grid",
  async ({ page, ownServer, browser }) => {
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Who's playing?" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Play as guest" }).click();
    let release!: () => void;
    let received!: () => void;
    let fulfilled!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const responseReceived = new Promise<void>((resolve) => {
      received = resolve;
    });
    const responseFulfilled = new Promise<void>((resolve) => {
      fulfilled = resolve;
    });
    await page.route(
      "**/api/profiles",
      async (route) => {
        const response = await route.fetch();
        received();
        await hold;
        await route.fulfill({ response });
        fulfilled();
      },
      { times: 1 },
    );
    try {
      await page.getByRole("button", { name: "Back", exact: true }).click();
      await responseReceived;
      const other = await browser.newContext({ locale: "en-US" });
      try {
        const response = await other.request.post(`${ownServer}/api/profiles`, {
          data: { avatar: "fox" },
        });
        expect(response.status()).toBe(201);
      } finally {
        await other.close();
      }
      await page.getByRole("button", { name: "Add a player" }).click();
      const tiles = page.locator(".pp-picker__tiles").getByRole("button");
      await expect(tiles).toHaveCount(11);
      release();
      await responseFulfilled;
      await page.evaluate(
        () =>
          new Promise<void>((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
          }),
      );
      await expect(tiles).toHaveCount(11);
      await expect(tiles.getByText("Fox", { exact: true })).toHaveCount(0);
    } finally {
      release();
    }
  },
);

isolatedTest(
  "tapping an animal that was just taken refreshes the grid",
  async ({ page, ownServer }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Add a player" }).click();
    const tiles = page.locator(".pp-picker__tiles").getByRole("button");
    await expect(tiles).toHaveCount(12);
    await freshProfile(ownServer, "fox");
    await tiles.getByText("Fox", { exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Pick your animal" }),
    ).toBeVisible();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(tiles).toHaveCount(11);
    await expect(tiles.getByText("Fox", { exact: true })).toHaveCount(0);
    expect(await (await page.request.get("/api/profiles")).json()).toEqual([
      expect.objectContaining({ avatar: "fox" }),
    ]);
    await tiles.getByText("Owl", { exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Let's play chess!" }),
    ).toBeVisible();
  },
);

isolatedTest(
  "a grid opened after Fox is taken allows Owl and shows both players",
  async ({ page, ownServer }) => {
    await freshProfile(ownServer, "fox");
    await page.goto("/");
    await page.getByRole("button", { name: "Add a player" }).click();
    const tiles = page.locator(".pp-picker__tiles").getByRole("button");
    await expect(tiles).toHaveCount(11);
    await expect(tiles.getByText("Fox", { exact: true })).toHaveCount(0);
    await tiles.getByText("Owl", { exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Let's play chess!" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Fox", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Owl", exact: true }),
    ).toBeVisible();
  },
);

isolatedTest(
  "hides Add a player when every animal is taken",
  async ({ page, ownServer }) => {
    for (const avatar of avatars.slice(0, 11))
      await freshProfile(ownServer, avatar);
    await page.goto("/");
    await page.getByRole("button", { name: "Add a player" }).click();
    const tiles = page.locator(".pp-picker__tiles").getByRole("button");
    await expect(tiles).toHaveCount(1);
    await expect(tiles).toHaveText(["Mouse"]);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await freshProfile(ownServer, "mouse");
    await page.reload();
    for (const avatar of avatars) {
      const name = avatar[0]!.toUpperCase() + avatar.slice(1);
      await expect(
        page.getByRole("button", { name, exact: true }),
      ).toBeVisible();
    }
    await expect(
      page.getByRole("button", { name: "Add a player" }),
    ).toHaveCount(0);
    const duplicate = await page.request.post("/api/profiles", {
      data: { avatar: "fox" },
    });
    expect(duplicate.status()).toBe(409);
  },
);

isolatedTest(
  "the first player keeps the guest's level and sound",
  async ({ page, ownServer, browser }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Play as guest" }).click();
    await page.getByRole("button", { name: /Busy Beaver/ }).click();
    await page.getByRole("button", { name: "Play!", exact: true }).click();
    await page.getByRole("button", { name: "Mute sounds" }).click();
    await expect(
      page.getByRole("button", { name: "Turn sounds on" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Home" }).click();
    await addPlayer(page, "Fox");
    await expect(
      page.getByRole("button", { name: /Busy Beaver/ }),
    ).toHaveAttribute("aria-pressed", "true");
    let profiles = await (await page.request.get("/api/profiles")).json();
    expect(profiles).toEqual([
      expect.objectContaining({ avatar: "fox", level: 3, soundOn: false }),
    ]);
    await page.getByRole("button", { name: "Play!", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Turn sounds on" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Home" }).click();
    await addPlayer(page, "Cat");
    await expect(
      page.getByRole("button", { name: /Sleepy Snail/ }),
    ).toHaveAttribute("aria-pressed", "true");
    profiles = await (await page.request.get("/api/profiles")).json();
    expect(profiles).toEqual([
      expect.objectContaining({ avatar: "fox", level: 3, soundOn: false }),
      expect.objectContaining({ avatar: "cat", level: 1, soundOn: true }),
    ]);
    await page.getByRole("button", { name: "Play!", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Mute sounds" }),
    ).toBeVisible();

    const context = await browser.newContext({ locale: "en-US" });
    try {
      const freshPage = await context.newPage();
      await freshPage.goto(ownServer);
      await addPlayer(freshPage, "Owl");
      await expect(
        freshPage.getByRole("button", { name: /Sleepy Snail/ }),
      ).toHaveAttribute("aria-pressed", "true");
      expect(
        await (await freshPage.request.get(`${ownServer}/api/profiles`)).json(),
      ).toEqual([
        expect.objectContaining({ avatar: "fox", level: 3, soundOn: false }),
        expect.objectContaining({ avatar: "cat", level: 1, soundOn: true }),
        expect.objectContaining({ avatar: "owl", level: 1, soundOn: true }),
      ]);
      await freshPage
        .getByRole("button", { name: "Play!", exact: true })
        .click();
      await expect(
        freshPage.getByRole("button", { name: "Mute sounds" }),
      ).toBeVisible();
    } finally {
      await context.close();
    }

    const secondContext = await browser.newContext({ locale: "en-US" });
    try {
      const secondPage = await secondContext.newPage();
      await secondPage.goto(ownServer);
      await secondPage.getByRole("button", { name: "Play as guest" }).click();
      await secondPage.getByRole("button", { name: /Curious Kitten/ }).click();
      await secondPage
        .getByRole("button", { name: "Play!", exact: true })
        .click();
      await secondPage.getByRole("button", { name: "Home" }).click();
      await addPlayer(secondPage, "Bear");
      await expect(
        secondPage.getByRole("button", { name: /Curious Kitten/ }),
      ).toHaveAttribute("aria-pressed", "true");
      expect(
        await (
          await secondPage.request.get(`${ownServer}/api/profiles`)
        ).json(),
      ).toEqual([
        expect.objectContaining({ avatar: "fox", level: 3, soundOn: false }),
        expect.objectContaining({ avatar: "cat", level: 1, soundOn: true }),
        expect.objectContaining({ avatar: "owl", level: 1, soundOn: true }),
        expect.objectContaining({ avatar: "bear", level: 2, soundOn: true }),
      ]);
    } finally {
      await secondContext.close();
    }
  },
);

isolatedTest(
  "kid screens have no text fields, parent settings or PIN",
  async ({ page }) => {
    const noText = async () => {
      await expect(
        page.locator("input, textarea, [contenteditable]"),
      ).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: /parent settings|gear/i }),
      ).toHaveCount(0);
      await expect(page.getByText(/\bPIN\b/i)).toHaveCount(0);
    };
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Who's playing?" }),
    ).toBeVisible();
    await noText();
    await page.getByRole("button", { name: "About pawnpal" }).click();
    await expect(
      page.getByRole("heading", { name: "About pawnpal" }),
    ).toBeVisible();
    await noText();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByRole("button", { name: "Add a player" }).click();
    await expect(
      page.getByRole("heading", { name: "Pick your animal" }),
    ).toBeVisible();
    await noText();
    await page.getByRole("button", { name: "Fox", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Let's play chess!" }),
    ).toBeVisible();
    await noText();
    await page.getByRole("button", { name: "Play!", exact: true }).click();
    await expect(page.locator(".pp-board")).toBeVisible();
    await noText();
    await page.getByRole("button", { name: "Give up", exact: true }).click();
    await page.getByRole("button", { name: "Yes, give up" }).click();
    await expect(
      page.getByRole("heading", { name: "Computer wins this game." }),
    ).toBeVisible();
    await noText();
    await expect(page.getByText("Game saved", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Home" }).click();
    const profiles = await (await page.request.get("/api/profiles")).json();
    await seedGame(page, profiles[0].id);
    await page.reload();
    await page.getByRole("button", { name: "Fox", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Continue your game?" }),
    ).toBeVisible();
    await noText();
    await page.getByRole("button", { name: "Game history" }).click();
    await expect(
      page.getByRole("heading", { name: "Fox's games" }),
    ).toBeVisible();
    await noText();
    await page.getByRole("button", { name: "Review game" }).click();
    await expect(
      page.getByRole("heading", { name: "Game review" }),
    ).toBeVisible();
    await noText();
  },
);

isolatedTest("create accepts only an animal", async ({ page }) => {
  expect(
    (
      await page.request.post("/api/profiles", {
        data: { name: "Al", avatar: "cat" },
      })
    ).status(),
  ).toBe(400);
  expect(
    (
      await page.request.post("/api/profiles", {
        headers: { "Content-Type": "text/plain" },
        data: "cat",
      })
    ).status(),
  ).toBe(400);
  expect(
    (
      await page.request.post("/api/profiles", { data: { avatar: "dragon" } })
    ).status(),
  ).toBe(400);
});

isolatedTest(
  "preferences accept only sound and voice",
  async ({ page, ownServer }) => {
    const profile = await freshProfile(ownServer, "fox");
    const path = `/api/profiles/${profile.id}`;
    const before = await (await page.request.get("/api/profiles")).json();
    const rejected = await page.request.patch(`${path}/preferences`, {
      data: { soundOn: false, level: 3 },
    });
    expect(rejected.status()).toBe(400);
    expect(await (await page.request.get("/api/profiles")).json()).toEqual(
      before,
    );

    const sound = await page.request.patch(`${path}/preferences`, {
      data: { soundOn: false },
    });
    expect(sound.status()).toBe(200);
    const updated = await sound.json();
    expect(updated).toMatchObject({ soundOn: false });
    expect(updated).not.toHaveProperty("name");
    expect(updated).not.toHaveProperty("age");

    const voice = await page.request.patch(`${path}/preferences`, {
      data: { voiceOn: false },
    });
    expect(voice.status()).toBe(200);
    expect(await voice.json()).toMatchObject({ voiceOn: false });
    expect(
      (
        await page.request.patch(`${path}/preferences`, {
          data: { soundOn: "no" },
        })
      ).status(),
    ).toBe(400);
    expect(
      (await page.request.patch(path, { data: { level: 3 } })).status(),
    ).toBe(404);
  },
);
