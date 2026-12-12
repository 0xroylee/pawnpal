# Play bot

The play bot plays full games against the computer in real Chrome. It looks for moves where Pip or Stockfish fails to react. Build the production app with `bun run build`, then run from the repository root:

```sh
node tools/play-bot/run.mjs --games 50 --parallel 3 --seed 80
node tools/play-bot/run.mjs --games 50 --parallel 3 --seed 80 --slow-cpu 4
```

Each run starts its own server with `PAWNPAL_DEV=1` on a free port. It never uses ports 4796–4799, which local e2e runs reuse. The server gets a disposable `PAWNPAL_HOME`, so real saved games are never touched. Games start the way a kid starts one: as a guest, alternating White and Black, with levels rotating from 1 to 8.

A Stockfish process in Node plays the kid side. About 70% of its moves are decent, 20% are mistakes and 10% are blunders. On about one turn in five it taps Hint through all three tiers. When Pip offers Try again, it picks Try again, Show me or Keep my move at random. Decisions come from one seeded generator per game. The same positions give the same choices, but the computer opponent has its own randomness.

## Flags

| Flag            | Meaning                                                       |
| --------------- | ------------------------------------------------------------- |
| `--games N`     | Games to play (default 1)                                     |
| `--parallel N`  | Games at once, one browser context each (default 1)           |
| `--slow-cpu N`  | Run this run's Chrome N times slower (default 1)              |
| `--seed N`      | Seed for the kid bot's decisions (default 1)                  |
| `--max-moves N` | Kid turns per game before stopping (default 60)               |
| `--out DIR`     | Output directory, missing or empty (default under `results/`) |
| `--verbose`     | Log every move, grade, hint tier and Pip message              |
| `--headed`      | Show the browser                                              |
| `--self-check`  | Print 20 kid bot decisions, with no server or browser         |

Chrome's own CPU throttling slows only the page's main thread. Stockfish runs in a Web Worker, which that throttling leaves at full speed. So `--slow-cpu N` pauses the Chrome this run launched with `SIGSTOP` and resumes it with `SIGCONT` on a 100 ms cycle. The signals go to Chrome's process group, never to a process ID from a listing. Playwright starts Chrome as the leader of its own group, and every Chrome helper joins that group. The group ID is Chrome's process ID, which the system does not hand out again until the runner has reaped Chrome. The runner launches Chrome through Playwright's `launchServer` so it holds Chrome's process. Before each signal it checks that Chrome has not exited, and it sends no signal once Chrome is gone. The group is checked once before the first signal. Other Chrome windows are not touched. The app's own clock keeps real time, as on a slow tablet.

Chrome loses some time waking up in every run window, so a plain 1/N window runs it more than N times slower. At start the run times a busy loop in a Web Worker without the cycle and then with it, back to back, and sets the window from that ratio. Each figure is the median of several such pairs. The report records the slowdown at start as `effectiveSlowdown`, and a check taken after the games, once Chrome has settled, as `slowdownAfterRun`. On a busy machine one measurement can be off by more than 10%, so read the after-run check as a sign that the cycle was still running, not as an exact figure. The duty cycle uses POSIX signals, so it needs macOS or Linux.

## Checks after every kid move

| Kind             | Rule                                                                                                                                                                                                                                                              |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `silent-mistake` | The debug panel grades the move a mistake or blunder, and Pip shows no nudge, explanation, late line or reveal within 5 s. A move that ends the game is skipped.                                                                                                  |
| `empty-hint`     | A Hint tap shows no tier 1 square, no tier 2 text or no tier 3 text and arrow within 5 s. "Pip is thinking" does not count as a hint.                                                                                                                             |
| `stuck`          | No grade within 10 s of the move, no computer reply within 10 s after the move is released, or a read from the page gets no answer within 5 s ("page not responding").                                                                                            |
| `crash`          | A page error, console error, Web Worker error, server error or exit, or driver error. Each server problem is filed once, against the move in play when it happened. With several games in play, it goes to the game whose move started last and names the others. |
| `disagreement`   | The app grades the move best or good, but a deeper search finds a drop of 15 win-percentage points or more and the kid is no longer winning (below 85%). See below.                                                                                               |
| `lost-tap`       | Counted, not a bug. The move did not register within 2 s, so the bot tapped again as a kid would. Only a second failure is reported as `stuck`.                                                                                                                   |

Slow grades (slower than 1.5 s) are counted in the report, not reported as issues. The app’s late flag is counted separately for non-terminal moves. Pip's silence on best, good and inaccurate moves, the cap at inaccuracy while the kid is winning, and late explanations without Try again are designed behaviour, not issues.

The app's engine is the lite network, run with several threads. To screen for a disagreement, the bot searches the same network single-threaded to depth 16. That search can be less accurate than the app's, so each suspect move is checked again with Stockfish's full network at depth 22. Only a confirmed drop is recorded.

Ctrl-C or `SIGTERM` stops the run: the runner closes Chrome and the engines, stops the server, removes its temporary home and exits with 130 or 143. The run writes into a staging directory next to `--out` and moves it into place only when the report is complete. A run that is stopped or fails before then leaves no output.

## Output

Each run writes `report.md`, `issues.jsonl` and `screenshots/` to its output directory. Screenshots are not committed. Each issue line has the kind, game, level, color, ply, the FEN before the move, the move, the grade, timings, a screenshot path (or null if capture failed), the event time and a `devPath`. To reopen a position, append the `devPath` to the address of a server started with `PAWNPAL_DEV=1`.
