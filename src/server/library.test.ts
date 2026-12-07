import {
  copyFileSync,
  mkdtempSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Chess } from "chess.js";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "./app.ts";
import { openLibrary } from "./db/library.ts";

const homes: string[] = [];
const standardFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const afterE4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";

function temporaryHome() {
  const home = mkdtempSync(join(tmpdir(), "pawnpal-library-"));
  homes.push(home);
  return home;
}

function openApp(home: string) {
  const library = openLibrary({ home });
  const app = createApp({
    version: "test",
    staticDir: resolve("tests/fixtures/site"),
    dev: false,
    library,
  });
  return { app, library };
}

function json(method: string, value: unknown) {
  return {
    method,
    body: JSON.stringify(value),
    headers: { "Content-Type": "application/json" },
  };
}

const startingState = {
  phase: "kidToMove",
  kidColor: "w",
  fen: standardFen,
  startFen: standardFen,
  history: [],
  gameToken: 1,
  turnToken: 1,
  analyses: {},
  pendingGrades: {},
  hintTier: 0,
  offerTryAgain: true,
};

afterEach(() => {
  for (const home of homes.splice(0))
    rmSync(home, { force: true, recursive: true });
});

describe("profile game storage", () => {
  it("restores an active game and its analysis after reopening Pawnpal", async () => {
    const home = temporaryHome();
    const first = openApp(home);
    const retry = {
      moveUci: "d2d4",
      moveSan: "d4",
      grade: "mistake",
      usedShowMe: false,
      revealed: false,
    };
    const state = {
      ...startingState,
      phase: "opponentToMove",
      fen: afterE4,
      turnToken: 4,
      lastMove: { from: "e2", to: "e4" },
      history: [{ san: "e4", uci: "e2e4", from: "e2", to: "e4", color: "w" }],
      analyses: {
        1: {
          ply: 1,
          fenBefore: standardFen,
          moveUci: "e2e4",
          moveSan: "e4",
          linesBefore: [],
          linesAfter: [],
          winBefore: 50,
          winAfter: 54,
          drop: 0,
          grade: "best",
          isOnlyMove: false,
          facts: [],
          attempts: [retry],
        },
      },
    };
    let profileId: string;
    let gameId: string;
    try {
      const created = await first.app.request(
        "/api/profiles",
        json("POST", { avatar: "fox" }),
      );
      expect(created.status).toBe(201);
      const profile = await created.json();
      expect(profile).toEqual({
        id: expect.any(String),
        avatar: "fox",
        level: 1,
        voiceOn: true,
        soundOn: true,
        tryAgainOn: true,
        activeGameId: null,
      });
      expect(
        (
          await first.app.request(
            "/api/profiles",
            json("POST", { avatar: "fox" }),
          )
        ).status,
      ).toBe(409);
      expect(
        (
          await first.app.request(
            "/api/profiles",
            json("POST", { avatar: "bear", name: "Mina" }),
          )
        ).status,
      ).toBe(400);
      profileId = profile.id;
      const started = await first.app.request(
        "/api/games",
        json("POST", { profileId, state: startingState }),
      );
      expect(started.status).toBe(201);
      const game = await started.json();
      gameId = game.id;
      const saved = await first.app.request(
        `/api/games/${gameId}`,
        json("PUT", { revision: game.revision, state }),
      );
      expect(saved.status).toBe(200);
    } finally {
      first.library.close();
    }

    const reopened = openApp(home);
    try {
      const profiles = await reopened.app.request("/api/profiles");
      expect(await profiles.json()).toEqual([
        expect.objectContaining({
          id: profileId,
          activeGameId: gameId,
        }),
      ]);
      const loaded = await reopened.app.request(`/api/games/${gameId}`);
      expect(await loaded.json()).toMatchObject({
        id: gameId,
        revision: 1,
        status: "active",
        pgn: expect.stringContaining("1. e4"),
        state,
      });
    } finally {
      reopened.library.close();
    }
  });

  it("keeps a committed backup when an upgrade fails", () => {
    const root = temporaryHome();
    const home = join(root, "family");
    const migrations = temporaryHome();
    copyFileSync(
      "src/server/db/migrations/001-library.sql",
      join(migrations, "001-library.sql"),
    );
    writeFileSync(
      join(migrations, "002-test-failure.sql"),
      "CREATE TABLE failed_upgrade(id); Not valid SQL;",
    );

    const initialMigrations = temporaryHome();
    copyFileSync(
      "src/server/db/migrations/001-library.sql",
      join(initialMigrations, "001-library.sql"),
    );
    const library = openLibrary({ home, migrations: initialMigrations });
    const legacy = new DatabaseSync(join(home, "pawnpal.db"));
    legacy.exec(`INSERT INTO profiles (id, name, avatar, age, level, voice_on, sound_on, try_again_on, created_at, updated_at)
      VALUES ('one', 'Mina', 'fox', 8, 1, 1, 1, 1, '2020', '2020'),
             ('two', 'Max', 'fox', 9, 1, 1, 1, 1, '2021', '2021')`);
    legacy.close();
    try {
      expect(statSync(join(home, "pawnpal.db")).isFile()).toBe(true);
      if (process.platform !== "win32")
        expect(statSync(home).mode & 0o777).toBe(0o700);
      expect(() => openLibrary({ home, migrations })).toThrow(
        "Migration 002-test-failure.sql failed",
      );
      const backup = new DatabaseSync(join(home, "pawnpal.db.bak-1"), {
        readOnly: true,
      });
      try {
        expect(backup.prepare("SELECT name FROM profiles").get()).toMatchObject(
          { name: "Mina" },
        );
        expect(
          backup.prepare("SELECT version FROM schema_migrations").all(),
        ).toEqual([{ version: 1 }]);
      } finally {
        backup.close();
      }
      const failed = new DatabaseSync(join(home, "pawnpal.db"), {
        readOnly: true,
      });
      try {
        expect(
          failed.prepare("SELECT version FROM schema_migrations").all(),
        ).toEqual([{ version: 1 }]);
        expect(
          failed
            .prepare(
              "SELECT name FROM sqlite_schema WHERE name = 'failed_upgrade'",
            )
            .get(),
        ).toBeUndefined();
      } finally {
        failed.close();
      }
      const reopened = openLibrary({ home });
      try {
        expect(reopened.listProfiles().map((profile) => profile.id)).toEqual([
          "one",
          "two",
        ]);
      } finally {
        reopened.close();
      }
      const current = new DatabaseSync(join(home, "pawnpal.db"), {
        readOnly: true,
      });
      try {
        expect(
          current
            .prepare(
              "SELECT name FROM sqlite_schema WHERE name = 'failed_upgrade'",
            )
            .get(),
        ).toBeUndefined();
        expect(
          current.prepare("SELECT version FROM schema_migrations").all(),
        ).toEqual([{ version: 1 }, { version: 2 }]);
        const columns = current
          .prepare("PRAGMA table_info(profiles)")
          .all()
          .map(({ name }) => name);
        expect(columns).not.toContain("name");
        expect(columns).not.toContain("age");
        expect(statSync(join(home, "pawnpal.db.bak-1")).isFile()).toBe(true);
      } finally {
        current.close();
      }
    } finally {
      library.close();
    }
  });

  it("makes a retried save idempotent and rejects another writer's stale revision", async () => {
    const { app, library } = openApp(temporaryHome());
    try {
      const profile = library.createProfile({ avatar: "fox" });
      const started = await app.request(
        "/api/games",
        json("POST", { profileId: profile.id, state: startingState }),
      );
      const game = await started.json();
      const state = { ...startingState, hintTier: 1 };
      const url = `/api/games/${game.id}`;
      const payload = json("PUT", { revision: 0, state });
      expect((await app.request(url, payload)).status).toBe(200);
      expect(await (await app.request(url, payload)).json()).toMatchObject({
        revision: 1,
        state,
      });
      expect(
        (
          await app.request(
            url,
            json("PUT", { revision: 0, state: startingState }),
          )
        ).status,
      ).toBe(409);
      const malformed = { ...startingState, fen: afterE4 };
      expect(
        (await app.request(url, json("PUT", { revision: 1, state: malformed })))
          .status,
      ).toBe(400);
      expect(await (await app.request(url)).json()).toMatchObject({
        revision: 1,
        state,
      });
    } finally {
      library.close();
    }
  });

  it("fixes a game's chosen level even after the profile's level changes", async () => {
    const { app, library } = openApp(temporaryHome());
    try {
      const profile = library.createProfile({
        avatar: "fox",
        level: 2,
      });
      const response = await app.request(
        "/api/games",
        json("POST", {
          profileId: profile.id,
          state: { ...startingState, level: 7 },
        }),
      );
      expect(response.status).toBe(201);
      const game = await response.json();
      expect(game).toMatchObject({ level: 7, state: { level: 7 } });
      expect(library.listProfiles()[0]?.level).toBe(7);
      const finished = await app.request(
        `/api/games/${game.id}/finish`,
        json("POST", {
          revision: 0,
          state: {
            ...startingState,
            level: 7,
            phase: "over",
            result: { winner: "opponent", reason: "resign" },
          },
        }),
      );
      expect(finished.status).toBe(200);
      const next = await app.request(
        "/api/games",
        json("POST", {
          profileId: profile.id,
          state: { ...startingState, level: 4 },
        }),
      );
      expect(next.status).toBe(201);
      expect(library.getGame(game.id).state.level).toBe(7);
      const changed = await app.request(
        `/api/games/${game.id}`,
        json("PUT", {
          revision: 1,
          state: { ...startingState, level: 4 },
        }),
      );
      expect(changed.status).toBe(400);
      expect(library.getGame(game.id).revision).toBe(1);
    } finally {
      library.close();
    }
  });

  it("exports finished games with the animal name and hides deleted profiles", async () => {
    const { app, library } = openApp(temporaryHome());
    try {
      const profile = library.createProfile({
        avatar: "fox",
      });
      const game = await finish(app, profile.id, "loss");
      const exported = await app.request(`/api/profiles/${profile.id}/export`);
      const board = new Chess();
      expect(exported.headers.get("Content-Disposition")).toContain(
        "pawnpal-games.pgn",
      );
      board.loadPgn(await exported.text());
      expect(board.getHeaders()).toMatchObject({
        Event: "pawnpal",
        Result: "0-1",
        PawnpalLevel: "1",
      });
      expect(board.getHeaders().White).toBe("Fox");
      expect(
        await (await app.request(`/api/profiles/${profile.id}/stats`)).json(),
      ).toEqual({
        levels: [{ level: 1, games: 1, wins: 0, losses: 1, draws: 0 }],
        recentBlunders: [{ gameId: game.id, blunders: 0 }],
      });
      expect(
        (
          await app.request(`/api/profiles/${profile.id}`, {
            method: "DELETE",
          })
        ).status,
      ).toBe(404);
      library.deleteProfile(profile.id);
      expect(await (await app.request("/api/profiles")).json()).toEqual([]);
      expect((await app.request(`/api/games/${game.id}`)).status).toBe(404);
    } finally {
      library.close();
    }
  });

  it.each([
    { outcome: "win", length: 3, direction: "up", target: 4 },
    { outcome: "loss", length: 4, direction: "down", target: 2 },
  ] as const)(
    "suggests $direction after $length decisive results and waits for an explicit choice",
    async ({ outcome, length, direction, target }) => {
      const { app, library } = openApp(temporaryHome());
      try {
        const profile = library.createProfile({
          avatar: "fox",
          level: 3,
        });
        const path = `/api/profiles/${profile.id}/suggestion`;
        await finish(app, profile.id, outcome);
        await finish(app, profile.id, "draw");
        for (let index = 1; index < length - 1; index++)
          await finish(app, profile.id, outcome);
        expect(await (await app.request(path)).json()).toBeNull();
        await finish(app, profile.id, outcome);
        const suggestion = await (await app.request(path)).json();
        expect(suggestion).toMatchObject({ direction, level: target });
        expect(library.listProfiles()[0]?.level).toBe(3);
        await finish(app, profile.id, outcome);

        const declined = await app.request(
          path,
          json("POST", { id: suggestion.id, response: "declined" }),
        );
        expect(await declined.json()).toMatchObject({ level: 3 });
        for (let index = 0; index < length - 1; index++)
          await finish(app, profile.id, outcome);
        expect(await (await app.request(path)).json()).toBeNull();
        await finish(app, profile.id, outcome);
        const replacement = await (await app.request(path)).json();
        const accepted = await app.request(
          path,
          json("POST", { id: replacement.id, response: "accepted" }),
        );
        expect(await accepted.json()).toMatchObject({ level: target });
        expect(await (await app.request(path)).json()).toBeNull();
      } finally {
        library.close();
      }
    },
  );
});

async function finish(
  app: ReturnType<typeof createApp>,
  profileId: string,
  outcome: "win" | "loss" | "draw",
) {
  const started = await app.request(
    "/api/games",
    json("POST", { profileId, state: startingState }),
  );
  expect(started.status).toBe(201);
  const game = await started.json();
  const winner =
    outcome === "win" ? "kid" : outcome === "loss" ? "opponent" : "draw";
  const finished = await app.request(
    `/api/games/${game.id}/finish`,
    json("POST", {
      revision: game.revision,
      state: {
        ...startingState,
        phase: "over",
        result: { winner, reason: outcome === "draw" ? "stalemate" : "resign" },
      },
    }),
  );
  expect(finished.status).toBe(200);
  return finished.json();
}
