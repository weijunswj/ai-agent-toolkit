'use strict';

// The jobs of one task: parallel slices of it, each with its own assignment, gate chats, returns, review
// verdicts and pull requests (#1467 row 61). A task's own job, MAIN, is the document's `gate`, `review` and
// `next_action` with `private.gate_history` and `private.fix_round`, as it always was. Each further job has a
// name and lives in `private.jobs` ({ name, gate, review, next_action, history, fix_round?, next_action_at? }); its gate chats
// are the `private.gate_sessions` entries whose `job` is that name. The failure this prevents: on 17 December
// 2026 the review of a train's shared file ran beside a task's fix round, and no assignment of its own could
// be recorded for it without replacing the builder's.
//
// Every rule on "the task's gate" reads one job at a time, through a view: the task's document as that job
// alone sees it. Its gate, review, chats, trail and fix round are the job's, and a pull request another job
// holds is left out. So one job's return, verdict or close never reads or writes another's. A task with no
// named job has one view, the document itself.
//
// Readers first: an older Toolkit copy refuses a document with a named job (validateGateSessions takes no
// `job` key), and `assign --slice` waits until none may run here (programme-readers.cjs
// PARALLEL_JOBS_READERS_SINCE).

const { ProgrammeError } = require('./resolve-executable.cjs');

// The task's own job, as --slice and the messages name it; no named job may take the name.
const MAIN = 'main';
const isOpen = pr => ['OPEN', 'DRAFT'].includes(pr?.state);
const JOB_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
// The named jobs one task keeps, ended ones included; past it the oldest that is wholly over goes.
const JOBS_LIMIT = 12;
const ENDED = Object.freeze(['RETIRED', 'INTERRUPTED']);
const AT_WORK = Object.freeze(['ASSIGNED', 'ACTIVE']);
// A step between two chats of one cycle, or between two of a landing, takes at most this long; past it the work stopped and waits.
const HAND_OVER_MS = 6 * 60 * 60 * 1000;
// How an assignment ends in the gate trail; its other entries say what became of a return.
const ASSIGNMENT_ENDS = Object.freeze(['SUPERSEDED', 'INTERRUPTED', 'ACCEPTED', 'REOPENED']);

const isNumber = value => Number.isSafeInteger(value) && value > 0;
const isSha = value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);
const listOf = value => (Array.isArray(value) ? value : []);
const clone = value => JSON.parse(JSON.stringify(value));
const jobName = entry => entry?.job ?? MAIN;
const time = value => Date.parse(value ?? '');
// A job as messages and the board name it: the word --slice takes.
const sliceText = name => `slice ${name}`;

// The PRs a task knows and which PR each head it saw belongs to: { prs: Map(number -> PR), headPr:
// Map(head -> number) }, from the heads the sweep saw (private.pr_heads), then each known PR's own head.
function taskPrHeads(doc) {
  const prs = new Map([doc?.pr, ...listOf(doc?.prs)].filter(pr => isNumber(pr?.number)).map(pr => [pr.number, pr]));
  const headPr = new Map(listOf(doc?.private?.pr_heads).map(entry => [entry.head, entry.pr]));
  for (const pr of [doc?.pr, ...prs.values()]) if (isNumber(pr?.number) && isSha(pr.head) && !headPr.has(pr.head)) headPr.set(pr.head, pr.number);
  return { prs, headPr };
}

// The assignment one job's gate (`view`, its document) stands assigned or active on, with what its recorded chats say:
// { id, role, since, open, closed }, or null with no chat recorded. `since` is when it was given out, `open` whether a
// chat of it is surely open, `closed` when the last one closed, null unless all of them surely are.
function standing({ gate, private: kept }) {
  const id = gate?.assignment?.id;
  const chats = id && AT_WORK.includes(gate.state) ? listOf(kept?.gate_sessions).filter(entry => entry.assignment === id) : [];
  if (!chats.length) return null;
  const seen = entry => time(entry.seen_at ?? entry.at);
  return { id, role: gate.assignment.role, since: Math.min(...chats.map(entry => time(entry.at))), open: chats.some(entry => !entry.closed_at || time(entry.closed_at) < seen(entry)),
    closed: chats.every(entry => time(entry.closed_at) >= seen(entry)) ? Math.max(...chats.map(entry => time(entry.closed_at))) : null };
}

// The heads a task keeps (private.pr_heads) with those read live (programme-job-heads.cjs: [{ pr, head, now, record }])
// among them, oldest first: one its pull request has moved on from goes before every kept one, so the newest stays last.
// The task's own pull requests among them (`record`) join its list as read, so a job holds the one it returned on
// before any pass lists it (#1808 row 238).
function withHeads(doc, seen) {
  if (!seen.length) return doc;
  const records = new Map(seen.filter(entry => entry.record).map(entry => [entry.record.number, entry.record]));
  const kept = listOf(doc.private?.pr_heads);
  const fresh = seen.filter(entry => !kept.some(item => item.head === entry.head));
  const plain = now => fresh.filter(entry => entry.now === now).map(({ pr, head }) => ({ pr, head }));
  return { ...doc, ...(records.size ? { prs: [...listOf(doc.prs).filter(pr => !records.has(pr.number)), ...records.values()] } : {}),
    private: { ...doc.private, pr_heads: [...plain(false), ...kept, ...plain(true)] } };
}

// The task with each of its pull requests in `read` (Map: number -> { state } of one that is over, or { head } it is at now) as read; that
// head is the newest it keeps, also one pushed back to.
function withRead(doc, read) {
  const at = pr => (read.has(pr?.number) ? { ...pr, ...read.get(pr.number) } : pr);
  const heads = [...read].filter(([, { head }]) => isSha(head)).map(([pr, { head }]) => ({ pr, head })), now = new Set(heads.map(({ head }) => head));
  return { ...doc, pr: at(doc.pr), ...(doc.prs === undefined ? {} : { prs: doc.prs.map(at) }),
    ...(heads.length ? { private: { ...doc.private, pr_heads: [...listOf(doc.private?.pr_heads).filter(({ head }) => !now.has(head)), ...heads] } } : {}) };
}

const newJob = name => ({ name, gate: { role: null, state: null, session_id: null, route: null, returns: [] }, review: { state: null, verdicts: [] },
  next_action: 'Controller: assign its first gate', history: [] });
const noCandidate = () => ({ branch: null, head: null, tree: null, base: null });
const noPullRequest = () => ({ number: null, state: null, head: null, checks: { state: 'UNKNOWN', required_total: 0, required_passed: 0, at_head: null } });

// A pull request the task lists, as its tracked one is held: its number, state and newest head only; none for no number.
function knownPr(doc, number) {
  const { prs, headPr } = taskPrHeads(doc);
  return number === undefined ? noPullRequest() : { ...noPullRequest(), number, state: prs.get(number).state, head: [...headPr].filter(([, pr]) => pr === number).at(-1)?.[0] ?? null };
}

// What is wrong with a task's named jobs, in words ([] for nothing). Each job's gate and review are checked by
// programme-state.cjs validateChild, as the task's own are.
function jobsProblems(doc, liveStates) {
  const jobs = doc?.private?.jobs;
  const sessions = listOf(doc?.private?.gate_sessions);
  if (jobs === undefined) return sessions.some(entry => entry?.job !== undefined) ? ['private.gate_sessions names a job the task does not have'] : [];
  const keys = ['name', 'gate', 'review', 'next_action', 'history'];
  const shaped = Array.isArray(jobs) && jobs.length > 0 && jobs.length <= JOBS_LIMIT && jobs.every(job => job && typeof job === 'object' && !Array.isArray(job)
    && keys.every(key => Object.hasOwn(job, key)) && Object.keys(job).every(key => [...keys, 'fix_round', 'next_action_at'].includes(key))
    && JOB_NAME.test(String(job.name)) && job.name !== MAIN && job.gate && typeof job.gate === 'object' && job.review && typeof job.review === 'object'
    && typeof job.next_action === 'string' && job.next_action.trim() !== '' && Array.isArray(job.history)
    && (job.fix_round === undefined || require('./landing-route.cjs').fixRoundValid(job.fix_round))
    && (job.next_action_at === undefined || Number.isFinite(Date.parse(job.next_action_at))));
  if (!shaped) return [`private.jobs must list 1 to ${JOBS_LIMIT} jobs, each with name (lowercase letters, digits and dashes, never "${MAIN}"), gate, review, next_action, history and an optional fix_round and next_action_at (a date and time)`];
  const names = jobs.map(job => job.name);
  if (new Set(names).size !== names.length) return ['private.jobs must not repeat a name'];
  if (sessions.some(entry => entry?.job !== undefined && !names.includes(entry.job))) return ['private.gate_sessions names a job the task does not have'];
  // Two jobs never share an assignment or a return: each names the job that holds it.
  const gates = [doc.gate, ...jobs.map(job => job.gate)];
  const twice = list => new Set(list).size !== list.length;
  if (twice(gates.map(gate => gate?.assignment?.id).filter(Boolean))) return ['two jobs of the task must not share an assignment'];
  if (twice(gates.flatMap(gate => listOf(gate?.returns).map(entry => entry?.return_id)))) return ['two jobs of the task must not share a return ID'];
  // A live named job's chat entry is what makes an older copy refuse the document, so it is always there.
  const bare = jobs.find(job => liveStates.includes(job.gate.state) && !sessions.some(entry => entry?.job === job.name && entry.assignment === job.gate.assignment?.id));
  return bare ? [`job ${bare.name} has a live assignment with no private.gate_sessions entry`] : [];
}

// One task's jobs, read from its document; nothing here changes that document. `live` is programme-state.cjs
// LIVE_GATE_STATES, passed in so this file requires nothing back.
class TaskJobs {
  #doc;
  #live;
  #held = null;
  constructor(doc, live) {
    this.#doc = doc;
    this.#live = live;
    Object.freeze(this);
  }

  get #jobs() { return listOf(this.#doc?.private?.jobs); }
  // True when the task has a named job beside its own.
  get named() { return this.#jobs.length > 0; }
  get names() { return [MAIN, ...this.#jobs.map(job => job.name)]; }
  has(name) { return this.names.includes(name); }
  get trackedOpen() { return this.open.has(this.#doc?.pr?.number) ? this.#doc.pr.number : null; }
  // When open pull request `number` was opened, by what GitHub says, NaN where that was not read; and whether it is open and that was not before `since`.
  openedAt(number) { return time(listOf(this.#doc?.private?.open_prs).find(entry => entry?.pr === number)?.opened); }
  openSince(number, since) { return this.open.has(number) && !(this.openedAt(number) < since); }

  #gateOf(name) { return name === MAIN ? this.#doc?.gate : this.#jobs.find(job => job.name === name)?.gate; }

  // The role an assignment of job `name` had, or null when nothing kept says.
  #roleOf(name, id) {
    const gate = this.#gateOf(name);
    if (gate?.assignment?.id === id) return gate.assignment.role;
    return listOf(this.#doc?.private?.gate_sessions).find(entry => jobName(entry) === name && entry.assignment === id)?.role
      ?? this.#trail(name).findLast(entry => entry?.assignment === id && entry.role)?.role ?? null;
  }
  #trail(name) { return listOf(name === MAIN ? this.#doc?.private?.gate_history : this.#jobs.find(job => job.name === name)?.history); }
  #fixOf(name) { return name === MAIN ? this.#doc?.private?.fix_round : this.#jobs.find(job => job.name === name)?.fix_round; }

  // The pull requests each job says are its own, never a guess: `built`, the one its fix round works on and those
  // its builders returned on; `judged`, those only its reviewers or planners returned on.
  #claims() {
    if (this.#held) return this.#held;
    const { headPr } = taskPrHeads(this.#doc);
    const claims = new Map(this.names.map(name => {
      const on = listOf(this.#gateOf(name)?.returns).map(entry => ({ pr: headPr.get(entry.at_head), built: [null, 'G1'].includes(this.#roleOf(name, entry.assignment)) })).filter(entry => isNumber(entry.pr));
      const built = new Set([this.#fixOf(name)?.pr, ...on.filter(entry => entry.built).map(entry => entry.pr)].filter(isNumber));
      return [name, { built, judged: new Set(on.filter(entry => !entry.built && !built.has(entry.pr)).map(entry => entry.pr)) }];
    }));
    this.#held = claims;
    return claims;
  }
  // Every pull request job `name` says is its own.
  #own(name) { const { built, judged } = this.#claims().get(name); return new Set([...built, ...judged]); }

  // The numbers of the task's open pull requests: listed, and no entry of the task says merged or closed.
  get open() {
    const listed = [this.#doc?.pr, ...listOf(this.#doc?.prs)].filter(pr => isNumber(pr?.number));
    const over = new Set(listed.filter(pr => !['OPEN', 'DRAFT'].includes(pr.state)).map(pr => pr.number));
    return new Set(listed.map(pr => pr.number).filter(number => !over.has(number)));
  }

  // What job `name`'s gates worked on, by the roles its records still name (programme-lane-cycles.cjs): { built, reviewed,
  // unsure, unread, build }. `built` holds the pull requests its builders returned on and its fix round's, `reviewed` those its
  // reviewers returned on (never a planner's), `unsure` those of a return whose role no record says, and `unread` its returns at a head that no pass has read for this task, [{ role, head }]. `build` is its newest
  // build, or null: { named, pr, head, seeking }, with `named` the pull request its record names for it or null, `pr` the same while it is open, `head` the newest head it
  // returned at while no pass has said whose that is, else null, `seeking` true while its pull request is not known, `loose` too where
  // its work was not accepted either (`over`), so an open one may be its, given out at `since`, `working` while it is at work, and `live` while its job's gate is no plan and has not ended; `line` is that builder and those whose work it goes on with, newest first. A builder goes on with the pull request the ones
  // before it in its job returned on until a review of that is accepted or a plan comes between: a failed, replaced or interrupted review,
  // and a builder that was replaced or interrupted, end no pull request. The failure it prevents: a fix round started with no
  // --for-pr counted as a second lane beside its own pull request, and was refused at a full cap.
  worked(name) {
    const { headPr } = taskPrHeads(this.#doc);
    const gate = this.#gateOf(name);
    const fix = this.#fixOf(name);
    const returns = listOf(gate?.returns).map(entry => ({ assignment: entry.assignment, role: this.#roleOf(name, entry.assignment), head: entry.at_head, pr: headPr.get(entry.at_head) ?? null }));
    const on = role => returns.filter(entry => entry.role === role && entry.pr !== null).map(entry => entry.pr);
    const ends = this.#trail(name).filter(entry => ASSIGNMENT_ENDS.includes(entry?.ended));
    const current = gate?.assignment?.role === 'G1';
    const id = current ? gate.assignment.id : ends.findLast(entry => entry.role === 'G1')?.assignment
      ?? listOf(this.#doc?.private?.gate_sessions).findLast(entry => jobName(entry) === name && entry.role === 'G1')?.assignment ?? null;
    const line = [id], ended = ends.findLastIndex(entry => entry.assignment === id);
    for (let at = (current ? ends.length : ended) - 1; ['SUPERSEDED', 'INTERRUPTED'].includes(ends[at]?.ended) && ends[at].role !== 'G0'; at -= 1) if (ends[at].role === 'G1') line.push(ends[at].assignment);
    const own = returns.filter(entry => line.includes(entry.assignment) && isSha(entry.head));
    const named = fix?.assignment === id ? fix.pr : own.findLast(entry => entry.pr !== null)?.pr ?? null;
    const pr = this.open.has(named) ? named : null;
    const head = own.length && own.at(-1).pr === null ? own.at(-1).head : null;
    const working = current && AT_WORK.includes(gate.state), seeking = pr === null && (named === null || head !== null || working);
    const over = (gate?.state === 'RETIRED' && gate.role !== 'G0') || (!current && (ended < 0 || ends.slice(ended).some(entry => entry.role !== 'G0' && entry.ended === 'ACCEPTED')));
    const since = time(listOf(this.#doc?.private?.gate_sessions).find(entry => entry.assignment === line.at(-1))?.at);
    return { built: new Set([fix?.pr, ...on('G1')].filter(isNumber)), reviewed: new Set(on('G2')), unsure: new Set(on(null)), unread: returns.filter(entry => entry.role !== 'G0' && entry.pr === null && isSha(entry.head)),
      build: id === null ? null : { line, named, pr, head, seeking, working, over, loose: seeking && !over, live: gate?.role !== 'G0' && !ENDED.includes(gate?.state), since } };
  }

  // Whether the build at work in job `name` fixes pull request `number`: a fix round on it, or one a review there did not pass.
  fixes(name, number) {
    const view = this.view(name), fix = this.#fixOf(name), { headPr } = taskPrHeads(this.#doc);
    return isNumber(number) && ((fix?.pr === number && fix.assignment === view.gate?.assignment?.id)
      || listOf(view.review?.verdicts).some(entry => entry.verdict === 'NOT_PASSED' && headPr.get(entry.head) === number));
  }

  // The open pull request the job of assignment `id` goes on with, or null for a start that is new work.
  goesOnWith(id) { const name = this.ofAssignment(id); return name === null ? null : this.worked(name).build?.pr ?? null; }

  // What is at work on the task now, as a start may name it (programme-queue-answers.cjs): { gates, prs }, the assignments of its
  // live plans and builds, with each build a review reads or whose pull request is open, and its open pull requests.
  atWork() {
    const gates = this.names.flatMap(name => {
      const gate = this.#gateOf(name);
      const live = this.#live.includes(gate?.state);
      const { build } = this.worked(name);
      return [...(live && gate.role !== 'G2' ? [gate.assignment?.id] : []), ...(build && (build.pr !== null || (live && gate.role === 'G2')) ? [build.line[0]] : [])];
    });
    return { gates: new Set(gates.filter(Boolean)), prs: this.open };
  }

  // The jobs with a builder whose pull request is not known: its newest build names none, by its fix round or by a
  // return at a head the task knows, and the job has none still open.
  #searching() {
    const { prs, headPr } = taskPrHeads(this.#doc);
    return this.names.filter(name => {
      const gate = this.#gateOf(name);
      const id = listOf(this.#doc?.private?.gate_sessions).findLast(entry => jobName(entry) === name && entry.role === 'G1')?.assignment
        ?? this.#trail(name).findLast(entry => entry?.role === 'G1')?.assignment ?? (gate?.assignment?.role === 'G1' ? gate.assignment.id : null);
      return id !== null && this.#fixOf(name)?.assignment !== id && !listOf(gate?.returns).some(entry => entry.assignment === id && headPr.has(entry.at_head))
        && ![...this.#claims().get(name).built].some(number => ['OPEN', 'DRAFT'].includes(prs.get(number)?.state));
    });
  }

  // The job that says pull request `number` is its own, a builder before a reviewer, or null. Refusals read only this.
  #claimant(number) {
    for (const kind of ['built', 'judged']) for (const [name, held] of this.#claims()) if (held[kind].has(number)) return name;
    return null;
  }
  // The job pull request `number` is shown with: the one that says so, else, while it is open, the only job whose
  // builder's pull request is not known. With two of those it is nobody's until one of them names it. The failure this
  // prevents: a slice's pull request opened first was taken as the task's own builder's, so the slice could not return.
  #holder(number) {
    const said = this.#claimant(number);
    if (said !== null || !['OPEN', 'DRAFT'].includes(taskPrHeads(this.#doc).prs.get(number)?.state)) return said;
    const searching = this.#searching();
    return searching.length === 1 ? searching[0] : null;
  }
  // The job pull request `number` is shown with (#holder), null for nobody's.
  holding(number) { return this.#holder(number); }
  // Which of the task's open pull requests `opened` ([{ number, at, builder }]) a builder at work accounts for, as a Set of
  // numbers: each one of a job whose builder is at work, and of those no job says is its own, one for every builder at work
  // with none known yet, the first opened since it was given out. `builder` is false for one no builder opens.
  buildsNow(opened) {
    const { headPr } = taskPrHeads(this.#doc);
    const working = new Map(this.gated().map(({ name, doc }) => [name, standing(doc)]).filter(([, gate]) => gate?.role === 'G1' && gate.open));
    const waiting = new Map([...working].filter(([name, { id }]) => this.#fixOf(name)?.assignment !== id
      && !listOf(this.#gateOf(name)?.returns).some(entry => entry.assignment === id && headPr.has(entry.at_head))).map(([name, { since }]) => [name, since]));
    const out = new Set();
    for (const { number, at, builder } of [...opened].sort((a, b) => time(a.at) - time(b.at) || a.number - b.number)) {
      const said = this.#claimant(number);
      const name = said ?? (builder ? [...waiting].find(([, since]) => since <= time(at))?.[0] : undefined);
      if (!working.has(name)) continue;
      out.add(number);
      if (waiting.get(name) <= time(at)) waiting.delete(name);
    }
    return out;
  }
  // The job other than `name` that says `number` is its own, null when job `name` says so itself.
  holderOf(number, name) { return this.has(name) && this.#own(name).has(number) ? null : this.#claimant(number); }
  // The other job a return of job `name` at `head` cannot be beside: one that built the pull request there, or, for a
  // return that is not a builder's, one that reviewed it. Null when there is none, or job `name` already has it.
  returnHolder(name, { assignment, head }) {
    const number = taskPrHeads(this.#doc).headPr.get(head);
    if (!this.named || !isNumber(number)) return null;
    const claims = this.#claims();
    const builds = [null, 'G1'].includes(this.#roleOf(name, assignment));
    const own = claims.get(name);
    if (own.built.has(number) || (!builds && own.judged.has(number))) return null;
    return [...claims].find(([other, held]) => other !== name && (held.built.has(number) || (!builds && held.judged.has(number))))?.[0] ?? null;
  }

  // The parts of the document that are job `name`'s own; the rest of `private` is the task's.
  #parts(name) {
    const doc = this.#doc;
    const { jobs, gate_history: history, fix_round: fix, ...shared } = doc.private;
    const job = name === MAIN ? { gate: doc.gate, review: doc.review, next_action: doc.next_action, history, fix_round: fix } : jobs.find(entry => entry.name === name);
    return { gate: job.gate, review: job.review, next_action: job.next_action,
      private: { ...shared, ...(job.history === undefined ? {} : { gate_history: job.history }), ...(job.fix_round === undefined ? {} : { fix_round: job.fix_round }),
        ...(doc.private.gate_sessions === undefined ? {} : { gate_sessions: listOf(doc.private.gate_sessions).filter(entry => jobName(entry) === name) }) } };
  }

  // The whole task with job `name`'s gate as its gate, for the board: every pull request of the task, and the
  // review of the one it tracks.
  whole(name) { return this.named ? { ...this.#doc, ...this.#parts(name), review: this.final().review } : this.#doc; }

  // The job that holds the tracked pull request, with that pull request, whose gate and review the task's completion
  // rests on; with none, the task's own job, or its newest named one when its own never had a gate.
  final() {
    const { pr, candidate, gate } = this.#doc || {};
    if (!this.named) return this.#doc;
    const view = this.view(this.#holder(pr?.number) ?? (gate?.state ? MAIN : this.names.at(-1)));
    return isNumber(pr?.number) ? { ...view, pr, candidate } : view;
  }
  // The view of the job a pull request of the task belongs to. One no job holds reads as no job's while a builder's
  // pull request is not known, as it may be that builder's; else as the tracked one's.
  forPr(number) {
    if (!this.named) return this.#doc;
    const holder = this.#holder(number);
    if (holder !== null) return this.view(holder);
    return isNumber(number) && this.#searching().length ? this.#nobody() : this.final();
  }
  // The task with no job's gate, review or chats.
  #nobody() {
    const { jobs, gate_history: history, fix_round: fix, gate_sessions: sessions, ...shared } = this.#doc.private;
    const { gate, review } = newJob(MAIN);
    return { ...this.#doc, gate, review, private: shared };
  }

  // Every job but the task's own ended, and the task's own accepted or never assigned: no gate holds the close.
  over() { return this.views().every(({ name, doc }) => !doc.gate?.role || doc.gate.state === 'RETIRED' || (name !== MAIN && doc.gate.state === 'INTERRUPTED')); }

  // The job a command acts on: the one `slice` names; else the only job `fits` allows; with no named job, the
  // task's own. Anything else refuses, so a command never acts on the wrong one of two jobs.
  pick(slice, fits, command) {
    const issue = this.#doc.issue;
    if (slice !== null) {
      if (!this.has(slice)) throw new ProgrammeError('USAGE', `#${issue} has no slice ${slice} (it has ${this.names.join(', ')}).`);
      return slice;
    }
    if (!this.named) return MAIN;
    const able = this.gated().filter(({ doc }) => fits(doc)).map(({ name }) => name);
    if (able.length === 1) return able[0];
    throw new ProgrammeError('SLICE_UNNAMED', `#${issue} has several jobs, and ${able.length ? `${able.length} of them (${able.join(', ')}) could take this ${command}` : `none can take this ${command}`}. Nothing was written: name one with --slice <name> ("${MAIN}" is the task's own job).`);
  }

  // The task's document as job `name` alone sees it. Its tracked pull request is the one the task tracks when that is
  // its own, else the newest it holds, known by its number, state and head only. The task's own job also keeps the
  // tracked one while nothing says whose it is, or none while it holds none.
  view(name) {
    const doc = this.#doc;
    if (!this.named) return doc;
    const own = this.#parts(name);
    const held = this.#own(name);
    const others = number => !held.has(number) && ![null, name].includes(this.#holder(number));
    const { prs } = taskPrHeads(doc);
    const tracked = doc.pr?.number;
    const mine = held.has(tracked) || (isNumber(tracked) && this.#holder(tracked) === name);
    const newest = [...held].filter(number => prs.has(number)).sort((a, b) => b - a)[0];
    const unsaid = name === MAIN && (isNumber(tracked) ? !others(tracked) && !this.#searching().length : newest === undefined);
    const pr = mine || unsaid ? doc.pr : knownPr(doc, newest);
    return { ...doc, ...own, pr, prs: this.#listed(number => !others(number)),
      // The candidate branch is the tracked pull request's, so it goes with it.
      candidate: pr === doc.pr ? doc.candidate : noCandidate(),
      private: { ...own.private, ...(doc.private.pr_heads === undefined ? {} : { pr_heads: listOf(doc.private.pr_heads).filter(entry => !others(entry.pr)) }) } };
  }
  #listed(keep) {
    return [...taskPrHeads(this.#doc).prs.values()].filter(pr => keep(pr.number)).map(pr => (pr === this.#doc.pr ? { number: pr.number, state: pr.state === 'DRAFT' ? 'OPEN' : pr.state, merge_sha: null } : pr))
      .filter(pr => ['OPEN', 'MERGED', 'CLOSED'].includes(pr.state));
  }
  // Job `name`'s view with only the pull requests it says are its own, the ones its return may be judged by: another
  // job's, or one nobody has named yet, never lends it a verdict.
  judged(name) {
    if (!this.named) return this.#doc;
    const held = this.#own(name);
    const view = this.view(name);
    return { ...view, prs: this.#listed(number => held.has(number)), ...(held.has(view.pr?.number) ? {} : { pr: noPullRequest(), candidate: noCandidate() }) };
  }

  // Every job: [{ name, doc }], the task's own first; `gated` leaves out the task's own while it never had a
  // gate beside a named one.
  views() { return this.names.map(name => ({ name, doc: this.view(name) })); }
  gated() { return this.named ? this.views().filter(({ doc }) => doc.gate?.state) : this.views(); }
  // The jobs with a live assignment.
  live() { return this.views().filter(({ doc }) => this.#live.includes(doc?.gate?.state)); }
  liveAssignments() { return new Set(this.live().map(({ doc }) => doc.gate.assignment?.id).filter(Boolean)); }

  // The job that holds an assignment, live or ended, or null; and the one that holds a return.
  ofAssignment(id) {
    return this.views().find(({ doc }) => doc?.gate?.assignment?.id === id || listOf(doc?.gate?.returns).some(entry => entry.assignment === id)
      || listOf(doc?.private?.gate_sessions).some(entry => entry.assignment === id) || listOf(doc?.private?.gate_history).some(entry => entry?.assignment === id))?.name ?? null;
  }
  ofReturn(id) { return this.views().find(({ doc }) => listOf(doc.gate?.returns).some(entry => entry.return_id === id))?.name ?? null; }

  // The task's document after `change` was applied to job `name`'s view of it, or null when that gives null. Only
  // the job's own parts are taken from it, with the task's lifecycle and the journals read.
  change(name, change, sessionsLimit) {
    if (!this.named && name === MAIN) return change(this.#doc);
    const base = this.has(name) ? this.#doc : this.#withRoom(name);
    const view = change(new TaskJobs(base, this.#live).view(name));
    if (!view) return null;
    const next = clone(base);
    next.lifecycle = view.lifecycle;
    if (view.journals_seen === undefined) delete next.journals_seen; else next.journals_seen = clone(view.journals_seen);
    const { gate_history: history, fix_round: fix } = view.private;
    if (name === MAIN) {
      Object.assign(next, clone({ gate: view.gate, review: view.review, next_action: view.next_action }));
      for (const [key, value] of [['gate_history', history], ['fix_round', fix]]) if (value === undefined) delete next.private[key]; else next.private[key] = clone(value);
    } else {
      next.private.jobs = next.private.jobs.map(job => (job.name !== name ? job : clone({ name, gate: view.gate, review: view.review, next_action: view.next_action, history: history || [], ...(fix === undefined ? {} : { fix_round: fix }), ...(job.next_action_at === undefined ? {} : { next_action_at: job.next_action_at }) })));
    }
    const own = clone(listOf(view.private.gate_sessions)).map(entry => (name === MAIN ? entry : { ...entry, job: name }));
    next.private.gate_sessions = boundSessions(inOrder(listOf(next.private.gate_sessions).filter(entry => jobName(entry) !== name), own), new TaskJobs(next, this.#live).liveAssignments(), sessionsLimit);
    return next;
  }

  // The document with a place for a new job `name`: past the limit the oldest job that is wholly over goes, with
  // its chats: ended, every chat closed and none of its pull requests open.
  #withRoom(name) {
    if (name === MAIN || !JOB_NAME.test(String(name))) throw new ProgrammeError('USAGE', `--slice takes a name of up to 40 lowercase letters, digits and dashes, or "${MAIN}" for the task's own job.`);
    const doc = clone(this.#doc);
    let jobs = listOf(doc.private.jobs);
    if (jobs.length >= JOBS_LIMIT) {
      const { prs } = taskPrHeads(doc);
      const over = jobs.find(job => ENDED.includes(job.gate.state) && listOf(doc.private.gate_sessions).every(entry => entry.job !== job.name || entry.closed_at)
        && [...this.#own(job.name)].every(number => ['MERGED', 'CLOSED'].includes(prs.get(number)?.state)));
      if (!over) throw new ProgrammeError('GATE_STATE', `#${doc.issue} already has ${JOBS_LIMIT} slices and none is wholly over (ended, its chats closed, its pull requests merged or closed), so no new one starts. Finish or interrupt one and close its chats first.`);
      jobs = jobs.filter(job => job !== over);
      doc.private.gate_sessions = doc.private.gate_sessions.filter(entry => entry.job !== over.name);
    }
    doc.private.jobs = [...jobs, newJob(name)];
    return doc;
  }
}

// Whose an open pull request is, over the jobs of the tasks given (Map: issue -> TaskJobs). The failures it prevents: a pull request that names
// two tasks stood in for the build of the one that did not make it, so a takeover gave that build another's; and until its first return
// one was told, and handed out, as the work of the other task it names (#1808 row 490). `sure`: by their returns alone, for a reader with better proof or only some tasks.
class PullMakers {
  #works; #sought;
  constructor(jobsByTask, { sure = false } = {}) {
    this.#works = [...jobsByTask].flatMap(([issue, jobs]) => jobs.names.map(name => ({ issue, name, jobs, ...jobs.worked(name) })));
    this.#sought = sure ? [] : [...jobsByTask].flatMap(([issue, jobs]) => this.#soughtBy(issue, jobs));
  }
  // The jobs that made it, [{ issue, name }]: those whose builders returned on it; else the one whose builder's pull request is not known yet
  // and can be this one, and none where two tasks can, as no record says which.
  of(number) {
    const made = this.#on(number, 'built');
    if (made.length) return made;
    const may = this.#sought.filter(entry => entry.number === number);
    return may.length === 1 && this.#on(number, 'unsure').every(({ issue }) => issue === may[0].issue) ? may : [];
  }
  // The other task that made it, or null: none where task `issue` did too, or a gate of that one worked on it.
  elsewhere(issue, number) {
    const made = this.of(number);
    return [...made, ...this.#on(number, 'reviewed'), ...this.#on(number, 'unsure')].some(entry => entry.issue === issue) ? null : made[0]?.issue ?? null;
  }
  // The open ones that jobs other than job `name` of task `issue` made and it did not: [number], ascending. One no job of that task is named for may be its.
  others(issue, name) {
    const made = [...new Set(this.#works.flatMap(({ jobs }) => [...jobs.open]))].map(number => [number, this.of(number)]);
    return made.filter(([, by]) => by.length && !by.some(entry => entry.issue === issue && [name, null].includes(entry.name))).map(([number]) => number).sort((a, b) => a - b);
  }
  #on(number, part) { return this.#works.filter(work => work[part].has(number)); }
  // The open pull requests that can be those of task `issue`'s builders with none known (`loose`), each with its job: of the ones no builder returned
  // on, all where it lists no more than it has such builders, else the one it tracks; never one that was opened before they all began.
  // Its job is the only one that could have made it, else the only one of those still at work, and null where that is none, more than one, or
  // one that could have made another of them as well: then it is the task's alone.
  #soughtBy(issue, jobs) {
    const loose = this.#works.filter(work => work.issue === issue && work.build?.loose), tracked = jobs.trackedOpen;
    const could = number => loose.filter(({ build }) => jobs.openSince(number, build.since)), live = number => could(number).filter(({ build }) => build.live);
    const only = number => [could(number), live(number)].find(list => list.length === 1)?.[0].name ?? null;
    const free = [...jobs.open].filter(number => !this.#on(number, 'built').length && could(number).length);
    const sure = number => free.every(other => other === number || only(other) !== only(number)) || (number === tracked && could(number).length === 1);
    return (free.length <= loose.length ? free : free.filter(number => number === tracked)).map(number => ({ number, issue, name: sure(number) ? only(number) : null }));
  }
}

// Two jobs' chat entries as one list, oldest first, each job's own order kept.
function inOrder(left, right) {
  const out = [];
  const [a, b] = [[...left], [...right]];
  while (a.length && b.length) out.push(Date.parse(b[0].at) < Date.parse(a[0].at) ? b.shift() : a.shift());
  return [...out, ...a, ...b];
}

// The chat entries kept past the limit: the oldest closed goes first, then the oldest open, never one of a
// live assignment.
function boundSessions(list, live, limit) {
  const kept = [...list];
  while (kept.length > limit) {
    const at = [entry => entry.closed_at && !live.has(entry.assignment), entry => !live.has(entry.assignment)].map(test => kept.findIndex(test)).find(index => index >= 0);
    if (at === undefined) throw new ProgrammeError('GATE_STATE', `The task has more than ${limit} chats of live assignments, so no more are recorded. End a slice first.`);
    kept.splice(at, 1);
  }
  return kept;
}

// What a task's document says of its owed UAT, whichever job landed the change.

// The UAT states that leave a UAT still owed, whoever owes it.
const OWED_UAT_STATES = Object.freeze(['PENDING', 'UAT_PARTIAL_REQUIRED', 'UAT_FULL_REQUIRED']);
// Agent results that hand an owed UAT to the owner.
const AGENT_UAT_HANDED = Object.freeze(['PASSED', 'OWNER_ONLY']);

// The task PR a UAT was recorded on: the one whose head is the UAT's head, from the tracked PR and
// the heads the sweep saw (private.pr_heads), or null when no known PR has that head.
function uatPr(child) {
  const at = child?.uat?.at_head;
  if (!isSha(at)) return null;
  if (child.pr?.head === at && child.pr.number) return child.pr.number;
  return (child.private?.pr_heads || []).find(entry => entry.head === at)?.pr || null;
}

// The UAT a task still owes, whoever owes it, or null: `UAT on PR #n` for the PR it was recorded on (uatPr),
// or `UAT at <short head>` when no known PR has its head. A UAT with no recorded head names the
// tracked PR, or no PR.
function owedUat(child) {
  if (!OWED_UAT_STATES.includes(child?.uat?.state)) return null;
  if (!isSha(child.uat.at_head)) return `UAT${child.pr?.number ? ` on PR #${child.pr.number}` : ''}`;
  const pr = uatPr(child);
  return pr ? `UAT on PR #${pr}` : `UAT at ${child.uat.at_head.slice(0, 7)}`;
}

// The agent's UAT result at `head` (private.agent_uat), or null when none is recorded at that head.
function agentUatAt(child, head) {
  const record = child?.private?.agent_uat;
  return record && isSha(head) && record.at_head === head ? record.state : null;
}

// Who owes a task's owed UAT: null when none is owed; `owner` once the agent's UAT PASSED, or was
// found OWNER_ONLY, at the owed UAT's head; else `agent` (agent UAT first). A UAT owed at a new head
// is the agent's again. Every place that says whose UAT step it is reads this.
function uatOwer(child) {
  if (!OWED_UAT_STATES.includes(child?.uat?.state)) return null;
  return AGENT_UAT_HANDED.includes(agentUatAt(child, child.uat.at_head)) ? 'owner' : 'agent';
}

module.exports = Object.freeze({ AGENT_UAT_HANDED, HAND_OVER_MS, MAIN, JOBS_LIMIT, OWED_UAT_STATES, TaskJobs, agentUatAt, isOpen, isSha, PullMakers, jobsProblems, knownPr, owedUat, sliceText, standing, taskPrHeads, uatOwer, uatPr, withHeads, withRead });
