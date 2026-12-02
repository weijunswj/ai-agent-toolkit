### Added

- **Setup waits by itself:** a governance setup step that reads Running (the first sweep drawing the parent issue, or step 5 waiting for the merge to read back) ends with one agent wait, `toolkit-governance.cjs setup --wait`. It looks again once a minute, for up to 15 minutes in all, and shows the first result that is not that step running, with every step setup passed on the way; at the limit it shows the step's stop line with the run link. The owner never types the command again. Toolkit permissions allow this exact line.

### Changed

- **Every step shows its line:** step 6 (Toolkit permissions) is said even when it has nothing to do ("Done: already up to date"), so setup never jumps from step 5 to step 7.
- **Step 5 says what is on:** on GitHub Free for a private repository it says the security settings are on and branch protection and rulesets are off, read from the same facts as the final table, and a setting held back (waiting for the controller's CI fix, for example) is said as waiting.
- **No Controller row:** the controller is not a part of the setup, so the final table and the summary no longer list it; while no controller holds the parent issue, one line under the table says "Next: type controller takeover in a new chat."
