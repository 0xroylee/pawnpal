import { execFile } from "node:child_process";
import { once } from "node:events";
import { access, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { serve } from "@hono/node-server";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { mockOpenAi } from "../../src/server/llm/mockOpenAi.js";
import { lanAddresses } from "../../src/server/network.js";
import { gradeMove } from "../../src/web/coach/grade.js";
import {
  buildContext,
  runDetectors,
} from "../../src/web/coach/detectors/index.js";
import { gameReducer, initialGame } from "../../src/web/game/reducer.js";
import {
  openMissedFork,
  seedGame,
  startServer,
  stopServer,
} from "./helpers.js";
import { loadDetectorFixture } from "./replay.js";

const key = "pawnpal-test-key-7f3a";
const builtIn =
  "Coach brain: built-in wording. Run `npx pawnpal coach` to list models, then `npx pawnpal coach --model <name>` to connect one.";
const fixture = loadDetectorFixture("missed-fork-1");
const started = gameReducer(initialGame(), {
  type: "NEW_GAME",
  kidColor: fixture.kidColor,
  fen: fixture.fen,
});
const moved = gameReducer(started, {
  type: "KID_MOVE",
  from: fixture.move.slice(0, 2),
  to: fixture.move.slice(2, 4),
});
const analysis = gradeMove({
  ply: 1,
  fenBefore: fixture.fen,
  kidColor: fixture.kidColor,
  move: { uci: fixture.move, san: moved.history[0]!.san },
  linesBefore: fixture.recorded!.white.linesBefore,
  linesAfter: fixture.recorded!.white.linesAfter,
});
const rephraseBody = {
  fact: runDetectors(
    buildContext({ analysis, kidColor: fixture.kidColor }),
  )[0]!,
  mode: "explain",
  templateText: "Your knight needs a safer spot.",
  kidColor: "w",
  language: "en",
};

function command(home: string, args: string[], keyValue?: string) {
  const env: NodeJS.ProcessEnv = { ...process.env, PAWNPAL_HOME: home };
  delete env.PAWNPAL_COACH_KEY;
  if (keyValue !== undefined) env.PAWNPAL_COACH_KEY = keyValue;
  return new Promise<{ code: number; stdout: string; stderr: string }>(
    (resolveResult, reject) => {
      execFile(
        process.execPath,
        ["bin/pawnpal.js", ...args],
        { env },
        (error, stdout, stderr) => {
          if (error && typeof error.code !== "number") return reject(error);
          resolveResult({
            code: error ? (error.code as number) : 0,
            stdout,
            stderr,
          });
        },
      );
    },
  );
}

async function seedPlayer(page: Page, name: string, avatar: string) {
  const pin = await page.request.post("/api/parent/pin", {
    data: { pin: "0427", confirm: "0427" },
  });
  expect([200, 401]).toContain(pin.status());
  if (pin.status() === 401)
    expect(
      (
        await page.request.post("/api/parent/unlock", { data: { pin: "0427" } })
      ).ok(),
    ).toBe(true);
  const response = await page.request.post("/api/profiles", {
    data: { name, avatar },
  });
  expect(response.status()).toBe(201);
  return (await response.json()) as { id: string; avatar: string };
}

async function finishedGame(page: Page, profileId: string) {
  const game = await seedGame(page, profileId);
  const result = await page.request.post(`/api/games/${game.id}/finish`, {
    data: {
      revision: game.revision,
      state: gameReducer(game.state, { type: "RESIGN" }),
    },
  });
  expect(result.ok()).toBe(true);
}

function database(home: string) {
  return new DatabaseSync(join(home, "pawnpal.db"));
}

function snapshot(home: string) {
  const db = new DatabaseSync(join(home, "pawnpal.db"), { readOnly: true });
  try {
    const tables = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
      )
      .all();
    return tables.map(({ name }) => {
      const table = String(name);
      return {
        table,
        rows: db
          .prepare(
            `SELECT * FROM "${table.replaceAll('"', '""')}" ORDER BY rowid`,
          )
          .all(),
      };
    });
  } finally {
    db.close();
  }
}

async function openMock(replies: Parameters<typeof mockOpenAi>[0] = {}) {
  const mock = mockOpenAi(replies);
  const server = serve({
    fetch: mock.app.fetch,
    hostname: "127.0.0.1",
    port: 0,
  });
  if (!server.listening) await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Mock did not bind");
  return {
    ...mock,
    url: `http://127.0.0.1:${address.port}/v1`,
    close: () =>
      new Promise<void>((done, fail) =>
        server.close((error) => (error ? fail(error) : done())),
      ),
  };
}

test.describe("terminal commands", () => {
  let home: string;
  let server: Awaited<ReturnType<typeof startServer>>;
  let context: BrowserContext;
  let page: Page;
  test.beforeEach(async ({ browser }) => {
    home = await mkdtemp(join(tmpdir(), "pawnpal-cli-e2e-"));
    server = await startServer(home);
    context = await browser.newContext({ baseURL: server.url });
    page = await context.newPage();
    await page.goto(server.url);
  });
  test.afterEach(async () => {
    await context.close();
    await stopServer(server.child, "SIGTERM");
    await rm(home, { recursive: true, force: true });
  });

  test("the CLI prints no SQLite warning", async () => {
    const fresh = join(home, "fresh-household");
    for (const [args, code] of [
      [["--help"], 0],
      [["coach"], 0],
      [["reset"], 0],
      [["remove", "fox"], 1],
      [["coach", "--url", "not-a-url", "--model", "x"], 1],
    ] as const) {
      const result = await command(fresh, [...args]);
      expect(result.code).toBe(code);
      const output = result.stdout + result.stderr;
      expect(output).not.toContain("ExperimentalWarning");
      expect(output).not.toContain("SQLite is an experimental feature");
    }
    await expect.poll(() => server.output()).toContain("Press Ctrl+C to stop");
    await stopServer(server.child, "SIGTERM");
    expect(server.output()).not.toContain("ExperimentalWarning");
    expect(server.output()).not.toContain("SQLite is an experimental feature");
  });

  test("previews never create the data folder", async () => {
    const absent = join(home, "absent-household");
    const reset = await command(absent, ["reset"]);
    expect(reset.code).toBe(0);
    expect(reset.stdout).toContain("0 players, 0 games and 0 settings");
    for (const args of [
      ["remove", "fox"],
      ["remove", "--id", "nope"],
    ]) {
      const result = await command(absent, args);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("Player not found.");
    }
    expect((await command(absent, ["remove", "dragon"])).code).toBe(1);
    expect(
      (await command(absent, ["remove", "--id", "nope", "--yes"])).code,
    ).toBe(1);
    const coach = await command(absent, ["coach"]);
    expect(coach.code).toBe(0);
    expect(coach.stdout).toContain("Enabled: false");
    expect(coach.stdout).toContain("Server URL: http://127.0.0.1:11434/v1");
    expect(coach.stdout).toContain("Model: none");
    expect(coach.stdout).toContain("API key stored: no");
    await expect(access(absent)).rejects.toMatchObject({ code: "ENOENT" });
  });

  test("prints the data folder and the coach line", async () => {
    await expect.poll(() => server.output()).toContain("Press Ctrl+C to stop");
    const output = server.output();
    const lines = [
      `pawnpal is running at ${server.url}`,
      `Your games and settings: ${resolve(home)}`,
      builtIn,
      "Press Ctrl+C to stop",
    ];
    let previous = -1;
    for (const line of lines) {
      const position = output.indexOf(line);
      expect(position).toBeGreaterThan(previous);
      previous = position;
    }
  });

  test("remove without --yes changes nothing", async () => {
    const fox = await seedPlayer(page, "Fox kid", "fox");
    const owl = await seedPlayer(page, "Owl kid", "owl");
    await finishedGame(page, fox.id);
    await finishedGame(page, owl.id);
    const result = await command(home, ["remove", "fox"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("1 game");
    expect(result.stdout).toContain("npx pawnpal remove fox --yes");
    const db = database(home);
    try {
      expect(db.prepare("SELECT count(*) AS n FROM profiles").get()?.n).toBe(2);
      expect(db.prepare("SELECT count(*) AS n FROM games").get()?.n).toBe(2);
      expect(db.prepare("SELECT count(*) AS n FROM badges").get()?.n).toBe(2);
    } finally {
      db.close();
    }
  });

  test("previews leave an existing household unchanged", async () => {
    const fox = await seedPlayer(page, "Fox kid", "fox");
    await finishedGame(page, fox.id);
    await stopServer(server.child, "SIGTERM");
    const db = database(home);
    try {
      db.prepare("UPDATE games SET stars = NULL WHERE profile_id = ?").run(
        fox.id,
      );
      db.prepare("DELETE FROM badges WHERE profile_id = ?").run(fox.id);
      expect(
        db
          .prepare(
            "SELECT status, stars, ended_at FROM games WHERE profile_id = ?",
          )
          .get(fox.id),
      ).toMatchObject({
        status: "finished",
        stars: null,
        ended_at: expect.any(String),
      });
    } finally {
      db.close();
    }
    const files = await readdir(home);
    const before = snapshot(home);
    for (const args of [
      ["reset"],
      ["remove", "fox"],
      ["remove", "--id", fox.id],
      ["coach"],
    ])
      expect((await command(home, args)).code).toBe(0);
    for (const args of [
      ["remove", "owl", "--yes"],
      ["remove", "--id", "missing", "--yes"],
    ])
      expect((await command(home, args)).code).toBe(1);
    expect(snapshot(home)).toEqual(before);
    await expect(access(join(home, "pawnpal.db"))).resolves.toBeUndefined();
    const allowed = new Set([...files, "pawnpal.db-wal", "pawnpal.db-shm"]);
    expect((await readdir(home)).filter((file) => !allowed.has(file))).toEqual(
      [],
    );
  });

  test("remove fox --yes removes Fox and keeps Owl", async () => {
    const fox = await seedPlayer(page, "Fox kid", "fox");
    const owl = await seedPlayer(page, "Owl kid", "owl");
    await finishedGame(page, fox.id);
    await finishedGame(page, owl.id);
    const seeded = database(home);
    let owlSuggestion: unknown;
    try {
      const insert = seeded.prepare(
        `INSERT INTO level_suggestions (profile_id, direction, created_at, game_id)
         SELECT profile_id, 'up', '2020-01-01T00:00:00.000Z', id FROM games WHERE profile_id = ?`,
      );
      insert.run(fox.id);
      insert.run(owl.id);
      for (const player of [fox, owl])
        expect(
          seeded
            .prepare(
              "SELECT count(*) AS n FROM level_suggestions WHERE profile_id = ?",
            )
            .get(player.id)?.n,
        ).toBe(1);
      owlSuggestion = seeded
        .prepare("SELECT * FROM level_suggestions WHERE profile_id = ?")
        .get(owl.id);
    } finally {
      seeded.close();
    }
    expect((await command(home, ["remove", "fox", "--yes"])).code).toBe(0);
    const db = database(home);
    try {
      for (const table of ["games", "badges", "level_suggestions"]) {
        expect(
          db
            .prepare(`SELECT count(*) AS n FROM ${table} WHERE profile_id = ?`)
            .get(fox.id)?.n,
        ).toBe(0);
      }
      expect(db.prepare("SELECT id FROM profiles ORDER BY id").all()).toEqual([
        { id: owl.id },
      ]);
      expect(
        db
          .prepare("SELECT count(*) AS n FROM games WHERE profile_id = ?")
          .get(owl.id)?.n,
      ).toBe(1);
      expect(
        db
          .prepare("SELECT count(*) AS n FROM badges WHERE profile_id = ?")
          .get(owl.id)?.n,
      ).toBe(1);
      expect(
        db
          .prepare("SELECT * FROM level_suggestions WHERE profile_id = ?")
          .get(owl.id),
      ).toEqual(owlSuggestion);
    } finally {
      db.close();
    }
  });

  test("remove --id picks one of two same-animal players", async () => {
    const fox = await seedPlayer(page, "Fox kid", "fox");
    const db = database(home);
    try {
      db.prepare("UPDATE profiles SET created_at = ? WHERE id = ?").run(
        "2020-01-01T00:00:00.000Z",
        fox.id,
      );
      db.prepare(
        `INSERT INTO profiles (id, name, avatar, age, level, voice_on, sound_on, try_again_on, created_at, updated_at)
        SELECT ?, name, avatar, age, level, voice_on, sound_on, try_again_on, ?, updated_at FROM profiles WHERE id = ?`,
      ).run("second-fox", "2021-01-01T00:00:00.000Z", fox.id);
    } finally {
      db.close();
    }
    const list = await command(home, ["remove", "fox"]);
    expect(list.code).toBe(0);
    expect(list.stdout).toContain(fox.id);
    expect(list.stdout).toContain("second-fox");
    expect(list.stdout).toContain("2020-01-01");
    expect(list.stdout).toContain("2021-01-01");
    expect(list.stdout).toContain("npx pawnpal remove --id <id> --yes");
    expect(
      (await command(home, ["remove", "--id", fox.id, "--yes"])).code,
    ).toBe(0);
    expect(
      (await (await page.request.get("/api/profiles")).json()).map(
        (p: { id: string }) => p.id,
      ),
    ).toEqual(["second-fox"]);
  });

  test("remove refuses unknown animals and ids", async () => {
    for (const args of [
      ["remove", "dragon"],
      ["remove", "--id", "nope", "--yes"],
      ["remove", "fox"],
    ])
      expect((await command(home, args)).code).toBe(1);
  });

  test("reset without --yes only counts; with --yes erases", async () => {
    const fox = await seedPlayer(page, "Fox kid", "fox");
    await finishedGame(page, fox.id);
    const db = database(home);
    try {
      db.prepare("INSERT INTO settings (key, value) VALUES ('llm', ?)").run(
        JSON.stringify({ enabled: true, model: "m1" }),
      );
    } finally {
      db.close();
    }
    const preview = await command(home, ["reset"]);
    expect(preview.code).toBe(0);
    expect(preview.stdout).toContain("1 players, 1 games");
    expect(preview.stdout).toContain("npx pawnpal reset --yes");
    expect(await (await page.request.get("/api/profiles")).json()).toHaveLength(
      1,
    );
    expect((await command(home, ["reset", "--yes"])).code).toBe(0);
    expect(await (await page.request.get("/api/profiles")).json()).toEqual([]);
    const after = database(home);
    try {
      expect(
        after.prepare("SELECT value FROM settings WHERE key = 'llm'").get(),
      ).toBeUndefined();
    } finally {
      after.close();
    }
    expect(
      await (await page.request.get("/api/coach/status")).json(),
    ).toMatchObject({ enabled: false });
  });

  test("connects with a key from the environment", async () => {
    const mock = await openMock({
      replies: [{ text: "Move your knight somewhere safe." }, { status: 500 }],
    });
    try {
      const connected = await command(
        home,
        ["coach", "--url", mock.url, "--model", "m1"],
        key,
      );
      expect(connected.code).toBe(0);
      expect(connected.stdout).toMatch(/Model reply · \d+\.\d seconds:/);
      expect(
        mock.requests
          .find((request) => request.method === "POST")
          ?.headers.get("authorization"),
      ).toBe(`Bearer ${key}`);
      expect(
        await (await page.request.get("/api/coach/status")).json(),
      ).toMatchObject({ enabled: true });
      const fallback = await command(home, [
        "coach",
        "--url",
        mock.url,
        "--model",
        "m1",
      ]);
      expect(fallback.code).toBe(0);
      expect(fallback.stdout).toContain("built-in wording");
    } finally {
      await mock.close();
    }
  });

  test("prints settings without the key", async () => {
    const mock = await openMock();
    try {
      expect(
        (
          await command(
            home,
            ["coach", "--url", mock.url, "--model", "m1"],
            key,
          )
        ).code,
      ).toBe(0);
      const result = await command(home, ["coach"]);
      expect(result.code).toBe(0);
      expect(result.stdout).toContain(mock.url);
      expect(result.stdout).toContain("m1");
      expect(result.stdout).not.toContain(key);
      expect(result.stderr).not.toContain(key);
    } finally {
      await mock.close();
    }
  });

  test("keeps the key only at the same URL", async () => {
    const first = await openMock();
    const second = await openMock();
    try {
      expect(
        (
          await command(
            home,
            ["coach", "--url", first.url, "--model", "m1"],
            key,
          )
        ).code,
      ).toBe(0);
      expect(
        (await command(home, ["coach", "--url", first.url, "--model", "m2"]))
          .code,
      ).toBe(0);
      expect(
        first.requests
          .filter((request) => request.method === "POST")
          .at(-1)
          ?.headers.get("authorization"),
      ).toBe(`Bearer ${key}`);
      expect(
        (await command(home, ["coach", "--url", second.url, "--model", "m2"]))
          .code,
      ).toBe(0);
      expect(
        second.requests
          .filter((request) => request.method === "POST")
          .at(-1)
          ?.headers.get("authorization"),
      ).toBeNull();
      expect(
        (
          await command(
            home,
            ["coach", "--url", first.url, "--model", "m2"],
            key,
          )
        ).code,
      ).toBe(0);
      expect(
        (
          await command(
            home,
            ["coach", "--url", first.url, "--model", "m2"],
            "",
          )
        ).code,
      ).toBe(0);
      expect(
        first.requests
          .filter((request) => request.method === "POST")
          .at(-1)
          ?.headers.get("authorization"),
      ).toBeNull();
    } finally {
      await first.close();
      await second.close();
    }
  });

  test("rejects invalid coach flags", async () => {
    for (const args of [
      ["coach", "--model", "m1", "--url", "not-a-url"],
      ["coach", "--nope"],
    ])
      expect((await command(home, args)).code).toBe(1);
  });

  test("coach --off stops model calls without a reload", async () => {
    const mock = await openMock();
    try {
      await seedPlayer(page, "Fox kid", "fox");
      expect(
        (await page.request.post("/api/parent/settings/finish-setup")).ok(),
      ).toBe(true);
      expect(
        (await command(home, ["coach", "--url", mock.url, "--model", "m1"]))
          .code,
      ).toBe(0);
      const status = page.waitForResponse((response) =>
        response.url().endsWith("/api/coach/status"),
      );
      await openMissedFork(page);
      expect(await (await status).json()).toMatchObject({
        enabled: true,
        paused: false,
      });
      expect((await command(home, ["coach", "--off"])).code).toBe(0);
      expect(
        await (await page.request.get("/api/coach/status")).json(),
      ).toMatchObject({ enabled: false, paused: false });
      const count = mock.requests.length;
      const response = await page.request.post("/api/coach/rephrase", {
        data: rephraseBody,
      });
      expect(await response.json()).toMatchObject({
        source: "template",
        text: rephraseBody.templateText,
      });
      expect(mock.requests).toHaveLength(count);
      await page.locator('[data-square="a2"]').click();
      await page.locator('[data-square="a3"]').click();
      await expect(page.getByTestId("coach-text")).toHaveAttribute(
        "data-source",
        "template",
      );
      expect(mock.requests).toHaveLength(count);
    } finally {
      await mock.close();
    }
  });

  test("--lan applies to one run and shows QR codes", async () => {
    test.skip(
      lanAddresses().length === 0,
      "No private IPv4 address is available",
    );
    const port = new URL(server.url).port;
    await stopServer(server.child, "SIGTERM");
    server = await startServer(home, port, { args: ["--lan"] });
    await expect.poll(() => server.output()).toContain("Press Ctrl+C to stop");
    const lines = server.output().split("\n");
    const indices = lines.flatMap((line, index) =>
      line.startsWith("Pawnpal on your Wi-Fi: ") ? [index] : [],
    );
    expect(indices.length).toBeGreaterThan(0);
    for (const index of indices) expect(lines[index + 1]?.trim()).not.toBe("");
    const urls = indices.map((index) =>
      lines[index]!.slice("Pawnpal on your Wi-Fi: ".length),
    );
    const network = await (
      await page.request.get(`${server.url}/api/network`)
    ).json();
    expect(network).toEqual({
      showBanner: true,
      devices: urls.map((url) => ({
        url,
        qr: expect.stringMatching(/^data:image\/png;base64,/),
      })),
    });
    await page.goto(server.url);
    await seedPlayer(page, "Fox kid", "fox");
    expect(
      (
        await page.request.post(
          `${server.url}/api/parent/settings/finish-setup`,
        )
      ).ok(),
    ).toBe(true);
    await page.reload();
    await expect(
      page.getByText("Other devices on your Wi-Fi can open pawnpal."),
    ).toBeVisible();
    for (const url of urls) {
      await expect(page.getByText(url, { exact: true })).toBeVisible();
      await expect(
        page.getByRole("img", { name: `Scan to open ${url}` }),
      ).toBeVisible();
    }
    expect(
      await (await page.request.get(`${urls[0]}/api/network`)).json(),
    ).toEqual({ showBanner: false, devices: [] });
    await stopServer(server.child, "SIGTERM");
    server = await startServer(home, port);
    await expect.poll(() => server.output()).toContain("Press Ctrl+C to stop");
    expect(server.output()).not.toContain("Pawnpal on your Wi-Fi:");
    expect(
      await (await page.request.get(`${server.url}/api/network`)).json(),
    ).toEqual({ showBanner: false, devices: [] });
  });

  test("logs the pause once per server process", async () => {
    test.setTimeout(120_000);
    const slow = { delayMs: 5000 };
    const mock = await openMock({
      replies: [
        { text: "Take another look." },
        slow,
        slow,
        slow,
        { text: "Take another look." },
        { text: "Take another look." },
        { text: "Take another look." },
        slow,
        slow,
        slow,
      ],
    });
    const line =
      "The coach brain was too slow, so Pip is using built-in messages.";
    const count = () => server.output().split(line).length - 1;
    const configure = () =>
      command(home, ["coach", "--url", mock.url, "--model", "m1"]);
    const fail = () =>
      page.request.post(`${server.url}/api/coach/rephrase`, {
        data: rephraseBody,
      });
    try {
      expect((await configure()).code).toBe(0);
      for (let attempt = 1; attempt <= 3; attempt++) {
        expect((await fail()).ok()).toBe(true);
        await expect.poll(count).toBe(attempt === 3 ? 1 : 0);
      }
      expect((await configure()).code).toBe(0);
      expect(count()).toBe(1);
      expect((await command(home, ["coach", "--off"])).code).toBe(0);
      expect(count()).toBe(1);
      expect((await configure()).code).toBe(0);
      expect(count()).toBe(1);
      expect((await command(home, ["reset", "--yes"])).code).toBe(0);
      expect(count()).toBe(1);
      await stopServer(server.child, "SIGTERM");
      server = await startServer(home);
      expect((await configure()).code).toBe(0);
      for (let attempt = 1; attempt <= 3; attempt++) {
        expect((await fail()).ok()).toBe(true);
        await expect.poll(count).toBe(attempt === 3 ? 1 : 0);
      }
    } finally {
      await mock.close();
    }
  });
});
