import { expect, test } from "@playwright/test";
import type { ReplayRecording } from "../../src/web/engine/replayTransport.js";
import { selectFact } from "../../src/web/coach/detectors/priority.js";
import { openDevFen, playMove } from "./helpers.js";
import { loadDetectorFixture, recordingFor } from "./replay.js";
import {
  chosenLine,
  recordedAnalysis,
  matchesEscape,
  slotsFor,
} from "./coach-review-support.js";

for (const [id, kind, escape] of [
  ["hanging-piece-7", "hanging-piece", true],
  ["allowed-fork-2", "allowed-fork", true],
  ["missed-fork-depth-qualified-negative-1", "threat", true],
  ["missed-capture-2", "missed-capture", false],
  ["missed-fork-e2e-1", "missed-fork", false],
  ["missed-mate-6", "missed-mate", false],
] as const) {
  test(`Show me routes ${kind} to ${escape ? "escape" : "its own reveal"}`, async ({
    page,
  }) => {
    const fixture = loadDetectorFixture(id);
    const lines = fixture.recorded!.white;
    const analysis = recordedAnalysis(
      fixture.fen,
      fixture.move,
      fixture.kidColor,
      1,
      lines.linesBefore,
      lines.linesAfter,
    );
    const fact = selectFact(analysis.facts)!;
    expect(fact.kind).toBe(kind);
    expect(fact.betterMoveUci).toBe(analysis.linesBefore[0]!.uci);
    expect(matchesEscape(fact, fixture.move, fixture.kidColor)).toBe(true);
    const late = chosenLine(
      `coach.${kind}.late`,
      slotsFor(fact, fixture.kidColor),
      1,
    );
    const prefix = escape ? "coach.reveal.escape" : `coach.${kind}.reveal`;
    const reveal = chosenLine(
      prefix,
      slotsFor(fact, fixture.kidColor, fixture.move),
      1,
    );
    expect(reveal.key.startsWith(`${prefix}.`)).toBe(true);
    await page.addInitScript((recording: ReplayRecording) => {
      globalThis.__pawnpalReplay = recording;
    }, recordingFor(fixture));
    await openDevFen(page, fixture.fen, fixture.kidColor, { replay: true });
    await playMove(page, fixture.move);
    await expect(
      page.locator('[data-testid="coach-text"][data-mode="nudge"]'),
    ).toBeVisible({ timeout: 8_000 });
    await page.getByRole("button", { name: "Show me", exact: true }).click();
    await expect(
      page.locator('[data-testid="coach-text"][data-mode="reveal"]'),
    ).toHaveText(`${late.text} ${reveal.text}`);
  });
}
