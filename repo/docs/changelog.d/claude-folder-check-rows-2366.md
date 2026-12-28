### Fixed

- **Toolkit's folder check no longer loses its place behind a move it does not see:** behind `$P`, `. ./f`, `popd` or `mapfile -C`, a chain of `cd`s counts as certain again only after a `cd` from the root, and a value that spells out a command (`P="cd .."; cd /usr && $P`) is read as that command.
- **Everyday lines with a keyed list run again:** a list such as `H=([a]=1 [b]=2)` no longer stops a line because of values beside it that hold none of its items (`echo "$x/$y"`), or because one text with spaces reads many of them. A line near the limit is answered in about half the time.
- **Toolkit's folder check reads more spellings:** a copy with its folder joined to the option or its words in braces (`cp -at. x`, `cp -a {x,y} .`), a wildcard given by a loop's input, `printf -v` or `set`, a step up behind a wildcard near the root (`/v*/run/..`), and a script that a shell reads from `<<<`. Each is refused only where it may reach Toolkit's folder or a place nobody can know.
