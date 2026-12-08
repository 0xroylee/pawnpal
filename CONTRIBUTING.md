# Contributing to Pawnpal

Use Bun 1.4.4 and Node.js 22.13 or newer. Install the locked dependencies, then start the local server and web development build.

```sh
bun install --frozen-lockfile
bun run dev
```

Run the same checks as CI before sending a change.

```sh
bun run typecheck
bun run lint
bun run check:native
bun run check:licenses
bun run test
bun run playwright install chromium
bun run build
bun run e2e
```

New behavior is proven with an e2e spec against the production build, not with a unit test. [Testing](AGENTS.md#testing) has the rule.

The package smoke test uses npm to install and run the tarball as a player would.

```sh
npm run smoke:package
```

On macOS, install the Playwright WebKit browser and run the `tablet` project with `PAWNPAL_E2E_WEBKIT=1`. For a release, also run the full difficulty calibration. [Calibration instructions](tools/calibrate/README.md)

## Add a chess detector

Start with a replay fixture in `tests/fixtures/coach/detectors.json` that records the position, the player’s move, and Stockfish’s fixed-depth lines. Include a position where the detector should stay quiet. Follow the public detector contract in `src/web/coach/detectors/`, register the detector in `index.ts`, and add the templates it uses to `src/web/i18n/en.json` and, with the same keys and placeholders, to `src/web/i18n/zh-Hans.json` (spec 17). Run the fixture and wording suites, then replay one of the fixtures in an e2e spec.

## Add a translation

Copy `src/web/i18n/en.json` with the new locale code, keep its keys and placeholders, and translate the values. Import it in `src/web/i18n/messages.ts` with the same two-way key check as `zh-Hans.json`, add the code to `Locale` and `AVAILABLE_LOCALES` in `src/web/i18n/locale.ts`, add its date tag in `src/web/i18n/dates.ts`, and add its picker label. Run the i18n scan and the coach wording tests. Pawnpal ships English and Simplified Chinese (spec 17).

If you change a shipping dependency, regenerate the bundled notices with `node scripts/check-licenses.mjs --write` and review the changes.
