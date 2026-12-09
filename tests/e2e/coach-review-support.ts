import { readFileSync } from "node:fs";
import { Chess, type Color } from "chess.js";
import { expect } from "@playwright/test";
import type {
  MoveAnalysis,
  CoachFact,
  EngineLine,
} from "../../src/shared/coach/types.js";
import { gradeMove } from "../../src/web/coach/grade.js";
import {
  buildContext,
  runDetectors,
} from "../../src/web/coach/detectors/index.js";
import { selectFact } from "../../src/web/coach/detectors/priority.js";

const catalog = JSON.parse(
  readFileSync(new URL("../../src/web/i18n/en.json", import.meta.url), "utf8"),
) as Record<string, string>;
const pieceWords = {
  p: "pawn",
  n: "knight",
  b: "bishop",
  r: "rook",
  q: "queen",
  k: "king",
} as const;
export function matchesEscape(
  fact: CoachFact | undefined,
  move: string | undefined,
  color: Color,
): boolean {
  const mover = fact?.betterMover;
  if (!mover || mover.color !== color) return false;
  return [fact?.subject, ...(fact?.targets ?? [])].some(
    (target) =>
      target?.color === color &&
      target.type === mover.type &&
      (target.square === mover.square ||
        (move?.slice(0, 2) === mover.square &&
          move.slice(2, 4) === target.square)),
  );
}
export function slotsFor(
  fact: CoachFact | undefined,
  color: Color,
  move?: string,
): Record<string, string | undefined> {
  if (!fact) return {};
  const piece =
    (fact.subject?.color === color ? fact.subject : undefined) ??
    fact.targets?.find((target) => target.color === color);
  const better =
    (fact.betterMover?.color === color ? fact.betterMover : undefined) ??
    (fact.subject?.color === color ? fact.subject : undefined) ??
    (fact.attacker?.color === color ? fact.attacker : undefined);
  const sameType =
    fact.betterMover?.color === color &&
    [fact.subject, ...(fact.targets ?? [])].some(
      (target) =>
        target?.type === fact.betterMover?.type && target?.color === color,
    ) &&
    !matchesEscape(fact, move, color);
  const count = fact.mateIn;
  return {
    piece: piece && pieceWords[piece.type],
    attacker: fact.attacker && pieceWords[fact.attacker.type],
    target: fact.targets?.[0] && pieceWords[fact.targets[0].type],
    betterPiece:
      better && `${sameType ? "other " : ""}${pieceWords[better.type]}`,
    mateIn: count
      ? count === 1
        ? "one move"
        : count === 2
          ? "two moves"
          : count === 3
            ? "three moves"
            : "a few moves"
      : undefined,
  };
}

export function recordedAnalysis(
  fen: string,
  uci: string,
  color: Color,
  ply: number,
  before: EngineLine[],
  after: EngineLine[],
): MoveAnalysis {
  const move = new Chess(fen).move(uci);
  const analysis = gradeMove({
    ply,
    fenBefore: fen,
    move: { uci, san: move.san },
    kidColor: color,
    linesBefore: before,
    linesAfter: after,
  });
  return {
    ...analysis,
    facts: runDetectors(buildContext({ analysis, kidColor: color })),
  };
}
export function chosenLine(
  prefix: string,
  slots: Record<string, string | undefined>,
  ply: number,
) {
  const candidates = Object.keys(catalog)
    .filter((key) => key.startsWith(`${prefix}.`))
    .sort(
      (a, b) =>
        Number(a.slice(prefix.length + 1)) - Number(b.slice(prefix.length + 1)),
    );
  const eligible = candidates.filter((key) =>
    [...catalog[key]!.matchAll(/\{(\w+)\}/g)].every(
      (m) => slots[m[1]!] !== undefined,
    ),
  );
  const keys = eligible.length ? eligible : candidates;
  expect(keys.length).toBeGreaterThan(0);
  const key = keys[ply % keys.length]!;
  return {
    key,
    text: catalog[key]!.replace(
      /\{(\w+)\}/g,
      (_, name: string) => slots[name] ?? catalog["coach.piece.generic"]!,
    ),
  };
}
export function reviewLines(analysis: MoveAnalysis, kidColor: Color) {
  const fact = selectFact(analysis.facts);
  expect(fact).toBeDefined();
  const explain = chosenLine(
    `coach.${fact!.kind}.explain`,
    slotsFor(fact, kidColor),
    analysis.ply,
  );
  const best = analysis.linesBefore[0];
  if (!best || best.uci === analysis.moveUci)
    return { explain, text: explain.text };
  const revealFact: CoachFact | undefined =
    fact?.betterMoveUci === best.uci ? fact : undefined;
  const escape =
    matchesEscape(revealFact, analysis.moveUci, kidColor) &&
    ["hanging-piece", "allowed-fork", "threat"].includes(
      revealFact?.kind ?? "",
    );
  const reveal = chosenLine(
    escape
      ? "coach.reveal.escape"
      : revealFact
        ? `coach.${revealFact.kind}.reveal`
        : "coach.reveal.generic",
    slotsFor(revealFact, kidColor, analysis.moveUci),
    analysis.ply,
  );
  return { explain, reveal, text: `${explain.text} ${reveal.text}` };
}
