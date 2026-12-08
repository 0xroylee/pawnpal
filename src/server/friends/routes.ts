import { createHash } from "node:crypto";
import { Hono, type Context } from "hono";
import { streamSSE } from "hono/streaming";
import type { Color } from "chess.js";
import type { FriendRecord, SignalReport } from "../../shared/friends/types.ts";
import { LibraryFault } from "../db/fault.ts";
import { jsonBody } from "../db/jsonBody.ts";
import { FriendFault } from "./fault.ts";
import {
  applyMove,
  answerDraw,
  createInvite,
  join,
  leave,
  offerDraw,
  requestRematch,
  resign,
  SIGNAL_TTL_MS,
  settleClock,
  view,
  type FriendDeps,
} from "./friendGame.ts";
import {
  cancelSchema,
  drawSchema,
  gameSchema,
  inviteSchema,
  moveSchema,
  signalSchema,
} from "./schemas.ts";
import type { FriendStore } from "./store.ts";

type Dependencies = {
  store: FriendStore;
  now: FriendDeps["now"];
  random: FriendDeps["random"];
  newCode?: () => string;
  rateKey: (context: Context) => string;
};
const HOUR = 3600000;
function keepUntil(record: FriendRecord): number {
  if (record.status === "waiting") return record.expiresAt;
  if (record.status === "over") return record.endedAt! + HOUR;
  return record.turnStartedAt! + 180000 + HOUR;
}
function colorFor(record: FriendRecord, secret: string): Color {
  const hash = createHash("sha256").update(secret).digest("hex");
  if (record.players.w.secretHash === hash) return "w";
  if (record.players.b?.secretHash === hash) return "b";
  throw new FriendFault(403, "forbidden");
}
function absent(): never {
  throw new FriendFault(404, "not-found");
}
function used(): never {
  throw new FriendFault(409, "used");
}

export function friendRoutes(deps: Dependencies) {
  const app = new Hono();
  const gameDeps = { now: deps.now, random: deps.random };
  const newCode =
    deps.newCode ??
    (() => {
      let code = "";
      while (code.length < 6) {
        for (const byte of deps.random(6)) {
          if (byte < 250 && code.length < 6) code += String(byte % 10);
        }
      }
      return code;
    });
  app.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    await next();
  });
  app.onError((error, c) => {
    if (error instanceof FriendFault)
      return c.json({ error: error.reason }, error.status);
    if (error instanceof LibraryFault)
      return c.json({ error: error.message }, error.status);
    throw error;
  });
  async function gate(c: Context) {
    const key = deps.rateKey(c);
    if ((await deps.store.peek(key)) >= 10)
      throw new FriendFault(429, "rate-limit");
    return key;
  }
  async function failure(key: string, error: unknown): Promise<never> {
    if (
      error instanceof FriendFault &&
      (error.status === 404 || error.status === 409)
    )
      await deps.store.increment(key, 60);
    throw error;
  }
  function validCode(code: string) {
    if (!/^\d{6}$/.test(code)) absent();
  }
  app.post("/invites", async (c) => {
    const { animal } = await jsonBody(c, inviteSchema);
    for (let attempt = 0; attempt < 10; attempt++) {
      const { record, secret } = createInvite(animal, {
        ...gameDeps,
        code: newCode(),
      });
      if ((await deps.store.create(record, keepUntil(record))) === "ok")
        return c.json(
          {
            code: record.code,
            gameId: record.gameId,
            secret,
            view: view(record, "w", gameDeps),
          },
          201,
        );
    }
    throw new FriendFault(503, "unavailable");
  });
  app.get("/invites/:code", async (c) => {
    const key = await gate(c);
    try {
      const code = c.req.param("code");
      validCode(code);
      const found = await deps.store.byCode(code);
      if (!found) return absent();
      if (!found.record || found.record.status !== "waiting") return used();
      return c.json({ hostAnimal: found.record.players.w.animal });
    } catch (error) {
      return failure(key, error);
    }
  });
  app.post("/invites/:code/join", async (c) => {
    const key = await gate(c);
    try {
      const { animal } = await jsonBody(c, inviteSchema);
      const code = c.req.param("code");
      validCode(code);
      let bound: string | undefined;
      for (let attempt = 0; attempt < 3; attempt++) {
        const found = await deps.store.byCode(code);
        if (!found || (bound && found.gameId !== bound)) return absent();
        bound = found.gameId;
        if (!found.record || found.record.status !== "waiting") return used();
        const result = join(found.record, animal, gameDeps);
        if (
          (await deps.store.put(result.record, keepUntil(result.record))) ===
          "ok"
        )
          return c.json({
            gameId: result.record.gameId,
            secret: result.secret,
            view: view(result.record, "b", gameDeps),
          });
      }
      return used();
    } catch (error) {
      return failure(key, error);
    }
  });
  app.post("/invites/:code/cancel", async (c) => {
    const { secret } = await jsonBody(c, cancelSchema);
    const code = c.req.param("code");
    validCode(code);
    let bound: string | undefined;
    for (let attempt = 0; attempt < 3; attempt++) {
      const found = await deps.store.byCode(code);
      if (!found || (bound && found.gameId !== bound) || !found.record)
        return absent();
      bound = found.gameId;
      const color = colorFor(found.record, secret);
      if (color !== (found.record.round % 2 === 1 ? "w" : "b"))
        throw new FriendFault(403, "forbidden");
      if (found.record.status !== "waiting")
        return c.json(view(found.record, color, gameDeps), 409);
      if (
        (await deps.store.deleteIfVersion(
          found.gameId,
          found.record.version,
        )) === "ok"
      )
        return c.body(null, 204);
    }
    const found = await deps.store.byCode(code);
    if (!found || found.gameId !== bound || !found.record) return absent();
    return c.json(
      view(found.record, colorFor(found.record, secret), gameDeps),
      409,
    );
  });
  async function readSettled(id: string, secret: string) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const found = await deps.store.getWithSignals(id);
      if (!found) return absent();
      const { record, signals } = found;
      const color = colorFor(record, secret);
      const settled = settleClock(record, gameDeps);
      if (
        settled === record ||
        (await deps.store.put(settled, keepUntil(settled))) === "ok"
      )
        return { record: settled, color, signals };
    }
    const found = await deps.store.getWithSignals(id);
    if (!found) return absent();
    return { ...found, color: colorFor(found.record, secret) };
  }
  function projected(
    record: FriendRecord,
    color: Color,
    signals: Partial<Record<Color, SignalReport>>,
  ) {
    const otherSignal = signals[color === "w" ? "b" : "w"];
    return {
      ...view(record, color, gameDeps),
      ...(record.status === "playing" && otherSignal ? { otherSignal } : {}),
    };
  }
  app.get("/games/:id", async (c) => {
    const { record, color, signals } = await readSettled(
      c.req.param("id"),
      c.req.query("secret") ?? "",
    );
    return c.json(projected(record, color, signals));
  });
  app.get("/games/:id/events", async (c) => {
    const id = c.req.param("id");
    const secret = c.req.query("secret") ?? "";
    const first = await readSettled(id, secret);
    const response = streamSSE(c, async (stream) => {
      let state = projected(first.record, first.color, first.signals);
      let last = performance.now();
      let lastSignal = JSON.stringify(state.otherSignal ?? null);
      const emit = async () => {
        await stream.writeSSE({
          event: "state",
          id: String(state.version),
          data: JSON.stringify(state),
        });
        last = performance.now();
        lastSignal = JSON.stringify(state.otherSignal ?? null);
      };
      await emit();
      while (!stream.aborted) {
        const pollStarted = performance.now();
        await stream.sleep(Math.max(0, pollStarted + 1000 - performance.now()));
        if (stream.aborted) break;
        const pending = readSettled(id, secret).then(
          (current) => ({ current }),
          () => ({ current: undefined }),
        );
        while (!stream.aborted) {
          let timer: ReturnType<typeof setTimeout> | undefined;
          const heartbeat = new Promise<undefined>((resolve) => {
            timer = setTimeout(
              () => resolve(undefined),
              Math.max(0, last + 2000 - performance.now()),
            );
          });
          const result = await Promise.race([pending, heartbeat]);
          clearTimeout(timer);
          if (!result) {
            state = { ...state, serverTime: deps.now(id) };
            await emit();
            continue;
          }
          if (!result.current) return;
          const next = projected(
            result.current.record,
            result.current.color,
            result.current.signals,
          );
          if (
            next.version !== state.version ||
            next.serverTime !== state.serverTime ||
            JSON.stringify(next.otherSignal ?? null) !== lastSignal
          ) {
            state = next;
            await emit();
          } else {
            state = next;
          }
          break;
        }
      }
    });
    response.headers.set("Cache-Control", "no-store");
    return response;
  });
  type GameAction = {
    secret: string;
    round: number;
    ply?: number;
    uci?: string;
    action?: "offer" | "accept" | "decline";
  };
  async function perform(
    c: Context,
    input: GameAction,
    kind: "move" | "draw" | "resign" | "rematch" | "leave",
  ) {
    const id = c.req.param("id") ?? "";
    for (let attempt = 0; attempt < 3; attempt++) {
      const at = deps.now(id);
      const attemptDeps = { ...gameDeps, now: () => at };
      let record = await deps.store.get(id);
      if (!record) return absent();
      const color = colorFor(record, input.secret);
      if (input.round !== record.round)
        return c.json(view(record, color, gameDeps), 409);
      if (kind === "move" || kind === "draw") {
        const ply = input.ply!;
        if (
          kind === "move" &&
          ply === record.moves.length - 1 &&
          record.moves[ply] === input.uci &&
          color === (ply % 2 === 0 ? "w" : "b")
        )
          return c.json(view(record, color, gameDeps));
        if (
          ply !== record.moves.length ||
          color !== (record.moves.length % 2 === 0 ? "w" : "b")
        )
          return c.json(view(record, color, gameDeps), 409);
      }
      const settled = settleClock(record, attemptDeps);
      if (settled !== record) {
        if ((await deps.store.put(settled, keepUntil(settled))) === "conflict")
          continue;
        record = settled;
      }
      try {
        const action = { color, round: input.round };
        let next: FriendRecord;
        if (kind === "move")
          next = applyMove(
            record,
            { ...action, ply: input.ply!, uci: input.uci! },
            attemptDeps,
          );
        else if (kind === "draw")
          next =
            input.action === "offer"
              ? offerDraw(record, { ...action, ply: input.ply! }, attemptDeps)
              : answerDraw(
                  record,
                  {
                    ...action,
                    ply: input.ply!,
                    accept: input.action === "accept",
                  },
                  attemptDeps,
                );
        else if (kind === "resign") next = resign(record, action, attemptDeps);
        else if (kind === "rematch")
          next = requestRematch(record, action, attemptDeps);
        else next = leave(record, action, attemptDeps);
        if (
          next === record ||
          (await deps.store.put(next, keepUntil(next))) === "ok"
        )
          return c.json(view(next, colorFor(next, input.secret), gameDeps));
      } catch (error) {
        if (error instanceof FriendFault && error.status === 409)
          return c.json(view(record, color, gameDeps), 409);
        throw error;
      }
    }
    const current = await deps.store.get(id);
    if (!current) return absent();
    return c.json(
      view(current, colorFor(current, input.secret), gameDeps),
      409,
    );
  }
  app.post("/games/:id/signal", async (c) => {
    const { secret, round, link, rttMs } = await jsonBody(c, signalSchema);
    const id = c.req.param("id");
    const at = deps.now(id);
    const record = await deps.store.get(id);
    if (!record) return absent();
    const color = colorFor(record, secret);
    if (round !== record.round) throw new FriendFault(409, "conflict");
    await deps.store.putSignal(id, {
      round,
      color,
      report: { at, link, ...(rttMs === undefined ? {} : { rttMs }) },
      ttlMs: SIGNAL_TTL_MS,
    });
    return c.body(null, 204);
  });
  app.post("/games/:id/moves", async (c) =>
    perform(c, await jsonBody(c, moveSchema), "move"),
  );
  app.post("/games/:id/draw", async (c) =>
    perform(c, await jsonBody(c, drawSchema), "draw"),
  );
  app.post("/games/:id/resign", async (c) =>
    perform(c, await jsonBody(c, gameSchema), "resign"),
  );
  app.post("/games/:id/rematch", async (c) =>
    perform(c, await jsonBody(c, gameSchema), "rematch"),
  );
  app.post("/games/:id/leave", async (c) =>
    perform(c, await jsonBody(c, gameSchema), "leave"),
  );
  return app;
}
