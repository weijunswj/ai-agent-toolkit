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
  for (const text of ['A', 'Q1 A, Q2 B']) assert.match(late.prompt(text, { deadline }), /(?:^|\n)Toolkit owner questions: this computer ran out of time before the list could be read, so which questions/, text);
  assert.doesNotMatch(late.prompt('thanks', { deadline }), /Toolkit owner questions/);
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

test('red-first (#1808 row 130, PR 2172 G2 L6): a listed question asked again in other words names the listed one and never says to add it', t => {
  const fx = controller(t);
  fx.end(STORE);
  const said = fx.end('**Needs you:**\n1. Q1: Which store should we use now? A. The old one; B. A new one.');
  assert.match(said.output.reason, /your question "Which store should we use now\?" is shown under Q1, which the list holds as "Which store do we use\?"/);
  assert.doesNotMatch(said.output.reason, /question add|was not kept/);
  assert.equal(fx.question(['list']).text, `${STORE_LINE}\n`);
});

// ---- one reading of a reply ----

// Every phrase the reviews and rows of this task named, read in one place (questionsIn). With Q1 (STORE) open: what
// the turn end tells the controller (`told`: the question it says was not kept, null, or KEPT for one that joins the
// list), and where the owner's next bare "A" goes: held for none, or to Q1. In December 2026 three review rounds each
// found new shapes that sent the letter to the wrong question; a new shape is a row here.
const HELD = 'held';
// Held because the listed question was last shown with other choices.
const OTHERS = 'others';
const TO_Q1 = 'Q1';
const KEPT = 'kept';
// Told, in whatever words name it.
const ASKED = 'asked';
const NEEDS = '**Needs you:**\n1. ';
// Listed questions whose choices answer almost any question.
const MERGE = ask('Do we merge 2300 now?', ['Yes', 'No']);
const WHEN = ask('When do we merge?', ['Now', 'Later']);
const PHRASES = Object.freeze([
  // The question mark before, among, after and below the choices.
  ['no number', '**Which?**\n- **A. One:** x\n- **B. Two:** y', 'Which?', HELD],
  ['choices not nested', '1. **Question: Which?**\n- **A. One:** x\n- **B. Two:** y', 'Which?', HELD],
  ['text between', '1. **Question: Which?**\n\nText.\n   - **A. One:** x\n   - **B. Two:** y', 'Which?', HELD],
  ['bold, on one line', '**Which?** A. One, B. Two', 'Which?', HELD],
  ['not bold', 'Which?\nA. x\nB. y', 'Which?', HELD],
  ['one choice', '1. **Question: Which?**\n   - **A. Only:** one', 'Which?', HELD],
  ['a letter out of order', '1. **Question: Which?**\n   - **A. One:** x\n   - **B. Two:** y\n   - **D. Four:** z', 'Which?', HELD],
  ['letters that start at B', '1. **Question: Which region?**\n   - **B. Near:** x\n   - **C. Far:** y', 'Which region?', HELD],
  ['choices numbered as well', '1. **Question: Which?**\n   1. **A. One (my pick):** x\n   2. **B. Two:** y', 'Which?', HELD],
  ['one plain line', '1. Which region? A. Near; B. Far', 'Which region?', HELD],
  ['the listed words, other choices', '**Which store do we use?** A. A new one, or B. The old one.', 'Which store do we use?', HELD],
  ['"?" before', 'Which store? A. the old one or B. a new one.', 'Which store?', HELD],
  ['"?" before, a bullet', '- Which store? A. the old one or B. a new one.', 'Which store?', HELD],
  ['"?" before, on the list', `${NEEDS}**Store:** which one? A. the old one or B. a new one.`, 'Store: which one?', HELD],
  ['"?" among', 'Which store, A. the old one? Or B. a new one?', 'Which store,', HELD],
  ['"?" after (row 235)', 'Which store, A. the old one or B. a new one?', 'Which store,', HELD],
  ['"?" after, no comma', 'Do we keep store A. the old one or B. a new one?', 'Do we keep store', HELD],
  ['"?" after, a bullet', '- Which store, A. the old one or B. a new one?', 'Which store,', HELD],
  ['"?" after a colon', 'Which one: A. Near or B. Far?', 'Which one:', HELD],
  ['"?" after, in brackets', 'Do we ship now (A. yes, today) or wait (B. next week)?', 'Do we ship now (A. yes, today) or wait (B. next week)?', HELD],
  ['"?" after, letters after the choices', 'Shall we keep the old one (A) or build a new one (B)?', 'Shall we keep the old one (A) or build a new one (B)?', HELD],
  ['"?" after, "A)"', 'Which region do we use: A) Near, B) Far?', 'Which region do we use:', HELD],
  ['"?" after, "A:"', 'Which store, A: the old one, or B: a new one?', 'Which store,', HELD],
  ['"?" after, small letters', 'Which store, a) the old one or b) a new one?', 'Which store,', HELD],
  ['"?" after, on the list', `${NEEDS}**Store:** A. the old one or B. a new one?`, 'Store:', HELD],
  ['"?" after, letters after a verb', `${NEEDS}**Store:** keep A. the old one, or take B. a new one?`, 'Store: keep', HELD],
  ['"?" after, a wrapped line', 'Which store do we use from now on, A. the old\none or B. a new one?', 'Which store do we use from now on,', HELD],
  ['"?" after, one choice per line', 'Which store:\n- A. the old one, or\n- B. a new one?', 'Which store:', HELD],
  ['"?" on the next line (row 240)', 'Two ways: A. the old one or B. a new one.\nWhich do you want?', 'Two ways:', HELD],
  ['"?" in the next paragraph', 'Two ways: A. the old one or B. a new one.\n\nWhich do you want?', 'Two ways:', HELD],
  ['a bold "?" in the next paragraph', 'Two ways: A. the old one or B. a new one.\n\n**Which do you want?**', 'Two ways:', HELD],
  ['"?" below a list', 'Two ways:\n- A. the old one\n- B. a new one\n\nWhich do you want?', 'Two ways:', HELD],
  // Asked without a question mark.
  ['a title and "Reply A or B"', `${NEEDS}**The owner line:** it can show in one of two ways. Reply A or B.\n   - **A.** Show it at every turn end (my pick).\n   - **B.** Show it only after your own turns.`, 'The owner line: it can show in one of two ways. Reply A or B.', HELD],
  ['choices inside a line', '1. **Row home:** Reply with which task should hold the row: **A.** #1807 (my pick), or **B.** #1005.', 'Row home: Reply with which task should hold the row:', HELD],
  ['small letters', '**Question: Add that line to the fix?**\n- **a. Yes (my pick).** x\n- **b. No.** y', 'Add that line to the fix?', HELD],
  ['letters in brackets', '**Waiting on you:**\n- Whether the removal lands before the sync run (A, my pick) or after it (B).', 'Whether the removal lands before the sync run (A, my pick) or after it (B).', HELD],
  ['a Needs you list alone', `${NEEDS}**Choice of cards:**\n   - **A. Narrow the list:** x\n   - **B. Keep it:** y`, 'Choice of cards:', HELD],
  ['only "Reply A"', 'Two ways to show it. Reply A or B.\n\nA. Every turn\nB. Your turns', 'Two ways to show it. Reply A or B.', HELD],
  ['only a pick mark', 'Two ways to show it:\n- A. Every turn (recommended)\n- B. Your turns', 'Two ways to show it:', HELD],
  ['a pick mark in other capitals', 'Two ways to show it:\n- A. Every turn (My Pick)\n- B. Your turns', 'Two ways to show it:', HELD],
  ['a pick mark that goes on', 'Two ways to show it:\n- A. Every turn (my pick: cheaper)\n- B. Your turns', 'Two ways to show it:', HELD],
  ['after another question', '**Why now?** It is due.\n\n1. **Region:** reply A or B.\n   - **A.** Near\n   - **B.** Far', 'Region: reply A or B.', HELD],
  ['"Reply A to ... Reply B to ..."', `${NEEDS}**Pick A or B:** Reply A to nudge the builder (my pick). Reply B to take control back.`, 'Pick A or B: Reply A to nudge the builder (my pick). Reply B to take control back.', HELD],
  ['"Reply A to ..., or B to ..."', '1. **Memory note:** Reply **A** to remove it, or **B** to keep it.', 'Memory note: Reply A to remove it, or B to keep it.', HELD],
  ['on the list, letters after a verb', `${NEEDS}**Store:** keep A. the old one, or take B. a new one.`, 'Store: keep', HELD],
  ['on the list, letters in brackets', `${NEEDS}**Order:** it lands before the sync run (A) or after it (B).`, 'Order: it lands before the sync run (A) or after it (B).', HELD],
  // Other letter styles.
  ['"A, ..." one per line', `${NEEDS}**Store:** which one do we keep?\n   - A, the old one (my pick)\n   - B, a new one`, 'Store: which one do we keep?', HELD],
  ['"A, ..." in one line', '1. **Store:** which one do we keep? A, the old one (my pick); B, a new one.', 'Store: which one do we keep?', HELD],
  ['"A, ..." on the list, one per line', `${NEEDS}**Store:** pick one.\n   - A, the old one\n   - B, a new one`, 'Store: pick one.', HELD],
  ['"Option A:"', '**Which region?**\n- Option A: Near\n- Option B: Far', 'Which region?', HELD],
  ['"Option A:" in one line', 'Option A: Near, or Option B: Far - which?', 'a question with lettered choices', HELD],
  ['"A:"', '**Which region?**\n- A: Near\n- B: Far', 'Which region?', HELD],
  ['"**A** - Near"', '**Which region?**\n- **A** - Near\n- **B** - Far', 'Which region?', HELD],
  ['a table', '**Which region?**\n\n| | |\n|---|---|\n| A | Near |\n| B | Far |', 'Which region?', HELD],
  // Lettered choices that ask nothing are not told, but may be what a letter answers (row 219).
  ['a list with no "?" (row 219)', 'Pick one:\n- A. Near\n- B. Far', null, HELD],
  ['plain lines with no "?"', 'Two ways:\nA. x\nB. y', null, HELD],
  ['small letters with no "?"', 'Two ways:\n- **a.** x\n- **b.** y\n\nThe port is fixed (recommended).', null, HELD],
  ['one line with no "?"', 'Two ways: A. near or B. far.', null, HELD],
  ['a list past the Needs you list', `${NEEDS}**Restart the app:** now.\n\n## Notes\nA. x\nB. y`, null, HELD],
  ['a check list', 'Checks:\n- A. Did it build? Yes.\n- B. Did it pass?', null, HELD],
  // What the owner chose already is no choice; what the text asks besides it is.
  ['a recap', 'Recorded: you picked A. Near (recommended), not B. Far.', null, TO_Q1],
  ['two recaps', 'You picked A. Near for staging. They chose B. Far for prod.', null, TO_Q1],
  ['a recap below a bold question', '**Why this one?**\n\nYou picked A. Near (recommended), not B. Far.', null, TO_Q1],
  ['a recap, then a new "?"', 'Should we keep it? You picked A. Near last time, so A. Near or B. Far?', 'Should we keep it? You picked', HELD],
  ['a recap, then a "?" on the list', `${NEEDS}**Region:** you chose A. Near for staging; for prod, A. Near or B. Far?`, 'Region: you chose', HELD],
  ['a recap, then a pick mark (row 234)', 'You picked A. Near last time; this time A. Near (my pick) or B. Far.', 'You picked', HELD],
  ['a recap, then "Reply A" (row 234)', 'You picked A. Near before. Reply A to keep A. Near, reply B for B. Far.', 'You picked', HELD],
  ['a recap, then choices on the list (row 234)', `${NEEDS}**Region:** you chose A. Near for staging; for prod, A. Near or B. Far.`, 'Region: you chose', HELD],
  ...[
    ['a dash', 'You picked the old store - now the port: A. 8080 (my pick), B. 9090.'],
    ['a colon', 'You picked the old store: now the port is A. 8080 (my pick), B. 9090.'],
    ['a colon, then "Reply A"', 'You picked the old store: reply A for port 8080, reply B for 9090.'],
    ['"so"', 'You picked the old store so for the port reply A for 8080, reply B for 9090.'],
    ['"but"', 'You picked the old store but now the port: A. 8080 (my pick), B. 9090.'],
    ['"and"', 'You picked the old store and the port is open: A. 8080 (my pick), B. 9090.'],
    ['"and", then "Reply A"', 'You picked the old store and for the port reply A for 8080, reply B for 9090.'],
    ['a line with no full stop, then "Reply A"', 'You picked the old store\nReply A to keep 8080, reply B to take 9090.'],
    ['a line with no full stop, then a pick mark', 'You picked the old store\nNow the port: A. 8080 (my pick), B. 9090.'],
  ].map(([why, reply]) => [`a recap, then an ask after ${why} (row 234)`, reply, ASKED, HELD]),
  ['a recap with a colon after its verb', 'You picked: A. Near, not B. Far.', null, TO_Q1],
  ['a recap with "and not"', 'You picked A. Near and not B. Far.', null, TO_Q1],
  // Where it is unsure whether the words ask, the letter is held.
  ['on the list: choose between', `${NEEDS}**Port:** choose between A. 8080 and B. 9090.`, null, HELD],
  ['on the list: letters after the choices', `${NEEDS}**Port:** keep 8080 (A), take 9090 (B).`, null, HELD],
  ['on the list: "or" far from B', `${NEEDS}**Port:** either stay with A. the old one, or we switch over to B. a new one.`, null, HELD],
  ['a bold question, numbered facts, then choices', '**Which port do we use?**\n\n1. 8080 is free.\n2. 9090 is free too.\n\nPort A: 8080, or port B: 9090.', null, HELD],
  ['a bold question, a heading, then choices in two lines', '**Which port do we use?**\n\n### Ports\n\nPort A: 8080 is free.\n\nPort B: 9090 is free.', null, HELD],
  // A line that says a kept question again in plain words asks nothing new; any other line below one does.
  ['the listed one, then an ELI5 line', `${STORE}\n\n**ELI5:** do we keep the old box (A) or buy a new box (B)?`, null, TO_Q1],
  ['the listed one, then another question', `${STORE}\n\nWhich port, A. 8080 or B. 9090?`, 'Which port,', HELD],
  ['an ELI5 line on its own', '**ELI5:** do we keep the old box (A) or buy a new box (B)?', ASKED, HELD],
  ['a recap and a pick in one clause', 'You picked A. Near before but now choose A. Near (my pick), B. Far.', 'You picked', HELD],
  // A letter that names a thing is no choice.
  ['steps: a tab (row 233)', `${NEEDS}**Test:** open tab A. Then open tab B.`, null, HELD],
  ['steps: a column (row 233)', `${NEEDS}**Test:** copy column A. Paste it into column B.`, null, HELD],
  ['steps: "A)" (row 233)', `${NEEDS}**Test:** run step A) then step B) in the app.`, null, HELD],
  ['steps: two things', `${NEEDS}**Test:** click button A. Wait for the list. Open menu B. Check it.`, null, HELD],
  ['steps: a row of them', `${NEEDS}**Test:** run steps A), B) and C) in the app.`, null, HELD],
  ['steps: letters in brackets', `${NEEDS}**Test:** open panel (A) on the left and panel (B) on the right.`, null, HELD],
  ['steps: a question that asks for no letter', `${NEEDS}**Test:** open tab A. Then open tab B. Does it load?`, null, HELD],
  ['steps: or', `${NEEDS}**Test:** open tab A. Then press Yes or No in tab B. Check it.`, null, HELD],
  ['steps: "tap A, then tap B"', `${NEEDS}**Test:** tap A, then tap B.`, null, TO_Q1],
  ['steps: checks', `${NEEDS}**Test:** run check A, then check B, then report back.`, null, TO_Q1],
  ['steps: sections', `${NEEDS}**Test:** open the page at Section A: the top, then Section B: the bottom.`, null, TO_Q1],
  ['steps: small letters', `${NEEDS}**Restart the app:**\n   a. Close it.\n   b. Open it.`, null, TO_Q1],
  ['tabs in plain text', 'I opened tab A. Then I opened tab B.', null, TO_Q1],
  ['a call', 'Does `cmp(a, b)` still hold? Yes: the tests pass.', null, TO_Q1],
  ['a call on the list', `${NEEDS}**Restart the app:** it loads \`merge(a, b)\` then.`, null, TO_Q1],
  ['names in passing', 'Plan A, B and C all pass. Which one ships first is yours?', null, TO_Q1],
  ['letters with no words', 'Is it A, B or C?', null, TO_Q1],
  ['an appendix', '**Why now?** See appendix a. It is due.', null, TO_Q1],
  // Nothing lettered, or nothing to read.
  ['a question with no choices', '**Why now?** Because it is due.', null, TO_Q1],
  ['bold words with no choices', '**Which store is faster?** The old one, by far.', null, TO_Q1],
  ['a Needs you list with no choices', `${NEEDS}**Restart the app:** it runs the new version then.`, null, TO_Q1],
  ['fenced code', '```\n**Which?** A. One, B. Two\n```', null, TO_Q1],
  ['fenced code with a cue', '```\nReply A or B.\nA. x (my pick)\nB. y\n```', null, TO_Q1],
  // The listed question itself, and the shapes the list keeps.
  ['the listed one, asked again', STORE, null, TO_Q1],
  ['choices named after a whole question', `${STORE}\n\nReply A. or B. here.`, null, TO_Q1],
  ['its letters named after it', `${STORE}\n\nReply (A) or (B).`, null, TO_Q1],
  ['its choices named on their own', 'Two ways: A. the old one or B. a new one.', null, TO_Q1],
  ['its choices named after it', `${STORE}\n\nIn short: A. The old one; B. A new one.`, null, TO_Q1],
  ['the listed one, in one line', `${NEEDS}Q1: Which store do we use? A. The old one; B. A new one.`, null, TO_Q1],
  ['the listed one, choices shortened', `${NEEDS}**Q1: Which store do we use?** A. Old; B. New`, null, TO_Q1],
  ['the listed one, "?" after its choices', `${NEEDS}Q1: Which store do we use, A. The old one or B. A new one?`, null, TO_Q1],
  ['choices not bold, no bullet', '1. **Which port do we use?**\n   A. The old one (my pick): it is simpler.\n   B. A new one: more work.', KEPT, HELD],
  ['bold letters, no bullet', '1. **Question: Which port do we use?**\n   **A.** The old one (my pick): it is simpler.\n   **B.** A new one: more work.', KEPT, HELD],
  ['a bullet, not bold', '1. **Which port do we use?**\n   - A. The old one - it is simpler.\n   - B. A new one - more work.', KEPT, HELD],
  ['the number inside the bold, two questions', '**1. Which port do we use?**\n   - **A. The old one (my pick):** it is simpler.\n   - **B. A new one:** more work.\n\n**2. Which day?**\n   - **A. Today:** x\n   - **B. Monday:** y', KEPT, HELD],
  ['the number inside the bold, no empty line before', 'Done.\n**1. Question: Which port do we use?**\n   - **A. The old one:** x\n   - **B. A new one:** y\n**2. Which day?**\n   - **A. Today:** x\n   - **B. Monday:** y', KEPT, HELD],
  // Row 252: one "reply" for both letters, or another word for it, shows two choices and asks for one.
  ...[
    ['"Reply A for ..., or B for ..."', 'Reply A for 8080, or B for 9090.'],
    ['with no "or"', 'Reply A for 8080, B for 9090.'],
    ['in two sentences', 'Reply A for 8080. B for 9090.'],
    ['below a bold question', '**Which port do we use?**\n\nReply A for 8080 or B for 9090.'],
    ['on the list', `${NEEDS}**Port:** reply A to keep 8080, B to take 9090.`],
    ['its letters in quotes', 'Reply "A" to keep 8080 or "B" to take 9090.'],
    ['its letters in bold', 'Reply **A** to keep 8080 or **B** to take 9090.'],
    ['its choices in brackets', 'Reply A (8080) or B (9090).'],
    ['three choices in brackets', `${NEEDS}**Memory tidy:** Reply A (make the listed changes), B (add the two notes too) or C (keep everything).`],
    ['"Reply with"', 'Reply with A for 8080, or with B for 9090.'],
    ['"Reply A:"', 'Reply A: keep 8080, B: take 9090.'],
    ['"Pick"', 'Pick A for 8080 or B for 9090.'],
    ['"Say"', 'Just say A to keep it, or B to drop it.'],
    ['a question with "A for"', 'Which port: A for 8080, B for 9090?'],
  ].map(([why, reply]) => [`one "reply" for both letters (row 252): ${why}`, reply, ASKED, HELD]),
  ['"Reply A for ..." with the listed one\'s choices', `${STORE}\n\nReply A for the old one, or B for a new one.`, null, TO_Q1],
  ['the listed one named, then "Reply A for ..."', `${NEEDS}**Q1** is still open: reply A for the old one, or B for a new one.`, null, TO_Q1],
  ['a reply that is no answer', 'I will reply. A build runs, and plan B waits.', null, TO_Q1],
  // Row 262: a line in plain words below a kept question asks nothing new, but what follows it can.
  ...[
    ['"Reply A" after it', `${STORE}\n\n**ELI5:** keep the old box or buy a new one. For the port, reply A to keep 8080, reply B to take 9090.`],
    ['"Reply A" on the next line', `${STORE}\n\n**ELI5:** keep the old box or buy a new one.\nFor the port, reply A to keep 8080, reply B to take 9090.`],
    ['a question after it', `${STORE}\n\n**ELI5:** keep the old box or buy a new one. And which port, A. 8080 or B. 9090?`],
    ['a pick mark after it', `${STORE}\n\n**ELI5:** keep the old box or buy a new one. Port: A. 8080 (my pick), B. 9090.`],
    ['letters after their words, for something else', `${STORE}\n\n**ELI5:** old box or new box? For the port, 8080 (A) or 9090 (B)?`],
  ].map(([why, reply]) => [`the listed one, an ELI5 line, then an ask (row 262): ${why}`, reply, ASKED, HELD]),
  // Row 262: one letter the owner picked takes no other choice with it.
  ...[
    ['a full stop, then "Reply A"', 'You picked A. Reply A to keep 8080, reply B to take 9090.'],
    ['a full stop, then one "reply" for both', 'You picked A. Reply A for 8080, or B for 9090.'],
    ['"went with"', 'You went with A. Reply A to keep 8080, reply B to take 9090.'],
    ['"option A"', 'You chose option A. Reply A to keep 8080, reply B to take 9090.'],
    ['in bold', '**You picked A.** Reply A to keep 8080, reply B to take 9090.'],
    ['a pick mark', 'You picked B. Port A. 8080 (my pick), B. 9090.'],
    ['an arrow', 'You chose the old store -> reply A for port 8080, reply B for 9090.'],
    ['two hyphens', 'You chose the old store -- reply A for port 8080, reply B for 9090.'],
    ['"with"', 'You chose the old store with port A. 8080 (my pick), B. 9090.'],
    ['"which leaves"', 'You chose the old store which leaves the port reply A for 8080, or B for 9090.'],
  ].map(([why, reply]) => [`a recap, then an ask (row 262): ${why}`, reply, ASKED, HELD]),
  ['a recap of one letter', 'You picked A. B stays closed.', null, TO_Q1],
  ['a recap of one letter over another', 'You picked A over B.', null, TO_Q1],
  ['a recap, then what became of the choices', 'You picked A. Near so A. Near stays and B. Far goes.', null, TO_Q1],
  // Row 263: an ask right below a kept question's choices, and choices far below or beside its words.
  ['right below the listed one: a question', `${STORE}\nWhich port, A. 8080 or B. 9090?`, ASKED, HELD],
  ['right below the listed one: "Reply A"', `${STORE}\nFor the port, reply A to keep 8080, reply B to take 9090.`, ASKED, HELD],
  ['right below the listed one: a pick mark', `${STORE}\nPort: A. 8080 (my pick), B. 9090.`, ASKED, HELD],
  ['right below the listed one: no ask', `${STORE}\nBoth work, and A is cheaper.`, null, TO_Q1],
  ['the listed words, other choices far below', '**Which store do we use?**\n\n### Choices\n\nEast store A: free. West store B: free.', null, HELD],
  ['the listed words, other choices after two facts', '**Which store do we use?**\n\n1. Both are free.\n2. Both work.\n\nTake the east store (A), take the west store (B).', null, HELD],
  ...[
    ['"for this"', 'You picked the old store for this A) 8080, B) 9090.'],
    ['"which leaves"', 'You chose the old store which leaves A. 8080 and B. 9090.'],
    ['"with"', 'You picked the old store with A. 8080 and B. 9090.'],
  ].map(([why, reply]) => [`a bold question, a recap, then choices after ${why} (row 263)`, `**Which port do we use?**\n\n${reply}`, ASKED, HELD]),
  // Row 252: more letter styles.
  ...[
    ['"A - ", one per line', '**Which port do we use?**\n- A - 8080\n- B - 9090'],
    ['"A - ", in one line', 'Which port: A - 8080, B - 9090?'],
    ['"A - " on the list', `${NEEDS}**Port:** pick one\n   - A - 8080\n   - B - 9090`],
    ['"[A]", one per line', '**Which port do we use?**\n- [A] 8080\n- [B] 9090'],
    ['"[A]", in one line', 'Which port do we use, [A] 8080 or [B] 9090?'],
    ['"A =", one per line', '**Which port do we use?**\n- A = 8080\n- B = 9090'],
    ['"A =", in one line', 'Which port do we use: A = 8080, B = 9090?'],
    ['"**A (my pick):**"', '**Which port do we use?**\n- **A (my pick):** 8080\n- **B:** 9090'],
    ['"option A (...)"', 'Do we use option A (8080) or option B (9090)?'],
  ].map(([why, reply]) => [`letters as ${why} (row 252)`, reply, ASKED, HELD]),
  ['letters set in a config', 'Set A = 5 and B = 6 in the config.', null, TO_Q1],
  ['letters as references', 'See ref [A] and ref [B] in the notes.', null, TO_Q1],
  // Row 252: names and a status line that cites the listed one ask nothing.
  ['initials in two names (row 252)', 'Asked J. A. Smith and P. B. Jones about the lane.', null, TO_Q1],
  ['a status line with the listed one\'s choices (row 252)', 'Still waiting on Q1 (A. old, B. new).', null, TO_Q1],
  ['the same on the list (row 252)', `${NEEDS}**Q1** is still open (A. old, B. new).`, null, TO_Q1],
  ['a status line with other choices', 'Still waiting on Q1 (A. east, B. west).', null, HELD],
  ['a status line, then another ask', 'Q1 waits. The port: A. 8080 or B. 9090.', null, HELD],
  // Row 263: the plain-words line with something before or between.
  ...[
    ['after a reason', 'Both work.\n\n**ELI5:** do we keep the old box (A) or buy a new box (B)?'],
    ['after the pick', 'My pick is **A**.\n\n**ELI5:** do we keep the old box (A) or buy a new box (B)?'],
    ['in a bullet', '- **ELI5:** do we keep the old box (A) or buy a new box (B)?'],
    ['in a quote', '> **ELI5:** do we keep the old box (A) or buy a new box (B)?'],
    ['with its letters first', '- ELI5: A. keep the old box, B. buy a new box.'],
  ].map(([why, reply]) => [`the listed one, then an ELI5 line ${why} (row 263)`, `${STORE}\n\n${reply}`, null, TO_Q1]),
  ['another question and its ELI5 line, told once (row 263)', '**Which port do we use?**\n- A. 8080\n- B. 9090\n\n**ELI5:** port 8080 (A) or port 9090 (B)?', ASKED, HELD],
  // A line that names the listed question lets its letter through only when it says no more than that this one waits.
  ...[
    ['asked once it is done, on the list', `${NEEDS}**Restart the app, once Q1 is done?** A. Yes; B. No.`],
    ['asked in the next sentence', 'Q1 is still open. Do we also restart the app? A. Yes (my pick), B. No.'],
    ['the asker\'s own number', '**Q1. Do we restart the app?**\n- A. Yes\n- B. No'],
    ['set aside', 'Q1 aside, do we deploy? A. Yes, B. No.'],
    ['asked with no "?"', `${NEEDS}**Q1 restart:** A. Yes; B. No.`],
    ['answered, then the next thing', 'You answered Q1. Now the app restart: A. Yes (my pick), B. No.'],
    ['a question after its choices', 'Q1 is still open (A. Yes, B. No). Do we restart the app too?'],
    ['a question on the next line', `${NEEDS}**Q1** is still open (A. Yes, B. No).\n\nRestart the app too?`],
  ].map(([why, reply]) => [`names the listed one, asks something else: ${why}`, reply, ASKED, HELD, MERGE]),
  // Told as shown under Q1 in other words, not as one that was not kept.
  ['names the listed one after words on something else', 'The app needs a restart, as in Q1: A. Yes (my pick), B. No.', null, HELD, MERGE],
  ['names the listed one, with its own two choices and no more', `${NEEDS}**Q1** is still open: A. Yes, B. No.`, null, TO_Q1, MERGE],
  ['names the listed one, "Reply A for ..., reply B for ..."', 'Q1 is still open. Reply A for yes, reply B for no.', null, TO_Q1, MERGE],
  // "Reply A for ..., or B for ..." is the listed one's only right below it, with its choices and no more.
  ...[
    ['then a question', 'Reply A for the old one, or B for a new one. Which region, A. near or B. far?'],
    ['then a pick mark', 'Reply A for the old one, or B for a new one. Region: A. near (my pick), B. far.'],
    ['then a bold question', 'Reply A for the old one, or B for a new one. **Which region, A. near or B. far?**'],
    ['then another "Reply A"', 'Reply A for the old one, reply B for a new one. For the region, reply A for the near one, reply B for the far one.'],
    ['below a line that leads to it', '**Restart the app:**\n\nReply A for the old one, reply B for a new one.'],
  ].map(([why, reply]) => [`"Reply A" with the listed choices, ${why}`, `${STORE}\n\n${reply}`, ASKED, HELD]),
  ...[
    ['under another item', '\n\n2. **Restart the app:** it holds the old build.\n\nReply A for yes, reply B for no.'],
    ['under a paragraph on something else', '\n\nThe app needs a restart too.\n\nReply A for yes, reply B for no.'],
    ['under words right below the choices', '\nFor the restart:\n\nReply A for yes, reply B for no.'],
    ['with more said than the choices', '\n\nReply A for yes, reply B for no, on the restart too.'],
  ].map(([why, reply]) => [`"Reply A for yes, reply B for no" ${why}`, `${MERGE}${reply}`, ASKED, HELD, MERGE]),
  ['"Reply A for yes, reply B for no" right below', `${MERGE}\n\nReply A for yes, reply B for no.`, null, TO_Q1, MERGE],
  ['"Reply A for yes, reply B for no" below the ELI5 line', `${MERGE}\n\nELI5: do we merge, yes (A) or no (B)?\n\nReply A for yes, reply B for no.`, null, TO_Q1, MERGE],
  // Only ELI5 says a question again, and past a mark or another line only in words that fit no other question.
  ...[
    ['"In short"', STORE, 'In short, for the region: take near (A) or far (B)?'],
    ['"TL;DR"', STORE, '**TL;DR:** A. merge 2300 now (my pick), or B. wait for the deploy.'],
    ['"In plain words"', STORE, '**In plain words:** merge 2300 now (A) or wait for the deploy (B)?'],
    ['"In short" with choices that fit any question', WHEN, 'In short: restart the app now (A) or later (B)?'],
    ['ELI5 in a quote, other choices', STORE, '> ELI5: for the port, 8080 (A) or 9090 (B)?'],
    ['ELI5 in a bullet, choices that fit any question', WHEN, '- ELI5: restart the app now (A) or later (B)?'],
    ['ELI5 after a paragraph, choices that fit any question', WHEN, 'The app needs a restart too.\n\nELI5: restart it now (A) or later (B)?'],
    ['ELI5 under another item', STORE, '2. **Restart the app:** it is due.\n\nELI5: with the old one (A) or a new one (B)?'],
    ['ELI5 after a paragraph, then more', STORE, 'Both work.\n\nELI5: keep the old one (A) or buy a new one (B)? And restart the app.'],
  ].map(([why, listed, reply]) => [`plain words that ask something else: ${why}`, `${listed}\n\n${reply}`, ASKED, HELD, listed]),
  // A letter after an initial or a thing's name is a choice; only two people's names are none.
  ...[
    ['a drive', 'The files are on drive Z. A. Keep them there, or B. move them to C?'],
    ['a phase', 'This covers phase X. A. ship it now (my pick), B. wait a week.'],
    ['a size', 'It needs a size, M or L. A. M (my pick), B. L.'],
    ['a plan, on the list', `${NEEDS}We are on plan K. A. 8080 (my pick), B. 9090.`],
    ['a drive, and the second letter with a colon', 'The files are on drive Z. A. Keep them there, B: Move them to C?'],
  ].map(([why, reply]) => [`a single letter before "A.": ${why}`, reply, ASKED, HELD]),
  // A question's number after "you answered" opens a new ask as often as it closes one.
  ['a recap that names a question, then asks', 'You answered Q4: A. 8080 (my pick), B. 9090.', ASKED, HELD],
  // Choices far below a question's own words are its own.
  ['another bold question, the listed one\'s choices far below', '**Do we restart the app?**\n\n### Choices\n\nHere A: Yes. Here B: No.', null, HELD, MERGE],
  ['the listed words under its label, other choices after two facts', '**Q1: Which store do we use?**\n\n1. Both are free.\n2. Both work.\n\nTake the east store (A), take the west store (B).', null, OTHERS],
  ['the listed words under its label, its own choices after two facts', '**Q1: Which store do we use?**\n\n1. Both are free.\n2. Both work.\n\nThe old one (A), a new one (B).', null, TO_Q1],
  ['choices in one line, a bold question on the next', 'Once Q1 is done, restart the app:\nA - yes, B - no\n**Which region?**', ASKED, HELD, MERGE],
  ['the listed one\'s choices, then another pair', 'A - the old one, B - a new one\nNext the port: A. 8080, B. 9090.', null, HELD],
  ['choices with no ask, then "Reply A" for them', 'Two ways:\n- A. Near\n- B. Far\n\nReply A for near, reply B for far.', ASKED, HELD],
  // Row 249: the list and the format check read one number.
  ['a Needs you list numbered inside the bold (row 249)', '**Needs you:**\n**1. Which port do we use?**\n   - **A. The old one:** x\n   - **B. A new one:** y', KEPT, HELD],
  ['Toolkit\'s own card', '1. **Question: Merge o/r#5 at abcdef1?** A. Merge, B. Not now', null, HELD],
]);
test('red-first (#1808 rows 233, 234, 235, 240, 249, 252, 262 and 263; row 219 guarded): one reading decides which question is told as not kept and where a bare letter goes', async t => {
  for (const [why, reply, told, letter, listed = STORE] of PHRASES) await t.test(why, t => {
    const fx = controller(t);
    fx.end(listed);
    const reason = fx.end(reply).output?.reason || '';
    if (told === null || told === KEPT) assert.doesNotMatch(reason, /was not kept/);
    else {
      assert.ok(reason.includes(told === ASKED ? '" was not kept' : `your question "${told}" was not kept`), reason.slice(0, 400) || 'nothing was told');
      assert.equal(reason.split('was not kept').length, 2, 'told once');
      assert.match(reason, /numbered, fully bold.* question add --text/);
    }
    if (told === KEPT) assert.match(fx.list(), /\nOpen question Q2: Which port do we use\? A\. The old one; B\. A new one\. /);
    assert.match(fx.prompt('A'), letter === OTHERS ? /was last shown with other choices \(A\. Take the east store; B\. take the west store\).*Apply A to neither/ : letter === HELD ? listed === STORE ? NONE : /names no question/ : listed === STORE ? /one question is open, so this letter answers it\. Q1 \("Which store do we use\?"\): A, The old one\./ : /one question is open, so this letter answers it\. Q1 /);
  });
});

test('#1808: the app\'s box in a shape that is not kept is told, and a kept or app-run one is not', t => {
  for (const [why, asked, told] of [
    ['one button', box('Which?', ['One']), true],
    ['none', box('Which?', []), true],
    ['choices in its words', box('Reply A or B: A. Near, B. Far', ['Other']), true],
    ['two buttons', box('Which?', ['One', 'Two']), false],
    ['an app action', box('Commit it?', [{ action: 'commit' }, 'Not now']), false],
  ]) assert.equal(controller(t).end('Built.', {}, asked).outcome === 'QUESTION_NOT_KEPT', told, why);
});

test('red-first (#1808 row 220): a listed question shown under its own label with changed choices is told once, without a stop, and its letter is held', t => {
  const region = labels => ask('Which region?', labels).replace('Question:', 'Question Q1:');
  const CHANGED = /Q1 \("Which region\?"\) was last shown with other choices \([^)]+\) than the list holds \(A\. Near; B\. Far\): .*close Q1 --because "<why>".* ask it again as a new question/;
  for (const [why, reply, letter] of [
    ['swapped', region(['Far', 'Near']), 'A'],
    ['swapped and one more', region(['Far', 'Near', 'Both']), 'A'],
    ['the new choice', region(['Near', 'Far', 'Both']), 'C'],
    ['in one line', '**Needs you:**\n1. Q1: Which region? A. Far; B. Near.', 'A'],
    ['turned round', region(['Not near', 'Far']), 'A'],
    ['half the words', region(['Near', 'Far from the owner, by sea']).replace('Far from', 'Not so far from'), 'B'],
  ]) {
    const fx = controller(t);
    fx.end(ask('Which region?', ['Near', 'Far']));
    assert.equal(fx.end(reply).output?.decision, undefined, `${why}: no stop`);
    const said = fx.prompt(`Q1 ${letter}`);
    assert.match(said, CHANGED, why);
    assert.doesNotMatch(said, /record the answer/, why);
    // Told once, and the letter is still held after another turn, when that reply is no longer the last one.
    assert.doesNotMatch(fx.prompt('thanks'), /other choices/, `${why}: told once`);
    fx.end('.');
    assert.match(fx.prompt(`Q1 ${letter}`), CHANGED, `${why}: a later letter`);
  }
  // One word put in another's place is another choice, however long the rest is.
  const LANE = 'Yes: make the task, move the rows and add Projects to the routing rule for every host we have';
  for (const [was, now] of [
    ['Start the second lane after the merge', 'Stop the second lane after the merge'],
    ['Turn the check on for every repository', 'Turn the check off for every repository'],
    ['Delete the branch after the merge', 'Delete the branch before the merge'],
    ['Keep the old store for now', 'Drop the old store for now'],
    ['Start the second lane once the merge is done and all of the checks on main are green', 'Stop the second lane once the merge is done and all of the checks on main are green'],
    ['Move staging before production', 'Move production before staging'],
    // A step more or less is another choice: the owner agreed to what the list holds.
    ['Merge now', 'Merge now and deploy to production'],
    ['Merge now and deploy to production', 'Merge now'],
    ['Merge now', 'Merge now. Then delete the branch'],
    // One word turned round after "Yes:" or a semicolon, in a long choice.
    [LANE, LANE.replace('add', 'remove')],
    [LANE.replace('Yes: ', '').replace(',', ';'), LANE.replace('Yes: ', '').replace(',', ';').replace('add', 'remove')],
  ]) {
    const fx = controller(t);
    fx.end(ask('What next?', [was, 'Leave it as it is']));
    assert.equal(fx.end(ask('What next?', [now, 'Leave it as it is']).replace('Question:', 'Question Q1:')).output?.decision, undefined, `${now}: no stop`);
    const said = fx.prompt('Q1 A');
    assert.match(said, /was last shown with other choices .* Apply A to neither/, now);
    assert.doesNotMatch(said, /record the answer/, now);
  }
  // The owner's next message says it whatever it is, also turns later, and showing the kept choices again settles it.
  const fx = controller(t);
  fx.end(ask('Which region?', ['Near', 'Far']));
  fx.end(region(['Far', 'Near']));
  fx.end('.');
  assert.match(fx.prompt('thanks'), CHANGED);
  fx.end(region(['Near', 'Far']));
  assert.match(fx.prompt('Q1 A'), /Q1 \("Which region\?"\): A, Near\./);
  // The turn end did not run: the chat's last turn says it.
  fx.says(region(['Far', 'Near']));
  assert.match(fx.prompt('Q1 A'), CHANGED);
  // Controls: a letter whose choice did not change, and choices only shortened or reworded.
  fx.end(region(['Near', 'Far', 'Both']));
  assert.match(fx.prompt('Q1 B'), /Q1 \("Which region\?"\): B, Far\./);
  const same = controller(t);
  same.end(ask('Which store do we use?', ['The old one, on port 5', 'A new one']));
  for (const labels of [['Old', 'New'], ['The old one on port 5, which is no extra work', 'A new one'], ['Keep the old one, on port 5', 'Build a new one']]) {
    same.end(ask('Which store do we use?', labels).replace('Question:', 'Question Q1:'));
    assert.match(same.prompt('Q1 A'), /Q1 \("Which store do we use\?"\): A, The old one, on port 5\./, labels.join());
  }
});

test('red-first (#1808 row 221): only the Needs you section names a question on that list', t => {
  const over = '**Needs you:**\n1. **Test:** open the page.';
  for (const [why, reply] of [
    ['a status line above it', `Status: Q1: Which store do we use? is still open.\n\n${over}`],
    ['a section below it', `${over}\n\n## Notes\nQ1: Which store do we use? is still open.`],
    ['shown whole above it', `Q1: Which store do we use? A. The old one; B. A new one.\n\n${over}`],
  ]) {
    const fx = controller(t);
    fx.end(STORE);
    const said = fx.end(reply);
    assert.equal(said.outcome, 'QUESTION_DROPPED', why);
    assert.match(said.output.reason, /your Needs you list left out Q1/, why);
  }
  for (const [why, reply, asked] of [
    ['named on it', `${over}\n2. **Q1: Which store do we use?** still open.`],
    ['asked again on it without its label', `**Needs you:**\n${STORE}`],
    ['asked again in the box', over, box('Which store do we use?', ['The old one', 'A new one'])],
  ]) {
    const fx = controller(t);
    fx.end(STORE);
    assert.doesNotMatch(fx.end(reply, {}, asked || null).output?.reason || '', /left out/, why);
  }
});

test('red-first (#1808 row 222): a pick mark inside a choice changes nothing: the question is one, and is seen whole', t => {
  const choices = '\n   - **A.** Yes, close it after the merge **(my pick)**. A queued train reruns its checks.\n   - **B.** No, keep it open.';
  const fx = controller(t);
  fx.end(`1. **Question: Close the old task?**${choices}`);
  assert.deepEqual(shown(fx.end(`**Needs you:**\n1. **Question Q1: Close the old task?**${choices}`)), []);
  assert.deepEqual(shown(fx.end('**Needs you:**\n1. **Q1: Close the old task?** A. Yes, close it after the merge. A queued train reruns its checks (my pick); B. No, keep it open.')), [], 'the mark elsewhere');
  // Saved by hand with the mark in the choice, then asked without it.
  const saved = controller(t);
  saved.question(['add', '--text', 'Close the old task?', '--option', 'Yes, close it (my pick)', '--option', 'No']);
  assert.equal(saved.end(ask('Close the old task?', ['Yes, close it', 'No'])).output, null);
  assert.match(saved.list(), /^Open question Q1: [^\n]+\n$/, 'one question');
});
