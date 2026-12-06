# 06: Profiles and saved data

**Depends on:** 01. Changed by 15.

## Goal

Each kid has a profile, shown as an animal, that remembers their level, settings, stats and every game. It's stored in a local SQLite file that the parent can back up, and the games can be downloaded as PGN.

## Scope

**Storage**
- Built-in `node:sqlite` (`DatabaseSync`) at `${PAWNPAL_HOME:-~/.pawnpal}/pawnpal.db` with WAL mode on. On macOS and Linux the directory is created with permissions 0700.
- The CLI suppresses Node's `ExperimentalWarning` for `node:sqlite` only.
- The terminal prints the data folder at startup (spec 15).

**Migrations**
- Numbered SQL files in `src/server/db/migrations/`, applied in order at startup and tracked in `schema_migrations`. Forward-only.
- Before running a migration, the server copies the database to `pawnpal.db.bak-<fromVersion>`.
- `002-animal-players.sql` (spec 15) drops `name` and `age` from `profiles` and deletes the live PIN, onboarding and Wi-Fi rows from `settings`. The `pawnpal.db.bak-1` backup retains the PIN hash, names and settings.

**Schema**

```sql
profiles(id TEXT PRIMARY KEY, avatar TEXT NOT NULL,
         level INTEGER NOT NULL, voice_on INTEGER NOT NULL, sound_on INTEGER NOT NULL,
         try_again_on INTEGER NOT NULL, created_at TEXT, updated_at TEXT, deleted_at TEXT)
games(id TEXT PRIMARY KEY, profile_id TEXT REFERENCES profiles(id), level INTEGER, kid_color TEXT,
      status TEXT,            -- 'active' | 'finished' | 'aborted'
      result TEXT,            -- 'win' | 'loss' | 'draw'
      termination TEXT, pgn TEXT, analysis_json TEXT, stars INTEGER,
      started_at TEXT, ended_at TEXT)
badges(profile_id TEXT, badge_id TEXT, earned_at TEXT, game_id TEXT,
       PRIMARY KEY (profile_id, badge_id))
level_suggestions(id INTEGER PRIMARY KEY, profile_id TEXT, direction TEXT,
                  created_at TEXT, response TEXT)   -- 'accepted' | 'declined' | NULL
settings(key TEXT PRIMARY KEY, value TEXT)           -- LLM config
```

A profile has no name and no age. Its label is the animal's name from the language file. At most one live profile per animal is created through the API, so API creation is bounded by the twelve animals; profiles migrated from schema 1 may share one, and the picker numbers them ("Fox", "Fox 2"). Migrated duplicates can make the live profile count exceed the number of occupied animals; Add is hidden only when no animal is free.

**API** (JSON, validated with zod). No route needs a cookie or a PIN (spec 15).
- `GET /api/profiles`, `POST /api/profiles` with `{ avatar, level?, soundOn?, voiceOn? }`. Creating a profile with an animal that a live profile already uses returns 409. There is no edit or delete route; `pawnpal remove <animal>` (spec 15) deletes a profile from the terminal.
- `PATCH /api/profiles/:id/preferences` changes `soundOn` and `voiceOn` and returns a Profile without `name` or `age`.
- `POST /api/games` starts a game and returns its id. It records the chosen level on the profile.
- `PUT /api/games/:id` autosaves after every move (PGN + analysis).
- `POST /api/games/:id/finish` records the result.
- `GET /api/profiles/:id/games?limit&cursor`, `GET /api/games/:id`.
- `GET /api/profiles/:id/stats` returns games and win/loss/draw per level, plus blunders per game for the last 10 games.
- `GET /api/profiles/:id/export` returns one `.pgn` file of all finished games, with headers `Event "pawnpal"`, player names (the kid's animal with a capital letter, such as `Fox`, or "pawnpal Level N"), `Result`, `Date` and a custom `[PawnpalLevel "N"]`.
- `GET /api/profiles/:id/suggestion` returns the pending level suggestion or null. `POST /api/profiles/:id/suggestion` records accept or decline and returns a Profile without `name` or `age`. Accepting updates the profile's level.

**Screens**
- "Who's playing?" picker with built-in SVG avatars (12 animals): one tile per profile, an "Add a player" tile and a "Play as guest" tile. "Add a player" is hidden when every animal is taken.
- "Pick your animal": a grid of the free animals. Tapping one creates the profile and opens the setup screen. No name, no age, no text field.
- "Continue your game?" when the profile has an active game.
- The History screen lists games, stats and badges, and has a Download PGN link to the export route.

**Level suggestions**
- 3 wins in a row at the current level → suggest one level up.
- 4 losses in a row → suggest one level down.
- Draws don't count either way.
- After a decline, there's no new suggestion until another full streak.
- The level never changes without a tap.

**Migration from localStorage.** Sound and level settings from specs 01–02 move into the first profile the browser creates. Each later profile starts at level 1 with sound on, regardless of the guest settings.

## Out of scope

Cloud sync, importing games, multiple households, typed names and ages (spec 15), any gate in front of profiles (spec 15).

## Acceptance criteria

1. The first start creates the directory and database and runs all migrations. The second start does nothing.
2. `PAWNPAL_HOME=/tmp/x` puts the database in `/tmp/x`.
3. If a migration fails, the backup file remains and the server exits with a message naming the migration.
4. Kill the server mid-game and restart it: "Continue your game?" restores the exact position and analyses.
5. The export file parses with chess.js `loadPgn` for every game in it, and it downloads with no cookie.
6. The suggestion rules fire exactly as described (table test).
7. `pawnpal remove <animal>` (spec 15) removes the profile with its games and badges, and it is gone from the picker on the next load.
8. The production dependency tree has no native modules (CI fails if it finds `binding.gyp` or a prebuilt binary).
9. `POST /api/profiles` with an animal that a live profile already uses returns 409, and the animal grid does not offer it.

## Test plan

- **Unit:** repository functions against a database in a temp directory; migration runner including the failure path; suggestion logic.
- **API:** route tests with Hono's `app.request()`.
- **End-to-end:** add a player, play a few moves, reload the page, continue the game, finish it, find it in history, download the PGN. Spec 15 covers the upgrade from schema 1.

## Open questions

- None. The data folder is printed in the terminal (spec 15) instead of a "show data folder" button.
