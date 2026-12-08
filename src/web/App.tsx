import { FriendReviewScreen } from "./friends/FriendReviewScreen.js";
import { Home } from "lucide-react";
import { IconButton } from "./ui/IconButton.js";
import { FriendGameScreen } from "./friends/FriendGameScreen.js";
import { FriendResultScreen } from "./friends/FriendResultScreen.js";
import { JoinScreen } from "./friends/JoinScreen.js";
import { FriendJoinScreen } from "./friends/FriendJoinScreen.js";
import { GrownUpCheck } from "./friends/GrownUpCheck.js";
import { ShareInvite } from "./friends/ShareInvite.js";
import { FriendStartScreen } from "./friends/FriendStartScreen.js";
import { useFriendGame } from "./friends/useFriendGame.js";
import { Button } from "./ui/Button.js";
import { ButtonGroup } from "./ui/ButtonGroup.js";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import type { Color } from "chess.js";
import {
  defaultDifficulty,
  isDifficulty,
  type Difficulty,
} from "../shared/game/difficulty.js";
import type { Avatar, Profile, SavedGame } from "../shared/game/library.js";
import { EngineProvider } from "./engine/EngineProvider.js";
import { useEngine } from "./engine/useEngine.js";
import { useGrading } from "./game/useGrading.js";
import { useOpponent } from "./game/useOpponent.js";
import { gameReducer, initialGame } from "./game/reducer.js";
import { createGameSaver, type SaveStatus } from "./game/autosave.js";
import { library } from "./game/libraryClient.js";
import { parseStartParams } from "./dev/startParams.js";
import { replayAnalystFactory } from "./dev/replayAnalyst.js";
import {
  createSounds,
  selectMoveSound,
  soundStorageKey,
  type AudioContextLike,
  type Sounds,
} from "./sound/sounds.js";
import { GameScreen } from "./screens/GameScreen.js";
import { ReviewScreen } from "./screens/ReviewScreen.js";
import type { GameState } from "../shared/game/types.js";
import { starsForGame } from "../shared/game/rewards.js";
import { unlockReadAloud } from "./sound/readAloud.js";
import {
  AnimalPicker,
  ProfileCard,
  ProfileHistory,
  ProfilePicker,
} from "./screens/ProfileScreens.js";
import { playerLabels } from "./screens/playerLabels.js";
import { useSetupInfo } from "./screens/useSetupInfo.js";
import { Pip } from "./screens/Pip.js";
import { SetupScreen } from "./screens/SetupScreen.js";
import { levelSuggestionText } from "./screens/levelSuggestion.js";
import { t } from "./i18n/t.js";
import { safeStorage } from "./safeStorage.js";
import { useLocale } from "./i18n/useLocale.js";
import { LocalePicker } from "./screens/LocalePicker.js";
import { backend, type BrainStatus } from "./backend/index.js";

const guestLevelKey = "pawnpal.level";
const guestCarriedKey = "pawnpal.guestCarried";
const guestVoiceKey = "pawnpal.voiceOn";
const siteInstallHref = "/#install";

function storedSetting(key: string) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function App() {
  return (
    <EngineProvider>
      <AppContent />
    </EngineProvider>
  );
}

function FriendEntry({
  onHome,
  sounds,
  muted,
  onToggleSound,
}: {
  onHome: () => void;
  sounds: Sounds;
  muted: boolean;
  onToggleSound: () => void;
}) {
  const friend = useFriendGame(backend.friends, onHome);
  const [question, setQuestion] = useState({ first: 6, second: 6 });
  const current = friend.screen;
  switch (current.kind) {
    case "review":
      return (
        <FriendReviewScreen
          view={current.view}
          analyses={current.analyses}
          onDone={friend.reviewDone}
          onHome={friend.home}
        />
      );
    case "loading":
      return (
        <main className="pp-app pp-hero pp-friend-start">
          <IconButton
            className="pp-friend-start__home"
            label={t("friends.home")}
            onPress={friend.home}
          >
            <Home aria-hidden="true" />
          </IconButton>
          <Pip mood="thinking" className="pp-friend-start__pip" />
          <p role="status">
            {t(
              current.reconnecting ? "friends.reconnecting" : "coach.thinking",
            )}
          </p>
        </main>
      );
    case "check":
      return (
        <GrownUpCheck
          first={question.first}
          second={question.second}
          onBack={friend.back}
          onCorrect={friend.create}
          error={current.error}
          reconnecting={current.reconnecting}
        />
      );
    case "waiting":
      return (
        <ShareInvite
          code={current.code}
          gone={current.gone}
          reconnecting={current.reconnecting}
          error={Boolean(current.error)}
          onCancel={friend.cancel}
        />
      );
    case "code":
      return (
        <JoinScreen
          error={current.error}
          onBack={friend.back}
          onLookup={(code) => friend.lookup(code, true)}
          reconnecting={current.reconnecting}
        />
      );
    case "entryError":
      return (
        <main className="pp-app pp-hero">
          <p role="alert">
            {t(
              current.error.status === 429
                ? "friends.tooManyTries"
                : current.error.status === 409
                  ? "friends.codeUsed"
                  : current.error.status === 404
                    ? "friends.codeInvalid"
                    : "friends.error",
            )}
          </p>
          <Button kind="plain" onPress={friend.home}>
            {t("friends.home")}
          </Button>
        </main>
      );
    case "invite":
      return (
        <FriendJoinScreen
          host={current.host}
          animal={current.animal}
          joining={current.joining}
          reconnecting={current.reconnecting}
          onAnimal={friend.setAnimal}
          onJoin={friend.join}
          onHome={friend.home}
        />
      );
    case "playing":
    case "result":
      return (
        <>
          <FriendGameScreen
            view={current.view}
            signal={current.kind === "playing" ? current.signal : undefined}
            ended={current.kind === "result"}
            draw={current.kind === "playing" ? current.draw : "idle"}
            onDraw={friend.draw}
            resign={current.kind === "playing" ? current.resign : "idle"}
            onGiveUp={friend.giveUp}
            onKeepPlaying={friend.keepPlaying}
            onResign={friend.resign}
            onHome={friend.home}
            optimisticFen={
              current.kind === "playing" ? current.optimisticFen : undefined
            }
            clock={current.kind === "playing" ? current.clock : undefined}
            reconnecting={current.kind === "playing" && current.reconnecting}
            drawError={current.kind === "playing" && Boolean(current.error)}
            gone={current.kind === "playing" && current.gone}
            sounds={sounds}
            muted={muted}
            onToggleSound={onToggleSound}
            onMove={friend.sendMove}
          />
          {current.kind === "result" && (
            <FriendResultScreen
              view={current.view}
              onHome={friend.home}
              onRematch={friend.rematch}
              onReview={friend.review}
              rematch={current.rematch}
              gone={current.gone}
              reconnecting={current.reconnecting}
            />
          )}
        </>
      );
    case "start":
      return (
        <FriendStartScreen
          animal={current.animal}
          onAnimal={friend.setAnimal}
          onInvite={() => {
            setQuestion({
              first: 6 + Math.floor(Math.random() * 4),
              second: 6 + Math.floor(Math.random() * 4),
            });
            friend.check();
          }}
          onCode={friend.enterCode}
          onHome={friend.home}
        />
      );
    default: {
      const exhaustive: never = current;
      return exhaustive;
    }
  }
}

function AppContent() {
  const locale = useLocale();
  const [friendOpen, setFriendOpen] = useState(() => {
    if (!backend.capabilities.friends) return false;
    const params = new URLSearchParams(window.location.search);
    const id = params.get("game");
    return (
      params.has("invite") ||
      Boolean(id && storedSetting(`pawnpal.friend.${id}`))
    );
  });
  const closeFriend = useCallback(() => setFriendOpen(false), []);
  const [state, dispatch] = useReducer(gameReducer, undefined, initialGame);
  const {
    opponent: engine,
    analyst,
    build: engineBuild,
    initialize,
  } = useEngine();
  const starting = useRef(false);
  const [startingGame, setStartingGame] = useState(false);
  const [dev, setDev] = useState(false);
  const [menu, setMenu] = useState<
    "picker" | "animals" | "continue" | "setup" | "history" | "about"
  >(backend.capabilities.profiles ? "picker" : "setup");
  const [profiles, setProfiles] = useState<Profile[]>();
  const profileRequest = useRef(0);
  const refreshProfiles = useCallback(async (clearOnFailure = false) => {
    const request = ++profileRequest.current;
    try {
      const next = await library.listProfiles();
      if (request === profileRequest.current) setProfiles(next);
    } catch (error) {
      if (clearOnFailure && request === profileRequest.current)
        setProfiles(undefined);
      throw error;
    }
  }, []);
  const [profile, setProfile] = useState<Profile>();
  const [brain, setBrain] = useState<BrainStatus>();
  const [network, setNetwork] = useState<{
    showBanner: boolean;
    devices: { url: string; qr: string }[];
  }>({ showBanner: false, devices: [] });
  const [review, setReview] = useState<{
    state: GameState;
    stars?: number | null;
  }>();
  const [lastSave, setLastSave] = useState<SavedGame>();
  const [guestVoice, setGuestVoice] = useState(
    () => storedSetting(guestVoiceKey) === "true",
  );
  const [failed, setFailed] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>();
  const saver = useRef<ReturnType<typeof createGameSaver> | null>(null);
  const soundWrites = useRef(Promise.resolve());
  const soundChange = useRef(0);
  const voiceChange = useRef(0);
  const voiceOn = profile?.voiceOn ?? guestVoice;
  const sounds = useMemo(
    () =>
      createSounds({
        audio:
          typeof window.AudioContext === "function"
            ? () => new window.AudioContext() as unknown as AudioContextLike
            : undefined,
        storage: safeStorage(),
      }),
    [],
  );
  const [muted, setMuted] = useState(sounds.muted);
  const previousMoveCount = useRef(0);
  const previousResult = useRef(false);

  useEffect(() => sounds.subscribe(setMuted), [sounds]);
  useEffect(() => {
    const latestMove = state.history.at(-1);
    const newMove = state.history.length > previousMoveCount.current;
    previousMoveCount.current = state.history.length;
    if (latestMove && newMove) {
      sounds.play(
        selectMoveSound({
          isGameOver: Boolean(state.result),
          givesCheck: Boolean(state.checkSquare),
          isCapture: latestMove.san.includes("x"),
        }),
      );
    }
    const hasResult = Boolean(state.result);
    if (hasResult && !previousResult.current && !newMove) sounds.play("end");
    previousResult.current = hasResult;
  }, [sounds, state.checkSquare, state.history, state.result]);
  useEffect(() => {
    if (state.phase !== "setup") saver.current?.enqueue(state);
  }, [state]);

  const perform = useCallback(async (work: () => Promise<void>) => {
    if (starting.current) return;
    starting.current = true;
    setStartingGame(true);
    setFailed(false);
    try {
      await work();
    } catch {
      setFailed(true);
    } finally {
      starting.current = false;
      setStartingGame(false);
    }
  }, []);

  const attach = useCallback((game: SavedGame) => {
    setLastSave(game);
    saver.current = createGameSaver(game, setSaveStatus, setLastSave);
    setSaveStatus("saved");
    previousMoveCount.current = game.state.history.length;
    previousResult.current = Boolean(game.state.result);
    dispatch({ type: "RESTORE_GAME", saved: game.state });
  }, []);

  const startGame = useCallback(
    ({
      kidColor,
      fen,
      analyst,
      offerTryAgain,
      player,
      level = defaultDifficulty,
    }: {
      kidColor: Color | "random";
      fen?: string;
      analyst?: "replay";
      offerTryAgain?: boolean;
      player?: Profile;
      level?: Difficulty;
    }) =>
      perform(async () => {
        await initialize(
          analyst === "replay"
            ? { analyst: replayAnalystFactory() }
            : undefined,
        );
        const action = {
          type: "NEW_GAME",
          kidColor,
          fen,
          offerTryAgain,
          level,
        } as const;
        if (!player) {
          if (fen === undefined) {
            try {
              window.localStorage.setItem(guestLevelKey, String(level));
            } catch {
              /* The game can still start without storing the choice. */
            }
          }
          dispatch(action);
          return;
        }
        const newGame = gameReducer(initialGame(), action);
        const game = await library.startGame(
          player.id,
          newGame,
          player.activeGameId ?? undefined,
        );
        setProfile((current) =>
          current?.id === player.id
            ? { ...current, level: game.level }
            : current,
        );
        attach(game);
      }),
    [attach, initialize, perform],
  );

  useEffect(() => {
    let cancelled = false;
    const requests = profileRequest;
    void backend
      .health()
      .then(async (health) => {
        if (cancelled) return;
        setDev(health.dev === true);
        const startParams = parseStartParams(
          window.location.search,
          health.dev === true,
        );
        if (startParams) {
          await startGame({
            kidColor: startParams.color,
            fen: startParams.fen,
            analyst: startParams.analyst,
            offerTryAgain: startParams.offerTryAgain,
            level: startParams.level,
          });
          return;
        }
        if (!backend.capabilities.profiles) return;
        await refreshProfiles();
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    void backend.coach
      .status()
      .then((status) => {
        if (!cancelled) setBrain(status);
      })
      .catch(() => undefined);
    void backend
      .network()
      .then((status) => {
        if (!cancelled) setNetwork(status);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      requests.current++;
    };
  }, [startGame, refreshProfiles]);

  const screen = review
    ? "review"
    : state.phase !== "setup"
      ? state.result
        ? "result"
        : "game"
      : menu;
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [screen]);

  const selectedId = state.phase === "setup" ? profile?.id : undefined;
  const { suggestion, beatenLevels, suggestionAnswered } = useSetupInfo(
    selectedId,
    library,
  );

  useOpponent(state, dispatch, {
    engine,
  });
  useGrading(state, dispatch, { analyst });

  const selectProfile = (chosen: Profile) => {
    soundChange.current++;
    setProfile(chosen);
    sounds.setMuted(!chosen.soundOn, { persist: false });
    setFailed(false);
    setMenu(chosen.activeGameId ? "continue" : "setup");
  };
  const selectGuest = () => {
    soundChange.current++;
    sounds.setMuted(storedSetting(soundStorageKey) === "true", {
      persist: false,
    });
    setProfile(undefined);
    setFailed(false);
    setMenu("setup");
  };
  const picker = () => {
    if (!backend.capabilities.profiles) {
      selectGuest();
      return;
    }
    soundChange.current++;
    setProfile(undefined);
    setFailed(false);
    setMenu("picker");
    void refreshProfiles().catch(() => setFailed(true));
    void backend.coach
      .status()
      .then(setBrain)
      .catch(() => undefined);
    void backend
      .network()
      .then(setNetwork)
      .catch(() => undefined);
  };
  const createPlayer = (avatar: Avatar) => {
    void perform(async () => {
      const inherit = storedSetting(guestCarriedKey) !== "true";
      const level = Number(storedSetting(guestLevelKey));
      let created: Profile;
      try {
        created = await library.createProfile({
          avatar,
          ...(inherit && isDifficulty(level) ? { level } : {}),
          ...(inherit
            ? { soundOn: storedSetting(soundStorageKey) !== "true" }
            : {}),
        });
      } catch (error) {
        try {
          await refreshProfiles(true);
        } catch {
          // Keep the original create error.
        }
        throw error;
      }
      try {
        window.localStorage.setItem(guestCarriedKey, "true");
      } catch {
        /* The player is still available when storage is unavailable. */
      }
      profileRequest.current++;
      setProfiles((current) => [...(current ?? []), created]);
      selectProfile(created);
    });
  };
  const answerSuggestion = (response: "accepted" | "declined") => {
    if (!profile || !suggestion) return;
    void perform(async () => {
      const updated = await library.respond(
        profile.id,
        suggestion.id,
        response,
      );
      setProfile(updated);
      suggestionAnswered();
    });
  };
  const resume = () => {
    if (!profile?.activeGameId) return;
    if (voiceOn && locale === "en") unlockReadAloud();
    void perform(async () => {
      const game = await library.getGame(profile.activeGameId!);
      if (game.status !== "active") throw new Error("Game no longer active");
      await initialize();
      attach(game);
    });
  };
  const leaveGame = (destination: "home" | "playAgain" | "review") => {
    void perform(async () => {
      const writer = saver.current;
      if (writer) {
        writer.enqueue(state);
        if (!(await writer.flush())) return;
      }
      saver.current = null;
      setSaveStatus(undefined);
      setLastSave(undefined);
      dispatch({ type: "PLAY_AGAIN" });
      if (destination === "review") {
        setReview({ state, stars: starsForGame(state) });
      } else if (destination === "home") {
        picker();
      } else {
        setProfile((current) => current && { ...current, activeGameId: null });
        setMenu("setup");
      }
    });
  };
  const toggleSound = () => {
    const nextMuted = !sounds.muted;
    sounds.setMuted(nextMuted, { persist: !profile });
    if (profile) {
      const change = ++soundChange.current;
      soundWrites.current = soundWrites.current.then(async () => {
        try {
          await library.preferences(profile.id, { soundOn: !nextMuted });
        } catch {
          if (soundChange.current === change) {
            sounds.setMuted(!nextMuted, { persist: false });
          }
        }
      });
    }
  };
  const toggleVoice = () => {
    const enabled = !voiceOn;
    if (enabled && locale === "en") unlockReadAloud();
    if (!profile) {
      setGuestVoice(enabled);
      try {
        window.localStorage.setItem(guestVoiceKey, String(enabled));
      } catch {
        /* The toggle still takes effect. */
      }
      return;
    }
    const { id } = profile;
    const change = ++voiceChange.current;
    setProfile({ ...profile, voiceOn: enabled });
    soundWrites.current = soundWrites.current.then(async () => {
      try {
        await library.preferences(id, { voiceOn: enabled });
      } catch {
        if (voiceChange.current === change)
          setProfile((current) =>
            current?.id === id ? { ...current, voiceOn } : current,
          );
      }
    });
  };

  if (friendOpen && backend.capabilities.friends) {
    return (
      <FriendEntry
        onHome={closeFriend}
        sounds={sounds}
        muted={muted}
        onToggleSound={toggleSound}
      />
    );
  }
  if (review) {
    return (
      <ReviewScreen
        state={review.state}
        stars={review.stars}
        brain={brain}
        voiceOn={voiceOn}
        onToggleVoice={toggleVoice}
        onDone={() => {
          setReview(undefined);
          picker();
        }}
      />
    );
  }
  if (state.phase === "setup") {
    const navigation = backend.capabilities.profiles && (
      <div className="pp-library__actions">
        <Button
          kind="plain"
          size="compact"
          onPress={picker}
          disabled={startingGame}
        >
          {t("library.back")}
        </Button>
        {profile && (
          <Button
            kind="plain"
            size="compact"
            onPress={() => setMenu("history")}
            disabled={startingGame}
          >
            {t("library.history")}
          </Button>
        )}
      </div>
    );
    const levelPrompt = profile && suggestion && (
      <div className="pp-suggest">
        <Pip mood="cheering" />
        <p>{levelSuggestionText(suggestion)}</p>
        <div className="pp-library__actions">
          {(["accepted", "declined"] as const).map((response) => (
            <Button
              kind="secondary"
              size="compact"
              key={response}
              disabled={startingGame}
              onPress={() => answerSuggestion(response)}
            >
              {t(
                response === "accepted" ? "library.accept" : "library.decline",
              )}
            </Button>
          ))}
        </div>
      </div>
    );
    const error = failed && <p role="alert">{t("library.error")}</p>;

    if (menu === "about")
      return (
        <ProfileCard>
          <h1>{t("about.title")}</h1>
          <p>{t("about.stockfish")}</p>
          <p>{t("about.horsey")}</p>
          <a href="/licenses/horsey/LICENSE.md">{t("about.artLicense")}</a>
          <Button kind="plain" onPress={picker}>
            {t("library.back")}
          </Button>
        </ProfileCard>
      );
    if (menu === "animals" && profiles) {
      return (
        <AnimalPicker
          taken={profiles.map(({ avatar }) => avatar)}
          onPick={createPlayer}
          onBack={picker}
          busy={startingGame}
          failed={failed}
        />
      );
    }
    if (menu === "history" && profile) {
      return (
        <ProfileHistory
          profile={profile}
          label={
            playerLabels(profiles ?? [profile], (avatar) =>
              t(`library.avatar.${avatar}`),
            ).get(profile.id) ?? t(`library.avatar.${profile.avatar}`)
          }
          onBack={() => setMenu(profile.activeGameId ? "continue" : "setup")}
          onReview={async (id) => {
            if (voiceOn && locale === "en") unlockReadAloud();
            const { state, stars } = await library.getGame(id);
            setReview({ state, stars });
          }}
        />
      );
    }
    if (menu === "continue" && profile) {
      return (
        <main className="pp-app pp-hero">
          <Pip mood="happy" className="pp-hero__pip" />
          <h1>{t("library.continueTitle")}</h1>
          {levelPrompt}
          <ButtonGroup
            className="pp-library__actions pp-continue__actions"
            align="center"
          >
            <Button kind="primary" onPress={resume} disabled={startingGame}>
              {t("library.continue")}
            </Button>
            <Button
              kind="secondary"
              onPress={() => setMenu("setup")}
              disabled={startingGame}
            >
              {t("library.newGame")}
            </Button>
          </ButtonGroup>
          {error}
          {navigation}
        </main>
      );
    }
    if (menu === "setup") {
      const preferredLevel =
        profile?.level ?? Number(storedSetting(guestLevelKey));
      const level = isDifficulty(preferredLevel)
        ? preferredLevel
        : defaultDifficulty;
      return (
        <SetupScreen
          key={level}
          initialLevel={level}
          onStart={(options) => {
            if (voiceOn && locale === "en") unlockReadAloud();
            void startGame({ ...options, player: profile });
          }}
          disabled={startingGame}
          beatenLevels={beatenLevels}
          suggestion={suggestion}
          onSuggestion={answerSuggestion}
        >
          {!backend.capabilities.profiles && <LocalePicker />}
          {backend.capabilities.friends && (
            <div className="pp-setup__friend">
              <Button
                kind="plain"
                disabled={startingGame}
                onPress={() => setFriendOpen(true)}
              >
                {t("friends.play")}
              </Button>
            </div>
          )}
          {error}
          {navigation}
        </SetupScreen>
      );
    }
    if (profiles) {
      return (
        <ProfilePicker
          profiles={profiles}
          onSelect={selectProfile}
          onCreate={() => {
            setMenu("animals");
            setProfiles(undefined);
            void perform(() => refreshProfiles());
          }}
          networkOn={network.showBanner}
          networkDevices={network.devices}
          onAbout={() => setMenu("about")}
          onGuest={selectGuest}
        />
      );
    }
    return (
      <ProfileCard>
        {failed ? (
          <>
            {error}
            <Button kind="secondary" onPress={picker}>
              {t("library.retry")}
            </Button>
            <Button kind="plain" onPress={selectGuest}>
              {t("library.guest")}
            </Button>
          </>
        ) : (
          <p role="status">{t("library.loading")}</p>
        )}
      </ProfileCard>
    );
  }
  return (
    <GameScreen
      state={state}
      dispatch={dispatch}
      muted={muted}
      onToggleSound={toggleSound}
      onLeave={leaveGame}
      onReview={() => leaveGame("review")}
      brain={brain}
      voiceOn={voiceOn}
      onToggleVoice={toggleVoice}
      stars={profile ? lastSave?.stars : starsForGame(state)}
      newBadges={lastSave?.newBadges}
      saveStatus={saveStatus}
      onRetrySave={() => void saver.current?.flush()}
      engineBuild={engineBuild?.name}
      dev={dev}
      installHref={backend.capabilities.profiles ? undefined : siteInstallHref}
    />
  );
}
