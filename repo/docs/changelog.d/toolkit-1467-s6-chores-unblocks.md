### Changed

- **Controller chores never take a lane:** a task whose next step is the controller's own (a merge due, a returned gate, a quiet gate to confirm, a free-text note to rewrite, rows to tick after a merge, a close) holds no lane and is never the free-lane pick. `show --queue` and the free-lane finding list such tasks as the controller's to-do now. One shared function decides chore or lane work, so every check reads it the same way. A task whose G2 PASS lists Lows or open Mediums reads `Fix due`, the builder's lane work, not a merge due, on the board and in `show --queue`, which reads the open pull requests' G2 verdicts live (and says so when it could not); a single-task or holder's reconcile reads them too, so it never redraws another task's fix due as a merge due; a held task with a quiet gate reads `On hold`, not a chore.

### Added

- **Unblocks seen at the next turn:** at the controller's turn end, the owed check reads live, in one request, the prerequisites of the tasks waiting only on another task closing or a pull request merging. A task whose prerequisites all cleared since the last sweep is named first for the next free lane, instead of waiting for the sweep. That read shares one deadline with the turn end's re-check of the parent, so the live reads stay well inside the hook's time limit.
