# 15: Play a friend online

**Depends on:** 03, 07, 11, 14

## Goal

A kid on one phone plays a kid on another phone from the hosted site, with no install and no account. A grown-up makes the invite. The friend opens the link or enters the code. During the game Pip stays quiet. Afterwards Pip reviews the kid's own moves, on that phone only.

This is a post-v1 addition to the hosted site. It changes nothing about the installed app: `npx pawnpal` still works offline, stores everything on the family computer, and makes no call to the friend server. The hosted site is the only place a friend game exists.

## Scope

**Entry.** The guest demo picker at `/play/` (spec 14) gains a "Play a friend" button under Play!. That button is the only entry. The installed app and the home-network tablet (spec 11) don't show the button: `capabilities.friends` is false on the npm backend.

**Play a friend (frame 1).** Pip cheering, the heading "Play a friend" and the line "Pick your animal. Your friend will see it, not your name." Nine animal tiles: Fox, Bear, Owl, Kitten, Snail, Lion, Dragon, Beaver, Penguin. Picking one enables "Invite a friend" (primary) and "I have a code" (ghost). Home goes back to the picker. The animal is the only identity in a friend game. There is no name, picture or profile.

**Grown-up check (frame 2).** Tapping Invite a friend opens "Grown-ups only" with the line "Invites go to another family. Ask a grown-up to answer." and a card with one multiplication question, such as "7 × 8 = ?", a two-digit answer slot and a number keypad. The question is drawn on the phone from the 6 to 9 times tables, so every answer has two digits. The second digit submits. A right answer goes on to the invite. A wrong answer clears the slot and keeps the same question, with no message and no lockout. Nothing is stored and nothing is sent: the server never learns whether the check ran. Back returns to Play a friend. The check is a speed bump that marks the step as a grown-up's and keeps a six-year-old from inviting strangers by accident. It is not a lock and it is not a PIN, and it has no dependence on parent mode, which spec 09 is losing.

**Share the invite (frame 3).** "Your invite is ready", a card with "Invite code" and the six digits in two groups of three, and "Share invite". Under it a quiet strip with the typing dots: "Waiting for your friend...". The X in the top corner is Cancel: it deletes the invite and returns to Play a friend. Share invite calls the Web Share API with the invite link and the text "Play chess with me on Pawnpal! Code 482 913" (digits vary). When `navigator.share` is missing, the button reads "Copy link" and puts the link on the clipboard, then reads "Copied" for two seconds, the way Copy command does on the landing page. The code is for reading out loud; the link is for sending. Both open the same game. One invite admits one friend and expires 24 hours after it was made. The invite link is `/play/?invite=<code>`.

**Friend opens the link (frame 4).** The friend's phone shows the versus row (the host's animal and name, "vs", a "?" avatar and "You"), the heading "Owl invited you to play chess!", the line "Pick your animal." and the nine tiles. "Join the game" joins and opens the board. There is no grown-up check on this side.

**Join with a code (frame 5).** "I have a code" opens "Type the code" with the line "Your friend's grown-up has it.", six code slots and the keypad. The sixth digit submits. A code that doesn't exist or has expired clears the slots and shows "That code didn't work. Check it with your friend." A used code shows "This invite was already used." Only failed tries count: after ten codes in a minute from one address that were wrong, used or expired, the server answers 429 to the next lookup or join and the screen shows "Too many tries. Wait a minute and try again." A good code never counts, so a friend who opens a good link is never limited. The code is entered with buttons only. The screen has no text field.

**Playing (frames 6, 7 and 10).** The game screen from spec 11 with the computer replaced by the friend. The host plays White. The opponent's animal and name sit in the top bar; the kid's animal and "Fox (you)" sit in the kid's row. The top bar has Mute sounds and no Give up icon: Give up moved into the strip. The coach strip becomes the friend strip: Pip's picture and a status line, "Your move!" on the kid's turn and "Owl is thinking..." on the friend's turn, then "½ Offer a draw" (secondary, full width) and "Give up" (ghost, centred). There is no Hint button, no grade, no nudge, no Try again and no Pip message during the game. Every move the kid plays is sent to the server and shown on the board at once. Every move the friend plays arrives through the server. Move, capture, check and game-end sounds follow spec 01 with the mute.

**Move timer.** Each move has 3 minutes. Time doesn't carry over. The server owns the clock: it stamps the start of every turn with its own time and sends the deadline with every state. In the last 30 seconds a ring appears around the avatar of the side to move, draining as the time runs out, with the remaining time as "0:24" next to the name. Before that nothing shows. There is no ticking and no sound at any point. The ring uses `--pp-sun-edge` on a `--pp-surface-sunken` track; it is calm, not a danger color.

**Time ran out (frame 9).** When a side runs out, the game ends. Both phones show the result screen: the versus row, the heading "Time ran out for Owl" (or "Time ran out for you"), the line "You win this game. Good playing, both of you!" (or "Owl wins this game. Good playing, both of you!"), Pip, "See your moves with Pip" (reward style), then "Play again" and "Home". Never "You lost".

**Draw offered (frame 8).** A player may offer a draw on their own turn, and then still plays their move. From the offer until it ends, the button on the offerer's phone reads "Draw offered" and is disabled, through the offerer's move and the friend's turn. The offer reaches the other player on their turn, once the offerer's move has arrived: it replaces the strip with the offerer's avatar, "Owl offers a draw", "Yes, it's a draw" (primary) and "Keep playing" (secondary). Accepting ends the game as a draw on both phones. Keep playing removes the offer. The offer also expires the moment the player it was made to moves instead of answering, and when the game ends for any reason. When that player's move and answer race, the first request the server handles wins. After a decline or an expiry, the offerer may offer again once they have made three more moves of their own; without the cooldown a kid could cover the friend's strip with an offer on every turn. Rule-based draws (stalemate, threefold, 50 moves, insufficient material) end the game by chess.js on the server without an offer.

**Give up.** Give up asks "Give up this game?" with "Yes, give up" and "Keep playing", as the resign flow does in spec 01. Giving up ends the game: the heading reads "You gave up" on this phone and "Owl gave up" on the other. A phone that closes the page has not given up; its clock keeps running and the game ends with Time ran out.

**Result headings and lines.** Each ending has a heading and the outcome line. Headings: "Checkmate!", "Time ran out for Owl", "Time ran out for you", "Owl gave up", "You gave up", "It's a draw". Lines: "You win this game. Good playing, both of you!", "Owl wins this game. Good playing, both of you!", and for draws "You both agreed. Good playing, both of you!" or the spec 01 draw texts for rule draws. The result line follows spec 10 read-aloud rules. The strip status lines are never read aloud.

**After the game.** "See your moves with Pip" opens the spec 07 review of this kid's moves, built from the analyses this phone made during the game. "Play again" returns the host to Play a friend with the same animal selected (a new invite, and so a new grown-up check) and the guest to Type the code. Home goes to the picker. Both clear the game from the phone.

**Pip's private review.** During the game each phone grades its own kid's moves with the analyst engine exactly as in spec 03, with the Pip output turned off: no bubble, no sound, no mark on the board, no Try again. The analyses live in `localStorage` with the game, so a reload keeps them. The review afterwards is spec 07 over those analyses. Nothing from the analyses is ever sent to the server or to the other phone, and the other phone never learns a grade. The opponent's moves are not graded. Friend games earn no stars or badges (open question).

**Reload and reconnect.** The phone keeps the game id, its player secret and its analyses in `localStorage` under the game id, and its URL is `/play/?game=<id>`. Reloading resumes the game from the server's state. Opening that URL on a phone with no secret for the game shows the picker. The event stream reconnects by itself; after every reconnect the phone fetches the state once. A move that didn't reach the server is sent again every 2 seconds with the same ply until the server answers. While the phone has had no server contact for 5 seconds, the status line reads "Reconnecting...".

**Privacy text.** The landing page privacy section gains these two strings, under `site.privacy.friends` and `site.privacy.friendsKeeps`:

- "Friend games use a small Pawnpal server to pass moves between the two phones. It receives each player's animal, the moves of the game and the usual request details such as IP address. It never receives a name, a game history or anything Pip says."
- "The server deletes a friend game within an hour after it ends, and every invite 24 hours after it was made."

The kid-facing screens carry the design's lines only: "Pick your animal. Your friend will see it, not your name." and "Invites go to another family. Ask a grown-up to answer."

**Landscape (frame 10).** The spec 11 landscape rule applies: the board on the left at the screen's height, the top bar, the friend strip and the kid's row on the right, with the right column scrolling when it must. The timer ring fits inside the top bar.

## Out of scope

- Accounts, names, pictures, chat, emoji reactions or any message channel between the phones.
- Saving friend games anywhere but on the two phones for the length of the game.
- Pip coaching, hints, grades, nudges or Try again during a friend game. Rephrasing by an LLM anywhere in friend play.
- Friend play from the installed app or the home-network tablet.
- Rematch inside one invite, more than one game per invite, spectators, a lobby, or matching with strangers.
- Clocks with carry-over, increments or settings. The 3-minute move limit is fixed.
- Stars, badges, streaks or rankings for friend games.
- Native push notifications or any way to reach a phone that closed the page.

## Design

**Where it runs.** Chess work stays in the browser, and the hosted site stays static pages. The one new server piece is the friend relay: a Hono module in `src/server/friends/` mounted at `/api/friends`. Locally and in tests it runs inside a Node process with an in-memory store. On the hosted site it runs as serverless functions on Vercel under `api/`, through `hono/vercel`, with a key-value store that supports expiry. Provider and store are owner decisions, listed in the open questions with a recommendation. The relay has no engine. It never grades a move and it never sees a grade. Stockfish stays the only source of grades, and it runs only on the two phones.

**Two modules, two seams.**

The relay is one deep module, `friendGame`, with pure functions over a `FriendRecord` and injected `now` and `random`:

```ts
createInvite(animal, deps) → FriendRecord
join(record, animal, deps) → FriendRecord
applyMove(record, { color, ply, uci }, deps) → FriendRecord          // chess.js legality, turn, ply, deadline
offerDraw / answerDraw(record, { color, ply, accept }, deps) → FriendRecord
resign(record, color, deps) → FriendRecord
claimTimeout(record, color, deps) → FriendRecord
view(record, color, deps) → GameView                                   // what one player may see
```

Every function returns a new record or throws a `FriendFault` with an HTTP status and a reason. The routes in `routes.ts` do nothing but validate the body with `jsonBody()` and a zod schema, look up the record, call one function, store the result and answer with `view()`. The interface a caller must know is small: a record in, a record out, time and randomness injected, and the invariants below.

The relay's store sits behind `FriendStore` with four methods: `get(gameId)`, `byCode(code)`, `put(record, expiresAt)`, `delete(gameId)`. It has two adapters, so the seam is real: `memoryStore.ts` for the Node process the tests and `bun run dev` use, and the hosted adapter for the key-value store the owner picks. The hosted adapter talks to the store over HTTPS with `fetch`, which needs no dependency if the store has a REST API; a client library would need approval. Rate limit counters live in the same store under a short expiry.

On the phone, `Backend` (spec 14) gains `friends: FriendsClient` and `capabilities.friends`. The browser adapter implements it with `fetch` and `EventSource` against the same origin. The npm adapter rejects every call and reports the capability false. Two adapters again, at a seam that already exists. Components reach the client through a hook in `src/web/friends/`, never directly.

**What the server stores.** One record per invite, from creation to deletion.

| Field | Content | Why |
|---|---|---|
| `gameId` | 128-bit random id | Key and URL |
| `code` | 6 digits | Join by code or link |
| `createdAt`, `expiresAt` | server time; `expiresAt` = `createdAt` + 24 h | Expiry |
| `status` | `waiting`, `playing`, `over` | |
| `players.w`, `players.b` | `{ animal, secretHash }`; the host is White | Identity is an animal; the secret is SHA-256 hashed with `node:crypto` |
| `moves` | UCI strings in order | The game; the FEN is derived with chess.js |
| `turnStartedAt` | server time of the last move or the join | The clock |
| `drawOffer` | `{ by, ply }` or absent | Cleared by a move from the other side, an answer, or the end of the game |
| `drawBlockedUntilPly.w`, `.b` | `moves.length + 6` when that side's offer is declined or expires; the side may offer again from that ply, three moves of its own later | Offer spam |
| `result` | `{ winner: 'w' \| 'b' \| 'draw', reason }` | |
| `endedAt` | server time | Deletion |
| `version` | counter, +1 on every change | Ordering |

Nothing else. No name, no IP in the record, no analysis, no user agent. Access logs are the host's and are covered by the privacy text. Deletion: the store's expiry is `expiresAt` while the game is waiting or playing, and `endedAt` + 1 hour once it is over. A game still unfinished at `expiresAt` is deleted; a phone that asks for it then is shown "That code didn't work." for invites and the picker for games. Cancel on the share screen deletes the record at once. Rate-limit counters are keyed by the minute and a salted SHA-256 hash of the requesting address, with a salt set once per deployment (an environment variable on the host, a random value per process in `scripts/serve-friends.mjs`), never by the raw address, and they expire after two minutes. The privacy text's "usual request details such as IP address" covers this; the hash leaves nothing that names an address.

**What the server sends.** Every answer is one `GameView`, the same shape on POST responses and on the event stream:

```ts
type GameView = {
  gameId: string; version: number;
  status: 'waiting' | 'playing' | 'over';
  you: 'w' | 'b'; animals: { w: Animal; b?: Animal };
  moves: string[]; fen: string; turn: 'w' | 'b';
  moveLimitMs: 180000; deadlineAt?: number; serverTime: number;
  drawOffer?: { by: 'w' | 'b' }; canOfferDraw: boolean;
  result?: { winner: 'w' | 'b' | 'draw'; reason: Ending | 'resign' | 'timeout' | 'agreed' };
};
```

`canOfferDraw` is true on your turn when the game is playing, no offer stands and `ply >= drawBlockedUntilPly[you]`. The phone shows "Owl offers a draw" when `drawOffer.by` is the other side and `turn` is you; until then the offerer's own phone shows "Draw offered" and the other phone shows the usual strip.

Snapshots, not deltas. A phone keeps the highest `version` it has seen and drops anything lower or equal, so a late POST response or a replayed stream event can't move the board backwards. `serverTime` lets the phone compute `deadlineAt - serverTime + localNow` and ignore its own clock's offset.

**Routes.** Bodies go through `jsonBody()` and zod. The player secret travels in the body for POSTs and in the query for the event stream, because `EventSource` can't set headers.

| Route | Body | Answers |
|---|---|---|
| `POST /api/friends/invites` | `{ animal }` | 201 `{ code, gameId, secret, view }` |
| `GET /api/friends/invites/:code` | | 200 `{ hostAnimal }`; 404 unknown or expired; 409 used; 429. A 404 or 409 counts one failure toward the rate limit; a 200 counts nothing |
| `POST /api/friends/invites/:code/cancel` | `{ secret }` | 204; 403 |
| `POST /api/friends/invites/:code/join` | `{ animal }` | 200 `{ gameId, secret, view }`; 404; 409 used; 429. A 404 or 409 counts one failure; a 200 counts nothing |
| `GET /api/friends/games/:id?secret=` | | 200 view; 403 |
| `GET /api/friends/games/:id/events?secret=` | | SSE, `id:` = version; honors `Last-Event-ID` |
| `POST /api/friends/games/:id/moves` | `{ secret, ply, uci }` | 200 view; 409 stale ply or not your turn, with the view; 422 illegal; 403 |
| `POST /api/friends/games/:id/draw` | `{ secret, ply, action: 'offer' \| 'accept' \| 'decline' }` | 200 view; 409 with the view when the ply is stale, an offer already stands, the cooldown holds, or there is no offer to answer |
| `POST /api/friends/games/:id/resign` | `{ secret }` | 200 view |
| `POST /api/friends/games/:id/timeout` | `{ secret }` | 200 view when the deadline has passed on the server's clock; 409 with the view otherwise |

The event stream re-reads the record once a second and emits a `state` event whenever `version` changed, then ends after the host's streaming limit. The phone reconnects and resumes from `Last-Event-ID`. A game never depends on a stream staying open: every state change is also the response to the POST that caused it, and the GET returns the current state.

**Server validation.** In this order, with the first failure answering: secret matches a player; status allows the action; `ply === moves.length` and `turn === color` for a move; chess.js accepts the move from the current FEN; `now <= deadlineAt + 2000`. The 2-second grace covers latency on a move sent at the last moment; it is the only grace, and it is the server's. A draw offer needs `ply === moves.length`, `turn === color`, no standing offer and `ply >= drawBlockedUntilPly[color]`. A draw answer needs `ply === moves.length` and a standing offer by the other side; because a move by that side changes `moves.length`, a move and an answer that race resolve to whichever the server handled first, and the other is 409 with the view. A decline clears the offer and sets the offerer's `drawBlockedUntilPly` to `moves.length + 6`. After a legal move the server clears a draw offer made to the mover, setting the offerer's `drawBlockedUntilPly` the same way, then runs chess.js end detection and sets `result` for checkmate, stalemate, threefold, the fifty-move rule and insufficient material. The animal must be one of the nine ids. The code must match `^\d{6}$`.

**Invariants.** These are the properties the tests check.

- P1 A move with a stale or future `ply`, or from the side not on move, leaves `moves`, `turn` and `version` unchanged and returns the current view.
- P2 A move already recorded at that ply with the same `uci` returns 200 and the current view, so a retry is harmless. A different `uci` at a recorded ply is 409.
- P3 An expired, used or deleted invite never admits a player, whatever the body.
- P4 A draw offer survives the offerer's own move and never survives a move by the side it was made to, a decline, an acceptance, or the end of the game. The offerer may not offer again until three more of their own moves are recorded.
- P5 Only the server decides a timeout. Both phones show the same winner and the same reason, and the loser's own late move is refused with the final view.
- P6 No request from a phone carries a name, an analysis, a grade or an engine line. The only bodies are the ones in the route table.
- P7 Every request a friend game makes is same-origin and under `/api/friends/`. The engine files load as in spec 14.
- P8 Illegal moves never reach `moves`. The FEN on both phones equals chess.js replaying `moves` from the start.

**Clock.** The clock starts for White when the guest joins, and for each side when the opponent's move is recorded. A host who leaves the share screen before the friend joins can run out on the first move; the guest then sees Time ran out for Owl. The phone counts down from the server's deadline using the offset from the last state. When its countdown passes the deadline by the grace, the waiting phone posts `timeout`; the server checks its own clock and either ends the game or returns the live view with the real remaining time, which the phone adopts. If both phones are offline when time runs out, the game ends at the first request that arrives afterwards. The ring shows when the remaining time is 30 s or less, on the avatar of the side to move, with the time as `m:ss`. Nothing plays a sound for the clock.

**Grown-up check.** The question is `a × b` with `a` and `b` drawn from 6, 7, 8 and 9 with `random`. The slot shows one placeholder per digit and submits on the second. The component holds the question in React state only. Both the question and the answer are visible in the DOM, so a test reads the question and computes the answer. A wrong answer clears the slot; the question stays.

**Code.** Six uniformly random digits from `random`. On collision with a live code the server draws again, up to ten times, then answers 503 and the phone shows "Something went wrong. Try again." The million-code space is a nuisance limit, not a secret. The threat model section says what protects the kid.

**Threats and failures.**

- *A stranger guesses a code.* Ten failed tries a minute per address across lookup and join: a 404 or 409 on either counts one, a success never counts, so a friend with a good link is never limited. Besides that, 404 for unknown and expired codes, 24-hour expiry, one join per invite. With a thousand live invites one phone needs about a hundred minutes for an expected hit, and what it wins is a chess game as an animal: no name, no text, no picture. The host can Give up, which ends the game.
- *A stolen invite link.* Whoever opens it first is the guest. Same bound as above: the link carries only the code. The host sees an animal they didn't expect and can end the game.
- *A friend who never opens it.* The host waits on the share screen and can Cancel. Left alone, the invite expires at 24 hours and is deleted.
- *One phone goes offline mid-game.* Its clock keeps running on the server. The other phone keeps its state and, once the deadline passes, claims the timeout. The offline phone, when it returns, fetches the final view and shows the result.
- *Both phones move at once.* Only the side on move can have a valid `ply`; the other move is 409 with the view (P1). The phone that sent it reverts its board.
- *Clock skew.* The phone never uses its own clock as truth. Offsets come from `serverTime`, and timeouts are decided on the server (P5).
- *A replayed or duplicated request.* Idempotent by `(gameId, ply, uci)` (P2). Versioned snapshots drop stale views.
- *The secret in the stream URL.* `EventSource` can't set headers, so the player secret rides in the event stream's query string, where access logs can record it. It guards one game that carries no name or text and dies within an hour of its end. The relay never logs query strings itself, and the host's access logs are covered by the privacy text.
- *A tampered client.* Can send only what the routes accept, as its own color, and chess.js refuses illegal moves (P8). It cannot see the other phone's grades, because they never leave that phone.

**Layout.** The friend screens use the spec 11 phone layout and the kit primitives. Target sizes: main buttons 56 px, secondary and icon buttons 48 px, keypad keys secondary size with 30 px digits, code slots 46×60, animal tiles at least 56 px tall in a 3-column grid. At 390×844 frame 6 fits without scrolling: board 374 px wide, strip fully visible. At 360×640 the page scrolls and every strip button is reachable. At 844×390 and 667×375 the board is a square of the viewport height minus 16 px (374 and 359), the right column starts 12 px right of the board, and the timer ring stays inside the top bar. At 768×1024 and 1280×800 the spec 11 tablet and desktop layout applies with the friend strip in the 240 px coach card's place and the board at or above 512 px. These are the sizes the other phone specs measure (spec 11 criterion 9) plus the two sizes every layout spec in the repository measures.

**Strings.** All under `friends.*` in `en.json`, except the two `site.privacy.*` lines. Strings the design shows are quoted above as the design shows them. Strings the design doesn't show are proposals and are marked in the open questions: the share text, Copy link and Copied, the four code-entry messages, Reconnecting..., Draw offered, the give-up confirmation, the result headings other than Time ran out, and the draw lines.

**Build sketch.** `src/shared/friends/types.ts` (`Animal`, `GameView`, `FriendRecord`), `src/server/friends/` (`friendGame.ts`, `routes.ts`, `schemas.ts`, `store.ts`, `memoryStore.ts`, `fault.ts`, later the hosted store adapter), `api/friends/[[...route]].ts` for Vercel, `src/web/friends/` (hook and client), the screens `FriendStartScreen`, `GrownUpCheck`, `ShareInvite`, `JoinScreen`, the friend strip in `GameScreen`, and `FriendResultScreen`. `scripts/serve-friends.mjs` serves `site-dist/` plus the relay from `dist/server/friends/` with the memory store, the way `scripts/serve-site.mjs` stands in for Vercel's static hosting. Prerequisites that need approval under AGENTS.md "Ask first": a hosted store and possibly its client, the rate-limit salt as a host environment variable, edits to `vercel.json` for the functions, and the `api/` directory in the Vercel build. The npm package `files` list doesn't change; the relay only ships in `dist/server` if the owner wants it there, and it is never mounted by `bin/pawnpal.js`.

## Acceptance criteria

1. On `/play/` the picker shows "Play a friend". The installed app at `/` and the home-network URL never show it.
2. Play a friend shows Pip, the two lines and nine animal tiles. Invite a friend and I have a code stay disabled until an animal is picked. Home returns to the picker.
3. Invite a friend opens Grown-ups only with a multiplication question from the 6 to 9 tables and a keypad with 1 to 9, 0 and Delete, and no text field. A wrong answer clears the slot and keeps the question. The right answer opens Your invite is ready. No request leaves the phone before the right answer.
4. Your invite is ready shows a six-digit code in two groups of three and "Waiting for your friend...". With `navigator.share` present, Share invite calls it with the invite link and the text containing the code. Without it, Copy link puts the link on the clipboard and reads Copied.
5. Cancel deletes the invite: a second phone opening the link sees "That code didn't work. Check it with your friend." and the server answers 404.
6. Opening the invite link on a second phone shows the host's animal, "Owl invited you to play chess!" and the tiles; Join the game opens the board on both phones, host as White with "Your move!", guest as Black with "Owl is thinking...". No grown-up check appears on the guest phone.
7. Entering the six digits on Type the code joins the same way on the sixth digit. A wrong code shows "That code didn't work. Check it with your friend." A used code shows "This invite was already used." An invite 24 hours old shows "That code didn't work." on the phone and 404 from the server.
8. After ten failed lookups or joins (404 or 409) in a minute from one address, the server answers 429 to the next lookup and join and the phone shows "Too many tries. Wait a minute and try again." Ten lookups of a good code in a minute count nothing, and the join after them succeeds.
9. A move on one phone appears on the other within 3 seconds on the local server, with the move sound. The FEN on both phones equals chess.js replaying the server's move list (P8).
10. The friend game screen has no Hint, no grade indicator, no coach bubble and no Try again at any point, including after a blunder.
11. A move posted with a stale ply, a future ply or from the side not on move is answered 409 with the current view and changes nothing (P1). Re-posting a recorded move returns 200 and the same view (P2). An illegal move is 422 and never appears in the move list.
12. With the dev clock advanced to 25 s before the deadline, the ring and "0:25" appear on the thinking side's avatar on both phones and nowhere else. Before the last 30 s neither phone shows a ring or a time. No audio element plays for the clock.
13. With the dev clock past the deadline plus the grace, both phones show "Time ran out for Owl" on the guest and "Time ran out for you" on the host, the same winner, and the server's view has `result.reason` `timeout` (P5). A move the host posts after that is 409 with the final view.
14. Offer a draw on your own turn reads "Draw offered", disabled, on your phone, and still does after your move. Once your move arrives, the other phone shows "Owl offers a draw" with Yes, it's a draw and Keep playing. Yes ends the game as "It's a draw" on both phones. Keep playing removes the offer on both. If the other side moves instead of answering, the offer is gone on both phones and `drawOffer` is absent from the server's view. A new offer by the same side before three more of its own moves is 409 (P4).
15. Give up asks for confirmation; confirming shows "You gave up" here and "Owl gave up" on the other phone, each with the matching outcome line.
16. Checkmate from a scripted sequence of moves shows "Checkmate!" with the winner's and loser's lines. A rule draw shows "It's a draw" with the spec 01 draw text.
17. Reloading either phone mid-game resumes the same position and turn, with the analyses kept. Opening the game URL in a fresh context shows the picker.
18. Every request during a friend game is same-origin and under `/api/friends/` or the spec 14 asset paths; no body contains an analysis, a grade, an engine line or the animal of the other side (P6, P7).
19. See your moves with Pip opens the spec 07 review of this phone's kid moves after a scripted game with one blunder. The other phone's review shows its own moves only. No request carries the analysis.
20. Play again returns the host to Play a friend with the animal selected and the guest to Type the code; the finished game is gone from `localStorage`. Home returns to the picker.
21. Layout at 390×844, 360×640, 844×390 and 667×375: the sizes in the Design section hold, nothing overlaps, there is no sideways scrolling, and at 844×390 and 667×375 the board side equals the viewport height minus 16 px within 2 px and the ring is inside the top bar. At 768×1024 and 1280×800 the board is at least 512 px and the friend strip sits in the coach column.
22. The landing page shows the two privacy strings, and `/play/` without `?invite=` or `?game=` makes no request to `/api/`.
23. The npm package's e2e suite doesn't change, `npm pack --dry-run` lists nothing from `api/` or `site-dist/`, and `node bin/pawnpal.js` answers 404 for `/api/friends/invites`.

## Test plan

A new `friends` project in `playwright.config.ts` runs `tests/e2e/friends/` against `http://127.0.0.1:4796`. Its web server is `node scripts/serve-friends.mjs site-dist --port 4796`, started after `bun run build` and `bun run build:site` the way the other projects are. The script serves the static site build and mounts the relay with the memory store, so the browser runs the production site build and the server runs the production relay module. Each test opens two browser contexts as two phones at phone viewports, one per player, and drives both. Specs reach states as a kid or a grown-up would, or through `page.request` with the secrets the screens obtained, and never stub `/api/friends/` with `page.route`. Browser APIs the headless browser lacks, `navigator.share` and the clipboard, get `addInitScript` stubs, as the voice specs do for `speechSynthesis`.

**Dev clock.** The relay takes `now` and `random` as dependencies, as every stateful helper in the repository does. `scripts/serve-friends.mjs` exposes `POST /api/friends/dev/clock` with `{ advanceMs }`, which shifts the `now` it injects, and `POST /api/friends/dev/next-code` with `{ code }`, which fixes the next invite code. Both live in the script, not in `src/`, so the production relay has no test-only path; they are the spec's equivalent of `?fen=` and the replay analyst. The phones follow the jump because every view carries `serverTime`. The 24-hour expiry and the 30-second ring are tested by advancing this clock, never by waiting. This is a new dev hook and needs the owner's nod.

- `start.spec.ts`: criteria 1, 2 and 22 (both site viewports and the npm server).
- `invite.spec.ts`: criteria 3, 4 and 5. Reads the question, answers wrong then right, checks the share payload with the stub and the clipboard without it.
- `join.spec.ts`: criteria 6 and 7, including the 24-hour expiry through the dev clock.
- `rate-limit.spec.ts`: criterion 8. Starts its own `serve-friends.mjs` on a free port, as `no-headers.spec.ts` does, so its ten failures can't trip other specs. Ten wrong codes then a 429 on a good one; on a fresh server, ten lookups of a good code then a join that succeeds.
- `play.spec.ts`: criteria 9, 10 and 11. Plays a short scripted sequence on both phones, then posts stale, future, duplicate and illegal moves with `page.request` and checks the move list and the view (P1, P2, P8).
- `clock.spec.ts`: criteria 12 and 13 at 390×844, plus the ring at 844×390 (P5).
- `draw.spec.ts`: criteria 14 and 15 (P4), from a king-and-pawn position reached by a scripted sequence.
- `result.spec.ts`: criteria 16 and 20, including the Pip voice stub for the result line.
- `resume.spec.ts`: criteria 17 and 18; records every request and body on both contexts (P6, P7).
- `review.spec.ts`: criterion 19, a scripted game where the host hangs a piece, then the review on each phone.
- `friend-layout.spec.ts`: criterion 21 at the six sizes, measuring element boxes.
- `tests/e2e/site/landing.spec.ts` (spec 14) gains the privacy strings check of criterion 22; the `default` project and `npm pack --dry-run` cover criterion 23.
- WebKit: the `tablet` project runs `friend-layout.spec.ts` at 390×844 and 844×390 when `PAWNPAL_E2E_WEBKIT=1`.

Regression scenarios, the shortest sequence that breaks each invariant:

- P1: host moves e2e4; guest posts `{ ply: 0, uci: 'e7e5' }`; expect 409 and `moves` still `['e2e4']`.
- P2: host posts `{ ply: 0, uci: 'e2e4' }` twice; second answer 200 with `version` unchanged. Then `{ ply: 0, uci: 'd2d4' }`: 409.
- P3: create an invite, join it, join again from a third context: 409. Advance 24 h on a fresh invite, join: 404.
- P4: host offers on their turn and moves; guest's strip shows the offer; guest moves instead of answering; the offer is gone on both phones and `drawOffer` is absent from the server's view. Host posts another offer on their next turn: 409 until six more plies are recorded.
- P5: advance 182 s with the host to move; guest shows Time ran out for Owl, host shows Time ran out for you, host's move is 409 with `result.reason` `timeout`.
- P6: post a move with an extra `analysis` field; zod rejects it with 400. No recorded body contains `grade`, `cp`, `pv` or `name`.

Manual checks after the first deploy:
- Two real phones, iPhone Safari and Android Chrome, on different networks: share through Messages, join by link and by code, play to a timeout, review on each.
- The hosted store deletes a finished game within an hour and an untouched invite after 24 hours.
- The event stream recovers after the host's streaming limit cuts it.

## Open questions

- Hosting and store. Recommended: Vercel Functions under `api/` through `hono/vercel`, so the site keeps one deploy from `vercel.json`, with a key-value store that has native expiry and a REST API reachable with `fetch` (Upstash Redis or the Vercel Marketplace equivalent). The alternative, a long-running Node host with WebSockets, gives simpler streaming but a second provider and deploy path. Transport: Server-Sent Events plus POST, built into Hono, is recommended over WebSockets because it needs no dependency and works on serverless functions. All three are the owner's call, and a store client would need approval under "Ask first".
- Streaming limits. The host caps how long a function may stream. The design assumes a stream can end at any time and the phone recovers; the owner should confirm the cap on the chosen plan and that the Hobby plan's non-commercial terms still fit (spec 14 asks the same).
- Whether the host should confirm the joiner before the game starts. The design has no such step. Recommended: no, because the joiner is only an animal and the host can Give up.
- Rematch. "Play again" currently means a new invite and a new grown-up check, honoring one game per invite. A rematch inside the same record with colors swapped would be friendlier and is one route away. Owner's call.
- Stars and badges. Recommended: none for friend games until the owner decides what a star means against a friend.
- The nine animals. Fox, Bear, Owl, Kitten and Penguin exist as avatar art (Kitten as `cat`); Snail, Lion, Dragon and Beaver need art through the avatar scripts, or the set shrinks to the existing avatars. Owner's call.
- The clock on the first move. The design doesn't say when White's clock starts. Recommended: at the join, so a host who left the share screen doesn't block the guest for ever.
- Proposed strings the design doesn't show: "Play chess with me on Pawnpal! Code 482 913", "Copy link", "Copied", "That code didn't work. Check it with your friend.", "This invite was already used.", "Too many tries. Wait a minute and try again.", "Something went wrong. Try again.", "Reconnecting...", "Draw offered", "Give up this game?", "Yes, give up", "Keep playing", "Checkmate!", "Owl gave up", "You gave up", "It's a draw", "You both agreed. Good playing, both of you!", "Time ran out for you", "Owl wins this game. Good playing, both of you!".
- The dev clock and next-code hooks in `scripts/serve-friends.mjs`.
- Whether "Type the code" should read "Enter the code", since kids never type. The design says Type.
