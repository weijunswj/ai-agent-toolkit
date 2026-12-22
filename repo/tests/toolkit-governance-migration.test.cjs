'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const runtime = require('../scripts/toolkit-governance-migration.cjs');
const ruleset = require('../scripts/toolkit-governance-ruleset.cjs');
const { AnswerCheck } = require('../scripts/toolkit-governance-later-words.cjs');
const { OwnerWords } = require('../scripts/toolkit-governance-words.cjs');
const { userStateDirectory } = require('../scripts/toolkit-user-state.cjs');
// The newer-words check migrate makes in front of each repository's writes, as the command gives it.
const entered = registryOptions => given => new AnswerCheck({ replies: { words: new OwnerWords({ folder: userStateDirectory(registryOptions) }) }, print() {} }).entered(given);
function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'governance-operation-history-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return { stateDirectory: directory, testOnly: true };
}
test('automatic local-decision migration and writer APIs are retired', () => {
  assert.equal(runtime.GovernanceMigration, undefined);
  assert.equal(runtime.proposalFor, undefined);
});
test('settings-operation history retains historical recovery records without governance authority', t => {
  const options = fixture(t), file = path.join(options.stateDirectory, runtime.RECORD_BASENAME);
  const old = { at: '2026-01-01T00:00:00Z', decisions: [{ result: 'written' }], securities: [{ result: 'unverified' }] };
  fs.writeFileSync(file, JSON.stringify({ schema: 'toolkit.governance-migration.v1', runs: [old] }));
  const next = { command: 'security', securities: [{ result: 'verified' }] };
  runtime.appendRunRecord(options, next);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)).runs, [old, next]);
  assert.equal(fs.existsSync(path.join(options.stateDirectory, 'repository-governance.v1.json')), false);
});
test('unreadable settings history is preserved, never silently replaced', t => {
  const options = fixture(t), file = path.join(options.stateDirectory, runtime.RECORD_BASENAME);
  for (const text of ['{damaged', JSON.stringify({ schema: 'foreign', runs: [] })]) {
    fs.writeFileSync(file, text);
    assert.throws(() => runtime.appendRunRecord(options, { command: 'security' }), /OPERATION_HISTORY_UNREADABLE/);
    assert.equal(fs.readFileSync(file, 'utf8'), text);
  }
});

test('protection maintenance keeps its own approval/readback and never reads laptop answers', async t => {
  const options = fixture(t), root = path.join(options.stateDirectory, 'repo');
  fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  fs.writeFileSync(path.join(root, '.git', 'config'), '[remote "origin"]\n url = https://github.com/example-owner/maintenance.git\n');
  const governance = require('../scripts/toolkit-governance-state.cjs');
  const { recordAbsent } = require('./toolkit-governed-fixture-support.cjs');
  const { seedMerged } = require('./support/governance-observations.cjs');
  const old = path.join(options.stateDirectory, 'repository-governance.v1.json');
  fs.writeFileSync(old, '{damaged');
  recordAbsent(root, { registryPath: old });
  let created = false, reads = 0;
  const make = answer => new runtime.GovernanceMaintenance({ stdout: { write() {} }, interactive: true, registryOptions: options, entered: entered(options),
    confirm: async () => answer,
    rulesetReader() { reads++; return { ok: true, dependabotRules: [], rulesets: created ? [require('../scripts/toolkit-governance-ruleset.cjs').noForcePushRulesetBody()] : [] }; },
    rulesetCreator() { created = true; return { ok: true }; },
    protectionReader: () => ({ ok: false, reason: 'offline' }), securityReader: () => ({ ok: false, reason: 'offline' }),
    protectionWriter() { throw Error('unreadable protection cannot be changed'); }, securityWriter() { throw Error('unreadable security cannot be changed'); },
  });
  await make(true).run([root]);
  assert.equal(reads, 0, 'pending governance cannot run maintenance');
  seedMerged(root, 'enable', { registryOptions: { registryPath: old, testOnly: true } });
  await make(false).run([root]);
  assert.equal(created, false, 'declined protection approval changes nothing');
  await make(true).run([root]);
  assert.equal(created, true, 'approved protection remains available');
  assert.ok(reads >= 3, 'creation is read back independently');
  assert.equal(governance.governanceState(root, options).state, 'ENABLED');
  assert.equal(fs.readFileSync(old, 'utf8'), '{damaged');
});

// The three changes `migrate` offers after its reads (no-force-push ruleset, programme state ruleset,
// default-branch protection) are one question, answered once. GitHub is a fake: `github.rulesets` are
// the rulesets it holds, `github.protection` its default-branch read (drifted until the protection
// write, then conformant) and `github.writes` every write in order.
const DRIFTED_PROTECTION = { ok: true, default_branch: 'main', repository: { allow_merge_commit: true, allow_squash_merge: false, allow_rebase_merge: false }, rules: [], classic: null, toolkit_ruleset: null };
const CONFORMANT_PROTECTION = { ok: true, default_branch: 'main', repository: { allow_merge_commit: true, allow_squash_merge: false, allow_rebase_merge: false },
  rules: [
    { type: 'required_status_checks', ruleset_id: 9, parameters: { strict_required_status_checks_policy: true, required_status_checks: [{ context: 'validate', integration_id: 15368 }] } },
    { type: 'pull_request', ruleset_id: 9, parameters: { allowed_merge_methods: ['merge'] } },
  ], classic: null, toolkit_ruleset: { id: 9 } };

// A governed repository whose merged binding requires `validate` (and keeps programme state on the state
// branch when `state`), with one workflow job that produces `validate` on every pull request.
function governedRepo(options, registryOptions, { state }) {
  const { recordMerged, commitFixture } = require('./toolkit-governed-fixture-support.cjs');
  const root = path.join(options.stateDirectory, 'repo');
  fs.mkdirSync(root, { recursive: true });
  // A real repository: its workflows are read at the merged commit.
  require('node:child_process').execFileSync('git', ['init', '--quiet', root], { windowsHide: true });
  require('node:child_process').execFileSync('git', ['-C', root, 'remote', 'add', 'origin', 'https://github.com/example-owner/example-repo.git'], { windowsHide: true });
  fs.mkdirSync(path.join(root, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(root, '.github', 'workflows', 'ci.yml'), 'on:\n  pull_request:\njobs:\n  validate:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok\n');
  const binding = { schema: 'toolkit.programme-binding.v2', repository: 'example-owner/example-repo', governance: 'enabled', parents: [{ issue: 1, record_prefix: 'INT-FX-' }],
    store: { kind: 'github', repository: 'example-owner/evidence-store', branch: 'main', path: 'state/' }, required_checks: ['validate'],
    ...(state ? { state: { kind: 'branch', branch: ruleset.STATE_BRANCH, path: 'state/' } } : {}) };
  recordMerged(root, { registryPath: registryOptions.registryPath, text: JSON.stringify(binding), commit: commitFixture(root) });
  return root;
}

// `migrate` (GovernanceMaintenance.run) on that repository, answering its one question with `answer`.
async function maintenanceRun(t, { state = true, protection = 'drifted', answer = true }) {
  const options = fixture(t), registryOptions = { registryPath: path.join(options.stateDirectory, 'repository-governance.v1.json'), testOnly: true };
  const root = governedRepo(options, registryOptions, { state });
  const github = { rulesets: [], writes: [], protection: protection === 'drifted' ? DRIFTED_PROTECTION : CONFORMANT_PROTECTION };
  const asked = [], out = [];
  const code = await new runtime.GovernanceMaintenance({
    stdout: { write: text => { out.push(String(text)); return true; } }, interactive: true, registryOptions, entered: entered(registryOptions),
    confirm: async question => { asked.push(question); return answer; },
    rulesetReader: () => ({ ok: true, dependabotRules: [], rulesets: github.rulesets }),
    rulesetCreator: () => { github.rulesets.push(ruleset.noForcePushRulesetBody()); github.writes.push('no-force-push'); return { ok: true, id: 1 }; },
    stateRulesetCreator: () => { github.rulesets.push(ruleset.keepStateRulesetBody()); github.writes.push('keep-state'); return { ok: true, id: 2 }; },
    protectionReader: () => github.protection,
    protectionWriter: () => { github.writes.push('protection'); github.protection = CONFORMANT_PROTECTION; return { ok: true, id: 9 }; },
    securityReader: () => ({ ok: false, reason: 'offline' }),
    securityWriter() { throw Error('no security setting is written in this test'); },
    securityFileWriter() { throw Error('no security file is written in this test'); },
  }).run([root]);
  return { code, asked, out: out.join(''), github };
}

test('with all three needed, one Enter is asked and yes applies each of the three in order', async t => {
  const { asked, out, github } = await maintenanceRun(t, { state: true, protection: 'drifted', answer: true });
  assert.equal(asked.length, 1, `one Enter for all three, asked ${asked.length} times: ${asked.join(' | ')}`);
  assert.deepEqual(github.writes, ['no-force-push', 'keep-state', 'protection']);
  assert.equal(github.rulesets.length, 2);
  assert.equal((out.match(/and read back/g) || []).length, 3, 'each write is read back');
});

test('a single no writes none of the three and says so once', async t => {
  const { asked, out, github } = await maintenanceRun(t, { state: true, protection: 'drifted', answer: false });
  assert.equal(asked.length, 1, `one Enter for all three, asked ${asked.length} times`);
  assert.deepEqual(github.writes, []);
  assert.equal(github.rulesets.length, 0);
  assert.equal(out.split('No rulesets or default-branch protection were added.').length - 1, 1, 'said once');
  // 1460 G2 L5: the question no longer implies a no writes nothing, since the free security step still runs.
  assert.match(out, /No ruleset or default-branch protection is written until you answer once; the free dependency and security settings are turned on either way:/);
  assert.doesNotMatch(out, /Nothing is written until you answer/);
});

test('the one Enter covers only the changes that need something', async t => {
  const rulesetOnly = await maintenanceRun(t, { state: false, protection: 'conformant', answer: true });
  assert.equal(rulesetOnly.asked.length, 1);
  assert.match(rulesetOnly.asked[0], /"Toolkit: no force pushes"/);
  assert.doesNotMatch(rulesetOnly.asked[0], /programme state|protected default branch/);
  const withState = await maintenanceRun(t, { state: true, protection: 'conformant', answer: true });
  assert.equal(withState.asked.length, 1);
  assert.match(withState.asked[0], /"Toolkit: no force pushes"/);
  assert.match(withState.asked[0], /"Toolkit: keep programme state"/);
  assert.doesNotMatch(withState.asked[0], /protected default branch/);
  assert.deepEqual(withState.github.writes, ['no-force-push', 'keep-state']);
});

// The older ruleset that stops Dependabot: `migrate` names each one it would repair in its one question,
// writes only on a yes, and adds no second ruleset beside it.
test('migrate repairs the ruleset that stops Dependabot under its one question, and never adds a second one', async t => {
  const { oldShape, rulesetGitHub } = require('./support/ruleset-github.cjs');
  for (const answer of [false, true]) {
    const options = fixture(t), registryOptions = { registryPath: path.join(options.stateDirectory, 'repository-governance.v1.json'), testOnly: true };
    const root = governedRepo(options, registryOptions, { state: false });
    const github = rulesetGitHub([oldShape(), oldShape({ id: 6, name: 'protect all branches' })]);
    const asked = [], out = [];
    await new runtime.GovernanceMaintenance({
      stdout: { write: text => out.push(String(text)) }, interactive: true, registryOptions, entered: entered(registryOptions), confirm: async question => { asked.push(question); return answer; },
      rulesetReader: github.reader, rulesetCreator: github.creator, dependabotExclusionWriter: github.exclusionWriter,
      protectionReader: () => CONFORMANT_PROTECTION, protectionWriter() { throw Error('not expected'); },
      securityReader: () => ({ ok: false, reason: 'offline' }), securityWriter() { throw Error('not expected'); }, securityFileWriter() { throw Error('not expected'); },
    }).run([root]);
    assert.equal(asked.length, 1);
    assert.match(asked[0], /"Toolkit: no force pushes", "protect all branches"/);
    assert.match(out.join(''), /^- Leave Dependabot's own branches out of the ruleset that blocks force pushes, [^\n]+\n {2}- example-owner\/example-repo \([^\n]+\): "Toolkit: no force pushes", "protect all branches"$/m);
    assert.deepEqual(github.writes.map(([method, endpoint]) => `${method} ${endpoint.split('/').pop()}`), answer ? ['PUT 5', 'PUT 6'] : []);
    assert.equal(ruleset.rulesetVerdict(github.rulesets, []).status, answer ? 'present' : 'old-shape');
  }
});

// G2 of PR 1582 round 2, L9: when dependency auto-merge (S7) has both a workflow at Toolkit's path
// that is not Toolkit's (the controller's file finding) and the unprotected default branch, and
// protection waits only for the controller's workflow fix, the protection line waits too: it is never
// handed to the owner to change by hand. The lines are the security check's own (PR 1584 G2 L8); the
// same case runs end to end through the finish in toolkit-governance-settings-fix.test.cjs ("with protection
// waiting only for the controller's fix").
test('S7 with a foreign workflow and unprotected branch waits for the controller, never by hand', () => {
  const { securityLeft } = require('../scripts/toolkit-governance-migration.cjs');
  const security = require('../scripts/toolkit-governance-security.cjs');
  const foreign = `${security.WORKFLOW_REL} is not Toolkit's file`;
  const unprotected = security.PROTECTION_WAITS[1];
  const wait = 'dependency auto-merge waits until your controller\'s workflow fix above has landed';
  const checks = { S7: { status: 'drift', details: [foreign, unprotected] } };
  assert.deepEqual(securityLeft(checks, { fileDetails: new Set([foreign]), waitsOnProtection: true, protectionHeld: false, wait }), { steps: [], waits: [wait] });
  // Guard rows: protection held for the owner is that one step, so auto-merge waits on it (owner
  // decision INT-TK421-1574: before, it repeated the protection as a second step by hand); an unread
  // check is a retry.
  const ownerWait = 'dependency auto-merge waits until default-branch protection is set (its step is above)';
  assert.deepEqual(securityLeft(checks, { fileDetails: new Set([foreign]), waitsOnProtection: true, protectionHeld: true, wait: ownerWait }), { steps: [], waits: [ownerWait] });
  assert.deepEqual(securityLeft({ S1: { status: 'unverified', details: ['alerts could not be read'] } }, { fileDetails: new Set(), waitsOnProtection: false, protectionHeld: false, wait }), { unread: true });
});

// Owner decision INT-TK421-1574 (SQAG, 5 December 2026): the repository did not allow auto-merge beside
// the unprotected default branch. Toolkit turns allow auto-merge on itself once protection reads back,
// so after the finish it waits on that protection with it, never a step by hand. Red before: "change by
// hand: the repository does not allow auto-merge".
test('S7 allow auto-merge off beside the unprotected branch waits on the protection, never by hand', () => {
  const { securityLeft } = require('../scripts/toolkit-governance-migration.cjs');
  const security = require('../scripts/toolkit-governance-security.cjs');
  const checks = { S7: { status: 'drift', details: [...security.PROTECTION_WAITS] } };
  assert.doesNotMatch(security.PROTECTION_WAITS[1], /findings/, 'no pointer to findings the reader is not shown');
  const controllerWait = 'dependency auto-merge waits until your controller\'s workflow fix above has landed';
  const ownerWait = 'dependency auto-merge waits until default-branch protection is set (its step is above)';
  assert.deepEqual(securityLeft(checks, { fileDetails: new Set(), waitsOnProtection: true, protectionHeld: false, wait: controllerWait }), { steps: [], waits: [controllerWait] });
  assert.deepEqual(securityLeft(checks, { fileDetails: new Set(), waitsOnProtection: true, protectionHeld: true, wait: ownerWait }), { steps: [], waits: [ownerWait] });
  // Guard: any other S7 line is still a step.
  const other = { S7: { status: 'drift', details: [security.PROTECTION_WAITS[0], 'the binding names no required checks, so auto-merge could merge untested code'] } };
  assert.deepEqual(securityLeft(other, { fileDetails: new Set(), waitsOnProtection: true, protectionHeld: false, wait: controllerWait }).steps, ['the binding names no required checks, so auto-merge could merge untested code']);
});

// G2 round 1 (g2-1546-s4) L1, kept as a test: after the finish, dependency auto-merge waiting on
// protection names the real cause. Red before (b12c3cd): on GitHub Free it kept "change by hand: the
// default branch is not protected the way auto-merge needs", a step GitHub Free cannot take; with
// protection on but checked against other required checks, it retried as "could not be read back" though
// everything was read.
test('S7 after the finish: not available on GitHub Free, and required checks that changed on GitHub since they were read', () => {
  const { securityLeft } = require('../scripts/toolkit-governance-migration.cjs');
  const security = require('../scripts/toolkit-governance-security.cjs');
  const [noAutoMerge, unprotected] = security.PROTECTION_WAITS;
  const wait = 'dependency auto-merge waits until default-branch protection is set (its step is above)';
  const free = securityLeft({ S7: { status: 'drift', details: [noAutoMerge, unprotected] } }, { fileDetails: new Set(), waitsOnProtection: false, protectionHeld: false, protectionFree: true, wait });
  assert.deepEqual(free, { steps: [], waits: [], free: true });
  const changed = securityLeft({ S7: { status: 'drift', details: [noAutoMerge] } }, { fileDetails: new Set(), waitsOnProtection: false, protectionHeld: false, protectionOn: true, wait });
  assert.deepEqual(changed, { steps: [], waits: [], changed: true });
  // Guard: any other S7 line is still a step on GitHub Free.
  const missing = `${security.WORKFLOW_REL} is missing`;
  const other = securityLeft({ S7: { status: 'drift', details: [missing, unprotected] } }, { fileDetails: new Set(), waitsOnProtection: false, protectionHeld: false, protectionFree: true, wait });
  assert.deepEqual(other, { steps: [missing], waits: [], free: true });
  // PR 1966 G2 round 1 L1: S7 on GitHub Free now holds only its workflow line (protection is not on the
  // plan there); dependency auto-merge is still not available. Red before: no free.
  const workflowOnly = securityLeft({ S7: { status: 'drift', details: [missing] } }, { fileDetails: new Set(), waitsOnProtection: false, protectionHeld: false, protectionFree: true, wait });
  assert.deepEqual(workflowOnly, { steps: [missing], waits: [], free: true });
});
