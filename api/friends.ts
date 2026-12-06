import { createHash, randomBytes } from "node:crypto";
import { Hono } from "hono";
import { handle } from "hono/vercel";
import { friendRoutes } from "../src/server/friends/routes.ts";
import { createUpstashStore } from "../src/server/friends/upstashStore.ts";

const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const token =
  process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const salt = process.env.FRIENDS_RATE_SALT;
const app = new Hono();

if (!url || !token || !salt) {
  app.use("*", async (c) => c.json({ error: "unavailable" }, 503));
} else {
  app.route(
    "/api/friends",
    friendRoutes({
      store: createUpstashStore({ url, token }),
      now: () => Date.now(),
      random: randomBytes,
      rateKey: (c) =>
        createHash("sha256")
          .update(salt)
          .update(
            c.req.header("x-forwarded-for")?.split(",")[0]?.trim() || "unknown",
          )
          .digest("hex"),
    }),
  );
}

const handler = handle(app);
export const GET = handler;
export const POST = handler;
export const PUT = handler;
export const PATCH = handler;
export const DELETE = handler;
export const OPTIONS = handler;
export const HEAD = handler;
