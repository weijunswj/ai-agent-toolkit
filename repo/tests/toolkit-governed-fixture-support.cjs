'use strict';

// Isolated GitHub binding observations for test repositories. No laptop answer is written.
// The shared scratch home keeps in-process and spawned hooks away from real user-state.
// Spawned SessionStart hooks must also keep the supplied observations: live reads of fake
// repositories turn them into unavailable state and can release an unrelated governance hold.
// Tests of refresh inject their own transport/git runner, which the offline mode still permits.
process.env.TOOLKIT_GOVERNANCE_OFFLINE = '1';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const { managedAgentsCopy } = require('./support/retired-instruction-copies.cjs');
const { quietGit } = require('./support/quiet-git.cjs');

let scratchHome = null;

// The scratch home this test process uses, created and switched to on first use.
function governedHome() {
  if (scratchHome) return scratchHome;
  scratchHome = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-governed-home-'));
  process.env.HOME = scratchHome;
  process.env.USERPROFILE = scratchHome;
  process.on('exit', () => fs.rmSync(scratchHome, { recursive: true, force: true }));
  return scratchHome;
}

// With `enable: false` nothing is recorded and the process's home is left alone. With `isCopy` the repository is there
// already, its config included (a copied sample of the hook pack's), so only the files and the record are written.
function makeGoverned(repo, name, { home, enable = true, now, isCopy = false } = {}) {
  const slug = `toolkit-test-fixture/${name}`;
  fs.mkdirSync(repo, { recursive: true });
  if (enable && !isCopy) require('node:child_process').execFileSync('git', ['init', '--quiet', repo], { stdio: 'ignore', windowsHide: true });
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  if (!isCopy) fs.writeFileSync(path.join(repo, '.git', 'config'), `[core]\n\trepositoryformatversion = 0\n[remote "origin"]\n\turl = https://github.com/${slug}.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`);
  if (!isCopy) quietGit(repo);
  fs.writeFileSync(path.join(repo, 'AGENTS.md'), managedAgentsCopy());
  fs.mkdirSync(path.join(repo, '.github'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.github', 'toolkit-programme.json'), `${JSON.stringify({
    schema: 'toolkit.programme-binding.v1', repository: slug, parent_issue: 1, record_prefix: 'INT-FX', writer_prefix: 'FX',
    store: { kind: 'github', repository: 'toolkit-test-fixture/store', branch: 'main', path: 'state/' }, required_checks: ['validate'],
  }, null, 2)}\n`);
  if (enable) recordEnabled(repo, { home, now });
  return repo;
}

// Records an existing test repository's binding as a default-branch observation.
function recordEnabled(repo, { home = governedHome(), now } = {}) {
  const registryPath = path.join(home, '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json');
  recordMerged(repo, { registryPath, now });
  return repo;
}

// Writes this computer's cache of the binding merged on the default branch, as a refresh would, from
// the repository's working-tree binding (or `text`), read now.
// `commit` is origin's default branch head the read fetched (a fixture's own, for the stale-copy check).
function recordMerged(repo, { home = null, registryPath = null, text = null, now = new Date(), commit = '0'.repeat(40) } = {}) {
  if (!registryPath) registryPath = path.join(home || governedHome(), '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json');
  const governance = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-governance-state.cjs'));
  const cache = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-governance-binding.cjs'));
  const identity = governance.readIdentity(repo);
  const body = text !== null ? text : fs.readFileSync(path.join(identity.root, '.github', 'toolkit-programme.json'), 'utf8');
  cache.writeCache(path.dirname(registryPath), {
    schema: cache.CACHE_SCHEMA, repository_id: identity.repository_id, remote: identity.remote.canonical, default_branch: 'main',
    commit, fetched_at: now.toISOString(), status: 'present',
    bytes_sha256: require('node:crypto').createHash('sha256').update(body, 'utf8').digest('hex'), text: body, problem: null,
  });
  return repo;
}

function recordAbsent(repo, { home = governedHome(), registryPath = null, now = new Date() } = {}) {
  const governance = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-governance-state.cjs'));
  const cache = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-governance-binding.cjs'));
  const identity = governance.readIdentity(repo);
  cache.writeCache(registryPath ? path.dirname(registryPath) : path.join(home, '.ai-agent-toolkit', 'user-state'), {
    schema: cache.CACHE_SCHEMA, repository_id: identity.repository_id, remote: identity.remote.canonical,
    default_branch: 'main', commit: '0'.repeat(40), fetched_at: now.toISOString(), status: 'absent', text: null, bytes_sha256: null, problem: null,
  });
}
// Commits the test repository's working tree and returns that commit, for a fixture whose merged
// default branch must hold its files: the protection check reads workflows at the merged commit.
function commitFixture(repo) {
  const git = args => require('node:child_process').execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true }).trim();
  git(['add', '--all']);
  git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '--allow-empty', '-m', 'merged']);
  return git(['rev-parse', 'HEAD']);
}
module.exports = Object.freeze({ governedHome, makeGoverned, recordEnabled, recordMerged, recordAbsent, commitFixture });
