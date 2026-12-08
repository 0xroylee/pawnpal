# 15: Remove parent mode and the PIN

**Depends on:** 06, 08, 11, 14. Replaces 09.

## Goal

Pawnpal coaches kids. It does not manage them for their parents. The setup wizard, the parent area and the 4-digit PIN go away. A kid gets from `npx pawnpal` to a game in three taps, and the few things a grown-up decides, the coach model, Wi-Fi access, erasing data, are terminal commands. Kids still never type.

## Scope

- Delete the first-run wizard, the Parent settings screen, the PIN prompt, the PIN gate and `reset-pin`.
- Players are animals. A profile has an avatar, a level and the kid's sound and voice choices. It has no name and no age.
- The player picker gains an "Add a player" tile that opens a grid of free animals. The guest tile and About stay.
- The History screen gains a Download PGN link.
- New terminal commands: `pawnpal coach`, `pawnpal reset`, `pawnpal remove <animal>`. `--lan` turns on Wi-Fi access for one run.
- A migration drops the name and age columns and the PIN, onboarding and Wi-Fi rows from `settings`.
- Every `/api/parent/*` route, `PATCH /api/profiles/:id` and `DELETE /api/profiles/:id` are removed. `POST /api/profiles` and `GET /api/profiles/:id/export` lose their gate; profile lists, preference responses and suggestion responses omit name and age.

## Out of scope

- Any in-app gate: a PIN, a password, a math question or a number-pad check. The friend-play spec (issue #19) keeps its own number-pad grown-up check in front of invites; this spec does not share it or depend on it.
- Typed names, ages, or an age picker.
- A config file.
- Changing what the LLM request contains, beyond the one item flagged below.
- Changing the guest demo (spec 14) beyond one install-page string.

## Design

### The four jobs

Issue #21 asked for a comparison of three replacements per job: (a) animal-only profiles with no typed names, (b) settings moved to `npx pawnpal` flags or a config file, (c) one player with no profiles, like the guest demo.

| Job | Recommendation | Why | Rejected |
| --- | --- | --- | --- |
| Profiles | (a) Animal-only players | Siblings keep their own level, history, stars and badges (specs 06, 07, 10). Twelve animals are enough for a household. The picker already shows animals; the name under the tile was the only typed text | (c) one player drops per-kid progress. (b) names in a config file is parent mode without the screen |
| Coach brain | (b) `pawnpal coach` subcommand | The settings are a URL, a model name and an optional API key. They can't be on a kid screen (principle 4). A command can probe Ollama, suggest a model for this computer's RAM and run the test, which a config file can't | A config file is hand-edited JSON next to the existing `settings.llm` row. Start-up flags repeat every start and put the key in the process list. (a) animal-only profiles and (c) one player do not address model configuration; both still need these settings |
| Home network | (b) `--lan`, per run | Exposing the server is a grown-up decision, so it stays in the terminal. Per run means the terminal shows it every time it is on | A config file or persisted flag leaves no visible off switch once the parent area is gone. (a) animal-only profiles and (c) one player do not address network exposure; either still needs a grown-up decision. A kid-screen toggle hands the decision to the kid |
| Data | Export on the kid's History screen; reset and remove in the terminal; data folder printed at start | Export is read-only and the PGN carries no name. `GET /api/games/:id` was never gated, so export needs no more protection than it has. Erasing data stays in the terminal, whose user is trusted | (a) Animal-only profiles retain per-kid export and removal; (c) one player loses that separation. (b) Terminal commands make erasure explicit, while a config file is suited to settings rather than a deletion action. In-app reset or delete behind a confirm button and CLI export when the route already exists are rejected |

### First run

1. A grown-up runs `npx pawnpal`. The terminal prints the local address, the data folder, the coach status ("Coach brain: built-in wording. Run `npx pawnpal coach` to list models, then `npx pawnpal coach --model <name>` to connect one." or the configured model) and, with `--lan`, the Wi-Fi addresses with a QR code each. The browser opens.
2. **Who's playing?** Pip, the heading, and tiles: one per player, "Add a player", "Play as guest". Below the tiles: About pawnpal. While there are no players the screen also shows one line: "Your games stay on this computer." There is no gear and no PIN prompt.
3. **Pick your animal.** A grid of `pp-tile`s, one per animal not used by a live player, each at least 72px tall, with the animal's picture and name, and a Back button. Tapping an animal creates the player and opens the setup screen (color and level). The first player the browser creates inherits the guest's stored level and mute choice when present; otherwise it starts at level 1 with sound on. Each later player starts at level 1 with sound on, as in spec 06.
4. **Play.** Unchanged.

Every later start opens on Who's playing? with the players as tiles. When all twelve animals are taken, "Add a player" is not shown.

Kid-facing screens and the rule they keep: picker, animal grid, setup, continue, history, about, game, result and review contain no text field, textarea or contenteditable element. The removed wizard and parent area were the only screens with inputs.

The tablet gets the same screens. No HTTP route changes household configuration (coach settings, Wi-Fi access), deletes a profile or resets data. Kid preferences (sound, voice) and a player’s level stay writable through the kid routes. The person at the terminal is trusted.

### Players and their labels

- A player's label is the animal's name from `library.avatar.<animal>` in `src/web/i18n/en.json` or `src/web/i18n/zh-Hans.json`, by the active locale (spec 17).
- Two live players with the same animal exist only in data migrated from schema 1. The picker labels them "{animal} {n}" in creation order: "Fox", "Fox 2". The History heading uses the same label.
- `POST /api/profiles` with an animal that a live player already uses returns 409.
- The PGN export writes the animal with a capital letter as the kid's name (`White "Fox"`), and `pawnpal Level N` for the opponent, as spec 06 describes.

### Existing installs and data

Pawnpal has not shipped on npm (spec 12 checklist), so existing databases are developer machines. The migration still has to be lossless where it matters.

Migration `002-animal-players.sql`:

```sql
ALTER TABLE profiles DROP COLUMN name;
ALTER TABLE profiles DROP COLUMN age;
DELETE FROM settings WHERE key IN ('parent-pin', 'onboarding-done', 'lan-enabled');
```

- Before it runs, the migration runner copies the database to `pawnpal.db.bak-1` (spec 06), so typed names and ages survive in the backup.
- Profiles keep their id, avatar, level, sound, voice and Try again settings. Games, badges and level suggestions are untouched.
- Two profiles that shared an animal show as "Fox" and "Fox 2". Telling them apart means opening their histories. This is the one visible cost, and the backup is the recovery.
- The live PIN row and its hash are deleted. `pawnpal.db.bak-1` retains the hash, names and settings. Nothing asks for a PIN again.
- The `llm` settings row stays, so a connected coach model keeps working after the upgrade.
- `lan-enabled` is deleted. A household that had Wi-Fi access on must start with `--lan` from now on; the terminal says so in the usage text.
- `DROP COLUMN` needs SQLite 3.35 or newer. Node 22.13, the minimum, bundles a newer one.

### Server routes

| Route | Change | Replacement |
| --- | --- | --- |
| `GET /api/parent/status` | Removed | Nothing. The app no longer asks whether setup is done |
| `POST /api/parent/pin` | Removed | Nothing |
| `POST /api/parent/unlock` | Removed | Nothing |
| `GET /api/parent/settings/data` | Removed | The terminal prints the data folder at startup |
| `POST /api/parent/settings/finish-setup` | Removed | Nothing |
| `POST /api/parent/settings/reset` | Removed | `pawnpal reset` |
| `GET /api/parent/settings/coach` | Removed | `pawnpal coach` prints the settings without the key |
| `PUT /api/parent/settings/coach` | Removed | `pawnpal coach --model ...` and `--off` |
| `POST /api/parent/settings/coach/models` | Removed | `pawnpal coach` lists models |
| `POST /api/parent/settings/coach/test` | Removed | `pawnpal coach` runs the test |
| `GET /api/parent/settings/network` | Removed | `GET /api/network` returns the addresses and QR codes to loopback clients |
| `PUT /api/parent/settings/network` | Removed | `--lan` |
| `PATCH /api/profiles/:id` | Removed | Level changes still happen through `POST /api/games` and the suggestion routes; sound and voice through `PATCH /api/profiles/:id/preferences` |
| `DELETE /api/profiles/:id` | Removed | `pawnpal remove <animal>` |
| `POST /api/profiles` | Changed | No gate. Body `{ avatar, level?, soundOn?, voiceOn? }` through `jsonBody()` and zod. 409 when the animal is taken. The 201 body is a Profile without `name` or `age` |
| `GET /api/profiles` | Changed | Profiles have no `name` or `age` |
| `PATCH /api/profiles/:id/preferences` | Changed | Returns a Profile without `name` or `age` |
| `POST /api/profiles/:id/suggestion` | Changed | Returns a Profile without `name` or `age` |
| `GET /api/profiles/:id/export` | Changed | No gate; the White or Black header names the kid by capitalized animal id instead of typed name |
| `GET /api/network` | Changed | `{ showBanner, devices: { url, qr }[] }`. `devices` is non-empty only when Wi-Fi access is on and the request comes from loopback, the same rule as `showBanner` |
| `GET /api/coach/status`, `POST /api/coach/rephrase` | Kept | Unchanged |
| `GET /api/health`, games, stats, badges, other suggestion routes | Kept | Unchanged |

What replaces the PIN check on the server: nothing in HTTP. The request filter in `requestAllowed` (loopback only without `--lan`; private ranges and a Host check with it) stays and is now the only server-side gate, as it already was for every ungated route. `ParentGate`, its cookie, sessions and lockout are deleted. `jsonBody()` moves out of `src/server/parent/routes.ts` with the coach and network routes; the `src/server/parent/` folder goes.

### Terminal commands

The commands in this spec are written `pawnpal ...`; a grown-up who started Pawnpal with `npx pawnpal` types them as `npx pawnpal ...`, and the lines the terminal prints use that form.

```
Usage: npx pawnpal [--port <port>] [--no-open] [--lan] [--help]
       npx pawnpal coach [--model <name>] [--url <base-url>] [--off]
       npx pawnpal remove <animal> [--yes]
       npx pawnpal remove --id <id> --yes
       npx pawnpal reset [--yes]
```

- `pawnpal` prints, in order: the local address, "Your games and settings: <data folder>", the coach status line, and with `--lan` one "Pawnpal on your Wi-Fi: <url>" line per address followed by a QR code drawn with the `qrcode` package's terminal renderer (already a dependency; no new package). Then "Press Ctrl+C to stop".
- `--lan` applies to this run only. Nothing is stored. Without it the server binds `127.0.0.1`.
- `pawnpal coach` with no flags prints the current settings (enabled, server URL, model, whether a key is stored, never the key), probes the server (`/api/version` for the Ollama default, then `/models`), lists the models and marks the suggested one from `recommended-models.json`, and when a model is set runs the fixed example rewording and prints the reply, the time taken, and "This model may be too slow on this computer. Try a smaller one." above 3 s.
- `pawnpal coach --model <name> [--url <base-url>]` validates with `llmSettingsSchema`, saves `{ enabled: true, baseUrl, model, apiKey, timeoutMs: 3000 }` to the `llm` settings row, then runs the test and prints the result. The URL defaults to `http://127.0.0.1:11434/v1`. A model the server does not list is saved anyway; the test result tells the truth.
- The API key comes only from the `PAWNPAL_COACH_KEY` environment variable: set, it is stored; unset, a stored key is kept when the URL is unchanged, the rule `CoachBrain.configuration()` applies today; set to an empty string, the stored key is removed. The key never appears in argv or in output.
- `pawnpal coach --off` sets `enabled: false` and keeps the URL, model and key. `pawnpal coach --model <name>` turns it back on.
- `pawnpal remove <animal>` without `--yes` prints the player, its game count and the exact command to run, `npx pawnpal remove <animal> --yes`. With `--yes` it hard-deletes the profile with its games, badges and suggestions. When more than one live player has that animal, it lists them with their ids and creation dates and prints `npx pawnpal remove --id <id> --yes` as the command to run.
- `pawnpal reset` without `--yes` prints how many players, games and settings it would erase. With `--yes` it deletes every profile and every settings row, including the coach settings, as `Library.reset()` does today.
- `reset-pin` is removed and fails like any unknown option does today: an error and exit code 1.
- The commands work while the server is running. A coach that has paused itself uses built-in wording for calls entering after the trip until the server restarts, whatever the command changed. The server reads settings and profiles on every request that needs them, so the next coach, profile or game request sees the change; health and static-file requests read neither, and a screen the browser already shows does not refetch on its own. The usage text for `reset` is new and says to stop Pawnpal first, because an autosave in flight gets "Couldn't save the game".
- Exit codes: 0 on success, including a coach test that fell back to the built-in wording; 1 on invalid flags, a URL or model that fails validation, or an unknown animal or id.

### What reaches the LLM endpoint

The request to `POST {baseUrl}/chat/completions` keeps its shape: the system prompt with the mode rule, the fact as JSON, the template text, temperature and `max_tokens` (`src/shared/coach/promptBuilder.ts`). The app stops sending `kidAge` because profiles have no age, so its prompts read "a child aged about 8". The route still accepts optional `kidAge`, and `promptBuilder` is unchanged. The fixed `pawnpal coach` test example retains `kidAge: 8` and its prompt says "a child aged 8". No new data is sent.

### Settings and the circuit breaker

`CoachBrain` counts failed model calls in memory: a timeout, an HTTP error, a network error and a model response that cannot be read as a reply (`bad-response`), as `brain.ts` counts them. A reply the validator rejects gives the built-in wording but does not count toward the three, and resets a streak below 3. Three counted failures in a row trip the breaker. A call admitted before the trip that completes afterward finishes normally and its validated reply is shown, but its completion does not change the failure count. A call that enters after the trip returns the built-in wording and makes no model call.

The pause ends only when the server process restarts. Saving settings, `pawnpal coach --off`, `pawnpal reset --yes`, a status refresh and a valid `POST /api/coach/rephrase` do not clear it. The pause is not stored, and the commands cannot reach it because they run in a separate process. `pawnpal coach` prints nothing about the pause; the server's one log line is the only signal.

A settings change made while paused is saved and applies to gameplay model calls once the server restarts; the command's own probe and test calls use the new settings at once. Status reflects settings during the pause. While not paused, the change applies on the next request as before.

When not paused, `phrase()` calls the model only when the stored row is enabled with a model and the request is eligible under the rephrase policy. Otherwise it returns the built-in wording. A model call can still fail or be rejected by the validator, and then the reply is the built-in wording too.

`status()` changes nothing. Its `enabled` field is true when the stored row is enabled with a model, its `paused` field is true when the failure count is not below 3, and its `timeoutMs` field is the model timeout. It never reports the count.

The web app fetches status on page load and when returning to the picker. A tab sends a rephrase request only while its cached status says enabled and not paused. A tab whose cached status says paused or disabled uses the built-in wording and sends nothing. A request sent before the pause began can still enter the server during the pause; the server answers with the built-in wording and clears nothing. A status fetch after the new server process starts and before it trips reports `paused: false`. When the stored row is not enabled with a model, `phrase()` makes no outbound request; the command’s own probes and test calls are explicit and are not gameplay.

Code change at build time: delete `CoachBrain.reset()` and `#generation`, including its guard in `phrase()`, together with the PIN reset and settings routes. Add no row-differs check. Keep the `#failures < 3` guard on the count update and the existing per-failure warning. Add one server log line, "The coach brain was too slow, so Pip is using built-in messages.", when the count reaches 3, once per server process. `status()` is unchanged: `enabled`, `paused` and `timeoutMs`, never the count. There is no wire-shape change.

### Friend play (issue #19)

- #19 keeps its own grown-up check: number buttons, nothing to type, nothing stored, shown once before an invite is created. It is not a PIN and this spec does not provide, store or share one.
- #19 shows players as animals, never names. That matches this spec's player model; #19 can reuse `Avatar`, `avatars` and `ProfileAvatar`.
- The check in #19 stays scoped to invites. It must not become the way to reach coach, Wi-Fi or data settings; those stay in the terminal.

### Security notes

What the PIN guarded, and what happens to each item.

| Item | Before | After | Why it is still safe |
| --- | --- | --- | --- |
| Creating a player | PIN | Anyone who can reach the server | Bounded by the twelve animals; no text stored |
| Editing a player | PIN | Not possible | Level changes go through game start and suggestions; sound and voice were already kid-facing |
| Deleting a player | PIN plus type-to-confirm | Terminal only | No HTTP route deletes a profile; the person at the terminal is trusted |
| PGN export | PIN | Anyone who can reach the server | Read-only. `GET /api/games/:id` already returned the stored game PGN without a gate. The export adds headers and joins finished games: the moves were already reachable, and the file is a convenience. It carries the animal, not a name |
| Reset everything | PIN plus type-to-confirm | Terminal only | Same as delete |
| Coach settings and API key | PIN. The key was never returned by a route | Terminal only. No route returns or writes them | `GET /api/coach/status` exposes only enabled, paused and timeout. The key stays in the local database. On macOS and Linux a new data folder is created with permissions 0700 (spec 06); an existing folder keeps its permissions |
| Wi-Fi access | `--lan` or a PIN-gated toggle | `--lan` only | No request can turn exposure on. Loopback-only binding, private-range filter and Host check are unchanged |
| Wrong-PIN lockout, session cookie | Existed | Gone | Nothing left to brute-force |

A client can claim every free animal without typing; this is accepted because the data is only an animal and a level, and `pawnpal remove` or `pawnpal reset` fixes it. Migrated duplicates may make the live count exceed the number of occupied animals. The rule is that no animal is free, not a limit of twelve profiles. The threat model is a kid at the keyboard or on a tablet in the home, not malware on the computer. A local process could already call every ungated route and read the database file; the PIN never changed that.

## Owner approval list

The owner asked for route approval in issue #21. AGENTS.md’s "Ask first" list names migrations, tables, the LLM request, CLI flags and CI/release items. Each line is a separate decision.

Migration and tables

- A1. New migration `002-animal-players.sql`.
- A2. `profiles`: drop column `name`.
- A3. `profiles`: drop column `age`.
- A4. `settings`: delete rows `parent-pin`, `onboarding-done`, `lan-enabled`.

Routes removed

- R1. `GET /api/parent/status`
- R2. `POST /api/parent/pin`
- R3. `POST /api/parent/unlock`
- R4. `GET /api/parent/settings/data`
- R5. `POST /api/parent/settings/finish-setup`
- R6. `POST /api/parent/settings/reset`
- R7. `GET /api/parent/settings/coach`
- R8. `PUT /api/parent/settings/coach`
- R9. `POST /api/parent/settings/coach/models`
- R10. `POST /api/parent/settings/coach/test`
- R11. `GET /api/parent/settings/network`
- R12. `PUT /api/parent/settings/network`
- R13. `PATCH /api/profiles/:id`
- R14. `DELETE /api/profiles/:id`

Routes changed

- R15. `POST /api/profiles`: no gate; body `{ avatar, level?, soundOn?, voiceOn? }`; 409 on a taken animal; the 201 body is a Profile without `name` or `age`.
- R16. `GET /api/profiles`: no `name` or `age` in the response.
- R17. `GET /api/profiles/:id/export`: no gate; the White or Black header names the kid by capitalized animal id instead of typed name.
- R18. `GET /api/network`: adds `devices: { url, qr }[]`, non-empty only for loopback clients while Wi-Fi access is on, otherwise `[]`.
- R19. `PATCH /api/profiles/:id/preferences`: returns a Profile without `name` or `age`.
- R20. `POST /api/profiles/:id/suggestion`: returns a Profile without `name` or `age`.

CLI

- C1. Remove the `reset-pin` command.
- C2. `--lan` no longer persists; it applies to one run.
- C3. New `pawnpal coach [--model <name>] [--url <base-url>] [--off]`.
- C4. New environment variable `PAWNPAL_COACH_KEY`.
- C5. New `pawnpal remove <animal> [--yes]` and `pawnpal remove --id <id> --yes`.
- C6. New `pawnpal reset [--yes]`.
- C7. Startup prints the data folder, the coach status line and, with `--lan`, a terminal QR code per address.

LLM request

- L1. The app stops sending `kidAge` and its prompt says "about 8". The route still accepts it and the CLI test example keeps `kidAge: 8`, yielding "8". The route schema and prompt builder stay unchanged.

Circuit breaker

- B1. After three failures in a row the breaker trips; calls entering after the trip use built-in wording until the server restarts. Saving settings, `--off`, `reset`, a status refresh and a valid POST do not clear it. Log "The coach brain was too slow, so Pip is using built-in messages." once per server process when the count reaches 3, and keep the per-failure warning. Delete `CoachBrain.reset()` and `#generation` with the PIN reset and settings routes. `status()` and the wire shape stay unchanged.


Dependencies

- D1. None added or removed. The terminal QR code uses the existing `qrcode` dependency.

## Acceptance criteria

1. On a fresh `PAWNPAL_HOME`, the first screen is "Who's playing?" with Pip, "Your games stay on this computer.", an "Add a player" tile, a "Play as guest" tile and About pawnpal. No screen in the app has a gear button or asks for a PIN.
2. "Add a player" opens "Pick your animal" with one tile per free animal, each at least 72px tall. Tapping Fox creates a player, opens the setup screen, and the picker then shows a Fox tile labeled "Fox". The animal grid no longer offers Fox.
3. When every animal has a live player, "Add a player" is not shown, and `POST /api/profiles` with `{ "avatar": "fox" }` returns 409 while a Fox exists.
4. A browser that played as guest at level 3 with sounds muted creates its first player, Fox, at level 3 with sounds off. With guest settings unchanged, it creates a second player, Owl, at level 1 with sounds on.
5. None of picker, animal grid, setup, continue, history, about, game, result or review contains an `input`, `textarea` or `[contenteditable]` element.
6. Starting the server on a home folder with a schema 1 database that holds a named profile with an age, a finished game, a badge, a PIN hash, `lan-enabled=true`, `onboarding-done=true` and an enabled `llm` row: `pawnpal.db.bak-1` retains the seeded names, ages and PIN hash; the live database has no `name` or `age` profile columns and no `parent-pin`, `onboarding-done` or `lan-enabled` settings rows; the profile appears with its avatar and no `name` or `age`; the game and badge are still listed; the server binds `127.0.0.1` only; `GET /api/coach/status` reports the coach enabled; `POST /api/parent/unlock` returns 404.
7. Two schema 1 profiles with the same avatar appear as "Fox" and "Fox 2", older first.
8. Every route under R1 to R14 returns 404.
9. The History screen has a Download PGN link. The file downloads with no cookie, parses with chess.js `loadPgn` for every game, and names the kid by animal in the player headers.
10. `pawnpal coach --url <mock> --model <name>` against a mock OpenAI-compatible server saves the settings, prints "Model reply" with a time, and exits 0. `GET /api/coach/status` then reports enabled. A blunder in a game shows text with `data-source="llm"`.
11. `pawnpal coach` prints the URL and model and never prints the key. `pawnpal coach --off` disables the coach; a following game makes no outbound request.
12. `pawnpal reset` without `--yes` changes nothing and prints the counts. `pawnpal reset --yes` empties `GET /api/profiles` and removes the `llm` settings row, disabling the coach.
13. `pawnpal remove fox --yes` removes Fox with its games and badges and leaves Owl untouched. `pawnpal remove fox` without `--yes` changes nothing.
14. `pawnpal reset-pin` exits with code 1 and prints an error.
15. `pawnpal --lan` prints at least one "Pawnpal on your Wi-Fi" line when the computer has a private address, and `GET /api/network` from loopback returns `showBanner: true` with one `devices` entry per line, each with a QR data URL. The picker shows the banner with the addresses and QR codes. A LAN-client request through the machine’s private IPv4 address returns `showBanner: false` and `devices: []`. A start without `--lan` on the same home prints no Wi-Fi line and returns `showBanner: false`.
16. Startup prints "Your games and settings: <folder>" with the resolved `PAWNPAL_HOME`.
17. The server logs one line when the circuit breaker pauses the coach, once per server process. After that, saving settings, `--off`, `reset --yes`, a status refresh and a valid `POST /api/coach/rephrase` leave `paused: true`. A gameplay rephrase request that enters after the trip (a valid `POST /api/coach/rephrase` or a replayed blunder) makes no model request and gets built-in wording. A server restart clears the pause. A tab whose cached status says paused shows built-in wording and sends no rephrase request.
18. The computer demo (`/play/`) still passes spec 14's criteria 1 to 10 except the Play a friend button in criterion 4 and the friend-play request clauses in criterion 9. Spec 15 does not add those; spec 16's build owns and checks them. The demo keeps criterion 11's rule that `npm pack --dry-run` lists nothing from `site-dist/`. Spec 15 supersedes criterion 11's statement that the npm package and its e2e suite don't change because this build changes both. The install page no longer mentions a PIN.

## Test plan

Local-app specs run the production build through `bin/pawnpal.js`. The `site` project runs the static site build through `scripts/serve-site.mjs`; `kit.spec.ts` opens the generated catalog as a file URL. The shared e2e server (`playwright.config.ts`) is reused across runs locally and shared by parallel workers, and a household has at most twelve animals, so specs that need a fresh player start their own server with `startServer` from `tests/e2e/helpers.ts`, the pattern `saved-game.spec.ts` and `kid-phone-screens.spec.ts` already use. Specs that only need some player call a get-or-create helper on the shared server.

Helpers (`tests/e2e/helpers.ts`)

- Remove `unlockParent`, `uniqueName` and `createProfile(page, name)`.
- Add `ensureProfile(page, avatar)`: `GET /api/profiles`, return the live player with that avatar or `POST` one. On 409, re-read the profiles. Add `freshProfile(url, avatar)` for own-server specs. No test shares a profile that replaces its active game.
- `pickProfile(page, label)` clicks the tile by its label ("Fox"). `seedGame` passes `replaceActiveGameId` so a reused player can be seeded again. `winByCheckmate` takes the label.

Changed specs

- `saved-game.spec.ts`: the first test walks the new first run (Add a player, Fox, Play!) instead of the wizard, and downloads the PGN from History instead of Parent settings, parses the downloaded text and checks the player headers. The second test drops the PIN bootstrap and posts `{ avatar }`.
- `llm.spec.ts`: Replace the wizard setup with CLI-connect. Start an own server with `startServer` on a temp `PAWNPAL_HOME`, serve the `mockOpenAi` app on a loopback port so the server process can reach it with real `fetch`, run `bin/pawnpal.js coach --url <mock> --model <name>` with the same `PAWNPAL_HOME`, replay a blunder and check `data-source="llm"`. Assert the real-game prompt says "about 8" and the CLI test prompt says "8". For privacy, create a selected animal profile with a known id, seed a game with `seedGame`, put the recorded blunder's reducer state in the saved game, then select the profile through the picker and continue it, as the saved-nudge path in `saved-game.spec.ts` does. The model names used for `<name>` and `<other-name>` are not animals. Inspect every request body the mock has recorded by then, from the game and from the CLI test example, for the selected profile's id as a string anywhere and its avatar id as a whole word; neither may appear (spec 08 criterion 7). Breaker pause, against the same running server, in this order: (1) send five valid `POST /api/coach/rephrase` bodies serially through the real API, each with the fact built as in (5) and `mode: "explain"`. Script the mock replies in this order: HTTP 500; the text "Look at h7."; a validator-valid body delayed 5 s while `timeoutMs` is the default 3000; HTTP 500; HTTP 500. Each POST returns `source: "template"`, with `reason` `"http"`, `"unknown-square"`, `"timeout"`, `"http"` and `"http"` in that order. Time the third POST from just before the request is sent until its response arrives: at least 2.9 s and under 3.7 s. The server starts its timer after the request arrives, so a 3 s deadline cannot answer sooner, and a deadline of 3.7 s or more cannot answer inside the window; the 0.7 s above 3 s allows for the loopback request, the server's work and CI scheduling. After each POST assert that the mock recorded exactly one more request; after each of the first four, status reports `paused: false`, and after the fifth, `paused: true`. The rejected reply resets the streak, so only the three counted failures after it trip the breaker; (2) `GET /api/coach/status` returns `paused: true`, and a replayed blunder, played in a tab whose own status fetch on a fresh page load returned paused, shows `data-source="template"` while the mock's request count stays the same and the tab sends no `POST /api/coach/rephrase` (record the tab's requests with a Playwright `page.on("request")` listener; do not stub or route them); (3) run `pawnpal coach --url <mock> --model <other-name>` (script replies for CLI test calls separately from the five step (1) replies; the mock records each request before answering and consumes one scripted reply per completion, not per `/models` probe), then `GET /api/coach/status` again: still `paused: true`; (4) run `pawnpal coach --off`: status is `enabled: false, paused: true`; run `pawnpal coach --url <mock> --model <other-name>` again to turn it back on: `paused: true`; (5) send one valid `POST /api/coach/rephrase` through the real API, with a fact built from the `missed-fork-1` recording by `gradeMove`, `buildContext` and `runDetectors` as `saved-game.spec.ts` does and `mode: "explain"`, with a timely, valid mock reply queued: expect `source: "template"` and an unchanged mock request count; status is still `paused: true`; (6) run `pawnpal reset --yes`: before reconnecting, read the live database with Node’s built-in `node:sqlite` and assert no `settings` row has key `llm`; status reports `enabled: false, paused: true`, and one valid POST returns `source: "template"` with the mock count unchanged. Then run `pawnpal coach --url <mock> --model <name>` again and repeat the status and POST checks as in (5), reading the mock count after the command returns and comparing it with the count after the POST; (7) stop the server and start a new one with `startServer` on the same `PAWNPAL_HOME`: `GET /api/coach/status` returns `paused: false`, and the same POST as in (5), with a timely, valid mock reply queued, returns `source: "llm"`. (8) On the restarted server, send two valid POSTs serially with HTTP 500 mock replies and wait for both failures. Start request A with the same valid body; have the loopback mock signal when it receives A and hold its validator-valid response on a controllable promise. After that signal, send request B with an HTTP 500 mock reply and wait for B and a status read confirming `paused: true`. Release A’s held response before its timeout and require A to return `source: "llm"` with the validated text. Then send request C and require `source: "template"`, an unchanged mock request count, and `paused: true`.
- `picker.spec.ts`: "shows players, the guest and Add a player as big tiles and no gear" replaces the gear test; the sixty-character name test is replaced by "Add a player opens the animal grid with 72px tiles and hides taken animals" (criteria 1 to 3).
- `setup.spec.ts`: `profileBelowTheFold` and "opens the parent's profile form at the top of the page" become own-server tests on a 1280×500 viewport with eleven players, so a tile sits below the fold with the cap in place; the second becomes "opens Pick your animal at the top of the page after scrolling the picker". Keep the existing 1280×800 and 768×1024 fit checks. `docs/invariants.md` row F2 names this test and is updated in the build.
- `kid-phone-screens.spec.ts`: drop the `POST /api/parent/pin` call; seed four players by avatar; reword the "profile card" comment.
- `level-progress.spec.ts`, `result.spec.ts`, `save-conflict.spec.ts`, `save-error.spec.ts`, `layout.spec.ts`, `phone.spec.ts`, `tablet.spec.ts`, `ui-kit.spec.ts`: switch to `ensureProfile` or `freshProfile`; no behavior change.
- `kit.spec.ts`: remove the "Parent controls" row after the catalog is regenerated.
- `site/landing.spec.ts`: in the `site` project, check the `/#install` text no longer promises a PIN (criterion 18).
- `site/demo-play.spec.ts`: in the `site` project, keep the "Parent settings" absence check; add "Add a player" to the list of buttons that must be absent (criterion 18).

New specs

- `tests/e2e/first-run.spec.ts`: criteria 1, 2, 3, 4, 5 and 16 on an own server; for criterion 4, play as a level 3 guest with sounds off, create Fox and assert level 3 and sounds off, then create Owl in the same browser without changing guest settings and assert level 1 and sounds on; check the absence of Add with all twelve animals taken in its own twelve-player server test; criterion 5 checks every kid screen with one locator.
- `tests/e2e/migration.spec.ts`: builds a schema 1 database in a temp home by copying only `001-library.sql` into a temporary migrations directory and calling `migrate(db, path, directory)` from `src/server/db/migrate.ts`, so `schema_migrations` records version 1 before startup; insert two Fox profiles with ids `fox-1` and `fox-2`, names `Alice` and `Ben`, ages 7 and 9 respectively, a finished game whose `analysis_json` is a `gameReducer` state and whose `pgn` comes from `gameRecord`, a badge, and the four settings rows, including `parent-pin` with the exact synthetic hash value `test-pin-hash-123`, `onboarding-done=true` and `lan-enabled=true`; start the server and check criteria 6, 7 and 8. Read both the live database and `pawnpal.db.bak-1` with Node’s built-in `node:sqlite` (no sqlite3 executable or test-only source path): `PRAGMA table_info(profiles)` in the live database has neither `name` nor `age`, and a query for settings keys `parent-pin`, `onboarding-done` and `lan-enabled` returns no rows. In the backup, query the profiles by id and assert `fox-1` has `Alice`, 7 and `fox-2` has `Ben`, 9; query `parent-pin` and assert its value is exactly `test-pin-hash-123`.
- `tests/e2e/cli.spec.ts`: criteria 11, 12, 13, 14, 15 and 17, credential retention only at the same URL, and `remove --id` with two same-animal players, by spawning `bin/pawnpal.js` with a temp `PAWNPAL_HOME`; assert the printed hint text exactly, including the coach status line and remove hint in the `npx pawnpal` form. The pause line for criterion 17 counts occurrences of the exact line "The coach brain was too slow, so Pip is using built-in messages." once per server process. After each of the first and second failures the server child's output holds zero pause lines; after the third it holds exactly one, and still exactly one after the commands in `llm.spec.ts` steps (3) to (6); after a restart and three more failures the new server's output holds one line. It does not count the per-failure "Pawnpal coach used its built-in message" warnings. The test uses a `mockOpenAi` server on a loopback port that times out three times, driven by three valid `POST /api/coach/rephrase` bodies. Criterion 11, on an own server with the same mock: (1) run `pawnpal coach --url <mock> --model <name>` with `PAWNPAL_COACH_KEY` set to a synthetic value such as `pawnpal-test-key-7f3a`, and check that the mock received it in an `Authorization` header; (2) run bare `pawnpal coach` without the variable and collect stdout and stderr separately: together they contain the mock URL and the model name, and neither contains the synthetic key; (3) on this unpaused server, open the replay position in a tab and wait for its status fetch to report `enabled: true, paused: false`, leaving that tab open; (4) run `pawnpal coach --off`, expect exit code 0 and `GET /api/coach/status` with `enabled: false, paused: false`, then record the mock’s request count; (5) without refreshing the tab or returning to the picker, send a valid direct `POST /api/coach/rephrase` through the real API with an eligible fact built as in `llm.spec.ts` step (5), `mode: "explain"` and `templateText: "Your knight needs a safer spot."`. Require `source: "template"`, text exactly `"Your knight needs a safer spot."`, and no increase in the mock’s request count. Then play the recorded blunder in the already-open tab: the bubble shows `data-source="template"` and the count remains unchanged. The count is read after the command returns, so the command's own probe and test calls are never counted as gameplay. With `--lan`, request `GET /api/network` through the machine’s private IPv4 address and assert `showBanner: false` and `devices: []`; skip with a reason when no private IPv4 address exists. The manual real-device run covers that case and is recorded in the build PR.

Vitest suites that stay and must be updated without loosening: `src/server/library.test.ts` (drops `parentHeaders`) and `src/server/network.test.ts` (no PIN before the network route; `GET /network` shape). The new subcommand and per-run `--lan` checks live only in `tests/e2e/cli.spec.ts`; `src/server/cli.test.ts` changes only if an existing assertion breaks, and then it is updated without loosening. `src/server/parent/parent.test.ts` is deleted with the folder; its coach-route cases move next to the coach routes. `tests/unit/i18n-scan.test.ts` runs as is after the `parent.*` keys are removed. No unit test is added.

Manual, recorded in the build PR: a fresh machine reaches the first move within three minutes with the built-in coach; with Ollama running, `npx pawnpal coach` lists the models and `npx pawnpal coach --model <model>` with the small-tier model prints a model reply.

## Open questions

None. The questions on an age picker, `pawnpal remove` and the picker QR codes are decided in the scope and the acceptance criteria above.
