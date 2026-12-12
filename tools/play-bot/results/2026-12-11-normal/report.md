# Play bot report

Games: 50

Configuration: `{"games":50,"parallel":3,"slowCpu":1,"effectiveSlowdown":1,"slowdownAfterRun":1,"seed":80,"maxMoves":60,"headed":false}`

Machine: darwin arm64, Node v24.7.0, Apple M4 Pro.

Seeded decisions repeat for identical positions; the app opponent has its own randomness.

Kid moves graded: 2922.

Grade latency: p50 140 ms, p95 858 ms, max 3336 ms. Slow grades: 81. App late flags on non-terminal moves: 77. Terminal moves skipped for silent-mistake: 2.

## Issues by kind

Slow grades and lost taps are counted, not bugs. After a lost tap the bot taps again, as a kid would; only a second failure is reported as stuck.

- silent-mistake: 0
- empty-hint: 0
- stuck: 0
- crash: 0
- disagreement: 0
- lost-tap: 0

## Levels

| Level | Games | Issues | Slow grades |
| ----- | ----: | -----: | ----------: |
| 1     |     7 |      0 |          10 |
| 2     |     7 |      0 |           6 |
| 3     |     6 |      0 |          11 |
| 4     |     6 |      0 |          10 |
| 5     |     6 |      0 |          17 |
| 6     |     6 |      0 |           5 |
| 7     |     6 |      0 |          14 |
| 8     |     6 |      0 |           8 |

## Games

- Game 1: level 1, w, checkmate
- Game 2: level 2, b, max moves
- Game 3: level 3, w, max moves
- Game 4: level 4, b, checkmate
- Game 5: level 5, w, max moves
- Game 6: level 6, b, checkmate
- Game 7: level 7, w, checkmate
- Game 8: level 8, b, checkmate
- Game 9: level 1, w, checkmate
- Game 10: level 2, b, checkmate
- Game 11: level 3, w, checkmate
- Game 12: level 4, b, checkmate
- Game 13: level 5, w, checkmate
- Game 14: level 6, b, checkmate
- Game 15: level 7, w, checkmate
- Game 16: level 8, b, checkmate
- Game 17: level 1, w, max moves
- Game 18: level 2, b, max moves
- Game 19: level 3, w, max moves
- Game 20: level 4, b, max moves
- Game 21: level 5, w, checkmate
- Game 22: level 6, b, max moves
- Game 23: level 7, w, max moves
- Game 24: level 8, b, checkmate
- Game 25: level 1, w, checkmate
- Game 26: level 2, b, checkmate
- Game 27: level 3, w, max moves
- Game 28: level 4, b, checkmate
- Game 29: level 5, w, max moves
- Game 30: level 6, b, max moves
- Game 31: level 7, w, checkmate
- Game 32: level 8, b, checkmate
- Game 33: level 1, w, max moves
- Game 34: level 2, b, max moves
- Game 35: level 3, w, max moves
- Game 36: level 4, b, max moves
- Game 37: level 5, w, checkmate
- Game 38: level 6, b, checkmate
- Game 39: level 7, w, checkmate
- Game 40: level 8, b, max moves
- Game 41: level 1, w, checkmate
- Game 42: level 2, b, max moves
- Game 43: level 3, w, max moves
- Game 44: level 4, b, max moves
- Game 45: level 5, w, checkmate
- Game 46: level 6, b, checkmate
- Game 47: level 7, w, checkmate
- Game 48: level 8, b, checkmate
- Game 49: level 1, w, max moves
- Game 50: level 2, b, max moves

## Issues

None recorded.
