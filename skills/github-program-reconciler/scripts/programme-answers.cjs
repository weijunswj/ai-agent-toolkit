'use strict';

// What brings the answer to a finding back while its condition still stands (#1808 rows 392 and 393). A disposed finding
// used to stay answered for good, so an answer that said "once the pull request is in" outlived the pull request. Two
// things bring one back now, and no word of the answer decides either:
//   its event   the answer opens with what it waits for, in a blocker's own words (`pr #<n>: `, `task #<n> row <id>: `,
//               `toolkit <x.y.z>: `, `owner #<n> after <day>: `) or a day (`until 2027-01-15: `). It stands until that is
//               there, or can never be; what could not be read leaves it as it is.
//   its code    RETURNS, one entry for every code that takes a dispose (a contract test holds the two together).
// It comes back as any finding that cleared and came back does (foldList `cleared`), so nothing new is stored.

const { blockerWait, blockerWaits, checkBlocker, keptOpenProblem, putOffProblem, recheck, waitPhrase } = require('./programme-blockers.cjs');
const { recordId } = require('./decision-trace-audit.cjs');
const { dayOf, DATE_DAYS } = require('./programme-row-checks.cjs');
const { compareVersions } = require('../../../repo/scripts/toolkit-version.cjs');

const DAY_MS = 24 * 60 * 60 * 1000;
// Work that waits: the next day. A page or a record that is only untidy: a month, so that keeping it is no daily chore.
const DAY = 1;
const MONTH = 30;
// A report of something that happened: a new one is raised as new, and the old one is never seen again.
const REPORT = 'report';
// About work that is over, so the answer settles it; a later close or merge raises it afresh (FACT_TIME_CODES).
const OVER = 'over';
// WAIT_AGED names the task again each day it waits with nobody at work on it, whatever was done with this one.
const AGED = 'aged';
// Taken only while a blocker holds the work (putOffProblem), and back once none does.
const BLOCKER = 'blocker';
// Taken only with an owner decision a check can read, and back once the answer names none that holds.
const DECISION = 'decision';
const RETURNS = Object.freeze({
  RETURN_CAPTURED: REPORT, JOURNAL_ERROR: REPORT, JOURNAL_INVALID: REPORT, STALE_ASSIGNMENT: REPORT, CHILD_REOPENED: REPORT, CHILD_ADDED: REPORT,
  SETUP_TASK_FILED: REPORT, ARCHIVE_COMMENT_UNTRUSTED: REPORT, ROWS_EDITED: REPORT, VISIBILITY_CHANGED: REPORT, PASS_STOPPED: REPORT,
  CLOSED_WITHOUT_ACCEPTANCE: OVER, CLOSED_ROWS_UNTICKED: OVER, CLOSING_COMMENT_MISSING: OVER, COMPLETED_PR_MISSING: OVER, FREEZE_HELD: OVER, PR_WITHOUT_TASK: OVER,
  BLOCKED_RECHECK: AGED, TASK_IDLE: AGED, TASK_MERGED_OPEN: AGED, UNBLOCKED: AGED, WAIT_AGED: AGED,
  BOARD_ROW_STALE: BLOCKER, ROWS_UNTICKED: BLOCKER,
  BLOCKER_WHOLE_TASK: DECISION, READY_TO_CLOSE: DECISION,
  AGENT_UAT_UNSTARTED: DAY, BLOCKER_CHAIN_STUCK: DAY, BLOCKER_CLOSED: DAY, BLOCKER_DEAD: DAY, BLOCKER_LOOP: DAY, CHECKS_RED: DAY,
  DEPENDENCY_CYCLE: DAY, GATE_LEFT_OPEN: DAY, GRAPHQL_REFUSED: DAY, HANDOVER_STALE: DAY, INVENTORY_INCOMPLETE: DAY, LAND_DUE: DAY,
  PR_DISCOVERY_INCOMPLETE: DAY, RELEASE_UPDATE_FAILED: DAY, REVIEW_DUE: DAY, ROWS_LOST: DAY, STATE_BRANCH_BUSY: DAY, SWEEP_STUCK: DAY,
  SWEEP_TASK_UNREADABLE: DAY, TRAIN_BOARD_DUE: DAY,
  ARCHIVE_SECTION_UNSAFE: MONTH, BLOCKS_MISSING: MONTH, BLOCK_BEHIND: MONTH, BODY_NEAR_LIMIT: MONTH, BODY_OVER_BUDGET: MONTH, BODY_TOO_LARGE: MONTH,
  CHILD_NOT_NATIVE: MONTH, CHILD_STATE_CONFLICT: MONTH, CLASS_LEGACY: MONTH, CLOSED_PARENT_OPEN_CHILD: MONTH, CLOUD_LAYOUT_STALE: MONTH,
  DEPENDENCY_IMPLIES_PARENT: MONTH, DUPLICATE_HIERARCHY: MONTH, ISSUE_MISSING: MONTH, LIMIT_NOT_HOLDING: MONTH, MANAGED_BLOCK_BROKEN: MONTH,
  NATIVE_CHILD_UNKNOWN: MONTH, NATIVE_PARENT_UNEXPECTED: MONTH, NEEDS_PLACEMENT: MONTH, NEXT_ACTION_STALE: MONTH, PAGE_LAYOUT_HELD: MONTH,
  PAGE_SHAPE: MONTH, PR_HEAD_MOVED: MONTH, PR_NAV_MISSING: MONTH, PR_SCAN_HELD: MONTH, PR_UNTRACKED: MONTH, ROWS_CLAIM: MONTH,
  TRACE_SUPERSEDED_UNMARKED: MONTH, TRACE_UNLINKED: MONTH,
});
const ruleOf = code => (Object.hasOwn(RETURNS, code) ? RETURNS[code] : null);

// The event an answer opens with: { said, wait } or { said, day } (null for no day of the calendar), or null for plain words.
function eventOf(reason) {
  const wait = blockerWait(reason);
  if (wait) return wait.holds ? null : { said: waitPhrase(wait), wait };
  const until = /^until (\S{10}): \S/.exec(reason ?? '')?.[1];
  return until && /^\d/.test(until) ? { said: `until ${until}`, day: dayOf(until) } : null;
}

// Whether that event is there: { is: 'there' | 'never' | 'unread' | 'ahead' | 'nothing', why? }. A pass reads a release in the
// repository; one that holds no Toolkit version waits for the Toolkit that runs the pass, as the command that took it did.
function readEvent(reason, event, facts, now, running = null) {
  if (!event.wait) return event.day === null ? { is: 'nothing', why: 'is no day of the calendar' } : { is: event.day <= now ? 'there' : 'ahead' };
  const here = running && event.wait.kind === 'toolkit' && facts.version() === null ? { version: () => running } : facts;
  const { result, why } = checkBlocker(reason, here, compareVersions);
  return { is: { met: 'there', dead: 'never', unknown: 'unread', unmet: 'ahead' }[result] || 'nothing', why: why || 'names nothing a check can read here' };
}

// The open tasks this task waits on the whole of, its own programme and its lane's own waits left out.
const wholeWaits = (child, parentIssue, facts) => [...new Set(blockerWaits(child, parentIssue).filter(({ wait, lane }) => !lane && wait?.kind === 'task' && !wait.row).map(({ wait }) => wait.target))]
  .filter(number => facts.issue(number)?.state !== 'closed');

// Why `reason` names no owner decision that the tasks `child` waits on close whole first, as { unread?, why }, or null when
// it does. The record is one of the programme's or the task's own, and names each awaited task.
function wholeProblem({ issue, reason, child, parentIssue, facts }) {
  const named = child ? wholeWaits(child, parentIssue, facts) : [];
  const record = recordId(reason, facts.prefix);
  const tasks = named.map(number => `#${number}`).join(' and ') || 'the awaited task';
  const form = `give --reason "<its record ID, as ${facts.prefix || ''}123>: <why>", an OWNER-DECISION record on #${parentIssue} or #${issue} that names ${tasks}`;
  if (!record) return { why: form };
  const found = facts.decided(record, [parentIssue, issue], named);
  if (found === undefined) return { unread: true, why: `${record} could not be read, so nothing was written: run the command again` };
  return found ? null : { why: `no owner record ${record} that names ${tasks} stands on #${parentIssue} or #${issue}; ${form}` };
}

// The facts of a caller that can read none.
const nothing = () => undefined;
const UNREAD = Object.freeze({ prefix: '', issue: nothing, row: nothing, pr: nothing, version: nothing, ownerSince: nothing, decided: nothing });

// Why this answer is not taken, or null: what the finding's code asks for, and an event that is ahead. `child` is the
// task's document, `facts` its BlockerFacts, asked only where the answer names something, and `orElse` the other ways on.
function answerProblem({ entry, reason, child, parentIssue, facts = UNREAD, now, orElse }) {
  const rule = ruleOf(entry.code);
  if (entry.code === 'READY_TO_CLOSE') {
    const problem = keptOpenProblem(entry, reason, parentIssue, (...named) => facts.ownerSince(...named));
    return problem && `is disposed only once the owner has decided that #${entry.issue} stays open: ${problem}. Else ${orElse}`;
  }
  if (entry.code === 'BLOCKER_WHOLE_TASK') {
    const problem = wholeProblem({ issue: entry.issue, reason, child: child(), parentIssue, facts });
    return problem && `is disposed only with the owner decision that the whole task closes first: ${problem.why}. Else name the row it waits on (update --patch), or ack it for a day`;
  }
  const event = rule === DECISION ? null : eventOf(reason);
  if (!event) return null;
  if (rule === REPORT) return `reports something that happened, so no pass sees it again and an answer that waits for ${event.said} would never come back: ack it, or put the step on the task as a row or a blocker, then dispose with what you found`;
  const { is, why } = readEvent(reason, event, facts, Date.parse(now));
  if (is === 'ahead') return event.day - Date.parse(now) > DATE_DAYS * DAY_MS ? `waits for a day over a year away (${event.said})` : null;
  if (is === 'unread') return `waits for ${event.said}, which could not be read, so nothing was written: run the command again`;
  return `cannot wait for ${event.said}, which ${is === 'there' ? 'is there already' : is === 'never' ? `never comes (${why})` : why}: do the step now, or name what is still ahead`;
}

// When an answer comes back, in words, for the command that took it.
function comesBack(code, reason) {
  const rule = ruleOf(code), event = rule === DECISION || rule === REPORT ? null : eventOf(reason);
  const own = { [REPORT]: 'only with a new report', [OVER]: 'only with a new close or merge', [AGED]: 'each day the task still waits, as WAIT_AGED', [BLOCKER]: 'once no blocker of the task holds this work',
    [DECISION]: 'once the owner decision it names no longer covers it', [DAY]: 'the next day, if it still stands', [MONTH]: `after ${MONTH} days, if it still stands` }[rule];
  return event ? `once ${event.said} is there, if it still stands` : `${own}${[OVER, DAY, MONTH].includes(rule) ? '; to wait for something, open the reason with it, as "pr #12: <why>" or "until 2027-01-15: <why>"' : ''}`;
}

// The answers one pass brings back. `parent` is the document it read, `docs` its tasks, `facts()` the pass's BlockerFacts
// and `left(child)` what a task has left (programme-state.cjs taskLeft). Each answer is judged once a pass.
class AnswerReturns {
  constructor({ parent, docs, facts, left, now, running = null }) {
    const priv = parent.private || {};
    Object.assign(this, { parentIssue: parent.parent_issue, docs, facts, left, running, now: Date.parse(now), judged: new Map() });
    this.reason = id => priv.attention_kept?.[id]?.note ?? priv.attention_notes?.[id] ?? '';
    this.at = new Map([...(parent.attention || []).filter(entry => entry.state === 'disposed').map(entry => [entry.id, entry.changed_at]),
      ...Object.entries(priv.attention_kept || {}).filter(([, record]) => record?.answer === 'disposed').map(([id, record]) => [id, record.at])]);
  }

  // The folds with each seen finding whose answer in `list` is over marked as cleared since. An answer given after this
  // pass read the document is newer than what it read, so it stands.
  on(folds, list) {
    const answered = list.filter(entry => entry.state === 'disposed' && this.at.get(entry.id) === entry.changed_at);
    if (!answered.length) return folds;
    const mark = finding => {
      const entry = finding.held || finding.carried ? null : answered.find(item => item.code === finding.code && (item.issue === null || item.issue === finding.issue)
        && (!item.head || item.head === finding.head) && (!item.kind || item.kind === finding.kind));
      return entry && this.over(entry, finding) ? { ...finding, cleared: entry.changed_at, answered: entry.id } : finding;
    };
    return folds.map(fold => ({ ...fold, seen: (fold.seen || []).map(mark) }));
  }

  over(entry, finding) {
    if (!this.judged.has(entry.id)) this.judged.set(entry.id, this.judge(entry, finding));
    return this.judged.get(entry.id);
  }

  judge(entry, finding) {
    const rule = ruleOf(entry.code), reason = this.reason(entry.id), child = this.docs.get(entry.issue) || null;
    if (entry.code === 'READY_TO_CLOSE') return blockerWait(reason)?.kind !== 'owner';
    if (rule === DECISION) {
      const problem = wholeProblem({ issue: entry.issue, reason, child, parentIssue: this.parentIssue, facts: this.facts() });
      return Boolean(problem) && !problem.unread;
    }
    const event = rule === null || rule === REPORT ? null : eventOf(reason);
    const is = event && readEvent(reason, event, this.facts(), this.now, this.running).is;
    if (is === 'there' || is === 'never') return true;
    if (rule === BLOCKER) return child !== null && !this.held(finding, child);
    if (is === 'ahead' || is === 'unread') return false;
    return typeof rule === 'number' && this.now - Date.parse(entry.changed_at) >= rule * DAY_MS;
  }

  // Whether a blocker still puts this work off, as the command that took the answer asked; one that could not be read does.
  held(finding, child) {
    const { entries } = recheck(child.blockers, this.facts(), compareVersions, { issue: child.issue, parent: this.parentIssue });
    return putOffProblem(finding, entries.map(entry => (entry.result === 'unknown' ? { ...entry, result: 'unmet' } : entry)), { left: this.left(child), now: this.now }) === null;
  }
}

module.exports = Object.freeze({ RETURNS, AnswerReturns, answerProblem, comesBack, eventOf });
