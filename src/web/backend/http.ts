import type {
  Backend,
  BrainSettings,
  BrainStatus,
  BrainTest,
  Health,
  ModelList,
  ParentStatus,
  TabletSettings,
} from "./types.js";
import type {
  GamePage,
  LevelSuggestion,
  Profile,
  ProfileStats,
  SavedGame,
} from "../../shared/game/library.js";
import type { RephraseResult } from "../../shared/coach/types.js";
import type { Badge } from "../../shared/game/rewards.js";

export class ApiError extends Error {
  constructor(readonly status: number) {
    super(`Pawnpal returned HTTP ${status}`);
  }
}

async function request<T>(
  path: string,
  method = "GET",
  value?: unknown,
): Promise<T> {
  const response = await fetch(`/api/${path}`, {
    method,
    ...(value === undefined
      ? {}
      : {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(value),
        }),
  });
  if (!response.ok) throw new ApiError(response.status);
  return (response.status === 204 ? undefined : await response.json()) as T;
}

function friendsUnavailable(): Promise<never> {
  return Promise.reject(new Error("Friend play is unavailable"));
}

export const httpBackend: Backend = {
  health: () =>
    fetch("/api/health").then((response) => response.json() as Promise<Health>),
  library: {
    listProfiles: () => request<Profile[]>("profiles"),
    createProfile: (profile) => request<Profile>("profiles", "POST", profile),
    updateProfile: (id, patch) =>
      request<Profile>(`profiles/${id}`, "PATCH", patch),
    preferences: (id, patch) =>
      request<Profile>(`profiles/${id}/preferences`, "PATCH", patch),
    deleteProfile: (id) => request<void>(`profiles/${id}`, "DELETE"),
    startGame: (profileId, state, replaceActiveGameId) =>
      request<SavedGame>("games", "POST", {
        profileId,
        state,
        replaceActiveGameId,
      }),
    getGame: (id) => request<SavedGame>(`games/${id}`),
    saveGame: (id, revision, state) =>
      state.result
        ? request<SavedGame>(`games/${id}/finish`, "POST", { revision, state })
        : request<SavedGame>(`games/${id}`, "PUT", { revision, state }),
    listGames: (id, cursor) =>
      request<GamePage>(
        `profiles/${id}/games${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
      ),
    stats: (id) => request<ProfileStats>(`profiles/${id}/stats`),
    badges: (id) => request<Badge[]>(`profiles/${id}/badges`),
    suggestion: (id) =>
      request<LevelSuggestion | null>(`profiles/${id}/suggestion`),
    respond: (profileId, id, response) =>
      request<Profile>(`profiles/${profileId}/suggestion`, "POST", {
        id,
        response,
      }),
  },
  parent: {
    status: () => request<ParentStatus>("parent/status"),
    pin: (pin, confirm) => request("parent/pin", "POST", { pin, confirm }),
    unlock: (pin) => request("parent/unlock", "POST", { pin }),
    finishSetup: () => request("parent/settings/finish-setup", "POST"),
    coach: () =>
      request<BrainSettings & { paused: boolean; hasApiKey: boolean }>(
        "parent/settings/coach",
      ),
    updateCoach: (settings) =>
      request("parent/settings/coach", "PUT", settings),
    testCoach: (settings) =>
      request<BrainTest>("parent/settings/coach/test", "POST", settings),
    models: (settings) =>
      request<ModelList>("parent/settings/coach/models", "POST", settings),
    data: () => request<{ dataFolder: string }>("parent/settings/data"),
    network: () => request<TabletSettings>("parent/settings/network"),
    updateNetwork: (enabled) =>
      request("parent/settings/network", "PUT", { enabled }),
    reset: (confirm) => request("parent/settings/reset", "POST", { confirm }),
  },
  coach: {
    status: () => request<BrainStatus>("coach/status"),
    phrase(input, signal) {
      return fetch("/api/coach/rephrase", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
        signal,
      }).then((response) => {
        if (!response.ok) throw new ApiError(response.status);
        return response.json() as Promise<RephraseResult>;
      });
    },
  },
  network: () =>
    request<{ showBanner: boolean; devices: { url: string; qr: string }[] }>(
      "network",
    ),
  friends: {
    createInvite: friendsUnavailable,
    lookup: friendsUnavailable,
    join: friendsUnavailable,
    cancel: friendsUnavailable,
    state: friendsUnavailable,
    events: friendsUnavailable,
    move: friendsUnavailable,
    draw: friendsUnavailable,
    resign: friendsUnavailable,
    rematch: friendsUnavailable,
    leave: friendsUnavailable,
  },
  capabilities: { profiles: true, friends: false },
};
