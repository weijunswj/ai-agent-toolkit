'use strict';

// The break list of the one count of free lanes (#1808 rows 473, 476, 478 and 479): each place that leaves something out of that
// count, lets a start through, takes two things as one or says nothing, with inputs that meet its condition and must be counted, told
// or stopped all the same. The last column is what the code before these rows said: with BREAK_LIST_ON=main, on that code's scripts,
// it is tested instead.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
const cache = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
const { TASKS: [A, B, C, D, E], MINUTE, HOUR, head, world, finished, update, pushed, later, setAside, step, plan, midPass, patched, marks, rewrite, refused } = require('./support/lane-steps.cjs');
const { LaneChat } = require('./support/lane-turn-end.cjs');
const { REPOSITORY } = require('./support/lane-world.cjs');
const { NOW } = require('./support/owed-check-fixture.cjs');

const BAD = { status: 502, json: { message: 'Bad gateway' } };
const LISTED = /\/pulls\?state=open/;
// A turn end in short: the free lanes and the tasks or the landings it names, that they were not checked, or nothing.
const short = text => {
  const free = /(\d+) lanes? free/.exec(text)?.[1], of = pattern => [...(pattern.exec(text)?.[1] ?? '').matchAll(/#(\d+)/g)].map(match => match[1]).join(' ');
  if (free !== undefined) return `${free} free: ${/free \([^)]*\): land /.test(text) ? `land ${of(/: (land .*?) before any new gate/)}` : of(/lanes are taken: (.*?) \(a task that waits/)}`;
  return /free lanes were not checked|Not checked live: the open pull requests/.test(text) ? 'says what it could not check' : 'nothing';
};
const say = chat => { const { output } = chat.end(); return short([output?.reason, output?.systemMessage].filter(Boolean).join('\n')); };
const start = (issue, gate = 'G0', ...lines) => [`${gate} #${issue}`, gate, `${gate.toLowerCase()}-${issue}-x`, ...lines];
const chatOf = (w, t, starts) => { const chat = new LaneChat(t, w); for (const one of starts) chat.waits(...one); return chat; };
// What a turn end says after each of `acts`, with `starts` that wait.
const end = (starts = [], ...acts) => (w, t) => { for (const act of acts) act(w); return say(chatOf(w, t, starts)); };
const unlisted = (starts = [], ...acts) => (w, t) => { for (const act of acts) act(w); const chat = chatOf(w, t, starts); chat.fx.github.intercept(call => (LISTED.test(call.path) ? BAD : undefined)); return say(chat); };
const noCap = (starts = [], ...acts) => (w, t) => { for (const act of acts) act(w); const chat = chatOf(w, t, starts); chat.fx.deps.liveLanes = () => null; return say(chat); };

const gate = (issue, role = 'G0', id = `${role.toLowerCase()}-${issue}-x`) => w => w.gate(issue, role, id);
const freed = issue => w => w.ok(`interrupt --issue ${issue} --reason ended`);
const goes = number => w => assert.match(step(w, number), /^goes on/);
const look = w => w.cached();
const fileOf = w => cache.cacheFile(REPOSITORY, { attentionDir: w.attentionDir });
const edited = change => w => { const kept = JSON.parse(fs.readFileSync(fileOf(w), 'utf8')); change(kept); fs.writeFileSync(fileOf(w), JSON.stringify(kept)); };
// What happens while the picture stays as it was before it.
const behind = (...acts) => w => { const kept = fs.readFileSync(fileOf(w), 'utf8'); for (const act of acts) act(w); fs.writeFileSync(fileOf(w), kept); };
const record = (issue, role = 'G0') => w => { gate(issue, role)(w); w.launched(issue, `${role.toLowerCase()}-${issue}-x`); };
const draft = (number, on = true) => w => w.onGitHub(number, { draft: on });
const both = [finished(A, 140), finished(B, 150)];

// A turn end, a wait recorded for it, and what the next one says after `acts`.
const waited = (starts, ...acts) => (w, t) => { const chat = chatOf(w, t, starts); say(chat); assert.match(chat.wait(), /^Saved: /); for (const act of acts) act(w, chat); return say(chat); };
const queue = (...acts) => w => { for (const act of acts) act(w); const { lanes, queue: { next, landing } } = w.ok('show --queue'); return `${lanes.cycles.length} in use, next ${landing?.prs.map(({ pr }) => `PR ${pr}`).join(' ') ?? next ?? 'none'}${/notes? .*could not be read|could not be read/.test(lanes.unseen ?? '') ? ', and says what it could not read' : ''}`; };

const TESTED = { blockers: [`task #${D} holds the owner test: the owner's test needs its page`] };
// Whether the page says task #260 is blocked, and whether it is a pick or a landing.
const second = (...acts) => w => { for (const act of acts) act(w); const picks = w.cached().picks; return `${/BLOCKED/.test(w.cells(B).join('|')) ? 'blocked' : 'not blocked'}, ${picks.some(pick => pick.issue === B && !pick.landing) ? 'a pick' : 'no pick'}${picks.some(({ landing }) => landing?.prs.some(({ pr }) => pr === 140)) ? ', PR 140 lands' : ''}`; };
const shared = (...then) => w => { w.built(A, 140, { names: [A, B] }); for (const act of then) act(w); w.pass(B, 140); };
const over = issue => w => w.change(issue, doc => { doc.gate.state = 'RETIRED'; return doc; });

let orders = 0;
const assign = (issue, id = `g0-o${issue}`) => ({ command: 'assign', issue, role: 'G0', assignment: id, 'queue-skip': 'INT-TEST-1' });
const ended = issue => ({ command: 'interrupt', issue, reason: 'ended' });
const rehearsed = (ops, before = () => {}) => w => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lane-order-')), file = path.join(dir, 'order.json');
  let output = '';
  fs.writeFileSync(file, JSON.stringify({ schema: 'toolkit.programme-holder-order.v1', order_id: `o-${orders += 1}`, parent_issue: 421, holder_session: 'controller-1', epoch: w.parent().fence.epoch, expires_at: new Date(w.github.clock + HOUR).toISOString(), record: 'INT-TEST-1', ops }));
  before(w);
  try { cli.main(['run-order', '--order', file, '--session', 'controller-1', '--dry-run', '--json'], w.deps(text => { output += text; })); } catch (error) { return error.code; } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  return JSON.parse(output).ops.map(op => op.code ?? op.status).join(' ');
};

const UNCHECKED = 'says what it could not check';
// Place: { input: [the lanes, what stands (its picture is read after it), what is asked, the right answer, what main said] }
const PLACES = {
  'toolkit-owed-landing-items.cjs known: a waiting start whose lane is counted already takes no other': {
    'a plan waits on a task whose build works': [3, [gate(B, 'G1')], end([start(B)]), '1 free: 250', '2 free: 250 270'],
    'a review waits on another pull request than the one its task works on': [3, [gate(B, 'G1')], end([start(B, 'G2', 'Job: PR 999')]), '1 free: 250', '2 free: 250 260 270'],
    'two wait, and one of them was started since': [4, [], end([start(E), start(D)], gate(E)), '2 free: 250 260', '4 free: 250 260 270'],
    'its fix round waits beside its running build': [3, [gate(B, 'G1')], end([start(B, 'G1'), start(E)]), '1 free: 250', '2 free: 250 270'],
    'the review of a build that came back waits, and nobody knows its pull request yet': [2, [gate(A, 'G1'), w => w.back(A, `g1-${A}-x`, head(1))], end([start(A, 'G2')]), '1 free: 250 260', '1 free: 250 260'],
    'the review of a pull request whose checks run waits, and no job of the task moves': [2, [w => { w.built(A, 140); w.checking.add(140); w.pass(A, 140); }, freed(A)], end([start(A, 'G2')]), '1 free: 250 260', '1 free: 250 260'],
    'its chat is recorded here, which the picture does not show, and the same start is tried once more': [2, [], end([start(A)], later(-2 * HOUR), look, behind(record(A)), later(2 * HOUR)), '1 free: 260', '2 free: 260'],
    'the facts they are counted from do not read': [3, [], end([start(E)], edited(kept => { kept.lanes.work = 'x'; })), UNCHECKED, '3 free: 250 260 270'],
  },
  'toolkit-owed-landing-items.cjs unseen: a start recorded here that the picture shows, or that ended, adds no lane': {
    'its picture is from before it': [2, [], end([], behind(record(A))), '1 free: 260', '2 free: 250 260'],
    'two of them': [3, [], end([], behind(record(A), record(B))), '1 free: 270', '3 free: 250 260 270'],
    'one ended and one goes on': [2, [], end([], behind(record(A), freed(A), w => w.ok(`gate-session --issue ${A} --assignment g0-${A}-x --closed`), record(B))), '1 free: 250', '2 free: 250 260'],
    'a start waits behind it': [3, [], end([start(E)], behind(record(A))), '1 free: 260', '3 free: 250 260 270'],
    'no open pull request could be read': [2, [], unlisted([], behind(record(A))), UNCHECKED, UNCHECKED],
  },
  'programme-landing-marks.cjs lanes: a landing step takes no lane beside a cycle of its landing': {
    'the cycle is another pull request\'s': [3, [finished(A, 140), gate(B, 'G1')], end([], goes(140)), '1 free: 260 270', '1 free: 260 270'],
    'two steps, no cycle': [3, both, end([], goes(140), goes(150)), '1 free: 270', '2 free: 270 280'],
    'one of the two was pushed and its checks run': [3, both, end([], goes(140), later(MINUTE), pushed(A, 140), w => w.pass(A, 140, [], new Map([[140, { checks: 'RUNNING', since: w.now() }]])), look, goes(150)), '1 free: 250 270', '1 free: 250 270'],
    'a start waits behind the step': [3, [finished(A, 140)], end([start(E)], goes(140)), '1 free: 260', '2 free: 260 270'],
    'a note of a step does not read': [2, both, queue(goes(140), goes(150), w => rewrite(w, marks(w)[0], 'not json')), '1 in use, next PR 150, and says what it could not read', '0 in use, next PR 140 PR 150'],
    'the open list does not read': [2, [finished(A, 140)], unlisted([], goes(140)), UNCHECKED, UNCHECKED],
  },
  'programme-lane-limit.cjs picture: the queue offers a lane only where a start gets one': {
    'a step has the only one': [1, [finished(A, 140)], queue(goes(140)), '1 in use, next none', '0 in use, next PR 140'],
    'two steps have both': [2, both, queue(goes(140), goes(150)), '2 in use, next none', '0 in use, next PR 140 PR 150'],
    'a landing with no task was refused one': [1, [update(77), refused(77)], queue(), '0 in use, next PR 77', '0 in use, next 250'],
    'its step is over': [1, [finished(A, 140)], queue(goes(140), later(HOUR)), '0 in use, next PR 140', '0 in use, next PR 140'],
  },
  'toolkit-owed-landing-items.cjs kept: a landing set aside or turned to a draft keeps no lane': {
    'one of two that land together is a draft': [2, both, end([], draft(140)), '1 free: 270', '1 free: 270'],
    'it is ready again': [1, [finished(A, 140), draft(140), draft(140, false)], end(), 'nothing', 'nothing'],
    'it was set aside at an older head': [1, [finished(A, 140), setAside(140, 9)], end(), 'nothing', 'nothing'],
    'the open list does not read': [1, [finished(A, 140), draft(140)], unlisted(), UNCHECKED, UNCHECKED],
  },
  'toolkit-owed-landing-items.cjs onIts: a start on a pull request that lands shares its lane': {
    'its second review waits': [2, [finished(A, 140)], end([start(A, 'G2', 'Job: PR 140')]), '1 free: 260', '1 free: 260'],
    'a start of its task that names no pull request': [3, [finished(A, 140)], end([start(A)]), '1 free: 260', '2 free: 260 270'],
    'another start waits beside that review': [3, [finished(A, 140)], end([start(A, 'G2', 'Job: PR 140'), start(E)]), '1 free: 260', '2 free: 260 270'],
    'the lane cap does not read': [2, [finished(A, 140)], noCap([start(A, 'G2', 'Job: PR 140')]), UNCHECKED, UNCHECKED],
  },
  'toolkit-owed-landing-items.cjs begun: a task whose start waits or is not in the picture yet is not named again': {
    'only its review waits': [2, [], end([start(A, 'G2', 'Job: PR 999')]), '1 free: 250', '2 free: 250 260'],
    'two such tasks, and lanes left': [4, [], end([start(A), start(B)]), '2 free: 270 280', '4 free: 270 280'],
    'that start was let go': [2, [], (w, t) => { const chat = chatOf(w, t, [start(A)]); say(chat); chat.letGo(); return say(chat); }, '2 free: 250 260', '2 free: 250 260'],
    'the lane cap does not read': [2, [], noCap([start(A)]), UNCHECKED, UNCHECKED],
  },
  'programme-attention-cache.cjs idle: a task nobody is at work on any more takes a lane again': {
    'its plan ended and another goes on': [3, [], end([], gate(A), gate(B), freed(A)), '2 free: 250 260 270', '3 free: 250 260 270 280 290'],
    'one of its two builds ended': [3, [], end([], gate(A, 'G1'), w => w.gate(A, 'G1', 'g1-b', { slice: 'b' }), w => w.ok(`interrupt --issue ${A} --slice b --reason ended`)), '2 free: 250 260 270', '3 free: 250 260 270 280'],
    'its plan came back, so the controller reads it first': [2, [], end([], gate(A), w => w.back(A, `g0-${A}-x`, head(1))), '2 free: 260 270', '2 free: 260 270'],
    'its end is not in the picture': [2, [gate(A)], end([], behind(freed(A))), '1 free: 250 260', '1 free: 250 260'],
  },
  'toolkit-claude-waiting-launches.cjs lanes: a parked start, an owner test and work with no gate take none': {
    'a start of another task is not parked': [3, [], end([start(D, 'G1', 'FIRST TURN: reply only READY, then stop. The controller sends the go-ahead.'), start(E)]), '2 free: 250 260', '3 free: 250 260 270'],
    'a plan and a build of one task': [3, [], end([start(E), start(E, 'G1')]), '1 free: 250', '3 free: 250 260 270'],
    'a review whose task is no pick': [2, [], end([start(E, 'G2', 'Job: PR 999')]), '1 free: 250', '2 free: 250 260'],
    'more wait than there are lanes': [2, [], end([start(C), start(D), start(E)]), 'nothing', '2 free: 250 260'],
  },
  'toolkit-owed-turn-end.cjs stands: a recorded wait answers each later turn end that says the same': {
    'another start waits in place of the one that did': [3, [], waited([start(E)], (w, chat) => chat.letGo(), (w, chat) => chat.waits(...start(D))), '2 free: 250 260', 'nothing'],
    'the same, and neither start has an id': [3, [], waited([['G0 one', 'G0', 'none']], (w, chat) => chat.letGo(), (w, chat) => chat.waits('G0 two', 'G0', 'none')), '2 free: 250 260', 'nothing'],
    'one more lane is free': [2, [], waited([start(E)], w => w.lanes(3)), '2 free: 250 260', '3 free: 250 260 270'],
    'a start took its lane and gave it back': [2, [], waited([start(E)], gate(A), (w, chat) => say(chat), freed(A)), '1 free: 250', 'nothing'],
    'the cap no longer reads': [2, [], waited([start(E)], (w, chat) => { chat.fx.deps.liveLanes = () => null; }), UNCHECKED, UNCHECKED],
  },
  'programme-attention-cache.cjs withPatched: what a write saved since the tasks were read stands over the pass': {
    'two starts while it read': [3, [], end([], midPass(w => plan(w, A), w => plan(w, B))), '1 free: 250 260 270', '3 free: 250 260 270 280 290'],
    'a start and its end while it read': [2, [], end([], midPass(w => plan(w, A), freed(A))), '2 free: 250 260', '2 free: 250 260 270'],
    'another computer ended it before the next pass': [2, [], end([], gate(A), later(MINUTE), w => w.change(A, doc => { doc.gate.state = 'INTERRUPTED'; return doc; }), look), '2 free: 250 260', '2 free: 250 260'],
    'a pass that cannot read the tasks': [2, [], end([], gate(A), w => { w.github.intercept(call => (/stateSnapshot/.test(JSON.stringify(call.body ?? '')) ? BAD : undefined)); w.run('attention'); w.github.hooks.length = 0; }), '1 free: 250 260', '1 free: 250 260'],
  },
  'programme-own-prs.cjs madeElsewhere: a pull request another unfinished task made is that one\'s work': {
    'a slice of its own made it too': [9, [shared(w => { w.gate(B, 'G1', 'g1-b'); w.back(B, 'g1-b', head(140)); }, over(B)), patched(B, TESTED)], second(), 'blocked, no pick', 'blocked, no pick'],
    'its own review passed it': [9, [shared(w => { w.gate(B, 'G2', 'g2-b'); w.verdict(140, 'PASS'); w.ok(`return --issue ${B} --consume ${w.back(B, 'g2-b', head(140))} --verdict ACCEPT`); })], second(), 'not blocked, no pick, PR 140 lands', 'not blocked, no pick, PR 140 lands'],
    'the task that made it is done': [9, [shared(over(A), w => w.change(A, doc => { doc.lifecycle = 'DONE'; return doc; })), patched(B, TESTED)], second(), 'blocked, no pick', 'blocked, no pick'],
    'one of its own is open and idle beside it': [9, [w => { w.built(B, 150); }, over(B), shared(), w => w.pass(B, 140, [150]), patched(B, TESTED)], second(), 'blocked, no pick', 'blocked, no pick'],
    'another task blocks the whole of it': [9, [shared(), patched(B, { blockers: [`task #${D}: its page lands first`] })], second(), 'blocked, no pick', 'blocked, no pick'],
  },
  'programme.cjs rehearsal.snapshotDoc: a dry run\'s step counts what the steps before it left': {
    'the one before it ended a plan': [1, [gate(A)], rehearsed([ended(A), assign(B)]), 'WOULD_RUN WOULD_RUN', 'WOULD_RUN LANE_CAP'],
    'the third of three, with two lanes': [2, [], rehearsed([assign(A), assign(B), assign(C)]), 'WOULD_RUN WOULD_RUN LANE_CAP', 'WOULD_RUN WOULD_RUN WOULD_RUN'],
    'the one before it was refused, so it took none': [2, [gate(A)], rehearsed([assign(A, 'g0-other'), assign(B)]), /^(?!WOULD_RUN)\S+ WOULD_RUN$/, 'ASSIGNMENT_LIVE WOULD_RUN'],
    'the tasks do not read': [1, [], rehearsed([assign(A), assign(B)], w => w.github.intercept(call => (/stateSnapshot|child|issue-\d+\.json/.test(`${call.path} ${JSON.stringify(call.body ?? '')}`) ? BAD : undefined))), 'GH_FAILED GH_FAILED', 'GH_FAILED GH_FAILED'],
  },
};

for (const [place, inputs] of Object.entries(PLACES)) for (const [input, [live, stands, ask, right, old]] of Object.entries(inputs)) test(`break list: ${place} | ${input}`, t => {
  const w = world(live, w => later(NOW - w.github.clock)(w), ...stands);
  w.cached();
  const said = ask(w, t), answer = process.env.BREAK_LIST_ON === 'main' ? old : right;
  if (answer instanceof RegExp) assert.match(said, answer); else assert.equal(said, answer);
});
