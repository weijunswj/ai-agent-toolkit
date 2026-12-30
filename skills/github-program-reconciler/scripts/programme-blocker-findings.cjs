'use strict';

// The sweep's findings on what each task's blockers read as now, and on a board row that contradicts what the pass
// read. Each takes the parent, its task docs, the pass's blocker facts (programme-blockers.cjs BlockerFacts) and
// `helpers`, programme-state.cjs's exports (passed in, not required back), and returns the findings to add.
const { blockerWait, checkBlocker, heldPhrase, namesMore, recheck, waitPhrase } = require('./programme-blockers.cjs');
const { bounded } = require('./programme-finding-facts.cjs');
const { ownPrWait } = require('./programme-own-prs.cjs');
const { compareVersions } = require('../../../repo/scripts/toolkit-version.cjs');

const HOUR_MS = 60 * 60 * 1000;
const isNumber = value => Number.isSafeInteger(value) && value >= 1;
const utc = value => (Number.isFinite(Date.parse(value ?? '')) ? { at: new Date(value).toISOString() } : {});

// Blocked tasks are rechecked on every pass (INT-TK421-1425). For each started task that lists blockers
// (programme-blockers.cjs clauses), a session at work on it or not (blockerRecheckDue): UNBLOCKED (work queue) when every entry left is readable and
// met (the pass took out what it may, programme-freed-tasks.cjs), so the controller judges it and resumes the task once a free lane comes to it; BLOCKED_RECHECK (net, acked for at most a
// day) when an entry no check can read is listed, for a hand recheck each day. A fact this pass could
// not read decides nothing: the task's open finding is carried as it stands. A task never started
// raises neither; one that waits on a row raises BLOCKER_DEAD alone, as a renamed or removed row is no
// state change another check sees. Facts come from what the pass read, else one read each, kept for the pass.
function blockerFindings({ parent, docs, scope, facts, readers, helpers }) {
  const { openFindings, blockerRecheckDue, isFinished, cutText } = helpers;
  const added = [];
  const open = openFindings(parent.attention || []).filter(entry => ['UNBLOCKED', 'BLOCKER_DEAD', 'BLOCKED_RECHECK'].includes(entry.code));
  for (const outcome of parent.outcomes) {
    if (scope && !scope.has(outcome.issue)) continue;
    const doc = docs.get(outcome.issue);
    const due = blockerRecheckDue(outcome, doc);
    if (!due && (!doc || isFinished(outcome, doc) || !(doc.blockers || []).some(text => blockerWait(text)?.row))) continue;
    const checked = recheck(doc.blockers, facts, compareVersions, { issue: outcome.issue, parent: parent.parent_issue });
    const list = results => checked.entries.filter(entry => results.includes(entry.result)).map(entry => `"${cutText(entry.text, 120)}"`).join('; ');
    if (checked.unknown && !checked.unreadable) {
      added.push(...open.filter(entry => entry.issue === outcome.issue).map(entry => ({ code: entry.code, issue: entry.issue, detail: entry.detail })));
      continue;
    }
    // A blocker that is the lane's own wait (laneWait, INT-TK421-1675, -1702; #1808 row 63): it never held
    // the task, so it is cleared like a met one and the task goes back to the pick.
    const lanes = checked.entries.some(entry => entry.result === 'lane')
      ? [list(['met']), `its lane's own wait, not a prerequisite (put it in next_action): ${list(['lane'])}`].filter(Boolean).join('; ') : null;
    const detail = lanes ? `every blocker it lists is met now or is its lane's own wait: ${lanes}` : `every blocker it lists is met now: ${list(['met'])}`;
    if (checked.unblocked && due) added.push({ code: 'UNBLOCKED', issue: outcome.issue, detail, ...(doc.private?.blockers_at ? { since: doc.private.blockers_at } : {}) });
    if (checked.dead && readers) added.push({ code: 'BLOCKER_DEAD', issue: outcome.issue, detail: checked.entries.filter(entry => entry.result === 'dead').map(entry => `${entry.why}, so this can never be met: "${cutText(entry.text, 120)}"`).join('; ') });
    // Until the readers know BLOCKER_DEAD, a dead one comes back for the hand recheck, never in silence.
    const byHand = readers ? ['unreadable'] : ['unreadable', 'dead'];
    const whys = [...new Set(checked.entries.filter(entry => byHand.includes(entry.result) && entry.why).map(entry => entry.why))];
    if (checked.entries.some(entry => byHand.includes(entry.result)) && due) added.push({ code: 'BLOCKED_RECHECK', issue: outcome.issue, detail: `no check can read ${list(byHand)}${whys.length ? ` (${whys.join('; ')})` : ''}${checked.entries.some(entry => !byHand.includes(entry.result)) ? `; the rest: ${checked.entries.filter(entry => !byHand.includes(entry.result)).map(entry => `${entry.kind} ${entry.target}${entry.row ? ` row ${entry.row}` : ''} ${entry.result}`).join(', ')}` : ''}` });
  }
  return added;
}

// Work queue: BOARD_ROW_STALE (owner, INT-TK421-1533: the owner kept catching stale rows by eye). On every
// refresh pass that is not single-task, each NOW row is compared with the facts this pass already read
// (nothing is read for it), whether or not the pass read the task itself, and one finding per task names
// every contradiction: it reads BLOCKED on a `task #n` the pass read closed or a `pr #n` it read
// merged, or still lists one whatever it reads, or neither BLOCKED nor ON HOLD with nobody at work on a `pr #n` naming its own pull request (ownPrWait) it read merged (unless this
// pass raised UNBLOCKED for it); or, for a task no later read is queued for, its issue
// reads closed or its tracked PR merged or closed while its state still says otherwise (a status older
// than its newest event). It is a code older Toolkit copies refuse, so it waits for the binding's
// min_toolkit (programme-readers.cjs).
function boardRowFindings({ parent, docs, observed, findings, board: facts, facts: known, unread, helpers }) {
  const { graphClass, taskBand, uatOwer, agentUatAt, shortSha, sgtMinute, cutText, AGENT_UAT_HOURS, NOW_BLOCKED, NOW_ON_HOLD } = helpers;
  const added = [];
  const unblocked = new Set(findings.filter(entry => entry.code === 'UNBLOCKED').map(entry => entry.issue));
  // Every PR this pass read, by number: the tracked ones and each task's discovered PR history.
  const prsRead = new Map();
  for (const pr of observed.prs?.values() || []) if (pr && isNumber(pr.number)) prsRead.set(pr.number, { state: pr.state, head: pr.head || null });
  for (const result of observed.prGraph?.discovery?.values() || []) for (const pr of result?.prs || []) if (isNumber(pr?.number) && !prsRead.has(pr.number)) prsRead.set(pr.number, { state: pr.state, head: pr.head || null });
  for (const outcome of parent.outcomes) {
    const self = { issue: outcome.issue, parent: parent.parent_issue };
    const doc = docs.get(outcome.issue);
    if (!doc || graphClass(outcome, doc) !== 'NOW') continue;
    // `held`: what still holds a task whose row reads as moving, such as a blocked one with checks running.
    const { status, held = status, reason, atWork, signOff } = taskBand(outcome, doc, facts);
    const said = [];
    const shown = [];
    const say = (text, why, fact = {}) => { said.push(text); shown.push({ why, ...fact }); };
    const own = ownPrWait(doc, facts);
    // Not only a BLOCKED row: a finished task holds nothing (holdsOn), so beside plain words the row moves on and no UNBLOCKED says to take it out.
    if (!unblocked.has(outcome.issue)) {
      const over = (what, end, why, number) => (held === NOW_BLOCKED ? say(`it is shown blocked on ${what}, which ${end}`, why, { number }) : say(`it still lists ${what}, which ${end}: remove that blocker`, 'blocker_met', { number }));
      for (const text of doc.blockers || []) {
        const wait = blockerWait(text);
        if (wait?.row || wait?.holds || (held !== NOW_BLOCKED && own({ wait }))) continue;
        // One whose words name something still open holds it yet.
        if (wait && namesMore(text, wait, self) && checkBlocker(text, known, compareVersions, self).result !== 'met') continue;
        if (wait?.kind === 'task' && known.known('issue', wait.target)?.state === 'closed') over(`task #${wait.target}`, 'closed', 'blocked_task_closed', wait.target);
        const pr = wait?.kind === 'pr' ? known.known('pr', wait.target) ?? prsRead.get(wait.target) : null;
        if (pr && (pr.merged === true || pr.state === 'MERGED')) over(`PR #${wait.target}`, 'merged', 'blocked_pr_merged', wait.target);
      }
    }
    // An idle row waiting on its own PR: a note keeps UNBLOCKED from being raised once it merges (PR 1823 G2 L5).
    if (!atWork && !signOff && ![NOW_BLOCKED, NOW_ON_HOLD].includes(held) && !unblocked.has(outcome.issue)) {
      for (const text of doc.blockers || []) {
        const wait = blockerWait(text);
        if (wait?.holds || !own({ wait })) continue;
        const pr = known.known('pr', wait.target) ?? prsRead.get(wait.target);
        if (pr && (pr.merged === true || pr.state === 'MERGED')) say(`it is shown waiting on its own PR #${wait.target}, which merged`, 'own_pr_merged', { number: wait.target });
      }
    }
    // A blocker on a row, or one that holds only a part of the task, is checked itself: met beside one that is not, no
    // UNBLOCKED says so (#1808 rows 49 and 118).
    for (const text of unblocked.has(outcome.issue) ? [] : doc.blockers || []) {
      const wait = blockerWait(text);
      if (!(wait?.row || wait?.holds) || checkBlocker(text, known, compareVersions, self).result !== 'met') continue;
      say(`it still lists ${waitPhrase(wait)}${wait.holds ? ` holding ${heldPhrase(wait.holds)}` : ''}, which is met: remove that blocker`, 'blocker_met', isNumber(wait.target) ? { number: wait.target } : {});
    }
    if (!unread?.has(outcome.issue)) {
      const issue = observed.issues.get(outcome.issue);
      if (issue?.state === 'closed') say(`its issue closed${issue.closed_at ? ` at ${String(issue.closed_at).slice(0, 16)}Z` : ''} while its state still shows it started and unfinished`, 'issue_closed', utc(issue.closed_at));
      const pr = isNumber(doc.pr?.number) && ['OPEN', 'DRAFT'].includes(doc.pr.state) ? prsRead.get(doc.pr.number) : null;
      if (pr && ['MERGED', 'CLOSED'].includes(pr.state)) say(`its PR #${doc.pr.number} is ${pr.state.toLowerCase()} while its state still says open`, `pr_${pr.state.toLowerCase()}`, { number: doc.pr.number });
    }
    // An agent UAT recorded STARTED reads as work in progress for a day (liveWork); past that, or with no
    // start time recorded (written before this binding read it), the row still says started with no result.
    if (uatOwer(doc) === 'agent' && agentUatAt(doc, doc.uat.at_head) === 'STARTED') {
      const started = Date.parse(String(doc.private.agent_uat.at ?? ''));
      if (!Number.isFinite(started) || facts.now - started >= AGENT_UAT_HOURS * HOUR_MS) {
        say(`its agent UAT at ${shortSha(doc.uat.at_head)} ${Number.isFinite(started) ? `started ${sgtMinute(started)} SGT and has no result after ${AGENT_UAT_HOURS} hours` : 'reads started with no start time recorded, so it never shows as at work'}: record its result or restart it`, 'uat_no_result', Number.isFinite(started) ? { at: new Date(started).toISOString() } : {});
      }
    }
    if (said.length) added.push({ code: 'BOARD_ROW_STALE', issue: outcome.issue, diagnostics: bounded(shown), detail: `shown ${status} (${cutText(reason, 120)}), but ${said.join('; ')}` });
  }
  return added;
}

module.exports = Object.freeze({ blockerFindings, boardRowFindings });
