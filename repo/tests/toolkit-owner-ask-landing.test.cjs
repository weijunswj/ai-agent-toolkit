'use strict';

// Under an always-ask list the pull request that lands is judged itself, and not only what it carries: its own commits,
// its own review at that head, and the words in its own description and reviews, whether it is a plain one, a branch
// another pull request was merged into by hand, or a merge train. Every reader that can say something of such a pull
// request gives one answer (the merge check on both hosts: support/owner-ask-matrix.cjs). The failure this prevents: a hand-merged branch whose own work nobody reviewed, or whose
// review failed, landing unseen because the pull request merged into it was reviewed.

require('./support/git-answers-kept.cjs'); // before every other: a git start is nearly all of this file's time
const assert = require('node:assert/strict');
const test = require('node:test');

const { scene, commit, merge, at, clean, PLAIN } = require('./support/train-owner-scene.cjs');
const { LOGIN } = require('./support/own-account-github.cjs');
const { READERS } = require('./support/owner-ask-readers.cjs');
const { loadRegistry, pinFor } = require('../scripts/toolkit-gate-route.cjs');

test.after(clean);

const WORD = 'Always ask: Who can sign in';
const MARKED = /marks it "Always ask: Who can sign in"/;
const UNREVIEWED = /no review stands at its head|no review verdict comment for its head/;
const FAILED = /its newest verdict for [0-9a-f]{12} is FAIL/;
// The route stamps find asks of RISKY work.
const stamp = member => { const { model, effort } = pinFor(loadRegistry(), 'owner-claude', member); return `Route: host-verified ${model}/${effort} pin=owner-claude/${member}`; };
const BODY = `${PLAIN}${stamp('BUILDER')}\n`;
const reviewed = (s, edit = body => body, head = s.head) => { const verdict = s.verdict(50, 'NORMAL', head); return { ...verdict, body: edit(verdict.body.replace('Route: x', stamp('opus'))) }; };
const failed = body => body.replace('PASS', 'FAIL');

// A commit in a scene's own repository, made once: many rows land the same work.
const made = new Map();
const once = (f, make, ...work) => { const key = JSON.stringify([f.repo, work]); if (!made.has(key)) made.set(key, make(f, ...work)); return made.get(key); };

// Each kind: its readers, and #50 at a head with a commit of its own of `files`.
const KINDS = {
  'a plain pull request': { readers: ['the merge check', 'the eligibility check', 'find'],
    make: (s, files) => at(s, once(s.f, commit, s.base, files), [1, 2], BODY) },
  'a branch that merged another by hand': { readers: ['the merge check', 'the eligibility check', 'find'], carries: 1,
    make: (s, files) => at(s, once(s.f, (f, from, work, other) => merge(f, commit(f, from, work), other), s.base, files, s.heads[1]), [1, 2], BODY) },
  // Its own commit, where it has one, is by hand on top of what the train tool built.
  'a merge train': { readers: ['the merge check', 'the eligibility check', 'land'], carries: 1, train: true,
    make: (s, files, own) => { if (own) s.head = once(s.f, commit, s.built, files); } },
};

// Each row: what makes #50 ask, `own` where that takes a commit of a train's own, `carried` where it is said of the pull
// request it carries, and `body` where the eligibility check, which reads only the commits and the description, sees it.
const ROWS = {
  'reviewed, and nothing asks': { set: () => {}, asks: null },
  'its own work with no review': { own: true, set: s => { s.comments[50] = []; }, asks: UNREVIEWED },
  'its own review failed at its head': { set: s => { s.comments[50] = [reviewed(s, failed)]; }, asks: FAILED },
  'its own review failed after it passed': { set: s => { s.comments[50] = [reviewed(s), { ...reviewed(s, failed), createdAt: '2026-12-18T00:00:00Z', updatedAt: '2026-12-18T00:00:00Z' }]; }, asks: FAILED },
  'its last review failed at an earlier commit': { set: s => { s.comments[50] = [reviewed(s, failed, s.f.main)]; }, asks: UNREVIEWED },
  'a word in its own description': { body: true, set: s => { s.body = `${s.body}\n${WORD}\n`; }, asks: MARKED },
  'a word in its own review': { set: s => { s.comments[50] = [reviewed(s, body => `${body}\n${WORD}`)]; }, asks: MARKED },
  'a listed file of its own': { own: true, body: true, files: { 'auth/login.ts': 'x\n' }, set: () => {}, asks: /auth\/login\.ts/ },
  'a word in the pull request it carries': { carried: true, set: s => { s.bodies[1] = `${PLAIN}${WORD}\n`; }, asks: MARKED },
  'no review of the pull request it carries': { carried: true, set: s => { s.comments[1] = [{ ...s.verdict(1, 'NORMAL'), body: 'Looks fine to me.' }]; }, asks: UNREVIEWED },
};

for (const [name, kind] of Object.entries(KINDS)) {
  test(`${name}: every reader gives one answer about the pull request that lands`, () => {
    const wrong = [];
    for (const [row, { set, asks, own = false, carried = false, body = false, files = { 'own.js': 'x\n' } }] of Object.entries(ROWS)) {
      if (carried && !kind.carries) continue;
      const s = Object.assign(scene('asking'), { reviewer: LOGIN });
      kind.make(s, files, own);
      // A train needs no review of its own for what its members' reviews cover.
      if (!kind.train) s.comments[50] = [reviewed(s)];
      set(s);
      // land refuses a train with a commit by hand in words of its own, before it asks who lands it.
      for (const reader of kind.readers) {
        const { silent, text } = READERS[reader](s);
        const cell = `${name}, ${row}, ${reader}: ${text || 'silent'}`;
        if (reader === 'the eligibility check' && asks && !body) {
          // It is given no comments, so its yes says what the merge check still reads.
          if (!silent || !/the merge check still reads .*own reviews.*merged into it/.test(text)) wrong.push(cell);
        } else if (silent !== (asks === null) || (asks && !(reader === 'land' && own) && !asks.test(text))) wrong.push(cell);
      }
    }
    assert.deepEqual(wrong, []);
  });
}

// A bump that writes files Toolkit does not know as version files is work no member's review covers. The repository
// calls them LIGHT in its tier list (the scene above), or each such train needs a review of its own.
test('a merge train whose bump writes files on no list asks, names them, and lands once it is reviewed itself', () => {
  const s = Object.assign(scene('unlisted'), { reviewer: LOGIN });
  for (const reader of ['the merge check', 'land']) {
    s.comments = {};
    const { silent, text } = READERS[reader](s);
    assert.equal(silent, false, reader);
    assert.match(text, /it changes BUMP-BASE, VERSION outside its members/, reader);
    s.comments = { 50: [reviewed(s)] };
    assert.equal(READERS[reader](s).silent, true, `${reader}, reviewed`);
  }
});

test('what a landing pull request holds outside its members, in every shape: the merge check asks where nobody reviewed it', () => {
  const start = scene('asking');
  const { f, heads, built } = start;
  const ahead = commit(f, 'main', { 'other.js': 'main moved\n' });
  const undone = commit(f, commit(f, built, { 'own.js': 'x\n', 'b.js': 'edited\n' }), { 'b.js': 'change 1\n' });
  f.git('switch', '--quiet', '--detach', undone);
  f.git('rm', '--quiet', 'own.js');
  f.git('commit', '--quiet', '-m', 'put back');
  const putBack = f.git('rev-parse', 'HEAD');
  f.git('switch', '--quiet', 'main');
  const shapes = {
    'a train wrapped in one more merge': [merge(f, commit(f, 'main', { 'c.txt': 'x\n' }), built), UNREVIEWED],
    'a train with a commit of its own on a member\'s file': [commit(f, built, { 'b.js': 'edited\n' }), /it changes b\.js outside its members/],
    'a train whose catch-up merge was edited': [merge(f, built, ahead, { 'own.js': 'x\n' }), /it changes own\.js outside its members/, ahead],
    'a branch with an edit inside its merge': [merge(f, commit(f, 'main', { 'c.txt': 'x\n' }), heads[1], { 'own.js': 'x\n' }), UNREVIEWED],
    'a train with a LIGHT commit of its own': [commit(f, built, { 'notes.md': 'x\n' }), null],
    'a train whose own work was put back': [putBack, null],
    'a train whose catch-up merge is clean': [merge(f, built, ahead), null, ahead],
  };
  const wrong = [];
  for (const [name, [head, asks, main]] of Object.entries(shapes)) {
    const s = Object.assign(scene('asking'), { reviewer: LOGIN, head });
    if (main) s.main = main;
    // A branch by hand has a plain body of its own; a train keeps the one its tool wrote.
    if (!name.startsWith('a train ') || name.includes('wrapped')) at(s, head, [1, 2], BODY);
    const { silent, text } = READERS['the merge check'](s);
    if (silent !== (asks === null) || (asks && !asks.test(text))) wrong.push(`${name}: ${text || 'silent'}`);
  }
  assert.deepEqual(wrong, []);
});
