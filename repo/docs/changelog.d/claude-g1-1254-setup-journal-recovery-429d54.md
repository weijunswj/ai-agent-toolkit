### Fixed

- **Codex setup record kept:** when Codex setup's record of its steps cannot be read and the installed Toolkit copy verifies, setup now moves that file aside, byte for byte, and says where, instead of writing over it. If it cannot be moved, setup stops and changes nothing. A record file that holds valid JSON but no record counts as unreadable too, where setup used to carry on as if there were none. `remove toolkit` lists the files moved aside and keeps them.
