import { spawn } from "node:child_process";
import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type ServerProblem = { time: number; detail: string };

export async function startPawnpal() {
  try {
    await access("dist/server/main.js");
  } catch {
    throw new Error("Production build missing; run bun run build first");
  }
  const home = await mkdtemp(join(tmpdir(), "pawnpal-play-bot-"));
  const child = spawn(
    process.execPath,
    ["bin/pawnpal.js", "--no-open", "--port", "0"],
    { env: { ...process.env, PAWNPAL_HOME: home, PAWNPAL_DEV: "1" } },
  );
  let stderr = "";
  // Server errors and an unexpected exit, each with the time it happened, so
  // the game in play files it against the move in play at that moment.
  const problems: ServerProblem[] = [];
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk;
    problems.push({ time: Date.now(), detail: `Server: ${chunk.trim()}` });
  });
  let stopping = false;
  let exited = false;
  child.on("exit", (code, signal) => {
    exited = true;
    if (!stopping)
      problems.push({
        time: Date.now(),
        detail: `Server exited: code ${code}, signal ${signal}`,
      });
  });
  /** Problems not yet filed by any game, oldest first. Each is handed out once. */
  const takeProblems = () => problems.splice(0);
  let stopPromise: Promise<void> | undefined;
  function stop() {
    return (stopPromise ??= cleanup());
  }
  async function cleanup() {
    stopping = true;
    try {
      if (!exited && child.pid) {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error("Server shutdown timed out")),
            5000,
          );
          child.once("exit", () => {
            clearTimeout(timer);
            resolve();
          });
          if (!child.kill()) {
            clearTimeout(timer);
            reject(new Error("Could not stop server"));
          }
        });
      }
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  }
  try {
    const url = await new Promise<string>((resolve, reject) => {
      let output = "";
      const timer = setTimeout(
        () => reject(new Error(`Server startup timed out: ${stderr}`)),
        10000,
      );
      child.once("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.once("exit", (code) => {
        if (!stopping) {
          clearTimeout(timer);
          reject(new Error(`Server exited ${code}: ${stderr}`));
        }
      });
      child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
        output += chunk;
        const match =
          /pawnpal is running at (http:\/\/127\.0\.0\.1:(\d+))/.exec(output);
        if (match) {
          clearTimeout(timer);
          if ([4796, 4797, 4798, 4799].includes(Number(match[2])))
            reject(new Error(`Reserved port ${match[2]}`));
          else resolve(match[1]!);
        }
      });
    });
    return { url, child, stop, takeProblems };
  } catch (error) {
    await stop();
    throw error;
  }
}
