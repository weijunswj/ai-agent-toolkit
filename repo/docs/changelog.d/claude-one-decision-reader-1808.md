### Fixed

- **Every list of decisions reads the owner's record as a wait for it does.** The handover file, a task's page (its newest decision, and the finished page's list), the trace listing and `rows` now show each owner record: one without a topic, one with blank lines around the `---`, and one of the task's own numbers. The handover file shows the newest eight with a topic and the newest eight without one, not five in all. A comment that opens like a record but is none is named there with the form that works, as is one a wait for the owner did not hear in `status --turn-end`.
- **A record whose text opens with the number it replaces is heard,** as in `<ID> OWNER-DECISION: SUPERSEDES=<old ID>. The price stays.`
- **`dispose` refuses an answer that the next pass would bring back.** Where the record it rests on is replaced on any task, or its comment is not read as a record, it names that comment and the form that works.
- **No long comment or page line holds a programme command up.** A trim or a pattern over a long run of blanks, signs or empty lines took four times as long for twice the text; each now takes time in step with it.
- **Nothing in a blocker's `note:` is waited for, and that is now said** by the turn-end check, the delivery contract and `update`, which says it only where the note reads like a condition.
