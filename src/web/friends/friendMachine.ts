import { Chess } from "chess.js";
import type { MoveAnalysis } from "../../shared/coach/types.js";
import {
  SIGNAL_RTT_MAX_MS,
  type Animal,
  type GameView,
  type SignalReport,
} from "../../shared/friends/types.js";
import type { FriendsError } from "./client.js";
import {
  SIGNAL_LIVE_MS,
  SIGNAL_REPORT_MS,
  SIGNAL_RETIRE_MS,
} from "./signal.js";
import { friendSignal, type FriendSignal } from "./signal.js";

export type SavedGame = {
  secret: string;
  round: number;
  code?: string;
  analyses: Record<string, unknown>;
};
export type Credentials = SavedGame & { gameId: string };
type Request = { req: number; contactBy: number };
type Move =
  | { kind: "idle" }
  | { kind: "terminal" }
  | (Request & {
      kind: "pending";
      round: number;
      ply: number;
      uci: string;
      optimisticFen: string;
      resendAt: number;
    });
type Link =
  | { kind: "stream" }
  | ({ kind: "recovering" } & Request)
  | { kind: "retryWait"; retryAt: number }
  | { kind: "goneWithView" };
type Clock =
  | { kind: "off" }
  | { kind: "running"; deadline: number; retryAt: number }
  | ({ kind: "checking"; deadline: number } & Request);
type DrawOffer =
  | { kind: "idle" }
  | { kind: "offered" }
  | { kind: "received" }
  | (Request & { kind: "offering" | "answering"; round: number; ply: number });
type Resign =
  | { kind: "idle" }
  | { kind: "giveUpConfirm" }
  | (Request & { kind: "resignPending"; round: number });
type Rematch =
  | { kind: "idle" | "waiting" | "received" }
  | (Request & { kind: "asking" | "starting"; round: number });
type Signal = {
  samples: number[];
  lastStreamAt?: number;
  friend?: SignalReport;
} & (
  | { phase: "waiting"; by: number }
  | { phase: "idle"; nextAt: number }
  | { phase: "pending"; req: number; sentAt: number }
);
type Game = {
  kind: "game";
  creds: Credentials;
  session: number;
  view?: GameView;
  link: Link;
  contactAt: number;
  signal: Signal;
  move: Move;
  clock: Clock;
  draw: DrawOffer;
  resign: Resign;
  rematch: Rematch;
  review:
    | { kind: "closed" }
    | { kind: "open"; view: GameView; analyses: Record<string, unknown> };
  cancel?: Request;
  error?: FriendsError;
};
export type State =
  | { kind: "start"; animal?: Animal }
  | { kind: "check"; animal: Animal; error?: FriendsError }
  | ({ kind: "createPending"; animal: Animal } & Request)
  | { kind: "code"; animal?: Animal; error?: FriendsError }
  | ({
      kind: "lookupPending";
      code: string;
      via: "link" | "code";
      animal?: Animal;
    } & Request)
  | { kind: "invite"; code: string; host: Animal; animal?: Animal }
  | ({
      kind: "joinPending";
      code: string;
      host: Animal;
      animal: Animal;
    } & Request)
  | { kind: "entryError"; via: "link" | "code" | "join"; error: FriendsError }
  | Game;
export type Machine = {
  state: State;
  nextReq: number;
  session: number;
  now: number;
  reconnecting: boolean;
  initialized: boolean;
};
type Result = { m: Machine; effects: Effect[] };
export type Effect =
  | { kind: "retire"; req: number }
  | { kind: "request"; req: number; request: "create"; animal: Animal }
  | { kind: "request"; req: number; request: "lookup"; code: string }
  | {
      kind: "request";
      req: number;
      request: "join";
      code: string;
      animal: Animal;
    }
  | {
      kind: "request";
      req: number;
      request: "cancel";
      code: string;
      secret: string;
    }
  | { kind: "request"; req: number; request: "state"; creds: Credentials }
  | {
      kind: "request";
      req: number;
      request: "signal";
      creds: Credentials;
      round: number;
      link: "live" | "recovering";
      rttMs?: number;
    }
  | {
      kind: "request";
      req: number;
      request: "rematch";
      creds: Credentials;
      round: number;
    }
  | {
      kind: "request";
      req: number;
      request: "resign";
      creds: Credentials;
      round: number;
    }
  | {
      kind: "request";
      req: number;
      request: "draw";
      creds: Credentials;
      round: number;
      ply: number;
      action: "offer" | "accept" | "decline";
    }
  | {
      kind: "request";
      req: number;
      request: "move";
      creds: Credentials;
      round: number;
      ply: number;
      uci: string;
    }
  | { kind: "openStream"; creds: Credentials; session: number }
  | { kind: "closeStream" }
  | { kind: "persist"; creds: Credentials }
  | { kind: "clearStorage"; gameId: string }
  | { kind: "setUrl"; gameId?: string }
  | { kind: "leave"; creds: Credentials; round: number }
  | { kind: "missing" };
export type Event =
  | { type: "init" }
  | { type: "tick"; now: number }
  | { type: "user:animal"; animal: Animal }
  | { type: "user:check" }
  | { type: "user:create"; now: number }
  | { type: "user:code" }
  | { type: "user:lookup"; code: string; now: number }
  | { type: "user:join"; now: number }
  | { type: "user:cancel"; now: number }
  | { type: "user:move"; uci: string; now: number }
  | { type: "user:draw"; action: "offer" | "accept" | "decline"; now: number }
  | { type: "user:giveUp" }
  | { type: "user:keepPlaying" }
  | { type: "user:resign"; now: number }
  | { type: "user:rematch"; now: number }
  | { type: "user:back" }
  | { type: "user:home" }
  | { type: "user:review" }
  | { type: "user:reviewDone" }
  | {
      type: "analysis";
      session: number;
      round: number;
      ply: number;
      value: MoveAnalysis | null;
    }
  | { type: "response"; req: number; now: number; result: Response }
  | { type: "stream:view"; session: number; now: number; view: GameView }
  | { type: "stream:error"; session: number; now: number };
export type Response =
  | {
      kind: "created";
      code: string;
      gameId: string;
      secret: string;
      view: GameView;
    }
  | { kind: "lookup"; hostAnimal: Animal }
  | { kind: "joined"; gameId: string; secret: string; view: GameView }
  | { kind: "cancelled" }
  | { kind: "signalled" }
  | { kind: "view"; view: GameView }
  | { kind: "error"; error: FriendsError };

// State × event: matching responses advance, stale responses are ignored; Back
// retires entry requests, Home retires the session. A tick marks every held
// request overdue and retries recovery and pending moves. Stream snapshots are
// accepted only in their session and ordered by version, then server time.
export function initial(
  url: string | URL,
  readSaved: (id: string) => SavedGame | undefined,
  now: number,
): Machine {
  const params = new URL(url, "http://localhost").searchParams;
  let state: State = { kind: "start" };
  if (params.has("invite")) {
    const code = params.get("invite") ?? "";
    state = /^\d{6}$/.test(code)
      ? {
          kind: "lookupPending",
          code,
          via: "link",
          req: 1,
          contactBy: now + 5000,
        }
      : {
          kind: "entryError",
          via: "link",
          error: Object.assign(new Error("Invalid invite"), {
            status: 404,
            reason: "invalid",
          }),
        };
  } else {
    const id = params.get("game");
    const saved = id ? readSaved(id) : undefined;
    if (id && saved)
      state = {
        kind: "game",
        creds: { ...saved, gameId: id },
        session: 1,
        link: { kind: "recovering", req: 1, contactBy: now + 5000 },
        contactAt: now,
        signal: { phase: "waiting", by: now + SIGNAL_REPORT_MS, samples: [] },
        move: { kind: "idle" },
        clock: { kind: "off" },
        draw: { kind: "idle" },
        resign: { kind: "idle" },
        rematch: { kind: "idle" },
        review: { kind: "closed" },
      };
  }
  return {
    state,
    nextReq: 2,
    session: 1,
    now,
    reconnecting: false,
    initialized: false,
  };
}

function held(m: Machine, now: number): Request {
  return { req: m.nextReq, contactBy: now + 5000 };
}
function issue(m: Machine, state: State, effect: Effect, now: number): Result {
  return {
    m: { ...m, state, now, nextReq: m.nextReq + 1, reconnecting: false },
    effects: [effect],
  };
}
function begin(
  m: Machine,
  creds: Credentials,
  view: GameView,
  now: number,
): Result {
  const session = m.session + 1;
  return {
    m: {
      ...m,
      session,
      now,
      reconnecting: false,
      state: {
        kind: "game",
        creds,
        view,
        session,
        link: { kind: "stream" },
        contactAt: now,
        signal: { phase: "waiting", by: now + SIGNAL_REPORT_MS, samples: [] },
        move: { kind: "idle" },
        clock: clockSample(view, now),
        draw: drawSample(view),
        resign: { kind: "idle" },
        rematch: { kind: "idle" },
        review: { kind: "closed" },
      },
    },
    effects: [
      { kind: "closeStream" },
      { kind: "persist", creds },
      { kind: "setUrl", gameId: creds.gameId },
      { kind: "openStream", creds, session },
    ],
  };
}
function drawSample(view: GameView): DrawOffer {
  if (view.status !== "playing" || !view.drawOffer) return { kind: "idle" };
  if (view.drawOffer.by === view.you) return { kind: "offered" };
  return view.turn === view.you ? { kind: "received" } : { kind: "idle" };
}
function nextDraw(current: DrawOffer, view: GameView): DrawOffer {
  if (
    (current.kind === "offering" || current.kind === "answering") &&
    view.status === "playing" &&
    view.round === current.round &&
    view.moves.length === current.ply
  ) {
    if (current.kind === "offering" && !view.drawOffer) return current;
    if (
      current.kind === "answering" &&
      view.drawOffer &&
      view.drawOffer.by !== view.you
    )
      return current;
  }
  return drawSample(view);
}
function rematchSample(view: GameView): Rematch {
  if (view.status !== "over") return { kind: "idle" };
  if (view.rematch.you) return { kind: "waiting" };
  if (view.rematch.other) return { kind: "received" };
  return { kind: "idle" };
}
function clockSample(view: GameView, now: number): Clock {
  if (view.status !== "playing" || view.deadlineAt === undefined)
    return { kind: "off" };
  const deadline = now + view.deadlineAt - view.serverTime;
  return { kind: "running", deadline, retryAt: deadline + 2000 };
}
function signalData(signal: Signal) {
  return {
    samples: signal.samples,
    ...(signal.lastStreamAt === undefined
      ? {}
      : { lastStreamAt: signal.lastStreamAt }),
    ...(signal.friend === undefined ? {} : { friend: signal.friend }),
  };
}
function waitingSignal(
  signal: Signal,
  now: number,
  clearFriend = false,
): Signal {
  return {
    phase: "waiting",
    by: now + SIGNAL_REPORT_MS,
    samples: signal.samples,
    ...(signal.lastStreamAt === undefined
      ? {}
      : { lastStreamAt: signal.lastStreamAt }),
    ...(!clearFriend && signal.friend ? { friend: signal.friend } : {}),
  };
}
function accept(
  m: Machine,
  game: Game,
  view: GameView,
  now: number,
  stream = false,
): Result {
  const overdue = (move: Move, rematch: Rematch = game.rematch) =>
    Boolean(
      (game.cancel && now >= game.cancel.contactBy) ||
      (game.link.kind === "recovering" && now >= game.link.contactBy) ||
      (game.clock.kind === "checking" && now >= game.clock.contactBy) ||
      ((game.draw.kind === "offering" || game.draw.kind === "answering") &&
        now >= game.draw.contactBy) ||
      (game.resign.kind === "resignPending" && now >= game.resign.contactBy) ||
      ((rematch.kind === "asking" || rematch.kind === "starting") &&
        now >= rematch.contactBy) ||
      (move.kind === "pending" && now >= move.contactBy),
    );
  const previous = game.view;
  if (
    previous &&
    (view.round < previous.round || view.version < previous.version)
  )
    return {
      m: {
        ...m,
        now,
        reconnecting: overdue(game.move),
        state: { ...game, contactAt: now },
      },
      effects: [],
    };
  let signal = game.signal;
  if (previous && view.round > previous.round)
    signal = waitingSignal(signal, now, true);
  else if (view.status !== "playing" && previous?.status === "playing")
    signal = waitingSignal(signal, now);
  if (stream)
    signal = { ...signal, friend: view.otherSignal, lastStreamAt: now };
  game = { ...game, signal };
  if (previous && view.version === previous.version) {
    if (view.serverTime <= previous.serverTime)
      return {
        m: {
          ...m,
          now,
          reconnecting: overdue(game.move),
          state: { ...game, contactAt: now },
        },
        effects: [],
      };
    view = {
      ...previous,
      serverTime: view.serverTime,
      deadlineAt: view.deadlineAt,
    };
  }
  let creds = game.creds;
  const effects: Effect[] = [];
  if (creds.round !== view.round) {
    creds = { ...creds, round: view.round };
    effects.push({ kind: "persist", creds });
  }
  const move =
    game.move.kind === "pending" &&
    (view.round !== game.move.round ||
      view.moves.length > game.move.ply ||
      view.status !== "playing")
      ? ({ kind: "idle" } as const)
      : game.move;
  const rematch =
    (game.rematch.kind === "asking" || game.rematch.kind === "starting") &&
    view.round === game.rematch.round &&
    view.status === "over" &&
    !view.otherLeft &&
    !view.rematch.you
      ? game.rematch
      : rematchSample(view);
  return {
    m: {
      ...m,
      now,
      reconnecting: overdue(move, rematch),
      state: {
        ...game,
        creds,
        view,
        review:
          previous && view.round > previous.round
            ? { kind: "closed" }
            : game.review,
        draw: nextDraw(game.draw, view),
        rematch,
        resign:
          view.status !== "playing" ||
          (previous && view.round !== previous.round)
            ? { kind: "idle" }
            : game.resign,
        clock:
          game.clock.kind === "checking" &&
          view.status === "playing" &&
          previous?.deadlineAt === view.deadlineAt &&
          previous?.round === view.round
            ? {
                ...game.clock,
                deadline: now + view.deadlineAt! - view.serverTime,
              }
            : clockSample(view, now),
        move,
        cancel: view.status === "waiting" ? game.cancel : undefined,
        contactAt: now,
      },
    },
    effects,
  };
}
function clear(m: Machine, toPicker: boolean): Result {
  const state = m.state;
  const effects: Effect[] = [{ kind: "closeStream" }, { kind: "setUrl" }];
  if (state.kind === "game") {
    if (state.view?.status === "over")
      effects.push({
        kind: "leave",
        creds: state.creds,
        round: state.view.round,
      });
    effects.push({ kind: "clearStorage", gameId: state.creds.gameId });
  }
  if (toPicker) effects.push({ kind: "missing" });
  return {
    m: {
      ...m,
      session: m.session + 1,
      state: { kind: "start" },
      reconnecting: false,
    },
    effects,
  };
}
function gone(m: Machine, state: Game): Result {
  if (!state.view) return clear(m, true);
  return {
    m: {
      ...m,
      reconnecting: false,
      state: {
        ...state,
        link: { kind: "goneWithView" },
        signal: waitingSignal(state.signal, m.now),
        move: { kind: "terminal" },
        clock: { kind: "off" },
        draw: { kind: "idle" },
        resign: { kind: "idle" },
        rematch: { kind: "idle" },
        cancel: state.view.status === "waiting" ? state.cancel : undefined,
        error: undefined,
      },
    },
    effects: [{ kind: "closeStream" }],
  };
}

function recover(m: Machine, game: Game, now: number): Result {
  const request = held(m, now);
  const result = issue(
    m,
    { ...game, link: { kind: "recovering", ...request } },
    { kind: "request", request: "state", req: request.req, creds: game.creds },
    now,
  );
  return { ...result, m: { ...result.m, reconnecting: m.reconnecting } };
}

function requests(state: State): number[] {
  if (
    state.kind === "createPending" ||
    state.kind === "lookupPending" ||
    state.kind === "joinPending"
  )
    return [state.req];
  if (state.kind !== "game") return [];
  return [
    ...(state.link.kind === "recovering" ? [state.link.req] : []),
    ...(state.signal.phase === "pending" ? [state.signal.req] : []),
    ...(state.move.kind === "pending" ? [state.move.req] : []),
    ...(state.cancel ? [state.cancel.req] : []),
    ...(state.clock.kind === "checking" ? [state.clock.req] : []),
    ...(state.draw.kind === "offering" || state.draw.kind === "answering"
      ? [state.draw.req]
      : []),
    ...(state.resign.kind === "resignPending" ? [state.resign.req] : []),
    ...(state.rematch.kind === "asking" || state.rematch.kind === "starting"
      ? [state.rematch.req]
      : []),
  ];
}

export function step(m: Machine, event: Event): Result {
  let result = transition(m, event);
  if (event.type === "tick") result = reportTick(result, event.now);
  const remaining = new Set(requests(result.m.state));
  const retired: Effect[] = requests(m.state)
    .filter((req) => !remaining.has(req))
    .map((req) => ({ kind: "retire", req }));
  return { ...result, effects: [...retired, ...result.effects] };
}

function reportTick(result: Result, now: number): Result {
  const { m } = result;
  const game = m.state;
  if (
    game.kind !== "game" ||
    game.view?.status !== "playing" ||
    game.link.kind === "goneWithView"
  )
    return result;
  const signal = game.signal;
  if (signal.phase === "pending") {
    if (now < signal.sentAt + SIGNAL_RETIRE_MS) return result;
    const samples = [...signal.samples, SIGNAL_RETIRE_MS].slice(-3);
    return {
      ...result,
      m: {
        ...m,
        state: {
          ...game,
          signal: {
            ...signalData(signal),
            phase: "idle",
            nextAt: now,
            samples,
          },
        },
      },
    };
  }
  if (
    signal.phase === "waiting"
      ? signal.lastStreamAt === undefined && now < signal.by
      : now < signal.nextAt
  )
    return result;
  const sorted = [...signal.samples].sort((a, b) => a - b);
  const sample = sorted.length === 3 ? sorted[1] : sorted[0];
  const rttMs =
    sample === undefined
      ? undefined
      : Math.min(SIGNAL_RTT_MAX_MS, Math.max(0, Math.round(sample)));
  const link =
    game.link.kind === "stream" &&
    signal.lastStreamAt !== undefined &&
    now - signal.lastStreamAt <= SIGNAL_LIVE_MS
      ? "live"
      : "recovering";
  const req = m.nextReq;
  return {
    m: {
      ...m,
      nextReq: req + 1,
      state: {
        ...game,
        signal: { ...signalData(signal), phase: "pending", req, sentAt: now },
      },
    },
    effects: [
      ...result.effects,
      {
        kind: "request",
        request: "signal",
        req,
        creds: game.creds,
        round: game.view.round,
        link,
        ...(rttMs === undefined ? {} : { rttMs }),
      },
    ],
  };
}

function transition(m: Machine, event: Event): Result {
  const state = m.state;
  const unchanged = (): Result => ({ m, effects: [] });
  if (event.type === "init") {
    if (m.initialized) return unchanged();
    const next = { ...m, initialized: true };
    if (state.kind === "lookupPending")
      return {
        m: next,
        effects: [
          {
            kind: "request",
            request: "lookup",
            req: state.req,
            code: state.code,
          },
        ],
      };
    if (state.kind === "game" && state.link.kind === "recovering")
      return {
        m: next,
        effects: [
          {
            kind: "request",
            request: "state",
            req: state.link.req,
            creds: state.creds,
          },
        ],
      };
    return { m: next, effects: [] };
  }
  if (
    event.type === "analysis" &&
    state.kind === "game" &&
    state.session === event.session &&
    state.view?.status === "playing" &&
    state.view.round === event.round &&
    event.ply <= state.view.moves.length &&
    event.ply % 2 === (state.view.you === "w" ? 1 : 0)
  ) {
    const key = String(event.round);
    const previous = state.creds.analyses[key];
    const round =
      typeof previous === "object" && previous !== null ? previous : {};
    const creds = {
      ...state.creds,
      analyses: {
        ...state.creds.analyses,
        [key]: { ...round, [event.ply]: event.value },
      },
    };
    return {
      m: { ...m, state: { ...state, creds } },
      effects: [{ kind: "persist", creds }],
    };
  }
  if (
    state.kind === "game" &&
    event.type === "user:review" &&
    state.view?.status === "over"
  ) {
    return {
      m: {
        ...m,
        state: {
          ...state,
          review: {
            kind: "open",
            view: state.view,
            analyses: state.creds.analyses,
          },
        },
      },
      effects: [],
    };
  }
  if (
    state.kind === "game" &&
    event.type === "user:reviewDone" &&
    state.review.kind === "open"
  ) {
    return {
      m: { ...m, state: { ...state, review: { kind: "closed" } } },
      effects: [],
    };
  }
  if (event.type === "user:home") return clear(m, true);
  if (event.type === "user:back") {
    if (state.kind === "game") return clear(m, true);
    const animal = "animal" in state ? state.animal : undefined;
    return {
      m: { ...m, state: { kind: "start", animal }, reconnecting: false },
      effects: [],
    };
  }
  if (
    event.type === "user:animal" &&
    (state.kind === "start" || state.kind === "invite")
  )
    return {
      m: { ...m, state: { ...state, animal: event.animal } },
      effects: [],
    };
  if (event.type === "user:check" && state.kind === "start" && state.animal)
    return {
      m: { ...m, state: { kind: "check", animal: state.animal } },
      effects: [],
    };
  if (event.type === "user:code" && state.kind === "start")
    return {
      m: { ...m, state: { kind: "code", animal: state.animal } },
      effects: [],
    };
  if (event.type === "user:create" && state.kind === "check") {
    const request = held(m, event.now);
    return issue(
      m,
      { kind: "createPending", animal: state.animal, ...request },
      {
        kind: "request",
        request: "create",
        req: request.req,
        animal: state.animal,
      },
      event.now,
    );
  }
  if (
    event.type === "user:lookup" &&
    (state.kind === "code" ||
      (state.kind === "lookupPending" && state.via === "code"))
  ) {
    const request = held(m, event.now);
    return issue(
      m,
      {
        kind: "lookupPending",
        code: event.code,
        via: "code",
        animal: state.animal,
        ...request,
      },
      {
        kind: "request",
        request: "lookup",
        req: request.req,
        code: event.code,
      },
      event.now,
    );
  }
  if (event.type === "user:join" && state.kind === "invite" && state.animal) {
    const request = held(m, event.now);
    return issue(
      m,
      { ...state, kind: "joinPending", animal: state.animal, ...request },
      {
        kind: "request",
        request: "join",
        req: request.req,
        code: state.code,
        animal: state.animal,
      },
      event.now,
    );
  }
  if (
    event.type === "user:cancel" &&
    state.kind === "game" &&
    state.creds.code &&
    (!state.cancel || event.now >= state.cancel.contactBy)
  ) {
    if (state.link.kind === "goneWithView") return clear(m, false);
    const request = held(m, event.now);
    return issue(
      m,
      { ...state, cancel: request, error: undefined },
      {
        kind: "request",
        request: "cancel",
        req: request.req,
        code: state.creds.code,
        secret: state.creds.secret,
      },
      event.now,
    );
  }
  if (
    event.type === "user:rematch" &&
    state.kind === "game" &&
    state.view?.status === "over" &&
    !state.view.otherLeft &&
    state.link.kind !== "goneWithView" &&
    (state.rematch.kind === "idle" || state.rematch.kind === "received")
  ) {
    const request = held(m, event.now);
    const round = state.view.round;
    return issue(
      m,
      {
        ...state,
        rematch: {
          kind: state.rematch.kind === "received" ? "starting" : "asking",
          round,
          ...request,
        },
      },
      {
        kind: "request",
        request: "rematch",
        req: request.req,
        creds: state.creds,
        round,
      },
      event.now,
    );
  }
  if (state.kind === "game" && state.view?.status === "playing") {
    if (
      event.type === "user:giveUp" &&
      state.resign.kind === "idle" &&
      state.link.kind !== "goneWithView"
    )
      return {
        m: { ...m, state: { ...state, resign: { kind: "giveUpConfirm" } } },
        effects: [],
      };
    if (event.type === "user:keepPlaying" && state.resign.kind !== "idle")
      return {
        m: {
          ...m,
          state: { ...state, resign: { kind: "idle" } },
          reconnecting: false,
        },
        effects: [],
      };
    if (
      event.type === "user:resign" &&
      state.link.kind !== "goneWithView" &&
      state.resign.kind === "giveUpConfirm"
    ) {
      const request = held(m, event.now);
      return issue(
        m,
        {
          ...state,
          resign: {
            kind: "resignPending",
            round: state.view.round,
            ...request,
          },
        },
        {
          kind: "request",
          request: "resign",
          creds: state.creds,
          round: state.view.round,
          req: request.req,
        },
        event.now,
      );
    }
  }
  if (
    event.type === "user:draw" &&
    state.kind === "game" &&
    state.view?.status === "playing" &&
    state.link.kind !== "goneWithView" &&
    state.resign.kind === "idle" &&
    state.move.kind === "idle" &&
    ((event.action === "offer" &&
      state.draw.kind === "idle" &&
      state.view.canOfferDraw) ||
      (event.action !== "offer" && state.draw.kind === "received"))
  ) {
    const request = held(m, event.now);
    const { round, moves } = state.view;
    return issue(
      m,
      {
        ...state,
        error: undefined,
        draw: {
          kind: event.action === "offer" ? "offering" : "answering",
          round,
          ply: moves.length,
          ...request,
        },
      },
      {
        kind: "request",
        request: "draw",
        req: request.req,
        creds: state.creds,
        round,
        ply: moves.length,
        action: event.action,
      },
      event.now,
    );
  }
  if (
    event.type === "user:move" &&
    state.kind === "game" &&
    state.view &&
    state.link.kind !== "goneWithView" &&
    state.resign.kind === "idle" &&
    state.move.kind === "idle" &&
    state.draw.kind !== "offering" &&
    state.view.status === "playing" &&
    state.view.you === state.view.turn
  ) {
    const chess = new Chess(state.view.fen);
    try {
      chess.move({
        from: event.uci.slice(0, 2),
        to: event.uci.slice(2, 4),
        promotion: event.uci[4],
      });
    } catch {
      return unchanged();
    }
    const request = held(m, event.now);
    const move: Move = {
      kind: "pending",
      ...request,
      round: state.view.round,
      ply: state.view.moves.length,
      uci: event.uci,
      optimisticFen: chess.fen(),
      resendAt: event.now + 2000,
    };
    return issue(
      m,
      { ...state, move, error: undefined },
      {
        kind: "request",
        request: "move",
        req: request.req,
        creds: state.creds,
        round: move.round,
        ply: move.ply,
        uci: move.uci,
      },
      event.now,
    );
  }
  if (
    event.type === "stream:error" &&
    state.kind === "game" &&
    state.session === event.session &&
    state.link.kind === "stream"
  ) {
    const result = recover(m, state, event.now);
    result.effects.unshift({ kind: "closeStream" });
    return result;
  }
  if (
    event.type === "stream:view" &&
    state.kind === "game" &&
    state.session === event.session &&
    state.link.kind !== "goneWithView"
  )
    return accept(m, state, event.view, event.now, true);
  if (event.type === "tick") {
    const deadlines: number[] = [];
    if ("contactBy" in state) deadlines.push(state.contactBy);
    if (state.kind === "game") {
      if (state.link.kind === "recovering")
        deadlines.push(state.link.contactBy);
      if (state.cancel) deadlines.push(state.cancel.contactBy);
      if (state.clock.kind === "checking")
        deadlines.push(state.clock.contactBy);
      if (state.draw.kind === "offering" || state.draw.kind === "answering")
        deadlines.push(state.draw.contactBy);
      if (state.resign.kind === "resignPending")
        deadlines.push(state.resign.contactBy);
      if (state.move.kind === "pending") deadlines.push(state.move.contactBy);
      if (state.rematch.kind === "asking" || state.rematch.kind === "starting")
        deadlines.push(state.rematch.contactBy);
      if (state.link.kind !== "goneWithView")
        deadlines.push(state.contactAt + 5000);
      if (state.link.kind === "retryWait" && event.now >= state.link.retryAt)
        return recover(
          { ...m, reconnecting: event.now >= state.contactAt + 5000 },
          state,
          event.now,
        );
      if (state.move.kind === "pending" && event.now >= state.move.resendAt) {
        const move = { ...state.move, resendAt: event.now + 2000 };
        return {
          m: {
            ...m,
            now: event.now,
            reconnecting: deadlines.some((d) => event.now >= d),
            state: { ...state, move },
          },
          effects: [
            {
              kind: "request",
              request: "move",
              req: move.req,
              creds: state.creds,
              round: move.round,
              ply: move.ply,
              uci: move.uci,
            },
          ],
        };
      }
      if (
        state.clock.kind === "running" &&
        state.link.kind !== "goneWithView" &&
        event.now > state.clock.retryAt
      ) {
        const request = held(m, event.now);
        return issue(
          m,
          {
            ...state,
            clock: {
              kind: "checking",
              deadline: state.clock.deadline,
              ...request,
            },
          },
          {
            kind: "request",
            request: "state",
            req: request.req,
            creds: state.creds,
          },
          event.now,
        );
      }
    }
    return {
      m: {
        ...m,
        now: event.now,
        reconnecting: deadlines.some((d) => event.now >= d),
      },
      effects: [],
    };
  }
  if (event.type !== "response") return unchanged();
  const result = event.result;
  if (state.kind === "createPending" && state.req === event.req) {
    if (result.kind === "created")
      return begin(
        m,
        {
          gameId: result.gameId,
          secret: result.secret,
          code: result.code,
          round: result.view.round,
          analyses: {},
        },
        result.view,
        event.now,
      );
    if (result.kind === "error")
      return {
        m: {
          ...m,
          reconnecting: false,
          state: { kind: "check", animal: state.animal, error: result.error },
        },
        effects: [],
      };
  }
  if (state.kind === "lookupPending" && state.req === event.req) {
    if (result.kind === "lookup")
      return {
        m: {
          ...m,
          reconnecting: false,
          state: {
            kind: "invite",
            code: state.code,
            host: result.hostAnimal,
            animal: state.animal,
          },
        },
        effects: [],
      };
    if (result.kind === "error")
      return {
        m: {
          ...m,
          reconnecting: false,
          state:
            state.via === "code"
              ? { kind: "code", animal: state.animal, error: result.error }
              : { kind: "entryError", via: "link", error: result.error },
        },
        effects: [],
      };
  }
  if (state.kind === "joinPending" && state.req === event.req) {
    if (result.kind === "joined")
      return begin(
        m,
        {
          gameId: result.gameId,
          secret: result.secret,
          round: result.view.round,
          analyses: {},
        },
        result.view,
        event.now,
      );
    if (result.kind === "error")
      return {
        m: {
          ...m,
          reconnecting: false,
          state: { kind: "entryError", via: "join", error: result.error },
        },
        effects: [],
      };
  }
  if (state.kind === "game") {
    if (
      state.signal.phase === "pending" &&
      state.signal.req === event.req &&
      (result.kind === "signalled" || result.kind === "error")
    ) {
      const samples =
        result.kind === "signalled"
          ? [...state.signal.samples, event.now - state.signal.sentAt].slice(-3)
          : state.signal.samples;
      return {
        m: {
          ...m,
          state: {
            ...state,
            signal: {
              ...signalData(state.signal),
              phase: "idle",
              nextAt: event.now + SIGNAL_REPORT_MS,
              samples,
            },
          },
        },
        effects: [],
      };
    }
    if (
      (state.rematch.kind === "asking" || state.rematch.kind === "starting") &&
      state.rematch.req === event.req
    ) {
      const game = {
        ...state,
        rematch: state.view
          ? rematchSample(state.view)
          : ({ kind: "idle" } as Rematch),
      };
      if (result.kind === "view")
        return accept(m, game, result.view, event.now);
      if (result.kind === "error") {
        if (result.error.status === 404) return gone(m, state);
        return result.error.view
          ? accept(m, game, result.error.view, event.now)
          : { m: { ...m, state: game, reconnecting: false }, effects: [] };
      }
    }
    if (
      state.resign.kind === "resignPending" &&
      state.resign.req === event.req
    ) {
      const game = { ...state, resign: { kind: "giveUpConfirm" } as Resign };
      if (result.kind === "view")
        return accept(m, game, result.view, event.now);
      if (result.kind === "error")
        return result.error.view
          ? accept(m, game, result.error.view, event.now)
          : {
              m: { ...m, now: event.now, state: game, reconnecting: false },
              effects: [],
            };
    }
    if (
      (state.draw.kind === "offering" || state.draw.kind === "answering") &&
      state.draw.req === event.req
    ) {
      const draw: DrawOffer = state.view
        ? drawSample(state.view)
        : { kind: "idle" };
      const game = {
        ...state,
        draw,
        error: result.kind === "error" ? result.error : undefined,
      };
      if (result.kind === "view")
        return accept(m, game, result.view, event.now);
      if (result.kind === "error")
        return result.error.view
          ? accept(m, game, result.error.view, event.now)
          : {
              m: { ...m, now: event.now, state: game, reconnecting: false },
              effects: [],
            };
    }
    if (state.clock.kind === "checking" && state.clock.req === event.req) {
      const clock: Clock = {
        kind: "running",
        deadline: state.clock.deadline,
        retryAt: event.now + 2000,
      };
      const game = { ...state, clock };
      if (result.kind === "view") {
        const accepted = accept(m, game, result.view, event.now);
        if (
          accepted.m.state.kind === "game" &&
          accepted.m.state.clock.kind === "running"
        )
          accepted.m.state.clock.retryAt = Math.max(
            accepted.m.state.clock.retryAt,
            event.now + 2000,
          );
        return accepted;
      }
      if (result.kind === "error")
        return { m: { ...m, now: event.now, state: game }, effects: [] };
    }
    if (state.cancel?.req === event.req) {
      if (
        result.kind === "cancelled" ||
        (result.kind === "error" && result.error.status === 404)
      )
        return clear(m, false);
      if (result.kind === "error") {
        const game = { ...state, cancel: undefined, error: result.error };
        return result.error.view
          ? accept(m, game, result.error.view, event.now)
          : { m: { ...m, state: game, reconnecting: false }, effects: [] };
      }
    }
    if (state.link.kind === "recovering" && state.link.req === event.req) {
      if (result.kind === "view") {
        const accepted = accept(
          m,
          {
            ...state,
            link: { kind: "stream" },
            signal: {
              ...state.signal,
              friend: undefined,
              lastStreamAt: undefined,
            },
          },
          result.view,
          event.now,
        );
        accepted.effects.push({
          kind: "openStream",
          creds: state.creds,
          session: state.session,
        });
        return accepted;
      }
      if (result.kind === "error") {
        if (result.error.status === 404) return gone(m, state);
        return {
          m: {
            ...m,
            now: event.now,
            state: {
              ...state,
              link: { kind: "retryWait", retryAt: event.now + 2000 },
            },
          },
          effects: [],
        };
      }
    }
    if (state.move.kind === "pending" && state.move.req === event.req) {
      if (result.kind === "view")
        return accept(
          m,
          { ...state, move: { kind: "idle" } },
          result.view,
          event.now,
        );
      if (result.kind === "error") {
        if (result.error.status === 0) return { m, effects: [] };
        const game = {
          ...state,
          move: { kind: "idle" } as Move,
          // A refused move without a view silently returns to the confirmed board.
          error: undefined,
        };
        return result.error.view
          ? accept(m, game, result.error.view, event.now)
          : { m: { ...m, state: game }, effects: [] };
      }
    }
  }
  return unchanged();
}

export type Screen =
  | { kind: "start"; animal?: Animal }
  | { kind: "check"; error?: FriendsError; reconnecting: boolean }
  | { kind: "code"; error?: FriendsError; reconnecting: boolean }
  | { kind: "loading"; reconnecting: boolean }
  | {
      kind: "invite";
      host: Animal;
      animal?: Animal;
      joining: boolean;
      reconnecting: boolean;
    }
  | { kind: "entryError"; error: FriendsError }
  | { kind: "review"; view: GameView; analyses: Record<string, unknown> }
  | {
      kind: "result";
      view: GameView;
      rematch: Rematch["kind"];
      gone: boolean;
      reconnecting: boolean;
    }
  | {
      kind: "waiting";
      code: string;
      gone: boolean;
      error?: FriendsError;
      reconnecting: boolean;
    }
  | {
      kind: "playing";
      view: GameView;
      signal?: FriendSignal;
      optimisticFen?: string;
      gone: boolean;
      reconnecting: boolean;
      error?: FriendsError;
      clock?: { side: GameView["turn"]; remaining: number };
      draw: DrawOffer["kind"];
      resign: Resign["kind"];
    };
export function screen(m: Machine): Screen {
  const s = m.state;
  switch (s.kind) {
    case "start":
      return { kind: "start", animal: s.animal };
    case "check":
      return { kind: "check", error: s.error, reconnecting: false };
    case "createPending":
      return { kind: "check", reconnecting: m.reconnecting };
    case "code":
      return { kind: "code", error: s.error, reconnecting: false };
    case "lookupPending":
      return s.via === "link"
        ? { kind: "loading", reconnecting: m.reconnecting }
        : { kind: "code", reconnecting: m.reconnecting };
    case "invite":
      return {
        kind: "invite",
        host: s.host,
        animal: s.animal,
        joining: false,
        reconnecting: false,
      };
    case "joinPending":
      return {
        kind: "invite",
        host: s.host,
        animal: s.animal,
        joining: true,
        reconnecting: m.reconnecting,
      };
    case "entryError":
      return { kind: "entryError", error: s.error };
    case "game":
      if (s.review.kind === "open")
        return {
          kind: "review",
          view: s.review.view,
          analyses: s.review.analyses,
        };
      if (!s.view) return { kind: "loading", reconnecting: m.reconnecting };
      if (s.view.status === "over" && s.view.result)
        return {
          kind: "result",
          view: s.view,
          rematch: s.rematch.kind,
          gone: s.link.kind === "goneWithView",
          reconnecting: m.reconnecting,
        };
      if (s.view.status === "waiting" && s.creds.code)
        return {
          kind: "waiting",
          code: s.creds.code,
          gone: s.link.kind === "goneWithView",
          error: s.error,
          reconnecting: m.reconnecting,
        };
      return {
        kind: "playing",
        view: s.view,
        signal: friendSignal(s, m),
        optimisticFen:
          s.move.kind === "pending" ? s.move.optimisticFen : undefined,
        gone: s.link.kind === "goneWithView",
        reconnecting: m.reconnecting,
        error: s.error,
        draw: s.draw.kind,
        resign: s.resign.kind,
        clock:
          s.clock.kind !== "off" &&
          s.view.status === "playing" &&
          s.clock.deadline - m.now <= 30000
            ? {
                side: s.view.turn,
                remaining: Math.max(0, s.clock.deadline - m.now),
              }
            : undefined,
      };
  }
}
