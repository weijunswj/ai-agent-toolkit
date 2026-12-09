### Added

- **OOP by default principle:** the global Development Principles carry one new line: stateful or effectful code lives in owner objects behind interfaces, with dependencies passed in, and plug-ins (hosts, stores, transports) are adapters, never branches in shared code. It points to the OOP design playbook, which holds the full policy.

### Changed

- **Design policy has one home:** the gate rules' design policy is now a pointer to the OOP design playbook that keeps the review duty (check the actual state and effect owners and their dependency contracts, not class counts). The playbook says both rules point to it.
- **Harness fence move limit stated plainly:** the fence sees only the moves git pairs as a rename, so a copy (the original kept or trimmed), a merge into an existing file, or a move with about half the file rewritten or added is not seen as a move. The fence header, the playbook and this note say so. A file that held harness code at the base and is deleted now gets a note asking the reviewer to check where its code went; a copy whose original stays gets none.
- **Harness fence move advice:** a move into a skipped or unread path fails while the file held harness code at the base, even when the same change takes that code out. The error and the closing line now say to take the harness code out in an earlier change, then move the file.
