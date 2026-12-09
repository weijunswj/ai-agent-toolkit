### Fixed

- **Harness fence reads multi-line strings:** a line inside a PowerShell here-string, a shell heredoc or a Python triple-quoted string is read as text, so a harness name there after a `#` now counts; real comments around it still do not.
- **Harness fence follows moves:** a generic file that held harness code fails when it moves into a test, third-party or other skipped path, or to a file the check does not read; moved to an adapter path, it passes with a note for the reviewer. The closing advice no longer reads as "rename the file".
- **Harness fence settings check:** a skip glob added over old code edited to look new, or over a file moved with `from`, now fails the same as over unchanged code.
- **One base lookup:** the harness fence, the hook scope check, the whitespace check and the skill portability audit find the commit to compare with through one shared helper, `repo/scripts/toolkit-diff-base.cjs`, and say the same thing when it is missing.
