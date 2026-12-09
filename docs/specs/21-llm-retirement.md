# 21: Retiring optional LLM rephrasing

**Depends on:** 19, 20, 08, 13, 15, 17. **Status:** Proposed design. Implementation and retirement are not authorized. The current optional LLM remains available.

## Goal and decision

Retire runtime rephrasing only after approved templates and the measured chooser provide adequate coaching variety. Learned weights are optional: failure of spec 20's gates leaves rotation available, but supplies no evidence for retirement by itself.

Pause new spec 13 fine-tuning and model publication while evaluating the chooser. Retain existing training tools, manifests, and measurements. Do not delete artifacts or claim an unfinished fine-tune shipped. A future fine-tuning pilot needs a separate owner decision.

## Evidence required before retirement

- Audit complete messages in both locales across nudge, hints, Show me, praise, and review. Include promotion, escape, stalemate, capture, threat, allowed fork, and allowed mate. Trace claims to legal chess.js replay and recorded engine lines. A better move alone does not prove safety or that a threat disappears.
- Review all legacy wording, including frozen `.1` lines: defensive reveals, generic reveals, escape wording outside missed opportunities, safe-capture wording, and allowed-mate and no-fact nudges. Obtain exact bilingual wording approval before changes. Do not unfreeze the reference during this preparation work.
- Compare the candidate with V rotation on spec 20's sealed reachable contexts. If weights are proposed, they must pass every applicable spec 20 gate. Record rotation as the candidate when weights are absent.
- In English, compare full candidate messages with the existing optional LLM on 50 blind pairs from held-out games. Pin the local model revision, prompt, request inputs, timeout, and hardware. Record rejection and fallback rates; include fallback messages in the comparison. Require at least 30 candidate preferences, counting ties as no preference, and no confirmed unsupported claim in the candidate. Do not send family games to a teacher.
- Chinese already bypasses the LLM. Verify full Chinese templates, no speech, and no inference requests. Measure variety against V rather than inventing a Chinese LLM baseline.
- Require chooser p95 at most 1 ms, unchanged coaching latency limits, no repeat when multiple variants are eligible, and readable text at 1280×800, 768×1024, 390×844, and 667×375. Record both locales.
- Present the full evidence and compatibility changes to the owner. Retirement requires an explicit decision after these gates. A failed gate retains the current LLM path.

## Proposed compatibility changes after approval

Keep historical games and existing settings readable without a database migration. Stored LLM configuration becomes inert. Do not expose stored keys or contact the endpoint. Preserve other terminal settings and Wi-Fi commands.

For the first release that retires rephrasing, continue recognizing `pawnpal coach` and its existing flags. A no-argument invocation explains retirement and succeeds. `--off` disables the stored setting locally and succeeds. Invocations that request a probe or configuration with URL or model flags explain that rephrasing is retired, make no request, and exit nonzero. Unknown flags retain the existing error behavior. Document this transition before removing commands in a later separately approved release.

The old `POST /api/coach/rephrase` endpoint remains for this transition release, validates its body with the existing schema, and returns HTTP 410 with the existing API error shape. It performs no model call. The current web app stops calling it and renders chooser output immediately. Retain a status response reporting disabled behavior for older clients. No CLI flag, request shape, or database change is implemented by this spec draft.

Move the teacher client and its transport request types to `training/lib/` before deleting runtime LLM modules. Stage 03 may import those maintainer-only modules; shipped code must not import training. Preserve timeout and response-validation behavior used by training. Runtime removal must leave training imports and existing reproducibility checks passing.

## Composite references and training

During the transition, stage 02 gains explicit recorded message contexts for single messages, Show me, and review. Record the production reducer actions, analysis ply, kid color, facts, played move, and message parts. A Show me reference joins the late explanation and applicable legacy reveal. A review reference joins the explanation and applicable legacy reveal. Keep the current single-message input mode supported for existing manifests.

The equality oracle derives expected parts from recorded reducer transitions and the frozen catalog snapshot, then records the actual browser request through a real server and local mock endpoint. Do not derive both expected and actual requests by calling the same formatter. Require byte equality before retirement. After retirement, keep the frozen snapshot and fixtures as training compatibility evidence, with explicit versioned reference metadata. New approved runtime wording need not rewrite historical training inputs.

## Replacement coverage and rollout

1. Replace Chinese tests that depend on enabling a mock model with request observation during real play, hints, Show me, review, and locale switching. Require zero rephrase calls and zero speech while Chinese is active.
2. Keep migration tests for old homes, games, settings, and local-storage cleanup. Seed legacy LLM settings, reopen the installed app, verify games still load and export, and prove no request reaches the configured endpoint. Retain unrelated migration assertions.
3. Replace model-response gameplay tests with immediate template rendering, complete-message truthfulness, determinism, and offline behavior. Retain transition endpoint validation and 410 checks, retired CLI behavior, and maintainer client checks.
4. Update specs 08, 13, 15, 19, the feature map, README, and agent guidance in the same retirement change. Clearly distinguish historical behavior from the replacement. Remove dead runtime imports only after compatibility and training coverage pass.
5. Run the full repository checks, package smoke checks, Chromium and WebKit projects, and three-OS CI before shipping. If any gate fails, keep the existing runtime path and record the failed gate. Do not change weights or wording after approval without re-running affected evidence.

Acceptance is a reviewed retirement proposal with recorded evidence and a separate owner authorization. Neither this draft nor spec 20 changes Pawnpal 0.1.0's runtime behavior.
