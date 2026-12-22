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
const { boxQuestion } = require('../scripts/toolkit-claude-owner-questions.cjs');
const { SESSION, NOW, HOUR, iso, fixture } = require('./support/owed-check-fixture.cjs');

const OTHER = '00000000-0000-4000-8000-0000000000b9';
const ask = (text, labels, number = 1) => ownerFormat.questionText({ number, text, choices: labels.map((label, index) => ({ label, reason: 'it is simpler.', recommended: index === 0 })) });
const STORE = ask('Which store do we use?', ['The old one', 'A new one']);
const NAME = ask('What is it called?', ['Alpha', 'Beta']);
const STORE_LINE = 'Open question Q1: Which store do we use? A. The old one; B. A new one. Reply "Q1 A" or in your own words.';
const NAME_LINE = 'Open question Q2: What is it called? A. Alpha; B. Beta. Reply "Q2 A" or in your own words.';

// The app's end-of-turn box, as the transcript holds it.
const box = (text, labels, at = NOW) => ({ type: 'assistant', sessionId: SESSION, timestamp: iso(at), message: { role: 'assistant', content: [{ type: 'tool_use', id: 'w', name: 'mcp__ccd_turn__wrap_up', input: { recap: 'x', ask: text, actions: labels.map(label => (typeof label === 'string' ? { label } : label)) } }] } });

// A controller's chat the owner started, with nothing else owed. Rows are written in the app's order: the agent's
// before the turn-end check, the owner's message only after the prompt hook ran (toolkit-message-sender.cjs).
function controller(t) {
  const fx = fixture(t).controller().writeTranscript().desktop().net([]);
  const says = rows => { fx.rows.push(...rows); fx.writeTranscript(); };
  return Object.assign(fx, {
    folder: OwnerQuestions.of(fx.repository, fx.deps).folder,
    file: name => path.join(fx.folder, name),
    // The agent's text, with the app's box before it when the turn has one; `end` also runs the turn-end check.
    says(reply, asked = null) { says([...(asked ? [asked] : []), { type: 'assistant', sessionId: SESSION, timestamp: iso(fx.deps.nowMs ?? NOW), message: { role: 'assistant', content: [{ type: 'text', text: reply }] } }]); },
    end(reply = '.', input = {}, asked = null) { fx.says(reply, asked); return fx.run({ last_assistant_message: reply, ...input }); },
    question(args, cwd = fx.work) {
      const out = { code: 0, text: '' };
      const write = text => { out.text += text; };
      out.code = hook.questionMain(args, { ...fx.deps, cwd, stdout: { write }, stderr: { write } });
      return out;
    },
    list: () => fx.question(['list']).text,
    // A message to this chat. A `governance` ticket is what Toolkit's own question made of it first; `rowFirst` is
    // the rare order, the message's row written before the hook ran.
    prompt(text, { session = SESSION, governance = '', deadline, rowFirst = false } = {}) {
      const index = fx.rows.length;
      const id = `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
      const row = { type: 'user', sessionId: session, promptId: id, timestamp: iso(fx.deps.nowMs ?? NOW), turnPosition: { promptIndex: index, turnIndex: index }, origin: { kind: 'human' }, turnOrigin: 'human', message: { role: 'user', content: text } };
      if (rowFirst) says([row]);
      const stubGate = { ...gate, PromptHold: class { decide() { return { action: 'pass', ...(governance ? { context: governance } : {}) }; } }, sessionIdOf: () => session };
      const out = promptHook.respond('UserPromptSubmit', { cwd: fx.work, prompt: text, session_id: session, transcript_path: fx.transcript, hook_event_name: 'UserPromptSubmit', prompt_id: id },
        { gate: stubGate, mergeHold: { recordPromptNote: () => ({ count: 0, note: '' }) }, sessionRules: { given: () => null }, environment: {}, nowMs: NOW, deadline, home: fx.home, localAppData: fx.deps.localAppData, governanceState: fx.deps.governanceState });
      if (!rowFirst) says([row]);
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
  assert.match(fx.prompt('let us keep the old one for now'), /^Toolkit owner questions: still open: Q1 [^;]+; Q2 [^;]+\. If the owner sent this message and it answers one, record it/);
});

test('#1808: Toolkit\'s own questions keep their own record, in their exact words only, and make a letter unclear', t => {
  const fx = controller(t);
  const own = ['Merge example-owner/example-repo#12 at abc1234?', 'Fix the drifted GitHub settings?', 'Turn on GitHub governance for example-owner/example-repo?'];
  fx.end(own.map((text, index) => ask(text, ['Yes', 'No'], index + 1)).join('\n\n'));
  assert.equal(fx.list(), 'No open questions.\n');
  assert.equal(fx.prompt('A'), '', 'only Toolkit\'s own: each is read by its own card');
  assert.match(fx.question(['add', '--text', own[0], '--option', 'Yes', '--option', 'No']).text, /^Not saved: Toolkit keeps its own record/);
  // PR 2160 G2 L2: an ordinary question about a merge or governance was taken for one of them and never kept.
  fx.end([ask('Merge the docs of #12 into the playbook, or drop them?', ['Merge them', 'Drop them']), ask('Turn on GitHub governance for the new one too, or wait?', ['Turn it on', 'Wait'], 2)].join('\n\n'));
  assert.match(fx.list(), /^Open question Q1: Merge the docs [^\n]+\nOpen question Q2: Turn on GitHub governance for the new one/);

  const one = controller(t);
  one.end(STORE);
  one.end(ask(own[0], ['Merge', 'Not now']));
  assert.match(one.prompt('A'), /"A" names no question and 2 are open: Q1 \([^)]+\); one not found on the list \("Merge example-owner\/example-repo#12 at abc1234\?"\)\. Apply it to none/);
  assert.match(one.prompt('A', { governance: 'Governance ticket.' }), /^Governance ticket\.\nToolkit owner questions: "A" names no question and 3 are open: Q1 [^;]+; one not found on the list [^;]+; Toolkit's own governance question\. Apply it to none of them, the governance question included/);
  assert.match(one.prompt('the old one', { governance: 'Governance ticket.' }), /is a choice of Q1 [^,]+, and others may be open too\. Apply it to none/);
});

test('#1808: the prompt line reaches the controller\'s chat only, and another session\'s message gets none', t => {
  const fx = controller(t);
  assert.equal(fx.prompt('A'), '', 'nothing open');
  fx.end(STORE);
  assert.equal(fx.prompt('A', { session: OTHER }), '', 'a chat the check does not know as a controller\'s');
  for (const text of ['The build is green.', 'Q1 A']) assert.equal(fx.prompt(`Another Claude session sent a message:\n<cross-session-message from="x">\n${text}\n</cross-session-message>`), '');
  assert.match(fx.prompt('<system-reminder>\nLinked sessions now: none.\n</system-reminder>\nA'), /one question is open, so this letter answers it\. Q1 \([^)]+\): A, The old one\. If the owner sent this, record the answer/, 'the owner\'s words behind the app\'s reminder');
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

test('#1808: the app\'s end-of-turn box is a question too, once', t => {
  const labels = ['The old one', 'A new one'];
  assert.equal(boxQuestion([box('Which store do we use?', labels)]).question, 'Which store do we use?');
  for (const [why, rows] of [
    ['one button', [box('Go on?', ['Yes'])]],
    ['an app action and one reply', [box('Commit it?', [{ action: 'commit' }, 'Not now'])]],
    ['no question', [box(undefined, labels)]],
    ['an earlier turn\'s', [box('Which?', labels), { type: 'user', turnPosition: { promptIndex: 2, turnIndex: 2 }, origin: { kind: 'human' }, turnOrigin: 'human', message: { role: 'user', content: 'x' } }]],
  ]) assert.equal(boxQuestion(rows), null, why);
  const fx = controller(t);
  assert.deepEqual(shown(fx.end('It is built.', {}, box('Which store do we use?', labels))), [], 'the box shows it');
  fx.end('It is built.');
  assert.equal(fx.list(), `${STORE_LINE}\n`);
});

test('#1808: what counts as a question in a reply', () => {
  const read = text => questionsIn(text).filter(entry => entry.whole).map(entry => [entry.number, entry.question, entry.options.map(option => option.label).join('|')]);
  assert.deepEqual(read(STORE.replace(/\n/g, '\r\n')), [[null, 'Which store do we use?', 'The old one|A new one']]);
  assert.deepEqual(read('1. **Question Q12: Which?**\n   - **A.** One: cheap\n   - **B. Two (my pick):** fast'), [[12, 'Which?', 'One|Two']]);
  assert.deepEqual(read('1. **Which: this or that?**\n   - **A. This:** x\n   - **B. That:** y'), [[null, 'Which: this or that?', 'This|That']]);
  // Choices that would share a label keep what tells them apart.
  assert.deepEqual(read('1. **Which?**\n   - **A. Mode: fast:** x\n   - **B. Mode: slow:** y'), [[null, 'Which?', 'Mode: fast|Mode: slow']]);
  assert.deepEqual(read('1. **Which?**\n   - **A.** Mode: fast\n   - **B.** Mode: slow'), [[null, 'Which?', 'Mode: fast|Mode: slow']]);
  const near = ['1. **Question: Which?**', '1. **Question: Which?**\n   - **A. Only:** one', 'Which?\nA. x\nB. y', '1. **Question: Which?**\n\nText.\n   - **A. One:** x\n   - **B. Two:** y', '**Which?** A. One, B. Two',
    // One choice past H, or one letter out of order: never kept with that choice left out.
    `1. **Question: Which?**\n${[...'ABCDEFGHI'].map(letter => `   - **${letter}. Way ${letter}:** x`).join('\n')}`, '1. **Question: Which?**\n   - **A. One:** x\n   - **B. Two:** y\n   - **D. Four:** z'];
  for (const text of near) { assert.deepEqual(read(text), [], text); assert.ok(questionsIn(text).length, `still asked: ${text}`); }
  for (const text of ['```\n' + STORE + '\n```', 'Which?\n- A\n- B', 'Done.', '', null]) assert.deepEqual(questionsIn(text), [], String(text));
  assert.equal(replyContext('A', []), '');
});

test('#1808: the command refuses what it cannot keep, and a list that cannot be read is said, never silent', t => {
  const fx = controller(t);
  assert.deepEqual(fx.question(['add', '--text', 'Which store do we use?', '--option', 'The old one', '--option', 'A new one']), { code: 0, text: 'Saved as Q1. Ask it with that label: **Question Q1: Which store do we use?**\n' });
  assert.match(fx.question(['add', '--text', 'which store do we use?', '--option', 'the old one', '--option', 'a new one']).text, /^Saved as Q1\./, 'asked again');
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
  const { openSync, writeFileSync } = fs;
  t.mock.method(fs, 'openSync', (file, ...rest) => {
    if (String(file).endsWith('Q4.json') && !fs.existsSync(file)) writeFileSync(file, '{}');
    return openSync(file, ...rest);
  });
  assert.equal(at(NOW).add(entry('Four?')).number, 5);
});

// ---- PR 2160 G2 round 1: a second question did not reach the list, so a bare letter went to the first ----

const NONE = /names no question(?: and \d+ are open|, and these may be open): .*Apply it to none of them: ask the owner, in one line, which question it answers/;
const busy = code => Object.assign(new Error('busy'), { code });

test('red-first (PR 2160 G2 M1): the same words with other choices, or in another order, are another question', t => {
  for (const [why, first, second] of [
    ['other choices', ask('Which one first?', ['The parser', 'The docs']), ask('Which one first?', ['Deploy staging', 'Delete the old database'])],
    ['another order', STORE, ask('Which store do we use?', ['A new one', 'The old one'])],
    ['one mark apart', ask('Which language?', ['C', 'C++']), ask('Which language?', ['C++', 'C'])],
    ['alike for 400 characters', ask(`${'Long '.repeat(90)}one?`, ['Left', 'Right']), ask(`${'Long '.repeat(90)}two?`, ['Left', 'Right'])],
    ['choices alike for 120 characters', ask('Which?', [`${'long '.repeat(30)}one`, 'x']), ask('Which?', [`${'long '.repeat(30)}two`, 'x'])],
  ]) {
    const fx = controller(t);
    fx.end(first);
    const again = fx.end(second);
    assert.match(fx.list(), /^Open question Q1: .*\nOpen question Q2: .*\n$/, why);
    if (why !== 'alike for 400 characters') assert.match(again.output.reason, /Q1 and Q2 ask the same words with other choices, or in another order, and both are open: close the one no longer needed\./, why);
    assert.match(fx.prompt('A'), NONE, why);
  }
  const fx = controller(t);
  fx.end(STORE);
  fx.end(STORE.replace('it is simpler', 'another reason').replace('Which store', 'which  store'));
  assert.equal(fx.list(), `${STORE_LINE}\n`, 'control: the same words, choices and order');
  assert.match(fx.question(['add', '--text', 'Which store do we use?', '--option', 'A new one', '--option', 'The old one']).text, /^Saved as Q2\. .*\nQ1 asks the same words with other choices, or in another order, and is still open/);
});

test('red-first (PR 2160 G2 M2): a question or a list that cannot be read counts as open, and is said', t => {
  const two = () => { const fx = controller(t); fx.end(STORE); fx.end(NAME); return fx; };
  const damaged = two();
  fs.writeFileSync(damaged.file('Q1.json'), '');
  assert.match(damaged.prompt('A'), /names no question, and these may be open: Q2 \([^)]+\); .*Q1 \(not read\)\. Apply it to none .* Q1 could not be read and may be open too\.$/);
  assert.match(damaged.prompt('Alpha'), /is a choice of Q2 [^,]+, and others may be open too\. Apply it to none/);
  assert.match(damaged.prompt('Q1 A'), /Q1 could not be read: ask in one line what they mean\./);
  assert.match(damaged.prompt('Q2 A'), /Q2 \([^)]+\): A, Alpha\./, 'a label still names its question');
  assert.match(damaged.prompt('keep the old one'), /Q1 could not be read and may be open too/);
  // It leaves the list by the command, never by hand.
  assert.equal(damaged.question(['close', 'Q1', '--because', 'damaged']).text, 'Closed Q1.\n');
  damaged.end('Working on it.');
  assert.match(damaged.prompt('A'), /one question is open/);

  const folder = two();
  fs.rmSync(folder.folder, { recursive: true });
  fs.writeFileSync(folder.folder, 'x');
  for (const text of ['A', 'keep the old one']) assert.match(folder.prompt(text), /^Toolkit owner questions: the list could not be read \(\w+\), so which questions to the owner are open is not known\. Apply a letter to none of them/, text);

  const late = two();
  const deadline = performance.now() + 1000;
  for (const text of ['A', 'Q1 A, Q2 B']) assert.match(late.prompt(text, { deadline }), /^Toolkit owner questions: this computer ran out of time before the list could be read, so which questions/, text);
  assert.equal(late.prompt('thanks', { deadline }), '');
  assert.match(late.prompt('A', { deadline: performance.now() + 60000 }), /2 are open/, 'control');

  // The chat's own memory being damaged does not make it another chat.
  const memory = two();
  for (const name of fs.readdirSync(path.dirname(memory.folder), { recursive: true }).filter(entry => entry.includes(SESSION))) fs.writeFileSync(path.join(path.dirname(memory.folder), name), '{');
  assert.match(memory.prompt('A'), /2 are open/);
});

test('red-first (PR 2160 G2 M2): a busy file is tried again, for about a second in all, and a failed save leaves nothing behind', t => {
  const fx = controller(t);
  fx.end(STORE);
  fx.end(NAME);
  const { readFileSync, renameSync, writeFileSync } = fs;
  let left = 3;
  const read = t.mock.method(fs, 'readFileSync', (file, ...rest) => { if (String(file).endsWith('Q1.json') && left-- > 0) throw busy('EBUSY'); return readFileSync(file, ...rest); });
  assert.match(fx.prompt('A'), /2 are open: Q1 \("Which store do we use\?"\); Q2/);
  let tries = 0;
  read.mock.mockImplementation((file, ...rest) => { if (/Q\d\.json$/.test(String(file))) { tries += 1; throw busy('EBUSY'); } return readFileSync(file, ...rest); });
  assert.match(fx.prompt('A'), /these may be open: .*Q1 \(not read\); Q2 \(not read\)\. Apply it to none/);
  assert.ok(tries <= 26, `${tries} tries for two files`);
  read.mock.restore();

  left = 2;
  const rename = t.mock.method(fs, 'renameSync', (from, to) => { if (String(to).endsWith('Q1.json') && left-- > 0) throw busy('EPERM'); return renameSync(from, to); });
  assert.equal(fx.question(['close', 'Q1', '--answer', 'the old one']).text, 'Closed Q1.\n');
  rename.mock.mockImplementation((from, to) => { if (String(to).endsWith('Q2.json')) throw busy('ENOSPC'); return renameSync(from, to); });
  assert.match(fx.question(['close', 'Q2', '--answer', 'Alpha']).text, /^Not saved: .*\(ENOSPC\)/);
  rename.mock.restore();
  assert.deepEqual(fs.readdirSync(fx.folder).sort(), ['Q1.json', 'Q2.json']);

  // A question whose file could not be written whole is said, gives its number back, and still counts as open.
  const write = t.mock.method(fs, 'writeFileSync', (file, ...rest) => { if (typeof file === 'number' && /Which region/.test(String(rest[0]))) throw busy('ENOSPC'); return writeFileSync(file, ...rest); });
  const result = fx.end(ask('Which region?', ['Near', 'Far']));
  write.mock.restore();
  assert.match(result.output.reason, /this question to the owner could not be kept in [^\n]+ \(ENOSPC\): "Which region\?"/);
  assert.deepEqual(fs.readdirSync(fx.folder).sort(), ['Q1.json', 'Q2.json']);
  assert.match(fx.prompt('A'), /2 are open: Q2 \([^)]+\); one not found on the list \("Which region\?"\)\. Apply it to none/);
});

// 31 of the 62 bare letters the owner sent in 30 days followed a question in a shape the list does not read.
test('red-first (PR 2160 G2 M5, probe N10): a question with choices in another shape is said once, with how to keep it, and its letter never goes to another', t => {
  const fx = controller(t);
  fx.end(STORE);
  const near = '**Which region?**\n\n- **A.** Near\n- **B.** Far';
  const first = fx.end(near);
  assert.equal(first.outcome, 'QUESTION_NOT_KEPT');
  assert.match(first.output.reason, /^Toolkit owed check: your question "Which region\?" was not kept on the list of open questions: .*numbered, fully bold.* question add --text/);
  assert.equal(first.output.reason.split('was not kept').length, 2);
  // The stop's own row, then the same words again in that turn: told once.
  const stopped = () => fx.rows.push({ type: 'attachment', sessionId: SESSION, timestamp: iso(NOW), attachment: { type: 'hook_blocking_error', hookEvent: 'Stop', toolUseID: `stop-${fx.rows.length}` } });
  stopped();
  assert.notEqual(fx.end(near, { stop_hook_active: true }).outcome, 'QUESTION_NOT_KEPT');
  assert.equal(fx.question(['add', '--text', 'Which region?', '--option', 'Near', '--option', 'Far']).code, 0);
  // One automated turn later both are open, so a letter names neither.
  fx.rows.push({ type: 'user', sessionId: SESSION, promptId: 'auto', timestamp: iso(NOW), turnPosition: { promptIndex: 90, turnIndex: 90 }, origin: { kind: 'task-notification' }, message: { role: 'user', content: 'A side session ended.' } });
  assert.equal(shown(fx.end('.')).length, 2);
  assert.match(fx.prompt('A'), /"A" names no question and 2 are open/);
});

test('red-first (PR 2160 G2 L7): every shape that asks with choices and is not kept is said, and nothing else is', t => {
  for (const [why, reply, asked] of [
    ['no number', '**Which?**\n- **A. One:** x\n- **B. Two:** y'],
    ['choices not nested', '1. **Question: Which?**\n- **A. One:** x\n- **B. Two:** y'],
    ['text between', '1. **Question: Which?**\n\nText.\n   - **A. One:** x\n   - **B. Two:** y'],
    ['on one line', '**Which?** A. One, B. Two'],
    ['not bold', 'Which?\nA. x\nB. y'],
    ['one choice', '1. **Question: Which?**\n   - **A. Only:** one'],
    ['a letter out of order', '1. **Question: Which?**\n   - **A. One:** x\n   - **B. Two:** y\n   - **D. Four:** z'],
    ['a box with one button', 'Built.', box('Which?', ['One'])],
    ['a box with none', 'Built.', box('Which?', [])],
  ]) {
    const said = controller(t).end(reply, {}, asked || null);
    assert.equal(said.outcome, 'QUESTION_NOT_KEPT', why);
    assert.match(said.output.reason, /question "[^"]*Which\?[^"]*" was not kept/, why);
  }
  for (const [why, reply, asked] of [
    ['the house format', STORE],
    ['a box with two buttons', 'Built.', box('Which?', ['One', 'Two'])],
    ['a box that runs an app action', 'Built.', box('Commit it?', [{ action: 'commit' }, 'Not now'])],
    ['a question with no choices', '**Why now?** Because it is due.'],
    ['choices that ask nothing', 'Two ways:\nA. x\nB. y'],
    ['Toolkit\'s own card', '1. **Question: Merge o/r#5 at abcdef1?** A. Merge, B. Not now'],
    ['fenced code', '```\n**Which?** A. One, B. Two\n```'],
  ]) assert.notEqual(controller(t).end(reply, {}, asked || null).outcome, 'QUESTION_NOT_KEPT', why);
  // One on the list already, shown in a Needs you list with its choices shortened, is kept.
  const fx = controller(t);
  fx.end(STORE);
  assert.doesNotMatch(fx.end('**Needs you:**\n1. **Q1: Which store do we use?** A. Old; B. New').output?.reason || '', /was not kept/);
});

// The shapes controllers really used, the first four from replies the owner answered with a bare letter or was asked to.
const UNMARKED = Object.freeze([
  ['a title and "Reply A or B"', '**Needs you:**\n1. **The owner line:** it can show in one of two ways. Reply A or B.\n   - **A.** Show it at every turn end (my pick).\n   - **B.** Show it only after your own turns.', 'The owner line: it can show in one of two ways. Reply A or B.'],
  ['choices inside a line', '1. **Row home:** Reply with which task should hold the row: **A.** #1807 (my pick), or **B.** #1005.', 'Row home: Reply with which task should hold the row:'],
  ['small letters', '**Question: Add that line to the fix?**\n- **a. Yes (my pick).** x\n- **b. No.** y', 'Add that line to the fix?'],
  ['letters in brackets', '**Waiting on you:**\n- Whether the removal lands before the sync run (A, my pick) or after it (B).', 'Whether the removal lands before the sync run (A, my pick) or after it (B).'],
  ['one plain line', '1. Which region? A. Near; B. Far', 'Which region?'],
  ['a Needs you list alone', '**Needs you:**\n1. **Choice of cards:**\n   - **A. Narrow the list:** x\n   - **B. Keep it:** y', 'Choice of cards:'],
  ['only "Reply A"', 'Two ways to show it. Reply A or B.\n\nA. Every turn\nB. Your turns', 'Two ways to show it. Reply A or B.'],
  ['only a pick mark', 'Two ways to show it:\n- A. Every turn (recommended)\n- B. Your turns', 'Two ways to show it:'],
  ['letters that start at B', '1. **Question: Which region?**\n   - **B. Near:** x\n   - **C. Far:** y', 'Which region?'],
  ['after another question', '**Why now?** It is due.\n\n1. **Region:** reply A or B.\n   - **A.** Near\n   - **B.** Far', 'Region: reply A or B.'],
]);
test('red-first (PR 2172 G2 M1): lettered choices ask with or without a question mark, in either case, and their letter never goes to another question', t => {
  for (const [why, reply, question] of UNMARKED) {
    const fx = controller(t);
    fx.end(STORE);
    const said = fx.end(reply);
    assert.ok(said.output.reason.includes(`your question "${question}" was not kept`), `${why}: ${said.output.reason.slice(0, 400)}`);
    assert.equal(said.output.reason.split('was not kept').length, 2, why);
    assert.match(fx.prompt('A'), /"A" names no question and [23] are open/, why);
  }
  const asked = controller(t).end('Built.', {}, box('Reply A or B: A. Near, B. Far', ['Other']));
  assert.equal(asked.outcome, 'QUESTION_NOT_KEPT', 'the box');
  for (const [why, reply] of [
    ['a list that asks nothing', 'Two ways:\n- **a.** x\n- **b.** y\n\nThe port is fixed (recommended).'],
    ['letters in passing', '**Why now?** See appendix a. It is due.'],
    ['choices named after a whole question', `${STORE}\n\nReply A. or B. here.`],
    ['a Needs you list with no choices', '**Needs you:**\n1. **Restart the app:** it runs the new version then.'],
    ['past a Needs you list', '**Needs you:**\n1. **Restart the app:** now.\n\n## Notes\nA. x\nB. y'],
    ['fenced code', '```\nReply A or B.\nA. x (my pick)\nB. y\n```'],
  ]) assert.notEqual(controller(t).end(reply).outcome, 'QUESTION_NOT_KEPT', why);
  // The line the stop itself asks for shows one that is on the list.
  const fx = controller(t);
  fx.end(STORE);
  assert.doesNotMatch(fx.end('**Needs you:**\n1. Q1: Which store do we use? A. The old one; B. A new one.').output?.reason || '', /was not kept/);
  assert.match(fx.prompt('A'), /one question is open, so this letter answers it/);
});

test('red-first (PR 2160 G2 M3): a question in the box beside one in the reply is kept too', t => {
  const fx = controller(t);
  const both = fx.end(`Two things are open.\n\n${STORE}`, {}, box('Which fix first?', ['Parser', 'Docs']));
  assert.match(fx.list(), /Which store do we use\?[^\n]*\nOpen question Q2: Which fix first\?/);
  assert.equal(shown(both).length, 2, 'each with its label, since a letter needs one now');
  assert.match(fx.prompt('A'), NONE);
  assert.match(fx.prompt('Q2 A'), /Q2 \("Which fix first\?"\): A, Parser\./);
  const same = controller(t);
  same.end(STORE, {}, box('Which store do we use?', ['The old one', 'A new one']));
  assert.equal(same.list(), `${STORE_LINE}\n`, 'control: the same question in both is one');
});

test('red-first (PR 2160 G2 M4): a question under a label that is not its own is kept, told, and never read as the other', t => {
  const fx = controller(t);
  fx.end(STORE);
  const region = '1. **Question Q1: Which region?**\n   - **A. Singapore:** near.\n   - **B. Tokyo:** far.';
  const result = fx.end(region);
  assert.match(result.output.reason, /your question "Which region\?" carries the label Q1, which is not its own\. It is kept as Q2: ask it under that label/);
  assert.match(fx.list(), /Open question Q2: Which region\? A\. Singapore; B\. Tokyo\./);
  assert.match(fx.prompt('Q1 A'), /Q1 was shown for 2 open questions: Q1 \("Which store do we use\?"\); Q2 \("Which region\?"\)\. Apply it to none of them/);
  assert.equal(fx.end(region, { stop_hook_active: true }).output?.reason?.includes('which is not its own') ?? false, false, 'told once');
  fx.question(['close', 'Q1', '--answer', 'the old one']);
  assert.match(fx.prompt('Q1 A'), /Q2 \("Which region\?"\): A, Singapore\./, 'the label it was shown under');

  // An open question listed later under another one's label.
  const swapped = controller(t);
  swapped.end(STORE);
  swapped.end(NAME);
  swapped.end(NAME.replace('Question:', 'Question Q1:'));
  assert.match(swapped.prompt('Q1 A'), /Q1 was shown for 2 open questions/);
});

test('red-first (PR 2160 G2): a question the list never got still counts as open', t => {
  const fx = controller(t);
  fx.end(STORE);
  // The turn-end check did not run: the owner stopped the turn, or the host stopped the check.
  fx.says(NAME);
  assert.match(fx.prompt('A'), /2 are open: Q1 \([^)]+\); one not found on the list \("What is it called\?"\)\. Apply it to none/);
  fx.says(NAME);
  assert.match(fx.prompt('A', { rowFirst: true }), NONE, 'with the message\'s row written first');
  fx.says(NAME.replace('Question:', 'Question Q1:'));
  assert.match(fx.prompt('Q1 A'), /Q1 was shown for 2 open questions/);
  fx.says(NAME);
  assert.match(fx.prompt('call it what you like'), /still open: Q1 \([^)]+\); one not found on the list \("What is it called\?"\)\. If the owner sent this message/);
  // Shapes the list cannot keep.
  for (const [why, reply, asked] of [
    ['one button', 'It is checked.', box('Delete the old store now?', ['Delete it'])],
    ['no nested choices', '**Which region?** A. Near, or B. Far.'],
    ['plain letters', 'Which region?\n\nA. Near\nB. Far'],
    ['the listed words, other choices', '**Which store do we use?** A. A new one, or B. The old one.'],
  ]) {
    fx.end(reply, {}, asked);
    assert.match(fx.prompt('A'), NONE, why);
  }
  // Asked in the middle of a turn that ended with something else.
  fx.says(NAME);
  fx.end('Working on it.');
  assert.match(fx.prompt('A'), NONE);
  // Controls: nothing else was asked, or the listed question was only shown again.
  for (const reply of ['Working on it.', '**Which store do we use?** is still open.', '**Q1: Which store do we use?** A. The old one, or B. A new one.']) {
    fx.end(reply);
    assert.match(fx.prompt('A'), /one question is open, so this letter answers it\. Q1/, reply);
  }
  fs.rmSync(fx.transcript);
  fx.writeTranscript = () => fx;
  assert.match(fx.prompt('A'), /these may be open: Q1 .*The end of this chat could not be read, so it may have asked another\.$/);
});

test('red-first (PR 2160 G2 L1): a box question closed in its own turn stays closed', t => {
  const fx = controller(t);
  const asked = box('Which store do we use?', ['The old one', 'A new one']);
  fx.end('It is built.', {}, asked);
  fx.question(['close', 'Q1', '--answer', 'the old one']);
  assert.equal(fx.end('.', { stop_hook_active: true }).output, null);
  assert.equal(fx.list(), 'No open questions.\n');
  assert.equal(fx.prompt('A'), '', 'nor does the last turn count it as asked');
  fx.deps.nowMs = NOW + HOUR;
  fx.end('Asking again.', {}, box('Which store do we use?', ['The old one', 'A new one'], NOW + HOUR));
  assert.match(fx.list(), /^Open question Q2: Which store/, 'control: asked again after it was closed');
});

test('red-first (PR 2160 G2 L3): a question is shown whole only with its label, its words and each choice\'s letter', t => {
  const fx = controller(t);
  fx.end(ask('Delete the old store?', ['Yes', 'No']));
  fx.end(NAME);
  const line = /^Open question Q1: Delete the old store\?/;
  const about = 'Q1: Delete the old store? A. Yes, B. No. Q2: What is it called? A. Alpha, B. Beta.';
  assert.deepEqual(shown(fx.end(about)), [], 'control');
  for (const reply of ['Q1 waits on you. Yes, the tests pass, and no job failed.', 'Q1: Delete the old store? Yes or no.', about.replace('Q1', 'Q3'), 'Q1: Delete the old store? Q2: What is it called? A. Yes, B. No.', about.replace('A. Yes, B. No', 'A. No, B. Yes')]) {
    assert.match(shown(fx.end(reply))[0] || '', line, reply);
  }
  assert.equal(fx.end('**Needs you:**\n1. **Q1:** still open, no rush.\n2. **Test:** open the page, yes the new one.').outcome, 'QUESTION_DROPPED');
});

// ---- #1808 rows 105 to 133: how the list reads, keeps and asks again (PR 2160 and PR 2172 G2 rows) ----

test('red-first (#1808 row 105): with many open, the newest are the ones shown, the rest are counted, and the lines stay under the host limit', () => {
  const { ownerLines } = require('../scripts/toolkit-claude-owner-questions.cjs');
  const { OWNER_STEPS } = require('../scripts/toolkit-claude-hook-route.cjs');
  const entry = (number, long = false) => ({ number, question: long ? `${'Which of the long ways '.repeat(42)}${number}?` : `Which way ${number}?`,
    options: [...'ABCDEFGH'].slice(0, long ? 8 : 2).map(letter => ({ letter, label: long ? `${'a long choice '.repeat(21)}${letter}` : `Way ${letter}` })) });
  const text = lines => lines.map(line => line.text);
  const thirteen = text(ownerLines(Array.from({ length: 13 }, (_, index) => entry(index + 1))));
  assert.ok(thirteen.some(line => line.startsWith('Open question Q13: ')), 'the newest is shown');
  assert.ok(!thirteen.some(line => line.startsWith('Open question Q1: ')), 'the oldest is counted');
  assert.equal(thirteen.at(-1), '1 more open questions; the controller lists them.');
  const thirty = text(ownerLines(Array.from({ length: 30 }, (_, index) => entry(index + 1, true))));
  assert.ok(thirty.some(line => line.startsWith('Open question Q30: ')), 'the newest long one is shown');
  assert.ok(Buffer.byteLength(thirty.join('\n')) < 10000, `${Buffer.byteLength(thirty.join('\n'))} bytes`);
  assert.match(thirty.at(-1), /^\d+ more open questions; the controller lists them\.$/);
  assert.equal(Number(thirty.at(-1).split(' ')[0]) + thirty.length - 1, 30, 'every one is shown or counted');
  for (const line of [...thirteen, ...thirty]) assert.match(line, OWNER_STEPS.answer);
  assert.deepEqual(text(ownerLines([entry(1), entry(2)])), ['Open question Q1: Which way 1? A. Way A; B. Way B. Reply "Q1 A" or in your own words.', 'Open question Q2: Which way 2? A. Way A; B. Way B. Reply "Q2 A" or in your own words.'], 'control: oldest first');
});

test('red-first (#1808 row 107): a closed question keeps no answer words, only what the list reads back', t => {
  const folder = path.join(fixture(t).dir, 'q');
  const list = new OwnerQuestions({ folder, nowMs: NOW });
  const entry = question => ({ question, options: [{ letter: 'A', label: 'x' }, { letter: 'B', label: 'y' }] });
  list.add(entry('One?'));
  list.add(entry('Two?'));
  assert.equal(list.close(1, { answer: 'the owner said keep the old store, private words' }), true);
  assert.equal(list.close(2, { because: 'asked in another chat already' }), true);
  for (const name of ['Q1.json', 'Q2.json']) {
    const kept = JSON.parse(fs.readFileSync(path.join(folder, name), 'utf8'));
    assert.deepEqual(Object.keys(kept).sort(), ['asked_at', 'closed_at', 'options', 'question', 'schema'], name);
  }
  assert.equal(list.close(1, { answer: 'again' }), false, 'closed once');
  assert.deepEqual(list.read().closed.map(({ number }) => number), [1, 2], 'what a reader uses is still there');
});

test('red-first (#1808 row 110, PR 2160 G2 L10): a label inside a choice or its reason does not count as another question', t => {
  const inChoice = controller(t);
  inChoice.end(ask('When do we ship it?', ['In Q4', 'Next year']));
  inChoice.end(NAME.replace('Question:', 'Question Q2:'));
  const whole = inChoice.end('**Needs you:**\n1. **Q1: When do we ship it?** A. In Q4; B. Next year.\n2. **Q2: What is it called?** A. Alpha; B. Beta.');
  assert.equal(whole.output, null, whole.output?.reason);
  const inReason = controller(t);
  inReason.end(STORE);
  inReason.end(NAME.replace('Question:', 'Question Q2:'));
  const listed = inReason.end(['**Needs you:**', '1. **Question Q1: Which store do we use?**', '   - **A. The old one:** it goes with Q2 as Alpha.', '   - **B. A new one:** more work.', '2. **Question Q2: What is it called?**', '   - **A. Alpha:** short.', '   - **B. Beta:** plain.'].join('\n'));
  assert.equal(listed.output, null, listed.output?.reason);
  // Control: a label that starts another question still ends the first one's choices.
  assert.match(shown(inReason.end('Q1: Which store do we use? Q2: What is it called? A. The old one, B. A new one. A. Alpha, B. Beta.'))[0] || '', /^Open question Q1: /);
});

test('red-first (#1808 row 111, PR 2160 G2 L11): Toolkit\'s turn-off and setup cards keep their own record, and the owner\'s letter to one is not said to count for none', t => {
  const turnoff = require('../scripts/toolkit-governance-turnoff.cjs');
  const journey = require('../scripts/toolkit-governance-journey.cjs');
  const slug = 'example-owner/example-repo';
  const cards = [
    ...['off-pr', 'off-closed', 'off-app'].map(key => turnoff.cardLines({ key, number: 1, total: 2, title: 'Turn off' }, { slug })),
    ...journey.STEPS.slice(0, 4).map(step => journey.cardLines(step, { slug, store: { repository: 'example-owner/example-store', folder: 'evidence/example-repo', exists: false } })),
    journey.cardLines(journey.STEPS[0], { slug, disabled: true }),
  ].map(lines => lines.join('\n'));
  for (const card of cards) {
    const fx = controller(t);
    fx.end(card);
    assert.equal(fx.list(), 'No open questions.\n', card);
    const said = fx.prompt('A', { governance: 'Governance ticket.' });
    assert.doesNotMatch(said, /Apply it to none/, card);
  }
  // Control: an ordinary question about turning something off is kept.
  const fx = controller(t);
  fx.end(ask('Turn off governance for the old repository too, or wait?', ['Turn it off', 'Wait']));
  assert.match(fx.list(), /^Open question Q1: Turn off governance for the old repository too/);
});

test('red-first (#1808 row 112, PR 2160 G2 L12): with too little time left, only the controller\'s chat is told a letter counts for none', t => {
  const fx = controller(t);
  fx.end(STORE);
  assert.equal(fx.prompt('A', { session: OTHER, deadline: performance.now() + 1000 }), '');
  assert.match(fx.prompt('A', { deadline: performance.now() + 1000 }), /ran out of time before the list could be read/, 'control: the controller\'s chat');
});

test('red-first (#1808 row 113, PR 2160 G2 L13): a listed question under its own label stays one question, and bold text with no choices asks nothing', t => {
  const fx = controller(t);
  fx.end(STORE);
  fx.end('**Needs you:**\n1. **Q1: Which store do we use?** A. Old, or B. New.', { stop_hook_active: true });
  assert.match(fx.prompt('Q1 A'), /Q1 \("Which store do we use\?"\): A, The old one\./);
  const bold = controller(t);
  bold.end(STORE);
  bold.end('**Why did it fail?** The disk was full.');
  assert.match(bold.prompt('A'), /one question is open, so this letter answers it\. Q1/);
  // Control: bold text with lettered choices after it still makes a letter unclear.
  bold.end('**Which region?** A. Near, or B. Far.');
  assert.match(bold.prompt('A'), NONE);
});

test('red-first (#1808 live case, 22 Dec 2026): a saved question asked under its own label with reworded choices is kept once', t => {
  const fx = controller(t);
  const words = 'Should any reply from you also restart a gate the app\'s safety check refused, on a new #1808 row?';
  assert.match(fx.question(['add', '--text', words, '--option', 'Yes, any reply you type counts; the safety check still re-runs each try (my pick)', '--option', 'Any reply, but only for timing refusals; real safety-check refusals still need your yes', '--option', 'Leave it as is']).text, /^Saved as Q1\./);
  const reply = ['**Needs you:**', `1. **Question Q1: ${words}**`, '   - **A.** Yes, any reply you type counts. The safety check still runs again on each try. **(my pick)**', '   - **B.** Any reply, but only for timing refusals. Real safety-check refusals still need your yes.', '   - **C.** Leave it as is.'].join('\n');
  const result = fx.end(reply);
  assert.doesNotMatch(result.output?.reason || '', /not its own|same words|left out|not kept/, result.output?.reason);
  assert.match(fx.list(), /^Open question Q1: [^\n]+\n$/, 'one question, under its own label');
  assert.match(fx.prompt('Q1 A'), /Q1 \("Should any reply[^"]+"\): A, Yes, any reply/);
  // Control: other words under an open question's label are still another question (PR 2160 G2 M4).
  assert.match(fx.end('1. **Question Q1: Which region?**\n   - **A. Near:** x.\n   - **B. Far:** y.').output.reason, /carries the label Q1, which is not its own\. It is kept as Q2/);
});

test('red-first (#1808 row 127): choices written "A, ..." and "B, ..." are told when the question is not kept', t => {
  for (const [why, reply] of [
    ['one per line', '**Needs you:**\n1. **Store:** which one do we keep?\n   - A, the old one (my pick)\n   - B, a new one'],
    ['in one line', '1. **Store:** which one do we keep? A, the old one (my pick); B, a new one.'],
  ]) {
    const fx = controller(t);
    fx.end(STORE.replace('Which store', 'Which port'));
    const said = fx.end(reply);
    assert.match(said.output.reason, /your question "Store: which one do we keep\?" was not kept/, why);
    assert.equal(said.output.reason.split('was not kept').length, 2, why);
    assert.match(fx.prompt('A'), NONE, why);
  }
  for (const reply of ['Plan A, B and C all pass. Which one ships first is yours?', 'Is it A, B or C?']) assert.notEqual(controller(t).end(reply).outcome, 'QUESTION_NOT_KEPT', reply);
});

test('red-first (#1808 row 128, PR 2172 G2 L4): ordinary text with (a, b), steps or an answer already given is not a question', t => {
  for (const reply of [
    'Does `cmp(a, b)` still hold? Yes: the tests pass.',
    '**Needs you:**\n1. **Restart the app:** it loads `merge(a, b)` then.',
    '**Needs you:**\n1. **Restart the app:**\n   a. Close it.\n   b. Open it.',
    'Recorded: you picked A. Near (recommended), not B. Far.',
  ]) {
    const fx = controller(t);
    fx.end(STORE);
    const said = fx.end(reply);
    assert.doesNotMatch(said.output?.reason || '', /was not kept/, reply);
    if (!/Needs you/.test(reply)) assert.match(fx.prompt('A'), /one question is open, so this letter answers it/, reply);
  }
});

test('red-first (#1808 row 129, PR 2172 G2 L5): choices in other letter styles are told once when the question is not kept', t => {
  for (const [why, reply, question] of [
    ['"Reply A to ... Reply B to ..."', '**Needs you:**\n1. **Pick A or B:** Reply A to nudge the builder (my pick). Reply B to take control back.', 'Pick A or B: Reply A to nudge the builder (my pick). Reply B to take control back.'],
    ['"Option A:"', '**Which region?**\n- Option A: Near\n- Option B: Far', 'Which region?'],
    ['"A:"', '**Which region?**\n- A: Near\n- B: Far', 'Which region?'],
    ['"**A** - Near"', '**Which region?**\n- **A** - Near\n- **B** - Far', 'Which region?'],
    ['a table', '**Which region?**\n\n| | |\n|---|---|\n| A | Near |\n| B | Far |', 'Which region?'],
    ['a pick mark that goes on', 'Two ways to show it:\n- A. Every turn (my pick: cheaper)\n- B. Your turns', 'Two ways to show it:'],
  ]) {
    const fx = controller(t);
    fx.end(STORE);
    const said = fx.end(reply);
    assert.ok(said.output?.reason?.includes(`your question "${question}" was not kept`), `${why}: ${said.output?.reason?.slice(0, 300)}`);
    assert.equal(said.output.reason.split('was not kept').length, 2, why);
    assert.match(fx.prompt('A'), NONE, why);
  }
});

test('red-first (#1808 row 130, PR 2172 G2 L6): a listed question asked again in other words names the listed one and never says to add it', t => {
  const fx = controller(t);
  fx.end(STORE);
  const said = fx.end('**Needs you:**\n1. Q1: Which store should we use now? A. The old one; B. A new one.');
  assert.match(said.output.reason, /your question "Which store should we use now\?" is shown under Q1, which the list holds as "Which store do we use\?"/);
  assert.doesNotMatch(said.output.reason, /question add|was not kept/);
  assert.equal(fx.question(['list']).text, `${STORE_LINE}\n`);
});

test('red-first (#1808 row 133): the global rules\' question shape is kept as asked', t => {
  for (const [why, reply] of [
    ['choices not bold, no bullet', '1. **Which store do we use?**\n   A. The old one (my pick): it is simpler.\n   B. A new one: more work.'],
    ['bold letters, no bullet', '1. **Question: Which store do we use?**\n   **A.** The old one (my pick): it is simpler.\n   **B.** A new one: more work.'],
    ['a bullet, not bold', '1. **Which store do we use?**\n   - A. The old one - it is simpler.\n   - B. A new one - more work.'],
  ]) {
    const fx = controller(t);
    const said = fx.end(reply);
    assert.equal(said.output, null, `${why}: ${said.output?.reason?.slice(0, 300)}`);
    assert.equal(fx.list(), `${STORE_LINE}\n`, why);
  }
});

// ---- PR 2275 G2 round 1 ----

test('red-first (PR 2275 G2 M1): a line that recaps a choice and asks a new one is still told, and its letter goes to no other question', t => {
  for (const reply of [
    'Should we keep it? You picked A. Near last time, so A. Near or B. Far?',
    '**Needs you:**\n1. **Region:** you chose A. Near for staging; for prod, A. Near or B. Far?',
  ]) {
    const fx = controller(t);
    fx.end(STORE);
    const said = fx.end(reply);
    assert.equal(said.output?.reason?.split('was not kept').length, 2, `${reply}: ${said.output?.reason?.slice(0, 300)}`);
    assert.match(fx.prompt('A'), NONE, reply);
  }
  // Control (row 128): a recap that asks nothing stays silent.
  const fx = controller(t);
  fx.end(STORE);
  assert.equal(fx.end('Recorded: you picked A. Near (recommended), not B. Far.').outcome, 'REMINDED');
  assert.match(fx.prompt('A'), /one question is open, so this letter answers it/);
});

test('red-first (PR 2275 G2 L1): plain steps under Needs you that name A and B in passing ask nothing', t => {
  for (const step of ['tap A, then tap B.', 'run check A, then check B, then report back.', 'open the page at Section A: the top, then Section B: the bottom.']) {
    const said = controller(t).end(`**Needs you:**\n1. **Test:** ${step}`);
    assert.deepEqual(said, { outcome: 'NOTHING_OWED', output: null }, step);
  }
  // Controls: the same letter styles with a question mark, or one per line, are still choices.
  assert.equal(controller(t).end('**Needs you:**\n1. **Store:** which one do we keep? A, the old one; B, a new one.').outcome, 'QUESTION_NOT_KEPT');
  assert.equal(controller(t).end('**Needs you:**\n1. **Store:** pick one.\n   - A, the old one\n   - B, a new one').outcome, 'QUESTION_NOT_KEPT');
});

test('red-first (PR 2275 G2 M3): a question whose "?" comes after its lettered choices holds a bare letter', t => {
  for (const reply of [
    'Which store, A. the old one or B. a new one?',
    'Which one: A. Near or B. Far?',
    'Do we ship now (A. yes, today) or wait (B. next week)?',
    'Which region do we use: A) Near, B) Far?',
  ]) {
    const fx = controller(t);
    fx.end(STORE);
    fx.end(reply);
    assert.match(fx.prompt('A'), NONE, reply);
  }
});

test('a letter never goes to another question, wherever the "?" sits around the choices', t => {
  for (const reply of [
    'Which store? A. the old one or B. a new one.',
    'Which store, A. the old one or B. a new one?',
    'Which store, A. the old one? Or B. a new one?',
    '- Which store? A. the old one or B. a new one.',
    '- Which store, A. the old one or B. a new one?',
    '**Needs you:**\n1. **Store:** which one? A. the old one or B. a new one.',
    '**Needs you:**\n1. **Store:** A. the old one or B. a new one?',
    '**Needs you:**\n1. **Store:** keep A. the old one, or take B. a new one?',
  ]) {
    const fx = controller(t);
    fx.end(STORE);
    fx.end(reply);
    assert.match(fx.prompt('A'), NONE, reply);
  }
  // Control: bold words with no choices ask nothing, so the letter still answers the one open question.
  const fx = controller(t);
  fx.end(STORE);
  fx.end('**Which store is faster?** The old one, by far.');
  assert.match(fx.prompt('A'), /one question is open, so this letter answers it/);
});
