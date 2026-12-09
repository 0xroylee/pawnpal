# Pawnpal agent guide

Read this before you change anything in the repository. It says who Pawnpal is for, which rules don't bend, and how a change gets made. Details live in the linked files so this one stays short.

| File                                                                                   | Read it when                                                        |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| [DESIGN.md](DESIGN.md)                                                                 | You touch architecture, data flow, or anything a kid or parent sees |
| [REVIEW.md](REVIEW.md)                                                                 | You review a change, including your own before you hand it back     |
| [docs/agents/code-patterns.md](docs/agents/code-patterns.md)                           | You write or edit code                                              |
| [docs/agents/feature-map.md](docs/agents/feature-map.md)                               | You need the spec, code and tests behind a user feature             |
| [docs/agents/workflow.md](docs/agents/workflow.md)                                     | You need the steps for a common change                              |
| [docs/specs/00-overview.md](docs/specs/00-overview.md)                                 | You need product decisions, the glossary, or what is out of scope   |
| [CONTRIBUTING.md](CONTRIBUTING.md)                                                     | You need the full list of CI checks                                 |
| [docs/specs/14-hosted-site.md](docs/specs/14-hosted-site.md)                           | You touch the landing page, the guest demo or `vercel.json`         |
| [docs/specs/16-play-a-friend-online.md](docs/specs/16-play-a-friend-online.md)         | You touch friend play, the relay, `api/` or the invite flow         |
| [docs/specs/17-simplified-chinese.md](docs/specs/17-simplified-chinese.md)             | You touch locale files, the language picker or Pip's Chinese lines  |
| [docs/specs/18-friend-connection-signal.md](docs/specs/18-friend-connection-signal.md) | You touch the friend connection signal, its relay route or its keys |
| [docs/specs/19-pip-phrasing-chooser.md](docs/specs/19-pip-phrasing-chooser.md)         | You touch Pip's template variants or the phrasing chooser           |

## Scope and audience

Pawnpal is a chess coach for kids. `npx pawnpal` starts an offline local Node server and opens the browser. Stockfish plays the opponent and grades every kid move. Pip the Pawn explains mistakes using facts the engine confirmed. A grown-up can connect an optional local model to reword Pip's lines. The `npx pawnpal coach` command configures optional rephrasing. The hosted site offers a guest demo (spec 14). The hosted site also lets two kids play each other online (spec 16).

Pawnpal has two audiences.

- Kids, about 6 to 12 years old, who know how the pieces move and play at up to about 1200. They never type. Everything they touch is a button, a piece move or a picker.
- Parents, who start Pawnpal and manage settings with terminal commands.

This guide is for coding agents and the people who review their work, and it covers the whole repository. For the slice it describes, a spec in `docs/specs/` overrides this guide. If the two disagree, follow the spec and point out the conflict in your summary.

Version 1 leaves out teaching the rules, accounts and sync between computers, puzzles, pins and skewers, clocks against the computer, languages other than English and Simplified Chinese, free-form questions to the coach, and native apps. The parent area and PIN are out of scope (spec 15). Playing a friend online from the hosted site is in scope and has a fixed three-minute per-move timer (spec 16). Pawnpal's screens speak English and Simplified Chinese; the browser language picks the default and an EN / 中文 picker remembers the choice; terminal output is English (spec 17). The overview spec has the full list. Don't build toward any of the excluded features without asking.

## Principles

These come from the overview spec. A change that breaks one is wrong even when the tests pass.

1. Stockfish is the only source of chess truth. Every coach claim traces back to engine output or a chess.js rule check. The LLM rewords facts. It never calculates.
2. It works offline on modest hardware. After install it needs no GPU, LLM, account or internet connection. Playing a friend online needs the internet and lives on the hosted site, not in the installed app (spec 16).
3. Data stays private. There is no telemetry and no account. The installed app's only outbound call goes to the LLM endpoint the grown-up configured, and sends nothing about the kid beyond chess facts. Profiles hold no name or age. Games stay on the machine, or reach devices on the home network when the grown-up turns on Wi-Fi play (spec 11); none of them goes to the internet. A hosted friend game talks to the same-origin friend relay. Its game record holds only the two animals, moves, hashed player secrets, ids and short-lived game metadata, and is deleted within an hour of the game's end or after 24 hours for an unused invite. Specs 16 and 18 list the relay's other keys: the invite code index, one-minute rate-limit counters keyed by a salted address hash, and two five-minute connection-signal keys per game and round that hold a receipt time, a link state and a round-trip time (spec 18). The relay never receives a name, account, game history, analysis, grade or telemetry (spec 16).
4. Kids can't type free text.
5. Pip is a quiet coach. Pip speaks on mistakes and blunders, praises a great move now and then, and stays silent about small inaccuracies.
6. The built-in templates always work. The LLM can fail, time out or be switched off, and the kid still sees the same facts.

## Pip's spoken voice

Use American English Bella (`af_bella`) from `hexgrad/Kokoro-82M` v1.0 at revision `f3ff3571791e39611d31c381e3a41a3af07b4987` for Pip's offline coaching and reward audio. Generate every clip with `speed=0.95` and keep the voice's original pitch. Keep this voice, model revision, and delivery fixed across releases, platforms, and regenerated assets. If a clip is unavailable, show its text in silence. When Pawnpal runs in Simplified Chinese (spec 17), show Pip's lines as text with no audio: play no clip and no browser speech, and do not change the voice, model revision or delivery for it. [Approved voice audition](https://github.com/0xroylee/pawnpal/blob/eba46983797bd0a9a8f8cebc0581943a2fc47c2b/docs/pip-voice.md#bella-voice-audition)

## Boundaries

### Always

- Put every user-facing web string in `src/web/i18n/en.json` and `src/web/i18n/zh-Hans.json`, with the same keys and placeholders, and read it through `t()` or the coach template helpers (spec 17). `tests/unit/i18n-scan.test.ts` fails on stray text or a key missing from either file, and `bun run typecheck` fails when the two files' keys differ.
- Prove the change with an e2e spec. [Testing](#testing) says how.
- Validate every server request body with a zod schema through `jsonBody()`.
- Keep `src/web/coach/` and `src/shared/` free of React.
- Run `bun run typecheck`, `bun run lint`, `bun run test` and `bun run build && bun run e2e` before you report a change as done, and include the results.

### Ask first

- Adding, removing or upgrading a dependency. Shipping dependencies update `THIRD_PARTY_NOTICES` and must not use native modules (`bun run check:native`).
- Adding a migration or changing a table in `src/server/db/`.
- Changing the `CoachFact` shape or `COACH_FACT_SCHEMA_VERSION`. Trained models record the schema version they learned.
- Changing grade thresholds, detector rules, level tables, or anything else that moves calibration results.
- Changing what the server sends to the LLM endpoint.
- For spec 16's build only, the owner approved `api/`, the `vercel.json` functions change, building the Upstash store and reading `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` and `FRIENDS_RATE_SALT`, with `KV_REST_API_URL` and `KV_REST_API_TOKEN` as Vercel Upstash integration fallbacks, `scripts/serve-friends.mjs` dev clock and next-code hooks, and the `/api/friends` routes. The owner creates the Upstash database, sets the Vercel environment variables and deploys. Ask about any other change to `api/`, `vercel.json`, the store, the environment variables, or what the relay stores or receives.
- For spec 18's build only, the owner approved the `POST /api/friends/games/:id/signal` route, two five-minute connection-signal keys per game and round in the store, the relay receiving a round number, a link state and a round-trip time from each phone and sending the other phone's report in `otherSignal`, and the `close-streams` hook in `scripts/serve-friends.mjs`. `api/friends.ts`, `vercel.json` and the environment variables do not change for it.
- Editing CI workflows, the release checklist, CLI flags, or the `files` list in `package.json`.
- Committing, pushing, tagging or publishing.

### Never

- Let the LLM, or any code other than Stockfish and chess.js, decide a grade, fact, move or square.
- Add telemetry, analytics, remote fonts, CDNs, or any other network call except to the LLM endpoint the grown-up configured in the installed app, the hosted site's same-origin friend relay, or the relay's server-side HTTPS call to its Upstash store (spec 16). Browsers never call Upstash.
- Add a text field to a kid screen.
- Edit anything under `design/assets/pieces/horsey/`. Those files ship byte-for-byte under CC BY-NC-SA 4.0.
- Hand-edit generated files: `design/tokens.json`, `design/assets/pip/`, `design/assets/pieces/pawnpal/`, `public/engine/`, `dist/`, `bun.lock`. Run the script that writes them.
- Install with npm. The repo uses Bun 1.4.4 and `bun.lock`. npm only runs the package smoke test.
- Loosen a test, fixture or validator so a change passes.
- Add a unit test. New behavior gets an e2e spec instead.

## Testing

We don't write simple unit tests. We test the real production app end to end.

- Prove every change with a Playwright spec in `tests/e2e/`. Specs run the production build (`bun run build`) served by the real CLI server, `bin/pawnpal.js`, in a real browser: Chrome, plus WebKit for the `tablet` project. The `site` project runs the static site build against `scripts/serve-site.mjs` instead, as spec 14 describes. The `friends` and `friends-webkit` projects run `scripts/serve-friends.mjs` with the real relay and its memory store.
- Don't add `*.test.ts` or `*.test.tsx` files, and don't add cases to the existing ones. That covers components, hooks, CSS rules and helpers.
- The existing Vitest suites stay and run in CI, including the i18n scan and the coach fixture suites. When a change breaks one, update it to the new behavior without loosening it.
- Reach a state the way a kid or parent would, or through the setup hooks the server turns on with `PAWNPAL_DEV=1`: the HTTP API, `?fen=` through `openDevFen`, and the replay analyst with recorded engine lines. Use `page.route` only to delay a real request and pass it through unchanged. Never fabricate, alter or short-circuit a response, and don't add test-only code paths to `src/`.
- For coach logic, record the position in `tests/fixtures/coach/` and replay it in a spec. The fixture suites check the new record too.
- Keep specs deterministic. Pick positions where the computer's reply is forced, or don't depend on the reply.
- Check layout in the browser. Measure element boxes at 1280x800 and 768x1024 instead of asserting CSS text. A change to a kid screen's text measures it in English and Simplified Chinese (spec 17).

## Workflow

1. Find the feature in the [feature map](docs/agents/feature-map.md) and read its spec. The acceptance criteria and test plan define done.
2. Read the code and tests near the change, and match them. The [code patterns](docs/agents/code-patterns.md) list the house style.
3. Write a failing e2e spec. For coach work, record the position in `tests/fixtures/coach/` first and replay it.
4. Make the smallest change that passes it. Keep chess logic pure, and inject time, randomness, `fetch` and the engine.
5. Run the checks, including `bun run build && bun run e2e`.
6. Check your diff against [REVIEW.md](REVIEW.md).
7. Report what changed, which checks ran and their results, and anything you skipped or left open.

[workflow.md](docs/agents/workflow.md) has recipes for detectors, strings, routes, migrations and dependencies.
