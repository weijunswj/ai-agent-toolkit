'use strict';

// The attention cache keeps the most actionable and newest open findings (#1808 row 1, INT-TK421-1631
// Q1 A). With more open net findings than the cache holds (NET_LIMIT), it keeps work-queue findings
// first, then new ones, then acknowledged ones past their due time, then acknowledged ones in date, and
// FREEZE_HELD (self-clearable) last, newest first within each rank. Red-first: the writer kept the oldest
// NET_LIMIT, so the newest findings, the most actionable on a busy stretch, were the ones dropped.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
const attentionCache = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');
const { laneSettingsHome } = require('./support/lane-settings.cjs');

const HOUR = 3600 * 1000;
const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const temps = [];
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cache-rank-')); temps.push(dir); return dir; };
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });

const NOW = '2026-12-10T10:00:00.000Z';
const at = hours => new Date(Date.parse(NOW) - hours * HOUR).toISOString();

// An attention list built the way passes build it: each group raised by foldAttention at its own time,
// then answered as the group says. Groups: { code, from, count, hoursAgo, ack: null | 'in-date' | 'overdue' }.
function attentionOf(groups) {
  let list = [];
  for (const group of groups) {
    const issues = Array.from({ length: group.count }, (_, n) => group.from + n);
    issues.forEach((issue, n) => {
      list = state.foldAttention(list, { source: 'reconcile', complete: false, now: at(group.hoursAgo - n / 100), seen: [{ code: group.code, issue }] });
    });
    if (!group.ack) continue;
    for (const entry of list) {
      if (entry.code !== group.code || !issues.includes(entry.issue)) continue;
      entry.state = 'acknowledged';
      // In date: answered an hour ago, due in five hours. Overdue: answered two days ago, due a day after.
      if (group.ack === 'in-date') Object.assign(entry, { changed_at: at(1), due: at(-5) });
      else Object.assign(entry, { changed_at: at(48), due: at(24) });
    }
  }
  return list;
}

function fixture(attention) {
  const repository = 'acme/app';
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  github.clock = Date.parse(NOW);
  const catalogue = [{ issue: 500, class: 'COMMITTED', parent: 421, order: 1 }];
  const binding = state.validateBinding({
    schema: state.SCHEMA.bindingV2, repository, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'],
  });
  github.addIssue(421, { body: '## CURRENT\n' });
  github.addIssue(500, { parent: 421, body: 'Nearest child: none, a new area\n\n## DONE WHEN\n\n- [ ] The task is done.\n' });
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => NOW, toolkitVersion: '3.9.0' });
  const parent = state.claimDocument(state.newParent({ repository, parentIssue: 421, outcomes: catalogue }), controller, {});
  parent.attention = attention;
  assert.deepEqual(state.validateParent(parent), [], 'the fixture parent is valid');
  store.write('parent', 421, parent, { sha: null, previous: null });
  store.write('child', 500, state.newChild({ repository, outcome: catalogue[0] }), { sha: null, previous: null });
  const attentionDir = tmp();
  const deps = { transport: github, binding, originUrl: 'https://github.com/acme/app.git', settingsHome: laneSettingsHome({ repository, directory: tmp() }), repoRoot: tmp(), toolkitVersion: '3.9.0',
    lockFile: path.join(tmp(), 'pass.lock'), attentionDir, environment: {}, now: () => NOW, stdout: { write: () => {} }, stderr: { write: () => {} } };
  return {
    // `attention` writes this computer's cache from the parent it reads.
    cached() {
      cli.main(['attention', '--json'], deps);
      return attentionCache.readCache(repository, { attentionDir, now: () => NOW }).net;
    },
  };
}

const issuesOf = (net, code) => net.filter(entry => entry.code === code).map(entry => entry.issue).sort((a, b) => a - b);
const range = (from, count) => Array.from({ length: count }, (_, n) => from + n);

test('R1 over the limit, the cache keeps work-queue, new and overdue findings and drops answered and held ones first', () => {
  const net = fixture(attentionOf([
    { code: 'CHILD_ADDED', from: 1000, count: 100, hoursAgo: 300 },
    { code: 'CHILD_ADDED', from: 2000, count: 40, hoursAgo: 150, ack: 'in-date' },
    { code: 'CHILD_ADDED', from: 3000, count: 20, hoursAgo: 120, ack: 'overdue' },
    { code: 'CHILD_ADDED', from: 4000, count: 50, hoursAgo: 3 },
    { code: 'FREEZE_HELD', from: 5000, count: 60, hoursAgo: 2 },
    { code: 'TASK_IDLE', from: 6000, count: 30, hoursAgo: 1 },
  ])).cached();
  assert.equal(net.length, attentionCache.NET_LIMIT);
  assert.deepEqual(issuesOf(net, 'TASK_IDLE'), range(6000, 30), 'every work-queue finding, the newest of all, is kept');
  const added = issuesOf(net, 'CHILD_ADDED');
  assert.deepEqual(added, [...range(1000, 100), ...range(3000, 20), ...range(4000, 50)], 'every new and overdue finding is kept; no acknowledged one in date');
  assert.deepEqual(issuesOf(net, 'FREEZE_HELD'), [], 'FREEZE_HELD only fills what is left');
});

test('R2 FREEZE_HELD fills the room left, newest first, after every answered finding', () => {
  const net = fixture(attentionOf([
    { code: 'CHILD_ADDED', from: 1000, count: 150, hoursAgo: 200 },
    { code: 'CHILD_ADDED', from: 2000, count: 10, hoursAgo: 100, ack: 'in-date' },
    { code: 'FREEZE_HELD', from: 5000, count: 45, hoursAgo: 90 },
    { code: 'FREEZE_HELD', from: 7000, count: 45, hoursAgo: 1 },
  ])).cached();
  assert.equal(net.length, attentionCache.NET_LIMIT);
  assert.deepEqual(issuesOf(net, 'CHILD_ADDED'), [...range(1000, 150), ...range(2000, 10)]);
  // Within a group a higher issue number was raised later, so the newest 40 are 7005 to 7044.
  assert.deepEqual(issuesOf(net, 'FREEZE_HELD'), range(7005, 40), 'the newest held pages fill the last 40 places');
});

test('R3 under the limit the cache holds every open net finding, oldest first as before', () => {
  const net = fixture(attentionOf([
    { code: 'FREEZE_HELD', from: 5000, count: 3, hoursAgo: 1 },
    { code: 'CHILD_ADDED', from: 1000, count: 3, hoursAgo: 50 },
    { code: 'TASK_IDLE', from: 6000, count: 2, hoursAgo: 10, ack: 'in-date' },
  ])).cached();
  assert.equal(net.length, 8);
  const times = net.map(entry => Date.parse(entry.changed_at));
  assert.deepEqual(times, [...times].sort((a, b) => a - b), 'kept in the order readers already had: oldest first');
});
