### Fixed

- **`toolkit cleanup` keeps a held scrap that changes while it waits:** when a file in a scrap is still held, cleanup now checks the scrap again before each retry. If something wrote a new file or folder into it, changed a file in it, or it no longer passes the checks it passed before the delete (a link or a Git checkout appeared in it, for example), cleanup stops and lists it as kept with the reason, with whatever is left in it. Before, it checked once and then removed whatever was there when the hold ended.
- **The check for the old folder retry finds every form:** the test that stops scripts going back to `fs.rmSync`'s `maxRetries` option now also finds a quoted key, the shorthand `{ maxRetries }` and a key split across lines, and still ignores comments.
