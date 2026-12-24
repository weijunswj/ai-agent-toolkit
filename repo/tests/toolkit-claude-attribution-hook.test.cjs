'use strict';
require('./toolkit-test-temp-guard.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const HOOK = path.join(ROOT, 'repo', 'scripts', 'toolkit-claude-attribution-hook.cjs');
const { mayCarryAttribution, mayPush, CHECK_FAILED_REASON, PUSH_CHECK_FAILED_REASON, UNREADABLE_REASON } = require('../scripts/toolkit-claude-attribution-hook.cjs');

// A copy of the hook beside a guard module that is missing or throws, run as Claude Code runs it.
function brokenHook(t, guardSource) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-attribution-hook-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.copyFileSync(HOOK, path.join(dir, 'toolkit-claude-attribution-hook.cjs'));
  if (guardSource !== null) fs.writeFileSync(path.join(dir, 'toolkit-attribution-guard.cjs'), guardSource);
  return command => spawnSync(process.execPath, [path.join(dir, 'toolkit-claude-attribution-hook.cjs')],
    { input: JSON.stringify({ tool_name: 'Bash', cwd: dir, tool_input: { command } }), encoding: 'utf8' });
}

const GUARDED = ['git commit -m "Fix"', 'git -C sub commit -F msg.txt', 'gh pr create --title x --body y', 'gh pr edit 5 --body y', 'gh pr merge 5', 'gh --% pr create --title x --body y'];
const PUSHES = ['git push origin feature', 'git -C sub push', 'git push --force-with-lease origin feature', 'cd sub && git push', 'git --% push origin feature'];
const OTHER = ['git status', 'npm test', 'gh pr view 5', 'git log --oneline', 'echo commit', 'echo push', 'G"it" status', 'gi\\t log'];
// Named failures (#1005, PR 1865 G2 L4 and L5): the healthy guard reads Git, GIT and git.EXE as git, and a
// shell removes quotes, escapes and PowerShell quote marks from g"it", so the fallback must refuse them too.
const quotes = require('./support/hostile-inputs.cjs').POWERSHELL_QUOTES;
const SPELLED = ['Git', 'GIT', 'git.EXE', 'g"it"', "g'it'", 'gi\\t', "$'git'", `g${quotes['left-double']}it${quotes['right-double']}`];
const SPELLED_GUARDED = [...SPELLED.map(word => `${word} commit -m "Fix"`), 'Gh pr create --title x --body y', 'g"h" pr merge 5'];
const SPELLED_PUSHES = SPELLED.map(word => `${word} push origin feature`);
// Words split by a tab or a line break, not a space (#1005, PR 2055 G2 L1).
const WHITESPACE_SPLIT = ['git\tpush origin feature', 'git\tcommit -m x', 'gh\tpr create --title x --body y', 'gh pr\tmerge 5', 'git -C .\tpush', 'echo hi\ngit push', 'echo hi\r\ngit commit -m x', 'gh pr\r\nedit 5'];

test('A23: when the attribution check cannot run, only commit, push and pull request commands are refused, with a plain reason', t => {
  for (const [label, source] of [['missing guard', null], ['guard throws on load', 'throw new Error("broken");\n'],
    ['guard throws on call', 'module.exports = { attributionDecision() { throw new Error("broken"); } };\n']]) {
    const run = brokenHook(t, source);
    for (const command of [...GUARDED, ...SPELLED_GUARDED]) {
      const result = run(command);
      assert.equal(result.status, 2, `${label}: ${command}`);
      const decision = JSON.parse(result.stdout).hookSpecificOutput;
      assert.equal(decision.permissionDecision, 'deny');
      assert.equal(decision.permissionDecisionReason, CHECK_FAILED_REASON);
      assert.equal(result.stderr.trim(), CHECK_FAILED_REASON);
    }
    // A push the credential check could not check is refused, as on Codex, wherever it runs.
    for (const command of [...PUSHES, ...SPELLED_PUSHES]) {
      const result = run(command);
      assert.equal(result.status, 2, `${label}: ${command}`);
      assert.equal(JSON.parse(result.stdout).hookSpecificOutput.permissionDecisionReason, PUSH_CHECK_FAILED_REASON, `${label}: ${command}`);
      assert.equal(result.stderr.trim(), PUSH_CHECK_FAILED_REASON);
    }
    for (const command of OTHER) {
      const result = run(command);
      assert.equal(result.status, 0, `${label}: ${command}`);
      assert.equal(result.stdout, '', `${label}: ${command}`);
    }
  }
});

// Named failure (#1005, PR 2055 G2 L1): with the guard and the shell reader both unable to load, the
// fallback screens read the input's JSON text, where a tab or a line break is written `\t` or `\n`, so
// these calls passed unchecked. They are refused like their spaced forms.
test('A23: when the attribution check cannot run, words split by a tab or a line break are refused too', t => {
  for (const [label, source] of [['missing guard', null], ['guard throws on load', 'throw new Error("broken");\n']]) {
    const run = brokenHook(t, source);
    for (const command of WHITESPACE_SPLIT) {
      const result = run(command);
      assert.equal(result.status, 2, `${label}: ${JSON.stringify(command)}`);
      const reason = JSON.parse(result.stdout).hookSpecificOutput.permissionDecisionReason;
      assert.equal(reason, /commit|pr\s/.test(command) ? CHECK_FAILED_REASON : PUSH_CHECK_FAILED_REASON, `${label}: ${JSON.stringify(command)}`);
    }
  }
});

// The hook as Claude Code starts it, in a plain folder, with input that is not JSON.
function unreadable(t, environment = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-attribution-hook-input-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = { ...process.env, ...environment };
  for (const name of ['TOOLKIT_GATE_ROLE', 'TOOLKIT_NATIVE_HELPER_BINDING', 'TOOLKIT_CLAUDE_TASK_PROFILE_SHA256']) if (!(name in environment)) delete env[name];
  return spawnSync(process.execPath, [HOOK], { input: '{broken', encoding: 'utf8', cwd: dir, env });
}

test('input that is not JSON is refused in governed work, where it could be a push, and left alone elsewhere', t => {
  const plain = unreadable(t);
  assert.deepEqual([plain.status, plain.stdout], [0, ''], plain.stderr);
  // A Toolkit launcher marker makes this governed work wherever it runs (toolkit-governed-repo.cjs).
  const governed = unreadable(t, { TOOLKIT_GATE_ROLE: 'G1' });
  assert.equal(governed.status, 2, governed.stderr);
  const decision = JSON.parse(governed.stdout).hookSpecificOutput;
  assert.equal(decision.permissionDecision, 'deny');
  assert.equal(decision.permissionDecisionReason, UNREADABLE_REASON);
  assert.match(UNREADABLE_REASON, /could not read this tool call, so it could not check it for a push/);
});

test('A23: the fallback screen is broader than the guard, never narrower', () => {
  for (const command of [...GUARDED, ...SPELLED_GUARDED, 'git commit', 'git -c x=y commit --amend', 'gh  pr  create']) assert.ok(mayCarryAttribution(command), command);
  for (const command of [...PUSHES, ...SPELLED_PUSHES, 'git push', 'git -c x=y push', 'git.exe push origin HEAD:main']) assert.ok(mayPush(command), command);
  for (const command of OTHER) {
    assert.equal(mayCarryAttribution(command), false, command);
    assert.equal(mayPush(command), false, command);
  }
  // The hook's own copy of the spelling marks matches the shell reader's, character for character.
  const { withoutSpellingMarks } = require('../scripts/toolkit-shell-call.cjs');
  const characters = [...Array.from({ length: 95 }, (_, index) => 32 + index), ...Array.from({ length: 7 }, (_, index) => 0x2018 + index)].map(point => String.fromCodePoint(point));
  for (const mark of characters) assert.equal(mayPush(`g${mark}it push`), withoutSpellingMarks(`g${mark}it`) === 'git', `U+${mark.codePointAt(0).toString(16)}`);
  // Named failure (#1005, PR 1900 G2 L3, L4 and L5): the healthy guard now reads these as git or gh,
  // so the fallback screens must too.
  for (const word of ["$'\\x67it'", "$'\\147it'", '/usr/bin/gi\\t', 'gi\\\nt']) {
    assert.ok(mayPush(`${word} push origin feature`), word);
    assert.ok(mayCarryAttribution(`${word} commit -m x`), word);
  }
  for (const command of ['{git,push} origin feature', 'git pu{sh,} origin', "git pus$'\\x68' origin"]) assert.ok(mayPush(command), command);
  for (const command of ["$'\\x67h' pr create --title x", 'g\\h pr create --title x', '{git,commit} -m x']) assert.ok(mayCarryAttribution(command), command);
  assert.match(PUSH_CHECK_FAILED_REASON, /^Toolkit could not check this push or pull request for credentials \(the check could not load\), so it refused it\./);
});

// #1005 PR 1865 G2 L1 (owner pick 6A): a call the quick screens flag is checked in the hook's own timed
// node process, so a check that never loads cannot hold it until the host runs it; the screens read the
// raw tool input alone. The pack's U4.guard-stalls rows prove the stall itself.
test('6A: the quick screens flag commit, push and pull request calls from the raw tool input', () => {
  const { flagged, LOAD_MS, ANSWER_MS } = require('../scripts/toolkit-claude-attribution-hook.cjs');
  const call = command => ({ tool_name: 'Bash', tool_input: { command } });
  for (const command of [...GUARDED, ...SPELLED_GUARDED, ...PUSHES, ...SPELLED_PUSHES, 'g\\h pr create --title x', "$'\\x67it' push"]) assert.equal(flagged(call(command)), true, command);
  for (const command of OTHER) assert.equal(flagged(call(command)), false, command);
  // Named failure (#1005, PR 2090 G2 M1): the gh screen needed `gh pr create|edit|merge` with nothing between
  // the words, so a repository option there (real gh syntax) or another spelling of the call was not flagged.
  for (const command of ['gh pr -R o/r create --title t --body y', 'gh pr --repo o/r edit 5 --body y', 'gh --repo o/r pr create --fill', 'gh.exe pr -R o/r edit 5', 'gh pr new --title x',
    'echo 5 | xargs gh pr -R o/r edit', 'cmd /c "gh pr -R o/r edit 5"', 'gh `echo pr` edit 5 --body x', "Start-Process gh -ArgumentList 'pr','create','--fill'"]) assert.equal(flagged(call(command)), true, command);
  assert.equal(flagged({ tool_name: 'PowerShell', tool_input: { command: 'Git push origin feature' } }), true);
  // Named failure (#1005, PR 2055 G2 L1): the screens read the input's JSON text, where a tab or a line
  // break between words is written `\t` or `\n`, so these were not flagged and, with the guard stalled,
  // ran at the host's timeout. The words as the shell gets them are flagged.
  for (const command of WHITESPACE_SPLIT) assert.equal(flagged(call(command)), true, JSON.stringify(command));
  for (const command of ['git\tstatus', 'gh\tpr view 5', 'echo hi\nnpm test']) assert.equal(flagged(call(command)), false, JSON.stringify(command));
  // Every string in the input counts, in order, nested ones included.
  assert.equal(flagged({ tool_name: 'Bash', tool_input: { command: ['git', 'push'] } }), true);
  assert.equal(flagged({ tool_name: 'Bash', tool_input: { command: 'git', args: { list: ['-C', '.', 'push'] } } }), true);
  // The time limits fit under Claude Code's hook timeout with the push check's own 35 seconds.
  const { PUSH_BUDGET_MS } = require('../scripts/toolkit-attribution-guard.cjs');
  const claude = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'hooks', 'hooks.json'), 'utf8'));
  const timeout = claude.hooks.PreToolUse.find(group => group.matcher === 'Bash|PowerShell|Monitor|mcp__terminal__run_in_terminal').hooks[0].timeout * 1000;
  assert.ok(LOAD_MS < ANSWER_MS && ANSWER_MS > PUSH_BUDGET_MS + 5000 && ANSWER_MS < timeout, `${LOAD_MS} ${ANSWER_MS} ${timeout}`);
});

test('A23 and red-first (#1808 row 90): the app refuses a call whose check it stops at the time limit, and a hook that cannot start or fails still never stops other shell commands', () => {
  const claude = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'hooks', 'hooks.json'), 'utf8'));
  const shell = claude.hooks.PreToolUse.find(group => group.matcher === 'Bash|PowerShell|Monitor|mcp__terminal__run_in_terminal');
  assert.equal(shell.hooks.length, 1);
  // `exit 0` leaves only a time-out for onFailure to block (toolkit-claude-hook-time-limit.test.cjs runs it).
  assert.equal(shell.hooks[0].onFailure, 'block');
  assert.match(shell.hooks[0].command, /\.cjs"; exit 0 # /);
});
