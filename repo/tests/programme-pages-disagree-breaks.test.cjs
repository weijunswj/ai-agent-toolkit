'use strict';

// Break list (#1808 rows 476, 479 and 490): each place where the count of lanes settles what one pull request is from what several tasks' pages say of it, by inputs that meet its condition: plain, a second job or pull request beside it, a page that says otherwise and was read earlier or later, and a read
// that failed. The right number is written first; the queue, a start at that limit and the turn end are asked, on worlds that the real commands make (only what a pass writes is written here).
// The failures it prevents: a pull request that one page calls closed, and that was opened again, counted as nothing, so a start went past the limit; and a builder whose own one only another page lists taken to have made a second one, so a start below the limit was refused.
// Each input: [the right number, the world, what main said, what the branch said before this]. The last two are queue/turn end/start at that limit, and null where it said what is said now. `late`: the turn end's file holds what the pages say, and the queue and a start ask GitHub first, so till the next pass it counts one too many.

const assert = require('node:assert/strict');
const test = require('node:test');
const { head } = require('./support/lane-world.cjs');
const S = require('./support/lane-steps.cjs');
const { lanesNow } = require('../scripts/toolkit-owed-landing-items.cjs');
const { A, B, C, aboard, answers, build, go, later, opens, readsShut, stop, world } = require('./support/lane-moments.cjs');

const all = (...acts) => w => { for (const act of acts) { act(w); later(w); } };
const late = (live, end) => ({ live, end });
// A pass reads `issue`'s page: it tracks the first of `numbers` and lists them all.
const reads = (issue, ...numbers) => w => w.pass(issue, numbers[0], numbers.slice(1));
const unread = (issue, number, ...more) => w => w.pass(issue, number, more, new Map([[number, { checks: 'UNREAD' }]]));
const shut = number => w => { w.github.prs.get(number).state = 'CLOSED'; };
const again = number => w => { w.github.prs.get(number).state = 'OPEN'; };
const pushed = (number, turn = 2) => w => w.pr(number, [], turn);
const runs = number => w => { w.checking.add(number); w.onGitHub(number, { checks: 'RUNNING' }); };
const rests = number => w => { w.checking.delete(number); w.onGitHub(number, {}); };
const merges = number => w => w.merged(number);
// What a page says with its reading of `number`, or the heads it knows of it, left out.
const without = (issue, number, part = 'open_prs') => w => w.change(issue, doc => ({ ...doc, private: { ...doc.private, [part]: doc.private[part].filter(({ pr }) => pr !== number) } }));
const rides = (issue, trains, checks) => w => aboard(w, issue, trains, checks);
// The task tracks none any more, and its page lists what it did.
const untracked = issue => w => w.change(issue, doc => ({ ...doc, pr: { ...doc.pr, number: null, state: null, head: null, checks: { state: 'UNKNOWN', required_total: 0, required_passed: 0, at_head: null } } }));
const opened = (number, names = [A, B], run = true) => w => opens(w, number, names, run);
const built = (issue, number, more = {}) => w => w.built(issue, number, { names: [A, B], ...more });
const fixes = (issue, number, more = {}) => w => go(w, issue, 'G1', `g1-fix-${number}`, { fix: number, ...more });
const stops = (issue, slice = null) => w => stop(w, slice, issue);
const works = (issue, slice = null) => w => build(w, slice, issue);

// B's pull request 140 is closed, which a pass wrote on B's page, and B's build is stopped.
const closed = all(built(B, 140), stops(B), shut(140), readsShut(B, 140));
// It was opened again and runs, and A's page, read since, lists it.
const back = all(closed, again(140), runs(140), reads(A, 140));
// B made 140, its review passed, and a landing brought main to it, so its landing is under way.
const lands = all(built(B, 140), w => w.passed(B, 140), S.pushed(B, 140, { checks: 'GREEN' }), reads(B, 140));

const PLACES = {
  'landed by any page is over': {
    'the builder whose record names it is another task\'s, and that page was read before': [0, all(opened(140), reads(A, 140), fixes(A, 140), stops(A), rests(140), merges(140), reads(B, 140)), '0/1/starts', '0/1/starts'],
    'a second one of that builder runs': [1, all(opened(140), opened(141, [A]), reads(A, 140, 141), fixes(A, 141), stops(A), merges(140), reads(B, 140)), '1/2/waits', '1/2/waits'],
    'two pages read before that still show it running': [0, all(opened(140), reads(A, 140), reads(C, 140), merges(140), reads(B, 140)), '0/1/starts', '0/1/starts'],
    'its checks were not read by the page that still shows it open': [0, all(opened(140), unread(A, 140), merges(140), reads(B, 140)), '0/1/starts', '0/1/starts'],
    'a builder at work on the next one, which the page that says it landed lists': [1, all(opened(140), reads(A, 140), merges(140), works(B), opened(142, [B]), reads(B, 140, 142)), '1/2/waits', '1/2/waits'],
    'a step of its landing was let through, which is over too': [0, all(opened(140), reads(A, 140), w => assert.equal(S.step(w, 140), 'goes on'), merges(140), reads(B, 140)), '0/1/starts', '0/1/starts'],
    'the same, and a step of another one': [1, all(opened(140), reads(A, 140), S.update(150), w => assert.equal(S.step(w, 140), 'goes on'), w => assert.equal(S.step(w, 150), 'goes on'), merges(140), reads(B, 140)), '0/1/waits', '1/2/waits'],
    'its landing was under way by the page read before': [0, all(lands, merges(140), reads(A, 140)), '0/1/starts', '0/1/starts'],
  },
  'a page that knows a newer head was read later, and the other says nothing of it any more': {
    'closed by the one read before, and it runs since': [1, all(closed, again(140), pushed(140), runs(140), reads(A, 140)), null, '0/0/starts'],
    'it runs by the one read before, and is closed since': [0, all(built(B, 140), stops(B), runs(140), reads(A, 140), reads(B, 140), pushed(140), shut(140), readsShut(B, 140)), '0/1/starts'],
    'the same, and a second one runs': [1, all(built(B, 140), stops(B), runs(140), opened(141, [A]), reads(A, 141, 140), reads(B, 140), pushed(140), shut(140), readsShut(B, 140))],
    'it ran by the one read before, and is done since': [0, all(built(B, 140), stops(B), runs(140), reads(A, 140), reads(B, 140), pushed(140), rests(140), reads(B, 140)), null, '0/1/starts'],
    'no heads are kept on the page that says it runs, so nothing tells which was read later': [late(0, 1), all(built(B, 140), stops(B), runs(140), opened(149, [A], false), reads(A, 149, 140), without(A, 140, 'pr_heads'), reads(B, 140), pushed(140), shut(140), readsShut(B, 140)), '0/0/starts', '0/0/starts'],
    'each page knows one that the other does not': [late(0, 1), all(built(B, 140), stops(B), runs(140), reads(A, 140), pushed(140), shut(140), readsShut(B, 140), without(B, 140, 'pr_heads'), pushed(140, 3), readsShut(B, 140))],
  },
  'closed by one page is open where another says so and nothing tells which was read later': {
    'it was opened again and runs': [1, back, null, '0/0/starts'],
    'the same, and a builder of the other task, older than it, is at work beside that': [2, all(works(A), back), '1/1/starts', '1/1/starts'],
    'two pages say closed, and a third that it runs': [1, all(built(B, 140), stops(B), shut(140), readsShut(B, 140), readsShut(A, 140), again(140), runs(140), reads(C, 140)), null, '0/0/starts'],
    'it runs by the page read before, and was closed since': [late(0, 1), all(built(B, 140), stops(B), runs(140), reads(A, 140), shut(140), readsShut(B, 140)), null, '0/0/starts'],
    'every page says closed': [0, all(closed, readsShut(A, 140))],
    'it was opened again, and its checks were not read': [1, all(closed, again(140), unread(A, 140)), null, '0/0/starts'],
    'it was opened again and is done': [0, all(closed, again(140), rests(140), reads(A, 140))],
  },
  'it moves where any page that has read it shows it moving': {
    'done by the page read before, and it runs since': [1, all(built(B, 140), stops(B), runs(140), reads(A, 140)), '1/0/waits'],
    'it ran by the page read before, and is done since': [late(0, 1), all(built(B, 140), stops(B), runs(140), reads(A, 140), rests(140), reads(B, 140)), '0/0/starts'],
    'done by one page, and never read by the other': [0, all(built(B, 140), stops(B), opened(149, [A], false), reads(A, 149, 140), without(A, 140))],
    'its checks were not read by one page, and it is done by the other': [late(0, 1), all(built(B, 140), stops(B), unread(A, 140), rests(140), reads(B, 140)), '0/0/starts'],
    'a second one of the same builder runs beside one that is done': [1, all(built(B, 140), w => go(w, B, 'G1', 'g1-141', { over: true }), opened(141, [B]), w => w.back(B, 'g1-141', head(141)), stops(B), reads(B, 140, 141), reads(A, 140))],
  },
  'it is aboard a merge train where any page says so, and the train\'s checks are then its own': {
    'the other page was read before it joined, and the train runs': [1, all(built(A, 140), stops(A), reads(A, 140), reads(B, 140), rides(A, { 140: 170 })), null, '1/0/waits'],
    'the same with the pages the other way round': [1, all(built(B, 140), stops(B), reads(B, 140), reads(A, 140), rides(B, { 140: 170 }))],
    'its own checks run by the page read before': [1, all(built(B, 140), stops(B), runs(140), reads(A, 140), reads(B, 140), rests(140), rides(B, { 140: 170 }))],
    'a second one aboard, which only one page lists': [1, all(built(A, 140), stops(A), built(B, 141), stops(B), reads(B, 141, 140), rides(A, { 140: 170, 141: 170 })), null, '1/0/waits'],
    'the train\'s checks were not read': [1, all(built(A, 140), stops(A), reads(B, 140), rides(A, { 140: 170 }, 'UNREAD')), null, '1/0/waits'],
  },
  'its landing is under way where any page says so': {
    'another page, read since, shows it done': [1, all(lands, reads(A, 140))],
    'another page, read before, shows it done too, and a second landing runs beside it': [2, all(built(B, 140), w => w.passed(B, 140), reads(A, 140), S.pushed(B, 140, { checks: 'GREEN' }), reads(B, 140), built(A, 141, { tracks: 141, others: [140] }), w => w.passed(A, 141), S.pushed(A, 141, { checks: 'GREEN' }), reads(A, 141, 140))],
    'another page knows a newer head, at which its checks are done': [1, all(lands, reads(A, 140), pushed(140, 3), reads(A, 140))],
    'another page, read since, says that it was closed': [late(0, 1), all(lands, shut(140), readsShut(A, 140))],
  },
  'a builder of whose own one is open on any page has made no other': {
    'its own is on the other page alone, and its page lists one opened since': [1, all(opened(139, [B], false), reads(B, 139), works(B), opened(140, [A], false), reads(A, 140), w => w.back(B, `g1-${B}`, head(140)), opened(142, [B]), reads(B, 139, 142), reads(A, 140)), null, '2/2/waits'],
    'its own runs there, closed by its own page': [1, all(works(B), opened(140), w => w.back(B, `g1-${B}`, head(140)), shut(140), readsShut(B, 140), again(140), opened(142, [B]), readsShut(B, 140, 142), reads(A, 140), stops(B)), null, '0/0/starts'],
    'its own is closed on every page, and it is at work on the next': [1, all(works(B), opened(140), w => w.back(B, `g1-${B}`, head(140)), shut(140), readsShut(A, 140), works(B, 'two'), opened(142, [B]), readsShut(B, 140, 142), stops(B, 'main'))],
    'a second builder of its task, which has none, is at work': [1, all(opened(139, [B], false), reads(B, 139), works(B), works(B, 'two'), opened(140, [A], false), reads(A, 140), w => w.back(B, `g1-${B}`, head(140)), stops(B, 'main'), opened(142, [B]), reads(B, 139, 142), reads(A, 140))],
  },
  'a review is on the one it reads, whichever page shows that open': {
    'its own page says closed, and it runs by the other': [1, all(built(B, 140), w => go(w, B, 'G2', 'g2-140', { over: true }), shut(140), readsShut(B, 140), again(140), runs(140), reads(A, 140)), '2/2/waits'],
    'the same, and a second one runs that the other task works on': [2, all(built(B, 140), w => go(w, B, 'G2', 'g2-140', { over: true }), opened(141, [A]), shut(140), readsShut(B, 140), again(140), runs(140), reads(A, 140, 141), fixes(A, 141)), '3/3/waits'],
    'it is closed on every page': [1, all(built(B, 140), w => go(w, B, 'G2', 'g2-140', { over: true }), shut(140), readsShut(B, 140), readsShut(A, 140))],
  },
  'a builder can have made one that its own page calls closed, while another shows it open': {
    'it runs, and no record names it': [1, all(works(B), opened(140), shut(140), readsShut(B, 140), again(140), reads(A, 140)), '2/2/waits', '2/2/waits'],
    'it was opened before that builder began': [2, all(opened(140), works(B), shut(140), readsShut(B, 140), again(140), reads(A, 140))],
    'the other task\'s builder returned on it': [2, all(works(B), built(A, 140), stops(A), shut(140), readsShut(B, 140), again(140), runs(140), reads(A, 140))],
    'the other task\'s review returned on it, and no record says who built it': [2, all(works(A), opened(140), reads(A, 140), reads(B, 140), w => go(w, B, 'G2', 'g2-140'), w => w.back(B, 'g2-140', head(140)), stops(B))],
    'the builder before it returned on it, and GitHub gave no time that it was opened': [2, all(built(B, 140), w => w.passed(B, 140), w => w.reopened(B, 'G1', 'g1-next'), w => w.launched(B, 'g1-next'), runs(140), w => { w.github.prs.get(140).createdAt = null; }, reads(B, 140))],
    'its page does not have it at all': [2, all(works(B), opened(140), reads(A, 140))],
  },
  'a landing that the record says is under way counts, though no record names that pull request': {
    'the head its review accepted is dropped from its page': [1, all(opened(141, [B], false), built(B, 140), w => w.passed(B, 140), reads(A, 140), S.pushed(B, 141, { checks: 'GREEN' }), reads(B, 141), without(B, 140, 'pr_heads'), untracked(B)), '0/0/starts', '0/0/starts'],
  },
};
for (const [place, inputs] of Object.entries(PLACES)) for (const [what, [right, make, main = null, branch = null]] of Object.entries(inputs)) test(`${place}: ${what}: ${right.live ?? right}${right.end ? `, and ${right.end} at the turn end` : ''}`, t => {
  const w = world(); make(w); w.cached(); later(w);
  const live = right.live ?? right, end = right.end ?? right, got = answers(t, w, live);
  if (process.env.SAY) console.log(`SAY ${what} = ${got.queue}/${got.end}/${got.start === 'starts' ? 'starts' : 'waits'}`);
  assert.deepEqual(got, { queue: live, end, start: live ? 'LANE_CAP' : 'starts' }, `main said ${main ?? 'the same'}, the branch before ${branch ?? 'the same'}`);
});

// A review that was recorded here since the last whole read, and whose start names no pull request, is on the one of its task, whichever page lists that. [the right number, the world].
// The failure it prevents: it was taken for one more piece beside the pull request that it reads, so the turn end named one free lane too few.
const REVIEWS = {
  'its own page lists it': [1, all(built(B, 140), stops(B), runs(140), reads(B, 140))],
  'only another page lists it': [1, all(opened(139, [B], false), reads(B, 139), fixes(B, 140), stops(B), reads(A, 140))],
  'its own page calls it closed, and it runs again by another': [1, all(built(B, 140), stops(B), shut(140), readsShut(B, 140), again(140), runs(140), reads(A, 140))],
  'it has landed by another page, so the review is a piece of its own': [1, all(built(B, 140), stops(B), runs(140), reads(B, 140), merges(140), reads(A, 140))],
  'its checks are done': [1, all(built(B, 140), stops(B), reads(B, 140))],
  'a second one of its task runs beside it': [2, all(built(B, 140), stops(B), runs(140), reads(B, 140), works(A), opened(141, [A]), reads(A, 141))],
  'its checks were not read': [1, all(built(B, 140), stops(B), unread(A, 140), readsShut(B, 140))],
};
for (const [what, [right, make]] of Object.entries(REVIEWS)) test(`a review that names no pull request: ${what}: ${right}`, () => {
  const w = world(); w.pr(140, [A, B]); w.github.prs.get(140).createdAt = w.now(); if (what.startsWith('only another')) w.checking.add(140);
  make(w); w.cached(); later(w);
  const recorded = [{ issue: B, assignment: 'g2-review', closed: null, at: w.now() }];
  assert.equal(lanesNow({ cache: w.kept(), landing: {}, live: 9, here: { marks: { steps: [], waits: [] }, recorded } }).inUse, right);
});
