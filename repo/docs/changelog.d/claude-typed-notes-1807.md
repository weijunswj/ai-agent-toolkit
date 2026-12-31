### Fixed

- **A chat that can record no merge approval says so at once:** a merge line that was left out there, or words that may have been meant as one, now get the real reason and the ways that work, on Claude Code and on Codex. Before, some of these notes named a way to type it that could not count in that chat.
- **A reply with a file attached counts:** the app writes the file's path in front of its own reply mark, and Toolkit took the message for one that holds a comment, so a plain `merge 618` in it was left out.
- **The merge check asks in two more cases:** when it cannot tell for certain who typed a merge line, or whether the line was part of quoted code, the merge card asks.
- **"Your testing: None." means what the merge check means:** the owner's list and the check that keeps a task open until its test is done now read a pull request's `UAT:` line with the merge check's own reader, so a line in a comment or a block of code no longer counts.
- **A mistyped id no longer locks a waiting chat:** a parked planning or build chat is tied to a job only once its bind or push took, so the right id or branch still passes after a wrong one. An id that belongs to another gate is refused in plain words, with nothing written.
- **Quoted text is no order and no hand-over:** a `Job:` line counts only as plain text, and a `toolkit-return` block only where the reply shows it as its own, so an old one quoted in a block of code or a comment is passed over.
- **A missing Toolkit file is said:** the look for a lost merge approval says it could not check, and the lane setting reads as unreadable instead of as the default.
