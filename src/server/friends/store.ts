import type { FriendRecord } from "../../shared/friends/types.ts";

export type FriendStore = {
  get(gameId: string): Promise<FriendRecord | undefined>;
  byCode(
    code: string,
  ): Promise<{ gameId: string; record?: FriendRecord } | undefined>;
  create(record: FriendRecord, keepUntil: number): Promise<"ok" | "codeTaken">;
  put(record: FriendRecord, keepUntil: number): Promise<"ok" | "conflict">;
  deleteIfVersion(gameId: string, version: number): Promise<"ok" | "conflict">;
  peek(key: string): Promise<number>;
  increment(key: string, ttlSeconds: number): Promise<number>;
};
