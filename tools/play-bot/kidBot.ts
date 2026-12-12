import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { Chess } from "chess.js";
import stockfish from "stockfish";
import {
  createEngineClient,
  type EngineLine,
} from "../../src/web/engine/EngineClient.js";
import { toKidScore, winChance } from "../../src/web/coach/winChance.js";
import type { EngineTransport } from "../../src/web/engine/transport.js";

async function startEngine(build: "lite-single" | "single") {
  const process = spawn(
    globalThis.process.execPath,
    [stockfish.findEngine(build)],
    { stdio: ["pipe", "pipe", "inherit"] },
  );
  const lines = createInterface({ input: process.stdout });
  const transport: EngineTransport = {
    send(line) {
      process.stdin.write(`${line}\n`);
    },
    onLine(callback) {
      lines.on("line", callback);
      return () => lines.off("line", callback);
    },
    terminate() {
      lines.close();
      process.stdin.end();
      process.kill();
    },
  };
  const engine = createEngineClient(transport, {
    threads: 1,
    timeoutMs: 60000,
  });
  try {
    await engine.init();
  } catch (error) {
    engine.terminate();
    throw error;
  }
  return engine;
}

type Engine = Awaited<ReturnType<typeof startEngine>>;

export async function createKidBot(seed: number) {
  const engine = await startEngine("lite-single");
  // The full-network build is much stronger than the app's lite network but
  // large and slow, so it only confirms a suspected disagreement.
  let referee: Promise<Engine> | undefined;
  let state = seed >>> 0;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  const chance = (line: EngineLine, side: "w" | "b", kid: "w" | "b") =>
    winChance(toKidScore(line, side, kid));
  return {
    async resetSeed(nextSeed: number) {
      state = nextSeed >>> 0;
      await engine.newGame();
    },
    hint: () => random() < 0.2,
    nudge: () =>
      (["Try again", "Show me", "Keep my move"] as const)[
        Math.floor(random() * 3)
      ]!,
    async chooseMove(fen: string) {
      const board = new Chess(fen);
      const legal = board.moves().length;
      const candidates = (
        await engine.analyze(fen, {
          depth: 6,
          multiPv: legal,
        })
      ).filter((line) => line.uci.length === 4 || line.uci.endsWith("q"));
      if (!candidates.length) throw new Error(`No engine lines for ${fen}`);
      const best = chance(candidates[0]!, board.turn(), board.turn());
      const value = random();
      const intent =
        value < 0.7 ? "decent" : value < 0.9 ? "mistake" : "blunder";
      const target = intent === "decent" ? 0 : intent === "mistake" ? 12 : 25;
      const scored = candidates.map((line) => ({
        line,
        drop: best - chance(line, board.turn(), board.turn()),
      }));
      const eligible = scored.filter(({ drop }) =>
        intent === "decent"
          ? drop < 8
          : intent === "mistake"
            ? drop >= 8 && drop < 20
            : drop >= 20,
      );
      const pool = eligible.length
        ? eligible
        : scored.filter(
            ({ drop }) =>
              Math.abs(drop - target) ===
              Math.min(...scored.map((item) => Math.abs(item.drop - target))),
          );
      return {
        uci: pool[Math.floor(random() * pool.length)]!.line.uci,
        intent,
      };
    },
    /** Lite network at depth 16: cheap screen for every best or good move. */
    judge: (fen: string, uci: string) => measure(engine, fen, uci, 16),
    /** Full network at depth 22: confirms a screened disagreement. */
    async confirm(fen: string, uci: string) {
      referee ??= startEngine("single");
      return measure(await referee, fen, uci, 22);
    },
    async close() {
      engine.terminate();
      (await referee?.catch(() => undefined))?.terminate();
    },
  };
}
export type KidBot = Awaited<ReturnType<typeof createKidBot>>;

async function measure(
  engine: Engine,
  fen: string,
  uci: string,
  depth: number,
) {
  const board = new Chess(fen);
  const kid = board.turn();
  const before = await engine.analyze(fen, { depth });
  board.move({
    from: uci.slice(0, 2),
    to: uci.slice(2, 4),
    promotion: uci[4],
  });
  if (board.isGameOver()) return { dropDeep: 0, winAfterDeep: 100 };
  const after = await engine.analyze(board.fen(), { depth });
  if (!before[0] || !after[0]) throw new Error("Missing deep analysis");
  const winAfterDeep = winChance(toKidScore(after[0], board.turn(), kid));
  return {
    dropDeep: winChance(toKidScore(before[0], kid, kid)) - winAfterDeep,
    winAfterDeep,
  };
}
