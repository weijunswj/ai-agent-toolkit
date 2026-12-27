Title: A controller is always ready to be taken over

### Added

- **The controller's notes:** `toolkit-controller-notes.cjs` keeps what only the controller knows in one file of the private evidence store, so a new chat on any computer can take over at any time. `draft` prints the next version with the open questions, owner steps, builds and waiting session starts filled in, `save` stores it, and `status` shows its link, writer and age. Only the controller can save, at most 8 KB, and never a number of lanes, a path on a computer, a secret or personal data; each refusal names the line. An OK to merge is marked as one to ask again. It says saved only when the store's file holds that text; where another save got in first, it says whose text stands, where yours is and what to do next.
- **A reminder to save them:** the controller's turn end asks for a save when work landed two hours ago or more since the last one, or when the last one is over a day old. Several landings remind once.

### Changed

- **Controller takeover** prints the notes' link, writer and age, in the dry run and at the claim, and says when there are none or they could not be read.
- **The end of a takeover** lists the owner's own steps under "Needs you", so Toolkit keeps each one until it is done.
- **A very long controller chat** gets one line, that `controller takeover` in a new chat works at any time.

### Removed

- **Winding down:** there is no question, no quiet point and no stop on session starts any more when a chat grows long. Answers given before are not used.

### Fixed

- **A closed build's unsaved work stays named** until a finished look finds it on GitHub, also when the controller changes to a new chat in another folder. Where its folder is gone, the entry names the branch here that still holds the work, or the commit and branch to look for. `gone <assignment>` ends it when nothing is found; it is refused while the folder may still be there or a branch here holds the work, and the build is named again when its folder is back.
