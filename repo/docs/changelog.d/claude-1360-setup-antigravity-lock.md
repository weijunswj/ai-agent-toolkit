### Fixed

- Setup's writes to Toolkit's skill copies in Antigravity (the copy or remove answer, and the official n8n skills copy, whose record the session-start refresh shares) now take the same lock as the session-start refresh, so a session start in another app never copies or records alongside them. Setup waits up to 10 s for a refresh to finish; if the lock is still held, it says so, writes nothing there (the answer is not recorded either) and asks for setup to be run again. Before, an overlap could drop setup's record entries, so later runs treated Toolkit's own copies as hand copies.
- The session-start update report line for Antigravity skills names Antigravity once: "Antigravity skills: refreshed 2 of Toolkit's copies and removed 1 retired skill."
- The bridge doc's `remove toolkit` list names the Antigravity refresh stamp.
