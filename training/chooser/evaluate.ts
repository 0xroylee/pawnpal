import { canonicalJson } from "../lib/manifest.ts";
import {
  choiceInput,
  digest,
  labelExamples,
  type Dataset,
  type TrainingContext,
} from "./data.ts";
import { remainingCandidates } from "../../src/web/coach/chooser/index.js";
import {
  LOCALES,
  LEVELS,
  accuracy,
  emptyWeights,
  weightedChoice,
  type Weights,
  type Pair,
  type Label,
} from "./model.ts";
import type { Locale } from "../../src/web/i18n/locale.js";

export type Sample = {
  id: string;
  contextId: string;
  locale: Locale;
  a: string;
  b: string;
  learned: "a" | "b";
  level: number;
  group: string;
};
export type LocaleGates = {
  G1: boolean;
  G2: boolean;
  G3: boolean;
  G4: boolean;
  G5: boolean;
  discriminator: boolean;
  goldCount: number;
  goldAccuracy: number;
  sampleCount: number;
  preferences: number;
  p95Ms: number;
  replayGames: number[];
  reason: string[];
};
const bytes = (weights: Weights) =>
  Buffer.byteLength(canonicalJson(weights) + "\n", "utf8");

export function sampleComparisons(
  contexts: TrainingContext[],
  weights: Weights,
  seed: number,
): Sample[] {
  const result: Sample[] = [];
  for (const locale of LOCALES) {
    const seen = new Set<string>();
    const population = contexts
      .filter((c) => c.locale === locale && c.partition === "gold")
      .sort((a, b) =>
        digest(`${seed}:${a.id}`).localeCompare(digest(`${seed}:${b.id}`)),
      );
    for (const context of population) {
      const picked = weightedChoice(choiceInput(context), weights);
      if (picked === context.rotation) continue;
      const unique = `${context.sourceGameId}:${context.group}:${context.level}`;
      if (seen.has(unique)) continue;
      seen.add(unique);
      const id = digest(
        canonicalJson({ context: context.id, model: weights, seed }),
      );
      const learnedFirst = parseInt(id[0]!, 16) % 2 === 0;
      result.push({
        id,
        contextId: context.id,
        locale,
        level: context.level,
        group: context.group,
        a: context.texts[learnedFirst ? picked : context.rotation]!,
        b: context.texts[learnedFirst ? context.rotation : picked]!,
        learned: learnedFirst ? "a" : "b",
      });
      if (seen.size === 50) break;
    }
  }
  return result;
}

export function sizeSelection(
  weights: Weights,
  ranking: Partial<
    Record<Locale, { preferences: number; goldAccuracy: number }>
  >,
): { weights: Weights; bytes: number; omitted: Locale[] } {
  const output = emptyWeights(weights.catalogHash);
  const omitted: Locale[] = [];
  const ordered = LOCALES.filter((locale) => weights.locales[locale]).sort(
    (a, b) =>
      (ranking[b]?.preferences ?? 0) - (ranking[a]?.preferences ?? 0) ||
      (ranking[b]?.goldAccuracy ?? 0) - (ranking[a]?.goldAccuracy ?? 0) ||
      LOCALES.indexOf(a) - LOCALES.indexOf(b),
  );
  for (const locale of ordered) {
    const candidate = {
      ...output,
      locales: { ...output.locales, [locale]: weights.locales[locale]! },
    };
    if (bytes(candidate) <= 32768)
      output.locales[locale] = weights.locales[locale]!;
    else omitted.push(locale);
  }
  return { weights: output, bytes: bytes(output), omitted };
}

export function evaluate(
  dataset: Dataset,
  contexts: TrainingContext[],
  pairs: Pair[],
  weights: Weights,
  labels: Label[],
  samples: Sample[],
  votes: Label[],
  now: () => number,
  maintainerMac: boolean,
): {
  fixtureOnly: boolean;
  releaseReady: boolean;
  locales: Record<Locale, LocaleGates>;
  weights: Weights;
  bytes: number;
} {
  const byContext = new Map(contexts.map((c) => [c.id, c]));
  const seenVotes = new Set<string>();
  for (const vote of votes) {
    if (
      seenVotes.has(vote.pairId) ||
      !samples.some((s) => s.id === vote.pairId)
    )
      throw new Error("Duplicate or unknown blinded preference vote");
    seenVotes.add(vote.pairId);
    if (vote.provenance !== "human" && !dataset.fixtureOnly)
      throw new Error("Release preference votes must be human");
  }
  const locales = {} as Record<Locale, LocaleGates>;
  const eligible = emptyWeights(dataset.catalogHash);
  for (const locale of LOCALES) {
    const gold = labelExamples(
      labels,
      pairs,
      contexts,
      "gold",
      dataset.fixtureOnly,
      locale,
    );
    const goldHuman = labels.every((label) => label.provenance === "human");
    const goldAccuracy = weights.locales[locale]
      ? accuracy(gold, weights.locales[locale]!)
      : 0;
    const localeSamples = samples.filter((s) => s.locale === locale);
    let preferences = 0;
    let completed = 0;
    for (const sample of localeSamples) {
      if (byContext.get(sample.contextId)?.partition !== "gold")
        throw new Error("Preference sample is outside the sealed population");
      const vote = votes.find((v) => v.pairId === sample.id);
      if (vote) {
        completed++;
        if (vote.choice === sample.learned) preferences++;
      }
    }
    const replay = contexts.filter(
      (c) =>
        c.locale === locale &&
        (c.partition === "gold" || c.partition === "test"),
    );
    const replayGames = LEVELS.map(
      (level) =>
        new Set(
          replay.filter((c) => c.level === level).map((c) => c.sourceGameId),
        ).size,
    );
    const histories = new Map<string, Record<string, string[]>>();
    const observed = new Map<string, Set<string>>();
    const needsVariety = new Set<string>();
    let valid = true;
    let discriminator = false;
    for (const context of replay) {
      const game = `${context.gameId}:${context.kidColor}:${context.locale}`;
      const history = histories.get(game) ?? {};
      histories.set(game, history);
      const recent =
        context.flow === "review" ? [] : (history[context.group] ?? []);
      const input = {
        ...choiceInput(context),
        recent: recent as typeof context.recent,
      };
      const remaining = remainingCandidates(input);
      const key = weightedChoice(input, weights);
      const allEligible = remainingCandidates({ ...input, recent: [] });
      if (allEligible.length > 1 && recent.at(-1) === key) valid = false;
      if (
        !remaining.includes(key) ||
        !context.texts[key] ||
        /\{\w+\}/.test(context.texts[key]!)
      )
        valid = false;
      if (context.flow !== "review")
        history[context.group] = [...recent, key].slice(-2);
      const group = `${context.level}:${context.group}`;
      const picks = observed.get(group) ?? new Set<string>();
      picks.add(key);
      observed.set(group, picks);
      if (context.candidates.length >= 4 && allEligible.length >= 3)
        needsVariety.add(group);
      if (
        new Set(
          LEVELS.map((level) =>
            weightedChoice({ ...choiceInput(context), level }, weights),
          ),
        ).size > 1
      )
        discriminator = true;
    }
    valid &&= [...needsVariety].every(
      (group) => observed.get(group)!.size >= 3,
    );
    const timed = replay.length
      ? replay
      : contexts.filter((c) => c.locale === locale);
    const measurements: number[] = [];
    for (let i = 0; i < 10100 && timed.length; i++) {
      const input = choiceInput(timed[i % timed.length]!);
      const before = now();
      weightedChoice(input, weights);
      const elapsed = now() - before;
      if (!Number.isFinite(elapsed) || elapsed < 0)
        throw new Error("Invalid chooser timing measurement");
      if (i >= 100) measurements.push(elapsed);
    }
    measurements.sort((a, b) => a - b);
    const p95Ms =
      measurements[Math.ceil(measurements.length * 0.95) - 1] ?? null;
    const gate: LocaleGates = {
      G1:
        Boolean(weights.locales[locale]) &&
        goldHuman &&
        gold.length >= 200 &&
        LEVELS.every(
          (level) => gold.filter((e) => e.level === level).length >= 25,
        ) &&
        goldAccuracy >= 0.65,
      G2: localeSamples.length === 50 && completed === 50 && preferences >= 30,
      G3: valid && replayGames.every((count) => count >= 20),
      G4:
        maintainerMac &&
        measurements.length === 10000 &&
        p95Ms !== null &&
        p95Ms <= 1,
      G5: true,
      discriminator,
      goldCount: gold.length,
      goldAccuracy,
      sampleCount: completed,
      preferences,
      p95Ms: p95Ms ?? -1,
      replayGames,
      reason: [],
    };
    if (dataset.fixtureOnly)
      gate.reason.push("fixture-only data and labels are not release evidence");
    for (const name of ["G1", "G2", "G3", "G4"] as const)
      if (!gate[name]) gate.reason.push(`${name} failed`);
    if (!discriminator) gate.reason.push("no reachable level discriminator");
    if (
      !dataset.fixtureOnly &&
      gate.G1 &&
      gate.G2 &&
      gate.G3 &&
      gate.G4 &&
      discriminator
    )
      eligible.locales[locale] = weights.locales[locale]!;
    locales[locale] = gate;
  }
  const selected = sizeSelection(eligible, locales);
  for (const locale of selected.omitted) {
    locales[locale].G5 = false;
    locales[locale].reason.push("combined artifact exceeds 32768 bytes");
  }
  return {
    fixtureOnly: dataset.fixtureOnly,
    releaseReady: Object.keys(selected.weights.locales).length > 0,
    locales,
    weights: selected.weights,
    bytes: selected.bytes,
  };
}
