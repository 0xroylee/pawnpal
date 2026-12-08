import type { Animal, GameView } from "../../shared/friends/types.js";
import type {
  RephraseRequestInput,
  RephraseResult,
} from "../../shared/coach/types.js";
import type {
  GamePage,
  LevelSuggestion,
  Profile,
  ProfileSettings,
  ProfileStats,
  SavedGame,
} from "../../shared/game/library.js";
import type { Badge } from "../../shared/game/rewards.js";
import type { GameState } from "../../shared/game/types.js";

export type Health = { dev?: boolean };
export type BrainStatus = {
  enabled: boolean;
  paused: boolean;
  timeoutMs: number;
};
export type LibraryClient = {
  listProfiles: () => Promise<Profile[]>;
  createProfile: (
    profile: Pick<ProfileSettings, "avatar"> &
      Partial<Pick<ProfileSettings, "level" | "soundOn" | "voiceOn">>,
  ) => Promise<Profile>;
  preferences: (
    id: string,
    patch: Partial<Pick<ProfileSettings, "soundOn" | "voiceOn">>,
  ) => Promise<Profile>;
  startGame: (
    profileId: string,
    state: GameState,
    replaceActiveGameId?: string,
  ) => Promise<SavedGame>;
  getGame: (id: string) => Promise<SavedGame>;
  saveGame: (
    id: string,
    revision: number,
    state: GameState,
  ) => Promise<SavedGame>;
  listGames: (id: string, cursor?: string) => Promise<GamePage>;
  stats: (id: string) => Promise<ProfileStats>;
  badges: (id: string) => Promise<Badge[]>;
  suggestion: (id: string) => Promise<LevelSuggestion | null>;
  respond: (
    profileId: string,
    id: number,
    response: "accepted" | "declined",
  ) => Promise<Profile>;
};

export type CoachClient = {
  status: () => Promise<BrainStatus>;
  phrase: (
    input: RephraseRequestInput,
    signal: AbortSignal,
  ) => Promise<RephraseResult>;
};

export type FriendGameRequest = { secret: string; round: number };
export type FriendsClient = {
  createInvite: (
    animal: Animal,
    signal?: AbortSignal,
  ) => Promise<{
    code: string;
    gameId: string;
    secret: string;
    view: GameView;
  }>;
  lookup: (
    code: string,
    signal?: AbortSignal,
  ) => Promise<{ hostAnimal: Animal }>;
  join: (
    code: string,
    animal: Animal,
    signal?: AbortSignal,
  ) => Promise<{ gameId: string; secret: string; view: GameView }>;
  cancel: (code: string, secret: string, signal?: AbortSignal) => Promise<void>;
  state: (
    gameId: string,
    secret: string,
    signal?: AbortSignal,
  ) => Promise<GameView>;
  signal: (
    gameId: string,
    input: FriendGameRequest & { link: "live" | "recovering"; rttMs?: number },
    signal?: AbortSignal,
  ) => Promise<void>;
  events: (
    gameId: string,
    secret: string,
    onState: (view: GameView) => void,
    onError: () => void,
  ) => Promise<EventSource>;
  move: (
    gameId: string,
    input: FriendGameRequest & { ply: number; uci: string },
    signal?: AbortSignal,
  ) => Promise<GameView>;
  draw: (
    gameId: string,
    input: FriendGameRequest & {
      ply: number;
      action: "offer" | "accept" | "decline";
    },
    signal?: AbortSignal,
  ) => Promise<GameView>;
  resign: (
    gameId: string,
    input: FriendGameRequest,
    signal?: AbortSignal,
  ) => Promise<GameView>;
  rematch: (
    gameId: string,
    input: FriendGameRequest,
    signal?: AbortSignal,
  ) => Promise<GameView>;
  leave: (
    gameId: string,
    input: FriendGameRequest,
    signal?: AbortSignal,
  ) => Promise<GameView>;
};

export type Backend = {
  health: () => Promise<Health>;
  library: LibraryClient;
  coach: CoachClient;
  network: () => Promise<{
    showBanner: boolean;
    devices: { url: string; qr: string }[];
  }>;
  friends: FriendsClient;
  capabilities: { profiles: boolean; friends: boolean };
};
