### Changed

- **Quieter owed-check stops:** when the turn-end owed check stops a controller's turn, it now asks for a reply of only a **Needs you:** numbered list of the owner's own steps, or a single "." when none is theirs, instead of "end the turn with no message" (which the app refuses, so a status paragraph went to the owner). Every other turn end, and the owner's own turn-end lines, are unchanged. The controller's design principles carry the same rule.
- **Hook pack reads a stop's text:** a Stop row's `context_contains` and `context_excludes` now check the reason a stop hands the agent; a turn end that does not stop is still checked by the line it shows the owner.
