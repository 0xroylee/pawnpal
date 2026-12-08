# 14: Hosted site

**Depends on:** 01, 03, 04, 10, 12

## Goal

A parent who hears about Pawnpal can read what it is, let their kid play a real game in the browser, and copy the install command. The pages are static. The one server-side piece is the friend relay that spec 16 defines, which passes moves between two phones and holds only the animals, the moves, hashed player secrets, ids and short-lived game metadata, deleted within an hour of a game's end (24 hours for an unused invite), plus one five-minute connection report per side and round (spec 18). It never holds a name, a grade, an analysis or a game history. There are no accounts and no sync, and the npm package stays the product.

## Scope

**Landing page at `/`**
- What Pawnpal is, who it's for, and what a kid gets.
- A Try the demo link to `/play/`.
- An install section (`#install`) with `npx pawnpal`, a Copy command button and the Node.js 22.13 requirement.
- A privacy section. The demo saves no games, it remembers only the guest's level, sound, read-aloud and language choices in the browser, and the host receives the usual request details such as IP address and browser. Two more lines cover friend games: what the relay receives and when it deletes a game (spec 16 has the exact strings).
- Credits and licenses with links to the source on GitHub, the GPL-3.0 text, `THIRD_PARTY_NOTICES`, the horsey license and the Nunito license. The site serves every license file itself.
- Strings live in `src/web/i18n/en.json` and `src/web/i18n/zh-Hans.json` under `site.*` and go through `t()` (spec 17). The i18n scan covers `site/`.

**Guest demo at `/play/`**
- The same app as the npm package, built from the same source with the browser backend.
- It opens on the color and level picker, with a Play a friend button under Play! (spec 16). There is no profile picker, Add a player, Back button or game history.
- Full games against Stockfish in the browser with grading, Pip, hints, Try again, stars and the post-game review.
- Pip uses the built-in wording. The demo has no coach model and never calls one.
- The demo saves no games. Like the npm guest, it keeps the level, sound, read-aloud and language choices in `localStorage` (spec 17).
- Home goes back to the color and level picker.
- The result screen offers Play again and a "Get Pawnpal for your computer" link to `/#install` in place of Home. It shows no save status.

**Hosting**
- Vercel, deployed by its Git integration from the root `vercel.json`. No GitHub workflow deploys the site.
- The friend relay runs as Vercel Functions under `api/` on the same deploy, through `hono/vercel`, with Upstash Redis as its store (owner decision of 2026-12-04, spec 16). Its three environment variables are set in Vercel, not in the repository. The pages stay static files.

## Out of scope

- Saving games or kid profiles in the browser, and any setting other than the level, sound, read-aloud and language choices (spec 17). The one exception is a friend game's own resume data and Pip analyses, which spec 16 keeps in `localStorage` under the game id.
- A coach model called from the browser.
- A service worker, offline play from the site, or installing the site as an app.
- Accounts, sync between computers, or any server-side storage beyond the friend relay's short-lived game records, its rate-limit counters and its five-minute connection-signal keys, short-lived keys beside them (specs 16 and 18).
- Analytics, beacons, remote fonts, CDNs or any request to another origin.

## Design

**Backend seam.** `src/web/backend/types.ts` defines `Backend`: `health`, `library`, `coach`, `network` and `capabilities`, with `friends` added by spec 16. `http.ts` holds the fetch code that used to live in `game/libraryClient.ts`. That module now re-exports from `backend/index.ts`, which picks a backend at build time from `import.meta.env.VITE_PAWNPAL_BACKEND`. Spec 15 removed `Backend.parent` and `parent/client.ts`. The npm build leaves it unset and gets `http.ts`. The site build sets it to `browser`.

`browser.ts` answers computer-demo calls to `health`, `library`, `coach`, `network` and `capabilities` without a network. `listProfiles` returns no profiles, the coach is disabled and the network banner is off. Every call the demo can't reach rejects. `capabilities.profiles` is false, and `App.tsx` uses it to start on the picker, skip the profile list, send Home to the picker and pass the install link to the result screen.

**Friend relay.** The site build is the only build where `capabilities.friends` is true. The browser backend implements `Backend.friends` with same-origin `fetch` and `EventSource` against `/api/friends/`; the npm backend rejects it. Spec 16 owns the relay, its routes and its tests. Nothing on the landing page or in a computer game against Stockfish calls it.

**Dev hooks.** `health()` in the browser backend reports `dev: true` only when `location.hostname` is `localhost`, `[::1]` or a `127.x.x.x` address. That keeps `?fen=` and the replay analyst available to end-to-end tests of the static build on this machine, the way `PAWNPAL_DEV=1` does for the npm server, and unreachable on the public host. The build is byte-identical for tests and production.

**Build.** `bun run build:site` runs `scripts/copy-engine.mjs` and then `vite build -c vite.site.config.ts`. The config builds from the repository root with two pages, `site/index.html` and `src/web/index.html`, and writes them to `site-dist/index.html` and `site-dist/play/index.html`. `public/` supplies the engine, icons and manifest, and the license plugin from `vite.config.ts` copies the license texts to `site-dist/licenses/`. `site-dist/` is git-ignored and outside the package `files` list.

**Headers.** `vercel.json` sets these on every path:
- `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`, so the browser is cross-origin isolated and `chooseBuild` picks the threaded `lite` engine. Safari doesn't support `credentialless`, and the site has no cross-origin subresources, so `require-corp` costs nothing.
- `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`.

Vite content-hashes everything under `/assets/`, which gets `Cache-Control: public, max-age=31536000, immutable`. The engine files under `/engine/bin/` keep their package names, so a Stockfish update can reuse a name. They get `Cache-Control: public, max-age=3600`, which limits a stale engine to an hour after a deploy. Versioned engine folders would need the engine path to change in the npm build too, so they wait until a cache problem shows up. HTML gets Vercel's default revalidation.

**Test server.** `scripts/serve-site.mjs` is a dependency-free static server for the `site` Playwright project. It reads the `headers` array from `vercel.json` and applies it the way Vercel does, so the specs test the production header config. It understands literal sources with `(.*)` groups and refuses any other pattern. `--no-headers` serves the same files without them. Like Vercel, it serves a folder's `index.html` for `/play` and `/play/`.

## Acceptance criteria

1. `/` shows the title, Try the demo and the install command `npx pawnpal`, with no sideways scrolling at 1280×800, 768×1024, 390×844, 360×640, 844×390 and 667×375. Try the demo and the install command fit inside their boxes; phone hero actions stack at full width, with the main action 56 px and secondary action and Copy command 48 px tall.
2. Copy command puts `npx pawnpal` on the clipboard.
3. Every license link in the credits returns its file from the site.
4. `/play/` opens on the color and level picker, with Play a friend, and with no profile picker, Add a player, Back button or game history. At the phone sizes the picker fits the width with Play! full width and 56 px tall.
5. With the headers, the demo runs the threaded `lite` engine and `crossOriginIsolated` is true. A kid move gets a grade and the computer replies.
6. Without the headers, the demo falls back to `lite-single` and still plays.
7. A recorded hanging-piece position makes Pip nudge and then explain with the built-in wording.
8. Giving up shows the stars, Play again and the install link, and no save status. Play again returns to the picker. The link opens the landing page at the install section. At the phone sizes the result actions stack at full width (review 56 px, Play again and the install link 48 px), nothing scrolls sideways, the card fits one screen at 390×844 and may scroll up and down at 360×640 and in landscape.
9. The landing page, the initial picker at `/play/` and a demo game against the computer make only same-origin requests and never request `/api/`. Only friend play (spec 16) requests `/api/friends/`, and only the routes in spec 16's route table (invite creation after the grown-up check, lookup, cancel, join, the game's state and stream, the game actions and the connection reports of spec 18), in the order spec 16 criterion 22 gives. Nothing requests anything else under `/api/`.
10. The served headers match `vercel.json` on HTML, hashed assets and engine files.
11. The installed app's behavior and its e2e suite don't change, and `npm pack --dry-run` lists nothing from `site-dist/`. Whether the inert relay in `dist/server` ships in the tarball is the owner's open question (spec 16, Build sketch).

## Test plan

The `site` project in `playwright.config.ts` runs `tests/e2e/site/` against `http://127.0.0.1:4797`. Its web server runs `bun run build:site` and then `scripts/serve-site.mjs`, so `bun run e2e` covers the site with no CI change.

- `landing.spec.ts`: criteria 1 to 3 and 9, including phone landing geometry and the two friend-game privacy strings (spec 16 criterion 22).
- `demo-play.spec.ts`: criteria 4, 5 and 9, including the phone picker.
- `no-headers.spec.ts`: criterion 6. It starts its own server with `--no-headers` on a free port.
- `demo-coach.spec.ts`: criteria 7 and 9, replaying `hanging-piece-7` through `?fen=` and the replay analyst.
- `demo-result.spec.ts`: criteria 8 and 9 at desktop, tablet and phone sizes, a phone checkmate win, and Home from a game.
- `headers.spec.ts`: criterion 10.
- The existing `default`, `no-coi` and `tablet` projects cover criterion 11, plus `npm pack --dry-run | grep -c site-dist`.
- Friend games run in their own `friends` project against `scripts/serve-friends.mjs`, which serves `site-dist/` plus the relay with its memory store. Spec 16 has the spec list.

Manual checks after the first deploy and after changes to `vercel.json`:
- `curl -I https://<domain>/play/` shows both isolation headers.
- `crossOriginIsolated` is true in Chrome, Firefox and Safari.
- An iPad on the site plays a full game on the threaded build.

## Open questions

- The domain. Vercel's Hobby plan is for non-commercial use, which also matches the horsey pieces' license. The friend relay adds Vercel Functions and an Upstash store to the same question (spec 16).
- `npx pawnpal` works once the package is on npm. Until then the install section points at a command that fails.
- Whether to add the manual checks above to `docs/release-checklist.md`. Editing it needs the owner's approval.
- The manifest's `start_url` is `/`, so a home-screen shortcut made from `/play/` opens the landing page. Installing the site as an app is out of scope until a later phase.
