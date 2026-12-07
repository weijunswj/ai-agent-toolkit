### Changed

- **A full refresh pass reads its tasks in batches:** a sweep now reads its next twenty tasks in a few GraphQL requests (each task's issue facts, every comment and its blockers in one; the tracked and older closed pull requests in another; the journal folder listings in a third) instead of four or five single requests a task. A batch GitHub refuses, or a task a batch leaves out, is read with the single requests as before, and a task is used only once every read of it succeeded. On the live 342-task programme a full pass now reads every task within the request cap instead of stopping after about a third of them.

### Fixed

- **The nightly audit reads the whole board:** a pass counted a page against its request budget for every task on a full pass, though draw on write keeps the pages drawn, so the nightly audit stopped at the cap after about a third of the tasks every night. A page now counts only for a task with a reason to be read (a change, a drifted or undrawn page, an intent, a gate, a queued read) or whose issue moved since the last pass started; a quiet task counts none.
- **A busy board's catch-up reads only what moved:** when a controller write lands during a pass, the pass now reads the stored documents of only the rows the programme page shows newer than its snapshot, one or two reads, instead of one for every task the page shows (342 on the live programme, or 684 when the write landed while the pass recorded its own).
