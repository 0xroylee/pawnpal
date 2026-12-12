import { test, expect } from "@playwright/test";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

test("play bot writes a short run report", async () => {
  test.setTimeout(180_000);
  const out = await mkdtemp(join(tmpdir(), "pawnpal-play-bot-test-"));
  try {
    await promisify(execFile)(
      process.execPath,
      [
        "tools/play-bot/run.mjs",
        "--games",
        "1",
        "--max-moves",
        "6",
        "--seed",
        "1",
        "--out",
        out,
      ],
      { timeout: 170_000 },
    );
    const report = await readFile(join(out, "report.md"), "utf8");
    expect(report).toContain("Games: 1");
    // The bot really played: it graded its moves through the debug panel.
    const graded = Number(/Kid moves graded: (\d+)/.exec(report)?.[1]);
    expect(graded).toBeGreaterThanOrEqual(3);
    const jsonl = await readFile(join(out, "issues.jsonl"), "utf8");
    for (const line of jsonl.split("\n").filter(Boolean)) {
      const issue: Record<string, unknown> = JSON.parse(line);
      // A driver error means the tool itself broke, not the app.
      expect(String(issue.detail)).not.toContain("Driver error");
      for (const key of [
        "kind",
        "game",
        "level",
        "color",
        "ply",
        "fenBefore",
        "moveUci",
        "moveSan",
        "grade",
        "late",
        "timings",
        "devPath",
        "screenshot",
        "detail",
      ])
        expect(issue).toHaveProperty(key);
    }
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});
