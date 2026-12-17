'use strict';

// The owner questions a controller has open (#1808, INT-TK421-1747; repo/scripts/toolkit-owner-questions.cjs). In
// December 2026 a question asked once scrolled away and the next turn end left it out, since the check itself said
// never to ask it again, and with two open a bare "A" was taken for the wrong one. Each test runs the turn-end check,
// the command and the prompt hook over its own temp home, checkout and transcript.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const hook = require('../scripts/toolkit-owed-check-hook.cjs');
const gate = require('../scripts/toolkit-governance-gate.cjs');
const promptHook = require('../scripts/toolkit-governance-hook.cjs');
const { ownerFormat } = require('../scripts/toolkit-owner-format.cjs');
const { ownerFault } = require('../scripts/toolkit-claude-hook-route.cjs');
const { KEEP_MS, OwnerQuestions, questionsIn, replyContext } = require('../scripts/toolkit-owner-questions.cjs');
const { turnOpening } = require('../scripts/toolkit-message-sender.cjs');
const boxQuestion = rows => require('../scripts/toolkit-claude-owner-questions.cjs').boxQuestion(rows, turnOpening);
const { SESSION, SELF, NOW, HOUR, iso, fixture } = require('./support/owed-check-fixture.cjs');

const OTHER = '00000000-0000-4000-8000-0000000000b9';
const ask = (text, labels, number = 1) => ownerFormat.questionText({ number, text, choices: labels.map((label, index) => ({ label, reason: 'it is simpler.', recommended: index === 0 })) });
const STORE = ask('Which store do we use?', ['The old one', 'A new one']);
const NAME = ask('What is it called?', ['Alpha', 'Beta']);
const STORE_LINE = 'Open question Q1: Which store do we use? A. The old one; B. A new one. Reply "Q1 A" or in your own words.';
const NAME_LINE = 'Open question Q2: What is it called? A. Alpha; B. Beta. Reply "Q2 A" or in your own words.';

// A controller's chat the owner started, with nothing else owed.
function controller(t) {
  const fx = fixture(t).controller().writeTranscript().desktop().net([]);
  return Object.assign(fx, {
    folder: OwnerQuestions.of(fx.repository, fx.deps).folder,
    end: (reply = '.', input = {}) => fx.run({ last_assistant_message: reply, ...input }),
    question(args, cwd = fx.work) {
      const out = { code: 0, text: '' };
      const write = text => { out.text += text; };
      out.code = hook.questionMain(args, { ...fx.deps, cwd, stdout: { write }, stderr: { write } });
      return out;
    },
    // The owner's message, its row written by the app before the prompt hook runs; `by` other than the owner is a
    // message from another session. `recorded` merge approvals and a `governance` ticket are what Toolkit's own cards
    // made of it first.
    prompt(text, { by = 'owner', session = SESSION, recorded = 0, governance = '', deadline } = {}) {
      const index = fx.rows.length;
      const id = `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
      fx.rows.push({ type: 'user', sessionId: session, promptId: id, timestamp: iso(NOW), turnPosition: { promptIndex: index, turnIndex: index },
        ...(by === 'owner' ? { origin: { kind: 'human' }, turnOrigin: 'human' } : { isMeta: true, origin: { kind: 'peer', from: SELF }, turnOrigin: 'peer' }), message: { role: 'user', content: text } });
      fx.writeTranscript();
      const stubGate = { ...gate, PromptHold: class { decide() { return { action: 'pass', ...(governance ? { context: governance } : {}) }; } }, sessionIdOf: () => session };
      const out = promptHook.respond('UserPromptSubmit', { cwd: fx.work, prompt: text, session_id: session, transcript_path: fx.transcript, hook_event_name: 'UserPromptSubmit', prompt_id: id },
        { gate: stubGate, mergeHold: { recordPromptNote: () => ({ count: recorded, note: '' }) }, sessionRules: { given: () => null }, environment: {}, nowMs: NOW, deadline, home: fx.home, localAppData: fx.deps.localAppData, governanceState: fx.deps.governanceState });
      return out.hookSpecificOutput?.additionalContext || '';
    },
  });
}
const shown = result => (result.output?.systemMessage || '').split('\n').filter(Boolean);

test('red-first (#1808): a question stays in front of the owner, whole, at every turn end until it is closed', t => {
  const fx = controller(t);
  assert.deepEqual(shown(fx.end(`Two ways to do it.\n\n${STORE}`)), [], 'the reply that asks it shows it already');
  for (const reply of ['.', 'Working on the tests.', 'The store question is still open.']) {
    const result = fx.end(reply);
    assert.equal(result.outcome, 'REMINDED');
    assert.deepEqual(shown(result), [STORE_LINE], reply);
    assert.equal(ownerFault(result.output), null, 'a step the owner may be shown');
  }
  assert.deepEqual(shown(fx.end('**Needs you:**\n1. **Question Q1: Which store do we use?** A. The old one, or B. A new one.')), [], 'listed whole');
  assert.deepEqual(fx.question(['close', 'Q1', '--answer', 'the old one']), { code: 0, text: 'Closed Q1.\n' });
  assert.deepEqual(fx.end(), { outcome: 'NOTHING_OWED', output: null });
});

test('red-first (#1808): a Needs you list that leaves an open question out goes back, and a stop lists each one', t => {
  const fx = controller(t);
  fx.end(STORE);
  const dropped = fx.end('**Needs you:**\n1. **Test:** open the page.');
  assert.equal(dropped.outcome, 'QUESTION_DROPPED');
  assert.match(dropped.output.reason, /^Toolkit owed check: your Needs you list left out Q1, which the owner has not answered\. /);
  assert.match(dropped.output.reason, /\n\nQuestions the owner has not answered \(1\):\n- Q1: Which store do we use\? A\. The old one; B\. A new one\nEach is the owner's step until it is closed: put every one on the Needs you list/);
  // A list that asks a new question is not at fault for that one's label, which it could not know.
  assert.equal(controller(t).end(`**Needs you:**\n${STORE}`).output, null);

  const owing = controller(t);
  owing.end(STORE);
  owing.net([{ code: 'TASK_IDLE', state: 'new', changed_at: iso(NOW - 5 * HOUR) }]);
  const stop = owing.end();
  assert.equal(stop.outcome, 'BLOCK');
  assert.match(stop.output.reason, /- Q1: Which store do we use\? A\. The old one; B\. A new one\n/);
  assert.doesNotMatch(stop.output.reason, /ask its question again/);
});

test('red-first (#1808): with two open a bare letter is applied to none; a label or a single open question decides', t => {
  const fx = controller(t);
  fx.end(STORE);
  assert.match(fx.prompt('A'), /^Toolkit owner questions: one question is open, so this letter answers it\. Q1 \("Which store do we use\?"\): A, The old one\. If the owner sent this, record the answer, act on it and run node "[^"]+toolkit-owed-check-hook\.cjs" question close Q1 --answer "<the owner's words>"\.$/);
  assert.match(fx.prompt('C'), /Q1 \("Which store do we use\?"\) has no choice C: ask in one line which of A\. The old one; B\. A new one they mean\.$/);
  assert.deepEqual(shown(fx.end(NAME)), [STORE_LINE, NAME_LINE], 'each with its label, once there are two');
  for (const letter of ['A', 'b.', '(B)']) {
    const said = fx.prompt(letter);
    assert.match(said, /names no question and 2 are open: Q1 \("Which store do we use\?"\); Q2 \("What is it called\?"\)\. Apply it to none of them: ask the owner, in one line, which question it answers/, letter);
    assert.doesNotMatch(said, /answers it\.|record the answer/, letter);
  }
  for (const text of ['Q2 A', 'q2a', 'Q2: A.']) {
    const said = fx.prompt(text);
    assert.match(said, /this reply answers by label\. Q2 \("What is it called\?"\): A, Alpha\./, text);
    assert.doesNotMatch(said, /Q1/, text);
  }
  assert.match(fx.prompt('Q1 B, Q2 A'), /Q1 \([^)]+\): B, A new one\. .* Q2 \([^)]+\): A, Alpha\./);
  assert.match(fx.prompt('Q7 A'), /Q7 is not open: say so in one line\./);
  assert.match(fx.prompt('beta'), /one choice's own words\. Q2 \("What is it called\?"\): B, Beta\./, 'a tapped button sends its words');
  assert.match(fx.prompt('let us keep the old one for now'), /^Toolkit owner questions still open: Q1 [^;]+; Q2 [^;]+\. If this message answers one, record it/);
});

test('#1808: Toolkit\'s own cards keep their own record, and a letter one of them took answers no open question', t => {
  const fx = controller(t);
  fx.end([ask('Merge PR #12 now?', ['Merge', 'Not yet']), ask('Fix the drifted GitHub settings?', ['Yes', 'No'], 2)].join('\n\n'));
  assert.equal(fx.question(['list']).text, 'No open questions.\n');
  assert.match(fx.question(['add', '--text', 'Merge #12?', '--option', 'Yes', '--option', 'No']).text, /^Not saved: Toolkit keeps its own record/);
  fx.end(STORE);
  assert.match(fx.prompt('A', { recorded: 1 }), /recorded for the merge card, so it answers none of the questions still open: Q1/);
  assert.match(fx.prompt('A', { governance: 'Governance ticket.' }), /^Governance ticket\.\nToolkit owner questions: "A" names no question and 2 are open: Q1 [^;]+; and Toolkit's own governance question\. Apply it to none of them, the governance question included/);
});

test('#1808: the prompt line reaches the controller\'s chat only, and another session\'s ordinary message gets none', t => {
  const fx = controller(t);
  assert.equal(fx.prompt('A'), '', 'nothing open');
  fx.end(STORE);
  assert.equal(fx.prompt('The build is green.', { by: 'peer' }), '');
  assert.equal(fx.prompt('A', { session: OTHER }), '', 'a chat the check does not know as a controller\'s');
  assert.notEqual(fx.prompt('A'), '', 'control');
  fs.writeFileSync(path.join(fx.folder, 'Q1.json'), '{');
  assert.equal(fx.prompt('A'), '', 'a list that cannot be read costs the message nothing');
});

test('#1808: an answer behind the app\'s reminder is read, and a framed message of another session or a late prompt check gets no line', t => {
  const fx = controller(t);
  fx.end(STORE);
  const reminder = '<system-reminder>\nLinked sessions now: none.\n</system-reminder>\n';
  assert.match(fx.prompt(`${reminder}A`), /one question is open, so this letter answers it\. Q1 \([^)]+\): A, The old one\. If the owner sent this, record the answer/);
  assert.equal(fx.prompt(`${reminder}Another Claude session sent a message:\n<cross-session-message from="x">\nQ1 A\n</cross-session-message>`), '');
  assert.equal(fx.prompt('A', { deadline: performance.now() + 1000 }), '', 'under three seconds left before the host stops the hook');
  assert.notEqual(fx.prompt('A', { deadline: performance.now() + 60000 }), '', 'control');
});

test('red-first (#1808): the list outlives a compaction, a restart and a takeover by another chat on this computer', t => {
  const fx = controller(t);
  fx.end(STORE);
  // A new controller chat: another session id, its own transcript, no memory of the first.
  const next = { session_id: OTHER, transcript_path: path.join(fx.chat, `${OTHER}.jsonl`) };
  fs.writeFileSync(next.transcript_path, `${fx.rows.map(row => JSON.stringify({ ...row, sessionId: OTHER })).join('\n')}\n`);
  assert.deepEqual(shown(fx.end('.', next)), [STORE_LINE]);
  fx.question(['close', 'Q1', '--because', 'the store is gone']);
  fx.end(NAME, next);
  assert.match(fx.question(['list']).text, /^Open question Q2: What is it called\?/, 'a label is never used again');
});

test('#1808: the app\'s end-of-turn box is a question too, once, when the reply asks none', t => {
  const box = (text, actions) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'w', name: 'mcp__ccd_turn__wrap_up', input: { recap: 'x', ask: text, actions } }] } });
  const labels = [{ label: 'The old one' }, { label: 'A new one' }];
  assert.equal(boxQuestion([box('Which store do we use?', labels)]).question, 'Which store do we use?');
  for (const [why, rows] of [
    ['one button', [box('Go on?', [{ label: 'Yes' }])]],
    ['an app action and one reply', [box('Commit it?', [{ action: 'commit' }, { label: 'Not now' }])]],
    ['no question', [box(undefined, labels)]],
    ['an earlier turn\'s', [box('Which?', labels), { type: 'user', turnPosition: { promptIndex: 2, turnIndex: 2 }, origin: { kind: 'human' }, turnOrigin: 'human', message: { role: 'user', content: 'x' } }]],
  ]) assert.equal(boxQuestion(rows), null, why);
  const fx = controller(t);
  fx.rows.push({ sessionId: SESSION, timestamp: iso(NOW), ...box('Which store do we use?', labels) });
  fx.writeTranscript();
  assert.deepEqual(shown(fx.end('It is built.')), [], 'the box shows it');
  fx.end('It is built.');
  assert.equal(fx.question(['list']).text, `${STORE_LINE}\n`);
});

test('#1808: what counts as a question in a reply', () => {
  const read = text => questionsIn(text).map(entry => [entry.number, entry.question, entry.options.map(option => option.label).join('|')]);
  assert.deepEqual(read(STORE.replace(/\n/g, '\r\n')), [[null, 'Which store do we use?', 'The old one|A new one']]);
  assert.deepEqual(read('1. **Question Q12: Which?**\n   - **A.** One: cheap\n   - **B. Two (my pick):** fast'), [[12, 'Which?', 'One|Two']]);
  assert.deepEqual(read('1. **Which: this or that?**\n   - **A. This:** x\n   - **B. That:** y'), [[null, 'Which: this or that?', 'This|That']]);
  const none = ['```\n' + STORE + '\n```', '1. **Question: Which?**', '1. **Question: Which?**\n   - **A. Only:** one', 'Which?\n- A\n- B', '1. **Question: Which?**\n\nText.\n   - **A. One:** x\n   - **B. Two:** y', '', null];
  for (const text of none) assert.deepEqual(read(text), [], String(text));
  assert.equal(replyContext('A', []), '');
});

test('#1808: the command refuses what it cannot keep, and a list that cannot be read is said, never silent', t => {
  const fx = controller(t);
  assert.deepEqual(fx.question(['add', '--text', 'Which store do we use?', '--option', 'The old one', '--option', 'A new one']), { code: 0, text: 'Saved as Q1. Ask it with that label: **Question Q1: Which store do we use?**\n' });
  assert.match(fx.question(['add', '--text', 'which store do we use?', '--option', 'x', '--option', 'y']).text, /^Saved as Q1\./, 'asked again in the same words');
  for (const args of [[], ['add', '--text', 'No mark', '--option', 'a', '--option', 'b'], ['add', '--text', 'One?', '--option', 'a'], ['close', 'Q1'], ['close', 'Q1', '--answer', 'a', '--because', 'b'], ['close', '1', '--answer', 'a'], ['close', 'Q9', '--answer', 'a'], ['list', '--text', 'x'], ['drop', 'Q1']]) assert.equal(fx.question(args).code, 1, args.join(' '));
  assert.equal(fx.question(['list'], fx.dir).code, 1, 'outside a governed checkout');
  fs.writeFileSync(path.join(fx.folder, 'Q1.json'), '{');
  const damaged = fx.end();
  assert.equal(damaged.outcome, 'BLOCK');
  assert.match(damaged.output.reason, /- Q1 of the questions the owner has not answered could not be read in [^\n]+\. Keep every question the owner has not answered on the Needs you list by hand/);
  fs.rmSync(fx.folder, { recursive: true });
  fs.writeFileSync(fx.folder, 'not a folder');
  assert.match(fx.question(['list']).text, /^Not saved: the question list in /);
});

test('#1808: closed questions go after a month, the newest number stays, and chats adding at once get their own', t => {
  const folder = path.join(fixture(t).dir, 'q');
  const at = ms => new OwnerQuestions({ folder, nowMs: ms });
  const entry = question => ({ question, options: [{ letter: 'A', label: 'x' }, { letter: 'B', label: 'y' }] });
  at(NOW).add(entry('One?'));
  at(NOW).close(1, { answer: 'x' });
  at(NOW + KEEP_MS + HOUR).add(entry('Two?'));
  assert.deepEqual(fs.readdirSync(folder), ['Q2.json']);
  at(NOW + KEEP_MS + HOUR).close(2, { because: 'done' });
  assert.equal(at(NOW + 3 * KEEP_MS).add(entry('Three?')).number, 3, 'never the number of one closed long ago');
  // Another chat takes the next number between the look and the save.
  const { writeFileSync } = fs;
  t.mock.method(fs, 'writeFileSync', (file, ...rest) => {
    if (String(file).endsWith('Q4.json') && !fs.existsSync(file)) writeFileSync(file, '{}');
    return writeFileSync(file, ...rest);
  });
  assert.equal(at(NOW).add(entry('Four?')).number, 5);
});
