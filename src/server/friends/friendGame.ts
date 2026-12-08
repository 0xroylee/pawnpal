import { createHash } from "node:crypto";
import { Chess, type Color, type Square } from "chess.js";
import type {
  Animal,
  FriendRecord,
  FriendResult,
  GameView,
} from "../../shared/friends/types.ts";
import { FriendFault } from "./fault.ts";

export type FriendDeps = {
  now: (gameId?: string) => number;
  random: (size: number) => Uint8Array;
};
type Action = { color: Color; round: number };
type PlyAction = Action & { ply: number };
export const MOVE_LIMIT_MS = 180000;
export const SIGNAL_TTL_MS = 300000;
const DAY_MS = 24 * 60 * 60 * 1000;
const other = (color: Color): Color => (color === "w" ? "b" : "w");
const hash = (secret: string) =>
  createHash("sha256").update(secret).digest("hex");
const mint = (deps: FriendDeps) => Buffer.from(deps.random(16)).toString("hex");
const conflict = (): never => {
  throw new FriendFault(409, "conflict");
};

function board(record: FriendRecord): Chess {
  const chess = new Chess();
  for (const uci of record.moves)
    chess.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      ...(uci.length === 5 ? { promotion: uci[4] } : {}),
    });
  return chess;
}
function checkRound(record: FriendRecord, action: Action) {
  if (action.round !== record.round) conflict();
}
function checkPly(record: FriendRecord, action: PlyAction) {
  checkRound(record, action);
  if (
    action.ply !== record.moves.length ||
    board(record).turn() !== action.color
  )
    conflict();
}
function playing(record: FriendRecord, deps: FriendDeps) {
  if (record.status !== "playing" || expired(record, deps.now(record.gameId)))
    conflict();
}
function end(
  record: FriendRecord,
  result: FriendResult,
  now: number,
): FriendRecord {
  const { drawOffer: _offer, ...rest } = record;
  void _offer;
  return { ...rest, status: "over", result, endedAt: now };
}

export function createInvite(
  animal: Animal,
  deps: FriendDeps & { code: string },
): { record: FriendRecord; secret: string } {
  const gameId = mint(deps);
  const secret = mint(deps);
  const now = deps.now();
  return {
    secret,
    record: {
      gameId,
      code: deps.code,
      createdAt: now,
      expiresAt: now + DAY_MS,
      status: "waiting",
      round: 1,
      players: { w: { animal, secretHash: hash(secret) } },
      moves: [],
      drawBlockedUntilPly: { w: 0, b: 0 },
      rematch: { w: false, b: false },
      left: { w: false, b: false },
      version: 1,
    },
  };
}
export function join(
  record: FriendRecord,
  animal: Animal,
  deps: FriendDeps,
): { record: FriendRecord; secret: string } {
  if (record.status !== "waiting") throw new FriendFault(409, "used");
  const secret = mint(deps);
  return {
    secret,
    record: {
      ...record,
      players: { ...record.players, b: { animal, secretHash: hash(secret) } },
      status: "playing",
      turnStartedAt: deps.now(record.gameId),
      version: record.version + 1,
    },
  };
}
export function expired(record: FriendRecord, now: number): boolean {
  return (
    record.status === "playing" &&
    record.turnStartedAt !== undefined &&
    now > record.turnStartedAt + MOVE_LIMIT_MS + 2000
  );
}
export function settleClock(
  record: FriendRecord,
  deps: FriendDeps,
): FriendRecord {
  const now = deps.now(record.gameId);
  if (!expired(record, now)) return record;
  return {
    ...end(
      record,
      { winner: other(board(record).turn()), reason: "timeout" },
      now,
    ),
    version: record.version + 1,
  };
}
export function applyMove(
  record: FriendRecord,
  action: PlyAction & { uci: string },
  deps: FriendDeps,
): FriendRecord {
  checkRound(record, action);
  if (
    action.ply === record.moves.length - 1 &&
    record.moves[action.ply] === action.uci &&
    action.color === (action.ply % 2 === 0 ? "w" : "b")
  )
    return record;
  checkPly(record, action);
  playing(record, deps);
  const chess = board(record);
  try {
    if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(action.uci)) throw new Error();
    const accepted = chess.move({
      from: action.uci.slice(0, 2) as Square,
      to: action.uci.slice(2, 4) as Square,
      ...(action.uci.length === 5 ? { promotion: action.uci[4] } : {}),
    });
    if (
      `${accepted.from}${accepted.to}${accepted.promotion ?? ""}` !== action.uci
    )
      throw new Error();
  } catch {
    throw new FriendFault(422, "illegal");
  }
  const now = deps.now(record.gameId);
  let next: FriendRecord = {
    ...record,
    moves: [...record.moves, action.uci],
    turnStartedAt: now,
    version: record.version + 1,
  };
  if (next.drawOffer && next.drawOffer.by !== action.color) {
    const { drawOffer, ...rest } = next;
    next = {
      ...rest,
      drawBlockedUntilPly: {
        ...next.drawBlockedUntilPly,
        [drawOffer.by]: next.moves.length + 6,
      },
    };
  }
  let result: FriendResult | undefined;
  if (chess.isCheckmate())
    result = { winner: action.color, reason: "checkmate" };
  else if (chess.isStalemate())
    result = { winner: "draw", reason: "stalemate" };
  else if (chess.isThreefoldRepetition())
    result = { winner: "draw", reason: "threefold" };
  else if (chess.isDrawByFiftyMoves())
    result = { winner: "draw", reason: "fifty-move" };
  else if (chess.isInsufficientMaterial())
    result = { winner: "draw", reason: "insufficient" };
  return result ? end(next, result, now) : next;
}
export function offerDraw(
  record: FriendRecord,
  action: PlyAction,
  deps: FriendDeps,
): FriendRecord {
  checkPly(record, action);
  playing(record, deps);
  if (record.drawOffer || action.ply < record.drawBlockedUntilPly[action.color])
    conflict();
  return {
    ...record,
    drawOffer: { by: action.color, ply: action.ply },
    version: record.version + 1,
  };
}
export function answerDraw(
  record: FriendRecord,
  action: PlyAction & { accept: boolean },
  deps: FriendDeps,
): FriendRecord {
  checkPly(record, action);
  playing(record, deps);
  const offer = record.drawOffer;
  if (!offer || offer.by === action.color) return conflict();
  if (action.accept)
    return {
      ...end(
        record,
        { winner: "draw", reason: "agreed" },
        deps.now(record.gameId),
      ),
      version: record.version + 1,
    };
  const { drawOffer: _offer, ...rest } = record;
  void _offer;
  return {
    ...rest,
    drawBlockedUntilPly: {
      ...record.drawBlockedUntilPly,
      [offer.by]: record.moves.length + 6,
    },
    version: record.version + 1,
  };
}
export function resign(
  record: FriendRecord,
  action: Action,
  deps: FriendDeps,
): FriendRecord {
  checkRound(record, action);
  playing(record, deps);
  return {
    ...end(
      record,
      { winner: other(action.color), reason: "resign" },
      deps.now(record.gameId),
    ),
    version: record.version + 1,
  };
}
export function requestRematch(
  record: FriendRecord,
  action: Action,
  deps: FriendDeps,
): FriendRecord {
  checkRound(record, action);
  if (record.status !== "over" || record.left.w || record.left.b) conflict();
  if (record.rematch[action.color]) return record;
  if (!record.rematch[other(action.color)])
    return {
      ...record,
      rematch: { ...record.rematch, [action.color]: true },
      version: record.version + 1,
    };
  const guest = record.players.b;
  if (!guest) return conflict();
  const {
    drawOffer: _offer,
    result: _result,
    endedAt: _endedAt,
    ...rest
  } = record;
  void _offer;
  void _result;
  void _endedAt;
  return {
    ...rest,
    status: "playing",
    round: record.round + 1,
    players: { w: guest, b: record.players.w },
    moves: [],
    turnStartedAt: deps.now(record.gameId),
    drawBlockedUntilPly: { w: 0, b: 0 },
    rematch: { w: false, b: false },
    version: record.version + 1,
  };
}
export function leave(
  record: FriendRecord,
  action: Action,
  _deps: FriendDeps,
): FriendRecord {
  void _deps;
  checkRound(record, action);
  if (record.status !== "over") conflict();
  if (record.left[action.color]) return record;
  return {
    ...record,
    left: { ...record.left, [action.color]: true },
    rematch: { ...record.rematch, [action.color]: false },
    version: record.version + 1,
  };
}
export function view(
  record: FriendRecord,
  color: Color,
  deps: FriendDeps,
): GameView {
  const chess = board(record);
  return {
    gameId: record.gameId,
    version: record.version,
    status: record.status,
    round: record.round,
    you: color,
    animals: {
      w: record.players.w.animal,
      ...(record.players.b ? { b: record.players.b.animal } : {}),
    },
    moves: [...record.moves],
    fen: chess.fen(),
    turn: chess.turn(),
    moveLimitMs: MOVE_LIMIT_MS,
    ...(record.status === "playing" && record.turnStartedAt !== undefined
      ? { deadlineAt: record.turnStartedAt + MOVE_LIMIT_MS }
      : {}),
    serverTime: deps.now(record.gameId),
    ...(record.drawOffer ? { drawOffer: { by: record.drawOffer.by } } : {}),
    canOfferDraw:
      record.status === "playing" &&
      chess.turn() === color &&
      !record.drawOffer &&
      record.moves.length >= record.drawBlockedUntilPly[color],
    ...(record.result ? { result: { ...record.result } } : {}),
    rematch: {
      you: record.rematch[color],
      other: record.rematch[other(color)],
    },
    otherLeft: record.left[other(color)],
  };
}
