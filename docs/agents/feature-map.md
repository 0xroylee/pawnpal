# User feature map

Each feature a kid or parent can see, with the spec that defines it and the code and tests behind it. Start here to find where a change belongs. Paths are relative to the repository root. Tests named `*.test.ts` sit next to the code they cover, so the lists below name only the suites that live elsewhere.

| Feature                                                           | Who    | Spec                                                   |
| ----------------------------------------------------------------- | ------ | ------------------------------------------------------ |
| [Start the app and play a game](#start-the-app-and-play-a-game)   | Both   | [01](../specs/01-play-a-game.md)                       |
| [Pick an opponent level](#pick-an-opponent-level)                 | Kid    | [02](../specs/02-difficulty-levels.md)                 |
| [Move grading](#move-grading)                                     | Kid    | [03](../specs/03-move-grading.md)                      |
| [Pip explains mistakes and gives hints](#pip-explains-mistakes-and-gives-hints) | Kid | [04](../specs/04-coach-facts-templates-hints.md) |
| [Try again and Show me](#try-again-and-show-me)                   | Kid    | [05](../specs/05-try-again.md)                         |
| [Profiles and saved games](#profiles-and-saved-games)             | Both   | [06](../specs/06-profiles-and-saved-data.md)           |
| [Post-game review](#post-game-review)                             | Kid    | [07](../specs/07-post-game-review.md)                  |
| [Coach rephrasing with a local model](#coach-rephrasing-with-a-local-model) | Both | [08](../specs/08-llm-rephrasing.md)          |
| [First run and grown-up commands](#first-run-and-grown-up-commands) | Both | [15](../specs/15-remove-parent-mode.md)            |
| [Pip, stars, badges and read-aloud](#pip-stars-badges-and-read-aloud) | Kid | [10](../specs/10-pip-rewards-voice.md)               |
| [Play on a tablet or phone](#play-on-a-tablet-or-phone)                             | Both   | [11](../specs/11-tablet-mode.md)                       |
| [Install from npm](#install-from-npm)                             | Parent | [12](../specs/12-release.md)                           |
| [Try Pawnpal on the website](#try-pawnpal-on-the-website)         | Both   | [14](../specs/14-hosted-site.md)                       |
| [Play a friend online](#play-a-friend-online)                     | Kid   | [16](../specs/16-play-a-friend-online.md)               |
| [Play in Simplified Chinese](#play-in-simplified-chinese) | Both | [17](../specs/17-simplified-chinese.md) |
| [Pip voice model training](#pip-voice-model-training)             | Maintainers | [13](../specs/13-train-coach-model.md)            |

## Start the app and play a game

The parent runs `npx pawnpal` and the browser opens. The kid picks or adds an animal player, or plays as a guest, then picks a color and plays a full legal game with move sounds, a move list, promotion, resign and a celebration screen.

- CLI: `bin/pawnpal.js` (Node version check), `src/server/cli.ts` (flags `--port`, `--no-open`, `--lan`, startup data folder, coach status and Wi-Fi QR codes), `src/server/commands.ts` (`coachStatusLine`), `src/server/main.ts`
- Server: `src/server/app.ts` (static files, COOP and COEP headers, `/api/health`)
- Game: `src/web/game/reducer.ts`, `src/web/game/rules.ts`, `src/web/game/useOpponent.ts`
- Board: `src/web/board/` (`Board`, `PromotionPicker`, `selection.ts`, `pieces.tsx`)
- Engine: `src/web/engine/` (`EngineClient`, `uci.ts`, `chooseBuild.ts`, `engines.ts`, transports)
- Screens: `src/web/App.tsx` (player selection and guest settings), `src/web/screens/ProfileScreens.tsx` (`ProfilePicker`, `AnimalPicker`), `SetupScreen.tsx`, `GameScreen.tsx`, `MoveList.tsx`, `ResultScreen.tsx`, `resultMessage.ts`
- Sound: `src/web/sound/sounds.ts`
- Dev hook: `src/web/dev/startParams.ts` (`?fen=` and `?color=` with `PAWNPAL_DEV=1`)
- Tests: `tests/e2e/first-run.spec.ts`, `picker.spec.ts`, `play.spec.ts`, `black.spec.ts`, `checkmate.spec.ts`, `illegal-move.spec.ts`, `promotion.spec.ts`, `resign.spec.ts`, `health.spec.ts`, `coi-fallback.spec.ts`, `layout.spec.ts`, `cli.spec.ts`, `tests/integration/engine-node.test.ts`, `tests/fixtures/site/`

## Pick an opponent level

Eight named levels, Sleepy Snail to Dragon. The app suggests a change after a streak and never changes the level on its own.

- Levels: `src/web/engine/levels.ts` (`configureOpponent`, `chooseLimitedMove`), `src/shared/game/difficulty.ts`
- Names and descriptions: `setup.level.*` keys in `src/web/i18n/en.json` and `zh-Hans.json` (spec 17)
- Picker and suggestion: `src/web/screens/SetupScreen.tsx`, `src/web/screens/ProfileScreens.tsx`, `/api/profiles/:id/suggestion` in `src/server/db/routes.ts`
- Calibration: `tools/calibrate/` and its reports in `tools/calibrate/results/`, `.github/workflows/calibrate.yml`
- Tests: `tests/e2e/setup.spec.ts`, `level-progress.spec.ts`, `resign.spec.ts`

## Move grading

In computer games every kid move gets a grade within about a second: best, good, inaccuracy, mistake or blunder. The kid sees great, good, oops and big oops. In friend games each phone grades its own kid's moves privately and shows no grade during play (spec 16).

- Grading: `src/web/coach/grade.ts`, `gradeConfig.ts`, `winChance.ts`, `analysisPipeline.ts`
- Hook: `src/web/game/useGrading.ts`
- Debug panel: `src/web/dev/DebugPanel.tsx`, `src/web/dev/replayAnalyst.ts`
- Tests: `tests/fixtures/coach/grading.json`, `src/web/coach/grading.fixtures.test.ts`, `tests/e2e/grading-debug.spec.ts`

## Pip explains mistakes and gives hints

In computer games, after a mistake or blunder Pip says what went wrong in one or two sentences and marks the board. The Hint button has three tiers. Friend games show no coaching or hints during play (spec 16).

- Facts: `src/web/coach/detectors/` (one file per fact kind, registry in `index.ts`, ordering in `priority.ts`)
- Board math: `src/web/coach/see.ts`, `material.ts`, `boardQueries.ts`
- Wording: `src/web/coach/templates.ts` (`renderMessage`, `formatMessage`), `src/web/coach/chooser/` (`choose`), coach keys in `en.json` and `zh-Hans.json` (specs 17 and 19), [Pip's voice](../pip-voice.md)
- Board marks: `src/web/coach/annotations.ts`, `src/web/board/BoardOverlay.tsx`, `overlayGeometry.ts`
- Bubble: `src/web/screens/CoachBubble.tsx`, `src/web/coach/coachState.ts`, `src/web/game/useCoach.ts`
- Types: `src/shared/coach/types.ts` (`CoachFact`, `COACH_FACT_SCHEMA_VERSION`)
- Tests: `tests/fixtures/coach/detectors.json`, `tests/fixtures/coach/chooser-*.json`, `src/web/coach/detectors/detectors.fixtures.test.ts`, `tests/integration/coach-fixtures.test.ts`, `tests/unit/coach-wording.test.ts`, `tests/unit/coach/`, `tests/e2e/coach-detectors.spec.ts`, `coach-chooser.spec.ts`, `coach-reveal-chooser.spec.ts`, `coach-hints.spec.ts`, `coach-praise.spec.ts`, `coach-zh.spec.ts`, `game-feedback.spec.ts`, `site/demo-coach.spec.ts`

## Try again and Show me

In computer games, after a mistake the kid can take the move back and look again, keep the move, or ask Pip to show the better one. The answer appears after a second miss or on Show me. Friend play has no Try again (spec 16).

- State: `TRY_AGAIN`, `SHOW_ME`, `KEEP_MOVE` and `REVEAL_OK` in `src/web/game/reducer.ts`, nudge and reveal modes in `src/web/coach/coachState.ts`
- Buttons: retry actions in `src/web/screens/CoachBubble.tsx`
- Tests: `tests/e2e/try-again.spec.ts`

## Profiles and saved games

Each kid has an animal profile with their level, settings, stats and games, without a name or age. The picker offers free animals and labels duplicate migrated animals separately. Games save as they're played; History offers a PGN download whose player header uses the capitalized animal. Creating a player and exporting games require no PIN or cookie; a taken animal returns 409.

- Storage: `src/server/db/library.ts` (`createProfile`, `updatePreferences`, `household`, `playersWith`, `exportGames`), `migrate.ts`, `migrations/002-animal-players.sql`, `schemas.ts`, `routes.ts` (`POST /api/profiles`, `PATCH /api/profiles/:id/preferences`, `GET /api/profiles/:id/export`), `fault.ts`
- Shared records: `src/shared/game/library.ts`, `record.ts`, `types.ts`
- Client: `src/web/game/libraryClient.ts` over `src/web/backend/http.ts`, `src/web/game/autosave.ts`
- Screens: `src/web/screens/ProfileScreens.tsx` (`ProfilePicker`, `AnimalPicker`, `ProfileHistory` download link), `src/web/screens/playerLabels.ts` (`playerLabels`), `src/web/App.tsx` (first player's guest settings)
- Tests: `src/server/library.test.ts`, `tests/e2e/first-run.spec.ts`, `migration.spec.ts`, `saved-game.spec.ts`, `save-error.spec.ts`, `picker.spec.ts`; `ensureProfile`, `freshProfile` and `pickProfile` in `tests/e2e/helpers.ts`

## Post-game review

After a game Pip walks through up to five key moments. Past games open the same way.

- Moments: `src/shared/game/moments.ts` (`reviewMoments`, `isGreatMove`, `fixedMistake`)
- Screen: `src/web/screens/ReviewScreen.tsx`
- Tests: `tests/e2e/saved-game.spec.ts` and `tests/e2e/friends/review.spec.ts` cover deterministic review choices, including private friend review.

## Coach rephrasing with a local model

A grown-up connects Ollama or another OpenAI-compatible server and Pip's lines get warmer. The facts stay the same, and the built-in wording takes over on any failure. After 3 failures in a row the circuit breaker pauses the coach. The breaker stays paused until the server restarts, even after settings changes or reset. Status reports enabled and paused, plus the timeout, never the count. A tab sends a rephrase request only while its cached status says enabled and not paused (spec 15).

- Server: `src/server/llm/` (`client.ts`, `rephrase.ts`, `brain.ts` with the circuit breaker and pause log, `recommended-models.json`), `src/server/commands.ts` (`coachStatusLine`, `runCommand`), `src/server/llm/routes.ts` (`/api/coach/status`, `/api/coach/rephrase`), `src/server/db/jsonBody.ts`
- Shared rules: `src/shared/coach/promptBuilder.ts`, `src/shared/coach/validateRephrase.ts`, `src/shared/coach/pieceWords.ts`
- Client: `src/web/game/useRephrasedMessage.ts` (app requests omit `kidAge` and send the fixed `.1` reference from `formatMessage`) over `src/web/backend/http.ts`
- Measurements: [docs/llm-models.md](../llm-models.md)
- Tests: `src/server/llm/routes.test.ts`, `src/server/llm/mockOpenAi.ts`, `tests/e2e/llm.spec.ts` (references and fallback), `tests/e2e/cli.spec.ts`

## First run and grown-up commands

The first run opens on the player picker. The grown-up configures the coach model, Wi-Fi access, reset and player removal through terminal commands.

- Screens: `src/web/App.tsx` (picker and guest settings inheritance), `src/web/screens/ProfileScreens.tsx` (`ProfilePicker`, `AnimalPicker`)
- Commands: `src/server/cli.ts`, `src/server/commands.ts` (`runCommand`, `coachStatusLine`), `src/server/db/library.ts` (`household`, `playersWith`)
- Tests: `tests/e2e/first-run.spec.ts`, `migration.spec.ts`, `saved-game.spec.ts`, `cli.spec.ts` and `startServer` in `tests/e2e/helpers.ts`

## Pip, stars, badges and read-aloud

Pip has five moods. Each computer game ends with 0 to 3 stars and sometimes a badge. Coach messages can be read aloud, and the kid can mute them.

- Pip: `src/web/screens/Pip.tsx`, art in `design/assets/pip/`
- Rewards: `src/shared/game/rewards.ts` (`starsForGame`, `gameBadges`), `src/web/screens/Rewards.tsx`
- Voice: `src/web/sound/readAloud.ts`
- Tests: `src/shared/game/rewards.test.ts`, `src/web/sound/readAloud.test.tsx`, `tests/e2e/result.spec.ts`

## Play on a tablet or phone

The parent starts with `--lan` and the tablet scans a QR code (spec 15). The tablet runs its own engine against the same profiles.

- Server: `src/server/cli.ts` (`--lan` per run), `src/server/network.ts` (`requestAllowed`, `lanUrls`, `lanDevices`, `GET /api/network`)
- Screen: picker banner in `src/web/screens/ProfileScreens.tsx`, network state in `src/web/App.tsx`
- Home screen install: `public/pawnpal.webmanifest`, `public/icons/`
- Layout: the phone media queries in `src/web/styles/app.css`, the kid-row and quiet-strip classes in `src/web/screens/GameScreen.tsx`.
- Tests: `tests/e2e/phone.spec.ts`, `kid-phone-screens.spec.ts`, `result.spec.ts`, `src/server/network.test.ts`, `tests/e2e/tablet.spec.ts` and its snapshots, `layout.spec.ts`, `cli.spec.ts`

## Install from npm

A parent on macOS, Windows or Linux runs `npx pawnpal`.

- Build: `scripts/copy-engine.mjs`, `clean-server-dist.mjs`, `copy-migrations.mjs`, the `build` script in `package.json`
- Checks: `scripts/check-native-dependencies.mjs`, `check-licenses.mjs`, `installed-dependencies.mjs`, `package-smoke.mjs`
- Licenses: `THIRD_PARTY_NOTICES`, `src/web/licenses.test.ts`
- CI and publish: `.github/workflows/ci.yml`
- Manual checks: [docs/release-checklist.md](../release-checklist.md)

## Try Pawnpal on the website

A parent reads the landing page and copies `npx pawnpal`. A kid plays the guest demo in the browser, and it saves no games.

- Landing page: `site/` (`index.html`, `main.tsx`, `Landing.tsx`, `site.css`), `site.*` keys in `en.json` and `zh-Hans.json` (spec 17)
- Demo: the backend seam in `src/web/backend/` (`types.ts`, `http.ts`, `browser.ts`, `index.ts`), the `capabilities.profiles` branches in `src/web/App.tsx`, the install link in `src/web/screens/ResultScreen.tsx`
- Build: `vite.site.config.ts` and the `build:site` script, output in `site-dist/`
- Hosting: `vercel.json` for the Vercel build settings and headers
- Tests: `scripts/serve-site.mjs`, the `site` project in `playwright.config.ts`, `tests/e2e/site/`

## Play a friend online

Two kids use the hosted site to share an invite, play, rematch and privately review their own moves. [Spec 16](../specs/16-play-a-friend-online.md) defines it, including the grown-up check before an invite; it is not in the installed app.

- Shared types: `src/shared/friends/types.ts`
- Relay: `src/server/friends/` (`friendGame.ts`, `routes.ts`, `schemas.ts`, `store.ts`, `memoryStore.ts`, `upstashStore.ts`, `fault.ts`), with the connection-signal route and keys of spec 18
- Hosting: `api/friends.ts` and the functions block and rewrite in `vercel.json`
- Phone flow and private analysis: `src/web/friends/` (`friendMachine.ts`, `useFriendGame.ts`, `client.ts`, `useFriendAnalysis.ts`, `signal.ts`, `FriendStartScreen`, `GrownUpCheck`, `ShareInvite`, `JoinScreen`, `FriendJoinScreen`, `FriendGameScreen`, `SignalIndicator`, `FriendClock`, `FriendResultScreen`, `FriendReviewScreen`), and the friend entry in `src/web/App.tsx`
- Local relay for development and tests: `scripts/serve-friends.mjs` (dev clock, next-code and close-streams hooks)
- Tests: the `friends` and `friends-webkit` projects in `playwright.config.ts`, `tests/e2e/friends/`; friend privacy text in `tests/e2e/site/landing.spec.ts`

## Play in Simplified Chinese

The browser language picks English or Simplified Chinese; an EN / 中文 picker on the first screen, the landing page and the demo picker remembers the choice per browser. Pip's lines come from Chinese templates, the coach model is not called and nothing is spoken in Chinese. Terminal output is English.

- Locale: `src/web/i18n/locale.ts`, `messages.ts`, `useLocale.ts`, `documentLocale.ts`, `dates.ts`, `t.ts`, `en.json`, `zh-Hans.json`, `src/web/safeStorage.ts`
- Picker: `src/web/screens/LocalePicker.tsx`, rendered by `ProfileScreens.tsx`, `App.tsx` (demo) and `site/Landing.tsx`
- Gates: `src/web/game/useRephrasedMessage.ts`, `useReadAloud` callers in `GameScreen.tsx` and `ReviewScreen.tsx`, the `unlockReadAloud` sites in `App.tsx`
- Dates: `formatDate` callers in `src/web/screens/ProfileScreens.tsx` and `Rewards.tsx`
- Tests: `tests/unit/i18n-scan.ts`, `tests/unit/coach-wording.test.ts`, `tests/e2e/locale.spec.ts`, `locale-layout.spec.ts`, `coach-zh.spec.ts`, `site/landing.spec.ts`, `friends/locale.spec.ts`

## Pip voice model training

Maintainers measure base models and fine-tune `pawnpal-pip`. None of it ships in the npm package.

- Pipeline: `training/baseline.ts`, `baseline-cases.ts`, `run-baseline.mjs`, runs written to `training/runs/`
- Shared rules: the same prompt builder and validator as rephrasing
- Tests: `tests/integration/model-baseline.test.ts`


## Chooser training and proposed retirement

- [Spec 20: learned chooser weights](../specs/20-learned-chooser-weights.md) defines the implemented maintainer training and evaluation gates. Runtime weights remain pending human evidence and owner approval.
- [Spec 21: LLM retirement](../specs/21-llm-retirement.md) defines retirement evidence and compatibility. The current optional LLM remains available.

Chooser training and human-label collection: [spec 20](../specs/20-learned-chooser-weights.md), [maintainer workflow](../chooser.md), `training/chooser/`, `training/stages/09-chooser.ts`, `training/fixtures/chooser-pilot.mjs`; acceptance in `tests/e2e/chooser-training.spec.ts`. Runtime learned weights are not activated.
