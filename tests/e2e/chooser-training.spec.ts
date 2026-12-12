import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, writeFile, rm, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, test } from "@playwright/test";
import { recordedAnalysis } from "./coach-review-support.js";
import { openMissedFork, playMove } from "./helpers.js";

const exec = promisify(execFile);
const root = process.cwd();
test.describe.configure({ mode: "default" });
test.beforeAll(async () => {
  await exec("bun", ["run", "training:build"], { cwd: root });
});

async function json(path: string) {
  return JSON.parse(await readFile(path, "utf8"));
}
async function rows(path: string): Promise<Record<string, unknown>[]> {
  return (await readFile(path, "utf8"))
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}
async function stage(
  directory: string,
  config: Record<string, unknown>,
  run = "run",
) {
  const configPath = join(directory, "config.json");
  await writeFile(configPath, JSON.stringify(config));
  const result = await exec(
    process.execPath,
    [
      "training/dist/09-chooser.mjs",
      "--config",
      configPath,
      "--run-dir",
      join(directory, run),
    ],
    { cwd: root },
  );
  return JSON.parse(result.stdout.trim());
}
async function pilot(directory: string) {
  await mkdir(directory, { recursive: true });
  const fixtures = [
    ...(await json(join(root, "tests/fixtures/coach/detectors.json"))),
    ...(await json(join(root, "tests/fixtures/coach/chooser-detectors.json"))),
  ].filter((f) => f.recorded?.white.linesBefore.length);
  const selected = fixtures.slice(0, 40);
  const input = selected.map((f, i) => {
    const a = recordedAnalysis(
      f.fen,
      f.move,
      f.kidColor,
      1,
      f.recorded.white.linesBefore,
      f.recorded.white.linesAfter,
    );
    return {
      ...a,
      gameId: `fixture-${f.id}`,
      kidColor: f.kidColor,
      ratings: {},
      source: { kind: "fixture", level: (i % 8) + 1 },
    };
  });
  await writeFile(
    join(directory, "positions.jsonl"),
    input.map((x) => JSON.stringify(x)).join("\n") + "\n",
  );
  const reserved = {
    calibration: input.slice(0, 8).map((x) => x.gameId),
    gold: input.slice(8, 16).map((x) => x.gameId),
  };
  const config = {
    action: "prepare",
    fixtureOnly: true,
    seed: 138,
    sources: [{ kind: "fixture", path: "positions.jsonl" }],
    reserved,
  };
  await stage(directory, config);
  const prepared = join(directory, "run", "10-chooser-prepare");
  for (const partition of [
    "train",
    "validation",
    "test",
    "calibration",
    "gold",
  ]) {
    const pairs = await rows(join(prepared, `${partition}-requests.jsonl`));
    const labels = pairs.map((p) => ({
      pairId: p.id,
      choice: (
        Number(p.level) <= 4
          ? Number(String(p.a).split(".").at(-1)) <
            Number(String(p.b).split(".").at(-1))
          : Number(String(p.a).split(".").at(-1)) >
            Number(String(p.b).split(".").at(-1))
      )
        ? "a"
        : "b",
      reviewer: "fixture",
      provenance: "fixture",
    }));
    await writeFile(
      join(directory, `${partition}-labels.jsonl`),
      labels.map((x) => JSON.stringify(x)).join("\n") + "\n",
    );
  }
  return { config, prepared };
}

test("the offline chooser pilot is reproducible, resumes and cannot release fixture weights", async ({
  page,
}) => {
  const scratch = await mkdtemp(join(tmpdir(), "pawnpal-chooser-train-"));
  try {
    const results = [];
    for (const name of ["first", "relocated"]) {
      const directory = join(scratch, name);
      const { prepared } = await pilot(directory);
      const config = {
        action: "train",
        fixtureOnly: true,
        prepared,
        seed: 138,
        labels: {
          train: "train-labels.jsonl",
          validation: "validation-labels.jsonl",
        },
        epochs: 80,
      };
      const trained = await stage(directory, config);
      expect(trained.skipped).toBe(false);
      const output = join(directory, "run", "11-chooser-train");
      const weights = await readFile(join(output, "weights.json"), "utf8");
      const manifest = await json(join(output, "manifest.json"));
      expect((await stage(directory, config)).skipped).toBe(true);
      const sample = await stage(directory, {
        action: "sample",
        fixtureOnly: true,
        prepared,
        trained: output,
        seed: 138,
      });
      expect(sample.stage).toBe("13-chooser-sample");
      const report = await stage(directory, {
        action: "evaluate",
        fixtureOnly: true,
        prepared,
        trained: output,
        sample: join(directory, "run", "13-chooser-sample"),
        labels: { gold: "gold-labels.jsonl" },
      });
      expect(report.releaseReady).toBe(false);
      const gates = await json(
        join(directory, "run", "14-chooser-evaluate", "gates.json"),
      );
      expect(gates.fixtureOnly).toBe(true);
      const samples = await rows(
        join(directory, "run/13-chooser-sample/samples.jsonl"),
      );
      await writeFile(
        join(directory, "preferences.jsonl"),
        samples
          .map((sample) =>
            JSON.stringify({
              pairId: sample.id,
              choice: sample.learned,
              reviewer: "fixture",
              provenance: "fixture",
            }),
          )
          .join("\n") + "\n",
      );
      await stage(directory, {
        action: "evaluate",
        fixtureOnly: true,
        prepared,
        trained: output,
        sample: join(directory, "run/13-chooser-sample"),
        labels: { gold: "gold-labels.jsonl", preferences: "preferences.jsonl" },
      });
      const voted = await json(
        join(directory, "run/14-chooser-evaluate/gates.json"),
      );
      for (const locale of ["en", "zh-Hans"]) {
        const count = samples.filter(
          (sample) => sample.locale === locale,
        ).length;
        expect(voted.locales[locale].preferences).toBe(count);
        expect(voted.locales[locale].sampleCount).toBe(count);
        expect(voted.locales[locale].G2).toBe(count === 50);
        expect(voted.locales[locale].G1).toBe(false);
        expect(voted.locales[locale].G3).toBe(false);
        expect(voted.locales[locale].goldCount).toBeGreaterThanOrEqual(200);
        expect(voted.locales[locale].goldAccuracy).toBeGreaterThanOrEqual(0);
        const fitted = JSON.parse(weights).locales[locale];
        const goldRequests = await rows(join(prepared, "gold-requests.jsonl"));
        const goldLabels = new Map(
          (await rows(join(directory, "gold-labels.jsonl"))).map((label) => [
            label.pairId,
            label.choice,
          ]),
        );
        const localePairs = goldRequests.filter(
          (pair) => pair.locale === locale,
        );
        const expectedAccuracy =
          localePairs.reduce((sum, pair) => {
            const score = (key: unknown) => {
              const entry = fitted.entries[String(key)];
              return entry
                ? entry.bias + entry.levels[Number(pair.level) - 1]
                : 0;
            };
            const delta = score(pair.a) - score(pair.b);
            const answer = goldLabels.get(pair.id);
            return (
              sum +
              (delta === 0 || answer === "tie"
                ? 0.5
                : (delta > 0 ? answer === "a" : answer === "b")
                  ? 1
                  : 0)
            );
          }, 0) / localePairs.length;
        expect(voted.locales[locale].goldAccuracy).toBe(expectedAccuracy);
        expect(voted.locales[locale].p95Ms).toBeGreaterThanOrEqual(0);
      }
      expect(
        Object.keys(
          (
            await json(
              join(
                directory,
                "run",
                "14-chooser-evaluate",
                "release-weights.json",
              ),
            )
          ).locales,
        ),
      ).toHaveLength(0);
      results.push({
        weights,
        manifest: { ...manifest, startedAt: undefined, finishedAt: undefined },
      });
    }
    expect(results[0]).toEqual(results[1]);
    const { miss } = await openMissedFork(page);
    await playMove(page, miss);
    await expect(page.getByTestId("coach-text")).toHaveAttribute(
      "data-mode",
      "nudge",
    );
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

test("collection rejects partition leakage, fixture relabelling and changed artifacts", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pawnpal-chooser-labels-"));
  try {
    const { prepared, config } = await pilot(directory);
    const dataset = await json(join(prepared, "dataset.json"));
    const sets = Object.values(dataset.splits).map(
      (ids) => new Set(ids as string[]),
    );
    for (let a = 0; a < sets.length; a++)
      for (let b = a + 1; b < sets.length; b++)
        expect([...sets[a]!].filter((id) => sets[b]!.has(id))).toEqual([]);
    const train = {
      action: "train",
      fixtureOnly: true,
      prepared,
      epochs: 10,
      labels: {
        train: "gold-labels.jsonl",
        validation: "validation-labels.jsonl",
      },
    };
    await expect(stage(directory, train)).rejects.toThrow(
      "outside its declared partition",
    );
    await expect(
      stage(directory, { ...train, fixtureOnly: false }),
    ).rejects.toThrow("Fixture provenance cannot be removed");
    await expect(
      stage(
        directory,
        {
          ...config,
          reserved: { calibration: ["absent"], gold: [] },
        },
        "bad-reserved",
      ),
    ).rejects.toThrow("Reserved games must exist");
    await stage(directory, {
      action: "seal",
      fixtureOnly: true,
      prepared,
      labels: {
        gold: "gold-labels.jsonl",
        calibration: "calibration-labels.jsonl",
      },
    });
    const seal = await json(join(directory, "run/16-chooser-seal/seal.json"));
    expect(seal.fixtureOnly).toBe(true);
    expect(seal.goldHash).toMatch(/^[a-f0-9]{64}$/);
    await writeFile(join(prepared, "contexts.jsonl"), "{}\n");
    await expect(stage(directory, train)).rejects.toThrow(
      "Input artifact changed",
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("invalid weights fall back by locale and combined artifacts respect the size budget", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pawnpal-chooser-artifact-"));
  try {
    const { prepared } = await pilot(directory);
    const dataset = await json(join(prepared, "dataset.json"));
    const header = {
      version: 1,
      featureVersion: 1,
      catalogHash: dataset.catalogHash,
    };
    const inspect = async (weights: unknown, name: string) => {
      await writeFile(join(directory, "weights.json"), JSON.stringify(weights));
      await stage(
        directory,
        {
          action: "inspect",
          fixtureOnly: true,
          prepared,
          weights: "weights.json",
        },
        name,
      );
      return json(join(directory, name, "15-chooser-inspect/inspection.json"));
    };
    for (const weights of [
      { ...header, locales: {} },
      { ...header, catalogHash: "stale", locales: {} },
      {
        ...header,
        locales: {
          en: {
            margin: 0,
            entries: { unknown: { bias: 1, levels: Array(8).fill(0) } },
          },
        },
      },
      {
        ...header,
        locales: {
          en: {
            margin: 0,
            entries: {
              "coach.reveal.generic.1": {
                bias: Number.MAX_SAFE_INTEGER + 1,
                levels: Array(8).fill(0),
              },
            },
          },
        },
      },
    ]) {
      const report = await inspect(
        weights,
        `inspect-${JSON.stringify(weights).length}`,
      );
      expect(report.fallbacks).toEqual(report.counts);
    }
    const catalog = await json(join(root, "src/web/i18n/en.json"));
    const entries = Object.fromEntries(
      Object.keys(catalog)
        .filter((key) => /^(coach|hint)\..*\.\d+$/.test(key))
        .map((key) => [key, { bias: 1234567, levels: Array(8).fill(1234567) }]),
    );
    const report = await inspect(
      {
        ...header,
        locales: {
          en: { margin: 0, entries },
          "zh-Hans": { margin: 0, entries },
        },
      },
      "size",
    );
    expect(report.bytes).toBeLessThanOrEqual(32768);
    expect(report.selected).toEqual(["en"]);
    expect(report.omitted).toEqual(["zh-Hans"]);
    const oneBad = await inspect(
      {
        ...header,
        locales: {
          en: { margin: -1, entries: {} },
          "zh-Hans": { margin: 0, entries: {} },
        },
      },
      "one-bad",
    );
    expect(oneBad.invalid).toEqual(["en"]);
    expect(oneBad.selected).toEqual(["zh-Hans"]);
    expect(oneBad.fallbacks).toEqual(oneBad.counts);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a local judge must agree across both orders and human calibration before labelling training pairs", async () => {
  test.setTimeout(120000);
  const directory = await mkdtemp(join(tmpdir(), "pawnpal-chooser-judge-"));
  const response = "A";
  let calls = 0;
  const server = createServer(async (request, reply) => {
    for await (const chunk of request) void chunk;
    calls++;
    reply.setHeader("Content-Type", "application/json");
    reply.end(
      JSON.stringify({ choices: [{ message: { content: response } }] }),
    );
  });
  const secondServer = createServer(async (request, reply) => {
    for await (const chunk of request) void chunk;
    calls++;
    reply.setHeader("Content-Type", "application/json");
    reply.end(JSON.stringify({ choices: [{ message: { content: "TIE" } }] }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  await new Promise<void>((resolve) =>
    secondServer.listen(0, "127.0.0.1", resolve),
  );
  try {
    const { prepared } = await pilot(directory);
    const calibration = await rows(join(directory, "calibration-labels.jsonl"));
    await writeFile(
      join(directory, "calibration-labels.jsonl"),
      calibration
        .map((label) => JSON.stringify({ ...label, choice: "tie" }))
        .join("\n") + "\n",
    );
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("No judge address");
    const config = {
      action: "judge",
      fixtureOnly: true,
      prepared,
      model: "fixture-judge",
      baseUrl: `http://127.0.0.1:${address.port}/v1`,
      labels: { calibration: "calibration-labels.jsonl" },
    };
    await expect(
      stage(directory, {
        ...config,
        baseUrl: "https://127.attacker.example/v1",
      }),
    ).rejects.toThrow("explicitly configured local endpoint");
    await stage(directory, config, "inconsistent");
    const rejected = await json(
      join(directory, "inconsistent/12-chooser-judge/calibration.json"),
    );
    for (const locale of ["en", "zh-Hans"]) {
      expect(rejected[locale].accepted).toBe(false);
      expect(rejected[locale].inconsistent).toBe(rejected[locale].count);
    }
    expect(
      await rows(join(directory, "inconsistent/12-chooser-judge/labels.jsonl")),
    ).toEqual([]);
    const secondAddress = secondServer.address();
    if (!secondAddress || typeof secondAddress === "string")
      throw new Error("No second judge address");
    const secondConfig = {
      ...config,
      baseUrl: `http://127.0.0.1:${secondAddress.port}/v1`,
    };
    const beforeSwitch = calls;
    await stage(directory, secondConfig, "inconsistent");
    expect(calls).toBeGreaterThan(beforeSwitch);
    const accepted = await json(
      join(directory, "inconsistent/12-chooser-judge/calibration.json"),
    );
    for (const locale of ["en", "zh-Hans"]) {
      expect(accepted[locale].count).toBeGreaterThanOrEqual(200);
      expect(accepted[locale].agreement).toBe(1);
      expect(accepted[locale].accepted).toBe(true);
    }
    const labels = await rows(
      join(directory, "inconsistent/12-chooser-judge/labels.jsonl"),
    );
    const trainIds = new Set(
      (await rows(join(prepared, "train-requests.jsonl"))).map(
        (pair) => pair.id,
      ),
    );
    expect(labels.length).toBeGreaterThan(0);
    expect(
      labels.every(
        (label) => trainIds.has(label.pairId) && label.provenance === "judge",
      ),
    ).toBe(true);
    const previousCalls = calls;
    expect((await stage(directory, secondConfig, "inconsistent")).skipped).toBe(
      true,
    );
    expect(calls).toBe(previousCalls);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    await new Promise<void>((resolve, reject) =>
      secondServer.close((error) => (error ? reject(error) : resolve())),
    );
    await rm(directory, { recursive: true, force: true });
  }
});

test("beginner self-play retains actual configured levels and source-game provenance", async () => {
  test.setTimeout(120000);
  const directory = await mkdtemp(join(tmpdir(), "pawnpal-chooser-selfplay-"));
  try {
    const config = {
      action: "selfplay",
      levels: [1, 2],
      gamesPerLevel: 2,
      plyLimit: 1,
      seed: 17,
    };
    const result = await stage(directory, config);
    expect(result.counts.games).toBe(4);
    const source = join(directory, "run/09-chooser-selfplay/positions.jsonl");
    const positions = await rows(source);
    expect(
      new Set(
        positions.map(
          (position) => (position.source as { level: number }).level,
        ),
      ),
    ).toEqual(new Set([1, 2]));
    expect(
      positions.every((position) => position.gameId === position.sourceGameId),
    ).toBe(true);
    expect((await stage(directory, config)).skipped).toBe(true);
    await stage(directory, {
      action: "prepare",
      sources: [{ kind: "selfplay", path: source }],
    });
    const dataset = await json(
      join(directory, "run/10-chooser-prepare/dataset.json"),
    );
    expect(dataset.fixtureOnly).toBe(false);
    expect(dataset.coverage.en.slice(0, 2)).toEqual([2, 2]);
    await expect(
      stage(directory, { action: "train", prepared: "run/10-chooser-prepare" }),
    ).rejects.toThrow("sealed human label inventory");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
