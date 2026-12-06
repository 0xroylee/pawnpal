import type { FriendRecord } from "../../shared/friends/types.ts";
import type { FriendStore } from "./store.ts";

export function memoryStore(now: (gameId?: string) => number): FriendStore {
  const records = new Map<
    string,
    { record: FriendRecord; keepUntil: number }
  >();
  const codes = new Map<string, { gameId: string; expiresAt: number }>();
  const counters = new Map<string, { count: number; expiresAt: number }>();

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
