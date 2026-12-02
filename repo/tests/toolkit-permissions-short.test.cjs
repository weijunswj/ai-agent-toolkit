'use strict';

// toolkit permissions with no flags: the short form. One state line per settings file (missing and
// old counts), the owner's one --apply command only when something is out of date, and one closing
// offer of the details. --details prints the full table, blocks and lists. The counts come from the
// same owner method permissionsState sums, so the hooks and the short form never disagree.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const permissions = require('../scripts/toolkit-permissions.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const TK = '/opt/toolkit';
const VROOT = '/work/repo';
const slashed = file => String(file).replace(/\\/g, '/');
const hostFs = { ...fs, existsSync: file => (slashed(file).startsWith(`${TK}/`) ? fs.existsSync(path.join(ROOT, slashed(file).slice(TK.length + 1))) : fs.existsSync(file)) };
const ENABLED = { schema: 'toolkit.programme-binding.v2', repository: 'Owner/Repo', governance: 'enabled', parents: [{ issue: 7, record_prefix: 'TEST-' }], store: { kind: 'github', repository: 'Owner/Store', branch: 'main', path: 'state/' }, required_checks: [] };
const OFFER = 'Want to see what these lines let an agent do and what still checks them? Say yes for the details.';

// A fake Linux computer with Toolkit at TK and, unless governed is false, the governed repository
// /work/repo (origin's merged programme file turns governance on), whose files live in a real
// temporary folder (so the test runs the same on Windows).
function computer(t, { governed = true } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-perm-short-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.mkdirSync(path.join(home, '.ai-agent-toolkit', 'current'), { recursive: true });
  fs.writeFileSync(path.join(home, '.ai-agent-toolkit', 'current', 'state.json'), JSON.stringify({ repo_path: TK }));
  const real = path.join(home, 'repo');
  fs.mkdirSync(real, { recursive: true });
  const map = arg => {
    if (typeof arg !== 'string') return arg;
    const text = slashed(arg).replace(/^[A-Za-z]:(?=\/)/, '');
    return text === VROOT || text.startsWith(`${VROOT}/`) ? path.join(real, text.slice(VROOT.length)) : arg;
  };
  const repoFs = new Proxy(hostFs, { get: (target, name) => (typeof target[name] === 'function' ? (...args) => target[name](...args.map(map)) : target[name]) });
  const run = (cmd, args) => (args.slice(2).join(' ') === 'rev-parse --path-format=absolute --git-common-dir' ? { status: 0, stdout: `${VROOT}/.git\n` } : { status: 1, stdout: '' });
  return {
    home,
    settings: path.join(home, '.claude', 'settings.json'),
    local: path.join(real, '.claude', 'settings.local.json'),
    rules: path.join(home, '.codex', 'rules', 'toolkit.rules'),
    deps: { home, platform: 'linux', environment: {}, cwd: VROOT, fs: repoFs, run, mergedRead: folder => (governed && slashed(folder).replace(/^[A-Za-z]:(?=\/)/, '') === VROOT ? { binding: ENABLED, status: 'enabled' } : { binding: null, status: 'none' }) },
  };
}
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
// Writes each Claude Code block's lines into the file it goes in, as --apply would leave them.
function upToDate(pc) {
  for (const block of new permissions.PermissionBlocks(pc.deps).build().blocks) {
    const file = block.scope === 'computer' ? pc.settings : pc.local;
    write(file, JSON.stringify({ permissions: { allow: block.allow, ask: block.ask }, ...(block.autoMode.length ? { autoMode: { allow: ['$defaults', ...block.autoMode] } } : {}) }));
  }
}
function print(pc, argv = [], extra = {}) {
  const out = [];
  const err = [];
  const code = permissions.main(argv, { ...pc.deps, ...extra, stdout: text => out.push(text), stderr: text => err.push(text) });
  return { code, text: out.join(''), lines: out.join('').trimEnd().split('\n'), err: err.join('') };
}
const fenced = command => `\`\`\`powershell\n${command}\n\`\`\``;
const FULL_ONLY = ['| Command | Lets the agent |', '== Computer block', 'What still checks each line:', 'Left out on purpose', 'Owner shortcut:', '"permissions"'];

test('1: no flags on an empty computer: one state line, the one command in a PowerShell block, the offer last', t => {
  const pc = computer(t);
  write(pc.settings, JSON.stringify({ model: 'x' }));
  const built = new permissions.PermissionBlocks(pc.deps).build();
  const all = block => block.allow.length + block.ask.length + block.autoMode.length;
  const run = print(pc);
  assert.equal(run.code, 0, run.err);
  assert.equal(run.lines[0], `Toolkit permission lines for Claude Code: computer settings (\`${built.blocks[0].target}\`) ${all(built.blocks[0])} missing; repository settings (\`${built.blocks[1].target}\`) ${all(built.blocks[1])} missing.`);
  assert.equal(run.lines[0].match(/\(`[^`]+`\)/g).length, 2, 'each file path is in backticks, so a Windows backslash survives as chat text');
  const command = `node "${TK}/repo/scripts/toolkit-permissions.cjs" --apply --repo-root "${VROOT}"`;
  assert.equal(permissions.applyLine(built).command, command);
  assert.ok(run.text.includes(`\n${fenced(command)}\n`), run.text);
  assert.equal(run.text.split(command).length, 2, 'the command is printed once');
  assert.match(run.text, /Run this once in your own PowerShell or terminal, then press Enter\. It shows the changes first, backs up each file and merges the computer blocks and this repository's Claude Code block\. Agents never run it\./);
  assert.equal(run.lines.at(-1), OFFER);
  for (const piece of FULL_ONLY) assert.ok(!run.text.includes(piece), `the short form leaves out ${piece}`);
  assert.ok(run.lines.length <= 8, `short: ${run.lines.length} lines`);
});

test('2: every line up to date: says so, prints no command, still offers the details', t => {
  const pc = computer(t);
  upToDate(pc);
  const run = print(pc);
  assert.equal(run.code, 0, run.err);
  assert.match(run.lines[0], /^Toolkit permission lines for Claude Code: computer settings \(.+\) up to date; repository settings \(.+\) up to date\.$/);
  assert.doesNotMatch(run.text, /--apply|```/);
  assert.deepEqual(run.lines, [run.lines[0], '', OFFER]);
});

test('3: missing and old counts per file match --check for the same file', t => {
  const pc = computer(t, { governed: false });
  const block = new permissions.PermissionBlocks(pc.deps).build({ scope: 'computer' }).blocks[0];
  const old = 'Bash(node "/old/place/repo/scripts/toolkit-tasks.cjs" *)';
  write(pc.settings, JSON.stringify({ permissions: { allow: [...block.allow.slice(1), old, 'Bash(npm test)'], ask: block.ask }, autoMode: { allow: ['$defaults', ...block.autoMode] } }));
  const run = print(pc, ['--scope', 'computer']);
  assert.equal(run.code, 0, run.err);
  assert.equal(run.lines[0], `Toolkit permission lines for Claude Code: computer settings (\`${block.target}\`) 1 missing, 1 old.`);
  const check = JSON.parse(print(pc, ['--check', pc.settings, '--scope', 'computer', '--json']).text).check[0];
  assert.equal(check.missing.length + check.auto_missing.length, 1);
  assert.equal(check.stale.length + check.stale_ask.length + check.auto_old.length, 1);
  assert.ok(run.text.includes(fenced(`node "${TK}/repo/scripts/toolkit-permissions.cjs" --apply`)));
});

test('4: --details prints the full output: the same text the print gave before the short form', t => {
  const pc = computer(t);
  const built = new permissions.PermissionBlocks(pc.deps).build();
  const run = print(pc, ['--details']);
  assert.equal(run.code, 0, run.err);
  for (const piece of FULL_ONLY) assert.ok(run.text.includes(piece), `the details hold ${piece}`);
  assert.ok(run.text.startsWith('Toolkit permission blocks. To add them, paste this one command'));
  assert.equal(run.lines.at(-1), `    ${permissions.applyLine(built).command}`);
  assert.ok(!run.text.includes(OFFER), 'no offer under the details');
  assert.deepEqual(print(pc, ['--details', '--host', 'claude', '--scope', 'all', '--format', 'text']).text, run.text, 'the flags in any order');
});

test('5: outside a governed repository the stop line shows, the computer part still prints, exit 1', t => {
  const pc = computer(t, { governed: false });
  const run = print(pc);
  assert.equal(run.code, 1);
  assert.match(run.lines[0], /^Toolkit permission lines for Claude Code: computer settings \(`.+settings\.json`\) \d+ missing\.$/);
  assert.ok(run.lines.includes("Stopped: no repo block: this repository's default branch has no Toolkit programme file with governance enabled, as this computer last read it. Next: run toolkit permissions inside a repository with Toolkit governance on."));
  assert.ok(run.text.includes(fenced(`node "${TK}/repo/scripts/toolkit-permissions.cjs" --apply`)));
  assert.equal(run.lines.at(-1), OFFER);
  // Only the repo block asked for, and it stopped: no empty state line, no command.
  const repoOnly = print(pc, ['--scope', 'repo']);
  assert.equal(repoOnly.code, 1);
  assert.deepEqual(repoOnly.lines, ["Stopped: no repo block: this repository's default branch has no Toolkit programme file with governance enabled, as this computer last read it. Next: run toolkit permissions inside a repository with Toolkit governance on.", '', OFFER]);
});

test('6: a settings file that is not JSON is named, never counted, gets no command and exits 1', t => {
  const pc = computer(t);
  write(pc.settings, '{ not json');
  const run = print(pc);
  assert.equal(run.code, 1);
  assert.match(run.lines[0], /^Toolkit permission lines for Claude Code: computer settings \(.+\) could not be read as JSON; repository settings \(.+\) \d+ missing\.$/);
  assert.ok(run.lines.includes(`Stopped: \`${pc.settings}\` could not be read as JSON, so its lines were not counted and --apply would stop on it. Next: fix that file by hand, then run toolkit permissions again.`), run.text);
  assert.doesNotMatch(run.text, /```/);
  assert.ok(!run.text.includes('toolkit-permissions.cjs" --apply'), 'no command that would stop');
  assert.equal(run.lines.at(-1), OFFER);
});

test('7: Codex: the rules file is named with its missing rules; the repository rules are pasted by hand', t => {
  const pc = computer(t);
  const built = new permissions.PermissionBlocks(pc.deps).build({ host: 'codex' });
  const rules = block => permissions.ruleKeys(block.text).length;
  const run = print(pc, ['--host', 'codex']);
  assert.equal(run.code, 0, run.err);
  assert.equal(run.lines[0], `Toolkit permission lines for Codex: computer rules (\`${built.blocks[0].target}\`) ${rules(built.blocks[0])} missing; repository rules (\`${built.blocks[1].target}\`) ${rules(built.blocks[1])} missing, pasted by hand (say yes for the details).`);
  assert.ok(run.text.includes(fenced(permissions.applyLine(built).command)));
  assert.equal(run.lines.at(-1), OFFER);
  // Only the repository rules out of date: --apply would not write them, so no command.
  write(pc.rules, built.blocks[0].text);
  const handOnly = print(pc, ['--host', 'codex']);
  assert.match(handOnly.lines[0], /computer rules \(.+\) up to date; repository rules \(.+\) \d+ missing, pasted by hand/);
  assert.doesNotMatch(handOnly.text, /```/);
});

test('8: --details goes with the text print only', t => {
  const pc = computer(t);
  for (const argv of [['--details', '--check', pc.settings], ['--json', '--details'], ['--details', '--format', 'allowed-tools']]) {
    const run = print(pc, argv);
    assert.equal(run.code, 2, argv.join(' '));
    assert.equal(run.text, '', argv.join(' '));
    assert.match(run.err, /--details goes with the plain print only[\s\S]*Usage: /);
  }
  assert.match(permissions.USAGE, /\[--details\]/);
});

test('9: --json, --format allowed-tools and --check print as before', t => {
  const pc = computer(t);
  const built = new permissions.PermissionBlocks(pc.deps).build();
  assert.deepEqual(JSON.parse(print(pc, ['--json']).text), JSON.parse(JSON.stringify(built)));
  assert.equal(print(pc, ['--format', 'allowed-tools']).text, `${built.blocks.flatMap(block => block.allow).join('\n')}\n`);
});

test('10: fileStates gives each printed file its counts, and permissionsState is their sum', t => {
  const pc = computer(t);
  const owner = new permissions.PermissionBlocks(pc.deps);
  const block = owner.build({ scope: 'computer' }).blocks[0];
  write(pc.settings, JSON.stringify({ permissions: { allow: [...block.allow.slice(2), 'Bash(node "/old/repo/scripts/toolkit-tasks.cjs" *)'] } }));
  const built = owner.build();
  const states = owner.fileStates(built);
  assert.deepEqual(states.map(state => [state.scope, state.host, slashed(state.target)]), built.blocks.map(item => [item.scope, item.host, slashed(item.target)]));
  const all = item => item.allow.length + item.ask.length + item.autoMode.length;
  assert.deepEqual(states.map(({ wanted, missing, stale, unreadable }) => ({ wanted, missing, stale, unreadable })), [
    { wanted: all(built.blocks[0]), missing: 2 + built.blocks[0].ask.length + built.blocks[0].autoMode.length, stale: 1, unreadable: false },
    { wanted: all(built.blocks[1]), missing: all(built.blocks[1]), stale: 0, unreadable: false },
  ]);
  // permissionsState reads the real computer: it must be the sum of fileStates for the same blocks.
  const source = fs.readFileSync(path.join(ROOT, 'repo', 'scripts', 'toolkit-permissions.cjs'), 'utf8');
  const body = source.slice(source.indexOf('function permissionsState('), source.indexOf('// Exports first'));
  assert.match(body, /owner\.fileStates\(built\)/, 'permissionsState sums fileStates');
  assert.doesNotMatch(body, /readFileSync|existsSync|\.check\(/, 'and keeps no second copy of the counting');
  write(pc.settings, '{ broken');
  assert.equal(owner.fileStates(owner.build({ scope: 'computer' }))[0].unreadable, true);
});

test('10b: permissionsState keeps its values on a real temporary home', t => {
  const pc = computer(t, { governed: false });
  const keep = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, CODEX_HOME: process.env.CODEX_HOME };
  t.after(() => { for (const [key, value] of Object.entries(keep)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } });
  // A real home whose Toolkit folder is this checkout, so permissionsState's default owner reads it.
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-perm-state-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  write(path.join(home, '.ai-agent-toolkit', 'current', 'state.json'), JSON.stringify({ repo_path: ROOT }));
  process.env.HOME = home; process.env.USERPROFILE = home; delete process.env.CLAUDE_CONFIG_DIR; delete process.env.CODEX_HOME;
  assert.equal(os.homedir(), home, 'the home folder comes from the environment, so nothing below reads the real one');
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-perm-out-'));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  const empty = permissions.permissionsState(outside, { host: 'claude' });
  assert.equal(empty.checked, true);
  assert.equal(empty.missing, empty.wanted);
  assert.equal(empty.stale, 0);
  const owner = new permissions.PermissionBlocks();
  const block = owner.build({ scope: 'computer', repoRoot: outside }).blocks[0];
  write(path.join(home, '.claude', 'settings.json'), JSON.stringify({ permissions: { allow: [...block.allow.slice(1), 'Bash(node "/old/repo/scripts/toolkit-tasks.cjs" *)'], ask: block.ask }, autoMode: { allow: ['$defaults', ...block.autoMode] } }));
  const some = permissions.permissionsState(outside, { host: 'claude' });
  assert.deepEqual([some.wanted, some.missing, some.stale], [empty.wanted, 1, 1]);
  const codex = permissions.permissionsState(outside, { host: 'codex' });
  assert.equal(codex.missing, codex.wanted);
  write(path.join(home, '.claude', 'settings.json'), '{ broken');
  assert.throws(() => permissions.permissionsState(outside, { host: 'claude' }), /could not be read as JSON/);
});

test('11: the short form never writes', t => {
  const pc = computer(t);
  write(pc.settings, JSON.stringify({}));
  const attempts = [];
  const guarded = new Proxy(pc.deps.fs, { get: (target, key) => (/^(?:read|exists|lstat|stat|realpath)/.test(String(key)) || typeof target[key] !== 'function' ? target[key] : () => { attempts.push(String(key)); throw new Error(`write attempted: ${String(key)}`); }) });
  const before = fs.readFileSync(pc.settings, 'utf8');
  assert.equal(print(pc, [], { fs: guarded }).code, 0);
  assert.deepEqual(attempts, []);
  assert.equal(fs.readFileSync(pc.settings, 'utf8'), before);
  assert.equal(fs.existsSync(pc.local), false);
});

test('12: --details stays an allowed print on both apps, never an ask', t => {
  const pc = computer(t, { governed: false });
  const claude = new permissions.PermissionBlocks(pc.deps).build({ scope: 'computer' }).blocks[0];
  const glob = line => new RegExp(`^${line.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
  const call = `Bash(node "${TK}/repo/scripts/toolkit-permissions.cjs" --details)`;
  assert.ok(claude.allow.some(line => glob(line).test(call)), 'an allow line matches');
  assert.ok(!claude.ask.some(line => glob(line).test(call)), 'no ask line matches');
  const codex = new permissions.PermissionBlocks(pc.deps).build({ host: 'codex', scope: 'computer' }).blocks[0];
  const rules = [...codex.text.matchAll(/pattern = (\[[^\n]+\]),\n {4}decision = "(\w+)"/g)].map(match => [JSON.parse(match[1]), match[2]]);
  const decide = tokens => { const hits = rules.filter(([pattern]) => pattern.every((token, index) => tokens[index] === token)).map(([, decision]) => decision); return hits.includes('prompt') ? 'prompt' : hits.includes('allow') ? 'allow' : 'none'; };
  assert.equal(decide(['node', `${TK}/repo/scripts/toolkit-permissions.cjs`, '--details']), 'allow');
});

test('13: the skill shows the short form, asks, and shows the details only on a yes', () => {
  const skill = fs.readFileSync(path.join(ROOT, 'skills', 'toolkit-setup', 'SKILL.md'), 'utf8');
  const section = skill.slice(skill.indexOf('## Permission blocks'), skill.indexOf('\n## ', skill.indexOf('## Permission blocks') + 1));
  assert.match(section, /show its output as printed/i);
  assert.match(section, /only (?:on|after) (?:the owner's|a) yes[^.]*--details/i);
  assert.doesNotMatch(section, /^Show the printed table and blocks to the owner in your reply, in full/m, 'the old show-everything rule is gone');
  // The offer to add the block belongs to the details reply, so the short reply ends with one question.
  assert.match(section, /In that details reply only, give the shortcut[^.]*offer to add the block[^.]*; the short reply ends with the details offer alone\./);
  const bridge = fs.readFileSync(path.join(ROOT, 'repo', 'docs', 'TOOLKIT-LOCAL-BRIDGE.md'), 'utf8');
  assert.match(bridge, /`--details`/);
  // Both copies of the safety-gates playbook route an agent here; neither may still say the default print shows the blocks.
  for (const rel of ['repo/docs/agent-playbooks/safety-gates.md', 'skills/toolkit-playbooks/safety-gates.md']) {
    const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.doesNotMatch(text, /`toolkit permissions` prints the paste-once blocks|Show the printed block in full/, rel);
    assert.match(text, /only on the owner's yes, run it with `--details` and show the paste-once blocks in full/, rel);
  }
});
