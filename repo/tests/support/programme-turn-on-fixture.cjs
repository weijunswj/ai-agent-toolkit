'use strict';

// A repository where governance has just been turned on: tasks closed as completed before and after it, and a programme
// page with finished rows to archive while the governance App has posted nothing yet.

const path = require('node:path');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const { CHILD_REOPEN_READERS_SINCE } = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-readers.cjs'));
const { replacePage } = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-page-write.cjs'));
const { controller, fixture } = require('./programme-net-fixture.cjs');
const { pageFixture } = require('./programme-page-fixture.cjs');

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
  // GraphQL answers are read as the product reads them (graphqlData), an empty or a refused one too.
  fx.github.graphql = (query, variables) => state.graphqlData(fx.github.request('POST', 'graphql', { query, variables }));
  fx.stateOf = issue => fx.github.issues.get(issue).state;
  fx.notices = issue => fx.github.commentsOf(issue).filter(comment => comment.body.startsWith('<!-- toolkit-child-reopen:')).length;
  fx.historyReads = () => fx.github.calls.filter(call => call.path === 'graphql' && call.body.query.includes('programmeFileHistory')).length;
  // Puts another turn-on time in the parent document, or takes it out (null).
  fx.keep = record => fx.store.mutate('parent', 421, { writer: controller, change: doc => { const { governance_on: _, ...rest } = doc.private; return { ...doc, private: record ? { ...rest, governance_on: record } : rest }; } });
  fx.kept = () => fx.parent().private.governance_on || null;
  fx.listed = issue => fx.open('CLOSED_ROWS_UNTICKED', issue);
  return fx;
}

// The programme page of a repository whose sweep App is set up and has posted nothing, with finished rows to archive.
const NOW = '2026-11-09T00:00:00.000Z';
const BOT = 'toolkit-bot[bot]';
function newPage({ app = { at: at(NOW, -1), last: null }, ...options } = {}) {
  const f = pageFixture(state, { count: 6, groups: ['RETIRED', 'QUEUED'], hand: '# Programme\n\nKept.\n', ...options });
  if (app) f.github.setUpSweepApp(app);
  // A computer's run (`queued` makes it a sweep), and the App's own.
  f.local = (options = {}) => { f.github.login = 'owner'; return f.make(options.queued ? { refreshFacts: true, writer: state.refreshWriter(f.parent()) } : {}).run({ apply: true, ...options }); };
  f.cloud = () => { f.github.login = BOT; return f.make({ cloud: true }).run({ apply: true }); };
  f.archives = () => [...f.github.comments.values()].filter(comment => comment.issue === 12 && comment.body.startsWith('<!-- programme-page-archive key='));
  f.finished = () => f.parent().outcomes.filter(outcome => outcome.class === 'RETIRED').map(outcome => outcome.issue);
  // One open task ends as not planned, so its row is new to the archive.
  f.retire = (issue = 101) => {
    Object.assign(f.github.issues.get(issue), { state: 'closed', state_reason: 'not_planned', closed_at: f.github.tick(), updated_at: f.github.tick() });
    f.store.mutate('parent', 12, { writer: f.writer, change: doc => { doc.outcomes.find(outcome => outcome.issue === issue).class = 'RETIRED'; return doc; } });
  };
  f.shows = issue => f.page().includes(`|#${issue}|`);
  f.stuck = () => (f.parent().attention || []).find(entry => entry.code === 'SWEEP_STUCK' && ['new', 'acknowledged'].includes(entry.state)) || null;
  return f;
}

module.exports = { BOT, HOUR, NOW, ON, at, closedTasks, newPage, replacePage, state, unticked };
