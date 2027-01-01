'use strict';

// Which job of one task made an open pull request that no return has named yet (#1808 rows 479 and 490): the jobs #250 has, by how many
// such pull requests it lists and by what the record names of the first. Each answer: whose it is, the lanes #250 holds and what its board
// line says. Every pull request here has checks that run, so one that is counted beside the build that made it shows as a second lane.

const assert = require('node:assert/strict');
const test = require('node:test');
const { LaneChat } = require('./support/lane-turn-end.cjs');
const { TASKS: [A, B], MINUTE, head, later, world } = require('./support/lane-steps.cjs');

const slice = name => ({ slice: name });
const build = (w, name, id = `g1-${name}`, options = {}) => { later(MINUTE)(w); w.gate(A, 'G1', id, { ...slice(name), ...options }); w.launched(A, id); };
const stop = (w, name) => { w.ok(`interrupt --issue ${A} --slice ${name} --reason ended`); };
const opens = (w, number, names = [A]) => { later(MINUTE)(w); w.pr(number, names); w.checking.add(number); };
// A build of the task's own that was accepted on pull request 130, and one that landed on it.
const accepted = w => { w.built(A, 130); w.passed(A, 130); };
const landed = w => { accepted(w); w.merged(130); w.pass(A, 130); };
const JOBS = {
  'one at work': w => build(w, 'page'),
  'one at work, one stopped': w => { build(w, 'old'); stop(w, 'old'); build(w, 'page'); },
  'two at work': w => { build(w, 'side'); build(w, 'page'); },
  'two at work, one stopped': w => { build(w, 'old'); stop(w, 'old'); build(w, 'side'); build(w, 'page'); },
  'one stopped': w => { build(w, 'old'); stop(w, 'old'); },
  'two stopped': w => { build(w, 'old'); stop(w, 'old'); build(w, 'older'); stop(w, 'older'); },
  'one accepted': accepted,
  'one that landed': landed,
};
// The world of a cell: `jobs`, then `count` pull requests, of which the record names the first (`named`) as that of slice `by`.
function cell(jobs, count, { named = null, by = 'page' } = {}) {
  const w = world(9), numbers = [140, 150].slice(0, count), kept = jobs.startsWith('one accepted') ? [130] : [];
  JOBS[jobs](w);
  for (const number of numbers) opens(w, number);
  if (count) w.pass(A, 140, [...numbers.slice(1), ...kept]);
  if (named === 'a slice') w.back(A, `g1-${by}`, head(140));
  if (named === 'an assignment') build(w, by, 'g1-fix', { fix: 140, over: jobs !== 'one stopped' });
  return w;
}
// Whose each is, `#250` for the task with no job named and `nobody` where not even the task is known; null on a tree with no such reader.
const whose = (w, numbers) => { const docs = w.docs(), { makers } = w.board(docs); return makers ? numbers.map(number => makers().of(number).map(({ issue, name }) => (name === null ? `#${issue}` : name)).join('+') || 'nobody').join(' ') : null; };
const answer = (w, numbers) => { const [lanes, line] = w.row(A); return [whose(w, numbers), lanes, line]; };

// [jobs, how many open, { named, by }, whose, lanes, line]
const NEW = 'new build - G1', FIX = 'PR #140 - G1 fix', on = number => `PR #${number} - G1`, runs = number => `PR #${number} - checks running`;
const TABLE = [
  ['one at work', 0, {}, '', 1, NEW],
  ['one at work', 1, {}, 'page', 1, on(140)],
  ['one at work', 2, {}, 'page nobody', 1, on(140)], // One builder opens one, and the task tracks that one.
  ['one at work', 1, { named: 'a slice' }, 'page', 1, runs(140)],
  ['one at work', 1, { named: 'an assignment' }, 'page', 1, FIX],

  ['one at work, one stopped', 0, {}, '', 1, NEW],
  ['one at work, one stopped', 1, {}, 'page', 1, on(140)],
  ['one at work, one stopped', 2, {}, '#250 #250', 1, NEW], // One is the builder's and one may be the stopped one's: nothing says which.
  ['one at work, one stopped', 1, { named: 'a slice' }, 'page', 1, runs(140)],
  ['one at work, one stopped', 1, { named: 'an assignment' }, 'page', 1, FIX],

  ['two at work', 0, {}, '', 2, `${NEW} / ${NEW}`],
  ['two at work', 1, {}, '#250', 2, `${NEW} / ${NEW}`],
  ['two at work', 2, {}, '#250 #250', 2, `${NEW} / ${NEW}`],
  ['two at work', 1, { named: 'a slice' }, 'page', 2, `${NEW} / ${runs(140)}`],
  ['two at work', 2, { named: 'a slice' }, 'page side', 2, `${on(150)} / ${runs(140)}`],
  ['two at work', 2, { named: 'an assignment' }, 'page side', 2, `${on(150)} / ${FIX}`],

  ['two at work, one stopped', 0, {}, '', 2, `${NEW} / ${NEW}`],
  ['two at work, one stopped', 1, {}, '#250', 2, `${NEW} / ${NEW}`],
  ['two at work, one stopped', 2, {}, '#250 #250', 2, `${NEW} / ${NEW}`],
  ['two at work, one stopped', 2, { named: 'a slice' }, 'page side', 2, `${on(150)} / ${runs(140)}`],

  ['one stopped', 0, {}, '', 0, null],
  ['one stopped', 1, {}, 'old', 1, runs(140)],
  ['one stopped', 2, {}, 'old nobody', 1, runs(140)],
  ['one stopped', 1, { named: 'an assignment', by: 'old' }, 'old', 1, FIX],
  ['two stopped', 1, {}, '#250', 1, runs(140)], // Its checks run, and nobody at work holds a lane for it.

  ['one accepted', 0, {}, '', 0, null],
  ['one accepted', 1, {}, 'nobody', 1, `${runs(140)} / PR #130 - merge due (no lane)`],
  ['one that landed', 0, {}, '', 0, null],
  ['one that landed', 1, {}, 'nobody', 1, runs(140)],
];

for (const [jobs, count, record, who, lanes, line] of TABLE) {
  test(`rows 479 and 490: #250 with ${jobs}, ${count} open, the record names ${record.named ?? 'nothing'}: whose, how many lanes, what its line says`, () => {
    const w = cell(jobs, count, record), said = answer(w, [140, 150].slice(0, count));
    if (said[0] !== null) assert.equal(said[0], who, 'whose');
    assert.equal(said[1], lanes, `lanes: ${said[2]}`);
    if (line !== null) assert.equal(said[2], line);
  });
}

module.exports = { cell, answer, TABLE, LaneChat, B };
