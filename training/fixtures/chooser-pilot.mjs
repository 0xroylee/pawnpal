import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const exec = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const directory = resolve(
  root,
  process.argv[2] ?? "training/runs/chooser-fixture",
);
if (!directory.startsWith(join(root, "training/runs/")))
  throw new Error("Fixture output must be below training/runs/");
await mkdir(directory, { recursive: true });
const json = async (file) => JSON.parse(await readFile(file, "utf8"));
const write = (file, value) =>
  writeFile(file, JSON.stringify(value, null, 2) + "\n");
const rows = async (file) =>
  (await readFile(file, "utf8"))
    .trim()
    .split("\n")
    .filter(Boolean)
    .map(JSON.parse);
const writeRows = (file, values) =>
  writeFile(file, values.map((row) => JSON.stringify(row)).join("\n") + "\n");
const fixtures = [
  ...(await json(join(root, "tests/fixtures/coach/detectors.json"))),
  ...(await json(join(root, "tests/fixtures/coach/chooser-detectors.json"))),
]
  .filter((fixture) => fixture.recorded?.white.linesBefore.length)
  .slice(0, 40);
const positions = fixtures.map((fixture, index) => ({
  gameId: `fixture-${fixture.id}`,
  ply: 1,
  kidColor: fixture.kidColor,
  fenBefore: fixture.fen,
  moveUci: fixture.move,
  linesBefore: fixture.recorded.white.linesBefore,
  linesAfter: fixture.recorded.white.linesAfter,
  ratings: {},
  source: { kind: "fixture", level: (index % 8) + 1 },
}));
await writeRows(join(directory, "positions.jsonl"), positions);
const run = "run";
const prepared = `${run}/10-chooser-prepare`;
const trained = `${run}/11-chooser-train`;
const sample = `${run}/13-chooser-sample`;
async function stage(name, config) {
  const file = join(directory, `${name}.json`);
  await write(file, { ...config, fixtureOnly: true, seed: 138 });
  const { stdout } = await exec(
    process.execPath,
    [
      join(root, "training/dist/09-chooser.mjs"),
      "--config",
      file,
      "--run-dir",
      join(directory, run),
    ],
    { cwd: root },
  );
  return JSON.parse(stdout.trim());
}
const results = [];
results.push(
  await stage("prepare", {
    action: "prepare",
    sources: [{ kind: "fixture", path: "positions.jsonl" }],
    reserved: {
      calibration: positions.slice(0, 8).map((position) => position.gameId),
      gold: positions.slice(8, 16).map((position) => position.gameId),
    },
  }),
);
for (const partition of [
  "train",
  "validation",
  "test",
  "calibration",
  "gold",
]) {
  const requests = await rows(
    join(directory, prepared, `${partition}-requests.jsonl`),
  );
  await writeRows(
    join(directory, `${partition}-labels.jsonl`),
    requests.map((request) => ({
      pairId: request.id,
      choice: (
        request.level <= 4
          ? Number(request.a.split(".").at(-1)) <
            Number(request.b.split(".").at(-1))
          : Number(request.a.split(".").at(-1)) >
            Number(request.b.split(".").at(-1))
      )
        ? "a"
        : "b",
      reviewer: "fixture",
      provenance: "fixture",
    })),
  );
}
results.push(
  await stage("train", {
    action: "train",
    prepared,
    epochs: 80,
    labels: {
      train: "train-labels.jsonl",
      validation: "validation-labels.jsonl",
    },
  }),
);
results.push(await stage("sample", { action: "sample", prepared, trained }));
results.push(
  await stage("evaluate", {
    action: "evaluate",
    prepared,
    trained,
    sample,
    labels: { gold: "gold-labels.jsonl" },
  }),
);
console.log(
  JSON.stringify({
    fixtureOnly: true,
    directory,
    results,
    report: join(directory, run, "14-chooser-evaluate/report.md"),
  }),
);
