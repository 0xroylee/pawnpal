# 20: Learned chooser weights

**Depends on:** 19, 17. **Status:** Maintainer collection, training and fixture-pilot tooling implemented following owner authorization. Runtime integration and released weights remain pending human evidence and owner approval. Pawnpal 0.1.0 does not wait for training. [Maintainer workflow](../chooser.md)

## Goal

Learn which approved line fits an opponent level without generating text or deciding chess facts. Keep the deterministic chooser whenever learned weights do not demonstrate an improvement.

## Proposed runtime interface

Extend spec 19's pure `choose` input with required `locale: Locale` and optional `level: Difficulty`. Gameplay, hints, installed review, hosted demo, and friend review pass their active locale. An unsupported runtime locale uses rotation. Candidates, filled slots, recent keys, and ply retain their existing meanings. No fact, evaluation, personal data, or network client enters the scorer. Callers use the game's recorded level, including review. A missing level uses rotation.

Retain slot eligibility and the recent-key mask before scoring. Score each remaining key with its integer bias plus one of eight integer level offsets. Retain keys within the locale's nonnegative integer margin of the maximum, in catalog order, then select by `ply % retained.length`. Missing weights use zero scores and margin. Missing entries score zero. Missing, invalid, or stale locale metadata disables that locale's weights entirely.

The proposed artifact is `src/web/coach/chooser/weights.json`: a version, catalog hash, feature version, and optional `en` and `zh-Hans` entries. Each locale has a margin and a map from message key to bias and eight offsets. Require finite safe integers, exactly eight offsets, known keys, matching catalog hashes, and supported versions. Prune entries with all-zero coefficients. Ship no inference dependency.

## Training and evidence

- Reuse engine-confirmed positions and approved localized variants. Labels compare wording for the same fact and mode. Never ask a teacher to grade moves or establish facts.
- Map source ratings to the nearest target strength from spec 02, breaking ties toward the lower level. Record missing ratings as exclusions. Keep the existing public-game filter unchanged. Supply levels 1 and 2 with recorded self-play at those levels, retaining its configured level and source-game identifier. Require at least 100 distinct source games per level before training a locale. Do not silently relabel higher-rated games as beginner examples.
- Record context identifiers, source game, level, locale, filled slots, game ply, candidate keys, and the previous two group keys. Generate history by replaying games through V's rotation; do not invent histories independently for each labelled pair.
- Reserve source games for judge calibration and sealed release gold first, then split the remainder 90/5/5 into train, validation, and test. All five partitions are game-disjoint across locales. A mirrored position stays with its source game. Require at least 200 human-labelled calibration pairs and 200 sealed gold pairs per locale, with at least 25 gold pairs at every level.
- A local teacher is optional and explicitly configured by the maintainer. Calibrate against the calibration set only. Require at least 70% agreement per locale, ask both candidate orders, and discard order-inconsistent answers. Otherwise use human labels only. Release gold never enters teacher selection, feature selection, training, or tuning.
- Train a Bradley–Terry linear pairwise scorer in TypeScript with fixed seed, L2 regularization, and validation-selected quantization and margin. Select settings before opening sealed gold. A failed release gate requires a new model and a newly sealed holdout before another release evaluation.
- Hash inputs and canonical outputs with SHA-256. Manifests record source partitions, labels, seed, solver settings, code fingerprint, lockfile hash, catalog and feature versions, counts, exclusions, tool versions, and output hashes. Normalize paths relative to declared input roots, with POSIX separators. External roots have stable logical names. Never hash machine-specific absolute paths. Exclude only start and finish timestamps from reproducibility comparison.

## Release gates

Evaluate each locale separately and record evidence in `docs/chooser.md` when implementation is authorized.

| Gate | Required result |
| --- | --- |
| G1, gold accuracy | At least 65% on sealed human pairs. Tied scores earn half credit. |
| G2, preference over rotation | At least 30 of 50 blind human comparisons prefer the learned pick. A tie earns no preference. Fewer than 50 differing contexts fails this gate. |
| G3, variety and truth | No consecutive group repeat when at least two keys are eligible. A singleton may repeat. Over 20 recorded games per level, every reachable four-variant group with at least three eligible variants represented shows at least three distinct picks. All substitutions and coaching claims remain valid. |
| G4, speed | Warm up 100 calls, then measure 10,000 recorded contexts on the maintainer Mac. Chooser p95 is at most 1 ms; spec 04's full coaching latency limit still applies. Record hardware and runtime. |
| G5, package size | The final canonical UTF-8 JSON file, including both locale entries and metadata, is at most 32,768 bytes. |

For G2, freeze a held-out population before training: legal recorded replay contexts from sealed source games, with real slots and V-generated histories. Hold every input fixed while comparing learned and rotation picks. Keep differing pairs only. Sort by the SHA-256 of the population seed and context identifier, and take 50 with at most one pair per source-game, group, and level combination. Record population hashes, exclusions, sample identifiers, and both rendered texts. Do not search training games for attractive differences.

If G1, G2, G3, or G4 fails, omit that locale and use V rotation. Apply G5 to the combined file after zero pruning. If it exceeds the limit, retain qualifying locales in descending G2 preference count, then G1 accuracy, then `en` before `zh-Hans`. Add a locale only if the resulting complete file fits. A locale that cannot fit alone uses rotation. Re-measure and record the final combined bytes and every exclusion.

Measure missing, stale, invalid, and omitted entries against V rotation and report their counts. A missing entry has zero coefficients; unusable locale metadata produces exactly V's output sequence.

## Acceptance and test plan

1. Two fresh runs in different absolute directories produce byte-identical weights and equal deterministic manifest fields from identical logical inputs.
2. Recorded production-app Playwright runs verify history, eligibility, fallback, English and Chinese text, review navigation independence, and no chooser inference requests.
3. For each released locale, find a reachable replay context where changing only level changes the pick. Exercise both levels in the real app. A locale without a discriminator does not qualify as level-aware and ships rotation.
4. Prove game-disjoint partitions, sealed-gold access discipline, judge-order filtering, all G1–G5 calculations, combined size selection, and invalid-artifact fallback through the maintainer runner and e2e acceptance specs. Add no Vitest cases.
5. Publish measurements and the release decision for review. Releasing weights requires owner approval; the training implementation does not authorize runtime activation, dependency or packaging changes.
