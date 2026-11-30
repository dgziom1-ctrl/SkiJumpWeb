# Telemark gameplay evaluation
Pinned upstream: https://github.com/visvaya/telemark/tree/9e81ddabdbab474d47a85df07f18bbc949f24ba4 (0.25.22).
The game served at the existing Render URL is a standalone Telemark build, not a combination of the old MIT simulation and GPL code. Multiplayer endpoints are disabled when Telemark is deployed. Old code remains MIT, backed up on backup-before-telemark. Telemark's own code is GPL-3.0-or-later; its source archive, build script, GPL text and font license are linked from the game. The only patch is the source-code link. The upstream project provides original hill loading from the user's own Dsj.exe, locally. No original EXE/DAT or replay archive is added. Upstream's pose table is derived from the executable; no independent clearance of third-party rights is asserted.
## Findings
- 70 Hz, float32, held buttons and summed signed-byte mouse delta per tick, direct body angle, distinct skis, energy balance, separate wind RNG, multi-frame takeoff, landing and fall states.
- Existing alpha: 120 Hz, spring/damping, event-driven controls, approximate aerodynamic model and terrain. No parameter tuning can reproduce these differences by itself.
- The upstream golden tests need private traces and original game/replay files; local CI skips them. Its public regression tests exercise synthetic states and determinism, not independent proof of DOS parity.
- Build runs the upstream simulation and game tests before publishing. No original game or golden trace has been supplied or independently tested.
- Built-in replays and ?diag are available; full angle/force debugging and multiplayer are deferred until the local feel is accepted.
## Rollback
Restore main from backup-before-telemark through a normal revert; restore Node requirements/build as part of revert. Old server and competition modules are retained; no other project changed.
