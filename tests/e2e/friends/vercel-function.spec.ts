import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { promisify } from "node:util";
import { createHash, randomBytes } from "node:crypto";
import { Hono } from "hono";
import { friendRoutes } from "../../../src/server/friends/routes.ts";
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
  expect(missingResponses[0]?.status).toBe(503);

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
      return res.end(JSON.stringify({ result: ["game-id", null] }));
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
      gameId: "game-id",
    });
    await expect(store.deleteIfVersion("game-id", 1)).resolves.toBe("ok");
    await expect(store.increment("rate-key", 60)).resolves.toBe(1);
    const evalCommands = requests
      .slice(6)
      .map((request) => request.body as (string | number)[]);
    const expectedKeys = [
      [`friends:game:${record.gameId}`, `friends:code:${record.code}`],
      [`friends:game:${record.gameId}`],
      ["friends:code:123456"],
      ["friends:game:game-id"],
      ["friends:rl:rate-key"],
    ];
    for (const [index, command] of evalCommands.entries()) {
      const keys = expectedKeys[index]!;
      expect(command[0]).toBe("EVAL");
      expect(command[2]).toBe(keys.length);
      expect(command.slice(3, 3 + keys.length)).toEqual(keys);
    }
    expect(evalCommands[2]!.slice(4)).toEqual(["friends:game:"]);
    expect(evalCommands[3]!.slice(4)).toEqual([1, "friends:code:", "game-id"]);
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
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test("malformed Upstash responses do not leak through the relay", async () => {
  const url = "http://secret-upstash.invalid";
  for (const body of ["BODY123", JSON.stringify({ result: "BODY123" })]) {
    const store = createUpstashStore({
      url,
      token,
      fetch: async () => new Response(body),
    });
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
      const response = await app.request("/api/friends/invites", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ animal: "fox" }),
      });
      expect(response.status).toBe(500);
      const captured = (await response.text()) + output.join(" ");
      for (const secret of ["BODY123", url, token])
        expect(captured).not.toContain(secret);
    } finally {
      console.error = originalError;
      process.stderr.write = originalWrite;
    }
  }
});

test("rejects error envelopes and invalid counter results", async () => {
  const store = createUpstashStore({
    url: "http://localhost",
    token,
    fetch: async () =>
      new Response(JSON.stringify({ error: "", result: "ok" })),
  });
  await expect(store.peek("key")).rejects.toThrow("friend store unavailable");
  const counter = createUpstashStore({
    url: "http://localhost",
    token,
    fetch: async () => new Response(JSON.stringify({ result: -1 })),
  });
  await expect(counter.increment("key", 60)).rejects.toThrow(
    "friend store unavailable",
  );
});
