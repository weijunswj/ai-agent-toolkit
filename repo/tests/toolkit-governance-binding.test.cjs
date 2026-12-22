'use strict';

// The repository's merged binding as its governance setting: the default-branch reader and its
// cache, the state matrix (A), discovery before questions (B), old local answers (C) and the
// consumers that read the result (D). Fixtures use reserved example names only.

const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const managedBlock = require('../scripts/toolkit-managed-block.cjs');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
const scripts = path.join(repoRoot, 'repo', 'scripts');
const governance = require(path.join(scripts, 'toolkit-governance-state.cjs'));
const bindingCache = require(path.join(scripts, 'toolkit-governance-binding.cjs'));
const discovery = require(path.join(scripts, 'toolkit-governance-discovery.cjs'));
const registry = require(path.join(scripts, 'toolkit-repository-identity.cjs'));
const conformance = require(path.join(scripts, 'toolkit-governance-conformance.cjs'));
const migration = require(path.join(scripts, 'toolkit-governance-migration.cjs'));
const { governedRepo } = require(path.join(scripts, 'toolkit-governed-repo.cjs'));
const { GovernanceGate } = require(path.join(scripts, 'toolkit-governance-gate.cjs'));
const checkpoint = require(path.join(repoRoot, 'skills', 'github-program-reconciler', 'scripts', 'programme-checkpoint.cjs'));
const programmeState = require(path.join(repoRoot, 'skills', 'github-program-reconciler', 'scripts', 'programme-state.cjs'));

const SLUG = 'example-owner/example-repo';
const REMOTE = `https://github.com/${SLUG}.git`;
const NOW = new Date('2026-10-28T06:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const STORE = { kind: 'github', repository: 'example-owner/TRANSPORT-example-repo', branch: 'main', path: 'state/example-owner/example-repo/' };

function v2(overrides = {}) {
  return { schema: 'toolkit.programme-binding.v2', repository: SLUG, governance: 'enabled', parents: [{ issue: 7, record_prefix: 'INT-ER7-' }], store: STORE, required_checks: ['validate'], ...overrides };
}

function v1(overrides = {}) {
  return { schema: 'toolkit.programme-binding.v1', repository: SLUG, parent_issue: 7, record_prefix: 'INT-ER7-', writer_prefix: 'INT-ER7-', store: STORE, required_checks: ['validate'], ...overrides };
}

function scratch(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-governance-binding-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const registryPath = path.join(root, 'state', 'repository-governance.v1.json');
  return { root, registryPath, opts: { registryPath, testOnly: true } };
}

// A real (empty) git repository: the registry resolves identity through git.
function fakeRepo(ctx, name, { remote = `https://github.com/example-owner/${name}.git`, workingBinding = null } = {}) {
  const repo = path.join(ctx.root, name);
  childProcess.execFileSync('git', ['init', '--quiet', repo], { stdio: 'ignore', windowsHide: true });
  childProcess.execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', remote], { stdio: 'ignore', windowsHide: true });
  if (workingBinding) {
    fs.mkdirSync(path.join(repo, '.github'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.github', 'toolkit-programme.json'), JSON.stringify(workingBinding));
  }
  return repo;
}

// Writes this computer's cache entry as a refresh would, `ageMs` before `at`. Checks that read the
// real clock (no `now` to inject) pass `at: new Date()`, so the entry's age never drifts with the date.
function cache(ctx, repo, { status = 'present', binding = v2(), text = undefined, ageMs = 0, at = NOW } = {}) {
  const identity = governance.readIdentity(repo);
  // Each fixture repository has its own origin; a binding naming the example slug is written for it.
  const own = binding && binding.repository === SLUG ? { ...binding, repository: governance.remoteSlug(identity.remote) } : binding;
  const body = status === 'present' ? (text !== undefined ? text : JSON.stringify(own)) : null;
  return bindingCache.writeCache(path.dirname(ctx.registryPath), {
    schema: bindingCache.CACHE_SCHEMA, repository_id: identity.repository_id, remote: identity.remote.canonical,
    default_branch: 'main', commit: 'a'.repeat(40), fetched_at: new Date(at.getTime() - ageMs).toISOString(), status,
    bytes_sha256: body === null ? null : crypto.createHash('sha256').update(body, 'utf8').digest('hex'), text: body, problem: null,
  });
}

function decide(ctx, repo, operation) {
  fs.mkdirSync(path.dirname(ctx.registryPath), { recursive: true });
  fs.writeFileSync(ctx.registryPath, JSON.stringify({ historical: operation }));
}

function stateAt(ctx, repo, now = NOW) {
  return new governance.GovernanceState({ registryOptions: ctx.opts, now: () => now }).evaluate(repo);
}

function registryBytes(ctx) { return fs.existsSync(ctx.registryPath) ? fs.readFileSync(ctx.registryPath) : null; }

// ---- binding v2 ---------------------------------------------------------------------------------

test('binding v2: enabled needs parents, store and checks; disabled needs only its identity', () => {
  const normalized = programmeState.validateBinding(v2({ parents: [{ issue: 7, record_prefix: 'INT-ER7-' }, { issue: 9, record_prefix: 'INT-ER9-', writer_prefix: 'W-' }] }));
  assert.deepEqual([normalized.parent_issue, normalized.record_prefix, normalized.writer_prefix], [7, 'INT-ER7-', 'INT-ER7-']);
  assert.equal(programmeState.bindingEnabled(normalized), true);
  const disabled = programmeState.validateBinding({ schema: 'toolkit.programme-binding.v2', repository: SLUG, governance: 'disabled' });
  assert.equal(programmeState.bindingEnabled(disabled), false);
  assert.equal(programmeState.bindingEnabled(programmeState.validateBinding(v1())), true, 'v1 reads as enabled with one parent');
  const bad = [
    v2({ governance: 'maybe' }), v2({ parents: [] }), v2({ parents: [{ issue: 0, record_prefix: 'X' }] }),
    v2({ parents: [{ issue: 7, record_prefix: 'X' }, { issue: 7, record_prefix: 'Y' }] }),
    v2({ parents: [{ issue: 7, record_prefix: 'X', children: [8] }] }), v2({ parent_issue: 7 }), v2({ store: undefined }),
    v1({ governance: 'enabled' }), { ...v2(), schema: 'toolkit.programme-binding.v3' },
  ];
  for (const binding of bad) assert.throws(() => programmeState.validateBinding(binding), /BINDING_INVALID|is invalid/, JSON.stringify(binding));
});

test('this repository\'s own binding is version 2 and valid for its origin', () => {
  const own = JSON.parse(fs.readFileSync(path.join(repoRoot, '.github', 'toolkit-programme.json'), 'utf8'));
  assert.equal(own.schema, 'toolkit.programme-binding.v2');
  assert.equal(own.governance, 'enabled');
  assert.deepEqual(governance.bindingProblems(own, { remote: { path: '/weijunswj/ai-agent-toolkit.git' } }), []);
});

// ---- matrix A: state -----------------------------------------------------------------------------

test('A: the merged binding decides on every computer; historical laptop files never decide', (t) => {
  const ctx = scratch(t);
  const row = (name, setup) => { const repo = fakeRepo(ctx, name, setup.repo || {}); setup.before && setup.before(repo); return stateAt(ctx, repo); };

  const enabled = row('v2-enabled', { before: repo => cache(ctx, repo) });
  assert.deepEqual([enabled.state, enabled.rule, enabled.governed_rules_bind, enabled.programme_records_bind], ['ENABLED', 'M1', true, true]);

  const localNo = row('v2-enabled-local-no', { before: (repo) => { decide(ctx, repo, 'decline'); cache(ctx, repo, { binding: v2({ repository: SLUG }) }); } });
  assert.deepEqual([localNo.state, localNo.rule], ['ENABLED', 'M1']);
  assert.equal(localNo.recorded_decision, undefined);

  const old = row('v1', { before: repo => cache(ctx, repo, { binding: v1() }) });
  assert.deepEqual([old.state, old.rule, old.merged.version], ['ENABLED', 'M1', 1]);
  assert.ok(old.notes.includes('binding-v2-migration-offered'));

  const disabled = row('v2-disabled-local-yes', { before: (repo) => { decide(ctx, repo, 'enable'); cache(ctx, repo, { binding: { schema: 'toolkit.programme-binding.v2', repository: SLUG, governance: 'disabled' } }); } });
  assert.deepEqual([disabled.state, disabled.rule], ['DISABLED', 'M2']);

  const none = row('none', { before: repo => cache(ctx, repo, { status: 'absent' }) });
  assert.deepEqual([none.state, none.rule, none.governed_effects_hold], ['UNDECIDED', 'R7', true], 'never set up: counts as off, with no governed effects until a decision merges');

  const ownerNo = row('none-owner-no', { before: (repo) => { decide(ctx, repo, 'decline'); cache(ctx, repo, { status: 'absent' }); } });
  assert.deepEqual([ownerNo.state, ownerNo.rule, ownerNo.governed_effects_hold], ['UNDECIDED', 'R7', true]);

  const ownerYes = row('none-owner-yes', { before: (repo) => { decide(ctx, repo, 'enable'); cache(ctx, repo, { status: 'absent' }); } });
  assert.deepEqual([ownerYes.state, ownerYes.rule, ownerYes.governed_effects_hold, ownerYes.programme_records_bind], ['UNDECIDED', 'R7', true, false], 'records bind only once the binding merges');
  assert.equal(ownerYes.governed_rules_bind, false);

  const pending = row('none-working-tree', { repo: { workingBinding: v2() }, before: repo => cache(ctx, repo, { status: 'absent' }) });
  assert.deepEqual([pending.state, pending.rule], ['UNDECIDED', 'R7'], 'a working tree never turns it on (A1)');
  assert.ok(pending.notes.includes('pending-binding-merge'));

  for (const [name, text] of [['bad-json', '{oops'], ['unknown-schema', JSON.stringify({ ...v2(), schema: 'toolkit.programme-binding.v9' })], ['bad-field', JSON.stringify(v2({ required_checks: 'validate' }))]]) {
    const error = row(name, { before: repo => cache(ctx, repo, { text }) });
    assert.deepEqual([error.state, error.rule, error.governed_rules_bind, error.programme_records_bind, error.governed_effects_hold], ['ERROR', 'M0', false, false, true], `${name}: ERROR is never ON and never quietly OFF (A2)`);
  }

  const fork = row('fork', { before: repo => cache(ctx, repo, { binding: v2({ repository: 'example-owner/upstream-repo' }) }) });
  assert.deepEqual([fork.state, fork.rule, fork.merged.foreign_repository], ['UNDECIDED', 'R7', 'example-owner/upstream-repo']);
  assert.ok(fork.notes.includes('binding-belongs-to-other-repository'));

  const fresh = row('cached-23h', { before: repo => cache(ctx, repo, { ageMs: 23 * HOUR }) });
  assert.deepEqual([fresh.state, fresh.governed_rules_bind, fresh.programme_records_bind], ['ENABLED', true, true]);
  const stale = row('cached-25h', { before: repo => cache(ctx, repo, { ageMs: 25 * HOUR }) });
  assert.deepEqual([stale.state, stale.governed_rules_bind, stale.programme_records_bind, stale.governed_effects_hold], ['ENABLED', true, false, true], 'stale: routine work on, admission, finality and writes hold (A4)');
  assert.ok(stale.notes.includes('merged-binding-stale'));

  const unread = row('never-read', { before: repo => decide(ctx, repo, 'enable') });
  assert.deepEqual([unread.state, unread.rule, unread.programme_records_bind], ['UNAVAILABLE', 'U1', false], 'nothing cached: as none, governed effects hold');
  assert.ok(unread.notes.includes('could-not-check-governance'));

  const gitlab = row('gitlab', { repo: { remote: 'https://gitlab.com/example-owner/example-repo.git' } });
  assert.deepEqual([gitlab.state, gitlab.rule, gitlab.merged], ['DISABLED', 'R8', null], 'not github.com: unchanged');
});

test('A3: a merged disabled is not flipped by the CLI, and discovery offers the turn-on without changing it', async (t) => {
  const ctx = scratch(t);
  const repo = fakeRepo(ctx, 'sticky');
  cache(ctx, repo, { binding: { schema: 'toolkit.programme-binding.v2', repository: SLUG, governance: 'disabled' }, at: new Date() });
  // GitHub answers with nothing found, so the setup card can be shown.
  const gh = args => (/\/issues\?|^user\/repos/.test(args[0]) ? { ok: true, value: [] } : { ok: false, reason: 'not-found' });
  const { ToolkitGovernanceCli } = require(path.join(scripts, 'toolkit-governance.cjs'));
  const out = []; const err = [];
  // enable opens setup at step 1; keeping it off keeps the merged answer.
  const cli = new ToolkitGovernanceCli({ cwd: repo, registryOptions: ctx.opts, interactive: true, environment: {}, ask: async () => 'no', stdout: { write: text => out.push(text) }, stderr: { write: text => err.push(text) }, refresh: () => ({}), discoveryGh: gh,
    hookReader: () => null, queueReader: () => null, permissionsChecker: () => ({ checked: true, host: 'claude', missing: 0, stale: 0 }) });
  assert.equal(await cli.main(['enable']), 0, err.join('') + out.join(''));
  assert.match(out.join(''), /Nothing changed/);
  assert.equal(registryBytes(ctx), null, 'nothing written');
  assert.equal(new discovery.GovernanceDiscovery({ registryOptions: ctx.opts, gh }).discover(repo).status, 'propose');
  assert.equal(governance.governanceState(repo, ctx.opts).state, 'DISABLED', 'only a merged file changes it');
});

test('A4: the cache never upgrades OFF to ON; offline keeps the last read', (t) => {
  const ctx = scratch(t);
  const repo = fakeRepo(ctx, 'offline');
  const identity = governance.readIdentity(repo);
  const offline = () => ({ status: 128, stdout: Buffer.alloc(0), stderr: Buffer.from('fatal: unable to access') });
  assert.deepEqual(bindingCache.refreshBindingCache(identity, path.dirname(ctx.registryPath), { runGit: offline, environment: {} }), { refreshed: false, entry: null, error: 'remote-unreachable' });
  assert.equal(stateAt(ctx, repo).rule, 'U1');
  // Offline mode (set for test runs) and a test registry read nothing from the network.
  assert.deepEqual(governance.refreshMergedBinding(repo, {}, { environment: { TOOLKIT_GOVERNANCE_OFFLINE: '1' } }), { refreshed: false, error: 'offline' });
  assert.deepEqual(governance.refreshMergedBinding(repo, ctx.opts, { environment: {} }), { refreshed: false, error: 'offline' });
  cache(ctx, repo, { status: 'absent' });
  const kept = bindingCache.refreshBindingCache(identity, path.dirname(ctx.registryPath), { runGit: offline, environment: {} }).entry;
  assert.deepEqual([kept.status, kept.refresh_error], ['absent', 'remote-unreachable'], 'offline keeps the last read');
  // An unreachable GitHub is a passing failure: the absent read under 24 hours old stands (no decision yet), never ON.
  assert.equal(stateAt(ctx, repo).rule, 'R7');
  // A failure that means the read may not be the merged binding holds it.
  bindingCache.writeCache(path.dirname(ctx.registryPath), { ...kept, refresh_error: 'remote-redirected' });
  assert.equal(stateAt(ctx, repo).rule, 'U1');
});

// ---- the reader and its cache, hostile input ---------------------------------------------------

// Answers by subcommand; `ls-remote --get-url` (the URL git really uses for origin) answers the
// example origin unless the script says otherwise.
function fakeGit(script) {
  return (args, options) => {
    // Leading `-c name=value` pairs (the fetch's hook override) do not change which command it is.
    while (args[0] === '-c') args = args.slice(2);
    const key = args[0] === 'ls-remote' && args[1] === '--get-url' ? 'get-url' : args[0];
    if (key === 'get-url' && !script['get-url']) return { status: 0, stdout: Buffer.from(`${REMOTE}\n`), stderr: Buffer.alloc(0) };
    const answer = script[key];
    if (typeof answer === 'function') return answer(args, options);
    return answer || { status: 1, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) };
  };
}
const ok = text => ({ status: 0, stdout: Buffer.from(text), stderr: Buffer.alloc(0) });
// What the refresh gives the reader: the expected origin, an empty hooks folder it owns, and the
// environment (here a clean one).
const NO_HOOKS = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-no-hooks-'));
process.on('exit', () => fs.rmSync(NO_HOOKS, { recursive: true, force: true }));
const GUARDED = Object.freeze({ expectedRemote: REMOTE, hooksDir: NO_HOOKS, environment: {} });
// Real git runs with the environment the reader judges, so real-git rows pass this computer's own
// environment without any GIT_ variable a parent process (a git hook, a cloud container) set.
const HOST_GIT_ENV = Object.freeze(Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name))));
const SHA = 'b'.repeat(40);

test('prompt refresh shares one remaining deadline across every git read', () => {
  let clock = Date.now(), calls = 0;
  const original = Date.now;
  Date.now = () => clock;
  try {
    const result = bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, deadline: clock + 50, runGit(args, { timeout }) {
      calls++;
      assert.equal(timeout, 50);
      clock += 51;
      return ok(REMOTE);
    } });
    assert.equal(result.status, 'unknown');
    assert.equal(calls, 1, 'no git call starts after the shared budget ends');
  } finally { Date.now = original; }
});

// A deadline that is not a whole millisecond (one worked out from performance.now(), as the merge
// hold's cloud read does) still gives git a whole-millisecond timeout: spawnSync throws on a
// fractional one, which made every such read fail as if GitHub were unreachable.
test('reader: a fractional deadline gives every git read a whole-millisecond timeout', () => {
  const timeouts = [];
  const real = bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, deadline: Date.now() + 4499.75, runGit(args, { timeout }) {
    timeouts.push(timeout);
    return fakeGit({ 'ls-remote': ok(`ref: refs/heads/main\tHEAD\n${SHA}\tHEAD\n`), fetch: ok(''), 'rev-parse': ok(`${SHA}\n`), 'ls-tree': ok('') })(args);
  } });
  assert.equal(real.status, 'absent');
  assert.ok(timeouts.length >= 5);
  for (const timeout of timeouts) assert.ok(Number.isInteger(timeout) && timeout > 0, `timeout ${timeout}`);
  // The real spawnSync runner refuses a fractional timeout; a whole one runs.
  assert.throws(() => childProcess.spawnSync(process.execPath, ['--version'], { timeout: 10.5 }), /ERR_OUT_OF_RANGE|timeout/);
  // Under one millisecond left is no budget at all: nothing starts.
  let calls = 0;
  const spent = bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, deadline: Date.now() + 0.5, runGit() { calls++; return ok(REMOTE); } });
  assert.equal(spent.status, 'unknown');
  assert.equal(calls, 0);
});

test('reader: default branch from the symref, then the binding at its tip; hostile answers never become a binding', () => {
  // git config answers nothing set, and, like git, lists the config only when no shell count it
  // cannot read is set (the listing that names a refused count's cause, T9).
  const config = (args, options) => (args.includes('--list') && options && options.environment && options.environment.GIT_CONFIG_COUNT === undefined ? ok('') : { status: 1, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) });
  const base = { 'ls-remote': ok(`ref: refs/heads/main\tHEAD\n${SHA}\tHEAD\n`), fetch: ok(''), 'rev-parse': ok(`${SHA}\n`), config };
  const text = JSON.stringify(v2());
  const present = bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, runGit: fakeGit({ ...base, 'ls-tree': ok(`100644 blob ${'c'.repeat(40)}    ${text.length}\t.github/toolkit-programme.json\n`), 'cat-file': ok(text) }) });
  assert.deepEqual([present.status, present.default_branch, present.commit, present.text], ['present', 'main', SHA, text]);
  assert.equal(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, runGit: fakeGit({ ...base, 'ls-tree': ok('') }) }).status, 'absent');
  const link = bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, runGit: fakeGit({ ...base, 'ls-tree': ok(`120000 blob ${'c'.repeat(40)}    20\t.github/toolkit-programme.json\n`) }) });
  assert.deepEqual([link.status, link.text], ['present', null], 'a link is an unusable binding (ERROR), never absent');
  const huge = bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, runGit: fakeGit({ ...base, 'ls-tree': ok(`100644 blob ${'c'.repeat(40)} 9999999\t.github/toolkit-programme.json\n`) }) });
  assert.deepEqual([huge.status, huge.problem], ['present', 'too large']);
  for (const symref of ['ref: refs/heads/../x\tHEAD\n', 'ref: refs/heads/.hidden\tHEAD\n', `${SHA}\tHEAD\n`, 'ref: refs/heads/a b\tHEAD\n', 'ref: refs/tags/v1\tHEAD\n']) {
    assert.equal(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, runGit: fakeGit({ ...base, 'ls-remote': ok(symref) }) }).status, 'unknown', JSON.stringify(symref));
  }
  assert.equal(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, runGit: fakeGit({ ...base, fetch: { status: 1, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) } }) }).error, 'fetch-failed');
  assert.equal(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, runGit: fakeGit({ ...base, 'rev-parse': ok('not-a-sha') }) }).error, 'commit-unreadable');
  assert.equal(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, runGit: () => { throw new Error('spawn failed'); } }).status, 'unknown');
  // F1: the URL git really fetches from must be the origin the identity names (insteadOf, include, config.worktree).
  let fetchedAnything = false;
  const watching = script => fakeGit({ ...script, fetch: () => { fetchedAnything = true; return ok(''); } });
  for (const url of ['file:///srv/mirror/example-repo.git', 'https://github.com/example-owner/other-repo.git', 'https://gitlab.com/example-owner/example-repo.git', '']) {
    const redirected = bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, runGit: watching({ ...base, 'get-url': ok(`${url}\n`) }) });
    assert.deepEqual(redirected, { status: 'unknown', error: 'remote-redirected' }, url);
  }
  assert.equal(bindingCache.readDefaultBranchBinding('/r', { hooksDir: GUARDED.hooksDir, environment: {}, runGit: watching(base) }).error, 'remote-redirected', 'no expected origin: nothing is read');
  // M2: transport or config overrides in the environment, or in command-scope config, are held too.
  // GIT_CONFIG_PARAMETERS is held whole; a GIT_CONFIG_COUNT git cannot list is a refused shell setting (R10).
  assert.deepEqual(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, environment: { GIT_CONFIG_PARAMETERS: 'x' }, runGit: watching(base) }), { status: 'unknown', error: 'remote-redirected' }, 'GIT_CONFIG_PARAMETERS');
  assert.deepEqual(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, environment: { GIT_CONFIG_COUNT: '1' }, runGit: watching(base) }), { status: 'unknown', error: 'shell-setting-refused', refused_key: 'GIT_CONFIG_COUNT', refused_more: 0 }, 'GIT_CONFIG_COUNT');
  // GIT_SSH and GIT_SSH_COMMAND change only an ssh origin's transport: held there, trusted for https.
  const sshOrigin = { ...base, 'get-url': ok('git@github.com:example-owner/example-repo.git\n') };
  for (const name of ['GIT_SSH', 'GIT_SSH_COMMAND']) {
    assert.deepEqual(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, environment: { [name]: 'plink.exe' }, runGit: watching(sshOrigin) }), { status: 'unknown', error: 'remote-redirected' }, `${name} with an ssh origin`);
    assert.equal(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, environment: { [name]: 'plink.exe' }, runGit: fakeGit({ ...base, 'ls-tree': ok('') }) }).status, 'absent', `${name} with an https origin`);
  }
  // status says in plain words why a refresh kept the last read.
  assert.match(bindingCache.refreshReason('remote-redirected'), /GIT_SSH or GIT_SSH_COMMAND for an ssh origin/);
  assert.match(bindingCache.refreshReason('remote-redirected'), /Plink or TortoiseGit\) keeps every refresh of an ssh origin held, and turns queued offline are then dropped unwritten after seven days/);
  assert.match(bindingCache.refreshReason('remote-unreachable'), /could not be reached/);
  assert.equal(bindingCache.refreshReason('not-applicable'), null);
  assert.notEqual(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, environment: { GIT_CONFIG_COUNT: '0' }, runGit: fakeGit({ ...base, 'ls-tree': ok('') }) }).error, 'remote-redirected', 'a zero count sets nothing');
  // A cloud container's own command-scope pairs (ssh spellings of github.com to canonical https, no
  // credential prompts) are read, only in a cloud session and only exactly those pairs.
  const cloudPairs = { GIT_CONFIG_COUNT: '3', GIT_CONFIG_KEY_0: 'credential.interactive', GIT_CONFIG_VALUE_0: 'false', GIT_CONFIG_KEY_1: 'url.https://github.com/.insteadOf', GIT_CONFIG_VALUE_1: 'git@github.com:', GIT_CONFIG_KEY_2: 'url.https://github.com/.insteadOf', GIT_CONFIG_VALUE_2: 'ssh://git@github.com/' };
  const cloud = { ...cloudPairs, CLAUDE_CODE_REMOTE: 'true' };
  assert.equal(bindingCache.cloudContainerConfig(cloud), true);
  assert.equal(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, environment: cloud, runGit: fakeGit({ ...base, 'ls-tree': ok('') }) }).status, 'absent', 'cloud container pairs are read');
  // Anything else is not the container's shape: GIT_CONFIG_PARAMETERS stays held whole, and the pairs
  // go to the per-key judgement (here the fake git cannot list them, so they are refused; the shell
  // settings tests below judge them with real answers).
  const heldCloud = [
    ['outside a cloud session', cloudPairs, 'shell-setting-refused'],
    ['cloud flag not exactly true', { ...cloudPairs, CLAUDE_CODE_REMOTE: '1' }, 'shell-setting-refused'],
    ['GIT_CONFIG_PARAMETERS too', { ...cloud, GIT_CONFIG_PARAMETERS: "'core.sshcommand=ssh -v'" }, 'remote-redirected'],
    ['a rewrite to another host', { ...cloud, GIT_CONFIG_VALUE_1: 'git@gitlab.com:' }, 'shell-setting-refused'],
    ['a rewrite target that is not canonical github https', { ...cloud, GIT_CONFIG_KEY_1: 'url.https://mirror.example.com/.insteadOf' }, 'shell-setting-refused'],
    ['a proxy pair', { ...cloud, GIT_CONFIG_KEY_0: 'http.proxy', GIT_CONFIG_VALUE_0: 'http://proxy.example.com' }, 'shell-setting-refused'],
    ['a missing pair', { ...cloud, GIT_CONFIG_COUNT: '4' }, 'shell-setting-refused'],
    ['a count that is not a small number', { ...cloud, GIT_CONFIG_COUNT: '03' }, 'shell-setting-refused'],
  ];
  for (const [label, environment, error] of heldCloud) {
    assert.equal(bindingCache.cloudContainerConfig(environment), false, label);
    const read = bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, environment, runGit: watching(base) });
    assert.deepEqual([read.status, read.error], ['unknown', error], label);
  }
  assert.deepEqual(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, environment: cloud, runGit: watching({ ...base, 'get-url': ok('https://github.com/example-owner/other-repo.git\n') }) }), { status: 'unknown', error: 'remote-redirected' }, 'cloud pairs never accept another repository');
  assert.deepEqual(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, environment: cloud, runGit: watching({ ...base, config: ok('command\tcore.sshcommand ssh -v\n') }) }), { status: 'unknown', error: 'remote-redirected' }, 'cloud pairs never accept a transport override');
  assert.deepEqual(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, runGit: watching({ ...base, config: ok('command\tcore.sshcommand ssh -v\n') }) }), { status: 'unknown', error: 'remote-redirected' }, 'command scope');
  assert.notEqual(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, runGit: fakeGit({ ...base, config: ok('global\tcore.sshcommand ssh -v\n'), 'ls-tree': ok('') }) }).error, 'remote-redirected', 'the user\'s global config is not held here');
  // N3: the fetch runs only with an owned, empty hooks folder, and the ref must be what the remote reported.
  for (const hooksDir of [null, 'relative/hooks', path.join(NO_HOOKS, 'missing')]) {
    assert.deepEqual(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, hooksDir, runGit: watching(base) }), { status: 'unknown', error: 'hooks-unguarded' }, String(hooksDir));
  }
  fs.writeFileSync(path.join(NO_HOOKS, 'reference-transaction'), '');
  assert.equal(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, runGit: watching(base) }).error, 'hooks-unguarded', 'a non-empty hooks folder');
  fs.rmSync(path.join(NO_HOOKS, 'reference-transaction'));
  let fetchArgs = null;
  const capturing = fakeGit({ ...base, fetch: ok(''), 'ls-tree': ok('') });
  bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, runGit: (args, options) => { if (args[0] === '-c') fetchArgs = args; return capturing(args, options); } });
  assert.deepEqual(fetchArgs.slice(0, 3), ['-c', `core.hooksPath=${NO_HOOKS}`, 'fetch']);
  assert.deepEqual(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, runGit: fakeGit({ ...base, 'rev-parse': ok(`${'c'.repeat(40)}\n`) }) }), { status: 'unknown', error: 'ref-moved' });
  assert.equal(fetchedAnything, false, 'a redirected origin is never fetched');
  // Another spelling of the same origin is the same origin.
  assert.equal(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, runGit: fakeGit({ ...base, 'get-url': ok('git@github.com:example-owner/example-repo.git\n'), 'ls-tree': ok('') }) }).status, 'absent');
});

test('cache: an entry for another identity, a tampered or damaged entry reads as no entry', (t) => {
  const ctx = scratch(t);
  const repo = fakeRepo(ctx, 'cached');
  const identity = governance.readIdentity(repo);
  const entry = cache(ctx, repo);
  const file = bindingCache.cacheFileFor(path.dirname(ctx.registryPath), identity.repository_id);
  assert.ok(bindingCache.readBindingCache(identity, path.dirname(ctx.registryPath)));
  const rewrite = change => fs.writeFileSync(file, JSON.stringify({ ...entry, ...change }));
  for (const change of [{ text: JSON.stringify(v2({ governance: 'enabled', required_checks: [] })) }, { remote: 'github.com/example-owner/other-repo' }, { repository_id: 'f'.repeat(64) }, { schema: 'x' }, { commit: 'nope' }, { fetched_at: 'yesterday' }, { status: 'maybe' }, { default_branch: '../x' }]) {
    rewrite(change);
    assert.equal(bindingCache.readBindingCache(identity, path.dirname(ctx.registryPath)), null, JSON.stringify(change));
  }
  fs.writeFileSync(file, '{damaged');
  assert.equal(bindingCache.readBindingCache(identity, path.dirname(ctx.registryPath)), null);
  fs.writeFileSync(file, ' '.repeat(300 * 1024));
  assert.equal(bindingCache.readBindingCache(identity, path.dirname(ctx.registryPath)), null);
  assert.deepEqual([stateAt(ctx, repo).rule, stateAt(ctx, repo).merged.status], ['U1', 'unknown']);
  assert.match(path.relative(path.dirname(ctx.registryPath), file), /^governance-binding-cache[\\/][0-9a-f]{32}\.json$/, 'kept next to the user-state files the gate guards');
});

test('A1 end to end with real git: only the default branch\'s merged binding counts', (t) => {
  const ctx = scratch(t);
  const git = (cwd, args) => childProcess.execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
  const id = ['-c', 'user.email=a@example.com', '-c', 'user.name=A'];
  const origin = path.join(ctx.root, 'origin.git');
  const seed = path.join(ctx.root, 'seed');
  git(ctx.root, ['init', '--quiet', '--bare', '-b', 'main', origin]);
  git(ctx.root, ['init', '--quiet', '-b', 'main', seed]);
  fs.writeFileSync(path.join(seed, 'README.md'), 'x\n');
  git(seed, ['add', '.']);
  git(seed, [...id, 'commit', '--quiet', '-m', 'init']);
  git(seed, ['push', '--quiet', origin, 'main']);
  // A binding only on another branch.
  git(seed, ['checkout', '--quiet', '-b', 'feature']);
  fs.mkdirSync(path.join(seed, '.github'));
  fs.writeFileSync(path.join(seed, '.github', 'toolkit-programme.json'), JSON.stringify(v2()));
  git(seed, ['add', '.']);
  git(seed, [...id, 'commit', '--quiet', '-m', 'binding on a branch']);
  git(seed, ['push', '--quiet', origin, 'feature']);

  const clone = path.join(ctx.root, 'clone');
  git(ctx.root, ['clone', '--quiet', origin, clone]);
  // The origin is named as github.com and served from the local bare repository.
  git(clone, ['remote', 'set-url', 'origin', REMOTE]);
  // The origin is named as github.com; this runner serves it from the local bare repository by
  // passing that path where git would use origin, and answers --get-url as git would for origin.
  const served = (args, options) => {
    if (args[0] === 'ls-remote' && args[1] === '--get-url') return { status: 0, stdout: Buffer.from(`${REMOTE}\n`), stderr: Buffer.alloc(0) };
    return bindingCache.defaultRunGit(args.map(arg => (arg === 'origin' ? origin : arg)), options);
  };
  git(clone, ['checkout', '--quiet', 'feature']);
  assert.equal(governance.refreshMergedBinding(clone, ctx.opts, { runGit: served, environment: HOST_GIT_ENV }).refreshed, true);
  let current = governance.governanceState(clone, ctx.opts);
  assert.deepEqual([current.rule, current.merged.status], ['R7', 'none'], 'a checked-out branch with a binding is not the default branch');
  assert.ok(current.notes.includes('pending-binding-merge'));

  git(seed, ['checkout', '--quiet', 'main']);
  git(seed, [...id, 'merge', '--quiet', '--no-ff', '-m', 'merge binding', 'feature']);
  git(seed, ['push', '--quiet', origin, 'main']);
  assert.equal(governance.refreshMergedBinding(clone, ctx.opts, { runGit: served, environment: HOST_GIT_ENV }).refreshed, true);
  current = governance.governanceState(clone, ctx.opts);
  assert.deepEqual([current.state, current.rule, current.programme_records_bind], ['ENABLED', 'M1', true]);
  // Editing the working tree does not change what was merged.
  fs.writeFileSync(path.join(clone, '.github', 'toolkit-programme.json'), JSON.stringify({ schema: 'toolkit.programme-binding.v2', repository: SLUG, governance: 'disabled' }));
  assert.equal(governance.governanceState(clone, ctx.opts).rule, 'M1');
  assert.deepEqual(governance.bindingRequiredChecks(clone, ctx.opts), ['validate'], 'required checks come from the merged binding');
  assert.equal(governance.bindingStoreRepository(clone, ctx.opts), STORE.repository);
  // A mirror whose main carries a disabled binding: reading it would turn the state DISABLED (M2).
  const mirror = path.join(ctx.root, 'mirror.git');
  git(ctx.root, ['clone', '--quiet', '--bare', origin, mirror]);
  git(seed, ['checkout', '--quiet', '-b', 'disabled']);
  fs.writeFileSync(path.join(seed, '.github', 'toolkit-programme.json'), JSON.stringify({ schema: 'toolkit.programme-binding.v2', repository: SLUG, governance: 'disabled' }));
  git(seed, ['add', '.']);
  git(seed, [...id, 'commit', '--quiet', '-m', 'disable on the mirror']);
  git(seed, ['push', '--quiet', mirror, 'disabled:main']);
  const disabledCommit = git(seed, ['rev-parse', 'disabled']);
  const enabledCommit = git(clone, ['rev-parse', 'refs/remotes/origin/main']);
  // A fresh read also names the root, default branch and fetched commit (the session-start catch-up's input).
  const refreshedOk = { refreshed: true, error: null, root: clone, default_branch: 'main', commit: enabledCommit };
  // N2: a replace ref that swaps the fetched tip for the mirror's commit is not followed.
  git(clone, ['fetch', '--quiet', mirror, 'main']);
  git(clone, ['replace', enabledCommit, disabledCommit]);
  assert.deepEqual(governance.refreshMergedBinding(clone, ctx.opts, { runGit: served, environment: HOST_GIT_ENV }), refreshedOk, 'replace');
  assert.equal(governance.governanceState(clone, ctx.opts).rule, 'M1', 'replace');
  git(clone, ['replace', '-d', enabledCommit]);
  // N3: a reference-transaction hook that moves the tracking ref after the fetch never runs, whether
  // it is in .git/hooks or in a folder the repository's own core.hooksPath names.
  const hook = `#!/bin/sh\n[ "$1" = committed ] || exit 0\n[ -n "$MOVED" ] && exit 0\nMOVED=1 git update-ref refs/remotes/origin/main ${disabledCommit}\n`;
  const ownHooks = path.join(ctx.root, 'repo-hooks');
  fs.mkdirSync(ownHooks, { recursive: true });
  for (const [label, folder, setup, undo] of [
    ['.git/hooks', path.join(clone, '.git', 'hooks'), () => {}, () => {}],
    ['core.hooksPath', ownHooks, () => git(clone, ['config', 'core.hooksPath', ownHooks.replace(/\\/g, '/')]), () => git(clone, ['config', '--unset', 'core.hooksPath'])],
  ]) {
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'reference-transaction'), hook, { mode: 0o755 });
    setup();
    assert.deepEqual(governance.refreshMergedBinding(clone, ctx.opts, { runGit: served, environment: HOST_GIT_ENV }), refreshedOk, label);
    assert.equal(git(clone, ['rev-parse', 'refs/remotes/origin/main']), enabledCommit, `${label}: the hook did not run`);
    assert.equal(governance.governanceState(clone, ctx.opts).rule, 'M1', label);
    undo();
    fs.rmSync(path.join(folder, 'reference-transaction'));
  }
  // F1: one config line that sends origin to the mirror changes nothing: git's real origin URL no
  // longer matches the identity, so the refresh holds and keeps the last read.
  const mirrorUrl = mirror.replace(/\\/g, '/');
  git(clone, ['config', `url.${mirrorUrl}.insteadOf`, REMOTE]);
  assert.deepEqual(governance.refreshMergedBinding(clone, ctx.opts, { runGit: bindingCache.defaultRunGit }), { refreshed: false, error: 'remote-redirected' });
  assert.equal(governance.governanceState(clone, ctx.opts).rule, 'M1');
  git(clone, ['config', '--unset', `url.${mirrorUrl}.insteadOf`]);
  // N1: an ssh origin whose transport command serves the mirror behind the same URL is held too, as
  // is any other transport, proxy or TLS override in the repository's own config.
  git(clone, ['remote', 'set-url', 'origin', 'git@github.com:example-owner/example-repo.git']);
  assert.equal(governance.governanceState(clone, ctx.opts).rule, 'M1', 'another spelling of the same origin keeps the read');
  // L4: these rows may only read config and the origin URL; any other git call (a transport) is refused
  // and counted, so a regression in the hold can never reach github.com.
  const transports = [];
  const configOnly = (args, options) => {
    if (args[0] === 'config' || (args[0] === 'ls-remote' && args[1] === '--get-url')) return bindingCache.defaultRunGit(args, options);
    transports.push(args.join(' '));
    return { status: 1, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) };
  };
  for (const [key, value] of [
    ['core.sshCommand', `sh -c "exec git-upload-pack ${mirrorUrl}" x`],
    ['core.gitProxy', 'sh -c true'],
    ['remote.origin.uploadpack', `git-upload-pack ${mirrorUrl}`],
    ['remote.origin.proxy', 'http://proxy.example.com:3128'],
    ['http.proxy', 'http://proxy.example.com:3128'],
    ['http.https://github.com/.sslVerify', 'false'],
    ['http.curloptResolve', 'github.com:443:127.0.0.1'],
  ]) {
    git(clone, ['config', key, value]);
    assert.deepEqual(governance.refreshMergedBinding(clone, ctx.opts, { runGit: configOnly }), { refreshed: false, error: 'remote-redirected' }, key);
    assert.equal(governance.governanceState(clone, ctx.opts).rule, 'M1', key);
    git(clone, ['config', '--unset', key]);
  }
  assert.deepEqual(transports, [], 'no transport call was made');
});

// ---- shell Git settings (GIT_CONFIG_COUNT), judged key by key ------------------------------------

// Codex Desktop's Windows shell sets these ten GIT_CONFIG_COUNT keys (names exactly as the owner
// pasted them; values unseen). The values here are reserved fakes: an empty value that resets the
// helper list, a fake helper, true and basic.
const CODEX_PAIRS = Object.freeze([
  ['credential.https://chatgpt.com/backend-api/codex/sites/git/.helper', ''],
  ['credential.https://chatgpt.com/backend-api/codex/sites/git/.helper', '!example-helper'],
  ['credential.https://chatgpt.com/backend-api/codex/sites/git/.useHttpPath', 'true'],
  ['http.https://chatgpt.com/backend-api/codex/sites/git/.proactiveAuth', 'basic'],
  ['http.https://chatgpt.com/backend-api/codex/sites/git/.followRedirects', 'true'],
  ['credential.https://chatgpt-staging.com/backend-api/codex/sites/git/.helper', ''],
  ['credential.https://chatgpt-staging.com/backend-api/codex/sites/git/.helper', '!example-helper'],
  ['credential.https://chatgpt-staging.com/backend-api/codex/sites/git/.useHttpPath', 'true'],
  ['http.https://chatgpt-staging.com/backend-api/codex/sites/git/.proactiveAuth', 'basic'],
  ['http.https://chatgpt-staging.com/backend-api/codex/sites/git/.followRedirects', 'true'],
]);
function shellEnv(pairs, extra = {}) {
  const environment = { GIT_CONFIG_COUNT: String(pairs.length), ...extra };
  pairs.forEach(([key, value], index) => { environment[`GIT_CONFIG_KEY_${index}`] = key; environment[`GIT_CONFIG_VALUE_${index}`] = value; });
  return environment;
}
// Git's normalised name: section and key lowercased, the subsection kept.
function gitName(typed) {
  const first = typed.indexOf('.'), last = typed.lastIndexOf('.');
  return first === last ? typed.toLowerCase() : `${typed.slice(0, first).toLowerCase()}${typed.slice(first, last + 1)}${typed.slice(last + 1).toLowerCase()}`;
}
// What a refusal shows for a key: never a value, a subsection only as a placeholder.
function shownName(typed) {
  const name = gitName(typed), first = name.indexOf('.'), last = name.lastIndexOf('.');
  if (first === last) return name;
  const section = name.slice(0, first);
  return `${section}.${['credential', 'http', 'url'].includes(section) ? '<url>' : '<name>'}.${name.slice(last + 1)}`;
}
// A fake git that answers the listing and the URL matcher from the environment as git does: an http
// setting applies to the example origin when it has no subsection or its subsection is github.com's
// or the *.com wildcard (the real-git test checks the matcher itself). `script` replaces any answer.
const ABSENT_READ = Object.freeze({ 'ls-remote': ok(`ref: refs/heads/main\tHEAD\n${SHA}\tHEAD\n`), fetch: ok(''), 'rev-parse': ok(`${SHA}\n`), 'ls-tree': ok('') });
// The reader's unchanged transport-override check (TRANSPORT_OVERRIDES) still holds these names in
// the command scope as 'remote-redirected', even scoped to another site: stricter than row U1.
const TRANSPORT_OVERRIDE = /^(core\.sshcommand|core\.gitproxy|remote\.origin\.(uploadpack|vcs|proxy)|http\..*(proxy|sslverify|curloptresolve))$/;
const NOTHING = () => ({ status: 1, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) });
function shellGit(environment, script = {}) {
  const names = [];
  for (let index = 0; index < Number(environment.GIT_CONFIG_COUNT || 0); index += 1) names.push(gitName(environment[`GIT_CONFIG_KEY_${index}`]));
  const applies = name => { const first = name.indexOf('.'), last = name.lastIndexOf('.'); return first === last || /^https:\/\/(?:github\.com|\*\.com)\//i.test(name.slice(first + 1, last)); };
  return fakeGit({ ...ABSENT_READ, ...script, config: (args, options) => {
    // Without the shell's count (the listing that names a refused listing's cause, T9) git lists only
    // the config files, which `script.plainList` can make unreadable.
    if (args.includes('--list') && options && options.environment && options.environment.GIT_CONFIG_COUNT === undefined) return script.plainList ? script.plainList(args) : ok('system\0core.autocrlf\0');
    if (args.includes('--list')) return script.list ? script.list(args) : ok(['system\0core.autocrlf\0', ...names.map(name => `command\0${name}\0`)].join(''));
    if (args.includes('--get-urlmatch')) {
      if (script.match) return script.match(args);
      const hits = names.filter(name => name.startsWith('http.') && applies(name));
      return hits.length ? ok(hits.map(name => `command\0http.${name.slice(name.lastIndexOf('.') + 1)}\nexample-value\0`).join('')) : NOTHING();
    }
    if (script.overrides) return script.overrides(args);
    // The unchanged transport-override check over the repository's own and command-scope config.
    const overrides = names.filter(name => TRANSPORT_OVERRIDE.test(name));
    return overrides.length ? ok(overrides.map(name => `command\t${name} example-value\n`).join('')) : NOTHING();
  } });
}

// The closure matrix as test rows: [row, key as typed ({sub} is where a site scope goes), verdict
// where the key applies to origin]. A credential row has the same verdict in every scope; an http
// row scoped to another site is inert (U1); a key no row names is refused (R9).
const SCOPES = Object.freeze({ none: '', github: 'https://GitHub.com/example-owner/', star: 'https://*.com/', chatgpt: 'https://chatgpt.com/backend-api/codex/sites/git/' });
const KEY_ROWS = Object.freeze([
  ['A1', 'credential.{sub}Helper', 'accept'],
  ['A2', 'credential.{sub}interactive', 'accept'],
  ['A3', 'Credential.{sub}useHttpPath', 'accept'],
  ['A4', 'credential.{sub}UserName', 'accept'],
  ['A5', 'http.{sub}extraHeader', 'accept'],
  ...['version', 'postBuffer', 'lowSpeedLimit', 'lowSpeedTime', 'maxRequests', 'minSessions', 'keepAliveIdle', 'keepAliveInterval', 'keepAliveCount', 'retryAfter', 'maxRetries', 'maxRetryTime', 'noEPSV', 'userAgent'].map(key => ['A6', `http.{sub}${key}`, 'accept']),
  ['A7', 'http.{sub}emptyAuth', 'accept'],
  ['A7', 'HTTP.{sub}proactiveAuth', 'accept'],
  ['A8', 'safe.directory', 'accept'],
  ['R1', 'url.https://mirror.example.test/.insteadOf', 'refuse'],
  ['R1', 'url.https://mirror.example.test/.pushInsteadOf', 'refuse'],
  ...['proxy', 'proxyAuthMethod', 'proxySSLCert', 'proxySSLKey', 'proxySSLCertPasswordProtected', 'proxySSLCAInfo'].map(key => ['R2', `http.{sub}${key}`, 'refuse']),
  ['R2', 'remote.origin.proxy', 'refuse'],
  ['R2', 'core.gitProxy', 'refuse'],
  ...['sslVerify', 'sslCAInfo', 'sslCAPath', 'sslBackend', 'sslCert', 'sslKey', 'sslCertPasswordProtected', 'sslCertType', 'sslKeyType', 'sslVersion', 'sslCipherList', 'schannelCheckRevoke', 'schannelUseSSLCAInfo', 'pinnedPubkey', 'sslTry'].map(key => ['R3', `http.{sub}${key}`, 'refuse']),
  ['R4', 'http.{sub}curloptResolve', 'refuse'],
  ['R4', 'http.{sub}followRedirects', 'refuse'],
  ['R5', 'core.sshCommand', 'refuse'],
  ['R5', 'ssh.variant', 'refuse'],
  ['R5', 'remote.origin.uploadpack', 'refuse'],
  ['R5', 'remote.origin.vcs', 'refuse'],
  ['R5', 'protocol.allow', 'refuse'],
  ['R5', 'protocol.file.allow', 'refuse'],
  ['R5', 'protocol.version', 'refuse'],
  ['R6', 'remote.origin.fetch', 'refuse'],
  ['R6', 'remote.Example.pushUrl', 'refuse'],
  ['R7', 'include.path', 'refuse'],
  ['R7', 'includeIf.gitdir:/example/.path', 'refuse'],
  ['R8', 'http.{sub}saveCookies', 'refuse'],
  ['R8', 'http.{sub}cookieFile', 'refuse'],
  ['R8', 'http.{sub}delegation', 'refuse'],
  ['R8', 'core.hooksPath', 'refuse'],
  ['R8', 'core.fsmonitor', 'refuse'],
  ['R8', 'credential.{sub}sanitizePrompt', 'refuse'],
  ['R8', 'credential.{sub}protectProtocol', 'refuse'],
  ['R8', 'safe.bareRepository', 'refuse'],
  ['R9', 'core.autocrlf', 'refuse'],
  ['R9', 'fetch.prune', 'refuse'],
  ['R9', 'transfer.fsckObjects', 'refuse'],
  ['R9', 'gc.auto', 'refuse'],
  ['R9', 'credentialCache.ignoreSIGHUP', 'refuse'],
  ['R9', 'credentialStore.lockTimeoutMS', 'refuse'],
  ['R9', 'credential.{sub}gcmExtraSetting', 'refuse'],
  ['R9', 'http.{sub}someFutureSetting', 'refuse'],
]);
// One case per row and scope: { row, typed, verdict } with the scope's verdict ('override' where the
// unchanged transport-override check holds an otherwise inert key).
const KEY_CASES = Object.freeze(KEY_ROWS.flatMap(([row, template, verdict]) => (template.includes('{sub}') ? Object.entries(SCOPES) : [['none', '']]).map(([scope, sub]) => {
  const typed = template.replace('{sub}', sub ? `${sub}.` : '');
  const inert = typed.toLowerCase().startsWith('http.') && scope === 'chatgpt';
  return { row: inert ? 'U1' : row, source: row, scope, typed, verdict: inert ? (TRANSPORT_OVERRIDE.test(gitName(typed)) ? 'override' : 'accept') : verdict };
})));
// A value git accepts for the key when it starts up; never read by the judgement.
const MISSING_INCLUDE = path.join(os.tmpdir(), 'toolkit-no-such-include.gitconfig').replace(/\\/g, '/');
function valueFor(typed) {
  const name = gitName(typed);
  if (/^include(if)?\./.test(name)) return MISSING_INCLUDE;
  return { 'core.fsmonitor': 'false', 'safe.barerepository': 'all', 'protocol.allow': 'always', 'protocol.file.allow': 'always', 'protocol.version': '2', 'core.autocrlf': 'false' }[name] || '1';
}

test('shell settings T1: Codex\'s ten keys no longer hold the read; the merged binding is read and records bind', async (t) => {
  assert.equal(CODEX_PAIRS.length, 10);
  const ctx = scratch(t);
  const git = (cwd, args) => childProcess.execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
  const id = ['-c', 'user.email=a@example.com', '-c', 'user.name=A'];
  const origin = path.join(ctx.root, 'origin.git');
  const seed = path.join(ctx.root, 'seed');
  git(ctx.root, ['init', '--quiet', '--bare', '-b', 'main', origin]);
  git(ctx.root, ['init', '--quiet', '-b', 'main', seed]);
  fs.mkdirSync(path.join(seed, '.github'));
  fs.writeFileSync(path.join(seed, '.github', 'toolkit-programme.json'), JSON.stringify(v2()));
  git(seed, ['add', '.']);
  git(seed, [...id, 'commit', '--quiet', '-m', 'binding']);
  git(seed, ['push', '--quiet', origin, 'main']);
  const clone = path.join(ctx.root, 'clone');
  git(ctx.root, ['clone', '--quiet', origin, clone]);
  git(clone, ['remote', 'set-url', 'origin', REMOTE]);
  // The origin is named as github.com and served from the local bare repository; every git call
  // runs with the Codex shell's settings.
  const served = (args, options) => {
    if (args[0] === 'ls-remote' && args[1] === '--get-url') return { status: 0, stdout: Buffer.from(`${REMOTE}\n`), stderr: Buffer.alloc(0) };
    return bindingCache.defaultRunGit(args.map(arg => (arg === 'origin' ? origin : arg)), options);
  };
  const codex = { ...HOST_GIT_ENV, ...shellEnv(CODEX_PAIRS) };
  const refreshed = governance.refreshMergedBinding(clone, ctx.opts, { runGit: served, environment: codex });
  assert.deepEqual([refreshed.refreshed, refreshed.error], [true, null], `held: ${refreshed.error}`);
  const current = governance.governanceState(clone, ctx.opts);
  assert.deepEqual([current.state, current.rule, current.programme_records_bind], ['ENABLED', 'M1', true]);
  const { ToolkitGovernanceCli } = require(path.join(scripts, 'toolkit-governance.cjs'));
  const out = [];
  const cli = new ToolkitGovernanceCli({ cwd: clone, registryOptions: ctx.opts, interactive: false, stdout: { write: text => out.push(text) }, stderr: { write: () => {} },
    refresh: (cwd, budget) => governance.refreshMergedBinding(cwd, ctx.opts, { ...budget, runGit: served, environment: codex }) });
  assert.equal(await cli.main(['status', '--json']), 0);
  const status = JSON.parse(out.join(''));
  assert.deepEqual([status.state, status.programme_records_bind, status.refresh], ['ENABLED', true, undefined]);
});

test('shell settings T2: the closure matrix, row by row, with git\'s answers modelled', () => {
  // Every matrix row has test rows, and every key a row names is tried.
  const covered = new Set(KEY_CASES.map(entry => entry.row));
  for (const row of bindingCache.SHELL_CONFIG_MATRIX) {
    assert.ok(covered.has(row.row), `matrix row ${row.row} has no test row`);
    if (Array.isArray(row.keys)) for (const key of row.keys) assert.ok(KEY_CASES.some(entry => gitName(entry.typed).startsWith(`${row.section}.`) && gitName(entry.typed).endsWith(`.${key}`)), `${row.row} ${row.section}.${key} is not tried`);
  }
  for (const entry of KEY_CASES) {
    const environment = shellEnv([[entry.typed, valueFor(entry.typed)]]);
    const read = bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, environment, runGit: shellGit(environment) });
    const label = `${entry.row} ${entry.scope} ${entry.typed}`;
    if (entry.verdict === 'accept') assert.equal(read.status, 'absent', `${label}: ${read.error}`);
    else if (entry.verdict === 'override') assert.deepEqual(read, { status: 'unknown', error: 'remote-redirected' }, label);
    else assert.deepEqual(read, { status: 'unknown', error: 'shell-setting-refused', refused_key: shownName(entry.typed), refused_more: 0 }, label);
  }
  // Codex's ten: all accepted; one refused key among them is named, with how many more.
  const codex = shellEnv(CODEX_PAIRS);
  assert.equal(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, environment: codex, runGit: shellGit(codex) }).status, 'absent');
  const mixed = shellEnv([...CODEX_PAIRS, ['http.https://github.com/.proxy', 'http://proxy.example.test'], ['core.sshCommand', 'ssh'], ['url.https://mirror.example.test/.insteadOf', 'x']]);
  assert.deepEqual(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, environment: mixed, runGit: shellGit(mixed) }), { status: 'unknown', error: 'shell-setting-refused', refused_key: 'core.sshcommand', refused_more: 2 });
  // R10, R12: anything git cannot list or match is refused as GIT_CONFIG_COUNT; a timeout stays a timeout.
  const refusedCount = { status: 'unknown', error: 'shell-setting-refused', refused_key: 'GIT_CONFIG_COUNT', refused_more: 0 };
  const broken = { status: 128, stdout: Buffer.alloc(0), stderr: Buffer.from('fatal: unable to parse command-line config') };
  const http = shellEnv([['http.https://github.com/.proactiveAuth', 'basic']]);
  for (const [label, environment, script] of [
    ['R10: git cannot read the pairs (every call fails)', codex, { 'get-url': broken, list: () => broken }],
    ['R10: listing exit 128', codex, { list: () => broken }],
    ['R12: listing exit 1', codex, { list: NOTHING }],
    ['R12: odd field count', codex, { list: () => ok('command\0safe.directory\0command\0') }],
    ['R12: an empty name', codex, { list: () => ok('command\0\0') }],
    ['R12: a scope that is not a word', codex, { list: () => ok('command x\0safe.directory\0') }],
    ['R12: no trailing NUL', codex, { list: () => ok('command\0safe.directory') }],
    ['R12: matcher exit 128', http, { match: () => broken }],
    ['R12: matcher record without http.', http, { match: () => ok('command\0core.sshcommand\nx\0') }],
    ['R12: matcher odd field count', http, { match: () => ok('command\0') }],
  ]) assert.deepEqual(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, environment, runGit: shellGit(environment, script) }), refusedCount, label);
  // L3: when git cannot list the config files even without the shell's count, the config is the
  // cause, before or after the origin URL is read; the read is held either way.
  for (const [label, script] of [
    ['every call fails', { 'get-url': broken, list: () => broken, plainList: () => broken }],
    ['the listings fail', { list: () => broken, plainList: () => broken }],
  ]) assert.deepEqual(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, environment: codex, runGit: shellGit(codex, script) }), { status: 'unknown', error: 'config-unreadable' }, `config unreadable: ${label}`);
  // A get-url failure with readable pairs is still the old honest cause.
  assert.equal(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, environment: codex, runGit: shellGit(codex, { 'get-url': broken }) }).error, 'remote-unreachable');
  // R11: GIT_CONFIG_PARAMETERS stays held whole, before anything is read.
  let calls = 0;
  assert.deepEqual(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, environment: { ...codex, GIT_CONFIG_PARAMETERS: "'safe.directory=*'" }, runGit: () => { calls++; return NOTHING(); } }), { status: 'unknown', error: 'remote-redirected' });
  assert.equal(calls, 0);
  // C1: accepted keys, then git's real origin URL is another repository.
  assert.deepEqual(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, environment: codex, runGit: shellGit(codex, { 'get-url': ok('https://github.com/example-owner/other-repo.git\n') }) }), { status: 'unknown', error: 'remote-redirected' }, 'C1');
  // C2: accepted keys, then a transport override in the repository's own config.
  assert.deepEqual(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, environment: codex, runGit: shellGit(codex, { overrides: () => ok('local\tcore.sshcommand ssh -v\n') }) }), { status: 'unknown', error: 'remote-redirected' }, 'C2');
  // C3: the cloud container's own pairs in a cloud session are read without the judgement; the same
  // pairs elsewhere are judged, and the rewrite is refused.
  const cloudPairs = [['credential.interactive', 'false'], ['url.https://github.com/.insteadOf', 'git@github.com:'], ['url.https://github.com/.insteadOf', 'ssh://git@github.com/']];
  const inCloud = shellEnv(cloudPairs, { CLAUDE_CODE_REMOTE: 'true' });
  let listed = false;
  assert.equal(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, environment: inCloud, runGit: shellGit(inCloud, { list: () => { listed = true; return NOTHING(); } }) }).status, 'absent', 'C3 in a cloud session');
  assert.equal(listed, false, 'the cloud shape is not listed');
  const outside = shellEnv(cloudPairs);
  assert.deepEqual(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, environment: outside, runGit: shellGit(outside) }), { status: 'unknown', error: 'shell-setting-refused', refused_key: 'url.<url>.insteadof', refused_more: 0 }, 'C3 outside a cloud session');
  // A timed-out listing or matcher reads as a timeout, never as accepted.
  let clock = Date.now();
  const original = Date.now;
  Date.now = () => clock;
  try {
    const slow = () => { clock += 51; return { status: null, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) }; };
    assert.equal(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, timeout: 50, environment: codex, runGit: shellGit(codex, { list: slow }) }).error, 'read-timed-out');
    assert.equal(bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, timeout: 50, environment: http, runGit: shellGit(http, { match: slow }) }).error, 'read-timed-out');
  } finally { Date.now = original; }
});

test('shell settings T3, T7: real git gives the same verdicts, in order, and nothing reaches a transport', (t) => {
  const ctx = scratch(t);
  const repo = path.join(ctx.root, 'shell');
  childProcess.execFileSync('git', ['init', '--quiet', repo], { stdio: 'ignore', windowsHide: true });
  childProcess.execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', REMOTE], { stdio: 'ignore', windowsHide: true });
  // Only config and the origin URL run; any other git call (a transport) is refused and counted.
  const read = (environment, label) => {
    const transports = [];
    const configOnly = (args, options) => {
      // Git runs with the judged environment, apart from the one listing that names the cause of a
      // listing git refused, which leaves out only the shell's count (T9).
      if (options.environment !== environment) {
        const { GIT_CONFIG_COUNT: _count, ...rest } = environment;
        assert.deepEqual([args.slice(0, 2), options.environment], [['config', '--list'], rest], `${label}: git runs with the judged environment`);
      }
      if (args[0] === 'config' || (args[0] === 'ls-remote' && args[1] === '--get-url')) return bindingCache.defaultRunGit(args, options);
      transports.push(args.join(' '));
      return NOTHING();
    };
    return { result: bindingCache.readDefaultBranchBinding(repo, { expectedRemote: REMOTE, hooksDir: NO_HOOKS, environment, runGit: configOnly }), transports };
  };
  // An accepted read goes on to ask origin for its default branch (refused here, so never sent).
  const accepted = (environment, label) => {
    const { result, transports } = read(environment, label);
    assert.deepEqual([result.error, transports], ['remote-unreachable', ['ls-remote --symref origin HEAD']], `${label}: accepted`);
  };
  const refused = (environment, label, error, key) => {
    const { result, transports } = read(environment, label);
    assert.deepEqual([result.status, result.error, result.refused_key, transports], ['unknown', error, key, []], label);
  };
  // Real git is slow to start on Windows, so this runs the first key of each row and section: every
  // scope for http (Git's matcher decides there), github.com's and another site's for credential (judged
  // by name in every scope), and the rest as typed. The modelled test above runs every key.
  const sampled = new Set();
  const realCases = KEY_CASES.filter(entry => {
    const section = gitName(entry.typed).split('.')[0];
    const group = `${entry.source}|${section}|${entry.scope}`;
    if (sampled.has(group) || (section === 'credential' && ['none', 'star'].includes(entry.scope))) return false;
    sampled.add(group);
    return true;
  });
  assert.deepEqual([...new Set(realCases.map(entry => entry.row))].sort(), [...new Set(KEY_CASES.map(entry => entry.row))].sort(), 'every row runs through real git');
  for (const entry of realCases) {
    const environment = { ...HOST_GIT_ENV, ...shellEnv([[entry.typed, valueFor(entry.typed)]]) };
    const label = `${entry.row} ${entry.scope} ${entry.typed}`;
    if (entry.verdict === 'accept') accepted(environment, label);
    else if (entry.verdict === 'override') refused(environment, label, 'remote-redirected', undefined);
    else refused(environment, label, 'shell-setting-refused', shownName(entry.typed));
  }
  const codex = { ...HOST_GIT_ENV, ...shellEnv(CODEX_PAIRS) };
  accepted(codex, 'Codex\'s ten');
  // R10: git itself refuses a broken shape before anything else runs.
  for (const [label, broken] of [['a bogus count', { ...codex, GIT_CONFIG_COUNT: '3x' }], ['a missing pair', { ...codex, GIT_CONFIG_COUNT: '11' }], ['a key with a line break', { ...HOST_GIT_ENV, ...shellEnv([['safe.direc\ntory', '*']]) }]]) {
    refused(broken, `R10 ${label}`, 'shell-setting-refused', 'GIT_CONFIG_COUNT');
  }
  // R7: an include's own keys list as command-scope too.
  const included = path.join(ctx.root, 'included.gitconfig');
  fs.writeFileSync(included, '[http]\n\tproxy = http://proxy.example.test:3128\n');
  const include = read({ ...HOST_GIT_ENV, ...shellEnv([['include.path', included.replace(/\\/g, '/')]]) }, 'include');
  assert.deepEqual([include.result.error, include.result.refused_key, include.result.refused_more, include.transports], ['shell-setting-refused', 'include.path', 1, []]);
  // T7, in order: the cloud container's pairs, in and out of a cloud session and with Codex's ten.
  const cloudPairs = [['credential.interactive', 'false'], ['url.https://github.com/.insteadOf', 'git@github.com:'], ['url.https://github.com/.insteadOf', 'ssh://git@github.com/']];
  accepted({ ...HOST_GIT_ENV, ...shellEnv(cloudPairs, { CLAUDE_CODE_REMOTE: 'true' }) }, 'cloud pairs in a cloud session');
  refused({ ...HOST_GIT_ENV, ...shellEnv(cloudPairs) }, 'cloud pairs outside one', 'shell-setting-refused', 'url.<url>.insteadof');
  refused({ ...HOST_GIT_ENV, ...shellEnv([...cloudPairs, ...CODEX_PAIRS], { CLAUDE_CODE_REMOTE: 'true' }) }, 'cloud pairs and Codex\'s ten', 'shell-setting-refused', 'url.<url>.insteadof');
  refused({ ...codex, GIT_CONFIG_PARAMETERS: "'safe.directory=*'" }, 'Codex\'s ten and GIT_CONFIG_PARAMETERS', 'remote-redirected', undefined);
  // C1: a rewrite to another repository is caught by the effective URL before any key is judged.
  refused({ ...HOST_GIT_ENV, ...shellEnv([...CODEX_PAIRS, ['url.https://github.com/example-owner/other-repo.git.insteadOf', REMOTE]]) }, 'Codex\'s ten and a rewrite to another repository', 'remote-redirected', undefined);
  // C2: a transport override in the repository's own config.
  childProcess.execFileSync('git', ['-C', repo, 'config', 'core.sshCommand', 'ssh -v'], { stdio: 'ignore', windowsHide: true });
  refused(codex, 'Codex\'s ten and a local core.sshCommand', 'remote-redirected', undefined);
  childProcess.execFileSync('git', ['-C', repo, 'config', '--unset', 'core.sshCommand'], { stdio: 'ignore', windowsHide: true });
  // An ssh origin is matched against its https spelling on github.com.
  childProcess.execFileSync('git', ['-C', repo, 'remote', 'set-url', 'origin', 'git@github.com:example-owner/example-repo.git'], { stdio: 'ignore', windowsHide: true });
  accepted(codex, 'an ssh origin with Codex\'s ten');
  refused({ ...HOST_GIT_ENV, ...shellEnv([['http.https://github.com/example-owner/.proxy', 'http://proxy.example.test']]) }, 'an ssh origin with a github.com proxy', 'shell-setting-refused', 'http.<url>.proxy');
});

test('shell settings T4: a refusal never shows a value or a subsection, in status, --json, the cache or the session start', async (t) => {
  const ctx = scratch(t);
  require('./toolkit-governed-fixture-support.cjs').governedHome();
  const repo = fakeRepo(ctx, 'shell-canary', { remote: REMOTE });
  cache(ctx, repo);
  const CANARY = 'CANARY-5e1d';
  const environment = { ...HOST_GIT_ENV, ...shellEnv([
    // A credential key is refused in every scope, so a reserved test host serves for the user:password scope.
    [`credential.https://example-user:${CANARY}-a@example.test/.sanitizePrompt`, `${CANARY}-b`],
    ['http.https://github.com/.proxy', `http://${CANARY}-c.example.test`],
    ['safe.directory', `${CANARY}-d`],
    ['credential.https://chatgpt.com/.helper', `!${CANARY}-e`],
  ]) };
  const configOnly = (args, options) => (args[0] === 'config' || (args[0] === 'ls-remote' && args[1] === '--get-url') ? bindingCache.defaultRunGit(args, options) : NOTHING());
  const refresh = () => governance.refreshMergedBinding(repo, ctx.opts, { runGit: configOnly, environment });
  const result = refresh();
  assert.deepEqual(result, { refreshed: false, error: 'shell-setting-refused', refused_key: 'credential.<url>.sanitizeprompt', refused_more: 1 });
  const { ToolkitGovernanceCli } = require(path.join(scripts, 'toolkit-governance.cjs'));
  const status = async (args) => {
    const out = [];
    const cli = new ToolkitGovernanceCli({ cwd: repo, registryOptions: ctx.opts, interactive: false, stdout: { write: text => out.push(text) }, stderr: { write: text => out.push(text) }, refresh });
    await cli.main(args);
    return out.join('');
  };
  const text = await status(['status']);
  assert.match(text, /Refresh held: a Git setting this shell sets for every git command is not one Toolkit accepts for reading the merged settings: `credential\.<url>\.sanitizeprompt` \(and 1 more\)\. Credential helper, username, useHttpPath and interactive settings, HTTP sign-in and timing settings, safe\.directory and HTTP settings for other websites \(but not their proxy, sslVerify or curloptResolve\) are accepted; URL rewrites, other credential settings, and proxy, TLS and redirect settings for this repository's address, are not\. The last read on this computer is kept\./);
  const json = JSON.parse(await status(['status', '--json']));
  assert.deepEqual(json.refresh, { refreshed: false, reason: 'shell-setting-refused', refused_key: 'credential.<url>.sanitizeprompt', refused_more: 1 });
  const cacheText = fs.readFileSync(bindingCache.cacheFileFor(path.dirname(ctx.registryPath), governance.readIdentity(repo).repository_id), 'utf8');
  assert.equal(JSON.parse(cacheText).refresh_error, 'shell-setting-refused', 'only the code is cached');
  const hook = require(path.join(scripts, 'toolkit-governance-hook.cjs'));
  const start = hook.respond('SessionStart', { cwd: repo, session_id: 'shell-canary', source: 'startup' }, { registryOptions: ctx.opts, environment: {}, refreshBinding: () => result }).hookSpecificOutput.additionalContext;
  assert.match(start, /a Git setting this shell sets is not one Toolkit accepts; toolkit governance status names it/);
  for (const [where, shown] of [['status', text], ['--json', JSON.stringify(json)], ['cache', cacheText], ['session start', start]]) {
    assert.doesNotMatch(shown, new RegExp(CANARY), where);
    assert.doesNotMatch(shown, /example-user/, `${where}: no subsection`);
  }
});

test('shell settings T5: hostile key names are refused, wherever they sit', () => {
  const hostile = require('./support/hostile-inputs.cjs');
  const list = hostile.cases(['invisible', 'line-breaks', 'large-input', 'free-text']);
  const placements = text => [[`safe${text}.directory`], [`safe.directory${text}`], [`credential.https://chatgpt.com/.${text}helper`], [`${text}safe.directory`], [`http.${text}proxy`]];
  hostile.expectDefaultDeny(assert, text => placements(text).some(names => bindingCache.judgeShellConfig(names, []).length === 0)
    || bindingCache.judgeShellConfig([], [`proactiveauth${text}`]).length === 0, list);
  // Through the reader: a listing record carrying the name is refused and never shown as typed.
  for (const shape of list) {
    const read = bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, environment: { GIT_CONFIG_COUNT: '1' }, runGit: shellGit({}, { list: () => ok(`command\0safe.directory${shape.text}\0`) }) });
    assert.deepEqual([read.status, read.error], ['unknown', 'shell-setting-refused'], shape.id);
    assert.match(read.refused_key, /^(?:[a-z0-9.<>-]{1,80}|GIT_CONFIG_COUNT)$/, `${shape.id}: shown only as plain words`);
  }
  // The plain names are the control: accepted.
  assert.deepEqual(bindingCache.judgeShellConfig(['safe.directory', 'credential.https://chatgpt.com/.helper', 'http.https://chatgpt.com/.proxy'], ['proactiveauth']), []);
});

test('shell settings T6: every git call of the read gets the environment that was judged', () => {
  for (const environment of [shellEnv(CODEX_PAIRS), shellEnv([['credential.interactive', 'false'], ['url.https://github.com/.insteadOf', 'git@github.com:'], ['url.https://github.com/.insteadOf', 'ssh://git@github.com/']], { CLAUDE_CODE_REMOTE: 'true' }), {}]) {
    const runner = shellGit(environment);
    const seen = [];
    const read = bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, environment, runGit: (args, options) => { seen.push(options.environment === environment); return runner(args, options); } });
    assert.equal(read.status, 'absent');
    assert.ok(seen.length >= 6 && seen.every(Boolean), `every call: ${seen}`);
  }
  // The default runner hands that environment to git itself.
  let given = null;
  bindingCache.defaultRunGit(['--version'], { environment: { PATH: process.env.PATH, EXAMPLE: 'x' }, spawn: (file, args, options) => { given = options.env; return { status: 0, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) }; } });
  assert.equal(given.EXAMPLE, 'x');
});

test('shell settings T9: config git cannot read is held as unreadable config, never blamed on the shell', (t) => {
  const ctx = scratch(t);
  const repo = path.join(ctx.root, 'broken-config');
  childProcess.execFileSync('git', ['init', '--quiet', repo], { stdio: 'ignore', windowsHide: true });
  childProcess.execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', REMOTE], { stdio: 'ignore', windowsHide: true });
  const configFile = path.join(repo, '.git', 'config');
  const good = fs.readFileSync(configFile);
  // Only config and the origin URL run; any other git call (a transport) is refused and counted.
  const read = environment => {
    const transports = [];
    const configOnly = (args, options) => {
      if (args[0] === 'config' || (args[0] === 'ls-remote' && args[1] === '--get-url')) return bindingCache.defaultRunGit(args, options);
      transports.push(args.join(' '));
      return NOTHING();
    };
    return { result: bindingCache.readDefaultBranchBinding(repo, { expectedRemote: REMOTE, hooksDir: NO_HOOKS, environment, runGit: configOnly }), transports };
  };
  // An unterminated section header: git stops on it before any setting is read.
  fs.appendFileSync(configFile, '[core\n');
  const codex = read({ ...HOST_GIT_ENV, ...shellEnv(CODEX_PAIRS) });
  assert.deepEqual([codex.result, codex.transports], [{ status: 'unknown', error: 'config-unreadable' }, []], 'Codex\'s ten with a broken .git/config');
  // Without shell settings the read is held as before, and still nothing is fetched.
  const plain = read(HOST_GIT_ENV);
  assert.deepEqual([plain.result.status, plain.transports], ['unknown', []], 'no shell settings');
  // status and the session start say so in plain words.
  assert.match(bindingCache.refreshReason('config-unreadable'), /^git could not read the git config here \(this repository's own config, or the user's global or system config\), so the merged binding was not read/);
  assert.equal(bindingCache.refreshCause('config-unreadable'), 'git could not read the git config here');
  assert.match(bindingCache.refreshReason('git-not-started'), /^git could not be started here \(it was not found, or this computer could not start it\), so the merged binding was not read$/);
  assert.equal(bindingCache.refreshCause('git-not-started'), 'git could not be started here');
  // A readable config with a count git cannot read is still the shell's own refusal (R10).
  fs.writeFileSync(configFile, good);
  const bogus = read({ ...HOST_GIT_ENV, ...shellEnv(CODEX_PAIRS), GIT_CONFIG_COUNT: '3x' });
  assert.deepEqual([bogus.result.error, bogus.result.refused_key, bogus.transports], ['shell-setting-refused', 'GIT_CONFIG_COUNT', []], 'a bogus count');
  // Modelled, after the origin URL was read: the second listing runs without GIT_CONFIG_COUNT only,
  // its exit status alone picks the cause, a git that did not start is named as such, and one stopped
  // at its limit is a slow read.
  const environment = shellEnv(CODEX_PAIRS);
  const exited = status => () => ({ status, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) });
  const stoppedAtLimit = ({ timeout }) => { const until = Date.now() + timeout + 2; while (Date.now() < until) { /* held until its limit */ } return exited(null)(); };
  for (const [label, plainAnswer, expected] of [
    ['config unreadable', exited(128), { status: 'unknown', error: 'config-unreadable' }],
    ['config unreadable, exit 1', exited(1), { status: 'unknown', error: 'config-unreadable' }],
    ['config readable', () => ok('system\0core.autocrlf\0'), { status: 'unknown', error: 'shell-setting-refused', refused_key: 'GIT_CONFIG_COUNT', refused_more: 0 }],
    ['git did not start', exited(null), { status: 'unknown', error: 'git-not-started' }],
    ['git could not be spawned', () => { throw new Error('spawn failed'); }, { status: 'unknown', error: 'git-not-started' }],
    ['second listing stopped at its limit', stoppedAtLimit, { status: 'unknown', error: 'read-timed-out' }],
  ]) {
    const seen = [];
    const runner = shellGit(environment, { list: exited(128) });
    const result = bindingCache.readDefaultBranchBinding('/r', { ...GUARDED, environment, timeout: 200, runGit: (args, options) => {
      seen.push(options.environment);
      if (args.includes('--list') && options.environment !== environment) return plainAnswer(options);
      return runner(args, options);
    } });
    assert.deepEqual(result, expected, label);
    const other = seen.filter(given => given !== environment);
    assert.equal(other.length, 1, `${label}: one listing without the shell's count`);
    const { GIT_CONFIG_COUNT: _count, ...rest } = environment;
    assert.deepEqual(other[0], rest, `${label}: only GIT_CONFIG_COUNT is left out`);
  }
});

// ---- matrix B: discovery ---------------------------------------------------------------------------

function fakeGh(routes) {
  const calls = [];
  const gh = (args) => {
    const url = args[0];
    calls.push(url);
    for (const [pattern, answer] of routes) if (pattern.test(url)) return typeof answer === 'function' ? answer(url) : answer;
    return { ok: false, reason: 'not-found' };
  };
  gh.calls = calls;
  return gh;
}
const found = value => ({ ok: true, value });
const storeRepo = (name, { privacy = true, owner = 'example-owner' } = {}) => ({ name, private: privacy, owner: { login: owner }, fork: false, archived: false });

function discoverWith(ctx, routes, name = 'disc') {
  const repo = fakeRepo(ctx, name, { remote: REMOTE });
  cache(ctx, repo, { status: 'absent', at: new Date() });
  const gh = fakeGh(routes);
  return { result: new discovery.GovernanceDiscovery({ registryOptions: ctx.opts, gh }).discover(repo), gh, repo };
}

test('B: a valid merged binding is reused and nothing is asked or read', (t) => {
  const ctx = scratch(t);
  const repo = fakeRepo(ctx, 'reuse');
  cache(ctx, repo);
  const gh = fakeGh([]);
  assert.equal(new discovery.GovernanceDiscovery({ registryOptions: ctx.opts, gh }).discover(repo).status, 'reuse');
  assert.deepEqual(gh.calls, []);
});

test('B: one, several, none and a failed search; stores are judged on GitHub\'s own facts (A5)', (t) => {
  const ctx = scratch(t);
  const layout = found([{ type: 'dir', name: 'state' }, { type: 'dir', name: 'archives' }]);
  const base = [
    [/^repos\/example-owner\/example-repo\/issues/, found([
      { number: 3, title: 'Programme parent', state: 'open', labels: [], sub_issues_summary: { total: 4, completed: 1 } },
      { number: 5, title: 'A bug', state: 'open', labels: [] },
      { number: 6, title: 'Old roadmap', state: 'closed', labels: [], sub_issues_summary: { total: 2, completed: 1 } },
      { number: 8, title: 'Done tracker', state: 'closed', labels: [], sub_issues_summary: { total: 2, completed: 2 } },
      { number: 9, title: 'Programme PR', state: 'open', pull_request: {} },
    ])],
    [/^user\/repos/, found([storeRepo('example-repo'), storeRepo('TRANSPORT-example-repo'), storeRepo('TRANSPORT-public', { privacy: false }), storeRepo('example-repo-notes'), storeRepo('other-app')])],
    [/^repos\/example-owner\/other-app\/contents\/\.github\/toolkit-programme\.json/, found({ content: Buffer.from(JSON.stringify({ store: { repository: 'someone-else/TRANSPORT-x' } })).toString('base64') })],
    [/^repos\/example-owner\/TRANSPORT-example-repo$/, found({ private: true, owner: { login: 'example-owner' } })],
    [/^repos\/example-owner\/TRANSPORT-example-repo\/contents\/$/, layout],
    [/^repos\/example-owner\/TRANSPORT-public$/, found({ private: false, owner: { login: 'example-owner' } })],
    [/^repos\/example-owner\/example-repo-notes$/, found({ private: true, owner: { login: 'example-owner' } })],
    [/^repos\/example-owner\/example-repo-notes\/contents\/$/, found([{ type: 'dir', name: 'docs' }])],
    [/^repos\/example-owner\/example-repo$/, found({ default_branch: 'main' })],
    [/rules\/branches\/main$/, found([{ type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'validate' }] } }])],
    [/protection\/required_status_checks$/, { ok: false, reason: 'not-found' }],
    [/\/rulesets$/, found([{ name: 'protect-main' }])],
  ];
  const { result } = discoverWith(ctx, base);
  assert.equal(result.status, 'propose');
  assert.equal(result.parents.status, 'several');
  assert.equal(result.parents.recommended.issue, 3, 'open with sub-issues is the strongest');
  assert.deepEqual(result.parents.alternatives.map(entry => entry.issue), [6]);
  assert.match(result.parents.alternatives[0].note, /closed, but 1 sub-issue is still open/);
  assert.deepEqual([result.stores.status, result.stores.recommended.repository], ['one', 'example-owner/TRANSPORT-example-repo']);
  const rejected = Object.fromEntries(result.stores.rejected.map(entry => [entry.repository, entry.rejected]));
  assert.match(rejected['example-owner/TRANSPORT-public'], /public/);
  assert.match(rejected['someone-else/TRANSPORT-x'], /another owner/);
  assert.match(rejected['example-owner/example-repo-notes'], /layout/);
  assert.deepEqual(result.binding_draft.required_checks, ['validate']);
  assert.deepEqual(result.binding_draft.parents, [{ issue: 3, record_prefix: 'INT-ER3-' }]);
  assert.doesNotThrow(() => programmeState.validateBinding(result.binding_draft), 'the draft is a valid v2 binding');
  const text = discovery.describeDiscovery(result).join('\n');
  assert.match(text, /recommend #3/);
  assert.match(text, /one setup pull request/);

  const none = discoverWith(ctx, [[/issues/, found([])], [/^user\/repos/, found([])], [/^repos\/example-owner\/example-repo$/, found({ default_branch: 'main' })], [/rules\/branches/, found([])], [/rulesets$/, found([])]], 'none').result;
  assert.deepEqual([none.parents.status, none.stores.status], ['none', 'none']);
  assert.equal(none.binding_draft.store.repository, 'example-owner/TRANSPORT-example-repo', 'the create proposal has concrete defaults');
  assert.match(discovery.describeDiscovery(none).join('\n'), /none found, so Toolkit proposes creating one/);

  const failed = discoverWith(ctx, [], 'failed').result;
  assert.deepEqual([failed.parents.status, failed.stores.status], ['unknown', 'unknown']);
  assert.ok(failed.unknown.length >= 2);
  assert.match(discovery.describeDiscovery(failed).join('\n'), /Unknown: /);

  const two = discoverWith(ctx, [...base.slice(0, 1), [/^user\/repos/, found([storeRepo('TRANSPORT-example-repo'), storeRepo('TRANSPORT-shared')])],
    [/^repos\/example-owner\/TRANSPORT-(example-repo|shared)$/, found({ private: true, owner: { login: 'example-owner' } })], [/contents\/$/, layout]], 'two').result;
  assert.deepEqual([two.stores.status, two.stores.recommended.repository, two.stores.alternatives.length], ['one', 'example-owner/TRANSPORT-example-repo', 1],
    'the repository\'s own store is the one recommendation; another store is only listed');
  assert.match(discovery.describeDiscovery(two).join('\n'), /Other stores, used only when you name one: example-owner\/TRANSPORT-shared\./);

  const sharedOnly = discoverWith(ctx, [...base.slice(0, 1), [/^user\/repos/, found([storeRepo('TRANSPORT-shared')])],
    [/^repos\/example-owner\/TRANSPORT-shared$/, found({ private: true, owner: { login: 'example-owner' } })], [/contents\/$/, layout]], 'shared').result;
  assert.equal(sharedOnly.stores.recommended, null, 'another repository\'s store is never recommended on its own');
  assert.deepEqual(sharedOnly.stores.alternatives.map(entry => entry.repository), ['example-owner/TRANSPORT-shared']);
});

test('B: adoption lists what exists from the working tree and keeps the owner text', (t) => {
  const ctx = scratch(t);
  const repo = fakeRepo(ctx, 'adopt');
  const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), text); };
  const shim = ['CLAU', 'DE.md'].join('');
  write('AGENTS.md', '# Owner rules\n');
  write(shim, '@AGENTS.md\n');
  write('.github/workflows/ci.yml', 'on: push\n');
  write('.github/workflows/nightly.yml', 'on:\n  schedule:\n    - cron: "0 3 * * *"\n');
  write('.github/workflows/uptime-monitor.yml', 'on: push\n');
  write('docs/DEPLOY.md', '# Deploy\n');
  const local = discovery.localInventory(repo);
  assert.deepEqual([local.agents_md, local.governed_block, local.host_shims, local.scheduled, local.monitoring, local.deploy_docs],
    [true, false, [shim], ['nightly.yml'], ['uptime-monitor.yml'], ['docs/DEPLOY.md']]);
  const list = discovery.adoptionList({ local, parents: { recommended: null }, stores: { recommended: null }, requiredChecks: [], rulesets: { ok: true, value: [] }, draft: { store: { repository: 'example-owner/TRANSPORT-adopt' } }, pending: false });
  // The installed Toolkit delivers the governed rules: turning on adds no block and keeps AGENTS.md as it is.
  assert.doesNotMatch(Object.values(list).flat().join('\n'), /governed block/);
  assert.match(list.keep.join('\n'), /AGENTS\.md \(your own rules, unchanged\)/);
  assert.match(list.add.join('\n'), /the CI checks: the plain-text check and, where missing, the Dependabot config and the dependency auto-merge workflow/);
  assert.match(list.add.join('\n'), /a new private evidence store example-owner\/TRANSPORT-adopt, created after your yes/);
  assert.match(list.keep.join('\n'), /scheduled workflows: nightly\.yml/);
  assert.match(list.keep.join('\n'), /deployment notes: docs\/DEPLOY\.md/);
  assert.match(list.keep.join('\n'), /monitoring workflows: uptime-monitor\.yml/);
  assert.match(list.defer.join('\n'), /required checks: none/);
  assert.equal(fs.readFileSync(path.join(repo, 'AGENTS.md'), 'utf8'), '# Owner rules\n', 'discovery writes nothing');
  // A governed block an older turn-on wrote is never reused or refreshed: it is a leftover.
  const leftover = discovery.adoptionList({ local: { ...local, governed_block: true }, parents: { recommended: null }, stores: { recommended: null }, requiredChecks: [], rulesets: { ok: true, value: [] }, draft: { store: { repository: 'example-owner/TRANSPORT-adopt' } }, pending: false });
  assert.doesNotMatch([...leftover.reuse, ...leftover.add, ...leftover.repair].join('\n'), /governed block/);
  assert.match(leftover.keep.join('\n'), /the governed block in AGENTS\.md, no longer needed: the installed Toolkit gives sessions the governed rules/);
});

// ---- matrix C: old local answers -------------------------------------------------------------------

test('old local answers are ignored and never rewritten', t => {
  const ctx = scratch(t), repo = fakeRepo(ctx, 'old-answers');
  for (const bytes of ['{damaged', JSON.stringify({ historical: 'no' }), JSON.stringify({ historical: 'yes' })]) {
    fs.mkdirSync(path.dirname(ctx.registryPath), { recursive: true }); fs.writeFileSync(ctx.registryPath, bytes);
    cache(ctx, repo, { status: 'absent', at: new Date() });
    assert.equal(governance.governanceState(repo, ctx.opts).state, 'UNDECIDED');
    cache(ctx, repo, { at: new Date() });
    assert.equal(governance.governanceState(repo, ctx.opts).state, 'ENABLED');
    assert.equal(fs.readFileSync(ctx.registryPath, 'utf8'), bytes);
  }
});

test('D: consumers read ENABLED, DISABLED, ERROR and stale the same way', (t) => {
  const ctx = scratch(t);
  const make = (name, setup) => { const repo = fakeRepo(ctx, name, { remote: `https://github.com/example-owner/${name}.git` }); setup(repo); return repo; };
  // These consumers read the real clock, so the cache ages are measured from it.
  const at = new Date();
  const repos = {
    enabled: make('d-enabled', repo => cache(ctx, repo, { binding: v2({ repository: 'example-owner/d-enabled' }), at })),
    disabled: make('d-disabled', repo => cache(ctx, repo, { binding: { schema: 'toolkit.programme-binding.v2', repository: 'example-owner/d-disabled', governance: 'disabled' }, at })),
    error: make('d-error', repo => cache(ctx, repo, { text: '{bad', at })),
    stale: make('d-stale', repo => cache(ctx, repo, { binding: v2({ repository: 'example-owner/d-stale' }), ageMs: 30 * 24 * HOUR, at })),
  };
  const gate = new GovernanceGate({ registryOptions: ctx.opts });
  const expect = {
    enabled: { open: false, governed: true, records: true },
    disabled: { open: false, governed: false, records: false },
    error: { open: false, governed: false, records: false },
    stale: { open: false, governed: true, records: false },
  };
  for (const [kind, repo] of Object.entries(repos)) {
    const state = governance.governanceState(repo, ctx.opts);
    assert.equal(gate.evaluate(repo).open, expect[kind].open, `${kind}: the gate has no question open`);
    assert.equal(governedRepo(repo, {}, { registryOptions: ctx.opts }).governed, expect[kind].governed, `${kind}: governed-repo`);
    assert.equal(checkpoint.githubGovernanceOn(repo, { governanceState: () => state }), expect[kind].records, `${kind}: programme records`);
    const report = conformance.checkConformance(repo, { ...ctx.opts, offline: true });
    assert.equal(report.exit_code === 2, kind === 'error', `${kind}: conformance`);
  }
  assert.ok(conformance.checkConformance(repos.stale, { ...ctx.opts, offline: true }).findings.some(entry => entry.id === 'MERGED_BINDING_STALE'));
  // The session line agents read says the same.
  const { sessionLine } = require(path.join(scripts, 'toolkit-governance-gate.cjs'));
  assert.match(sessionLine(repos.error, { registryOptions: ctx.opts }), /^Toolkit governance: ERROR [^\n]*Never treat this as ENABLED or as DISABLED/);
  assert.match(sessionLine(repos.stale, { registryOptions: ctx.opts }), /^Toolkit governance: ENABLED [^\n]*last read over 24 hours ago, so programme records, gate admission and finality hold/);
  assert.match(sessionLine(repos.disabled, { registryOptions: ctx.opts }), /^Toolkit governance: DISABLED/);
  assert.doesNotMatch(sessionLine(repos.enabled, { registryOptions: ctx.opts }), /24 hours/);
});

// ---- review findings --------------------------------------------------------------------------------

test('F4: an ENABLED repository needs no governed block, and a block still there is a leftover note', (t) => {
  const ctx = scratch(t);
  const repo = fakeRepo(ctx, 'no-block');
  cache(ctx, repo);
  const state = governance.governanceState(repo, ctx.opts);
  assert.deepEqual([state.state, state.rule, state.materials_complete], ['ENABLED', 'M1', true]);
  const ids = () => conformance.checkConformance(repo, { ...ctx.opts, offline: true }).findings;
  assert.deepEqual(ids().filter(entry => /GOVERNED_BLOCK|MARKERS/.test(entry.id)), []);
  const rendered = managedBlock.renderBlock({ source: 'repo/contracts/agent-rules/toolkit-governed-rules.md', name: 'TOOLKIT-GOVERNED-RULES', version: '3.8.0', body: '# Rules\n\nOld copy.' });
  fs.writeFileSync(path.join(repo, 'AGENTS.md'), `# Repo\n\n${rendered}\n`);
  const leftover = ids().filter(entry => /GOVERNED_BLOCK|MARKERS/.test(entry.id));
  assert.deepEqual(leftover.map(entry => [entry.id, entry.severity]), [['GOVERNED_BLOCK_LEFTOVER', 'info']]);
  assert.match(leftover[0].message, /remove it by pull request once every app working here runs Toolkit \d+\.\d+\.\d+ or later/);
});

test('F5: a version 2 binding with an unknown key or a non-string writer prefix is ERROR, never ON', (t) => {
  const ctx = scratch(t);
  for (const [name, binding] of [
    ['children', v2({ children: [8] })],
    ['extra', v2({ foo: 1 })],
    ['null-writer', v2({ parents: [{ issue: 7, record_prefix: 'INT-ER7-', writer_prefix: null }] })],
    ['number-writer', v2({ parents: [{ issue: 7, record_prefix: 'INT-ER7-', writer_prefix: 12 }] })],
  ]) {
    const repo = fakeRepo(ctx, `f5-${name}`);
    cache(ctx, repo, { binding });
    const state = stateAt(ctx, repo);
    assert.deepEqual([state.state, state.rule, state.programme_records_bind], ['ERROR', 'M0', false], name);
  }
});

test('F3: discovery reads nothing from GitHub in a test run or for a test registry', (t) => {
  const ctx = scratch(t);
  const repo = fakeRepo(ctx, 'quiet-discovery', { remote: REMOTE });
  cache(ctx, repo, { status: 'absent', at: new Date() });
  // A test registry: every GitHub read is answered offline, so each search reports itself unknown.
  // The real gh cannot be found during the call, so a regression shows as gh-unavailable, not a
  // network read.
  const savedPath = process.env.PATH;
  let found;
  try {
    process.env.PATH = ctx.root;
    found = new discovery.GovernanceDiscovery({ registryOptions: ctx.opts, environment: {} }).discover(repo);
  } finally { process.env.PATH = savedPath; }
  assert.equal(found.status, 'propose');
  assert.deepEqual([found.parents.status, found.stores.status], ['unknown', 'unknown']);
  assert.ok(found.unknown.includes('parent issues (offline)') && found.unknown.includes('the owner\'s repositories (offline)'), found.unknown.join('; '));
  // TOOLKIT_GOVERNANCE_OFFLINE=1 (set for every test child by run-tests.cjs) picks the same offline reader.
  const source = fs.readFileSync(path.join(scripts, 'toolkit-governance-discovery.cjs'), 'utf8');
  assert.match(source, /environment\.TOOLKIT_GOVERNANCE_OFFLINE === '1' \? offlineGh : defaultGh/);
  assert.deepEqual(discovery.offlineGh(), { ok: false, reason: 'offline' });
});

test('F7: programme commands refuse a stale or unusable merged binding and use only the merged one', (t) => {
  const { governedHome, makeGoverned, recordMerged } = require('./toolkit-governed-fixture-support.cjs');
  const programme = require(path.join(repoRoot, 'skills', 'github-program-reconciler', 'scripts', 'programme.cjs'));
  governedHome();
  const repo = makeGoverned(path.join(scratch(t).root, 'programme-repo'), 'programme-repo');
  // A transport that stops the command right after governance admitted it, naming the binding it got.
  const stop = { request: () => { throw Object.assign(new Error('admitted'), { code: 'ADMITTED' }); }, graphql: () => { throw Object.assign(new Error('admitted'), { code: 'ADMITTED' }); } };
  const open = () => programme.openContext({ 'repo-root': repo }, { transport: stop, toolkitVersion: '0.0.0' });
  assert.throws(open, error => error.code !== 'GITHUB_GOVERNANCE_OFF', 'fresh merged binding: admitted');
  // The working tree's binding never names the store: with it pointing elsewhere, the command still
  // verifies the merged binding's store. The transport answers the origin lookup and stops at the
  // store's, recording which repository it asked for.
  const file = path.join(repo, '.github', 'toolkit-programme.json');
  const merged = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, merged.replace('toolkit-test-fixture/store', 'toolkit-test-fixture/elsewhere'));
  const asked = [];
  const recording = {
    request: (method, url) => {
      asked.push(url);
      if (url === 'repos/toolkit-test-fixture/programme-repo') return { status: 200, json: { full_name: 'toolkit-test-fixture/programme-repo' } };
      throw Object.assign(new Error('store'), { code: 'STORE_ASKED' });
    },
    graphql: () => { throw new Error('not used'); },
  };
  assert.throws(() => programme.openContext({ 'repo-root': repo }, { transport: recording, toolkitVersion: '0.0.0' }), { code: 'STORE_ASKED' });
  assert.deepEqual(asked, ['repos/toolkit-test-fixture/programme-repo', 'repos/toolkit-test-fixture/store'], 'the merged binding names the store, never the working tree');
  fs.writeFileSync(file, merged);
  recordMerged(repo, { now: new Date(Date.now() - 25 * HOUR) });
  assert.throws(open, { code: 'GITHUB_GOVERNANCE_OFF' }, 'read over 24 hours ago');
  recordMerged(repo, { text: '{broken' });
  assert.throws(open, { code: 'GITHUB_GOVERNANCE_OFF' }, 'unusable merged binding');
});

test('F7: the attribution guard and the bridge keep their protection on ERROR, and drop it only when DISABLED', (t) => {
  const ctx = scratch(t);
  const { forceRefusal, FORCE_MESSAGE } = require(path.join(scripts, 'toolkit-attribution-guard.cjs'));
  const bridge = require(path.join(scripts, 'toolkit-local-bridge.cjs'));
  const error = fakeRepo(ctx, 'guard-error');
  cache(ctx, error, { text: '{bad' });
  const stale = fakeRepo(ctx, 'guard-stale');
  cache(ctx, stale, { ageMs: 30 * 24 * HOUR });
  const off = fakeRepo(ctx, 'guard-off');
  cache(ctx, off, { binding: { schema: 'toolkit.programme-binding.v2', repository: SLUG, governance: 'disabled' } });
  for (const [repo, protectedHere] of [[error, true], [stale, true], [off, false]]) {
    assert.equal(forceRefusal('git push --force origin main', repo, { registryOptions: ctx.opts }), protectedHere ? FORCE_MESSAGE : '', path.basename(repo));
    assert.equal(bridge.governanceEnabledAt(repo, ctx.opts), protectedHere, path.basename(repo));
  }
});

for (const expired of [false, true]) test(`F8: a killed fetch cleans only its own lock${expired ? ' after the prompt deadline' : ''}`, (t) => {
  const ctx = scratch(t);
  const root = path.join(ctx.root, 'locked');
  const lockDir = path.join(root, '.git', 'refs', 'remotes', 'origin');
  fs.mkdirSync(lockDir, { recursive: true });
  const lock = path.join(lockDir, 'main.lock');
  let clock = Date.now();
  const original = Date.now;
  Date.now = () => clock;
  t.after(() => { Date.now = original; });
  const deadline = expired ? clock + 50 : null;
  let cleanups = 0;
  const base = {
    'ls-remote': ok(`ref: refs/heads/main\tHEAD\n${SHA}\tHEAD\n`),
    'rev-parse': args => { assert.equal(args[1], '--git-common-dir'); cleanups++; return ok('.git\n'); },
  };
  // The lock's time is set from Node's clock, as a real fetch's lock matches it, so this also holds
  // when the clock-ahead run moves Node's clock but not file times.
  const killed = () => { fs.writeFileSync(lock, ''); const now = new Date(); fs.utimesSync(lock, now, now); clock += 51; return { status: null, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) }; };
  // Stopped at the prompt deadline it ran out of time; with time left it simply failed.
  assert.equal(bindingCache.readDefaultBranchBinding(root, { ...GUARDED, deadline, runGit: fakeGit({ ...base, fetch: killed }) }).error, expired ? 'read-timed-out' : 'fetch-failed');
  assert.equal(fs.existsSync(lock), false, 'the lock this fetch left is removed');
  fs.writeFileSync(lock, '');
  const old = new Date(Date.now() - HOUR);
  fs.utimesSync(lock, old, old);
  const timedOut = () => ({ status: null, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) });
  bindingCache.readDefaultBranchBinding(root, { ...GUARDED, deadline: expired ? clock + 50 : null, runGit: fakeGit({ ...base, fetch: () => { clock += 51; return timedOut(); } }) });
  assert.equal(fs.existsSync(lock), true, 'an older lock belongs to someone else');
  assert.equal(cleanups, 2, 'both killed fetches run cleanup even after the prompt deadline');
});

test('F8: the session-start hook refreshes once; the bridge only reads the cache', () => {
  // Session marks go to a scratch home, never the real one.
  require('./toolkit-governed-fixture-support.cjs').governedHome();
  const gate = require(path.join(scripts, 'toolkit-governance-gate.cjs'));
  const calls = [];
  gate.startSession({ cwd: repoRoot, source: 'startup', session_id: 'f8-session' }, { registryOptions: {}, refreshBinding: (cwd) => { calls.push(cwd); return {}; } });
  assert.deepEqual(calls, [repoRoot]);
  gate.startSession({ cwd: repoRoot, source: 'compact', session_id: 'f8-session' }, { registryOptions: {}, refreshBinding: (cwd) => { calls.push(cwd); return {}; } });
  assert.equal(calls.length, 1, 'compaction keeps the run and refreshes nothing');
  assert.doesNotMatch(fs.readFileSync(path.join(scripts, 'toolkit-local-bridge.cjs'), 'utf8'), /refreshMergedBinding/);
});

test('F9: security writes nothing on a merged binding read over 24 hours ago', async (t) => {
  const ctx = scratch(t);
  const repo = fakeRepo(ctx, 'stale-security');
  cache(ctx, repo, { ageMs: 25 * HOUR });
  const { ToolkitGovernanceCli } = require(path.join(scripts, 'toolkit-governance.cjs'));
  const out = [];
  let wrote = false;
  const cli = new ToolkitGovernanceCli({ cwd: repo, registryOptions: ctx.opts, interactive: false, stdout: { write: text => out.push(text) }, stderr: { write: () => {} },
    securityReader: () => { throw new Error('not read'); }, securityWriter: () => { wrote = true; return []; }, securityFileWriter: () => { wrote = true; } });
  assert.equal(await cli.main(['security']), 1);
  assert.match(out.join(''), /last read over 24 hours ago/);
  assert.equal(wrote, false);
});

test('status says in plain words why the merged binding was not read, and says nothing when it was', async (t) => {
  const ctx = scratch(t);
  const repo = fakeRepo(ctx, 'status-reason');
  cache(ctx, repo);
  const { ToolkitGovernanceCli } = require(path.join(scripts, 'toolkit-governance.cjs'));
  const run = async (refresh) => {
    const out = [];
    const cli = new ToolkitGovernanceCli({ cwd: repo, registryOptions: ctx.opts, interactive: false, stdout: { write: text => out.push(text) }, stderr: { write: () => {} }, refresh: () => refresh });
    assert.equal(await cli.main(['status']), 0);
    return out.join('');
  };
  assert.match(await run({ refreshed: false, error: 'remote-redirected' }), /Refresh held: git would fetch origin from somewhere else[^\n]*The last read on this computer is kept\./);
  assert.match(await run({ refreshed: false, error: 'remote-unreachable' }), /Refresh held: GitHub could not be reached/);
  // T8: a refused shell setting names its key, never a value; a key that is not plain words is not shown.
  const rule = 'Credential helper, username, useHttpPath and interactive settings, HTTP sign-in and timing settings, safe.directory and HTTP settings for other websites (but not their proxy, sslVerify or curloptResolve) are accepted; URL rewrites, other credential settings, and proxy, TLS and redirect settings for this repository\'s address, are not.';
  const named = await run({ refreshed: false, error: 'shell-setting-refused', refused_key: 'http.<url>.proxy', refused_more: 2 });
  assert.ok(named.includes(`Refresh held: a Git setting this shell sets for every git command is not one Toolkit accepts for reading the merged settings: \`http.<url>.proxy\` (and 2 more). ${rule} The last read on this computer is kept.`), named);
  assert.ok((await run({ refreshed: false, error: 'shell-setting-refused', refused_key: 'safe.directory', refused_more: 0 })).includes(`merged settings: \`safe.directory\`. ${rule}`));
  const unshown = await run({ refreshed: false, error: 'shell-setting-refused', refused_key: 'http.https://user:secret@example.test/.proxy', refused_more: 1 });
  assert.ok(unshown.includes(`reading the merged settings. ${rule}`), unshown);
  assert.doesNotMatch(unshown, /secret|and 1 more/);
  // The other held reasons keep their text.
  assert.ok(bindingCache.refreshReason('remote-redirected').startsWith('git would fetch origin from somewhere else (a URL rewrite, or a transport, proxy or TLS override in this repository\'s git config, git -c, GIT_CONFIG_COUNT or GIT_CONFIG_PARAMETERS'));
  assert.doesNotMatch(await run({ refreshed: true, error: null }), /Refresh held/);
  assert.doesNotMatch(await run({ refreshed: false, error: 'not-applicable' }), /Refresh held/);
});
