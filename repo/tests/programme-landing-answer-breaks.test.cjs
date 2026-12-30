'use strict';

// What the answer must not let through. It frees a lane, takes a review or an answer as still good, leaves something unsaid or
// takes two things as one at the places below; each row meets such a place as written and must still count, ask or be said:
// a plain one, one with a second step behind it, one with a second one open, and one with a read that failed.

const assert = require('node:assert/strict');
const test = require('node:test');
const owed = require('../scripts/toolkit-owed-landing-items.cjs');
const { LaneWorld, head, since, BUMP, CODE } = require('./support/lane-world.cjs');
const { NOW, HOUR, iso } = require('./support/owed-check-fixture.cjs');
const { A, B, C, PR, BUILT, on, stamped, later, queue, status, says, lanes, pass, byController, unread, finished, landing, RED, TRAIN, train, delta, readyOf, handedOver, report, twelve, verdictOf } = require('./support/landing-world.cjs');

const D = 140;
const steps = (...all) => w => { for (const step of all) step(w); };
const done = (issue = A, number = PR, tier = 'NORMAL') => w => finished(w, issue, number, tier);
const lands = options => w => landing(w, options);
const facts = (number, change) => w => on(w, number, typeof change === 'function' ? change(w.github.prs.get(number)) : change);
const wait = hours => w => later(w, hours);
const whole = w => pass(w);
const blind = (pattern = /toolkitMarker/) => w => unread(w, pattern);
const RUNNING = ({ contexts }) => ({ contexts: contexts.map(check => ({ ...check, status: 'IN_PROGRESS', conclusion: null, completedAt: null })) });
const bodied = (number, edit) => w => on(w, number, { body: edit(w.github.prs.get(number).body) });
const reviewedBy = edit => w => { for (const comment of w.github.comments.values()) comment.body = edit(comment.body); };
// Its third head, pushed an hour after the second review: `files` changed since the second.
const third = files => w => { later(w, 1); w.pr(PR, [A], 3); stamped(w, PR); since(w.github, head(PR, 2), head(PR, 3), files); };
const twice = steps(byController, done(), lands({ files: CODE }), whole, wait(5), delta);
const BREAKS = {
  'one that waits only for the owner holds no lane': [
    ['one whose body also lost its UAT line', steps(done(A, PR, 'RISKY'), lands(), bodied(PR, body => body.replace(/UAT:.*/, '')), whole), { lanes: 1, says: /no valid `UAT:` line/, unsaid: /owner's OK/ }],
    ['one that a second review reads since', steps(done(A, PR, 'RISKY'), lands(), whole, w => w.reopened(A, 'G2', 'g2-late'), whole), { lanes: 1, reads: 'IN PROGRESS', says: /G2/ }],
    ['a second one beside it whose checks failed', steps(done(A, PR, 'RISKY'), lands(), done(B, 1200, 'RISKY'), lands({ issue: B, number: 1200 }), facts(1200, pr => ({ contexts: RED(pr.contexts) })), whole), { lanes: 1, reads: 'WAITING MERGE', says: /owner's OK/ }],
    ['one no pass has read yet, and this one cannot', steps(done(A, PR, 'RISKY'), lands(), blind(), whole), { lanes: 1, unsaid: /owner's OK|merge due/ }],
  ],
  'a review of an older head still stands': [
    ['a version and the code beside it', steps(byController, done(), lands({ files: [...BUMP, ...CODE] }), whole), { lanes: 1, says: /needs a second review/, unsaid: /merge due/ }],
    ['a version, then the code in one more push', steps(byController, done(), lands(), w => { w.pr(PR, [A], 3); stamped(w, PR); since(w.github, head(PR), head(PR, 3), [...BUMP, ...CODE]); }, whole), { says: /needs a second review/, unsaid: /merge due/ }],
    ['a second one whose code changed, beside one whose version did', steps(byController, done(), lands(), done(B, 1200), lands({ issue: B, number: 1200, files: CODE }), whole), { lanes: 2, says: /merge due/, other: /PR #1200 - needs a second review/ }],
    ['one whose commits since could not be read', steps(byController, done(), lands({ files: null }), whole), { lanes: 1, says: /reviewed before its last push/, unsaid: /merge due/ }],
  ],
  'a train that nobody pushed to for six hours holds no lane': [
    ['one whose checks still run', steps(train, facts(900, RUNNING), wait(30), whole), { lanes: 1, reads: 'IN PROGRESS' }],
    ['one pushed to again an hour ago', steps(w => train(w, { contexts: RED }), wait(30), w => on(w, 900, { committedAt: w.now() }), wait(1), whole), { lanes: 1, reads: 'IN PROGRESS' }],
    ['a second train that goes on', steps(w => train(w, { contexts: RED }), wait(30), done(C, 1300), w => w.github.addPr(901, { head: head(901), contexts: w.github.prs.get(1300).contexts, branch: 'train/901', body: TRAIN([1300]), committedAt: w.now(), createdAt: w.now() }), whole), { lanes: 1, reads: 'WAITING MERGE' }],
    ['one that a pass cannot read, three hours after its push', steps(w => train(w, { contexts: RED }), wait(3), blind(), whole), { lanes: 1, says: /, as last read/ }],
  ],
  'a landing goes on from its second review': [
    ['a second review that failed', steps(byController, done(), lands({ files: CODE }), whole, wait(5), w => delta(w, 'g2-delta', 'FAIL'), wait(2), whole), { lanes: 1, says: /G1 fix due/, unsaid: /merge due/ }],
    ['code pushed after the second review', steps(twice, third(CODE), whole), { lanes: 1, says: /needs a second review/, unsaid: /merge due/ }],
    ['a second review with no push between, days later', steps(byController, done(), whole, wait(48), w => { w.reopened(A, 'G2', 'g2-same'); w.ok(`return --issue ${A} --consume ${w.back(A, 'g2-same', head(PR))} --verdict ACCEPT`); }, whole), { lanes: 0, reads: 'WAITING MERGE' }],
    ['a pass that cannot read it, two hours after the second review', steps(twice, whole, wait(2), blind(), whole), { lanes: 1, reads: 'IN PROGRESS' }],
  ],
  'merge due says that it can merge': [
    ['a RISKY one with no route stamp of its build', steps(byController, done(A, PR, 'RISKY'), bodied(PR, body => body.replace(BUILT, '')), whole), { says: /route stamp/, unsaid: /merge due|owner's OK/ }],
    ['one with two stamps of its build', steps(byController, done(), bodied(PR, body => `${body}\n${BUILT}`), whole), { says: /route stamp/, unsaid: /merge due/ }],
    ['one off its pin whose review an older head carries', steps(done(A, PR, 'RISKY'), lands(), reviewedBy(body => body.replace('/xhigh', '/low')), whole), { says: /route stamp/, unsaid: /merge due|owner's OK/ }],
    ['one whose review could not be read', steps(byController, done(), blind(/comments/), whole), { unsaid: /merge due$/ }],
  ],
  'a pull request of another account is not ours to land': [
    ['one that also needs a second review', steps(byController, done(), lands({ files: CODE }), facts(PR, { author: 'someone-else' }), whole), { lanes: 0, says: /another account's/ }],
    ['one that also waits for the owner', steps(done(A, PR, 'RISKY'), facts(PR, { author: 'someone-else' }), whole), { lanes: 0, says: /another account's/, unsaid: /owner's OK/ }],
    ['our own one beside it', steps(byController, done(), done(B, 1200), facts(1200, { author: 'someone-else' }), whole), { says: /merge due/, other: /another account's/ }],
    ['one whose author GitHub no longer names', steps(byController, done(), facts(PR, { author: 'ghost' }), whole), { lanes: 0, unsaid: /merge due/ }],
  ],
  'two tasks with one pull request take one lane for it': [
    ['one of the two has a second finished one', steps(byController, done(), done(B, 1200), w => { for (const issue of [A, B]) w.change(issue, doc => { doc.prs = [...doc.prs, { number: issue === A ? 1200 : PR, state: 'OPEN', merge_sha: null }]; return doc; }); }, whole), { next: [[PR, 1200], C] }],
    ['both have one of their own that clashes', steps(byController, done(), done(B, 1200), facts(PR, { mergeable: 'CONFLICTING' }), facts(1200, { mergeable: 'CONFLICTING' }), whole), { next: [[PR], [1200], C] }],
    ['one lands, a clash of another task waits its turn', steps(byController, done(), done(B, 1200), facts(PR, { mergeable: 'CONFLICTING' }), whole), { next: [[1200], [PR], C] }],
    ['neither could be read again, so not known whether the owner is asked', steps(byController, done(), done(B, 1200), whole, blind(), whole), { next: [[PR], [1200], C] }],
  ],
  'a failed read keeps the last answer': [
    ['one that clashed with main when last read', steps(byController, done(), facts(PR, { mergeable: 'CONFLICTING' }), whole, blind(), whole), { lanes: 0, unsaid: /merge due$|owner's OK/ }],
    ['one that waited for the owner, pushed to since', steps(done(A, PR, 'RISKY'), whole, lands({ files: CODE }), blind(), whole), { lanes: 1, unsaid: /owner's OK/ }],
    ['a second one that finished since', steps(done(A, PR, 'RISKY'), whole, done(B, 1200, 'RISKY'), blind(), whole), { says: /owner's OK, as last read/, other: /^(?!.*owner's OK)/ }],
    ['one that a later pass reads again', steps(done(A, PR, 'RISKY'), whole, blind(), whole, w => w.github.hooks.splice(0), whole), { says: /owner's OK/ }],
  ],
};
for (const [place, rows] of Object.entries(BREAKS)) for (const [what, run, want] of rows) test(`${place}; not for: ${what}`, () => {
  const w = new LaneWorld({ tasks: [A, B, C, D] });
  run(w);
  if (want.lanes !== undefined) assert.equal(lanes(w), want.lanes, says(w, A));
  if (want.reads) assert.equal(status(w, A), want.reads);
  if (want.says) assert.match(says(w, A), want.says);
  if (want.unsaid) assert.doesNotMatch(says(w, A), want.unsaid);
  if (want.other) assert.match(says(w, B), want.other);
  if (want.next) assert.deepEqual(w.cached().picks.filter(pick => !pick.more).slice(0, want.next.length).map(({ issue, landing: one }) => one?.prs.map(({ pr }) => pr) ?? issue), want.next);
});

// The same at the turn end: a ready line dropped as its review stands, and a landing named in place of a start.
const reads = (w, ...prs) => ({ items: prs.map(pr => ({ pr })) });
const clash = (...all) => steps(...all.flatMap(([issue, number]) => [done(issue, number), facts(number, { mergeable: 'CONFLICTING' })]), whole);
for (const [what, setup, cap, read, expected] of [
  ['two that need a repair, both lanes free', clash([A, PR], [B, 1200]), 2, {}, /land PR #1100 of #110 \(conflicts with main\), then land PR #1200 of #120 \(conflicts with main\) before any new gate$/],
  ['one named already above, a second one not', clash([A, PR], [B, 1200]), 2, { items: [{ pr: PR }] }, /: land PR #1200 of #120 \(conflicts with main\) before any new gate$/],
  ['one the owner is asked about now, a second one to repair', clash([A, PR], [B, 1200]), 1, { ownerWait: [PR] }, /land PR #1200 of #120/],
  ['one while the lane cap could not be read', clash([A, PR]), null, {}, null],
]) test(`the turn end names each landing that has a free lane; not for: ${what}`, () => {
  const w = new LaneWorld({ tasks: [A, B] });
  w.lanes(cap ?? 1);
  byController(w);
  setup(w);
  const { items, notes } = owed.freeSlots({ cache: { lanes: w.cached(), net: [] }, landing: { read: true, open: [], ownerWait: [], items: [], ...read }, governed: [], liveLanes: () => { if (cap === null) throw new Error('unread'); return cap; }, report });
  if (expected) assert.match(items.map(({ text }) => text).join('\n'), expected);
  else assert.deepEqual([items, notes.map(({ kind }) => kind)], [[], ['settings']], 'it says that the cap was not read');
});
for (const [what, files, options] of [
  ['its code changed since', CODE],
  ['a version and its code changed since', [...BUMP, ...CODE]],
  ['a FAIL came after that PASS', BUMP, { more: fx => fx.github.addComment(21, { ...verdictOf('FAIL', 'd'.repeat(40)), createdAt: iso(NOW - HOUR / 2) }) }],
  ['a second build is ready beside it', BUMP, { others: [2] }],
]) test(`a ready line goes only where the review stands; not for: ${what}`, t => {
  const said = readyOf(handedOver(t, files, options));
  assert.match(said, what.startsWith('a second') ? /PR #22 \(#12\) is ready for review/ : /PR #21 \(#11\) is ready for review/);
});

// The finder's order of twelve: queue numbers against pull request numbers (200 down to 189, numbered 1 to 12).
const naming = (number, ...tasks) => live => { const pull = live.pulls.find(entry => entry.number === number); pull.body = `${pull.body.replace(/Refs #\d+/, '')}${tasks.map(issue => `Refs #${issue}`).join('\n')}`; };
for (const [what, change, first, left] of [
  ['one that names no task goes last', naming(200), 199, 200],
  ['one that names a second, lower task goes by that one', naming(189, 21, 10), 189, 192],
  ['one whose task has no number goes last', live => { delete live.queue[10]; }, 199, 200],
  ['two tasks with one number go by the lower pull request', live => { live.queue[18] = 10; live.queue[19] = 9; live.queue[20] = 9; }, 200, 191],
]) test(`more than nine go by queue number: ${what}`, t => {
  const { members } = twelve(t, {}, change);
  assert.equal(members.length, 9);
  assert.ok(members.includes(first) && !members.includes(left), members.join());
});

// Row 382: the heads a review came back at stay known.
const crowded = w => w.change(A, doc => { doc.prs = [...Array.from({ length: 24 }, (_, at) => ({ number: 2000 + at, state: 'MERGED', merge_sha: null })), ...doc.prs]; return doc; });
const crowd = w => { for (let at = 0; at < 24; at += 1) w.github.addPr(2000 + at, { head: head(2000 + at), state: 'MERGED', merged: true, body: `Refs #${A}` }); crowded(w); };
const inReview = steps(w => w.built(A, PR), crowd, w => w.gate(A, 'G2', 'g2-1100', { over: true }));
const pushed = turn => w => { later(w, 1); w.pr(PR, [A], turn); w.ok('refresh'); };
for (const [what, run] of [
  ['one push', steps(inReview, pushed(2))],
  ['three pushes', steps(inReview, pushed(2), pushed(3), pushed(4))],
  ['a push, a second pull request open beside it', steps(inReview, w => w.pr(1200, [A]), w => w.change(A, doc => { doc.prs = [...doc.prs, { number: 1200, state: 'OPEN', merge_sha: null }]; return doc; }), pushed(2))],
  ['a push that a pass could not read', steps(inReview, w => unread(w, /toolkitMarker/), pushed(2))],
]) test(`a review keeps its pull request's number through ${what}, with 24 merged ones on the task`, () => {
  const w = new LaneWorld({ tasks: [A, B] });
  run(w);
  assert.match(says(w, A), /PR #1100 - G2/);
});
