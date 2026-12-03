### Changed

- **Quieter owed-check stops:** when the turn-end owed check stops a controller's turn, it now asks for a reply of only a **Needs you:** numbered list of the owner's own steps, or a single "." when none is theirs, instead of "end the turn with no message" (which the app refuses, so a status paragraph went to the owner). Every other turn end, and the owner's own turn-end lines, are unchanged. The controller's design principles carry the same rule.
- **Owner steps keep their own text:** in that reply, an owner step's needed text stays in its item as given (the merge summary before Toolkit's merge card, or an exact line a step gives), and a pull request landed under task auto-merge in that turn adds its one-line notice.
- **Hook pack reads a stop's text:** a Stop row's `context_contains` and `context_excludes` now check the reason a stop hands the agent; a turn end that does not stop is still checked by the line it shows the owner.
