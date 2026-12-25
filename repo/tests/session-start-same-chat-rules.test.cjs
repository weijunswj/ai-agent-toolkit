'use strict';

// After a Toolkit update during a chat, the same chat gets the new governed rules and stale-copy notes
// with its next message, once. Failure it guards: the owner's 20 November 2026 UAT chat kept the
// previous release's rules and its old "Stale Toolkit pins" note for the rest of the conversation,
// because only the session start gives them. The first test runs the real hook script from a Toolkit
// copy at release N, moves that copy to N+1 (a different rules line and a different stale-copy note
// wording) and sends the next message. The table below is the closure matrix of the G0 plan.

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { holdOnRemove, removeTempFolder } = require('./support/remove-temp-folder.cjs');

const support = require('./toolkit-governed-fixture-support.cjs');
const hook = require('../scripts/toolkit-governance-hook.cjs');
const realGate = require('../scripts/toolkit-governance-gate.cjs');
const rulesModule = require('../scripts/toolkit-session-rules.cjs');
const pack = require('../scripts/toolkit-hook-pack.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const temps = [];
const tmp = prefix => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); temps.push(dir); return dir; };
test.after(() => { for (const dir of temps) removeTempFolder(dir); });

const nextPatch = version => version.replace(/(\d+)$/, number => String(Number(number) + 1));
const OLD_NOTE = '⚠️ Stale Toolkit copies:';
const NEW_NOTE = '⚠️ Stale Toolkit copies, wording of N+1:';
const NEW_RULE = '- **Fixture rule of N+1:** this line exists only in the next release.';

test('release N to N+1 in place: the next message gets the new rules and note once, the one after nothing', () => {
  const base = tmp('same-chat-rules-');
  const copy = path.join(base, 'toolkit');
  for (const rel of ['repo/scripts', 'repo/contracts', 'skills', 'package.json']) fs.cpSync(path.join(ROOT, rel), path.join(copy, rel), { recursive: true, filter: source => path.basename(source) !== 'node_modules' });
  const home = path.join(base, 'home');
  fs.mkdirSync(home, { recursive: true });
  const repo = support.makeGoverned(path.join(base, 'work'), 'same-chat-rules', { home });
  // The stale-copy rows come from the governance check, which needs a fetched default branch and a
  // Toolkit git checkout; a preload gives one row, and the wording of the note stays the copy's own.
  const preload = path.join(base, 'preload.cjs');
  fs.writeFileSync(preload, `
const Module = require('node:module'), path = require('node:path');
const load = Module._load;
Module._load = function(request, parent, main) {
  const loaded = load.call(this, request, parent, main);
  if (path.basename(request) !== 'toolkit-governance-conformance.cjs') return loaded;
  return { ...loaded, cloudWorkflowFindings: () => [{ file: '.github/workflows/toolkit-programme-sweep.yml', state: 'missing', pin: null, pinned: false, refreshable: true }] };
};
`);
  const env = { ...process.env, HOME: home, USERPROFILE: home, TOOLKIT_GOVERNANCE_OFFLINE: '1', NODE_OPTIONS: [process.env.NODE_OPTIONS, `--require="${preload.replace(/\\/g, '/')}"`].filter(Boolean).join(' ') };
  for (const name of ['CLAUDE_CODE_REMOTE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_ENV_FILE', 'TOOLKIT_HOST_SESSION', 'TOOLKIT_GATE_ROLE']) delete env[name];
  const script = path.join(copy, 'repo', 'scripts', 'toolkit-governance-hook.cjs');
  const send = (event, extra) => {
    const result = spawnSync(process.execPath, [script, '--event', event], { input: JSON.stringify({ cwd: repo, session_id: 'same-chat-1', hook_event_name: event, ...extra }), env, encoding: 'utf8', windowsHide: true, timeout: 60000 });
    assert.equal(result.status, 0, result.stderr);
    return pack.hookContext('claude', event, result);
  };
  const versionFile = path.join(copy, 'repo', 'contracts', 'toolkit-local-bridge', 'version.json');
  const release = JSON.parse(fs.readFileSync(versionFile, 'utf8')).version;
  const next = nextPatch(release);

  const start = send('SessionStart', { source: 'startup' });
  assert.ok(start.includes(OLD_NOTE), 'the release N note at session start');
  assert.ok(send('UserPromptSubmit', { prompt: 'hello' }).includes(`Toolkit-governed rules (Toolkit ${release};`), 'the release N rules with the first message');
  assert.doesNotMatch(send('UserPromptSubmit', { prompt: 'go on' }), /Toolkit changed in this chat|Toolkit-governed rules/, 'no refresh while the copy has not moved');

  // The copy moves to N+1: a new version, one new rules line and new wording for the stale-copy note.
  fs.writeFileSync(versionFile, `${JSON.stringify({ ...JSON.parse(fs.readFileSync(versionFile, 'utf8')), version: next }, null, 2)}\n`);
  const rulesFile = path.join(copy, 'repo', 'contracts', 'agent-rules', 'toolkit-governed-rules.md');
  fs.writeFileSync(rulesFile, `${fs.readFileSync(rulesFile, 'utf8').trimEnd()}\n${NEW_RULE}\n`);
  const gateFile = path.join(copy, 'repo', 'scripts', 'toolkit-governance-gate.cjs');
  const gateText = fs.readFileSync(gateFile, 'utf8');
  assert.ok(gateText.includes(OLD_NOTE));
  fs.writeFileSync(gateFile, gateText.split(OLD_NOTE).join(NEW_NOTE));
  // The move brought one setup row this computer's last setup run did not show: the bridge saved the
  // count in the hub, and the refresh names it in one phrase (red on main: the refresh said nothing).
  const hubState = path.join(home, '.ai-agent-toolkit', 'current', 'state.json');
  fs.mkdirSync(path.dirname(hubState), { recursive: true });
  fs.writeFileSync(hubState, JSON.stringify({ setup_rows_seen: { 'claude-code': ['update-source'] }, setup_rows_unset: { 'claude-code': 1 } }));

  const first = send('UserPromptSubmit', { prompt: 'next message' });
  assert.ok(first.includes(`Toolkit changed in this chat from ${release} to ${next}: the Toolkit-governed rules and repository notes below replace the ones given earlier in this chat. 1 new Claude Code Toolkit setting has no value yet: tell the user once to say refresh toolkit in Claude Code.`), first);
  assert.equal(first.split('no value yet').length, 2, 'said once');
  assert.ok(first.includes(`Toolkit-governed rules (Toolkit ${next};`));
  assert.ok(first.includes(NEW_RULE));
  assert.ok(first.includes(NEW_NOTE), 'the N+1 note wording');
  assert.ok(!first.includes(OLD_NOTE));
  assert.ok(Buffer.byteLength(first, 'utf8') <= 10000);
  assert.doesNotMatch(send('UserPromptSubmit', { prompt: 'and another' }), /Toolkit changed in this chat|Toolkit-governed rules/, 'given once');
});

// ---- closure matrix (G0 plan rows 1-20; row 3, a start that found the tree moving, is in
// toolkit-local-bridge-auto-update.test.cjs beside its 15-second wait) ----

const sha12 = text => crypto.createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 12);
function copyOf(version, rules) {
  return { version, key: `${version}:${sha12(rules)}`, text: `Toolkit-governed rules (Toolkit ${version}; these replace any TOOLKIT-GOVERNED-RULES block in AGENTS.md):\n\n${rules}` };
}
const K0 = copyOf('3.200.0', '# Rules at release N');
const K = copyOf('3.200.1', '# Rules at release N+1');
const K_EDITED = copyOf('3.200.0', '# Rules at release N, edited with no bump');
const K_LONG = copyOf('3.200.1', `# Rules at release N+1\n\n${'r'.repeat(6000)}`);
const ENABLED_LINE = 'Toolkit governance: ENABLED for this repository.';
const SESSION = 'matrix-session';
// A repository state as toolkit-governance-state.cjs gives it: programme records bind only in an
// ENABLED repository whose merged binding was read in the last day; otherwise governed effects hold.
function stateOf(state, bound = true) {
  const enabled = state === 'ENABLED';
  return { state, rule: enabled ? 'M1' : 'M2', programme_records_bind: enabled && bound, governed_effects_hold: enabled && !bound, materials_complete: enabled && bound, repository: 'toolkit-test-fixture/matrix', repository_id: 'toolkit-test-fixture/matrix' };
}

function harness() {
  const dir = tmp('same-chat-matrix-');
  const registryOptions = { stateDirectory: path.join(dir, 'user-state'), testOnly: true };
  return { dir, registryOptions, store: new rulesModule.SessionRules({ directory: registryOptions.stateDirectory }) };
}

// The hook's options for one row. The gate's session-start text, its rules copy, the repository state
// and the stale-copy read are the row's; the hook's own refresh logic and record run as shipped.
function optionsFor(h, row, calls) {
  const copy = row.copy === undefined ? K : row.copy;
  return {
    gate: {
      ...realGate,
      startSession() {},
      sessionLine: (cwd, { rulesAtStart }) => { if (row.startThrows) throw new Error('fixture: the check crashed'); return row.startText ?? (rulesAtStart ? `${ENABLED_LINE}\n\n${copy.text}` : ENABLED_LINE); },
      governedRulesCopy: () => { if (row.copyThrows) throw new Error('fixture: rules unreadable'); return copy; },
      PromptHold: class { decide() { return row.decision || { action: 'pass' }; } },
    },
    registryOptions: h.registryOptions,
    environment: { HOME: h.dir, USERPROFILE: h.dir, ...(row.environment || {}) },
    stateReader: () => { calls.state += 1; return { ...stateOf(row.state || 'ENABLED', row.bound !== false), root: h.dir }; },
    staleNotes: () => { calls.notes += 1; if (row.notesThrow) throw new Error('fixture: notes failed'); return row.notes === undefined ? ['⚠️ Stale Toolkit copies: a refresh would change x.yml (missing).'] : row.notes; },
    mergeHold: { recordPromptNote: () => ({ count: 0, note: row.approvalNote || '' }) },
    repoCatchUp: { catchUp: () => null },
    slowCi: { peek: () => null },
    ...(row.deadline ? { deadline: row.deadline() } : {}),
  };
}

const NOTICE = require('../scripts/toolkit-governance-unavailable.cjs');
const HEAD = 'replace the ones given earlier in this chat.';
const ROWS = [
  { id: '1 start ENABLED leaves the rules to the next message', event: 'SessionStart', source: 'startup', given: null, expect: { record: null, context: [ENABLED_LINE], without: [K.text] } },
  { id: '2 start not ENABLED forgets', event: 'SessionStart', source: 'startup', given: K0.key, startText: 'Toolkit governance: DISABLED for this repository (no GitHub governance).', expect: { record: null, without: ['Toolkit-governed rules'] } },
  { id: '4 start crash forgets', event: 'SessionStart', source: 'startup', given: K0.key, startThrows: true, expect: { record: null, without: ['Toolkit-governed rules'] } },
  { id: '5 compact start records the key', event: 'SessionStart', source: 'compact', given: K0.key, expect: { record: K.key, context: [K.text] } },
  { id: '5 clear start forgets, so the next message gives them', event: 'SessionStart', source: 'clear', given: K0.key, expect: { record: null, context: [ENABLED_LINE], without: [K.text] } },
  { id: '5 resume start forgets, so the next message gives them', event: 'SessionStart', source: 'resume', given: K.key, expect: { record: null, context: [ENABLED_LINE], without: [K.text] } },
  { id: '5 compact start not ENABLED forgets', event: 'SessionStart', source: 'compact', given: K0.key, startText: 'Toolkit governance: DISABLED for this repository (no GitHub governance).', expect: { record: null, without: ['Toolkit-governed rules'] } },
  { id: '5 compact start crash forgets', event: 'SessionStart', source: 'compact', given: K0.key, startThrows: true, expect: { record: null, without: ['Toolkit-governed rules'] } },
  { id: '6 prompt with no record gives the rules once', event: 'UserPromptSubmit', given: null, expect: { record: K.key, context: [`${ENABLED_LINE} Follow`, K.text], without: ['Toolkit changed'], state: 1, notes: 0 } },
  { id: '6 prompt with no record and little time left still gives them', event: 'UserPromptSubmit', given: null, deadline: () => require('node:perf_hooks').performance.now() + 500, expect: { record: K.key, context: [K.text] } },
  { id: '6 prompt with no record while governed effects hold says so with the rules', event: 'UserPromptSubmit', given: null, bound: false, expect: { record: K.key, context: ['was last read over 24 hours ago', K.text] } },
  { id: '6 prompt with no record, not ENABLED, adds nothing', event: 'UserPromptSubmit', given: null, state: 'DISABLED', expect: { record: null, empty: true } },
  { id: '6 prompt with no record, state could not be checked, adds nothing', event: 'UserPromptSubmit', given: null, state: 'UNAVAILABLE', expect: { record: null, empty: true } },
  { id: '6 prompt with no record, rules unreadable, names their file and stays owed', event: 'UserPromptSubmit', given: null, copy: null, expect: { record: null, context: ['reading them failed', NOTICE.RULES_FILE] } },
  { id: '6 prompt with no record and no room names the rules file and stays owed', event: 'UserPromptSubmit', given: null, copy: K_LONG, approvalNote: 'a'.repeat(5000), expect: { record: null, context: ['a'.repeat(5000), 'there was no room for them in this message', NOTICE.RULES_FILE], without: [K_LONG.text], within: 10000 } },
  { id: '6 prompt with no record and no room for that line either keeps what was said', event: 'UserPromptSubmit', given: null, copy: K_LONG, approvalNote: 'a'.repeat(9990), expect: { record: null, context: ['a'.repeat(9990)], without: ['Toolkit-governed rules'], within: 10000 } },
  { id: '6 cloud prompt with no record adds nothing', event: 'UserPromptSubmit', given: null, environment: { CLAUDE_CODE_REMOTE: 'true' }, expect: { record: null, empty: true, state: 0 } },
  { id: '7 prompt with the same key adds nothing, reads no state', event: 'UserPromptSubmit', given: K.key, expect: { record: K.key, empty: true, state: 0, notes: 0 } },
  { id: '8 prompt after a move gives rules and notes once', event: 'UserPromptSubmit', given: K0.key, expect: { record: K.key, context: [`Toolkit changed in this chat from 3.200.0 to 3.200.1: the Toolkit-governed rules and repository notes below ${HEAD}`, K.text, '⚠️ Stale Toolkit copies: a refresh would change x.yml (missing).'], notes: 1 } },
  { id: '8 prompt after a move with no stale copies says so', event: 'UserPromptSubmit', given: K0.key, notes: [], expect: { record: K.key, context: [K.text, rulesModule.NOTES_NONE] } },
  { id: '8 prompt after a move while governed effects hold gives the rules alone, as the start does', event: 'UserPromptSubmit', given: K0.key, bound: false, expect: { record: K.key, context: [`Toolkit changed in this chat from 3.200.0 to 3.200.1: the Toolkit-governed rules below ${HEAD}`, K.text], without: ['Stale Toolkit copies', 'Repository notes', 'repository notes'], notes: 0 } },
  { id: '10 prompt after a move, repository no longer ENABLED, forgets', event: 'UserPromptSubmit', given: K0.key, state: 'DISABLED', expect: { record: null, empty: true, notes: 0 } },
  { id: '10 prompt after a move, state could not be checked, keeps the record', event: 'UserPromptSubmit', given: K0.key, state: 'UNAVAILABLE', expect: { record: K0.key, empty: true, notes: 0 } },
  { id: '11 prompt with the rules unreadable adds nothing, keeps the record', event: 'UserPromptSubmit', given: K0.key, copy: null, expect: { record: K0.key, empty: true, state: 0 } },
  { id: '12 corrupt record is none', event: 'UserPromptSubmit', raw: '{"schema":"toolkit-session-rules/v1","key":', expect: { record: K.key, context: [K.text] } },
  { id: '12 other schema is none', event: 'UserPromptSubmit', raw: `{"schema":"toolkit-session-rules/v0","key":"${K0.key}"}\n`, expect: { record: K.key, context: [K.text] } },
  { id: '13 a held message keeps its reason and the record', event: 'UserPromptSubmit', given: K0.key, decision: { action: 'block', reason: 'held for the fixture' }, expect: { record: K0.key, block: 'held for the fixture', state: 0 } },
  { id: '14 notes that cannot be read give the new-chat line', event: 'UserPromptSubmit', given: K0.key, notes: null, expect: { record: K.key, context: [K.text, rulesModule.NOTES_UNREAD] } },
  { id: '14 notes that throw give the new-chat line', event: 'UserPromptSubmit', given: K0.key, notesThrow: true, expect: { record: K.key, context: [K.text, rulesModule.NOTES_UNREAD] } },
  { id: '14 notes over the budget give the new-chat line', event: 'UserPromptSubmit', given: K0.key, notes: ['n'.repeat(9800)], expect: { record: K.key, context: [K.text, rulesModule.NOTES_UNREAD], without: ['nnnn'] } },
  { id: '15 a rules read that throws adds nothing, the message passes', event: 'UserPromptSubmit', given: K0.key, copyThrows: true, expect: { record: K0.key, empty: true, state: 0 } },
  { id: '16 cloud prompt adds nothing and reads no record', event: 'UserPromptSubmit', given: K0.key, environment: { CLAUDE_CODE_REMOTE: 'true' }, expect: { record: K0.key, empty: true, state: 0 } },
  { id: '17 no session id adds nothing', event: 'UserPromptSubmit', given: K0.key, session: null, expect: { record: K0.key, empty: true, state: 0 } },
  { id: '19 merge approval note, rules and notes stay within 10,000 bytes', event: 'UserPromptSubmit', given: K0.key, approvalNote: 'a'.repeat(3000), notes: ['b'.repeat(2500)], expect: { record: K.key, context: [K.text, 'a'.repeat(3000), 'b'.repeat(2500)], within: 10000 } },
  { id: '19 rules that do not fit add nothing and keep the record', event: 'UserPromptSubmit', given: K0.key, approvalNote: 'a'.repeat(9800), expect: { record: K0.key, context: ['a'.repeat(9800)], without: ['Toolkit-governed rules'] } },
  { id: '20 a rules edit with no version bump refreshes', event: 'UserPromptSubmit', given: K0.key, copy: K_EDITED, expect: { record: K_EDITED.key, context: [`Toolkit's governed rules changed in this chat (Toolkit 3.200.0): the Toolkit-governed rules and repository notes below ${HEAD}`, K_EDITED.text] } },
  { id: 'too little of the deadline left adds nothing', event: 'UserPromptSubmit', given: K0.key, deadline: () => require('node:perf_hooks').performance.now() + 1000, expect: { record: K0.key, empty: true, state: 0 } },
];

for (const row of ROWS) {
  test(`matrix row ${row.id}`, () => {
    const h = harness();
    const sessionId = row.session === null ? undefined : SESSION;
    if (row.given) h.store.record(SESSION, row.given);
    if (row.raw) {
      const file = path.join(h.registryOptions.stateDirectory, rulesModule.FOLDER, `${crypto.createHash('sha256').update(SESSION).digest('hex').slice(0, 32)}.json`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, row.raw);
    }
    const calls = { state: 0, notes: 0 };
    const input = { cwd: h.dir, session_id: sessionId, hook_event_name: row.event, ...(row.event === 'SessionStart' ? { source: row.source } : { prompt: 'a message' }) };
    const output = hook.respond(row.event, input, optionsFor(h, row, calls));
    const context = output.hookSpecificOutput?.additionalContext || '';
    const expect = row.expect;
    if ('record' in expect) assert.equal(h.store.given(SESSION), expect.record, 'record');
    if (expect.block) { assert.equal(output.decision, 'block'); assert.match(output.reason, new RegExp(expect.block)); }
    if (expect.empty) assert.equal(context, '', `no context: ${context.slice(0, 200)}`);
    for (const text of expect.context || []) assert.ok(context.includes(text), `context holds ${text.slice(0, 80)}`);
    for (const text of expect.without || []) assert.ok(!context.includes(text), `context lacks ${text}`);
    if (expect.within) assert.ok(Buffer.byteLength(context, 'utf8') <= expect.within, `${Buffer.byteLength(context, 'utf8')} bytes`);
    if ('state' in expect) assert.equal(calls.state, expect.state, 'state reads');
    if ('notes' in expect) assert.equal(calls.notes, expect.notes, 'stale-copy reads');
    // Row 9: the next message after a refresh adds nothing.
    if (row.event === 'UserPromptSubmit' && expect.record === K.key && context.includes(K.text)) {
      const again = hook.respond(row.event, input, optionsFor(h, row, calls));
      assert.equal(again.hookSpecificOutput?.additionalContext || '', row.approvalNote || '', 'given once');
    }
  });
}

// #1585 (PR 1954 G2 L3): run as a command, a prompt's 7.5 s deadline counts from the hook's process
// start, not from when its answer starts, and is not PreToolUse's 90 s: with under 3 s of it left at
// the message, the refresh waits for the next one.
test('as a command, the prompt deadline counts 7.5 s from the process start', () => {
  const { runMain } = require('./support/hook-clock.cjs');
  assert.equal(hook.OTHER_EVENT_DEADLINE_MS, 7500);
  const message = clockMs => {
    const h = harness();
    h.store.record(SESSION, K0.key);
    const calls = { state: 0, notes: 0 };
    const output = runMain(hook, 'UserPromptSubmit', { cwd: h.dir, session_id: SESSION, hook_event_name: 'UserPromptSubmit', prompt: 'a message' }, optionsFor(h, {}, calls), clockMs);
    return { context: output.hookSpecificOutput?.additionalContext || '', record: h.store.given(SESSION) };
  };
  const early = message(1000);
  assert.ok(early.context.includes(K.text), 'refreshed with 6.5 s left');
  assert.equal(early.record, K.key);
  const late = message(hook.OTHER_EVENT_DEADLINE_MS - 2500);
  assert.equal(late.context, '', 'no refresh with 2.5 s left');
  assert.equal(late.record, K0.key, 'kept for the next message');
});

test('a move still running at the message keeps the record for the next one, without waiting', () => {
  const h = harness();
  h.store.record(SESSION, K0.key);
  const marker = path.join(h.dir, '.ai-agent-toolkit', 'update.tree-moving');
  fs.mkdirSync(path.dirname(marker), { recursive: true });
  fs.writeFileSync(marker, JSON.stringify({ pid: process.pid, started_at: new Date().toISOString() }));
  const calls = { state: 0, notes: 0 };
  const started = Date.now();
  const output = hook.respond('UserPromptSubmit', { cwd: h.dir, session_id: SESSION, prompt: 'x' }, optionsFor(h, {}, calls));
  assert.ok(Date.now() - started < 2000, 'did not wait for the move');
  assert.deepEqual(output, {});
  assert.equal(h.store.given(SESSION), K0.key);
  fs.rmSync(marker);
  const after = hook.respond('UserPromptSubmit', { cwd: h.dir, session_id: SESSION, prompt: 'y' }, optionsFor(h, {}, calls));
  assert.ok(after.hookSpecificOutput.additionalContext.includes(K.text), 'the next message gets it');
});

test('a marker a crashed update left does not keep the new rules from the message, whatever program has its number now', () => {
  // This account's own program, and one of another account (Windows' System, Linux's first program). The crashed
  // update started before either: the second has run since this computer started.
  const crashedAt = Date.now() - 400 * 24 * 60 * 60 * 1000;
  for (const pid of [process.ppid, process.platform === 'win32' ? 4 : 1]) {
    const h = harness();
    h.store.record(SESSION, K0.key);
    const marker = path.join(h.dir, '.ai-agent-toolkit', 'update.tree-moving');
    fs.mkdirSync(path.dirname(marker), { recursive: true });
    fs.writeFileSync(marker, JSON.stringify({ pid, started_at: new Date(crashedAt).toISOString(), process_started: process.platform === 'linux' ? 'another-start/1' : crashedAt }));
    const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
    fs.utimesSync(marker, hourAgo, hourAgo);
    const output = hook.respond('UserPromptSubmit', { cwd: h.dir, session_id: SESSION, prompt: 'x' }, optionsFor(h, {}, { state: 0, notes: 0 }));
    assert.ok(output.hookSpecificOutput?.additionalContext.includes(K.text), String(pid));
  }
});

// What the hook has left is no whole number of milliseconds, and Node.js refuses to start a program with such a limit
// (ERR_OUT_OF_RANGE). On a busy Windows or macOS computer, where a started program says when another began, that lost
// a chat its governed rules without a word (#2249 row 57). Linux starts none here, so there each answer held before too.
// Each case: [the right answer, what the code before this change answered on Windows, how to ask].
test('a time limit that is no whole number still reads, and a rules read that fails says so', () => {
  const { performance } = require('node:perf_hooks');
  const marker = require('../scripts/toolkit-update-marker.cjs');
  const HOUR = 60 * 60 * 1000;
  let crashes = 0;
  // An old marker: a crashed update's or reader's, whose number this test's parent has now.
  const write = (file, text, age = HOUR) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    const at = new Date(Date.now() - age);
    fs.utimesSync(file, at, at);
  };
  const crashed = () => {
    const at = Date.now() - 400 * 24 * HOUR - 60000 * (crashes += 1);
    return JSON.stringify({ pid: process.ppid, process_started: process.platform === 'linux' ? `another-start/${crashes}` : at });
  };
  const moving = h => path.join(h.dir, '.ai-agent-toolkit', marker.MARKER_NAME);
  const said = (h, row) => {
    const text = hook.respond('UserPromptSubmit', { cwd: h.dir, session_id: SESSION, prompt: 'x' }, optionsFor(h, { deadline: () => performance.now() + 6000, ...row }, { state: 0, notes: 0 })).hookSpecificOutput?.additionalContext || '';
    return [text.includes('a'.repeat(100)) && 'the approval note', text.includes(K.text) && 'the rules', text.includes(NOTICE.RULES_FILE) && 'the rules file\'s name'].filter(Boolean).join(', ') || 'nothing';
  };
  // One chat's messages in turn: each a row, and what lies in the marker's place when it is sent.
  const chat = (...messages) => {
    const h = harness();
    return messages.map(({ left, ...row }) => { if (left) write(moving(h), left(), row.age); return said(h, row); }).join('; ');
  };
  const reads = (text, timeoutMs, age) => {
    const hub = path.join(tmp('same-chat-marker-'), 'hub');
    write(marker.markerPath(hub), text, age);
    try { return marker.whileReading(hub, () => 'read', { timeoutMs }).value || 'held off'; } catch (error) { return error.code; }
  };
  const moves = (timeoutMs, ...readers) => {
    const hub = path.join(tmp('same-chat-marker-'), 'hub');
    readers.forEach(([text, age], index) => write(path.join(marker.readersPath(hub), String(index)), text, age));
    try { return marker.whileTreeMoves(hub, () => 'moved', { timeoutMs }) || 'held off'; } catch (error) { return error.code; }
  };
  const live = JSON.stringify({ pid: process.pid });
  const governed = tmp('same-chat-governed-');
  const home = tmp('same-chat-home-');
  support.makeGoverned(governed, 'same-chat-limits', { home });
  const registryOptions = { userHome: home, testOnly: true };
  const state = require('../scripts/toolkit-governance-state.cjs').governanceState(governed, registryOptions);
  const notes = timeoutMs => (rulesModule.staleNotes(state, registryOptions, timeoutMs) ? 'read' : 'unread');
  const withNoTemporaryFolder = ask => {
    const names = ['TMPDIR', 'TMP', 'TEMP'], before = names.map(name => process.env[name]);
    for (const name of names) process.env[name] = path.join(governed, 'gone');
    try { return ask(); } finally { names.forEach((name, index) => { if (before[index] === undefined) delete process.env[name]; else process.env[name] = before[index]; }); }
  };
  const a = 'a'.repeat(200);
  const rows = {
    'marker limit: a chat\'s first message beside a crashed update\'s marker, 6 s left': ['the rules', 'nothing', () => chat({ left: crashed })],
    'marker limit: the next chat message, beside another crashed marker': ['the rules; nothing', 'nothing; nothing', () => chat({ left: crashed }, { left: crashed })],
    'marker limit: a crashed update\'s marker, asked directly': ['read', 'ERR_OUT_OF_RANGE', () => reads(crashed(), 4500.5)],
    'marker limit: a crashed reader beside a second one still reading': ['held off', 'ERR_OUT_OF_RANGE', () => moves(4000.5, [crashed(), HOUR], [live, 0])],
    'marker limit: two crashed readers': ['moved', 'ERR_OUT_OF_RANGE', () => moves(4900.5, [crashed(), HOUR], [crashed(), HOUR])],
    'marker limit: too little time to ask, which proves nothing': ['read', 'read', () => reads(crashed(), 200.5)],
    'marker limit: an update that has just begun': ['held off', 'held off', () => reads(live, 300.5, 0)],
    'failed rules read: the first message': ['the rules file\'s name', 'nothing', () => chat({ copyThrows: true })],
    'failed rules read: beside another note': ['the approval note, the rules file\'s name', 'the approval note', () => chat({ copyThrows: true, approvalNote: a })],
    'failed rules read: twice, then it works': ['the rules file\'s name; the rules file\'s name; the rules', 'nothing; nothing; the rules', () => chat({ copyThrows: true }, { copyThrows: true }, {})],
    'failed rules read: no room for the line, which keeps what was said': ['the approval note', 'the approval note', () => chat({ copyThrows: true, approvalNote: 'a'.repeat(9990) })],
    'failed rules read: a repository with governance off': ['nothing', 'nothing', () => chat({ copyThrows: true, state: 'DISABLED' })],
    'failed rules read: a repository whose state could not be read': ['nothing', 'nothing', () => chat({ copyThrows: true, state: 'UNAVAILABLE' })],
    'stale-copy limit: no whole number': ['read', 'unread', () => notes(30000.5)],
    'stale-copy limit: asked twice': ['read, read', 'unread, unread', () => `${notes(30000.25)}, ${notes(29999.75)}`],
    'stale-copy limit: the read cannot start': ['unread', 'unread', () => withNoTemporaryFolder(() => notes(30000.5))],
    'stale-copy limit: just too little time': ['unread', 'unread', () => notes(999.9)],
  };
  const answers = {}, expected = {};
  for (const [name, [answer, , ask]] of Object.entries(rows)) { answers[name] = ask(); expected[name] = answer; }
  assert.deepEqual(answers, expected);
});

// The same through the real read: the hook as a command, from a Toolkit copy whose rules file is broken in turn. That
// read gives nothing for a file it cannot read and never throws, so the stand-in above, which throws, did not show it.
// Each case: [the right answer, what Toolkit 3.349.2 answered, how to ask].
test('a chat owed the governed rules is told when its Toolkit copy cannot read them, and no other chat is', t => {
  const base = tmp('same-chat-unread-');
  const copy = path.join(base, 'toolkit');
  for (const rel of ['repo/scripts', 'repo/contracts', 'skills', 'package.json']) fs.cpSync(path.join(ROOT, rel), path.join(copy, rel), { recursive: true, filter: source => path.basename(source) !== 'node_modules' });
  const script = path.join(copy, 'repo', 'scripts', 'toolkit-governance-hook.cjs');
  const rulesFile = path.join(copy, 'repo', 'contracts', 'agent-rules', 'toolkit-governed-rules.md');
  const versionFile = path.join(copy, 'repo', 'contracts', 'toolkit-local-bridge', 'version.json');
  const whole = [rulesFile, versionFile].map(file => [file, fs.readFileSync(file)]);
  const fine = () => {};
  const gone = file => () => fs.rmSync(file);
  const holds = text => () => fs.writeFileSync(rulesFile, text);
  const good = whole[0][1].toString('utf8');
  const otherEnds = good.includes('\r\n') ? good.replace(/\r\n/g, '\n') : good.replace(/\n/g, '\r\n');
  const zeros = count => '\0'.repeat(count);
  const folder = () => { fs.rmSync(rulesFile); fs.mkdirSync(rulesFile); };
  const both = (...broken) => () => broken.forEach(breaks => breaks());
  const zeroed = file => () => fs.writeFileSync(file, Buffer.alloc(fs.statSync(file).size));
  // The file that reads the rules, and the one that speaks when the check cannot load.
  const [reader, notice] = ['toolkit-governed-rules-file.cjs', 'toolkit-governance-unavailable.cjs'].map(name => path.join(copy, 'repo', 'scripts', name));
  whole.push(...[reader, notice].map(file => [file, fs.readFileSync(file)]));
  // A rules file that is there and cannot be opened, as Windows refuses one another program holds: every read of it, in
  // this process and in a started one, fails with `code`.
  const holder = path.join(base, 'holder.cjs');
  fs.writeFileSync(holder, "const fs = require('node:fs'); const read = fs.readFileSync; fs.readFileSync = (file, ...more) => { if (process.env.HELD_CODE && String(file).endsWith('toolkit-governed-rules.md')) throw Object.assign(new Error('held'), { code: process.env.HELD_CODE }); return read(file, ...more); };");
  const read = fs.readFileSync;
  require(holder);
  t.after(() => { fs.readFileSync = read; delete process.env.HELD_CODE; });
  const held = (code = 'EBUSY') => () => { process.env.HELD_CODE = code; };
  // An update of Toolkit that is still running.
  const updating = home => () => { const file = path.join(home, '.ai-agent-toolkit', 'update.tree-moving'); fs.writeFileSync(file, JSON.stringify({ pid: process.pid, started_at: new Date().toISOString() })); };
  const copied = require(script);
  const place = (name, setUp) => {
    const home = path.join(base, `home-${name}`);
    fs.mkdirSync(home);
    const repo = support.makeGoverned(path.join(base, `work-${name}`), `unread-${name}`, { home });
    setUp(repo, home);
    const env = { ...process.env, HOME: home, USERPROFILE: home, TOOLKIT_GOVERNANCE_OFFLINE: '1' };
    for (const name of ['CLAUDE_CODE_REMOTE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_ENV_FILE', 'TOOLKIT_HOST_SESSION', 'TOOLKIT_GATE_ROLE']) delete env[name];
    return { repo, home, env };
  };
  let chats = 0;
  // One new chat. Each of its messages (or starts) finds the copy whole but for what `broken` does. A start runs as a
  // command, and a message in this process or, for a broken module, as a command too: each with the copy's own modules.
  const chat = ({ repo, home, env }, ...messages) => {
    const id = `unread-${chats += 1}`;
    return messages.map(([broken, source]) => {
      delete process.env.HELD_CODE;
      fs.rmSync(path.join(home, '.ai-agent-toolkit', 'update.tree-moving'), { force: true });
      for (const [file, bytes] of whole) { fs.rmSync(file, { recursive: true, force: true }); fs.writeFileSync(file, bytes); }
      broken();
      const event = source && source !== 'command' ? 'SessionStart' : 'UserPromptSubmit';
      const input = { cwd: repo, session_id: id, hook_event_name: event, ...(event === 'SessionStart' ? { source } : { prompt: 'x' }) };
      let text;
      if (source) {
        const result = spawnSync(process.execPath, ['--require', holder, script, '--event', event], { input: JSON.stringify(input), env: { ...env, ...(process.env.HELD_CODE ? { HELD_CODE: process.env.HELD_CODE } : {}) }, encoding: 'utf8', windowsHide: true, timeout: 60000 });
        assert.equal(result.status, 0, result.stderr);
        text = pack.hookContext('claude', event, result);
      } else text = copied.respond(event, input, { environment: env, userHome: home, registryOptions: { userHome: home, stateDirectory: path.join(home, '.ai-agent-toolkit', 'user-state'), testOnly: true } }).hookSpecificOutput?.additionalContext || '';
      const rules = text.includes('# Toolkit-Governed Repository Rules');
      return [
        rules && 'the rules',
        !rules && text.includes('these replace any TOOLKIT-GOVERNED-RULES block') && 'empty rules',
        text.includes(rulesFile) && 'the file\'s name',
        text.includes('could not be opened just now') && 'not opened',
        text.includes('Run `setup toolkit`') && 'the repair',
        !rules && text.includes('hold programme records') && 'the hold',
        text.includes('the prompt check failed') && 'the check failed',
        text.includes('adds to the first message') && 'rules to come',
      ].filter(Boolean).join(', ') || 'nothing';
    }).join('; ');
  };
  const on = place('on', () => {});
  const off = place('off', (repo, home) => support.recordMerged(repo, { home, text: JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(repo, '.github', 'toolkit-programme.json'), 'utf8')), governance: 'disabled' }) }));
  const unchecked = place('unchecked', (repo, home) => fs.rmSync(path.join(home, '.ai-agent-toolkit'), { recursive: true, force: true }));
  const TOLD = 'the repair, the hold';
  const NAMED = 'the file\'s name, the repair, the hold';
  const HELD = 'not opened, the hold';
  const rows = {
    'first message: the file is gone, then back': [`${TOLD}; the rules; nothing`, 'the file\'s name, the repair, the hold; the rules; nothing', () => chat(on, [gone(rulesFile)], [fine], [fine])],
    'first message: the file is empty, then back': [`${TOLD}; the rules`, 'the file\'s name, the repair, the hold; the rules', () => chat(on, [holds('')], [fine])],
    'first message: only blank lines in it': [TOLD, 'the file\'s name, the repair, the hold', () => chat(on, [holds(' \r\n\n')])],
    'first message: zero bytes in place of all of it, then back': [`${TOLD}; the rules`, 'empty rules; the rules', () => chat(on, [holds(zeros(5000))], [fine])],
    'first message: zero bytes in place of its end': [TOLD, 'the rules', () => chat(on, [holds(good.slice(0, 4096) + zeros(good.length - 4096))])],
    'first message: zero bytes in the middle': [TOLD, 'the rules', () => chat(on, [holds(good.slice(0, 1000) + zeros(512) + good.slice(1512))])],
    'first message: one zero byte behind it': [TOLD, 'the rules', () => chat(on, [holds(`${good}\0`)])],
    'first message: zero bytes, twice': [`${TOLD}; ${TOLD}`, 'empty rules; nothing', () => chat(on, [holds(zeros(9))], [holds(zeros(9))])],
    'first message: cut short, which reads as whole': ['the rules', 'the rules', () => chat(on, [holds(good.slice(0, 4096))])],
    'first message: good rules with the line ends of the other system': ['the rules; nothing', 'the rules; nothing', () => chat(on, [holds(otherEnds)], [fine])],
    'first message: a folder has its name': [TOLD, 'the file\'s name, the repair, the hold', () => chat(on, [folder])],
    'first message: the version file is gone': [NAMED, 'the file\'s name, the repair, the hold', () => chat(on, [gone(versionFile)])],
    'chat start: there, then gone at the message': [`rules to come; ${TOLD}`, 'rules to come; the file\'s name, the repair, the hold', () => chat(on, [fine, 'startup'], [gone(rulesFile)])],
    'chat start: gone, and at the message': [`${TOLD}; ${TOLD}`, 'the repair, the hold; the file\'s name, the repair, the hold', () => chat(on, [gone(rulesFile), 'startup'], [gone(rulesFile)])],
    'chat start: empty': [TOLD, 'the repair, the hold', () => chat(on, [holds(''), 'startup'])],
    'chat start: zero bytes': [TOLD, 'rules to come', () => chat(on, [holds(zeros(5000)), 'startup'])],
    'compaction: zero bytes, then back at the message': [`${TOLD}; the rules`, 'empty rules; the rules', () => chat(on, [holds(zeros(5000)), 'compact'], [fine])],
    'compaction: gone, then back at the message': [`${TOLD}; the rules`, 'the repair, the hold; the rules', () => chat(on, [gone(rulesFile), 'compact'], [fine])],
    'compaction: empty': [TOLD, 'the repair, the hold', () => chat(on, [holds(''), 'compact'])],
    'a chat that has the rules: gone, then back': ['the rules; nothing; nothing', 'the rules; nothing; nothing', () => chat(on, [fine], [gone(rulesFile)], [fine])],
    'a chat that has the rules: empty, then back': ['the rules; nothing; nothing', 'the rules; nothing; nothing', () => chat(on, [fine], [holds('')], [fine])],
    'a chat that has the rules: zero bytes, then back': ['the rules; nothing; nothing', 'the rules; empty rules; the rules', () => chat(on, [fine], [holds(zeros(5000))], [fine])],
    'a chat that has the rules: zero bytes at the end, then back': ['the rules; nothing; nothing', 'the rules; the rules; the rules', () => chat(on, [fine], [holds(good.slice(0, 4096) + zeros(900))], [fine])],
    'first message: held, then let go': [`${HELD}; the rules`, 'the file\'s name, the repair, the hold; the rules', () => chat(on, [held()], [fine])],
    'first message: held twice': [`${HELD}; ${HELD}`, 'the file\'s name, the repair, the hold; the file\'s name, the repair, the hold', () => chat(on, [held()], [held()])],
    'first message: held, then damaged': [`${HELD}; ${TOLD}`, 'the file\'s name, the repair, the hold; empty rules', () => chat(on, [held()], [holds(zeros(9))])],
    'first message: no right to open it': [HELD, 'the file\'s name, the repair, the hold', () => chat(on, [held('EACCES')])],
    'first message: too many files open': [HELD, 'the file\'s name, the repair, the hold', () => chat(on, [held('EMFILE')])],
    'first message: held, the version file gone': [HELD, 'the file\'s name, the repair, the hold', () => chat(on, [both(held(), gone(versionFile))])],
    'first message: the version file of zero bytes, the rules whole': [NAMED, 'the file\'s name, the repair, the hold', () => chat(on, [zeroed(versionFile)])],
    'first message: damaged, the version file too': [TOLD, 'the file\'s name, the repair, the hold', () => chat(on, [both(holds(zeros(9)), zeroed(versionFile))])],
    'first message: a good start, zero bytes behind it, then back': [`${TOLD}; the rules`, 'the rules; the rules', () => chat(on, [holds(good.slice(0, 4096) + zeros(9))], [fine])],
    'chat start: held, and let go at the message': [`${HELD}; the rules`, 'the repair, the hold; the rules', () => chat(on, [held(), 'startup'], [fine])],
    'chat start: held after a resume': [HELD, 'the repair, the hold', () => chat(on, [held('EPERM'), 'resume'])],
    'compaction: held, then let go': [`${HELD}; the rules`, 'the repair, the hold; the rules', () => chat(on, [held(), 'compact'], [fine])],
    'a chat that has the rules: held, then let go': ['the rules; nothing; nothing', 'the rules; nothing; nothing', () => chat(on, [fine], [held()], [fine])],
    'not owed: held, governance off': ['nothing', 'nothing', () => chat(off, [held()])],
    'an update still running: the file is whole': ['the file\'s name; the rules', 'the file\'s name; the rules', () => chat(on, [updating(on.home)], [fine])],
    'an update still running: the file is gone': ['the hold; the rules', 'the file\'s name; the rules', () => chat(on, [both(updating(on.home), gone(rulesFile))], [fine])],
    'an update still running: zero bytes at its end': ['the hold', 'the file\'s name', () => chat(on, [both(updating(on.home), holds(good.slice(0, 4096) + zeros(9)))])],
    'an update still running: held': [HELD, 'the file\'s name', () => chat(on, [both(updating(on.home), held())])],
    'the reader is gone: start, message, then back': [`${TOLD}; ${TOLD}; the rules`, 'has no such file', () => chat(on, [gone(reader), 'startup'], [gone(reader), 'command'], [fine])],
    'the reader is empty: message': [TOLD, 'has no such file', () => chat(on, [() => fs.writeFileSync(reader, ''), 'command'])],
    'the reader is cut in half: start and message': [`${TOLD}; ${TOLD}`, 'has no such file', () => { const cut = () => fs.writeFileSync(reader, fs.readFileSync(reader).subarray(0, 2000)); return chat(on, [cut, 'startup'], [cut, 'command']); }],
    'the reader and the rules file damaged: message': [TOLD, 'has no such file', () => chat(on, [both(zeroed(reader), holds(zeros(9))), 'command'])],
    'the reader damaged, in a chat that has the rules': ['the rules; nothing', 'has no such file', () => chat(on, [fine], [zeroed(reader), 'command'])],
    'the reader damaged, governance off': ['nothing', 'has no such file', () => chat(off, [zeroed(reader), 'command'])],
    'the notice damaged, the rules file too: message': [TOLD, 'empty rules', () => chat(on, [both(zeroed(notice), holds(zeros(9))), 'command'])],
    'the notice and the reader damaged: start': [TOLD, 'has no such file', () => chat(on, [both(zeroed(notice), zeroed(reader)), 'startup'])],
    'the notice gone: message': ['the rules', 'the rules', () => chat(on, [gone(notice), 'command'])],
    'not owed: governance off': ['nothing; nothing; nothing', 'nothing; nothing; nothing', () => chat(off, [gone(rulesFile)], [holds('')], [holds(zeros(9))])],
    'not owed: a state that could not be checked': ['nothing; nothing; nothing', 'nothing; nothing; nothing', () => chat(unchecked, [gone(rulesFile)], [holds('')], [holds(zeros(9))])],
  };
  const answers = {}, expected = {};
  for (const [name, [answer, , ask]] of Object.entries(rows)) { answers[name] = ask(); expected[name] = answer; }
  assert.deepEqual(answers, expected);
});

test('a first message during a move names the rules file, and the next message gives the rules', () => {
  const h = harness();
  const marker = path.join(h.dir, '.ai-agent-toolkit', 'update.tree-moving');
  fs.mkdirSync(path.dirname(marker), { recursive: true });
  fs.writeFileSync(marker, JSON.stringify({ pid: process.pid, started_at: new Date().toISOString() }));
  const row = { deadline: () => require('node:perf_hooks').performance.now() + 1600 };
  const send = () => hook.respond('UserPromptSubmit', { cwd: h.dir, session_id: SESSION, prompt: 'x' }, optionsFor(h, row, { state: 0, notes: 0 })).hookSpecificOutput.additionalContext;
  const held = send();
  assert.ok(held.includes("an update was still writing Toolkit's files") && held.includes(NOTICE.RULES_FILE), held);
  assert.equal(h.store.given(SESSION), null);
  fs.rmSync(marker);
  assert.ok(send().includes(K.text));
});

// An answer the host cut off was never given, so the record is saved only once it is printed.
test('as a command, the rules are recorded only after they are printed', () => {
  const h = harness();
  const write = process.stdout.write;
  let atPrint;
  process.stdout.write = text => { if (String(text).includes('additionalContext')) atPrint = h.store.given(SESSION); return true; };
  try { hook.main(['--event', 'UserPromptSubmit'], () => JSON.stringify({ cwd: h.dir, session_id: SESSION, prompt: 'x' }), optionsFor(h, {}, { state: 0, notes: 0 })); } finally { process.stdout.write = write; }
  assert.equal(atPrint, null);
  assert.equal(h.store.given(SESSION), K.key);
});

test('row 18: an agent edit of the record file is refused by the user-state guard', () => {
  const h = harness();
  h.store.record(SESSION, K0.key);
  const file = path.join(os.homedir(), '.ai-agent-toolkit', 'user-state', rulesModule.FOLDER, 'abc.json');
  for (const tool of ['Edit', 'Write']) {
    const decision = new realGate.ToolGate({ registryOptions: h.registryOptions }).decide({ tool_name: tool, cwd: h.dir, tool_input: { file_path: file, content: '{}' } });
    assert.match(decision?.deny || '', /user-state files/, tool);
  }
});

test('the record keeps the newest records and drops month-old ones', () => {
  const h = harness();
  const folder = path.join(h.registryOptions.stateDirectory, rulesModule.FOLDER);
  h.store.record('oldest', K0.key);
  const old = (Date.now() - rulesModule.KEEP_MS - 60000) / 1000;
  fs.utimesSync(fs.readdirSync(folder).map(name => path.join(folder, name))[0], old, old);
  for (let index = 0; index < rulesModule.KEEP + 3; index += 1) h.store.record(`session-${index}`, K.key);
  assert.equal(h.store.given('oldest'), null, 'a month-old record goes');
  assert.equal(fs.readdirSync(folder).filter(name => name.endsWith('.json')).length, rulesModule.KEEP);
  assert.equal(h.store.given(`session-${rulesModule.KEEP + 2}`), K.key);
  assert.equal(h.store.record(SESSION, 'not a key'), false);
  assert.equal(h.store.record('', K.key), false);
});

test('the gate gives one rules read: its text is the session-start rules, its key the version and a hash', () => {
  const copy = realGate.governedRulesCopy();
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'repo', 'contracts', 'toolkit-local-bridge', 'version.json'), 'utf8')).version;
  const rules = fs.readFileSync(path.join(ROOT, 'repo', 'contracts', 'agent-rules', 'toolkit-governed-rules.md'), 'utf8').replace(/\r\n/g, '\n').trim();
  assert.equal(copy.key, `${version}:${sha12(rules)}`);
  const dir = tmp('same-chat-start-');
  const text = realGate.sessionLine(dir, { registryOptions: { stateDirectory: path.join(dir, 'user-state'), testOnly: true }, stateReader: () => ({ ...stateOf('ENABLED', false), root: dir }) });
  assert.ok(text.endsWith(`\n\n${copy.text}`), 'the session start gives exactly this rules text');
});

// A notes read the timeout stops leaves no snapshot folder in the system's temporary folder: the
// child's temporary folder is its own and goes with it.
test('a notes read stopped at its timeout leaves no temporary folder behind', () => {
  const dir = tmp('same-chat-notes-');
  const said = path.join(dir, 'made.txt');
  const preload = path.join(dir, 'stall.cjs');
  // In the child only: make a snapshot folder as the copy check does, say where, then never finish.
  fs.writeFileSync(preload, `
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
if (process.argv.includes('--notes')) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-refresh-snapshot-'));
  fs.writeFileSync(${JSON.stringify(said)}, folder);
  for (;;) { /* a stalled git read */ }
}
`);
  const before = process.env.NODE_OPTIONS;
  process.env.NODE_OPTIONS = [before, `--require="${preload.replace(/\\/g, '/')}"`].filter(Boolean).join(' ');
  try {
    assert.equal(rulesModule.staleNotes({ state: 'ENABLED', root: dir }, {}, 1500), null);
  } finally { if (before === undefined) delete process.env.NODE_OPTIONS; else process.env.NODE_OPTIONS = before; }
  const folder = fs.readFileSync(said, 'utf8');
  assert.ok(folder.includes('toolkit-refresh-snapshot-'));
  assert.equal(fs.existsSync(folder), false, `left behind: ${folder}`);
});

// Windows can still hold a file in the notes read's temporary folder as it is removed. Node 24's rmSync
// maxRetries gives up on a held file at once (Node 22 retries), so the removal retries on any version.
test('a notes read whose temporary folder has a file another process holds open removes it once the hold ends', async (t) => {
  const dir = tmp('same-chat-notes-held-');
  const seen = holdOnRemove(t, target => path.basename(target).startsWith('toolkit-session-notes-'));
  try { rulesModule.staleNotes({ state: 'ENABLED', root: dir }, {}, 1500); } finally { await seen.hold?.released; }
  assert.ok(seen.target, 'the temporary folder was removed while held');
  assert.equal(fs.existsSync(seen.target), false, `left behind: ${seen.target}`);
});
