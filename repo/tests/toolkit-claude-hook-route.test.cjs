'use strict';

// Who a Claude Code hook's message reaches (toolkit-claude-hook-route.cjs, INT-TK421-1733), and the guard that
// holds every later hook to it: the source check here, and the output check the hook pack makes on every Claude
// row (ownerMessageProblems). The hooks' own notes are proved by the pack's ROUTE rows, through the real hook
// processes.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const route = require('../scripts/toolkit-claude-hook-route.cjs');
const graph = require('../scripts/toolkit-hook-graph.cjs');
const { tokenize } = require('../scripts/toolkit-js-tokens.cjs');
const { ownerMessageProblems } = require('../scripts/toolkit-hook-pack-expectations.cjs');

const ROUTE_FILE = 'repo/scripts/toolkit-claude-hook-route.cjs';

test('a note to the agent names its step and answers no permission question', () => {
  assert.deepEqual(route.toAgent('PreToolUse', 'The check could not run.', 'Check it by hand.'),
    { hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: 'The check could not run. Check it by hand.' } });
  assert.throws(() => route.toAgent('PreToolUse', 'The check could not run.'), /names the step/);
  assert.throws(() => route.toAgent('PreToolUse', 'The check could not run.', ' '), /names the step/);
});

test('notes join an answer already decided: a refusal keeps its text, and a note that cannot be built changes nothing', () => {
  const note = { text: 'The record could not be read.', step: 'Check it by hand.' };
  const refusal = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'no' } };
  assert.deepEqual(route.addNotes('PreToolUse', refusal, [note]), refusal);
  assert.deepEqual(route.addNotes('PreToolUse', { decision: 'block', reason: 'no' }, [note]), { decision: 'block', reason: 'no' });
  assert.deepEqual(route.addNotes('PreToolUse', {}, [{ text: 'no step' }]), {});
  const allowed = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: 'checked' } };
  assert.deepEqual(route.addNotes('PreToolUse', allowed, [note, { text: 'no step' }, note]).hookSpecificOutput,
    { ...allowed.hookSpecificOutput, additionalContext: 'The record could not be read. Check it by hand.\nThe record could not be read. Check it by hand.' });
});

// #1807 row 219: a note says that a check was not made, so a missing route file must not swallow it (PR 2514 G2 round 3, H2).
test('red-first and break list (#1807 row 219): with the route file missing a note still reaches the agent, and a refusal stays one', t => {
  const Module = require('node:module'), load = Module._load, dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'hook-route-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { respond } = require('../scripts/toolkit-governance-hook.cjs');
  const notes = [{ text: 'It was checked against no line.', step: 'Check it by hand.' }, { text: 'The record could not be saved.', step: 'Carry on.' }], both = 'It was checked against no line. Check it by hand.\nThe record could not be saved. Carry on.';
  const ask = ({ given = notes, decided = null, route: refusal = null, merge = null } = {}) => respond('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'echo hi' }, cwd: dir, session_id: 's' }, {
    environment: {}, registryOptions: { registryPath: path.join(dir, 'registry.json'), testOnly: true }, home: dir, localAppData: dir, gate: { insideRepository: () => false, ToolGate: class { decide() { return decided; } } },
    gateRoute: { preToolUse: (input, options) => { options.notes.push(...given); return refusal; } }, mergeHold: { decide: (input, options) => (options.checked ? merge : null), mayMerge: () => false },
  }).hookSpecificOutput;
  t.mock.method(Module, '_load', function (request, ...others) { if (request.endsWith('toolkit-claude-hook-route.cjs')) throw Object.assign(new Error('gone'), { code: 'MODULE_NOT_FOUND' }); return load.call(this, request, ...others); });
  assert.deepEqual(ask(), { hookEventName: 'PreToolUse', additionalContext: both }, 'a call let through');
  const allowed = ask({ merge: { checked: { command: 'echo hi', why: 'Checked.' } } });
  assert.deepEqual([allowed.permissionDecision, allowed.additionalContext], ['allow', both], 'a call the hook allows itself');
  for (const [name, refused, why] of [['another check of the hook', ask({ decided: { deny: 'no' } }), /^no$/], ['the final merge check', ask({ merge: { deny: 'ask first' } }), /ask first/], ['the gate route', ask({ route: 'off the pin' }), /off the pin/]]) {
    assert.deepEqual([refused.permissionDecision, refused.additionalContext], ['deny', undefined], name);
    assert.match(refused.permissionDecisionReason, why, name);
  }
  assert.equal(ask({ given: [] }), undefined, 'nothing to say');
  t.mock.restoreAll();
  assert.deepEqual(ask(), { hookEventName: 'PreToolUse', additionalContext: both }, 'the same words as with it');
});

// One real line per step, as its hook writes it; a step with no line here fails.
const LINES = {
  decide: 'Waiting on you: a decision on #7',
  test: 'Waiting on you: your test of #7 (PR #8)',
  'merge-ok': 'Waiting on you: merge OK owed on #7 (PR #8)',
  'close-ok': 'Waiting on you: your OK to close #7',
  'set-permissions': 'Toolkit permissions: 3 lines are missing. Say toolkit permissions for the one command that adds them.',
  'refresh-app-copy': require('../scripts/toolkit-claude-account-copy.cjs').accountCopyBehind('1.0.0', '1.1.0'),
  do: 'Waiting on you: N3: Sign in to the store: open it and sign in.',
  answer: require('../scripts/toolkit-owner-questions.cjs').lineOf({ number: 12, question: 'Which store?', options: [{ letter: 'A', label: 'The old one' }, { letter: 'B', label: 'A new one' }] }),
  'next-message-starts': require('../scripts/toolkit-claude-waiting-launches.cjs').line([{ title: 'G1 #7' }, { title: 'G2 #8', fallback: true }]),
};

test('the owner is told only of a step on the closed list, in that step\'s own words', () => {
  assert.deepEqual(Object.keys(LINES).sort(), Object.keys(route.OWNER_STEPS).sort());
  for (const [step, line] of Object.entries(LINES)) {
    assert.deepEqual(route.toOwner(step, line), { systemMessage: line }, step);
    assert.equal(route.ownerFault(route.toOwner(step, line)), null, step);
    assert.throws(() => route.toOwner(step, 'Toolkit could not read GitHub.'), /does not name its step/, step);
  }
  assert.throws(() => route.toOwner('read-a-log', LINES.decide), /is not an owner step/);
  assert.throws(() => route.toOwner('decide', `${LINES.decide}\nToolkit could not read GitHub.`), /does not name its step/);
  assert.equal(route.ownerFault({ systemMessage: `${LINES.decide}\nToolkit could not read GitHub.` }), 'Toolkit could not read GitHub.');
});

test('red-first: each owner line is built on its own: one that cannot be built is handed back and hides no other', () => {
  const bad = { step: 'next-message-starts', text: 'Starts on your next message: ' };
  const lines = [{ step: 'test', text: LINES.test }, bad, { step: 'no-such-step', text: 'x' }, { step: 'decide', text: LINES.decide }];
  assert.deepEqual(route.addOwnerLines(lines), { output: { systemMessage: `${LINES.test}\n${LINES.decide}` }, unbuilt: [bad, lines[2]] });
  assert.deepEqual(route.addOwnerLines([bad], { decision: 'block', reason: 'no' }), { output: { decision: 'block', reason: 'no' }, unbuilt: [bad] });
  assert.deepEqual(route.addOwnerLines([]), { output: null, unbuilt: [] });
});

// ---- The guard ----

// The files `entries` reach that write the owner's message field themselves, read as tokens, so a comment or a
// string that only mentions the field is not one. Accepted gap: a property name built at run time.
function ownerWriters(files, read) {
  return files.filter(file => file !== ROUTE_FILE && tokenize(read(file)).some(token => token.value === 'systemMessage')).sort();
}

// Every script a Claude Code hook entry reaches, through the same walker the scope and merge checks use.
function claudeHookFiles() {
  const scope = JSON.parse(fs.readFileSync(path.join(ROOT, graph.SCOPE), 'utf8'));
  const declared = list => new Map(list.map(item => [item.file, item]));
  const entries = scope.hook_files.claude.flatMap(file => graph.hookEntriesOf(file, fs.readFileSync(path.join(ROOT, file), 'utf8')).entries.map(entry => entry.script));
  const nodes = graph.graph(new graph.TreeReader(ROOT), [...new Set(entries)], { dynamic: declared(scope.dynamic_requires), dynamicSpawns: declared(scope.dynamic_spawns), spawns: true });
  return [...nodes.keys()].filter(file => /\.[cm]?js$/.test(file));
}

// Reads hook output for the hook pack and is loaded by no installed hook's decision: a test tool.
const READERS = ['repo/scripts/toolkit-hook-pack.cjs'];

test('no Claude Code hook writes to the owner except through the route file', () => {
  const files = claudeHookFiles();
  for (const file of [ROUTE_FILE, 'repo/scripts/toolkit-owed-check-hook.cjs', 'repo/scripts/toolkit-gate-chats.cjs', 'repo/scripts/toolkit-local-bridge.cjs']) assert.ok(files.includes(file), `${file} is read`);
  assert.deepEqual(ownerWriters(files, file => fs.readFileSync(path.join(ROOT, file), 'utf8')).filter(file => !READERS.includes(file)), [],
    'send it through toolkit-claude-hook-route.cjs: toAgent with a step, or toOwner with a step on its closed list');
});

test('the guard catches a hook that tells the owner something with no step: its source and its output', () => {
  const hook = 'process.stdout.write(JSON.stringify({ systemMessage: `Toolkit could not read ${what}.` }));';
  assert.deepEqual(ownerWriters(['a.cjs', 'b.cjs'], file => (file === 'a.cjs' ? hook : '// systemMessage is the owner\'s')), ['a.cjs']);
  assert.match(ownerMessageProblems('claude', 'a', { systemMessage: 'Toolkit could not read GitHub.' })[0], /^a showed the owner a message that names no owner step/);
  for (const output of [null, {}, route.toOwner('decide', LINES.decide)]) assert.deepEqual(ownerMessageProblems('claude', 'a', output), []);
});
