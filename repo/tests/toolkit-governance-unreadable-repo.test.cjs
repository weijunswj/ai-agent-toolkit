'use strict';

// A repository git cannot read, as a power cut leaves it (.git/config or HEAD zero-filled), is an
// ERROR (rule E1) that names the file and holds governed effects; it never reads as DISABLED with "no
// github.com origin remote", which would switch governed safeguards off. The identity read asks git
// only about config lines it cannot place itself, and an unanswered git counts as refused.
const { assert, childProcess, fs, os, path, test, scripts, gate, governance, claudeHook, scratch, gitRepo, stateOf } = require('./toolkit-governance-gate-support.cjs');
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

test('E1: a HEAD is damaged exactly where git no longer opens the repository; a missing HEAD is left as before', (t) => {
  const ctx = scratch(t);
  const repo = configRepo(ctx.root, 'heads', withOrigin());
  fs.mkdirSync(path.join(repo, '.git', 'objects'));
  fs.mkdirSync(path.join(repo, '.git', 'refs'));
  const head = path.join(repo, '.git', 'HEAD');
  // Git opens these (validate_headref: `ref:`, any whitespace and `refs/`, or a leading object id in
  // either case with anything after it, read from the first 255 bytes).
  const readable = ['ref: refs/heads/main\n', 'ref: refs/heads/main', 'ref:refs/heads/feature/x\r\n', 'ref:\r\n refs/heads/x\n', `${'a'.repeat(40)}\n`, `${'b'.repeat(64)}\n`,
    'ref: refs/heads/.invalid\n', `${'A'.repeat(40)}\n`, `${'aB'.repeat(20)}`, `${'a'.repeat(40)} and more\n`, 'ref: refs/heads/main\nsecond line\n', 'ref: refs/heads/main\0\n', Buffer.alloc(4097, 0x61)];
  // Git refuses these: it no longer sees a repository here.
  // The last byte git reads is the 255th: `refs/` ending there is seen, one byte later it is cut.
  const padded = spaces => `ref:${' '.repeat(spaces)}refs/heads/main\n`;
  readable.push(padded(255 - 'ref:refs/'.length));
  const damaged = [padded(256 - 'ref:refs/'.length), '', 'ref: heads/main\n', 'refs/heads/main\n', `${'a'.repeat(39)}\n`, `${'a'.repeat(39)}\0${'a'.repeat(9)}\n`, 'ref:\0refs/heads/main\n', `${' '.repeat(255)}ref: refs/heads/main\n`, Buffer.alloc(41)];
  for (const [shapes, want] of [[readable, 0], [damaged, 128]]) for (const text of shapes) {
    fs.writeFileSync(head, text);
    const label = JSON.stringify(String(text).slice(0, 24));
    assert.equal(gitIn(repo, ['rev-parse', '--git-dir']).status, want, `${label}: git's own answer`);
    assert.equal(governance.readIdentity(repo, { runGit: NO_GIT }).reason, want === 0 ? null : 'repository-unreadable', label);
  }
  fs.rmSync(head);
  assert.equal(governance.readIdentity(repo, { runGit: NO_GIT }).valid, true, 'no HEAD at all is left to git, as before');
});

test('E1: a HEAD that is a symbolic link is judged by where it points, as git judges it, not by the file it reaches', (t) => {
  const ctx = scratch(t);
  const repo = configRepo(ctx.root, 'linked-head', withOrigin());
  for (const folder of ['objects', 'refs/heads']) fs.mkdirSync(path.join(repo, '.git', ...folder.split('/')), { recursive: true });
  const head = path.join(repo, '.git', 'HEAD');
  fs.writeFileSync(path.join(repo, '.git', 'elsewhere'), 'ref: refs/heads/main\n');
  for (const [target, reason] of [['refs/heads/main', null], ['elsewhere', 'repository-unreadable']]) {
    fs.rmSync(head, { force: true });
    let linked = true;
    try { fs.symlinkSync(target, head, 'file'); } catch (error) {
      // A Windows account without the right to make links: the file calls answer as they do for a real
      // link there, with the target in backslashes.
      if (process.platform !== 'win32' || error.code !== 'EPERM') throw error;
      linked = false;
      const [lstatSync, readlinkSync] = [fs.lstatSync, fs.readlinkSync];
      t.mock.method(fs, 'lstatSync', (file, ...rest) => (file === head ? { isSymbolicLink: () => true, isFile: () => false } : lstatSync(file, ...rest)));
      t.mock.method(fs, 'readlinkSync', (file, ...rest) => (file === head ? target.replaceAll('/', '\\') : readlinkSync(file, ...rest)));
    }
    if (linked) assert.equal(gitIn(repo, ['rev-parse', '--git-dir']).status, reason === null ? 0 : 128, `${target}: git's own answer`);
    assert.equal(governance.readIdentity(repo, { runGit: NO_GIT }).reason, reason, target);
    t.mock.restoreAll();
  }
});

test('E1: a remote name in another letter case is another remote, also where git lists the config', (t) => {
  const ctx = scratch(t);
  // The carriage return in the first header makes the reader ask git, whose list keeps the name's case.
  const only = configRepo(ctx.root, 'other-case', `[remote\r"Origin"]\n\turl = ${URL}\n`);
  const spy = counted();
  assert.deepEqual([governance.readIdentity(only, spy).reason, spy.calls.length], ['origin-missing', 1]);
  const beside = configRepo(ctx.root, 'both-cases', `[remote\r"Origin"]\n\turl = https://github.com/example-owner/other-repo.git\n[remote "origin"]\n\turl = ${URL}\n`);
  const identity = governance.readIdentity(beside);
  assert.deepEqual([identity.valid, identity.remote?.canonical], [true, CANONICAL]);
});

test('E1: config shapes git reads differently from a line-by-line read take git\'s own answer, so an origin is never dropped or added', (t) => {
  const ctx = scratch(t);
  const OTHER = 'https://github.com/example-owner/other-repo.git';
  const head = '[core]\n\trepositoryformatversion = 0\n';
  // [config text, what git reads: an origin, two origins (DISABLED origin-ambiguous) or a refused file].
  const shapes = {
    'a carriage return before the quoted subsection': [`${head}[remote\r"origin"]\n\turl = ${URL}\n`, 'origin'],
    'a lone carriage return inside the url line': [`${head}[remote "origin"]\n\turl = ${URL}\r # note\n`, 'origin'],
    'two section headers on one line': [`${head}[core][remote "origin"]\n\turl = ${URL}\n`, 'origin'],
    'a comment ending in a backslash does not join the next line': [`${head}[remote "origin"]\n\tpushurl = x # c \\\n\turl = ${URL}\n\turl = ${OTHER}\n`, 'origin-ambiguous'],
    'a comment ending in a backslash after the url': [`${head}[remote "origin"]\n\turl = ${URL}\n\tpushurl = x # c \\\n\turl = ${OTHER}\n`, 'origin-ambiguous'],
    'a second url line holding a lone carriage return': [`${head}[remote "origin"]\n\turl = ${URL}\n\turl = \r${OTHER}\n`, 'origin-ambiguous'],
    'a carriage return between a key and =': [`${head}[remote "origin"]\n\turl\r= ${URL}\n`, 'config-unreadable'],
    'a bare key ending in a backslash before a blank line': [`${head}[remote "origin"]\n\turl = ${URL}\n\tmirror\\\n\n`, 'config-unreadable'],
  };
  Object.entries(shapes).forEach(([name, [text, want]], index) => {
    const repo = configRepo(ctx.root, `shape-${index}`, text);
    const file = path.join(repo, '.git', 'config');
    const listed = gitIn(repo, ['config', '--no-includes', '--file', file, '--list', '-z']);
    const urls = listed.stdout.split('\0').filter(entry => /^remote\.origin\.url(\n|$)/.test(entry));
    assert.equal(listed.status !== 0 ? 'config-unreadable' : urls.length === 1 ? 'origin' : 'origin-ambiguous', want, `${name}: git's own answer`);
    const identity = governance.readIdentity(repo);
    assert.deepEqual([identity.valid ? 'origin' : identity.reason, identity.valid ? identity.remote.canonical : null], [want, want === 'origin' ? CANONICAL : null], name);
  });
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

test('E1 hostile inputs: the reader reads the origin git reads (one, none or two), and config-unreadable only where git refuses the file', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-unreadable-hostile-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  // The families that shape a line of text: YAML documents, GitHub check names and size limits say
  // nothing about git's config grammar, and each case costs a git process.
  const list = hostile.cases(['line-breaks', 'continued-lines', 'quoting', 'indents', 'invisible', 'free-text']);
  let refused = 0;
  // Each shape after the origin's url line, and before the origin's own header (where a line the
  // reader cannot place could take the header with it).
  list.flatMap(shape => [['after', shape, withOrigin('', `${shape.text}\n`)], ['before', shape, withOrigin(`${shape.text}\n`)]]).forEach(([where, shape, text], index) => {
    shape = { ...shape, id: `${shape.id} (${where})` };
    const repo = configRepo(root, `h${index}`, text);
    const file = path.join(repo, '.git', 'config');
    // The real git answers the confirm path; its own exit status is the evidence for an ERROR.
    const answers = [];
    const identity = governance.readIdentity(repo, { runGit: (args, options) => { const run = cache.defaultRunGit(args, options); answers.push({ ...run, args }); return run; } });
    // Git's own origin values, empty ones included (`url =` is a value git keeps). Where the reader
    // already asked git that same question, its answer is reused (one git process per shape).
    const LIST = ['config', '--no-includes', '--file', file, '--list', '-z'];
    const asked = answers.find(run => run.args.join('\0') === LIST.join('\0'));
    const listed = asked ? { status: asked.status, stdout: asked.stdout.toString('utf8') } : gitIn(repo, LIST);
    const urls = listed.status !== 0 ? null : listed.stdout.split('\0').filter(entry => /^remote\.origin\.url(\n|$)/.test(entry)).map(entry => entry.slice('remote.origin.url\n'.length));
    if (identity.valid) {
      assert.deepEqual((urls || []).map(url => validateRemoteIdentity(url).canonical), [identity.remote.canonical], `${shape.id}: git reads the same single origin`);
    } else if (identity.reason === 'origin-missing' || identity.reason === 'origin-ambiguous') {
      assert.ok(urls, `${shape.id}: git reads the file the reader read as ${identity.reason}`);
      const gitReason = urls.length === 0 || (urls.length === 1 && urls[0].trim() === '') ? 'origin-missing' : urls.length > 1 ? 'origin-ambiguous' : 'origin';
      assert.equal(gitReason, identity.reason, `${shape.id}: git reads ${JSON.stringify(urls)}`);
    } else if (identity.reason === 'config-unreadable') {
      refused += 1;
      if (!fs.readFileSync(file).includes(0)) assert.deepEqual([answers.length, answers[0].status !== 0], [1, true], `${shape.id}: no ERROR where git reads the file`);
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

// Every reader that branches on rule E1 says what git cannot read and what comes first, never "off",
// "binding cannot be used" or a step that needs git. Each case fails when its E1 branch is removed.
test('E1 consumers: setup and refresh, check, discovery, takeover, the cloud refresh and the shortened cloud line name the damaged file', async (t) => {
  const ctx = scratch(t);
  const repoRoot = path.resolve(__dirname, '..', '..');
  const { ToolkitGovernanceCli } = require(path.join(scripts, 'toolkit-governance.cjs'));
  const { checkConformance } = require(path.join(scripts, 'toolkit-governance-conformance.cjs'));
  const { GovernanceDiscovery } = require(path.join(scripts, 'toolkit-governance-discovery.cjs'));
  const commands = require(path.join(scripts, 'toolkit-commands.cjs'));
  const cloudRefresh = require(path.join(scripts, 'toolkit-cloud-workflows-refresh.cjs'));
  const never = () => { throw new Error('GitHub is not read for a damaged repository'); };
  const cloud = path.join(ctx.root, 'cloud');
  fs.mkdirSync(cloud);
  for (const [damage, reason] of [['config', 'config-unreadable'], ['HEAD', 'repository-unreadable']]) {
    const repo = enabledRepo(ctx, path.join('cloud', `zero-${damage.toLowerCase()}`));
    zeroFill(path.join(repo, '.git', damage), damage === 'config' ? 49 * 1024 : 41);
    const what = governance.unreadableRepositoryText(reason);
    // setup and refresh (the governance bank): name the file and the `git status` step.
    for (const command of ['setup', 'refresh']) {
      const out = [];
      const err = [];
      const cli = new ToolkitGovernanceCli({ cwd: repo, registryOptions: ctx.options, interactive: false, stdout: { write: text => out.push(text) }, stderr: { write: text => err.push(text) }, refresh: () => ({ refreshed: false, error: reason }) });
      const code = await cli.main([command]);
      assert.deepEqual([code, out.join('')], [2, ''], `${damage} ${command}`);
      assert.equal(err.join(''), `The governance state could not be read: ${what}. \`git status\` names what it cannot read; restore that file from a good copy (a backup, or a fresh clone's). Nothing was written.\n`, `${damage} ${command}`);
    }
    // check: exit 2 with the file named (without its branch, check throws on state.merged.problems).
    const checked = checkConformance(repo, { ...ctx.options, offline: true });
    assert.equal(checked.exit_code, 2, damage);
    assert.deepEqual(checked.findings.map(item => [item.id, item.severity, item.message.includes(what)]), [['STATE_ERROR', 'error', true]], damage);
    // discovery: an error naming the file, never "not on github.com".
    assert.deepEqual(new GovernanceDiscovery({ registryOptions: ctx.options }).discover(repo), { schema: 'toolkit.governance-discovery.v1', state: 'ERROR', rule: 'E1', status: 'error', reason: `${what}; restore it first` });
    // controller takeover: refused with the file named, never "its programme file cannot be used".
    const takeover = commands.phraseContext('controller takeover', { folder: repo, environment: {}, home: ctx.options.home, registryOptions: ctx.options });
    assert.ok(takeover.includes(`\`controller takeover\` found that ${what} in this folder, so governance cannot be read: restore that file from a good copy, then type it again.`), takeover);
    // The cloud workflow refresh: one note, nothing read from GitHub.
    assert.deepEqual(cloudRefresh.refreshPr({ repo, root: repoRoot, governance: target => governance.governanceState(target, ctx.options), github: never }),
      { code: 0, line: 'No refresh pull request: git cannot read it here, and only governed repositories carry Toolkit copies.' });
  }
  // A cloud start whose text must shrink keeps the damaged file in each repository's short line.
  const text = gate.cloudSessionText(cloud, { registryOptions: ctx.options, refreshBinding: () => null, limit: 600 });
  assert.match(text, /\(Shortened to keep this text within the host's session-start limit/);
  for (const [name, reason] of [['zero-config', 'config-unreadable'], ['zero-head', 'repository-unreadable']]) {
    assert.ok(text.includes(`- ${name}: ERROR (${governance.unreadableRepositoryText(reason)}; governed effects hold)`), text);
  }
});

test('E1 session-start note: leftover copies and Toolkit checks in a damaged repository say to restore the damaged file first', (t) => {
  const ctx = scratch(t);
  const repoRoot = path.resolve(__dirname, '..', '..');
  const { runAgentRulesPreflight, formatAgentRulesPreflight } = require(path.join(scripts, 'toolkit-local-bridge.cjs'));
  // A governed repository with a leftover governed-rules copy in AGENTS.md and no plain-text check.
  const repo = gitRepo(ctx, 'note', { block: true });
  seedMerged(repo, 'enable', { registryOptions: ctx.options });
  zeroFill(path.join(repo, '.git', 'config'), 49 * 1024);
  const stateAt = (root) => { const found = governance.governanceState(root, ctx.options); return { state: found.state, reason: found.reason || null, minToolkit: null }; };
  assert.deepEqual(stateAt(repo), { state: 'ERROR', reason: 'config-unreadable', minToolkit: null });
  const result = runAgentRulesPreflight({ hook: true, syncSource: 'codex-plugin' }, { targetRoot: repo, pluginRoot: repoRoot, runningVersion: '3.0.0', state: {}, governanceEnabled: root => ['ENABLED', 'ERROR'].includes(stateAt(root).state), governanceStateAt: stateAt });
  assert.equal(result.governanceError, 'repository-unreadable');
  const note = formatAgentRulesPreflight(result);
  assert.ok(note.includes('Removing them is the owner\'s choice: git cannot read this repository here, so restore its damaged file first (`git status` names it); then `refresh governance` asks about them.'), note);
  assert.ok(note.includes('(.github/scripts/plain-text-check.cjs) are missing or differ from the running Toolkit 3.0.0; git cannot read this repository here, so restore its damaged file first (`git status` names it); then refresh them with repository-agent-rules.'), note);
  assert.doesNotMatch(note, /before this task ends/);
});

// A governed-off repository on main with origin/main known, its config rewritten per case, and the merge
// hold's own answer to a push typed there. Nothing is ever pushed: git is only asked for its push list.
const REAL = 'https://github.com/owner/a.git';
const STORE = 'https://github.com/owner/TRANSPORT-a.git';
const STORE_B = 'https://github.com/owner/TRANSPORT-b.git';
function pushFixture(ctx) {
  const hold = require(path.join(scripts, 'toolkit-merge-hold.cjs'));
  const repo = path.join(ctx.root, 'a');
  fs.mkdirSync(repo);
  for (const args of [['init', '-q', '-b', 'main'], ['remote', 'add', 'origin', REAL]]) assert.equal(childProcess.spawnSync('git', args, { cwd: repo }).status, 0);
  const remotes = path.join(repo, '.git', 'refs', 'remotes', 'origin');
  fs.mkdirSync(remotes, { recursive: true });
  fs.writeFileSync(path.join(remotes, 'main'), `${'6'.repeat(40)}\n`);
  fs.writeFileSync(path.join(remotes, 'HEAD'), 'ref: refs/remotes/origin/main\n');
  require('./toolkit-governed-fixture-support.cjs').recordAbsent(repo, { home: ctx.options.home });
  const config = path.join(repo, '.git', 'config');
  const decide = (words = ['origin', 'main'], cwd = repo) => hold.decide({ cwd, tool_name: 'Bash', tool_input: { command: ['git', 'push', ...words].join(' ') } }, { closureGuard: { checkPullRequest: () => ({ status: 'allowed' }) }, registryOptions: ctx.options, environment: {} });
  return { hold, repo, config, decide, write: text => fs.writeFileSync(config, text), denied: (words) => decide(words)?.deny || '' };
}
const origin = (...lines) => `[core]\n\trepositoryformatversion = 0\n[remote "origin"]\n${lines.map(line => `\t${line}\n`).join('')}`;
// With no git to be found, whatever still passes was decided with no git started.
function withoutGit(ctx, run) {
  const saved = process.env.PATH;
  const empty = path.join(ctx.root, 'no-git');
  fs.mkdirSync(empty, { recursive: true });
  process.env.PATH = empty;
  try { return run(); } finally { process.env.PATH = saved; }
}

test('the default-branch push refusal lifts only when every address git pushes to is an evidence store', (t) => {
  const ctx = scratch(t);
  const { repo, config, decide, denied, write } = pushFixture(ctx);
  // git's own push list for origin, the evidence each case rests on.
  const pushList = () => {
    const run = gitIn(repo, ['remote', 'get-url', '--push', '--all', 'origin']);
    return run.status === 0 ? run.stdout.split('\n').filter(Boolean) : null;
  };
  fs.writeFileSync(path.join(ctx.root, 'rewrite.inc'), `[remote "origin"]\n\tpushurl = ${REAL}\n`);
  const rewrite = (from, key = 'pushInsteadOf') => `[url "${REAL}"]\n\t${key} = ${from}\n`;
  const refused = {
    'a store, then a carriage return, then the real URL': origin(`url = ${STORE}\r# note`, `url = ${REAL}`),
    'a store, then the real URL': origin(`url = ${STORE}`, `url = ${REAL}`),
    'a store with the real push URL': origin(`url = ${STORE}`, `pushurl = ${REAL}`),
    'a store cleared by an empty value, then the real URL': origin(`url = ${STORE}`, 'url =', `url = ${REAL}`),
    'a store rewritten to the real URL for pushes': origin(`url = ${STORE}`) + rewrite(STORE),
    'a store rewritten to the real URL for everything': origin(`url = ${STORE}`) + rewrite(STORE, 'insteadOf'),
    'one of two stores rewritten to the real URL': origin(`url = ${STORE}`, `url = ${STORE_B}`) + rewrite(STORE),
    'a store push URL and the real one': origin(`url = ${STORE}`, `pushurl = ${STORE}`, `pushurl = ${REAL}`),
    'the real push URL in an included file': origin(`url = ${STORE}`) + '[include]\n\tpath = ../../rewrite.inc\n',
    'a store URL filed under another remote behind a carriage return': `[remote "origin"]\n[remote\r"store"]\n\turl = ${STORE}\n[remote "origin"]\n\turl = ${REAL}\n`,
    'a store URL under a header with a carriage return after it': `[remote "origin"]\n[remote "store"]\r # note\n\turl = ${STORE}\n[remote "origin"]\n\turl = ${REAL}\n`,
    'the real URL, then a carriage return, then a store': origin(`url = ${REAL}\r# note`, `url = ${STORE}`),
    'a store URL under two headers on one line': `[remote "origin"][core]\n\turl = ${STORE}\n[remote "origin"]\n\turl = ${REAL}\n`,
    'the real URL beside a store remote': `${origin(`url = ${REAL}`)}[remote "store"]\n\turl = ${STORE}\n`,
    'a URL key with no value, which git refuses': origin(`url = ${STORE}`, 'url'),
    'a URL key with no value under another remote, which git refuses too': `${origin(`url = ${STORE}`)}[remote "other"]\n\turl\n`,
  };
  for (const [name, text] of Object.entries(refused)) {
    write(text);
    const list = pushList();
    assert.ok(list === null || list.includes(REAL), `${name}: git pushes to the real repository, or refuses the file: ${list}`);
    assert.match(denied(), /default branch `main`/, name);
  }
  // Every address here is a store, whichever line it came from.
  const allowed = {
    'one store': origin(`url = ${STORE}`),
    'two stores': origin(`url = ${STORE}`, `url = ${STORE_B}`),
    'the real URL with only store push URLs': origin(`url = ${REAL}`, `pushurl = ${STORE}`, `pushurl = ${STORE_B}`),
    'the real URL cleared by an empty value, then a store': origin(`url = ${REAL}`, 'url =', `url = ${STORE}`),
    'a store rewritten to its SSH address': `${origin(`url = ${STORE}`)}[url "git@github.com:"]\n\tpushInsteadOf = https://github.com/\n`,
    'a store with a carriage return before a comment': origin(`url = ${STORE}\r# note`),
    'a store under a header with a carriage return': `[core]\r\n\tbare = false\n[remote\r"origin"]\n\turl = ${STORE}\n`,
  };
  for (const [name, text] of Object.entries(allowed)) {
    write(text);
    assert.ok(pushList()?.length > 0 && pushList().every(url => /TRANSPORT-[ab]\.git$/.test(url)), `${name}: git pushes only to stores`);
    assert.equal(decide(), null, name);
  }
  // A linked worktree's own settings count too: git reads config.worktree after the shared file.
  write(`${origin(`url = ${STORE}`)}[extensions]\n\tworktreeConfig = true\n`);
  assert.equal(decide(), null, 'worktree settings on, none set');
  // Each linked worktree has its own config.worktree, and neither checkout reads the other's.
  const linked = path.join(ctx.root, 'linked');
  for (const args of [['commit', '--quiet', '--allow-empty', '-m', 'base'], ['worktree', 'add', '--quiet', '-b', 'lane', linked]]) assert.equal(gitIn(repo, args).status, 0);
  const own = path.join(path.dirname(config), 'config.worktree');
  const inLinked = () => decide(['origin', 'HEAD:main'], linked);
  fs.writeFileSync(own, `[remote "origin"]\n\tpushurl = ${REAL}\n`);
  assert.deepEqual(pushList(), [REAL]);
  assert.match(denied(), /default branch `main`/, 'the real push URL in config.worktree');
  assert.equal(inLinked(), null, 'the main checkout\'s own setting is not the linked worktree\'s');
  fs.renameSync(own, path.join(path.dirname(config), 'worktrees', 'linked', 'config.worktree'));
  assert.match(inLinked()?.deny || '', /default branch `main`/, 'the linked worktree\'s own real push URL');
  assert.equal(decide(), null, 'the linked worktree\'s own setting is not the main checkout\'s');
});

test('one hook call asks git once for where its pushes go, and its time limit is the whole command\'s', (t) => {
  const ctx = scratch(t);
  const { hold, repo, write } = pushFixture(ctx);
  const trace = path.join(ctx.root, 'git-starts.txt');
  // Every git start of a run that reads where a push goes, from git's own trace.
  const starts = (run) => {
    fs.writeFileSync(trace, '');
    const before = process.env.GIT_TRACE;
    process.env.GIT_TRACE = trace;
    try { run(); } finally { if (before === undefined) delete process.env.GIT_TRACE; else process.env.GIT_TRACE = before; }
    return (fs.readFileSync(trace, 'utf8').match(/built-in: git (?:config --list -z|remote get-url --push)/g) || []).length;
  };
  fs.writeFileSync(path.join(ctx.root, 'plain.inc'), '[core]\n\tbare = false\n');
  // An include, so git lists the settings, and a rewrite, so git gives the addresses: two starts.
  write(`${origin(`url = ${STORE}`)}[include]\n\tpath = ../../plain.inc\n[url "git@github.com:"]\n\tpushInsteadOf = https://github.com/\n`);
  const closureGuard = { checkPullRequest: () => ({ status: 'allowed' }) };
  const input = { cwd: repo, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git push origin \\\n  main' } };
  const claude = () => assert.equal(claudeHook.respond('PreToolUse', input, { registryOptions: ctx.options, environment: {}, closureGuard })?.hookSpecificOutput?.permissionDecision, undefined);
  assert.equal(starts(claude), 2, 'both passes of the Claude hook');
  // Both passes as the Codex hook runs them: one shared record, no shell named.
  const codex = () => { const scopeProofs = new Map(); for (const consume of [false, true]) assert.equal(hold.decide(input, { host: 'codex', consume, scopeProofs, closureGuard, registryOptions: ctx.options, environment: {} }), null); };
  assert.equal(starts(codex), 2, 'both passes of the Codex hook');

  // Three reads are needed here: the settings and two remotes. At 6 s each the third gets no time.
  write(`${origin(`url = ${STORE}`)}[remote "second"]\n\turl = ${STORE_B}\n[include]\n\tpath = ../../plain.inc\n[url "git@github.com:"]\n\tpushInsteadOf = https://github.com/\n`);
  const second = path.join(repo, '.git', 'refs', 'remotes', 'second');
  fs.mkdirSync(second, { recursive: true });
  fs.writeFileSync(path.join(second, 'main'), `${'6'.repeat(40)}\n`);
  const both = { ...input, tool_input: { command: 'git push origin main && git push second main' } };
  const timed = (step) => {
    let clock = 0;
    t.mock.method(globalThis.performance, 'now', () => (clock += step));
    let answer;
    const count = starts(() => { answer = hold.decide(both, { deadline: Infinity, closureGuard, registryOptions: ctx.options, environment: {} }); });
    t.mock.restoreAll();
    return { answer, count };
  };
  assert.deepEqual(timed(1000), { answer: null, count: 3 });
  const slow = timed(6000);
  assert.equal(slow.count, 2, 'no third start once the time is spent');
  assert.match(slow.answer.deny, /default branch `main`.*git did not answer in time, or could not be started/);
});

test('the default-branch push refusal follows the remote git picks: its push default, --repo, a remote group or a URL that names a remote', (t) => {
  const ctx = scratch(t);
  const { decide, denied, write } = pushFixture(ctx);
  const both = `${origin(`url = ${STORE}`)}[remote "real"]\n\turl = ${REAL}\n`;
  const refused = [
    ['remote.pushDefault', both + '[remote]\n\tpushDefault = real\n', []],
    ['branch.main.pushRemote', both + '[branch "main"]\n\tremote = origin\n\tpushRemote = real\n', []],
    ['branch.main.remote', both + '[branch "main"]\n\tremote = real\n', []],
    ['--repo=', both, ['--repo=real', '--all']],
    ['--repo', both, ['--repo', 'real', '--all']],
    ['a group named like the store remote', both + '[remotes]\n\torigin = real\n', ['origin', 'main']],
    ['a store URL that names a remote with the real URL', `${both}[remote "${STORE}"]\n\turl = ${REAL}\n`, [STORE, 'main']],
    ['pushRemote before pushDefault', both + '[remote]\n\tpushDefault = origin\n[branch "main"]\n\tpushRemote = real\n', []],
    ['the last of two push defaults', both + '[remote]\n\tpushDefault = origin\n\tpushDefault = real\n', []],
    ['a group written with a subsection', both + `[remote "team.all"]\n\turl = ${STORE}\n[remotes "team"]\n\tall = real\n[remote]\n\tpushDefault = team.all\n`, []],
    // Stricter than git, which reads a group's name in small letters and the remote's as written.
    ['a group in another letter case', both + `[remote "Team"]\n\turl = ${STORE}\n[remotes]\n\tteam = real\n[remote]\n\tpushDefault = Team\n`, []],
    ['a typed remote before --repo', `${origin(`url = ${REAL}`)}[remote "store"]\n\turl = ${STORE}\n`, ['--repo=store', 'origin', 'main']],
    ['a store under the remote\'s name in another letter case', `${origin(`url = ${REAL}`)}[remote "Origin"]\n\tpushurl = ${STORE}\n`, ['origin', 'main']],
    // Stricter than git, which would push only to the store: Toolkit reads the default branch from origin.
    ['a store push default beside a real origin', `${origin(`url = ${REAL}`)}[remote "store"]\n\turl = ${STORE}\n[remote]\n\tpushDefault = store\n`, []],
    ['a store URL rewritten to the real one', `${both}[url "${REAL}"]\n\tpushInsteadOf = ${STORE}\n`, [STORE, 'main']],
  ];
  for (const [name, text, words] of refused) {
    write(text);
    assert.match(denied(words), /default branch `main`/, name);
  }
  const allowed = [
    ['no remote named', both, []],
    ['a branch that follows origin', both + '[branch "main"]\n\tremote = origin\n', []],
    ['another branch that follows the real remote', both + '[branch "work"]\n\tremote = real\n', []],
    ['--repo=origin', both, ['--repo=origin', '--all']],
    ['a typed remote before --repo', both, ['--repo=real', 'origin', 'main']],
    ['pushRemote before pushDefault', both + '[remote]\n\tpushDefault = real\n[branch "main"]\n\tpushRemote = origin\n', []],
    ['the last of two push defaults', both + '[remote]\n\tpushDefault = real\n\tpushDefault = origin\n', []],
    ['a store URL', both, [STORE, 'main']],
  ];
  for (const [name, text, words] of allowed) {
    write(text);
    assert.equal(decide(words), null, name);
  }
});

test('the default-branch push refusal starts no git for a plain config, and stays with a plain reason when git gives no answer', (t) => {
  const ctx = scratch(t);
  const { decide, denied, write } = pushFixture(ctx);
  write(origin(`url = ${STORE}`, 'fetch = +refs/heads/*:refs/remotes/origin/*') + '[branch "main"]\n\tremote = origin\n\tmerge = refs/heads/main\n');
  withoutGit(ctx, () => {
    assert.equal(decide(), null, 'one store URL');
    assert.equal(decide([]), null, 'one store URL, no remote named');
  });
  write(origin(`url = ${REAL}`));
  withoutGit(ctx, () => {
    assert.match(denied(), /default branch `main`/);
    assert.doesNotMatch(denied(), /git did not answer/);
  });
  // Any of these needs git: a store there passes with git, and is refused, saying why, without it.
  for (const text of [origin(`url = ${STORE}\r# note`), `${origin(`url = ${STORE}`)}[extensions]\n\tworktreeConfig = true\n`, `${origin(`url = ${STORE}`)}[url "git@github.com:"]\n\tpushInsteadOf = https://github.com/\n`]) {
    write(text);
    assert.equal(decide(), null, text);
    withoutGit(ctx, () => assert.match(denied(), /default branch `main`.*git did not answer in time, or could not be started/, text));
  }
});

test('a store only the governance binding names passes by its own address, spelled any way, and no other', (t) => {
  const ctx = scratch(t);
  const { decide, denied, write } = pushFixture(ctx);
  const evidence = 'https://github.com/owner/evidence.git';
  write(origin(`url = ${evidence}`));
  assert.match(denied(), /default branch `main`/, 'not a store before the binding is cached');
  // The governed repository whose merged binding names the store.
  const governed = path.join(ctx.root, 'governed');
  fs.mkdirSync(path.join(governed, '.git'), { recursive: true });
  fs.writeFileSync(path.join(governed, '.git', 'config'), origin('url = https://github.com/owner/governed.git'));
  const binding = JSON.stringify({ schema: 'toolkit.programme-binding.v1', repository: 'owner/governed', parent_issue: 1, record_prefix: 'INT-G', writer_prefix: 'G', store: { kind: 'github', repository: 'owner/evidence', branch: 'main', path: 'state/' }, required_checks: ['validate'] });
  require('./toolkit-governed-fixture-support.cjs').recordMerged(governed, { registryPath: ctx.options.registryPath, text: binding });
  assert.equal(decide(), null, 'the store itself');
  write(origin(`url = ${evidence}`, 'pushurl = git@github.com:owner/evidence.git'));
  assert.equal(decide(), null, 'the same store over SSH');
  // The cached bindings are read only for a push about to be refused, and once for the command.
  const governance = require(path.join(scripts, 'toolkit-governance-state.cjs'));
  const { PushDestinations } = require(path.join(scripts, 'toolkit-push-destinations.cjs'));
  let reads = 0;
  const pushes = new PushDestinations({ ...governance, evidenceStoreRepositories: (options) => { reads += 1; return governance.evidenceStoreRepositories(options); } }, ctx.options);
  write(`${origin(`url = ${STORE}`)}[remote "a"]\n\turl = ${evidence}\n[remote "b"]\n\turl = ${evidence}\n`);
  const target = pushes.target(ctx.root + '/a', 'origin');
  assert.deepEqual([pushes.stores(target, 'origin'), reads], [{ store: true, bound: false }, 0]);
  assert.deepEqual([pushes.stores(target, 'a'), pushes.stores(target, 'b'), reads], [{ store: false, bound: true }, { store: false, bound: true }, 1]);
  for (const extra of [`pushurl = ${REAL}`, `pushurl = ${evidence}`, `url = ${REAL}`]) {
    write(origin(`url = ${evidence}`, extra, ...(extra.includes('evidence') ? [`pushurl = ${REAL}`] : [])));
    assert.match(denied(), /default branch `main`/, extra);
  }
});
