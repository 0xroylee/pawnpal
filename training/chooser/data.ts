import { createHash } from "node:crypto";
import { Chess } from "chess.js";
import { z } from "zod";
import en from "../../src/web/i18n/en.json";
import zh from "../../src/web/i18n/zh-Hans.json";
import type { MoveAnalysis } from "../../src/shared/coach/types.js";
import { gradeMove } from "../../src/web/coach/grade.js";
import {
  buildContext,
  runDetectors,
} from "../../src/web/coach/detectors/index.js";
import { selectFact } from "../../src/web/coach/detectors/priority.js";
import {
  coachReducer,
  initialCoachState,
} from "../../src/web/coach/coachState.js";
import {
  messageChoices,
  renderMessage,
  pieceWord,
  type RenderInput,
  type MessageKey,
  type VariantHistory,
} from "../../src/web/coach/templates.js";
import {
  choose,
  remainingCandidates,
  type Nonempty,
  type Slot,
} from "../../src/web/coach/chooser/index.js";
import type { Locale } from "../../src/web/i18n/locale.js";
import { canonicalJson } from "../lib/manifest.ts";
import { splitByGame } from "../lib/split.ts";
import {
  LOCALES,
  LEVELS,
  messageKey,
  type Pair,
  type Label,
  type Example,
} from "./model.ts";

export const digest = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
export const catalogHash = digest(canonicalJson({ en, "zh-Hans": zh }));
export const partitions = [
  "train",
  "validation",
  "test",
  "calibration",
  "gold",
] as const;
export type Partition = (typeof partitions)[number];
const level = z.number().int().min(1).max(8);
const uci = z.string().regex(/^[a-h][1-8][a-h][1-8][qrbn]?$/);
const line = z
  .object({
    uci,
    san: z.string(),
    cp: z.number().finite().optional(),
    mate: z.number().int().optional(),
    pv: z.array(uci),
    depth: z.number().int().nonnegative(),
  })
  .refine(
    (value) => (value.cp !== undefined) !== (value.mate !== undefined),
    "Exactly one engine score is required",
  );
export const positionSchema = z.object({
  gameId: z.string().min(1),
  sourceGameId: z.string().min(1).optional(),
  ply: z.number().int().positive(),
  kidColor: z.enum(["w", "b"]),
  fenBefore: z.string(),
  moveUci: uci,
  linesBefore: z.array(line).min(1),
  linesAfter: z.array(line),
  ratings: z.object({
    whiteElo: z.number().finite().optional(),
    blackElo: z.number().finite().optional(),
  }),
  source: z.object({ kind: z.enum(["selfplay", "fixture"]), level }).optional(),
});
export type SourcePosition = z.infer<typeof positionSchema>;
export type TrainingContext = {
  id: string;
  positionId: string;
  gameId: string;
  sourceGameId: string;
  kidColor: "w" | "b";
  source: "public" | "selfplay" | "fixture";
  locale: Locale;
  level: number;
  ply: number;
  flow: "live" | "review";
  order: number;
  group: string;
  candidates: Nonempty<MessageKey>;
  filledSlots: Slot[];
  recent: MessageKey[];
  texts: Record<string, string>;
  rotation: MessageKey;
  partition: Partition;
};
export type Dataset = {
  version: 1;
  catalogHash: string;
  fixtureOnly: boolean;
  seed: number;
  populationHash: string;
  splits: Record<Partition, string[]>;
  coverage: Record<Locale, number[]>;
  exclusions: Record<string, number>;
  contexts: number;
  pairs: number;
};
export const contextSchema = z.object({
  id: z.string().regex(/^[a-f0-9]{64}$/),
  positionId: z.string(),
  gameId: z.string(),
  sourceGameId: z.string(),
  kidColor: z.enum(["w", "b"]),
  source: z.enum(["public", "selfplay", "fixture"]),
  locale: z.enum(LOCALES),
  level,
  ply: z.number().int().nonnegative(),
  flow: z.enum(["live", "review"]),
  order: z.number().int().nonnegative(),
  group: z.string(),
  candidates: z.tuple([messageKey]).rest(messageKey),
  filledSlots: z.array(
    z.enum(["piece", "attacker", "betterPiece", "target", "mateIn"]),
  ),
  recent: z.array(messageKey).max(2),
  texts: z.record(messageKey, z.string()),
  rotation: messageKey,
  partition: z.enum(partitions),
});
export const pairSchema = z.object({
  id: z.string(),
  contextId: z.string(),
  a: messageKey,
  b: messageKey,
});
export const labelSchema = z
  .object({
    pairId: z.string(),
    choice: z.enum(["a", "b", "tie"]),
    reviewer: z.string().min(1),
    provenance: z.enum(["human", "fixture", "judge"]),
  })
  .strict();

export function choiceInput(context: TrainingContext) {
  return {
    candidates: context.candidates,
    filledSlots: new Set(context.filledSlots),
    recent: context.recent,
    ply: context.ply,
    locale: context.locale,
    level: context.level,
  };
}

export function recompute(position: SourcePosition): MoveAnalysis {
  const board = new Chess(position.fenBefore);
  if (board.turn() !== position.kidColor)
    throw new Error("Position color does not match its turn");
  for (const engineLine of position.linesBefore)
    verifyLine(board.fen(), engineLine);
  const move = board.move(position.moveUci);
  for (const engineLine of position.linesAfter)
    verifyLine(board.fen(), engineLine);
  const ending = board.isCheckmate()
    ? "checkmate"
    : board.isStalemate()
      ? "stalemate"
      : board.isInsufficientMaterial()
        ? "insufficient"
        : board.isDrawByFiftyMoves()
          ? "fifty-move"
          : undefined;
  if (!ending && !position.linesAfter.length)
    throw new Error("Nonterminal position has no after analysis");
  const analysis = gradeMove({
    ply: position.ply,
    fenBefore: position.fenBefore,
    move: { uci: position.moveUci, san: move.san },
    kidColor: position.kidColor,
    linesBefore: position.linesBefore,
    linesAfter: position.linesAfter,
    ...(ending ? { ending } : {}),
  });
  return {
    ...analysis,
    facts: runDetectors(
      buildContext({ analysis, kidColor: position.kidColor }),
    ),
  };
}

function verifyLine(fen: string, value: z.infer<typeof line>) {
  const board = new Chess(fen);
  if (value.pv.length && value.pv[0] !== value.uci)
    throw new Error("Engine line does not start with its recommended move");
  const move = board.move(value.uci);
  if (move.san !== value.san)
    throw new Error("Engine SAN does not match legal replay");
  for (const reply of value.pv.slice(1)) board.move(reply);
}

export function sourceLevel(
  position: SourcePosition,
  kind: "public" | "selfplay" | "fixture",
  fixtureOnly: boolean,
): number | undefined {
  if (kind === "fixture") {
    if (!fixtureOnly || position.source?.kind !== "fixture")
      throw new Error(
        "Fixture inputs require fixtureOnly and fixture provenance",
      );
    return position.source.level;
  }
  if (kind === "selfplay") {
    if (position.source?.kind !== "selfplay")
      throw new Error("Self-play input lacks configured-level provenance");
    return position.source.level;
  }
  if (position.source)
    throw new Error("Public positions cannot be relabelled as self-play");
  const rating =
    position.kidColor === "w"
      ? position.ratings.whiteElo
      : position.ratings.blackElo;
  if (rating === undefined || rating < 600 || rating > 1400) return;
  const targets = [250, 400, 550, 700, 850, 1000, 1150, 1350];
  return LEVELS.reduce(
    (best, candidate) =>
      Math.abs(targets[candidate - 1]! - rating) <
      Math.abs(targets[best - 1]! - rating)
        ? candidate
        : best,
    1 as (typeof LEVELS)[number],
  );
}

export function prepareDataset(
  sources: {
    position: SourcePosition;
    level: number;
    kind: TrainingContext["source"];
  }[],
  options: {
    seed: number;
    fixtureOnly: boolean;
    reserved: { calibration: string[]; gold: string[] };
  },
): { contexts: TrainingContext[]; pairs: Pair[]; dataset: Dataset } {
  const sourceIds = [
    ...new Set(
      sources.map((item) => item.position.sourceGameId ?? item.position.gameId),
    ),
  ].sort();
  const reserved = [...options.reserved.calibration, ...options.reserved.gold];
  if (
    new Set(reserved).size !== reserved.length ||
    reserved.some((id) => !sourceIds.includes(id))
  )
    throw new Error("Reserved games must exist and be game-disjoint");
  const assigned = new Map<string, Partition>();
  for (const name of ["calibration", "gold"] as const)
    for (const id of options.reserved[name]) assigned.set(id, name);
  const unreserved = sourceIds
    .filter((id) => !assigned.has(id))
    .map((gameId) => ({ gameId }));
  const split = splitByGame(unreserved, {
    seed: options.seed,
    ratios: [0.9, 0.05, 0.05],
  });
  for (const [name, games] of Object.entries(split))
    for (const game of games) assigned.set(game.gameId, name as Partition);
  const contexts: TrainingContext[] = [];
  const contextIds = new Set<string>();
  const grouped = new Map<string, typeof sources>();
  for (const item of sources) {
    const group = `${item.position.gameId}:${item.position.kidColor}`;
    const rows = grouped.get(group) ?? [];
    rows.push(item);
    grouped.set(group, rows);
  }
  for (const [, rows] of [...grouped].sort(([a], [b]) => a.localeCompare(b))) {
    rows.sort((a, b) => a.position.ply - b.position.ply);
    const first = rows[0]!;
    if (
      rows.some(
        (row) =>
          row.level !== first.level ||
          row.kind !== first.kind ||
          (row.position.sourceGameId ?? row.position.gameId) !==
            (first.position.sourceGameId ?? first.position.gameId),
      )
    )
      throw new Error("Source game has inconsistent level or provenance");
    for (let i = 1; i < rows.length; i++)
      verifyContinuity(rows[i - 1]!.position, rows[i]!.position);
    for (const locale of LOCALES) {
      let coach = initialCoachState;
      for (const item of rows) {
        const { position, level, kind: source } = item;
        const analysis = recompute(position);
        const sourceGameId = position.sourceGameId ?? position.gameId;
        const partition = assigned.get(sourceGameId)!;
        const positionId = digest(
          canonicalJson({
            gameId: position.gameId,
            kidColor: position.kidColor,
            ply: position.ply,
            fen: position.fenBefore,
            move: position.moveUci,
          }),
        );
        const deps = { kidColor: position.kidColor, locale };
        const capture = (
          input: RenderInput,
          history: VariantHistory,
          flow: TrainingContext["flow"],
          ply = position.ply,
        ) => {
          const choices = messageChoices(input);
          const group = choices.candidates[0].replace(/\.\d+$/, "");
          const recent = [...(history[group] ?? [])];
          const resolved = renderMessage({ ...input, ply, history });
          const context = {
            positionId,
            gameId: position.gameId,
            sourceGameId,
            kidColor: position.kidColor,
            source,
            locale,
            level,
            ply,
            flow,
            order: contexts.length,
            group,
            candidates: choices.candidates,
            filledSlots: choices.filledSlots,
            recent,
            texts: Object.fromEntries(
              choices.choices.map((choice) => [choice.key, choice.text]),
            ),
            rotation: resolved.key,
            partition,
          };
          const id = digest(canonicalJson({ ...context, order: 0 }));
          if (contextIds.has(id)) throw new Error("Duplicate chooser context");
          contextIds.add(id);
          contexts.push({ id, ...context });
          return resolved;
        };
        const best = analysis.linesBefore[0]!;
        const before = new Chess(position.fenBefore);
        const better = before.move(best.uci);
        const hintFact = selectFact(
          runDetectors(
            buildContext({
              analysis: {
                fen: position.fenBefore,
                lines: position.linesBefore,
              },
              kidColor: position.kidColor,
            }),
          ),
        );
        for (const tier of [1, 2, 3] as const) {
          const previous = coach;
          coach = coachReducer(
            coach,
            {
              type: "HINT",
              tier,
              fen: position.fenBefore,
              lines: position.linesBefore,
              ply: position.ply - 1,
            },
            deps,
          );
          const input: RenderInput = {
            ...deps,
            kind: tier === 2 ? (hintFact?.kind ?? "noFact") : "noFact",
            mode: `hint${tier}`,
            ...(tier === 2 && hintFact ? { fact: hintFact } : {}),
            ...(tier === 1
              ? {
                  params: {
                    piece: pieceWord(
                      {
                        type: better.piece,
                        color: better.color,
                        square: better.from,
                      },
                      locale,
                    ),
                  },
                }
              : {}),
          };
          const rendered = capture(
            input,
            previous.variantHistory,
            "live",
            position.ply - 1,
          );
          if (coach.message?.text !== rendered.text)
            throw new Error("Hint renderer and training context disagree");
        }
        const fact = selectFact(analysis.facts);
        if (analysis.grade === "mistake" || analysis.grade === "blunder") {
          const previous = coach;
          coach = coachReducer(coach, { type: "NUDGE", analysis }, deps);
          const input: RenderInput = {
            ...deps,
            kind: fact?.kind ?? "noFact",
            mode: "nudge",
            ...(fact ? { fact } : {}),
          };
          if (
            capture(input, previous.variantHistory, "live").text !==
            coach.message?.text
          )
            throw new Error("Nudge renderer and training context disagree");
          const late = capture(
            { ...input, mode: "late" },
            coach.variantHistory,
            "live",
          );
          const revealFact =
            fact?.betterMoveUci === best.uci ? fact : undefined;
          const revealInput: RenderInput = {
            ...deps,
            kind: revealFact?.kind ?? "noFact",
            mode: "reveal",
            playedMoveUci: position.moveUci,
            ...(revealFact ? { fact: revealFact } : {}),
          };
          const reveal = capture(revealInput, late.history, "live");
          coach = coachReducer(coach, { type: "REVEAL", analysis }, deps);
          if (coach.message?.text !== `${late.text} ${reveal.text}`)
            throw new Error("Show me renderer and training context disagree");
          capture({ ...input, mode: "explain" }, {}, "review");
          if (best.uci !== position.moveUci) capture(revealInput, {}, "review");
        } else {
          const previous = coach;
          coach = coachReducer(coach, { type: "GRADED", analysis }, deps);
          if (coach.message?.mode === "praise") {
            const praise = analysis.facts.find(
              (value) => value.kind === "played-fork",
            );
            const input: RenderInput = {
              ...deps,
              kind: praise?.kind ?? "noFact",
              mode: "praise",
              ...(praise ? { fact: praise } : {}),
            };
            if (
              capture(input, previous.variantHistory, "live").text !==
              coach.message.text
            )
              throw new Error("Praise renderer and training context disagree");
          }
        }
        coach = coachReducer(coach, { type: "KID_MOVED" }, deps);
      }
    }
  }
  const pairs: Pair[] = [];
  for (const context of contexts) {
    const eligible = remainingCandidates(choiceInput(context));
    for (let a = 0; a < eligible.length; a++)
      for (let b = a + 1; b < eligible.length; b++) {
        const pair = {
          contextId: context.id,
          a: eligible[a]!,
          b: eligible[b]!,
        };
        pairs.push({ id: digest(canonicalJson(pair)), ...pair });
      }
    if (context.rotation !== choose(choiceInput(context)))
      throw new Error("Invalid rotation history");
  }
  const splits = Object.fromEntries(
    partitions.map((name) => [
      name,
      sourceIds.filter((id) => assigned.get(id) === name),
    ]),
  ) as Dataset["splits"];
  const coverage = Object.fromEntries(
    LOCALES.map((locale) => [
      locale,
      LEVELS.map(
        (value) =>
          new Set(
            contexts
              .filter((c) => c.locale === locale && c.level === value)
              .map((c) => c.sourceGameId),
          ).size,
      ),
    ]),
  ) as Dataset["coverage"];
  return {
    contexts,
    pairs,
    dataset: {
      version: 1,
      catalogHash,
      fixtureOnly: options.fixtureOnly,
      seed: options.seed,
      populationHash: digest(
        canonicalJson(
          contexts
            .filter((c) => c.partition === "gold")
            .map((c) => c.id)
            .sort(),
        ),
      ),
      splits,
      coverage,
      exclusions: {},
      contexts: contexts.length,
      pairs: pairs.length,
    },
  };
}

function verifyContinuity(previous: SourcePosition, next: SourcePosition) {
  if (previous.ply + 2 !== next.ply)
    throw new Error("Missing or repeated kid ply in source game");
  const after = new Chess(previous.fenBefore);
  after.move(previous.moveUci);
  const reachable = after.moves({ verbose: true }).some((reply) => {
    const board = new Chess(after.fen());
    board.move(reply);
    return board.fen() === next.fenBefore;
  });
  if (!reachable)
    throw new Error("Source game positions do not replay continuously");
}

export function validateContexts(
  values: unknown[],
  dataset: Dataset,
): TrainingContext[] {
  const contexts = values.map(
    (value) => contextSchema.parse(value) as TrainingContext,
  );
  if (dataset.version !== 1 || dataset.catalogHash !== catalogHash)
    throw new Error("Prepared catalog is stale");
  if (
    contexts.length !== dataset.contexts ||
    (!dataset.fixtureOnly && contexts.some((c) => c.source === "fixture"))
  )
    throw new Error("Prepared provenance or context count is invalid");
  for (const locale of LOCALES) {
    const actual = LEVELS.map(
      (level) =>
        new Set(
          contexts
            .filter((c) => c.locale === locale && c.level === level)
            .map((c) => c.sourceGameId),
        ).size,
    );
    if (canonicalJson(actual) !== canonicalJson(dataset.coverage[locale]))
      throw new Error("Prepared level coverage is invalid");
  }
  const ids = new Set<string>();
  const assigned = new Map<string, Partition>();
  for (const name of partitions)
    for (const game of dataset.splits[name]) {
      if (assigned.has(game))
        throw new Error("Source game appears in multiple partitions");
      assigned.set(game, name);
    }
  for (const c of contexts) {
    if (ids.has(c.id) || c.partition !== assigned.get(c.sourceGameId))
      throw new Error("Duplicate or overlapping context");
    ids.add(c.id);
    if (
      c.candidates.some(
        (key) => c.texts[key] === undefined || /\{\w+\}/.test(c.texts[key]!),
      )
    )
      throw new Error("Unfilled or absent localized text");
    if (choose(choiceInput(c)) !== c.rotation)
      throw new Error("Prepared history no longer matches V rotation");
  }
  if (
    digest(
      canonicalJson(
        contexts
          .filter((c) => c.partition === "gold")
          .map((c) => c.id)
          .sort(),
      ),
    ) !== dataset.populationHash
  )
    throw new Error("Held-out population changed");
  return contexts;
}

export function labelExamples(
  labels: Label[],
  pairs: Pair[],
  contexts: TrainingContext[],
  partition: Partition,
  fixtureOnly: boolean,
  locale: Locale,
): Example[] {
  const seen = new Set<string>();
  const byPair = new Map(pairs.map((pair) => [pair.id, pair]));
  const byContext = new Map(contexts.map((context) => [context.id, context]));
  const examples: Example[] = [];
  for (const label of labels) {
    if (seen.has(label.pairId)) throw new Error("Duplicate preference label");
    seen.add(label.pairId);
    const pair = byPair.get(label.pairId);
    const context = pair && byContext.get(pair.contextId);
    if (!pair || !context || context.partition !== partition)
      throw new Error("Label is outside its declared partition");
    if (label.provenance === "fixture" && !fixtureOnly)
      throw new Error("Fixture labels cannot train a release candidate");
    if (label.provenance === "judge" && partition !== "train")
      throw new Error("Evaluation labels must be human");
    if (context.locale === locale)
      examples.push({
        a: pair.a,
        b: pair.b,
        level: context.level,
        target: label.choice === "a" ? 1 : label.choice === "b" ? 0 : 0.5,
      });
  }
  return examples;
}
