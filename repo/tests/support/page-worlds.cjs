'use strict';

// Small worlds in which two tasks' pages do not say the same of one pull request (programme-maker-waits.test.cjs): each page was read at another time. #140 is on both tasks' pages or on one, and each page says of it what it was when that page was
// read: nothing, open and running, open and done, closed, or landed. `told` is the page that a push between the two reads shows to be the later one, null where nothing says which was. Task #250 has one job at most, which its record puts on #140 by
// its number, by a head that only the other page knows, or not at all; the other task has one that can have made it, or none; and #141, which runs, is on one page alone or nowhere. What is right is worked out from those facts alone (`right`).

const state = require('../../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { A, B, document, iso, headOf, REPOSITORY } = require('./maker-worlds.cjs');

const SAYS = Object.freeze({ nothing: null, running: { state: 'OPEN', checks: 'RUNNING' }, done: { state: 'OPEN', checks: 'GREEN' }, closed: { state: 'CLOSED', checks: 'GREEN' }, landed: { state: 'MERGED', checks: 'GREEN' } });
const NOBODYS = Object.freeze(['work', 'stopped', 'reads']), BY_NUMBER = Object.freeze(['fix', 'returned', 'checked', 'left', 'accepted']), BY_HEAD = Object.freeze(['returned', 'checked', 'left']);
// The other task's job: none, a build older than both pull requests, one that began between the two, or an old one that was stopped.
const OTHERS = Object.freeze({ none: null, 'works since before': { kind: 'work', at: -3 }, 'works since between': { kind: 'work', at: 8 }, 'stopped since before': { kind: 'stopped', at: -3 } });
const SHARED = 140, BESIDE = 141, OPENED = { [SHARED]: 5, [BESIDE]: 11 };
const isOpen = says => ['running', 'done'].includes(says);

// Every world: { says: [the first page's, the other's], told, job: { kind, by } or null, other, beside (0 or 1, the page that lists #141, or null), tracks: [what each page tracks] }.
function* disagreeing() {
  const names = Object.keys(SAYS);
  for (const first of names) for (const second of names) if (first !== 'nothing' || second !== 'nothing') for (const told of first !== 'nothing' && second !== 'nothing' ? [null, 0, 1] : [null]) {
    const jobs = [null, ...NOBODYS.map(kind => ({ kind, by: 'nobody' })), ...BY_NUMBER.map(kind => ({ kind, by: 'number' })), ...(first === 'nothing' ? BY_HEAD.map(kind => ({ kind, by: 'head' })) : [])];
    for (const job of jobs) for (const other of Object.keys(OTHERS)) for (const beside of [null, 0, 1]) {
      const says = [first, second], tracking = [[null, null], ...(first === 'nothing' ? [] : [[SHARED, null]]), ...(second === 'nothing' ? [] : [[null, SHARED]]), ...(beside === null ? [] : [beside ? [null, BESIDE] : [BESIDE, null]])];
      for (const tracks of tracking) yield { says, told, job, other, beside, tracks };
    }
  }
}
const nameOf = ({ says, told, job, other, beside, tracks }) => `#${SHARED} is ${says[0]} by #${A}'s page and ${says[1]} by #${B}'s${told === null ? '' : `, which ${told ? `#${B}` : `#${A}`}'s read after a push`} | #${A} has ${job ? `${job.kind} by ${job.by}` : 'no job'}, #${B} ${other} | #${BESIDE} ${beside === null ? 'nowhere' : `on #${beside ? B : A}`} | they track ${tracks.map(number => number ?? 'none').join(' and ')}`;

// The two tasks' documents, in turn the one or the other first.
function documents({ says, told, job, other, beside, tracks }, turn = 0) {
  const pull = (number, more) => ({ number, opened: iso(OPENED[number]), pushed: iso(OPENED[number]), ...more });
  const page = at => [...(SAYS[says[at]] ? [pull(SHARED, { ...SAYS[says[at]], ...(told === at ? { head: headOf(SHARED, 'b') } : {}) })] : []), ...(beside === at ? [pull(BESIDE, SAYS.running)] : [])];
  const mine = job ? [{ kind: job.kind, key: 'a0', own: SHARED, at: -2, name: 'main', fresh: says[0] === 'nothing' && job.kind === 'fix' }] : [], theirs = OTHERS[other] ? [{ ...OTHERS[other], key: 'b0', own: null, name: 'main' }] : [];
  // A page keeps the heads of one it lost, so its job is known by its number there.
  const docs = [[A, document(A, mine, page(0), tracks[0], { heads: job?.by === 'number' && says[0] === 'nothing' ? [{ number: SHARED }] : [] })], [B, document(B, theirs, page(1), tracks[1])]];
  const outcomes = [A, B].map(issue => ({ issue, class: 'COMMITTED', parent: 421, order: issue }));
  for (const [, doc] of docs) state.assertValid('child', doc);
  return { parent: { ...state.newParent({ repository: REPOSITORY, parentIssue: 421, outcomes }), revision: 1 }, docs: new Map(turn % 2 ? docs.reverse() : docs) };
}

// What #140 is, by what both pages say: landed by either is landed, for good; else what the later page says, where a push tells which that is; else it is open where either says so, and runs where either shows it running.
function settled({ says, told }) {
  if (says.includes('landed')) return 'landed';
  const said = told === null ? says : [says[told]];
  return ['running', 'done', 'closed'].find(what => said.includes(what));
}

// Whether the first task's pull request is being landed: its review was accepted, and its own page shows it pushed to since.
const beingLanded = ({ says, told, job }) => job?.kind === 'accepted' && told === 0 && isOpen(says[0]);
// How many pieces move, with the landing of `step` under way or none: the fewest that the record allows. A job moves by its own gate, and one between two chats by its own task's page. A pull request that moves is a piece where a task tracks it or a job is named for it or can have made it. A builder that the record puts on #140
// has that one while it is open, and has not made another. One that is being landed moves.
function right(world, step = null) {
  const { says, job, other, beside, tracks } = world, is = settled(world), lands = beingLanded(world), open = { [SHARED]: isOpen(is), [BESIDE]: beside !== null };
  const jobs = [...(job ? [{ ...job, page: 0, at: -2, moves: ['work', 'reads', 'fix', 'checked'].includes(job.kind) || (job.kind === 'returned' && !['closed', 'landed'].includes(says[0])) }] : []), ...(OTHERS[other] ? [{ ...OTHERS[other], by: 'nobody', page: 1, moves: OTHERS[other].kind === 'work' }] : [])];
  const has = (page, number) => (number === SHARED ? says[page] !== 'nothing' : beside === page), named = number => number === SHARED && jobs.some(({ by }) => by !== 'nobody');
  const made = (one, number) => has(one.page, number) && OPENED[number] > one.at && !named(number) && (['work', 'stopped'].includes(one.kind) || (one.kind === 'fix' && !open[SHARED]));
  const reads = (one, number) => tracks[one.page] === number && (one.kind === 'reads' || (one.kind === 'checked' && !open[SHARED]));
  const on = (one, number) => (one.by !== 'nobody' && open[SHARED] ? number === SHARED : made(one, number) || reads(one, number));
  const pieces = [SHARED, BESIDE].filter(number => (number === step || (number === SHARED ? is === 'running' || (lands && open[number]) : open[number])) && (number === step || named(number) || tracks.includes(number) || jobs.some(one => made(one, number))));
  // Every way to say whose each of them is: a job that moves and that it can be of, or nobody's that moves. A job holds one.
  const ways = pieces.reduce((all, number) => all.flatMap(way => [null, ...jobs.filter(one => one.moves && on(one, number))].map(one => [...way, one])), [[]]);
  return jobs.filter(({ moves }) => moves).length + Math.min(...ways.map(way => way.filter((one, at) => one === null || way.indexOf(one) !== at).length));
}

// What the lanes in use are said to be (maker-moments.cjs Readers) after a whole read of `world`, with a landing step under way on one of its open pull requests, and after a note on either task, which changes nothing of it. The turn end's file says no number after a write while #140 is being landed and the other task's page lists it too.
function momentsOf(world, turn, readers) {
  const { parent, docs } = documents(world, turn), steps = [...(isOpen(settled(world)) ? [SHARED] : []), ...(world.beside === null ? [] : [BESIDE])], out = [];
  const say = (kind, moment, after, right, known = true) => out.push({ kind, moment, right, known, start: readers.start({ parent, docs: after }), count: readers.counted({ parent, docs: after }), end: readers.turnEnd() });
  readers.steps([]); readers.whole({ parent, docs });
  say('whole', 'after a whole read', docs, right(world));
  if (steps.length) { const step = steps[turn % steps.length]; readers.steps([step]); say('steps', `with the landing of ${step} under way`, docs, right(world, step)); readers.steps([]); }
  for (const issue of [A, B]) {
    const doc = { ...docs.get(issue), next_action: 'Controller: another step' };
    readers.wrote({ parent }, [issue, doc]);
    say('write', `a next step is noted on #${issue}`, new Map(docs).set(issue, doc), right(world), !(beingLanded(world) && isOpen(world.says[1])));
  }
  return out;
}

module.exports = { SAYS, disagreeing, documents, momentsOf, nameOf, named: nameOf, right };
