import { readdir, rename, rm, rmdir } from "node:fs/promises";
import { parseArgs } from "node:util";
import { createServer } from "vite";
import { chromium } from "@playwright/test";
import { Chess } from "chess.js";

const { values } = parseArgs({
  options: {
    games: { type: "string", default: "1" },
    parallel: { type: "string", default: "1" },
    "slow-cpu": { type: "string", default: "1" },
    seed: { type: "string", default: "1" },
    "max-moves": { type: "string", default: "60" },
    out: { type: "string" },
    headed: { type: "boolean", default: false },
    verbose: { type: "boolean", default: false },
    help: { type: "boolean", default: false },
    "self-check": { type: "boolean", default: false },
  },
});
if (values.help) {
  console.log(
    "Usage: node tools/play-bot/run.mjs [--games N] [--parallel N] [--slow-cpu N] [--seed N] [--max-moves N] [--out DIR] [--headed] [--verbose] [--self-check]",
  );
} else {
  const number = (key, minimum) => {
    const value = Number(values[key]);
    if (!Number.isSafeInteger(value) || value < minimum)
      throw new Error(`--${key} must be an integer >= ${minimum}`);
    return value;
  };
  const games = number("games", 1),
    parallel = number("parallel", 1),
    slowCpu = number("slow-cpu", 1),
    seed = number("seed", 0),
    maxMoves = number("max-moves", 1);
  const stamp = new Date().toISOString().replaceAll(":", "-");
  const out =
    values.out ??
    `tools/play-bot/results/${stamp}-s${seed}${slowCpu > 1 ? `-cpu${slowCpu}` : ""}`;
  // The run writes into a staging directory next to --out and moves it into
  // place only once the report is complete, so a stopped or failed run leaves
  // no output behind.
  const existing = values["self-check"]
    ? null
    : await readdir(out).catch(() => null);
  if (existing?.length) throw new Error(`--out ${out} is not empty`);
  const staging = `${out.replace(/\/+$/, "")}.incomplete-${process.pid}`;
  const vite = await createServer({
    configFile: false,
    appType: "custom",
    server: { middlewareMode: true, watch: null, ws: false },
  });
  // Startup steps are kept as promises, so a signal that arrives while one is
  // still starting waits for it and then stops it.
  let serverStarting, chromeLaunching, browserConnecting, throttle;
  let playing, writing;
  const botsStarting = new Set();
  let shuttingDown;
  // Every step runs even when an earlier one fails.
  const shutdown = () =>
    (shuttingDown ??= (async () => {
      const cleanup = async (name, action) => {
        try {
          await action();
        } catch (error) {
          console.error(`${name} cleanup:`, error);
          process.exitCode = 1;
        }
      };
      const settled = (promise) => promise?.catch(() => undefined);
      await cleanup("Throttle", () => throttle?.stop());
      await cleanup("Browser", async () =>
        (await settled(browserConnecting))?.close(),
      );
      await cleanup("Chrome", async () =>
        (await settled(chromeLaunching))?.close(),
      );
      for (const starting of [...botsStarting])
        await cleanup("Engine", async () => (await settled(starting))?.close());
      // With Chrome and the engines closed, every game fails fast. Wait for
      // play and the report writer to finish, so no file lands in the staging
      // directory after it is removed.
      await cleanup("Play", () =>
        Promise.race([
          Promise.all([settled(playing), settled(writing)]),
          new Promise((resolve) => setTimeout(resolve, 15000).unref()),
        ]),
      );
      await cleanup("Partial output", () =>
        rm(staging, { recursive: true, force: true }),
      );
      await cleanup("Server", async () =>
        (await settled(serverStarting))?.stop(),
      );
      await cleanup("Vite", () => vite.close());
    })());
  // Chrome is launched with Playwright's own signal handling off, so this
  // handler alone decides what happens on Ctrl-C or SIGTERM: stop everything,
  // remove the server's temporary home, then exit 130 or 143. A second signal
  // exits at once.
  let interrupted = false;
  const stopped = new Error("Run stopped by a signal");
  const interrupt = (signal) => {
    const code = signal === "SIGTERM" ? 143 : 130;
    if (interrupted) process.exit(code);
    interrupted = true;
    process.exitCode = code;
    console.error(`${signal}: stopping the run`);
    void shutdown().finally(() => process.exit(code));
  };
  const onSigint = () => interrupt("SIGINT");
  const onSigterm = () => interrupt("SIGTERM");
  process.on("SIGINT", onSigint);
  process.on("SIGTERM", onSigterm);
  try {
    const { createKidBot } = await vite.ssrLoadModule(
      "/tools/play-bot/kidBot.ts",
    );
    if (values["self-check"]) {
      const starting = createKidBot(seed);
      botsStarting.add(starting);
      const bot = await starting;
      const positions = [
        new Chess().fen(),
        "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3",
        "8/3R4/1q4N1/8/4k3/4q1p1/4R3/7K w - - 0 1",
      ];
      for (let i = 0; i < 20; i++) {
        const fen = positions[i % positions.length];
        const move = await bot.chooseMove(fen);
        const deep = await bot.judge(fen, move.uci);
        console.log(
          `${i + 1}: ${move.uci} ${move.intent} drop=${deep.dropDeep.toFixed(1)} after=${deep.winAfterDeep.toFixed(1)}`,
        );
      }
    } else {
      const { startPawnpal } = await vite.ssrLoadModule(
        "/tools/play-bot/server.ts",
      );
      const { playGame, fileServerProblems } = await vite.ssrLoadModule(
        "/tools/play-bot/driver.ts",
      );
      const { writeReport } = await vite.ssrLoadModule(
        "/tools/play-bot/report.ts",
      );
      const { createRendererThrottle } = await vite.ssrLoadModule(
        "/tools/play-bot/throttle.ts",
      );
      if (interrupted) throw stopped;
      serverStarting = startPawnpal();
      const server = await serverStarting;
      if (interrupted) throw stopped;
      // launchServer, unlike launch, exposes Chrome's process, which the
      // throttle needs to know when Chrome exits. The bot connects to it over
      // a loopback WebSocket.
      chromeLaunching = chromium.launchServer({
        headless: !values.headed,
        ...(process.env.CI ? {} : { channel: "chrome" }),
        args: ["--disable-speech-api"],
        handleSIGINT: false,
        handleSIGTERM: false,
        handleSIGHUP: false,
        host: "127.0.0.1",
        port: 0,
      });
      const chrome = await chromeLaunching;
      if (interrupted) throw stopped;
      const endpoint = chrome.wsEndpoint();
      if ([4796, 4797, 4798, 4799].includes(Number(new URL(endpoint).port)))
        throw new Error(`Reserved port for Chrome: ${endpoint}`);
      browserConnecting = chromium.connect(endpoint);
      const browser = await browserConnecting;
      if (interrupted) throw stopped;
      throttle = createRendererThrottle(slowCpu, browser, chrome.process());
      const effectiveSlowdown = await throttle.start();
      if (slowCpu > 1)
        console.log(
          `--slow-cpu ${slowCpu}: Web Worker runs ${effectiveSlowdown.toFixed(1)}x slower`,
        );
      let next = 1;
      const results = [];
      playing = Promise.all(
        Array.from({ length: Math.min(parallel, games) }, async () => {
          const starting = createKidBot(seed);
          botsStarting.add(starting);
          const bot = await starting;
          try {
            while (!interrupted) {
              const game = next++;
              if (game > games) break;
              await bot.resetSeed((seed + Math.imul(game, 2654435761)) >>> 0);
              const context = await browser.newContext({
                viewport: { width: 1280, height: 800 },
                locale: "en-US",
              });
              try {
                results.push(
                  await playGame(await context.newPage(), {
                    url: server.url,
                    game,
                    maxMoves,
                    out: staging,
                    bot,
                    slowCpu,
                    verbose: values.verbose,
                  }),
                );
              } finally {
                await context.close();
              }
            }
          } finally {
            await bot.close();
            botsStarting.delete(starting);
          }
        }),
      );
      await playing;
      if (interrupted) throw stopped;
      const slowdownAfterRun = await throttle.recheck();
      if (slowCpu > 1)
        console.log(
          `--slow-cpu ${slowCpu}: after the games, Web Worker runs ${slowdownAfterRun.toFixed(1)}x slower`,
        );
      const throttleFailure = throttle.failure();
      if (throttleFailure)
        throw new Error(
          `--slow-cpu stopped during the run: ${throttleFailure}`,
        );
      results.sort((a, b) => a.game - b.game);
      fileServerProblems(results, server.takeProblems());
      writing = writeReport(
        staging,
        {
          games,
          parallel,
          slowCpu,
          effectiveSlowdown: Number(effectiveSlowdown.toFixed(1)),
          slowdownAfterRun: Number(slowdownAfterRun.toFixed(1)),
          seed,
          maxMoves,
          headed: values.headed,
        },
        results,
      );
      await writing;
      if (interrupted) throw stopped;
      if (existing) await rmdir(out);
      await rename(staging, out);
      console.log(`Saved ${results.length} games to ${out}`);
    }
  } catch (error) {
    // After a signal, play fails as its browser and engines close. That is
    // expected, so only errors from a run that was not stopped are reported.
    if (!interrupted) throw error;
  } finally {
    // After a signal, the signal handler exits once this shutdown finishes.
    await shutdown();
    process.off("SIGINT", onSigint);
    process.off("SIGTERM", onSigterm);
  }
}
