'use strict';

// The controller takeover's governance check (toolkit-governance.cjs takeover-check, INT-TK421-1739 and
// INT-TK421-1740): governance on, off, each way the two can disagree, and GitHub not answering.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const support = require('./support/governance-summary-fixture.cjs');

const scripts = path.join(__dirname, '..', 'scripts');
const { offCheck } = require(path.join(scripts, 'toolkit-governance-takeover.cjs'));
const { FILES } = require(path.join(scripts, 'toolkit-governance-workflows.cjs'));
const turnoff = require(path.join(scripts, 'toolkit-governance-turnoff.cjs'));
const takeoverRun = require('../../skills/github-program-reconciler/scripts/programme-takeover.cjs');
const { SLUG, SETTINGS_ON, healthy, takeoverCheck: check, reply, tickets, epochOf, governedSince, QUIET, otherChat, run, says } = support;

test('on, with every row in order: one line, nothing for the owner or the controller', async t => {
  const said = await check(healthy(t));
  assert.deepEqual([said.state, said.in_order, said.controller], ['on', true, []], said.text);
  assert.equal(said.text.split('\n').length, 1);
});

// The failure of 16 December 2026: GitHub did not allow auto-merge, and the takeover said nothing.
test('on, with auto-merge off on GitHub: the table, Toolkit\'s own question last, and nothing changed until the owner\'s yes', async t => {
  const ctx = healthy(t);
  const changed = [];
  let allowed = false;
  ctx.cli = { ...ctx.cli,
    securityReader: () => ({ ok: true, ...SETTINGS_ON, allow_auto_merge: allowed, binding: { status: 'ok', text: fs.readFileSync(path.join(ctx.repo, '.github', 'toolkit-programme.json'), 'utf8') } }),
    securityWriter: (slug, plan) => { const settings = Object.keys(plan).filter(key => plan[key]); changed.push(...settings); allowed = true; return settings.map(setting => ({ setting, ok: true, reason: null })); } };
  const said = await check(ctx);
  assert.deepEqual([said.state, said.in_order], ['on', false], said.text);
  assert.match(said.text, /^\| 1\.1 \| Auto-merge \| [^|]+ \| OUT OF DATE - chosen ON, but GitHub does not allow auto-merge \|/m);
  assert.match(said.text, /^1\. \*\*Question: /m);
  assert.match(said.text, /^\*\*Governance: [^\n]*\n\n\| # \| What \|/, 'the table right under the status line, as in toolkit governance');
  assert.ok(said.text.indexOf('\n| 1.11 |') < said.text.indexOf('Waiting for you: '), 'and everything the owner has to do under it');
  assert.match(said.text.trim().split('\n').at(-1), /^\*\*Next: .*question 1 above/);
  assert.deepEqual(changed, [], 'asking changes nothing');
  const shown = takeoverRun.formatTakeover({ done_line: 'Takeover done.', owed: [], next_action: 'Next.', table: said });
  assert.ok(shown.includes(`---\n${said.text}\n---\n`), 'the takeover prints the question exactly');
  // The owner's reply in the same chat is the yes, as after toolkit governance.
  const answered = await reply(ctx, '1A');
  assert.equal(answered.code, 0, answered.err + answered.out);
  assert.equal(changed.length > 0, true, answered.out);
  assert.equal((await check(ctx)).in_order, true, 'read again after the yes: in order');
});

test('on, with what the controller fixes: named as the controller\'s, not asked of the owner', async t => {
  const said = await check(healthy(t, 'name: Our own auto-merge\non: pull_request\njobs:\n  merge:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ours\n'));
  assert.deepEqual(said.controller, ['1.1 Auto-merge: your controller, in a pull request', '1.6 Security settings: your controller, in a pull request']);
  assert.doesNotMatch(said.text, /\*\*Question: /, 'nothing here is the owner\'s');
});

// Red before (3.327.0): a takeover's run without --apply runs this check too, and it filed the task below while
// its answer said "Nothing was written."
test('on, with a CI weakness: the check files nothing unless the takeover has claimed, then files it once, and names it after that', async t => {
  const ctx = healthy(t, 'name: Our own auto-merge\non: pull_request\njobs:\n  merge:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ours\n');
  const { WeaknessTasks } = require(path.join(scripts, 'toolkit-governance-weakness.cjs'));
  const issues = [], writes = [];
  ctx.cli = { ...ctx.cli, weaknessTasks: new WeaknessTasks({ request: (method, endpoint, input) => {
    if (method === 'GET' && endpoint.endsWith('/parent')) return { ok: true, value: { number: 1 } };
    if (method === 'GET') return { ok: true, value: issues };
    writes.push(`${method} ${endpoint}`);
    if (endpoint.endsWith('/sub_issues')) return { ok: true, value: {} };
    issues.push({ number: 42, id: 4200, ...input });
    return { ok: true, value: { number: 42, id: 4200 } };
  } }) };
  const unfiled = await check(ctx);
  assert.match(unfiled.text, /Not filed as a task \(this check files nothing\); your controller files it\./);
  assert.deepEqual(writes, [], 'nothing is written on GitHub');
  const run = { holds: [{ code: 'ALREADY_HOLDER', detail: 'This session holds the parent.' }], owed: [], work: { gates: [], rows: [], unreadable: [], slots: null, unread: { slots: 'offline' } }, parent: { issue: 1, epoch: 2 }, table: unfiled };
  assert.match(takeoverRun.formatTakeover(run), /Nothing was written\./, 'and that is what the run says');
  const claimed = await check(ctx, '--file-tasks');
  assert.match(claimed.text, /Filed as #42 under #1\./);
  assert.equal(writes.length, 2, 'one task, linked under the parent');
  assert.match((await check(ctx)).text, /Already filed as #42, still open\./, 'the next check names it');
  assert.equal(writes.length, 2, 'and files nothing');
});

test('on, with a row not read: read once more, then named, never shown as fine', async t => {
  const ctx = healthy(t);
  let reads = 0;
  const answers = ctx.cli.workflowReader;
  ctx.cli = { ...ctx.cli, workflowReader: () => { reads += 1; return { ok: false, reason: 'gh-unavailable' }; } };
  const said = await check(ctx);
  assert.equal(reads, 2, 'a row not read is read once more');
  assert.equal(said.in_order, false);
  assert.deepEqual(said.unread, ['1.1 Auto-merge', '1.10 Cloud workflows', '1.11 Guards']);
  assert.match(said.text, /^\| 1\.10 \| Cloud workflows \| [^|]+ \| NOT READ - /m);
  // Answered the second time: in order.
  reads = 0;
  ctx.cli = { ...ctx.cli, workflowReader: slug => { reads += 1; return reads === 1 ? { ok: false, reason: 'gh-unavailable' } : answers(slug); } };
  assert.equal((await check(ctx)).in_order, true);
});

test('on, but the programme file is only the one read earlier: not read, never in order', async t => {
  const ctx = healthy(t);
  ctx.cli = { ...ctx.cli, refresh: () => ({ refreshed: false, error: 'offline' }) };
  const said = await check(ctx);
  assert.deepEqual([said.state, said.in_order], ['not-read', false], said.text);
  assert.match(said.text, /Nothing here says it is in order/);
});

// Seen on a computer at full load: the first read's short limit ran out, and a cached file kept the longer one from being tried.
test('on, with the first read of the programme file out of time: read once more with the longer limit, then every row', async t => {
  const ctx = healthy(t);
  const budgets = [];
  ctx.cli = { ...ctx.cli, refresh: (cwd, budget) => { budgets.push(budget?.timeout || null); return budgets.length === 1 ? { refreshed: false, error: 'timed-out' } : { refreshed: true }; } };
  const said = await check(ctx);
  assert.deepEqual([said.state, said.in_order], ['on', true], said.text);
  assert.equal(budgets.length, 2);
  assert.ok(budgets[1] > 5000, 'the second read has the longer limit');
});

// Row 162 (INT-TK421-1768): a table with nothing new in it is neither shown nor asked again, whichever chat it was shown in.
test('red-first: a takeover in a new chat says a table the owner already saw unchanged in one line, and shows it in full once anything changed', async t => {
  const ctx = governedSince(t);
  const github = support.fakeGitHub(ctx);
  const first = await run(ctx, ['setup']);
  assert.match(first.out, /^1\. \*\*Question: Fix the drifted GitHub settings\?\*\*$/m);
  const next = otherChat(ctx, 'session-takeover');
  const said = await check(next, '--file-tasks');
  assert.deepEqual([said.state, said.in_order], ['on', false]);
  assert.match(said.text, /^Governance here is as last shown to you in another chat \(\d{4}-\d\d-\d\d\), so the table is not shown again: 1 waiting for you \(1\.5 Branch protection and rulesets\)\. Say toolkit governance to see the table\.$/);
  assert.equal(said.outdated.length, 1, 'the controller still gets every row that is owed');
  assert.equal(tickets(ctx).pendingFor('session-takeover', epochOf(ctx)), null, 'nothing was asked there');
  // What the owner says under the line still counts.
  says(ctx, 'leave the GitHub settings alone', 'session-takeover');
  github.alerts = 'disabled';
  const changed = await check(otherChat(ctx, 'session-later'));
  assert.match(changed.text, /^\| 1\.5 \|/m);
  assert.match(changed.text, /^1\. \*\*Question: /m);
});

// ---- governance off ---------------------------------------------------------------------------------

const NO = Object.freeze({ rule: 'L1', state: 'DISABLED', repository: SLUG });
const FILE_OFF = Object.freeze({ rule: 'M2', state: 'DISABLED', repository: SLUG });
const active = files => () => ({ ok: true, actions: true, workflows: files.map(file => ({ path: file, state: 'active' })) });
const QUIET_GITHUB = Object.freeze({ fileState: () => 'off', rulesets: { list: () => ({ ok: true, dependabotRules: [], rulesets: [{ id: 3, name: 'the owner\'s own' }] }) }, workflowReader: active(['.github/workflows/ci.yml']), textReader: () => ({ ok: false }) });
const off = (state, found = {}) => offCheck(state, { ...QUIET_GITHUB, ...found });
const SWEEP = FILES.programmeSweep;
const GUARD = FILES.personalDataGuard;
const GUARD_TEXT = fs.readFileSync(path.join(__dirname, '..', '..', 'skills', 'secure-ci-cd', 'templates', 'github-actions', path.basename(GUARD)), 'utf8');

test('off, and off is real: one line, whichever says no, with no table and no setup offered', () => {
  for (const state of [NO, FILE_OFF]) {
    const said = off(state);
    assert.deepEqual([said.state, said.in_order], ['off', true], said.text);
    assert.equal(said.text.split('\n').length, 1);
    assert.doesNotMatch(said.text, /\||Question|toolkit governance|set ?up/i);
  }
  for (const rule of ['R1', 'R8', 'S1', 'R1s']) {
    const said = offCheck({ rule, state: 'DISABLED' }, { fileState: () => assert.fail('nothing to read there') });
    assert.equal(said.state, 'off', rule);
  }
});

test('off, but something of it is still on: each is named in the one question, and nothing is changed', () => {
  const rulesets = turnoff.rulesetNames();
  for (const [label, state, found, named] of [
    ['this clone says no, the merged file says on', NO, { fileState: () => 'on' }, /its default branch says on/],
    ['the programme sweep still runs', FILE_OFF, { workflowReader: active([SWEEP]) }, /GitHub still runs the programme sweep cloud workflow\./],
    ['a Toolkit guard still runs', FILE_OFF, { workflowReader: active([GUARD]), textReader: () => ({ ok: true, text: GUARD_TEXT }) }, /GitHub still runs the personal data guard guard|GitHub still runs the personal data guard/],
    ['a Toolkit ruleset is left', NO, { rulesets: { list: () => ({ ok: true, dependabotRules: [], rulesets: [{ id: 1, name: rulesets[1] }] }) } }, new RegExp(`still holds the "${rulesets[1]}" ruleset\\.`)],
    ['the programme state is still locked for the sweep', FILE_OFF, { rulesets: { list: () => ({ ok: true, dependabotRules: [], rulesets: [{ id: 1, name: rulesets[2] }] }) } }, new RegExp(`"${rulesets[2]}"`)],
    ['two at once, beside one part not read', NO, { fileState: () => 'on', workflowReader: () => ({ ok: false, reason: 'gh-unavailable' }) }, /Not read just now: its workflows\./],
  ]) {
    const said = off(state, { ...found });
    assert.deepEqual([said.state, said.in_order], ['conflict', false], `${label}: ${said.text}`);
    assert.match(said.text, named, label);
    assert.match(said.text, /Nothing was changed\.$/m, label);
    assert.equal((said.text.match(/\*\*Question: /g) || []).length, 1, `${label}: one question`);
    assert.equal(said.text.split('\n').at(-1), '**Next: answer question 1 above with 1A or 1B.**', label);
  }
});

test('off: the repository\'s own copy of a guard, a workflow switched off and Actions switched off are not governance left running', () => {
  for (const [label, found] of [
    ['changed by its owner', { workflowReader: active([GUARD]), textReader: () => ({ ok: true, text: 'name: mine\non: push\n' }) }],
    ['switched off', { workflowReader: () => ({ ok: true, actions: true, workflows: [{ path: SWEEP, state: 'disabled_manually' }] }) }],
    ['Actions off', { workflowReader: () => ({ ok: true, actions: false, workflows: [{ path: SWEEP, state: 'active' }] }) }],
    ['a plan with no rulesets', { rulesets: { list: () => ({ ok: false, reason: 'plan-has-no-rulesets' }) } }],
  ]) assert.equal(off(NO, found).state, 'off', label);
});

test('GitHub not answering is neither off nor a conflict, and undecided is said as undecided', () => {
  for (const [label, state, found, named] of [
    ['the file', NO, { fileState: () => 'not-checked' }, /its programme file/],
    ['the workflows', NO, { workflowReader: () => ({ ok: false, reason: 'gh-unavailable' }) }, /its workflows/],
    ['a guard\'s text', NO, { workflowReader: active([GUARD]) }, /its workflows/],
    ['the rulesets', NO, { rulesets: { list: () => ({ ok: false, reason: 'gh-unavailable' }) } }, /its rulesets/],
    ['the merged settings', NO, { unread: true }, /the settings merged for it/],
    ['nothing merged read yet', { rule: 'U1', state: 'UNAVAILABLE', repository: SLUG }, { fileState: () => 'on' }, /GitHub could not be read/],
    ['a programme file that cannot be used', { rule: 'M0', state: 'ERROR', repository: SLUG }, {}, /cannot be used/],
  ]) {
    const said = off(state, found);
    assert.deepEqual([said.state, said.in_order], ['not-read', false], `${label}: ${said.text}`);
    assert.match(said.text, named, label);
    assert.doesNotMatch(said.text, /Question/, label);
  }
  const undecided = off({ rule: 'R7', state: 'UNDECIDED', repository: SLUG });
  assert.deepEqual([undecided.state, undecided.in_order], ['undecided', false]);
});

test('the command reads off through the same check, from a clone whose merged file says off', async t => {
  const ctx = governedSince(t);
  const { recordMerged } = require('./toolkit-governed-fixture-support.cjs');
  recordMerged(ctx.repo, { registryPath: ctx.registryOptions.registryPath, text: JSON.stringify({ schema: 'toolkit.programme-binding.v2', repository: SLUG, governance: 'disabled' }) });
  ctx.cli = { ...QUIET, offReaders: { ...QUIET_GITHUB, workflowReader: active([SWEEP]) } };
  const said = await check(ctx);
  assert.equal(said.state, 'conflict', said.text);
  assert.equal(tickets(ctx).pendingFor(support.SESSION, epochOf(ctx)), null, 'its question is the chat\'s, never an answer to the table');
});

test('the takeover runs the check as its own process; one that does not finish is not read, never fine', t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-takeover-check-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const said = takeoverRun.governanceCheck(folder);
  assert.deepEqual([said.state, said.in_order], ['off', true], said.text);
  assert.equal(takeoverRun.governanceCheck(folder, { fileTasks: true }).state, 'off', 'the takeover that has claimed runs the same check');
  const missing = takeoverRun.governanceCheck(path.join(folder, 'gone'));
  assert.deepEqual([missing.state, missing.in_order], ['not-read', false]);
});
