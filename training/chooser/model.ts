import { z } from "zod";
import messages from "../../src/web/i18n/en.json";
import {
  choose,
  remainingCandidates,
  type ChoiceInput,
} from "../../src/web/coach/chooser/index.js";
import type { MessageKey } from "../../src/web/coach/templates.js";
import type { Locale } from "../../src/web/i18n/locale.js";

export const FEATURE_VERSION = 1;
export const LOCALES = ["en", "zh-Hans"] as const;
export const LEVELS = [1, 2, 3, 4, 5, 6, 7, 8] as const;
export const messageKey = z.custom<MessageKey>(
  (value) =>
    typeof value === "string" &&
    Object.hasOwn(messages, value) &&
    /^(coach|hint)\..*\.\d+$/.test(value),
  "Unknown message key",
);

const integer = z
  .number()
  .int()
  .min(Number.MIN_SAFE_INTEGER)
  .max(Number.MAX_SAFE_INTEGER);
const coefficients = z
  .object({ bias: integer, levels: z.array(integer).length(8) })
  .strict();
const localeWeights = z
  .object({
    margin: integer.nonnegative(),
    entries: z.record(
      z.string().refine((value) => messageKey.safeParse(value).success),
      coefficients,
    ),
  })
  .strict()
  .refine(
    (locale) =>
      Object.values(locale.entries).every((entry) =>
        entry.levels.every((value) => Number.isSafeInteger(entry.bias + value)),
      ),
    "Unsafe score",
  );
export type LocaleWeights = z.infer<typeof localeWeights>;
export type Weights = {
  version: 1;
  featureVersion: 1;
  catalogHash: string;
  locales: Partial<Record<Locale, LocaleWeights>>;
};
export type Pair = {
  id: string;
  contextId: string;
  a: MessageKey;
  b: MessageKey;
};
export type Label = {
  pairId: string;
  choice: "a" | "b" | "tie";
  reviewer: string;
  provenance: "human" | "fixture" | "judge";
};
export type Example = {
  a: MessageKey;
  b: MessageKey;
  level: number;
  target: number;
};

export function emptyWeights(catalogHash: string): Weights {
  return {
    version: 1,
    featureVersion: FEATURE_VERSION,
    catalogHash,
    locales: {},
  };
}

export function validateWeights(
  value: unknown,
  catalogHash: string,
): { weights: Weights; invalid: string[] } {
  const header = z
    .object({
      version: z.literal(1),
      featureVersion: z.literal(FEATURE_VERSION),
      catalogHash: z.literal(catalogHash),
      locales: z.record(z.string(), z.unknown()),
    })
    .strict()
    .safeParse(value);
  const result = emptyWeights(catalogHash);
  if (!header.success) return { weights: result, invalid: ["metadata"] };
  const invalid: string[] = [];
  for (const [name, entry] of Object.entries(header.data.locales)) {
    if (name !== "en" && name !== "zh-Hans") {
      invalid.push(name);
      continue;
    }
    const parsed = localeWeights.safeParse(entry);
    if (parsed.success) result.locales[name] = parsed.data;
    else invalid.push(name);
  }
  return { weights: result, invalid };
}

export function score(
  weights: LocaleWeights | undefined,
  key: string,
  level: number,
): number {
  const entry = weights?.entries[key];
  return entry ? entry.bias + entry.levels[level - 1]! : 0;
}

export function weightedChoice(
  input: ChoiceInput & { locale: Locale; level?: number },
  weights: Weights,
): MessageKey {
  const model = weights.locales[input.locale];
  if (
    !model ||
    !Number.isInteger(input.level) ||
    !LEVELS.includes(input.level as (typeof LEVELS)[number])
  )
    return choose(input);
  const remaining = remainingCandidates(input);
  const scores = remaining.map((key) => score(model, key, input.level!));
  const best = Math.max(...scores);
  const retained = remaining.filter(
    (_, i) => best - scores[i]! <= model.margin,
  );
  return retained[input.ply % retained.length]!;
}

export function fit(
  examples: Example[],
  options: { epochs: number; seed: number; l2: number; learningRate: number },
): Record<string, number[]> {
  if (!examples.length) throw new Error("No training labels");
  const keys = [
    ...new Set(examples.flatMap((pair) => [pair.a, pair.b])),
  ].sort();
  const values = Object.fromEntries(
    keys.map((key) => [key, Array<number>(9).fill(0)]),
  );
  let seed = options.seed >>> 0 || 1;
  for (let epoch = 0; epoch < options.epochs; epoch++) {
    const order = [...examples];
    for (let i = order.length - 1; i > 0; i--) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      const j = (seed >>> 0) % (i + 1);
      [order[i], order[j]] = [order[j]!, order[i]!];
    }
    const gradient = Object.fromEntries(
      keys.map((key) => [key, values[key]!.map((value) => options.l2 * value)]),
    );
    for (const pair of order) {
      const a = values[pair.a]!;
      const b = values[pair.b]!;
      const delta = a[0]! + a[pair.level]! - b[0]! - b[pair.level]!;
      const error =
        (1 / (1 + Math.exp(-Math.max(-40, Math.min(40, delta)))) -
          pair.target) /
        order.length;
      for (const index of [0, pair.level]) {
        gradient[pair.a]![index]! += error;
        gradient[pair.b]![index]! -= error;
      }
    }
    for (const key of keys)
      values[key] = values[key]!.map(
        (value, index) => value - options.learningRate * gradient[key]![index]!,
      );
  }
  return values;
}

export function quantize(
  values: Record<string, number[]>,
  scale: number,
  margin: number,
): LocaleWeights {
  const entries: LocaleWeights["entries"] = {};
  for (const key of Object.keys(values).sort()) {
    const integers = values[key]!.map((value) => Math.round(value * scale));
    if (integers.some((value) => !Number.isSafeInteger(value)))
      throw new Error("Quantization overflow");
    if (integers.some((value) => value !== 0))
      entries[key] = { bias: integers[0]!, levels: integers.slice(1) };
  }
  return localeWeights.parse({ margin, entries });
}

function pairAccuracy(
  examples: Example[],
  model: LocaleWeights,
  tieMargin: number,
): number {
  if (!examples.length) return 0;
  return (
    examples.reduce((sum, pair) => {
      const delta =
        score(model, pair.a, pair.level) - score(model, pair.b, pair.level);
      if (Math.abs(delta) <= tieMargin || pair.target === 0.5) return sum + 0.5;
      return sum + (Number(delta > 0) === pair.target ? 1 : 0);
    }, 0) / examples.length
  );
}

export function accuracy(examples: Example[], model: LocaleWeights): number {
  return pairAccuracy(examples, model, 0);
}

export function selectQuantization(
  values: Record<string, number[]>,
  validation: Example[],
): { model: LocaleWeights; scale: number; margin: number; accuracy: number } {
  if (!validation.length) throw new Error("No validation labels");
  const candidates = [16, 64, 256].flatMap((scale) =>
    [0, 1, 4, 16].map((margin) => {
      const model = quantize(values, scale, margin);
      return {
        model,
        scale,
        margin,
        accuracy: pairAccuracy(validation, model, margin),
      };
    }),
  );
  candidates.sort(
    (a, b) =>
      b.accuracy - a.accuracy || a.scale - b.scale || b.margin - a.margin,
  );
  return candidates[0]!;
}
