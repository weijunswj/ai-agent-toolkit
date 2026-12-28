### Fixed

- **The check that keeps agents out of Toolkit's folder stops six more kinds of Bash command,** each of which goes somewhere that can only be known once it runs:
  - A move to a value that the command sets again (`read S < x; cd "$S"`) or takes from a program (`S=$(...)`).
  - A system path that points somewhere else, such as `/proc/self/cwd` or `/dev/fd/3`.
  - A value with a wildcard in it (`S=in*; cat $S/x`).
  - A `cd` that names no folder and so goes home (`cd 2>/dev/null`).
  - A step up out of one of Git Bash's own folders (`cd /usr; cd ../c/Users`).
  - A move into, or a step up out of, a link that the command itself makes, moves or copies.
- **Ordinary commands keep running:** a value set once, a loop over a plain list, a folder from `$(pwd)`, `$(mktemp -d)` or `$(git rev-parse --show-toplevel)`, and copying a folder and moving into the copy.
