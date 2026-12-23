'use strict';

// Merge trains follow governance: they run only while the merged binding has governance enabled and
// task_prs.merge_train is not off, and land names the auto route only on the task auto-merge switch.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const train = require('../scripts/toolkit-merge-train.cjs');
const governance = require('../scripts/toolkit-governance-state.cjs');
const programmeState = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { fixture, built, MEMBER_BODY, routeFacts } = require('./support/merge-train-fixture.cjs');
const checkFacts = require('./support/check-facts.cjs');

const v2 = (extra = {}) => ({
  schema: 'toolkit.programme-binding.v2', repository: 'example/repo', governance: 'enabled',
  parents: [{ issue: 1, record_prefix: 'INT-EX-' }],
  store: { kind: 'github', repository: 'example/TRANSPORT-repo', branch: 'main', path: 'state/example/repo/' },
  required_checks: ['validate'], ...extra,
});

test('binding: task_prs.merge_train is on or off beside auto_merge, and nothing else', () => {
  for (const value of ['on', 'off']) assert.equal(programmeState.validateBinding(v2({ task_prs: { merge_train: value } })).task_prs.merge_train, value);
  assert.ok(programmeState.validateBinding(v2({ task_prs: { auto_merge: 'after-gates', merge_train: 'off' } })));
  for (const task_prs of [{ merge_train: 'maybe' }, { merge_train: true }, { trains: 'on' }]) {
    assert.throws(() => programmeState.validateBinding(v2({ task_prs })), /task_prs may hold only auto_merge \(off or after-gates\) and merge_train \(off or on\)/);
  }
  const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'contracts', 'programme-state', 'binding-v2.schema.json'), 'utf8'));
  assert.deepEqual(schema.properties.task_prs.properties.merge_train, { enum: ['off', 'on'] });
  assert.equal(governance.trainSwitchOf(v2({ task_prs: { merge_train: 'off' } })), 'off');
  assert.equal(governance.trainSwitchOf(v2()), null);
});

test('mergeTrain: on only in a fresh enabled binding, where no key means on', t => {
  const f = fixture(t);
  const read = () => governance.mergeTrain(f.repo, f.opts.registryOptions);
  assert.deepEqual([read().on, read().reason], [true, 'default-on']);
  f.governed({ merge_train: 'on' });
  assert.deepEqual([read().on, read().reason], [true, 'repository-on']);
  f.governed({ merge_train: 'off' });
  assert.deepEqual([read().on, read().reason], [false, 'repository-off']);
  f.governed(null, { governance: 'disabled' });
  assert.deepEqual([read().on, read().reason], [false, 'fresh-enabled-binding-required']);
  assert.equal(governance.mergeTrain(f.repo, { userHome: path.join(f.root, 'empty-home'), testOnly: true }).on, false, 'no binding read: off');
  assert.equal(governance.mergeTrain(null).on, false);
});

test('with trains off, build, catchup and land refuse; verify, body and eject still run', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const { result, out } = built(f, [f.member(1, one), f.member(2, two)]);
  const live = path.join(f.root, 'live.json');
  fs.writeFileSync(live, JSON.stringify({ default_branch: 'main', ...checkFacts.live(result.head, checkFacts.GREEN), merge_states: { 50: 'clean' }, 50: { state: 'OPEN', base: 'main', head: result.head, body: MEMBER_BODY }, 1: { state: 'OPEN', head: one, body: MEMBER_BODY }, 2: { state: 'OPEN', head: two, body: MEMBER_BODY } }));
  for (const binding of [[{ merge_train: 'off' }], [null, { governance: 'disabled' }]]) {
    f.governed(...binding);
    const off = /merge trains are off here \((repository-off|fresh-enabled-binding-required)\).*Merge each ready pull request alone/;
    assert.throws(() => train.run(['build', '--manifest', f.manifestFile({ members: [f.member(1, one)] }, 'again.json'), '--branch', 'toolkit-train/two', '--main', 'main'], f.repo, f.opts), off);
    assert.throws(() => train.run(['catchup', '--manifest', out, '--branch', 'toolkit-train/one', '--main', 'main'], f.repo, f.opts), off);
    assert.throws(() => train.run(['land', '--manifest', out, '--pr', '50', '--head', result.head, '--main', 'main', '--live', live], f.repo, f.opts), off);
    const cli = f.cli('land', '--manifest', out, '--pr', '50', '--head', result.head, '--main', 'main', '--live', live);
    assert.equal(cli.status, 1);
    assert.match(JSON.parse(cli.stdout).error, off);
    assert.equal(train.run(['verify', '--manifest', out, '--head', result.head, '--main', 'main'], f.repo, f.opts).ok, true);
    assert.equal(train.run(['body', '--manifest', out], f.repo, f.opts).ok, true);
  }
  assert.equal(train.run(['eject', '--manifest', out, '--branch', 'toolkit-train/one', '--pr', '2', '--reason', 'governance turned off', '--main', 'main'], f.repo, f.opts).ok, true);
});

test('a stale read of the binding asks for a fresh read, not a lone merge', t => {
  const f = fixture(t);
  const bindingCache = require('../scripts/toolkit-governance-binding.cjs');
  const identity = governance.readIdentity(f.repo);
  const file = bindingCache.cacheFileFor(governance.userStateDirectory(f.opts.registryOptions), identity.repository_id);
  const entry = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...entry, fetched_at: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString() }));
  const stale = /merge trains could not be confirmed on here \(fresh-enabled-binding-required\): read it again online with .*toolkit-governance\.cjs" status, then retry\./;
  assert.throws(() => train.run(['build', '--manifest', f.manifestFile({ members: [f.member(1, f.main)] }), '--branch', 'toolkit-train/one', '--main', 'main'], f.repo, f.opts), stale);
});

test('land names the auto route only with task auto-merge on, a clean scope and UAT line, and no RISKY member', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const land = (manifest, head) => {
    const live = path.join(f.root, 'live.json');
    fs.writeFileSync(live, JSON.stringify({ default_branch: 'main', ...routeFacts(head, [[1, one], [2, two]]), ...checkFacts.live(head, checkFacts.GREEN), 50: { state: 'OPEN', base: 'main', head, body: MEMBER_BODY }, 1: { state: 'OPEN', head: one, body: MEMBER_BODY }, 2: { state: 'OPEN', head: two, body: MEMBER_BODY } }));
    return train.run(['land', '--manifest', manifest, '--pr', '50', '--head', head, '--main', 'main', '--live', live], f.repo, f.opts);
  };
  const plain = built(f, [f.member(1, one), f.member(2, two)]);
  f.governed({ auto_merge: 'after-gates' });
  let landed = land(plain.out, plain.result.head);
  assert.equal(landed.ok, true, landed.problems.join('\n'));
  assert.deepEqual([landed.merge.route, landed.merge.route_reasons], ['auto', []]);
  assert.equal(landed.merge_step, `run gh pr merge 50 --merge --match-head-commit ${plain.result.head} (alone, in this repository's folder) with no ask, then start ${new (require('../scripts/toolkit-landing-commands.cjs').LandingCommands)().node('toolkit-landed-check.cjs', '--pr 50 --wait 45')} as one background wait (it reads main's push checks at the landed commit) and report a red main this turn, naming the failing jobs it names, before the next train or merge lands on it, and post one short notice once it reports: what landed, main's push checks result, its effect and how to undo it; ${new (require('../scripts/toolkit-landing-commands.cjs').LandingCommands)().refused(50, plain.result.head)}`);

  f.governed({ auto_merge: 'off' });
  landed = land(plain.out, plain.result.head);
  assert.deepEqual([landed.merge.route, landed.merge.route_reasons], ['owner', ['task auto-merge is off here (repository-off)']]);
  assert.match(landed.merge_step, /^the merge is gh pr merge 50 [^.]*\. Where a merge guard is known to run, give its external effects, then run it yourself with no question of your own: the guard refuses it and asks the owner with its card/);

  f.governed({ auto_merge: 'after-gates' });
  const risky = JSON.parse(fs.readFileSync(plain.out, 'utf8'));
  risky.members[1] = { ...risky.members[1], tier: 'RISKY', owner_ok: 'owner typed merge 2' };
  const riskyFile = path.join(f.root, 'risky.json');
  fs.writeFileSync(riskyFile, JSON.stringify(risky));
  landed = land(riskyFile, plain.result.head);
  assert.equal(landed.merge.route, 'owner');
  assert.deepEqual(landed.merge.route_reasons, ["RISKY members wait for the owner's merge card: #2"]);
  // Task auto-merge is on and nothing here is on the merge-authority list, but the merge guard refuses a
  // train with a RISKY member for the owner's approval (toolkit-train-owner.test.cjs), so its ask is the one.
  assert.match(landed.merge_step, /^the merge is gh pr merge 50 [^.]*\. Where a merge guard is known to run, give its external effects, then run it yourself with no question of your own: the guard refuses it and asks the owner with its card/);

  // A member that changes a merge-authority path (a CI workflow) sends the train to the owner too.
  const ci = f.branch('pr-3', { '.github/workflows/ci.yml': 'name: ci\n' });
  f.git('branch', '--quiet', '-D', 'toolkit-train/one');
  const scoped = built(f, [f.member(1, one), f.member(3, ci)]);
  const live = path.join(f.root, 'live-ci.json');
  fs.writeFileSync(live, JSON.stringify({ default_branch: 'main', ...checkFacts.live(scoped.result.head, checkFacts.GREEN), merge_states: { 50: 'clean' }, 50: { state: 'OPEN', base: 'main', head: scoped.result.head, body: MEMBER_BODY }, 1: { state: 'OPEN', head: one, body: MEMBER_BODY }, 3: { state: 'OPEN', head: ci, body: MEMBER_BODY } }));
  landed = train.run(['land', '--manifest', scoped.out, '--pr', '50', '--head', scoped.result.head, '--main', 'main', '--live', live], f.repo, f.opts);
  assert.equal(landed.merge.route, 'owner');
  assert.ok(landed.merge.route_reasons.some(reason => reason.startsWith('.github/workflows/ci.yml: ')), landed.merge.route_reasons.join('\n'));
  // The guard refuses a merge-authority path whatever the switch says, so it asks here.
  assert.match(landed.merge_step, /Where a merge guard is known to run, give its external effects, then run it yourself/);
});

// PR 2150 G2 L4. Red before: land printed "with no ask" for each of these, and the merge hold then asked.
test('land never says no ask where the merge hold asks: a RISKY member ejected after boarding, a member with no verdict, the train\'s own description or opener', t => {
  const f = fixture(t);
  f.governed({ auto_merge: 'after-gates' });
  const heads = { 1: f.branch('pr-1', { 'b.txt': 'b\n' }), 2: f.branch('pr-2', { 'c.txt': 'c\n' }) };
  const file = path.join(f.root, 'live.json');
  const entry = (pr, head) => ({ [pr]: { state: 'OPEN', base: 'main', head, body: MEMBER_BODY } });
  const land = (out, head, verdicts, change = facts => facts) => {
    fs.writeFileSync(file, JSON.stringify(change({ default_branch: 'main', ...routeFacts(head, verdicts), ...checkFacts.live(head, checkFacts.GREEN), ...entry(50, head), ...entry(1, heads[1]), ...entry(2, heads[2]) })));
    const landed = train.run(['land', '--manifest', out, '--pr', '50', '--head', head, '--main', 'main', '--live', file], f.repo, f.opts);
    assert.equal(landed.ok, true, landed.problems.join('\n'));
    return landed;
  };
  const asks = (landed, expected) => {
    assert.equal(landed.merge.route, 'owner');
    assert.match(landed.merge.route_reasons.join('\n'), expected);
    assert.doesNotMatch(landed.merge_step, /with no ask/);
  };
  const { result, out } = built(f, [f.member(1, heads[1]), f.member(2, heads[2])]);
  const both = [[1, heads[1]], [2, heads[2]]];
  assert.equal(land(out, result.head, both).merge.route, 'auto');
  asks(land(out, result.head, [[1, heads[1]]]), /could not tell whether it lands a RISKY pull request \(no review verdict names the tier of #2\)/);
  asks(land(out, result.head, [[1, heads[1]], [2, heads[2], 'RISKY']]), /is a merge train that lands RISKY #2/);
  // The description is read as GitHub has it, not as the manifest would write it, and so is who opened it.
  asks(land(out, result.head, both, facts => ({ ...facts, 50: { ...facts[50], body: 'Change.\n' } })), /its description has no UAT: line/);
  asks(land(out, result.head, both, facts => ({ ...facts, viewer: 'someone-else' })), /was opened by example-builder, not someone-else/);
  // #2 is ejected after it boarded: its commits and their revert both land.
  const ejected = train.run(['eject', '--manifest', out, '--branch', 'toolkit-train/one', '--pr', '2', '--reason', 'red CI', '--main', 'main'], f.repo, f.opts);
  assert.equal(ejected.ok, true, JSON.stringify(ejected));
  const closed = facts => ({ ...facts, 2: { ...facts[2], state: 'CLOSED' } });
  const head = f.git('rev-parse', 'toolkit-train/one');
  assert.equal(land(out, head, both, closed).merge.route, 'auto');
  asks(land(out, head, [[1, heads[1]], [2, heads[2], 'RISKY']], closed), /is a merge train that lands RISKY #2/);
});
