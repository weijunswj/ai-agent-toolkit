'use strict';

// The refresh pull request (toolkit-cloud-workflows.cjs --refresh-pr): governed repositories only,
// one open pull request per repository, no partial pull request on any failure, only Toolkit-made files
// change, and it is read back and never merged. GitHub is an in-memory fake that keeps commits, trees,
// the refresh branch and its pull requests.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');

const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const workflows = require(path.join(ROOT, 'repo/scripts/toolkit-cloud-workflows.cjs'));
const refresh = require(path.join(ROOT, 'repo/scripts/toolkit-cloud-workflows-refresh.cjs'));
const plainText = require(path.join(ROOT, 'skills/secure-ci-cd/scripts/install-plain-text-check.cjs'));
const { pinnedCopy } = require('./support/pinned-cloud-copy.cjs');
const { SWEEPS, putCopied } = require('./support/default-cloud-workflows.cjs');
const COMMIT = workflows.toolkitHead(ROOT);
const BRANCH = 'toolkit/refresh-cloud-workflows';
const REPOSITORY = 'acme/app';
const ENABLED = () => ({ state: 'ENABLED', rule: 'M1', repository: REPOSITORY });
const source = file => spawnSync('git', ['show', `${COMMIT}:${file}`], { cwd: ROOT, encoding: 'utf8' }).stdout;

function git(cwd, args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' } });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

// A governed checkout whose sweep and gate are pinned to one Toolkit commit (as before layouts), with
// an outdated vendored plain-text check and a baseline in the old format, committed on main. Its
// plain-text workflow is there unless `plainWorkflow` is false.
function governedCheckout(t, { pinned = true, vendored = true, baseline = true, plainWorkflow = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-refresh-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  git(dir, ['init', '--quiet', '-b', 'main']);
  const put = (file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };
  for (const row of SWEEPS) {
    const text = workflows.render(row.id, source(row.source), COMMIT);
    put(row.file, pinned ? pinnedCopy(text, COMMIT) : text);
  }
  putCopied(dir, { root: ROOT, commit: COMMIT });
  put('README.md', 'App\n');
  put('.github/plain-text.json', `${JSON.stringify({ schema: 'toolkit-plain-text-config/v1', rules: { 'github-link': true, 'number-reference': true, 'pr-number-label': true, 'codex-mode-name': false }, banned_terms: [], explained_terms: [], kept_terms: [] }, null, 2)}\n`);
  if (vendored) put('.github/scripts/plain-text-check.cjs', plainText.vendoredText(`${source('skills/secure-ci-cd/scripts/plain-text-check.cjs')}// an older check\n`));
  if (baseline) put('.github/plain-text-baseline.json', `${JSON.stringify({ schema: 'toolkit-plain-references-baseline/v1', description: 'old', allowed: [{ file: 'README.md', rule: 'number-reference', text: '#12', count: 1 }] }, null, 2)}\n`);
  if (plainWorkflow) put('.github/workflows/plain-text.yml', source('skills/secure-ci-cd/templates/github-actions/plain-text.yml'));
  git(dir, ['add', '-A']);
  git(dir, ['commit', '--quiet', '-m', 'one']);
  return dir;
}

// The files of a local commit, as the fake's base tree.
function treeOf(dir, sha) {
  const files = {};
  for (const name of git(dir, ['ls-tree', '-r', '--name-only', sha]).split('\n').filter(Boolean)) files[name] = git(dir, ['show', `${sha}:${name}`]) + '\n';
  return files;
}

class FakeGitHub {
  constructor(dir) {
    this.dir = dir;
    this.trees = new Map();
    this.commits = new Map();
    this.refs = new Map();
    this.pulls = [];
    this.calls = [];
    this.failAt = null;
    this.seed(git(dir, ['rev-parse', 'HEAD']), [], treeOf(dir, 'HEAD'));
    this.refs.set('main', git(dir, ['rev-parse', 'HEAD']));
  }
  seed(sha, parents, files) {
    const tree = this.treeSha(files);
    this.commits.set(sha, { tree, parents });
  }
  treeSha(files) {
    const sha = crypto.createHash('sha1').update(JSON.stringify(Object.entries(files).sort())).digest('hex');
    this.trees.set(sha, { ...files });
    return sha;
  }
  ancestors(sha) {
    const seen = new Set();
    const walk = at => { if (!at || seen.has(at)) return; seen.add(at); for (const parent of this.commits.get(at)?.parents || []) walk(parent); };
    walk(sha);
    return seen;
  }
  filesOf(sha) { return this.trees.get(this.commits.get(sha).tree); }
  diff(from, to) {
    const a = this.filesOf(from), b = this.filesOf(to);
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(name => a[name] !== b[name]).sort().map(filename => ({ filename }));
  }
  // Moves main on GitHub and in the checkout: one more commit changing `file`.
  advanceMain(file, text) {
    fs.writeFileSync(path.join(this.dir, file), text);
    git(this.dir, ['add', '-A']);
    git(this.dir, ['commit', '--quiet', '-m', 'more']);
    const sha = git(this.dir, ['rev-parse', 'HEAD']);
    this.seed(sha, [this.refs.get('main')], treeOf(this.dir, 'HEAD'));
    this.refs.set('main', sha);
  }
  api() {
    return (endpoint, { method = null, input, missing = false } = {}) => {
      const verb = method || 'GET';
      this.calls.push(`${verb} ${endpoint}`);
      if (this.failAt && this.failAt.test(`${verb} ${endpoint}`)) throw new refresh.RefreshError(`GitHub refused ${verb} ${endpoint.split('?')[0]} (HTTP 502).`);
      const base = `repos/${REPOSITORY}`;
      assert.ok(endpoint.startsWith(base), endpoint);
      const rest = endpoint.slice(base.length);
      let match;
      if (rest === '') return { default_branch: 'main' };
      if ((match = /^\/git\/ref\/heads\/(.+)$/.exec(rest))) {
        const sha = this.refs.get(decodeURIComponent(match[1]));
        if (!sha) { if (missing) return null; throw new refresh.RefreshError('404'); }
        return { object: { sha } };
      }
      if ((match = /^\/compare\/([0-9a-f]+)\.\.\.([0-9a-f]+)$/.exec(rest))) {
        const [, from, to] = match;
        const status = from === to ? 'identical' : this.ancestors(from).has(to) ? 'behind' : this.ancestors(to).has(from) ? 'ahead' : 'diverged';
        const common = [...this.ancestors(to)].filter(sha => this.ancestors(from).has(sha));
        const mergeBase = common.find(sha => common.every(other => this.ancestors(sha).has(other))) || from;
        return { status, files: this.diff(mergeBase, to) };
      }
      if ((match = /^\/git\/commits\/([0-9a-f]+)$/.exec(rest))) return { tree: { sha: this.commits.get(match[1]).tree } };
      if ((match = /^\/contents\/([^?]+)\?ref=([0-9a-f]+)$/.exec(rest))) {
        const text = this.filesOf(match[2])[match[1].split('/').map(decodeURIComponent).join('/')];
        if (text === undefined) { if (missing) return null; throw new refresh.RefreshError('404'); }
        return { encoding: 'base64', content: Buffer.from(text, 'utf8').toString('base64') };
      }
      if (rest === '/git/trees' && verb === 'POST') {
        const files = { ...this.trees.get(input.base_tree) };
        // GitHub's tree API deletes a path whose entry has sha null.
        for (const entry of input.tree) { if (entry.sha === null) delete files[entry.path]; else files[entry.path] = entry.content; }
        return { sha: this.treeSha(files) };
      }
      if (rest === '/git/commits' && verb === 'POST') {
        const sha = crypto.createHash('sha1').update(JSON.stringify([input.tree, input.parents, this.commits.size])).digest('hex');
        this.commits.set(sha, { tree: input.tree, parents: input.parents, message: input.message });
        return { sha };
      }
      if (rest === '/git/refs' && verb === 'POST') { this.refs.set(input.ref.replace('refs/heads/', ''), input.sha); return {}; }
      if ((match = /^\/git\/refs\/heads\/(.+)$/.exec(rest)) && verb === 'PATCH') {
        assert.equal(input.force, false, 'the refresh branch never moves by force');
        assert.ok(this.ancestors(input.sha).has(this.refs.get(match[1])), 'the refresh branch only moves forward');
        this.refs.set(match[1], input.sha);
        return {};
      }
      if (/^\/pulls\?state=open&head=/.test(rest)) return this.pulls.filter(pr => pr.state === 'open' && `${REPOSITORY.split('/')[0]}:${pr.head}` === decodeURIComponent(/head=([^&]+)/.exec(rest)[1]));
      if (rest === '/pulls' && verb === 'POST') {
        const pr = { number: this.pulls.length + 1, state: 'open', head: input.head, base: input.base, title: input.title, body: input.body };
        this.pulls.push(pr);
        return { number: pr.number };
      }
      if ((match = /^\/pulls\/(\d+)$/.exec(rest))) {
        const pr = this.pulls[Number(match[1]) - 1];
        if (verb === 'PATCH') { Object.assign(pr, input); return {}; }
        return { state: pr.state, head: { ref: pr.head, sha: this.refs.get(pr.head) }, base: { ref: pr.base }, html_url: `https://github.com/${REPOSITORY}/pull/${pr.number}`, body: pr.body };
      }
      if ((match = /^\/pulls\/(\d+)\/files/.exec(rest))) {
        const pr = this.pulls[Number(match[1]) - 1];
        return this.diff(this.refs.get(pr.base), this.refs.get(pr.head));
      }
      throw new Error(`fake GitHub has no ${verb} ${endpoint}`);
    };
  }
  writes() { return this.calls.filter(call => !call.startsWith('GET ')); }
}

// A Toolkit checkout on main whose history does not hold the copies' commit (COMMIT): A, then B on
// top, sharing this checkout's objects. `shallow` marks B as its oldest commit, as a clone made 50
// commits deep does. { root, commit } for runRefresh.
function unrelatedToolkit(t, { shallow = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-refresh-toolkit-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  git(root, ['init', '--quiet', '-b', 'main']);
  fs.writeFileSync(path.join(root, '.git', 'objects', 'info', 'alternates'), `${path.resolve(ROOT, git(ROOT, ['rev-parse', '--git-path', 'objects']))}\n`);
  const tree = git(ROOT, ['rev-parse', 'HEAD^{tree}']);
  const B = git(root, ['commit-tree', tree, '-p', git(root, ['commit-tree', tree, '-m', 'a']), '-m', 'b']);
  git(root, ['update-ref', 'refs/heads/main', B]);
  if (shallow) fs.writeFileSync(path.join(root, '.git', 'shallow'), `${B}\n`);
  return { root, commit: B };
}

const runRefresh = (dir, github, extra = {}) => refresh.refreshPr({ repo: dir, root: ROOT, commit: COMMIT, governance: ENABLED, github: github.api(), ...extra });

test('refresh PR: governed repositories only; any other repository gets one note and nothing is read or written', t => {
  const dir = governedCheckout(t);
  for (const [state, why] of [[{ state: 'DISABLED' }, /governance is off/], [{ state: 'UNDECIDED' }, /not decided/], [{ state: 'DISABLED', rule: 'S1' }, /evidence store/], [{ state: 'ERROR' }, /binding cannot be used/]]) {
    const github = new FakeGitHub(dir);
    const result = runRefresh(dir, github, { governance: () => state });
    assert.equal(result.code, 0);
    assert.match(result.line, why);
    assert.deepEqual(github.calls, [], 'nothing read from GitHub');
  }
  const github = new FakeGitHub(dir);
  // The Toolkit's own checkout is judged like any repository: red before, it got a Toolkit source
  // checkout note whatever its governance said.
  const toolkit = runRefresh(ROOT, github, { governance: () => ({ state: 'DISABLED' }) });
  assert.match(toolkit.line, /governance is off/);
  assert.doesNotMatch(toolkit.line, /Toolkit source checkout/);
  assert.deepEqual(github.calls, []);
  // A binding last read over 24 hours ago holds, with the step.
  const held = runRefresh(dir, github, { governance: () => ({ ...ENABLED(), governed_effects_hold: true }) });
  assert.equal(held.code, 2);
  assert.match(held.line, /^No refresh pull request: [^\n]*refresh governance/);
});

// A Toolkit checkout whose HEAD is not on its origin/main (a pull request's merge commit, a local
// branch): its own one commit, origin set to the Toolkit repository and no origin/main.
function offMainToolkit(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-refresh-offmain-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  git(root, ['init', '--quiet', '-b', 'main']);
  git(root, ['commit', '--quiet', '--allow-empty', '-m', 'one']);
  git(root, ['remote', 'add', 'origin', 'https://github.com/weijunswj/ai-agent-toolkit.git']);
  return root;
}

test('refresh PR: governance is checked before the Toolkit commit, so a Toolkit checkout off main only stops a governed repository', t => {
  const dir = governedCheckout(t);
  const root = offMainToolkit(t);
  const run = (github, governance) => refresh.refreshPr({ repo: dir, root, governance, github: github.api() });
  const ungoverned = new FakeGitHub(dir);
  const note = run(ungoverned, () => ({ state: 'DISABLED' }));
  assert.equal(note.code, 0, note.line);
  assert.equal(note.line, 'No refresh pull request: its governance is off, and only governed repositories carry Toolkit copies.');
  assert.deepEqual(ungoverned.calls, [], 'nothing read from GitHub');
  const governed = new FakeGitHub(dir);
  const stopped = run(governed, ENABLED);
  assert.equal(stopped.code, 2, stopped.line);
  assert.match(stopped.line, /^No refresh pull request: Toolkit commit [0-9a-f]{7} is not on origin\/main, so GitHub could not fetch it\. Update the Toolkit checkout to main first\.$/);
  assert.deepEqual(governed.calls, [], 'stopped before any GitHub read or write');
});

test('refresh PR: one pull request with only Toolkit-made files, read back and never merged; a rerun adds nothing', t => {
  const dir = governedCheckout(t);
  const github = new FakeGitHub(dir);
  const first = runRefresh(dir, github);
  assert.equal(first.code, 0, first.line);
  assert.match(first.line, /^Opened refresh pull request https:\/\/github\.com\/acme\/app\/pull\/1 \(4 files: /);
  // Opening it is news for the owner: the line sends the controller to the bold line that ends its message.
  // The exact allowed command, by the installed copy's absolute path, run alone.
  assert.match(first.line, / Run node "[^"]+\/repo\/scripts\/toolkit-cloud-workflows\.cjs" --repo "[^"]+" --land-refresh either way, alone: it prints the bold line that ends your message to the owner\.$/);
  assert.equal(github.pulls.length, 1);
  const pr = github.pulls[0];
  assert.equal(pr.head, BRANCH);
  assert.equal(pr.base, 'main');
  assert.match(pr.body, /^This pull request brings this repository's Toolkit copies up to date\. .*Where this repository's task auto-merge is on, the controller lands it once its checks are green, after `toolkit-cloud-workflows\.cjs --repo <checkout> --land-refresh` proves every file, and tells the owner after; otherwise the owner merges it\./);
  // The one UAT line the auto-merge check reads, beside the Toolkit commit line it points to.
  assert.equal(require(path.join(ROOT, 'repo/scripts/toolkit-auto-merge-eligible.cjs')).uatVerdict(pr.body).state, 'NOT_REQUIRED');
  assert.match(pr.body, /`\.github\/workflows\/toolkit-programme-sweep\.yml`: pinned to one Toolkit commit, now follows Toolkit main/);
  assert.match(pr.body, /`\.github\/scripts\/plain-text-check\.cjs`: vendored check updated/);
  assert.match(pr.body, /`\.github\/plain-text-baseline\.json`: plain-text baseline moved to the fingerprint format \(--migrate-baseline\)/);
  assert.doesNotMatch(pr.body, /Generated with|Co-Authored-By|claude\.ai/, 'no tool attribution');
  // The full Toolkit commit the copies were rendered from, on one line of the body and the commit.
  assert.equal(pr.body.split('\n').at(-1), `Toolkit commit: ${COMMIT}`);
  assert.equal(pr.body.match(/^Toolkit commit: /gm).length, 1);
  assert.equal(github.commits.get(github.refs.get(BRANCH)).message, `Refresh the Toolkit copies\n\nToolkit commit: ${COMMIT}`);
  const files = github.diff(github.refs.get('main'), github.refs.get(BRANCH)).map(entry => entry.filename);
  assert.deepEqual(files, ['.github/plain-text-baseline.json', '.github/scripts/plain-text-check.cjs', ...SWEEPS.map(row => row.file)].sort());
  const head = github.filesOf(github.refs.get(BRANCH));
  for (const row of SWEEPS) assert.equal(head[row.file], workflows.render(row.id, source(row.source), COMMIT), `${row.file} is today's render`);
  assert.equal(JSON.parse(head['.github/plain-text-baseline.json']).schema, 'toolkit-plain-references-baseline/v2');
  assert.equal(JSON.parse(head['.github/plain-text-baseline.json']).allowed[0].count, 1, 'the same allowance');
  assert.equal(head['README.md'], 'App\n', 'nothing else changes');
  assert.ok(!github.calls.some(call => /merge/.test(call)), 'never merged');
  assert.equal(git(dir, ['status', '--porcelain']), '', 'the checkout is not written');
  // A rerun with nothing new: no commit, no branch move, no second pull request.
  const writes = github.writes().length;
  const again = runRefresh(dir, github);
  assert.match(again.line, /^Unchanged refresh pull request https:\/\/github\.com\/acme\/app\/pull\/1 /);
  assert.equal(github.pulls.length, 1);
  assert.deepEqual(github.writes().slice(writes).filter(call => !/^POST .*\/git\/trees$/.test(call)), [], 'only the tree is rebuilt to compare');
});

test('refresh PR: a rerun from a newer Toolkit commit with the same layout and copies adds no commit and leaves the pull request', t => {
  const dir = governedCheckout(t);
  const github = new FakeGitHub(dir);
  assert.equal(runRefresh(dir, github).code, 0);
  const before = github.refs.get(BRANCH);
  // The pull request was opened from an older Toolkit commit, and the next Toolkit commit renders the
  // same copies: only the header's toolkit= differs.
  const older = '0123456'.padEnd(40, '0');
  github.pulls[0].body = github.pulls[0].body.replace(`Toolkit commit: ${COMMIT}`, `Toolkit commit: ${older}`);
  const body = github.pulls[0].body;
  const newer = 'f'.repeat(40);
  const later = { ...workflows, plan: options => { const result = workflows.plan(options); return { ...result, rows: result.rows.map(row => ({ ...row, expected: row.expected.replace(`toolkit=${COMMIT}`, `toolkit=${newer}`) })) }; } };
  const writes = github.writes().length;
  const again = runRefresh(dir, github, { workflows: later });
  assert.match(again.line, /^Unchanged refresh pull request https:\/\/github\.com\/acme\/app\/pull\/1 /, again.line);
  assert.equal(github.refs.get(BRANCH), before, 'the branch does not move');
  assert.equal(github.pulls[0].body, body, 'the pull request body is left as it is');
  assert.deepEqual(github.writes().slice(writes).filter(call => !/^POST .*\/git\/trees$/.test(call)), [], 'no commit, branch move or body edit');
  // A copy whose body changes still gets a new commit.
  const changed = { ...workflows, plan: options => { const result = workflows.plan(options); return { ...result, rows: result.rows.map(row => row.id === 'programme-sweep' ? { ...row, expected: workflows.render(row.id, `${source(SWEEPS[0].source)}# one more line\n`, newer) } : row) }; } };
  assert.match(runRefresh(dir, github, { workflows: changed }).line, /^Updated refresh pull request /);
  assert.notEqual(github.refs.get(BRANCH), before);
});

// A Toolkit checkout on its origin/main one commit after COMMIT, with the same files: its renders differ
// from COMMIT's only in the header's toolkit=. { root, commit } for runRefresh.
function laterToolkit(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-refresh-later-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  git(root, ['init', '--quiet', '-b', 'main']);
  fs.writeFileSync(path.join(root, '.git', 'objects', 'info', 'alternates'), `${path.resolve(ROOT, git(ROOT, ['rev-parse', '--git-path', 'objects']))}\n`);
  const head = git(root, ['commit-tree', git(ROOT, ['rev-parse', 'HEAD^{tree}']), '-p', COMMIT, '-m', 'later']);
  git(root, ['update-ref', 'refs/heads/main', head]);
  git(root, ['update-ref', 'refs/remotes/origin/main', head]);
  git(root, ['remote', 'add', 'origin', 'https://github.com/weijunswj/ai-agent-toolkit.git']);
  return { root, commit: head };
}

// Red on the parent: a branch that moved kept the workflow copies an earlier run made, so its files were
// not all the render of the one Toolkit commit the pull request names.
test('refresh PR: when the branch moves, every copy on it is the render of the Toolkit commit its commit line names', t => {
  const dir = governedCheckout(t);
  const github = new FakeGitHub(dir);
  assert.equal(runRefresh(dir, github).code, 0);
  // Main moves on (its readme changes, its vendored check gets older), and a later Toolkit commit
  // refreshes again.
  github.advanceMain('README.md', 'App, more\n');
  fs.writeFileSync(path.join(dir, '.github/scripts/plain-text-check.cjs'), plainText.vendoredText(`${source('skills/secure-ci-cd/scripts/plain-text-check.cjs')}// an even older check\n`));
  github.advanceMain('.github/scripts/plain-text-check.cjs', fs.readFileSync(path.join(dir, '.github/scripts/plain-text-check.cjs'), 'utf8'));
  const later = laterToolkit(t);
  assert.match(runRefresh(dir, github, later).line, /^Updated refresh pull request /);
  const files = github.filesOf(github.refs.get(BRANCH));
  for (const row of SWEEPS) assert.equal(files[row.file], workflows.render(row.id, source(row.source), later.commit), `${row.file} is the render of ${later.commit.slice(0, 7)}`);
  assert.equal(github.pulls[0].body.split('\n').at(-1), `Toolkit commit: ${later.commit}`);
  assert.equal(github.commits.get(github.refs.get(BRANCH)).message, `Refresh the Toolkit copies\n\nToolkit commit: ${later.commit}`);
});

// Red on the parent: the refresh refused unless the checkout sat at the default branch head with no
// change under .github, so a controller working in a feature-branch worktree could not run it.
test('refresh PR: works from any checkout of the repository, reading the default branch head, never the working tree', t => {
  const dir = governedCheckout(t);
  const github = new FakeGitHub(dir);
  // A feature branch with its own change to a copy, and changes under .github not committed anywhere.
  git(dir, ['checkout', '--quiet', '-b', 'feature']);
  fs.writeFileSync(path.join(dir, SWEEPS[0].file), 'name: mine\non: push\n');
  git(dir, ['commit', '--quiet', '-am', 'feature work']);
  fs.appendFileSync(path.join(dir, '.github/plain-text.json'), '\n');
  fs.rmSync(path.join(dir, '.github/scripts/plain-text-check.cjs'));
  const status = git(dir, ['status', '--porcelain']);
  const result = runRefresh(dir, github);
  assert.equal(result.code, 0, result.line);
  assert.match(result.line, /^Opened refresh pull request https:\/\/github\.com\/acme\/app\/pull\/1 \(4 files: /);
  assert.deepEqual(github.diff(github.refs.get('main'), github.refs.get(BRANCH)).map(entry => entry.filename), ['.github/plain-text-baseline.json', '.github/scripts/plain-text-check.cjs', ...SWEEPS.map(row => row.file)].sort());
  assert.equal(github.filesOf(github.refs.get(BRANCH))[SWEEPS[0].file], workflows.render(SWEEPS[0].id, source(SWEEPS[0].source), COMMIT));
  assert.equal(git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']), 'feature', 'the checkout stays on its branch');
  assert.equal(git(dir, ['status', '--porcelain']), status, 'its local changes stay as they were');
  // GitHub's default branch head is not in this checkout: one fetch from origin brings it, and the
  // refresh compares that commit (here its vendored check is current, so it is not changed).
  const fetched = governedCheckout(t);
  const origin = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-refresh-origin-'));
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-refresh-other-'));
  t.after(() => { fs.rmSync(origin, { recursive: true, force: true }); fs.rmSync(other, { recursive: true, force: true }); });
  git(origin, ['clone', '--quiet', '--bare', fetched, '.']);
  git(fetched, ['remote', 'add', 'origin', origin]);
  git(other, ['clone', '--quiet', origin, '.']);
  fs.writeFileSync(path.join(other, '.github/scripts/plain-text-check.cjs'), plainText.vendoredText(source('skills/secure-ci-cd/scripts/plain-text-check.cjs')));
  git(other, ['commit', '--quiet', '-am', 'current check']);
  git(other, ['push', '--quiet', 'origin', 'main']);
  const ahead = git(other, ['rev-parse', 'HEAD']);
  const later = new FakeGitHub(fetched);
  later.seed(ahead, [later.refs.get('main')], treeOf(other, 'HEAD'));
  later.refs.set('main', ahead);
  const head = git(fetched, ['rev-parse', 'HEAD']);
  const pulled = runRefresh(fetched, later);
  assert.equal(pulled.code, 0, pulled.line);
  assert.match(pulled.line, /\(3 files: /, 'the vendored check on the fetched head is current');
  assert.equal(git(fetched, ['rev-parse', 'HEAD']), head, 'no local branch moved');
  // Not in the checkout and origin cannot give it: one line, nothing written.
  const lost = governedCheckout(t);
  const missing = new FakeGitHub(lost);
  missing.seed('a'.repeat(40), [missing.refs.get('main')], treeOf(lost, 'HEAD'));
  missing.refs.set('main', 'a'.repeat(40));
  const refused = runRefresh(lost, missing);
  assert.equal(refused.code, 2);
  assert.equal(refused.line, 'No refresh pull request: main\'s head aaaaaaa on GitHub is not in this checkout, and fetching main from origin did not bring it; run git fetch origin in the checkout, then run this again.');
  assert.deepEqual(missing.writes(), []);
});

test('refresh PR: after main moves, the open pull request is updated by a merge commit, never doubled or forced; a branch left without one gets one', t => {
  const dir = governedCheckout(t);
  const github = new FakeGitHub(dir);
  assert.equal(runRefresh(dir, github).code, 0);
  const before = github.refs.get(BRANCH);
  github.advanceMain('README.md', 'App, more\n');
  // The vendored check moves on too, so the refresh has new content.
  fs.writeFileSync(path.join(dir, '.github/scripts/plain-text-check.cjs'), plainText.vendoredText(`${source('skills/secure-ci-cd/scripts/plain-text-check.cjs')}// an even older check\n`));
  github.advanceMain('.github/scripts/plain-text-check.cjs', fs.readFileSync(path.join(dir, '.github/scripts/plain-text-check.cjs'), 'utf8'));
  const updated = runRefresh(dir, github);
  assert.match(updated.line, /^Updated refresh pull request https:\/\/github\.com\/acme\/app\/pull\/1 /);
  assert.equal(github.pulls.length, 1, 'still one pull request');
  const head = github.commits.get(github.refs.get(BRANCH));
  assert.deepEqual(head.parents, [before, github.refs.get('main')], 'a merge commit of the old branch and main');
  assert.equal(github.filesOf(github.refs.get(BRANCH))['README.md'], 'App, more\n');
  // The owner closed it: the branch stays, a fresh pull request is opened from it.
  github.pulls[0].state = 'closed';
  const reopened = runRefresh(dir, github);
  assert.match(reopened.line, /^Opened refresh pull request https:\/\/github\.com\/acme\/app\/pull\/2 /);
  assert.equal(github.pulls.filter(pr => pr.state === 'open').length, 1);
});

test('refresh PR: a failure at any step is one line and leaves no partial pull request; a rerun finishes the job', t => {
  for (const [step, at] of [['tree', /^POST .*\/git\/trees$/], ['commit', /^POST .*\/git\/commits$/], ['branch', /^POST .*\/git\/refs$/], ['pull request', /^POST .*\/pulls$/], ['read-back', /^GET .*\/pulls\/1\/files/]]) {
    const dir = governedCheckout(t);
    const github = new FakeGitHub(dir);
    github.failAt = at;
    const failed = runRefresh(dir, github);
    assert.equal(failed.code, 2, step);
    assert.equal(failed.line.split('\n').length, 1, step);
    assert.match(failed.line, /^No refresh pull request: /, step);
    if (step !== 'read-back') assert.equal(github.pulls.length, 0, `${step}: no pull request`);
    if (['tree', 'commit'].includes(step)) assert.equal(github.refs.has(BRANCH), false, `${step}: no branch`);
    github.failAt = null;
    const rerun = runRefresh(dir, github);
    assert.equal(rerun.code, 0, `${step}: ${rerun.line}`);
    assert.equal(github.pulls.filter(pr => pr.state === 'open').length, 1, `${step}: one pull request after the rerun`);
  }
});

test('refresh PR: it stops, with the step, on a copy it would roll back, someone else\'s copy or work on its branch', t => {
  const cases = [
    ['copy from a newer Toolkit', dir => { const row = SWEEPS[0]; fs.writeFileSync(path.join(dir, row.file), pinnedCopy(workflows.render(row.id, source(row.source), 'f'.repeat(40)), 'f'.repeat(40))); git(dir, ['commit', '--quiet', '-am', 'newer']); }, /made by Toolkit commit fffffff, which this Toolkit checkout [^]*update the Toolkit checkout/],
    ['not a Toolkit copy', dir => { fs.writeFileSync(path.join(dir, SWEEPS[0].file), 'name: Mine\non: push\n'); git(dir, ['commit', '--quiet', '-am', 'mine']); }, /is not a Toolkit copy; move it aside/],
  ];
  for (const [name, change, why] of cases) {
    const dir = governedCheckout(t);
    const github = new FakeGitHub(dir);
    change(dir, github);
    github.seed(git(dir, ['rev-parse', 'HEAD']), [github.refs.get('main')], treeOf(dir, 'HEAD'));
    github.refs.set('main', git(dir, ['rev-parse', 'HEAD']));
    // A full Toolkit checkout, so the newer copy is known to be missing whatever this checkout's depth.
    const result = runRefresh(dir, github, name === 'copy from a newer Toolkit' ? unrelatedToolkit(t) : {});
    assert.equal(result.code, 2, name);
    assert.match(result.line, why, `${name}: ${result.line}`);
    assert.deepEqual(github.writes(), [], `${name}: nothing written`);
  }
  // Someone's own work on the refresh branch is never folded in.
  const dir = governedCheckout(t);
  const github = new FakeGitHub(dir);
  const base = github.refs.get('main');
  const tree = github.treeSha({ ...github.filesOf(base), 'src/app.js': 'mine\n' });
  github.commits.set('c'.repeat(40), { tree, parents: [base] });
  github.refs.set(BRANCH, 'c'.repeat(40));
  const result = runRefresh(dir, github);
  assert.equal(result.code, 2);
  assert.match(result.line, /branch toolkit\/refresh-cloud-workflows also changes src\/app\.js; land or remove that work first/);
  assert.deepEqual(github.writes(), []);
  // Nor is someone's own file at a copied workflow's path, or guard settings this run would not carry on;
  // a Toolkit copy there, edited by hand or not, is the refresh's to rewrite.
  const installer = require(path.join(ROOT, 'skills/secure-ci-cd/scripts/install-personal-data-guard.cjs'));
  for (const [file, text, stops] of [
    ['.github/workflows/personal-data-sweep.yml', 'name: ours\n', true],
    ['.github/workflows/personal-data-guard.yml', 'name: ours\n', true],
    ['.github/scripts/personal-data-guard.cjs', '// ours\n', true],
    ['.github/workflows/dependency-auto-merge.yml', 'name: ours\n', true],
    ['.github/personal-data-guard.json', '{"ours":true}\n', true],
    ['.github/scripts/personal-data-guard.cjs', `${installer.vendoredText()}// a hand edit\n`, false],
    ['.github/workflows/personal-data-guard.yml', installer.workflowText('personal-data-guard', 'name: an older check\n'), false],
  ]) {
    const held = new FakeGitHub(dir);
    held.commits.set('d'.repeat(40), { tree: held.treeSha({ ...held.filesOf(base), [file]: text }), parents: [base] });
    held.refs.set(BRANCH, 'd'.repeat(40));
    const outcome = runRefresh(dir, held);
    assert.equal(outcome.code, stops ? 2 : 0, `${file}: ${outcome.line}`);
    if (stops) { assert.ok(outcome.line.includes(`also changes ${file}; land or remove that work first`), outcome.line); assert.deepEqual(held.writes(), [], file); }
  }
});

test('refresh PR: a shallow Toolkit clone that cannot reach a copy\'s commit is told to fetch its history, not to update to main', t => {
  for (const [shallow, why, not] of [[false, /which this Toolkit checkout [^]*update the Toolkit checkout to the latest main first/, /unshallow/], [true, /which this shallow Toolkit checkout \([0-9a-f]{7}\) cannot reach; run git fetch --unshallow origin in the Toolkit checkout, then run this again\.$/, /latest main/]]) {
    const toolkit = unrelatedToolkit(t, { shallow });
    const dir = governedCheckout(t);
    const github = new FakeGitHub(dir);
    const result = runRefresh(dir, github, toolkit);
    assert.equal(result.code, 2, result.line);
    assert.match(result.line, why);
    assert.doesNotMatch(result.line, not);
    assert.deepEqual(github.writes(), [], 'nothing written');
  }
});

test('refresh PR: current copies need no pull request; the command line wires --refresh-pr and refuses it with --check', t => {
  const dir = governedCheckout(t, { pinned: false, vendored: false, baseline: false });
  const github = new FakeGitHub(dir);
  const result = runRefresh(dir, github);
  assert.equal(result.code, 0);
  assert.match(result.line, /^The Toolkit copies in acme\/app are current; no refresh pull request is needed\.$/);
  assert.deepEqual(github.writes(), []);
  const out = [], err = [];
  const io = { out: { write: text => out.push(text) }, err: { write: text => err.push(text) } };
  const stale = governedCheckout(t);
  const fake = new FakeGitHub(stale);
  assert.equal(workflows.main(['--repo', stale, '--refresh-pr'], { ...io, root: ROOT, commit: COMMIT, refresh: () => {}, governance: ENABLED, github: fake.api() }), 0);
  assert.match(out.join(''), /^Opened refresh pull request /);
  assert.equal(workflows.main(['--repo', stale, '--refresh-pr', '--check'], { ...io, root: ROOT, commit: COMMIT, refresh: () => {} }), 2);
  assert.match(err.join(''), /choose one of --check, --refresh-pr and --land-refresh/);
  // Run as a command, the script hands the refresh its own finished exports, never a half-loaded copy.
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-cli-'));
  t.after(() => fs.rmSync(plain, { recursive: true, force: true }));
  git(plain, ['init', '-q']);
  // A plain folder is not governed (not a github.com repository), and that note comes before the
  // Toolkit commit check, so the result is the same wherever this checkout's HEAD is.
  const command = spawnSync(process.execPath, [path.join(ROOT, 'repo/scripts/toolkit-cloud-workflows.cjs'), '--repo', plain, '--refresh-pr'], { cwd: plain, encoding: 'utf8', windowsHide: true });
  assert.equal(command.status, 0, command.stderr);
  assert.equal(command.stdout, 'No refresh pull request: its governance is off, and only governed repositories carry Toolkit copies.\n');
  assert.equal(command.stderr, '');
  // The same for --land-refresh: its land check and copy proof require the script back, which threw
  // "not extensible" before it decided anything when run as a command.
  const landing = spawnSync(process.execPath, [path.join(ROOT, 'repo/scripts/toolkit-cloud-workflows.cjs'), '--repo', plain, '--land-refresh'], { cwd: plain, encoding: 'utf8', windowsHide: true });
  assert.equal(landing.stderr, '');
  assert.equal(landing.status, 1, landing.stdout);
  assert.equal(landing.stdout, 'This repository is not governed, so it carries no Toolkit copies to land.\n');
});

// Red on the parent: a refresh added only the sweep and its gate.
test('refresh PR: a governed repository missing default workflows gets them in one pull request, and a rerun once merged changes nothing', t => {
  const dir = governedCheckout(t, { pinned: false, vendored: false, baseline: false });
  const missing = ['.github/personal-data-guard.json', '.github/scripts/personal-data-guard.cjs', '.github/workflows/dependency-auto-merge.yml', '.github/workflows/personal-data-guard.yml', '.github/workflows/personal-data-sweep.yml'];
  git(dir, ['rm', '--quiet', ...missing]);
  git(dir, ['commit', '--quiet', '-m', 'without two workflows']);
  const github = new FakeGitHub(dir);
  const first = runRefresh(dir, github);
  assert.match(first.line, /^Opened refresh pull request https:\/\/github\.com\/acme\/app\/pull\/1 \(5 files: /, first.line);
  assert.deepEqual(github.diff(github.refs.get('main'), github.refs.get(BRANCH)).map(entry => entry.filename), missing);
  for (const file of missing) assert.ok(github.pulls[0].body.includes(`- \`${file}\`: added`), file);
  assert.match(github.pulls[0].body, /to list what is already here, start \.github\/workflows\/personal-data-sweep\.yml once by hand after the merge/);
  assert.match(runRefresh(dir, github).line, /^Unchanged refresh pull request /);
  assert.equal(github.pulls.length, 1, 'the open pull request is kept, never doubled');
  // Settings someone changed on the open refresh branch stay theirs on a rerun.
  const branch = github.refs.get(BRANCH), own = '{ "schema": "personal-data-guard/v1", "mine": true }\n';
  github.commits.set('d'.repeat(40), { tree: github.treeSha({ ...github.filesOf(branch), [missing[0]]: own }), parents: [branch] });
  github.refs.set(BRANCH, 'd'.repeat(40));
  assert.match(runRefresh(dir, github).line, /^Unchanged refresh pull request /);
  assert.equal(github.filesOf(github.refs.get(BRANCH))[missing[0]], own);
  // Merged: nothing is left to do.
  for (const file of missing) { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), github.filesOf(github.refs.get(BRANCH))[file]); }
  github.advanceMain('README.md', 'App, merged\n');
  github.pulls[0].state = 'closed';
  const done = runRefresh(dir, github);
  assert.equal(done.line, 'The Toolkit copies in acme/app are current; no refresh pull request is needed.');
  assert.equal(github.pulls.length, 1);
});

// The plain-text workflow has no managed header, so a refresh used to add it only when missing: a
// repository kept the older template, whose push to every branch runs the required check twice on one
// commit. Now an exact earlier Toolkit template (pins aside) is brought to the template at the commit;
// a copy that differs from today's only in its pins, and one changed by hand, stay as they are.
// Red before: the older template gave no row.
test('refresh: an older Toolkit plain-text workflow is brought to the template; pin-only and hand-edited copies stay', t => {
  const dir = governedCheckout(t, { pinned: false });
  const template = 'skills/secure-ci-cd/templates/github-actions/plain-text.yml';
  const earlier = spawnSync('git', ['log', '--format=%H', COMMIT, '--', template], { cwd: ROOT, encoding: 'utf8' }).stdout.split('\n').filter(Boolean);
  assert.ok(earlier.length > 1, 'the Toolkit checkout has an earlier template (a full clone)');
  const older = spawnSync('git', ['show', `${earlier[earlier.length - 1]}:${template}`], { cwd: ROOT, encoding: 'utf8' }).stdout;
  assert.match(older, /branches: \['\*\*'\]/, 'the first template ran on a push to every branch');
  const file = path.join(dir, '.github', 'workflows', 'plain-text.yml');
  const rowOf = text => {
    fs.writeFileSync(file, text);
    return refresh.pending({ target: dir, root: ROOT, commit: COMMIT }).rows.find(row => row.file === '.github/workflows/plain-text.yml') || null;
  };
  const bumped = text => text.replace(/actions\/checkout@[0-9a-f]{40}/, `actions/checkout@${'1'.repeat(40)}`);
  for (const text of [older, bumped(older), older.replace(/\n/g, '\r\n')]) {
    const row = rowOf(text);
    assert.ok(row, 'an older template is refreshed');
    assert.deepEqual({ state: row.state, why: row.why, text: row.text }, { state: 'outdated', why: 'plain-text workflow updated to the Toolkit template', text: source(template) });
  }
  assert.equal(rowOf(source(template)), null, 'current');
  assert.equal(rowOf(bumped(source(template))), null, 'a pin Dependabot moved is not a change of template');
  assert.equal(rowOf(older.replace('timeout-minutes: 10', 'timeout-minutes: 20')), null, 'changed by hand: left as it is');
  assert.equal(rowOf(`# mine\n${older}`), null, 'changed by hand: left as it is');
  // G2 round 1 (Low 1): a pin moved off a full commit SHA to a tag or branch is a hand edit, as for the
  // guard's copies, so it stays. Red at 610eace: the older template with `actions/checkout@v4` was rewritten.
  for (const pin of ['v4', 'main', `${'1'.repeat(40)}x`]) {
    const tagged = older.replace(/actions\/checkout@[0-9a-f]{40}[^\n]*/, `actions/checkout@${pin}`);
    assert.notEqual(tagged, older);
    assert.equal(rowOf(tagged), null, `a pin moved to ${pin} is a hand edit: left as it is`);
  }
});

// G2 of the Toolkit's own copies (M1): the governance summary sent a repository missing only its
// plain-text workflow to a refresh pull request that never added it, so the Guards row and its step
// never cleared. With the check's settings and baseline there, the refresh adds the workflow and a
// missing vendored check, and once merged the row is ON; with no baseline it adds nothing, and the
// summary names the plain-text installer instead. Red before: the refresh had nothing to do.
test('refresh PR: a governed repository missing only its plain-text workflow gets it, and the Guards row clears once merged', t => {
  const { settingsOf, CONFORMANT_BRANCH } = require('./support/governance-summary-fixture.cjs');
  const summary = require(path.join(ROOT, 'repo/scripts/toolkit-governance-summary.cjs'));
  const dir = governedCheckout(t, { pinned: false, vendored: false, baseline: false, plainWorkflow: false });
  const put = (file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };
  put('.github/scripts/plain-text-check.cjs', plainText.vendoredText(source('skills/secure-ci-cd/scripts/plain-text-check.cjs')));
  put('.github/plain-text-baseline.json', `${JSON.stringify({ schema: 'toolkit-plain-references-baseline/v2', allowed: [] }, null, 2)}\n`);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '--quiet', '-m', 'every copy but the plain-text workflow']);
  const guards = () => {
    const files = new Set(git(dir, ['ls-tree', '-r', '--name-only', 'HEAD', '--', '.github']).split('\n').filter(Boolean));
    const facts = { plainTextReady: summary.plainTextReady(dir, git(dir, ['rev-parse', 'HEAD'])), repository: REPOSITORY, defaultBranch: 'main', store: { repository: 'acme/TRANSPORT-app', state: 'usable' }, parents: [1], task: { auto_merge: 'off', merge_train: 'off' },
      requiredChecks: ['plain-text'], finish: null, drift: null, files, permissions: { checked: true, app: 'Claude Code', missing: 0, stale: 0 }, app: { variable: 'found', secret: 'found' },
      appCommand: 'x', copies: null, stale: null, controller: { holder: 'ctl' }, settings: settingsOf(CONFORMANT_BRANCH) };
    const result = summary.summaryRows(facts);
    return { row: result.rows.find(row => row.key === 'guards'), step: result.steps.find(step => step.row === 'Guards') };
  };
  assert.match(guards().step.text, /^The plain-text check is missing on the default branch\. Your agent opens Toolkit's refresh pull request, which adds it;/);
  const github = new FakeGitHub(dir);
  const first = runRefresh(dir, github);
  assert.match(first.line, /^Opened refresh pull request https:\/\/github\.com\/acme\/app\/pull\/1 \(1 file: /, first.line);
  assert.deepEqual(github.diff(github.refs.get('main'), github.refs.get(BRANCH)).map(entry => entry.filename), ['.github/workflows/plain-text.yml']);
  assert.ok(github.pulls[0].body.includes('- `.github/workflows/plain-text.yml`: added'), github.pulls[0].body);
  const added = github.filesOf(github.refs.get(BRANCH))['.github/workflows/plain-text.yml'];
  assert.equal(added.replace(/\n+$/, ''), source('skills/secure-ci-cd/templates/github-actions/plain-text.yml').replace(/\n+$/, ''), 'the template at the Toolkit commit');
  // Merged: the row is ON and nothing is left to do.
  github.advanceMain('.github/workflows/plain-text.yml', added);
  const after = guards();
  assert.deepEqual([after.row.status, after.row.recommended, after.step], ['ON', 'A. CURRENT', undefined]);
  github.pulls[0].state = 'closed';
  assert.equal(runRefresh(dir, github).line, 'The Toolkit copies in acme/app are current; no refresh pull request is needed.');
  // With no baseline the refresh adds neither file, and the step names the installer, never the refresh.
  git(dir, ['rm', '--quiet', '.github/workflows/plain-text.yml', '.github/scripts/plain-text-check.cjs', '.github/plain-text-baseline.json']);
  git(dir, ['commit', '--quiet', '-m', 'no baseline']);
  assert.deepEqual(refresh.pending({ target: dir, root: ROOT, commit: COMMIT }).rows.map(row => row.file), []);
  assert.match(guards().step.text, /^The plain-text check is missing on the default branch\. Your agent runs Toolkit's plain-text installer on a branch \(install-plain-text-check\.cjs --workflow, in the secure-ci-cd skill\), which adds it with any settings and starting baseline it lacks, and opens its pull request;/);
  assert.doesNotMatch(guards().step.text, /refresh/);
  // G2 round 2: settings naming a baseline that is not there, beside a default-named one. The refresh
  // reads the baseline the settings name and adds nothing, so the step names the installer, not it.
  const settings = JSON.parse(fs.readFileSync(path.join(dir, '.github/plain-text.json'), 'utf8'));
  put('.github/plain-text.json', `${JSON.stringify({ ...settings, baseline: 'docs/plain-text-baseline.json' }, null, 2)}\n`);
  put('.github/plain-text-baseline.json', `${JSON.stringify({ schema: 'toolkit-plain-references-baseline/v2', allowed: [] }, null, 2)}\n`);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '--quiet', '-m', 'settings name a missing baseline']);
  assert.deepEqual(refresh.pending({ target: dir, root: ROOT, commit: COMMIT }).rows.map(row => row.file), []);
  assert.equal(summary.plainTextReady(dir, git(dir, ['rev-parse', 'HEAD'])), false);
  assert.match(guards().step.text, /^The plain-text check is missing on the default branch\. Your agent runs Toolkit's plain-text installer/);
  // The named baseline in place: the refresh adds both files and the step names it.
  put('docs/plain-text-baseline.json', `${JSON.stringify({ schema: 'toolkit-plain-references-baseline/v2', allowed: [] }, null, 2)}\n`);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '--quiet', '-m', 'the named baseline']);
  assert.equal(summary.plainTextReady(dir, git(dir, ['rev-parse', 'HEAD'])), true);
  assert.deepEqual(refresh.pending({ target: dir, root: ROOT, commit: COMMIT }).rows.map(row => row.file).sort(), ['.github/scripts/plain-text-check.cjs', '.github/workflows/plain-text.yml']);
  assert.match(guards().step.text, /^The plain-text check is missing on the default branch\. Your agent opens Toolkit's refresh pull request/);
});

// The parallel CI shards offer is retired (INT-TK421-1391): a repository still carrying an older
// Toolkit's shard copies (the test shards workflow at the name its list chose, Shard Timings) and its
// shard list gets them removed in the refresh pull request, each with one line saying why. Someone
// else's workflow, even one named for shards, stays.
test('refresh PR: Toolkit-marked shard copies and the shard list left by an older Toolkit are removed, each with why', t => {
  const dir = governedCheckout(t, { pinned: false, vendored: false, baseline: false });
  const mark = id => `# AI-AGENT-TOOLKIT:cloud-workflows:RENDERED ${id} toolkit=${'f'.repeat(40)} sha256=${'0'.repeat(12)} layout=1\nname: ${id}\n`;
  const retired = { '.github/workflows/ci-shards.yml': mark('test-shards'), '.github/workflows/toolkit-shard-timings.yml': mark('shard-timings'), '.github/toolkit-test-shards.json': '{"schema":"toolkit-test-shards/v2","systems":{}}\n' };
  const kept = { '.github/workflows/my-shards.yml': 'name: my own shards\non: push\n' };
  for (const [file, text] of Object.entries({ ...retired, ...kept })) fs.writeFileSync(path.join(dir, file), text);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '--quiet', '-m', 'an older Toolkit left these']);
  const github = new FakeGitHub(dir);
  const opened = runRefresh(dir, github);
  assert.match(opened.line, /^Opened refresh pull request https:\/\/github\.com\/acme\/app\/pull\/1 \(3 files: /, opened.line);
  assert.deepEqual(github.diff(github.refs.get('main'), github.refs.get(BRANCH)).map(entry => entry.filename), Object.keys(retired).sort());
  const head = github.filesOf(github.refs.get(BRANCH));
  for (const file of Object.keys(retired)) {
    assert.equal(head[file], undefined, `${file} is removed`);
    assert.ok(github.pulls[0].body.includes(`- \`${file}\`: removed: Toolkit no longer sets up CI shards (the CI check-up flags slow CI, and this repository's controller arranges shards in its own CI)`), file);
  }
  assert.equal(head['.github/workflows/my-shards.yml'], kept['.github/workflows/my-shards.yml'], 'a workflow without the marker stays');
  // Merged: nothing is left to do.
  for (const file of Object.keys(retired)) fs.rmSync(path.join(dir, file));
  github.advanceMain('README.md', 'App, merged\n');
  github.pulls[0].state = 'closed';
  assert.equal(runRefresh(dir, github).line, 'The Toolkit copies in acme/app are current; no refresh pull request is needed.');
});

test('refresh PR: an edited guard is brought back, and someone else\'s file in a copied workflow\'s place is left with a note', t => {
  const dir = governedCheckout(t, { pinned: false, vendored: false, baseline: false });
  fs.appendFileSync(path.join(dir, '.github/scripts/personal-data-guard.cjs'), '// mine\n');
  fs.writeFileSync(path.join(dir, '.github/workflows/dependency-auto-merge.yml'), 'name: Mine\non: push\n');
  git(dir, ['commit', '--quiet', '-am', 'local changes']);
  const github = new FakeGitHub(dir);
  assert.match(runRefresh(dir, github).line, /\(1 file: \.github\/scripts\/personal-data-guard\.cjs\)/);
  assert.match(github.pulls[0].body, /`\.github\/scripts\/personal-data-guard\.cjs`: edited by hand, rewritten/);
  assert.match(github.pulls[0].body, /dependency-auto-merge\.yml is not a Toolkit copy, so it is left as it is/);
  assert.equal(github.filesOf(github.refs.get(BRANCH))['.github/workflows/dependency-auto-merge.yml'], 'name: Mine\non: push\n');
});

test('refresh PR: the retired identity setting goes in the same pull request as the new guard script, named, with the owner\'s other settings kept', t => {
  const dir = governedCheckout(t, { pinned: false, vendored: false, baseline: false });
  const installer = require(path.join(ROOT, 'skills/secure-ci-cd/scripts/install-personal-data-guard.cjs'));
  const config = '.github/personal-data-guard.json', script = '.github/scripts/personal-data-guard.cjs';
  const own = { ...JSON.parse(fs.readFileSync(path.join(dir, config), 'utf8')), not_scanned: [{ path: 'a.png', reason: 'artwork' }] };
  fs.writeFileSync(path.join(dir, config), `${JSON.stringify({ ...own, identity: 'included' }, null, 2)}\n`);
  fs.writeFileSync(path.join(dir, script), installer.vendoredText('#!/usr/bin/env node\n// older\n'));
  git(dir, ['commit', '--quiet', '-am', 'an older guard']);
  const github = new FakeGitHub(dir);
  assert.match(runRefresh(dir, github).line, /\(2 files: \.github\/scripts\/personal-data-guard\.cjs, \.github\/personal-data-guard\.json\)/);
  assert.match(github.pulls[0].body, /`\.github\/personal-data-guard\.json`: the retired identity setting, which no guard reads any more, taken out/);
  assert.deepEqual(JSON.parse(github.filesOf(github.refs.get(BRANCH))[config]), own);
  // A rerun with the branch already there changes nothing, and settings someone added on it stay.
  assert.match(runRefresh(dir, github).line, /^Unchanged refresh pull request /);
  const branch = github.refs.get(BRANCH), mine = { ...own, identity: 'included', mine: true };
  github.commits.set('e'.repeat(40), { tree: github.treeSha({ ...github.filesOf(branch), [config]: `${JSON.stringify(mine, null, 2)}\n` }), parents: [branch] });
  github.refs.set(BRANCH, 'e'.repeat(40));
  runRefresh(dir, github);
  assert.deepEqual(JSON.parse(github.filesOf(github.refs.get(BRANCH))[config]), { ...own, mine: true });
});

// The command once had no test past the commit check without an injected commit (a change that handed
// the raw option to the file step went unseen), and none that a refused refresh goes to stderr with exit 2.
test('refresh PR: the command finds its own Toolkit commit, and a refusal goes to stderr with exit 2', t => {
  // A Toolkit checkout whose HEAD is on its origin/main and holds COMMIT, so the copies' own commit is reachable.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-refresh-onmain-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  git(root, ['init', '--quiet', '-b', 'main']);
  fs.writeFileSync(path.join(root, '.git', 'objects', 'info', 'alternates'), `${path.resolve(ROOT, git(ROOT, ['rev-parse', '--git-path', 'objects']))}\n`);
  const head = git(root, ['commit-tree', git(ROOT, ['rev-parse', 'HEAD^{tree}']), '-p', COMMIT, '-m', 'on main']);
  git(root, ['update-ref', 'refs/heads/main', head]);
  git(root, ['update-ref', 'refs/remotes/origin/main', head]);
  git(root, ['remote', 'add', 'origin', 'https://github.com/weijunswj/ai-agent-toolkit.git']);
  const out = [], err = [];
  const io = { out: { write: text => out.push(text) }, err: { write: text => err.push(text) } };
  const dir = governedCheckout(t);
  const github = new FakeGitHub(dir);
  assert.equal(workflows.main(['--repo', dir, '--refresh-pr'], { ...io, root, refresh: () => {}, governance: ENABLED, github: github.api() }), 0, err.join(''));
  assert.match(out.join(''), /^Opened refresh pull request https:\/\/github\.com\/acme\/app\/pull\/1 \(4 files: /);
  assert.equal(github.pulls[0].body.split('\n').at(-1), `Toolkit commit: ${head}`, 'rendered at the checkout\'s own commit');
  assert.deepEqual(err, []);
  out.length = 0;
  const held = () => ({ ...ENABLED(), governed_effects_hold: true });
  assert.equal(workflows.main(['--repo', dir, '--refresh-pr'], { ...io, root, refresh: () => {}, governance: held, github: new FakeGitHub(dir).api() }), 2);
  assert.deepEqual(out, [], 'nothing on stdout');
  assert.equal(err.join(''), 'No refresh pull request: the merged programme binding could not be read in the last 24 hours; run refresh governance online first.\n');
});
