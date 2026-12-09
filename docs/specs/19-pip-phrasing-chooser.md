# 19: Pip's phrasing chooser

**Depends on:** 04, 17

**Status:** design only. The owner set the direction on 2026-12-08 in #69 and narrowed it in #70. Nothing is built until the owner says go.

## Goal

Give kids more varied built-in lines for engine-confirmed facts. Use Jev-style typed decisions in a small local chooser. A hosted, closed Jev service would not fit Pawnpal's offline and privacy principles (overview, principles 2 and 3). Consider retiring the optional LLM only after the chooser ships and is measured.

## Scope

Unit V adds English and Simplified Chinese variants and a typed, deterministic chooser. It serves installed play, hints, reviews, the hosted demo and friend review. It changes neither when Pip speaks nor the chess facts. The demo uses its normal site assets and needs no inference request.

## Out of scope

Weights, training, evaluation gates and LLM retirement are follow-up questions, not work in V. No level input, new dependency, new network call, detector or grading change, schema change, or new voice is included.

## Design

### Chooser

Today `messageKeys` returns keys in variant order and `renderMessage` formats the chosen key (`src/web/coach/templates.ts:64`, `src/web/coach/templates.ts:245`, `src/web/coach/templates.ts:172`). Keep `renderMessage` as the gameplay seam. Add a pure, React-free chooser in `src/web/coach/chooser/`:

```ts
type Nonempty<T> = readonly [T, ...T[]];
type Slot = "piece" | "attacker" | "betterPiece" | "target" | "mateIn";
function choose(input: {
  candidates: Nonempty<MessageKey>;
  filledSlots: ReadonlySet<Slot>;
  recent: readonly MessageKey[]; // at most two, oldest first, for this group
  ply: number;
}): MessageKey;
```

Candidates come from one `messageKeys` group. The chooser derives the group and each candidate's placeholders from the keys and catalog; callers do not supply either. `ply` is a nonnegative game ply. For each call:

1. Keep keys whose placeholders are a subset of `filledSlots`. If none qualifies, use all candidates as a legacy guard. Normal detector routes must have a qualifying line; the guard is not a substitute for one.
2. Starting with the newest recent key, mask a matching eligible key only while at least one key would remain. Then do the same for the older key. Ignore ineligible or absent recent keys.
3. Return the remaining key at `ply % remaining.length`, in candidate order.

Eligibility guards optional slots. The probe observed every expected fact slot filled in its replayed rows; this spec does not claim a live position where the filter changes the pick. The existing rotation case checks selection with partial slots; the fixture and wording checks cover substitution and guaranteed slots.

For candidates `.1, .2, .3, .4`, all eligible, recent `[.1, .3]`, and ply 5, mask `.3` then `.1`; `[.2, .4][5 % 2]` is `.4`. If `.2` needs `target`, the other three need only `piece`, filled slots are `{piece}`, recent is `[.3]`, and ply is 2, eligibility removes `.2`, the mask removes `.3`, and `[.1, .4][2 % 2]` is `.1`. If only one key is eligible, it may repeat; with at least two eligible keys the newest eligible pick cannot repeat consecutively.

Keep at most two chosen keys per group per game in `VariantHistory`, oldest first. Reset it on a new game. Pass the analysis ply for coaching and review and the current game ply for hints. Review selection must be deterministic regardless of navigation order: derive each moment's line from its ply with empty history. Today `useCoach` holds one random seed (`src/web/game/useCoach.ts:27`, `src/web/game/useCoach.ts:33`), and the renderer keeps one prior key per group (`src/web/coach/templates.ts:216`, `src/web/coach/templates.ts:224`). Remove `variantSeed`, `pickWithHistory`, the `useCoach` RNG and, after migrating its callers, `createVariantPicker`. Keep a shared fixed-key formatter for references, the benchmark and all-variant checks. Friend review uses `ReviewScreen` with voice off (`src/web/friends/FriendReviewScreen.tsx:53`, `src/web/friends/FriendReviewScreen.tsx:57`); keep that path and its private review behavior.

### Reference and fallback

The owner fixed the LLM reference. `CoachMessage` carries a separate English reference: render `.1` for **each** original message part with today's routing, including escape, original params and order. Show me joins late explanation and reveal (`src/web/coach/coachState.ts:154`, `src/web/coach/coachState.ts:162`, `src/web/coach/coachState.ts:173`); review joins explanation and, when applicable, reveal (`src/web/screens/ReviewScreen.tsx:60`, `src/web/screens/ReviewScreen.tsx:68`, `src/web/screens/ReviewScreen.tsx:70`). Preserve those compositions. Freeze the English `.1` lines of all groups that can serve as references byte-for-byte until spec 21. The reference uses today's keys, routing, params and composition, and each part is a line today's picker can produce. An all-`.1` Show me composite is a possible legacy payload: seed `0` with neither group picked before gives `.1 + .1`; seed `0.75` gives `.2 + .2` (`src/web/coach/coachState.ts:154`, `src/web/coach/coachState.ts:162`, `src/web/game/useCoach.ts:33`, `src/web/coach/templates.ts:216`, `src/web/coach/templates.ts:220`). Review already uses seed `0` with empty history (`src/web/screens/ReviewScreen.tsx:60`, `src/web/screens/ReviewScreen.tsx:70`, `src/web/coach/templates.ts:156`, `src/web/coach/templates.ts:160`).

`useRephrasedMessage` sends the reference as `templateText`, with the same field set. Today it sends `message.text` and spreads the response over the message (`src/web/game/useRephrasedMessage.ts:48`, `src/web/game/useRephrasedMessage.ts:67`); the server returns the reference text on fallback (`src/server/llm/rephrase.ts:33`), and the prompt uses it as a reference note when applicable (`src/shared/coach/promptBuilder.ts:40`, `src/shared/coach/promptBuilder.ts:56`). On `source: "template"`, keep the chooser text while retaining source and reason; on client timeout or network failure also show the chooser text. A successful LLM reply still shows its text. Stage 02 currently renders a single template with a seeded picker (`training/lib/prompts.ts:47`, `training/lib/prompts.ts:122`, `training/lib/prompts.ts:153`); V switches that render to the fixed `.1` formatter. The benchmark's `training/baseline-cases.ts:85` also renders `templateText` for model requests (`training/baseline.ts:88`, `training/baseline.ts:173`, `training/baseline.ts:299`). It defaults to `.1` with legacy routing today (`src/web/coach/templates.ts:143`, `src/web/coach/templates.ts:156`); V sends it through the same legacy-route fixed `.1` formatter so its request content stays as today. Spec 13 criterion 3 requires byte equality for identical supplied request inputs, as checked by `training/lib/prompts.test.ts:109` and `training/lib/prompts.test.ts:127`. This does not claim stage 02 reproduces gameplay's composite Show me or review reference. Chinese skips the model and speech (`src/web/game/useRephrasedMessage.ts:28`, `src/web/screens/GameScreen.tsx:172`, `src/web/screens/ReviewScreen.tsx:155`).

### Groups and wording

The disposable probe replayed 128 fixture records, original and mirrored, in both locales: 3,380 renderer calls. It is evidence, not an exhaustive proof of positions. V re-derives reachability in the existing wording and detector fixture checks. Counts below apply per locale. The seven kinds are allowed-fork, allowed-mate, hanging-piece, missed-capture, missed-fork, missed-mate and threat.

| Minimum | Groups |
| --- | --- |
| 4 | Each of the seven kinds: explain, nudge and reveal; `played-fork.praise`; `hint.tier1`, `hint.tier3`, `hint.tier2.generic`, and tier 2 for missed-capture, missed-fork and missed-mate. Allowed-fork reveal is reachable in principle even though the probe did not observe it. The three missed reveals become reachable with the fix below. |
| 3 | Late for each of the seven; `noFact.explain`, `noFact.nudge`, `noFact.late`, `noFact.praise`, `reveal.escape` and `reveal.generic`. |
| 2, unchanged | Played-fork explain, nudge, reveal and late; praise for each kind other than played-fork; tier 2 for allowed-fork, allowed-mate, hanging-piece, played-fork and threat. |

The distinction follows `selectFact` excluding played-fork (`src/web/coach/detectors/priority.ts:3`), fixed review replacing its praise text (`src/web/screens/ReviewScreen.tsx:60`, `src/web/screens/ReviewScreen.tsx:67`), and tier 2 building a before-only context (`src/web/coach/coachState.ts:309`, `src/web/coach/detectors/context.ts:48`). These counts do not assert that every catalog group appears in a game.

For valid kid-side detector facts, use the code-reading guarantees below, not the stronger slot intersections observed in the probe. `factParams` constructs the slots (`src/web/coach/templates.ts:76`, `src/web/coach/templates.ts:90`). Each group needs at least one variant using only guaranteed slots; generic groups need one with none. Hint tier 1 has an explicit `piece` parameter (`src/web/coach/coachState.ts:319`, `src/web/coach/coachState.ts:325`). A matching escape has `piece` and `betterPiece` from the kid subject or target and kid mover (`src/web/coach/templates.ts:76`, `src/web/coach/templates.ts:189`).

| Fact | Always-filled slots and evidence |
| --- | --- |
| allowed-fork | `piece`, `attacker`, `target` (`src/web/coach/detectors/allowedFork.ts:23`, `src/web/coach/boardQueries.ts:34`) |
| allowed-mate | `piece`, `betterPiece`, `attacker`, `mateIn` (`src/web/coach/detectors/allowedMate.ts:24`, `src/web/coach/detectors/allowedMate.ts:30`, `src/web/coach/detectors/allowedMate.ts:47`) |
| hanging-piece | `piece`, `betterPiece`, `attacker` (`src/web/coach/detectors/hangingPiece.ts:17`, `src/web/coach/detectors/hangingPiece.ts:29`, `src/web/coach/detectors/hangingPiece.ts:35`) |
| missed-capture | `piece`, `betterPiece`, `target` (`src/web/coach/detectors/missedCapture.ts:18`, `src/web/coach/detectors/missedCapture.ts:30`) |
| missed-fork | `piece`, `betterPiece`, `target` (`src/web/coach/detectors/missedFork.ts:27`, `src/web/coach/detectors/missedFork.ts:36`, `src/web/coach/boardQueries.ts:34`) |
| missed-mate | `piece`, `betterPiece`, `mateIn` (`src/web/coach/detectors/missedMate.ts:10`, `src/web/coach/detectors/missedMate.ts:25`) |
| played-fork | `piece`, `betterPiece`, `target` (`src/web/coach/detectors/playedFork.ts:20`, `src/web/coach/detectors/playedFork.ts:27`, `src/web/coach/boardQueries.ts:34`) |
| threat | `piece`, `attacker`, `target` (`src/web/coach/detectors/threat.ts:27`, `src/web/coach/detectors/threat.ts:32`) |
| noFact | none (`src/web/coach/templates.ts:75`) |

For every kind, a filled `betterPiece` is not by itself proof that the piece makes the better move: `factParams` falls back to a kid subject or attacker (`src/web/coach/templates.ts:79`). A valid best line can supply `betterMover`, but the helper may return none (`src/web/coach/detectors/utils.ts:15`). Allowed-mate and hanging-piece always have a kid subject, so their fallback fills the slot. Allowed-fork and threat have kid targets but do not set a subject, and their attacker is the opponent; their `betterPiece` is not guaranteed (`src/web/coach/detectors/allowedFork.ts:23`, `src/web/coach/detectors/threat.ts:32`). A variant saying that the piece makes the better move belongs only in a group whose route confirms that role; slot presence alone cannot prove it. For the kid-facing reveal, use escape when the existing `betterMoverIsThreatenedPiece` match is true and the kind is hanging-piece, allowed-fork or threat (`src/web/coach/templates.ts:143`, `src/web/coach/templates.ts:184`). Today that match also routes missed-capture, missed-fork and missed-mate to escape because each sets subject to better mover (`src/web/coach/detectors/missedCapture.ts:33`, `src/web/coach/detectors/missedFork.ts:39`, `src/web/coach/detectors/missedMate.ts:35`). Route those three to `coach.<kind>.reveal.` instead. Keep today's match and routing for the `.1` reference. The existing escape wording assertions remain for the three escape kinds.

Each new or revised line preserves its group's core claim: explanation states the confirmed consequence or missed opportunity; nudge hints at it without giving the answer; reveal points to the confirmed better move or opportunity; late describes the confirmed consequence; praise describes the confirmed achievement; hints progress from piece to opportunity to move; generic lines make no unsupported chess claim. An escape line concerns the matched endangered mover. A variant may omit a detail slot but must not invent a claim. Apply spec 04's wording rules, spec 17's Chinese writing rules and `docs/pip-voice.md`. Keep the same keys and placeholders in both locales. Each new line has a distinct opening from every other line in its group: first three English words and first four Chinese code points. Existing non-reference lines may be revised with owner review, including to meet this rule.

### Unit V ownership

V changes `src/web/coach/chooser/` (new), `src/web/coach/templates.ts`, `src/web/coach/coachState.ts`, `src/web/game/useCoach.ts`, `src/web/game/useRephrasedMessage.ts`, `src/web/screens/ReviewScreen.tsx`, `src/web/i18n/en.json`, `src/web/i18n/zh-Hans.json`, `training/lib/prompts.ts`, and `training/baseline-cases.ts` for its legacy-route fixed `.1` reference. Friend review continues through the review path with no speech. Update affected Playwright specs under `tests/e2e/coach-*.spec.ts`, `tests/e2e/llm.spec.ts`, `tests/e2e/site/demo-coach.spec.ts` and `tests/e2e/friends/review.spec.ts`, plus recorded `tests/fixtures/coach/` positions as needed.

Update existing assertions without new Vitest cases or new `*.test.ts` files: `tests/unit/coach-wording.test.ts` counts, openings, guaranteed-slot coverage and true-escape wording; `src/web/coach/templates.test.ts` key enumeration, formatting and rotation; `src/web/coach/detectors/detectors.fixtures.test.ts` all-variant substitution, roles, non-check hints and escape routing; `src/web/game/useCoach.test.tsx` deterministic successive grades in place of RNG assertions; `src/web/coach/coachState.test.ts` dependencies and affected wording; and `tests/unit/coach/e2e-positions.test.ts` dependencies and fixed-key formatting, preserving role, wording and annotation checks (`tests/unit/coach/e2e-positions.test.ts:130`, `tests/unit/coach/e2e-positions.test.ts:152`). Preserve all-variant coverage and existing checks without loosening them.

The seed and picker inventory is `src/web/coach/templates.ts:24`, `src/web/coach/templates.ts:110`, `src/web/coach/templates.ts:137`, `src/web/coach/templates.ts:139`, `src/web/coach/templates.ts:157`, `src/web/coach/templates.ts:160`, `src/web/coach/templates.ts:211`, `src/web/coach/templates.ts:214`, `src/web/coach/templates.ts:217`; `src/web/coach/coachState.ts:65`, `src/web/coach/coachState.ts:198`, `src/web/coach/coachState.ts:264`, `src/web/coach/coachState.ts:329`; `src/web/game/useCoach.ts:33`, `src/web/game/useCoach.ts:37`, `src/web/game/useCoach.ts:41`; `src/web/coach/templates.test.ts:4`, `src/web/coach/templates.test.ts:62`, `src/web/coach/templates.test.ts:72`; `src/web/coach/coachState.test.ts:13`; `tests/unit/coach/e2e-positions.test.ts:136`; `training/lib/prompts.ts:2`, `training/lib/prompts.ts:4`, `training/lib/prompts.ts:38`, `training/lib/prompts.ts:47`, `training/lib/prompts.ts:48`, `training/lib/prompts.ts:119`, `training/lib/prompts.ts:151`; `training/lib/prompts.test.ts:86`, `training/lib/prompts.test.ts:139`, `training/lib/prompts.test.ts:154`; `training/stages/02-prompts.ts:21`, `training/stages/02-prompts.ts:23`, `training/stages/02-prompts.ts:28`; `docs/agents/code-patterns.md:35`. V migrates the gameplay and test uses above. Keep the stage 02 seed option and manifest parameter accepted for compatibility, but it no longer affects template selection; update the training library and its existing tests to reflect that while preserving request checks. The stage and its CLI flags need no change.

When V lands, update spec 04 counts and criterion 5 for the singleton exception, `DESIGN.md` coach pipeline, `REVIEW.md:32`, `docs/agents/code-patterns.md`, `docs/agents/workflow.md`, and `docs/agents/feature-map.md`. Update spec 08 to describe the fixed reference and fallback, and spec 13 to name the shared reference formatter. These describe V only when built.

## Acceptance criteria

1. In two fresh real-app runs of the same recorded sequence, the visible lines match exactly. For four eligible keys, make the only picks in one group occur on kid plies 1 and 5. They show `.2, .4`: after `.2` is masked, `[.1, .3, .4][5 % 3]` is `.4`. Dropping history would show `.2, .2`. A sole eligible key may repeat.
2. In real-app recorded positions, a matching reveal for each of hanging-piece, allowed-fork and threat uses escape wording; each of the three missed-opportunity reveals uses its own confirmed group. The existing detector fixture all-variant substitution check verifies no unfilled placeholder renders and that every group has a variant using only guaranteed slots; the existing wording check verifies guaranteed-slot coverage. Update the existing rotation case (`src/web/coach/templates.test.ts:72`) to call `renderMessage` with the second worked example's partial-slot input and assert `.1`; ignoring `filledSlots` would select `.4`. Add no case.
3. A review with four eligible keys and moments in one group at plies 1 and 3 shows `.2, .4` using empty history for each. Carrying `.2` into the second render instead gives `[.1, .3, .4][3 % 3] = .1`. Visiting them in reverse order gives the same lines. Friend review follows this path without speech and keeps its private review.
4. In the hosted demo, repeat the criterion 1 sequence in three fresh sessions and observe `.2, .4` each time. Applying today's seeded selection rule to V's four-variant catalog, independent uniform seeds match the first choice in all three sessions with probability at most `(1/4)^3 = 1/64`; matching the full sequence is no more likely. There is no inference request.
5. In English, record the real rephrase request and show a case where chooser text differs from `.1`: `templateText` equals the `.1` reference, including both parts on Show me and review, while a server `source: "template"` response and a client timeout show chooser text. A successful model response still displays its reply. The request fields remain the same.
6. In both locales, real play shows distinct eligible variants with correct substituted roles; Chinese sends no rephrase request and speaks nothing. At 1280x800 and 768x1024, visible text fits its boxes and the screen does not scroll sideways.

## Test plan

Write the failing Playwright observations first. Build the production app and run it through the real CLI server with `PAWNPAL_DEV=1`; use `openDevFen` / `?fen=` and the replay analyst with recorded engine lines in `tests/fixtures/coach/`. Choose forced replies or avoid depending on the reply. For live play and the demo, use the four-key, same-group plies 1 and 5 sequence in criteria 1 and 4 so dropping history changes the second line. For review, use plies 1 and 3 as in criterion 3 so carrying history changes the second line. Use the site and friend servers for their respective projects. Do not stub Pawnpal API responses with `page.route`; only delay and pass a real request through unchanged. For criterion 5 use the existing mock (`tests/e2e/llm.spec.ts:30`, `tests/e2e/llm.spec.ts:54`) to record request bodies and inspect the visible bubble, including a rejected model reply and timeout. Capture the browser request body as well as the mock's outbound reference note. Calculate expected keys independently from the catalog, slots, history and ply. Exercise both languages and measure boxes at both viewport sizes.

Run `bun run typecheck`, `bun run lint`, `bun run test`, and `bun run build && bun run e2e`. Review the diff against `REVIEW.md`.

## Follow-ups

**Spec 20: learned weights — open questions**

- How will levels 1–2 get training examples when the current position filter begins at 600 (`training/lib/positions.ts:62`)? How are levels and chooser histories labelled and split by source game?
- What separate judge-calibration and sealed gold sets, reproducible manifest fields and path normalization will prevent tuning on the release holdout?
- What held-out reachable replay population, legal slots and independent histories define G2, and how are differing pairs sampled? How will level tests find a reachable discriminator with the other inputs held fixed?
- What file-level size rule chooses the result when two locales fit separately but not together? How are stale or invalid entries handled and measured against rotation?

**Spec 21: LLM retirement — open questions**

- Should the fine-tune continue, and how does that decision relate to learned weights and retirement?
- Should stage 02 reproduce the composite Show me and review references, and how should an independent check derive those inputs?
- What measurements and owner decision justify retirement after V ships? Where would the stage 03 maintainer client and request type live if runtime LLM code goes away (`training/stages/03-teacher.ts:3`)?
- What replaces the endpoint-dependent checks (`tests/e2e/locale.spec.ts:584`, `tests/e2e/locale.spec.ts:604`, `tests/e2e/migration.spec.ts:187`) while preserving Chinese safety and migration coverage?
- How should existing unsupported wording be reviewed: threat, allowed-fork and allowed-mate reveals; generic reveal; escape lines for non-missed kinds; missed-capture's safe capture; allowed-mate and noFact nudges? The probe notes that a best move alone does not establish safety or protection (`src/web/i18n/en.json:91`, `src/web/i18n/en.json:94`, `src/web/i18n/en.json:118`, `src/web/i18n/en.json:123`, `src/web/i18n/en.json:142`, `src/web/i18n/en.json:155`, `src/web/i18n/en.json:178`, `src/web/i18n/en.json:180`, `src/web/i18n/en.json:193`). Non-reference lines may be revised in V with owner review; frozen `.1` reference lines remain unchanged.

## Open questions

- Which new and revised lines will the owner approve in both languages before V ships?
