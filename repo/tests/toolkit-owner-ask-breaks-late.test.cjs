'use strict';

// Under an always-ask list, a review that failed and is easy to miss: a teammate's, after our own passed or on a change that
// needs no review. The failure this prevents: such a change landing with nobody told. Each place where the rule lets one
// through has inputs that meet its condition as written and must still ask: a plain one, a second behind the first, a second
// one open, and its read failing. Before this rule all 24 of them landed with no ask. Judged by the merge hold itself; both
// hosts give one answer (support/owner-ask-matrix.cjs), so one is run here.

const assert = require('node:assert/strict');
const test = require('node:test');

const { AskList, OwnerAsk } = require('../../skills/github-program-reconciler/scripts/owner-ask.cjs');
const { OwnAccount } = require('../../skills/github-program-reconciler/scripts/own-account.cjs');
const { asks, clean, ENTRY, judged, lone, PLAIN, PROGRAMME, programme, scene } = require('./support/train-owner-scene.cjs');
const { READERS: { land } } = require('./support/owner-ask-readers.cjs');
const { LOGIN } = require('./support/own-account-github.cjs');

test.after(clean);

const CODE = { 'b.js': 'x\n' };
const day = number => `2026-12-${number}T00:00:00Z`;
// A verdict on #50 by `by`, written on that day of the month: `head` its commit, `edited` the day it was last edited.
const verdict = (s, state, on, { by = LOGIN, head = s.head, edited = on, tier = 'NORMAL', word = '' } = {}) => ({ ...s.verdict(50, tier, head), body: `${s.verdict(50, tier, head).body.replace('PASS', state)}${word && `\n${word}`}`,
  author: { login: by, __typename: 'User' }, authorAssociation: by === LOGIN ? 'OWNER' : 'COLLABORATOR', createdAt: day(on), updatedAt: day(edited) });
const mate = (s, state, on, more = {}) => verdict(s, state, on, { by: 'teammate', ...more });
// The pull request of scene `s`, with those verdicts on it.
const on = (s, said) => { s.comments[50] = said(s); return s; };
const LATER = /no review stands at its head: teammate failed it at [0-9a-f]{7}, and no later review answers that/;

test('a review a teammate failed after our own passed asks the owner, whatever the change is', () => {
  const passed = s => verdict(s, 'PASS', 20);
  const code = lone({ files: CODE });
  asks(on(code, s => [passed(s), mate(s, 'FAIL', 21)]), LATER, 'failed at that head after our PASS');
  asks(on(code, s => [passed(s), mate(s, 'FAIL', 20)]), LATER, 'at the same moment');
  asks(on(code, s => [passed(s), mate(s, 'FAIL', 19, { edited: 21 })]), LATER, 'an earlier one edited after our PASS');
  asks(on(code, s => [{ ...passed(s), updatedAt: day(23) }, mate(s, 'FAIL', 21)]), LATER, 'our PASS edited after it, written before');
  asks(on(code, s => [mate(s, 'PASS', 19), passed(s), mate(s, 'FAIL', 21), verdict(s, 'PASS', 22, { by: 'example-builder' })]), LATER, 'a third account passed it since');
  asks(on(code, s => [passed(s), mate(s, 'FAIL', 21), verdict(s, 'PASS', 22, { head: s.main })]), LATER, 'our later PASS is of another commit');
  asks(on(code, s => [passed(s), mate(s, 'FAIL', 21, { head: s.main })]), LATER, 'it names an earlier commit, after our PASS');
  asks(on(code, s => [passed(s), mate(s, 'FAIL', 21), mate(s, 'PASS', 22), verdict(s, 'FAIL', 21, { by: 'second-mate' })]), /second-mate failed it/, 'one answered, a second one open');
  const s = on(code, scene => [passed(scene), { ...mate(scene, 'FAIL', 21), authorAssociation: 'NONE' }]);
  s.permission = { status: 200, json: { permission: 'write', user: { login: 'teammate' } } };
  asks(s, LATER, 'one GitHub shows as an outsider, who can write here');
  const outside = (scene, state, on, by = 'teammate') => ({ ...verdict(scene, state, on, { by }), authorAssociation: 'NONE' });
  asks(on(code, scene => [passed(scene), outside(scene, 'FAIL', 21, 'teammate'), verdict(scene, 'PASS', 22, { head: scene.main })]), LATER, 'the same behind our PASS of another commit');
  s.permission = { status: 200, json: { permission: 'read', user: { login: 'passer-by' } } };
  asks(on(code, scene => [passed(scene), outside(scene, 'FAIL', 21, 'passer-by'), mate(scene, 'FAIL', 21)]), LATER, 'a passer-by\'s first, a teammate\'s behind it');
  on(code, scene => [passed(scene), outside(scene, 'FAIL', 21)]);
  s.permission = { status: 502, json: null };
  asks(s, /Whether the author of .* can write to this repository could not be read/, 'whether they can write here could not be read');
  // What answers it, and who says nothing for this repository.
  s.permission = null;
  assert.equal(judged(s), null, 'a passer-by');
  for (const [name, said] of Object.entries({
    'our later PASS': [t => mate(t, 'FAIL', 19), passed], 'our later PASS, of a later commit': [t => mate(t, 'FAIL', 19, { head: t.main }), passed],
    'their own later PASS': [passed, t => mate(t, 'FAIL', 21), t => mate(t, 'PASS', 22)], 'their PASS alone beside ours': [passed, t => mate(t, 'PASS', 21)],
  })) assert.equal(judged(on(code, t => said.map(make => make(t)))), null, name);
  asks(lone({ files: { 'notes.md': 'words\n' }, said: t => [mate(t, 'FAIL', 21, { tier: 'LIGHT' })] }), LATER, 'a LIGHT change, which needs no review');
});

test('the train check, land and the programme page read a teammate\'s failed review the same way', () => {
  const s = Object.assign(scene('asking'), { reviewer: LOGIN });
  assert.equal(judged(s), null, 'as built');
  s.comments[1] = [s.verdict(1, 'NORMAL'), mate(s, 'FAIL', 21, { head: s.heads[1] })];
  asks(s, /#1: no review stands at its head: teammate failed it/, 'a member');
  assert.match(land(s).text, /teammate failed it/, 'land, a member');
  Object.assign(s, { comments: { 50: [mate(s, 'FAIL', 21, { head: s.head })] } });
  asks(s, /list: no review stands at its head: teammate failed it/, 'the train itself');
  assert.match(land(s).text, /teammate failed it/, 'land, the train itself');
  const list = AskList.of(ENTRY), account = OwnAccount.of(LOGIN), head = 'a'.repeat(40);
  const rest = (state, by, on) => ({ body: `Toolkit-G2: ${state} ${head} tier=NORMAL`, user: { login: by, type: 'User' }, author_association: 'COLLABORATOR', created_at: day(on), updated_at: day(on) });
  const page = (comments, more = {}) => OwnerAsk.judge({ list, pulls: [OwnerAsk.fromListing({ list, head, account, light: () => false, carries: () => 'unknown', pull: { files: ['b.js'], files_whole: true, body: PLAIN, comments }, ...more })] }).lines.join();
  assert.equal(page([rest('PASS', LOGIN, 20)]), '');
  assert.match(page([rest('PASS', LOGIN, 20), rest('FAIL', 'teammate', 21)]), /teammate failed it/);
  assert.match(page([rest('FAIL', 'teammate', 21)], { light: () => true }), /teammate failed it/, 'a LIGHT change');
  assert.match(page([rest('FAIL', 'teammate', 21)], { train: true }), /teammate failed it/, 'a train\'s own');
  assert.equal(page([rest('FAIL', 'teammate', 19), rest('PASS', LOGIN, 20)]), '');
});

test('a min_toolkit raise alone needs no review, but one that failed holds it', () => {
  const raised = lone({ extra: { min_toolkit: '3.0.0' }, files: { [PROGRAMME]: programme(ENTRY, { min_toolkit: '3.1.0' }) } }), raise = said => on(raised, said);
  assert.equal(judged(raise(() => [])), null, 'no review');
  assert.equal(judged(raise(s => [verdict(s, 'FAIL', 20), verdict(s, 'PASS', 21)])), null, 'reviewed again and passed');
  asks(raise(s => [verdict(s, 'FAIL', 20)]), /its newest review failed/, 'our own failed');
  asks(raise(s => [verdict(s, 'FAIL', 20, { head: s.main })]), /its newest review failed/, 'our own failed at an earlier commit');
  asks(raise(s => [verdict(s, 'PASS', 20), verdict(s, 'FAIL', 21)]), /its newest review failed/, 'failed after it passed');
  asks(raise(s => [verdict(s, 'PASS', 20), mate(s, 'FAIL', 21)]), LATER, 'a teammate failed it');
});
