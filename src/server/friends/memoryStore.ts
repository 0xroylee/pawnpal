import type {
  Color,
  FriendRecord,
  SignalReport,
} from "../../shared/friends/types.ts";
import { expired } from "./friendGame.ts";
import { signalReportSchema } from "./schemas.ts";
import type { FriendStore } from "./store.ts";

export function memoryStore(now: (gameId?: string) => number): FriendStore {
  const records = new Map<
    string,
    { record: FriendRecord; keepUntil: number }
  >();
  const codes = new Map<string, { gameId: string; expiresAt: number }>();
  const counters = new Map<string, { count: number; expiresAt: number }>();
  const signals = new Map<
    string,
    Map<
      number,
      Partial<Record<Color, { report: SignalReport; expiresAt: number }>>
    >
  >();

  function expireSignals(gameId: string, at: number) {
    const rounds = signals.get(gameId);
    if (!rounds) return;
    for (const [round, slots] of rounds) {
      for (const color of ["w", "b"] as const) {
        if (slots[color] && at >= slots[color].expiresAt) delete slots[color];
      }
      if (!slots.w && !slots.b) rounds.delete(round);
    }
    if (rounds.size === 0) signals.delete(gameId);
  }

  function readRecord(gameId: string, at?: number): FriendRecord | undefined {
    const entry = records.get(gameId);
    if (!entry) return undefined;
    if ((at ?? now(gameId)) >= entry.keepUntil) {
      records.delete(gameId);
      return undefined;
    }
    return structuredClone(entry.record);
  }
  function readCode(code: string, at?: number) {
    const entry = codes.get(code);
    if (!entry) return undefined;
    if ((at ?? now(entry.gameId)) >= entry.expiresAt) {
      codes.delete(code);
      return undefined;
    }
    return entry;
  }
  function readCounter(key: string) {
    const entry = counters.get(key);
    if (!entry) return undefined;
    if (now() >= entry.expiresAt) {
      counters.delete(key);
      return undefined;
    }
    return entry;
  }
  return {
    async get(gameId) {
      return readRecord(gameId);
    },
    async putSignal(gameId, { round, color, report, ttlMs }) {
      if (
        !Number.isSafeInteger(ttlMs) ||
        ttlMs < 1 ||
        ttlMs > 100000000000000 ||
        !/^[1-9]\d*$/.test(String(ttlMs))
      )
        throw new Error("Invalid expiry");
      const at = now(gameId);
      expireSignals(gameId, at);
      const record = readRecord(gameId, at);
      // Match Lua: record, arguments, round, status, expiry, report, then ordering.
      if (!record) return "no-record";
      if (
        !Number.isSafeInteger(record.round) ||
        record.round < 1 ||
        !["waiting", "playing", "over"].includes(record.status) ||
        (record.status === "playing" &&
          (!Number.isSafeInteger(record.turnStartedAt) ||
            record.turnStartedAt! < 0))
      )
        return "bad-record";
      const receipt =
        report !== null && typeof report === "object" ? report.at : 0;
      if (!Number.isFinite(round) || !Number.isFinite(receipt))
        throw new Error("friend store unavailable");
      if (record.round !== round) return "wrong-round";
      if (record.status !== "playing") return "not-playing";
      if (expired(record, receipt)) return "expired";
      const parsed = signalReportSchema.safeParse(report);
      if (!parsed.success) throw new Error("friend store unavailable");
      const old = signals.get(gameId)?.get(round)?.[color]?.report;
      if (old && signalReportSchema.safeParse(old).success) {
        if (old.at > report.at) return "older";
        if (old.at === report.at) return "tie";
      }
      const rounds = signals.get(gameId) ?? new Map();
      const slots = rounds.get(round) ?? {};
      slots[color] = { report: parsed.data, expiresAt: at + ttlMs };
      rounds.set(round, slots);
      signals.set(gameId, rounds);
      return "stored";
    },
    async getWithSignals(gameId) {
      const at = now(gameId);
      expireSignals(gameId, at);
      const record = readRecord(gameId, at);
      if (!record) return undefined;
      const slots = signals.get(gameId)?.get(record.round);
      const result: Partial<Record<Color, SignalReport>> = {};
      for (const color of ["w", "b"] as const) {
        const report = slots?.[color]?.report;
        if (signalReportSchema.safeParse(report).success)
          result[color] = structuredClone(report);
      }
      return { record, signals: result };
    },
    async byCode(code) {
      const gameId = codes.get(code)?.gameId;
      if (!gameId) return undefined;
      const at = now(gameId);
      const entry = readCode(code, at);
      if (!entry) return undefined;
      const record = readRecord(entry.gameId, at);
      return { gameId: entry.gameId, ...(record ? { record } : {}) };
    },
    async create(record, keepUntil) {
      if (readCode(record.code)) return "codeTaken";
      records.set(record.gameId, {
        record: structuredClone(record),
        keepUntil,
      });
      codes.set(record.code, {
        gameId: record.gameId,
        expiresAt: record.expiresAt,
      });
      return "ok";
    },
    async put(record, keepUntil) {
      const current = readRecord(record.gameId);
      if (!current || current.version !== record.version - 1) return "conflict";
      records.set(record.gameId, {
        record: structuredClone(record),
        keepUntil,
      });
      return "ok";
    },
    async deleteIfVersion(gameId, version) {
      const at = now(gameId);
      const current = readRecord(gameId, at);
      if (!current || current.version !== version) return "conflict";
      records.delete(gameId);
      if (
        codes.get(current.code)?.gameId === gameId &&
        readCode(current.code, at)
      )
        codes.delete(current.code);
      return "ok";
    },
    async peek(key) {
      return readCounter(key)?.count ?? 0;
    },
    async increment(key, ttlSeconds) {
      const entry = readCounter(key);
      if (entry) return ++entry.count;
      counters.set(key, { count: 1, expiresAt: now() + ttlSeconds * 1000 });
      return 1;
    },
  };
}
