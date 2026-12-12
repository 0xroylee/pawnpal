import { Chess } from "chess.js";
import type { ConsoleMessage, Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { KidBot } from "./kidBot.js";
import type { ServerProblem } from "./server.js";

type Event = {
  time: number;
  kind: string;
  value: string;
  ply?: number;
  late?: string;
};
type Issue = {
  kind: string;
  game: number;
  level: number;
  color: string;
  ply: number;
  fenBefore: string;
  moveUci: string;
  moveSan: string;
  grade: string | null;
  late: string | null;
  timings: Record<string, number | null>;
  devPath: string;
  screenshot: string | null;
  time: number;
  detail: string;
};
type MoveContext = {
  ply: number;
  fenBefore: string;
  moveUci: string;
  moveSan: string;
  grade: string | null;
  late: string | null;
  latency: number | null;
};
export type GameLog = {
  game: number;
  level: number;
  color: string;
  result: string;
  issues: Issue[];
  latencies: number[];
  slow: number;
  terminalMoves: number;
  appLate: number;
  /** When the game started and ended, and the move in play over time. */
  startedAt: number;
  endedAt: number;
  moments: { time: number; context: MoveContext }[];
};

function makeIssue(
  log: GameLog,
  kind: string,
  detail: string,
  time: number,
  context: MoveContext,
  screenshot: string | null,
): Issue {
  return {
    kind,
    game: log.game,
    level: log.level,
    color: log.color,
    ...context,
    timings: { gradeMs: context.latency },
    devPath: `/?fen=${encodeURIComponent(context.fenBefore)}&color=${log.color}&level=${log.level}`,
    screenshot,
    detail,
    time,
  };
}

/**
 * Files each server problem once, after all games, against the move in play
 * when it happened. With several games in play, it goes to the game whose
 * move started most recently, and names the others.
 */
export function fileServerProblems(logs: GameLog[], problems: ServerProblem[]) {
  for (const problem of problems) {
    const moveAt = (log: GameLog) =>
      [...log.moments].reverse().find((item) => item.time <= problem.time);
    const inPlay = logs
      .filter(
        (log) => log.startedAt <= problem.time && problem.time <= log.endedAt,
      )
      .map((log) => ({ log, moment: moveAt(log)! }))
      .sort((a, b) => b.moment.time - a.moment.time);
    const [chosen, ...others] = inPlay;
    if (chosen) {
      const also = others
        .map(
          ({ log, moment }) =>
            `game ${log.game} ply ${moment.context.ply}${moment.context.moveSan ? ` ${moment.context.moveSan}` : ""}`,
        )
        .join(", ");
      chosen.log.issues.push(
        makeIssue(
          chosen.log,
          "crash",
          also ? `${problem.detail} (also in play: ${also})` : problem.detail,
          problem.time,
          chosen.moment.context,
          null,
        ),
      );
      continue;
    }
    // No game in play: file it against the game that last ended before it.
    const before = logs
      .filter((log) => log.endedAt < problem.time)
      .sort((a, b) => b.endedAt - a.endedAt)[0];
    const log = before ?? logs[0];
    if (!log) continue;
    log.issues.push(
      makeIssue(
        log,
        "crash",
        `${problem.detail} (no game in play)`,
        problem.time,
        log.moments.at(-1)!.context,
        null,
      ),
    );
  }
}
type Options = {
  url: string;
  game: number;
  maxMoves: number;
  out: string;
  bot: KidBot;
  slowCpu: number;
  verbose: boolean;
};

/** The game cannot go on: the page stopped answering or a wait ran out. */
class Stuck extends Error {}

// Playwright sends page.evaluate, count() and isVisible() with no timeout, so
// a frozen renderer would hang the bot. Every read from the page gets this
// long to answer; a page that does not is stuck.
const pageReadMs = 5000;

async function ask<T>(work: Promise<T>, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Stuck(`page not responding: ${what}`)),
      pageReadMs,
    );
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}

export async function playGame(page: Page, opts: Options): Promise<GameLog> {
  const level = ((opts.game - 1) % 8) + 1;
  const color = opts.game % 2 ? "w" : "b";
  const log: GameLog = {
    game: opts.game,
    level,
    color,
    result: "unknown",
    issues: [],
    latencies: [],
    slow: 0,
    terminalMoves: 0,
    appLate: 0,
    startedAt: Date.now(),
    endedAt: 0,
    moments: [],
  };
  page.setDefaultTimeout(10000);
  page.setDefaultNavigationTimeout(30000);
  const crashTasks: Promise<void>[] = [];
  let capturing = true;
  const captureCrash = (detail: string, time = Date.now()) => {
    if (capturing) crashTasks.push(issue("crash", detail, time));
  };
  const onPageError = (error: Error) =>
    captureCrash(`pageerror: ${error.message}`);
  const onConsole = (message: ConsoleMessage) => {
    if (message.type() === "error") captureCrash(`console: ${message.text()}`);
  };
  page.on("pageerror", onPageError);
  page.on("console", onConsole);
  await page.exposeBinding(
    "botWorkerError",
    (_source, message: string, time: number) => {
      captureCrash(`worker: ${message}`, time);
    },
  );
  await page.addInitScript(() => {
    const target = window as unknown as {
      botEvents: Event[];
      botWorkerError: (message: string, time: number) => void;
    };
    target.botEvents = [];
    const seen = new Map<string, string>();
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.addEventListener("error", (event) => {
          target.botWorkerError(event.message, Date.now());
        });
      }
    };
    const scan = () => {
      const add = (
        key: string,
        kind: string,
        value: string,
        extra: { ply?: number; late?: string } = {},
      ) => {
        if (seen.get(key) === value) return;
        seen.set(key, value);
        target.botEvents.push({ time: Date.now(), kind, value, ...extra });
      };
      document
        .querySelectorAll('[data-testid="coach-text"]')
        .forEach((el) =>
          add(
            "coach",
            "coach",
            `${el.getAttribute("data-mode") ?? ""}:${el.querySelector(".pp-typing") ? "[thinking]" : (el.textContent ?? "").trim()}`,
          ),
        );
      for (const key of seen.keys()) {
        if (
          key.startsWith("grade-") &&
          !document.querySelector(`tr[data-ply="${key.slice(6)}"]`)
        )
          seen.delete(key);
      }
      if (!document.querySelector('[data-testid="coach-text"]'))
        seen.delete("coach");
      document.querySelectorAll("tr[data-ply]").forEach((el) => {
        const ply = Number(el.getAttribute("data-ply"));
        const grade =
          el
            .querySelector('[data-testid="debug-grade"]')
            ?.textContent?.trim() ?? "";
        const late = el.querySelectorAll("td")[9]?.textContent?.trim() ?? "";
        add(
          `grade-${ply}`,
          "grade",
          `${grade}|${late}|${el.textContent ?? ""}`,
          { ply, late },
        );
      });
      add(
        "hint",
        "hint",
        String(document.querySelectorAll(".pp-sq.is-hint").length),
      );
      add(
        "arrow",
        "arrow",
        String(document.querySelectorAll('[data-arrow-kind="better"]').length),
      );
      add(
        "result",
        "result",
        String(!!document.querySelector(".pp-game--over, .pp-result")),
      );
      add(
        "moves",
        "moves",
        String(document.querySelectorAll('[data-testid="move"]').length),
      );
    };
    new MutationObserver(scan).observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
  });
  const waitEvent = async (
    predicate: (event: Event) => boolean,
    since: number,
    timeout: number,
  ) => {
    const end = since + timeout;
    for (;;) {
      const events = await ask(
        page.evaluate(
          () => (window as unknown as { botEvents: Event[] }).botEvents,
        ),
        "event check",
      );
      const found = events.find(
        (event) => event.time >= since && event.time <= end && predicate(event),
      );
      if (found) return found;
      const remaining = end - Date.now();
      if (remaining <= 0) return null;
      await new Promise((resolve) =>
        setTimeout(resolve, Math.min(100, remaining)),
      );
    }
  };
  const hasFeedback = (event: Event) => {
    const text = event.value.slice(event.value.indexOf(":") + 1).trim();
    return text !== "" && text !== "[thinking]";
  };
  let board = new Chess();
  let fen = board.fen();
  let uci = "";
  let san = "";
  let ply = 1;
  let grade: string | null = null;
  let late: string | null = null;
  let latency: number | null = null;
  let lastReplyAt: number | null = null;
  let issueNumber = 0;
  const current = (): MoveContext => ({
    ply,
    fenBefore: fen,
    moveUci: uci,
    moveSan: san,
    grade,
    late,
    latency,
  });
  // The move in play over time, so a server problem found after the games is
  // filed against the move in play when it happened.
  const mark = () => log.moments.push({ time: Date.now(), context: current() });
  const issue = async (
    kind: string,
    detail: string,
    time = Date.now(),
    context = current(),
  ) => {
    const filename = `screenshots/game-${opts.game}-issue-${++issueNumber}.png`;
    let screenshot: string | null = null;
    try {
      await mkdir(join(opts.out, "screenshots"), { recursive: true });
      await page.screenshot({ path: join(opts.out, filename), timeout: 5000 });
      screenshot = filename;
    } catch {
      detail += "; screenshot unavailable";
    }
    log.issues.push(makeIssue(log, kind, detail, time, context, screenshot));
    if (opts.verbose) console.log(`game ${opts.game}: ${kind}: ${detail}`);
  };
  const sync = async () => {
    const record = await ask(
      page.getByTestId("debug-game-record").textContent(),
      "game record",
    );
    const parsed: { pgn: string } = JSON.parse(record ?? "{}");
    const next = new Chess();
    next.loadPgn(parsed.pgn);
    board = next;
  };
  mark();
  log.startedAt = log.moments[0]!.time;
  try {
    await page.goto(opts.url);
    await page.getByRole("button", { name: "Play as guest" }).click();
    await page
      .getByRole("button", {
        name: color === "w" ? "White" : "Black",
        exact: true,
      })
      .click();
    await page
      .locator(".pp-level")
      .nth(level - 1)
      .click();
    const startedAt = Date.now();
    await page.getByRole("button", { name: "Play!" }).click();
    await page.locator(".pp-board").waitFor();
    if (color === "b") {
      const opening = await waitEvent(
        (event) => event.kind === "moves" && Number(event.value) >= 1,
        startedAt,
        10000,
      );
      if (!opening)
        throw new Stuck("First computer move missing within 10 seconds");
    }
    await sync();
    for (let turn = 0; turn < opts.maxMoves; turn++) {
      if (
        board.isGameOver() ||
        (await ask(
          page.locator(".pp-game--over, .pp-result").count(),
          "result check",
        ))
      )
        break;
      fen = board.fen();
      ply = board.history().length + 1;
      grade = null;
      late = null;
      latency = null;
      uci = "";
      san = "";
      if (opts.bot.hint()) {
        for (let tier = 1; tier <= 3; tier++) {
          const button = page.locator(".pp-player__hint");
          if (
            !(await ask(button.isVisible(), "hint check")) ||
            !(await ask(button.isEnabled(), "hint check"))
          ) {
            await issue("empty-hint", `Tier ${tier}: Hint absent or disabled`);
            break;
          }
          const at = Date.now();
          await button.click();
          const check =
            tier === 1
              ? (e: Event) => e.kind === "hint" && Number(e.value) > 0
              : (e: Event) =>
                  e.kind === "coach" &&
                  e.value.startsWith(`hint${tier}:`) &&
                  hasFeedback(e);
          const found = await waitEvent(check, at, 5000);
          if (opts.verbose)
            console.log(
              `game ${opts.game} ply ${ply}: hint tier ${tier} ${found ? `${found.time - at}ms ${found.value}` : "missing"}`,
            );
          const arrow =
            tier === 3
              ? await waitEvent(
                  (e) => e.kind === "arrow" && Number(e.value) > 0,
                  at,
                  5000,
                )
              : true;
          if (
            !found ||
            found.time > at + 5000 ||
            !arrow ||
            (typeof arrow !== "boolean" && arrow.time > at + 5000)
          )
            await issue(
              "empty-hint",
              `Tier ${tier}: ${!found ? "feedback missing" : "better arrow missing"}`,
            );
        }
      }
      let retry = true;
      let attempt = -1;
      while (retry) {
        retry = false;
        attempt++;
        fen = board.fen();
        ply = board.history().length + 1;
        grade = null;
        late = null;
        latency = null;
        const choice = await opts.bot.chooseMove(fen);
        uci = choice.uci;
        const move = new Chess(fen).move({
          from: uci.slice(0, 2),
          to: uci.slice(2, 4),
          promotion: uci[4],
        });
        san = move.san;
        mark();
        if (opts.verbose)
          console.log(
            `game ${opts.game} ply ${ply}: ${uci} ${san} (${choice.intent})`,
          );
        const promotion = page.getByRole("dialog", {
          name: "Choose a piece to promote to",
        });
        const tap = async () => {
          await page.locator(`[data-square="${uci.slice(0, 2)}"]`).click();
          const tappedAt = Date.now();
          await page.locator(`[data-square="${uci.slice(2, 4)}"]`).click();
          if (await ask(promotion.isVisible(), "promotion check"))
            await promotion.getByRole("button", { name: "Queen" }).click();
          return tappedAt;
        };
        // A move that ends the game swaps the board for the result screen, so
        // the move list never shows it.
        const landed = async (since: number) =>
          (await waitEvent(
            (e) => e.kind === "moves" && Number(e.value) >= ply,
            since,
            2000,
          )) !== null ||
          (await waitEvent(
            (e) => e.kind === "result" && e.value === "true",
            since,
            2000,
          )) !== null;
        let at = await tap();
        if (!(await landed(at))) {
          // A kid whose tap didn't take simply taps again. Count it with the
          // time since the computer's last move so lost taps can be traced.
          const sinceReply = lastReplyAt === null ? null : at - lastReplyAt;
          await issue(
            "lost-tap",
            `Move did not register within 2 seconds; tapped again. Tap came ${sinceReply ?? "?"} ms after the computer's move.`,
          );
          at = await tap();
        }
        const after = new Chess();
        after.loadPgn(board.pgn());
        after.move({
          from: uci.slice(0, 2),
          to: uci.slice(2, 4),
          promotion: uci[4],
        });
        const terminal = after.isGameOver();
        if (terminal) log.terminalMoves++;
        // A second coached attempt after Try again is taken back in the same
        // update that grades it, so its grade row never renders. Pip's reveal
        // is that attempt's reaction.
        const row = await waitEvent(
          (e) =>
            (e.kind === "grade" &&
              e.ply === ply &&
              e.value.split("|")[0] !== "") ||
            (attempt > 0 &&
              e.kind === "coach" &&
              e.value.startsWith("reveal:") &&
              hasFeedback(e)),
          at,
          10000,
        );
        if (!row) {
          await issue("stuck", "No grade row within 10 seconds");
          log.result = "stuck";
          break;
        }
        const revealedRetry = row.kind === "coach";
        grade = revealedRetry ? "revealed" : (row.value.split("|")[0] ?? null);
        late = revealedRetry ? null : (row.late ?? null);
        latency = row.time - at;
        mark();
        log.latencies.push(latency);
        if (latency > 1500) log.slow++;
        if (!terminal && late === "Yes") log.appLate++;
        if (opts.verbose)
          console.log(
            `game ${opts.game} ply ${ply}: grade ${grade}, late ${late}, ${latency}ms`,
          );
        if (!terminal && (grade === "mistake" || grade === "blunder")) {
          const coach = await waitEvent(
            (e) =>
              (e.kind === "coach" &&
                /^(nudge|explain|late|reveal):/.test(e.value) &&
                hasFeedback(e)) ||
              (e.kind === "result" && e.value === "true"),
            at,
            row.time + 5000 - at,
          );
          if (!coach || coach.time > row.time + 5000)
            await issue(
              "silent-mistake",
              "No coaching within 5 seconds of grade",
            );
          else if (opts.verbose)
            console.log(`game ${opts.game}: coach ${coach.value}`);
        }
        if (!terminal && (grade === "best" || grade === "good")) {
          const deep = await opts.bot.judge(fen, uci);
          if (opts.verbose)
            console.log(`game ${opts.game}: deep ${JSON.stringify(deep)}`);
          if (deep.dropDeep >= 15 && deep.winAfterDeep < 85) {
            const full = await opts.bot.confirm(fen, uci);
            if (opts.verbose)
              console.log(`game ${opts.game}: confirm ${JSON.stringify(full)}`);
            if (full.dropDeep >= 15 && full.winAfterDeep < 85)
              await issue(
                "disagreement",
                `Lite depth 16: ${JSON.stringify(deep)}; full network depth 22: ${JSON.stringify(full)}`,
              );
          }
        }
        const nudge = page.getByRole("button", {
          name: "Try again",
          exact: true,
        });
        let releasedAt = late === "Yes" ? at + 1500 : row.time;
        if (await ask(nudge.isVisible(), "nudge check")) {
          const action = opts.bot.nudge();
          if (opts.verbose) console.log(`game ${opts.game}: ${action}`);
          releasedAt = Date.now();
          await page.getByRole("button", { name: action, exact: true }).click();
          if (action === "Try again") {
            retry = true;
            continue;
          }
          if (action === "Show me")
            await page
              .locator('[data-testid="coach-text"][data-mode="reveal"]')
              .waitFor({ timeout: 5000 });
        }
        // OK on a reveal takes the move back, so the kid plays again from the
        // same position. OK on an explanation only dismisses it.
        const ok = page.getByRole("button", { name: "OK", exact: true });
        if (await ask(ok.isVisible(), "OK check")) {
          const revealed =
            (await ask(
              page
                .locator('[data-testid="coach-text"][data-mode="reveal"]')
                .count(),
              "reveal check",
            )) > 0;
          await ok.click();
          if (revealed) {
            retry = true;
            continue;
          }
        }
        if (!terminal) {
          const reply = await waitEvent(
            (event) =>
              (event.kind === "moves" && Number(event.value) >= ply + 1) ||
              (event.kind === "result" && event.value === "true"),
            at,
            releasedAt + 10000 - at,
          );
          lastReplyAt = reply?.time ?? null;
          if (!reply) {
            await issue(
              "stuck",
              "Computer reply missing within 10 seconds after release",
            );
            log.result = "stuck";
            break;
          }
        }
        await sync();
      }
      if (log.result === "stuck") break;
    }
    if (log.result !== "stuck")
      log.result = board.isCheckmate()
        ? "checkmate"
        : board.isDraw()
          ? "draw"
          : (await ask(
                page.locator(".pp-game--over, .pp-result").count(),
                "result check",
              ))
            ? "game over"
            : "max moves";
  } catch (error) {
    if (error instanceof Stuck || (error as Error).name === "TimeoutError") {
      await issue(
        "stuck",
        error instanceof Stuck
          ? error.message
          : `Timed out: ${(error as Error).message.split("\n")[0]}`,
      );
      log.result = "stuck";
    } else {
      await issue("crash", `Driver error: ${String(error)}`);
      log.result = "error";
    }
  }
  // Stop taking new captures, then wait for every capture already started.
  capturing = false;
  page.off("pageerror", onPageError);
  page.off("console", onConsole);
  while (crashTasks.length) await Promise.all(crashTasks.splice(0));
  log.endedAt = Date.now();
  return log;
}
