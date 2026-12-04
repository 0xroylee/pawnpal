/*
 * This adapter relies on a single-node Redis where scripts may touch keys not
 * listed in KEYS. Upstash serves one node per database; this is unverified
 * offline and the owner checks it at the first deploy.
 */
import { z } from "zod";
import { Chess } from "chess.js";
import { animals } from "../../shared/friends/types.ts";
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
const gameIdSchema = z.string().regex(/^[a-f0-9]{32}$/);
const recordSchema = z.object({
  gameId: gameIdSchema,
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
// Cross-field consistency of the store's own writes is outside the decode contract.
function recordFor(id: string, code?: string) {
  return recordSchema.superRefine((record, ctx) => {
    let valid =
      record.gameId === id &&
      (code === undefined || record.code === code) &&
      record.expiresAt >= record.createdAt &&
      (record.status !== "playing" ||
        (record.players.b !== undefined &&
          record.turnStartedAt !== undefined)) &&
      (record.status !== "over" ||
        (record.result !== undefined && record.endedAt !== undefined));
    try {
      const chess = new Chess();
      for (const move of record.moves) {
        const accepted = chess.move({
          from: move.slice(0, 2),
          to: move.slice(2, 4),
          ...(move.length === 5 ? { promotion: move[4] } : {}),
        });
        if (
          `${accepted.from}${accepted.to}${accepted.promotion ?? ""}` !== move
        )
          valid = false;
      }
    } catch {
      valid = false;
    }
    if (!valid)
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Invalid record" });
  });
}

function gameReply(id: string, code?: string) {
  return z
    .string()
    .transform((value, ctx) => {
      try {
        const parsed = recordFor(id, code).safeParse(JSON.parse(value));
        if (parsed.success) return parsed.data;
      } catch {
        // Invalid JSON is handled like any other invalid record.
      }
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Invalid record" });
      return z.NEVER;
    })
    .nullable();
}

function codeReply(code: string) {
  return z
    .tuple([gameIdSchema, z.union([z.literal(false), z.string()])])
    .superRefine(([id, value], ctx) => {
      if (value !== false && !gameReply(id, code).safeParse(value).success)
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Invalid record",
        });
    })
    .transform(([id, value]) => ({
      gameId: id,
      ...(value === false ? {} : { record: gameReply(id, code).parse(value)! }),
    }))
    .nullable();
}

function outcomeReply<T extends "codeTaken" | "conflict">(failure: T) {
  return z.union([z.literal("ok"), z.literal(failure)]);
}

const envelope = z
  .object({ result: z.unknown() })
  .passthrough()
  .refine(
    (body) => Object.hasOwn(body, "result") && !Object.hasOwn(body, "error"),
  );
const countReply = z
  .string()
  .regex(/^(0|[1-9]\d*)$/)
  .transform(Number)
  .refine(Number.isSafeInteger)
  .nullable();
const incrementReply = positive;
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
      const parsed = envelope.safeParse(await response.json());
      if (!parsed.success) throw unavailable();
      return parsed.data.result;
    } catch {
      throw unavailable();
    }
  }
  async function reply<T>(
    args: (string | number)[],
    schema: z.ZodType<T>,
  ): Promise<T> {
    try {
      const parsed = schema.safeParse(await command(args));
      if (!parsed.success) throw unavailable();
      return parsed.data;
    } catch {
      throw unavailable();
    }
  }
  return {
    async get(gameId) {
      return (
        (await reply(["GET", gamePrefix + gameId], gameReply(gameId))) ??
        undefined
      );
    },
    async byCode(code) {
      return (
        (await reply(
          ["EVAL", byCodeScript, 1, codePrefix + code, gamePrefix],
          codeReply(code),
        )) ?? undefined
      );
    },
    async create(value, keepUntil) {
      validateExpiry(keepUntil, 100000000000000);
      validateExpiry(value.expiresAt, 100000000000000);
      return reply(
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
        outcomeReply("codeTaken"),
      );
    },
    async put(value, keepUntil) {
      validateExpiry(keepUntil, 100000000000000);
      return reply(
        [
          "EVAL",
          putScript,
          1,
          gamePrefix + value.gameId,
          JSON.stringify(value),
          keepUntil,
        ],
        outcomeReply("conflict"),
      );
    },
    async deleteIfVersion(gameId, version) {
      return reply(
        [
          "EVAL",
          deleteScript,
          1,
          gamePrefix + gameId,
          version,
          codePrefix,
          gameId,
        ],
        outcomeReply("conflict"),
      );
    },
    async peek(key) {
      return (await reply(["GET", ratePrefix + key], countReply)) ?? 0;
    },
    async increment(key, ttlSeconds) {
      validateExpiry(ttlSeconds, 1000000000);
      return reply(
        ["EVAL", incrementScript, 1, ratePrefix + key, ttlSeconds],
        incrementReply,
      );
    },
  };
}
