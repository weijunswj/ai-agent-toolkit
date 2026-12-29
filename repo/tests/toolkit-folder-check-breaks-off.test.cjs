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
const { SHELL_TOOL_NAMES } = require('../scripts/toolkit-shell-call.cjs');
const { HookStarter } = require('../scripts/toolkit-hook-pack-starter.cjs');
const { GitBash } = require('../scripts/toolkit-git-bash.cjs');
const hostile = require('./support/hostile-inputs.cjs');
const { makerOf } = require('./support/plain-line-maker.cjs');
const { computer } = require('./support/toolkit-folder-computer.cjs');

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
const runs = at => ['ls -la', 'npm test 2>&1 | tail -5', `cd "${at.slashed}/sub" && node --test x.test.cjs`, 'git log --oneline main..HEAD > out.txt',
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
// length. One with too many braces to read is another matter: people write such scripts, so it runs as it did.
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
// of its kind, and one where something cannot be read. {work} and {home} are the folders of place(), and {drive} is
// the home as Git Bash names it (`/c/...`).
const BREAK = {
  'a plain move to a folder elsewhere': ['cd {work}/uplink; ls', 'cd {work} && cd sub; ls', 'cd {work}; cd {home}; ls', 'cd "{work}/a\0b"; ls', 'cd {work}/..; ls', 'cd "{work}"/../home; ls', 'cd /usr/..{drive}; ls', 'cd {work} x; ls', 'cd "$PWD"; ls', "cd '{home}/.ai-agent-toolkit/env' && ls", 'cd /proc; cat self/cwd/x', 'cd /dev/stdin; ls', 'cd /; ls', 'cd {work}/sub-HOME=y; ls', 'cd "{work}/%cd%"; ls', 'cd {work}/upl*; ls', "cd '{work}/$S'; ls", "cd '{work}/{a,b}'; ls", 'cd; ls', 'cd 2>{work}/sub; ls', 'cd < {work}; ls', '> {work} cd; ls', 'cd -; ls', '"cd" sub; ls', 'Set-Location sub; ls', 'cd ~/.ai-agent-toolkit; ls', `${'cd {work}; '.repeat(65)}ls`],
  'a listed program': ['find . -name x', 'ls; bash x.sh', 'cat x; cp -r a b; mv c d', 'S=x cat a', 'cat/x a', 'ls.exe.exe', './cat x', 'pushd {work}; ls', 'cat x; popd', 'if ls; then ls; fi', 'X=1; ls', 'ln -s ~ up; cat up/x', 'cat x | xargs ls', 'read S <<< x; ls', 'time ls', 'cd() { :; }; cd {work}', 'eval ls', '. ./x', 'cat x # y', '> cat find .', 'ls; 2>cat ln -s ~ up', '< ls', 'cat x >', 'cat x > > y', 'cat x >; ls'],
  'a word that is written out': ['cat "$S"', 'ls; cat $S/x', 'cat a$(ls)b `ls`', 'cat {a,b}', 'cat "{work}\\"; ls', 'cat "{work}\\"; ls "; cd sub; ls', 'cat a\\ b', "cat $'a'", 'cat a^b', 'cat [a]', 'cat <<< x', 'cat <<x\na\nx', 'cat <(ls)', '(ls)', 'ls & ls', 'cat \u201cx', 'cat a\rcd sub', 'cat "a\u2028b"', "cat 'a\u2028b'", "cat 'a\u2018; cd sub; \u2018b'", 'cat "a\u201d; cd sub; \u201cb"', 'cat "a\\\u201d; cd sub; \\\u201cb"', "cat 'x"],
  'the home folder by its name': ['ls ~x', 'ls; ls ~-/x', 'ls ~/x --file=~+/x', 'ls $HOMEx/a', 'ls $HOME', 'ls "a$HOME/x"', "HOME=/x; ls ~/x", 'ls ~/../x', 'ls "${HOME:-x}/a"'],
  'an argument that moves nothing and runs nothing': ['grep a cd sub', 'ls ~/.ai-agent-toolkit; grep a bash', 'cat x /bin/sh cmd.exe', "cat x; echo 'cd' sub", 'echo a CD Set-Location', 'grep a "x;" alias a=b', 'echo CDPATH=/x', 'grep a HOME', 'echo autocd', 'cat x; PWD x', 'echo x AUTO_CD', "cat --% 'a | cd #'"],
  "a word that names none of Toolkit's saved files": ['cat ~/.ai-agent-toolkit/user-state/x', 'echo {} > ~/.ai-agent-toolkit/user-state/governance-reply-tickets.v1.json', 'ls; git diff --stat x/.ai-agent-toolkit/user-state/a.json x/.ai-agent-toolkit/user-state/b.json', 'rm -rf user-state', 'cat x us"er-st"ate', 'cat ~/.ai-agent-toolkit/user-state/merge-approvals.json', 'echo TOOLKIT_HOST_SESSION'],
  'a wildcard': ['cat */x', 'ls; cat up*/x', 'cat a* .* b*', 'cat .ai*/env/x', 'cat .?/x', 'cat "a"*/x', 'cat --file=.*', 'cat ~/*/x', 'cat {work}/*/x'],
  'a plain device': ['cat /dev/stdin/x', 'cat </dev/null; cat /dev/fd/3', 'cat /dev/null /dev/fd/0', 'cat /dev/nullx', 'cat /dev/null/../fd/3', 'cat /dev/stdin@x', 'cat --file=/dev/fd/3'],
  'a path with no step up and no system place': ['cat ../x', 'ls; cat a/../../x', 'cat a/.. b/..', 'cat "/pro"c/self/cwd/x', 'cat \\\\?\\proc\\x', "cat '\\\\?\\proc\\x'", 'cat .""./x', 'cat --file=../x', 'cat x:../y', 'cat //proc/self/cwd/x', 'cat /./dev/fd/3', 'cat "/{d,p}ev/fd/3"', 'cat "/usr/{a,.}{b,.}/c"', 'grep -f/proc/self/cwd/x a', 'curl -d@/dev/fd/3 a', 'git show main:/proc/x', `node -e "f('/proc/self/cwd/x')"`],
};
const GOES = ['ls', 'npm test && git status', 'cd {work} && ls *.md', 'cd "{work}/sub"; npm ci; cd {work}', 'cat a >/dev/null 2>&1 </dev/null', '> out.txt cat a', 'ls *.md | wc -l', 'git log main..HEAD', 'git diff a...b -- x', "gh api x --jq '.[] | {a, b}'", 'echo "a (b) & c; d"', 'cat a.b* "x y"', 'grep -E "a*/b" x', 'cd /made/dev/app && npm test', 'ls /home /made/home', 'grep "cd x" a.cd', 'cat ~/dev/x C:/dev/y a/proc/z ./dev/x', 'echo abcd; npm run cd-tools; cat x.cd', 'Get-Content x.md | Select-Object -First 3'];
// What looks at a broken check and repairs it: the way out, which must stay open. A home may lie in a folder called `home`.
const CHECKOUT = '/home/pat/.ai-agent-toolkit/source/ai-agent-toolkit';
const STEPS = [...[CHECKOUT, '{home}/.ai-agent-toolkit/source/ai-agent-toolkit', ...['~', '$HOME', '${HOME}'].map(home => `${home}/.ai-agent-toolkit/source/ai-agent-toolkit`)].map(at => `node ${at}/repo/scripts/setup-toolkit.cjs --execute --profile auto-main`),
  'node "$HOME/.ai-agent-toolkit/source/ai-agent-toolkit/repo/scripts/setup-toolkit.cjs" --execute', `node "${CHECKOUT}/repo/scripts/toolkit-commands.cjs" "setup toolkit"`, `node ${CHECKOUT}/repo/scripts/toolkit-local-bridge.cjs --audit`,
  `ls -la ${CHECKOUT}/repo`, `cat "${CHECKOUT}/package.json"`, `grep -rn "a b" ${CHECKOUT}/repo/scripts | head -5`, `git -C "${CHECKOUT}" status`, `node --check ${CHECKOUT}/repo/scripts/toolkit-merge-hold.cjs`];
const HOME_SET = ['HOME=/x', 'export HOME=/x', 'read HOME', 'printf -v HOME /x', 'HOME+=/x', 'env HOME=/x'];

test('break list (#2366 row 86): what meets the condition of a place where the screen lets a line go is still held', t => {
  const at = place(t);
  const before = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  t.after(() => { for (const [key, value] of Object.entries(before)) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  Object.assign(process.env, { HOME: at.home, USERPROFILE: at.home });
  const filled = line => line.replaceAll('{work}', at.slashed).replaceAll('{home}', at.home.replaceAll('\\', '/')).replaceAll('{drive}', at.home.replaceAll('\\', '/').replace(/^([A-Z]):/i, '/$1'));
  const held = (line, call = {}) => Boolean(screen.brokeOff({ cwd: at.work, tool_name: 'Bash', tool_input: { command: filled(line) }, ...call }, { shellTools: new Set(SHELL_TOOL_NAMES) }));
  assert.deepEqual(Object.entries(BREAK).flatMap(([where, lines]) => lines.filter(line => !held(line)).map(line => `${where} | ${line}`)), []);
  assert.deepEqual([...GOES, ...STEPS].filter(line => held(line)), []);
  assert.deepEqual(HOME_SET.flatMap(set => [`${set}; ${STEPS[3]}`, `${set} ${STEPS[3]}`, `${set} && ls ~/.ai-agent-toolkit`]).filter(line => !held(line)), []);
  // A call by its tool and its fields: each shell tool, a line in pieces or under another name, and a folder of its own.
  // The names each hook gives the screen: together all shell tools, and Codex's by its own test.
  const names = ['toolkit-governance-hook', 'toolkit-codex-helper-hook'].flatMap(hook => [...require(`../scripts/${hook}.cjs`).SHELL_TOOL_NAMES]);
  assert.deepEqual([...new Set(names)].sort(), [...SHELL_TOOL_NAMES].sort());
  for (const call of [...SHELL_TOOL_NAMES.map(tool_name => ({ tool_name, tool_input: { command: 'cd sub' } })), { tool_input: { cmd: ['bash', '-lc', 'cd sub'] } }, { tool_input: { script: 'cd sub' } }, { tool_input: { command: 'ls', workdir: '../home/.ai-agent-toolkit' } },
    { tool_input: { command: 'ls', cwd: '~/.ai-agent-toolkit/env' } }, { tool_input: { command: 'ls' }, cwd: path.join(at.work, 'uplink', '.ai-agent-toolkit') }, { tool_input: { command: 'ls' }, cwd: `${at.work}\0` }]) assert.ok(held('', call), JSON.stringify(call));
  for (const call of [{ tool_name: 'Write', tool_input: { command: 'cd sub' } }, { tool_name: undefined }, { tool_input: { command: 'ls', description: 'cd into sub' } }]) assert.ok(!held('', call), JSON.stringify(call));
});

// The computer of the folder check asks the screen about every line that the check refuses, and fails where the screen lets it go.
test('red-first (#2366 row 86): no made line that the working check refuses runs once the check breaks off', t => {
  const c = computer(t);
  const { line } = makerOf(2366);
  let [went, refused] = [0, 0];
  for (let made = 0; made < 3000; made += 1) {
    const text = line();
    // Its short names of folders stand for full paths, as a line that a person writes has them.
    const plain = text.replace(/\{(?:work|home|toolkit|checkout)\}/g, name => `/made/${name.slice(1, -1)}`);
    // Most lines that the screen holds teach nothing here, so one in ten of them is asked.
    if (screen.mayReach(plain) && made % 10) continue;
    went += 1;
    refused += Number(c.run(['', made % 3 ? 'bash' : 'powershell', 'work', text]) !== '');
  }
  t.diagnostic(`${went} asked, ${refused} refused by the check that works`);
  assert.ok(refused > 50 && went - refused > 50);
});

// Codex's hook asks it about each shell call before its own time limit starts, so no text may make it slow.
test('the screen reads a long line in step with its length, and looks up few folders', () => {
  for (const piece of [' ', 'a', '-a ', 'a/', 'ls;', '; ', '.', '..', '/proc', '--field ', "''", '""', 'a=', '\n', '* ', '"a" ', '$HOME/', '\\', "'", '"', '<', '"/.{', '"/{.a']) {
    const read = hostile.timing(text => screen.mayReach(text), size => `ls ${piece.repeat(Math.floor(size / piece.length))}`, { startSize: 1 << 14, maxSize: 1 << 18 });
    assert.ok(read.ok, `${piece}: ${read.message}`);
  }
  // Each of these moves was looked up, some 20 seconds for this line.
  const began = performance.now();
  assert.ok(screen.mayReach('cd /x;'.repeat(20000)));
  assert.ok(performance.now() - began < 2000);
});
