### Fixed

- **The check that keeps agents out of Toolkit's folder stops six more kinds of Bash command,** each of which goes somewhere that can only be known once it runs:
  - A move to a value that the command sets again (`read S < x; cd "$S"`) or takes from a program (`S=$(...)`).
  - A system path that points somewhere else, such as `/proc/self/cwd` or `/dev/fd/3`.
  - A value with a wildcard in it (`S=in*; cat $S/x`).
  - A `cd` that names no folder and so goes home (`cd 2>/dev/null`).
  - On Windows, a step up out of a folder in the root (`cd /usr; cd ../c/Users`), which Git Bash keeps in a place of its own. On Linux and macOS only a folder in the root that is a link counts.
  - A move into, or a step up out of, a link that the command itself makes, moves or copies.
- **The refusal says what stopped the command and what to write instead,** such as quotes around a name that holds a wildcard.
- **Ordinary commands keep running:** a value set once, also by `export`, a loop over a plain list, a folder from `$(pwd)`, `$(mktemp -d)` or `$(git rev-parse --show-toplevel)`, and copying a folder and moving into the copy.
