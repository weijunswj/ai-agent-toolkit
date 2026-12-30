'use strict';

// Turning governance on in a repository that already has work: a task closed before that day is listed once and never
// reopened (programme-governance-start.cjs), and a computer's run leaves the programme page's archive comments to the
// governance App wherever the App is set up, before its first comment too (programme-sweep-app.cjs).

const assert = require('node:assert/strict');
const test = require('node:test');
const { BOT, NOW, ON, at, closedTasks, newPage, state } = require('./support/programme-turn-on-fixture.cjs');

test('row 91: a task closed before governance was turned on is listed and stays closed; one closed after reopens', () => {
  const fx = closedTasks({ 316: at(ON, -24 * 30), 375: at(ON, -1), 380: at(ON, 1) });
  const { findings } = fx.pass();
  for (const issue of [316, 375]) {
    assert.equal(fx.stateOf(issue), 'closed', `#${issue} closed before the turn-on stays closed`);
    assert.equal(fx.notices(issue), 0, `#${issue} gets no reopen notice`);
    assert.ok(fx.listed(issue), `#${issue} is listed for the controller`);
    assert.match(findings.find(entry => entry.code === 'CLOSED_ROWS_UNTICKED' && entry.issue === issue).detail, /checkbox row\(s\) unticked; closed before .*, so it is not reopened: tick its rows, or settle it with dispose and a reason$/, 'and its finding says why it stays closed');
  }
  assert.equal(fx.stateOf(380), 'open', 'a task closed after the turn-on still reopens');
  assert.equal(fx.notices(380), 1);
});

test('row 92: a local run before the App has posted leaves the archive comments to it, and the page gets one set', () => {
  const f = newPage();
  const report = f.local();
  assert.deepEqual(f.archives().map(comment => comment.user?.login || comment.login), [], 'the local run posts no archive comment');
  assert.deepEqual(report.holds, []);
  for (const issue of f.finished()) assert.ok(f.shows(issue), `#${issue}'s row stays on the page until the App archives it`);
  assert.deepEqual(f.cloud().holds, []);
  assert.deepEqual(f.archives().map(comment => comment.login), [BOT], 'the App posts the one comment');
  for (const issue of f.finished()) assert.ok(!f.shows(issue), `#${issue}'s row is archived`);
  assert.deepEqual(f.local().holds, []);
  assert.equal(f.archives().length, 1, 'and no later run posts a copy');
});

test('row 91: the turn-on time is read once and kept, and a settled old close stays off the list', () => {
  const fx = closedTasks({ 316: at(ON, -24 * 30) });
  fx.pass();
  assert.equal(fx.historyReads(), 1);
  assert.equal(fx.kept().at, ON, 'kept as the time the pull request merged');
  fx.pass(); fx.pass();
  assert.equal(fx.historyReads(), 1, 'later passes read nothing more for an older close');
  assert.equal(fx.run(['dispose', '--finding', fx.listed(316).id, '--reason', 'closed before governance']).error, null);
  fx.pass();
  assert.equal(fx.listed(316), null, 'listed once');
  // Turned off and on again: a close after the kept time is checked against the history, and the later turn-on is kept.
  const now = new Date(fx.github.clock).toISOString();
  fx.github.addProgrammeVersion({ pr: 301, at: at(now, 1), on: false });
  fx.github.addProgrammeVersion({ pr: 302, at: at(now, 3) });
  Object.assign(fx.github.issues.get(316), { closed_at: at(now, 2) });
  fx.pass();
  assert.equal(fx.stateOf(316), 'closed');
  assert.ok(fx.listed(316), 'a new close is a new finding');
  assert.equal(fx.kept().at, at(now, 3));
});

test('row 91: a history that cannot be read reopens nothing, says so once, and the next pass goes on', () => {
  const fx = closedTasks({ 380: at(ON, 1), 381: at(ON, 2) });
  let failing = true;
  fx.github.intercept(call => (failing && call.path === 'graphql' && call.body.query.includes('programmeFileHistory') ? { status: 502, json: {} } : undefined));
  const { holds } = fx.pass();
  assert.deepEqual(holds.map(hold => hold.code), ['GOVERNANCE_START_UNREAD']);
  assert.match(holds[0].detail, /so no closed task was reopened; the next pass tries again$/);
  assert.deepEqual([fx.stateOf(380), fx.stateOf(381), fx.kept()], ['closed', 'closed', null]);
  failing = false;
  assert.deepEqual(fx.pass().holds, []);
  assert.deepEqual([fx.stateOf(380), fx.stateOf(381)], ['open', 'open']);
});

test('row 92: the App is asked about only when there is something to archive, and its own sweep never asks', () => {
  const asked = f => f.github.calls.filter(call => /\/actions\/|\/contents\/\.github\/workflows\//.test(call.path)).length;
  const f = newPage({ groups: ['QUEUED'] });
  f.local();
  assert.equal(asked(f), 0, 'nothing to archive');
  const g = newPage();
  g.cloud();
  assert.equal(asked(g), 0, 'the App\'s own sweep');
  g.local();
  assert.equal(asked(g), 0, 'all archived');
});

test('row 389: a sign-in that may not list the App\'s secrets is told so, and the rest of its pass goes on', () => {
  const pass = status => {
    const f = newPage({ app: { at: at(NOW, -1), last: at(NOW, -1) } });
    f.github.intercept(call => (call.path.includes('actions/secrets') ? { status, json: { message: 'Resource not accessible by personal access token' } } : undefined));
    const report = f.local({ queued: { pass: 1, since: null, queue: [], canRead: () => true, record: null } });
    return { report, posted: f.archives().length, mark: report.results.find(entry => entry.kind === 'advance_pr_watermark').outcome };
  };
  const { report, posted, mark } = pass(403);
  assert.deepEqual([posted, report.holds, mark], [0, [], 'DONE'], 'nothing is archived, nothing held, and the pull request mark moves');
  assert.match(report.summary, /could not be read \(HTTP 403\): GitHub does not let this sign-in read it, so this run posted no archive comment; the rows stay on the page/);
  assert.doesNotMatch(report.next_action, /ARCHIVE_APP_UNREAD/);
  const failed = pass(502);
  assert.deepEqual([failed.posted, failed.report.holds.map(hold => hold.code), failed.report.archive_unread], [0, ['ARCHIVE_APP_UNREAD'], undefined], 'a read that only failed is held and tried again');
});

test('row 92: rows that wait for an App whose sweep stopped raise SWEEP_STUCK once, with why', () => {
  const f = newPage({ app: { at: at(NOW, -200), last: at(NOW, -25) } });
  const { findings, holds } = f.local();
  const stuck = findings.filter(finding => finding.code === 'SWEEP_STUCK');
  assert.deepEqual(holds, []);
  assert.deepEqual(stuck.map(finding => finding.detail), [`rows wait on the programme page to be archived, and the App's sweep last ended a run well at ${at(NOW, -25)}`]);
  assert.match(state.FINDING_CODES.SWEEP_STUCK.next_action, /its sweep has ended no run well for a day or the App is no longer set up; check its last runs/);
});
