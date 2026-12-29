'use strict';

// Turning governance on in a repository that already has work: a task closed before that day is listed once and never
// reopened (programme-governance-start.cjs), and a computer's run leaves the programme page's archive comments to the
// governance App wherever the App is set up, before its first comment too (programme-sweep-app.cjs).

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const { CHILD_REOPEN_READERS_SINCE } = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-readers.cjs'));
const { fixture } = require('./support/programme-net-fixture.cjs');
const { pageFixture } = require('./support/programme-page-fixture.cjs');

const HOUR = 3600 * 1000;
const at = (time, hours) => new Date(Date.parse(time) + hours * HOUR).toISOString();
const unticked = '## DONE WHEN\n- [ ] the first row\n- [ ] the second row\n';
const done = doc => Object.assign(doc, { lifecycle: 'DONE', closed_by_sweep: true });
const ON = '2026-10-20T08:00:30.000Z';

// A programme whose tasks closed as completed at the given times ({ issue: closed_at }) with every row unticked, in a
// repository whose programme file has the given versions (oldest first; see FakeGitHub addProgrammeVersion).
function closedTasks(closes, versions = [{ pr: 300, at: ON }]) {
  const numbers = Object.keys(closes).map(Number);
  const fx = fixture(numbers.map(issue => ({ issue, state: 'closed', body: unticked, doc: done })), { minToolkit: CHILD_REOPEN_READERS_SINCE });
  for (const issue of numbers) Object.assign(fx.github.issues.get(issue), { state_reason: 'completed', closed_at: closes[issue] });
  fx.github.programmeVersions = [];
  for (const version of versions) fx.github.addProgrammeVersion(version);
  fx.stateOf = issue => fx.github.issues.get(issue).state;
  fx.notices = issue => fx.github.commentsOf(issue).filter(comment => comment.body.startsWith('<!-- toolkit-child-reopen:')).length;
  fx.historyReads = () => fx.github.calls.filter(call => call.path === 'graphql' && call.body.query.includes('programmeFileHistory')).length;
  fx.listed = issue => fx.open('CLOSED_ROWS_UNTICKED', issue);
  return fx;
}

test('row 91: a task closed before governance was turned on is listed and stays closed; one closed after reopens', () => {
  const fx = closedTasks({ 316: at(ON, -24 * 30), 375: at(ON, -1), 380: at(ON, 1) });
  fx.pass();
  for (const issue of [316, 375]) {
    assert.equal(fx.stateOf(issue), 'closed', `#${issue} closed before the turn-on stays closed`);
    assert.equal(fx.notices(issue), 0, `#${issue} gets no reopen notice`);
    assert.ok(fx.listed(issue), `#${issue} is listed for the controller`);
  }
  assert.equal(fx.stateOf(380), 'open', 'a task closed after the turn-on still reopens');
  assert.equal(fx.notices(380), 1);
});

// The programme page of a repository whose sweep App is set up and has posted nothing, with finished rows to archive.
const NOW = '2026-11-09T00:00:00.000Z';
const BOT = 'toolkit-bot[bot]';
function newPage({ app = { at: at(NOW, -1), last: null }, ...options } = {}) {
  const f = pageFixture(state, { count: 6, groups: ['RETIRED', 'QUEUED'], hand: '# Programme\n\nKept.\n', ...options });
  if (app) f.github.setUpSweepApp(app);
  f.local = (extra = {}) => { f.github.login = 'owner'; return f.make(extra).run({ apply: true }); };
  f.cloud = () => { f.github.login = BOT; return f.make({ cloud: true }).run({ apply: true }); };
  f.archives = () => [...f.github.comments.values()].filter(comment => comment.issue === 12 && comment.body.startsWith('<!-- programme-page-archive key='));
  f.finished = () => f.parent().outcomes.filter(outcome => outcome.class === 'RETIRED').map(outcome => outcome.issue);
  f.shows = issue => f.page().includes(`|#${issue}|`);
  f.stuck = () => (f.parent().attention || []).find(entry => entry.code === 'SWEEP_STUCK' && ['new', 'acknowledged'].includes(entry.state)) || null;
  return f;
}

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
