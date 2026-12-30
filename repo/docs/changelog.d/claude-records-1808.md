### Fixed

- **An owner record with a blank line under its topic is read.** A comment with blank lines between its topic and the `---` ended no wait and could not be named in an answer. It now counts at the turn end, in the refresh and in `dispose`. How comments are grouped by topic is unchanged.
- **A request written like a record ends no wait.** After `OWNER-DECISION` (or `SCOPE-CONFIRMED`), its bracket and any `SUPERSEDES=<ID>` comes a colon, a full stop or the end of the line. Any other word there, a question, or a topic that ends in `:` or `?` makes it no record; a question quoted beside its answer is fine.
- **An answer comes back once the very record it names is replaced.** An answered `READY_TO_CLOSE` or `BLOCKER_WHOLE_TASK` looked at the newest record, or only at records of the same series. It now follows the record its reason names, also when that is replaced on another task the refresh reads, and any other record named beside it that is replaced later. `dispose` refuses a `READY_TO_CLOSE` answer that rests on a replaced record.
- **The reconciler skill names the eleven findings whose answer stands until a new report.**
