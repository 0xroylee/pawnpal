import { createHash, randomBytes } from "node:crypto";
import { getRequestListener } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { Hono } from "hono";
import { z } from "zod";
import { LibraryFault } from "../dist/server/db/fault.js";
import { jsonBody } from "../dist/server/db/jsonBody.js";
import { friendRoutes } from "../dist/server/friends/routes.js";
import { memoryStore } from "../dist/server/friends/memoryStore.js";
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const repositoryRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    port: { type: "string", default: "4796" },
    "no-headers": { type: "boolean", default: false },
  },
});
const root = resolve(repositoryRoot, positionals[0] ?? "site-dist");
const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
};

// Vercel matches `source` with path-to-regexp. This server knows the part of
// that syntax vercel.json uses, literal paths with (.*) groups, and refuses
// anything else so a new rule can't silently go untested.
function sourcePattern(source) {
  const literals = source.split("(.*)");
  for (const literal of literals) {
    if (/[()[\]{}:*?+]/.test(literal))
      throw new Error(`serve-site.mjs can't match the source ${source}`);
  }
  const escaped = literals.map((literal) =>
    literal.replace(/[.^$|\\/]/g, "\\$&"),
  );
  return new RegExp(`^${escaped.join("(.*)")}$`);
}

const config = JSON.parse(
  await readFile(resolve(repositoryRoot, "vercel.json"), "utf8"),
);
const rules = values["no-headers"]
  ? []
  : config.headers.map(({ source, headers }) => ({
      pattern: sourcePattern(source),
      headers,
    }));

function headersFor(path) {
  const headers = new Map();
  for (const rule of rules) {
    if (!rule.pattern.test(path)) continue;
    for (const { key, value } of rule.headers) headers.set(key, value);
  }
  return Object.fromEntries(headers);
}

async function fileAt(path) {
  try {
    const info = await stat(path);
    if (info.isFile()) return path;
    if (info.isDirectory()) return fileAt(join(path, "index.html"));
  } catch (error) {
    if (error?.code !== "ENOENT" && error?.code !== "ENOTDIR") throw error;
  }
  return undefined;
}

async function resolveFile(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return undefined;
  }
  const requested = resolve(root, `.${decoded}`);
  if (requested !== root && !requested.startsWith(`${root}${sep}`))
    return undefined;
  return fileAt(requested);
}

try {
  if (!(await stat(root)).isDirectory()) throw new Error();
} catch {
  console.error(`${root} is missing. Run bun run build:site first.`);
  process.exit(1);
}

const offsets = new Map();
const frozen = new Map();
const now = (gameId) =>
  frozen.get(gameId) ?? Date.now() + (offsets.get(gameId) ?? 0);
const store = memoryStore(now);
const streams = new Map();
const salt = randomBytes(32);
let nextCode;
const app = new Hono();
const clockSchema = z
  .object({
    gameId: z.string().optional(),
    code: z.string().optional(),
    advanceMs: z.number().finite(),
    freeze: z.boolean().optional(),
  })
  .strict()
  .refine((body) => body.gameId !== undefined || body.code !== undefined);
const nextCodeSchema = z.object({ code: z.string().regex(/^\d{6}$/) }).strict();
const closeStreamsSchema = z
  .object({ gameId: z.string().regex(/^[a-f0-9]{32}$/) })
  .strict();
app.onError((error, c) => {
  if (error instanceof LibraryFault)
    return c.json({ error: error.message }, error.status);
  throw error;
});
app.get("/api/friends/dev/ready", (c) => c.json({ ok: true }));
app.post("/api/friends/dev/clock", async (c) => {
  const body = await jsonBody(c, clockSchema);
  const gameId = body.gameId ?? (await store.byCode(body.code))?.gameId;
  if (!gameId || !(await store.get(gameId)))
    return c.json({ error: "Not found" }, 404);
  if (body.freeze && !frozen.has(gameId)) frozen.set(gameId, now(gameId));
  if (frozen.has(gameId))
    frozen.set(gameId, frozen.get(gameId) + body.advanceMs);
  else offsets.set(gameId, (offsets.get(gameId) ?? 0) + body.advanceMs);
  return c.json({ ok: true });
});
app.post("/api/friends/dev/next-code", async (c) => {
  const body = await jsonBody(c, nextCodeSchema);
  nextCode = body.code;
  return c.json({ ok: true });
});
app.post("/api/friends/dev/close-streams", async (c) => {
  const { gameId } = await jsonBody(c, closeStreamsSchema);
  if (!(await store.get(gameId))) return c.json({ error: "Not found" }, 404);
  const sockets = streams.get(gameId);
  if (sockets) {
    streams.delete(gameId);
    for (const socket of sockets) socket.destroy();
  }
  return c.json({ ok: true });
});
app.route(
  "/api/friends",
  friendRoutes({
    store,
    now,
    random: randomBytes,
    newCode: () => {
      if (nextCode !== undefined) {
        const code = nextCode;
        nextCode = undefined;
        return code;
      }
      let code = "";
      while (code.length < 6)
        for (const byte of randomBytes(6))
          if (byte < 250 && code.length < 6) code += String(byte % 10);
      return code;
    },
    rateKey: (c) =>
      createHash("sha256")
        .update(salt)
        .update(getConnInfo(c).remote.address ?? "")
        .digest("hex"),
  }),
);
const apiListener = getRequestListener(app.fetch);

const server = createServer(async (request, response) => {
  const path = new URL(request.url ?? "/", "http://localhost").pathname;
  const streamMatch = /^\/api\/friends\/games\/([a-f0-9]{32})\/events$/.exec(
    path,
  );
  if (request.method === "GET" && streamMatch) {
    const gameId = streamMatch[1];
    const sockets = streams.get(gameId) ?? new Set();
    sockets.add(request.socket);
    streams.set(gameId, sockets);
    request.socket.once("close", () => {
      sockets.delete(request.socket);
      if (sockets.size === 0 && streams.get(gameId) === sockets)
        streams.delete(gameId);
    });
  }
  const headers = headersFor(path);
  if (path.startsWith("/api/friends/")) {
    for (const [key, value] of Object.entries(headers))
      response.setHeader(key, value);
    await apiListener(request, response);
    return;
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { ...headers, Allow: "GET, HEAD" }).end();
    return;
  }
  try {
    const file = await resolveFile(path);
    if (!file) {
      response
        .writeHead(404, {
          ...headers,
          "Content-Type": "text/plain; charset=utf-8",
        })
        .end("Not found");
      return;
    }
    const body = await readFile(file);
    response.writeHead(200, {
      ...headers,
      "Content-Type":
        contentTypes[extname(file).toLowerCase()] ?? "application/octet-stream",
      "Content-Length": body.length,
    });
    response.end(request.method === "HEAD" ? undefined : body);
  } catch (error) {
    console.error(error);
    response.writeHead(500, headers).end();
  }
});

server.listen(Number(values.port), "127.0.0.1", () => {
  const { port } = server.address();
  console.log(`Serving ${root} at http://127.0.0.1:${port}`);
});
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => process.exit(0));
