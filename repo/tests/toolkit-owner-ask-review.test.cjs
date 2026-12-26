'use strict';

// Under an always-ask list no tier asks by itself, so a train member, or a pull request that lands alone, goes
// through with no card only when a review stands at the very head that lands. The failure this prevents: RISKY work
// nobody reviewed, or whose review failed, or with commits added after its review, landing unseen on the owner's
// standing answer. Every merge here is judged by the merge hold's own final pass on both hosts.

const test = require('node:test');

const { scene, listed, commit, waits, lands, at, clean } = require('./support/train-owner-scene.cjs');

test.after(clean);

const LIST = [{ words: 'Who can sign in', paths: ['auth/**'] }];

test('a RISKY member asks unless a review stands at the head it boarded at', () => {
  const s = listed(scene('risky'), LIST);
  lands(s, 'reviewed and nothing listed');
  s.comments[2] = [{ ...s.verdict(2, 'RISKY'), body: 'Looks fine to me.' }];
  waits(s, /example\/repo#50 needs the user's typed approval under this repository's always-ask list: #2: no review stands at its head: no review verdict comment for its head/, 'no review');
  s.comments[2] = [s.verdict(2, 'RISKY'), { ...s.verdict(2, 'RISKY'), body: s.verdict(2, 'RISKY').body.replace('PASS', 'FAIL'), updatedAt: '2026-12-17T00:00:00Z' }];
  waits(s, /#2: no review stands at its head: its newest verdict for [0-9a-f]{12} is FAIL/, 'the newest verdict failed');
  // A PASS at another commit, and GitHub not saying what changed since.
  s.comments[2] = [s.verdict(2, 'RISKY', s.f.main)];
  waits(s, /#2: no review stands at its head: no review verdict comment for its head [0-9a-f]+; its PASS at [0-9a-f]+ does not carry to it \(the commits since could not be read in full\): it needs a delta review/, 'commits GitHub does not have');
  const { transport } = s;
  s.transport = { request: (method, endpoint, ...rest) => (/\/compare\//.test(endpoint) ? { status: 502, json: null } : transport.request(method, endpoint, ...rest)) };
  try { waits(s, /could not tell all of what it asks for \(GitHub did not answer the read of what changed since its last review\)/, 'a carry nobody could read'); } finally { s.transport = transport; }
  // Only the signed-in account's own review stands, as `find` reads it: a teammate's PASS is not one, nor a passer-by's.
  s.comments[2] = [{ ...s.verdict(2, 'RISKY'), author: { login: 'teammate', __typename: 'User' } }];
  waits(s, /#2: no review stands at its head/, 'a teammate\'s PASS');
  s.comments[2] = [{ ...s.verdict(2, 'RISKY'), author: { login: 'passer-by', __typename: 'User' }, authorAssociation: 'NONE' }];
  waits(s, /#2: no review stands at its head/, 'a PASS from an account that cannot write here');
});

test('a pull request that lands alone asks the same way, and a LIGHT one needs no review', () => {
  const s = listed(scene('risky'), LIST);
  at(s, s.heads[2], [1]);
  waits(s, /example\/repo#50 needs the user's typed approval under this repository's always-ask list: no review stands at its head/, 'RISKY, no review');
  s.comments[50] = [s.verdict(2, 'RISKY')];
  lands(s, 'RISKY, reviewed');
  s.comments = {};
  at(s, commit(s.f, s.f.git('rev-parse', 'main'), { 'notes.md': 'words\n' }), [1]);
  lands(s, 'LIGHT, no review');
});
