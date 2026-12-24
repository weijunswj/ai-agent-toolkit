### Fixed

- **The hook test pack reads time-outs rightly:** `run --against` no longer takes two real refusals about a hook's own time as proof ("exceeded the invocation deadline", "within the hook budget"), and no longer calls a crash inside a timer, a refusal that only names the program `timeout` or a command run through it or the push check's standing advice a time-out.
- **An answer its host refuses is proof of a bug:** an ask on Codex, a misspelt key or a refusal with no reason now counts in `run --against`, since only a hook's own code makes one. Half an answer, and exit code 2 with nothing on the error output, still do not.
- **A pass that rests on a time-out is named:** a hook pack run prints `TIME RAN OUT` for each case that passed only because its hook refused or asked when time or memory ran out. Rows about a time-out are left out.
- **The hook test pack sends no stop to a hook that has ended:** one that ended while its output was still held was sent a stop by its old process number, which Windows may have given to another program.
- **The Windows hook pack jobs have room again:** the times were measured again with the newest rows, two groups were over 90% of their time budget, and the families now run in twelve jobs. No budget changed.
