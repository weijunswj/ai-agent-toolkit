### Added

- **Harness fence:** a new CI check, `repo/scripts/check-harness-fence.cjs`, fails when a generic file names a harness in code (a name, string, template or regular expression, or a code line of a PowerShell, shell or Python script) and names the file, line and term. Comments, model ids, harness adapters (files whose path names a harness, and hook entries the hook scope file lists under one harness), tests and third-party code are left alone. It runs beside the hook scope check in the validation gate.
- **Harness fence list:** `repo/contracts/harness-fence.json` records the 84 generic files that hold harness code today, each with its exact count, its reason and the issue that clears it. A count only goes down: a higher count fails naming the new lines, a lower one asks for the new number, and an entry for a file that no longer needs one is refused. The skip globs, model id pattern and data exceptions only narrow: a change to them that stops counting harness code the base counted fails, and one that covers only new text or a new file leaves a note for the reviewer. A broken list exits 2 with one line. Three kinds of data that name a harness but are not harness code (the personal-data guard's AI tool list, the plain-text check's Codex mode-name rule and a repository name) are permanent exceptions with their reasons.
- **OOP design playbook:** a "Harness fence" section says what fails, where the code goes instead and how to lower or move an allowlist entry.

### Changed

- **Hook scope vocabulary:** the harness names now include `opencode` and `antigravity`, so both checks read one list.
- **Correction to the 3.263.0 notes on the OOP design playbook:** the playbook leaves the text of docs, skills, playbooks and hook config alone, but scripts a skill ships are code and follow the policy; and the four plug-in kinds (host, store, GitHub transport, model route) are Toolkit's own case of the general rule that each plug-in kind gets an interface.
