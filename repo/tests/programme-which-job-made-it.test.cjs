'use strict';

// Which job of one task made an open pull request that no return has named yet (#1808 rows 479 and 490): the jobs #250 has, by how many
// such pull requests it lists and by what the record names of the first. Each answer: whose it is, the lanes #250 holds and what its board
// line says. Every pull request here has checks that run, so one that is counted beside the build that made it shows as a second lane.
//
// The count is the pieces that move, whoever they are of: (1) each job that moves, (2) each other open pull request that moves by itself and is a task's work, (3) less those that a job of (1) can stand for, one each.
// What these rows said before the count was parted from the names, where it was another answer, and the point that decides it. In each, one builder opens one, so the others are pieces of their own:
//   one at work, 2 open: 1, now 2 (3)                                       one builder, two open, the task tracks the second: 1, now 2 (3)
//   one at work, one stopped, 2 open: 1, now 2 (3)                          one at work and one stopped, two open, the task tracks the second: 1, now 2 (3)
//   one stopped, 2 open: 1, now 2 (2)                                       one at work and one stopped, two open and neither read: 1, now 2 (3)
//   two at work, three open: 2, now 3 (3)                                   one stopped, two open, the second names another task too: 1, now 2 (2)
//   one at work and one stopped, three open: 1, now 3 (3)                   one stopped, two open and neither read: 1, now 2 (2)
//   one opened by hand, and when each was opened was not read: 1, now 2 (3) a second one that was read: 1, now 2 (3)
//   a build at work, one that another task tracks and a second one, where a stopped slice stands by: 1, now 2 (3)
//   two reviews, in slices, back at heads no pass has read: 1, now 2 (1)
// And two that are asked in programme-lanes-by-pieces.test.cjs:
//   one at work, two open since, another task tracks the one that runs: 2, now 1 (3)     a build back at a head no page lists, its review back on the tracked one: 2, now 1 (3)

const assert = require('node:assert/strict');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { PullMakers } = require('../../skills/github-program-reconciler/scripts/programme-jobs.cjs');
const { LaneChat } = require('./support/lane-turn-end.cjs');
const { NOW } = require('./support/owed-check-fixture.cjs');
const { OpenPrReads } = require('../../skills/github-program-reconciler/scripts/programme-open-prs.cjs');
const { onOwnLane } = require('../../skills/github-program-reconciler/scripts/programme-own-prs.cjs');
const { TASKS: [A, B, C], MINUTE, HOUR, head, later, world } = require('./support/lane-steps.cjs');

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
  ['one at work', 2, {}, 'page nobody', 2, `${on(140)} / ${runs(150)}`], // One builder opens one, and the task tracks that one.
  ['one at work', 1, { named: 'a slice' }, 'page', 1, runs(140)],
  ['one at work', 1, { named: 'an assignment' }, 'page', 1, FIX],

  ['one at work, one stopped', 0, {}, '', 1, NEW],
  ['one at work, one stopped', 1, {}, 'page', 1, on(140)],
  ['one at work, one stopped', 2, {}, '#250 #250', 2, `${NEW} / ${runs(150)}`], // One is the builder's and one may be the stopped one's: nothing says which.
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
  ['one stopped', 2, {}, 'old nobody', 2, `${runs(140)} / ${runs(150)}`],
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

// The ways an older job of #250 was stopped with no pull request of its own.
const STOPPED = {
  'its own first build': w => { w.gate(A, 'G1', 'g1-own'); w.launched(A, 'g1-own'); w.ok(`interrupt --issue ${A} --reason ended`); },
  'an older slice': w => { build(w, 'old'); stop(w, 'old'); },
  'a build after one that landed': w => { landed(w); w.reopened(A, 'G1', 'g1-own'); w.launched(A, 'g1-own'); w.ok(`interrupt --issue ${A} --reason ended`); },
};
for (const [name, before] of Object.entries(STOPPED)) {
  test(`rows 479 and 490: beside ${name} that was stopped, the slice at work and its pull request are one lane: the start, the queue, the turn end and the board line`, t => {
    const w = world(9);
    later(NOW - w.github.clock)(w);
    before(w); build(w, 'page'); opens(w, 140); w.pass(A, 140); w.lanes(2); w.cached();
    assert.deepEqual(answer(w, [140]).slice(1), [1, on(140)]);
    assert.equal(w.ok('show --queue').lanes.cycles.length, 1);
    assert.match(new LaneChat(t, w).lanes(), new RegExp(`^- 1 lane free .*#${B}`));
    assert.equal(w.start(B, 'G0', 'g0-b').error, null, 'a plan on another task takes the free lane');
  });
}

test('rows 479 and 490: with two slices at work nobody is named for the one that is open, and they are two lanes, also beside a stopped one', t => {
  for (const jobs of ['two at work', 'two at work, one stopped']) {
    const w = world(9);
    later(NOW - w.github.clock)(w);
    JOBS[jobs](w); opens(w, 140); w.pass(A, 140); w.lanes(3); w.cached();
    assert.deepEqual(w.cycles(), ['side', 'page'].map(name => `#${A} slice ${name} G1`), jobs);
    assert.match(new LaneChat(t, w).lanes(), /^- 1 lane free /, jobs);
    assert.equal(w.start(B, 'G0', 'g0-b').error, null, jobs);
    assert.equal(w.start(C, 'G0', 'g0-c').error?.code, 'LANE_CAP', `${jobs}: and not one more`);
  }
});

test('rows 479 and 490: from its first return a pull request is that slice\'s, and the count does not jump on the way', () => {
  for (const [jobs, lanes] of [['one at work', 1], ['one at work, one stopped', 1], ['two at work', 2], ['two at work, one stopped', 2]]) for (const turn of [1, 2]) {
    const w = world(9), at = [jobs, `return at its ${turn === 1 ? 'first head' : 'next head, which no pass has read'}`].join(', '), count = () => w.row(A)[0];
    JOBS[jobs](w); opens(w, 140); w.pass(A, 140);
    const before = count();
    if (turn === 2) { later(MINUTE)(w); w.pr(140, [A], turn); }
    w.back(A, 'g1-page', head(140, turn));
    const returned = count();
    w.pass(A, 140);
    assert.deepEqual([before, returned, count()], [lanes, lanes, lanes], at);
    assert.match(w.cycles().join(), /slice page PR #140/, at);
    if (whose(w, [140]) !== null) assert.equal(whose(w, [140]), 'page', at);
  }
});

// Break list: each place of the rule that leaves something out, takes two as one or names nobody, by inputs that meet it and must still be
// told right: [what, steps, whose each of `open` is, lanes, line].
const listed = (w, ...numbers) => w.pass(A, numbers[0], numbers.slice(1));
const reviewing = w => { later(MINUTE)(w); w.gate(A, 'G2', 'g2-main', slice('main')); };
const plan = (w, name) => { later(MINUTE)(w); w.gate(A, 'G0', `g0-${name}`, slice(name)); };
// A pass that could not read its pull requests.
const unread = w => w.change(A, doc => { doc.private.open_prs = doc.private.open_prs.map(({ opened: _opened, ...entry }) => ({ ...entry, checks: 'UNREAD', pushed: null })); return doc; });
const both = [A, B], PLAN = 'new plan - G0', UNREAD = 'checks not known';
const BREAKS = {
  'worked live: a job still at work is one whose gate is no plan and did not end': [
    ['its builder returned at a head no pass has read', w => { JOBS['one at work, one stopped'](w); opens(w, 140); listed(w, 140); later(MINUTE)(w); w.pr(140, [A], 2); w.back(A, 'g1-page', head(140, 2)); }, 'page', 1, null],
    ['a plan at work in the job whose build was stopped, beside a builder', w => { build(w, 'old'); stop(w, 'old'); plan(w, 'old'); build(w, 'page'); opens(w, 140); listed(w, 140); }, 'page', 2, `${PLAN} / ${on(140)}`],
    ['a second one open, where the record names the first as the one of the job at work', w => { JOBS['one at work, one stopped'](w); opens(w, 140); listed(w, 140); w.back(A, 'g1-page', head(140)); opens(w, 150); listed(w, 140, 150); }, 'page old', 2, `${runs(150)} / ${runs(140)}`],
    ['its pull request was not read', w => { JOBS['one at work, one stopped'](w); opens(w, 140); listed(w, 140); unread(w); }, 'page', 1, on(140)],
  ],
  'could: one opened before a builder began is not that builder\'s': [
    ['opened while the stopped one was at work, and a builder began since', w => { build(w, 'old'); opens(w, 140); listed(w, 140); stop(w, 'old'); build(w, 'page'); }, 'old', 2, `${NEW} / ${runs(140)}`],
    ['the same with two stopped ones', w => { build(w, 'old'); build(w, 'older'); opens(w, 140); listed(w, 140); stop(w, 'old'); stop(w, 'older'); build(w, 'page'); }, '#250', 2, `${NEW} / ${runs(140)}`],
    ['and a second one, opened since that builder began', w => { build(w, 'old'); opens(w, 140); listed(w, 140); stop(w, 'old'); build(w, 'page'); opens(w, 150); listed(w, 140, 150); }, 'old page', 2, `${on(150)} / ${runs(140)}`],
    ['when it was opened was not read', w => { build(w, 'old'); opens(w, 140); listed(w, 140); stop(w, 'old'); build(w, 'page'); unread(w); }, 'page', 1, on(140)],
  ],
  'only: the one job that could have made it, else the one of those at work': [
    ['a builder that took over from a stopped one in the same job', w => { build(w, 'page'); stop(w, 'page'); build(w, 'page', 'g1-again'); opens(w, 140); listed(w, 140); }, 'page', 1, on(140)],
    ['two stopped ones beside it', w => { JOBS['two stopped'](w); build(w, 'page'); opens(w, 140); listed(w, 140); }, 'page', 1, on(140)],
    ['two at work, and a second one open that the record names', w => { JOBS['two at work'](w); opens(w, 140); listed(w, 140); w.back(A, 'g1-side', head(140)); opens(w, 150); listed(w, 140, 150); }, 'side page', 2, `${on(150)} / ${runs(140)}`],
    ['two at work, its pull request was not read', w => { JOBS['two at work'](w); opens(w, 140); listed(w, 140); unread(w); }, '#250', 2, `${NEW} / ${NEW}`],
  ],
  'free: one no builder of the task can have made is left out': [
    ['opened by hand before the builder began', w => { opens(w, 140); listed(w, 140); build(w, 'page'); }, 'nobody', 2, `${NEW} / ${runs(140)}`],
    ['the same beside a stopped one that began later too', w => { opens(w, 140); listed(w, 140); JOBS['one at work, one stopped'](w); }, 'nobody', 2, `${NEW} / ${runs(140)}`],
    ['and a second one that the builder opened', w => { opens(w, 140); listed(w, 140); build(w, 'page'); opens(w, 150); listed(w, 140, 150); }, 'nobody page', 2, `${on(150)} / ${runs(140)}`],
    ['opened by hand, not read since', w => { opens(w, 140); listed(w, 140); build(w, 'page'); unread(w); }, 'page', 1, on(140)],
  ],
  'sure: a job that could have made two of them is named for none, but for the tracked one where it alone could': [
    ['one builder, two open, the task tracks the second', w => { build(w, 'page'); opens(w, 140); opens(w, 150); listed(w, 150, 140); }, 'nobody page', 2, `${on(150)} / ${runs(140)}`],
    ['one at work and one stopped, two open, the task tracks the second', w => { JOBS['one at work, one stopped'](w); opens(w, 140); opens(w, 150); listed(w, 150, 140); }, '#250 #250', 2, `${NEW} / ${runs(140)}`],
    ['two at work, one of two was opened before the second began', w => { build(w, 'side'); opens(w, 140); listed(w, 140); build(w, 'page'); opens(w, 150); listed(w, 140, 150); }, 'side #250', 2, `${on(140)} / ${NEW}`],
    ['one at work and one stopped, two open and neither read', w => { JOBS['one at work, one stopped'](w); opens(w, 140); opens(w, 150); listed(w, 140, 150); unread(w); }, '#250 #250', 2, `${NEW} / PR #150 - ${UNREAD}`],
  ],
  'more open than builders: only the tracked one is the task\'s': [
    ['two at work, three open', w => { JOBS['two at work'](w); opens(w, 140); opens(w, 150); opens(w, 151); listed(w, 140, 150, 151); }, '#250 nobody', 3, `${NEW} / ${NEW} / ${runs(151)}`],
    ['one at work and one stopped, three open', w => { JOBS['one at work, one stopped'](w); opens(w, 140); opens(w, 150); opens(w, 151); listed(w, 140, 150, 151); }, '#250 nobody', 3, `${NEW} / ${runs(150)} / ${runs(151)}`],
    ['one stopped, two open, the second names another task too', w => { JOBS['one stopped'](w); opens(w, 140); opens(w, 150, both); listed(w, 140, 150); }, 'old nobody', 2, `${runs(140)} / ${runs(150)}`],
    ['one stopped, two open and neither read', w => { JOBS['one stopped'](w); opens(w, 140); opens(w, 150); listed(w, 140, 150); unread(w); }, 'old nobody', 2, `PR #140 - G1 interrupted, ${UNREAD} / PR #150 - ${UNREAD}`],
  ],
  'standsFor: one of no named job has no lane of its own while a job at work may have made it': [
    ['none at work', w => { JOBS['two stopped'](w); opens(w, 140); listed(w, 140); }, '#250', 1, runs(140)],
    ['the one at work has its own, beside two stopped ones', w => { JOBS['two stopped'](w); build(w, 'page'); opens(w, 140); listed(w, 140); w.back(A, 'g1-page', head(140)); opens(w, 150); listed(w, 140, 150); }, 'page #250', 2, `${runs(150)} / ${runs(140)}`],
    ['two stopped, two open', w => { JOBS['two stopped'](w); opens(w, 140); opens(w, 150); listed(w, 140, 150); }, '#250 #250', 2, `${runs(140)} / ${runs(150)}`],
    ['none at work, its pull request was not read', w => { JOBS['two stopped'](w); opens(w, 140); listed(w, 140); unread(w); }, '#250', 1, `PR #140 - ${UNREAD}`],
  ],
  'of: two tasks that could both have made it, and one of no named job': [
    ['two at work on #250, and #260 that it names has no builder', w => { JOBS['two at work'](w); opens(w, 140, both); listed(w, 140); w.pass(B, 140); }, '#250', 2, `${NEW} / ${NEW}`],
    ['two at work on #250 and one on #260', w => { JOBS['two at work'](w); w.gate(B, 'G1', 'g1-b'); w.launched(B, 'g1-b'); opens(w, 140, both); listed(w, 140); w.pass(B, 140); }, 'nobody', 2, `${NEW} / ${NEW}`],
    ['the same, and #260 returned on the second', w => { JOBS['two at work'](w); w.gate(B, 'G1', 'g1-b'); w.launched(B, 'g1-b'); opens(w, 140, both); opens(w, 150, both); listed(w, 140, 150); w.pass(B, 150, [140]); w.back(B, 'g1-b', head(150)); }, '#250 main', 2, `${NEW} / ${NEW}`],
    ['two at work on #250 and neither read', w => { JOBS['two at work'](w); opens(w, 140, both); opens(w, 150, both); listed(w, 140, 150); w.pass(B, 140, [150]); unread(w); }, '#250 #250', 2, `${NEW} / ${NEW}`],
  ],
};
for (const [place, inputs] of Object.entries(BREAKS)) for (const [what, act, who, lanes, line] of inputs) {
  test(`break list: ${place} | ${what}`, () => {
    const w = world(9);
    act(w);
    const said = answer(w, [140, 150].slice(0, who.split(' ').length));
    if (said[0] !== null) assert.equal(said[0], who);
    assert.equal(said[1], lanes, `lanes: ${said[2]}`);
    if (line !== null) assert.equal(said[2], line);
  });
}

// What the refusal at the cap calls each lane of #250.
const CALLED = {
  'stands: the gate is shown on the pull request it surely made': [
    ['one opened by hand before it began, with the higher number', w => { opens(w, 150); listed(w, 150); build(w, 'page'); opens(w, 140); listed(w, 150, 140); }, ['PR #150', 'slice page PR #140'], on(140)],
    ['a review of one opened by hand, beside a builder', w => { opens(w, 140); listed(w, 140); reviewing(w); build(w, 'page'); opens(w, 150); listed(w, 140, 150); }, ['slice main PR #140', 'slice page PR #150'], `PR #140 - G2 / ${on(150)}`],
    ['one opened by hand before it began, beside an accepted job', w => { accepted(w); opens(w, 140); listed(w, 140, 130); build(w, 'page'); opens(w, 150); listed(w, 140, 150, 130); }, ['PR #140', 'slice page PR #150'], on(150)],
    ['two opened by hand before it began', w => { opens(w, 140); opens(w, 151); listed(w, 140, 151); build(w, 'page'); opens(w, 150); listed(w, 140, 150, 151); }, ['PR #140', 'slice page PR #150'], on(150)],
    ['one opened by hand, and when each was opened was not read', w => { opens(w, 140); listed(w, 140); build(w, 'page'); opens(w, 150); listed(w, 140, 150); unread(w); }, ['slice page PR #140', 'PR #150 (its checks were not read, so counted)'], on(140)],
  ],
  'slice: one of no named job is called the task\'s': [
    ['two stopped', w => { JOBS['two stopped'](w); opens(w, 140); listed(w, 140); }, ['PR #140'], runs(140)],
    ['two stopped beside one at work on its own', w => { JOBS['two stopped'](w); build(w, 'page'); opens(w, 140); listed(w, 140); w.back(A, 'g1-page', head(140)); opens(w, 150); listed(w, 140, 150); }, ['PR #150', 'slice page PR #140'], runs(150)],
    ['two stopped, two open', w => { JOBS['two stopped'](w); opens(w, 140); opens(w, 150); listed(w, 140, 150); }, ['PR #140', 'PR #150'], runs(140)],
    ['two stopped, not read', w => { JOBS['two stopped'](w); opens(w, 140); listed(w, 140); unread(w); }, ['PR #140 (its checks were not read, so counted)'], UNREAD],
  ],
};
for (const [place, inputs] of Object.entries(CALLED)) for (const [what, act, lanes, words] of inputs) {
  test(`break list: ${place} | ${what}`, () => {
    const w = world(9);
    act(w);
    assert.deepEqual(w.cycles(), lanes.map(name => `#${A} ${name}`));
    assert.ok(w.row(A)[1].includes(words), w.row(A)[1]);
  });
}

// What the turn end leaves out of a build as another builder's: never one that may be its own.
const OTHERS = [
  ['one open, two at work', w => { JOBS['two at work'](w); opens(w, 140); listed(w, 140); }, { side: [], page: [] }],
  ['one that the record names beside it', w => { JOBS['two at work, one stopped'](w); opens(w, 140); listed(w, 140); w.back(A, 'g1-page', head(140)); opens(w, 150); listed(w, 140, 150); }, { side: [140], page: [150] }],
  ['two open, two at work, one stopped', w => { JOBS['two at work, one stopped'](w); opens(w, 140); opens(w, 150); listed(w, 140, 150); }, { side: [], page: [] }],
  ['one open, two at work, not read', w => { JOBS['two at work'](w); opens(w, 140, both); listed(w, 140); unread(w); }, { side: [], page: [] }],
];
for (const [what, act, right] of OTHERS) {
  test(`break list: others: one of no named job is not another's for a job of its task, and is for another task | ${what}`, () => {
    const w = world(9);
    act(w);
    const makers = new PullMakers(new Map([...w.docs()].map(([issue, doc]) => [issue, state.jobsOf(doc)])));
    assert.deepEqual(Object.fromEntries(Object.keys(right).map(name => [name, makers.others(A, name)])), right);
    assert.deepEqual(makers.others(B, 'main'), [140, 150].filter(number => makers.of(number).length));
  });
}

// What every place says of #250 at a limit of one lane more than is right: the queue, the board line, the turn end and the start of a plan on another task.
const everywhere = (t, w, right, other = 0) => {
  w.lanes(right + other + 1); w.cached();
  const queue = w.ok('show --queue').lanes.cycles.filter(cycle => cycle.issue === A).length, [lanes, line] = w.row(A), end = new LaneChat(t, w).lanes() ?? 'nothing';
  assert.deepEqual([queue, lanes, w.start(C, 'G0', 'g0-c').error?.code ?? 'starts'], [right, right, 'starts'], line);
  assert.match(end, /^- 1 lane free /);
  return line;
};
const today = w => later(NOW - 2 * HOUR - w.github.clock)(w);
const ends = (w, ...names) => { for (const name of names) stop(w, name); };
// An older slice whose pull request landed, so its next build stands before the slices first used after it.
const landedSlice = (w, name) => {
  build(w, name, `g1-${name}-130`); later(MINUTE)(w); w.pr(130, [A]); w.back(A, `g1-${name}-130`, head(130)); w.pass(A, 130);
  w.gate(A, 'G2', `g2-${name}`, { ...slice(name), over: true }); w.reviewedWell.add(130); w.verdict(130, 'PASS');
  w.ok(`return --issue ${A} --consume ${w.back(A, `g2-${name}`, head(130))} --verdict ACCEPT`); w.merged(130); w.pass(A, 130);
};
const FIRST = {
  'the task\'s own job': [() => {}, 'main', []],
  'an older slice used again': [w => landedSlice(w, 'page'), 'page', [130]],
};
for (const [who, [before, name, old]] of Object.entries(FIRST)) for (const tracks of [141, 140]) {
  test(`rows 479 and 490: ${who} at work stands before two stopped slices that left one open: its own is one lane, everywhere, where the task tracks ${tracks}`, t => {
    const w = world(9);
    today(w); before(w); build(w, 'left'); build(w, 'right');
    later(MINUTE)(w); w.pr(140, [A]); w.pass(A, 140, old);
    ends(w, 'left', 'right');
    const { error } = name === 'page' ? w.run(`reopen --issue ${A} --slice page --role G1 --assignment g1-now --reason next --queue-skip INT-TEST-1`) : w.start(A, 'G1', 'g1-now', slice(name));
    assert.equal(error, null, error?.message);
    w.launched(A, 'g1-now'); opens(w, 141); w.pass(A, tracks, [tracks === 140 ? 141 : 140, ...old]);
    const line = everywhere(t, w, 1);
    assert.match(line, /PR #141 - G1/);
    assert.doesNotMatch(line, /PR #140 - G1/, 'it began after 140 was opened');
  });
}

for (const [what, before] of [['with no builder', () => {}], ['that landed one before', w => { w.built(B, 170); w.passed(B, 170); w.merged(170); w.pass(B, 170); }]]) {
  test(`row 490: two slices at work, and the one open is tracked by another task ${what}: two lanes, everywhere`, t => {
    const w = world(9);
    today(w); before(w); build(w, 'side'); build(w, 'page'); opens(w, 140, [A, B]); w.pass(A, 140); w.pass(B, 140, w.github.prs.has(170) ? [170] : []);
    everywhere(t, w, 2);
    assert.equal(w.row(B)[0], 0);
  });
}

// The builder stands for one of those open: never the one another task tracks where it can be another, and that one stays that task's (G2 of 1 January, 105 cells).
for (const [what, lanes, more] of [['and a second one', 1, () => {}], ['and a second one, where a stopped slice stands by', 2, w => { build(w, 'side'); stop(w, 'side'); opens(w, 160); }]]) test(`row 490: a build at work, one that another task tracks ${what}: each holds its lane`, t => {
  const w = world(9);
  today(w); build(w, 'page'); more(w); opens(w, 140, [A, B]); opens(w, 150); listed(w, ...w.github.prs.keys()); w.pass(B, 140);
  w.change(A, doc => ({ ...doc, pr: { ...doc.pr, number: null, state: null, head: null, checks: { state: 'UNKNOWN', at_head: null, required_total: 0, required_passed: 0 } } })); // It tracks none of them.
  everywhere(t, w, lanes, 1);
  assert.match(w.row(B)[1], /PR #140 - checks running/);
});

// Row 495: when GitHub says it was opened decides, never the time its last commit bears.
const dated = (w, number, at) => { w.pushes.set(number, at); w.github.prs.get(number).committedAt = at; };
const TIMES = [
  ['main was brought into a stopped slice\'s after the next slice began', w => { build(w, 'old'); opens(w, 140); w.pass(A, 140); stop(w, 'old'); build(w, 'page'); later(MINUTE)(w); w.pr(140, [A], 2); w.pass(A, 140); }, 2, `${NEW} / ${runs(140)}`],
  ['a slice opens one from a stopped slice\'s branch before a commit of its own', w => { build(w, 'old'); later(HOUR)(w); const at = w.now(); later(MINUTE)(w); stop(w, 'old'); build(w, 'page'); opens(w, 140); dated(w, 140, at); w.pass(A, 140); }, 1, on(140)],
  ['a slice opens one from a computer whose clock is behind', w => { build(w, 'old'); later(HOUR)(w); stop(w, 'old'); build(w, 'page'); opens(w, 140); dated(w, 140, new Date(w.github.clock - 10 * MINUTE).toISOString()); w.pass(A, 140); }, 1, on(140)],
  ['one was opened by hand before the builder began', w => { opens(w, 140); w.pass(A, 140); build(w, 'page'); later(MINUTE)(w); w.pr(140, [A], 2); w.pass(A, 140); }, 2, `${NEW} / ${runs(140)}`],
];
for (const [what, act, lanes, line] of TIMES) test(`row 495: ${what}: counted right everywhere`, t => {
  const w = world(9);
  today(w); later(-HOUR)(w); act(w);
  assert.equal(everywhere(t, w, lanes), line);
});

// Break list of the third round: [what, steps, whose each of `open` is, lanes, line].
const BACK = '; G2 returned, controller\'s step';
const looked = (w, name, number) => { later(MINUTE)(w); w.gate(A, 'G2', `g2-${name}`, slice(name)); w.back(A, `g2-${name}`, head(number)); };
const PLACES = {
  'openSince: where no open list was read, no time rules a job out': [
    ['the stopped one\'s, and a builder began since', w => { build(w, 'old'); opens(w, 140); listed(w, 140); stop(w, 'old'); build(w, 'page'); unread(w); }, 'page', 1, on(140)],
    ['two at work', w => { build(w, 'side'); opens(w, 140); listed(w, 140); build(w, 'page'); unread(w); }, '#250', 2, `${NEW} / ${NEW}`],
    ['a second one that was read', w => { build(w, 'old'); opens(w, 140); listed(w, 140); stop(w, 'old'); build(w, 'page'); opens(w, 150); listed(w, 140, 150); w.change(A, doc => { delete doc.private.open_prs.find(({ pr }) => pr === 140).opened; return doc; }); }, '#250 #250', 2, `${NEW} / ${runs(150)}`],
    ['no list at all', w => { build(w, 'old'); opens(w, 140); listed(w, 140); stop(w, 'old'); build(w, 'page'); w.change(A, doc => { delete doc.private.open_prs; return doc; }); }, 'page', 1, null],
  ],
  'standsFor: one that a builder at work may have made has no lane of its own, and every other keeps one': [
    ['opened before the builder began', w => { build(w, 'old'); build(w, 'older'); opens(w, 140); listed(w, 140); ends(w, 'old', 'older'); build(w, 'page'); }, '#250', 2, `${NEW} / ${runs(140)}`],
    ['a plan at work, no builder', w => { JOBS['two stopped'](w); plan(w, 'plan'); opens(w, 140); listed(w, 140); }, '#250', 2, `${PLAN} / ${runs(140)}`],
    ['a second one open that a return names', w => { JOBS['two stopped'](w); build(w, 'page'); opens(w, 140); listed(w, 140); w.back(A, 'g1-page', head(140)); opens(w, 150); listed(w, 150, 140); }, 'page #250', 2, `${runs(150)} / ${runs(140)}`],
    ['two stopped, not read', w => { JOBS['two stopped'](w); opens(w, 140); listed(w, 140); unread(w); }, '#250', 1, `PR #140 - ${UNREAD}`],
  ],
  'on: a gate that is surely at work on one that a builder may have made is still shown there': [
    ['its review, beside a builder', w => { opens(w, 140); listed(w, 140); reviewing(w); build(w, 'page'); opens(w, 150); listed(w, 140, 150); }, 'nobody page', 2, `PR #140 - G2 / ${on(150)}`],
    ['its review, and it was opened since a builder began', w => { build(w, 'side'); build(w, 'page'); opens(w, 140); listed(w, 140); reviewing(w); }, '#250', 3, `PR #140 - G2 / ${NEW} / ${NEW}`],
    ['two open, the review on the tracked one', w => { build(w, 'side'); build(w, 'page'); opens(w, 140); opens(w, 150); listed(w, 140, 150); reviewing(w); }, '#250 #250', 3, `PR #140 - G2 / ${NEW} / ${NEW}`],
    ['its review, and nothing was read', w => { build(w, 'side'); build(w, 'page'); opens(w, 140); listed(w, 140); reviewing(w); unread(w); }, '#250', 3, `PR #140 - G2 / ${NEW} / ${NEW}`],
  ],
  'tracked and seeking: the sole builder is not shown on a tracked one that was there before it': [
    ['the task\'s own build', w => { opens(w, 140); listed(w, 140); w.gate(A, 'G1', 'g1-own'); w.launched(A, 'g1-own'); }, 'nobody', 2, `${NEW} / ${runs(140)}`],
    ['beside an accepted job', w => { accepted(w); opens(w, 140); listed(w, 140, 130); build(w, 'page'); }, 'nobody', 2, `${NEW} / ${runs(140)} / PR #130 - merge due (no lane)`],
    ['a second one of its own beside it', w => { opens(w, 140); listed(w, 140); w.gate(A, 'G1', 'g1-own'); w.launched(A, 'g1-own'); opens(w, 150); listed(w, 140, 150); }, 'nobody main', 2, `${on(150)} / ${runs(140)}`],
    ['and nothing was read', w => { opens(w, 140); listed(w, 140); w.gate(A, 'G1', 'g1-own'); w.launched(A, 'g1-own'); unread(w); }, 'main', 1, on(140)],
  ],
  'read: a review with no build of its own, back at a head no pass has recorded, read the tracked one where no other job claims it': [
    ['one review', w => { opens(w, 140); listed(w, 140); looked(w, 'look', 998); }, 'nobody', 1, `${runs(140)}${BACK}`],
    ['two reviews, in slices', w => { opens(w, 140); listed(w, 140); looked(w, 'look', 998); looked(w, 'glance', 999); }, 'nobody', 2, `new build - G2 returned / ${runs(140)}${BACK}`],
    ['the tracked one is another job\'s', w => { accepted(w); looked(w, 'look', 998); }, 'nobody', 1, null],
    ['and nothing was read', w => { opens(w, 140); listed(w, 140); looked(w, 'look', 998); unread(w); }, 'nobody', 1, `PR #140 - ${UNREAD}${BACK}`],
  ],
  'tracked: the running checks of a tracked one that no builder can have made hold a lane, also where no job is shown with it': [
    ['two at work', w => { opens(w, 140); listed(w, 140); JOBS['two at work'](w); }, 'nobody', 3, `${NEW} / ${NEW} / ${runs(140)}`],
    ['its checks are done', w => { opens(w, 140); w.checking.delete(140); listed(w, 140); JOBS['two at work'](w); }, 'nobody', 2, `${NEW} / ${NEW} / PR #140 - waits for its review (no lane)`],
    ['a second one that is only listed', w => { opens(w, 140); opens(w, 150); listed(w, 140, 150); JOBS['two at work'](w); }, 'nobody nobody', 3, `${NEW} / ${NEW} / ${runs(140)}`],
    ['and nothing was read', w => { opens(w, 140); listed(w, 140); JOBS['two at work'](w); unread(w); }, '#250', 2, `${NEW} / ${NEW}`],
  ],
};
for (const [place, inputs] of Object.entries(PLACES)) for (const [what, act, who, lanes, line] of inputs) test(`break list, third round: ${place} | ${what}`, () => {
  const w = world(9);
  act(w);
  const said = answer(w, [140, 150].slice(0, who.split(' ').length));
  if (said[0] !== null) assert.equal(said[0], who);
  assert.equal(said[1], lanes, `lanes: ${said[2]}`);
  if (line !== null) assert.equal(said[2], line);
});

// A pass keeps when GitHub says each was opened (programme-open-prs.cjs note), from the open list it reads anyway.
const OPENED = '2026-12-01T00:00:00Z', LATER = '2026-12-02T00:00:00Z';
const noted = (kept, { open = null, pulls = [[140, {}]], failed = false } = {}) => {
  const doc = { pr: { number: 140, state: 'OPEN', head: head(140), checks: {} }, prs: [{ number: 140, state: 'OPEN' }, { number: 150, state: 'OPEN' }], private: { pr_heads: [{ pr: 140, head: head(140) }, { pr: 150, head: head(150) }], open_prs: kept } };
  const reads = new OpenPrReads({ evaluate: () => ({ state: 'GREEN' }), passed: () => false, open, failed }).addAll(new Map(pulls.map(([number, raw]) => [number, { head: head(number, 2), ...raw }])));
  return Object.fromEntries((reads.note(doc).private.open_prs || []).map(({ pr, opened }) => [pr, opened ?? null]));
};
const entry = (pr, opened) => ({ pr, head: head(pr), checks: 'GREEN', draft: false, conflict: false, pushed: LATER, ...(opened ? { opened } : {}) });
const NOTED = [
  ['the open list says it', [entry(140)], { open: [{ number: 140, draft: false, created_at: OPENED }] }, { 140: OPENED }],
  ['this pass read no open list and its head moved: the time kept stands', [entry(140, OPENED)], {}, { 140: OPENED }],
  ['a second one, of which only the open list was read', [entry(140, OPENED), entry(150)], { open: [{ number: 150, draft: true, created_at: LATER }] }, { 140: OPENED, 150: LATER }],
  ['the read failed: what was kept stands, and nothing is made up', [entry(140, OPENED), entry(150)], { pulls: [], failed: true }, { 140: OPENED, 150: null }],
];
for (const [what, kept, read, right] of NOTED) test(`break list, third round: note: when one was opened is kept, and left out only where it was never read | ${what}`, () => assert.deepEqual(noted(kept, read), right));

test('row 495: a start reads when each was opened itself, where no pass has kept it yet', () => {
  const w = world(9);
  build(w, 'old'); opens(w, 140); w.pass(A, 140); stop(w, 'old'); build(w, 'page');
  w.change(A, doc => { for (const item of doc.private.open_prs) delete item.opened; return doc; });
  w.lanes(1); // Full by the saved picture, so the start reads GitHub before it refuses.
  assert.match(w.start(C, 'G0', 'g0-c').error?.message ?? 'started', /#250 slice old PR #140 \(checks running\).*#250 slice page G1|#250 slice page G1.*#250 slice old PR #140 \(checks running\)/s);
});

// Which ones the builders at work account for (programme-jobs.cjs buildsNow), by when each was opened and, in the same second, by number: never by place.
const NOWS = [
  ['two in the same second, one builder', w => build(w, 'page'), [[150, 5], [140, 5]], [140]],
  ['two in the same second, two builders', w => { build(w, 'page'); build(w, 'side'); }, [[150, 5], [140, 5]], [140, 150]],
  ['the higher number first by time', w => build(w, 'page'), [[140, 6], [150, 5]], [150]],
  ['a time that was not read', w => build(w, 'page'), [[150, 5], [140, null]], [150]],
];
for (const [what, act, pulls, right] of NOWS) test(`break list, third round: buildsNow: which one a builder at work accounts for never hangs on its place | ${what}`, () => {
  const w = world(9);
  act(w);
  const since = Date.parse(w.now()), opened = pulls.map(([number, after]) => ({ number, at: after === null ? null : new Date(since + after * MINUTE).toISOString(), builder: true }));
  for (const list of [opened, [...opened].reverse()]) assert.deepEqual([...state.jobsOf(w.child(A)).buildsNow(list)].sort(), right);
});

// Which of its lanes a task that tracks none of them is read by (programme-own-prs.cjs onOwnLane): one with a gate first, then the newest, in any order.
const ROWS = [
  ['the newest stands first', [[150, null], [140, null]], 150],
  ['a gate is at work on the older one', [[150, null], [140, 'G1']], 140],
  ['a gate at work on each', [[150, 'G1'], [140, 'G1']], 150],
  ['the one it tracks holds no lane, and a build has none yet', [[null, 'G1'], [150, null], [140, null]], 150],
];
for (const [what, lanes, right] of ROWS) test(`break list, third round: onOwnLane: the lane a row is read by never hangs on its place | ${what}`, () => {
  const child = { issue: A, pr: { number: 130, state: 'OPEN' }, prs: [130, 140, 150].map(number => ({ number, state: 'OPEN' })), private: {} };
  for (const order of [lanes, [...lanes].reverse()]) assert.equal(onOwnLane(child, { cyclesOn: () => order.map(([pr, role]) => ({ pr, role })) }).pr.number, right);
});
