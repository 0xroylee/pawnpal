/*
 * This adapter relies on a single-node Redis where scripts may touch keys not
 * listed in KEYS. Upstash serves one node per database; this is unverified
 * offline and the owner checks it at the first deploy.
 */
import { z } from "zod";
import { Chess } from "chess.js";
import { animals } from "../../shared/friends/types.ts";
import type { FriendRecord } from "../../shared/friends/types.ts";
import type { FriendStore } from "./store.ts";

const createScript = `
local record = cjson.decode(ARGV[1])
local keep = tonumber(ARGV[2])
local expiry = tonumber(ARGV[3])
if type(record) ~= 'table' or type(record.gameId) ~= 'string' or record.gameId == ''
  or not keep or keep < 1 or keep > 100000000000000 or math.floor(keep) ~= keep or not string.match(ARGV[2], '^[1-9]%d*$')
  or not expiry or expiry < 1 or expiry > 100000000000000 or math.floor(expiry) ~= expiry or not string.match(ARGV[3], '^[1-9]%d*$') then
  return redis.error_reply('invalid arguments')
end
if not redis.call('SET', KEYS[2], record.gameId, 'NX', 'PXAT', ARGV[3]) then return 'codeTaken' end
redis.call('SET', KEYS[1], ARGV[1], 'PXAT', ARGV[2])
return 'ok'
`;

const byCodeScript = `
if #KEYS ~= 1 or not ARGV[1] or ARGV[1] == '' then return redis.error_reply('invalid arguments') end
local id = redis.call('GET', KEYS[1])
if not id then return nil end
local record = redis.call('GET', ARGV[1] .. id)
return {id, record or false}
`;

const putScript = `
local record = cjson.decode(ARGV[1])
local keep = tonumber(ARGV[2])
if type(record) ~= 'table' or type(record.version) ~= 'number' or record.version % 1 ~= 0
  or not keep or keep < 1 or keep > 100000000000000 or math.floor(keep) ~= keep
  or not string.match(ARGV[2], '^[1-9]%d*$') then return redis.error_reply('invalid arguments') end
local current = redis.call('GET', KEYS[1])
if not current or cjson.decode(current).version ~= record.version - 1 then return 'conflict' end
redis.call('SET', KEYS[1], ARGV[1], 'PXAT', ARGV[2])
return 'ok'
`;

const deleteScript = `
local version = tonumber(ARGV[1])
if not version or version % 1 ~= 0 or not ARGV[2] or ARGV[2] == '' or not ARGV[3] or ARGV[3] == '' then
  return redis.error_reply('invalid arguments')
end
local current = redis.call('GET', KEYS[1])
if not current then return 'conflict' end
local record = cjson.decode(current)
if record.version ~= version then return 'conflict' end
if type(record.code) ~= 'string' or record.code == '' then return redis.error_reply('invalid record') end
local codeKey = ARGV[2] .. record.code
local id = redis.call('GET', codeKey)
redis.call('DEL', KEYS[1])
if id == ARGV[3] then redis.call('DEL', codeKey) end
return 'ok'
`;

const incrementScript = `
local ttl = tonumber(ARGV[1])
if not ttl or ttl < 1 or ttl > 1000000000 or math.floor(ttl) ~= ttl
  or not string.match(ARGV[1], '^[1-9]%d*$') then return redis.error_reply('invalid arguments') end
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return count
`;

function validateExpiry(value: number, max: number): void {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > max ||
    !/^[1-9]\d*$/.test(String(value))
  )
    throw new Error("Invalid expiry");
}

const gamePrefix = "friends:game:";
const codePrefix = "friends:code:";
const ratePrefix = "friends:rl:";

const nonnegative = z.number().int().nonnegative().safe();
const positive = z.number().int().positive().safe();
const playerSchema = z.object({
  animal: z.enum(animals),
  secretHash: z.string().regex(/^[a-f0-9]{64}$/),
});
const colorsSchema = z.object({ w: z.boolean(), b: z.boolean() });
const recordSchema = z.object({
  gameId: z.string().min(1),
  code: z.string().regex(/^\d{6}$/),
  createdAt: nonnegative,
  expiresAt: positive,
  status: z.enum(["waiting", "playing", "over"]),
  round: positive,
  players: z.object({ w: playerSchema, b: playerSchema.optional() }),
  moves: z.array(z.string().regex(/^[a-h][1-8][a-h][1-8][qrbn]?$/)),
  turnStartedAt: nonnegative.optional(),
  drawOffer: z.object({ by: z.enum(["w", "b"]), ply: nonnegative }).optional(),
  drawBlockedUntilPly: z.object({ w: nonnegative, b: nonnegative }),
  result: z
    .object({
      winner: z.enum(["w", "b", "draw"]),
      reason: z.enum([
        "checkmate",
        "stalemate",
        "threefold",
        "fifty-move",
        "insufficient",
        "resign",
        "timeout",
        "agreed",
      ]),
    })
    .optional(),
  endedAt: nonnegative.optional(),
  rematch: colorsSchema,
  left: colorsSchema,
  version: positive,
});
const unavailable = () => new Error("friend store unavailable");

export function createUpstashStore({
  url,
  token,
  fetch: fetchCommand = globalThis.fetch,
}: {
  url: string;
  token: string;
  fetch?: typeof globalThis.fetch;
}): FriendStore {
  async function command(args: (string | number)[]): Promise<unknown> {
    try {
      const response = await fetchCommand(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(args),
      });
      if (!response.ok) throw unavailable();
      const body: unknown = await response.json();
      if (
        !body ||
        typeof body !== "object" ||
        !("result" in body) ||
        "error" in body
      )
        throw unavailable();
      return body.result;
    } catch {
      throw unavailable();
    }
  }
  function record(value: unknown): FriendRecord | undefined {
    if (value === null) return undefined;
    try {
      if (typeof value !== "string") throw unavailable();
      const parsed = recordSchema.parse(JSON.parse(value));
      if (
        parsed.expiresAt < parsed.createdAt ||
        (parsed.status === "playing" &&
          (!parsed.players.b || parsed.turnStartedAt === undefined)) ||
        (parsed.status === "over" &&
          (!parsed.result || parsed.endedAt === undefined))
      )
        throw unavailable();
      const chess = new Chess();
      for (const move of parsed.moves) {
        const accepted = chess.move({
          from: move.slice(0, 2),
          to: move.slice(2, 4),
          ...(move.length === 5 ? { promotion: move[4] } : {}),
        });
        if (
          `${accepted.from}${accepted.to}${accepted.promotion ?? ""}` !== move
        )
          throw unavailable();
      }
      return parsed;
    } catch {
      throw unavailable();
    }
  }

  async function outcome<T extends "codeTaken" | "conflict">(
    args: (string | number)[],
    failure: T,
  ): Promise<"ok" | T> {
    const result = await command(args);
    if (result !== "ok" && result !== failure) throw unavailable();
    return result === "ok" ? "ok" : failure;
  }
  return {
    async get(gameId) {
      return record(await command(["GET", gamePrefix + gameId]));
    },
    async byCode(code) {
      const result = await command([
        "EVAL",
        byCodeScript,
        1,
        codePrefix + code,
        gamePrefix,
      ]);
      if (result === null) return undefined;
      if (
        !Array.isArray(result) ||
        result.length !== 2 ||
        typeof result[0] !== "string" ||
        result[0].length === 0
      )
        throw unavailable();
      const found = record(result[1] === false ? null : result[1]);
      if (found && (found.gameId !== result[0] || found.code !== code))
        throw unavailable();
      return { gameId: result[0], ...(found ? { record: found } : {}) };
    },
    async create(value, keepUntil) {
      validateExpiry(keepUntil, 100000000000000);
      validateExpiry(value.expiresAt, 100000000000000);
      return outcome(
        [
          "EVAL",
          createScript,
          2,
          gamePrefix + value.gameId,
          codePrefix + value.code,
          JSON.stringify(value),
          keepUntil,
          value.expiresAt,
        ],
        "codeTaken",
      );
    },
    async put(value, keepUntil) {
      validateExpiry(keepUntil, 100000000000000);
      return outcome(
        [
          "EVAL",
          putScript,
          1,
          gamePrefix + value.gameId,
          JSON.stringify(value),
          keepUntil,
        ],
        "conflict",
      );
    },
    async deleteIfVersion(gameId, version) {
      return outcome(
        [
          "EVAL",
          deleteScript,
          1,
          gamePrefix + gameId,
          version,
          codePrefix,
          gameId,
        ],
        "conflict",
      );
    },
    async peek(key) {
      const result = await command(["GET", ratePrefix + key]);
      if (result === null) return 0;
      if (typeof result !== "string" || !/^(0|[1-9]\d*)$/.test(result))
        throw unavailable();
      const count = Number(result);
      if (!Number.isSafeInteger(count)) throw unavailable();
      return count;
    },
    async increment(key, ttlSeconds) {
      validateExpiry(ttlSeconds, 1000000000);
      const result = await command([
        "EVAL",
        incrementScript,
        1,
        ratePrefix + key,
        ttlSeconds,
      ]);
      if (
        typeof result !== "number" ||
        !Number.isSafeInteger(result) ||
        result < 1
      )
        throw unavailable();
      return result;
    },
  };
}
