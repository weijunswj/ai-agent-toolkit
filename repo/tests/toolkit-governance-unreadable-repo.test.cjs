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
  const damaged = ['', 'ref: heads/main\n', 'refs/heads/main\n', `${'a'.repeat(39)}\n`, `${'a'.repeat(39)}\0${'a'.repeat(9)}\n`, 'ref:\0refs/heads/main\n', `${' '.repeat(255)}ref: refs/heads/main\n`, Buffer.alloc(41)];
  for (const [shapes, want] of [[readable, 0], [damaged, 128]]) for (const text of shapes) {
    fs.writeFileSync(head, text);
    const label = JSON.stringify(String(text).slice(0, 24));
    assert.equal(gitIn(repo, ['rev-parse', '--git-dir']).status, want, `${label}: git's own answer`);
    assert.equal(governance.readIdentity(repo, { runGit: NO_GIT }).reason, want === 0 ? null : 'repository-unreadable', label);
  }
  fs.rmSync(head);
  assert.equal(governance.readIdentity(repo, { runGit: NO_GIT }).valid, true, 'no HEAD at all is left to git, as before');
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

test('the default-branch push refusal reads the remote URL as git does, so a store URL git files elsewhere never lifts it', (t) => {
  const ctx = scratch(t);
  const hold = require(path.join(scripts, 'toolkit-merge-hold.cjs'));
  const real = 'https://github.com/owner/a.git';
  const store = 'https://github.com/owner/TRANSPORT-a.git';
  const repo = path.join(ctx.root, 'a');
  fs.mkdirSync(repo);
  for (const args of [['init', '-q', '-b', 'main'], ['remote', 'add', 'origin', real]]) assert.equal(childProcess.spawnSync('git', args, { cwd: repo }).status, 0);
  const remotes = path.join(repo, '.git', 'refs', 'remotes', 'origin');
  fs.mkdirSync(remotes, { recursive: true });
  fs.writeFileSync(path.join(remotes, 'main'), `${'6'.repeat(40)}\n`);
  fs.writeFileSync(path.join(remotes, 'HEAD'), 'ref: refs/remotes/origin/main\n');
  require('./toolkit-governed-fixture-support.cjs').recordAbsent(repo, { home: ctx.options.home });
  const config = path.join(repo, '.git', 'config');
  const command = ['git', 'push', 'origin', 'main'].join(' ');
  const decide = () => hold.decide({ cwd: repo, tool_name: 'Bash', tool_input: { command } }, { closureGuard: { checkPullRequest: () => ({ status: 'allowed' }) }, registryOptions: ctx.options, environment: {} });
  const firstUrl = () => {
    const run = childProcess.spawnSync('git', ['config', '--file', config, '--get-all', 'remote.origin.url'], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    return run.stdout.split('\n')[0];
  };
  // Each config gives origin the real URL first as git reads it, while a line-by-line reader could
  // file the store URL under origin first; the last is a clean control.
  const refused = [
    `[remote "origin"]\n[remote\r"store"]\n\turl = ${store}\n[remote "origin"]\n\turl = ${real}\n`,
    `[remote "origin"]\n[remote "store"]\r # note\n\turl = ${store}\n[remote "origin"]\n\turl = ${real}\n`,
    `[remote "origin"]\n\turl = ${real}\r# note\n\turl = ${store}\n`,
    `[remote "origin"][core]\n\turl = ${store}\n[remote "origin"]\n\turl = ${real}\n`,
    `[remote "origin"]\n\turl = ${real}\n[remote "store"]\n\turl = ${store}\n`,
  ];
  // Origin's first URL as git reads it is a store, beside a line the reader cannot place.
  const allowed = [
    `[remote "origin"]\n\turl = ${store}\r# note\n\turl = ${real}\n`,
    `[core]\r\n\tbare = false\n[remote\r"origin"]\n\turl = ${store}\n`,
  ];
  for (const text of refused) {
    fs.writeFileSync(config, text);
    assert.equal(firstUrl(), real, JSON.stringify(text));
    assert.match(decide()?.deny || '', /default branch `main`/, JSON.stringify(text));
  }
  for (const text of allowed) {
    fs.writeFileSync(config, text);
    assert.equal(firstUrl(), store, JSON.stringify(text));
    assert.equal(decide(), null, JSON.stringify(text));
  }
});
