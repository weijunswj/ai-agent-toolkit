'use strict';

// What becomes of a call, or of the owner's message, when Claude Code stops one of Toolkit's hooks at its time limit
// (#1808 rows 90, 99 and 319), and which messages are not the owner's (row 288, L14).
//   - The three guards that ran with no `onFailure` refuse the call, and only a time-out does that: a hook that cannot
//     start or fails still lets it through (hooks.json; what the app does with each was seen on Claude Code 2.1.355).
//   - Each check that can hold a call answers for itself before the app stops it (toolkit-claude-time-limit.cjs), since
//     the desktop app's own refusal names the hook by a number and does not say to run the call again.
//   - A merge approval lost with a stopped message check is named by the merge's refusal (toolkit-claude-lost-approval.cjs).
// Each hook runs as its own program through its hooks.json command, slowed by support/slow-computer.cjs, and its end is
// read as the host reads it (the hook pack's reader). BREAK holds the inputs that must still be stopped, asked or shown.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const pack = require('../scripts/toolkit-hook-pack.cjs');
const claudeHook = require('../scripts/toolkit-governance-hook.cjs');
const hold = require('../scripts/toolkit-merge-hold.cjs');
const ownerPrompt = require('../scripts/toolkit-claude-owner-prompt.cjs');
const { HookStarter } = require('../scripts/toolkit-hook-pack-starter.cjs');
const { GitBash } = require('../scripts/toolkit-git-bash.cjs');
const { ownWords } = require('../scripts/toolkit-lookup-prompt-hook.cjs');
const { withLost } = require('../scripts/toolkit-claude-lost-approval.cjs');
const { allowedFor, signedIn } = require('./support/own-account-github.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const HOOKS = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'hooks', 'hooks.json'), 'utf8')).hooks;
const SHELL = process.platform === 'win32' ? new GitBash().find().bash : '/bin/sh';
const SLOW = path.join(__dirname, 'support', 'slow-computer.cjs').replace(/\\/g, '/');
const START = 'mcp__ccd_session__start_session';
const SHA = '62405ebd4c27859d66036e18f13c856c645d366d';
const MIN = 60000;
const starter = new HookStarter();
test.after(() => starter.close());

// The environment without what the app or CI running this test adds: a hook reads some of it as the chat's.
const CLEAN = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:TOOLKIT_|CLAUDE|ANTHROPIC|GIT_|GH_|GITHUB_|NODE_OPTIONS$)/i.test(key)));

const hookOf = (event, script) => HOOKS[event].flatMap(group => group.hooks).find(hook => hook.command.includes(script));
const folder = t => {
  const at = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-hook-time-'));
  t.after(() => fs.rmSync(at, { recursive: true, force: true, maxRetries: 5 }));
  return at;
};
// What a hook said to the agent. The app takes a whole answer from a hook that ended itself too (Claude Code 2.1.355).
const saidBy = ({ stdout }) => { try { const own = JSON.parse(stdout).hookSpecificOutput; return own.permissionDecisionReason || own.additionalContext || ''; } catch { return ''; } };
// One hook as the app runs it, stopped after `stopAfter` ms instead of its own limit, and what the app then does.
async function app(event, script, input, { slow = {}, stopAfter = 60000, root = ROOT, cwd = os.tmpdir(), env = {} } = {}) {
  const hook = hookOf(event, script);
  const command = pack.hostCommand('claude', hook, root);
  const result = await starter.start({ file: SHELL, args: ['-c', command], input: JSON.stringify({ hook_event_name: event, session_id: 'user', cwd, ...input }), cwd, timeout: stopAfter,
    env: { ...CLEAN, NODE_OPTIONS: `--require "${SLOW}"`, ...slow, ...env } });
  return { ...pack.hookDecision('claude', hook, result, event), stopped: result.status === null, said: saidBy(result), command };
}

const GUARDS = {
  'toolkit-claude-attribution-hook.cjs': { tool_name: 'Bash', tool_input: { command: 'git status' } },
  'toolkit-claude-gate-launch-hook.cjs': { tool_name: START, tool_input: { title: 'Tidy', prompt: 'Tidy the notes.' } },
  'toolkit-claude-env-edit-hook.cjs': { tool_name: 'Read', tool_input: { file_path: '/x/notes.md' } },
};

test('red-first (#1808 row 90): a guard the app stops at its limit refuses the call and says to run it again; one that cannot start or fails lets it through; a plain retry works', async () => {
  await Promise.all(Object.entries(GUARDS).map(async ([script, input]) => {
    const stopped = await app('PreToolUse', script, input, { slow: { SLOW_LOAD: 'start' }, stopAfter: 3000 });
    assert.deepEqual([stopped.stopped, stopped.decision], [true, 'deny'], script);
    // A plain `claude -p` run shows the agent this command in the refusal; the desktop app does not.
    assert.match(stopped.command, /; exit 0 # If this timed out, the computer was too busy: run the same call again\.$/, script);
    assert.equal((await app('PreToolUse', script, input, { slow: { SLOW_LOAD: 'crash' } })).decision, 'allow', `${script} fails`);
    assert.equal((await app('PreToolUse', script, input, { root: path.join(ROOT, 'no-such-folder') })).decision, 'allow', `${script} is gone`);
    assert.equal((await app('PreToolUse', script, input)).decision, 'allow', `${script} again`);
  }));
});

const scriptOf = hook => /([\w-]+\.cjs)"/.exec(hook.command)[1];
const BLOCKING = HOOKS.PreToolUse.flatMap(group => group.hooks).filter(hook => hook.onFailure === 'block');
test('#1808 row 90: every hook the app refuses a call for has limits of its own that leave time for its answer', () => {
  for (const hook of BLOCKING) {
    const own = require(`../scripts/${scriptOf(hook)}`);
    const limits = [own.CHECK_MS, own.ANSWER_MS, own.QUIET_MS].filter(Number.isFinite);
    assert.ok(limits.length, hook.command);
    // With none in hooks.json the app's default is 600 seconds.
    for (const limit of limits) assert.ok(limit + 15000 <= (hook.timeout ?? 600) * 1000, `${hook.command} ${limit}`);
  }
  // Its reads of GitHub end first, with an answer that says more.
  assert.ok(claudeHook.PRE_TOOL_DEADLINE_MS + 15000 <= claudeHook.CHECK_MS);
});

// The desktop app names a hook by its status message where it has one, so a refusal most likely shows these words.
test('red-first (#1808 row 90): each of those hooks is named by words that say what to do when it times out', () => {
  for (const hook of BLOCKING) assert.match(hook.statusMessage || '', /^Toolkit: checking this step\. If this times out, .*run the step again$/, hook.command);
});

// The step of each that never ends, with the process this much older than it is.
const STUCK = {
  'toolkit-claude-env-edit-hook.cjs': [{ tool_name: 'Read', tool_input: { file_path: '/x/notes.md' } }, 'input', '88500', 90, 'Toolkit env folder check', 'call'],
  'toolkit-claude-agent-hook.cjs': [{ tool_name: 'Agent', tool_input: { prompt: 'Look.', subagent_type: 'Explore' } }, 'toolkit-governed-repo.cjs', '88500', 90, 'Toolkit agent launch check', 'launch'],
  'toolkit-governance-hook.cjs': [{ tool_name: 'Bash', tool_input: { command: 'ls' } }, 'toolkit-governance-gate.cjs', '103500', 105, 'Toolkit\'s governance check', 'call'],
};
test('red-first (#1808 row 90): a check that starts and never ends says in its own words that time ran out and to run the call again', async () => {
  await Promise.all(Object.entries(STUCK).map(async ([script, [input, step, late, seconds, name, again]]) => {
    const got = await app('PreToolUse', script, input, { slow: { SLOW_LOAD: step, SLOW_LATE_MS: late }, stopAfter: 20000 });
    assert.deepEqual([got.stopped, got.decision], [false, 'deny'], script);
    assert.ok(got.said.startsWith(`${name}: this computer ran out of time: the check did not finish within ${seconds} seconds, so this `), got.said);
    assert.ok(got.said.endsWith(`or with GitHub: run the same ${again} again.`), got.said);
    // As late, but not stuck: its real answer, which here is none against the call.
    assert.notEqual((await app('PreToolUse', script, input, { slow: { SLOW_LATE_MS: '20000' } })).decision, 'deny', script);
  }));
  // A tool the app lets run without this check is not held by its limit either.
  const read = await app('PreToolUse', 'toolkit-governance-hook.cjs', { tool_name: 'Read', tool_input: { file_path: '/x/notes.md' } }, { slow: { SLOW_LOAD: 'toolkit-governance-gate.cjs', SLOW_LATE_MS: '103500' }, stopAfter: 5000 });
  assert.equal(read.stopped, true);
});

const gateStart = { tool_name: START, tool_input: { title: 'Build it', prompt: 'Gate: G1\nBuild.' } };
const LATE_LAUNCH = { SLOW_LOAD: 'toolkit-gate-route.cjs', SLOW_LATE_MS: '58500' };
test('red-first (#1808 row 99): a gate start whose check never finishes is refused as out of time, and any other start goes on with a note', async () => {
  const gate = await app('PreToolUse', 'toolkit-claude-gate-launch-hook.cjs', gateStart, { slow: LATE_LAUNCH, stopAfter: 20000 });
  assert.deepEqual([gate.stopped, gate.decision, gate.reason], [false, 'deny', 'toolkit-claude-gate-launch-hook']);
  assert.match(gate.text, /^Toolkit gate launch check: this computer ran out of time: the check did not finish within 60 seconds, so this gate start is refused\. Nothing is wrong with the brief or with GitHub: run the same start again\.$/);
  // The same start on a quiet computer gets its real answer.
  assert.match((await app('PreToolUse', 'toolkit-claude-gate-launch-hook.cjs', gateStart)).text, /this G1 brief has no Route line/);
  assert.equal((await app('PreToolUse', 'toolkit-claude-gate-launch-hook.cjs', GUARDS['toolkit-claude-gate-launch-hook.cjs'], { slow: LATE_LAUNCH, stopAfter: 20000 })).decision, 'allow');
});

test('red-first (#1808 row 90): a plain command whose attribution check never loads goes on, with a note that it ran unchecked', async () => {
  const slow = { SLOW_LOAD: 'toolkit-attribution-guard.cjs', SLOW_LATE_MS: '48500' };
  const plain = await app('PreToolUse', 'toolkit-claude-attribution-hook.cjs', GUARDS['toolkit-claude-attribution-hook.cjs'], { slow, stopAfter: 20000 });
  assert.deepEqual([plain.stopped, plain.decision], [false, 'allow']);
  assert.match(plain.said, /^Toolkit commit and push check: this computer ran out of time: the check did not finish within 50 seconds, so this command goes ahead unchecked\. Its words name no commit, push or pull request\./);
  // In time, it has nothing to say.
  assert.equal((await app('PreToolUse', 'toolkit-claude-attribution-hook.cjs', GUARDS['toolkit-claude-attribution-hook.cjs'])).said, '');
});

// ---- the owner's lost merge approval ----

const at = (ago, fields) => ({ sessionId: 'user', timestamp: new Date(Date.now() - ago * MIN).toISOString(), ...fields });
const TYPED = `merge owner/a#618 at ${SHA}`;
const message = (ago, text = TYPED, fields = {}) => at(ago, { type: 'user', turnPosition: { promptIndex: 1, turnIndex: 1 }, origin: { kind: 'human' }, turnOrigin: 'human', promptId: 'p1', message: { role: 'user', content: text }, ...fields });
const joined = (ago, text = TYPED, origin = 'human') => at(ago, { type: 'attachment', attachment: { type: 'queued_command', prompt: text, origin: { kind: origin } } });
// The row the app writes for a hook it stopped (Claude Code 2.1.355).
const stop = (ago, event = 'UserPromptSubmit', fields = {}) => at(ago, { type: 'attachment', attachment: { type: 'hook_cancelled', hookName: event, toolUseID: 'toolu_hook', hookEvent: event, command: 'command hook 1', durationMs: 60120, timedOut: true, timeoutMs: hookOf(event, 'toolkit-governance-hook.cjs').timeout * 1000, ...fields } });
const reply = ago => at(ago, { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'On it.' }] } });
const listed = (ago, ...items) => at(ago, { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: `**Needs you:**\n${items.map((item, index) => `${index + 1}. ${item}`).join('\n')}` }] } });
const MERGE_ITEM = '**PR 618: A tidy page:** Type `merge owner/a#618` on its own line.', OTHER_ITEM = '**Sign in to the shop:** open its page and sign in.';
const tap = (ago, label = 'Merge', pr = 618) => at(ago, { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_card', content: 'x' }] }, toolUseResult: { answers: { [`Merge owner/a#${pr} at 62405eb?`]: label } } });
const cardStop = ago => stop(ago, 'PostToolUse', { toolUseID: 'toolu_card' });

function chat(t, rows, { environment = {}, start = 'startup' } = {}) {
  const root = folder(t);
  const home = path.join(root, 'home'), cwd = path.join(root, 'plain'), file = path.join(root, 'chat.jsonl');
  fs.mkdirSync(cwd, { recursive: true });
  const write = list => fs.writeFileSync(file, list.map(row => `${JSON.stringify(row)}\n`).join(''));
  write(rows);
  const options = { registryOptions: { registryPath: path.join(home, '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json'), testOnly: true, home }, environment, closureGuard: allowedFor(), transport: signedIn() };
  const send = (event, fields) => claudeHook.respond(event, { cwd, session_id: 'user', transcript_path: file, hook_event_name: event, ...fields }, options);
  if (start) send('SessionStart', { source: start });
  return {
    root, home, cwd, file, write,
    damageStore: () => fs.writeFileSync(path.join(path.dirname(options.registryOptions.registryPath), hold.APPROVALS_BASENAME), '{broken'),
    merge: ({ pr = 618, repository = 'owner/a' } = {}) => { const out = send('PreToolUse', { tool_name: 'Bash', tool_input: { command: `gh pr merge ${pr} --repo ${repository} --merge --match-head-commit ${SHA}` } }); return out.hookSpecificOutput?.permissionDecision === 'deny' ? out.hookSpecificOutput.permissionDecisionReason : null; },
    says: prompt => send('UserPromptSubmit', { prompt, prompt_id: 'p1' }).hookSpecificOutput?.additionalContext || '',
  };
}
const LOST = /Toolkit: the user (?:typed a merge approval|tapped Merge on the card) for owner\/a#618 \([^)]+\), and it was not recorded: this computer ran out of time, and the app stopped Toolkit's check of it after 60 seconds\. Nothing is wrong with GitHub or with what they did\./;

test('red-first (#1808 row 319): a merge whose typed or tapped approval was lost when the app stopped the check says so, and still needs the approval', t => {
  for (const [name, rows] of [
    ['typed', [message(3), stop(2), reply(1)]],
    ['typed into a running turn', [message(9, 'go on'), reply(8), joined(3), stop(2), reply(1)]],
    ['behind the app\'s reminder', [message(3, `<system-reminder>\nLinked sessions now\n</system-reminder>\n\n${TYPED}`), stop(2), reply(1)]],
    ['sent with a file', [message(3, TYPED, { textNotTyped: true }), stop(2), reply(1)]],
    ['a tap on the card', [message(9, 'go on'), reply(8), cardStop(3), tap(3), reply(1)]],
    ['with a later message about something else', [message(30), stop(29), reply(28), message(3, 'how long will it take?'), reply(1)]],
    ['with another message in the same batch', [message(3), stop(3), joined(2, 'and then?'), reply(1)]],
    ['the second message of a batch', [message(3, 'go on'), joined(2), stop(2), reply(1)]],
    ['typed with its number on the list', [listed(5, MERGE_ITEM, OTHER_ITEM), message(3, `1. ${TYPED}\n2. done`), stop(2), reply(1)]],
  ]) {
    const refusal = chat(t, rows).merge();
    assert.match(refusal, LOST, name);
    assert.match(refusal, /no unused approval/, `${name}: refused all the same`);
  }
});

test('#1808 row 319: with the real message check stopped before it could record, the merge says so; typed again, it counts', async t => {
  const fx = chat(t, []);
  const env = { HOME: fx.home, USERPROFILE: fx.home };
  const ask = extra => app('UserPromptSubmit', 'toolkit-governance-hook.cjs', { prompt: TYPED, prompt_id: 'p1', transcript_path: fx.file }, { cwd: fx.cwd, env, ...extra });
  const stopped = await ask({ slow: { SLOW_LOAD: 'toolkit-merge-hold.cjs' }, stopAfter: 6000 });
  assert.deepEqual([stopped.stopped, stopped.decision], [true, 'allow'], 'the message goes on');
  fx.write([message(1), stop(0), reply(0)]);
  assert.match(fx.merge(), LOST);
  assert.match(fx.says(TYPED), /Toolkit recorded 1 explicit merge approval\(s\)\./);
  fx.write([message(1), stop(0), reply(0), message(0)]);
  assert.equal(fx.merge(), null);
});

test('#1808 row 319: the approval is recorded before the slower steps of the same check, so one stopped in them loses nothing', async t => {
  const fx = chat(t, []);
  // The first thing after the merge line that reads more than the message.
  const stopped = await app('UserPromptSubmit', 'toolkit-governance-hook.cjs', { prompt: TYPED, prompt_id: 'p1', transcript_path: fx.file }, { cwd: fx.cwd, env: { HOME: fx.home, USERPROFILE: fx.home }, slow: { SLOW_LOAD: 'toolkit-claude-waiting-launches.cjs' }, stopAfter: 10000 });
  assert.equal(stopped.stopped, true);
  fx.write([message(0), stop(0), reply(0)]);
  assert.equal(fx.merge(), null, 'recorded');
  // Used now: a second merge is refused, and nothing says the approval was lost.
  assert.doesNotMatch(fx.merge(), /was not recorded/);
});

test('#1808 row 319: a look for a lost approval that fails or runs out of time says so', t => {
  const at = folder(t), file = path.join(at, 'long.jsonl');
  fs.writeFileSync(file, `${JSON.stringify(message(3))}\n${JSON.stringify({ type: 'user', message: { content: 'x'.repeat(2 * 1024 * 1024) } })}\n`);
  const refusal = 'Toolkit has no unused approval recorded for owner/a#618 from the last day.';
  const look = (transcript, options) => withLost(refusal, { session_id: 'user', transcript_path: transcript }, options);
  assert.equal(look(file, { deadline: 0 }), `${refusal} Toolkit: this computer ran out of time checking whether an approval the user already gave for it was lost.`);
  const fx = chat(t, [message(3), stop(2), reply(1)]);
  fx.damageStore();
  assert.match(fx.merge(), / Toolkit: whether an approval the user already gave for it was lost could not be checked\.$/);
  assert.equal(look(path.join(at, 'none.jsonl')), refusal, 'a chat with no transcript');
});

// Runs `work` with Toolkit's own `name` as if its file were gone, each module that loads it loaded anew.
function without(name, work) {
  const Module = require('node:module'), load = Module._load;
  Module._load = function (request, ...rest) {
    if (path.basename(request) === name) throw Object.assign(new Error(`Cannot find module '${request}'`), { code: 'MODULE_NOT_FOUND' });
    return load.call(this, request, ...rest);
  };
  try { return work(); } finally { Module._load = load; }
}
test('red-first and break list (#1807 row 210): a look for a lost approval that misses a file says so, and only a chat with no transcript is silent', t => {
  const UNREAD = / Toolkit: whether an approval the user already gave for it was lost could not be checked\.$/;
  const refusal = 'Toolkit has no unused approval recorded for owner/a#618 from the last day.';
  const fx = chat(t, [message(3), stop(2), reply(1)]), at = folder(t);
  const look = file => withLost(refusal, { session_id: 'user', transcript_path: file }, { registryOptions: { testOnly: true, userHome: fx.home } });
  assert.match(look(fx.file), /was not recorded/, 'the fixture is a lost approval');
  // A file of Toolkit's own, gone in both ways Node says it.
  for (const name of ['toolkit-transcript-tail.cjs', 'toolkit-message-sender.cjs', 'toolkit-claude-owner-prompt.cjs', 'toolkit-typed-approval.cjs', 'toolkit-governance-gate.cjs', 'toolkit-merge-hold.cjs']) assert.match(without(name, () => look(fx.file)), UNREAD, name);
  const open = fs.openSync, tail = path.join(__dirname, '../scripts/toolkit-transcript-tail.cjs');
  const gone = code => Object.assign(new Error('x'), { code });
  // A bare number is read by the repository of the folder it was typed in.
  const bare = chat(t, [message(3, 'merge 618'), stop(2), reply(1)]);
  assert.match(without('toolkit-governance-state.cjs', () => look(bare.file)), UNREAD, 'the reader of the repository');
  // Toolkit's own data file, said as plainly not there while the transcript is.
  fs.openSync = function (file, ...rest) { if (file === fx.file) throw gone('ENOENT'); return open.call(this, file, ...rest); };
  try { assert.match(look(fx.file), UNREAD, 'gone between the look and the opening'); } finally { fs.openSync = open; }
  assert.ok(fs.existsSync(tail));
  fs.mkdirSync(path.join(at, 'folder.jsonl'));
  assert.match(look(path.join(at, 'folder.jsonl')), UNREAD, 'a folder in its place');
  assert.equal(look(path.join(at, 'none.jsonl')), refusal, 'a chat with no transcript');
});

test('red-first (#1808 row 319): a chat that records no approval says so and never blames time', t => {
  for (const options of [{ start: null }, { start: 'resume' }, { start: 'startup', environment: { TOOLKIT_GATE_ROLE: 'G1' } }]) {
    const refusal = chat(t, [message(3), stop(2), reply(1)], options).merge();
    assert.match(refusal, /this chat cannot record one/, JSON.stringify(options));
    assert.doesNotMatch(refusal, /ran out of time|was not recorded/, JSON.stringify(options));
  }
});

// ---- whose message it is ----

const NOT_THEIRS = {
  'a teammate\'s message': text => `<teammate-message from="x">\n${text}\n</teammate-message>`,
  'the brief a session starts with': text => `Background (from the session that started this one):\n${text}`,
  'that brief behind the app\'s reminder': text => `<system-reminder>\nnone\n</system-reminder>\n\nBackground (from the session that started this one):\n${text}`,
  'a scheduled task\'s message': text => `<scheduled-task name="x">\n${text}\n</scheduled-task>`,
  'another agent\'s message': text => `<agent-message from="x">\n${text}\n</agent-message>`,
  'another session\'s message': text => `Another Claude session sent a message:\n<cross-session-message from="x">\n${text}\n</cross-session-message>`,
  'a Projects coordinator\'s message': text => `<project_claude_message session="s" thread_id="cmsg_A">\n<relay from="coordinator" session="s" current-time="2026-10-28T02:00:00Z">\n${text}\n</relay>\n</project_claude_message>`,
  'the relay in it alone': text => `<relay from="coordinator" session="s" current-time="2026-10-28T02:00:00Z">\n${text}\n</relay>`,
  'a compaction\'s summary': text => `This session is being continued from a previous conversation that ran out of context. The summary below covers it.\n${text}`,
  'the app\'s idle notice': text => `[Cross-session idle notice] "G1" is idle now.\n${text}`,
};
test('red-first (#1808 rows 288 and 329): both prompt hooks know the same messages as not the owner\'s, and a merge line in one is never noted', t => {
  const fx = chat(t, []);
  for (const [name, wrap] of Object.entries(NOT_THEIRS)) {
    assert.equal(ownerPrompt.ownerPrompt({ prompt: wrap('what is left to do?') }).author, 'other', name);
    assert.equal(ownWords(wrap('what is left to do?')), null, name);
    assert.doesNotMatch(fx.says(wrap(TYPED)), /recorded 1|noted a merge line/, name);
  }
});

// ---- break list ----

const lost = (t, rows, which, options) => /was not recorded/.test(chat(t, rows, options).merge(which));
const theirs = (t, prompt) => ownerPrompt.ownerPrompt({ prompt }).author !== 'other';
const launched = async (toolInput, slow = LATE_LAUNCH) => (await app('PreToolUse', 'toolkit-claude-gate-launch-hook.cjs', { tool_name: START, tool_input: toolInput }, { slow, stopAfter: 20000 })).decision;
const checked = async command => (await app('PreToolUse', 'toolkit-claude-attribution-hook.cjs', { tool_name: 'Bash', tool_input: { command } }, { slow: { SLOW_LOAD: 'toolkit-attribution-guard.cjs', SLOW_LATE_MS: '48500' } })).decision;
// Each place in the change that lets through, leaves out or says something, the right answer for it, and inputs that meet
// its condition as written but must get that answer.
const BREAK = {
  'toolkit-claude-lost-approval.cjs withLost: says an approval was lost': { right: false, run: (t, rows, which, options) => lost(t, rows, which, options), inputs: {
    'plain: only another pull request was approved': [[message(3, `merge owner/a#61 at ${SHA}`), stop(2), reply(1)]],
    'the same number in another repository': [[message(3, `merge owner/b#618 at ${SHA}`), stop(2), reply(1)]],
    'a second word behind it: Not now on the card since': [[message(9), stop(8), reply(7), tap(3, 'Not now'), reply(1)]],
    'a second one open: typed again since, and that one was read': [[message(9), stop(8), reply(7), message(3), reply(1)]],
    'the check stopped was another message\'s': [[message(9), reply(7), message(3, 'go on'), stop(2), reply(1)]],
    'another session wrote the line': [[message(9, 'go on'), reply(7), joined(3, TYPED, 'peer'), stop(2), reply(1)]],
    'the row does not say who sent it': [[message(3, TYPED, { origin: undefined, turnOrigin: undefined }), stop(2), reply(1)]],
    'a hook of another kind was stopped': [[message(3), stop(2, 'UserPromptSubmit', { timeoutMs: 15000 }), reply(1)]],
    'the user stopped it, not the time': [[message(3), stop(2, 'UserPromptSubmit', { timedOut: false }), reply(1)]],
    'a question, not the approval line': [[message(3, 'should I merge owner/a#618?'), stop(2), reply(1)]],
    'more than a day ago': [[message(25 * 60), stop(25 * 60), reply(25 * 60 - 1), reply(1)]],
    'copied from another chat': [[message(3, TYPED, { forkedFrom: { sessionId: 'x' } }), stop(2), reply(1)]],
    'its read failed: a transcript with no whole row': [[]],
    'a tag in the message, which bars recording it': [[message(3, `<b>note</b>\n${TYPED}`), stop(2), reply(1)]],
    'they paste an event with the line in it': [[message(3, `<task-notification>\n${TYPED}\n</task-notification>`), stop(2), reply(1)]],
    'a bare number typed outside a repository, which names none': [[message(3, 'merge 618', { cwd: os.tmpdir() }), stop(2), reply(1)]],
    'the check stopped was the next message\'s of the same batch': [[message(3), joined(2, 'go on'), stop(2), reply(1)]],
    'a pasted plan with its line in it, which records nothing': [[listed(5, MERGE_ITEM, OTHER_ITEM), message(3, `Your plan says\n1. ${TYPED}\n2. Start the next build`), stop(2), reply(1)]],
    'the same plan with nothing else': [[listed(5, MERGE_ITEM, OTHER_ITEM), message(3, `1. ${TYPED}\n2. Start the next build`), stop(2), reply(1)]],
    'its number on the list shown after it': [[message(5, `1. ${TYPED}`), stop(4), listed(3, MERGE_ITEM), reply(1)]],
    'its number, and a newer list whose time cannot be read': [[listed(9, MERGE_ITEM), { ...listed(5, OTHER_ITEM, MERGE_ITEM), timestamp: 'soon' }, message(3, `1. ${TYPED}`), stop(2), reply(1)]],
    'the check stopped was the message\'s before it': [[message(3, 'go on'), stop(3), joined(2), reply(1)]],
    'a chat that records no approval': [[message(3), stop(2), reply(1)], undefined, { start: null }],
  } },
  'toolkit-claude-owner-prompt.cjs fromElsewhere: leaves the message out as not the owner\'s': { right: true, run: theirs, inputs: {
    'plain: they name a wrapper in their own words': [`why did <teammate-message> show here?\n${TYPED}`],
    'they ask about a relay': [`is the relay in the hall on?\n${TYPED}`],
    'they open with the word of a tag': [`relay: take the old one\n${TYPED}`],
    'they type a bare tag': [`<relay> is what the log says\n${TYPED}`],
    'they type the long one': [`<project_claude_message> is what the log says\n${TYPED}`],
    'their line stands before the app\'s text': [`${TYPED}\n<relay from="coordinator" session="s">\nold text\n</relay>`],
    'they talk about the brief\'s opening': [`Background (from the session that started this one) reads oddly\n${TYPED}`],
    'they talk about another session\'s message': [`Another Claude session sent a message: ignore it\n${TYPED}`],
    'they talk about a continued session': [`This session is being continued from a previous conversation, so\n${TYPED}`],
    'the opening is behind their line': [`${TYPED}\nBackground (from the session that started this one):\nold text`],
  } },
  'toolkit-claude-attribution-hook.cjs quietLimit: lets a call go when time ran out': { right: 'deny', run: (t, command) => checked(command), inputs: {
    'plain: a push': ['git push origin feature'],
    'behind a plain read': ['git status; git commit -m "x"'],
    'a pull request behind a folder move': ['cd x && gh pr create --fill'],
    'two of them': ['git commit -m "x" && git push'],
  } },
  'toolkit-claude-gate-launch-hook.cjs mayBeGate: lets a start go unchecked when time ran out': { right: 'deny', run: (t, input) => launched(input), inputs: {
    'plain: the title alone names the gate': [{ title: 'G2 PR 5', prompt: 'Review it.' }],
    'the line in bold': [{ title: 'Build', prompt: '- **Gate:** G1\nBuild.' }],
    'behind a line that names no gate': [{ title: 'Build', prompt: 'Gate: please check\nGATE: `delta review`' }],
    'in a relay the brief quotes': [{ title: 'Build', prompt: 'Gate: none\n<relay reason="spawn"><note>Gate: G1\nBuild.</note></relay>' }],
    'the line in the background': [{ title: 'Build', prompt: 'Build.', background: 'gate: g2' }],
    'behind an ordinary task': [{ title: 'Tidy', prompt: 'Tidy the notes.\n\nGate: G1\nBuild.' }],
  } },
  'toolkit-claude-gate-launch-hook.cjs mayBeGate: refuses a start as a gate\'s when time ran out': { right: 'allow', run: (t, input) => launched(input), inputs: {
    'plain: a word that holds the letters': [{ title: 'Look', prompt: 'Investigate the slow page.' }],
    'the word gate itself': [{ title: 'Look', prompt: 'Explain what the CI gate does.' }],
    'the line in the middle of another': [{ title: 'Look', prompt: 'It failed on "Gate: G1" today.' }],
    'a Gate line that names none': [{ title: 'Look', prompt: 'Gate: none\nLook at G1.' }],
    'a Gate line that names nothing': [{ title: 'Look', prompt: 'Gate: please check the door' }],
    'the title says G2 and the brief says none': [{ title: 'G2 notes', prompt: 'Gate: none\nTidy them.' }],
    'a fork\'s background, which is not sent': [{ title: 'Look', prompt: 'Look.', background: 'Gate: G1', context: 'fork' }],
  } },
};
// The answer without time names a gate exactly where the finished check finds one, so neither is stricter.
test('#1808 row 99: the check that ran out of time and the finished one agree on which starts are a gate\'s', () => {
  const { launchCheck, mayBeGate } = require('../scripts/toolkit-claude-gate-launch-hook.cjs');
  const starts = Object.entries(BREAK).filter(([place]) => place.includes('mayBeGate')).flatMap(([, { right, inputs }]) => Object.entries(inputs).map(([name, [call]]) => [name, call, right === 'deny']));
  for (const [name, call, gate] of [...starts, ['no brief at all', { title: 'G1 build', proposal_id: 'x' }, false], ['spaces before the colon', { title: 'x', prompt: 'GATE :  G2' }, false]]) {
    const finished = launchCheck(call);
    assert.deepEqual([mayBeGate({ tool_name: START, tool_input: call }), Boolean(finished.deny || finished.gate)], [gate, gate], name);
  }
});

test('break list (#1808 rows 90, 99, 288, 319): each place gives its right answer to inputs that meet its condition', async t => {
  for (const [place, { right, run, inputs }] of Object.entries(BREAK)) {
    const got = await Promise.all(Object.entries(inputs).map(async ([name, input]) => [name, await run(t, ...input)]));
    assert.deepEqual(got, Object.keys(inputs).map(name => [name, right]), place);
  }
});
