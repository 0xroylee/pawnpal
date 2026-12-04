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

async function request<T>(path: string, body?: object): Promise<T> {
  let response: Response;
  try {
    response = await fetch(
      `/api/friends/${path}`,
      body === undefined
        ? undefined
        : {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          },
    );
  } catch {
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
  createInvite: (animal) => request("invites", { animal }),
  lookup: (code) => request(invitePath(code)),
  join: (code, animal) => request(`${invitePath(code)}/join`, { animal }),
  cancel: (code, secret) => request(`${invitePath(code)}/cancel`, { secret }),
  state: (id, secret) =>
    request(`${gamePath(id)}?secret=${encodeURIComponent(secret)}`),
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
  move: (id, { secret, round, ply, uci }) =>
    request(`${gamePath(id)}/moves`, { secret, round, ply, uci }),
  draw: (id, { secret, round, ply, action }) =>
    request(`${gamePath(id)}/draw`, { secret, round, ply, action }),
  resign: (id, { secret, round }) =>
    request(`${gamePath(id)}/resign`, { secret, round }),
  rematch: (id, { secret, round }) =>
    request(`${gamePath(id)}/rematch`, { secret, round }),
  leave: (id, { secret, round }) =>
    request(`${gamePath(id)}/leave`, { secret, round }),
};
