import { Chess } from "chess.js";
import type { Animal, GameView } from "../../shared/friends/types.js";
import type { FriendsError } from "./client.js";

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
  | { kind: "gone" };
type Game = {
  kind: "game";
  creds: Credentials;
  session: number;
  view?: GameView;
  link: Link;
  contactAt: number;
  move: Move;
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
  | { type: "user:back" }
  | { type: "user:home" }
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
        move: { kind: "idle" },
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
        move: { kind: "idle" },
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
function accept(m: Machine, game: Game, view: GameView, now: number): Result {
  const overdue = (move: Move) =>
    Boolean(
      (game.cancel && now >= game.cancel.contactBy) ||
      (game.link.kind === "recovering" && now >= game.link.contactBy) ||
      (move.kind === "pending" && now >= move.contactBy),
    );
  const previous = game.view;
  if (previous && view.version < previous.version)
    return {
      m: {
        ...m,
        now,
        reconnecting: overdue(game.move),
        state: { ...game, contactAt: now },
      },
      effects: [],
    };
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
    creds = { ...creds, round: view.round, analyses: {} };
    effects.push({ kind: "persist", creds });
  }
  const move =
    game.move.kind === "pending" &&
    (view.round !== game.move.round ||
      view.moves.length > game.move.ply ||
      view.status !== "playing")
      ? ({ kind: "idle" } as const)
      : game.move;
  return {
    m: {
      ...m,
      now,
      reconnecting: overdue(move),
      state: {
        ...game,
        creds,
        view,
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
    ...(state.move.kind === "pending" ? [state.move.req] : []),
    ...(state.cancel ? [state.cancel.req] : []),
  ];
}

export function step(m: Machine, event: Event): Result {
  const result = transition(m, event);
  const remaining = new Set(requests(result.m.state));
  const retired: Effect[] = requests(m.state)
    .filter((req) => !remaining.has(req))
    .map((req) => ({ kind: "retire", req }));
  return { ...result, effects: [...retired, ...result.effects] };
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
  if (event.type === "user:home") return clear(m, true);
  if (event.type === "user:back") {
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
    if (state.link.kind === "gone") return clear(m, false);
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
    event.type === "user:move" &&
    state.kind === "game" &&
    state.view &&
    state.link.kind !== "gone" &&
    state.move.kind === "idle" &&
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
      { ...state, move },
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
    state.link.kind !== "gone"
  )
    return accept(m, state, event.view, event.now);
  if (event.type === "tick") {
    const deadlines: number[] = [];
    if ("contactBy" in state) deadlines.push(state.contactBy);
    if (state.kind === "game") {
      if (state.link.kind === "recovering")
        deadlines.push(state.link.contactBy);
      if (state.cancel) deadlines.push(state.cancel.contactBy);
      if (state.move.kind === "pending") deadlines.push(state.move.contactBy);
      if (state.link.kind !== "gone") deadlines.push(state.contactAt + 5000);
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
          { ...state, link: { kind: "stream" } },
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
        if (result.error.status === 404) {
          if (!state.view) return clear(m, true);
          return {
            m: {
              ...m,
              reconnecting: false,
              state: {
                ...state,
                link: { kind: "gone" },
                move: { kind: "terminal" },
              },
            },
            effects: [{ kind: "closeStream" }],
          };
        }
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
      optimisticFen?: string;
      gone: boolean;
      reconnecting: boolean;
      error?: FriendsError;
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
      if (!s.view) return { kind: "loading", reconnecting: m.reconnecting };
      if (s.view.status === "waiting" && s.creds.code)
        return {
          kind: "waiting",
          code: s.creds.code,
          gone: s.link.kind === "gone",
          error: s.error,
          reconnecting: m.reconnecting,
        };
      return {
        kind: "playing",
        view: s.view,
        optimisticFen:
          s.move.kind === "pending" ? s.move.optimisticFen : undefined,
        gone: s.link.kind === "gone",
        reconnecting: m.reconnecting,
        error: s.error,
      };
  }
}
