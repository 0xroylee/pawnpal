import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { freshProfile, startServer, stopServer } from "./helpers.js";

const isolatedTest = test.extend<{ ownServer: string }>({
  ownServer: async ({ browserName }, use) => {
    void browserName;
    const home = mkdtempSync(join(tmpdir(), "pawnpal-picker-"));
    let server: Awaited<ReturnType<typeof startServer>> | undefined;
    try {
      server = await startServer(home);
      await use(server.url);
    } finally {
      if (server) await stopServer(server.child, "SIGTERM");
      rmSync(home, { recursive: true, force: true });
    }
  },
  baseURL: async ({ ownServer }, use) => {
    await use(ownServer);
  },
});

isolatedTest(
  "shows players, the guest and Add a player as big tiles",
  async ({ page, ownServer }) => {
    const viewport = { width: 1280, height: 800 };
    await page.setViewportSize(viewport);
    await freshProfile(ownServer, "bear");
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Who's playing?" }),
    ).toBeVisible();

    const tiles = page.locator(".pp-picker__tiles");
    for (const name of ["Bear", "Add a player", "Play as guest"]) {
      const tile = tiles.getByRole("button", { name, exact: true });
      await expect(tile).toBeVisible();
      const box = (await tile.boundingBox())!;
      expect(box.width, "tile width").toBeGreaterThanOrEqual(160);
      expect(box.height, "tile height").toBeGreaterThanOrEqual(160);
    }

    const gear = page.getByRole("button", {
      name: "Parent settings",
      exact: true,
    });
    await expect(
      tiles.getByRole("button", { name: "Parent settings" }),
    ).toHaveCount(0);
    await expect(gear).toBeVisible();
    const corner = (await gear.boundingBox())!;
    expect(corner.y, "distance from the top").toBeLessThan(48);
    expect(
      viewport.width - (corner.x + corner.width),
      "distance from the right edge",
    ).toBeLessThan(48);
    expect(corner.width, "gear width").toBeLessThan(80);
    await gear.click();
    await expect(
      page.getByRole("heading", { name: "Choose a parent PIN" }),
    ).toBeVisible();
  },
);

isolatedTest(
  "Add a player opens the animal grid with 72px tiles and hides taken animals",
  async ({ page }) => {
    await page.goto("/");
    await expect(
      page.getByRole("button", { name: "Play as guest" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Add a player" }).click();
    await expect(
      page.getByRole("heading", { name: "Pick your animal" }),
    ).toBeVisible();
    const grid = page.locator(".pp-picker__tiles");
    const names = [
      "Bear",
      "Fox",
      "Owl",
      "Cat",
      "Frog",
      "Rabbit",
      "Panda",
      "Penguin",
      "Tiger",
      "Koala",
      "Dog",
      "Mouse",
    ];
    await expect(grid.getByRole("button")).toHaveCount(names.length);
    for (const name of names) {
      const tile = grid.getByRole("button", { name, exact: true });
      await expect(tile).toBeAttached();
      const box = (await tile.boundingBox())!;
      expect(box.height, `${name} tile height`).toBeGreaterThanOrEqual(72);
    }
    await grid.getByRole("button", { name: "Fox", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Let's play chess!" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Fox", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Add a player" }).click();
    await expect(grid.getByRole("button")).toHaveCount(names.length - 1);
    await expect(
      grid.getByRole("button", { name: "Fox", exact: true }),
    ).toHaveCount(0);
  },
);
