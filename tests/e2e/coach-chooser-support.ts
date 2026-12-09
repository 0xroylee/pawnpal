import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
import { Chess, type Square } from "chess.js";
import { see } from "../../src/web/coach/see.js";
import { selectFact } from "../../src/web/coach/detectors/priority.js";
import { loadDetectorFixture, recordingFor } from "./replay.js";
import { recordedAnalysis } from "./coach-review-support.js";
import type { ReplayRecording } from "../../src/web/engine/replayTransport.js";
import { openDevFen, playMove } from "./helpers.js";

const catalogs = Object.fromEntries(
  ["en", "zh-Hans"].map((locale) => [
    locale,
    JSON.parse(
      readFileSync(
        new URL(`../../src/web/i18n/${locale}.json`, import.meta.url),
        "utf8",
      ),
    ) as Record<string, string>,
  ]),
);
const fixture = JSON.parse(
  readFileSync(
    new URL("../fixtures/coach/chooser-sequence.json", import.meta.url),
    "utf8",
  ),
) as { startFen: string; kidColor: "b"; moves: string[]; fixtureIds: string[] };

const words = {
  p: "pawn",
  n: "knight",
  b: "bishop",
  r: "rook",
  q: "queen",
  k: "king",
} as const;

export async function chooserSequence(
  page: Page,
  path = "/",
  throughPly: 5 | 7 = 7,
  locale: "en" | "zh-Hans" = "en",
  inspect?: () => Promise<void>,
) {
  const catalog = catalogs[locale]!;
  if (locale === "zh-Hans")
    await page.addInitScript(() =>
      localStorage.setItem("pawnpal.locale", "zh-Hans"),
    );
  await page.addInitScript(
    (recording: ReplayRecording) => {
      globalThis.__pawnpalReplay = recording;
    },
    {
      positions: fixture.fixtureIds.flatMap(
        (id) => recordingFor(loadDetectorFixture(id)).positions,
      ),
    },
  );
  await openDevFen(page, fixture.startFen, fixture.kidColor, {
    replay: true,
    offerTryAgain: false,
    path,
  });

  const prefix = "hint.tier1.";
  const candidates = Object.keys(catalog)
    .filter((key) => key.startsWith(prefix))
    .sort(
      (a, b) => Number(a.slice(prefix.length)) - Number(b.slice(prefix.length)),
    );
  expect(candidates).toHaveLength(4);
  const history: string[] = [];
  const lines: string[] = [];
  const board = new Chess(fixture.startFen);
  for (let index = 0; index < throughPly; index++) {
    const uci = fixture.moves[index]!;
    if (index % 2 === 0) {
      const legal = board.moves({ verbose: true });
      expect(legal.map((move) => move.lan)).toEqual([uci]);
      board.move(uci);
      await expect(page.getByTestId("move")).toHaveCount(index + 1, {
        timeout: 8_000,
      });
      if (index === 2) {
        await expect(
          page.locator('[data-testid="coach-text"][data-mode="hint1"]'),
        ).toHaveCount(0);
        continue;
      }
      const recording = fixture.fixtureIds
        .map((id) => recordingFor(loadDetectorFixture(id)).positions[0]!)
        .find((position) => position.fen === board.fen());
      expect(recording).toBeDefined();
      const piece = board.get(
        recording!.lines[0]!.uci.slice(0, 2) as import("chess.js").Square,
      );
      expect(piece).toBeDefined();
      const chineseWords = {
        p: "兵",
        n: "马",
        b: "象",
        r: "车",
        q: "后",
        k: "王",
      } as const;
      const slots: Record<string, string> = {
        piece: locale === "en" ? words[piece!.type] : chineseWords[piece!.type],
      };
      let remaining = candidates.filter((key) =>
        [...catalog[key]!.matchAll(/\{(\w+)\}/g)].every(
          (match) => match[1]! in slots,
        ),
      );
      expect(remaining).toEqual(candidates);
      for (const recent of history.slice(-2).reverse()) {
        if (remaining.length > 1 && remaining.includes(recent))
          remaining = remaining.filter((key) => key !== recent);
      }
      const ply = index + 1;
      const selected = remaining[ply % remaining.length]!;
      expect(selected).toBe(`${prefix}${ply === 1 ? 2 : ply === 5 ? 4 : 3}`);
      history.push(selected);
      const expected = catalog[selected]!.replace(
        /\{(\w+)\}/g,
        (_, slot: string) => slots[slot]!,
      );
      await page
        .getByRole("button", { name: catalog["hint.button"], exact: true })
        .click();
      const message = page.locator(
        '[data-testid="coach-text"][data-mode="hint1"]',
      );
      await expect(message).toHaveText(expected, { timeout: 8_000 });
      if (inspect) await inspect();
      lines.push(await message.innerText());
    } else {
      await playMove(page, uci);
      board.move(uci);
    }
  }
  return lines;
}

const live = JSON.parse(
  readFileSync(
    new URL("../fixtures/coach/chooser-live-sequence.json", import.meta.url),
    "utf8",
  ),
) as { startFen: string; kidColor: "w"; moves: string[]; fixtureIds: string[] };

export async function liveKidChooserSequence(
  page: Page,
  path = "/",
  throughPly: 5 | 7 = 7,
) {
  const recordings = live.fixtureIds.map(loadDetectorFixture);
  await page.addInitScript(
    (recording: ReplayRecording) => {
      globalThis.__pawnpalReplay = recording;
    },
    {
      positions: recordings.flatMap(
        (fixture) => recordingFor(fixture).positions,
      ),
    },
  );
  await openDevFen(page, live.startFen, live.kidColor, {
    replay: true,
    level: 3,
    path,
  });
  const catalog = catalogs.en!;
  const prefix = "coach.hanging-piece.explain.";
  const candidates = Object.keys(catalog)
    .filter((key) => key.startsWith(prefix))
    .sort(
      (a, b) => Number(a.slice(prefix.length)) - Number(b.slice(prefix.length)),
    );
  expect(candidates).toHaveLength(4);
  const board = new Chess(live.startFen);
  const history: string[] = [];
  const visible: string[] = [];
  const playedSan: string[] = [];
  const expectMoveList = async () => {
    const displayed = await page
      .getByTestId("move")
      .evaluateAll((moves) =>
        moves.map((move) =>
          (move.textContent ?? "").replace(/^\s*\d+\s*/, "").trim(),
        ),
      );
    expect(displayed).toEqual(playedSan);
  };
  for (let index = 0; index < throughPly; index += 2) {
    const ply = index + 1;
    const fixture = recordings[index / 2]!;
    expect(board.turn()).toBe("w");
    expect(fixture.fen).toBe(board.fen());
    const recorded = fixture.recorded!.white;
    const analysis = recordedAnalysis(
      fixture.fen,
      fixture.move,
      "w",
      ply,
      recorded.linesBefore,
      recorded.linesAfter,
    );
    const fact = selectFact(analysis.facts)!;
    const expectedKind = ply === 3 ? "threat" : "hanging-piece";
    expect(analysis.grade).toBe("blunder");
    expect(fact.kind).toBe(expectedKind);
    expect(fixture.move).toBe(live.moves[index]);
    const moved = board.move(fixture.move);
    expect(moved.color).toBe("w");
    playedSan.push(moved.san);
    await playMove(page, fixture.move);
    await expect(page.getByTestId("move")).toHaveCount(ply);
    await expectMoveList();
    const text = page.getByTestId("coach-text");
    await expect(text).toHaveAttribute("data-mode", "nudge", {
      timeout: 8_000,
    });
    await expect(text).toHaveAttribute("data-fact-kind", expectedKind);
    if (ply === 3)
      await expect(text).not.toHaveAttribute("data-fact-kind", "hanging-piece");
    await page
      .getByRole("button", { name: "Keep my move", exact: true })
      .click();
    await expect(text).toHaveAttribute("data-mode", "explain");
    await expect(text).toHaveAttribute("data-fact-kind", expectedKind);
    if (ply !== 3) {
      expect(fact.subject?.type).toBe("q");
      expect(fact.subject?.color).toBe("w");
      expect(fact.attacker?.type).toBe(ply === 7 ? "b" : "p");
      expect(fact.attacker?.color).toBe("b");
      const slots: Record<string, string> = {
        piece: words[fact.subject!.type],
        attacker: words[fact.attacker!.type],
      };
      let remaining = candidates.filter((key) =>
        [...catalog[key]!.matchAll(/\{(\w+)\}/g)].every(
          (match) => match[1]! in slots,
        ),
      );
      expect(remaining).toEqual(candidates);
      for (const recent of history.slice(-2).reverse())
        if (remaining.length > 1 && remaining.includes(recent))
          remaining = remaining.filter((key) => key !== recent);
      const selected = remaining[ply % remaining.length]!;
      expect(selected).toBe(`${prefix}${ply === 1 ? 2 : ply === 5 ? 4 : 3}`);
      if (ply === 5)
        expect(candidates[ply % candidates.length]).toBe(`${prefix}2`);
      if (ply === 7) {
        const oneKey = candidates.filter((key) => key !== history.at(-1));
        expect(oneKey[ply % oneKey.length]).toBe(`${prefix}2`);
      }
      history.push(selected);
      const expected = catalog[selected]!.replace(
        /\{(\w+)\}/g,
        (_, slot: string) => slots[slot]!,
      );
      await expect(text).toHaveText(expected);
      visible.push(await text.innerText());
    } else {
      await expect(text).not.toHaveAttribute("data-fact-kind", "hanging-piece");
    }
    if (ply >= throughPly) break;
    expect(board.turn()).toBe("b");
    const legal = board.moves({ verbose: true });
    expect(legal.filter((move) => move.san.endsWith("#"))).toEqual([]);
    const safeQueenCaptures = legal.filter(
      (move) =>
        move.captured === "q" && see(move.after, move.to as Square, "w") <= 0,
    );
    expect(safeQueenCaptures.map((move) => move.lan)).toEqual([
      live.moves[index + 1],
    ]);
    const reply = board.move(live.moves[index + 1]!);
    expect(reply.color).toBe("b");
    playedSan.push(reply.san);
    await expect(page.getByTestId("move")).toHaveCount(ply + 1, {
      timeout: 8_000,
    });
    await expectMoveList();
  }
  return visible;
}
