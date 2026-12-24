### Fixed

- **A governed rules file damaged by a power cut is no longer given as the rules:** a file with zero bytes in it counts as unreadable, as a missing or empty one does. A chat that has good rules keeps them, and one that needs them is told of the repair. A file cut short with nothing in place of the rest still reads as whole.
- **`toolkit governance status` says when the governed rules file cannot be read:** for a missing, empty or damaged file it says so and names `setup toolkit`, by the same check a new chat uses. Before, it named an empty or damaged file as the one to read. With `--json` the field is now `governed_rules_unreadable` (was `governed_rules_missing`).
- **The hook test pack reads more Codex answers as Codex does:** a choice written as an object, an answer's own part written as a list, more than 127 objects and lists inside each other, half an emoji in a field that is given again, and the words of a stop.
- **The hook test pack can fill a file with zero bytes:** the new `zero-file` fault shows what a hook does after a power cut.
