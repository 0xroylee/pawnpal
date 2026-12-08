import type { GameView } from "../../shared/friends/types.js";
import type { FriendsClient } from "../backend/types.js";

export class FriendsError extends Error {
  constructor(
    readonly status: number,
    readonly reason: string,
    readonly view?: GameView,
  ) {
    super(`Friend request failed (${status}): ${reason}`);
  }
}

async function request<T>(
  path: string,
  body?: object,
  signal?: AbortSignal,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(
      `/api/friends/${path}`,
      body === undefined
        ? { signal }
        : {
            signal,
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          },
    );
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new FriendsError(0, "network");
  }
  if (!response.ok) {
    const data: unknown = await response.json().catch(() => undefined);
    const value = typeof data === "object" && data !== null ? data : {};
    const reason =
      "error" in value && typeof value.error === "string"
        ? value.error
        : response.status === 409
          ? "conflict"
          : "unknown";
    const view = "gameId" in value ? (value as GameView) : undefined;
    throw new FriendsError(response.status, reason, view);
  }
  if (response.status === 204) return undefined as T;
  try {
    return (await response.json()) as T;
  } catch {
    throw new FriendsError(response.status, "invalid-response");
  }
}

const gamePath = (gameId: string) => `games/${encodeURIComponent(gameId)}`;
const invitePath = (code: string) => `invites/${encodeURIComponent(code)}`;

export const friendsClient: FriendsClient = {
  createInvite: (animal, signal) => request("invites", { animal }, signal),
  lookup: (code, signal) => request(invitePath(code), undefined, signal),
  join: (code, animal, signal) =>
    request(`${invitePath(code)}/join`, { animal }, signal),
  cancel: (code, secret, signal) =>
    request(`${invitePath(code)}/cancel`, { secret }, signal),
  state: (id, secret, signal) =>
    request(
      `${gamePath(id)}?secret=${encodeURIComponent(secret)}`,
      undefined,
      signal,
    ),
  signal: (id, input, signal) =>
    request(`${gamePath(id)}/signal`, input, signal),
  events: async (id, secret, onState, onError) => {
    let stream: EventSource;
    try {
      stream = new EventSource(
        `/api/friends/${gamePath(id)}/events?secret=${encodeURIComponent(secret)}`,
      );
    } catch {
      throw new FriendsError(0, "network");
    }
    stream.addEventListener("state", (event: MessageEvent<string>) => {
      let view: GameView;
      try {
        view = JSON.parse(event.data) as GameView;
      } catch {
        stream.close();
        onError();
        return;
      }
      onState(view);
    });
    stream.onerror = () => {
      stream.close();
      onError();
    };
    return stream;
  },
  move: (id, { secret, round, ply, uci }, signal) =>
    request(`${gamePath(id)}/moves`, { secret, round, ply, uci }, signal),
  draw: (id, { secret, round, ply, action }, signal) =>
    request(`${gamePath(id)}/draw`, { secret, round, ply, action }, signal),
  resign: (id, { secret, round }, signal) =>
    request(`${gamePath(id)}/resign`, { secret, round }, signal),
  rematch: (id, { secret, round }, signal) =>
    request(`${gamePath(id)}/rematch`, { secret, round }, signal),
  leave: (id, { secret, round }, signal) =>
    request(`${gamePath(id)}/leave`, { secret, round }, signal),
};
