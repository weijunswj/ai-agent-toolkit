'use strict';

// Part of the table of when task auto-merge asks the owner (support/owner-ask-matrix.cjs says what it is).
// What always asks, and what no review covers.

const test = require('node:test');

const { scene, listed, commit, merge, waits, at, clean } = require('./support/train-owner-scene.cjs');
const { LIST, rows } = require('./support/owner-ask-matrix.cjs');

test.after(clean);

rows(['an always-ask path of Toolkit\'s own', 'no review at its head, not LIGHT', 'work outside its members', 'a folder behind GitHub']);

test('a bundle merged by hand names the listed file it lands beside the work outside its members', () => {
  const s = listed(scene('normal'), LIST);
  at(s, merge(s.f, commit(s.f, s.f.git('rev-parse', 'main'), { 'c.txt': 'mine\n' }), s.heads[1]), [1]);
  s.comments[50] = [s.verdict(50, 'NORMAL', s.head)];
  waits(s, /it touches "The second file" on the always-ask list \(c\.txt\)/);
});
