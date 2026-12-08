### Fixed

- **The check for the old folder retry reads a parenthesised for-of binding:** the test that stops scripts going back to `fs.rmSync`'s `maxRetries` option now also reads a `/` right after the `of` of a for-of whose binding is in brackets (`for ((p) of /,/[Symbol.split](s))`) as a regex, as it already did after a plain, `[...]` or `{...}` binding. It still reads that `/` as a division when the binding is `await`, `yield` or `let` used as a plain name in a sloppy script; the test names that gap. No script has either shape.
