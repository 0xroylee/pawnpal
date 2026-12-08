import { useFriendAnalysis } from "./useFriendAnalysis.js";
import { useEffect, useReducer, useRef } from "react";
import type { Animal } from "../../shared/friends/types.js";
import { backend } from "../backend/index.js";
import type { FriendsClient } from "../backend/types.js";
import { FriendsError } from "./client.js";
import {
  initial,
  screen,
  step,
  type Credentials,
  type Effect,
  type Event,
  type Machine,
  type Response,
  type SavedGame,
} from "./friendMachine.js";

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

type Queued = { id: number; effect: Effect };
type Adapter = { machine: Machine; effects: Queued[]; nextEffect: number };
type Action = Event | { type: "effects:handled"; through: number };
function reducer(current: Adapter, action: Action): Adapter {
  if (action.type === "effects:handled")
    return {
      ...current,
      effects: current.effects.filter((entry) => entry.id > action.through),
    };
  const result = step(current.machine, action);
  return {
    machine: result.m,
    effects: [
      ...current.effects,
      ...result.effects.map((effect, index) => ({
        id: current.nextEffect + index,
        effect,
      })),
    ],
    nextEffect: current.nextEffect + result.effects.length,
  };
}
function initAdapter(): Adapter {
  return {
    machine: initial(window.location.href, readSaved, performance.now()),
    effects: [],
    nextEffect: 1,
  };
}

export function useFriendGame(
  client: FriendsClient = backend.friends,
  onMissing?: () => void,
) {
  const [adapter, dispatch] = useReducer(reducer, undefined, initAdapter);
  const active = useRef(false);
  const generation = useRef(0);
  const stream = useRef<EventSource | undefined>(undefined);
  const streamEpoch = useRef(0);
  const handled = useRef(0);
  const requests = useRef(new Map<number, AbortController>());

  useEffect(() => {
    const generationRef = generation;
    const epochRef = streamEpoch;
    const requestRef = requests;
    active.current = true;
    generationRef.current++;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) dispatch({ type: "init" });
    });
    const timer = setInterval(
      () => dispatch({ type: "tick", now: performance.now() }),
      1000,
    );
    return () => {
      cancelled = true;
      active.current = false;
      generationRef.current++;
      epochRef.current++;
      stream.current?.close();
      stream.current = undefined;
      for (const controller of requestRef.current.values()) controller.abort();
      requestRef.current.clear();
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const pending = adapter.effects.filter(
      (entry) => entry.id > handled.current,
    );
    if (!pending.length) return;
    const currentGeneration = generation.current;
    const valid = () =>
      active.current && generation.current === currentGeneration;
    const respond = (req: number, result: Response) => {
      if (valid())
        dispatch({ type: "response", req, result, now: performance.now() });
    };
    for (const { effect } of pending) {
      switch (effect.kind) {
        case "retire":
          requests.current.get(effect.req)?.abort();
          requests.current.delete(effect.req);
          break;
        case "request": {
          const controller =
            requests.current.get(effect.req) ?? new AbortController();
          requests.current.set(effect.req, controller);
          const signal = controller.signal;
          const run = async (): Promise<Response> => {
            switch (effect.request) {
              case "create":
                return {
                  kind: "created",
                  ...(await client.createInvite(effect.animal, signal)),
                };
              case "lookup":
                return {
                  kind: "lookup",
                  ...(await client.lookup(effect.code, signal)),
                };
              case "join":
                return {
                  kind: "joined",
                  ...(await client.join(effect.code, effect.animal, signal)),
                };
              case "cancel":
                await client.cancel(effect.code, effect.secret, signal);
                return { kind: "cancelled" };
              case "state":
                return {
                  kind: "view",
                  view: await client.state(
                    effect.creds.gameId,
                    effect.creds.secret,
                    signal,
                  ),
                };
              case "signal":
                await client.signal(
                  effect.creds.gameId,
                  {
                    secret: effect.creds.secret,
                    round: effect.round,
                    link: effect.link,
                    ...(effect.rttMs === undefined
                      ? {}
                      : { rttMs: effect.rttMs }),
                  },
                  signal,
                );
                return { kind: "signalled" };
              case "draw":
                return {
                  kind: "view",
                  view: await client.draw(
                    effect.creds.gameId,
                    {
                      secret: effect.creds.secret,
                      round: effect.round,
                      ply: effect.ply,
                      action: effect.action,
                    },
                    signal,
                  ),
                };
              case "rematch":
                return {
                  kind: "view",
                  view: await client.rematch(
                    effect.creds.gameId,
                    { secret: effect.creds.secret, round: effect.round },
                    signal,
                  ),
                };
              case "resign":
                return {
                  kind: "view",
                  view: await client.resign(
                    effect.creds.gameId,
                    { secret: effect.creds.secret, round: effect.round },
                    signal,
                  ),
                };
              case "move":
                return {
                  kind: "view",
                  view: await client.move(
                    effect.creds.gameId,
                    {
                      secret: effect.creds.secret,
                      round: effect.round,
                      ply: effect.ply,
                      uci: effect.uci,
                    },
                    signal,
                  ),
                };
            }
          };
          void run()
            .then((result) => {
              if (!signal.aborted) respond(effect.req, result);
            })
            .catch((cause: unknown) => {
              if (!signal.aborted)
                respond(effect.req, {
                  kind: "error",
                  error:
                    cause instanceof FriendsError
                      ? cause
                      : new FriendsError(0, "network"),
                });
            });
          break;
        }
        case "closeStream":
          streamEpoch.current++;
          stream.current?.close();
          stream.current = undefined;
          break;
        case "openStream": {
          const epoch = ++streamEpoch.current;
          stream.current?.close();
          stream.current = undefined;
          const validStream = () => valid() && streamEpoch.current === epoch;
          void client
            .events(
              effect.creds.gameId,
              effect.creds.secret,
              (view) => {
                if (validStream())
                  dispatch({
                    type: "stream:view",
                    session: effect.session,
                    view,
                    now: performance.now(),
                  });
              },
              () => {
                if (validStream())
                  dispatch({
                    type: "stream:error",
                    session: effect.session,
                    now: performance.now(),
                  });
              },
            )
            .then((next) => {
              if (validStream()) stream.current = next;
              else next.close();
            })
            .catch(() => {
              if (validStream())
                dispatch({
                  type: "stream:error",
                  session: effect.session,
                  now: performance.now(),
                });
            });
          break;
        }
        case "persist":
          saveGame(effect.creds);
          break;
        case "clearStorage":
          localStorage.removeItem(storageKey(effect.gameId));
          break;
        case "setUrl":
          setGameUrl(effect.gameId);
          break;
        case "leave": {
          const controller = new AbortController();
          const deadline = setTimeout(() => controller.abort(), 5000);
          void client
            .leave(
              effect.creds.gameId,
              {
                secret: effect.creds.secret,
                round: effect.round,
              },
              controller.signal,
            )
            .catch(() => undefined)
            .finally(() => clearTimeout(deadline));
          break;
        }
        case "missing":
          // The machine queues exit cleanup before notifying the parent to unmount.
          onMissing?.();
          break;
      }
    }
    const through = pending[pending.length - 1]!.id;
    handled.current = through;
    dispatch({ type: "effects:handled", through });
  }, [adapter.effects, client, onMissing]);

  useFriendAnalysis(adapter.machine, dispatch);
  const visible = screen(adapter.machine);
  const phase =
    visible.kind === "start"
      ? "picking"
      : visible.kind === "check"
        ? "checking"
        : visible.kind === "invite" || visible.kind === "entryError"
          ? "joining"
          : visible.kind;
  return {
    screen: visible,
    phase,
    animal:
      visible.kind === "start" || visible.kind === "invite"
        ? visible.animal
        : undefined,
    hostAnimal: visible.kind === "invite" ? visible.host : undefined,
    joining: visible.kind === "invite" && visible.joining,
    code: visible.kind === "waiting" ? visible.code : undefined,
    view: visible.kind === "playing" ? visible.view : undefined,
    error: "error" in visible ? visible.error : undefined,
    gone: "gone" in visible && visible.gone,
    reconnecting: "reconnecting" in visible && visible.reconnecting,
    optimisticFen:
      visible.kind === "playing" ? visible.optimisticFen : undefined,
    start: () => dispatch({ type: "user:back" }),
    setAnimal: (animal: Animal) => dispatch({ type: "user:animal", animal }),
    check: () => dispatch({ type: "user:check" }),
    create: () => dispatch({ type: "user:create", now: performance.now() }),
    lookup: (code: string, fromCode = false) => {
      if (fromCode)
        dispatch({ type: "user:lookup", code, now: performance.now() });
    },
    join: () => dispatch({ type: "user:join", now: performance.now() }),
    cancel: () => dispatch({ type: "user:cancel", now: performance.now() }),
    sendMove: (uci: string) =>
      dispatch({ type: "user:move", uci, now: performance.now() }),
    draw: (action: "offer" | "accept" | "decline") =>
      dispatch({ type: "user:draw", action, now: performance.now() }),
    giveUp: () => dispatch({ type: "user:giveUp" }),
    keepPlaying: () => dispatch({ type: "user:keepPlaying" }),
    review: () => dispatch({ type: "user:review" }),
    reviewDone: () => dispatch({ type: "user:reviewDone" }),
    rematch: () => dispatch({ type: "user:rematch", now: performance.now() }),
    resign: () => dispatch({ type: "user:resign", now: performance.now() }),
    home: () => dispatch({ type: "user:home" }),
    clear: () => dispatch({ type: "user:home" }),
    back: () => dispatch({ type: "user:back" }),
    enterCode: () => dispatch({ type: "user:code" }),
  };
}
