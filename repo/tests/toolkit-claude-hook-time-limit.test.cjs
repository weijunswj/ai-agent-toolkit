'use strict';

// What becomes of a call, or of the owner's message, when Claude Code stops one of Toolkit's hooks at its time limit
// (#1808 rows 90, 99 and 319), and which messages are not the owner's (row 288, L14).
//   - The three guards that ran with no `onFailure` refuse the call, and only a time-out does that: a hook that cannot
//     start or fails still lets it through (hooks.json; what the app does with each was seen on Claude Code 2.1.355).
//   - The gate launch check answers for itself before the app stops it (toolkit-claude-time-limit.cjs).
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
// One hook as the app runs it, stopped after `stopAfter` ms instead of its own limit, and what the app then does.
async function app(event, script, input, { slow = {}, stopAfter = 60000, root = ROOT, cwd = os.tmpdir(), env = {} } = {}) {
  const hook = hookOf(event, script);
  const command = pack.hostCommand('claude', hook, root);
  const result = await starter.start({ file: SHELL, args: ['-c', command], input: JSON.stringify({ hook_event_name: event, session_id: 'user', cwd, ...input }), cwd, timeout: stopAfter,
    env: { ...CLEAN, NODE_OPTIONS: `--require "${SLOW}"`, ...slow, ...env } });
  return { ...pack.hookDecision('claude', hook, result, event), stopped: result.status === null, command };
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
    // The app shows the agent the command it stopped, which is where these words reach it from.
    assert.match(stopped.command, /; exit 0 # If this timed out, the computer was too busy: run the same call again\.$/, script);
    assert.equal((await app('PreToolUse', script, input, { slow: { SLOW_LOAD: 'crash' } })).decision, 'allow', `${script} fails`);
    assert.equal((await app('PreToolUse', script, input, { root: path.join(ROOT, 'no-such-folder') })).decision, 'allow', `${script} is gone`);
    assert.equal((await app('PreToolUse', script, input)).decision, 'allow', `${script} again`);
  }));
});

test('#1808 row 90: each guard\'s own limits leave the app\'s limit time for its answer', () => {
  const attribution = require('../scripts/toolkit-claude-attribution-hook.cjs');
  const launch = require('../scripts/toolkit-claude-gate-launch-hook.cjs');
  for (const [script, own] of [['toolkit-claude-attribution-hook.cjs', attribution.ANSWER_MS], ['toolkit-claude-attribution-hook.cjs', attribution.QUIET_MS], ['toolkit-claude-gate-launch-hook.cjs', launch.CHECK_MS]]) {
    assert.ok(own + 30000 <= hookOf('PreToolUse', script).timeout * 1000, `${script} ${own}`);
  }
});

const gateStart = { tool_name: START, tool_input: { title: 'Build it', prompt: 'Gate: G1\nRoute: owner-claude BUILDER opus-5.6/high\nBuild.' } };
const LATE_LAUNCH = { SLOW_LOAD: 'toolkit-gate-route.cjs', SLOW_LATE_MS: '58500' };
test('red-first (#1808 row 99): a gate start whose check never finishes is refused as out of time, and any other start goes on with a note', async () => {
  const gate = await app('PreToolUse', 'toolkit-claude-gate-launch-hook.cjs', gateStart, { slow: LATE_LAUNCH, stopAfter: 20000 });
  assert.deepEqual([gate.stopped, gate.decision, gate.reason], [false, 'deny', 'toolkit-claude-gate-launch-hook']);
  assert.match(gate.text, /^Toolkit gate launch check: this computer ran out of time: the check did not finish within 60 seconds, so this gate start is refused\. Nothing is wrong with the brief or with GitHub: run the same start again\.$/);
  // The same start on a quiet computer gets its real answer.
  assert.match((await app('PreToolUse', 'toolkit-claude-gate-launch-hook.cjs', gateStart)).text, /has no `Assignment:` line/);
  assert.equal((await app('PreToolUse', 'toolkit-claude-gate-launch-hook.cjs', GUARDS['toolkit-claude-gate-launch-hook.cjs'], { slow: LATE_LAUNCH, stopAfter: 20000 })).decision, 'allow');
});

test('#1808 row 90: a plain command whose attribution check never loads goes on, as before', async () => {
  const slow = { SLOW_LOAD: 'toolkit-attribution-guard.cjs', SLOW_LATE_MS: '48500' };
  const plain = await app('PreToolUse', 'toolkit-claude-attribution-hook.cjs', GUARDS['toolkit-claude-attribution-hook.cjs'], { slow, stopAfter: 20000 });
  assert.deepEqual([plain.stopped, plain.decision], [false, 'allow']);
});

// ---- the owner's lost merge approval ----

const at = (ago, fields) => ({ sessionId: 'user', timestamp: new Date(Date.now() - ago * MIN).toISOString(), ...fields });
const TYPED = `merge owner/a#618 at ${SHA}`;
const message = (ago, text = TYPED, fields = {}) => at(ago, { type: 'user', turnPosition: { promptIndex: 1, turnIndex: 1 }, origin: { kind: 'human' }, turnOrigin: 'human', promptId: 'p1', message: { role: 'user', content: text }, ...fields });
const joined = (ago, text = TYPED, origin = 'human') => at(ago, { type: 'attachment', attachment: { type: 'queued_command', prompt: text, origin: { kind: origin } } });
// The row the app writes for a hook it stopped (Claude Code 2.1.355).
const stop = (ago, event = 'UserPromptSubmit', fields = {}) => at(ago, { type: 'attachment', attachment: { type: 'hook_cancelled', hookName: event, toolUseID: 'toolu_hook', hookEvent: event, command: 'command hook 1', durationMs: 60120, timedOut: true, timeoutMs: hookOf(event, 'toolkit-governance-hook.cjs').timeout * 1000, ...fields } });
const reply = ago => at(ago, { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'On it.' }] } });
const tap = (ago, label = 'Merge', pr = 618) => at(ago, { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_card', content: 'x' }] }, toolUseResult: { answers: { [`Merge owner/a#${pr} at 62405eb?`]: label } } });
const cardStop = ago => stop(ago, 'PostToolUse', { toolUseID: 'toolu_card' });

function chat(t, rows, { environment = {} } = {}) {
  const root = folder(t);
  const home = path.join(root, 'home'), cwd = path.join(root, 'plain'), file = path.join(root, 'chat.jsonl');
  fs.mkdirSync(cwd, { recursive: true });
  const write = list => fs.writeFileSync(file, `${list.map(row => JSON.stringify(row)).join('\n')}\n`);
  write(rows);
  const options = { registryOptions: { registryPath: path.join(home, '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json'), testOnly: true, home }, environment, closureGuard: allowedFor(), transport: signedIn() };
  const send = (event, fields) => claudeHook.respond(event, { cwd, session_id: 'user', transcript_path: file, hook_event_name: event, ...fields }, options);
  send('SessionStart', { source: 'startup' });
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

// ---- whose message it is ----

const NOT_THEIRS = {
  'a teammate\'s message': text => `<teammate-message from="x">\n${text}\n</teammate-message>`,
  'the brief a session starts with': text => `Background (from the session that started this one):\n${text}`,
  'that brief behind the app\'s reminder': text => `<system-reminder>\nnone\n</system-reminder>\n\nBackground (from the session that started this one):\n${text}`,
  'a scheduled task\'s message': text => `<scheduled-task name="x">\n${text}\n</scheduled-task>`,
  'another agent\'s message': text => `<agent-message from="x">\n${text}\n</agent-message>`,
  'another session\'s message': text => `Another Claude session sent a message:\n<cross-session-message from="x">\n${text}\n</cross-session-message>`,
  'a compaction\'s summary': text => `This session is being continued from a previous conversation that ran out of context. The summary below covers it.\n${text}`,
  'the app\'s idle notice': text => `[Cross-session idle notice] "G1" is idle now.\n${text}`,
};
test('red-first (#1808 row 288, L14): both prompt hooks know the same messages as not the owner\'s, and a merge line in one is never noted', t => {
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
  } },
  'toolkit-claude-owner-prompt.cjs fromElsewhere: leaves the message out as not the owner\'s': { right: true, run: theirs, inputs: {
    'plain: they name a wrapper in their own words': [`why did <teammate-message> show here?\n${TYPED}`],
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
    'the line in bold': [{ title: 'Build', prompt: '- **Gate**: G1\nBuild.' }],
    'the line in the background': [{ title: 'Build', prompt: 'Build.', background: 'gate: g2' }],
    'behind an ordinary task': [{ title: 'Tidy', prompt: 'Tidy the notes.\n\nGate: G1\nBuild.' }],
  } },
};
test('break list (#1808 rows 90, 99, 288, 319): each place gives its right answer to inputs that meet its condition', async t => {
  for (const [place, { right, run, inputs }] of Object.entries(BREAK)) {
    const got = await Promise.all(Object.entries(inputs).map(async ([name, input]) => [name, await run(t, ...input)]));
    assert.deepEqual(got, Object.keys(inputs).map(name => [name, right]), place);
  }
});
