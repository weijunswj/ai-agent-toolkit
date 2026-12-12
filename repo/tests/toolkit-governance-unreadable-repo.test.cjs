'use strict';

// A repository git cannot read, as a power cut leaves it (.git/config or HEAD zero-filled), is an
// ERROR (rule E1) that names the file and holds governed effects; it never reads as DISABLED with "no
// github.com origin remote", which would switch governed safeguards off. The identity read asks git
// only about config lines it cannot place itself, and an unanswered git counts as refused.
const { assert, childProcess, fs, os, path, test, scripts, governance, claudeHook, scratch, gitRepo, stateOf } = require('./toolkit-governance-gate-support.cjs');
const hostile = require('./support/hostile-inputs.cjs');
const { seedMerged } = require('./support/governance-observations.cjs');
const cache = require(path.join(scripts, 'toolkit-governance-binding.cjs'));
const { validateRemoteIdentity } = require(path.join(scripts, 'toolkit-repository-identity.cjs'));

const BOM = String.fromCodePoint(0xfeff);
const URL = 'https://github.com/example-owner/example-repo.git';
const CANONICAL = validateRemoteIdentity(URL).canonical;
const CONFIG_LINE = "Toolkit governance: ERROR for this repository: git cannot read this repository's config file (.git/config), so governance cannot be read here.";
const HEAD_LINE = "Toolkit governance: ERROR for this repository: git cannot read this checkout's HEAD file (HEAD in its git folder), so governance cannot be read here.";
// A git call no row here should make: the identity read decides these from the files alone.
const NO_GIT = () => { throw new Error('no git call expected'); };

function gitIn(cwd, args) {
  return childProcess.spawnSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', windowsHide: true });
}
function enabledRepo(ctx, name) {
  const repo = gitRepo(ctx, name);
  seedMerged(repo, 'enable', { registryOptions: ctx.options });
  return repo;
}
const zeroFill = (file, size) => fs.writeFileSync(file, Buffer.alloc(size));
const held = state => [state.state, state.rule, state.reason, state.governed_effects_hold, state.programme_records_bind];

// A repository whose .git holds this config text (or bytes) and a well-formed HEAD.
function configRepo(root, name, config) {
  const repo = path.join(root, name);
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.git', 'config'), config);
  fs.writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  return repo;
}
const withOrigin = (before = '', after = '') => `[core]\n\trepositoryformatversion = 0\n${before}[remote "origin"]\n\turl = ${URL}\n${after}\tfetch = +refs/heads/*:refs/remotes/origin/*\n`;
// The identity read with every git call counted (the real git runs).
function counted() {
  const calls = [];
  return { calls, runGit: (args, options) => { calls.push(args); return cache.defaultRunGit(args, options); } };
}

test('E1: a zero-filled 49 KB .git/config is an ERROR naming the config, not DISABLED "no origin"; governed effects hold', (t) => {
  const ctx = scratch(t);
  const repo = enabledRepo(ctx, 'zero-config');
  assert.deepEqual(held(stateOf(ctx, repo)), ['ENABLED', 'M1', 'repository-enabled', false, true], 'the control: a good read before the damage');
  zeroFill(path.join(repo, '.git', 'config'), 49 * 1024);
  assert.equal(gitIn(repo, ['status']).status, 128, 'git itself refuses the repository');
  assert.deepEqual(held(stateOf(ctx, repo)), ['ERROR', 'E1', 'config-unreadable', true, false]);
  assert.equal(governance.mergedBindingRead(repo, ctx.options).status, 'unreadable', 'readers such as the merge card hold, never take it as ungoverned');
});

test('E1: a zero-filled HEAD is an ERROR naming HEAD; a linked worktree\'s own HEAD damages only that worktree', (t) => {
  const ctx = scratch(t);
  const repo = enabledRepo(ctx, 'zero-head');
  assert.equal(gitIn(repo, ['commit', '--quiet', '--allow-empty', '-m', 'base']).status, 0);
  const tree = path.join(ctx.root, 'zero-head-tree');
  assert.equal(gitIn(repo, ['worktree', 'add', '--quiet', '-b', 'lane', tree]).status, 0);
  const treeHead = path.join(gitIn(tree, ['rev-parse', '--git-dir']).stdout.trim(), 'HEAD');
  zeroFill(path.isAbsolute(treeHead) ? treeHead : path.join(tree, treeHead), 41);
  assert.deepEqual(held(stateOf(ctx, tree)), ['ERROR', 'E1', 'repository-unreadable', true, false]);
  assert.deepEqual(held(stateOf(ctx, repo)), ['ENABLED', 'M1', 'repository-enabled', false, true], 'the main checkout keeps its own good HEAD');
  zeroFill(path.join(repo, '.git', 'HEAD'), 41);
  assert.deepEqual(held(stateOf(ctx, repo)), ['ERROR', 'E1', 'repository-unreadable', true, false]);
  assert.equal(governance.mergedBindingRead(repo, ctx.options).status, 'unreadable');
});

test('E1: HEAD shapes git reads stay readable; a missing HEAD is left as before', (t) => {
  const ctx = scratch(t);
  const repo = configRepo(ctx.root, 'heads', withOrigin());
  const head = path.join(repo, '.git', 'HEAD');
  for (const text of ['ref: refs/heads/main\n', 'ref: refs/heads/main', 'ref:refs/heads/feature/x\r\n', `${'a'.repeat(40)}\n`, `${'b'.repeat(64)}\n`, 'ref: refs/heads/.invalid\n']) {
    fs.writeFileSync(head, text);
    assert.equal(governance.readIdentity(repo, { runGit: NO_GIT }).valid, true, JSON.stringify(text));
  }
  for (const text of ['', 'ref: heads/main\n', 'refs/heads/main\n', `${'a'.repeat(39)}\n`, 'ref: refs/heads/main\0\n', Buffer.alloc(4097, 0x61)]) {
    fs.writeFileSync(head, text);
    assert.equal(governance.readIdentity(repo, { runGit: NO_GIT }).reason, 'repository-unreadable', JSON.stringify(String(text).slice(0, 20)));
  }
  fs.rmSync(head);
  assert.equal(governance.readIdentity(repo, { runGit: NO_GIT }).valid, true, 'no HEAD at all is left to git, as before');
});

test('E1: damaged configs are config-unreadable; ones git reads stay readable, and git is asked only about lines the reader cannot place', (t) => {
  const ctx = scratch(t);
  const damaged = {
    'nul in the url': withOrigin().replace(URL, `${URL}\0`),
    'cut-off header': `${withOrigin()}[remote "upstream`,
    'binary without nul': Buffer.from(Array.from({ length: 512 }, (_, index) => 0x80 + (index % 0x7f))),
    'utf-16 text': Buffer.from(`${BOM}${withOrigin()}`, 'utf16le'),
    'key with a colon': withOrigin('', '\tid: x\n'),
    'unclosed quote': withOrigin('', '\tpushurl = "abc\n'),
    'unknown escape': withOrigin('', '\tpushurl = a\\qb\n'),
    'bare key then comment': withOrigin('', '\tmirror # note\n'),
    'section name with a space': `[ remote "origin" ]\n\turl = ${URL}\n`,
  };
  for (const [name, text] of Object.entries(damaged)) {
    const repo = configRepo(ctx.root, `bad-${Object.keys(damaged).indexOf(name)}`, text);
    assert.equal(governance.readIdentity(repo).reason, 'config-unreadable', name);
    // A NUL byte is damage even where git reads around it (it cuts the value short there).
    if (!Buffer.from(text).includes(0)) assert.notEqual(gitIn(repo, ['config', '--no-includes', '--file', path.join(repo, '.git', 'config'), '--list']).status, 0, `${name}: git refuses it too`);
  }
  const readable = {
    'crlf': withOrigin().replace(/\n/g, '\r\n'),
    'no final newline': withOrigin().replace(/\n$/, ''),
    'comments': `# top\n; also\n${withOrigin('\t# inside\n', '\t; after # x\n')}`,
    'continuation': withOrigin('', '\tpushurl = https://github.com/example-owner/\\\nexample-repo.git\n'),
    'includeIf section': `[includeIf "gitdir:~/work/"]\n\tpath = work.inc\n${withOrigin()}`,
    'legacy dotted section': `[remote.origin]\n\turl = ${URL}\n`,
    'byte order mark': `${BOM}${withOrigin()}`,
    'tab before subsection': `[remote\t"origin"]\n\turl = ${URL}\n`,
    'header with a variable': `[core] bare = false\n[remote "origin"] url = ${URL}\n`,
    'quoted hash': withOrigin('', '\tpushurl = "a#b"\n'),
    'escaped quote and tab': withOrigin('', '\tpushurl = "a\\"b\\tc"\n'),
  };
  for (const [name, text] of Object.entries(readable)) {
    const repo = configRepo(ctx.root, `good-${Object.keys(readable).indexOf(name)}`, text);
    const identity = governance.readIdentity(repo, { runGit: NO_GIT });
    assert.deepEqual([identity.valid, identity.remote?.canonical], [true, CANONICAL], name);
  }
  // A line this reader cannot place that git reads: git is asked once, and the config stays readable.
  const odd = configRepo(ctx.root, 'odd', `${withOrigin()}\tpushurl = a\\`);
  const spy = counted();
  assert.deepEqual([governance.readIdentity(odd, spy).valid, spy.calls.length], [true, 1]);
  assert.deepEqual(spy.calls[0].slice(0, 3), ['config', '--no-includes', '--file']);
});

test('E1: a git that cannot be started or answers nothing on the confirm path counts as refused (fail closed)', (t) => {
  const ctx = scratch(t);
  const odd = configRepo(ctx.root, 'odd', `${withOrigin()}\tpushurl = a\\`);
  assert.equal(governance.readIdentity(odd, { runGit: () => ({ status: null, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) }) }).reason, 'config-unreadable');
  assert.equal(governance.readIdentity(odd, { runGit: () => { throw new Error('spawn failed'); } }).reason, 'config-unreadable');
  assert.equal(governance.readIdentity(odd, { runGit: () => ({ status: 1, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) }) }).reason, 'config-unreadable');
});

test('E1 hostile inputs: an origin the reader accepts is the one git reads, and config-unreadable only where git refuses the file', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-unreadable-hostile-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  // The families that shape a line of text: YAML documents, GitHub check names and size limits say
  // nothing about git's config grammar, and each case costs a git process.
  const list = hostile.cases(['line-breaks', 'continued-lines', 'quoting', 'indents', 'invisible', 'free-text']);
  let refused = 0;
  list.forEach((shape, index) => {
    const repo = configRepo(root, `h${index}`, withOrigin('', `${shape.text}\n`));
    const file = path.join(repo, '.git', 'config');
    // The real git answers the confirm path; its own exit status is the evidence for an ERROR.
    const answers = [];
    const identity = governance.readIdentity(repo, { runGit: (args, options) => { const run = cache.defaultRunGit(args, options); answers.push(run.status); return run; } });
    if (identity.valid) {
      const read = gitIn(repo, ['config', '--no-includes', '--file', file, '--get-all', 'remote.origin.url']);
      const urls = read.status === 0 ? read.stdout.split('\n').filter(Boolean) : [];
      assert.deepEqual(urls.map(url => validateRemoteIdentity(url).canonical), [identity.remote.canonical], `${shape.id}: git reads the same single origin`);
    } else if (identity.reason === 'config-unreadable') {
      refused += 1;
      if (!fs.readFileSync(file).includes(0)) assert.deepEqual([answers.length, answers[0] !== 0], [1, true], `${shape.id}: no ERROR where git reads the file`);
    }
  });
  assert.ok(refused > 0, 'some hostile shapes are lines git refuses');
});

test('E1: the refresh names the cause, the session-start line says the config is unreadable, and status reports ERROR with exit 2', async (t) => {
  const ctx = scratch(t);
  const { ToolkitGovernanceCli } = require(path.join(scripts, 'toolkit-governance.cjs'));
  const refreshOf = cwd => governance.refreshMergedBinding(cwd, ctx.options, { runGit: NO_GIT });
  const start = repo => claudeHook.respond('SessionStart', { cwd: repo, session_id: 's1', source: 'startup' },
    { registryOptions: ctx.options, environment: {}, refreshBinding: refreshOf }).hookSpecificOutput.additionalContext;
  const status = async (repo, json) => {
    const out = [];
    const cli = new ToolkitGovernanceCli({ cwd: repo, registryOptions: ctx.options, interactive: false, stdout: { write: text => out.push(text) }, stderr: { write: () => {} }, refresh: refreshOf });
    const code = await cli.main(json ? ['status', '--json'] : ['status']);
    return { code, out: json ? JSON.parse(out.join('')) : out.join('') };
  };
  for (const [damage, reason, line] of [['config', 'config-unreadable', CONFIG_LINE], ['HEAD', 'repository-unreadable', HEAD_LINE]]) {
    const repo = enabledRepo(ctx, `start-${damage}`);
    zeroFill(path.join(repo, '.git', damage), damage === 'config' ? 49 * 1024 : 41);
    assert.deepEqual(refreshOf(repo), { refreshed: false, error: reason });
    const context = start(repo);
    assert.ok(context.includes(line), context.slice(0, 300));
    assert.doesNotMatch(context, /no github\.com origin remote|Toolkit governance: DISABLED|Toolkit governance: ENABLED/);
    const json = await status(repo, true);
    assert.deepEqual([json.code, json.out.state, json.out.rule, json.out.reason, json.out.refresh?.reason], [2, 'ERROR', 'E1', reason, reason]);
    const text = await status(repo, false);
    assert.equal(text.code, 2);
    assert.match(text.out, new RegExp(`^Problem: ${governance.unreadableRepositoryText(reason).replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')} \\(${reason}\\)\\.`, 'm'));
    assert.doesNotMatch(text.out, /binding merged on the default branch cannot be used/);
  }
});

test('E1: GitHub-settings readers call a damaged repository unverified, never "not a GitHub repository"', (t) => {
  const ctx = scratch(t);
  const repo = enabledRepo(ctx, 'readers');
  zeroFill(path.join(repo, '.git', 'config'), 49 * 1024);
  const protection = require(path.join(scripts, 'toolkit-governance-protection.cjs'));
  const security = require(path.join(scripts, 'toolkit-governance-security.cjs'));
  const ruleset = require(path.join(scripts, 'toolkit-governance-ruleset.cjs'));
  const never = () => { throw new Error('GitHub is not read for a damaged repository'); };
  assert.deepEqual([protection.defaultBranchProtection(repo, { requiredChecks: ['validate'], reader: never }).status, protection.defaultBranchProtection(repo, { requiredChecks: ['validate'], reader: never }).reason], ['unverified', 'identity-unreadable']);
  assert.equal(security.dependencySecurity(repo, { reader: never }).status, 'unverified');
  assert.equal(ruleset.noForcePushRuleset(repo, { reader: never }).status, 'unverified');
});

test('E1 refresh: a zero-filled HEAD makes the default-branch read say repository-unreadable, never remote-redirected', (t) => {
  const ctx = scratch(t);
  const repo = gitRepo(ctx, 'read-head');
  const hooksDir = path.join(ctx.root, 'no-hooks');
  fs.mkdirSync(hooksDir);
  zeroFill(path.join(repo, '.git', 'HEAD'), 41);
  assert.deepEqual(cache.readDefaultBranchBinding(repo, { expectedRemote: CANONICAL, hooksDir, environment: process.env }), { status: 'unknown', error: 'repository-unreadable' });
  // A healthy repository whose origin resolves to an address that cannot be read is still a redirect.
  const stub = (answers) => args => answers[args.join(' ')] || { status: 0, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) };
  const ok = text => ({ status: 0, stdout: Buffer.from(text), stderr: Buffer.alloc(0) });
  assert.deepEqual(cache.readDefaultBranchBinding(repo, { expectedRemote: CANONICAL, hooksDir, environment: {}, runGit: stub({ 'ls-remote --get-url origin': ok('not a url\n'), 'rev-parse --git-dir': ok('.git\n') }) }),
    { status: 'unknown', error: 'remote-redirected' });
  assert.equal(cache.refreshCause('repository-unreadable'), 'git could not open this repository here');
});
