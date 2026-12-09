# 08: LLM rephrasing

**Depends on:** 04

**Status:** When spec 19 unit V lands, the request's `templateText` will use the fixed English `.1` reference of each message part, with today's keys, routing, parameters and composition. Each part is a line today's picker can produce. An all-`.1` Show me composite is a possible legacy payload: seed `0` with neither group picked before gives `.1 + .1`; seed `0.75` gives `.2 + .2` (`src/web/coach/coachState.ts:154`, `src/web/coach/coachState.ts:162`, `src/web/game/useCoach.ts:33`, `src/web/coach/templates.ts:216`, `src/web/coach/templates.ts:220`). Review already uses seed `0` with empty history (`src/web/screens/ReviewScreen.tsx:60`, `src/web/screens/ReviewScreen.tsx:70`, `src/web/coach/templates.ts:156`, `src/web/coach/templates.ts:160`). Retiring this path is a planned follow-up (spec 21); nothing changes now.

## Goal

When a parent connects an LLM, Pip's messages sound warmer and more varied, but Pip never says anything the engine didn't confirm. Without an LLM, nothing changes.

## Scope

**Client (`src/server/llm/`)**
- Talks to any OpenAI-compatible server: `POST {baseUrl}/chat/completions` (not streamed), with an optional `Authorization: Bearer <apiKey>` header.
- Lists models with `GET {baseUrl}/models`. Ollama, LM Studio, the llama.cpp server and most cloud providers support this.
- Settings, stored in the `settings` table under the key `llm` and written only by `pawnpal coach` (spec 15); no route writes them:
  - `enabled`
  - `baseUrl` (default `http://127.0.0.1:11434/v1`)
  - `model`
  - `apiKey` (optional; stored in the local database, which is only readable by the user)
  - `timeoutMs` (default 3000)

**Endpoint: `POST /api/coach/rephrase`**
- Request: `{ fact: CoachFact, mode: 'nudge'|'explain'|'reveal'|'praise'|'hint', templateText, kidAge?, language: 'en' }`
- Response: `{ text, source: 'llm' | 'template', reason? }`

**Prompt**
- **System:** "You are Pip, a friendly chess coach talking to a child aged {age or 'about 8'}. Rewrite the coach note for the child in at most two short sentences. Use only the facts given. Never mention a move, square or piece that isn't in the facts. No numbers, no evaluations, no notation unless it's listed in the facts. {mode rule}"
- **Mode rule for nudge:** "Do not reveal the better move."
- **User:** the fact as JSON, using piece names, plus the template text as a reference.
- Temperature 0.6, `max_tokens` 120.

**Validator (`src/shared/coach/validateRephrase.ts`)**, run on the server before anything is returned:
- Strip `<think>…</think>` blocks (some Qwen-style models emit them) and trim the text.
- At most 220 characters and 2 sentences.
- Every square token (`[a-h][1-8]`) must be in `fact.squares`.
- Every token that looks like SAN must be in `fact.moves`. In nudge mode, `fact.betterMoveSan` must not appear at all.
- No digits, except inside allowed squares and moves.
- Piece words (king, queen, rook, bishop, knight, pawn and their plurals) must be pieces that appear in `fact.pieces`.
- No URLs, no emoji, nothing from a small list of unsafe words.
- Reject meta openings such as "Sure", "Here is" or "As an AI".
- On failure, return the template text with `source: 'template'` and a `reason` code. The reason goes to the server log and the dev debug panel.

**Privacy.** The model writes "you". Profiles have no name or age (spec 15), so the app request carries only the fact, the mode, the template text, the kid's color and the language. The app omits `kidAge`, so its prompt reads "about 8". The route still accepts it; the unchanged CLI test example sends `kidAge: 8`, so its prompt reads "8".

**Coach bubble behavior**
- In English, shows "Pip is thinking…" for up to `timeoutMs`, then the final text. Speech (spec 10) starts only once the final text is set. In Simplified Chinese the template shows without a model call or speech (spec 17).
- **Circuit breaker:** after 3 failures in a row (timeout, HTTP error, network error or an unreadable response, `bad-response`), the LLM is paused. A reply the validator rejects gives the built-in wording but does not count toward the three, and resets a streak below 3. The server logs one line, "The coach brain was too slow, so Pip is using built-in messages.", once per server process when the count reaches 3. A request that enters after the trip gets the built-in wording and makes no model call; a call admitted before the trip finishes as specified in spec 15. Only a server restart ends the pause; saving settings (`pawnpal coach --model`), `pawnpal coach --off`, `pawnpal reset --yes`, a status refresh and a valid `POST /api/coach/rephrase` do not. Status reports enabled and paused plus the timeout, never the count. The web app fetches status on page load and when returning to the picker and sends a rephrase request only while its cached status says enabled and not paused (spec 15, B1).
- In English the review (spec 07) rewords each moment only when that moment is opened. In Simplified Chinese it shows the template (spec 17).

## Out of scope

Streaming, free-form kid questions, rewording in languages other than English (in Simplified Chinese Pip uses the built-in lines and the model is not called, spec 17), downloading models inside the app.

## Acceptance criteria

1. With the LLM disabled, gameplay makes no outbound HTTP request (test with a network spy). The `pawnpal coach` command’s explicit probe and test calls are not gameplay.
2. In English, with a mock OpenAI-compatible server returning valid text, the bubble shows it and `source` is `llm`.
3. A mock reply with a square that isn't in the facts falls back to the template with `reason: 'unknown-square'`.
4. A mock reply that mentions a queen when the fact is about a knight is rejected.
5. A nudge-mode reply that contains the better move is rejected.
6. With default `timeoutMs` 3000, a validator-valid mock reply delayed 5 s gets `source: "template"` and `reason: "timeout"` from the real POST in at least 2.9 s and under 3.7 s, so a 4 s deadline fails the check. Three counted failures in a row open the circuit breaker; a validator-rejected reply resets a streak below 3. After a counted failure, a rejected reply and two more counted failures, status still reports `paused: false`, and after the third counted failure since the rejection `paused: true`; after `pawnpal reset --yes` it reports `enabled: false, paused: true`. A further eligible request gets the template with no request to the mock. `pawnpal coach --model <other-name>`, `pawnpal coach --off`, `pawnpal reset --yes`, a status read and a valid `POST /api/coach/rephrase` leave it paused. After a server restart `paused` is false and the next eligible request can return `source: "llm"` (step order in spec 15's test plan).
7. The app and the fixed `pawnpal coach` test example send no profile id or animal. The test uses model names that are not animals and checks every recorded request body for the selected player's id and, as a whole word, its animal; neither may appear (test).
8. `<think>` blocks are stripped before validation.
9. **Manual measurement (not a CI gate):** run 100 fixture facts against real Ollama with each recommended model, and record the validator pass rate and median latency in `docs/llm-models.md`. Target: a pass rate of at least 80% for the small-tier model.

## Test plan

- **Unit:** a table of at least 40 good and bad outputs for the validator; prompt building for each mode.
- **Server:** endpoint tests against a mock LLM server (success, invalid output, timeout, error, circuit breaker).
- **End-to-end:** `pawnpal coach --url <mock> --model <name>` connects a mock LLM server, a blunder shows the LLM text, and an invalid mock reply shows the template.

## Open questions

- Whether to send Qwen's `/no_think` hint or depend on the timeout. Measure both during criterion 9.
