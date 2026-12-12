import { execFileSync, type ChildProcess } from "node:child_process";
import type { Browser, Page } from "@playwright/test";

// Chrome's own CPU throttling (Emulation.setCPUThrottlingRate) slows only the
// page's main thread. Stockfish runs in a Web Worker, which it leaves at full
// speed, and Chrome refuses the command on worker targets. To imitate a slow
// tablet for the engine too, this pauses the Chrome this run launched with
// SIGSTOP and resumes it with SIGCONT, so it runs for about 1/rate of each
// period. The app's clock keeps real time, as on a slow device.
//
// The signals go to Chrome's process group, never to a PID from a process
// listing. Playwright starts Chrome as the leader of its own group, and every
// Chrome helper joins that group. The group ID is the leader's PID, and the
// kernel does not hand that number out again until Node has reaped the leader.
// Node emits the child's "exit" event in the same callback that reaps it, so
// checking that Chrome has not exited, right before each SIGSTOP, proves the
// group is still this run's.
const periodMs = 100;

export type Throttle = {
  /** Starts and calibrates the cycle, then measures the slowdown of a busy loop in a Web Worker. */
  start(): Promise<number>;
  /** Measures the slowdown again (median of five paired samples). */
  recheck(): Promise<number>;
  stop(): void;
  /** Why the cycle stopped early, if it did. */
  failure(): string | null;
};

export function createRendererThrottle(
  rate: number,
  browser: Browser,
  chrome: ChildProcess,
): Throttle {
  const group = chrome.pid ?? 0;
  const alive = () => chrome.exitCode === null && chrome.signalCode === null;
  let running = false;
  let paused = false;
  let pausedAt = 0;
  // Chrome needs a moment to get going again after SIGCONT, so the run window
  // is calibrated against a measured Web Worker slowdown when the cycle starts.
  let runMs = periodMs / rate;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let failure: string | null = null;
  const resume = () => {
    if (!paused) return;
    paused = false;
    // No signal at all once Chrome has exited. Chrome can only exit while it
    // runs (the cycle is stopped before the browser is closed), unless
    // something outside the run kills it mid-pause.
    if (!alive()) return;
    try {
      process.kill(-group, "SIGCONT");
    } catch {
      // The group is already gone.
    }
  };
  const halt = () => {
    running = false;
    if (timer) clearTimeout(timer);
    timer = undefined;
    resume();
  };
  const fail = (error: unknown) => {
    halt();
    failure ??= String(error);
    console.error(`--slow-cpu stopped: ${failure}`);
  };
  const tick = () => {
    timer = undefined;
    try {
      if (!running) return;
      if (!alive() || !browser.isConnected()) {
        halt();
        return;
      }
      if (paused) {
        // A late timer lengthens the pause, so the run window grows with it
        // and the share of time Chrome runs stays the same.
        const pausedFor = Date.now() - pausedAt;
        resume();
        timer = setTimeout(
          tick,
          Math.min(runMs * (pausedFor / (periodMs - runMs)), periodMs * 5),
        );
      } else {
        paused = true;
        pausedAt = Date.now();
        process.kill(-group, "SIGSTOP");
        timer = setTimeout(tick, periodMs - runMs);
      }
    } catch (error) {
      fail(error);
    }
  };
  const cycle = () => {
    if (failure || running || !alive() || !browser.isConnected()) return;
    running = true;
    tick();
  };
  const stop = () => {
    chrome.off("exit", halt);
    browser.off("disconnected", halt);
    halt();
  };
  // One slowdown sample: the loop without the cycle, then with it, back to
  // back, so load from other work on the machine affects both alike.
  const ratio = async (page: Page) => {
    halt();
    const full = Math.max(1, await workerTime(page));
    cycle();
    return (await workerTime(page)) / full;
  };
  const median = async (page: Page, count: number) => {
    const samples: number[] = [];
    for (let i = 0; i < count; i++) samples.push(await ratio(page));
    return samples.sort((a, b) => a - b)[Math.floor(count / 2)]!;
  };
  return {
    stop,
    failure: () => failure,
    async recheck() {
      if (rate <= 1) return 1;
      // Closed game pages take Chrome a few seconds to tear down, and that
      // work would count against the loop. Let it finish first.
      await new Promise((resolve) => setTimeout(resolve, 5000));
      const page = await browser.newPage();
      try {
        const slowdown = await median(page, 5);
        if (failure) throw new Error(`--slow-cpu stopped: ${failure}`);
        return slowdown;
      } finally {
        await page.close();
      }
    },
    async start() {
      if (rate <= 1) return 1;
      chrome.on("exit", halt);
      browser.on("disconnected", halt);
      const page = await browser.newPage();
      try {
        await page.goto("about:blank");
        checkGroup(group);
        // Warm up the page's JavaScript engine before timing.
        await workerTime(page);
        // Chrome loses about the same time waking up in every run window, so
        // the slowdown is periodMs over (runMs - wake-up time). One measured
        // slowdown gives the wake-up time and so the window for the target.
        let slowdown = await median(page, 3);
        for (
          let round = 0;
          round < 3 && Math.abs(slowdown - rate) > rate * 0.05;
          round++
        ) {
          const wakeMs = runMs - periodMs / slowdown;
          runMs = Math.min(
            Math.max(periodMs / rate + wakeMs, 1),
            periodMs * 0.9,
          );
          slowdown = await median(page, 3);
        }
        if (failure) throw new Error(`--slow-cpu stopped: ${failure}`);
        return slowdown;
      } catch (error) {
        stop();
        throw error;
      } finally {
        await page.close();
      }
    },
  };
}

// Wall time of a fixed busy loop in a Web Worker, where Stockfish runs. The
// loop runs for about half a second unthrottled, so a throttled timing spans
// enough cycles that where it starts within one barely matters.
function workerTime(page: Page) {
  return page.evaluate(async () => {
    const source =
      "onmessage=()=>{let x=0;for(let i=0;i<1.2e9;i++)x+=i%7;postMessage(x)}";
    const worker = new Worker(
      URL.createObjectURL(new Blob([source], { type: "text/javascript" })),
    );
    const started = Date.now();
    await new Promise((resolve) => {
      worker.onmessage = resolve;
      worker.postMessage(0);
    });
    worker.terminate();
    return Date.now() - started;
  });
}

// Checked once, before the first signal: the Chrome this run launched leads
// its own process group, and every renderer under this process is in it.
function checkGroup(group: number) {
  const rows = execFileSync("ps", ["-A", "-o", "pid=,ppid=,pgid=,command="], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\n")
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .filter((match): match is RegExpExecArray => match !== null)
    .map(([, pid, ppid, pgid, command]) => ({
      pid: Number(pid),
      ppid: Number(ppid),
      pgid: Number(pgid),
      command: command!,
    }));
  const ours = new Set([process.pid]);
  for (let grew = true; grew;) {
    grew = false;
    for (const row of rows) {
      if (ours.has(row.ppid) && !ours.has(row.pid)) {
        ours.add(row.pid);
        grew = true;
      }
    }
  }
  const leader = rows.find((row) => row.pid === group);
  const renderers = rows.filter(
    (row) => ours.has(row.pid) && row.command.includes("--type=renderer"),
  );
  if (
    !group ||
    leader?.ppid !== process.pid ||
    leader.pgid !== group ||
    renderers.length === 0 ||
    renderers.some((row) => row.pgid !== group)
  )
    throw new Error(
      `Chrome (pid ${group}) does not lead a process group holding all of this run's renderers`,
    );
}
