import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "@playwright/test";
import { migrate } from "../../src/server/db/migrate.js";
import { lanAddresses } from "../../src/server/network.js";
import { gameRecord } from "../../src/shared/game/record.js";
import { gameReducer, initialGame } from "../../src/web/game/reducer.js";
import { startServer, stopServer } from "./helpers.js";

async function schemaOne(home: string, migrations: string) {
  await copyFile(
    "src/server/db/migrations/001-library.sql",
    join(migrations, "001-library.sql"),
  );
  const path = join(home, "pawnpal.db");
  const db = new DatabaseSync(path);
  try {
    migrate(db, path, migrations);
    expect(db.prepare("SELECT version FROM schema_migrations").all()).toEqual([
      { version: 1 },
    ]);
    const insert = db.prepare(`INSERT INTO profiles
      (id, name, avatar, age, level, voice_on, sound_on, try_again_on, created_at, updated_at)
      VALUES (?, ?, 'fox', ?, 1, 1, 1, 1, ?, ?)`);
    insert.run(
      "fox-1",
      "Alice",
      7,
      "2020-01-01T00:00:00.000Z",
      "2020-01-01T00:00:00.000Z",
    );
    insert.run(
      "fox-2",
      "Ben",
      9,
      "2021-01-01T00:00:00.000Z",
      "2021-01-01T00:00:00.000Z",
    );
    db.exec(
      "UPDATE profiles SET sound_on = 0 WHERE id = 'fox-1'; UPDATE profiles SET voice_on = 0 WHERE id = 'fox-2';",
    );
    const started = gameReducer(initialGame(), {
      type: "NEW_GAME",
      kidColor: "w",
    });
    const finished = gameReducer(started, { type: "RESIGN" });
    db.prepare(
      `INSERT INTO games (id, profile_id, level, kid_color, status, result, termination, pgn, analysis_json, started_at, ended_at, stars)
      VALUES ('game-1', 'fox-1', 1, 'w', 'finished', 'loss', 'resign', ?, ?, ?, ?, 1)`,
    ).run(
      gameRecord(finished).pgn,
      JSON.stringify(finished),
      "2020-01-02T00:00:00.000Z",
      "2020-01-02T00:01:00.000Z",
    );
    db.prepare(
      "INSERT INTO badges (profile_id, badge_id, earned_at, game_id) VALUES ('fox-1', 'first-game', ?, 'game-1')",
    ).run("2020-01-02T00:01:00.000Z");
    db.exec(
      "INSERT INTO level_suggestions (id, profile_id, direction, created_at, game_id) VALUES (42, 'fox-1', 'up', '2020-01-02T00:01:00.000Z', 'game-1')",
    );
    const setting = db.prepare(
      "INSERT INTO settings (key, value) VALUES (?, ?)",
    );
    setting.run("parent-pin", "test-pin-hash-123");
    setting.run("onboarding-done", "true");
    setting.run("lan-enabled", "true");
    setting.run("llm", JSON.stringify({ enabled: true, model: "local-model" }));
  } finally {
    db.close();
  }
}

const household = test.extend<{ ownServer: string; home: string }>({
  home: async ({ browserName }, use) => {
    void browserName;
    const root = await mkdtemp(join(tmpdir(), "pawnpal-migration-"));
    const migrations = await mkdtemp(join(tmpdir(), "pawnpal-migrations-"));
    try {
      await schemaOne(root, migrations);
      await use(root);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(migrations, { recursive: true, force: true });
    }
  },
  ownServer: async ({ home }, use) => {
    const server = await startServer(home);
    try {
      await use(server.url);
    } finally {
      await stopServer(server.child, "SIGTERM");
    }
  },
  baseURL: async ({ ownServer }, use) => {
    await use(ownServer);
  },
});

household(
  "upgrades a schema 1 household",
  async ({ page, home, ownServer }) => {
    const backup = new DatabaseSync(join(home, "pawnpal.db.bak-1"), {
      readOnly: true,
    });
    try {
      expect(
        backup
          .prepare(
            "SELECT id, name, age FROM profiles ORDER BY created_at, rowid",
          )
          .all(),
      ).toEqual([
        { id: "fox-1", name: "Alice", age: 7 },
        { id: "fox-2", name: "Ben", age: 9 },
      ]);
      expect(
        backup
          .prepare("SELECT value FROM settings WHERE key = 'parent-pin'")
          .get(),
      ).toEqual({ value: "test-pin-hash-123" });
    } finally {
      backup.close();
    }
    const live = new DatabaseSync(join(home, "pawnpal.db"), { readOnly: true });
    try {
      const columns = live
        .prepare("PRAGMA table_info(profiles)")
        .all()
        .map(({ name }) => name);
      expect(columns).not.toContain("name");
      expect(columns).not.toContain("age");
      expect(
        live
          .prepare(
            "SELECT key FROM settings WHERE key IN ('parent-pin', 'onboarding-done', 'lan-enabled')",
          )
          .all(),
      ).toEqual([]);
      expect(
        live
          .prepare(
            "SELECT id, profile_id, direction, response, game_id FROM level_suggestions",
          )
          .all(),
      ).toEqual([
        {
          id: 42,
          profile_id: "fox-1",
          direction: "up",
          response: null,
          game_id: "game-1",
        },
      ]);
    } finally {
      live.close();
    }
    const profiles = await (await page.request.get("/api/profiles")).json();
    expect(profiles).toHaveLength(2);
    expect(profiles).toEqual([
      expect.objectContaining({ id: "fox-1", soundOn: false, voiceOn: true }),
      expect.objectContaining({ id: "fox-2", soundOn: true, voiceOn: false }),
    ]);
    expect(
      profiles.map(({ id, avatar }: { id: string; avatar: string }) => ({
        id,
        avatar,
      })),
    ).toEqual([
      { id: "fox-1", avatar: "fox" },
      { id: "fox-2", avatar: "fox" },
    ]);
    for (const profile of profiles) {
      expect(profile).not.toHaveProperty("name");
      expect(profile).not.toHaveProperty("age");
    }
    expect(
      await (await page.request.get("/api/profiles/fox-1/games")).json(),
    ).toMatchObject({ games: [{ id: "game-1", status: "finished" }] });
    expect(
      await (await page.request.get("/api/profiles/fox-1/badges")).json(),
    ).toEqual([{ id: "first-game", earnedAt: "2020-01-02T00:01:00.000Z" }]);
    expect(
      await (await page.request.get("/api/coach/status")).json(),
    ).toMatchObject({ enabled: true });
    await page.goto("/");
    await expect(
      page
        .locator(".pp-picker__tiles button")
        .filter({ hasText: /^Fox(?: 2)?$/ }),
    ).toHaveText(["Fox", "Fox 2"]);
    for (const [label, id] of [
      ["Fox", "fox-1"],
      ["Fox 2", "fox-2"],
    ] as const) {
      await page.getByRole("button", { name: label, exact: true }).click();
      await expect(
        page.getByRole("heading", { name: "Let's play chess!" }),
      ).toBeVisible();
      const games = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === `/api/profiles/${id}/games`,
      );
      await page.getByRole("button", { name: "Game history" }).click();
      expect((await games).ok()).toBe(true);
      await expect(
        page.getByRole("heading", { name: `${label}'s games` }),
      ).toBeVisible();
      if (id === "fox-1")
        await expect(
          page.getByRole("button", { name: "Review game" }),
        ).toBeVisible();
      else await expect(page.getByText("No games yet")).toBeVisible();
      await page.getByRole("button", { name: "Back", exact: true }).click();
      await page.getByRole("button", { name: "Back", exact: true }).click();
    }
    expect(new URL(ownServer).hostname).toBe("127.0.0.1");
    const address = lanAddresses()[0];
    if (address) {
      const outcome = await new Promise<string>((resolve) => {
        const socket = createConnection({
          host: address,
          port: Number(new URL(ownServer).port),
        });
        socket.setTimeout(3000);
        socket.once("connect", () => {
          socket.destroy();
          resolve("connected");
        });
        socket.once("error", (error: NodeJS.ErrnoException) =>
          resolve(error.code ?? "error"),
        );
        socket.once("timeout", () => {
          socket.destroy();
          resolve("timeout");
        });
      });
      expect(outcome).toBe("ECONNREFUSED");
    } else
      test.info().annotations.push({
        type: "skip",
        description:
          "No private IPv4 address is available for the LAN binding check",
      });
  },
);

household("removed profile routes return 404", async ({ page }) => {
  expect(
    (
      await page.request.patch("/api/profiles/fox-1", {
        data: { avatar: "owl" },
      })
    ).status(),
  ).toBe(404);
  expect((await page.request.delete("/api/profiles/fox-1")).status()).toBe(404);
});

household("removed parent routes return 404", async ({ page }) => {
  expect((await page.request.get("/api/health")).ok()).toBe(true);
  for (const [method, path] of [
    ["GET", "/api/parent/status"],
    ["POST", "/api/parent/pin"],
    ["POST", "/api/parent/unlock"],
    ["GET", "/api/parent/settings/data"],
    ["POST", "/api/parent/settings/finish-setup"],
    ["POST", "/api/parent/settings/reset"],
    ["GET", "/api/parent/settings/coach"],
    ["PUT", "/api/parent/settings/coach"],
    ["POST", "/api/parent/settings/coach/models"],
    ["POST", "/api/parent/settings/coach/test"],
    ["GET", "/api/parent/settings/network"],
    ["PUT", "/api/parent/settings/network"],
  ] as const) {
    expect(
      (await page.request.fetch(path, { method })).status(),
      `${method} ${path}`,
    ).toBe(404);
  }
});
