### Added

- **One command writes a review verdict:** `repo/scripts/toolkit-gate-post.cjs verdict` turns the `## Verdict comment` section of a report saved in the evidence store into the whole comment (verdict line, route stamp, rows, counts, finding lines and report link) and prints the one command that posts it. It names every slip in one run, works the counts out from the finding lines, and refuses a finding written below the fields, where nobody would count it.
- **The same command stamps a build chat's pull request body:** `toolkit-gate-post.cjs body` puts in exactly one route stamp, the chat's own, in place of any older one, then runs the pull request body pre-flight. Run by a chat that is not a declared gate, it leaves the body's stamp lines as they are.
- **No check changes:** both ask today's own checks about the file and the exact command before printing it, and neither posts anything. Both write only a new file, so a saved report or draft is never written over.
- **The rules name the command:** the gate rules, the gates controller page, two playbooks and the Projects skill point to it, so a review brief names the command instead of spelling out the verdict form.
