'use strict';

// What becomes of a shell call when the merge hold's folder check breaks off before it has an answer (#2366 row 86): it
// throws, runs out of memory or runs out of time, or its file does not load. Each hook runs as its own program through its
// hooks.json command, and its end is read as the host reads it (the hook pack's reader). The check is broken by
// support/broken-folder-check.cjs, and once by a line that really fills the memory. BREAK is the break list of
// toolkit-folder-screen.cjs: for each place there that lets a line go, lines that meet it as coded and must still be held.
// No line is run.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const pack = require('../scripts/toolkit-hook-pack.cjs');
const screen = require('../scripts/toolkit-folder-screen.cjs');
const { SHELL_TOOL_NAMES, spellingReadings } = require('../scripts/toolkit-shell-call.cjs');
const { HookStarter } = require('../scripts/toolkit-hook-pack-starter.cjs');
const { GitBash } = require('../scripts/toolkit-git-bash.cjs');
const hostile = require('./support/hostile-inputs.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const SHELL = process.platform === 'win32' ? new GitBash().find().bash : '/bin/sh';
const support = name => `--require "${path.join(__dirname, 'support', name).replace(/\\/g, '/')}"`;
const CLEAN = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:TOOLKIT_|CLAUDE|ANTHROPIC|CODEX|GIT_|GH_|GITHUB_|NODE_OPTIONS$)/i.test(key)));
// Each app's hook that asks the folder check, and how late its process must be for its own time limit to come soon.
const APPS = {
  claude: { hooks: '.claude-plugin/hooks/hooks.json', script: 'toolkit-governance-hook.cjs', late: '103500' },
  codex: { hooks: '.codex-plugin/hooks/hooks.json', script: 'toolkit-codex-helper-hook.cjs', late: '108500' },
};
for (const app of Object.values(APPS)) app.hook = JSON.parse(fs.readFileSync(path.join(ROOT, app.hooks), 'utf8')).hooks.PreToolUse.find(({ matcher, hooks }) => new RegExp(matcher).test('Bash') && hooks[0].command.includes(app.script)).hooks[0];
const starter = new HookStarter();
test.after(() => starter.close());

// A home with Toolkit's folder in it, and a folder elsewhere to work in, in no repository.
function place(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-breaks-off-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const [home, work] = ['home', 'work'].map(name => path.join(root, name));
  for (const folder of [path.join(home, '.ai-agent-toolkit', 'env'), path.join(work, 'sub')]) fs.mkdirSync(folder, { recursive: true });
  fs.symlinkSync(home, path.join(work, 'uplink'), 'junction');
  return { root, home, work, slashed: work.replaceAll('\\', '/') };
}
// One call as an app makes it, and what the app then does. `stopAfter` stands for the app's own limit.
async function ask(app, at, command, { how = '', late = false, node = '', stopAfter = 100000, cwd = at.work, env = {}, call = { tool_name: 'Bash', tool_input: { command } } } = {}) {
  const { hook, late: lateMs } = APPS[app];
  const result = await starter.start({ file: SHELL, args: ['-c', pack.hostCommand(app, hook, ROOT)], input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'user', cwd, ...call }), cwd: at.work, timeout: stopAfter,
    env: { ...CLEAN, HOME: at.home, USERPROFILE: at.home, BREAK_CHECK: how, ...(late ? { SLOW_LATE_MS: lateMs } : {}), NODE_OPTIONS: [node, support('slow-computer.cjs'), support('broken-folder-check.cjs')].filter(Boolean).join(' '), ...env } });
  return pack.hookDecision(app, hook, result, 'PreToolUse');
}

// Lines the working check refuses, each for another reason, and calls that cannot reach Toolkit's folder unseen.
const REACHES = ['cat /proc/self/cwd/x', "S='.ai*'; cat ~/$S/x", 'cd uplink; ls -a', 'ln -s ~ up; ls up/x'];
const runs = at => ['ls -la', 'npm test 2>&1 | tail -5', `cd "${at.slashed}/sub" && node --test x.test.cjs`, 'for f in a b; do echo "$f"; done',
  'node ~/.ai-agent-toolkit/source/ai-agent-toolkit/repo/scripts/setup-toolkit.cjs --execute'];
// The words of a refusal: that the check failed and the line was not run, that a plain retry is right, and what to do when it
// is held again. Never a path, a text of the line, a stack, or that somebody is to blame.
const SAYS = /broke off before it had an answer, so the command was not run\. Nothing is known to be wrong with the command: run the same command again\. If it is held again, .*`setup toolkit`/;
const TELLS_NOTHING = text => !/\n\s*at |Error|\/proc|uplink|\.ai\*|GitHub/.test(text);

test('red-first (#2366 row 86): a folder check that throws holds a line that may reach the folder, on both apps, and nothing else', async t => {
  const at = place(t);
  for (const app of Object.keys(APPS)) {
    const [held, went, whole] = await Promise.all([REACHES, runs(at), REACHES.slice(0, 1)].map((lines, set) => Promise.all(lines.map(line => ask(app, at, line, { how: set < 2 ? 'throw' : '' })))));
    assert.deepEqual(held.map(({ decision }) => decision), REACHES.map(() => 'deny'), app);
    for (const { text } of held) assert.ok(SAYS.test(text) && TELLS_NOTHING(text), text);
    assert.deepEqual(went.map(({ decision, text = '' }) => decision + text), runs(at).map(() => 'allow'), app);
    // The check that works still answers for itself.
    assert.match(whole[0].text, /goes through a system path/);
    // A call that starts in Toolkit's own folder is held whatever it runs.
    assert.match((await ask(app, at, 'ls', { how: 'throw', cwd: path.join(at.home, '.ai-agent-toolkit') })).text, /Toolkit/);
  }
});

test('red-first (#2366 row 86): a folder check that runs out of memory holds the line, on both apps', async t => {
  const at = place(t);
  const small = { how: 'memory', node: '--max-old-space-size=90' };
  const [claude, codex, ordinary] = await Promise.all([ask('claude', at, REACHES[1], small), ask('codex', at, REACHES[1], small), ask('codex', at, 'ls -la', small)]);
  // Node ends the process, so Claude Code's onFailure refuses, and the words are the app's with the hook's status message.
  assert.deepEqual([claude.decision, claude.reason], ['deny', 'toolkit-governance-hook:failure']);
  assert.match(APPS.claude.hook.statusMessage, /if it fails, the check broke off: run the step again$/);
  assert.match(APPS.claude.hook.command, /# If this failed or timed out, run the same call again\.$/);
  // Codex runs a call whose hook dies, so the check runs in a process of its own there.
  assert.deepEqual([codex.decision, codex.reason], ['deny', 'toolkit-codex-helper-hook']);
  assert.match(codex.text, /could not check this call .* so it refused it.*Retry it; if this repeats, do the same work in smaller commands/);
  assert.equal(ordinary.decision, 'allow');
});

test('red-first (#2366 row 86): a line that fills the memory by itself is held, on both apps', async t => {
  const at = place(t);
  // Each value stays below the longest line, and all together they are some 2 GB.
  const line = `A0=a; ${Array.from({ length: 19 }, (_, link) => `A${link + 1}=$A${link}$A${link}; `).join('')}${Array.from({ length: 4000 }, (_, name) => `B${name}=$A19; `).join('')}cat /proc/self/cwd/x`;
  for (const { decision } of await Promise.all(Object.keys(APPS).map(app => ask(app, at, line, { node: '--max-old-space-size=200' })))) assert.equal(decision, 'deny');
});

test('red-first (#2366 row 86): a folder check that never ends holds the line in time, on both apps', async t => {
  const at = place(t);
  const [claude, codex] = await Promise.all(Object.keys(APPS).map(app => ask(app, at, REACHES[1], { how: 'never', late: true, stopAfter: 60000 })));
  assert.deepEqual([claude.decision, codex.decision, codex.reason], ['deny', 'deny', 'toolkit-codex-helper-hook']);
  assert.match(codex.text, /the check did not finish within 110 seconds/);
});

// Such a line is longer than Toolkit reads, so the folder check has no answer either. Codex's hook refuses every one for its
// length, and both hooks refuse one with too many braces to read.
test('red-first (#2366 row 86): a line too long to read is held where it may reach the folder, and runs elsewhere', async t => {
  const at = place(t);
  const long = `echo ${'x'.repeat(1 << 20)}`;
  const [held, moved, went] = await Promise.all([`${long}; cat /proc/self/cwd/x`, `cd uplink; ${long}`, long].map(line => ask('claude', at, line)));
  assert.deepEqual([held.decision, moved.decision, went.decision], ['deny', 'deny', 'allow']);
});

test('with the screen gone too, every shell call but a plain git read is held, and no other call', async t => {
  const at = place(t);
  const how = { how: 'unloaded' };
  for (const app of Object.keys(APPS)) {
    const [line, other] = await Promise.all([ask(app, at, 'ls', how), ask(app, at, '', { ...how, call: { tool_name: 'Write', tool_input: { file_path: 'x.md', content: 'cd ..' } } })]);
    assert.deepEqual([line.decision, other.decision], ['deny', 'allow'], app);
    assert.match(line.text, /missing or damaged, so the command was not run\. Nothing is known to be wrong with the command: run it again once\./);
    // Break list of the plain git read: the read itself goes, and none of what looks like one with more in it.
    const reads = ['git status', 'git status; cat /proc/self/cwd/x', 'git log > x', 'git -C "$S" log', 'git diff --output=x', 'git status && cd ..', 'git log $(cat x)', 'git status\ncd sub', 'git -c core.pager=x log'];
    assert.deepEqual((await Promise.all(reads.map(read => ask(app, at, read, how)))).map(({ decision }) => decision), reads.map((read, at) => (at ? 'deny' : 'allow')), app);
  }
});

test('a second try after the check broke off gets the check\'s own answer', async t => {
  const at = place(t);
  for (const app of Object.keys(APPS)) for (const [line, second] of [[REACHES[0], /goes through a system path/], ['cd sub && ls', null]]) {
    const how = { how: 'throw', env: { BREAK_ONCE: path.join(at.root, `${app}-${line.length}`) } };
    assert.match((await ask(app, at, line, how)).text, SAYS);
    const again = await ask(app, at, line, how);
    if (second) assert.match(again.text, second); else assert.equal(again.decision, 'allow', again.text);
  }
});

// ---- the screen ----

// By place: lines that meet its condition and must still be held: a plain one, one with a command behind it, one with a second
// of its kind, and one where something cannot be read. When main's check threw, 59 of these 61 ran. {work}, {home} and {up} are the folders of place().
const BREAK = {
  'a plain move to a folder elsewhere': ['cd {work}/uplink; ls', 'cd {work} && cd sub; ls', 'cd {work}; cd {home}; ls', `cd "{work}/a\0b"; ls`, 'cd {work}/..; ls', 'cd "{work}"/../home; ls', 'cd "{work}\\"; ls', 'cd "{work}\\"; ls "; cd sub; ls', 'cd {work} x; ls', 'cd "$PWD"; ls', "cd '{home}/.ai-agent-toolkit/env' && ls", 'cd /proc; cat self/cwd/x', 'cd() { :; }; cd {work}', 'cd; ls', 'cd {work}; popd', '(cd sub; ls)', '$(cd sub)ls', 'if cd sub; then ls; fi', 'c"d" sub; ls', 'c^d sub & type x', 'pushd {work}; ls', 'Set-Location sub; ls'],
  'a plain device': ['cat /dev/stdin/x', 'cat </dev/null; cat /dev/fd/3', 'cat /dev/null /dev/fd/0', 'cat /dev/nullx', 'cat /dev/null/../fd/3', 'cat "/pro"c/self/cwd/x', 'cat \\\\?\\proc\\x'],
  'a value that nothing in the line gives': ['S="*"; cat $S', 'ls; export S=a*; cat $S; ls', 'S=a T=b*; cat $S $T', "read S <<< '*'; cat $S", "printf -v S '\\x2a'; cat $S", "S[0]='*'; cat $S", "S+=*; cat $S", `bash -c -x 'S=inl*; cat $S'`, `gh api x -f a=b; S='*'; cat $S`, "gh api x -f a=b -H S='*'; cat $S", "set -- '*'; cat $1", 'S[${x[0]}]=*; cat $S'],
  'a name of values that is no place': ['A=ro; cat /p${A}c/self/cwd/x', 'A=/p; B=roc; cat $A$B/self/cwd/x; ls', 'X=.; Y=$X$X; cat /usr/$Y/x', 'X=proc; cat /$X/self/cwd/x', 'for A in ro; do cat /p${A}c/self/cwd/x; done', 'X=/usr/.; cat ${X}./x', 'export Y=/de Z=v/fd; cat "$Y$Z"/3'],
  'one command that brings a link': ['ln -s ~ up; cat up/x', 'ln -s ~ up\ncat up/x', 'mv a b; mv c d', 'cat $(ln -s ~ up)up/x', '/bin/ln.exe -s ~ up && cat up/x', '"ln" -s ~ up & cat up/x', 'cat `cp -a a b`/x'],
  'Toolkit\'s folder by its name': ['sh ~/.ai-agent-toolkit/x', 'ls; bash < ~/.ai-agent-toolkit/x', 'CDPATH=~/.ai-agent-toolkit ls', "eval 'ls ~/.ai-agent-toolkit'", '. ./x; pwsh.exe -File ~/.ai-agent-toolkit/x.ps1', 'HOME=~/.ai-agent-toolkit; ls ~'],
};
const GOES = ['ls', 'npm test && git status', 'cd {work} && ls *.md', 'cd "{work}/sub"; npm ci; cd {work}', 'cat a >/dev/null 2>&1 </dev/null', 'S=a; echo "$S"', 'ls *.md | wc -l', 'mv a b', 'git log main..HEAD', 'git diff a...b -- x', "gh api graphql -f query='{ a[0] }' --jq \"$Q\"", 'for f in *.md; do wc -l "$f"; done', 'echo "$D/x.md"; D=1', 'cat ~/.ai-agent-toolkit/source/x', 'echo abcd; npm run cd-tools; cat x.cd'];

test('break list (#2366 row 86): what meets the condition of a place where the screen lets a line go is still held', t => {
  const at = place(t);
  const before = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  t.after(() => { for (const [key, value] of Object.entries(before)) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  Object.assign(process.env, { HOME: at.home, USERPROFILE: at.home });
  const filled = line => line.replaceAll('{work}', at.slashed).replaceAll('{home}', at.home.replaceAll('\\', '/'));
  const held = (line, call = {}) => Boolean(screen.brokeOff({ cwd: at.work, tool_name: 'Bash', tool_input: { command: filled(line) }, ...call }, { shellTools: new Set(SHELL_TOOL_NAMES), spelled: spellingReadings }));
  assert.deepEqual(Object.entries(BREAK).flatMap(([where, lines]) => lines.filter(line => !held(line)).map(line => `${where} | ${line}`)), []);
  assert.deepEqual(GOES.filter(line => held(line)), []);
  // A call by its tool and its fields: each shell tool, a line in pieces or under another name, and a folder of its own.
  // The names each hook gives the screen: together all shell tools, and Codex's by its own test.
  const names = ['toolkit-governance-hook', 'toolkit-codex-helper-hook'].flatMap(hook => [...require(`../scripts/${hook}.cjs`).SHELL_TOOL_NAMES]);
  assert.deepEqual([...new Set(names)].sort(), [...SHELL_TOOL_NAMES].sort());
  for (const call of [...SHELL_TOOL_NAMES.map(tool_name => ({ tool_name, tool_input: { command: 'cd sub' } })), { tool_input: { cmd: ['bash', '-lc', 'cd sub'] } }, { tool_input: { script: 'cd sub' } }, { tool_input: { command: 'ls', workdir: '../home/.ai-agent-toolkit' } },
    { tool_input: { command: 'ls', cwd: '~/.ai-agent-toolkit/env' } }, { tool_input: { command: 'ls' }, cwd: path.join(at.work, 'uplink', '.ai-agent-toolkit') }, { tool_input: { command: 'ls' }, cwd: `${at.work}\0` }]) assert.ok(held('', call), JSON.stringify(call));
  for (const call of [{ tool_name: 'Write', tool_input: { command: 'cd sub' } }, { tool_name: undefined }, { tool_input: { command: 'ls', description: 'cd into sub' } }]) assert.ok(!held('', call), JSON.stringify(call));
});

// It is asked about each shell call on Codex, so no text may make it slow.
test('the screen reads a long line in step with its length', () => {
  for (const piece of [' ', 'a', '-a ', 'a[', '$a', '${', 'cd ', 'cd /x;', '; ', '..', '/proc', '--field ', "'", 'a=', '{a', '(', '\n']) {
    const read = hostile.timing(text => screen.mayReach(text, { spelled: spellingReadings }), size => `S=1; $S * ${piece.repeat(Math.floor(size / piece.length))}`, { startSize: 1 << 14, maxSize: 1 << 18 });
    assert.ok(read.ok, `${piece}: ${read.message}`);
  }
});
