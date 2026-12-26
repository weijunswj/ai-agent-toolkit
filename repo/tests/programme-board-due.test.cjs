'use strict';

// The sweep names a pull request ready to land that no train holds while a landing is in flight
// (TRAIN_BOARD_DUE), and a bot's pull request at once (BOT_PR_OPEN), both called out to the
// controller's turn-end check the same turn. Red on the parent: neither code existed, a ready pull
// request beside a running landing was named nowhere, and a bot's pull request waited 24 hours for
// PR_UNOWNED (the shard timings refresh sat open behind main for 4 hours on 26 November 2026).

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const cli = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');

const HOUR = 3600 * 1000;
const START = Date.parse('2026-11-27T09:00:00Z');
const iso = ms => new Date(ms).toISOString();
const sha = character => character.repeat(40);
const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const check = (name, status, conclusion) => ({ __typename: 'CheckRun', name, status, conclusion, completedAt: status === 'COMPLETED' ? iso(START) : null, databaseId: 1, checkSuite: { app: { databaseId: 15368 }, workflowRun: { event: 'pull_request', file: { path: '.github/workflows/validate.yml' } } }, isRequired: false });
const GREEN = [check('validate', 'COMPLETED', 'SUCCESS')];
const RUNNING = [check('validate', 'IN_PROGRESS', null)];
const RED = [check('validate', 'COMPLETED', 'FAILURE')];

function fixture({ trainsOff = false, minToolkit = null, required = ['validate'], list = null } = {}) {
  const repository = 'acme/app';
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  github.clock = START;
  const binding = state.validateBinding({
    schema: state.SCHEMA.bindingV2, repository, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: required, ...(trainsOff ? { task_prs: { merge_train: 'off' } } : {}), ...(list ? { task_prs: { auto_merge: 'after-gates', ask_owner: list } } : {}), ...(minToolkit ? { min_toolkit: minToolkit } : {}),
  });
  github.addIssue(421, { body: '## CURRENT\n' });
  const fx = { github, binding, now: START };
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => iso(fx.now), toolkitVersion: '3.9.0' });
  store.write('parent', 421, state.claimDocument(state.newParent({ repository, parentIssue: 421, outcomes: [] }), controller, {}), { sha: null, previous: null });
  fx.parent = () => store.read('parent', 421).doc;
  fx.pr = (number, { head = sha('a'), checks = GREEN, ...options } = {}) => github.addPr(number, { head, contexts: checks, createdAt: iso(START - HOUR), ...options });
  fx.pass_ = (number, head) => github.addComment(number, { body: `Toolkit-G2: PASS ${head} tier=NORMAL\nRoute: host-verified opus-5.6/xhigh pin=owner-claude/opus\nLows: 0\nMediums: 0`, association:'OWNER' });
  fx.train = (number, members, { head = sha('e'), branch = 'toolkit-train/one', ...options } = {}) => fx.pr(number, { head, branch, ...options,
    body: `## Merge train\n\n| Member | Reviewed head | Tier | Bump | Review |\n|---|---|---|---|---|\n${members.map(([pr, head]) => `| #${pr} | \`${head}\` | NORMAL | patch | x |`).join('\n')}\n` });
  fx.pass = () => new state.Reconciler({ store, reader: new state.ProgrammeGraphReader({ transport: github, repository }), mutator: new state.GitHubMutator({ transport: github, repository }),
    binding, writer: state.refreshWriter(fx.parent()), toolkitVersion: '3.9.0', refreshFacts: true, now: () => iso(fx.now) }).run({ apply: true });
  fx.open = code => (fx.parent().attention || []).filter(entry => entry.code === code && ['new', 'acknowledged'].includes(entry.state)).map(entry => entry.issue).sort((a, b) => a - b);
  return fx;
}

test('a ready pull request no train holds is named while a train is open, at once, with its head', () => {
  const fx = fixture();
  fx.train(50, [[7, sha('7')]]);
  fx.pr(7, { head: sha('7') }); fx.pass_(7, sha('7')); // on the train
  fx.pr(8, { head: sha('8') }); fx.pass_(8, sha('8')); // ready, on no train
  fx.pr(9, { head: sha('9'), checks: RED }); fx.pass_(9, sha('9')); // red
  fx.pr(10, { head: sha('b') }); fx.github.addComment(10, { body: `Toolkit-G2: FAIL ${sha('b')} tier=NORMAL`, association: 'OWNER' }); // failed review
  fx.pr(11, { head: sha('c') }); fx.github.addComment(11, { body: `Toolkit-G2: PASS ${sha('c')} tier=NORMAL`, association: 'CONTRIBUTOR' }); // not a writer
  fx.pr(12, { head: sha('d'), isDraft: true }); fx.pass_(12, sha('d')); // draft
  fx.pass();
  assert.deepEqual(fx.open('TRAIN_BOARD_DUE'), [8]);
  const entry = fx.parent().attention.find(row => row.code === 'TRAIN_BOARD_DUE');
  assert.equal(entry.head, sha('8'));
  // Called out to the turn-end check at once, not after four hours.
  const callout = state.netCallout(fx.parent().attention, START);
  assert.ok(callout.entries.some(row => row.code === 'TRAIN_BOARD_DUE' && row.ref === 'PR #8'), JSON.stringify(callout.entries));
});

test('main\'s required checks running count as a landing in flight; with main free the finding turns to LAND_DUE', () => {
  const fx = fixture();
  fx.pr(8, { head: sha('8') }); fx.pass_(8, sha('8'));
  fx.github.mainContexts = RUNNING;
  fx.pass();
  assert.deepEqual(fx.open('TRAIN_BOARD_DUE'), [8]);
  assert.deepEqual(fx.open('LAND_DUE'), []);
  // Main's checks done and no train open: it lands alone, so TRAIN_BOARD_DUE clears and LAND_DUE names it.
  fx.github.mainContexts = GREEN;
  fx.now += 60000;
  fx.pass();
  assert.deepEqual(fx.open('TRAIN_BOARD_DUE'), []);
  assert.deepEqual(fx.open('LAND_DUE'), [8]);
});

// #1430 row 5 (INT-TK421-1443): a ready pull request left waiting with main free is named too. Red on
// the parent (67b33a5): boardingOf returned no ready list when nothing was in flight, and a lone landing
// still in CI was not a landing at all.
test('S2.1 main free and one ready pull request: LAND_DUE at its head, saying it merges alone, called out at once', () => {
  const fx = fixture();
  fx.pr(2, { head: sha('2') }); fx.pass_(2, sha('2'));
  fx.github.mainContexts = GREEN;
  const report = fx.pass();
  assert.deepEqual(fx.open('LAND_DUE'), [2]);
  assert.equal(fx.parent().attention.find(row => row.code === 'LAND_DUE').head, sha('2'));
  assert.match(report.findings.find(row => row.code === 'LAND_DUE').detail, /with main free and nothing landing: it merges alone$/);
  assert.ok(state.netCallout(fx.parent().attention, START).entries.some(row => row.code === 'LAND_DUE' && row.ref === 'PR #2'));
});

test('S2.2 main free and two ready pull requests: LAND_DUE for both, saying they go as one train', () => {
  const fx = fixture();
  fx.pr(2, { head: sha('2') }); fx.pass_(2, sha('2'));
  fx.pr(4, { head: sha('4') }); fx.pass_(4, sha('4'));
  fx.github.mainContexts = GREEN;
  const report = fx.pass();
  assert.deepEqual(fx.open('LAND_DUE'), [2, 4]);
  const detail = number => report.findings.find(row => row.code === 'LAND_DUE' && row.issue === number).detail;
  assert.match(detail(2), /it and #4 go as one train$/);
  assert.match(detail(4), /it and #2 go as one train$/);
});

// Under an always-ask list the sweep keeps work that asks the owner and work that asks nobody apart, as find does
// (landing-route.cjs landingPlans). Red before: both went as one train, and a ready pull request that asks nobody was
// told to board behind a train that waits for the owner.
const LIST = [{ words: 'Who can sign in', paths: ['auth/**'] }];
test('S2.5 with an always-ask list each kind of ready pull request has its own step, and with none all is as before', () => {
  const said = (list, build = () => {}) => {
    const fx = fixture({ list });
    fx.pr(2, { head: sha('2'), files: ['b.txt'] }); fx.pass_(2, sha('2'));
    fx.pr(3, { head: sha('3'), files: ['auth/login.ts'] }); fx.pass_(3, sha('3'));
    fx.pr(4, { head: sha('4'), files: ['c.txt'] }); fx.pass_(4, sha('4'));
    fx.github.mainContexts = GREEN;
    build(fx);
    return Object.fromEntries(fx.pass().findings.filter(row => /^(LAND|TRAIN_BOARD)_DUE$/.test(row.code)).map(row => [row.issue, `${row.code} ${row.detail.replace(/^.*?required checks green\) /, '')}`]));
  };
  const apart = kind => `; it asks ${kind}, and the two kinds land apart`;
  assert.deepEqual(said(LIST), {
    2: `LAND_DUE with main free and nothing landing: it and #4 go as one train${apart('nobody')}`,
    3: `LAND_DUE with main free and nothing landing: it merges alone${apart('the owner')}`,
    4: `LAND_DUE with main free and nothing landing: it and #2 go as one train${apart('nobody')}`,
  });
  assert.deepEqual(Object.values(said(null)).map(line => line.replace(/#\d/g, '#n')), Array(3).fill('LAND_DUE with main free and nothing landing: it and #n, #n go as one train'));
  // A train that asks is open: the ones that ask nobody land beside it, and the one that asks boards.
  const asking = (fx, comment, options = {}) => {
    fx.pr(9, { head: sha('9'), files: ['auth/roles.ts'] }); fx.pass_(9, sha('9'));
    fx.train(50, [[9, sha('9')]], { files: ['auth/roles.ts'], ...options });
    if (comment) fx.github.addComment(50, comment);
  };
  const beside = said(LIST, fx => asking(fx));
  assert.match(beside[2], /^LAND_DUE with main free and nothing landing: it and #4 go as one train;/);
  assert.match(beside[3], /^TRAIN_BOARD_DUE while train #50 is open, and no train holds it;/);
  assert.match(said(null, fx => asking(fx))[2], /^TRAIN_BOARD_DUE while train #50 is open, and no train holds it$/);
  // In that train's landing turn the ones that ask nobody are owed nothing, for our own account's comment alone.
  const { turnComment } = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/landing-route.cjs'));
  const turn = { body: turnComment({ pr: 50, until: START + 50 * 60000, yes: 'a'.repeat(12) }), createdAt: iso(START - 60000) };
  assert.deepEqual(Object.keys(said(LIST, fx => asking(fx, turn))), ['3']);
  assert.deepEqual(said(LIST, fx => asking(fx, { ...turn, login: 'someone-else' })), beside);
  assert.deepEqual(said(LIST, fx => asking(fx, { ...turn, createdAt: iso(START - 61 * 60000) })), beside);
  assert.deepEqual(said(LIST, fx => asking(fx, turn, { checks: RED })), said(LIST, fx => asking(fx, null, { checks: RED })), 'a required check of the train failed');
  assert.deepEqual(said(null, fx => asking(fx, turn)), said(null, fx => asking(fx)));
  // A train that asks nobody but is stacked on that one cannot land without it, so nothing that asks nobody joins it.
  const stacked = said(LIST, fx => { asking(fx); fx.pr(8, { head: sha('8'), files: ['d.txt'] }); fx.pass_(8, sha('8')); fx.train(51, [[8, sha('8')]], { head: sha('f'), branch: 'toolkit-train/two', base: 'toolkit-train/one', files: ['d.txt'] }); });
  assert.deepEqual([stacked[2], stacked[4]], [beside[2], beside[4]]);
  assert.match(stacked[3], /^TRAIN_BOARD_DUE while train #51 is open/);
  // Where Toolkit's scripts are not beside this skill nobody can say what asks, so all of it does.
  const { OwnerWaits } = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-owner-waits.cjs'));
  const portable = askOwner => new OwnerWaits({ pulls: new Map() }, [], () => true, { eligible: null, riskTier: null, trainOwner: null }, { autoMerge: 'after-gates', askOwner }).asking([{ number: 50 }], [{ number: 2 }]);
  assert.deepEqual([[...portable(LIST)], portable(undefined)], [[2, 50], null]);
  // A list nobody can read makes everything ask, so nothing is told to land without the owner's train.
  assert.deepEqual(Object.values(said(LIST, fx => { fx.binding.task_prs.ask_owner = [{ words: 'x' }]; })).map(line => line.replace(/#\d/g, '#n')), Array(3).fill('LAND_DUE with main free and nothing landing: it and #n, #n go as one train'));
});

// #1467 S2 (INT-TK421-1525 3A): on 2-3 Dec 2026, 8 owed-check stops told the controller to land pull
// requests held on purpose for their Lows or an open Medium. A PASS that lists Lows above 0, or the
// optional `Mediums: <n>` line above 0, owes a fix first (FIX_DUE), so it is neither LAND_DUE nor
// TRAIN_BOARD_DUE; Lows 0 and Mediums 0 is ready. Since the round cap (#1467 S2, review-cap.cjs) a PASS
// needs both count lines: with either missing, or one that is not a count, it is never ready (it read as clean).
test('S2-1 a PASS with Lows or open Mediums above 0 is not ready to land, with main free or a train open', () => {
  const STAMP = 'Route: host-verified opus-5.6/xhigh pin=owner-claude/opus';
  const CASES = [
    // [why, extra verdict lines, ready]
    ['no Lows line and no Mediums line', '', false],
    ['Lows: 0 with no Mediums line', '\nLows: 0', false],
    ['Lows: 0 and Mediums: 0', '\nLows: 0\nMediums: 0', true],
    ['Lows: 0 and Mediums: 0 after a Rows line', '\nRows: 3\nLows: 0\nMediums: 0', true],
    ['Lows: 6', '\nLows: 6', false],
    ['Mediums: 1 with Lows: 0', '\nLows: 0\nMediums: 1', false],
    ['Mediums: 1 with no Lows line', '\nMediums: 1', false],
    ['Lows: 2 and Mediums: 1 after a Rows line', '\nRows: 3\nLows: 2\nMediums: 1\n---\nReport: x', false],
    ['a Mediums line that is not a count', '\nLows: 0\nMediums: some', false],
  ];
  for (const [why, lines, ready] of CASES) {
    for (const running of [false, true]) {
      const fx = fixture();
      fx.pr(2, { head: sha('2') });
      fx.github.addComment(2, { body: `Toolkit-G2: PASS ${sha('2')} tier=NORMAL\n${STAMP}${lines}`, association: 'OWNER' });
      fx.github.mainContexts = running ? RUNNING : GREEN;
      fx.pass();
      const code = running ? 'TRAIN_BOARD_DUE' : 'LAND_DUE';
      assert.deepEqual(fx.open(code), ready ? [2] : [], `${why}, ${code}`);
      assert.deepEqual(fx.open(running ? 'LAND_DUE' : 'TRAIN_BOARD_DUE'), [], `${why}, the other code`);
    }
  }
});

test('S2.3 a lone landing still in CI: the ready pull request is queued behind it, with no finding', () => {
  const fx = fixture();
  fx.pr(2, { head: sha('2') }); fx.pass_(2, sha('2'));
  fx.pr(3, { head: sha('3'), checks: RUNNING, files: ['repo/contracts/toolkit-local-bridge/version.json', 'x.txt'] });
  fx.github.mainContexts = GREEN;
  fx.pass();
  assert.deepEqual(fx.open('LAND_DUE'), []);
  assert.deepEqual(fx.open('TRAIN_BOARD_DUE'), []);
  // Once its checks are done main counts as free again, so a slow owner card holds nothing.
  fx.github.prs.get(3).contexts = GREEN;
  fx.now += 60000;
  fx.pass();
  assert.deepEqual(fx.open('LAND_DUE'), [2]);
});

test('S2.4 no weakening: main\'s checks running and a ready pull request on no train keeps TRAIN_BOARD_DUE', () => {
  const fx = fixture();
  fx.pr(2, { head: sha('2') }); fx.pass_(2, sha('2'));
  fx.github.mainContexts = RUNNING;
  const report = fx.pass();
  assert.deepEqual(fx.open('TRAIN_BOARD_DUE'), [2]);
  assert.match(report.findings.find(row => row.code === 'TRAIN_BOARD_DUE').detail, /while main's required checks run, and no train holds it$/);
  assert.deepEqual(fx.open('LAND_DUE'), []);
});

// G2 Low: right after a merge GitHub has not made main's check runs yet, so a required check with no run
// at a new main head counts as running (a landing in flight); once the head is ten minutes old, a check
// with no run there (one that runs on pull requests only) does not hold a landing open.
test('a required check with no run yet at a new main head is a landing in flight, until the head is ten minutes old', () => {
  const fx = fixture();
  fx.pr(8, { head: sha('8') }); fx.pass_(8, sha('8'));
  fx.github.mainContexts = [];
  fx.github.mainCommittedAt = iso(START - 60000);
  fx.pass();
  assert.deepEqual(fx.open('TRAIN_BOARD_DUE'), [8]);
  fx.now = START + 10 * 60000;
  fx.github.clock = fx.now;
  fx.pass();
  assert.deepEqual(fx.open('TRAIN_BOARD_DUE'), [], 'eleven minutes on, a check that never ran on main holds nothing');
});

test('a bot\'s pull request is named on the first sweep that sees it; a dependency update is left to its own workflow', () => {
  const fx = fixture();
  fx.pr(20, { head: sha('2'), author: 'example-governance[bot]', branch: 'toolkit/shard-timings-1' });
  fx.pr(21, { head: sha('3'), author: 'dependabot[bot]', branch: 'dependabot/npm/x' });
  fx.pr(22, { head: sha('4') });
  fx.pass();
  assert.deepEqual(fx.open('BOT_PR_OPEN'), [20]);
  assert.deepEqual(fx.open('PR_UNOWNED'), [], 'the other two are under 24 hours old');
  const callout = state.netCallout(fx.parent().attention, START);
  assert.ok(callout.entries.some(row => row.code === 'BOT_PR_OPEN' && row.ref === 'PR #20'));
  assert.match(state.FINDING_CODES.BOT_PR_OPEN.next_action, /gh pr update-branch <n>/);
});

// Owner decision of 30 Nov 2026 (INT-TK421-1448): the "ready PR waiting" findings are act-only. They take
// no acknowledgement and sit on the work queue; they clear when the PR lands or boards, or once disposed
// with the recorded reason it cannot (its own review failed, or the owner said hold). Red on the parent:
// TRAIN_BOARD_DUE took a 4-hour ack, which postponed boarding PRs 1619 and 1620 on 30 Nov.
test('act-only: ack is refused for LAND_DUE and TRAIN_BOARD_DUE, a reasoned dispose is taken, and both are on the work queue', () => {
  for (const [code, mainContexts] of [['LAND_DUE', GREEN], ['TRAIN_BOARD_DUE', RUNNING]]) {
    const fx = fixture();
    fx.pr(2, { head: sha('2') }); fx.pass_(2, sha('2'));
    fx.github.mainContexts = mainContexts;
    fx.pass();
    const entry = fx.parent().attention.find(row => row.code === code);
    assert.ok(entry, code);
    assert.ok(state.WORK_QUEUE_CODES.has(code), `${code} is on the work queue`);
    const doc = JSON.parse(JSON.stringify(fx.parent()));
    assert.throws(() => state.answerFinding(doc, { id: entry.id, state: 'acknowledged', next: 'later', now: iso(START) }), { code: 'QUEUE_FINDING_NEEDS_ACTION' }, code);
    const disposed = state.answerFinding(doc, { id: entry.id, state: 'disposed', reason: 'the owner said hold', now: iso(START) });
    assert.equal(disposed.attention.find(row => row.id === entry.id).state, 'disposed');
    assert.match(state.FINDING_CODES[code].next_action, /dispose it with that reason/);
  }
});

// G2 round 1 L6: with merge trains off, a ready pull request still merges alone, so it is named.
test('merge trains off: each ready pull request is LAND_DUE, to merge alone, even while main\'s checks run', () => {
  const fx = fixture({ trainsOff: true });
  fx.pr(2, { head: sha('2') }); fx.pass_(2, sha('2'));
  fx.pr(4, { head: sha('4') }); fx.pass_(4, sha('4'));
  fx.github.mainContexts = RUNNING;
  const report = fx.pass();
  assert.deepEqual(fx.open('LAND_DUE'), [2, 4]);
  assert.deepEqual(fx.open('TRAIN_BOARD_DUE'), []);
  assert.match(report.findings.find(row => row.code === 'LAND_DUE').detail, /with merge trains off here: it merges alone$/);
});

// G2 round 1 L7: a fork's pull request with a member table is no train here, as the finder reads it.
test('a fork\'s pull request with a merge-train table is no train: it neither holds members nor counts as a landing', () => {
  const fx = fixture();
  fx.pr(60, { head: sha('e'), branch: 'toolkit-train/fork', headRepository: 'someone/fork',
    body: `## Merge train\n\n| Member | Reviewed head | Tier | Bump | Review |\n|---|---|---|---|---|\n| #2 | \`${sha('2')}\` | NORMAL | patch | x |\n` });
  fx.pr(2, { head: sha('2') }); fx.pass_(2, sha('2'));
  fx.github.mainContexts = GREEN;
  fx.pass();
  assert.deepEqual(fx.open('LAND_DUE'), [2], 'main is free and #2 is on no train of this repository');
});

// G2 Low on PR 1641 (R2-L5): a pull request whose head repository is gone (a deleted fork) read as this
// repository's own train, so its member table held ready pull requests and counted as a landing.
test('R2-L5: a pull request with no head repository is no train either', () => {
  const fx = fixture();
  fx.pr(60, { head: sha('e'), branch: 'toolkit-train/gone', headRepository: null,
    body: `## Merge train\n\n| Member | Reviewed head | Tier | Bump | Review |\n|---|---|---|---|---|\n| #2 | \`${sha('2')}\` | NORMAL | patch | x |\n` });
  fx.pr(2, { head: sha('2') }); fx.pass_(2, sha('2'));
  fx.github.mainContexts = GREEN;
  fx.pass();
  assert.deepEqual(fx.open('LAND_DUE'), [2], 'main is free and #2 is on no train of this repository');
});

// G2 Low on PR 1638 (R2-L1), the sweep's side: a train whose boarding failed is closed to joiners on
// every computer once its `Ejected:` comment is posted, though its body waits for its CI to end.
test('R2-L1: an Ejected comment from a writer on the train closes it; the sweep then reads the train as closed', () => {
  const route = fx => state.landingDue({ reader: new state.ProgrammeGraphReader({ transport: fx.github, repository: 'acme/app' }), binding: fx.binding, now: iso(fx.now) });
  const build = association => {
    const fx = fixture();
    fx.train(50, [[1, sha('1')]]);
    if (association) fx.github.addComment(50, { body: `Ejected: #1 at ${sha('1').slice(0, 12)} (red CI); this train takes no more joiners.`, association });
    fx.pr(2, { head: sha('2') }); fx.pass_(2, sha('2'));
    fx.github.mainContexts = RUNNING;
    return route(fx);
  };
  assert.equal(build(null).route, 'JOIN', 'control: an open train at the front takes joiners while main runs');
  assert.equal(build('NONE').route, 'JOIN', 'a comment from an account that cannot write here counts for nothing');
  assert.equal(build('OWNER').route, 'STACK_ONTO', 'the posted comment closes the train');
});

// Red on the parent: the sweep raised TRAIN_BOARD_DUE for a pull request the open train had just ejected, so the
// owed check sent it back to the train it left.
test('a pull request an open train ejected at its head raises no TRAIN_BOARD_DUE until it has a new commit', () => {
  const fx = fixture();
  fx.train(50, [[1, sha('1')]]);
  fx.github.addComment(50, { body: `Ejected: #2 at ${sha('2').slice(0, 12)} (red CI); this train takes no more joiners.`, association: 'OWNER' });
  for (const [number, head] of [[2, sha('2')], [4, sha('4')]]) { fx.pr(number, { head }); fx.pass_(number, head); }
  fx.pass();
  assert.deepEqual(fx.open('TRAIN_BOARD_DUE'), [4], 'the other ready one is still named');
  fx.pr(2, { head: sha('5') });
  fx.pass_(2, sha('5'));
  fx.pass();
  assert.deepEqual(fx.open('TRAIN_BOARD_DUE'), [2, 4]);
});

// #1030 row 3 (the sweep backstop, INT-TK421-1599): main red at its head is MAIN_RED, bound to that head,
// called out at once and never disposed, for every landing route; it clears once main's head checks stop
// failing. Red on the parent: no such code, so on 5 Dec 2026 a red main after a lone merge went unseen.
test('MAIN_RED: a failed required check at main\'s head is named at once, bound to that head, and clears when main is green', () => {
  const fx = fixture({ minToolkit: '3.229.0' });
  fx.pr(8, { head: sha('8') }); // an open pull request, so the pass reads the boarding facts
  fx.github.mainHead = sha('9');
  fx.github.mainContexts = [check('tests-linux', 'COMPLETED', 'SUCCESS'), check('gate', 'COMPLETED', 'FAILURE'), check('validate', 'COMPLETED', 'FAILURE')];
  const report = fx.pass();
  const entry = (fx.parent().attention || []).find(row => row.code === 'MAIN_RED');
  assert.ok(entry, JSON.stringify(fx.parent().attention));
  assert.deepEqual([entry.issue, entry.head, entry.state], [null, sha('9'), 'new']);
  assert.match(JSON.stringify(report), /main is red at 9999999: required validate failed \(failing jobs: gate, validate\)/);
  assert.ok(state.netCallout(fx.parent().attention, START).entries.some(row => row.code === 'MAIN_RED'), 'called out at once');
  const doc = JSON.parse(JSON.stringify(fx.parent()));
  assert.throws(() => state.answerFinding(doc, { id: entry.id, state: 'disposed', reason: 'later', now: iso(START) }), { code: 'FINDING_NO_DISPOSE' });
  // A new red head is a new finding; green at the head clears it.
  fx.github.mainContexts = [check('validate', 'COMPLETED', 'SUCCESS')];
  fx.now += 60000;
  fx.pass();
  assert.equal((fx.parent().attention || []).filter(row => row.code === 'MAIN_RED' && ['new', 'acknowledged'].includes(row.state)).length, 0);
});

// PR 1858's first review (G2 r1): M2, with no required list a job its workflow skipped is no failure;
// L1, a read of main cut short holds MAIN_RED instead of clearing it; L2, a landing finding raised while
// main is red says so.
test('MAIN_RED with no required list: a green main with a skipped job raises none', () => {
  const fx = fixture({ minToolkit: '3.229.0', required: [] });
  fx.pr(8, { head: sha('8') });
  fx.github.mainHead = sha('9');
  fx.github.mainContexts = [check('validate', 'COMPLETED', 'SUCCESS'), check('Refresh the shard timings', 'COMPLETED', 'SKIPPED')];
  fx.pass();
  assert.deepEqual(fx.open('MAIN_RED'), []);
  // A real failure still raises it.
  fx.github.mainContexts = [check('validate', 'COMPLETED', 'FAILURE'), check('Refresh the shard timings', 'COMPLETED', 'SKIPPED')];
  fx.now += 60000;
  fx.pass();
  assert.deepEqual(fx.open('MAIN_RED'), [null]);
});

test('MAIN_RED stays open when a later read of main is cut short', () => {
  const fx = fixture({ minToolkit: '3.229.0' });
  fx.pr(8, { head: sha('8') });
  fx.github.mainHead = sha('9');
  fx.github.mainContexts = RED;
  fx.pass();
  assert.deepEqual(fx.open('MAIN_RED'), [null]);
  // Main is still red; this read reports another page of main's contexts.
  const request = fx.github.request.bind(fx.github);
  fx.github.request = (...args) => {
    const response = request(...args);
    const target = response?.json?.data?.repository?.defaultBranchRef?.target;
    if (target?.statusCheckRollup?.contexts?.pageInfo) target.statusCheckRollup.contexts.pageInfo.hasNextPage = true;
    return response;
  };
  fx.now += 60000;
  fx.pass();
  assert.deepEqual(fx.open('MAIN_RED'), [null], 'a read cut short cleared a live MAIN_RED');
});

test('a landing finding raised while main is red names MAIN_RED', () => {
  const fx = fixture({ minToolkit: '3.229.0' });
  fx.pr(8, { head: sha('8') }); fx.pass_(8, sha('8'));
  fx.github.mainHead = sha('9');
  fx.github.mainContexts = RED;
  const report = fx.pass();
  assert.deepEqual(fx.open('LAND_DUE'), [8]);
  assert.match(report.findings.find(row => row.code === 'LAND_DUE').detail, /; main is red at 9999999 \(MAIN_RED\): fix main first, then land$/);
  // Green main: the plain detail.
  fx.github.mainContexts = GREEN;
  fx.now += 60000;
  assert.match(fx.pass().findings.find(row => row.code === 'LAND_DUE').detail, /it merges alone$/);
});

// The work queue's line for `code` on pull request 8, as `programme.cjs attention` prints it.
function queueLine(t, fx, code) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'board-due-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let out = '';
  cli.main(['attention'], { transport: fx.github, binding: fx.binding, originUrl: 'https://github.com/acme/app.git', repoRoot: dir,
    toolkitVersion: '3.9.0', lockFile: path.join(dir, 'pass.lock'), attentionDir: dir, environment: {}, now: () => iso(fx.now), stdout: { write: text => { out += text; } }, stderr: { write: () => {} } });
  return out.split('\n').find(line => line.includes(` ${code} #8: `)) || out;
}

// PR 1858 G2 L5: the attention work queue prints each landing finding's next step; while MAIN_RED is open
// that step says first that main is red, naming the finding. Red on main: it printed only LAND_DUE's
// fixed "land it this turn".
test('the attention work queue says main is red on a landing finding while MAIN_RED is open', t => {
  const fx = fixture({ minToolkit: '3.229.0' });
  fx.pr(8, { head: sha('8') }); fx.pass_(8, sha('8'));
  fx.github.mainHead = sha('9');
  fx.github.mainContexts = RED;
  fx.pass();
  const line = () => queueLine(t, fx, 'LAND_DUE');
  const red = fx.parent().attention.find(row => row.code === 'MAIN_RED' && row.state === 'new');
  assert.ok(red, JSON.stringify(fx.parent().attention));
  assert.ok(line().endsWith(`LAND_DUE #8: Controller: main is red at 9999999 (${red.id} MAIN_RED): fix main first and land nothing on it until it is green; then land or board it as the train finder says (\`node <Toolkit>/repo/scripts/toolkit-merge-train.cjs find --pr <n> --out <file>\`). If not, dispose it with that reason`), line());
  // Green main: MAIN_RED clears and the step is the plain one.
  fx.github.mainContexts = GREEN;
  fx.now += 60000;
  fx.pass();
  assert.match(line(), /LAND_DUE #8: Controller: land it this turn \(/);
});

// PR 2047 G2 L1 (task 1030 row 66). Red before: the main-red note stood before the whole landing step, so the two ran
// to about 400 characters on the work queue, whose steps are at most 300 (findingCodeProblems).
test('a landing step on the work queue stays within its 300 characters while MAIN_RED is open', t => {
  for (const [code, build] of [['LAND_DUE', fx => fx], ['TRAIN_BOARD_DUE', fx => fx.train(50, [[7, sha('7')]])]]) {
    const fx = fixture({ minToolkit: '3.229.0' });
    build(fx);
    fx.pr(8, { head: sha('8') }); fx.pass_(8, sha('8'));
    fx.github.mainHead = sha('9');
    fx.github.mainContexts = RED;
    fx.pass();
    const attention = fx.parent().attention;
    const red = attention.find(row => row.code === 'MAIN_RED' && row.state === 'new');
    const entry = attention.find(row => row.code === code && row.issue === 8);
    assert.ok(red && entry, `${code}: ${JSON.stringify(attention)}`);
    const step = queueLine(t, fx, code).split(` ${code} #8: `)[1];
    assert.match(step, new RegExp(`main is red at 9999999 \\(${red.id} MAIN_RED\\): fix main first and land nothing on it`), code);
    assert.ok(step.length <= 300, `${code}: ${step.length} characters: ${step}`);
  }
});

test('MAIN_RED waits for readers: a binding whose min_toolkit does not read it raises none', () => {
  const fx = fixture();
  fx.pr(8, { head: sha('8') });
  fx.github.mainContexts = RED;
  fx.pass();
  assert.deepEqual(fx.open('MAIN_RED'), []);
});
