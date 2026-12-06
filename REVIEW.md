# Reviewing a Pawnpal change

Use this for every change, whether a person or an agent wrote it. Review against two things: the spec the change claims to implement, and the standards in [AGENTS.md](AGENTS.md) and the [code patterns](docs/agents/code-patterns.md). Start with the blockers. A change with a blocker goes back no matter how clean the rest is.

## Blockers

Any one of these sends the change back.

- A coach message, grade, arrow or square that doesn't come from engine lines or a chess.js check. Trace one new message end to end, from the detector through the template to the bubble.
- An LLM reply that can reach the kid without passing `validateRephrase`, or a new code path where the kid waits on the model before seeing the template text.
- An outbound request other than to the LLM endpoint the grown-up configured in the installed app, the hosted site's same-origin friend relay, or the relay's server-side HTTPS call to its Upstash store, or new data in the LLM request or beyond what spec 16 permits in the relay. Browsers never call Upstash. In the installed app, the kid's name, games and database reach only devices on the home network when Wi-Fi play is on (spec 11), never the internet. The friend relay's game record holds only the two animals, moves, hashed player secrets, ids and short-lived game metadata, deleted within an hour of the game's end or after 24 hours for an unused invite. The record holds no raw IP address. Spec 16 also permits the invite code index and rate-limit counters as separate keys; see its storage rules. The relay never receives a name, account, game history, analysis, grade or telemetry.
- A text field, free-form input, or paste target on a kid screen.
- A user-facing string outside `src/web/i18n/en.json`, including `aria-label`, `title` and `alt`.
- A computer-game async result that reaches the reducer without a `turnToken` or `gameToken` check. Friend clients must check the session token and snapshot version, and the round for analysis jobs (spec 16).
- A server route, including a friend route (spec 16), that reads a body without `jsonBody()` and a zod schema. Until spec 15 removes the parent routes and `ParentGate`, a protected parent route that skips `ParentGate` is also a blocker. Status and unlock are legacy bootstrap exceptions, as is first PIN setup when no PIN exists; do not extend them.
- A change under `design/assets/pieces/horsey/`, a hand-edited generated file, or a new dependency without updated `THIRD_PARTY_NOTICES`.
- A test, fixture threshold or validator rule loosened to make the change pass.
- A test that fabricates, alters or short-circuits a response with `page.route`. Use it only to delay a real request and pass it through unchanged.
- A new unit test, or a behavior change with no e2e spec.

## Spec

- Name the spec in `docs/specs/` the change belongs to. The [feature map](docs/agents/feature-map.md) lists them. If none fits, ask whether the change belongs in v1.
- Walk the acceptance criteria the change touches and confirm each one has a test or a recorded manual check.
- Check the spec's out-of-scope list and the overview's. Out-of-scope features need a decision, not a review.
- When the change alters behavior a spec describes, the spec changes in the same diff.

## Chess and coaching

- Detectors return no fact when the engine lines don't prove the claim. Look for a quiet fixture next to every new positive one.
- One fact per message. Every fact stays on the `MoveAnalysis` for the review screen.
- New templates have 2 or 3 variants, use piece names instead of coordinates, and follow [Pip's voice](docs/pip-voice.md). Nudges and hints never name the better move.
- Pip stays quiet on inaccuracies and good moves. Praise appears on only moves, at most once every 5 kid moves.
- Changes to grade thresholds, level tables or `chooseLimitedMove` come with updated fixtures or a new calibration report in `tools/calibrate/results/`.
- A change to the `CoachFact` shape bumps `COACH_FACT_SCHEMA_VERSION` and updates the prompt builder, validator and training cases together.

## Code

- The code matches its neighbors: named exports, `type` aliases, string unions instead of enums, no `any`, import extensions that match the folder.
- Chess logic in `src/web/coach/` and `src/shared/` is pure and has no React. Time, randomness, `fetch` and the engine arrive as parameters.
- Components don't call the engine or `fetch`. Computer play goes through hooks and clients in `src/web/game/` and `src/web/parent/`. Friend play goes through `useFriendGame`, `friendMachine.ts` and `client.ts` in `src/web/friends/`. Spec 15 removes parent mode; until then, do not extend `src/web/parent/`.
- CSS uses `var(--pp-*)` tokens and `pp-` class names. No raw hex values.
- Errors use the domain classes (`LibraryFault`, `EngineError`, `GradingError`, `LlmError`, `ApiError`, `FriendFault`). Server errors carry an HTTP status.
- Comments are rare in this codebase. A new one should explain a reason the code can't show.

## Kid and grown-up experience

- Kid buttons are at least 72px (60px secondary); on phones 56px (48px secondary). Text at least 18px. The board stays at or above 512px on a 768 by 1024 tablet and fills the width on portrait phones.
- Meaning doesn't depend on color alone. Arrows differ by dash, grades show an icon and a word.
- Moves work by tap-tap and by drag. The screen works with the sound off and, in computer games, with read-aloud on. Friend play has no spoken lines (spec 16).
- Icon buttons have an `aria-label` from `en.json`, and their icons are `aria-hidden`.
- Spec 15 removes the parent area and PIN. New work must not add a parent screen, PIN gate or text field on a kid screen. Spec 16's number-pad invite check is the only grown-up check on a kid screen.

## Tests and checks

- The change proves its behavior with an e2e spec that runs the production build against the real server. It adds no unit tests and no cases to the existing ones. See [Testing](AGENTS.md#testing) and the [test patterns](docs/agents/code-patterns.md#tests).
- The author reports `bun run typecheck`, `bun run lint`, `bun run test` and `bun run build && bun run e2e` results.
- Packaging, CLI or dependency changes also report `bun run check:native`, `bun run check:licenses` and `bun run check:pack`.
- Phone layout changes report `phone.spec.ts` and the WebKit `tablet` project.
- Tablet layout changes on macOS report the WebKit run: `PAWNPAL_E2E_WEBKIT=1 bun run e2e --project=tablet`.

## Writing the review

List findings in order of severity. Give each one a file and line, what goes wrong, and the input or state that triggers it. Mark it as a blocker, or as a suggestion the author can decline. Leave formatting to Prettier and ESLint. If you ran the checks yourself, say which ones and what happened.
