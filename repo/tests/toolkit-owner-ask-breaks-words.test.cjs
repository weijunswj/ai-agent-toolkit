'use strict';

// Under an always-ask list, a near miss of an `Always ask:` line, and what was said on the open pull request this one was
// built on. The failure this prevents: a change the owner asked to see landing with nobody told. Each place where the rule
// lets one through has inputs that meet its condition as written and must still ask: a plain one, a second behind the
// first, a second one open, and its read failing. Before this rule all 39 of them landed with no ask. What reviews say is in
// toolkit-owner-ask-breaks-late.test.cjs.

const assert = require('node:assert/strict');
const test = require('node:test');

const { AskList, OwnerAsk } = require('../../skills/github-program-reconciler/scripts/owner-ask.cjs');
const { asks, at, clean, commit, ENTRY, judged, lone, PLAIN, scene } = require('./support/train-owner-scene.cjs');
const { LOGIN } = require('./support/own-account-github.cjs');

test.after(clean);

const WORD = 'Always ask: Who can sign in';
const CODE = { 'b.js': 'x\n' };
const day = number => `2026-12-${number}T00:00:00Z`;
// A verdict on #50 by `by`, written on that day of the month: `head` its commit, `edited` the day it was last edited.
const verdict = (s, state, on, { by = LOGIN, head = s.head, edited = on, tier = 'NORMAL', word = '' } = {}) => ({ ...s.verdict(50, tier, head), body: `${s.verdict(50, tier, head).body.replace('PASS', state)}${word && `\n${word}`}`,
  author: { login: by, __typename: 'User' }, authorAssociation: by === LOGIN ? 'OWNER' : 'COLLABORATOR', createdAt: day(on), updatedAt: day(edited) });

test('a pull request built on an open one asks for what was said on that one', () => {
  // #50 holds the work of #1 with no commit that merges it in, and is reviewed whole. With `between`, #3 stands between.
  const { f, heads } = scene('asking');
  const middle = commit(f, heads[1], { 'mid.js': 'x\n' });
  const tops = [heads[1], middle].map(from => commit(f, from, { 'own.js': 'x\n' }));
  const on = (set, { between = false } = {}) => {
    const s = Object.assign(scene('asking'), { reviewer: LOGIN });
    const head = tops[Number(between)];
    at(s, head, [1, 2]);
    if (between) s.open.push({ number: 3, headRefOid: middle });
    s.comments = { 50: [s.verdict(50, 'NORMAL', head)] };
    set(s);
    return s;
  };
  const fail = (s, by) => verdict(s, 'FAIL', 21, { by, head: s.heads[1] });
  assert.equal(judged(on(() => {})), null, 'nothing said on it');
  assert.equal(judged(on(s => { s.comments[1] = [{ ...s.verdict(1, 'NORMAL'), body: 'Looks fine to me.' }]; })), null, 'no review of its own: the whole was reviewed');
  assert.equal(judged(on(s => { s.bodies[2] = `${PLAIN}${WORD}\n`; })), null, 'said on an open one it does not hold');
  asks(on(s => { s.bodies[1] = `${PLAIN}${WORD}\n`; }), /#1: its description or a review marks it "Always ask: Who can sign in"/, 'its description');
  asks(on(s => { s.bodies[1] = `${PLAIN}Always ask - who can sign in\n`; }), /#1: its description or a review marks it/, 'a near miss in it');
  asks(on(s => { s.comments[1] = [verdict(s, 'PASS', 20, { head: s.heads[1], word: WORD })]; }), /#1: its description or a review marks it/, 'its review');
  asks(on(s => { s.comments[1] = [fail(s, LOGIN)]; }), /#1: no review stands at its head: its newest review failed/, 'its review failed');
  asks(on(s => { s.comments[1] = [verdict(s, 'PASS', 20, { head: s.heads[1] }), fail(s, 'teammate')]; }), /#1: no review stands at its head: teammate failed it/, 'a teammate failed it');
  asks(on(s => { s.bodies[1] = `${PLAIN}${WORD}\n`; }, { between: true }), /#1: its description or a review marks it/, 'the lowest of two under it');
  asks(on(s => { s.bodies[3] = `${PLAIN}${WORD}\n`; }, { between: true }), /#3: its description or a review marks it/, 'the one between');
  // #1 got a commit after #50 was built on it, so #50 holds its older work; and one built on #50 is not under it.
  const moved = commit(f, heads[1], { 'later.js': 'x\n' }), above = commit(f, tops[0], { 'above.js': 'x\n' });
  asks(on(s => { s.open[0].headRefOid = moved; s.bodies[1] = `${PLAIN}${WORD}\n`; }), /#1: its description or a review marks it/, 'the lower one moved on since');
  assert.equal(judged(on(s => { s.open[1].headRefOid = above; s.bodies[2] = `${PLAIN}${WORD}\n`; })), null, 'said on one built on this one');
  asks(on(s => { s.cut = 1; }), /could not tell all of what it asks for \(the review comments of #1 could not be read in full\)/, 'its comments could not be read');
  asks(on(s => { s.more = true; }), /this repository has more open pull requests than Toolkit reads/, 'the open ones could not all be read');
});

test('a line that holds "always ask" and an entry\'s own words asks for that entry, however it is put', () => {
  const list = AskList.of([{ words: 'Who can sign in', paths: ['auth/**'] }, { words: 'Prices', paths: ['prices/**'] }]);
  const entries = text => OwnerAsk.judge({ list, pulls: [{ words: list.said(text) }] }).reasons.map(reason => reason.entry);
  const X = 'Who can sign in';
  for (const text of [`Always ask you: ${X}`, `Always ask - ${X}`, `Always ask \u2013 ${X}`, `Always ask ${X}`, `Always ask before merging: ${X}`, `Please always ask: ${X}`, `Always ask list: ${X}`, `[Always ask](https://example.com/list): ${X}`,
    `Always-ask - ${X}`, 'This one, always ask about who can **sign in**.', `| Always ask | ${X} |`, `<b>Always ask</b> ${X}`, `<!-- Always ask ${X} -->`, 'Always\u200b ask who&nbsp;can sign in', `We always ask: is it safe?\nAlways ask ${X}`,
    `Please always-ask: ${X}`, `Keep it always-ask, ${X}`, `We use an always-ask list. Always ask who can sign in`, `## Always ask\n### Settings\n- ${X}\n`, `Always ask for these areas\n- ${X}`, `# Always ask\n## Always ask list\n\nNothing yet\n\n## Mine\n- ${X}`, `## Always ask\n\n- ${X}\n`, `**Always ask**\n${X}`, `<h2>Always ask</h2><ul><li>Notes</li><li>${X}</li></ul>`, `Always ask the owner before merging\n\n1. Read this\n2. ${X}`]) assert.deepEqual(entries(text), [X], JSON.stringify(text));
  assert.deepEqual(entries(`Always ask - Prices and ${X}`).sort(), ['Prices', X], 'two in one line');
  assert.deepEqual(entries(`## Always ask\n- ${X}\n- Prices\n`).sort(), ['Prices', X], 'two under one heading');
  assert.deepEqual(entries(`${WORD}\nAlways ask - Prices`).sort(), ['Prices', X], 'behind a line of the right shape');
  // Ordinary text: no entry's words, the adjective, or another heading's part.
  for (const text of ['We always ask: is it safe?', 'Always ask questions early.', 'Always ask - the lift', `It touches no entry of the always-ask list: ${X}, Prices.`, `${X} changed.`, `## Always ask\n\nNothing.\n\n## What\n\n- ${X}`, `Always asking helps. ${X}`, 'Always ask pricesmith', `Two always-ask entries stay as they are.\n- ${X}`]) {
    assert.deepEqual(entries(text), [], text);
  }
  assert.deepEqual(AskList.none().said(`Always ask - ${X}`), [], 'with no list a near miss names nothing');
  const code = lone({ files: CODE }), asSaid = said => { code.comments[50] = said(code); return code; };
  // Where they are read: the description by the merge scope, a review by the merge check, a passer-by's comment nowhere.
  asks(asSaid(s => [verdict(s, 'PASS', 20, { word: `Always ask ${X}` }), verdict(s, 'PASS', 21)]), /marks it "Always ask: Who can sign in"/, 'an earlier review');
  assert.equal(judged(asSaid(s => [verdict(s, 'PASS', 20), { ...verdict(s, 'PASS', 21, { by: 'passer-by', word: `Always ask ${X}` }), authorAssociation: 'NONE' }])), null, 'a passer-by');
  asks(Object.assign(asSaid(s => [verdict(s, 'PASS', 20)]), { body: `${PLAIN}Always ask - ${X}\n` }), /marks it "Always ask: Who can sign in"/, 'the description');
});

// Each place that finds such words, with a plain text, one behind a line that asks nothing, and one with a second entry or in
// markup; and what must stay unnamed. Red before: every text under `named` named nothing, or not the entry.
test('an entry split over two lines, "always please ask", a sentence that says the change touches one, and an entry above the ask are each named', () => {
  const X = 'Who can sign in', list = AskList.of([{ words: X, paths: ['auth/**'] }, { words: 'Prices', paths: ['prices/**'] }]);
  const named = {
    'split over two lines': ['Please always ask me first, since this changes who can\nsign in to the shop.', 'This changes who can\nsign in, so always ask first.', 'Always ask: who\ncan sign in', '- Always ask about who can\n  sign in\n', '> Always ask before who can\n> sign in changes', 'Always ask, please.\nIt changes who can\nsign in here.', 'This touches an always-ask entry: who can\nsign in'],
    '"always please ask"': [`Always please ask: ${X}`, `Always, please, ask: ${X}`, `**Always please ask** ${X}`, `## Always please ask\n- ${X}`, `Nothing here.\nAlways please ask - ${X}`, `We always please ask nobody. Always please ask: ${X}`],
    'the change touches an entry': [`This touches an always-ask entry: ${X}`, `It changes the always-ask path: ${X}`, `Touches 2 always-ask entries: Prices and ${X}`, `This touches an always-ask entry:\n\n- ${X}`, `It touches no lift. It touches an always-ask rule: ${X}`, `This changed **an always-ask entry**: ${X}`, `The pull request also touches an always-ask entry: ${X}`],
    'an entry above the ask': [`${X}\nalways ask`, `${X}\n**Always ask**`, `### ${X}\n\nAlways ask me first.`, `- ${X}\n- always ask please`, `Prices\n${X}\nAlways ask the owner`, `${X}\nPlease always ask`],
  };
  for (const [place, texts] of Object.entries(named)) for (const text of texts) assert.ok(list.said(text).includes(X), `${place}: ${JSON.stringify(text)}`);
  // A list below a bare ask is read also where the line above gave a name. Red before: only the entry above was named.
  for (const [text, both = true] of [[`## Prices\n\nAlways ask:\n\n- ${X}`], [`Prices\nAlways ask\n- ${X}`], [`## Prices\n\nPlease always ask\n\n- The lift\n- ${X}`], [`- Prices\n- **Always ask:**\n  1. ${X}`], [`## Prices\n\nAlways ask:\n\n## Notes\n\n- ${X}`, false]]) {
    assert.deepEqual([...new Set(list.said(text))].filter(Boolean).sort(), both ? ['Prices', X] : ['Prices'], JSON.stringify(text));
  }
  // What the sentence says is touched is the list, or the code that reads it, and no entry. Red before: each named one.
  for (const text of [`This changes the always-ask list reader; Prices and ${X} are its test words.`, `This changes an always-ask path check; ${X} is only a sample.`, `Changed the always-ask reader to read ${X} over two lines.`, `This touches the always-ask list, ${X} included.`,
    `It changed the always-ask rules: ${X} is one of them.`, `This changes the always-ask entry tests, ${X} among them.`, `This touches the always-ask list reader:\n- ${X}`]) assert.deepEqual(list.said(text), [], JSON.stringify(text));
  // And an entry all the same, whatever it is called or stands behind.
  const tests = AskList.of([{ words: 'Tests and checks', paths: ['tests/**'] }]);
  for (const text of ['This touches the always-ask entry tests and checks', 'It changes the always-ask path **Tests and checks**', 'This changes the always-ask list reader. It touches an always-ask entry: tests and checks', 'Touches the always-ask entries (tests and checks)', 'This changes the always-ask list reader. Always ask: tests and checks', 'It changes the always-ask list:\n\n## Always ask\n- tests and checks']) assert.ok(tests.said(text).some(words => /^tests and checks$/i.test(words)), text);
  for (const text of ['We always ask: is it safe?\n\nIt says who can.\n\nSign in works.', 'Nobody asks who can\nsign in here.', 'Always ask early. Who can help?\nSign the form in ink.', `Please ask: ${X}`, `Always please the customer. Ask: ${X}`,
    `This does not touch an always-ask entry: ${X}`, `Nothing here touches an always-ask entry: ${X}`, `No file touches the always-ask list, ${X} included.`, `It never touches the always-ask list, and ${X} stays`, `Two always-ask entries stay as they are.\n- ${X}`, `A repository can hold an always-ask list: ${X}`,
    `${X}\nWe always ask early.`, `${X} stays as it is.\n\nAlways ask questions early.`, `${X}\n\nalways ask`, `${X}\nPrices\nalways ask`]) assert.ok(!list.said(text).includes(X), JSON.stringify(text));
});

// Anybody who can comment can write such a line, so the time to read it may not grow faster than its length.
test('text of any length GitHub takes is read in time', () => {
  const list = AskList.of(ENTRY), most = 65000;
  for (const [name, text] of Object.entries({ spaces: `always${' '.repeat(most)}ask`, 'spaces before "please"': `always${' '.repeat(most)}please ask`, 'spaces after a comma': `always,${' '.repeat(most)}please ask`, '"always please" again': 'always please '.repeat(most / 14),
    'an entry touched again': 'touches an always-ask entry '.repeat(most / 28), 'a check touched again': '. Touches an always-ask entry check '.repeat(most / 35), 'spaces after what is touched': `touches an always-ask entry${' '.repeat(most)}check`, 'spaces after "touches"': `touches${' '.repeat(most)}an always-ask entry`, 'words after a bare ask': `always ask ${'please first '.repeat(most / 13)}x`,
    'a long heading over blank lines': `# ${'a '.repeat(most / 4)}${'\n'.repeat(most / 2)}always ask`, 'long lines, one below the other': `always ask ${'c '.repeat(most / 4)}\n${'d '.repeat(most / 4)}`, 'lines that ask, one below the other': 'touches an always-ask entry:\n'.repeat(most / 29), 'the word again': 'always '.repeat(most / 7), 'asks in one line': 'always ask '.repeat(most / 11), 'hyphened in one line': 'always-ask '.repeat(most / 11), 'signs before each': '- always-ask'.repeat(most / 12), headings: 'Always ask\n'.repeat(most / 11) })) {
    const from = performance.now();
    list.said(text);
    const took = performance.now() - from;
    assert.ok(took < 1500, `${name}: ${Math.round(took)} ms`);
  }
});
