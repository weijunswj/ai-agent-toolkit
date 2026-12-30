'use strict';

// Under an always-ask list, what was said on an open pull request that this landing, or a member of this train, was built on
// (toolkit-train-owner.cjs): also where that one was rebased or squashed since, moved on, or has a newest commit this folder
// lacks. The failure this prevents: its work landing with nobody told what was asked of it. Each place that takes such a one as
// not below this landing has inputs that meet its condition as written and must still ask: a plain one, a second reason, a
// second one open, and its read failing. Red before: every row under "rebased since" and "not in this folder" went through, and
// so did the train's. One in full below, or one that only moved on: toolkit-owner-ask-breaks-words.test.cjs.

const assert = require('node:assert/strict');
const test = require('node:test');

const { asks, at, clean, commit, judged, PLAIN, scene } = require('./support/train-owner-scene.cjs');
const { READERS: { land } } = require('./support/owner-ask-readers.cjs');
const { LOGIN } = require('./support/own-account-github.cjs');

test.after(clean);

const MARKED = `${PLAIN}Always ask: Who can sign in\n`;
const SAID = /#(\d+): its description or a review marks it "Always ask: Who can sign in"/;
const GONE = 'f'.repeat(40);
const failed = (s, number, head, by = LOGIN) => ({ ...s.verdict(number, 'NORMAL', head), body: s.verdict(number, 'NORMAL', head).body.replace('PASS', 'FAIL'), author: { login: by, __typename: 'User' }, authorAssociation: by === LOGIN ? 'OWNER' : 'COLLABORATOR' });

test('a pull request built on one that was rebased since asks for what was said on that one', () => {
  // #50 holds the work of #1 (b.js) with no commit that merges it in, and is reviewed whole.
  const { f, heads, base } = scene('asking');
  const top = commit(f, heads[1], { 'own.js': 'x\n', 'logo.png': 'a\0b' });
  const moved = commit(f, base, { 'later.js': 'x\n' });
  const redone = commit(f, moved, { 'b.js': 'change 1\n' });
  const on = (lower, set = () => {}) => {
    const s = Object.assign(scene('asking'), { reviewer: LOGIN });
    at(s, top, []);
    s.open.unshift(...Object.entries(lower).map(([number, headRefOid]) => ({ number: Number(number), headRefOid })));
    s.comments = { 50: [s.verdict(50, 'NORMAL', top)] };
    s.bodies = { 1: MARKED };
    set(s);
    return s;
  };
  asks(on({ 1: redone }), SAID, 'on newer work of the default branch');
  asks(on({ 1: commit(f, base, { 'b.js': 'change 1\n', 'more.js': 'x\n' }) }), SAID, 'squashed with more work');
  asks(on({ 1: commit(f, base, { 'logo.png': 'a\0b' }) }), SAID, 'a file that is not text');
  asks(on({ 1: redone }, s => { s.bodies = {}; s.comments[1] = [failed(s, 1, redone, 'teammate')]; }), /#1: no review stands at its head: teammate failed it/, 'nothing marked, and a teammate failed it');
  asks(on({ 2: redone, 1: redone }), SAID, 'a second one open, unmarked');
  asks(on({ 1: redone }, s => { s.cut = 1; }), /could not tell all of what it asks for \(the review comments of #1 could not be read in full\)/, 'its comments could not be read');
  // Not below it: nothing it asks for lands here.
  assert.equal(judged(on({ 1: redone }, s => { s.bodies = {}; })), null, 'nothing said on it');
  assert.equal(judged(on({ 1: commit(f, base, { 'b.js': 'another change\n' }) })), null, 'another change to the same file');
  assert.equal(judged(on({ 1: moved })), null, 'another file');
});

test('one whose newest commit is not in this folder is named as not read, with the step that gets it, where it has something to say', () => {
  const { f, heads } = scene('asking');
  const top = commit(f, heads[1], { 'own.js': 'x\n' });
  const on = set => { const s = Object.assign(scene('asking'), { reviewer: LOGIN }); at(s, top, [2]); s.open.unshift({ number: 1, headRefOid: GONE }); s.comments = { 50: [s.verdict(50, 'NORMAL', top)], 1: [] }; set(s); return s; };
  const unread = why => new RegExp(`run git fetch origin pull/1/head, then run this merge again[\\s\\S]*#1: ${why}, and whether its work lands here could not be read: its newest commit fffffff is not in this folder`);
  const MARK = 'its description or a review has an "Always ask:" line';
  asks(on(s => { s.bodies = { 1: MARKED }; }), unread(MARK), 'marked');
  asks(on(s => { s.comments[1] = [{ ...s.verdict(1, 'NORMAL', GONE), body: `${s.verdict(1, 'NORMAL', GONE).body}\nAlways ask: Who can sign in` }]; }), unread(MARK), 'marked in a review');
  asks(on(s => { s.comments[1] = [failed(s, 1, GONE)]; }), unread('no review stands at its head: its newest review failed'), 'its review failed');
  asks(on(s => { s.bodies = { 2: MARKED }; s.open.push({ number: 3, headRefOid: 'e'.repeat(40) }); s.bodies[3] = MARKED; }), /#3: its description or a review has an "Always ask:" line, and whether/, 'a second one, the first with nothing to say');
  assert.equal(judged(on(() => {})), null, 'nothing said on it');
});

test('a train asks for what was said on an open one its member was built on, in the merge check and in land', () => {
  // #1 was built on #3, which has moved on since and is no member of the train.
  const s = Object.assign(scene('stacked'), { reviewer: LOGIN });
  const moved = commit(s.f, s.lower, { 'later.js': 'x\n' }), above = commit(s.f, s.heads[1], { 'above.js': 'x\n' });
  const set = (head, bodies = { 3: MARKED }) => { s.heads[3] = head; Object.assign(s, { bodies, comments: { 3: [] } }); };
  const said = name => { asks(s, /#3: its description or a review marks it "Always ask: Who can sign in"/, name); const answer = land(s); assert.deepEqual([answer.silent, /#3: its description or a review marks it/.test(answer.text)], [false, true], `${name}, land: ${answer.text}`); };
  set(moved);
  said('it moved on');
  set(commit(s.f, s.base, { 'low.js': 'low\n', 'more.js': 'x\n' }));
  said('it was rebased');
  set(GONE);
  asks(s, /#3: .*whether its work lands here could not be read/, 'not in this folder');
  // Nothing marked below it, or marked on one that is built on a member.
  for (const [name, head, bodies] of [['nothing said on it', moved, {}], ['built on a member', above, { 3: MARKED }]]) {
    set(head, bodies);
    assert.equal(judged(s), null, name);
    const answer = land(s);
    assert.equal(answer.silent, true, `${name}, land: ${answer.text}`);
  }
});
