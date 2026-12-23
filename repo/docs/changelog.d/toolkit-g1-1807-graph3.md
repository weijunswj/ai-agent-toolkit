### Fixed

- **Hook changes: more hidden node starts wait for the owner.** The check that decides whether a merge changes hook code now also counts, as starting node:
  - Lines whose quotes or redirects a shell reads another way: a double quote inside single quotes, an escaped redirect sign before `&`, bash 5.3's `${ command; }`, PowerShell's curly quotes, and a variable a quiet command sets.
  - Unquoted node text sent on by a redirect into a command, or by a group, `if` or loop piped into one.
  - An argument list held in a `const`, npx given a package version or a `-c` line, and a line or list the code changes before it runs.
  - A quoted node text whose call sets `env` or `stdio`, which may run it or keep it.
  - child_process handed on by a sequence, `await`, `yield`, a class field or a member set by a key.
- **Known gaps named:** code that runs what a quiet line printed (given to another call, as its `input`, or read back later) is listed as not followed, with the reason. No hook does this today.
