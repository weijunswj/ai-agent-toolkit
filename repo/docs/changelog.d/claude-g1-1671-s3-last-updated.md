### Changed

- Last Updated on the programme board moves only on real work: a change to a task's lifecycle, gate, PRs, review, UAT, blockers, release or ticked rows, or a comment a person wrote. Bookkeeping writes, bot comments and Toolkit's own comments leave it alone, and rows inside each band sort by it.
- A task written before this release takes its last write as its work time on its first bookkeeping write, so its Last Updated stops moving from then on.
- `update --patch` refuses `private.worked_at`, `private.blockers_at` and `private.agent_uat.at`: each write stamps them.
- Recording an agent UAT result (a new state, head or evidence, so a restarted run counts) stamps its time, so a started agent UAT reads as work in progress for a day. The stamp is written only once the binding's `min_toolkit` reaches the release whose Toolkit reads it, since older copies refuse it.
