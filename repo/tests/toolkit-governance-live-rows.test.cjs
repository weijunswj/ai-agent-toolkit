'use strict';

// What each governance table row says when the live read behind it finds a fault, finds nothing, or fails
// (INT-TK421-1738 point 10), as a controller takeover's check reads it (toolkit-governance.cjs takeover-check):
// one fault never reads ON in one row and off in another, and a row not read is never left out.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const support = require('./support/governance-summary-fixture.cjs');

const scripts = path.join(__dirname, '..', 'scripts');
const steps = require(path.join(scripts, 'toolkit-governance-steps.cjs'));
const summary = require(path.join(scripts, 'toolkit-governance-summary.cjs'));
const { FILES } = require(path.join(scripts, 'toolkit-governance-workflows.cjs'));
const { healthy, takeoverCheck: check, tableOf, cellsOf, fakeGitHub } = support;

// Each row's status in a takeover's table, by its number.
const statuses = said => Object.fromEntries(tableOf(said.text).map(line => [/^\| ([\d.]+)/.exec(line)[1], cellsOf(line)[2]]));

// Red before (G2 round 1, H1): Auto-merge said ON while Cloud workflows said the workflow that does it was
// switched off, or was not read.
test('Auto-merge names the same fault as Cloud workflows: its workflow or all of GitHub Actions off, not listed yet, or the list not read', async t => {
  const list = support.ALL_RUN().workflows;
  for (const [label, read, merges, flows, who] of [
    ['the workflow switched off', { ok: true, actions: true, workflows: list.map(item => (item.path === FILES.dependencyAutoMerge ? { ...item, state: 'disabled_manually' } : item)) },
      'OUT OF DATE - chosen ON, but switched off on GitHub: dependency auto-merge', /Switched off on GitHub: dependency auto-merge/, '1.1 Auto-merge: your yes to question 1'],
    ['GitHub Actions switched off', { ok: true, actions: false, workflows: [] },
      'OUT OF DATE - chosen ON, but GitHub Actions is switched off here', /GitHub Actions is switched off here/, '1.1 Auto-merge: you, with the GitHub Actions step below'],
    ['a workflow GitHub does not list yet', { ok: true, actions: true, workflows: list.filter(item => item.path !== FILES.dependencyAutoMerge) },
      'OUT OF DATE - chosen ON, but GitHub does not run yet: dependency auto-merge', /GitHub does not run yet: dependency auto-merge/, '1.1 Auto-merge: GitHub, which lists a new workflow shortly after its merge'],
    ['the list not read', { ok: false, reason: 'gh-unavailable' }, /^NOT READ - chosen ON; GitHub was not read \(/, /^NOT READ - /, null],
  ]) {
    const ctx = healthy(t);
    ctx.cli = { ...ctx.cli, workflowReader: () => read };
    const said = await check(ctx);
    const rows = statuses(said);
    if (typeof merges === 'string') assert.equal(rows['1.1'], merges, label); else assert.match(rows['1.1'], merges, label);
    assert.match(rows['1.10'], flows, label);
    assert.equal(said.in_order, false, label);
    if (who) assert.ok(said.outdated.includes(who), `${label}: ${said.outdated.join(' | ')}`);
    else assert.ok(said.unread.includes('1.1 Auto-merge'), `${label}: ${said.unread.join(' | ')}`);
  }
});

// Red before (G2 round 1, M2): "no cloud sweep has signed in yet" while one was running or when the list was
// not read, and ON from a sweep of any age. The real reader, against a list answered as `gh run list` does.
test('the GitHub App row goes by the newest finished sweep, with its date: one running, an old one, none, and a list not read', async t => {
  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  const run = (status, conclusion = '', createdAt = now) => ({ status, conclusion, createdAt, url: 'https://github.com/example-owner/example-repo/actions/runs/1' });
  const good = run('completed', 'success');
  const gh = runs => (command, args) => {
    if (!runs) return { status: 1, stdout: '' };
    const value = flag => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
    return { status: 0, stdout: JSON.stringify(runs.filter(entry => !value('--status') || entry.status === value('--status')).slice(0, Number(value('-L')))) };
  };
  for (const [label, runs, said, inOrder] of [
    ['finished', [good], `ON - its last cloud sweep signed in on ${today}`, true],
    ...['queued', 'in_progress', 'pending'].map(status => [`${status}, one finished before it`, [run(status), good], `ON - its last cloud sweep signed in on ${today}`, true]),
    ['cancelled before it ran, one finished before it', [run('completed', 'cancelled'), good], `ON - its last cloud sweep signed in on ${today}`, true],
    ['failed', [run('completed', 'failure'), good], `NOT READ - set up, but its last cloud sweep, on ${today}, ended failure`, false],
    ['a success from long ago', [run('completed', 'success', '2025-01-05T19:23:00Z')], 'NOT READ - set up, but its last cloud sweep signed in on 2025-01-05, more than 3 days ago', false],
    ['only one still running', [run('in_progress')], 'NOT READ - set up, but no cloud sweep has finished yet', false],
    ['none', [], 'NOT READ - set up, but no cloud sweep has finished yet', false],
    ['the list not read', null, 'NOT READ - set up, but its cloud sweeps could not be read', false],
  ]) {
    const finishedSweepReader = slug => steps.lastFinishedSweep(slug, { spawn: gh(runs) });
    const facts = { app: { variable: 'found', secret: 'found' }, sweep: finishedSweepReader('example-owner/example-repo') };
    const { rows, unread } = summary.summaryRows(facts);
    assert.equal(rows.find(row => row.key === 'app').status, said, label);
    assert.equal(unread.some(entry => entry.key === 'app'), !inOrder, label);
    // Through the whole takeover check, for one of each kind.
    if (!/^in_progress|long ago|list not read/.test(label)) continue;
    const ctx = healthy(t);
    ctx.cli = { ...ctx.cli, finishedSweepReader };
    const checked = await check(ctx);
    assert.equal(checked.in_order, inOrder, `${label}: ${checked.text}`);
    if (!inOrder) assert.deepEqual([checked.unread, statuses(checked)['1.4']], [['1.4 GitHub App'], said], label);
  }
});

// Red before (G2 round 1, L1): OUT OF DATE, though nothing that was read was behind, and not read again.
test('a settings row read only in part is not read, is read once more, and is listed; with drift beside it, it is both', async t => {
  const ctx = healthy(t);
  const answers = ctx.cli.rulesetReader;
  let reads = 0;
  ctx.cli = { ...ctx.cli, rulesetReader: () => { reads += 1; return { ok: false, reason: 'gh-unavailable' }; } };
  const said = await check(ctx);
  assert.match(statuses(said)['1.5'], /^NOT READ - On: 1 item; Not checked here yet: 1 item/);
  assert.ok(reads >= 2, 'read once more');
  assert.deepEqual([said.in_order, said.unread, said.outdated], [false, ['1.5 Branch protection and rulesets'], []], said.text);
  reads = 0;
  ctx.cli = { ...ctx.cli, rulesetReader: slug => { reads += 1; return reads === 1 ? { ok: false, reason: 'gh-unavailable' } : answers(slug); } };
  assert.equal((await check(ctx)).in_order, true, 'answered the second time');
  const drifted = healthy(t);
  fakeGitHub(drifted, { squash: true });
  drifted.cli = { ...drifted.cli, rulesetReader: () => ({ ok: false, reason: 'gh-unavailable' }) };
  const both = await check(drifted);
  assert.deepEqual(both.unread, ['1.5 Branch protection and rulesets'], both.text);
  assert.ok(both.outdated.some(item => item.startsWith('1.5 Branch protection and rulesets: your yes to question 1')), both.outdated.join(' | '));
});

// Red before (G2 round 1, L2): the row was left out, and the takeover said every row was read.
test('a failed check for old instruction copies shows its row as not read', async t => {
  const ctx = healthy(t);
  const { LeftoverScan } = require(path.join(scripts, 'toolkit-leftover-files.cjs'));
  const inspect = LeftoverScan.prototype.inspect;
  t.after(() => { LeftoverScan.prototype.inspect = inspect; });
  for (const [label, fails] of [['it stops', () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); }], ['one of the files cannot be read', root => ({ root, name: 'x', scanned: true, governed: true, files: [], unproven: [{ file: 'AGENTS.md', reason: 'it could not be read' }] })], ['it cannot read the files', root => ({ root, name: 'x', scanned: false, reason: 'its files could not be read' })]]) {
    LeftoverScan.prototype.inspect = fails;
    const said = await check(ctx);
    assert.equal(statuses(said)['1.13'], 'NOT READ - the files here could not be checked', label);
    assert.deepEqual([said.in_order, said.unread], [false, ['1.13 Toolkit instruction copies']], label);
  }
});

test('a Toolkit source checkout keeps that row hidden, because its copies are removed by hand', async t => {
  const version = require(path.join(scripts, 'toolkit-version.cjs'));
  const ctx = healthy(t);
  for (const file of ['repo/scripts/sync-agent-instruction-shims.cjs', version.VERSION_REL_PATH, '.claude-plugin/plugin.json']) {
    const to = path.join(ctx.repo, file);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(path.join(__dirname, '..', '..', file), to);
  }
  assert.equal(version.isToolkitSourceCheckout(ctx.repo), true, 'the folder reads as a Toolkit source checkout');
  assert.equal((await check(ctx)).in_order, true, 'nothing is raised for it');
});
