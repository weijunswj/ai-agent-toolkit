'use strict';

// Which job of one task made an open pull request that no return has named yet (#1808 rows 479 and 490): the jobs #250 has, by how many
// such pull requests it lists and by what the record names of the first. Each answer: whose it is, the lanes #250 holds and what its board
// line says. Every pull request here has checks that run, so one that is counted beside the build that made it shows as a second lane.

const assert = require('node:assert/strict');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { PullMakers } = require('../../skills/github-program-reconciler/scripts/programme-jobs.cjs');
const { LaneChat } = require('./support/lane-turn-end.cjs');
const { NOW } = require('./support/owed-check-fixture.cjs');
const { TASKS: [A, B, C], MINUTE, head, later, world } = require('./support/lane-steps.cjs');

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
const plan = (w, name) => { later(MINUTE)(w); w.gate(A, 'G0', `g0-${name}`, slice(name)); };
// A pass that could not read its pull requests.
const unread = w => w.change(A, doc => { doc.private.open_prs = doc.private.open_prs.map(entry => ({ ...entry, checks: 'UNREAD', pushed: null })); return doc; });
const both = [A, B], PLAN = 'new plan - G0', UNREAD = 'checks not known';
const BREAKS = {
  'worked live: a job still at work is one whose gate is no plan and did not end': [
    ['its builder returned at a head no pass has read', w => { JOBS['one at work, one stopped'](w); opens(w, 140); listed(w, 140); later(MINUTE)(w); w.pr(140, [A], 2); w.back(A, 'g1-page', head(140, 2)); }, 'page', 1, null],
    ['a plan at work in the job whose build was stopped, beside a builder', w => { build(w, 'old'); stop(w, 'old'); plan(w, 'old'); build(w, 'page'); opens(w, 140); listed(w, 140); }, 'page', 2, `${PLAN} / ${on(140)}`],
    ['a second one open, where the record names the first as the one of the job at work', w => { JOBS['one at work, one stopped'](w); opens(w, 140); listed(w, 140); w.back(A, 'g1-page', head(140)); opens(w, 150); listed(w, 140, 150); }, 'page old', 2, `${runs(150)} / ${runs(140)}`],
    ['its pull request was not read', w => { JOBS['one at work, one stopped'](w); opens(w, 140); listed(w, 140); unread(w); }, 'page', 1, on(140)],
  ],
  'could: one last pushed to before a builder began is not that builder\'s': [
    ['pushed while the stopped one was at work, and a builder began since', w => { build(w, 'old'); opens(w, 140); listed(w, 140); stop(w, 'old'); build(w, 'page'); }, 'old', 2, `${NEW} / ${runs(140)}`],
    ['the same with two stopped ones', w => { build(w, 'old'); build(w, 'older'); opens(w, 140); listed(w, 140); stop(w, 'old'); stop(w, 'older'); build(w, 'page'); }, '#250', 2, `${NEW} / ${runs(140)}`],
    ['and a second one, opened since that builder began', w => { build(w, 'old'); opens(w, 140); listed(w, 140); stop(w, 'old'); build(w, 'page'); opens(w, 150); listed(w, 140, 150); }, 'old page', 2, `${on(150)} / ${runs(140)}`],
    ['when it was pushed to was not read', w => { build(w, 'old'); opens(w, 140); listed(w, 140); stop(w, 'old'); build(w, 'page'); unread(w); }, 'page', 1, on(140)],
  ],
  'only: the one job that could have made it, else the one of those at work': [
    ['a builder that took over from a stopped one in the same job', w => { build(w, 'page'); stop(w, 'page'); build(w, 'page', 'g1-again'); opens(w, 140); listed(w, 140); }, 'page', 1, on(140)],
    ['two stopped ones beside it', w => { JOBS['two stopped'](w); build(w, 'page'); opens(w, 140); listed(w, 140); }, 'page', 1, on(140)],
    ['two at work, and a second one open that the record names', w => { JOBS['two at work'](w); opens(w, 140); listed(w, 140); w.back(A, 'g1-side', head(140)); opens(w, 150); listed(w, 140, 150); }, 'side page', 2, `${on(150)} / ${runs(140)}`],
    ['two at work, its pull request was not read', w => { JOBS['two at work'](w); opens(w, 140); listed(w, 140); unread(w); }, '#250', 2, `${NEW} / ${NEW}`],
  ],
  'free: one no builder of the task can have made is left out': [
    ['opened by hand before the builder began, and not pushed to since', w => { opens(w, 140); listed(w, 140); build(w, 'page'); }, 'nobody', 1, on(140)],
    ['the same beside a stopped one that began later too', w => { opens(w, 140); listed(w, 140); JOBS['one at work, one stopped'](w); }, 'nobody', 1, NEW],
    ['and a second one that the builder opened', w => { opens(w, 140); listed(w, 140); build(w, 'page'); opens(w, 150); listed(w, 140, 150); }, 'nobody page', 2, `${on(150)} / ${runs(140)}`],
    ['opened by hand, not read since', w => { opens(w, 140); listed(w, 140); build(w, 'page'); unread(w); }, 'page', 1, on(140)],
  ],
  'sure: a job that could have made two of them is named for none, but for the tracked one where it alone could': [
    ['one builder, two open, the task tracks the second', w => { build(w, 'page'); opens(w, 140); opens(w, 150); listed(w, 150, 140); }, 'nobody page', 1, on(150)],
    ['one at work and one stopped, two open, the task tracks the second', w => { JOBS['one at work, one stopped'](w); opens(w, 140); opens(w, 150); listed(w, 150, 140); }, '#250 #250', 1, NEW],
    ['two at work, one of two was pushed before the second began', w => { build(w, 'side'); opens(w, 140); listed(w, 140); build(w, 'page'); opens(w, 150); listed(w, 140, 150); }, 'side #250', 2, `${on(140)} / ${NEW}`],
    ['one at work and one stopped, two open and neither read', w => { JOBS['one at work, one stopped'](w); opens(w, 140); opens(w, 150); listed(w, 140, 150); unread(w); }, '#250 #250', 1, NEW],
  ],
  'more open than builders: only the tracked one is the task\'s': [
    ['two at work, three open', w => { JOBS['two at work'](w); opens(w, 140); opens(w, 150); opens(w, 151); listed(w, 140, 150, 151); }, '#250 nobody', 2, `${NEW} / ${NEW}`],
    ['one at work and one stopped, three open', w => { JOBS['one at work, one stopped'](w); opens(w, 140); opens(w, 150); opens(w, 151); listed(w, 140, 150, 151); }, '#250 nobody', 1, NEW],
    ['one stopped, two open, the second names another task too', w => { JOBS['one stopped'](w); opens(w, 140); opens(w, 150, both); listed(w, 140, 150); }, 'old nobody', 1, runs(140)],
    ['one stopped, two open and neither read', w => { JOBS['one stopped'](w); opens(w, 140); opens(w, 150); listed(w, 140, 150); unread(w); }, 'old nobody', 1, `PR #140 - G1 interrupted, ${UNREAD}`],
  ],
  'taken: one of no named job has no lane of its own while a job at work may have made it': [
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
    ['one opened by hand before it began, with the higher number', w => { opens(w, 150); listed(w, 150); build(w, 'page'); opens(w, 140); listed(w, 150, 140); }, ['slice page PR #140', 'slice page PR #150'], on(140)],
    ['one opened by hand before it began, beside an accepted job', w => { accepted(w); opens(w, 140); listed(w, 140, 130); build(w, 'page'); opens(w, 150); listed(w, 140, 150, 130); }, ['slice page PR #140', 'slice page PR #150'], on(150)],
    ['two opened by hand before it began', w => { opens(w, 140); opens(w, 151); listed(w, 140, 151); build(w, 'page'); opens(w, 150); listed(w, 140, 150, 151); }, ['slice page PR #140', 'slice page PR #150'], on(150)],
    ['one opened by hand, and when each was pushed to was not read', w => { opens(w, 140); listed(w, 140); build(w, 'page'); opens(w, 150); listed(w, 140, 150); unread(w); }, ['slice page PR #140'], on(140)],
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
