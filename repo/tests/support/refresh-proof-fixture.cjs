'use strict';

// A governed fixture repository with this computer's read of its merged binding, a Toolkit fixture
// checkout the copy proof reads, and a way to make Toolkit refresh heads, shared by the copy proof
// tests (toolkit-copies-carry.test.cjs, toolkit-copies-proof-receipt.test.cjs).

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const workflows = require('../../scripts/toolkit-cloud-workflows.cjs');
const refresh = require('../../scripts/toolkit-cloud-workflows-refresh.cjs');
const { RefreshProof } = require('../../scripts/toolkit-copies-proof.cjs');
const governance = require('../../scripts/toolkit-governance-state.cjs');
const bindingCache = require('../../scripts/toolkit-governance-binding.cjs');

const ROOT = path.resolve(__dirname, '../../..');
const SLUG = 'owner/a';

function git(cwd, args, input = undefined) {
  const result = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', input, windowsHide: true });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

const message = commit => `${refresh.TITLE}\n\nToolkit commit: ${commit}\n`;

// A Toolkit git checkout sharing this checkout's objects: `main` (this checkout's tree, on its
// origin/main) and `off` (a child commit that is not on origin/main).
function toolkitCheckout(root) {
  const dir = path.join(root, 'toolkit');
  fs.mkdirSync(dir);
  git(dir, ['init', '-q']);
  fs.writeFileSync(path.join(dir, '.git', 'objects', 'info', 'alternates'), `${path.resolve(ROOT, git(ROOT, ['rev-parse', '--git-path', 'objects']))}\n`);
  const tree = git(ROOT, ['rev-parse', 'HEAD^{tree}']);
  const main = git(dir, ['commit-tree', tree, '-m', 'main']);
  const off = git(dir, ['commit-tree', tree, '-p', main, '-m', 'off main']);
  git(dir, ['update-ref', 'refs/remotes/origin/main', main]);
  git(dir, ['update-ref', 'HEAD', main]);
  return { dir, main, off };
}

function bindingFor(extra = {}) {
  return { schema: 'toolkit.programme-binding.v2', repository: SLUG, governance: 'enabled', parents: [{ issue: 1, record_prefix: 'INT-A-' }],
    store: { kind: 'github', repository: 'owner/TRANSPORT-a', branch: 'main', path: 'state/owner/a/' }, required_checks: ['validate'], task_prs: { auto_merge: 'after-gates' }, ...extra };
}

// The fixture, removed after the test `t`.
function context(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-copies-carry-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, 'a');
  fs.mkdirSync(repo);
  git(repo, ['init', '-q', '-b', 'feature']);
  git(repo, ['remote', 'add', 'origin', `https://github.com/${SLUG}.git`]);
  fs.writeFileSync(path.join(repo, 'README.md'), 'a\n');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'start']);
  const main = git(repo, ['rev-parse', 'HEAD']);
  git(repo, ['update-ref', 'refs/remotes/origin/main', main]);
  git(repo, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main']);
  const registryOptions = { registryPath: path.join(root, 'home', '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json'), testOnly: true, host: 'claude', home: path.join(root, 'home') };
  const ctx = { root, repo, main, registryOptions, toolkit: toolkitCheckout(root) };
  ctx.merged = (value = bindingFor(), { ageMs = 0 } = {}) => {
    const identity = governance.readIdentity(repo);
    const text = JSON.stringify(value);
    const file = bindingCache.cacheFileFor(governance.userStateDirectory(registryOptions), identity.repository_id);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ schema: bindingCache.CACHE_SCHEMA, repository_id: identity.repository_id, remote: identity.remote.canonical, default_branch: 'main',
      commit: ctx.main, fetched_at: new Date(Date.now() - ageMs).toISOString(), status: 'present', bytes_sha256: crypto.createHash('sha256').update(text, 'utf8').digest('hex'), text, problem: null }));
  };
  ctx.merged();
  // A refresh branch made from `from` the way the refresh writes it: every copy a refresh renders at
  // `commit`, committed with the refresh's own message; `change` edits the files first.
  ctx.refreshHead = ({ from = ctx.main, commit = ctx.toolkit.main, change = null, text = message(commit) } = {}) => {
    git(repo, ['checkout', '-q', '-B', refresh.BRANCH, from]);
    workflows.apply(workflows.plan({ repo, root: ctx.toolkit.dir, commit: ctx.toolkit.main }));
    if (change) change(repo);
    git(repo, ['add', '-A']);
    git(repo, ['commit', '-q', '-F', '-'], text);
    const head = git(repo, ['rev-parse', 'HEAD']);
    git(repo, ['checkout', '-q', 'feature']);
    return head;
  };
  // `options` add to the proof's own (receipts, refresh).
  ctx.proof = (options = {}) => new RefreshProof({ root: repo, toolkitRoot: ctx.toolkit.dir, workflows, governance: folder => governance.governanceState(folder, registryOptions), ...options });
  return ctx;
}

module.exports = Object.freeze({ ROOT, SLUG, bindingFor, context, git, message, toolkitCheckout });
