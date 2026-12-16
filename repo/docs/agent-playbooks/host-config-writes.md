# Host configuration writes

Applies to any Toolkit code that writes a host configuration, including Codex,
Claude Code and future OpenCode support, including native CLI commands that change those files. Read before changing a writer or its tests.

1. Derive value limits from the host's source or documentation. Cite that source
   beside the code and derive tests from it. Never assert that a value is valid
   without a source; record any missing source explicitly.
2. Back up the exact previous bytes before writing. After writing, verify that the
   host loads the effective configuration. On failure, automatically restore the
   backup, read it back and plainly report the failure, restoration and backup path.
   Keep concurrent edits safe. An unavailable host is **not verified**, never success.
   Claude Code settings currently get exact read-back and JSON parsing; this proves
   file integrity only. Do not start a paid Claude session for an automated check.
3. Setup decides from what it reads now. A record that an earlier run left for an
   unfinished step (a setup journal entry, a backup) is recovery evidence, never a
   lock: the host may have updated or reinstalled the plugin by itself since. Never
   replay the recorded step. Run only that host's own safe, Toolkit-side repair of
   the installed copy, read back again and carry on from that readback, keeping the
   record; move one that cannot be read aside before writing, never write over it.
   Refuse only when the binding is missing, changed or cannot be
   verified, or, unless the current copy already verifies, when the host lists
   no installed copy or one without a plain `x.y.z` version, the copy is older
   than the step asked for, the record names another source or no plain version
   or cannot be read, or the copy still fails after the repair; and, whatever the
   copy says, when a record that cannot be read cannot be moved aside. A refusal makes
   no native or record change;
   the repair's own Toolkit-side writes may remain.
   `repo/tests/setup-interrupted-update.test.cjs` checks
   this for every host setup supports; a new host adds its stubbed world under
   `repo/tests/support/interrupted-update/`.
4. G1 UAT must exercise every configuration-writing path with a real host restart
   and one successful turn. Include setup with **all recommended** in Codex Desktop,
   fully restart Codex, then complete one successful turn. Do the same in Claude
   Code. Test opt-outs, custom values, repair and removal paths when changed.
5. The G2 brief must explicitly check source-backed limits, post-write load checks,
   automatic rollback and leftover-record healing, plus the actual restart/turn UAT
   evidence in step 4.

Codex helper semantics: [configuration reference](https://learn.chatgpt.com/docs/config-file/config-reference)
and [subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents), read
2026-10-23. Codex CLI 0.164.0 additionally rejects a helper cap below 1 and accepts
only `chatgpt`, `codex`, `atlas` in a skill's product enum. These sources cover only V1 (`multi_agent`); they do not
establish V2 (`multi_agent_v2`) thread-count semantics, so keep that formula unchanged pending evidence.
