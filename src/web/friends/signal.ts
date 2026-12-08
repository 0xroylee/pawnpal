import type { GameView, SignalReport } from "../../shared/friends/types.js";

export const SIGNAL_REPORT_MS = 5000;
export const SIGNAL_RETIRE_MS = 5000;
export const SIGNAL_LIVE_MS = 5000;
export const SIGNAL_STALE_MS = 12000;
export const SIGNAL_SLOW_MS = 1000;

export type FriendSignal = {
  level: "good" | "slow" | "reconnecting";
  rttMs?: number;
};

export function friendSignal(
  game: {
    view?: GameView;
    link: { kind: string };
    signal: { friend?: SignalReport };
  },
  m: { reconnecting: boolean },
): FriendSignal | undefined {
  const { view, link, signal } = game;
  const friend = signal.friend;
  if (
    !view ||
    view.status !== "playing" ||
    link.kind === "goneWithView" ||
    m.reconnecting ||
    !friend
  ) {
    return undefined;
  }
  const level =
    friend.link === "recovering" ||
    view.serverTime - friend.at > SIGNAL_STALE_MS
      ? "reconnecting"
      : friend.rttMs !== undefined && friend.rttMs >= SIGNAL_SLOW_MS
        ? "slow"
        : "good";
  return {
    level,
    ...(friend.rttMs === undefined ? {} : { rttMs: friend.rttMs }),
  };
}
