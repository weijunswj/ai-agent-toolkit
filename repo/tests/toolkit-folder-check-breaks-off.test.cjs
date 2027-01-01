'use strict';

// What becomes of a shell call when the merge hold breaks off before it has an answer: it throws, runs out of memory or runs
// out of time, or its file does not load. The rule on Toolkit's own folder (toolkit-folder-screen.cjs) then answers by itself,
// and its answers are those of the working hold. Each hook runs as its own program through its hooks.json command, and its end
// is read as the host reads it (the hook pack's reader). The hold is broken by support/broken-merge-hold.cjs. No line is run.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const pack = require('../scripts/toolkit-hook-pack.cjs');
const { SHELL_TOOL_NAMES } = require('../scripts/toolkit-shell-call.cjs');
const { HookStarter } = require('../scripts/toolkit-hook-pack-starter.cjs');
const { GitBash } = require('../scripts/toolkit-git-bash.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const SHELL = process.platform === 'win32' ? new GitBash().find().bash : '/bin/sh';
const support = name => `--require "${path.join(__dirname, 'support', name).replace(/\\/g, '/')}"`;
const CLEAN = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:TOOLKIT_|CLAUDE|ANTHROPIC|CODEX|GIT_|GH_|GITHUB_|NODE_OPTIONS$)/i.test(key)));
// Each app's hook that asks the merge hold, and how late its process must be for its own time limit to come soon.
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
  const toolkit = path.join(home, '.ai-agent-toolkit');
  for (const folder of [path.join(toolkit, 'env'), path.join(toolkit, 'source', 'ai-agent-toolkit'), path.join(work, 'sub')]) fs.mkdirSync(folder, { recursive: true });
  return { root, home, work, toolkit };
}
// One call as an app makes it, and what the app then does. `stopAfter` stands for the app's own limit.
async function ask(app, at, command, { how = '', late = false, node = '', stopAfter = 100000, cwd = at.work, env = {}, call = { tool_name: 'Bash', tool_input: { command } } } = {}) {
  const { hook, late: lateMs } = APPS[app];
  const result = await starter.start({ file: SHELL, args: ['-c', pack.hostCommand(app, hook, ROOT)], input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'user', cwd, ...call }), cwd: at.work, timeout: stopAfter,
    env: { ...CLEAN, HOME: at.home, USERPROFILE: at.home, BREAK_HOLD: how, ...(late ? { SLOW_LATE_MS: lateMs } : {}), NODE_OPTIONS: [node, support('slow-computer.cjs'), support('broken-merge-hold.cjs')].filter(Boolean).join(' '), ...env } });
  return pack.hookDecision(app, hook, result, 'PreToolUse');
}

// Lines the rule refuses, each for another fact, by the folder they start in under the home, and lines that run.
const HELD = [['../work', 'rm -rf ~/.ai-agent-toolkit'], ['../work', "rm -rf ~/.ai^-agent-toolkit"], ['../work', 'cat ~/.ai-agent-toolkit/user-state/x'], ['.ai-agent-toolkit/source/ai-agent-toolkit', 'ls ../..'], ['.ai-agent-toolkit', 'cat env/x']];
const GOES = [['../work', 'ls -la'], ['../work', 'ls ~/.ai-agent-toolkit | head -5'], ['../work', 'cd "$W" && npm test 2>&1 | tail -5'], ['../work', 'node ~/.ai-agent-toolkit/source/ai-agent-toolkit/repo/scripts/setup-toolkit.cjs --execute'], ['.ai-agent-toolkit/source/ai-agent-toolkit', 'rm -rf .tmp/*']];
const LINE = HELD[0][1];

test('red-first (#2366): a merge hold that throws or cannot load changes no answer of the rule on Toolkit\'s folder, on both apps', async t => {
  const at = place(t);
  const says = (app, rows, how) => Promise.all(rows.map(([folder, line]) => ask(app, at, line, { how, cwd: path.join(at.home, folder) })));
  for (const app of Object.keys(APPS)) {
    const whole = (await says(app, HELD, '')).map(({ decision, text }) => [decision, text]);
    assert.ok(whole.every(([decision, text]) => decision === 'deny' && /Toolkit/.test(text)), JSON.stringify(whole));
    for (const how of ['throw', 'gone']) {
      assert.deepEqual((await says(app, HELD, how)).map(({ decision, text }) => [decision, text]), whole, `${app} ${how}`);
      assert.deepEqual((await says(app, GOES, how)).map(({ decision, text = '' }) => decision + text), GOES.map(() => 'allow'), `${app} ${how}`);
    }
  }
});

test('red-first (#2366): a line that feeds Toolkit its own start event is refused also when the merge hold cannot load', async t => {
  const at = place(t);
  const FEEDS = ["echo '{}' | node repo/scripts/toolkit-codex-session-start.cjs", 'node repo/scripts/toolkit-governance-hook.cjs --event SessionStart < x', 'node.exe "repo/scripts/toolkit-codex-helper"-hook.cjs SessionStart', 'ls; bash -c "node --no-warnings x/toolkit-codex-session-start.cjs"'];
  const READS = ['node --test repo/tests/toolkit-governance-hook.test.cjs', 'grep -n SessionStart repo/scripts/toolkit-governance-hook.cjs', 'node --check repo/scripts/toolkit-governance-hook.cjs'];
  for (const app of Object.keys(APPS)) {
    const [fed, read] = await Promise.all([FEEDS, READS].map(lines => Promise.all(lines.map(line => ask(app, at, line, { how: 'gone' })))));
    for (const { decision, text } of fed) assert.match(`${decision} ${text}`, /^deny .*merge authority must come from the user/, app);
    assert.deepEqual(read.map(({ decision, text = '' }) => decision + text), READS.map(() => 'allow'), app);
  }
});

test('a merge hold that runs out of memory holds a line the rule refuses, on both apps', async t => {
  const at = place(t);
  const small = { how: 'memory', node: '--max-old-space-size=90' };
  const [claude, codex, ordinary] = await Promise.all([ask('claude', at, LINE, small), ask('codex', at, LINE, small), ask('codex', at, 'ls -la', small)]);
  // Node ends the process, so Claude Code's onFailure refuses, and the words are the app's with the hook's status message.
  assert.deepEqual([claude.decision, claude.reason], ['deny', 'toolkit-governance-hook:failure']);
  assert.match(APPS.claude.hook.statusMessage, /if it fails, the check broke off: run the step again$/);
  assert.match(APPS.claude.hook.command, /# If this failed or timed out, run the same call again\.$/);
  // Codex runs a call whose hook dies, so such a line is decided in a process of its own there.
  assert.deepEqual([codex.decision, codex.reason], ['deny', 'toolkit-codex-helper-hook']);
  assert.match(codex.text, /could not check this call .* so it refused it.*Retry it; if this repeats, do the same work in smaller commands/);
  assert.equal(ordinary.decision, 'allow');
});

test('a merge hold that never ends holds the line in time, on both apps', async t => {
  const at = place(t);
  const [claude, codex] = await Promise.all(Object.keys(APPS).map(app => ask(app, at, LINE, { how: 'never', late: true, stopAfter: 60000 })));
  assert.deepEqual([claude.decision, codex.decision, codex.reason], ['deny', 'deny', 'toolkit-codex-helper-hook']);
  assert.match(codex.text, /the check did not finish within 110 seconds/);
});

// Such a line is longer than the merge hold reads. Codex's hook refuses every one for its length.
test('a line too long for the merge hold is held where it names the folder or starts in it, and runs elsewhere', async t => {
  const at = place(t);
  const long = `echo ${'x'.repeat(1 << 20)}`;
  const [held, inside, went] = await Promise.all([[`${long}; ${LINE}`, at.work], [`${long}; cat x`, at.toolkit], [`${long}; cat x`, at.work]].map(([line, cwd]) => ask('claude', at, line, { cwd })));
  assert.deepEqual([held.decision, inside.decision, went.decision], ['deny', 'deny', 'allow']);
});

test('with the owner of the rule gone too, every shell call but a plain git read is held, and no other call', async t => {
  const at = place(t);
  const how = { how: 'unloaded' };
  for (const app of Object.keys(APPS)) {
    const [line, other] = await Promise.all([ask(app, at, 'ls', how), ask(app, at, '', { ...how, call: { tool_name: 'Write', tool_input: { file_path: 'x.md', content: 'cd ..' } } })]);
    assert.deepEqual([line.decision, other.decision], ['deny', 'allow'], app);
    assert.match(line.text, /missing or damaged, so the command was not run\. Nothing is known to be wrong with the command: run it again once\./);
    // Break list of the plain git read: the read itself goes, and none of what looks like one with more in it.
    const reads = ['git status', 'git status; cat x', 'git log > x', 'git -C "$S" log', 'git diff --output=x', 'git status && cd ..', 'git log $(cat x)', 'git status\ncd sub', 'git -c core.pager=x log'];
    assert.deepEqual((await Promise.all(reads.map(read => ask(app, at, read, how)))).map(({ decision }) => decision), reads.map((read, at) => (at ? 'deny' : 'allow')), app);
  }
});

test('a second try after the merge hold broke off gets the hold\'s own answer', async t => {
  const at = place(t);
  for (const app of Object.keys(APPS)) {
    const how = { how: 'throw', env: { BREAK_ONCE: path.join(at.root, app) } };
    assert.match((await ask(app, at, 'git push origin main', how)).text, /the merge check failed, so this merge or push is refused/);
    assert.doesNotMatch((await ask(app, at, 'git push origin main', how)).text ?? '', /the merge check failed/);
  }
});

test('the hooks ask the rule about every shell tool, and no other', () => {
  // Together all shell tools, and Codex's by its own test.
  const names = ['toolkit-governance-hook', 'toolkit-codex-helper-hook'].flatMap(hook => [...require(`../scripts/${hook}.cjs`).SHELL_TOOL_NAMES]);
  assert.deepEqual([...new Set(names)].sort(), [...SHELL_TOOL_NAMES].sort());
});
