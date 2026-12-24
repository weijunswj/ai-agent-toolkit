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
   When the current copy does not verify, carry on as if no record were left, and close
   the record as carried on at once, in each state the recorded step can have left and a
   run without a record handles: the binding is right and the host lists no copy, or the
   version the record says was there before; the binding is missing and nothing of Toolkit
   is in the home, unless the record is at a rebind that had not bound its new source yet;
   a rebind's previous source, or another Toolkit folder that left the step, is still
   bound (moving it still needs the approved rebind); or the recorded add left a copy that
   fails its checks, or that misses a file this Toolkit folder has at the same version,
   which gets one fresh replacement and never a second in a row. A run that only asks for
   the approved rebind leaves the record as it was.
   Refuse everything else: a binding to a source the record does not name, or one that
   cannot be verified; one missing after a rebind took the old source away, or with
   leftover state; a list that cannot be read or names two copies; a copy without a
   plain `x.y.z` version, or that the record does not account for; a record that cannot
   be read while the copy does not verify; and, whatever the copy says, one that cannot
   be read and cannot be moved aside. A refusal makes no native or record change and
   names the next step, with the exact command where there is one, and says only what
   the record or this run's reading shows; the repair's own Toolkit-side writes may
   remain. A full setup run shows the refusal and its command too, written again from a
   listed reason and checked facts, and withholds the rest of the helper's output.
   `repo/tests/codex-setup-cut-off.test.cjs` cuts Codex setup off after each step.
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
