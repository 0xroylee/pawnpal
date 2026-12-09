# Pawnpal 0.1.0 release preparation

This is a local release candidate, not a published release. The base is `e5d43523838cf69a2ba969ee74c9dd81f9551e25`, the successful main CI commit for PR #78. The follow-up changes are on `fix/release-followups-77`. No tag, commit, push, or npm publication is part of this preparation.

## Candidate contents

- Correct visible promotion-fork messages in English and Simplified Chinese, with recorded queen and knight underpromotion regressions. Preserve the legacy LLM reference and benchmark.
- Reserve English review voice-control space before voices arrive. Measure stable navigation on desktop, tablet, and phones.
- Pin signal cadence and retirement to exact manual ticks in the test instrumentation, addressing #67 without production signal changes.
- Remove obsolete parent-screen and PIN specimens from current design guidance. Historical specs remain intact.
- Add proposed specs 20 and 21. Neither training nor LLM retirement is implemented.

`CHANGELOG.md` contains the proposed first-release notes. The package remains version 0.1.0 with its existing file allowlist and dependencies.

## Verification and publication boundary

Run `bun run typecheck`, `bun run lint`, `bun run test`, and `bun run build && bun run e2e`. Add the WebKit tablet and friend projects, focused signal load repeats, and deliberate deadline-skip probes in a disposable checkout. Record actual results in the delivery evidence.

Run `bun run check:native`, `bun run check:licenses`, `bun run check:pack`, and `npm run smoke:package`. The last command is the repository's sanctioned npm installation smoke test. Confirm that the packed executable starts, `/api/health` returns the package version, and SIGINT exits cleanly. Measure the complete package against the existing 20,000,000-byte unpacked limit.

Before tagging, review the exact candidate tree and run its CI on Linux, macOS, and Windows, including Node 22 and 24. Passing main CI on the base does not verify these uncommitted changes. Keep the existing publishing workflow unchanged. Establish npm publication access separately; do not read or print secrets during preparation.

## Outstanding release checks

The [release checklist](release-checklist.md) still has unchecked physical-device and fresh-machine checks. Do not mark them complete from browser emulation or a local tarball smoke test.

- Fresh Mac and Windows: reach the first move from the documented command within three minutes.
- Physical iPad: Wi-Fi QR connection, full game, engine and grading timing, read-aloud, and Add to Home Screen.
- Hosted deployment: isolation headers and threaded engine in Chrome, Firefox, Safari, and on a physical iPad.
- Verify npm publishing access and provenance, then obtain the separate decision to tag and publish. The npm registry returned 404 for `pawnpal` during preparation on 2026-12-09; that does not prove publishing ownership or access.

The current `src/web/sound/readAloud.ts` uses browser Web Speech voices and a pitch of 1.1, while the agent guide specifies pinned Bella clips at their original pitch. This pre-existing discrepancy is outside the layout correction. Resolve it before asserting that the release meets the fixed-voice requirement. Missing clips must remain silent under the guide.

## Issue and workspace housekeeping

PR #68 delivered #65's P9 contact and P2 sample/retry checks. The separately tracked first-eligible-tick gap is #67. Close #65 as delivered with that distinction; keep #67 and #77 open until their local corrections are delivered.

The optional advisories from #65 remain deferred: signal-present name-width measurements, the P4 preceding-frame assertion, exact Chinese mate wording, tighter About exclusions, and correcting the spec 16 description of API-only tests. None is silently included in #65's completion claim.

For cleanup, require a clean working tree, no running agent, and ancestry or patch-equivalence evidence that its commits are delivered. Preserve this conversation, the candidate checkout, dirty worktrees, unmatched commits, the source checkout, and all run records. Remove worktrees through Paseo when it owns them; do not force removal or delete branches.
