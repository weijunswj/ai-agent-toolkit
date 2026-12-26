'use strict';

// The owner's steps that are not done (#1808 row 308; repo/scripts/toolkit-owner-steps.cjs). In December 2026 a step a
// controller named in one reply, a sign-in or a setting only the owner can change, was kept nowhere: the next turn end
// left it out, since the check itself said to list nothing but unanswered questions. Each test runs the turn-end check,
// its command and the prompt hook over its own temp home, checkout and transcript.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { ownerFault } = require('../scripts/toolkit-claude-hook-route.cjs');
const { ownerFormat } = require('../scripts/toolkit-owner-format.cjs');
const { SESSION, NOW, HOUR, iso } = require('./support/owed-check-fixture.cjs');
const { controller, shown } = require('./support/owner-lists-fixture.cjs');

const OTHER = '00000000-0000-4000-8000-0000000000b9';
const needs = (...items) => `**Needs you:**\n${items.map((item, index) => `${index + 1}. ${item}`).join('\n')}`;
const SIGN_IN = '**Sign in to the store:** open store.example.com and sign in.';
const SETTING = '**Turn on the setting:** open Settings, then turn on Sync.';
const SIGN_LINE = 'Waiting on you: N1: Sign in to the store: open store.example.com and sign in.';
const SETTING_LINE = 'Waiting on you: N2: Turn on the setting: open Settings, then turn on Sync.';
const FINDING = [{ code: 'TASK_IDLE', state: 'new', changed_at: iso(NOW - 5 * HOUR) }];
const listed = fx => fx.step(['list']).text;

test('red-first (#1808 row 308): a step stays in front of the owner at every turn end until it is closed', t => {
  const fx = controller(t);
  assert.deepEqual(shown(fx.end(needs(SIGN_IN))), [], 'the reply that names it shows it already');
  for (const reply of ['.', 'Working on the tests.', 'The sign-in is still open.']) {
    const result = fx.end(reply);
    assert.equal(result.outcome, 'REMINDED', reply);
    assert.deepEqual(shown(result), [SIGN_LINE], reply);
    assert.equal(ownerFault(result.output), null, 'a step the owner may be shown');
  }
  assert.deepEqual(shown(fx.end(needs('**N1: Sign in to the store:** open store.example.com and sign in.'))), [], 'named whole again');
  assert.equal(listed(fx), 'N1: Sign in to the store: open store.example.com and sign in.\n', 'and kept once');
  // The printed close line run as it stands closes nothing: its blank is Toolkit's words, not the owner's.
  for (const args of [['--answer', '<the owner\'s words>'], ['--read', '<what you read>'], ['--because', '<why it is not needed>']]) assert.match(fx.step(['close', 'N1', ...args]).text, /^Not closed: those are the words this command prints as a blank/, args.join(' '));
  assert.deepEqual(fx.step(['close', 'N1', '--answer', 'signed in']), { code: 0, text: 'Closed N1.\n' });
  assert.deepEqual(fx.end(), { outcome: 'NOTHING_OWED', output: null });
});

test('red-first (#1808 row 308): an undone step outlives an automated turn, a stop for other work, a compaction and a takeover', t => {
  const fx = controller(t);
  fx.end(needs(SIGN_IN));
  // An automated turn: a background task's note opens it, never the owner.
  fx.rows.push({ type: 'user', sessionId: SESSION, timestamp: iso(NOW), turnOrigin: 'task-notification', origin: { kind: 'task-notification', producer: 'p', runId: 'r' }, message: { role: 'user', content: 'x' } });
  assert.deepEqual(shown(fx.end()), [SIGN_LINE], 'an automated turn');

  fx.net(FINDING);
  const stop = fx.end();
  assert.equal(stop.outcome, 'BLOCK');
  assert.match(stop.output.reason, /only a question the owner has not answered and a step of theirs that is not done stay on the list, each whole and in the words they saw before\./);
  assert.match(stop.output.reason, /\n\nSteps of the owner's that are not done \(1\):\n- N1: Sign in to the store: open store\.example\.com and sign in\.\nEach stays on the Needs you list, as "\*\*N<n>: <title>:\*\* <what they do>", until it is closed\./);
  assert.deepEqual(shown(fx.end('.', { stop_hook_active: true })), [SIGN_LINE], 'the reply after the stop left it out');
  fx.net([]);

  // A compaction leaves the chat its summary alone.
  fx.rows.splice(0, fx.rows.length, { type: 'user', sessionId: SESSION, isCompactSummary: true, timestamp: iso(NOW), message: { role: 'user', content: 'The summary says nothing of a step.' } });
  fx.controller();
  assert.deepEqual(shown(fx.end()), [SIGN_LINE], 'a compaction');

  const next = { session_id: OTHER, transcript_path: path.join(fx.chat, `${OTHER}.jsonl`) };
  fs.writeFileSync(next.transcript_path, `${fx.rows.map(row => JSON.stringify({ ...row, sessionId: OTHER })).join('\n')}\n`);
  assert.deepEqual(shown(fx.end('.', next)), [SIGN_LINE], 'a takeover');
  fx.step(['close', 'N1', '--because', 'the store is gone']);
  fx.end(needs(SETTING), next);
  assert.equal(listed(fx), 'N2: Turn on the setting: open Settings, then turn on Sync.\n', 'a label is never used again');
});

test('red-first (#1808 row 308): the steps programme state holds show after a stop too, and are not kept twice', t => {
  const fx = controller(t);
  fx.net([], [{ issue: 7, kind: 'decision', pr: null, at_head: null, needs: null }]);
  assert.match(fx.end(needs('**Decide #7:** pick a store.', SIGN_IN)).output.reason, /a decision on #7/);
  assert.deepEqual(shown(fx.end('.', { stop_hook_active: true })), ['Waiting on you: a decision on #7.', SIGN_LINE]);
  assert.equal(listed(fx), 'N1: Sign in to the store: open store.example.com and sign in.\n');
  // The same words once programme state holds no such step are the controller's own.
  fx.net([]);
  fx.end(needs('**Decide #7:** pick a store.', '**N1: Sign in to the store:** open store.example.com and sign in.'));
  assert.match(listed(fx), /\nN2: Decide #7: pick a store\.\n$/);
});

test('#1808 row 308: a Needs you list that leaves an undone step out goes back once, with how to close it or put it aside', t => {
  const fx = controller(t);
  fx.end(needs(SIGN_IN));
  const dropped = fx.end(needs(SETTING));
  assert.equal(dropped.outcome, 'STEP_DROPPED');
  assert.match(dropped.output.reason, /^Toolkit owed check: your Needs you list left out N1 \("Sign in to the store"\), which is not recorded as done\. New on it: N2 \("Turn on the setting"\); if one is a second copy, close that copy with --because\. /);
  assert.match(dropped.output.reason, /step close N<n> --answer "<the owner's words>".*step wait N<n> --on "<what>"/);
  const after = fx.end(needs(SETTING), { stop_hook_active: true });
  assert.equal(after.outcome, 'ALREADY_BLOCKED');
  assert.deepEqual(shown(after), [SIGN_LINE], 'the owner still sees the one left out');
  assert.deepEqual(shown(fx.end()), [SIGN_LINE, SETTING_LINE]);
});

test('#1808 row 308: new words under a step\'s own label and title replace the old; under another label they are a step of their own, and it is said', t => {
  const fx = controller(t);
  fx.end(needs(SIGN_IN));
  assert.equal(fx.end(needs('**N1: Sign in to the store:** use the new page, store.example.com/in.')).outcome, 'NOTHING_OWED');
  assert.equal(listed(fx), 'N1: Sign in to the store: use the new page, store.example.com/in.\n');
  const other = fx.end(needs('**N1: Sign in to the store:** use the new page, store.example.com/in.', '**N1: Turn on the setting:** open Settings, then turn on Sync.'));
  assert.equal(other.outcome, 'STEP_UNCLEAR');
  assert.match(other.output.reason, /your step "Turn on the setting" carries the label N1, which is not its own: N1 is closed, or stands for other words\. It is kept as N2: name it by that label\./);
  assert.equal(listed(fx).split('\n').length, 3, 'neither took the other\'s place');
});

test('#1808 row 308: a step put aside leaves the owner\'s list, stays named to the controller, and is owed a look after a day', t => {
  const fx = controller(t);
  fx.end(needs(SIGN_IN));
  assert.deepEqual(fx.step(['wait', 'N1', '--on', 'the new page']), { code: 0, text: 'N1 is off the owner\'s list until step ready N1.\n' });
  assert.deepEqual(fx.end(), { outcome: 'NOTHING_OWED', output: null });
  assert.equal(fx.end(needs(SETTING)).outcome, 'NOTHING_OWED', 'a list without it is whole');
  fx.step(['close', 'N2', '--read', 'Sync shows as on']);
  fx.net(FINDING);
  assert.match(fx.end().output.reason, /Owner steps put aside, not for the Needs you list \(1\):\n- N1: Sign in to the store: open store\.example\.com and sign in\. \(waits on the new page\)\n/);
  fx.net([]);
  fx.deps.nowMs = NOW + 25 * HOUR;
  const due = fx.net([], [], { asOf: NOW + 25 * HOUR }).end();
  assert.equal(due.outcome, 'BLOCK');
  assert.match(due.output.reason, /Owner steps put aside for a day or more \(1\):\n- N1: Sign in to the store: [^\n]* \(waits on the new page\)\nRead whether what each waits on is there\./);
  assert.deepEqual(fx.step(['ready', 'N1']), { code: 0, text: 'N1 is on the owner\'s list again.\n' });
  assert.deepEqual(shown(fx.end()), [SIGN_LINE]);
  // Named on a list again, it is the owner's again without the command.
  fx.step(['wait', 'N1', '--on', 'the new page']);
  fx.end(needs('**N1: Sign in to the store:** open store.example.com and sign in.'));
  assert.deepEqual(shown(fx.end()), [SIGN_LINE]);
});

// What of a reply becomes a step. `kept` is the right answer, written first: the steps' own words.
const READ = [
  ['a title in bold', needs(SIGN_IN), ['Sign in to the store: open store.example.com and sign in.']],
  ['no bold', needs('Sign in to the store: open it.'), ['Sign in to the store: open it.']],
  ['a list numbered inside the bold', '**Needs you:**\n**1. Sign in:** open it.\n**2. Pay:** use the card.', ['Sign in: open it.', 'Pay: use the card.']],
  ['its lines below', needs('**Sign in:**\n   - open it;\n   - sign in.'), ['Sign in: - open it; - sign in.']],
  ['its indented paragraph after an empty line', needs('**Sign in:** open it.\n\n   Then tap Allow.'), ['Sign in: open it. Then tap Allow.']],
  ['a second item after an empty line', '**Needs you:**\n1. **Sign in:** open it.\n\n2. **Pay:** use the card.', ['Sign in: open it.', 'Pay: use the card.']],
  ['a landing notice after it', `${needs('**Sign in:** open it.')}\n\nPR 2061 landed under task auto-merge; undo with a revert PR.`, ['Sign in: open it.']],
  ['a paragraph of its own, then an item', `${needs('**Sign in:** open it.')}\n\nTwo more things.\n\n2. **Pay:** use the card.`, ['Sign in: open it. Two more things.', 'Pay: use the card.']],
  ['another list under its own heading', `${needs('**Sign in:** open it.')}\n\n**Running now:**\n1. The build of #7.`, ['Sign in: open it.']],
  ['another list under a Markdown heading', `${needs('**Sign in:** open it.')}\n\n## Running now\n1. The build of #7.`, ['Sign in: open it.']],
  ['a list in fenced code', `\`\`\`\n${needs('**Sign in:** open it.')}\n\`\`\``, []],
  ['a numbered list with no heading', '1. Built it.\n2. Tested it.', []],
  ['a question', needs(ownerFormat.questionText({ number: 1, text: 'Which store?', choices: [{ label: 'Old', reason: 'it is simpler.', recommended: true }, { label: 'New', reason: 'it is faster.' }] }).replace(/^1\. /, '')), []],
  ['a question mark with nothing to choose', needs('**Can you sign in?** Open store.example.com.'), ['Can you sign in? Open store.example.com.']],
  ['a step that names a held one inside', needs('**Decide #7 and sign in:** open it.'), ['Decide #7 and sign in: open it.']],
];
test('#1808 row 308: each numbered item of the Needs you list is a step, unless it is a question', t => {
  for (const [why, reply, kept] of READ) {
    const fx = controller(t);
    fx.end(reply);
    const steps = listed(fx);
    assert.deepEqual(steps === 'No open steps.\n' ? [] : steps.trim().split('\n').map(line => line.replace(/^N\d+: /, '')), kept, why);
  }
});

test('#1808 row 308: the command refuses what it cannot keep, and a list that cannot be read or written is said', t => {
  const fx = controller(t);
  assert.deepEqual(fx.step(['add', '--text', 'Sign in: open it.']), { code: 0, text: 'Saved as N1. Name it with that label: **N1: Sign in:**\n' });
  for (const args of [[], ['toggle'], ['close', 'N1'], ['close', 'N1', '--answer', ''], ['close', '1', '--answer', 'yes'], ['wait', 'N1'], ['ready', 'N1', 'now'], ['add', '--text', ' '], ['list', 'all']]) {
    const said = fx.step(args);
    assert.equal(said.code, 1, args.join(' '));
    assert.match(said.text, /^Usage: /, args.join(' '));
  }
  assert.deepEqual(fx.step(['close', 'N4', '--answer', 'done']), { code: 1, text: 'Not saved: no open step N4.\n' });
  assert.match(fx.step(['add', '--text', 'x'.repeat(3001)]).text, /a step is at most 3000 characters/);
  assert.match(fx.step(['wait', 'N1', '--on', 'x'.repeat(201)]).text, /in 200 characters/);
  assert.match(fx.step(['list'], fx.dir).text, /^Not saved: run this in a checkout/);

  // One too long to keep is a read to repair, never dropped in silence.
  const long = fx.end(needs('**N1: Sign in:** open it.', `**Read this:** ${'word '.repeat(620)}`));
  assert.match(long.output.reason, /this step of the owner's could not be kept in .* \(over 3000 characters\): "Read this: /);
  assert.match(long.output.reason, /one that is too long is named again in fewer words/);

  const folder = fx.folder.replace(/\.questions$/, '.steps');
  fs.writeFileSync(path.join(folder, 'N1.json'), '{');
  const damaged = controllerAgain(fx);
  assert.match(damaged.output.reason, /N1 of the owner's steps that are not done could not be read in /);
  assert.match(fx.prompt('done'), /^Toolkit owner steps: N1 could not be read and may be open too\.$/);
  assert.deepEqual(fx.step(['list']).code, 1);
});
// The next turn the owner opens, when a read listed once is due again.
function controllerAgain(fx) {
  fx.deps.nowMs = NOW + 25 * HOUR;
  fx.net([], [], { asOf: NOW + 25 * HOUR });
  return fx.end();
}

test('red-first (#1808 row 308): a message to the controller\'s chat is read beside the open steps, and no other chat is told', t => {
  const fx = controller(t);
  fx.end(needs(SIGN_IN));
  assert.match(fx.prompt('Signed in, what next?'), /^Toolkit owner steps: not done yet: N1 \("Sign in to the store: open store\.example\.com and sign in\."\)\. If the owner sent this message and says one is done, record it and run node "[^"]+toolkit-owed-check-hook\.cjs" step close N<n> --answer "<the owner's words>"/);
  assert.equal(fx.prompt('Signed in, what next?', { session: OTHER }), '');
  fx.step(['close', 'N1', '--answer', 'signed in']);
  assert.equal(fx.prompt('What next?'), '');
});

test('#1808 row 308: with many open, steps and questions both show, the rest are counted, and the lines stay under the host limit', () => {
  const { ownerLines } = require('../scripts/toolkit-claude-owner-questions.cjs');
  const step = (number, words = 'Open it.') => ({ number, title: 'x', step: `Step ${number}: ${words}` });
  const question = number => ({ number, question: `Which way ${number}?`, options: [{ letter: 'A', label: 'One' }, { letter: 'B', label: 'Two' }] });
  const range = (length, make) => Array.from({ length }, (_, index) => make(index + 1));
  const kinds = lines => ['do', 'answer'].map(kind => lines.filter(line => line.step === kind).length);
  assert.deepEqual(kinds(ownerLines(range(20, question), range(20, step))), [7, 7], 'half each, and a count');
  assert.deepEqual(kinds(ownerLines([], range(12, step))), [12, 0], 'the whole room with no questions');
  assert.deepEqual(kinds(ownerLines(range(12, question))), [0, 12]);
  const long = ownerLines(range(9, question), range(30, number => step(number, 'word '.repeat(195))));
  assert.ok(Buffer.byteLength(long.map(line => line.text).join('\n')) < 10000);
  assert.equal(kinds(long)[1], 9, 'long steps never crowd the questions out');
  const own = long.filter(line => line.step === 'do').map(line => line.text);
  assert.match(own.at(-1), /^Waiting on you: \d+ more of your own steps; the controller lists them\.$/);
  assert.equal(Number(/\d+/.exec(own.at(-1))[0]) + own.length - 1, 30, 'every one is shown or counted');
});

// The break list: every place that lets a step go unkept, takes two as one, or leaves one unshown, each with inputs that
// meet its condition as coded and must still be kept, held apart or shown. The right answer was written before the run.
const keeps = (...items) => fx => { fx.end(needs(...items)); return listed(fx).trim().replace(/N\d+: /g, '').split('\n').join(' | '); };
const two = (first, second) => fx => { fx.end(needs(first)); fx.end(needs(second), { stop_hook_active: true }); return listed(fx).trim().split('\n').length; };
const CHOICE = ownerFormat.questionText({ number: 1, text: 'Which store?', choices: [{ label: 'Old', reason: 'it is simpler.', recommended: true }, { label: 'New', reason: 'it is faster.' }] }).replace(/^1\. /, '');
const BREAKS = {
  'an item is left to another check (stepsIn, toolkit-owner-steps.cjs)': [
    ['a step behind a question', keeps(CHOICE, SIGN_IN), 'Sign in to the store: open store.example.com and sign in.'],
    ['a step asked with a question mark', keeps('Can you turn on Sync in Settings?'), 'Can you turn on Sync in Settings?'],
    ['a step that starts an app, not a gate', keeps('**Start the app:** open it, then sign in.'), 'Start the app: open it, then sign in.'],
    ['a step for another task than the held one', fx => { fx.net([], [{ issue: 7, kind: 'uat', pr: 9, at_head: null, needs: null }]); return keeps('**Test #8:** run it.')(fx); }, 'Test #8: run it.'],
    ['a held title when the held steps could not be read', fx => { fx.net([], null); return keeps('**Test #7:** run it.')(fx); }, 'Test #7: run it.'],
    ['a second step behind a held one', fx => { fx.net([], [{ issue: 7, kind: 'uat', pr: 9, at_head: null, needs: null }]); return keeps('**Test #7:** run it.', SIGN_IN)(fx); }, 'Sign in to the store: open store.example.com and sign in.'],
  ],
  'two steps are taken as one (keptAs, toolkit-owner-steps.cjs)': [
    ['another amount', two('Pay $5 to the store.', 'Pay $50 to the store.'), 2],
    ['the opposite', two('Turn on Sync.', 'Turn off Sync.'), 2],
    ['the same title and other words, with no label', two('**Sign in:** open a.example.com.', '**Sign in:** open b.example.com.'), 2],
    ['the label of a closed one', fx => { fx.end(needs(SIGN_IN)); fx.step(['close', 'N1', '--answer', 'done']); fx.end(needs('**N1: Sign in to the store:** open it again.')); return listed(fx); }, 'N2: Sign in to the store: open it again.\n'],
    ['a sign in the words', two('Open C.', 'Open C++.'), 2],
    ['the same words in one list', keeps('Turn on Sync.', 'Turn on Sync.'), 'Turn on Sync.'],
  ],
  'part of a list is not read (needsYouLists, toolkit-needs-you-list.cjs)': [
    ['an item on the heading\'s own line', fx => { fx.end('**Needs you:** 1. **Sign in:** open it.'); return listed(fx); }, 'N1: Sign in: open it.\n'],
    ['a second Needs you list', fx => { fx.end(`${needs('**Sign in:** open it.')}\n\n## Notes\n\n${needs('**Pay:** use the card.')}`); return listed(fx); }, 'N1: Sign in: open it.\nN2: Pay: use the card.\n'],
    ['numbers with a bracket', fx => { fx.end('**Needs you:**\n1) **Sign in:** open it.\n2) **Pay:** use the card.'); return listed(fx); }, 'N1: Sign in: open it.\nN2: Pay: use the card.\n'],
    ['code between two items', fx => { fx.end('**Needs you:**\n1. **Sign in:** open it.\n\n```\n1. x\n```\n\n2. **Pay:** use the card.'); return listed(fx); }, 'N1: Sign in: open it. `1. x`\nN2: Pay: use the card.\n'],
    ['a bold line inside an item', fx => { fx.end('**Needs you:**\n1. **Sign in:** open it.\n**Careful:**\n2. **Pay:** use the card.'); return listed(fx); }, 'N1: Sign in: open it. Careful:\nN2: Pay: use the card.\n'],
  ],
  'a step is not shown at a turn end (atTurnEnd, ownerLines, wait)': [
    ['named in prose only', fx => { fx.end(needs(SIGN_IN)); return shown(fx.end('N1: Sign in to the store: open store.example.com and sign in.')).length; }, 1],
    ['named inside fenced code', fx => { fx.end(needs(SIGN_IN)); return shown(fx.end(`\`\`\`\n${needs(SIGN_IN)}\n\`\`\``)).length; }, 1],
    ['one of two named', fx => { fx.end(needs(SIGN_IN, SETTING)); return shown(fx.end(needs('**N2: Turn on the setting:** open Settings, then turn on Sync.'), { stop_hook_active: true })).join(); }, SIGN_LINE],
    ['its file could not be read, beside one that could', fx => { fx.end(needs(SIGN_IN, SETTING)); fs.writeFileSync(path.join(fx.folder.replace(/\.questions$/, '.steps'), 'N1.json'), '{'); const end = fx.end(); return `${/N1 of the owner's steps that are not done could not be read/.test(end.output.reason)}`; }, 'true'],
    ['put aside, and closed under another number', fx => { fx.end(needs(SIGN_IN, SETTING)); fx.step(['wait', 'N1', '--on', 'x']); fx.step(['close', 'N2', '--answer', 'done']); return listed(fx); }, 'N1: Sign in to the store: open store.example.com and sign in. (waits on x)\n'],
  ],
};
for (const [place, inputs] of Object.entries(BREAKS)) for (const [what, run, right] of inputs) test(`#1808 row 308 break list, ${place}: ${what}`, t => assert.deepEqual(run(controller(t)), right));
