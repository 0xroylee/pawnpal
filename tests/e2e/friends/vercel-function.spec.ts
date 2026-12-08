import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { promisify } from "node:util";
import { createHash, randomBytes } from "node:crypto";
import { Hono } from "hono";
import { friendRoutes } from "../../../src/server/friends/routes.ts";
import { createInvite, join } from "../../../src/server/friends/friendGame.ts";
import { expect, test } from "@playwright/test";
import { createUpstashStore } from "../../../src/server/friends/upstashStore.ts";
import type { FriendRecord } from "../../../src/shared/friends/types.ts";

const run = promisify(execFile);
const token = "fake-upstash-token";
const address = "203.0.113.42";
const program = `
  const { GET, POST } = await import('./api/friends.ts');
  const invite = () => POST(new Request('http://localhost/api/friends/invites', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '${address}, 127.0.0.1' },
    body: JSON.stringify({ animal: 'fox' })
  }));
  const read = async (response) => ({ status: response.status, body: await response.text() });
  const responses = [await read(await invite())];
  if (process.env.PAWNPAL_TEST_SCENARIO === "configured") {
    responses.push(await read(await GET(new Request('http://localhost/api/friends/invites/123456', {
      headers: { 'x-forwarded-for': '${address}, 127.0.0.1' }
    }))));
    responses.push(await read(await invite()));
    responses.push(await read(await invite()));
  }
  process.stdout.write(JSON.stringify(responses));
`;

test("Vercel handler uses the private Upstash REST boundary", async () => {
  const env = { ...process.env };
  const reserved = new Set([
    "UPSTASH_REDIS_REST_URL",
    "UPSTASH_REDIS_REST_TOKEN",
    "KV_REST_API_URL",
    "KV_REST_API_TOKEN",
    "FRIENDS_RATE_SALT",
  ]);
  for (const key of Object.keys(env)) {
    if (reserved.has(key.toUpperCase())) delete env[key];
  }
  expect(Object.keys(env).some((key) => reserved.has(key.toUpperCase()))).toBe(
    false,
  );
  const missing = await run(
    process.execPath,
    ["--experimental-strip-types", "--input-type=module", "--eval", program],
    { env },
  );
  const missingResponses: { status: number; body: string }[] = JSON.parse(
    missing.stdout,
  );
  expect(missingResponses[0]).toEqual({
    status: 503,
    body: '{"error":"unavailable"}',
  });
  const halfConfigured = await run(
    process.execPath,
    ["--experimental-strip-types", "--input-type=module", "--eval", program],
    {
      env: {
        ...env,
        KV_REST_API_URL: "http://fake.invalid",
        FRIENDS_RATE_SALT: "fake-salt",
      },
    },
  );
  expect(JSON.parse(halfConfigured.stdout)).toEqual([
    { status: 503, body: '{"error":"unavailable"}' },
  ]);
  expect(halfConfigured.stderr).not.toContain("fake-salt");

  const requests: {
    authorization: string | undefined;
    body: unknown;
    remote: string | undefined;
  }[] = [];
  let outcomeRecord: FriendRecord | undefined;
  let malformedRecord = false;
  const server = createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += String(chunk);
    const body: unknown = JSON.parse(text);
    requests.push({
      authorization: req.headers.authorization,
      body,
      remote: req.socket.remoteAddress,
    });
    res.setHeader("content-type", "application/json");
    if (outcomeRecord) {
      const command = body as (string | number)[];
      const script = String(command[1]);
      const result =
        command[0] === "GET"
          ? malformedRecord && String(command[1]).startsWith("friends:game:")
            ? JSON.stringify(outcomeRecord)
            : null
          : script.includes("local function slot(color)")
            ? [JSON.stringify(outcomeRecord), false, false]
            : script.includes("local record = redis.call('GET', ARGV[1] .. id)")
              ? [outcomeRecord.gameId, JSON.stringify(outcomeRecord)]
              : script.includes("local count = redis.call('INCR'")
                ? 1
                : command[2] === 2
                  ? "codeTaken"
                  : "conflict";
      return res.end(JSON.stringify({ result }));
    }
    if (requests.length === 5)
      return res.end(JSON.stringify({ error: "fake error" }));
    if (requests.length === 6) {
      res.statusCode = 503;
      return res.end(JSON.stringify({ result: "ok" }));
    }
    if (requests.length === 9)
      return res.end(
        JSON.stringify({ result: ["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", false] }),
      );
    if (requests.length === 11) return res.end(JSON.stringify({ result: 1 }));
    if (requests.length > 6) return res.end(JSON.stringify({ result: "ok" }));
    const results = ["ok", null, null, 1];
    res.end(JSON.stringify({ result: results[requests.length - 1] }));
  });
  try {
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const location = server.address();
    if (!location || typeof location === "string")
      throw new Error("Missing server address");
    const result = await run(
      process.execPath,
      ["--experimental-strip-types", "--input-type=module", "--eval", program],
      {
        env: {
          ...env,
          UPSTASH_REDIS_REST_URL: `http://127.0.0.1:${location.port}`,
          UPSTASH_REDIS_REST_TOKEN: token,
          FRIENDS_RATE_SALT: "fake-salt",
          PAWNPAL_TEST_SCENARIO: "configured",
        },
      },
    );
    const responses: { status: number; body: string }[] = JSON.parse(
      result.stdout,
    );
    expect(responses.map((response) => response.status)).toEqual([
      201, 404, 500, 500,
    ]);
    const invite: { secret: string } = JSON.parse(responses[0]!.body);
    expect(invite.secret).toBeTruthy();
    expect(requests).toHaveLength(6);
    const createCommand = requests[0]!.body as string[];
    const record: FriendRecord = JSON.parse(createCommand[5]!);
    const store = createUpstashStore({
      url: `http://127.0.0.1:${location.port}`,
      token,
    });
    await expect(store.create(record, 100000000000001)).rejects.toThrow(
      "Invalid expiry",
    );
    await expect(store.put(record, Infinity)).rejects.toThrow("Invalid expiry");
    await expect(
      store.create({ ...record, expiresAt: 100000000000001 }, Date.now()),
    ).rejects.toThrow("Invalid expiry");
    await expect(store.increment("key", 1000000001)).rejects.toThrow(
      "Invalid expiry",
    );
    await expect(
      store.create(record, "04000000000000" as unknown as number),
    ).rejects.toThrow("Invalid expiry");
    await expect(
      store.put(record, "04000000000000" as unknown as number),
    ).rejects.toThrow("Invalid expiry");
    await expect(
      store.increment("key", "01" as unknown as number),
    ).rejects.toThrow("Invalid expiry");
    expect(requests).toHaveLength(6);
    const keepUntil = 4000000000000;
    await expect(store.create(record, keepUntil)).resolves.toBe("ok");
    await expect(store.put(record, keepUntil)).resolves.toBe("ok");
    const create = requests[6]!.body as (string | number)[];
    const put = requests[7]!.body as (string | number)[];
    expect(create).toEqual([
      "EVAL",
      expect.any(String),
      2,
      `friends:game:${record.gameId}`,
      `friends:code:${record.code}`,
      JSON.stringify(record),
      keepUntil,
      record.expiresAt,
    ]);
    expect(put).toEqual([
      "EVAL",
      expect.any(String),
      1,
      `friends:game:${record.gameId}`,
      JSON.stringify(record),
      keepUntil,
    ]);
    expect(create[1]).toContain(
      "redis.call('SET', KEYS[2], record.gameId, 'NX', 'PXAT', ARGV[3])",
    );
    expect(create[1]).toContain(
      "redis.call('SET', KEYS[1], ARGV[1], 'PXAT', ARGV[2])",
    );
    expect(put[1]).toContain(
      "redis.call('SET', KEYS[1], ARGV[1], 'PXAT', ARGV[2])",
    );
    await expect(store.byCode("123456")).resolves.toEqual({
      gameId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    });
    await expect(
      store.deleteIfVersion("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", 1),
    ).resolves.toBe("ok");
    await expect(store.increment("rate-key", 60)).resolves.toBe(1);
    const evalCommands = requests
      .slice(6)
      .map((request) => request.body as (string | number)[]);
    const expectedKeys = [
      [`friends:game:${record.gameId}`, `friends:code:${record.code}`],
      [`friends:game:${record.gameId}`],
      ["friends:code:123456"],
      ["friends:game:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"],
      ["friends:rl:rate-key"],
    ];
    for (const [index, command] of evalCommands.entries()) {
      const keys = expectedKeys[index]!;
      expect(command[0]).toBe("EVAL");
      expect(command[2]).toBe(keys.length);
      expect(command.slice(3, 3 + keys.length)).toEqual(keys);
    }
    expect(evalCommands[2]!.slice(4)).toEqual(["friends:game:"]);
    expect(evalCommands[3]!.slice(4)).toEqual([
      1,
      "friends:code:",
      "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    ]);
    for (const request of requests) {
      expect(request.authorization).toBe(`Bearer ${token}`);
      expect(Array.isArray(request.body)).toBe(true);
      expect(request.remote).toBe("127.0.0.1");
    }
    outcomeRecord = record;
    await expect(store.create(record, keepUntil)).resolves.toBe("codeTaken");
    await expect(store.put(record, keepUntil)).resolves.toBe("conflict");
    const app = new Hono();
    app.route(
      "/api/friends",
      friendRoutes({
        store,
        now: () => Date.now(),
        random: randomBytes,
        rateKey: () => "test",
      }),
    );
    const createResponse = await app.request("/api/friends/invites", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ animal: "fox" }),
    });
    expect(createResponse.status).toBe(503);
    const joinResponse = await app.request(
      `/api/friends/invites/${record.code}/join`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ animal: "bear" }),
      },
    );
    expect(joinResponse.status).toBe(409);
    outcomeRecord = { ...record, moves: ["XXYY"] };
    malformedRecord = true;
    const output: string[] = [];
    const originalError = console.error;
    const originalWrite = process.stderr.write;
    console.error = (...args: unknown[]) => {
      output.push(args.map(String).join(" "));
    };
    process.stderr.write = ((chunk: string | Uint8Array) => {
      output.push(String(chunk));
      return true;
    }) as typeof process.stderr.write;
    try {
      for (const path of [
        `/api/friends/games/${record.gameId}?secret=${invite.secret}`,
        `/api/friends/invites/${record.code}`,
      ]) {
        const response = await app.request(path);
        expect(response.status).toBe(500);
        expect(await response.text()).not.toContain("XXYY");
      }
      expect(output.join(" ")).not.toContain("XXYY");
    } finally {
      console.error = originalError;
      process.stderr.write = originalWrite;
    }
    outcomeRecord = record;
    const validState = await app.request(
      `/api/friends/games/${record.gameId}?secret=${invite.secret}`,
    );
    expect(validState.status).toBe(200);
    const validView = await validState.json();
    expect(validView).toMatchObject({ gameId: record.gameId });
    expect(validView.otherSignal).toBeUndefined();
    const commands = JSON.stringify(requests.map((request) => request.body));
    expect(commands).toContain("friends:game:");
    expect(commands).toContain("friends:code:");
    const rateCommand = requests[1]!.body as string[];
    expect(rateCommand[1]).toBe(
      `friends:rl:${createHash("sha256").update("fake-salt").update(address).digest("hex")}`,
    );
    expect(commands).not.toContain(address);
    expect(commands).not.toContain(invite.secret);
    for (const response of responses.slice(2)) {
      expect(response.body).not.toContain(token);
      expect(response.body).not.toContain(invite.secret);
    }
    outcomeRecord = undefined;
    for (const config of [
      {
        KV_REST_API_URL: `http://127.0.0.1:${location.port}`,
        KV_REST_API_TOKEN: token,
      },
      {
        UPSTASH_REDIS_REST_URL: `http://127.0.0.1:${location.port}`,
        UPSTASH_REDIS_REST_TOKEN: token,
        KV_REST_API_URL: "http://fake.invalid",
        KV_REST_API_TOKEN: "fake-fallback-token",
      },
    ]) {
      requests.length = 0;
      const configured = await run(
        process.execPath,
        [
          "--experimental-strip-types",
          "--input-type=module",
          "--eval",
          program,
        ],
        {
          env: {
            ...env,
            ...config,
            FRIENDS_RATE_SALT: "fake-salt",
            PAWNPAL_TEST_SCENARIO: "configured",
          },
        },
      );
      const configuredResponses: { status: number; body: string }[] =
        JSON.parse(configured.stdout);
      expect(configuredResponses.map((response) => response.status)).toEqual([
        201, 404, 500, 500,
      ]);
      expect(JSON.parse(configuredResponses[0]!.body).secret).toBeTruthy();
      expect(requests).toHaveLength(6);
      for (const request of requests) {
        expect(request.authorization).toBe(`Bearer ${token}`);
      }
      expect(configured.stderr).not.toContain(token);
      expect(configured.stderr).not.toContain("fake-fallback-token");
    }
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test("Vercel handler rejects malformed store replies without leaking them", async () => {
  const url = "http://fake.invalid";
  const assertNoLeak = (captured: string, secrets: string[]) => {
    for (const secret of secrets) expect(captured).not.toContain(secret);
  };
  for (const secret of ["BODY123", url, token]) {
    expect(() => assertNoLeak(`synthetic log: ${secret}`, [secret])).toThrow();
  }
  const errorEnvelope = createUpstashStore({
    url,
    token,
    fetch: async () => new Response(JSON.stringify({ error: "", result: "1" })),
  });
  await expect(errorEnvelope.peek("key")).rejects.toEqual(
    new Error("friend store unavailable"),
  );
  const negativeCounter = createUpstashStore({
    url,
    token,
    fetch: async () => new Response(JSON.stringify({ result: -1 })),
  });
  await expect(negativeCounter.increment("key", 60)).rejects.toEqual(
    new Error("friend store unavailable"),
  );
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (
      [
        "UPSTASH_REDIS_REST_URL",
        "UPSTASH_REDIS_REST_TOKEN",
        "KV_REST_API_URL",
        "KV_REST_API_TOKEN",
        "FRIENDS_RATE_SALT",
      ].includes(key.toUpperCase())
    )
      delete env[key];
  }
  const script = `
    import { randomBytes } from 'node:crypto';
    import { createInvite } from './src/server/friends/friendGame.ts';
    const a = createInvite('fox', { now: () => Date.now(), random: randomBytes, code: '123456' });
    const b = createInvite('bear', { now: () => Date.now(), random: randomBytes, code: '123456' });
    const record = (value) => JSON.stringify(value);
    const game = '/api/friends/games/' + a.record.gameId + '?secret=' + b.secret;
    const invite = '/api/friends/invites/123456';
    const cases = [
      { name: 'wrong-game', path: game, replies: [[record(b.record), false, false]] },
      { name: 'bad-game-id', path: game, replies: [[record({ ...a.record, gameId: 'NOT-A-128-BIT-ID' }), false, false]] },
      { name: 'bad-index-id', path: invite, replies: [null, ['NOT-A-128-BIT-ID', false]] },
      { name: 'wrong-index-record', path: invite, replies: [null, [a.record.gameId, record(b.record)]] },
      { name: 'wrong-code', path: invite, replies: [null, [a.record.gameId, record({ ...a.record, code: '654321' })]] },
      { name: 'bad-move-format', path: game, replies: [[record({ ...a.record, moves: ['XXYY'] }), false, false]] },
      { name: 'illegal-move', path: game, replies: [[record({ ...a.record, moves: ['e2e5'] }), false, false]] },
      { name: 'valid-game', path: '/api/friends/games/' + a.record.gameId + '?secret=' + a.secret, replies: [[record(a.record), false, false]], control: true, gameId: a.record.gameId },
      { name: 'empty-error', path: invite, replies: [[a.record.gameId, record(a.record)]], special: { error: '', result: '1' } },
      { name: 'empty-error-control', path: invite, replies: [[a.record.gameId, record(a.record)]], special: { result: '1' }, control: true },
      { name: 'raw-create', path: '/api/friends/invites', post: true, raw: 'BODY123', marker: 'BODY123' },
      { name: 'bad-create', path: '/api/friends/invites', post: true, replies: ['BODY123'] },
      { name: 'http-error', path: '/api/friends/invites', post: true, replies: ['ok'], status: 503 },
      { name: 'uppercase-create', path: '/api/friends/invites', post: true, replies: ['OK'] },
      { name: 'negative-increment', path: invite, replies: [null, null, -1] },
      { name: 'fractional-increment', path: invite, replies: [null, null, 1.5] },
    ];
    let current;
    globalThis.fetch = async () => {
      const marker = current.marker ?? 'MARKER-' + current.name;
      if (current.raw) return new Response(current.raw);
      const body = current.commands++ === 0 && current.special ? current.special : { result: current.replies.shift() };
      return new Response(JSON.stringify({ ...body, marker }), { status: current.status ?? 200 });
    };
    const { GET, POST } = await import('./api/friends.ts');
    const results = [];
    for (const item of cases) {
      current = item;
      current.commands = 0;
      const output = [];
      const oldError = console.error;
      const oldWrite = process.stderr.write;
      console.error = (...args) => output.push(args.map(String).join(' '));
      process.stderr.write = (chunk) => { output.push(String(chunk)); return true; };
      try {
        const request = new Request('http://localhost' + item.path, item.post ? {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ animal: 'fox' })
        } : {});
        const response = await (item.post ? POST(request) : GET(request));
        results.push({ name: item.name, control: item.control, gameId: item.gameId, commands: item.commands, marker: item.marker ?? 'MARKER-' + item.name, status: response.status, body: await response.text(), output: output.join(' ') });
      } finally {
        console.error = oldError;
        process.stderr.write = oldWrite;
      }
    }
    process.stdout.write(JSON.stringify(results));
  `;
  const result = await run(
    process.execPath,
    ["--experimental-strip-types", "--input-type=module", "--eval", script],
    {
      env: {
        ...env,
        UPSTASH_REDIS_REST_URL: url,
        UPSTASH_REDIS_REST_TOKEN: token,
        FRIENDS_RATE_SALT: "fake-salt",
      },
    },
  );
  const cases: {
    name: string;
    control?: boolean;
    gameId?: string;
    commands: number;
    marker: string;
    status: number;
    body: string;
    output: string;
  }[] = JSON.parse(result.stdout);
  expect(cases).toHaveLength(16);
  for (const item of cases) {
    const captured = item.body + item.output + result.stderr;
    assertNoLeak(captured, [url, token]);
    if (item.name === "raw-create" || item.name === "bad-create") {
      assertNoLeak(captured, ["BODY123"]);
    }
    if (item.control) {
      expect(item.status, item.name).toBe(200);
      if (item.name === "valid-game") {
        expect(item.commands).toBe(1);
        expect(JSON.parse(item.body)).toMatchObject({ gameId: item.gameId });
        expect(JSON.parse(item.body).otherSignal).toBeUndefined();
      } else {
        expect(item.commands, item.name).toBe(2);
        expect(JSON.parse(item.body)).toEqual({ hostAnimal: "fox" });
      }
      continue;
    }
    expect(item.status, item.name).toBe(500);
    expect(item.body, item.name).toBe("Internal Server Error");
    if (item.name === "empty-error") expect(item.commands).toBe(1);
    expect(captured, item.name).not.toContain(item.marker);
  }
});

test("signal adapter and handler use atomic commands and preserve receipt times", async () => {
  let now = 100;
  const deps = { now: () => now, random: randomBytes };
  const host = createInvite("fox", { ...deps, code: "123456" });
  const guest = join(host.record, "owl", deps);
  const record = guest.record;
  const raw = JSON.stringify(record);
  const commands: (string | number)[][] = [];
  let answer: unknown = "stored";
  let getAnswer = raw;
  let readAnswer: unknown = [raw, false, false];
  let holdGet: (() => void) | undefined;
  let holdNextGet = false;
  let holdRead: (() => void) | undefined;
  let holdNextRead = false;
  let rejectInvalidReport = false;
  let simulatedSlot: unknown;
  const store = createUpstashStore({
    url: "http://fake.invalid",
    token,
    fetch: async (_url, init) => {
      const command = JSON.parse(String(init?.body)) as (string | number)[];
      commands.push(command);
      if (command[0] === "GET") {
        if (holdNextGet) {
          holdNextGet = false;
          await new Promise<void>((resolve) => {
            holdGet = resolve;
          });
        }
        return Response.json({ result: getAnswer });
      }
      if (String(command[1]).includes("local function slot(color)")) {
        if (holdNextRead) {
          holdNextRead = false;
          await new Promise<void>((resolve) => {
            holdRead = resolve;
          });
        }
        return Response.json(
          readAnswer instanceof Error
            ? { error: readAnswer.message }
            : { result: readAnswer },
        );
      }
      if (rejectInvalidReport) {
        const payload: unknown = JSON.parse(String(command[8]));
        if (
          typeof payload !== "object" ||
          payload === null ||
          Array.isArray(payload)
        )
          return Response.json({ error: "invalid report" });
        simulatedSlot = payload;
      }
      return Response.json(
        answer instanceof Error
          ? { error: answer.message }
          : { result: answer },
      );
    },
  });
  const write = {
    round: 1,
    color: "b" as const,
    report: { at: 100, link: "live" as const, rttMs: 40 },
    ttlMs: 300000,
  };
  for (const outcome of [
    "stored",
    "older",
    "tie",
    "no-record",
    "bad-record",
    "wrong-round",
    "not-playing",
    "expired",
  ]) {
    answer = outcome;
    await expect(store.putSignal(record.gameId, write)).resolves.toBe(outcome);
  }
  const command = commands[0]!;
  expect(command.slice(0, 1)).toEqual(["EVAL"]);
  expect(command.slice(2)).toEqual([
    2,
    `friends:game:${record.gameId}`,
    `friends:signal:${record.gameId}:1:b`,
    1,
    100,
    180000,
    JSON.stringify(write.report),
    300000,
  ]);
  expect(command[1]).toContain("if old.at > now then return 'older' end");
  expect(command[1]).toContain("return 'bad-record'");
  expect(command[1]).toContain("'PX'");
  answer = "stored";
  const extendedReport = { ...write.report, extra: "discard" };
  await store.putSignal(record.gameId, {
    ...write,
    report: extendedReport,
  });
  expect(JSON.parse(String(commands.at(-1)![8]))).toEqual(write.report);
  const objectWithToJSON = {
    ...write.report,
    toJSON: () => ({ at: 1, link: "recovering" }),
  };
  await store.putSignal(record.gameId, { ...write, report: objectWithToJSON });
  expect(JSON.parse(String(commands.at(-1)![8]))).toEqual(write.report);
  rejectInvalidReport = true;
  for (const report of [
    Object.assign([], { at: 100, link: "live" as const }),
    Object.assign([], {
      at: 100,
      link: "live" as const,
      toJSON: () => ({ at: 100, link: "live" }),
    }),
    7 as unknown as typeof write.report,
  ]) {
    await expect(
      store.putSignal(record.gameId, { ...write, report }),
    ).rejects.toThrow("friend store unavailable");
    const payload: unknown = JSON.parse(String(commands.at(-1)![8]));
    expect(payload).toBeNull();
    expect(simulatedSlot).toBeUndefined();
    expect(
      typeof payload !== "object" || payload === null || Array.isArray(payload),
    ).toBe(true);
  }
  rejectInvalidReport = false;
  for (const clause of [
    "record.round < 1",
    "record.round > 9007199254740991",
    "record.status ~= 'waiting'",
    "record.turnStartedAt < 0",
    "record.turnStartedAt % 1 ~= 0",
  ])
    expect(command[1]).toContain(clause);
  answer = new Error(
    "WRONGTYPE Operation against a key holding the wrong kind of value",
  );
  await expect(store.putSignal(record.gameId, write)).rejects.toThrow(
    "friend store unavailable",
  );
  for (const ttlMs of [0, -1, 1.5, 100000000000001])
    await expect(
      store.putSignal(record.gameId, { ...write, ttlMs }),
    ).rejects.toThrow("Invalid expiry");
  for (const [value, expected] of [
    [[raw, false, "{not json"], {}],
    [
      [raw, '{"at":5,"link":"live","rttMs":40}', null],
      { w: { at: 5, link: "live", rttMs: 40 } },
    ],
    [[raw, '{"at":5,"link":"live","rttMs":70000}', false], {}],
    [[raw, '{"at":5.5,"link":"live"}', false], {}],
  ] as const) {
    readAnswer = value;
    expect((await store.getWithSignals(record.gameId))?.signals).toEqual(
      expected,
    );
  }
  const readCommand = commands.at(-1)!;
  expect(readCommand[0]).toBe("EVAL");
  expect(readCommand.slice(2)).toEqual([
    1,
    `friends:game:${record.gameId}`,
    `friends:signal:${record.gameId}:`,
  ]);
  for (const value of [
    [false, false, false],
    [null, null, null],
  ]) {
    readAnswer = value;
    expect(await store.getWithSignals(record.gameId)).toBeUndefined();
  }
  for (const value of [["42", false, false], new Error("WRONGTYPE")]) {
    readAnswer = value;
    await expect(store.getWithSignals(record.gameId)).rejects.toThrow(
      "friend store unavailable",
    );
  }
  const app = new Hono();
  app.route(
    "/api/friends",
    friendRoutes({ store, ...deps, rateKey: () => "test" }),
  );
  const path = `/api/friends/games/${record.gameId}`;
  const post = (secret: string, round = 1, rttMs?: number) =>
    app.request(`${path}/signal`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        secret,
        round,
        link: "live",
        ...(rttMs === undefined ? {} : { rttMs }),
      }),
    });
  for (const outcome of [
    "stored",
    "older",
    "tie",
    "no-record",
    "bad-record",
    "wrong-round",
    "not-playing",
    "expired",
  ]) {
    answer = outcome;
    commands.length = 0;
    expect((await post(host.secret)).status).toBe(204);
    expect(commands.map((item) => item[0])).toEqual(["GET", "EVAL"]);
  }
  for (const [secret, round, status] of [
    [host.secret, 2, 409],
    ["0".repeat(32), 1, 403],
  ] as const) {
    commands.length = 0;
    expect((await post(secret, round)).status).toBe(status);
    expect(commands.map((item) => item[0])).toEqual(["GET"]);
  }
  answer = "not-playing";
  for (const changed of [
    { ...host.record },
    {
      ...record,
      status: "over" as const,
      result: { winner: "w" as const, reason: "resign" as const },
      endedAt: 100,
    },
    { ...record, turnStartedAt: 0 },
  ]) {
    now = changed.turnStartedAt === 0 ? 183000 : 100;
    getAnswer = JSON.stringify(changed);
    commands.length = 0;
    expect((await post(host.secret)).status).toBe(204);
    expect(commands.map((item) => item[0])).toEqual(["GET", "EVAL"]);
  }
  now = 100;
  getAnswer = raw;
  const report = JSON.stringify({ at: 100, link: "live", rttMs: 40 });
  readAnswer = [raw, false, report];
  expect(
    await (await app.request(`${path}?secret=${host.secret}`)).json(),
  ).toMatchObject({ otherSignal: { at: 100, rttMs: 40 } });
  expect(
    (await (await app.request(`${path}?secret=${guest.secret}`)).json())
      .otherSignal,
  ).toBeUndefined();
  answer = new Error("sensitive store error");
  const failed = await post(host.secret);
  expect(failed.status).toBe(500);
  const failedBody = await failed.text();
  expect(failedBody).not.toContain("sensitive store error");
  expect(failedBody).not.toContain(host.secret);
  for (const value of [
    new Error("sensitive store error"),
    ["42", false, false],
  ]) {
    readAnswer = value;
    for (const endpoint of [path, `${path}/events`]) {
      const response = await app.request(`${endpoint}?secret=${host.secret}`);
      expect(response.status).toBe(500);
      const body = await response.text();
      expect(body).not.toContain("sensitive store error");
      expect(body).not.toContain(host.secret);
    }
  }
  answer = "stored";
  commands.length = 0;
  holdNextGet = true;
  const first = post(host.secret, 1, 40);
  await expect.poll(() => Boolean(holdGet)).toBe(true);
  now = 200;
  expect((await post(host.secret, 1, 60)).status).toBe(204);
  answer = "older";
  holdGet!();
  expect((await first).status).toBe(204);
  const writes = commands.filter((item) => item[0] === "EVAL");
  expect(writes.map((item) => item[6])).toEqual([200, 100]);
  expect(writes.map((item) => item[4])).toEqual([
    `friends:signal:${record.gameId}:1:w`,
    `friends:signal:${record.gameId}:1:w`,
  ]);
  expect(writes.map((item) => JSON.parse(String(item[8])).rttMs)).toEqual([
    60, 40,
  ]);
  now = 100;
  readAnswer = [raw, false, report];
  const response = await app.request(`${path}/events?secret=${host.secret}`);
  const reader = response.body!.getReader();
  const initial = await reader.read();
  expect(new TextDecoder().decode(initial.value)).toContain('"at":100');
  holdNextRead = true;
  await expect.poll(() => Boolean(holdRead), { timeout: 2000 }).toBe(true);
  now = 5100;
  const heartbeat = new TextDecoder().decode((await reader.read()).value);
  expect(heartbeat).toContain('"serverTime":5100');
  expect(heartbeat).toContain('"at":100');
  holdRead!();
  await reader.cancel();
  now = 100;
  readAnswer = [raw, false, report];
  const failingStream = await app.request(
    `${path}/events?secret=${host.secret}`,
  );
  expect(failingStream.status).toBe(200);
  const failingReader = failingStream.body!.getReader();
  expect((await failingReader.read()).done).toBe(false);
  readAnswer = new Error("sensitive store error");
  const ended = await Promise.race([
    failingReader.read(),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("stream did not close")), 3000),
    ),
  ]);
  expect(ended.done).toBe(true);
});
