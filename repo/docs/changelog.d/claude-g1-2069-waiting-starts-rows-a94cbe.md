### Fixed

- **A gate outside a programme no longer clears another one's waiting start:** `Assignment: none` was read as an assignment id, so when one such gate started, every other refused start marked `none` stopped waiting and nothing named it again. `none` (any case) now counts as no id, as the launch check already reads it, and only the same title clears such a start.
- **The advice on being woken for a gate says what a refused idle notice means:** the app's answer "no idle subscription was made" names Remote Control among other cases, and was read as Remote Control stopping the notice. It comes from asking by the session's `local_` id. The line after a gate start now says the notice works with Remote Control on or off, to ask by the exact listed name (with its `[ref]` when two share the name), and to send the call again to the name after that answer.

### Changed

- **The turn-end check no longer says the app refuses every start outside the owner's turns:** it says the app may refuse them and names the one case the app allows, a side-sessions-event turn right after the owner's own turn (or after another such turn) for a step the owner asked for. The host contract says the same, and describes a waiting start as matched by its assignment id rather than by the whole line.
