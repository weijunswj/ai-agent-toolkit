'use strict';

// Each place where the always-ask rule lets a change through, skips one or takes two as the same, with inputs that
// meet its condition as written and must still ask: a plain one, a second ask behind the first, a second one open, and
// its read failing. The failure this prevents: a listed change landing unseen through one of the rule's exceptions.
// Judged by the merge hold itself; both hosts give one answer (support/owner-ask-matrix.cjs), so one is run here.
// Here: what the reviews say and what cannot be read. What the list covers is in toolkit-owner-ask-breaks.test.cjs.

const assert = require('node:assert/strict');
const test = require('node:test');

const { asks, clean, judged, list, lone, TIERS } = require('./support/train-owner-scene.cjs');

test.after(clean);

const WORD = 'Always ask: Who can sign in';

test('a LIGHT change needs no review: what still asks', () => {
  const notes = { 'notes.md': 'words\n' };
  const none = () => [];
  assert.equal(judged(lone({ files: notes, said: none })), null, 'LIGHT, no review');
  asks(lone({ files: notes, said: s => [{ ...s.verdict(50, 'LIGHT', s.head), body: s.verdict(50, 'LIGHT', s.head).body.replace('PASS', 'FAIL') }] }), /no review stands at its head/, 'its review failed');
  asks(lone({ files: { ...notes, 'b.js': 'x\n' }, said: none }), /no review stands at its head/, 'a NORMAL file beside it');
  asks(lone({ files: { 'auth/notes.md': 'words\n' }, said: none }), /touches "Who can sign in"/, 'a listed LIGHT file');
  asks(lone({ files: { ...notes, 'tool.cjs': 'x\n', [TIERS]: JSON.stringify({ schema: 'toolkit-risk-tiers/v1', risky: [], normal: [], light: ['**'] }) }, said: none }), /no review stands at its head/, 'its own tier list calls everything LIGHT');
  asks(lone({ base: { [TIERS]: list(['**/*.md']) }, files: notes, said: none }), /no review stands at its head/, 'the repository calls it RISKY');
});

test('a word in a review counts whatever came after it, and only a writer\'s', () => {
  const word = (s, extra = {}) => ({ ...s.verdict(50, 'NORMAL', s.head), body: `${s.verdict(50, 'NORMAL', s.head).body}\n${WORD}`, ...extra });
  const later = s => ({ ...s.verdict(50, 'NORMAL', s.head), createdAt: '2026-12-18T00:00:00Z', updatedAt: '2026-12-18T00:00:00Z' });
  const files = { 'b.js': 'x\n' };
  const marked = /marks it "Always ask: Who can sign in"/;
  asks(lone({ files, said: s => [word(s)] }), marked, 'in the verdict, the description without it');
  asks(lone({ files, said: s => [word(s), later(s)] }), marked, 'a later verdict leaves it out');
  asks(lone({ files, said: s => [{ ...word(s), body: word(s).body.replace(s.head, s.main) }, later(s)] }), marked, 'said at an earlier commit');
  asks(lone({ files, said: s => [{ ...word(s), body: word(s).body.replace('Who can sign in', 'the lift') }, later(s)] }), /names no entry of the always-ask list/, 'words that name no entry');
  const s = lone({ files, said: scene => [word(scene, { author: { login: 'teammate', __typename: 'User' }, authorAssociation: 'COLLABORATOR' }), later(scene)] });
  s.permission = { status: 200, json: { permission: 'write', user: { login: 'teammate' } } };
  asks(s, marked, 'a teammate who can write here');
  // An account that cannot write here says nothing for this repository.
  s.permission = null;
  s.comments[50] = [{ ...word(s, { author: { login: 'passer-by', __typename: 'User' }, authorAssociation: 'NONE' }) }, later(s)];
  assert.equal(judged(s), null, 'a passer-by');
});

test('a read that fails asks, names what it was and never blames the change', t => {
  const failing = (match, answer) => {
    const s = lone({ files: { 'b.js': 'x\n' } });
    const { transport } = s;
    return [s, { transport: { request: (method, endpoint, ...rest) => (match.test(endpoint) ? answer() : transport.request(method, endpoint, ...rest)) } }];
  };
  for (const [name, match, expected] of [['its comments', /^graphql$/, /could not tell all of what it asks for \(GitHub did not answer the read of its members\)/], ['the default branch', /\/commits\?per_page=1$/, /GitHub did not say where the default branch is/]]) {
    const [s, options] = failing(match, () => ({ status: 502, json: null }));
    const text = judged(s, { options });
    assert.match(text || 'the merge went through', expected, name);
    assert.match(text, /run this merge again/, name);
  }
  assert.match(judged(lone({ files: { 'b.js': 'x\n' } }), { options: { reviews: null } }) || 'the merge went through', /Toolkit was not given its reader of reviews here/, 'a caller that gives no reader');
  // The call's own time used up before each read it makes: it says so, and never that GitHub or the change is at fault.
  const start = globalThis.performance.now();
  let now = start;
  t.mock.method(globalThis.performance, 'now', () => now);
  const s = lone({ files: { 'b.js': 'x\n' } });
  const { transport } = s;
  const run = stop => {
    const reads = [];
    now = start;
    const slow = { request: (method, endpoint, ...rest) => { const answer = transport.request(method, endpoint, ...rest); if (reads.push(endpoint) === stop) now += 10 * 60 * 1000; return answer; } };
    return { text: judged(s, { options: { transport: slow, deadline: start + 5 * 60 * 1000 } }), reads };
  };
  const { text: whole, reads } = run(0);
  assert.equal(whole, null, 'with time left it lands');
  assert.ok(reads.includes('graphql') && reads.includes('user'), reads.join(', '));
  for (let stop = 1; stop < reads.length; stop += 1) {
    const { text } = run(stop);
    assert.match(text || 'the merge went through', /ran out of its own time/, reads[stop]);
    assert.doesNotMatch(text, /GitHub did not answer|get the review it needs|no review stands/, reads[stop]);
  }
});
