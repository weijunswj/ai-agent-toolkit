'use strict';

// toolkit permissions: the paste-once blocks. Every printed line comes from the table, every
// subcommand is classified, no line holds a never class, hostile paths are refused, and the
// command has no way to write a file.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const permissions = require('../scripts/toolkit-permissions.cjs');
const hostile = require('./support/hostile-inputs.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const source = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const listIn = (text, pattern) => JSON.parse(`[${pattern.exec(text)[1].replace(/'/g, '"').replace(/\s+/g, ' ')}]`);

// The fake Linux computer keeps Toolkit here; reads under it are answered from this checkout, so the
// tests behave the same on a Windows runner.
const TK = '/opt/toolkit';
const slashed = file => String(file).replace(/\\/g, '/');
const hostFs = { ...fs, existsSync: file => (slashed(file).startsWith(`${TK}/`) ? fs.existsSync(path.join(ROOT, slashed(file).slice(TK.length + 1))) : fs.existsSync(file)) };

// A fake computer: hub state naming a managed checkout, optionally with Claude Code running Toolkit
// from it. Reads go to the real files under a temp home; nothing here is the owner's.
function computer(t, { managed = TK, claude = true, platform = 'linux' } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-perm-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.mkdirSync(path.join(home, '.ai-agent-toolkit', 'current'), { recursive: true });
  fs.writeFileSync(path.join(home, '.ai-agent-toolkit', 'current', 'state.json'), JSON.stringify({ repo_path: managed }));
  if (claude) {
    fs.mkdirSync(path.join(home, '.claude', 'plugins'), { recursive: true });
    fs.writeFileSync(path.join(home, '.claude', 'plugins', 'known_marketplaces.json'), JSON.stringify({ 'ai-agent-toolkit-local': { source: { source: 'directory', path: ROOT } } }));
    fs.writeFileSync(path.join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'ai-agent-toolkit@ai-agent-toolkit-local': [{ scope: 'user' }] } }));
  }
  return { home, platform, environment: {}, cwd: '/work/repo', fs: hostFs };
}
// A fake Git that answers for one governed repository.
function fakeGit({ root = '/work/repo' } = {}) {
  return (cmd, args) => {
    const rest = args.slice(2).join(' ');
    if (rest === 'rev-parse --path-format=absolute --git-common-dir') return { status: 0, stdout: `${root}/.git\n` };
    return { status: 1, stdout: '' };
  };
}
// A whole, valid programme file: the repo block reads it as the sweep does (validateBinding, then bindingEnabled).
const STORE = { kind: 'github', repository: 'Owner/Store', branch: 'main', path: 'state/' };
const ENABLED = { schema: 'toolkit.programme-binding.v2', repository: 'Owner/Repo', governance: 'enabled', parents: [{ issue: 7, record_prefix: 'TEST-' }], store: STORE, required_checks: [] };
const V1 = { schema: 'toolkit.programme-binding.v1', repository: 'Owner/Repo', parent_issue: 7, record_prefix: 'TEST-', writer_prefix: 'TEST-', store: STORE, required_checks: [] };
// Origin's merged programme file for /work/repo, as governance reads it from this computer's cache
// (already checked as the sweep checks it); null for any other folder.
const mergedAt = (binding = ENABLED) => root => (slashed(root) === '/work/repo' ? { binding, status: 'enabled' } : { binding: null, status: 'none' });

test('--details prints both blocks from the table, parse as JSON and print the same bytes twice', t => {
  const deps = { ...computer(t), fs: hostFs, mergedRead: mergedAt(), run: fakeGit() };
  const print = () => { const out = []; const code = permissions.main(['--details'], { ...deps, stdout: text => out.push(text) }); return [code, out.join('')]; };
  const [code, text] = print();
  assert.equal(code, 0);
  assert.deepEqual(print(), [code, text]);
  const built = new permissions.PermissionBlocks(deps).build();
  assert.deepEqual(built.blocks.map(block => [block.host, block.scope]), [['claude', 'computer'], ['claude', 'repo']]);
  for (const block of built.blocks) assert.deepEqual(JSON.parse(block.text).permissions.allow, block.allow);
  const wanted = permissions.ROWS.filter(row => row.scope === 'computer' && !row.windowsOnly).flatMap(row => (row.forms || [' *']).map(form => `Bash(node "${TK}/${row.script}"${row.sub ? ` ${row.sub}` : ''}${form})`));
  assert.deepEqual(built.blocks[0].allow, wanted);
  assert.ok(built.blocks[0].allow.includes(`Bash(node "${TK}/repo/scripts/toolkit-store.cjs" *)`), 'the store command is one computer line');
  assert.deepEqual(built.blocks[1].allow, ['Bash(gh pr comment *)', 'Bash(gh issue comment *)']);
  // The merge train's land check is a script whose name holds "merge"; it only checks (its guard
  // text), so its one line is set aside and every other line still holds no merge at all.
  const trainLand = `Bash(node "${TK}/repo/scripts/toolkit-merge-train.cjs" land *)`;
  assert.ok(built.blocks[0].allow.includes(trainLand), 'the train land check is one computer line');
  assert.ok(built.blocks.every(block => [...block.allow, ...block.ask].filter(line => line !== trainLand).every(line => !/merge|git -C|push/.test(line))), 'no merge and no raw git push line');
  // The refresh land check is one exact form: the same script also opens refresh pull requests.
  assert.ok(built.blocks[0].allow.includes(`Bash(node "${TK}/repo/scripts/toolkit-cloud-workflows.cjs" --repo * --land-refresh)`));
  assert.ok(built.blocks[0].allow.every(line => !/toolkit-cloud-workflows\.cjs" \*\)|--refresh-pr/.test(line)), 'never the whole refresh script');
  assert.match(built.blocks[0].target.replace(/\\/g, '/'), /\/\.claude\/settings\.json$/);
  assert.match(built.blocks[1].target.replace(/\\/g, '/'), /\/work\/repo\/\.claude\/settings\.local\.json$/);
  assert.equal(built.coverage.length, built.blocks.reduce((sum, block) => sum + block.allow.length, 0), 'every allow line has its guard text');
  assert.ok(built.coverage.every(row => typeof row.guard === 'string' && row.guard.length > 20));
});

test('Windows prints Bash and PowerShell twins with the path in forward slashes inside double quotes', t => {
  const exists = { ...fs, existsSync: () => true };
  const plain = new permissions.PermissionBlocks({ ...computer(t, { managed: 'C:\\Users\\dev\\.ai-agent-toolkit\\checkout', claude: false, platform: 'win32' }), fs: exists }).build({ scope: 'computer' });
  assert.ok(plain.blocks[0].allow.includes('Bash(node "C:/Users/dev/.ai-agent-toolkit/checkout/skills/github-program-reconciler/scripts/programme.cjs" refresh *)'));
  assert.ok(plain.blocks[0].allow.includes('PowerShell(node "C:/Users/dev/.ai-agent-toolkit/checkout/skills/github-program-reconciler/scripts/programme.cjs" refresh *)'));
  // Toolkit runs no scheduled tasks on a computer any more, so no block carries a task line.
  assert.ok(!plain.blocks[0].allow.some(line => /toolkit-(?:windows-tasks|tasks)\.cjs/.test(line)));
  // The task scripts are deleted, so no block names them at all.
  const codex = new permissions.PermissionBlocks({ ...computer(t, { managed: 'C:\\Users\\dev\\.ai-agent-toolkit\\checkout', claude: false, platform: 'win32' }), fs: exists }).build({ host: 'codex', scope: 'computer' });
  assert.ok(![...codex.blocks[0].allow, ...codex.blocks[0].ask].some(line => /toolkit-(?:windows-tasks|tasks)\.cjs/.test(line)));
  const spaced = new permissions.PermissionBlocks({ ...computer(t, { managed: 'C:\\Users\\A Dev\\tk', claude: false, platform: 'win32' }), fs: exists }).build({ scope: 'computer' });
  assert.ok(spaced.blocks[0].allow.includes('Bash(node "C:/Users/A Dev/tk/skills/github-program-reconciler/scripts/programme.cjs" refresh *)'));
  const linux = new permissions.PermissionBlocks(computer(t)).build({ scope: 'computer' });
  assert.ok(linux.blocks[0].allow.every(line => line.startsWith('Bash(') && !/windows-tasks|toolkit-tasks/.test(line)));
});

test('every subcommand of the multi-command programme script is classified as allow or ask', () => {
  const programme = listIn(source('skills/github-program-reconciler/scripts/programme.cjs'), /const COMMANDS = \[([^\]]+)\]/);
  assert.deepEqual([...permissions.PROGRAMME_ALLOW, ...Object.keys(permissions.PROGRAMME_ASK)].sort(), [...programme].sort());
  for (const row of permissions.ROWS.filter(item => item.kind === 'script')) assert.ok(fs.existsSync(path.join(ROOT, row.script)), row.script);
});

test('no printed line holds a never class, and the never list catches each class', t => {
  const deps = { ...computer(t, { platform: 'win32', managed: 'C:\\tk' }), fs: { ...hostFs, existsSync: () => true }, mergedRead: mergedAt(), run: fakeGit() };
  const built = new permissions.PermissionBlocks(deps).build();
  const lines = built.blocks.flatMap(block => block.allow);
  assert.ok(lines.length > 40);
  assert.ok(lines.includes('Bash(node "C:/tk/repo/scripts/toolkit-store.cjs" *)') && lines.includes('PowerShell(node "C:/tk/repo/scripts/toolkit-store.cjs" *)'), 'the store line is printed for a Windows path');
  for (const line of lines) {
    assert.equal(permissions.NEVER.find(([, pattern]) => pattern.test(line)), undefined, line);
    assert.match(line, /^(?:Bash|PowerShell)\((?:node "C:\/tk\/(?:skills\/github-program-reconciler\/scripts|repo\/scripts)\/[a-z-]+\.cjs"(?: [a-z-]+)? \*|node "C:\/tk\/repo\/scripts\/toolkit-governance\.cjs" setup(?: --wait| --answers \*)?|node "C:\/tk\/repo\/scripts\/toolkit-cloud-workflows\.cjs" --repo \* --land-refresh|gh pr comment \*|gh issue comment \*)\)$/);
  }
  assert.ok(built.blocks[0].allow.every(line => !/owner|"C:\/store"|work\/repo/i.test(line)), 'the computer block names no repository');
  const bad = ['Bash', 'Bash(*)', 'PowerShell(*)', 'Bash(node *)', 'Bash(python3 *)', 'Bash(* --version)', 'Bash(gh pr close *)', 'Bash(gh issue close *)', 'Bash(rm *)',
    'PowerShell(Remove-Item *)', 'Bash(git worktree remove *)', 'Bash(git branch -D *)', 'Bash(git reset *)', 'Bash(git rebase *)', 'Bash(cat ~/.claude/settings.json *)',
    'Bash(gh auth token *)', 'Bash(node C:/tk/repo/scripts/toolkit-env.cjs *)', 'mcp__github__merge_pull_request', 'PowerShell(Unregister-ScheduledTask *)'];
  for (const line of bad) assert.ok(permissions.NEVER.some(([, pattern]) => pattern.test(line)), line);
  assert.throws(() => new permissions.PermissionBlocks({ ...deps, home: computer(t, { platform: 'win32', managed: 'C:\\tk\\.codex\\rules' }).home }).build({ scope: 'computer' }), /a line would hold a settings or rules file/);
});

test('a path with a quote, wildcard, shell character, dot part or share is refused, never printed', t => {
  const refused = ['C:/a"b', "C:/a'b", 'C:/a*b', 'C:/a?b', 'C:/a$b', 'C:/a`b', 'C:/a;b', 'C:/a&b', 'C:/a|b', 'C:/a(b)', 'C:/a/../b', 'C:/a/./b', '//server/share/tk', 'C:/a\nb', 'C:/a\tb',
    'relative/path', 'C:', 'C:/a//b', 'C:/a/', 'C:/ a/b', 'C:/a /b', 'D:/a:b', '', 'C:/' + 'a'.repeat(400)];
  for (const input of refused) assert.equal(permissions.safePath(input, 'win32'), null, JSON.stringify(input));
  assert.equal(permissions.safePath('C:\\Users\\Dev One\\tk_1.2-x', 'win32'), 'C:/Users/Dev One/tk_1.2-x');
  assert.equal(permissions.safePath('/home/dev/tk', 'linux'), '/home/dev/tk');
  assert.equal(permissions.safePath('C:/Users/dev', 'linux'), null);
  hostile.expectDefaultDeny(assert, text => permissions.safePath(`/home/dev/${text}`, 'linux') !== null, hostile.cases(hostile.FAMILIES, ['shell']));
  const errors = [];
  const deps = { ...computer(t, { managed: '/home/dev/tk; rm -rf x' }), stderr: text => errors.push(text), stdout: () => assert.fail('nothing may be printed') };
  assert.equal(permissions.main([], deps), 1);
  assert.match(errors.join(''), /^Stopped: the Toolkit folder path holds a character a permission line cannot carry safely.* Next: /);
});

test('missing pieces stop with a plain line and leave only the safe part', t => {
  const errors = [];
  const none = computer(t); fs.rmSync(path.join(none.home, '.ai-agent-toolkit'), { recursive: true });
  assert.equal(permissions.main([], { ...none, stderr: text => errors.push(text) }), 1);
  assert.match(errors.pop(), /^Stopped: this computer has no recorded Toolkit folder.* Next: run setup toolkit/);
  assert.equal(permissions.main([], { ...computer(t, { managed: '/opt/empty' }), stderr: text => errors.push(text) }), 1);
  assert.match(errors.pop(), /^Stopped: the recorded Toolkit folder does not hold the Toolkit scripts/);

  const noHold = new permissions.PermissionBlocks({ ...computer(t, { claude: false }), fs: hostFs, mergedRead: mergedAt(), run: fakeGit() }).build();
  assert.deepEqual(noHold.blocks[1].allow, ['Bash(gh pr comment *)', 'Bash(gh issue comment *)']);
  assert.deepEqual(noHold.stops, []);

  // A merged programme file that does not turn governance on (none, off, or one the sweep would
  // refuse) is off; a working-tree file decides nothing.
  for (const status of ['none', 'disabled', 'invalid', 'foreign', 'no-origin', 'other-host']) {
    const off = new permissions.PermissionBlocks({ ...computer(t), fs: hostFs, mergedRead: () => ({ binding: null, status }), run: fakeGit() }).build({});
    assert.deepEqual(off.blocks.map(block => block.scope), ['computer'], status);
    assert.match(off.stops[0].stopped, /^no repo block: this repository's default branch has no Toolkit programme file with governance enabled/);
    assert.equal(off.stops[0].next, 'run toolkit permissions inside a repository with Toolkit governance on.');
  }
  // One this computer never read, cannot read back, or a read that fails adds nothing either, and
  // says so with the step that reads it, never that the file is off.
  for (const mergedRead of [() => ({ binding: null, status: 'unknown' }), () => ({ binding: null, status: 'unreadable' }), () => { throw new Error('unreadable'); }]) {
    const unread = new permissions.PermissionBlocks({ ...computer(t), fs: hostFs, mergedRead, run: fakeGit() }).build({});
    assert.deepEqual(unread.blocks.map(block => block.scope), ['computer']);
    assert.deepEqual(unread.stops, [{ scope: 'repo', stopped: "no repo block: this computer has not read this repository's programme file from its default branch yet, or could not read what it saved.", next: 'say toolkit governance in this repository, which reads it, then ask for toolkit permissions again.', unread: true }]);
  }
  // A version 1 programme file has no governance key and reads as enabled, as everywhere else.
  const v1 = new permissions.PermissionBlocks({ ...computer(t), fs: hostFs, mergedRead: mergedAt(V1), run: fakeGit() }).build({});
  assert.deepEqual(v1.blocks.map(block => block.scope), ['computer', 'repo']);
  assert.deepEqual(v1.stops, []);
  const codex = new permissions.PermissionBlocks({ ...computer(t), fs: hostFs, mergedRead: mergedAt(), run: fakeGit() }).build({ host: 'codex' });
  assert.ok(codex.blocks[1].allow.every(line => !line.includes('merge')), 'no block carries a merge line');
  assert.match(codex.blocks[0].text, /prefix_rule\(\n {4}pattern = \["node","[^"]+programme\.cjs","refresh"\],\n {4}decision = "allow"/);
  assert.match(codex.blocks[0].text, /pattern = \["node","[^"]+programme\.cjs","claim"\],\n {4}decision = "prompt"/);
});

test('the command cannot write: no write call in its source, and none attempted on a run', t => {
  const text = source('repo/scripts/toolkit-permissions.cjs');
  assert.doesNotMatch(text, /\b(?:writeFile|appendFile|mkdir|rmSync|rm\(|unlink|rename|copyFile|createWriteStream|truncate|chmod|symlink|open\()\w*/);
  const attempts = [];
  const guarded = new Proxy(hostFs, { get: (target, key) => (/^(?:read|exists|lstat|stat|realpath)/.test(String(key)) || typeof target[key] !== 'function' ? target[key] : (...args) => { attempts.push(String(key)); throw new Error(`write attempted: ${String(key)}`); }) });
  const runs = [];
  const run = (cmd, args) => { runs.push(args.slice(2).join(' ')); return fakeGit()(cmd, args); };
  assert.equal(permissions.main(['--json'], { ...computer(t), fs: guarded, mergedRead: mergedAt(), run, stdout: () => {} }), 0);
  assert.deepEqual(attempts, []);
  assert.deepEqual([...new Set(runs)].sort(), ['rev-parse --path-format=absolute --git-common-dir']);
  assert.equal(permissions.main(['--store', '/work/store'], { ...computer(t), stdout: () => {}, stderr: () => {} }), 2, 'the old store option is gone');
});

// The owner's one command is the first thing after the opening line and the last line again, and
// each guard text is said once for all the lines it covers, not once per line.
test('--details: the one --apply command comes first and last, and each guard is said once', t => {
  const deps = { ...computer(t), fs: hostFs, mergedRead: mergedAt(), run: fakeGit() };
  const out = [];
  assert.equal(permissions.main(['--details'], { ...deps, stdout: text => out.push(text) }), 0);
  const lines = out.join('').trimEnd().split('\n');
  const command = `node "${TK}/repo/scripts/toolkit-permissions.cjs" --apply --repo-root "/work/repo"`;
  assert.equal(lines.indexOf(`    ${command}`), 2, 'the command opens the print');
  assert.equal(lines.at(-1), `    ${command}`, 'and closes it');
  assert.equal(lines.filter(line => line === `    ${command}`).length, 2);
  const built = new permissions.PermissionBlocks(deps).build();
  const programme = permissions.ROWS.find(row => row.id.startsWith('programme')).guard;
  assert.equal(out.join('').split(programme).length, 2, 'the programme guard is printed once');
  assert.ok(lines.includes(`- programme.cjs ${permissions.ROWS.filter(row => row.guard === programme).map(row => `${row.sub} *`).join(', ')}: ${programme}`));
  for (const guard of new Set(built.coverage.map(row => row.guard))) assert.equal(lines.filter(line => line.startsWith('- ') && line.endsWith(`: ${guard}`)).length, 1, guard);
});

test('--check reads a settings file and reports missing and stale lines without changing it', t => {
  const deps = { ...computer(t), fs: hostFs, mergedRead: mergedAt(), run: fakeGit() };
  const built = new permissions.PermissionBlocks(deps).build({ scope: 'computer' });
  const file = path.join(deps.home, 'settings.json');
  const stale = 'Bash(node "/old/place/repo/scripts/toolkit-tasks.cjs" *)';
  const staleAsk = 'Bash(node "/opt/toolkit/repo/scripts/toolkit-windows-tasks.cjs" apply *)';
  fs.writeFileSync(file, JSON.stringify({ model: 'x', permissions: { allow: [...built.blocks[0].allow.slice(1), stale, 'Bash(npm test)'], ask: [staleAsk, 'Bash(rm *)'] } }));
  const before = fs.readFileSync(file, 'utf8');
  const out = [];
  assert.equal(permissions.main(['--check', file, '--scope', 'computer', '--json'], { ...deps, stdout: text => out.push(text) }), 1);
  assert.deepEqual(JSON.parse(out.join('')).check, [{ scope: 'computer', missing: [built.blocks[0].allow[0], ...built.blocks[0].ask], stale: [stale], stale_ask: [staleAsk], auto_missing: [...permissions.AUTO_MODE_ALLOW], auto_old: [] }]);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  fs.writeFileSync(file, built.blocks[0].text);
  assert.equal(permissions.main(['--check', file, '--scope', 'computer'], { ...deps, stdout: () => {} }), 0);
});

// #827: the old rule allowed a merge "when Toolkit's merge hold hook let the command through", which the
// auto mode classifier cannot see. The rule now names the exact command and what in the conversation
// approves it, and the old one reads as Toolkit's old rule, so --apply replaces it.
test('the auto mode rule names only what the classifier can see, and the old hook-based rule reads as old', t => {
  const [rule] = permissions.AUTO_MODE_ALLOW;
  assert.equal(permissions.AUTO_MODE_ALLOW.length, 1);
  assert.match(rule, /^Toolkit: merging a pull request with exactly `gh pr merge <number> --merge --match-head-commit <full commit>` is allowed when the conversation shows Toolkit named that exact command \(its `--land-refresh` or merge train `land` check\), or the user approved that merge in their own message or by tapping Merge on Toolkit's merge card\./);
  assert.doesNotMatch(rule, /hook let the command through/);
  const deps = { ...computer(t), fs: hostFs, mergedRead: mergedAt(), run: fakeGit() };
  const built = new permissions.PermissionBlocks(deps).build({ scope: 'computer' });
  const file = path.join(deps.home, 'settings.json');
  const old = "Toolkit: merging a pull request with the GitHub command line is allowed when Toolkit's merge hold hook let the command through. That hook runs first and lets a merge through only for that exact head, after the owner typed merge with its number, tapped Toolkit's merge card, or turned task auto-merge on for a pull request with a ready answer.";
  fs.writeFileSync(file, JSON.stringify({ permissions: { allow: built.blocks[0].allow, ask: built.blocks[0].ask }, autoMode: { allow: ['$defaults', old] } }));
  const out = [];
  assert.equal(permissions.main(['--check', file, '--scope', 'computer', '--json'], { ...deps, stdout: text => out.push(text) }), 1);
  const [check] = JSON.parse(out.join('')).check;
  assert.deepEqual([check.auto_missing, check.auto_old], [[rule], [old]]);
});

test('a node line for another repository\'s own script is the owner\'s, never an old Toolkit line', t => {
  const deps = { ...computer(t), fs: hostFs, mergedRead: mergedAt(), run: fakeGit() };
  const built = new permissions.PermissionBlocks(deps).build({ scope: 'computer' });
  const file = path.join(deps.home, 'settings.json');
  const own = ['Bash(node "/work/other/repo/scripts/build.cjs" *)', 'Bash(node "C:/work/other/skills/x/scripts/report.cjs" run *)'];
  fs.writeFileSync(file, JSON.stringify({ permissions: { allow: [...built.blocks[0].allow, ...own], ask: built.blocks[0].ask }, autoMode: { allow: ['$defaults', ...permissions.AUTO_MODE_ALLOW] } }));
  const out = [];
  assert.equal(permissions.main(['--check', file, '--scope', 'computer', '--json'], { ...deps, stdout: text => out.push(text) }), 0);
  assert.deepEqual(JSON.parse(out.join('')).check[0].stale, []);
  const retired = 'Bash(node "/old/place/repo/scripts/toolkit-update-scheduled-task.cjs" *)';
  const moved = `Bash(node "/moved/toolkit/${'skills/github-program-reconciler/scripts/programme.cjs'}" show *)`;
  fs.writeFileSync(file, JSON.stringify({ permissions: { allow: [...built.blocks[0].allow, ...own, retired, moved], ask: built.blocks[0].ask }, autoMode: { allow: ['$defaults', ...permissions.AUTO_MODE_ALLOW] } }));
  out.length = 0;
  assert.equal(permissions.main(['--check', file, '--scope', 'computer', '--json'], { ...deps, stdout: text => out.push(text) }), 1);
  assert.deepEqual(JSON.parse(out.join('')).check[0].stale, [retired, moved], 'a retired script and a Toolkit script in another folder are old');
});

test('the real script prints the allowed-tools form and refuses unknown arguments', t => {
  const deps = computer(t, { managed: ROOT });
  const run = args => spawnSync(process.execPath, [path.join(ROOT, 'repo', 'scripts', 'toolkit-permissions.cjs'), ...args], { encoding: 'utf8', env: { ...process.env, HOME: deps.home, USERPROFILE: deps.home }, cwd: os.tmpdir() });
  const listed = run(['--scope', 'computer', '--format', 'allowed-tools']);
  assert.equal(listed.status, 0, listed.stderr);
  assert.ok(listed.stdout.trim().split('\n').every(line => /^(?:Bash|PowerShell)\(node ".+\.cjs"(?: [a-z-]+)?(?: \*| --apply| --json| --apply --json| --wait| --answers \*| --repo \* --land-refresh)?\)$/.test(line)));
  assert.equal(run(['--write']).status, 2);
  assert.equal(run(['--host', 'cursor']).status, 2);
});

// ---- review findings: each test below reproduces one finding and holds the fix ------------------

// How Claude Code reads a rule, as its permissions page states it: the whole command text is
// matched, * is any text, a trailing " *" also matches the bare command, and ask beats allow.
const ruleMatches = (rule, tool, command) => {
  const parsed = /^(Bash|PowerShell)\((.*)\)$/s.exec(rule);
  if (!parsed || parsed[1] !== tool) return false;
  const escape = text => text.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  const pattern = parsed[2].endsWith(' *') ? `${escape(parsed[2].slice(0, -2))}(?: .*)?` : escape(parsed[2]);
  return new RegExp(`^${pattern}$`, tool === 'PowerShell' ? 'is' : 's').test(command);
};
const verdict = (blocks, tool, command) => (blocks.some(block => block.ask.some(rule => ruleMatches(rule, tool, command))) ? 'ask'
  : blocks.some(block => block.allow.some(rule => ruleMatches(rule, tool, command))) ? 'allow' : 'prompt');

test('evidence store work is one store command line on both hosts, and no raw git push is allowed', t => {
  const deps = { ...computer(t, { platform: 'win32', managed: 'C:\\tk' }), fs: { ...hostFs, existsSync: () => true }, mergedRead: mergedAt(), run: fakeGit() };
  const { blocks } = new permissions.PermissionBlocks(deps).build();
  const tk = 'node "C:/tk/repo/scripts/toolkit-store.cjs"';
  for (const tool of ['Bash', 'PowerShell']) {
    for (const command of [`${tk} save --store C:/store --path archives/x --message x`, `${tk} delete-merged-branch --store C:/store --branch done`, `${tk} status --store C:/store`]) {
      assert.equal(verdict(blocks, tool, command), 'allow', `${tool}: ${command}`);
    }
    for (const command of ['git -C "C:/store" push origin main', 'git -C "C:/store" push --force origin main', 'git push origin main', 'git -C "C:/store" commit -m x',
      'node "C:/elsewhere/repo/scripts/toolkit-store.cjs" save', `${tk} save && git push --force`.replace(tk, 'node C:/tk/repo/scripts/toolkit-store.cjs')]) {
      assert.notEqual(verdict(blocks, tool, command), 'allow', `${tool}: ${command}`);
    }
  }
  assert.ok(blocks.every(block => block.ask.every(line => !/store|push/.test(line))), 'the store needs no ask line: the command checks itself');
  assert.equal(permissions.ROWS.filter(row => /store/.test(row.id)).length, 1);
});

test('script lines allow only what their guard text says; approval-bearing flags ask', t => {
  const deps = { ...computer(t, { platform: 'win32', managed: 'C:\\tk' }), fs: { ...hostFs, existsSync: () => true }, mergedRead: mergedAt(), run: fakeGit() };
  const { blocks } = new permissions.PermissionBlocks(deps).build({ storePath: 'C:\\store' });
  const node = script => `node "C:/tk/repo/scripts/${script}"`;
  const rows = [
    // Toolkit runs no scheduled tasks on a computer any more: no task command is in a block.
    [`${node('toolkit-tasks.cjs')}`, 'prompt'], [`${node('toolkit-tasks.cjs')} --json`, 'prompt'],
    [`${node('toolkit-windows-tasks.cjs')} plan --repo-root C:/repo`, 'prompt'], [`${node('toolkit-windows-tasks.cjs')} start --task demo-footer-sweep`, 'prompt'],
    [`${node('toolkit-windows-tasks.cjs')} apply --repo-root C:/repo`, 'prompt'], [`${node('toolkit-windows-tasks.cjs')} remove --repo-root C:/repo`, 'prompt'],
    [`${node('toolkit-windows-tasks.cjs')} adopt --folder F --task T --id t --purpose p`, 'prompt'],
    ['gh pr comment 12 --body-file note.md', 'allow'], ['gh pr comment 12 --delete-last', 'ask'], ['gh issue comment 12 --delete-last --yes', 'ask'],
    // The scheduled sweep's flags only set how long one refresh pass may run (10 to 50 minutes).
    [`node "C:/tk/skills/github-program-reconciler/scripts/programme.cjs" refresh --scheduled`, 'allow'],
    [`node "C:/tk/skills/github-program-reconciler/scripts/programme.cjs" refresh --scheduled --budget-ms 2880000 --json`, 'allow'],
    [`node "C:/tk/skills/github-program-reconciler/scripts/programme.cjs" claim --takeover`, 'prompt'],
    [`node "C:/tk/skills/github-program-reconciler/scripts/programme.cjs" takeover --session desk-2 --apply --controller`, 'prompt'],
    // The owner's lane number is saved only with their words, on a line that asks: here, and in the settings command.
    [`node "C:/tk/skills/github-program-reconciler/scripts/programme.cjs" takeover --session desk-2 --live-lanes 9 --lanes-said "nine" --apply --controller`, 'prompt'],
    [`${node('toolkit-controller-settings.cjs')} set --here --live-lanes 9 --owner-said "nine"`, 'prompt'],
    // Setup's one create of a parent held by no controller is never pre-allowed: the app asks each time.
    [`node "C:/tk/skills/github-program-reconciler/scripts/programme.cjs" init-parent --catalogue C:/x/catalogue.json --apply --setup`, 'prompt'],
    // show --queue only reads: it explains the queue and writes nothing.
    [`node "C:/tk/skills/github-program-reconciler/scripts/programme.cjs" show --queue --json`, 'allow'],
    // status only reads: one task, a list or every open task, for any status answer to the owner.
    [`node "C:/tk/skills/github-program-reconciler/scripts/programme.cjs" status --open --json`, 'allow'],
    [`node "C:/tk/skills/github-program-reconciler/scripts/programme.cjs" status --issue 1539,1546`, 'allow'],
    // The controller's queue numbers: one write, which says why, and a read of the live task list.
    [`node "C:/tk/skills/github-program-reconciler/scripts/programme.cjs" number --set 12=1 --reason why --controller --session s-1`, 'allow'],
    [`node "C:/tk/skills/github-program-reconciler/scripts/programme.cjs" number --check`, 'allow'],
    // A holder order runs only the allowed writes it lists; the order itself refuses claims and takeovers.
    [`node "C:/tk/skills/github-program-reconciler/scripts/programme.cjs" run-order --order C:/x/order.json --session s-1`, 'allow'],
  ];
  for (const tool of ['Bash', 'PowerShell']) for (const [command, expected] of rows) assert.equal(verdict(blocks, tool, command), expected, `${tool}: ${command}`);
  const programmeFlags = [...source('skills/github-program-reconciler/scripts/programme.cjs').matchAll(/'(--[a-z-]+)'/g)].map(match => match[1]);
  assert.deepEqual([...new Set(programmeFlags)].sort(), ['--add', '--apply', '--assignment', '--at-head', '--before', '--body-file', '--budget-ms', '--catalogue', '--check', '--child', '--closed', '--confirm', '--consume', '--controller', '--deadline-ms', '--done', '--dry-run', '--due', '--edits', '--effort', '--file', '--finding', '--for-pr', '--force-another', '--full', '--host', '--host-session', '--include-private', '--issue', '--json', '--lane', '--lanes-said', '--live-lanes', '--max', '--message-file', '--model', '--move', '--next', '--number', '--open', '--order', '--out', '--owner', '--owner-account', '--owner-stop', '--parent', '--parent-file', '--patch', '--plan-digest', '--pr', '--prefix', '--queue', '--queue-full', '--queue-no-chat', '--queue-skip', '--reason', '--rebuild', '--record', '--refresh', '--remove', '--replace', '--repo', '--repo-root', '--reword', '--role', '--route-read-back', '--scheduled', '--seen', '--session', '--session-copy', '--set', '--setup', '--shift', '--show-toplevel', '--skip', '--slice', '--supersede', '--surface', '--takeover', '--tick', '--title', '--to', '--turn-end', '--under', '--untick', '--verdict', '--waits']);
  // The refresh line's guard says what its time flags may change, and the script clamps them to that.
  const refreshGuard = permissions.ROWS.find(row => row.id === 'programme-refresh').guard;
  assert.match(refreshGuard, /--scheduled and --budget-ms set only how long one refresh pass may run, 10 to 50 minutes/);
  const cli = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme.cjs'));
  const budget = argv => cli.passBudgetMs(cli.parseArgs(argv));
  assert.equal(budget(['refresh', '--scheduled', '--budget-ms', String(10 * 60 * 60 * 1000)]), 50 * 60 * 1000, 'a huge budget is held to 50 minutes');
  assert.equal(budget(['refresh', '--scheduled', '--budget-ms', '1']), 10 * 60 * 1000, 'a tiny budget is held to 10 minutes');
  assert.throws(() => cli.parseArgs(['refresh', '--scheduled', '--controller']), /refresh takes no options/, 'the time flags open no other refresh option');
  assert.throws(() => cli.parseArgs(['run-order', '--order', 'o.json', '--session', 's', '--takeover']), /run-order takes only/, 'an order line opens no other option');
  assert.match(permissions.ROWS.find(row => row.id === 'programme-run-order').guard, /run-order runs only the writes listed here/);
  // A line that is allowed without asking never carries the owner's lane number: each such subcommand, given what it needs
  // to be read at all, refuses the two flags by name.
  const writer = ['--controller', '--session', 's'];
  const onTask = [...writer, '--issue', '1', '--reason', 'r'];
  const needs = {
    refresh: [], status: [], inventory: [], attention: [], 'run-order': [], file: [], checkpoint: ['--session', 's'],
    bind: ['--issue', '1', '--assignment', 'a', '--session', 's'], assign: [...writer, '--issue', '1', '--role', 'G1', '--assignment', 'a'],
    return: [...writer, '--issue', '1', '--record', 'r', '--assignment', 'a'], reopen: onTask, interrupt: onTask,
    'gate-session': [...writer, '--issue', '1', '--assignment', 'a', '--seen'], ack: [...writer, '--finding', 'f', '--next', 'n'],
    dispose: [...writer, '--finding', 'f', '--reason', 'r'], 'closing-comment': ['--pr', '1', '--body-file', 'f'],
  };
  const lanes = ['--live-lanes', '9', '--lanes-said', 'nine'];
  const refused = /--live-lanes|refresh takes no options|Unsupported closing-comment option/;
  for (const sub of permissions.PROGRAMME_ALLOW) assert.throws(() => cli.parseArgs([sub, ...(needs[sub] || writer), ...lanes]), refused, sub);
  assert.equal(cli.parseArgs(['takeover', '--session', 's', '--surface', 'x', '--next', 'y', ...lanes]).command, 'takeover');
  assert.match(permissions.PROGRAMME_ASK.takeover, /--live-lanes with --lanes-said/);
  const wild = permissions.ROWS.filter(row => row.kind === 'script' && !row.sub && !row.forms).map(row => row.id);
  assert.deepEqual(wild, ['permissions-print', 'store'], 'only the print-only script and the self-checking store command keep a bare wildcard; the store flag table is pinned in its own test');
  assert.deepEqual([...source('repo/scripts/toolkit-permissions.cjs').matchAll(/'(--[a-z-]+)': \[/g)].map(match => match[1]).sort(), ['--check', '--format', '--host', '--repo-root', '--scope']);
});

test('Codex gets no allow rule for a command that needs an exact form or an ask line', t => {
  const deps = { ...computer(t, { platform: 'win32', managed: 'C:\\tk' }), fs: { ...hostFs, existsSync: () => true }, mergedRead: mergedAt(), run: fakeGit() };
  const codex = new permissions.PermissionBlocks(deps).build({ host: 'codex' });
  const rules = codex.blocks.flatMap(block => [...block.text.matchAll(/pattern = (\[[^\n]+\]),\n {4}decision = "(\w+)"/g)].map(match => [JSON.parse(match[1]), match[2]]));
  // A Codex prefix rule matches when its tokens start the command; the strictest decision wins.
  const decide = tokens => { const hits = rules.filter(([pattern]) => pattern.every((token, index) => tokens[index] === token)).map(([, decision]) => decision); return hits.includes('prompt') ? 'prompt' : hits.includes('allow') ? 'allow' : 'none'; };
  const push = ['git', '-C', 'C:/store', 'push'];
  const tk = script => ['node', `C:/tk/repo/scripts/${script}`];
  const mustNotBeAllowed = [
    [...push, 'origin', 'main'], [...push, '--force'], [...push, '--mirror'], [...push, '--delete', 'origin', 'x'], [...push, 'origin', '+main'], [...push, '--receive-pack=evil', 'origin', 'main'], ['git', 'push', 'origin', 'main'],
    ['gh', 'pr', 'comment', '12', '--delete-last'], ['gh', 'pr', 'comment', '12', '--body', 'x'], ['gh', 'issue', 'comment', '12', '--delete-last'],
    [...tk('toolkit-windows-tasks.cjs'), 'apply', '--repair-owned'], [...tk('toolkit-windows-tasks.cjs'), 'apply', '--folder', 'X'], [...tk('toolkit-windows-tasks.cjs'), 'apply'],
    [...tk('toolkit-tasks.cjs'), '--forget', 'x'], [...tk('toolkit-tasks.cjs')],
    [...tk('toolkit-windows-tasks.cjs'), 'remove'], [...tk('toolkit-windows-tasks.cjs'), 'adopt'],
  ];
  for (const tokens of mustNotBeAllowed) assert.notEqual(decide(tokens), 'allow', tokens.join(' '));
  assert.equal(decide(['gh', 'pr', 'comment', '1']), 'prompt');
  for (const tokens of [[...tk('toolkit-windows-tasks.cjs'), 'apply'], [...tk('toolkit-tasks.cjs'), '--json']]) assert.equal(decide(tokens), 'none', `${tokens.join(' ')}: no task rule at all`);
  // The store command is one allow rule, and no store or push rule prompts: a prompt rule would win
  // over the allow rule and ask on every store step.
  assert.equal(decide([...tk('toolkit-store.cjs'), 'save', '--store', 'C:/store', '--path', 'archives/x', '--message', 'x']), 'allow');
  assert.equal(decide([...tk('toolkit-store.cjs'), 'delete-merged-branch', '--store', 'C:/store', '--branch', 'done']), 'allow');
  assert.ok(rules.filter(([, decision]) => decision === 'prompt').every(([pattern]) => !pattern.some(token => /store|^push$/.test(token))), 'no store prompt rule');
  assert.equal(decide(['node', 'C:/tk/skills/github-program-reconciler/scripts/programme.cjs', 'refresh', '--apply']), 'allow');
  assert.ok(codex.blocks.every(block => block.excluded.length > 0));
  // Each example is the pattern's own token list, so a Toolkit folder with a space still matches itself.
  const spaced = new permissions.PermissionBlocks({ ...computer(t, { platform: 'win32', managed: 'C:\\Users\\A Dev\\tk' }), fs: { ...fs, existsSync: () => true } }).build({ host: 'codex', scope: 'computer' });
  for (const [, pattern, example] of spaced.blocks[0].text.matchAll(/pattern = (\[[^\n]+\]),\n[^\n]+\n[^\n]+\n {4}match = \[(\[[^\n]+\])\],/g)) assert.deepEqual(JSON.parse(example), JSON.parse(pattern));
  assert.match(spaced.blocks[0].text, /match = \[\["node","C:\/Users\/A Dev\/tk\//);
});

test('the governance setup is two exact lines: showing it, and sending the reply with its ticket', t => {
  const deps = { ...computer(t, { platform: 'win32', managed: 'C:\\tk' }), fs: { ...hostFs, existsSync: () => true }, mergedRead: mergedAt(), run: fakeGit() };
  const { blocks, table } = new permissions.PermissionBlocks(deps).build({ scope: 'computer' });
  const bank = 'node "C:/tk/repo/scripts/toolkit-governance.cjs"';
  for (const tool of ['Bash', 'PowerShell']) {
    for (const command of [`${bank} setup`, `${bank} setup --answers "ABCD-EFGH-JKMN-PQRS: all recommended" --ticket ${'a'.repeat(32)}`]) assert.equal(verdict(blocks, tool, command), 'allow', `${tool}: ${command}`);
    for (const command of [`${bank} refresh`, `${bank} setup --json`, `${bank} status`, `${bank} enable`, `${bank} disable`, `${bank} migrate --root C:/repo`, `${bank} publish --run ${'a'.repeat(32)}`, `${bank} finish`,
      'node "C:/elsewhere/repo/scripts/toolkit-governance.cjs" setup', `${bank}`]) assert.equal(verdict(blocks, tool, command), 'prompt', `${tool}: ${command}`);
  }
  assert.match(permissions.ROWS.find(row => row.id === 'governance-bank').guard, /live one-use reply ticket/);
  assert.ok(table.some(row => /Governance setup/.test(row.name)));
  // Codex would allow any flag after `setup`, so it gets a prompt rule there and no allow rule.
  const codex = new permissions.PermissionBlocks(deps).build({ host: 'codex', scope: 'computer' });
  assert.ok(!/toolkit-governance\.cjs","setup"\],\n {4}decision = "allow"/.test(codex.blocks[0].text));
  assert.match(codex.blocks[0].text, /toolkit-governance\.cjs","setup"\],\n {4}decision = "prompt"/);
});
