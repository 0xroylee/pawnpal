import { mkdir, writeFile } from "node:fs/promises";
import { cpus } from "node:os";
import { join } from "node:path";
import { format } from "prettier";
import type { GameLog } from "./driver.js";

export async function writeReport(
  out: string,
  config: Record<string, unknown>,
  games: GameLog[],
) {
  await mkdir(out, { recursive: true });
  const issues = games.flatMap((game) => game.issues);
  await writeFile(
    join(out, "issues.jsonl"),
    issues.map((item) => JSON.stringify(item)).join("\n") +
      (issues.length ? "\n" : ""),
  );
  const latencies = games
    .flatMap((game) => game.latencies)
    .sort((a, b) => a - b);
  const percentile = (p: number) =>
    latencies.length
      ? `${latencies[Math.ceil(p * latencies.length) - 1]} ms`
      : "n/a";
  const kinds = [
    "silent-mistake",
    "empty-hint",
    "stuck",
    "crash",
    "disagreement",
    "lost-tap",
  ];
  const lines = [
    "# Play bot report",
    "",
    `Games: ${games.length}`,
    "",
    `Configuration: \`${JSON.stringify(config)}\``,
    "",
    `Machine: ${process.platform} ${process.arch}, Node ${process.version}, ${cpus()[0]?.model ?? "unknown CPU"}.`,
    "",
    "Seeded decisions repeat for identical positions; the app opponent has its own randomness.",
    "",
    `Kid moves graded: ${games.reduce((sum, game) => sum + game.latencies.length, 0)}.`,
    "",
    `Grade latency: p50 ${percentile(0.5)}, p95 ${percentile(0.95)}, max ${percentile(1)}. Slow grades: ${games.reduce((sum, game) => sum + game.slow, 0)}. App late flags on non-terminal moves: ${games.reduce((sum, game) => sum + game.appLate, 0)}. Terminal moves skipped for silent-mistake: ${games.reduce((sum, game) => sum + game.terminalMoves, 0)}.`,
    "",
    "## Issues by kind",
    "",
    "Slow grades and lost taps are counted, not bugs. After a lost tap the bot taps again, as a kid would; only a second failure is reported as stuck.",
    "",
    ...kinds.map(
      (kind) =>
        `- ${kind}: ${issues.filter((item) => item.kind === kind).length}`,
    ),
    "",
    "## Levels",
    "",
    "| Level | Games | Issues | Slow grades |",
    "| --- | ---: | ---: | ---: |",
    ...Array.from({ length: 8 }, (_, i) => {
      const group = games.filter((game) => game.level === i + 1);
      return `| ${i + 1} | ${group.length} | ${group.reduce((sum, game) => sum + game.issues.length, 0)} | ${group.reduce((sum, game) => sum + game.slow, 0)} |`;
    }),
    "",
    "## Games",
    "",
    ...games.map(
      (game) =>
        `- Game ${game.game}: level ${game.level}, ${game.color}, ${game.result}`,
    ),
    "",
    "## Issues",
    "",
    ...(issues.length
      ? issues.map(
          (item) =>
            `- Game ${item.game}, ply ${item.ply}: ${item.kind} — ${item.detail.replaceAll("\n", " ")} (${item.screenshot ? `[screenshot](${item.screenshot})` : "no screenshot"}, [position](${item.devPath}))`,
        )
      : ["None recorded."]),
    "",
  ];
  await writeFile(
    join(out, "report.md"),
    await format(lines.join("\n"), { parser: "markdown" }),
  );
}
