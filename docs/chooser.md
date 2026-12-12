# Train the wording chooser

The maintainer runner prepares engine-confirmed English and Simplified Chinese wording comparisons, collects labels, fits integer chooser weights, and reports release gates. It does not generate coach text, change chess facts, or install weights in the app. Gameplay still uses spec 19 rotation. Spec 21's LLM retirement remains unimplemented.

There are no reviewed human chooser labels in this repository. The old LLM baselines and `training/gold/` placeholders are not chooser labels. A fixture pilot proves the workflow and always fails release eligibility.

## Run the offline pilot

From the repository root:

```sh
bun install --frozen-lockfile
bun run training:build
bun run node training/fixtures/chooser-pilot.mjs training/runs/chooser-fixture
```

The script takes 40 existing Stockfish replay records, assigns explicitly synthetic levels, and plants fixture preferences. It recomputes facts through production detectors and renders candidates through production template helpers. It writes configs, JSONL labels, weights, manifests, a blinded comparison sample, and the gate report under the chosen directory. Repeat the command to resume matching stages. No endpoint is contacted. Never rename fixture labels to human labels.

The first pilot produced 580 contexts, 2,928 pairs, 1,644 training labels and 78 validation labels across both locales. Neither locale qualified for release. These counts describe fixture coverage, not coaching quality. The acceptance spec repeats training in two different absolute directories and compares weight bytes and deterministic manifest fields.

## Prepare real sources

Every action uses the same maintainer entry point:

```sh
bun run node training/dist/09-chooser.mjs \
  --config training/runs/chooser-real/prepare.json \
  --run-dir training/runs/chooser-real/run
```

Paths in a config resolve relative to that config. A completed stage resumes only when its inputs, settings, tools, bundled code, lockfile and outputs match. Manifests use logical `input/` and `repo/` paths. Declare outside directories in `roots`, for example `"roots": {"corpus": "/data/chess"}`. Keep logical names stable when moving a run. Only start and finish timestamps are excluded from reproducibility comparisons.

Use stage 01 from [the training guide](../training/README.md) for public PGN positions. Its 600–1400 rating filter stays unchanged. Chooser preparation maps retained ratings to the nearest spec 02 strength, breaking ties toward the lower level. Missing or out-of-range ratings are counted as exclusions.

For real beginner data, use a self-play config:

```json
{
  "action": "selfplay",
  "levels": [1, 2],
  "gamesPerLevel": 100,
  "plyLimit": 160,
  "seed": 138
}
```

This writes `09-chooser-selfplay/games.pgn` and `positions.jsonl`, using the actual configured levels and packaged Stockfish. Games per level must be even. The runner retains engine-content hashes, source-game identities and configured levels. A short four-game acceptance run checks the path; it does not satisfy the 100-game requirement.

Reserve calibration and sealed-gold source games before preparation. List actual source-game IDs, including the shared original ID for mirrored games:

```json
{
  "action": "prepare",
  "seed": 138,
  "sources": [
    {"kind": "public", "path": "public/01-positions/positions.jsonl"},
    {"kind": "selfplay", "path": "beginner/09-chooser-selfplay/positions.jsonl"}
  ],
  "reserved": {
    "calibration": ["replace-with-calibration-source-game-id"],
    "gold": ["replace-with-gold-source-game-id"]
  }
}
```

The remaining source games split 90/5/5 into train, validation and test. All five partitions stay game-disjoint across locales and mirrors. Preparation checks legal engine lines and consecutive kid positions, then replays production hints, nudges, Show me and review rendering. Candidate pairs use real filled slots and the previous two group keys produced by rotation. A locale needs at least 100 source games at every level before real fitting.

## Collect and seal labels

Preparation writes `train-requests.jsonl`, `validation-requests.jsonl`, `test-requests.jsonl`, `calibration-requests.jsonl` and `gold-requests.jsonl`. Each request includes an ID, locale, level, group and rendered A/B wording for one fact and mode. Give each partition to its assigned reviewer. Keep gold choices with a separate evaluation custodian, away from model selection.

Review clarity, kindness and suitability for the stated level. Choose `a`, `b` or `tie`; do not grade moves. Return one JSONL row per reviewed pair:

```json
{"pairId":"request-id","choice":"a","reviewer":"reviewer-id","provenance":"human"}
```

The runner rejects duplicates, unknown IDs and labels from another partition. Human labels override calibrated judge labels for the same training pair. Validation, calibration, gold and blinded release preferences cannot use judge labels.

Before fitting, run `seal` with `prepared`, `labels.calibration` and `labels.gold` paths. Real sealing requires at least 200 reviewed pairs per locale in each inventory. Gold needs at least 25 at every level. The seal stores hashes and counts, not choices. Give the model trainer the seal directory, train labels and validation labels. Do not give it the gold-label file.

```json
{
  "action": "seal",
  "prepared": "run/10-chooser-prepare",
  "labels": {"calibration": "calibration-labels.jsonl", "gold": "gold-labels.jsonl"}
}
```

## Optional local judge

Use humans alone unless a maintainer explicitly configures `action: "judge"`, `prepared`, `labels.calibration`, `model` and `baseUrl`. Only localhost and literal loopback/private IPv4 endpoints are accepted. The runner sends approved A/B wording, locale, mode and level name. It sends no game IDs, evaluations or personal data. Installed gameplay requests are unchanged.

The judge compares both orders and discards inconsistent or malformed responses. Each locale needs 200 calibration pairs and at least 70% human agreement before it can label training pairs. It never receives release gold. The progress cache belongs to the complete dataset, calibration and endpoint configuration; changing those inputs starts fresh votes. Matching retries reuse cached replies. A model name is an operator identity, so use a new name or run when replacing endpoint model weights.

## Fit and compare

```json
{
  "action": "train",
  "prepared": "run/10-chooser-prepare",
  "sealed": "run/16-chooser-seal",
  "labels": {"train": "train-labels.jsonl", "validation": "validation-labels.jsonl"},
  "seed": 138,
  "epochs": 800,
  "l2": 0.01,
  "learningRate": 0.2
}
```

Optionally add `judge` with the calibrated stage directory. The TypeScript Bradley–Terry solver uses a fixed seed and L2 regularization. Validation chooses quantization from 16, 64 and 256 and margin from 0, 1, 4 and 16. Its selection utility gives half credit to pairs retained together by the margin. G1 uses raw score ordering and gives half credit only to equal scores or human ties. `11-chooser-train/selection.json` records the chosen settings and sealed-inventory hash. No gold choices enter fitting or tuning.

Run `sample` with `prepared`, `trained: "run/11-chooser-train"` and the population seed. Its `preference-requests.jsonl` hides which choice is learned. Give only this file to blind reviewers. `samples.jsonl` is evaluator-only and contains the answer key. Sampling uses frozen gold contexts and rotation histories, takes differing picks in SHA-256 order, and keeps at most one per source-game/group/level combination. `sampling.json` records exclusions. Insufficient differing contexts fail G2 for that locale.

Return blind votes in the same label format, using the sample ID as `pairId`. Run `evaluate` with `prepared`, `trained`, `sealed`, `sample`, `labels.gold` and `labels.preferences`. A locale with 50 sampled comparisons needs all 50 human votes before gold opens. Insufficiently sampled locales fail independently. The gold hash must match the pre-training seal. The local holdout registry permits an identical retry but rejects another model or vote set on an already-used population. Preserve `training/runs/chooser-holdouts/` across experiments.

Evaluation writes G1–G5, level discrimination, timing hardware, exclusions and `release-weights.json`. G4 uses 100 warmup calls and 10,000 measurements; release eligibility requires macOS. G5 measures complete canonical UTF-8 JSON with a trailing newline against 32,768 bytes. Qualifying locales fit in G2 preference-count order, then G1 accuracy, then English first. All-zero fitted coefficients are pruned. `inspect`, with `prepared` and `weights`, reports invalid metadata, locale fallback counts and combined-size selection without release approval.

## Release decision

Fixture provenance cannot be removed by a later config. Fixture evaluation exports no locale weights even if individual numeric checks pass. The current pilot is deliberately too small and has no human evidence.

Real evaluation eligibility is a candidate for owner review, not authorization to ship. Before activation, implement the runtime locale/recorded-level wiring and prove reachable level discrimination in the real app, preserved review history and fallback, no inference requests, and spec 04 full coaching latency. Those activation checks are not performed by this maintainer-only change. Obtain owner approval before installing any weights. No file is written into the production chooser, no package is published, and no deployment is performed by these commands.
