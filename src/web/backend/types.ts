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
export type ParentStatus = {
  pinSet: boolean;
  unlocked: boolean;
  setup: boolean;
  retryAfterMs: number;
};
export type BrainSettings = {
  enabled: boolean;
  baseUrl: string;
  apiKey?: string;
  model: string;
  timeoutMs: number;
};
export type ModelList = {
  connected: boolean;
  models: string[];
  suggested: string;
};
export type BrainTest = RephraseResult & { elapsedMs: number };
export type BrainStatus = {
  enabled: boolean;
  paused: boolean;
  timeoutMs: number;
};
export type TabletSettings = {
  enabled: boolean;
  changing: boolean;
  failed: boolean;
  devices: { url: string; qr: string }[];
};

export type LibraryClient = {
  listProfiles: () => Promise<Profile[]>;
  createProfile: (
    profile: Pick<ProfileSettings, "name" | "avatar"> &
      Partial<ProfileSettings>,
  ) => Promise<Profile>;
  updateProfile: (
    id: string,
    patch: Partial<ProfileSettings>,
  ) => Promise<Profile>;
  preferences: (
    id: string,
    patch: Partial<Pick<ProfileSettings, "soundOn" | "voiceOn">>,
  ) => Promise<Profile>;
  deleteProfile: (id: string) => Promise<void>;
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

export type ParentClient = {
  status: () => Promise<ParentStatus>;
  pin: (pin: string, confirm: string) => Promise<unknown>;
  unlock: (pin: string) => Promise<unknown>;
  finishSetup: () => Promise<unknown>;
  coach: () => Promise<BrainSettings & { paused: boolean; hasApiKey: boolean }>;
  updateCoach: (settings: BrainSettings) => Promise<unknown>;
  testCoach: (settings: BrainSettings) => Promise<BrainTest>;
  models: (settings: BrainSettings) => Promise<ModelList>;
  data: () => Promise<{ dataFolder: string }>;
  network: () => Promise<TabletSettings>;
  updateNetwork: (enabled: boolean) => Promise<unknown>;
  reset: (confirm: string) => Promise<unknown>;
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
  parent: ParentClient;
  coach: CoachClient;
  network: () => Promise<{
    showBanner: boolean;
    devices: { url: string; qr: string }[];
  }>;
  friends: FriendsClient;
  capabilities: { profiles: boolean; friends: boolean };
};
