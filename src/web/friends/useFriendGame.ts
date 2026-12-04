import { useCallback, useEffect, useRef, useState } from "react";
import { Chess } from "chess.js";
import type { Animal, GameView } from "../../shared/friends/types.js";
import { backend } from "../backend/index.js";
import type { FriendsClient } from "../backend/types.js";
import { FriendsError } from "./client.js";

type Phase =
  | "idle"
  | "loading"
  | "picking"
  | "checking"
  | "waiting"
  | "code"
  | "joining"
  | "playing";
type SavedGame = {
  secret: string;
  round: number;
  code?: string;
  analyses: Record<string, unknown>;
};
type Credentials = SavedGame & { gameId: string };
type PendingMove = { round: number; ply: number; uci: string; attempt: number };

// The record is keyed by the game id; no secret is placed in the page URL.
const storageKey = (id: string) => `pawnpal.friend.${id}`;
function readSaved(id: string): SavedGame | undefined {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem(storageKey(id)) ?? "null",
    );
    if (
      typeof value !== "object" ||
      value === null ||
      !("secret" in value) ||
      typeof value.secret !== "string" ||
      !("round" in value) ||
      typeof value.round !== "number"
    )
      return undefined;
    return value as SavedGame;
  } catch {
    return undefined;
  }
}
function saveGame(game: Credentials) {
  const { gameId, ...saved } = game;
  localStorage.setItem(storageKey(gameId), JSON.stringify(saved));
}
function setGameUrl(id?: string) {
  const url = new URL(window.location.href);
  url.searchParams.delete("invite");
  if (id) url.searchParams.set("game", id);
  else url.searchParams.delete("game");
  window.history.replaceState(null, "", url);
}

export function useFriendGame(
  client: FriendsClient = backend.friends,
  onMissing?: () => void,
) {
  const [phase, setPhase] = useState<Phase>(() => {
    const params = new URL(window.location.href).searchParams;
    const id = params.get("game");
    return params.has("invite") || (id && readSaved(id)) ? "loading" : "idle";
  });
  const [animal, setAnimal] = useState<Animal>();
  const [hostAnimal, setHostAnimal] = useState<Animal>();
  const [code, setCode] = useState<string>();
  const [view, setView] = useState<GameView>();
  const [error, setError] = useState<FriendsError>();
  const [joining, setJoining] = useState(false);
  const joinFlight = useRef<object | undefined>(undefined);
  const [gone, setGone] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [optimisticFen, setOptimisticFen] = useState<string>();
  const token = useRef(0);
  const current = useRef<Credentials | undefined>(undefined);
  const snapshot = useRef<GameView | undefined>(undefined);
  const stream = useRef<EventSource | undefined>(undefined);
  const retry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const moveRetry = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const pending = useRef<PendingMove | undefined>(undefined);
  const moveAttempt = useRef(0);
  const lastContact = useRef(0);
  const recovering = useRef(false);
  const goneRef = useRef(false);

  const stop = useCallback(() => {
    stream.current?.close();
    stream.current = undefined;
    joinFlight.current = undefined;
    setJoining(false);
    clearTimeout(retry.current);
    clearTimeout(moveRetry.current);
    pending.current = undefined;
    recovering.current = false;
  }, []);
  const clear = useCallback(() => {
    token.current++;
    stop();
    if (current.current)
      localStorage.removeItem(storageKey(current.current.gameId));
    current.current = undefined;
    snapshot.current = undefined;
    setView(undefined);
    setCode(undefined);
    setHostAnimal(undefined);
    setAnimal(undefined);
    setError(undefined);
    goneRef.current = false;
    setGone(false);
    setReconnecting(false);
    setOptimisticFen(undefined);
    setPhase("idle");
    setGameUrl();
  }, [stop]);
  const accept = useCallback((next: GameView, session: number) => {
    if (session !== token.current) return;
    lastContact.current = Date.now();
    setReconnecting(false);
    const previous = snapshot.current;
    if (previous && next.version < previous.version) return;
    if (previous && next.version === previous.version) {
      if (next.serverTime <= previous.serverTime) return;
      next = {
        ...previous,
        serverTime: next.serverTime,
        deadlineAt: next.deadlineAt,
      };
    }
    snapshot.current = next;
    setView(next);
    setPhase(next.status === "waiting" ? "waiting" : "playing");
    const credentials = current.current;
    if (credentials && credentials.round !== next.round) {
      credentials.round = next.round;
      credentials.analyses = {};
      saveGame(credentials);
      pending.current = undefined;
      clearTimeout(moveRetry.current);
      setOptimisticFen(undefined);
    }
    if (
      pending.current &&
      (next.round !== pending.current.round ||
        next.moves.length > pending.current.ply ||
        next.status !== "playing")
    ) {
      pending.current = undefined;
      clearTimeout(moveRetry.current);
      setOptimisticFen(undefined);
    }
  }, []);
  const recoverRef = useRef<(session: number) => void>(() => {});
  const openStream = useCallback(
    async (session: number) => {
      const game = current.current;
      if (!game || session !== token.current) return;
      try {
        const next = await client.events(
          game.gameId,
          game.secret,
          (v) => accept(v, session),
          () => recoverRef.current(session),
        );
        if (session !== token.current || recovering.current) next.close();
        else {
          stream.current?.close();
          stream.current = next;
        }
      } catch {
        recoverRef.current(session);
      }
    },
    [accept, client],
  );
  const recover = useCallback(
    async (session: number) => {
      if (session !== token.current || recovering.current || !current.current)
        return;
      recovering.current = true;
      stream.current?.close();
      stream.current = undefined;
      const game = current.current;
      try {
        const next = await client.state(game.gameId, game.secret);
        if (session !== token.current) return;
        accept(next, session);
        recovering.current = false;
        void openStream(session);
      } catch (cause) {
        if (session !== token.current) return;
        recovering.current = false;
        if (cause instanceof FriendsError && cause.status === 404) {
          stop();
          if (snapshot.current) {
            token.current++;
            goneRef.current = true;
            setGone(true);
            setReconnecting(false);
          } else {
            clear();
            onMissing?.();
          }
        } else
          retry.current = setTimeout(
            () => void recoverRef.current(session),
            2000,
          );
      }
    },
    [accept, clear, client, onMissing, openStream, stop],
  );
  useEffect(() => {
    recoverRef.current = (session) => void recover(session);
  }, [recover]);
  const begin = useCallback(
    (game: Credentials, initial?: GameView) => {
      token.current++;
      stop();
      snapshot.current = undefined;
      current.current = game;
      setView(undefined);
      goneRef.current = false;
      setGone(false);
      setError(undefined);
      setCode(game.code);
      lastContact.current = Date.now();
      setReconnecting(false);
      saveGame(game);
      setGameUrl(game.gameId);
      const session = token.current;
      if (initial) {
        accept(initial, session);
        void openStream(session);
      } else {
        setPhase("loading");
        void recoverRef.current(session);
      }
    },
    [accept, openStream, stop],
  );
  const invalidate = useCallback(() => {
    token.current++;
    stop();
  }, [stop]);
  useEffect(() => {
    const id = new URL(window.location.href).searchParams.get("game");
    let active = true;
    if (id) {
      const saved = readSaved(id);
      if (saved)
        queueMicrotask(() => {
          if (active) begin({ ...saved, gameId: id });
        });
      else setGameUrl();
    }
    const timer = setInterval(() => {
      if (
        current.current &&
        !goneRef.current &&
        Date.now() - lastContact.current >= 5000
      )
        setReconnecting(true);
    }, 1000);
    return () => {
      active = false;
      clearInterval(timer);
      invalidate();
    };
  }, [begin, invalidate]);

  const start = useCallback(() => {
    clear();
    setPhase("picking");
  }, [clear]);
  const back = useCallback(() => {
    invalidate();
    setError(undefined);
    setPhase("picking");
  }, [invalidate]);
  const enterCode = useCallback(() => {
    invalidate();
    setError(undefined);
    setPhase("code");
  }, [invalidate]);
  const check = useCallback(() => {
    if (animal) {
      invalidate();
      setPhase("checking");
    }
  }, [animal, invalidate]);
  const create = useCallback(async () => {
    if (!animal) return;
    const session = ++token.current;
    stop();
    setError(undefined);
    try {
      const result = await client.createInvite(animal);
      if (session !== token.current) return;
      begin(
        {
          gameId: result.gameId,
          secret: result.secret,
          round: result.view.round,
          code: result.code,
          analyses: {},
        },
        result.view,
      );
    } catch (cause) {
      if (session === token.current && cause instanceof FriendsError)
        setError(cause);
    }
  }, [animal, begin, client, stop]);
  const lookup = useCallback(
    async (inviteCode: string, fromCode = false) => {
      const session = ++token.current;
      stop();
      setError(undefined);
      setPhase(fromCode ? "code" : "loading");
      setHostAnimal(undefined);
      setCode(inviteCode);
      try {
        const result = await client.lookup(inviteCode);
        if (session === token.current) {
          setHostAnimal(result.hostAnimal);
          setPhase("joining");
        }
      } catch (cause) {
        if (session === token.current && cause instanceof FriendsError) {
          setError(cause);
          if (!fromCode) setPhase("joining");
        }
      }
    },
    [client, stop],
  );
  const join = useCallback(async () => {
    if (!animal || !code || joinFlight.current) return;
    const flight = {};
    joinFlight.current = flight;
    setJoining(true);
    const session = token.current;
    setError(undefined);
    try {
      const result = await client.join(code, animal);
      if (session !== token.current) return;
      begin(
        {
          gameId: result.gameId,
          secret: result.secret,
          round: result.view.round,
          analyses: {},
        },
        result.view,
      );
    } catch (cause) {
      if (session === token.current && cause instanceof FriendsError)
        setError(cause);
    } finally {
      if (joinFlight.current === flight) {
        joinFlight.current = undefined;
        setJoining(false);
      }
    }
  }, [animal, begin, client, code]);
  const cancel = useCallback(async () => {
    const game = current.current;
    if (!game?.code) return;
    if (goneRef.current) {
      clear();
      setPhase("picking");
      return;
    }
    const session = token.current;
    setError(undefined);
    try {
      await client.cancel(game.code, game.secret);
      if (session === token.current) {
        clear();
        setPhase("picking");
      }
    } catch (cause) {
      if (session !== token.current) return;
      if (cause instanceof FriendsError && cause.status === 404) {
        clear();
        setPhase("picking");
      } else if (cause instanceof FriendsError && cause.view)
        accept(cause.view, session);
      else if (cause instanceof FriendsError) setError(cause);
    }
  }, [accept, clear, client]);
  const sendMove = useCallback(
    (uci: string) => {
      const game = current.current;
      const currentView = snapshot.current;
      if (
        !game ||
        !currentView ||
        pending.current ||
        currentView.status !== "playing" ||
        currentView.turn !== currentView.you
      )
        return;
      const chess = new Chess(currentView.fen);
      try {
        chess.move({
          from: uci.slice(0, 2),
          to: uci.slice(2, 4),
          promotion: uci[4],
        });
      } catch {
        return;
      }
      const move = {
        round: currentView.round,
        ply: currentView.moves.length,
        uci,
        attempt: ++moveAttempt.current,
      };
      pending.current = move;
      setOptimisticFen(chess.fen());
      const session = token.current;
      const send = async () => {
        if (session !== token.current || pending.current !== move) return;
        try {
          const next = await client.move(game.gameId, {
            secret: game.secret,
            round: move.round,
            ply: move.ply,
            uci: move.uci,
          });
          if (session !== token.current || pending.current !== move) return;
          pending.current = undefined;
          setOptimisticFen(undefined);
          accept(next, session);
        } catch (cause) {
          if (session !== token.current || pending.current !== move) return;
          if (cause instanceof FriendsError && cause.status === 0)
            moveRetry.current = setTimeout(() => void send(), 2000);
          else {
            pending.current = undefined;
            setOptimisticFen(undefined);
            if (cause instanceof FriendsError && cause.view)
              accept(cause.view, session);
            else if (cause instanceof FriendsError) setError(cause);
          }
        }
      };
      void send();
    },
    [accept, client],
  );
  const home = useCallback(() => {
    const game = current.current;
    const currentView = snapshot.current;
    if (game && currentView?.status === "over")
      void client
        .leave(game.gameId, { secret: game.secret, round: currentView.round })
        .catch(() => undefined);
    clear();
  }, [clear, client]);
  return {
    phase,
    animal,
    hostAnimal,
    joining,
    code,
    view,
    error,
    gone,
    reconnecting,
    optimisticFen,
    start,
    setAnimal,
    check,
    create,
    lookup,
    join,
    cancel,
    sendMove,
    home,
    clear,
    back,
    enterCode,
  };
}
