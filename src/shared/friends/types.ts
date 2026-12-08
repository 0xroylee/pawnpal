import type { Color } from "chess.js";
import type { MoveEnding } from "../game/types.ts";

export type { Color } from "chess.js";

export const animals = [
  "fox",
  "bear",
  "owl",
  "cat",
  "frog",
  "tiger",
  "panda",
  "rabbit",
  "penguin",
] as const;
export type Animal = (typeof animals)[number];
export type FriendEnding = MoveEnding | "resign" | "timeout" | "agreed";
export type FriendFaultReason =
  | "forbidden"
  | "not-found"
  | "used"
  | "conflict"
  | "illegal"
  | "rate-limit"
  | "unavailable";

export type FriendResult = {
  winner: Color | "draw";
  reason: FriendEnding;
};

export const SIGNAL_RTT_MAX_MS = 60000;
export type SignalReport = {
  at: number;
  link: "live" | "recovering";
  rttMs?: number;
};

export type FriendRecord = {
  gameId: string;
  code: string;
  createdAt: number;
  expiresAt: number;
  status: "waiting" | "playing" | "over";
  round: number;
  players: {
    w: { animal: Animal; secretHash: string };
    b?: { animal: Animal; secretHash: string };
  };
  moves: string[];
  turnStartedAt?: number;
  drawOffer?: { by: Color; ply: number };
  drawBlockedUntilPly: Record<Color, number>;
  result?: FriendResult;
  endedAt?: number;
  rematch: Record<Color, boolean>;
  left: Record<Color, boolean>;
  version: number;
};

export type GameView = {
  gameId: string;
  version: number;
  status: FriendRecord["status"];
  round: number;
  you: Color;
  animals: { w: Animal; b?: Animal };
  moves: string[];
  fen: string;
  turn: Color;
  moveLimitMs: 180000;
  deadlineAt?: number;
  serverTime: number;
  drawOffer?: { by: Color };
  canOfferDraw: boolean;
  result?: FriendResult;
  rematch: { you: boolean; other: boolean };
  otherLeft: boolean;
  otherSignal?: SignalReport;
};
