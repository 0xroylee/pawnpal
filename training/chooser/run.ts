import { readFile, mkdir, open } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { arch, cpus, platform } from "node:os";
import { z } from "zod";
import {
  canonicalJson,
  runStage,
  type Manifest,
  type StageName,
} from "../lib/manifest.ts";
import { writeFileAtomic } from "../lib/atomicWrite.ts";
import { readJsonl, writeJsonl } from "../lib/jsonl.ts";
import { analyzeGame, DEFAULT_POSITION_ANALYSIS } from "../lib/positions.ts";
import { parsePgnGame } from "../lib/pgnStream.ts";
import { createTrainingEngine } from "../lib/engine.ts";
import { playRecordedGames } from "../lib/selfplay.ts";
import { openings } from "../../tools/calibrate/openings.ts";
import type { Match } from "../../tools/calibrate/matches.ts";
import {
  positionSchema,
  sourceLevel,
  prepareDataset,
  validateContexts,
  partitions,
  pairSchema,
  labelSchema,
  labelExamples,
  choiceInput,
  catalogHash,
  digest,
  type Dataset,
} from "./data.ts";
import {
  emptyWeights,
  validateWeights,
  fit,
  selectQuantization,
  LOCALES,
  weightedChoice,
  type Pair,
} from "./model.ts";
import {
  sampleComparisons,
  evaluate,
  sizeSelection,
  type Sample,
} from "./evaluate.ts";
import { remainingCandidates } from "../../src/web/coach/chooser/index.js";
import { judgePairs, localJudgeUrl } from "./judge.ts";

const positive = z.number().int().positive();
const configSchema = z
  .object({
    action: z.enum([
      "selfplay",
      "prepare",
      "seal",
      "judge",
      "train",
      "sample",
      "evaluate",
      "inspect",
    ]),
    fixtureOnly: z.boolean().default(false),
    seed: z.number().int().min(0).max(2147483647).default(138),
    roots: z
      .record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9-]*$/), z.string())
      .default({}),
    sources: z
      .array(
        z
          .object({
            kind: z.enum(["public", "selfplay", "fixture"]),
            path: z.string(),
          })
          .strict(),
      )
      .optional(),
    reserved: z
      .object({ calibration: z.array(z.string()), gold: z.array(z.string()) })
      .default({ calibration: [], gold: [] }),
    prepared: z.string().optional(),
    trained: z.string().optional(),
    sealed: z.string().optional(),
    sample: z.string().optional(),
    judge: z.string().optional(),
    weights: z.string().optional(),
    labels: z
      .object({
        train: z.string().optional(),
        validation: z.string().optional(),
        calibration: z.string().optional(),
        gold: z.string().optional(),
        preferences: z.string().optional(),
      })
      .strict()
      .default({}),
    epochs: positive.max(10000).default(800),
    l2: z.number().positive().max(10).default(0.01),
    learningRate: z.number().positive().max(1).default(0.2),
    model: z.string().min(1).optional(),
    baseUrl: z.string().optional(),
    timeoutMs: positive.max(60000).default(3000),
    levels: z.array(z.number().int().min(1).max(8)).min(1).default([1, 2]),
    gamesPerLevel: positive.max(10000).default(100),
    plyLimit: positive.max(1000).default(160),
  })
  .strict();
type Config = z.infer<typeof configSchema>;
const stages: Record<Config["action"], StageName> = {
  selfplay: "09-chooser-selfplay",
  seal: "16-chooser-seal",
  prepare: "10-chooser-prepare",
  train: "11-chooser-train",
  judge: "12-chooser-judge",
  sample: "13-chooser-sample",
  evaluate: "14-chooser-evaluate",
  inspect: "15-chooser-inspect",
};
const readJson = async (path: string): Promise<unknown> =>
  JSON.parse(await readFile(path, "utf8"));
async function readRows(path: string): Promise<unknown[]> {
  const result: unknown[] = [];
  for await (const row of readJsonl(path)) result.push(row);
  return result;
}
const writeJson = (path: string, value: unknown) =>
  writeFileAtomic(path, canonicalJson(value) + "\n");

async function verifyOutputs(
  directory: string,
  stage: StageName,
): Promise<Manifest> {
  const manifest = (await readJson(
    join(directory, "manifest.json"),
  )) as Manifest;
  if (
    manifest.stage !== stage ||
    manifest.status !== "complete" ||
    !manifest.outputs ||
    !Object.keys(manifest.outputs).length
  )
    throw new Error(`Incomplete ${stage} input`);
  for (const [file, expected] of Object.entries(manifest.outputs)) {
    if (file.includes("..") || file.startsWith("/") || file.includes("\\"))
      throw new Error("Unsafe manifest output path");
    if (digest(await readFile(join(directory, file))) !== expected)
      throw new Error(`Input artifact changed: ${file}`);
  }
  return manifest;
}

async function loadPrepared(directory: string) {
  const manifest = await verifyOutputs(directory, "10-chooser-prepare");
  const dataset = (await readJson(join(directory, "dataset.json"))) as Dataset;
  const contexts = validateContexts(
    await readRows(join(directory, "contexts.jsonl")),
    dataset,
  );
  const pairs = (await readRows(join(directory, "pairs.jsonl"))).map(
    (value) => pairSchema.parse(value) as Pair,
  );
  const byContext = new Map(contexts.map((c) => [c.id, c]));
  const ids = new Set<string>();
  for (const pair of pairs) {
    const context = byContext.get(pair.contextId);
    if (
      !context ||
      ids.has(pair.id) ||
      pair.a === pair.b ||
      !remainingCandidates(choiceInput(context)).includes(pair.a) ||
      !remainingCandidates(choiceInput(context)).includes(pair.b)
    )
      throw new Error("Invalid preference pair");
    ids.add(pair.id);
  }
  return {
    manifest,
    dataset,
    contexts,
    pairs,
    hash: manifest.outputs["dataset.json"]!,
  };
}

async function loadModel(directory: string, preparedHash: string) {
  await verifyOutputs(directory, "11-chooser-train");
  const metadata = (await readJson(join(directory, "selection.json"))) as {
    datasetHash: string;
    fixtureOnly: boolean;
  };
  if (metadata.datasetHash !== preparedHash)
    throw new Error("Model and prepared dataset do not match");
  const raw = await readJson(join(directory, "weights.json"));
  const validated = validateWeights(raw, catalogHash);
  if (validated.invalid.length)
    throw new Error("Invalid or stale trained weights");
  return {
    weights: validated.weights,
    metadata,
    hash: digest(canonicalJson(raw)),
  };
}

export async function runChooser(
  configPath: string,
  runDir: string,
  repoRoot: string,
) {
  const config = configSchema.parse(await readJson(configPath));
  const inputRoot = dirname(resolve(configPath));
  const path = (value: string) => resolve(inputRoot, value);
  const required = (value: string | undefined, name: string) => {
    if (!value) throw new Error(`Missing ${name}`);
    return path(value);
  };
  const roots = {
    ...Object.fromEntries(
      Object.entries(config.roots).map(([name, value]) => [name, path(value)]),
    ),
    repo: repoRoot,
    input: inputRoot,
  };
  const toolVersions = {
    node: process.version,
    platform: `${platform()}/${arch()}`,
  };
  const stage = stages[config.action];
  const execute = (
    files: string[],
    params: Record<string, unknown>,
    produce: Parameters<typeof runStage>[0]["produce"],
  ) =>
    runStage({
      runDir,
      stage,
      inputs: { files },
      params,
      tools: toolVersions,
      pathRoots: roots,
      lockfile: join(repoRoot, "bun.lock"),
      produce,
    });
  if (config.action === "selfplay") {
    if (
      new Set(config.levels).size !== config.levels.length ||
      config.gamesPerLevel % 2
    )
      throw new Error(
        "Self-play needs distinct levels and an even gamesPerLevel",
      );
    const matches: Match[] = config.levels.flatMap((level) =>
      Array.from({ length: config.gamesPerLevel }, (_, i) => ({
        white: level as Match["white"],
        black: level as Match["black"],
        seed: config.seed + i,
        opening: openings[i % openings.length]!,
      })),
    );
    const engine = createTrainingEngine({ engine: "wasm" });
    try {
      await engine.client.init();
      const engineInputs = await engine.describeInputs();
      const result = await execute(
        engineInputs.files,
        {
          levels: config.levels,
          gamesPerLevel: config.gamesPerLevel,
          plyLimit: config.plyLimit,
          seed: config.seed,
          fixtureOnly: config.fixtureOnly,
          analysis: DEFAULT_POSITION_ANALYSIS,
          engine: engineInputs.values,
        },
        async ({ directory }) => {
          const games = await playRecordedGames(matches, config.plyLimit);
          await writeFileAtomic(
            join(directory, "games.pgn"),
            games.join("\n\n") + "\n",
          );
          const positions = [];
          for (const pgn of games) {
            const game = parsePgnGame(pgn);
            const configuredLevel = Number(
              game.headers.White?.replace("Level ", ""),
            );
            if (
              game.headers.White !== game.headers.Black ||
              !config.levels.includes(configuredLevel)
            )
              throw new Error("Self-play level provenance mismatch");
            for await (const record of analyzeGame(
              game,
              engine.client,
              DEFAULT_POSITION_ANALYSIS,
              new Set(["w", "b"]),
            ))
              positions.push({
                ...record,
                sourceGameId: game.id,
                source: { kind: "selfplay", level: configuredLevel },
              });
          }
          await writeJsonl(join(directory, "positions.jsonl"), positions);
          return {
            counts: { games: games.length, positions: positions.length },
          };
        },
      );
      return { stage, skipped: result.skipped, counts: result.manifest.counts };
    } finally {
      engine.client.terminate();
    }
  }
  if (config.action === "prepare") {
    if (!config.sources?.length)
      throw new Error("No source positions configured");
    const files = config.sources.map((source) => path(source.path));
    for (const [i, source] of config.sources.entries())
      if (source.kind === "selfplay") {
        const manifest = await verifyOutputs(
          dirname(files[i]!),
          "09-chooser-selfplay",
        );
        if (manifest.params.fixtureOnly && !config.fixtureOnly)
          throw new Error("Fixture self-play cannot enter a release dataset");
        files.push(join(dirname(files[i]!), "manifest.json"));
      }
    const result = await execute(
      files,
      {
        seed: config.seed,
        fixtureOnly: config.fixtureOnly,
        reserved: config.reserved,
        sourceKinds: config.sources.map((source) => source.kind),
        catalogHash,
      },
      async ({ directory }) => {
        const sources = [];
        let excluded = 0;
        for (const source of config.sources!)
          for (const value of await readRows(path(source.path))) {
            const position = positionSchema.parse(value);
            const level = sourceLevel(
              position,
              source.kind,
              config.fixtureOnly,
            );
            if (level === undefined) {
              excluded++;
              continue;
            }
            sources.push({ position, level, kind: source.kind });
          }
        if (!sources.length) throw new Error("No eligible source positions");
        const output = prepareDataset(sources, config);
        output.dataset.exclusions.missingOrOutOfRangeRating = excluded;
        await writeJson(join(directory, "dataset.json"), output.dataset);
        await writeJsonl(join(directory, "positions.jsonl"), sources);
        await writeJsonl(join(directory, "contexts.jsonl"), output.contexts);
        await writeJsonl(join(directory, "pairs.jsonl"), output.pairs);
        const byContext = new Map(
          output.contexts.map((context) => [context.id, context]),
        );
        for (const partition of partitions) {
          const requests = output.pairs
            .filter(
              (pair) => byContext.get(pair.contextId)!.partition === partition,
            )
            .map((pair) => {
              const context = byContext.get(pair.contextId)!;
              return {
                ...pair,
                locale: context.locale,
                level: context.level,
                group: context.group,
                partition,
                A: context.texts[pair.a],
                B: context.texts[pair.b],
              };
            });
          await writeJsonl(
            join(directory, `${partition}-requests.jsonl`),
            requests,
          );
        }
        return {
          counts: {
            positions: sources.length,
            contexts: output.contexts.length,
            pairs: output.pairs.length,
            excluded,
          },
        };
      },
    );
    return { stage, skipped: result.skipped, counts: result.manifest.counts };
  }
  const preparedPath = required(config.prepared, "prepared dataset");
  const prepared = await loadPrepared(preparedPath);
  if (prepared.dataset.fixtureOnly && !config.fixtureOnly)
    throw new Error("Fixture provenance cannot be removed");
  const inputs = [
    join(preparedPath, "manifest.json"),
    join(preparedPath, "dataset.json"),
    join(preparedPath, "contexts.jsonl"),
    join(preparedPath, "pairs.jsonl"),
  ];
  const labels = async (name: keyof Config["labels"], optional = false) => {
    const configured = config.labels[name];
    if (!configured && optional) return [];
    const file = required(configured, `${name} labels`);
    inputs.push(file);
    return (await readRows(file)).map((value) => labelSchema.parse(value));
  };
  if (config.action === "seal") {
    const calibration = await labels("calibration");
    const gold = await labels("gold");
    const counts: Record<string, number> = {};
    for (const locale of LOCALES)
      for (const [partition, rows] of [
        ["calibration", calibration],
        ["gold", gold],
      ] as const) {
        const examples = labelExamples(
          rows,
          prepared.pairs,
          prepared.contexts,
          partition,
          config.fixtureOnly,
          locale,
        );
        if (
          !config.fixtureOnly &&
          (examples.length < 200 ||
            (partition === "gold" &&
              Array.from({ length: 8 }, (_, i) => i + 1).some(
                (level) =>
                  examples.filter((pair) => pair.level === level).length < 25,
              )))
        )
          throw new Error(
            `${locale} ${partition} needs 200 human pairs${partition === "gold" ? " and 25 at each level" : ""}`,
          );
        counts[`${locale}.${partition}`] = examples.length;
      }
    const result = await execute(
      inputs,
      { datasetHash: prepared.hash, fixtureOnly: config.fixtureOnly },
      async ({ directory }) => {
        await writeJson(join(directory, "seal.json"), {
          datasetHash: prepared.hash,
          fixtureOnly: config.fixtureOnly,
          goldHash: digest(
            await readFile(required(config.labels.gold, "gold labels")),
          ),
          calibrationHash: digest(
            await readFile(
              required(config.labels.calibration, "calibration labels"),
            ),
          ),
          counts,
        });
        return { counts };
      },
    );
    return { stage, skipped: result.skipped };
  }
  const loadSeal = async () => {
    if (config.fixtureOnly) return;
    const directory = required(config.sealed, "sealed human label inventory");
    const manifest = await verifyOutputs(directory, "16-chooser-seal");
    const seal = z
      .object({
        datasetHash: z.literal(prepared.hash),
        fixtureOnly: z.literal(false),
        goldHash: z.string(),
        calibrationHash: z.string(),
        counts: z.record(z.string(), z.number().int()),
      })
      .parse(await readJson(join(directory, "seal.json")));
    inputs.push(join(directory, "manifest.json"), join(directory, "seal.json"));
    return { ...seal, hash: manifest.outputs["seal.json"]! };
  };
  if (config.action === "judge") {
    const calibration = await labels("calibration");
    const baseUrl = localJudgeUrl(config.baseUrl ?? "");
    if (!config.model)
      throw new Error("A judge model must be explicitly configured");
    const result = await execute(
      inputs,
      {
        model: config.model,
        baseUrl,
        timeoutMs: config.timeoutMs,
        datasetHash: prepared.hash,
        fixtureOnly: config.fixtureOnly,
      },
      async ({ directory }) => {
        const cachePath = join(directory, "progress.json");
        const cacheIdentity = digest(
          canonicalJson({
            datasetHash: prepared.hash,
            calibration,
            baseUrl,
            model: config.model,
            timeoutMs: config.timeoutMs,
            fixtureOnly: config.fixtureOnly,
          }),
        );
        let cached: Record<string, "a" | "b" | "tie" | null> = {};
        try {
          const previous = z
            .object({
              identity: z.string(),
              votes: z.record(z.string(), z.enum(["a", "b", "tie"]).nullable()),
            })
            .parse(await readJson(cachePath));
          if (previous.identity === cacheIdentity) cached = previous.votes;
        } catch {
          /* An absent cache starts an uncached run. */
        }
        const result = await judgePairs({
          ...prepared,
          calibration,
          model: config.model!,
          baseUrl,
          timeoutMs: config.timeoutMs,
          fixtureOnly: config.fixtureOnly,
          cached,
          save: () =>
            writeJson(cachePath, { identity: cacheIdentity, votes: cached }),
        });
        await writeJson(join(directory, "calibration.json"), {
          ...result.reports,
          datasetHash: prepared.hash,
          calibrationHash: digest(
            await readFile(
              required(config.labels.calibration, "calibration labels"),
            ),
          ),
        });
        await writeJsonl(join(directory, "labels.jsonl"), result.labels);
        return {
          counts: {
            labels: result.labels.length,
            requests: Object.keys(cached).length,
          },
        };
      },
    );
    return { stage, skipped: result.skipped, counts: result.manifest.counts };
  }
  if (config.action === "train") {
    const sealed = await loadSeal();
    const human = await labels("train");
    const validation = await labels("validation");
    if (human.some((label) => label.provenance === "judge"))
      throw new Error("Judge labels require a verified calibration stage");
    let training = human;
    if (config.judge) {
      const judgePath = path(config.judge);
      const judgeManifest = await verifyOutputs(judgePath, "12-chooser-judge");
      if (judgeManifest.params.fixtureOnly && !config.fixtureOnly)
        throw new Error(
          "Fixture judge calibration cannot train a release model",
        );
      const report = (await readJson(
        join(judgePath, "calibration.json"),
      )) as Record<string, unknown>;
      if (report.datasetHash !== prepared.hash)
        throw new Error("Judge used a different prepared dataset");
      if (sealed && report.calibrationHash !== sealed.calibrationHash)
        throw new Error(
          "Judge calibration labels differ from the pre-training seal",
        );
      const teacher = (await readRows(join(judgePath, "labels.jsonl"))).map(
        (value) => labelSchema.parse(value),
      );
      for (const label of teacher) {
        const pair = prepared.pairs.find((pair) => pair.id === label.pairId);
        const context = prepared.contexts.find(
          (context) => context.id === pair?.contextId,
        );
        if (
          !context ||
          !(report[context.locale] as { accepted?: boolean })?.accepted
        )
          throw new Error("Uncalibrated judge labels");
      }
      const humanIds = new Set(human.map((label) => label.pairId));
      training = [
        ...human,
        ...teacher.filter((label) => !humanIds.has(label.pairId)),
      ];
      inputs.push(
        join(judgePath, "manifest.json"),
        join(judgePath, "labels.jsonl"),
      );
    }
    const result = await execute(
      inputs,
      {
        seed: config.seed,
        epochs: config.epochs,
        l2: config.l2,
        learningRate: config.learningRate,
        fixtureOnly: config.fixtureOnly,
        datasetHash: prepared.hash,
        catalogHash,
      },
      async ({ directory }) => {
        const weights = emptyWeights(catalogHash);
        const selection: Record<string, unknown> = {};
        for (const locale of LOCALES) {
          if (
            !config.fixtureOnly &&
            prepared.dataset.coverage[locale].some((count) => count < 100)
          )
            throw new Error(
              `${locale} needs at least 100 source games per level`,
            );
          const examples = labelExamples(
            training,
            prepared.pairs,
            prepared.contexts,
            "train",
            config.fixtureOnly,
            locale,
          );
          const heldOut = labelExamples(
            validation,
            prepared.pairs,
            prepared.contexts,
            "validation",
            config.fixtureOnly,
            locale,
          );
          if (!examples.length || !heldOut.length)
            throw new Error(`${locale} lacks train or validation labels`);
          const values = fit(examples, config);
          const picked = selectQuantization(values, heldOut);
          weights.locales[locale] = picked.model;
          selection[locale] = {
            scale: picked.scale,
            margin: picked.margin,
            accuracy: picked.accuracy,
            trainPairs: examples.length,
            validationPairs: heldOut.length,
          };
        }
        await writeJson(join(directory, "weights.json"), weights);
        await writeJson(join(directory, "selection.json"), {
          datasetHash: prepared.hash,
          fixtureOnly: config.fixtureOnly,
          sealHash: sealed?.hash ?? null,
          locales: selection,
        });
        return {
          counts: {
            trainingLabels: training.length,
            validationLabels: validation.length,
            locales: Object.keys(weights.locales).length,
          },
        };
      },
    );
    return { stage, skipped: result.skipped, counts: result.manifest.counts };
  }
  if (config.action === "inspect") {
    const weightsPath = required(config.weights, "weights");
    inputs.push(weightsPath);
    const result = await execute(
      inputs,
      { catalogHash, inspectionOnly: true },
      async ({ directory }) => {
        const validated = validateWeights(
          await readJson(weightsPath),
          catalogHash,
        );
        const fallbacks = Object.fromEntries(
          LOCALES.map((locale) => [
            locale,
            prepared.contexts
              .filter((c) => c.locale === locale)
              .filter(
                (c) =>
                  weightedChoice(choiceInput(c), validated.weights) ===
                  c.rotation,
              ).length,
          ]),
        );
        const selection = sizeSelection(validated.weights, {});
        await writeJson(join(directory, "inspection.json"), {
          inspectionOnly: true,
          invalid: validated.invalid,
          fallbacks,
          counts: Object.fromEntries(
            LOCALES.map((locale) => [
              locale,
              prepared.contexts.filter((c) => c.locale === locale).length,
            ]),
          ),
          bytes: selection.bytes,
          omitted: selection.omitted,
          selected: Object.keys(selection.weights.locales),
        });
        return { counts: { invalid: validated.invalid.length } };
      },
    );
    return { stage, skipped: result.skipped };
  }
  const trainedPath = required(config.trained, "trained model");
  const model = await loadModel(trainedPath, prepared.hash);
  if (model.metadata.fixtureOnly && !config.fixtureOnly)
    throw new Error("Fixture model cannot become a release model");
  inputs.push(
    join(trainedPath, "manifest.json"),
    join(trainedPath, "weights.json"),
    join(trainedPath, "selection.json"),
  );
  if (config.action === "sample") {
    const result = await execute(
      inputs,
      {
        seed: config.seed,
        datasetHash: prepared.hash,
        modelHash: model.hash,
        populationHash: prepared.dataset.populationHash,
      },
      async ({ directory }) => {
        const samples = sampleComparisons(
          prepared.contexts,
          model.weights,
          config.seed,
        );
        await writeJsonl(join(directory, "samples.jsonl"), samples);
        await writeJsonl(
          join(directory, "preference-requests.jsonl"),
          samples.map(({ learned, ...sample }) => {
            void learned;
            return sample;
          }),
        );
        const sampling = Object.fromEntries(
          LOCALES.map((locale) => {
            const population = prepared.contexts.filter(
              (c) => c.partition === "gold" && c.locale === locale,
            );
            const differing = population.filter(
              (c) =>
                weightedChoice(choiceInput(c), model.weights) !== c.rotation,
            );
            const tuples = new Set(
              differing.map((c) => `${c.sourceGameId}:${c.group}:${c.level}`),
            );
            return [
              locale,
              {
                population: population.length,
                differing: differing.length,
                selected: samples.filter((s) => s.locale === locale).length,
                exclusions: {
                  samePick: population.length - differing.length,
                  repeatedTuple: differing.length - tuples.size,
                  sampleLimit: Math.max(0, tuples.size - 50),
                },
              },
            ];
          }),
        );
        await writeJson(join(directory, "sampling.json"), sampling);
        await writeJson(join(directory, "identity.json"), {
          datasetHash: prepared.hash,
          modelHash: model.hash,
          populationHash: prepared.dataset.populationHash,
        });
        return { counts: { samples: samples.length } };
      },
    );
    return { stage, skipped: result.skipped };
  }
  const samplePath = required(config.sample, "sealed sample");
  await verifyOutputs(samplePath, "13-chooser-sample");
  const identity = (await readJson(join(samplePath, "identity.json"))) as {
    datasetHash: string;
    modelHash: string;
    populationHash: string;
  };
  if (
    identity.datasetHash !== prepared.hash ||
    identity.modelHash !== model.hash ||
    identity.populationHash !== prepared.dataset.populationHash
  )
    throw new Error("Sealed sample identity mismatch");
  inputs.push(
    join(samplePath, "manifest.json"),
    join(samplePath, "samples.jsonl"),
  );
  const sealed = await loadSeal();
  const preferences = await labels("preferences", config.fixtureOnly);
  const samples = (await readRows(
    join(samplePath, "samples.jsonl"),
  )) as Sample[];
  const voteIds = new Set<string>();
  for (const vote of preferences) {
    if (
      voteIds.has(vote.pairId) ||
      !samples.some((sample) => sample.id === vote.pairId)
    )
      throw new Error("Duplicate or unknown blinded preference vote");
    voteIds.add(vote.pairId);
  }
  if (
    !config.fixtureOnly &&
    LOCALES.some(
      (locale) =>
        samples.filter((sample) => sample.locale === locale).length === 50 &&
        samples
          .filter((sample) => sample.locale === locale)
          .some(
            (sample) =>
              !preferences.some(
                (vote) =>
                  vote.pairId === sample.id && vote.provenance === "human",
              ),
          ),
    )
  )
    throw new Error(
      "Collect all 50 blinded human preferences for each sampled locale before opening gold",
    );
  if (
    sealed &&
    (digest(await readFile(required(config.labels.gold, "gold labels"))) !==
      sealed.goldHash ||
      (
        (await readJson(join(trainedPath, "selection.json"))) as {
          sealHash?: string;
        }
      ).sealHash !== sealed.hash)
  )
    throw new Error("Gold label seal changed after model selection");
  const gold = await labels("gold");
  const registry = join(
    repoRoot,
    "training/runs/chooser-holdouts",
    prepared.dataset.populationHash + ".json",
  );
  const evaluationIdentity = digest(
    canonicalJson({
      dataset: prepared.hash,
      model: model.hash,
      gold,
      preferences,
      identity,
    }),
  );
  if (!config.fixtureOnly) {
    await mkdir(dirname(registry), { recursive: true });
    try {
      const handle = await open(registry, "wx");
      await handle.writeFile(canonicalJson({ evaluationIdentity }));
      await handle.close();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const used = (await readJson(registry)) as { evaluationIdentity: string };
      if (used.evaluationIdentity !== evaluationIdentity)
        throw new Error(
          "Sealed holdout already used; prepare a new model and holdout",
          { cause: error },
        );
    }
  }
  const result = await execute(
    inputs,
    {
      datasetHash: prepared.hash,
      modelHash: model.hash,
      fixtureOnly: config.fixtureOnly,
      populationHash: prepared.dataset.populationHash,
      evaluationIdentity,
    },
    async ({ directory }) => {
      const samples = (await readRows(
        join(samplePath, "samples.jsonl"),
      )) as Sample[];
      const measured = evaluate(
        {
          ...prepared.dataset,
          fixtureOnly:
            config.fixtureOnly ||
            prepared.dataset.fixtureOnly ||
            model.metadata.fixtureOnly,
        },
        prepared.contexts,
        prepared.pairs,
        model.weights,
        gold,
        samples,
        preferences,
        () => performance.now(),
        platform() === "darwin",
      );
      await writeJson(join(directory, "gates.json"), {
        ...measured,
        weights: undefined,
        hardware: {
          platform: platform(),
          arch: arch(),
          cpu: cpus()[0]?.model ?? "unknown",
          node: process.version,
        },
        ownerApprovalRequired: true,
      });
      await writeJson(
        join(directory, "release-weights.json"),
        measured.weights,
      );
      const report = `# Chooser evaluation\n\nFixture only: ${config.fixtureOnly}. Eligible for owner review: ${measured.releaseReady}.\n\n${LOCALES.map((locale) => `${locale}: ${measured.locales[locale].reason.join("; ") || "all gates passed"}`).join("\n\n")}\n\nNo weights have been installed or published. Owner approval and production level-wiring checks remain required.\n`;
      await writeFileAtomic(join(directory, "report.md"), report);
      return {
        counts: {
          releaseReady: Number(measured.releaseReady),
          artifactBytes: measured.bytes,
          locales: Object.keys(measured.weights.locales).length,
        },
      };
    },
  );
  return {
    stage,
    skipped: result.skipped,
    releaseReady: result.manifest.counts.releaseReady === 1,
  };
}
