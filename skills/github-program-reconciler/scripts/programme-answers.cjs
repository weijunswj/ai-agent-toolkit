'use strict';

// What brings the answer to a finding back while its condition still stands (#1808 rows 392 and 393). A disposed finding
// used to stay answered for good, so an answer that said "once the pull request is in" outlived the pull request. No word
// of the answer decides it, only its ends (`endsOf`), of which the first to come brings it back:
//   its event   the answer opens with what it waits for, in a blocker's own words (`pr #<n>: `, `task #<n> row <id>: `,
//               `toolkit <x.y.z>: `, `owner #<n> after <day>: `) or a day (`until 2027-01-15: `): once that is there, or can
//               never be. It is never the finding's own work (`ownWork`). What could not be read leaves the answer as it is.
//   its code    RETURNS, one entry for every code that takes a dispose (a contract test holds the two together).
//   the ceiling every answer that waits comes back after MONTH days, whatever it waits for.
// Each end holds the words the command prints beside the test the pass makes, so the two cannot part. An answer comes back
// as any finding that cleared and came back does (foldList `cleared`), so nothing new is stored.

const { blockerWait, blockerWaits, checkBlocker, keptOpenProblem, putOffProblem, recheck, waitPhrase } = require('./programme-blockers.cjs');
const { seriesOf } = require('./decision-history.cjs');
const { recordId } = require('./decision-trace-audit.cjs');
const { dayOf } = require('./programme-row-checks.cjs');
const { compareVersions } = require('../../../repo/scripts/toolkit-version.cjs');

const DAY_MS = 24 * 60 * 60 * 1000;
// Days: work that waits comes back the next day, a page or a record that is only untidy after a month.
const DAY = 1, MONTH = 30;
// A report of something that happened: a new one is raised as new, and the old one is never seen again.
const REPORT = 'report';
// About work that is over, so the answer settles it; a later close or merge raises it afresh (FACT_TIME_CODES).
const OVER = 'over';
// Work that waits, which WAIT_AGED or another open finding about that wait may name the next day in its place.
const AGED = 'aged';
// WAIT_AGED itself: each day a task waits with nobody at work on it is a finding of its own, whatever was done with this one.
const DAILY = 'daily';
// Taken only while a blocker holds the work (putOffProblem), and back once none does.
const BLOCKER = 'blocker';
// Taken only with an owner decision a check can read, and back once that no longer stands.
const DECISION = 'decision';
const RETURNS = Object.freeze({
  RETURN_CAPTURED: REPORT, JOURNAL_ERROR: REPORT, JOURNAL_INVALID: REPORT, STALE_ASSIGNMENT: REPORT, CHILD_REOPENED: REPORT, CHILD_ADDED: REPORT,
  SETUP_TASK_FILED: REPORT, ARCHIVE_COMMENT_UNTRUSTED: REPORT, ROWS_EDITED: REPORT, VISIBILITY_CHANGED: REPORT, PASS_STOPPED: REPORT,
  CLOSED_WITHOUT_ACCEPTANCE: OVER, CLOSED_ROWS_UNTICKED: OVER, CLOSING_COMMENT_MISSING: OVER, COMPLETED_PR_MISSING: OVER, FREEZE_HELD: OVER, PR_WITHOUT_TASK: OVER,
  BLOCKED_RECHECK: AGED, TASK_IDLE: AGED, TASK_MERGED_OPEN: AGED, UNBLOCKED: AGED,
  WAIT_AGED: DAILY,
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
  // A blocker may be a wait alone; an answer that only names one gives no reason, and is plain words.
  const wait = String(reason).includes(': ') ? blockerWait(reason) : null;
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

// The event an answer to `entry` waits for, or null for plain words. A code that is only answered by a decision, or that a
// new finding follows each day, waits for none.
const awaited = (entry, reason) => ([DECISION, DAILY].includes(ruleOf(entry.code)) ? null : eventOf(reason));

// What makes `event` no wait for something else: the work of the finding itself, or a whole task, which holds more than the
// step an answer is about. Null when it is one a check can see happen. `child` is the task's document.
function ownWork({ wait }, { entry, child, parentIssue }) {
  if (wait?.kind === 'pr' && (wait.target === entry.issue || ownPrs(entry, child).has(wait.target))) return 'the pull request this finding is about, which stands still until somebody acts';
  if (wait?.kind !== 'task') return null;
  if (wait.target === entry.issue) return 'the task this finding is about, which stands still until somebody acts';
  if (wait.target === parentIssue) return 'the programme itself, which ends last';
  return wait.row ? null : 'a whole task, which can take months and hold rows that have nothing to do with this';
}
// The pull request a finding at a head is about, else (that head unknown, or the finding about the task) all of the task's.
function ownPrs({ head }, child) {
  const { prs, headPr } = require('./programme-jobs.cjs').taskPrHeads(child);
  return new Set(headPr.has(head) ? [headPr.get(head)] : [...prs.keys(), ...headPr.values()]);
}

// The open tasks this task waits on the whole of, its own programme and its lane's own waits left out.
const wholeWaits = (child, parentIssue, facts) => [...new Set(blockerWaits(child, parentIssue).filter(({ wait, lane }) => !lane && wait?.kind === 'task' && !wait.row).map(({ wait }) => wait.target))]
  .filter(number => facts.issue(number)?.state !== 'closed');

// The records an answer about task `issue` names, of the programme's own series or the task's, in its order; a bare number right
// behind one is of the same series (INT-TK30-2/3, or "INT-TK30-2 and -3"). It rests on the first, which has to stand; one named
// beside it brings the answer back only when it is replaced later.
function recordsIn(reason, issue, prefix) {
  let last = null;
  return [...reason.matchAll(/(?<!SUPERSEDES=)[\w.-]+/g)].flatMap(([word]) => {
    const series = seriesOf(issue, prefix).find(each => recordId(word, each)), short = /^-?(\d+)\.*$/.exec(word);
    if (series) return recordId(word, last = series);
    if (last && short) return `${last}${short[1]}`;
    if (!/^(?:and|or)$/i.test(word)) last = null;
    return [];
  });
}

// Why `reason` names no owner decision that the tasks `child` waits on close whole first, as { unread?, why }, or null when
// it does. The record stands on the programme's parent or the task, and names each awaited task.
function wholeProblem({ issue, reason, child, parentIssue, facts }) {
  const named = child ? wholeWaits(child, parentIssue, facts) : [];
  const [record] = recordsIn(reason, issue, facts.prefix);
  const tasks = named.map(number => `#${number}`).join(' and ') || 'the awaited task';
  const form = `give --reason "<its record ID, as ${facts.prefix || ''}123>: <why>", an OWNER-DECISION record on #${parentIssue} or #${issue} that names ${tasks}`;
  if (!record) return { why: form };
  const found = facts.decided(record, [parentIssue, issue], named);
  if (found === undefined) return { unread: true, why: `${record} could not be read, so nothing was written: run the command again` };
  return found ? null : { why: `no owner record ${record} that names ${tasks} stands on #${parentIssue} or #${issue}; ${form}${facts.replacedNote(record, issue, [issue, parentIssue])}` };
}

const nothing = () => undefined; // the facts of a caller that can read none
const UNREAD = Object.freeze({ prefix: '', issue: nothing, row: nothing, pr: nothing, version: nothing, ownerSince: nothing, decided: nothing, stillDecided: nothing, replacedSince: nothing, replacedNote: () => '' });
const HINT = '; to wait for something, open the reason with it, as "pr #12: <why>", "task #12 row 3: <why>" or "until 2027-01-15: <why>"';

// Why this answer is not taken, or null: what the finding's code asks for, and an event that is ahead. `child` is the
// task's document, `facts` its BlockerFacts, asked only where the answer names something, and `orElse` the other ways on.
function answerProblem({ entry, reason, child, parentIssue, facts = UNREAD, now, orElse }) {
  const rule = ruleOf(entry.code);
  if (entry.code === 'READY_TO_CLOSE') {
    const [record] = recordsIn(reason, entry.issue, facts.prefix), problem = keptOpenProblem(entry, reason, parentIssue, (...named) => facts.ownerSince(...named), record);
    return problem && `is disposed only once the owner has decided that #${entry.issue} stays open: ${problem}${facts.replacedNote(record, entry.issue, [entry.issue, parentIssue])}. Else ${orElse}`;
  }
  if (entry.code === 'BLOCKER_WHOLE_TASK') {
    const problem = wholeProblem({ issue: entry.issue, reason, child: child(), parentIssue, facts });
    return problem && `is disposed only with the owner decision that the whole task closes first: ${problem.why}. Else name the row it waits on (update --patch), or ack it for a day`;
  }
  const event = awaited(entry, reason);
  if (!event) return null;
  if (rule === REPORT) return `reports something that happened, so no pass sees it again and an answer that waits for ${event.said} would never come back: ack it, or put the step on the task as a row or a blocker, then dispose with what you found`;
  const own = ownWork(event, { entry, child: child(), parentIssue });
  if (own) return `cannot wait for ${event.said}: that is ${own}. Do the step now, or open the reason with what has to come first and a check can see: "task #<another task> row <id>: ", "pr #<another one>: ", "toolkit <x.y.z>: " or "until <2027-01-15>: ". Plain words are taken too, and it then comes back ${comesBack(entry, '')}`;
  const { is, why } = readEvent(reason, event, facts, Date.parse(now));
  if (is === 'ahead') return null;
  if (is === 'unread') return `waits for ${event.said}, which could not be read, so nothing was written: run the command again`;
  return `cannot wait for ${event.said}, which ${is === 'there' ? 'is there already' : is === 'never' ? `never comes (${why})` : why}: do the step now, or name what is still ahead`;
}

// The ends of one answer, as [{ says, over }]: the words the command prints and the pass's own test of the same thing, asked
// with that pass (`pass`: AnswerReturns.about). An end without a test comes as a finding of its own. `event` is what the
// answer waits for (`awaited`), null where that is refused (an answer stored before it was) or none.
const aged = days => pass => pass.age >= days * DAY_MS;
const STILL = ', if it still stands';
const CEILING = { says: `after ${MONTH} days at the latest`, over: aged(MONTH) };
const OWN_ENDS = Object.freeze({
  [REPORT]: [{ says: 'only with a new report' }],
  [OVER]: [{ says: 'only with a new close or merge' }],
  [AGED]: [{ says: `the next day${STILL}, itself or as another finding on that wait (WAIT_AGED)`, over: pass => aged(DAY)(pass) && !pass.named() }],
  [DAILY]: [{ says: 'as a new finding each day the task still waits, whatever this answer names; a blocker on the task holds it', over: aged(DAY) }],
  [BLOCKER]: [{ says: 'once no blocker of the task holds this work', over: pass => pass.unheld() }, CEILING],
  [DAY]: [{ says: `the next day${STILL}`, over: aged(DAY) }],
  [MONTH]: [{ says: `after ${MONTH} days${STILL}`, over: aged(MONTH) }],
});
const DECISION_ENDS = Object.freeze({
  READY_TO_CLOSE: [{ says: 'once the owner decision it names is replaced or gone, or with a new merge', over: pass => pass.decisionGone() }],
  BLOCKER_WHOLE_TASK: [{ says: 'once the owner decision it names no longer covers it', over: pass => pass.uncovered() }],
});
function endsOf(entry, event) {
  const rule = ruleOf(entry.code);
  if (rule === null) return [];
  if (rule === DECISION) return DECISION_ENDS[entry.code];
  if (!event || rule === REPORT) return OWN_ENDS[rule];
  const there = { says: `once ${event.said} is there`, over: pass => ['there', 'never'].includes(pass.read(event)) };
  // What the answer waits for takes the place of the code's days, never of a blocker that no longer holds it or a new close.
  const also = { [BLOCKER]: OWN_ENDS[BLOCKER].slice(0, 1), [OVER]: [{ says: 'with a new close or merge' }], [AGED]: [{ says: 'as WAIT_AGED on any day nobody is at work on the task' }] }[rule] || [];
  return [there, ...also, CEILING];
}

// When an answer comes back, in words, for the command that took it.
function comesBack(entry, reason) {
  const event = awaited(entry, reason), rule = ruleOf(entry.code);
  return `${endsOf(entry, event).map(end => end.says).join(', or ')}${!event && [OVER, AGED, DAY, MONTH].includes(rule) ? HINT : ''}`;
}

// The answers one pass brings back, each judged once: `facts()` its BlockerFacts,
// `left(child)` what a task has left (taskLeft), `waitCodes` the findings that say why a task waits (WAIT_FINDING_CODES).
class AnswerReturns {
  constructor({ parent, docs, facts, left, now, running = null, waitCodes = [] }) {
    const priv = parent.private || {};
    Object.assign(this, { parentIssue: parent.parent_issue, docs, facts, left, running, waitCodes, now: Date.parse(now), judged: new Map(), waits: new Set() });
    this.reason = id => priv.attention_kept?.[id]?.note ?? priv.attention_notes?.[id] ?? '';
    this.at = new Map([...(parent.attention || []).filter(entry => entry.state === 'disposed').map(entry => [entry.id, entry.changed_at]),
      ...Object.entries(priv.attention_kept || {}).filter(([, record]) => record?.answer === 'disposed').map(([id, record]) => [id, record.at])]);
  }

  // The folds with each seen finding whose answer in `list` is over marked as cleared since. An answer given after this
  // pass read the document is newer than what it read, so it stands.
  on(folds, list) {
    const answered = list.filter(entry => entry.state === 'disposed' && this.at.get(entry.id) === entry.changed_at);
    if (!answered.length) return folds;
    // The tasks whose wait an open finding of this pass names. One brought back beside it would keep WAIT_AGED off the task.
    const waits = finding => ruleOf(finding.code) === DAILY || (this.waitCodes.includes(finding.code) && !answered.some(entry => entry.code === finding.code && entry.issue === finding.issue));
    this.waits = new Set(folds.flatMap(fold => (fold.seen || []).filter(waits).map(finding => finding.issue)));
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
    const pass = this.about(entry, finding), event = awaited(entry, pass.reason);
    return endsOf(entry, event && !ownWork(event, pass) ? event : null).some(end => Boolean(end.over?.(pass)));
  }

  // What this pass knows of one answer, each part read only when an end asks for it.
  about(entry, finding) {
    const reason = this.reason(entry.id), child = this.docs.get(entry.issue) || null, { parentIssue } = this, both = [entry.issue, parentIssue];
    const records = () => recordsIn(reason, entry.issue, this.facts().prefix), replaced = () => this.facts().replacedSince(records(), both, entry.changed_at) === true;
    return { entry, reason, child, parentIssue, age: this.now - Date.parse(entry.changed_at),
      read: event => readEvent(reason, event, this.facts(), this.now, this.running).is,
      named: () => this.waits.has(entry.issue),
      unheld: () => child !== null && !this.held(finding, child),
      uncovered: () => { const problem = wholeProblem({ issue: entry.issue, reason, child, parentIssue, facts: this.facts() }); return problem ? !problem.unread : replaced(); },
      // One in plain words, from before the command asked for the decision, names none.
      decisionGone: () => {
        const wait = blockerWait(reason);
        return wait?.kind !== 'owner' || this.facts().stillDecided(wait.target, wait.after, wait.target === entry.issue ? null : entry.issue, entry.changed_at, both, records()[0]) === false || replaced();
      } };
  }

  // Whether a blocker still puts this work off, as the command that took the answer asked; one that could not be read does.
  held(finding, child) {
    const { entries } = recheck(child.blockers, this.facts(), compareVersions, { issue: child.issue, parent: this.parentIssue });
    return putOffProblem(finding, entries.map(entry => (entry.result === 'unknown' ? { ...entry, result: 'unmet' } : entry)), { left: this.left(child), now: this.now }) === null;
  }
}

module.exports = Object.freeze({ RETURNS, AnswerReturns, answerProblem, comesBack, eventOf });
