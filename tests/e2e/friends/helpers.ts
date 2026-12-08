import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import {
  expect,
  type APIRequestContext,
  type Browser,
  type TestInfo,
} from "@playwright/test";
import type { Animal, GameView } from "../../../src/shared/friends/types.js";
import { stopServer } from "../helpers.js";

export type Player = { gameId: string; secret: string };
export type Invite = Player & { code: string; view: GameView };
export type Joined = Player & { view: GameView };
export const friendSizes = (testInfo: TestInfo) =>
  testInfo.project.name === "friends-webkit"
    ? [{ width: 390, height: 844 }]
    : [
        { width: 390, height: 844 },
        { width: 844, height: 390 },
      ];

export async function twoPhones(
  browser: Browser,
  baseURL: string,
  viewport: { width: number; height: number },
) {
  const host = await browser.newContext({ locale: "en-US", baseURL, viewport });
  try {
    const guest = await browser.newContext({
      locale: "en-US",
      baseURL,
      viewport,
    });
    return {
      host,
      guest,
      close: async () => {
        await Promise.all([host.close(), guest.close()]);
      },
    };
  } catch (error) {
    await host.close();
    throw error;
  }
}
async function json<T>(
  response: Awaited<ReturnType<APIRequestContext["post"]>>,
  status = 200,
): Promise<T> {
  expect(response.status()).toBe(status);
  return response.json() as Promise<T>;
}
export async function createInvite(
  request: APIRequestContext,
  animal: Animal = "fox",
): Promise<Invite> {
  return json(
    await request.post("/api/friends/invites", { data: { animal } }),
    201,
  );
}
export async function joinInvite(
  request: APIRequestContext,
  code: string,
  animal: Animal = "owl",
): Promise<Joined> {
  return json(
    await request.post(`/api/friends/invites/${code}/join`, {
      data: { animal },
    }),
  );
}
export function gamePost(
  request: APIRequestContext,
  player: Player,
  route: string,
  data: Record<string, unknown>,
) {
  return request.post(`/api/friends/games/${player.gameId}/${route}`, {
    data: { secret: player.secret, ...data },
  });
}
export async function move(
  request: APIRequestContext,
  player: Player,
  round: number,
  ply: number,
  uci: string,
): Promise<GameView> {
  return json(await gamePost(request, player, "moves", { round, ply, uci }));
}
export async function draw(
  request: APIRequestContext,
  player: Player,
  round: number,
  ply: number,
  action: "offer" | "accept" | "decline",
): Promise<GameView> {
  return json(await gamePost(request, player, "draw", { round, ply, action }));
}
export async function resign(
  request: APIRequestContext,
  player: Player,
  round: number,
): Promise<GameView> {
  return json(await gamePost(request, player, "resign", { round }));
}
export async function rematch(
  request: APIRequestContext,
  player: Player,
  round: number,
): Promise<GameView> {
  return json(await gamePost(request, player, "rematch", { round }));
}
export async function leave(
  request: APIRequestContext,
  player: Player,
  round: number,
): Promise<GameView> {
  return json(await gamePost(request, player, "leave", { round }));
}
export async function gameView(
  request: APIRequestContext,
  player: Player,
): Promise<GameView> {
  return json(
    await request.get(`/api/friends/games/${player.gameId}`, {
      params: { secret: player.secret },
    }),
  );
}
export async function advanceClock(
  request: APIRequestContext,
  gameId: string,
  advanceMs: number,
) {
  expect(
    (
      await request.post("/api/friends/dev/clock", {
        data: { gameId, advanceMs },
      })
    ).status(),
  ).toBe(200);
}
export async function freezeClock(request: APIRequestContext, gameId: string) {
  expect(
    (
      await request.post("/api/friends/dev/clock", {
        data: { gameId, advanceMs: 0, freeze: true },
      })
    ).status(),
  ).toBe(200);
}
export async function withPrivateServer<T>(
  run: (url: string) => Promise<T>,
): Promise<T> {
  const child = spawn(process.execPath, [
    "scripts/serve-friends.mjs",
    "site-dist",
    "--port",
    "0",
  ]);
  let output = "";
  try {
    const url = await new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error(`Friend server did not start: ${output}`)),
        10_000,
      );
      child.once("exit", (code) => {
        clearTimeout(timeout);
        reject(new Error(`Friend server exited with ${code}: ${output}`));
      });
      child.once("error", (error) => {
        clearTimeout(timeout);
        reject(error);
      });
      child.stderr.setEncoding("utf8").on("data", (data: string) => {
        output += data;
      });
      child.stdout.setEncoding("utf8").on("data", (data: string) => {
        output += data;
        const match = / at (http:\/\/127\.0\.0\.1:\d+)/.exec(output);
        if (match?.[1]) {
          clearTimeout(timeout);
          resolve(match[1]);
        }
      });
    });
    return await run(url);
  } finally {
    await stopServer(child, "SIGTERM");
  }
}
// Record requests at the real relay, including requests from both browser and API clients.
export async function withAuditedServer(
  run: (
    url: string,
    visits: (method: string, path: string) => number,
  ) => Promise<void>,
) {
  const audit = `import { Server } from "node:http";
const emit = Server.prototype.emit;
Server.prototype.emit = function(event, ...args) {
  if (event === "request" && args[0]?.url?.startsWith("/api/friends/"))
    console.log("AUDIT " + args[0].method + " " + args[0].url.split("?")[0]);
  return emit.call(this, event, ...args);
};`;
  const child = spawn(process.execPath, [
    "--import",
    `data:text/javascript,${encodeURIComponent(audit)}`,
    "scripts/serve-friends.mjs",
    "site-dist",
    "--port",
    "0",
  ]);
  const lines: string[] = [];
  const output = createInterface({ input: child.stdout });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (data: string) => {
    stderr += data;
  });
  try {
    const url = await new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error(`Friend server did not start: ${stderr}`)),
        10_000,
      );
      child.once("error", reject);
      child.once("exit", (code) =>
        reject(new Error(`Friend server exited: ${code} ${stderr}`)),
      );
      output.on("line", (line) => {
        if (line.startsWith("AUDIT ")) lines.push(line.slice(6));
        const match = / at (http:\/\/127\.0\.0\.1:\d+)/.exec(line);
        if (match?.[1]) {
          clearTimeout(timeout);
          resolve(match[1]);
        }
      });
    });
    await run(
      url,
      (method, path) =>
        lines.filter((line) => line === `${method} ${path}`).length,
    );
  } finally {
    output.close();
    await stopServer(child, "SIGTERM");
  }
}

export const checkmateMoves = ["f2f3", "e7e5", "g2g4", "d8h4"];
export const ruleDrawMoves = [
  "g1f3",
  "g8f6",
  "f3g1",
  "f6g8",
  "g1f3",
  "g8f6",
  "f3g1",
  "f6g8",
];
export const kingAndPawnMoves = [
  "d2d3",
  "c7c6",
  "g2g3",
  "e7e6",
  "g3g4",
  "d7d6",
  "g4g5",
  "d8g5",
  "c1e3",
  "g5e3",
  "f2e3",
  "b8a6",
  "a2a4",
  "h7h6",
  "d3d4",
  "d6d5",
  "a1a3",
  "f7f6",
  "h2h4",
  "f8a3",
  "b1a3",
  "e8f7",
  "c2c4",
  "d5c4",
  "a3c4",
  "a8b8",
  "c4d2",
  "h8h7",
  "d2c4",
  "c8d7",
  "d1c2",
  "b7b6",
  "c2h7",
  "e6e5",
  "h7g8",
  "f7e7",
  "c4b6",
  "b8g8",
  "b6d7",
  "e7d7",
  "d4e5",
  "f6e5",
  "h4h5",
  "g7g6",
  "h5g6",
  "g8g6",
  "h1h6",
  "g6h6",
  "e3e4",
  "h6h7",
  "b2b3",
  "h7f7",
  "g1f3",
  "f7f3",
  "e2f3",
  "d7e8",
  "f1a6",
  "c6c5",
  "a6e2",
  "e8f8",
  "e1d2",
  "f8e7",
  "d2e3",
  "e7d6",
  "a4a5",
  "a7a6",
  "e2a6",
  "d6d7",
  "a6b5",
  "d7e6",
  "b5d3",
  "c5c4",
  "d3c4",
  "e6d6",
  "c4e6",
  "d6e6",
];
export async function seedMoves(
  request: APIRequestContext,
  host: Player,
  guest: Player,
  moves: readonly string[],
  round = 1,
) {
  let result: GameView | undefined;
  for (const [ply, uci] of moves.entries())
    result = await move(request, ply % 2 === 0 ? host : guest, round, ply, uci);
  return result;
}
