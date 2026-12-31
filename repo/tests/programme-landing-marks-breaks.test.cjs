'use strict';

// The break list of the lane a start or a landing step takes (#1808 rows 458, 459, 461 and 462): each place that lets one through, leaves
// something out or takes two things as one, with inputs that meet its condition and must be stopped, counted or shown all the same.
// The last column is what the code before these rows said: with BREAK_LIST_ON=main, on that code's scripts, it is tested instead.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { TASKS: [A, B, C, D, E], MINUTE, HOUR, head, world, finished, update, pushed, closed, later, setAside, asks, step, started, plan, inTurn, folder, marks, rewrite, during, isWrite, cutOff } = require('./support/lane-steps.cjs');

const BAD = { status: 502, json: { message: 'Bad gateway' } };
const gate = (issue, role = 'G0') => w => w.gate(issue, role, `${role.toLowerCase()}-x${issue}`);
const freed = issue => w => w.ok(`interrupt --issue ${issue} --reason ended`);
const goes = (...prs) => w => assert.match(step(w, ...prs), /^goes on/);
const waits = (...prs) => w => { w.lanes(1); assert.equal(step(w, ...prs), 'waits'); w.lanes(9); };
const draft = (number, on = true) => w => w.onGitHub(number, { draft: on });
const unread = w => w.unread();
const listUnread = w => w.github.intercept(call => (/\/pulls\?state=open/.test(call.path) ? BAD : undefined));
const journal = w => w.github.putFile(`state/acme/app/journal/issue-999/other--${w.github.commits}.json`, { at: 1 });
const reopened = number => w => { w.github.prs.get(number).state = 'OPEN'; };
// A plan of `issue`, and `act` when its save begins, or just before that, when it was judged once.
const planBeside = (issue, act) => w => { during(w, isWrite, () => act(w)); return plan(w, issue); };
const planBefore = (issue, act) => w => { let board = false; w.github.intercept(call => { board ||= /stateSnapshot/.test(JSON.stringify(call.body ?? '')); return undefined; }); during(w, call => board && /\/branches\//.test(call.path), () => act(w)); return plan(w, issue); };
const named = (w, words) => { const { error } = inTurn(w, B, ['--queue-full', `${A}=pr #140`]); return error?.code === 'LANE_CAP' && error.message.includes(words) ? `kept for ${words}` : error?.code ?? 'starts'; };
const p = issue => w => plan(w, issue);
const s = (...prs) => w => step(w, ...prs);
const turn = w => started(inTurn(w));
const both = [finished(A, 140), finished(B, 150)];
// Before this change a step left no mark, so \`marks\` is empty there.
const spoil = text => w => { const [file] = marks(w); if (file) rewrite(w, file, typeof text === 'function' ? text(JSON.parse(fs.readFileSync(file, 'utf8'))) : text); };

const CAP = 'LANE_CAP', GO = 'goes on', SAYS = /could not be read/;
// Place: { input: [the lanes, what stands (set up with lanes to spare), what is asked at that limit, the right answer, what main said] }
const PLACES = {
  'programme-start-write.cjs #since: the store has not moved, so what was judged stands': {
    'a landing step was let through meanwhile, which writes nothing there': [1, both, planBefore(C, goes(140)), CAP, 'starts'],
    'two of them, with two lanes': [2, both, planBefore(C, w => { goes(140)(w); goes(150)(w); }), CAP, 'starts'],
    // Known, and left: nothing is locked, so a step let through in the seconds the save itself takes is seen by the next start only.
    'a landing step let through while the save itself is under way': [1, both, w => `${planBeside(C, goes(140))(w)} ${plan(w, D)}`, `starts ${CAP}`, `starts ${CAP}`],
    'the answer to its save was lost, and the same line is run again': [1, [], w => {
      let lost = false;
      w.github.intercept(call => { if (lost || !/git\/refs/.test(call.path)) return undefined; lost = true; w.github.request(call.method, call.path, call.body); return BAD; });
      plan(w, A); const again = plan(w, A); return `${w.cycles().join()} ${again}`;
    }, `#${A} G0 starts`, `#${A} G0 starts`],
    'the branch cannot be read before the save': [1, [], w => { during(w, () => false, () => {}); let board = false; w.github.intercept(call => { board ||= /stateSnapshot/.test(JSON.stringify(call.body ?? '')); return board && /\/branches\//.test(call.path) ? BAD : undefined; }); return `${plan(w, A) === 'starts'} ${w.child(A).gate?.assignment ?? null}`; }, 'false null', 'true [object Object]'],
  },
  'programme-start-write.cjs #since: no task\'s file changed, so what was judged stands': {
    'a journal and another start, one after the other': [1, [], planBeside(A, w => { journal(w); gate(B)(w); }), CAP, 'starts'],
    'more files changed than GitHub names': [1, [], w => {
      w.github.intercept(call => (/\/compare\//.test(call.path) ? { status: 200, json: { status: 'ahead', files: Array.from({ length: 300 }, (_, at) => ({ filename: `state/acme/app/journal/${at}.json` })) } } : undefined));
      return planBeside(A, gate(B))(w);
    }, CAP, 'starts'],
    'another task\'s file was moved away': [1, [], w => {
      w.github.intercept(call => (/\/compare\//.test(call.path) ? { status: 200, json: { status: 'ahead', files: [{ filename: 'state/acme/app/old/x.json', previous_filename: `state/acme/app/issue-${B}.json` }] } } : undefined));
      return planBeside(A, gate(B))(w);
    }, CAP, 'starts'],
    'what changed cannot be read': [1, [], w => { w.github.intercept(call => (/\/compare\//.test(call.path) ? BAD : undefined)); return planBeside(A, gate(B))(w); }, CAP, 'starts'],
  },
  'programme-lane-limit.cjs refuseStart: a start that adds no lane is saved as before': {
    'a look at a pull request that stopped, beside a landing step': [1, [finished(A, 140, { owner: true }), finished(B, 150), goes(150)], w => started(w.reopen(A, 'G2', 'g2-look')), CAP, 'starts'],
    'a fix round for another pull request than the one that lands': [1, [...both, goes(150)], w => started(w.reopen(A, 'G1', 'g1-fix', { fix: 140 })), CAP, 'starts'],
    'a gate that waited for the owner goes on, beside a landing step': [1, [finished(A, 140), w => w.gate(C, 'G0', 'g0-c'), w => w.ok(`return --issue ${C} --consume ${w.back(C, 'g0-c', head(999))} --verdict WAITING_OWNER`), goes(140)], w => started(w.run(`reopen --issue ${C}`, '--reason', 'goes on')), CAP, 'starts'],
    'the same with GitHub not read: a landing goes on, and says so': [1, [...both, goes(150), unread], w => started(w.reopen(A, 'G1', 'g1-fix', { fix: 140 })), /^starts and says: What became of the open pull requests/, /^starts and says/],
  },
  'programme-landing-marks.cjs readable: a mark it cannot use goes uncounted': {
    'an empty file': [1, [...both, goes(140), spoil('')], p(C), SAYS, 'starts'],
    'a state it does not know': [1, [...both, goes(140), spoil(kept => JSON.stringify({ ...kept, value: { ...kept.value, state: 'lands' } }))], p(C), SAYS, 'starts'],
    'one of two, the other stands': [1, [...both, goes(140), spoil('{'), goes(150)], p(C), CAP, 'starts'],
    'the folder cannot be listed': [1, [...both, w => { fs.mkdirSync(path.dirname(folder(w)), { recursive: true }); fs.writeFileSync(folder(w), 'x'); }], p(C), SAYS, 'starts'],
  },
  'programme-landing-marks.cjs #over: the pull request left the open list, so its step is over': {
    'closed, and open again': [1, [...both, goes(140), closed(140), reopened(140)], p(C), CAP, 'starts'],
    'one of the train\'s two merged': [1, [...both, goes(140, 150), w => w.merged(140)], p(C), CAP, 'starts'],
    'another one closed': [1, [...both, goes(140), closed(150)], p(C), CAP, 'starts'],
    'merged, and the list cannot be read': [1, [...both, goes(140), w => w.merged(140), unread], p(C), CAP, /^starts and says/],
  },
  'programme-landing-marks.cjs #over: pushed to since, so its checks speak for it': {
    'pushed to before the step': [1, [finished(A, 140, { owner: true }), pushed(A, 140, { checks: 'GREEN', owner: true }), later(MINUTE), goes(140)], p(C), CAP, 'starts'],
    'a member was pushed to, not the train': [1, [finished(A, 140, { owner: true }), finished(B, 150, { owner: true }), goes(140, 150), later(MINUTE), pushed(B, 150, { checks: 'GREEN', owner: true })], p(C), CAP, 'starts'],
    'another one was pushed to': [1, [finished(A, 140, { owner: true }), finished(B, 150, { owner: true }), goes(140), later(MINUTE), pushed(B, 150, { checks: 'GREEN', owner: true })], p(C), CAP, 'starts'],
    'when it was pushed to is not read': [1, [finished(A, 140, { owner: true }), goes(140), draft(140)], p(C), CAP, 'starts'],
  },
  'programme-landing-marks.cjs #inTime: its time is over': {
    'cut off while it was judged, five minutes ago': [1, [...both, cutOff(140), later(5 * MINUTE)], p(C), CAP, 'starts'],
    'run again at the end of its half hour': [1, [...both, goes(140), later(29 * MINUTE), goes(140), later(29 * MINUTE)], p(C), CAP, 'starts'],
    'over, and another one in its time': [1, [finished(A, 140), later(-20 * MINUTE), goes(140), finished(B, 150), later(25 * MINUTE), goes(150), later(10 * MINUTE)], p(C), CAP, 'starts'],
    'let through ten minutes ahead of a clock that went back': [1, [...both, goes(140), later(-10 * MINUTE)], p(C), CAP, 'starts'],
  },
  'programme-landing-marks.cjs landings: marks that share a pull request are one landing': {
    'two of one each': [2, [...both, goes(140), goes(150)], p(C), CAP, 'starts'],
    'a train and one that is not in it': [2, [...both, finished(C, 160), goes(140, 150), goes(160)], p(D), CAP, 'starts'],
    'a train and its member run alone, with one lane': [1, [...both, goes(140, 150), goes(150)], p(C), CAP, 'starts'],
    'a train, its member\'s mark cannot be read': [1, [...both, goes(140), spoil('{'), goes(140, 150)], p(C), CAP, 'starts'],
  },
  'programme-lane-limit.cjs #count: a landing whose cycle is live has its lane already': {
    'the gate at work is another task\'s': [2, [...both, gate(C), goes(140)], p(D), CAP, 'starts'],
    'its task plans another slice': [2, [...both, w => w.gate(A, 'G0', 'g0-slice', { slice: 'b' }), goes(140)], p(D), CAP, 'starts'],
    'its fix round was stopped since': [1, [...both, goes(140), w => w.reopened(A, 'G1', 'g1-fix', { fix: 140 }), freed(A)], p(C), CAP, 'starts'],
    'its fix round is at work, and another landing has a lane': [2, [...both, goes(140), w => w.reopened(A, 'G1', 'g1-fix', { fix: 140 }), goes(150)], p(C), CAP, 'starts'],
  },
  'programme-lane-limit.cjs #count: a pull request a task has waits by its number, not by its mark': {
    'the task took it over and it is finished': [1, [update(77), gate(D), waits(77), freed(D), finished(E, 77)], turn, CAP, CAP],
    'one of two that wait': [1, [update(77), update(78), gate(D), waits(77), waits(78), freed(D), w => w.built(E, 77), later(7 * HOUR)], turn, CAP, 'QUEUE_ORDER'],
    'it names a task, and no pass has listed it': [1, [w => { w.pr(77, [E]); w.onGitHub(77); }, gate(D), waits(77), freed(D)], turn, CAP, 'starts'],
    'a numbered one waits too': [1, [finished(A, 140), update(77), gate(D), waits(77), freed(D)], w => named(w, 'PR #77 (no task'), 'kept for PR #77 (no task', CAP],
  },
  'programme-landing-marks.cjs #over: a draft or one set aside has no place in the line': {
    'one of a train\'s two is a draft': [1, [update(77), update(78), gate(D), waits(77, 78), freed(D), draft(78)], turn, CAP, 'starts'],
    'another one was set aside': [1, [update(77), update(78), gate(D), waits(77), freed(D), setAside(78)], turn, CAP, 'starts'],
    'a draft, and ready again': [1, [update(77), gate(D), waits(77), freed(D), draft(77), draft(77, false)], turn, CAP, 'starts'],
    'a draft, and the list cannot be read': [1, [update(77), gate(D), waits(77), freed(D), draft(77), listUnread], turn, CAP, /^starts/],
  },
  'programme-lane-limit.cjs landing: its landing\'s own step has its lane': {
    'over its half hour, and a plan took the lane': [1, [...both, goes(140), later(31 * MINUTE), gate(C)], s(140), 'waits', 'waits'],
    'pushed to and done, and a plan took the lane': [1, [finished(A, 140, { owner: true }), goes(140), later(MINUTE), pushed(A, 140, { checks: 'GREEN', owner: true }), gate(C)], s(140), 'waits', 'waits'],
    'the step of another landing': [1, [...both, finished(C, 160), goes(140, 150)], s(160), 'waits', GO],
    'refused before, not let through': [1, [...both, goes(140), w => { w.lanes(1); step(w, 150); w.lanes(9); }], s(150), 'waits', GO],
  },
  'programme-lane-limit.cjs landing: of two that ask at once the later one counts the earlier': {
    'in the same moment, by its number': [1, both, w => { const other = during(w, call => /parent-421/.test(call.path), () => step(w, 150)); return `${step(w, 140)}, ${other.said}`; }, `${GO}, waits`, `${GO}, ${GO}`],
    'the later one first in number': [1, both, w => { const other = during(w, call => /parent-421/.test(call.path), () => { later(1000)(w); return step(w, 140); }); return `${step(w, 150)}, ${other.said}`; }, `${GO}, waits`, `${GO}, ${GO}`],
    'three, with two lanes': [2, [...both, finished(C, 160), goes(140), goes(150)], s(160), 'waits', GO],
    'the earlier one\'s mark cannot be read': [1, [...both, goes(140), spoil('{')], s(150), SAYS, GO],
  },
  'programme-lane-limit.cjs ended: a step with nothing to push gives its lane back': {
    'another landing has a lane': [2, [...both, goes(150)], w => { asks(w, 140)?.ended?.(); gate(C)(w); return plan(w, D); }, CAP, 'starts'],
    'the same step ran twice at once, and the first one ends': [1, both, w => { const first = asks(w, 140); later(1000)(w); goes(140)(w); first?.ended?.(); return plan(w, C); }, CAP, 'starts'],
    'and the second one ends': [1, both, w => { goes(140)(w); later(1000)(w); asks(w, 140)?.ended?.(); return plan(w, C); }, CAP, 'starts'],
    'its mark is gone already': [1, both, w => { const said = asks(w, 140); said?.ended?.(); goes(150)(w); said?.ended?.(); return plan(w, C); }, CAP, 'starts'],
  },
  'programme-lane-limit.cjs LaneBoard now: a build whose pull request closed has no lane': {
    'closed, and open again': [1, [w => w.built(A, 140, { seen: false }), closed(140), reopened(140)], p(B), CAP, CAP],
    'its head stands on another open one': [1, [w => w.built(A, 140, { seen: false }), w => { w.github.addPr(141, { ...w.github.prs.get(140), branch: 'task/141', body: `Refs #${A}` }); w.github.commitPulls.set(head(140), [140, 141]); }, closed(140)], p(B), CAP, 'starts'],
    'another task\'s build came back too': [1, [w => w.built(A, 140, { seen: false }), w => w.built(B, 150, { seen: false }), closed(140)], p(C), CAP, CAP],
    'whose head it is cannot be read': [1, [w => w.built(A, 140, { seen: false }), closed(140), w => w.github.intercept(call => (call.path !== 'graphql' || !/joinedReads|associatedPullRequests/.test(JSON.stringify(call.body)) ? (/\/commits\/[0-9a-f]+\/pulls/.test(call.path) ? BAD : undefined) : BAD))], p(B), CAP, CAP],
  },
  'programme-open-prs.cjs: a draft takes nothing from new work, also with nothing else open': {
    'a gate is at work on it': [1, [finished(A, 140), w => w.reopened(A, 'G1', 'g1-fix', { fix: 140 }), draft(140)], p(B), CAP, CAP],
    'its checks run': [1, [finished(A, 140), pushed(A, 140), w => w.onGitHub(140, { draft: true, checks: 'RUNNING', since: w.now() }), w => w.pass(A, 140, [], new Map([[140, { draft: true, checks: 'RUNNING' }]]))], p(B), CAP, CAP],
    'one of two is ready again': [1, [...both, draft(140), draft(150), draft(150, false)], turn, CAP, CAP],
    'the list cannot be read': [1, [finished(A, 140), draft(140), listUnread], w => started(inTurn(w, B, ['--queue-full', `${A}=pr #140`])), CAP, CAP],
  },
};

for (const [place, inputs] of Object.entries(PLACES)) for (const [input, [live, stands, ask, right, old]] of Object.entries(inputs)) test(`break list: ${place} | ${input}`, () => {
  const said = ask(world(live, ...stands));
  const answer = process.env.BREAK_LIST_ON === 'main' ? old : right;
  if (answer instanceof RegExp) assert.match(said, answer); else assert.equal(said, answer);
});
