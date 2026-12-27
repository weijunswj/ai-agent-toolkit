### Fixed

- **Two rare ways to hide a session launch or an issue close are refused again:** one in the words behind the script of `ash`, `fish` or `rbash` (`rbash -c '. f' a sh -c '...'`), also when Codex gives the command as a list of words, and one piped to a shell through `env -S 'tee f'` with two or more `>(...)`. A merge you approved inside such a script still counts.
- **Text piped through a shell's own script is followed to every program it writes to:** `echo '...' | sh -c 'tee' >(sh)` is refused like `echo '...' | tee >(sh)`.
