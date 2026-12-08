import type {
  Color,
  FriendRecord,
  SignalReport,
} from "../../shared/friends/types.ts";

export type SignalOutcome =
  | "stored"
  | "older"
  | "tie"
  | "no-record"
  | "bad-record"
  | "wrong-round"
  | "not-playing"
  | "expired";

export type FriendStore = {
  get(gameId: string): Promise<FriendRecord | undefined>;
  putSignal(
    gameId: string,
    write: { round: number; color: Color; report: SignalReport; ttlMs: number },
  ): Promise<SignalOutcome>;
  getWithSignals(
    gameId: string,
  ): Promise<
    | { record: FriendRecord; signals: Partial<Record<Color, SignalReport>> }
    | undefined
  >;
  byCode(
    code: string,
  ): Promise<{ gameId: string; record?: FriendRecord } | undefined>;
  create(record: FriendRecord, keepUntil: number): Promise<"ok" | "codeTaken">;
  put(record: FriendRecord, keepUntil: number): Promise<"ok" | "conflict">;
  deleteIfVersion(gameId: string, version: number): Promise<"ok" | "conflict">;
  peek(key: string): Promise<number>;
  increment(key: string, ttlSeconds: number): Promise<number>;
};
