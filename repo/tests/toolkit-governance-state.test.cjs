'use strict';

// GovernanceState: the rule table, git-free identity parity, GitHub observations, materials,
// unavailable reads and the no-subprocess,
// no-write guarantees. Closure rows S-01 to S-10 and the unit parts of H-09, H-15 and H-16.

const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
const scripts = path.join(repoRoot, 'repo', 'scripts');
const governance = require(path.join(scripts, 'toolkit-governance-state.cjs'));
const registry = require(path.join(scripts, 'toolkit-repository-identity.cjs'));
const { recordAbsent, recordMerged } = require('./toolkit-governed-fixture-support.cjs');
const managedBlock = require(path.join(scripts, 'toolkit-managed-block.cjs'));
const cache = require(path.join(scripts, 'toolkit-governance-binding.cjs'));
const hostile = require('./support/hostile-inputs.cjs');
const { fileReads } = require('./support/governance-observations.cjs');

const REMOTE = 'https://github.com/example-owner/example-repo.git';
const BLOCK_SOURCE = 'repo/contracts/agent-rules/toolkit-governed-rules.md';

function git(cwd, args) {
  return childProcess.execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
}

function scratch(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-governance-state-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, registryPath: path.join(root, 'state', 'repository-governance.v1.json') };
}

// A repository made without git: .git/config written by hand, as git would write it.
function fakeRepo(root, name, { remote = REMOTE, block = false, binding = false, configText = null } = {}) {
  const repo = path.join(root, name);
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  const config = configText !== null ? configText
    : `[core]\n\trepositoryformatversion = 0\n${remote === null ? '' : `[remote "origin"]\n\turl = ${remote}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`}`;
  fs.writeFileSync(path.join(repo, '.git', 'config'), config);
  if (block) writeBlock(repo);
  if (binding) writeBinding(repo, typeof binding === 'object' ? binding : {});
  if (remote && governance.readIdentity(repo).valid) recordAbsent(repo, { registryPath: path.join(root, 'state', 'repository-governance.v1.json') });
  return repo;
}

function writeBlock(repo, name = 'TOOLKIT-GOVERNED-RULES') {
  const rendered = managedBlock.renderBlock({ source: BLOCK_SOURCE, name, version: '3.8.0', body: '# Rules\n\nFixture body.' });
  fs.writeFileSync(path.join(repo, 'AGENTS.md'), `# Repo\n\n${rendered}\n`);
}

function validBinding(overrides = {}) {
  return {
    schema: 'toolkit.programme-binding.v1',
    repository: 'example-owner/example-repo',
    parent_issue: 1,
    record_prefix: 'INT-EX',
    writer_prefix: 'EX',
    store: { kind: 'github', repository: 'example-owner/example-store', branch: 'main', path: 'state/' },
    required_checks: ['validate'],
    ...overrides,
  };
}

function writeBinding(repo, overrides = {}) {
  fs.mkdirSync(path.join(repo, '.github'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.github', 'toolkit-programme.json'), JSON.stringify(validBinding(overrides), null, 2));
}

function opts(ctx) { return { registryPath: ctx.registryPath, testOnly: true }; }

function state(ctx, cwd) { return governance.governanceState(cwd, opts(ctx)); }

test('an off observation reports failed refresh and staleness without enabling effects', t => {
  const ctx = scratch(t), cwd = fakeRepo(ctx.root, 'off'), identity = governance.readIdentity(cwd);
  for (const unavailable of [true, false]) {
    const current = governance.GovernanceState.derive({ identity, materials: governance.readMaterials(cwd, identity),
      merged: { status: 'disabled', fresh: false, unavailable } });
    assert.equal(current.state, 'DISABLED');
    assert.equal(current.programme_records_bind, false);
    assert.equal(current.governed_effects_hold, false);
    assert.ok(current.notes.includes(unavailable ? 'could-not-check-governance' : 'merged-binding-stale'));
    const line = require('../scripts/toolkit-governance-gate.cjs').sessionLine(cwd, { registryOptions: opts(ctx), stateReader: () => current });
    assert.match(line, /disabled/);
    assert.match(line, /without governance effects or standing task auto-merge/);
    assert.match(line, unavailable ? /couldn't check governance/ : /24 hours/);
  }
});

// A real git repository, for the decision writer and the identity parity checks.
function gitRepo(root, name, remote = REMOTE) {
  const repo = path.join(root, name);
  fs.mkdirSync(repo, { recursive: true });
  git(root, ['init', '--quiet', repo]);
  if (remote !== null) git(repo, ['remote', 'add', 'origin', remote]);
  if (remote && governance.readIdentity(repo).valid) recordAbsent(repo, { registryPath: path.join(root, 'state', 'repository-governance.v1.json') });
  return repo;
}

function decide(ctx, repo, command) { return require('./support/governance-observations.cjs').seedMerged(repo, command, { registryOptions: opts(ctx) }); }

test('derive: the rule table, first match wins', () => {
  const identity = { root: '/r', repository_id: 'a'.repeat(64), valid: true, remote: { host: 'github.com', path: '/example-owner/example-repo.git' } };
  const materials = (block, binding) => ({ governed_block: { present: block }, binding: { present: binding, valid: binding, problems: [] } });
  const fresh = status => ({ status, fresh: true, version: 2 });
  const cases = [
    // [decision, merged, state, rule, governed rules bind]
    ['unresolved', fresh('enabled'), 'ENABLED', 'M1', true],
    ['disabled', fresh('enabled'), 'ENABLED', 'M1', true],
    ['enabled', fresh('disabled'), 'DISABLED', 'M2', false],
    ['unresolved', fresh('invalid'), 'ERROR', 'M0', false],
    ['disabled', fresh('none'), 'UNDECIDED', 'R7', false],
    ['enabled', fresh('none'), 'UNDECIDED', 'R7', false],
    ['unresolved', fresh('none'), 'UNDECIDED', 'R7', false],
    ['unresolved', fresh('foreign'), 'UNDECIDED', 'R7', false],
    ['unresolved', { status: 'unknown', fresh: false }, 'UNAVAILABLE', 'U1', false],
  ];
  for (const [decision, merged, expectedState, rule, binds] of cases) {
    // Working-tree materials never decide.
    for (const [block, binding] of [[false, false], [true, true]]) {
      const result = governance.GovernanceState.derive({ identity, materials: materials(block, binding), decision: { state: decision, decision_kind: null }, merged });
      assert.equal(result.state, expectedState, `${decision}/${merged.status}`);
      assert.equal(result.rule, rule, `${decision}/${merged.status}`);
      assert.equal(result.governed_rules_bind, binds);
      assert.equal(result.programme_records_bind, binds);
      assert.equal(result.governed_effects_hold, ['ERROR', 'UNDECIDED', 'UNAVAILABLE'].includes(expectedState));
      assert.equal(result.materials_complete, expectedState === 'ENABLED' ? binds : null);
      assert.ok(Object.isFrozen(result));
    }
  }

  // Unsupported identities always disable, regardless of stored decisions or materials.
  const identities = [
    { root: '/r', repository_id: 'c'.repeat(64), valid: true, remote: { host: 'gitlab.com' } },
    { root: '/r', repository_id: 'path:' + 'd'.repeat(64), valid: false, reason: 'origin-missing' },
    { root: '/r', repository_id: 'path:' + 'e'.repeat(64), valid: false, reason: 'origin-ambiguous' },
  ];
  for (const identity of identities) for (const decision of ['enabled', 'disabled', 'unresolved']) {
    const result = governance.GovernanceState.derive({ identity, materials: materials(true, true), decision: { state: decision }, merged: fresh('enabled') });
    assert.deepEqual([result.state, result.rule, result.governed_rules_bind, result.governed_effects_hold], ['DISABLED', 'R8', false, false]);
  }
});

test('S-01, S-02: no git root is DISABLED automatically; a git repository not on github.com is DISABLED automatically', (t) => {
  const ctx = scratch(t);
  const plain = path.join(ctx.root, 'plain');
  fs.mkdirSync(plain);
  const outside = state(ctx, plain);
  // The scratch folder may sit inside some git checkout on a developer machine; only check the
  // no-root case when that is not so.
  if (governance.findGitRoot(plain) === null) {
    assert.deepEqual([outside.state, outside.rule, outside.reason, outside.governed_effects_hold], ['DISABLED', 'R1', 'no-git', false]);
    assert.equal(outside.folder, plain);
    assert.equal(outside.repository_id, null);
    assert.equal(outside.root, null);
  }
  for (const [name, remote, reason, host] of [
    ['none', null, 'origin-missing', null],
    ['local-path', '/srv/git/repo.git', 'origin-unsupported', null],
    ['http', 'http://example.invalid/a/b.git', 'origin-unsupported', null],
    ['file', 'file:///srv/git/repo.git', 'origin-unsupported', null],
    ['gitlab', 'https://gitlab.com/example-owner/example-repo.git', 'other-host', 'gitlab.com'],
    ['gitea', 'git@git.example.invalid:a/b.git', 'other-host', 'git.example.invalid'],
    // A GitHub Enterprise server is not github.com: the reconciler could not serve it.
    ['enterprise', 'https://github.example-corp.invalid/a/b.git', 'other-host', 'github.example-corp.invalid'],
    ['enterprise-ssh', 'git@github.example-corp.invalid:a/b.git', 'other-host', 'github.example-corp.invalid'],
  ]) {
    const repo = fakeRepo(ctx.root, name, { remote, block: true, binding: true });
    const result = state(ctx, repo);
    assert.deepEqual([result.state, result.rule, result.reason, result.governed_effects_hold, result.host], ['DISABLED', 'R8', reason, false, host], name);
    assert.equal(result.governed_rules_bind, false, `${name}: a governed block never binds off github.com`);
    assert.ok(result.repository_id, name);
  }
  // Without an origin the repository is known by its path on this computer; with one, by the remote.
  assert.equal(state(ctx, path.join(ctx.root, 'none')).repository_id, governance.localRepositoryId(path.join(ctx.root, 'none')));
  const twoOrigins = fakeRepo(ctx.root, 'ambiguous', { configText: `[remote "origin"]\n\turl = ${REMOTE}\n\turl = git@github.com:x/y.git\n` });
  assert.deepEqual([state(ctx, twoOrigins).rule, state(ctx, twoOrigins).reason], ['R8', 'origin-ambiguous']);
  // GitHub, by name or SSH alias, still gets the question.
  for (const remote of ['git@github.com:a/b.git', 'git@github-work:a/b.git', 'ssh://git@ssh.github.com:443/a/b.git']) {
    assert.equal(state(ctx, fakeRepo(ctx.root, `gh-${remote.length}-${remote.charCodeAt(4)}`, { remote })).rule, 'R7', remote);
  }
  assert.equal(fs.existsSync(ctx.registryPath), false, 'nothing is written');
  // Retired acknowledgements are inert, even when damaged; no cleanup deletes user records.
  const retired = path.join(path.dirname(ctx.registryPath), 'governance-not-github.v1.json');
  fs.mkdirSync(path.dirname(retired), { recursive: true });
  for (const bytes of ['{"schema":"toolkit.governance-not-github.v1","repositories":{}}', '{ damaged']) {
    fs.writeFileSync(retired, bytes);
    assert.equal(state(ctx, path.join(ctx.root, 'gitlab')).rule, 'R8');
    assert.equal(state(ctx, path.join(ctx.root, 'none')).rule, 'R8');
    assert.equal(fs.readFileSync(retired, 'utf8'), bytes);
  }
  const forbidden = () => { throw new Error('GitHub state must not be read'); };
  for (const name of ['gitlab', 'none', 'ambiguous']) {
    const reader = new governance.GovernanceState({ decisionReader: forbidden, materialsReader: forbidden, mergedReader: forbidden, storeReader: forbidden });
    assert.equal(reader.evaluate(path.join(ctx.root, name)).state, 'DISABLED');
  }
});

test('S-03, S-06, S-07: materials without a decision', (t) => {
  const ctx = scratch(t);
  const optIn = state(ctx, fakeRepo(ctx.root, 'opt-in', { block: true, binding: true }));
  // A working-tree binding is not merged, so it never decides: it is shown as pending.
  assert.deepEqual([optIn.state, optIn.rule, optIn.reason, optIn.governed_rules_bind, optIn.governed_effects_hold], ['UNDECIDED', 'R7', 'no-decision', false, true]);
  assert.ok(optIn.notes.includes('pending-binding-merge'));
  const blockOnly = state(ctx, fakeRepo(ctx.root, 'block-only', { block: true }));
  assert.deepEqual([blockOnly.state, blockOnly.rule, blockOnly.governed_effects_hold], ['UNDECIDED', 'R7', true]);
  const plain = state(ctx, fakeRepo(ctx.root, 'plain'));
  assert.deepEqual([plain.state, plain.rule, plain.governed_effects_hold], ['UNDECIDED', 'R7', true]);
  const bindingOnly = state(ctx, fakeRepo(ctx.root, 'binding-only', { binding: true }));
  assert.deepEqual([bindingOnly.state, bindingOnly.rule], ['UNDECIDED', 'R7']);
  const legacy = fakeRepo(ctx.root, 'legacy', { binding: true });
  writeBlock(legacy, 'GLOBAL-AGENTS.MD-TEMPLATE');
  const legacyState = state(ctx, legacy);
  assert.deepEqual([legacyState.state, legacyState.rule, legacyState.materials.governed_block_legacy], ['UNDECIDED', 'R7', true]);
  assert.equal(fs.existsSync(ctx.registryPath), false, 'nothing is written without the user\'s answer');
});

test('historical laptop answers are inert, even with confirmed GitHub absence', t => {
  const ctx = scratch(t), repo = gitRepo(ctx.root, 'history');
  for (const name of ['yes', 'no']) {
    fs.copyFileSync(path.join(__dirname, 'fixtures', 'governance-legacy-' + name + '.json'), ctx.registryPath);
    const before = fs.readFileSync(ctx.registryPath);
    assert.deepEqual([state(ctx, repo).state, state(ctx, repo).governed_effects_hold], ['UNDECIDED', true]);
    assert.deepEqual(fs.readFileSync(ctx.registryPath), before);
  }
});

test('S-08, S-09: state follows the origin identity, not the path; clones and worktrees share it', (t) => {
  const ctx = scratch(t);
  const first = gitRepo(ctx.root, 'first');
  const second = gitRepo(ctx.root, 'second');
  git(first, ['-c', 'user.email=f@example.invalid', '-c', 'user.name=F', 'commit', '--allow-empty', '--quiet', '-m', 'init']);
  const worktree = path.join(ctx.root, 'first-worktree');
  git(first, ['worktree', 'add', '--quiet', '--detach', worktree]);
  const nested = path.join(worktree, 'deep', 'folder');
  fs.mkdirSync(nested, { recursive: true });
  for (const cwd of [first, second, worktree, nested]) assert.equal(state(ctx, cwd).state, 'UNDECIDED');
  decide(ctx, second, 'decline');
  for (const cwd of [first, second, worktree, nested]) assert.equal(state(ctx, cwd).state, 'DISABLED', cwd);
  const ids = new Set([first, second, worktree, nested].map(cwd => state(ctx, cwd).repository_id));
  assert.equal(ids.size, 1);
  // The same path pointed at another repository gets that repository's state.
  git(first, ['remote', 'set-url', 'origin', 'https://github.com/example-owner/other-repo.git']);
  const moved = state(ctx, first);
  assert.equal(moved.state, 'UNAVAILABLE');
  assert.notEqual(moved.repository_id, [...ids][0]);
  assert.equal(state(ctx, worktree).repository_id, moved.repository_id, 'a worktree reads the shared config');
});

test('identity: the git-free reader agrees with the registry\'s git-based identity', (t) => {
  const ctx = scratch(t);
  const remotes = [
    'https://github.com/example-owner/example-repo.git',
    'https://github.com/example-owner/example-repo',
    'git@github.com:example-owner/example-repo.git',
    'ssh://git@github.com:2222/example-owner/example-repo.git',
    'https://GitHub.com/Example-Owner/Example-Repo.git',
  ];
  remotes.forEach((remote, index) => {
    const repo = gitRepo(ctx.root, `parity-${index}`, remote);
    const expected = registry.repositoryIdForCanonicalRemote(git(repo, ['config', '--local', '--get', 'remote.origin.url']));
    assert.equal(governance.readIdentity(repo).repository_id, expected, remote);
  });
  // Quoting, comments, case, continuation lines and other sections as git writes or accepts them.
  const configs = [
    `[remote "origin"]\n\turl = "${REMOTE}" ; comment\n`,
    `[REMOTE "origin"]\n\tURL=${REMOTE}   # trailing comment\n`,
    `[remote.origin]\n\turl = ${REMOTE}\n`,
    `[remote "upstream"]\n\turl = https://github.com/a/b.git\n[remote "origin"]\n\turl = ${REMOTE.slice(0, 20)}\\\n${REMOTE.slice(20)}\n`,
    `[remote "origin"] url = ${REMOTE}\n`,
  ];
  const expected = registry.repositoryIdForCanonicalRemote(REMOTE);
  configs.forEach((configText, index) => {
    const repo = fakeRepo(ctx.root, `config-${index}`, { configText });
    assert.equal(governance.readIdentity(repo).repository_id, expected, configText);
  });
  assert.deepEqual(governance.configValues(ctx.root, 'config', Buffer.from(`[remote "Origin"]\n\turl = ${REMOTE}\n`), 'remote', 'origin', 'url', () => assert.fail('a clean config starts no git')), [], 'subsections keep their case');
});

test('binding: schema shape and agreement with the origin identity', (t) => {
  const ctx = scratch(t);
  const identity = governance.readIdentity(fakeRepo(ctx.root, 'identity'));
  assert.deepEqual(governance.bindingProblems(validBinding(), identity), []);
  assert.deepEqual(governance.bindingProblems(validBinding({ repository: 'Example-Owner/Example-Repo' }), identity), []);
  const problem = (overrides) => governance.bindingProblems(validBinding(overrides), identity).join('\n');
  assert.match(problem({ repository: 'someone/else' }), /does not match the origin remote/);
  assert.match(problem({ schema: 'x' }), /schema must be/);
  assert.match(problem({ parent_issue: 0 }), /parent_issue/);
  assert.match(problem({ store: { kind: 'drive', repository: 'a/b', branch: 'main', path: 's/' } }), /store\.kind/);
  assert.match(problem({ store: { kind: 'github', repository: 'example-owner/example-repo', branch: 'main', path: 's/' } }), /separate repository/);
  assert.match(problem({ required_checks: [''] }), /required_checks/);
  assert.deepEqual(governance.bindingProblems(null, identity).length > 0, true);
  const invalid = fakeRepo(ctx.root, 'invalid-binding', { block: true });
  fs.mkdirSync(path.join(invalid, '.github'));
  fs.writeFileSync(path.join(invalid, '.github', 'toolkit-programme.json'), '{not json');
  const result = state(ctx, invalid);
  assert.deepEqual([result.state, result.rule, result.materials.binding_present, result.materials.binding_problems], ['UNDECIDED', 'R7', true, ['not valid JSON']]);
  // This repository's own binding is valid for its own origin.
  const own = path.join(repoRoot, '.github', 'toolkit-programme.json');
  const ownIdentity = { remote: { path: '/weijunswj/ai-agent-toolkit.git' } };
  assert.deepEqual(governance.bindingProblems(JSON.parse(fs.readFileSync(own, 'utf8')), ownIdentity), []);
});

test('unreadable identity continues ordinary work; damaged historical records cannot block main', t => {
  const ctx = scratch(t), repo = fakeRepo(ctx.root, 'corrupt', { block: true, binding: true });
  fs.writeFileSync(ctx.registryPath, '{damaged');
  recordMerged(repo, { registryPath: ctx.registryPath });
  assert.equal(state(ctx, repo).state, 'ENABLED');
  const dangling = path.join(ctx.root, 'dangling'); fs.mkdirSync(dangling);
  fs.writeFileSync(path.join(dangling, '.git'), 'not a gitdir pointer');
  const result = state(ctx, dangling);
  assert.deepEqual([result.state, result.reason], ['UNAVAILABLE', 'identity-unreadable']);
  assert.throws(() => governance.userStateDirectory({ registryPath: ctx.registryPath }), /STATE_PATH_OVERRIDE_FORBIDDEN/);
  assert.equal(fs.readFileSync(ctx.registryPath, 'utf8'), '{damaged');
});

test('H-15, H-16 (unit): no subprocess, no writes, no raw remote in the result', (t) => {
  const ctx = scratch(t);
  const repo = fakeRepo(ctx.root, 'quiet', { block: true, binding: true });
  const names = ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'];
  const saved = Object.fromEntries(names.map(name => [name, childProcess[name]]));
  const writes = ['writeFileSync', 'writeSync', 'mkdirSync', 'renameSync', 'rmSync', 'unlinkSync', 'openSync'];
  const savedFs = Object.fromEntries(writes.map(name => [name, fs[name]]));
  for (const name of names) childProcess[name] = () => { throw new Error(`subprocess ${name} used`); };
  for (const name of writes) {
    fs[name] = (...args) => {
      if (name === 'openSync' && (args[1] === undefined || args[1] === 'r')) return savedFs.openSync(...args);
      throw new Error(`fs.${name} used`);
    };
  }
  let result;
  let reads;
  try {
    reads = fileReads(() => { for (let run = 0; run < 20; run += 1) result = state(ctx, repo); });
  } finally {
    Object.assign(childProcess, saved);
    Object.assign(fs, savedFs);
  }
  assert.deepEqual([result.state, result.rule], ['UNDECIDED', 'R7']);
  assert.equal(result.repository, 'example-owner/example-repo', 'the local advisory reuses canonical identity');
  assert.ok(reads / 20 <= 62, `one evaluation made ${reads / 20} file reads`);
  const text = JSON.stringify(result);
  assert.doesNotMatch(text, /example-owner/, 'the raw remote is not in the result');
  assert.doesNotMatch(text, /github\.com/);
});

// A cleaned repository names the first Toolkit release that delivers the governed rules. A copy older
// than that reads the binding as ERROR with an update line, never as ENABLED without the rules.
test('min_toolkit: a binding asking for a newer Toolkit is an update ERROR; an older or equal one is enabled', () => {
  const gate = require('../scripts/toolkit-governance-gate.cjs');
  const running = require('../contracts/toolkit-local-bridge/version.json').version;
  const identity = { root: '/r', repository_id: 'a'.repeat(64), valid: true, remote: { host: 'github.com', path: '/example-owner/example-repo.git' } };
  const binding = { schema: 'toolkit.programme-binding.v2', repository: 'example-owner/example-repo', governance: 'enabled',
    parents: [{ issue: 1, record_prefix: 'INT-EX-' }], store: { kind: 'github', repository: 'example-owner/evidence', branch: 'main', path: 'state/' }, required_checks: [] };
  const entry = extra => ({ text: JSON.stringify({ ...binding, ...extra }), commit: 'c'.repeat(40), fetched_at: new Date().toISOString() });
  const [major, minor] = running.split('.').map(Number);
  assert.equal(governance.judgeMerged(entry({ min_toolkit: '3.127.0' }), identity, new Date()).status, 'enabled');
  assert.equal(governance.judgeMerged(entry({ min_toolkit: running }), identity, new Date()).status, 'enabled');
  const ahead = `${major}.${minor + 1}.0`;
  const merged = governance.judgeMerged(entry({ min_toolkit: ahead }), identity, new Date());
  assert.deepEqual([merged.status, merged.min_toolkit], ['invalid', ahead]);
  const state = governance.GovernanceState.derive({ identity, materials: { governed_block: { present: false }, binding: { present: false, valid: false, problems: [] } }, merged });
  assert.deepEqual([state.state, state.reason, state.governed_effects_hold], ['ERROR', 'toolkit-too-old', true]);
  const line = gate.decidedLine(state);
  assert.ok(line.includes(`needs Toolkit ${ahead} or later`), line);
  assert.match(line, /setup toolkit/);
  assert.equal(governance.judgeMerged(entry({ min_toolkit: '3.127' }), identity, new Date()).status, 'invalid', 'a version that is not x.y.z is invalid');
});

// The running version is read only for a binding that asks for one, so a copy whose version file
// cannot be read still reads a binding without min_toolkit; with min_toolkit it compares as before.
test('min_toolkit: the running version is read only when the binding asks for one', t => {
  const version = require('../scripts/toolkit-version.cjs');
  const identity = { root: '/r', repository_id: 'a'.repeat(64), valid: true, remote: { host: 'github.com', path: '/example-owner/example-repo.git' } };
  const binding = { schema: 'toolkit.programme-binding.v2', repository: 'example-owner/example-repo', governance: 'enabled',
    parents: [{ issue: 1, record_prefix: 'INT-EX-' }], store: { kind: 'github', repository: 'example-owner/evidence', branch: 'main', path: 'state/' }, required_checks: [] };
  const entry = extra => ({ text: JSON.stringify({ ...binding, ...extra }), commit: 'c'.repeat(40), fetched_at: new Date().toISOString() });
  const read = t.mock.method(version, 'readToolkitVersion', () => { throw new Error('version file not readable'); });
  assert.equal(governance.judgeMerged(entry({}), identity, new Date()).status, 'enabled');
  assert.equal(read.mock.callCount(), 0);
  assert.throws(() => governance.judgeMerged(entry({ min_toolkit: '3.10.0' }), identity, new Date()), /version file not readable/);
  read.mock.mockImplementation(() => '3.9.0');
  const merged = governance.judgeMerged(entry({ min_toolkit: '3.10.0' }), identity, new Date());
  assert.deepEqual([merged.status, merged.min_toolkit], ['invalid', '3.10.0'], '3.10.0 is newer than 3.9.0: parts compare as numbers, not text');
  assert.equal(governance.judgeMerged(entry({ min_toolkit: '3.9.0' }), identity, new Date()).status, 'enabled');
});

// ---- A clone's own "no" (rules L1 to L6 and L9) -------------------------------------------------

// Where a "no" in this clone is kept: the clone's git folder, which Git never commits or pushes.
const noFile = repo => path.join(repo, '.git', 'toolkit', 'governance-no.v1.json');
const NO_SCHEMA = 'toolkit.governance-no.v1';
const noBody = (repositoryId, overrides = {}) => ({ schema: NO_SCHEMA, repository_id: repositoryId, decided_at: '2026-11-29T00:00:00.000Z', ...overrides });
function writeNo(repo, text) {
  fs.mkdirSync(path.dirname(noFile(repo)), { recursive: true });
  fs.writeFileSync(noFile(repo), text);
}

test('L1: a "no" in this clone decides DISABLED (rule L1) where no merged programme file does', t => {
  const ctx = scratch(t), repo = gitRepo(ctx.root, 'declined'), id = governance.readIdentity(repo).repository_id;
  assert.equal(state(ctx, repo).rule, 'R7');
  writeNo(repo, `${JSON.stringify(noBody(id))}\n`);
  const result = state(ctx, repo);
  assert.deepEqual([result.state, result.rule, result.reason, result.repository_id], ['DISABLED', 'L1', 'declined-in-this-clone', id]);
  assert.deepEqual([result.governed_rules_bind, result.programme_records_bind, result.governed_effects_hold], [false, false, false]);
});

test('L2: a linked worktree reads the clone\'s common git folder, so the "no" applies to it too', t => {
  const ctx = scratch(t), first = gitRepo(ctx.root, 'first');
  git(first, ['-c', 'user.email=f@example.invalid', '-c', 'user.name=F', 'commit', '--allow-empty', '--quiet', '-m', 'init']);
  const worktree = path.join(ctx.root, 'first-worktree');
  git(first, ['worktree', 'add', '--quiet', '--detach', worktree]);
  writeNo(first, `${JSON.stringify(noBody(governance.readIdentity(first).repository_id))}\n`);
  assert.equal(governance.localNoPath(worktree), noFile(first));
  assert.equal(governance.LOCAL_NO_SCHEMA, NO_SCHEMA);
  for (const cwd of [first, worktree]) assert.deepEqual([state(ctx, cwd).state, state(ctx, cwd).rule], ['DISABLED', 'L1'], cwd);
  const nested = path.join(worktree, 'deep', 'folder');
  fs.mkdirSync(nested, { recursive: true });
  assert.equal(state(ctx, nested).rule, 'L1');
});

test('L3: a "no" naming another repository, or left behind by an origin change, is ignored: UNDECIDED (R7)', t => {
  const ctx = scratch(t), repo = gitRepo(ctx.root, 'renamed'), id = governance.readIdentity(repo).repository_id;
  const other = registry.repositoryIdForCanonicalRemote('https://github.com/example-owner/other-repo.git');
  writeNo(repo, `${JSON.stringify(noBody(other))}\n`);
  assert.deepEqual([state(ctx, repo).state, state(ctx, repo).rule], ['UNDECIDED', 'R7']);
  writeNo(repo, `${JSON.stringify(noBody(id))}\n`);
  assert.equal(state(ctx, repo).rule, 'L1');
  git(repo, ['remote', 'set-url', 'origin', 'https://github.com/example-owner/other-repo.git']);
  recordAbsent(repo, { registryPath: ctx.registryPath });
  const moved = state(ctx, repo);
  assert.deepEqual([moved.state, moved.rule, moved.repository_id], ['UNDECIDED', 'R7', other]);
});

test('L4: a merged decision wins over a "no" file: enabled is ENABLED (M1), disabled is DISABLED (M2), and the file stays', t => {
  const ctx = scratch(t);
  for (const [command, rule, expected] of [['enable', 'M1', 'ENABLED'], ['decline', 'M2', 'DISABLED']]) {
    const repo = gitRepo(ctx.root, `merged-${command}`);
    writeNo(repo, `${JSON.stringify(noBody(governance.readIdentity(repo).repository_id))}\n`);
    decide(ctx, repo, command);
    const current = state(ctx, repo);
    assert.deepEqual([current.state, current.rule], [expected, rule], command);
    assert.equal(fs.existsSync(noFile(repo)), true, `${command}: the file is left alone`);
  }
});

test('L5: an unread or stale default branch stays UNAVAILABLE (U1) with a "no" file, as today', t => {
  const ctx = scratch(t), dir = path.dirname(ctx.registryPath);
  const unread = gitRepo(ctx.root, 'unread');
  git(unread, ['remote', 'set-url', 'origin', 'https://github.com/example-owner/unread-repo.git']);
  const stale = gitRepo(ctx.root, 'stale', 'https://github.com/example-owner/stale-repo.git');
  cache.writeCache(dir, { ...cache.readBindingCache(governance.readIdentity(stale), dir), fetched_at: new Date(Date.now() - 48 * 3600 * 1000).toISOString() });
  // A failure that means the read may not be the merged binding holds it.
  const failed = gitRepo(ctx.root, 'failed', 'https://github.com/example-owner/failed-repo.git');
  cache.writeCache(dir, { ...cache.readBindingCache(governance.readIdentity(failed), dir), refresh_error: 'remote-redirected' });
  for (const repo of [unread, stale, failed]) {
    writeNo(repo, `${JSON.stringify(noBody(governance.readIdentity(repo).repository_id))}\n`);
    assert.deepEqual([state(ctx, repo).state, state(ctx, repo).rule], ['UNAVAILABLE', 'U1'], path.basename(repo));
  }
  // A passing failure leaves the read under 24 hours old (nothing merged) standing, so the clone's own "no" applies.
  const passing = gitRepo(ctx.root, 'passing', 'https://github.com/example-owner/passing-repo.git');
  cache.writeCache(dir, { ...cache.readBindingCache(governance.readIdentity(passing), dir), refresh_error: 'remote-unreachable' });
  writeNo(passing, `${JSON.stringify(noBody(governance.readIdentity(passing).repository_id))}\n`);
  assert.deepEqual([state(ctx, passing).state, state(ctx, passing).rule], ['DISABLED', 'L1']);
});

test('L6: a hostile or damaged "no" file is ignored: UNDECIDED (R7), never a throw', t => {
  const ctx = scratch(t), repo = gitRepo(ctx.root, 'hostile'), id = governance.readIdentity(repo).repository_id;
  const file = noFile(repo);
  // Puts `bytes` in the file's place (null: a folder), then reads the state.
  const place = bytes => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.rmSync(file, { recursive: true, force: true });
    if (bytes === null) fs.mkdirSync(file);
    else fs.writeFileSync(file, bytes);
    return state(ctx, repo);
  };
  assert.equal(place(`${JSON.stringify(noBody(id))}\n`).rule, 'L1', 'control: a valid file counts');
  for (const [name, bytes] of [
    ['bad JSON', '{"schema":'],
    ['wrong schema', JSON.stringify(noBody(id, { schema: 'toolkit.governance-no.v0' }))],
    ['no schema', JSON.stringify({ repository_id: id })],
    ['another repository', JSON.stringify(noBody('f'.repeat(64)))],
    ['repository id in another case', JSON.stringify(noBody(id.toUpperCase()))],
    ['a JSON array', JSON.stringify([noBody(id)])],
    ['JSON null', 'null'],
    ['oversized', `${JSON.stringify(noBody(id))}${' '.repeat(4096)}`],
    ['a folder in its place', null],
  ]) {
    const result = place(bytes);
    assert.deepEqual([result.state, result.rule], ['UNDECIDED', 'R7'], name);
  }
  const target = path.join(ctx.root, 'elsewhere.json');
  fs.writeFileSync(target, `${JSON.stringify(noBody(id))}\n`);
  let linked = true;
  try { fs.rmSync(file, { recursive: true, force: true }); fs.symlinkSync(target, file, 'file'); } catch (error) {
    linked = false;
    t.diagnostic(`a link cannot be made on this OS (${error.code}), so the link case is skipped`);
  }
  if (linked) assert.deepEqual([state(ctx, repo).state, state(ctx, repo).rule], ['UNDECIDED', 'R7'], 'a link');
  // Every hostile input shape from the shared set, as the whole file.
  const accepts = (text, shape) => {
    const result = place(shape.bytes ?? Buffer.from(text, 'utf8'));
    if (result.rule !== 'L1') assert.deepEqual([result.state, result.rule], ['UNDECIDED', 'R7'], shape.id);
    return result.rule === 'L1';
  };
  hostile.expectDefaultDeny(assert, accepts, hostile.cases(hostile.FAMILIES));
});

test('L9: the "no" file never shows in git status, so there is nothing to commit', t => {
  const ctx = scratch(t), repo = gitRepo(ctx.root, 'quiet');
  fs.writeFileSync(path.join(repo, 'README.md'), 'fixture\n');
  git(repo, ['add', '-A']);
  git(repo, ['-c', 'user.email=f@example.invalid', '-c', 'user.name=F', 'commit', '--quiet', '-m', 'init']);
  writeNo(repo, `${JSON.stringify(noBody(governance.readIdentity(repo).repository_id))}\n`);
  assert.equal(state(ctx, repo).rule, 'L1');
  assert.equal(git(repo, ['status', '--porcelain']), '');
});
