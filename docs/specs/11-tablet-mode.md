# 11: Tablet and phone layout (home network)

**Depends on:** 01. Changed by 15: the `--lan` flag is the only switch.

## Goal

A kid can play on a tablet in the house, against the same profiles, without the parent setting up anything beyond one switch and a QR code scan.

## Scope

**Turning it on**
- `npx pawnpal --lan` makes the server listen on `0.0.0.0` instead of `127.0.0.1` for this run. Nothing is stored, and no route turns it on or off (spec 15).
- While it's on, a banner on the computer's picker reads "Other devices on your Wi-Fi can open pawnpal." and lists the addresses with a QR code each.

**Showing the address**
- `GET /api/network` returns the URL for each private IPv4 address of the active network interfaces, with a QR code (`qrcode` package, MIT), to loopback clients while Wi-Fi access is on. The picker banner shows them.
- The terminal prints the same URLs at startup, each followed by a QR code drawn with the same package's terminal renderer.

**Network safety**
- Only loopback and private-range clients are accepted: `10/8`, `172.16/12`, `192.168/16`, `169.254/16`, `fc00::/7`, `fe80::/10`. Others get 403.
- The `Host` header must be `localhost`, `127.0.0.1`, `[::1]` or one of the machine's LAN addresses with the right port. This blocks DNS-rebinding attacks.
- No HTTP route changes household configuration (coach settings, Wi-Fi access), deletes a profile or resets data. Kid preferences and a player’s level remain writable through kid routes. The person at the terminal is trusted (spec 15).

**Engine on tablets.** Over plain http on the LAN, `crossOriginIsolated` is false, so the single-threaded lite build loads (the fallback from spec 01). Levels (02) and grading (03) must meet their timing targets on it.

**Touch and layout**
- Tap-to-move is the main input on touch devices, and drag also works.
- `touch-action: none` on the board, so dragging a piece doesn't scroll or zoom the page.
- Buttons are at least 44×44 px. Nothing is hover-only.
- At 768 px wide and above:
  - landscape: board on the left, coach on the right
  - portrait: board on top, coach below
- On tablets and desktops, the quiet coach is a 240px card showing Pip and the current status.
- Phones (under 600 px wide, or landscape at most 500 px tall) get their own layout: main buttons 56 px, secondary and icon buttons 48 px, button text 20 px, coach text 24 px; primary actions and their secondary actions stack at full width; the board fills the width in portrait; the opponent sits in the top bar; while Pip explains, nudges or reveals, his card takes the place of the kid’s row (Hint waits for Pip); with nothing to say Pip is a compact strip; on a short phone the page scrolls so the whole card is in view and jumps instead of sliding under reduced motion; once the kid scrolls (touch, wheel or keyboard), pending automatic scrolling for the current message or clear is dropped, a pending step does nothing if the page is no longer a phone page when its timer fires, and a later rewording of the same message may scroll again; once the result card shows, Pip’s later messages and clears (such as praise for the final move ending) don’t scroll the page; landscape puts the board on the left, limited by screen height and the space needed for the right column; the top bar, coach and kid’s row sit on the right, with vertical scrolling when needed. The picker uses two columns. Setup places colors in a 2+1 arrangement, levels in two columns, Pip above the hello bubble, and Play! at full width. Continue game and Start a new game stack. The review shows the board, legend and Pip’s line, with Previous/Next sharing a row at 56 px. The result card keeps its single column: the main action is 56 px and full width, Play again and Home 48 px and full width under it; a three-badge checkmate win fits one screen at 390×844; at 360×640 and in landscape the page scrolls up and down, never sideways.

**Home screen app.** A web app manifest and icons, so "Add to Home Screen" on an iPad opens pawnpal full screen. There's no service worker or offline mode, because the computer's server must be running anyway.

## Out of scope

HTTPS on the LAN, internet access from outside the home, offline play on the tablet.

## Acceptance criteria

1. Without the flag, the server only answers on `127.0.0.1`, even when an earlier run used `--lan`.
2. With the flag, another device on the LAN can load the app from the printed URL, the terminal QR code or the picker banner's QR code.
3. A request from a public IP (simulated) gets 403. A request with a foreign `Host` header gets 403.
4. `GET /api/network` from a LAN device returns `showBanner: false` and `devices: []`; the tablet shows no banner.
5. On the tablet, the engine runs the lite build. Grading meets spec 03's target, and each level meets spec 02's 1 s target, on an iPad from 2020 or later (manual check).
6. Pieces can be moved by tap and by drag on touch without the page scrolling (Playwright WebKit with touch emulation).
7. Landscape and portrait layouts render correctly at 768×1024 and 1024×768 (screenshot tests).
8. Removed by spec 15: there is no toggle. Stopping the server and starting it without `--lan` is the way back to `127.0.0.1`.
9. Chrome measures phone game targets at 360×640, 390×844, 844×390 and 667×375, compact landscape game states, portrait review at 390×844 and landscape review at 844×390 and 667×375, and the result card at 390×844, 360×640, 844×390 and 667×375. WebKit checks a restored nudge and reveal at 360×640, game rotation to 667×375, review at 360×640 with rotation to both landscape sizes, and the result card at 360×640 with rotation to 667×375. Full game-state geometry and all target sizes in WebKit, and a direct explain or praise kid-row case, remain unmeasured.

## Test plan

- **Unit:** client IP filter, Host header check, LAN address listing.
- **End-to-end:** Playwright WebKit with touch emulation at tablet sizes; screenshot comparisons for both orientations; `--lan` applying to one run only (spec 15's `tests/e2e/cli.spec.ts`).
- **End-to-end:** `tests/e2e/phone.spec.ts` (Chrome) and the phone cases in `tablet.spec.ts` (WebKit); measurements, no screenshots.
- **Manual:** a real iPad on home Wi-Fi: QR scan, play a full game, Add to Home Screen.

## Open questions

- None. Spec 15 prints a QR code in the terminal with the existing `qrcode` dependency; no `qrcode-terminal`.
