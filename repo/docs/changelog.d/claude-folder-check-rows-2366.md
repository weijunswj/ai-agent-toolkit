### Fixed

- **Toolkit's folder check no longer loses its place behind a move it does not see:** behind `$P`, `. ./f`, `popd` or `mapfile -C`, a chain of `cd`s counts as certain again only after a `cd` from the root, and a value that spells out a command (`P="cd .."; cd /usr && $P`) is read as that command.
