### Fixed

- **An update check that runs out of time is no longer called a failure:** on a computer at full load, a Toolkit check can reach its time limit before it finishes. The update report and the session line now say it ran out of time and that Toolkit tries again at the next start; no window opens and the owner is not asked to act. Only when the same check runs out of time at three session starts in a row, over at least an hour, does the report open once and ask. A check that failed, or that printed a failure before its limit, is still reported as a failure, and an earlier problem that is still open is still named first.
- **An error code stays readable when a path is hidden:** a message such as `spawnSync <private-path> ETIMEDOUT` keeps its code, which the hidden path used to take with it.
- **The Codex quick screen reads a command as the shell reader does:** with a safety check that never finishes loading, these commands ran unchecked after they spent the reader's brace limit and are now refused:
  - a quote mark left open on the line that opens a heredoc;
  - a `#` right after `}`;
  - a quote mark after a backtick that closes nothing;
  - quotes left open inside a nested `$(...)`;
  - quoted braces in a word that also has unquoted ones, and a very long run of escaped braces.
