'use strict';

// Each place where the always-ask rule lets a change through, skips one or takes two as the same, with inputs that
// meet its condition as written and must still ask: a plain one, a second ask behind the first, a second one open, and
// its read failing. The failure this prevents: a listed change landing unseen through one of the rule's exceptions.
// Judged by the merge hold itself; both hosts give one answer (support/owner-ask-matrix.cjs), so one is run here.
// Here: what the list covers. What the reviews say is in toolkit-owner-ask-breaks-reviews.test.cjs.

const assert = require('node:assert/strict');
const test = require('node:test');

const { AskList, OwnerAsk, askedWords } = require('../../skills/github-program-reconciler/scripts/owner-ask.cjs');
const { asks, clean, ENTRY, judged, lone, PLAIN, PROGRAMME, programme, STAMPED, stamped } = require('./support/train-owner-scene.cjs');

test.after(clean);

const WORD = 'Always ask: Who can sign in';
const RAISE = { min_toolkit: '3.0.0' };

test('no list, or no entry over a path: what still asks', () => {
  const login = { 'auth/login.ts': 'one\n' };
  asks(lone({ base: login, edit: git => git('mv', 'auth/login.ts', 'signin.ts') }), /touches "Who can sign in".*auth\/login\.ts is now signin\.ts, which no entry covers: update the list next/, 'a listed file renamed out of its entry');
  asks(lone({ value: [{ words: 'Who can sign in', paths: ['auth/**'] }], base: login, edit: git => git('rm', '--quiet', 'auth/login.ts') }), /the entry covers no file any more once this lands: update the list next/, 'the entry\'s last file deleted');
  asks(lone({ base: login, edit: git => git('update-index', '--chmod=+x', 'auth/login.ts') }), /touches "Who can sign in"/, 'only its mode changed');
  asks(lone({ files: { 'Auth/na\u00efve.ts': 'x\n' } }), /touches "Who can sign in" on the always-ask list \(a file with an unusual name\)/, 'another letter case, and a name outside ASCII');
  // The default branch's list decides, never the pull request's own copy, nor a folder that is behind.
  asks(lone({ files: { [PROGRAMME]: programme([{ words: 'Prices', paths: ['prices/**'] }]), 'auth/login.ts': 'x\n' } }), /touches "Who can sign in"/, 'the list edited beside a listed change');
  asks(lone({ edit: git => git('rm', '--quiet', PROGRAMME) }), /\.github\/toolkit-programme\.json/, 'the programme file deleted');
  asks(lone({ value: '{"task_prs":{"auto_merge":"after-gates"},"ask_owner":[]}\n' }), /could not be read: it names an always-ask list somewhere other than task_prs\.ask_owner/, 'the list in the wrong place');
});

test('a change of version stamps alone, or of min_toolkit alone: what still asks', () => {
  // setup.json holds a version stamp from the start; the stamp alone is no change to it.
  assert.equal(judged(lone({ files: { [STAMPED]: stamped('1.0.1') } })), null, 'the stamp alone');
  asks(lone({ files: { [STAMPED]: stamped('1.0.1', 'off') } }), /touches "Who can sign in"/, 'a stamp and another line');
  asks(lone({ files: { [STAMPED]: stamped('1.0.1') }, edit: git => git('update-index', '--chmod=+x', STAMPED) }), /touches "Who can sign in"/, 'a stamp, and the file made runnable');
  asks(lone({ files: { [STAMPED]: stamped('1.0.1') }, body: `${PLAIN}${WORD}\n` }), /marks it "Always ask: Who can sign in"/, 'a stamp, with a word');
  asks(lone({ files: { [STAMPED]: stamped('1.0.1'), 'auth/login.ts': 'x\n' } }), /touches "Who can sign in" on the always-ask list \(auth\/login\.ts\)/, 'a stamp beside another listed file');
  asks(lone({ files: { 'auth/version.json': stamped('1.0.0') } }), /touches "Who can sign in"/, 'a new listed file that holds only a stamp');
  const raise = (extra = {}, over = {}) => lone({ extra: RAISE, files: { [PROGRAMME]: programme(over.next || ENTRY, { min_toolkit: '3.1.0' }), ...extra }, ...over });
  assert.equal(judged(raise()), null, 'the raise alone lands as before');
  asks(raise({}, { next: [{ words: 'Prices', paths: ['prices/**'] }] }), /\.github\/toolkit-programme\.json/, 'a raise that also edits the list');
  asks(raise({ 'auth/login.ts': 'x\n' }), /touches "Who can sign in"/, 'a raise beside a listed file');
  asks(raise({}, { body: `${PLAIN}${WORD}\n` }), /marks it "Always ask: Who can sign in"/, 'a raise whose description has a word');
  asks(raise({}, { said: s => [{ ...s.verdict(50, 'RISKY', s.head), body: `${s.verdict(50, 'RISKY', s.head).body}\n${WORD}` }] }), /marks it "Always ask: Who can sign in"/, 'a raise whose review has a word');
});

test('text that says nothing of a list, or holds no line: what must still be read', () => {
  const unread = { 'at the top': '{"ask_owner":[]}', 'another letter case': '{"task_prs":{"Ask_Owner":[]}}', 'a dash': '{"task_prs":{"ask-owner":[]}}', 'one word': '{"task_prs":{"askOwner":[]}}',
    'escaped, elsewhere': '{"\\u0061sk_owner":[]}', 'beside a task_prs that is no object': '{"task_prs":null,"ask_owner":[]}' };
  for (const [name, text] of Object.entries(unread)) assert.equal(AskList.read(text).rule, 'unread', name);
  const rule = AskList.of(ENTRY);
  for (const line of [`<b>Always ask:</b> Who can sign in`, `<p>${WORD}</p>`, `&nbsp;${WORD}`, `\u{1F512} ${WORD}`, `- \u2022 ${WORD}`, `(${WORD})`, 'Always ask\uFF1A Who can sign in', `2) ${WORD}`]) {
    assert.equal(OwnerAsk.judge({ list: rule, pulls: [{ words: askedWords(`Text.\n${line}\n`) }] }).asks, true, line);
  }
  // Two entries whose words differ only in how they are written are one entry, so neither can hide the other.
  for (const words of ['who can SIGN in', 'Who can sign in.', 'Who  can sign in', '*Who can sign in*']) assert.equal(AskList.of([ENTRY[0], { words, paths: ['b'] }]).rule, 'unread', words);
});
