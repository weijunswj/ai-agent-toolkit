'use strict';

// Readers first (INT-TK421-1521): the first Toolkit release whose readers accept a finding with a code
// they do not know (programme-state.cjs validateAttention) and a gate session's seen_at. A finding code
// or key added after it is written only once the binding's min_toolkit is at or above it
// (readersReady), so no Toolkit copy that may still run in the repository refuses the document. It
// names the release that carries those readers; the merge that ships them keeps it equal to the version
// it bumps to.
const NEW_READERS_SINCE = '3.229.0';

// The first release whose readers accept a FREEZE_HELD finding's stored reasons (programme-state.cjs
// validateAttention, programme-freeze.cjs HELD_REASONS). The sweep stores them only once the binding's
// min_toolkit is at or above it; the merge that ships them keeps it equal to the version it bumps to.
const FREEZE_REASONS_READERS_SINCE = '3.269.0';

// The first release whose readers accept a parent document holding a `reopen_child` intent (the sweep
// reopening a task closed as completed with unticked rows, INT-TK421-1673; programme-state.cjs
// EFFECT_KINDS). The sweep plans a reopen only once the binding's min_toolkit is at or above it; the merge
// that ships them keeps it equal to the version it bumps to.
const CHILD_REOPEN_READERS_SINCE = '3.278.0';

// The first release whose readers accept a checkpoint journal return that requests READY_FOR_G2 or
// PLAN_READY (programme-state.cjs REQUESTED_VERDICTS, the journal-v1 schema; INT-TK421-1638). The
// checkpoint hook records such a return only once the binding's min_toolkit is at or above it; the merge
// bump sets it to the release that ships those readers.
const RETURN_VERDICTS_READERS_SINCE = '3.282.0';

// The first release whose readers accept one that says PASS or FAIL, as a review's does (#1808 row 477); an older copy refuses
// the whole journal. The checkpoint hook waits for it likewise; the merge bump sets it to the release that ships those readers.
const RETURN_RESULTS_READERS_SINCE = '3.362.8';

// The release a return's `verdict` waits for, or null for one every copy reads.
const verdictReadersSince = verdict => ({ READY_FOR_G2: RETURN_VERDICTS_READERS_SINCE, PLAN_READY: RETURN_VERDICTS_READERS_SINCE, PASS: RETURN_RESULTS_READERS_SINCE, FAIL: RETURN_RESULTS_READERS_SINCE }[verdict] ?? null);

// The first release whose readers accept a gate session's `computer` (programme-state.cjs
// validateGateSessions, INT-TK2070-1). gate-session --host stores it only once the binding's min_toolkit is
// at or above it; the merge bump sets it to the release that ships those readers.
const GATE_COMPUTER_READERS_SINCE = '3.316.0';

// The first release whose readers count the finished rows that moved off a full task page (programme-child-rows.cjs movedOffLine,
// programme-moved-rows.cjs, INT-TK421-1755); an older copy would miss them. Rows move only once the binding's min_toolkit
// is at or above it; the merge bump sets it to the release that ships those readers.
const MOVED_ROWS_READERS_SINCE = '3.335.0';

// The first release whose readers know a DONE WHEN row by the number its page gave it (programme-child-rows.cjs
// doneWhenNumbers, INT-TK421-1755); an older copy counts rows by their place. A page gets its first numbers (row-write, and
// file for a new task) only once the binding's min_toolkit is at or above it; the merge bump sets it to the release that
// ships those readers.
const ROW_NUMBERS_READERS_SINCE = '3.330.0';

// The first release whose readers know a blocker on one row of a task and one that holds only a part of its own
// (programme-blockers.cjs, #1808 rows 49 and 118); an older copy takes both for free text that holds the whole task.
// update writes them only once the binding's min_toolkit is at or above it; the merge bump sets it to the release that
// ships those readers.
const BLOCKER_PARTS_READERS_SINCE = '3.334.0';

// The first release whose readers know a task with named jobs (programme-jobs.cjs: `jobs` in a task's private part and
// the `job` of a gate session); an older copy refuses the task's document. assign --slice starts one only once the
// binding's min_toolkit is at or above it; the merge bump sets it to the release that ships those readers.
const PARALLEL_JOBS_READERS_SINCE = '3.337.0';

// The first release whose readers know queue 0 (programme-queue-numbers.cjs QUEUE_ZERO: `urgent` on a catalogue entry,
// #1808 row 184); an older copy refuses the whole parent document. number --set <task>=0 writes it only once the
// binding's min_toolkit is at or above it; the merge bump sets it to the release that ships those readers.
const QUEUE_ZERO_READERS_SINCE = '3.340.0';

// The first release whose readers know why a gate's chat stopped (a gate session's `stopped`, programme-chat-signs.cjs, #1808
// row 258); an older copy refuses the task's document. A pass stores it only once the binding's min_toolkit is at or above
// it; the merge bump sets it to the release that ships those readers.
const CHAT_STOP_READERS_SINCE = '3.342.0';

// The first release whose readers know the facts and the history a finding keeps (programme-finding-facts.cjs) and when a
// gate's return was recorded and a slice's next step set (`at` on a return, `next_action_at` on a named job, #1808 rows
// 281, 283 and 284); an older copy refuses the document. They are stored only once the binding's min_toolkit is at or
// above it; the merge bump sets it to the release that ships those readers.
const FINDING_FACTS_READERS_SINCE = '3.344.0';

// The first release whose readers know a rows comment that was found but not counted, and comments that could not be read
// (`notes` and `comments` in the facts of a ROWS_UNTICKED, #1808 row 286); an older copy refuses the document. They are
// stored only once the binding's min_toolkit is at or above it; the merge bump sets it to the release that ships those readers.
const NOT_COUNTED_READERS_SINCE = '3.346.0';

// The first release whose readers know a repository's always-ask list (`task_prs.ask_owner`, owner-ask.cjs); an older copy
// reads the whole programme file as invalid. toolkit-governance-ask-list.cjs proposes one only once the binding's
// min_toolkit is at or above it, which is the first release that also keeps the trains of the two kinds apart (landing-route.cjs
// landingPlans); the merge bump sets it to that release.
const ASK_LIST_READERS_SINCE = '3.355.0';

// The first release whose readers know when each open row was last checked (`row_checks` in the parent's private part) and the
// finding that lists the ones nobody has (programme-row-checks.cjs, #1808 row 299); an older copy keeps the first as it is and
// cannot answer the second. Both are written only once the binding's min_toolkit is at or above it; the merge bump sets it to
// the release that ships those readers.
const ROW_CHECKS_READERS_SINCE = '3.352.0';

// True when every Toolkit copy the binding lets run here reads what `since` added: the binding's
// min_toolkit is at or above it.
function readersReady(binding, since = NEW_READERS_SINCE) {
  const { compareVersions } = require('../../../repo/scripts/toolkit-version.cjs');
  return Boolean(since && typeof binding?.min_toolkit === 'string' && /^\d+\.\d+\.\d+$/.test(binding.min_toolkit) && compareVersions(binding.min_toolkit, since) >= 0);
}

module.exports = Object.freeze({ NEW_READERS_SINCE, ASK_LIST_READERS_SINCE, ROW_CHECKS_READERS_SINCE, FREEZE_REASONS_READERS_SINCE, CHILD_REOPEN_READERS_SINCE, RETURN_VERDICTS_READERS_SINCE, RETURN_RESULTS_READERS_SINCE, GATE_COMPUTER_READERS_SINCE, ROW_NUMBERS_READERS_SINCE, BLOCKER_PARTS_READERS_SINCE, MOVED_ROWS_READERS_SINCE, PARALLEL_JOBS_READERS_SINCE, QUEUE_ZERO_READERS_SINCE, CHAT_STOP_READERS_SINCE, FINDING_FACTS_READERS_SINCE, NOT_COUNTED_READERS_SINCE, readersReady, verdictReadersSince });
