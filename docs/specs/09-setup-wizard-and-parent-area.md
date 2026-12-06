# 09: Setup wizard and parent area (removed)

**Replaced by:** [15](15-remove-parent-mode.md).

This spec defined a first-run wizard (welcome, parent PIN, first kid profile with a typed name, coach brain, done), a Parent settings area behind a 4-digit PIN (profiles, coach brain, play on other devices, data and export, change PIN), the server-side PIN gate and `pawnpal reset-pin`.

Pawnpal coaches kids and does not manage them for their parents, so spec 15 removed all of it. Where each job went:

| Job | Now |
|---|---|
| First run | The browser opens on "Who's playing?". A kid taps "Add a player" and picks an animal (spec 15, spec 06) |
| Profiles | Animals with no typed name or age. Created from the picker. Removed with `pawnpal remove <animal>` (spec 15) |
| Coach brain | `pawnpal coach` in the terminal (spec 15, spec 08) |
| Play on other devices | `pawnpal --lan` for one run (spec 15, spec 11) |
| Data and export | Download PGN on the History screen; `pawnpal reset`; the data folder is printed at startup (spec 15, spec 06) |
| PIN, Change PIN, `reset-pin` | Gone. There is no in-app gate |

The number is kept so older references resolve. Nothing new is specified here.
