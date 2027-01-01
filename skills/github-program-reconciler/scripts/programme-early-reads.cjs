'use strict';

// Which reads a programme command makes in one call, and when (programme-joined-reads.cjs). Each function names reads the
// command is about to make anyway, so one left out costs a wait and one too many costs a call; neither changes an answer.

const { readAhead } = require('./programme-joined-reads.cjs');
const { githubReads } = require('./programme-reads.cjs');
const { PageWriter } = require('./programme-page-write.cjs');
const { FailedRecords } = require('./programme-failed-records.cjs');

// Commands whose write changes a task's state, so its handover file is rewritten after it (#1265): the
// file follows every gate start and end, keep-open, lifecycle, blocker and next-action change. The parent's
// file carries its fence epoch, so the next complete refresh pass rewrites it after a takeover; doing it in
// the takeover would make the takeover read every task. A failed rewrite never undoes the state write or stops the command: it is
// said on standard error (and as `handover` in the JSON), and the sweep heals or flags it.
const HANDOVER_AFTER = new Set(['assign', 'reopen', 'interrupt', 'return', 'update', 'claim']);
// The task whose document a command saves, whose pages it then draws: these, and a gate session's. Null for another.
const savedTask = args => ((HANDOVER_AFTER.has(args.command) || args.command === 'gate-session') && Number.isInteger(args.issue) ? args.issue : null);

// At the start of a command: what every command reads, and the documents a write (`writes`) reads first.
function atOpening(args, { transport, origin, binding, store, writes }) {
  if (!origin) return;
  const issue = savedTask(args);
  const rows = args.command === 'row-write';
  readAhead(transport, [githubReads.repository(origin), ...store.early.toVerify(),
    ...(writes || issue || rows ? store.early.toRead('parent', binding.parent_issue) : []),
    // Once to judge the command and once to write from: a document that moved in between is refused by its write.
    ...(issue ? [...store.early.toRead('child', issue), ...store.early.toRead('child', issue)] : []),
    // A return sent back asks whether a lane is free, which the whole board says.
    ...(issue && args.verdict === 'REOPEN' ? store.early.toSnapshot() : []),
    ...(rows && Number.isInteger(args.issue) && args.confirm === undefined ? [PageWriter.pageRead(binding.repository, args.issue)] : [])]);
}

// Before a gate's start is judged: the task, the commit the whole board is read at, and for a build or fix round the account.
function atStart({ transport, store }, { issue, role, forPr, successor }) {
  const build = role === 'G1' && (forPr !== null || !successor);
  readAhead(transport, [...store.early.toRead('child', issue), ...store.early.toSnapshot(), ...(build ? [githubReads.user()] : [])]);
}

// Right before a gate's write: the task's journal list and its document, which the write is made from; for a start that takes a lane
// (`lane`, programme-start-write.cjs) also the store's branch, which it is made on.
function atGateWrite({ transport, store }, issue, lane = null) { readAhead(transport, [...store.early.toListJournals(issue), ...store.early.toRead('child', issue), ...(lane ? store.early.toSnapshot() : [])]); }

// The other tasks' documents that ending failed turn records reads after a closed gate session or a recorded return.
function afterSave(args, { repository, store }, deps) {
  if (!FailedRecords.kept(deps) || !(args.closed || args.record)) return [];
  return new FailedRecords(deps).tasks(repository).filter(issue => issue !== args.issue).flatMap(issue => store.early.toRead('child', issue));
}

module.exports = Object.freeze({ HANDOVER_AFTER, savedTask, atOpening, atStart, atGateWrite, afterSave });
