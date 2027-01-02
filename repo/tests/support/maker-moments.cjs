'use strict';

// The small worlds of maker-worlds.cjs at the moments when nobody reads the whole programme again: after one accepted write on one of its tasks, and while landing steps that
// were let through are not pushed yet (programme-maker-moments.test.cjs). The write is the command's own change of the task's document; what it changes in the facts is said here by hand, and the
// right number comes from those facts (`truth`). The same world is then put to those who say how many lanes are in use: the start and `show --queue` (LaneLimit picture), and the turn end (lanesNow on
// the file that the last whole read and the write left).

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const state = require('../../../skills/github-program-reconciler/scripts/programme-state.cjs');
const cache = require('../../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
const { LaneLimit } = require('../../../skills/github-program-reconciler/scripts/programme-lane-limit.cjs');
const { LandingMarks } = require('../../../skills/github-program-reconciler/scripts/programme-landing-marks.cjs');
const { LaneCount } = require('../../../skills/github-program-reconciler/scripts/programme-lane-cycles.cjs');
const { lanesNow } = require('../../scripts/toolkit-owed-landing-items.cjs');
const { boardFactsOf } = require('./board-facts.cjs');
const { laneSettingsHome } = require('./lane-settings.cjs');
const { A, NOW, REPOSITORY, THIRD, buildsOf, headOf, iso, nameOf, ordersFor, record, sayable, theSecond, truth } = require('./maker-worlds.cjs');

const LATE = iso(59), NOBODYS = [199, 198, 197], UNSEEN = headOf(195);
const BUILDERS = ['work', 'again', 'next'], REVIEWS = ['reads', 'checked'], AT_WORK = [...BUILDERS, ...REVIEWS, 'fix', 'plan'];
const STOPPED = ['stopped', 'landed', 'accepted', 'pushed', 'left', 'seen', 'lands'];

// Every accepted write on the tasks of `world`, whose record is `rec`: [{ name, issue, change, builds, more }], `change(doc)` what its command makes of the task's document, `builds` the jobs as they are then and `more` what else of the world is another then: a task that ended (`over`) or its wait (`wait`).
function writesOf(world, rec, turn) {
  const builds = buildsOf(world), out = [];
  const put = (name, issue, change, next, more = {}) => out.push({ name, issue, change, builds: next, more });
  for (const job of builds) {
    const first = typeof job.id === 'number', issue = first ? A : rec.beside;
    const slice = first ? rec.jobs.find(entry => rec.of.get(entry.name) === job.id).name : rec.theirs.find(entry => entry.key === job.id).name;
    const gate = doc => state.jobsOf(doc).view(slice).gate, id = doc => gate(doc).assignment.id, said = `${job.kind} of ${job.id}`;
    const listed = first || theSecond(world).page !== 'never', becomes = more => builds.map(other => (other === job ? { ...job, ...more } : other));
    const returns = (at, more, name) => put(`${said} returns ${name}`, issue, doc => state.recordReturn(doc, { returnId: `ret-late-${id(doc)}`, assignment: id(doc), atHead: at }), becomes({ between: at !== UNSEEN && listed, ...more }));
    if (BUILDERS.includes(job.kind)) {
      const could = rec.free.map(({ number }) => number).filter(number => truth(world).could(job.id, number));
      for (const number of could) returns(headOf(number), { loose: false, own: number }, `on ${number}`);
      if (!could.length) returns(UNSEEN, {}, 'at a head no pass has read');
    }
    if (job.kind === 'reads') {
      const on = job.reading !== null && truth(world).could(job.id, job.reading) ? job.reading : null;
      returns(on === null ? UNSEEN : headOf(on), on === null ? {} : { own: on, reading: on }, on === null ? 'at a head no pass has read' : `on ${on}`);
    }
    if (['fix', 'checked'].includes(job.kind)) returns(headOf(job.own), {}, `on ${job.own}`);
    if (job.kind === 'plan') returns(null, { works: false, between: false }, 'its plan');
    if (!STOPPED.includes(job.kind)) put(`${said} is stopped`, issue, doc => state.interruptGate(doc, { reason: 'ended', slice }), becomes({ works: false }));
    // A build back at a head that no pass of its task has read keeps its lane while the chat of its review is closed.
    if (AT_WORK.includes(job.kind)) put(`the chat of ${said} is closed`, issue, doc => state.recordGateSession(doc, { assignment: id(doc), closed: true, now: LATE }), becomes({ works: !listed && job.kind === 'checked' }));
    const more = { slice, assignment: `g1-late-${job.id}`, role: 'G1', forPr: job.own, reason: 'goes on', now: LATE }, fixes = change => put(`a fix round of ${said} starts on ${job.own}`, issue, change, becomes({ works: true, between: false }));
    if (['accepted', 'pushed', 'seen'].includes(job.kind) && (first || theSecond(world).page !== 'over')) fixes(doc => state.reopenGate(doc, more));
    if (['returned', 'checked', 'left'].includes(job.kind)) fixes(doc => state.assignGate(doc, { ...more, supersede: job.kind !== 'left' }));
    if (['returned', 'unheard'].includes(job.kind)) put(`the review of ${said} starts`, issue, doc => state.assignGate(doc, { slice, assignment: `g2-late-${job.id}`, role: 'G2', supersede: true, reason: 'goes on', now: LATE }), becomes({ between: false }));
  }
  // One more job starts on each task: a build, a review and a plan, each in turn. It began after every one that is open was opened.
  for (const [at, issue] of [A, rec.beside].entries()) {
    const role = ['G1', 'G2', 'G0'][(turn + at) % 3], first = issue === A;
    const job = { id: first ? world.kinds.length : 'b9', kind: 'late', works: true, loose: role === 'G1', own: null, runs: false, began: () => false, lists: number => first || (world.on === number && !theSecond(world).page), between: false,
      reading: role !== 'G2' ? null : first ? (world.tracks >= 140 ? world.tracks : null) : theSecond(world).tracks ? world.on : null };
    put(`a ${role} starts on #${issue}`, issue, doc => state.assignGate(doc, { slice: 'late', assignment: `${role.toLowerCase()}-late`, role, now: LATE }), [...builds, job]);
  }
  if (!('wait' in world)) return out;
  // And what the worlds of `waiting` ask: a note, which changes nothing; the wait lifted; the second task or the third one ended.
  for (const issue of [A, rec.beside]) put(`a next step is noted on #${issue}`, issue, doc => ({ ...doc, next_action: 'Controller: another step' }), builds);
  if (world.wait) put('the wait is lifted', world.wait.first ? A : rec.beside, doc => ({ ...doc, blockers: [] }), builds, { wait: null });
  for (const issue of [rec.beside, ...(world.wait?.on === 'open' ? [THIRD] : [])]) put(`#${issue} ends`, issue, doc => ({ ...doc, lifecycle: 'RETIRED' }), builds, { over: [issue] });
  return out;
}

// One, two and three landing steps under way, on pull requests of the world in turn and on one that no task has.
function stepsOf(world, turn) {
  const numbers = [...new Set([...world.pulls.map((_, nth) => 140 + nth), ...buildsOf(world).flatMap(({ own }) => (own === null ? [] : [own])), ...(world.tracks === 170 ? [170] : [])])];
  const at = numbers.length ? turn % numbers.length : 0, list = [...numbers.slice(at), ...numbers.slice(0, at)];
  return [1, 2, 3].map(count => [...list.slice(0, turn % 4 === 3 ? count - 1 : count), ...NOBODYS].slice(0, count));
}

// The files under `folder` in memory: thousands of worlds on a disk take minutes. Every other path is the computer's own.
function inMemory(folder) {
  const files = new Map(), own = file => String(file).startsWith(folder), real = {};
  const at = file => { if (!files.has(file)) throw Object.assign(new Error(`no file ${file}`), { code: 'ENOENT' }); return files.get(file); };
  const does = {
    mkdirSync: () => undefined, existsSync: file => files.has(file), statSync: file => ({ mtimeMs: at(file).mtimeMs }), readFileSync: file => at(file).text, rmSync: file => { files.delete(file); },
    writeFileSync: (file, text) => { files.set(file, { text: String(text), mtimeMs: Date.now() }); }, utimesSync: (file, _, time) => { at(file).mtimeMs = Number(time); }, renameSync: (from, to) => { files.set(to, at(from)); files.delete(from); },
    readdirSync: from => [...files.keys()].filter(file => path.dirname(file) === from).map(file => path.basename(file)),
  };
  for (const [name, act] of Object.entries(does)) { real[name] = fs[name]; fs[name] = (file, ...rest) => (own(file) ? act(file, ...rest) : real[name](file, ...rest)); }
  return () => Object.assign(fs, real);
}

// Those who say how many lanes are in use, on files of their own.
class Readers {
  #dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maker-moments-'));
  #back = inMemory(path.join(this.#dir, 'kept'));
  #home = laneSettingsHome({ repository: REPOSITORY, directory: this.#dir, repositoryId: 'maker-moments' });
  // The settings stand on the disk, the steps and the turn end's file in memory.
  #kept = { ...this.#home, registryOptions: { ...this.#home.registryOptions, stateDirectory: path.join(this.#dir, 'kept') } };
  #marks = new LandingMarks(this.#kept.registryOptions, REPOSITORY, () => Date.parse(NOW));
  #deps = { attentionDir: path.join(this.#dir, 'kept'), now: () => NOW, readClock: () => Date.parse(NOW) };
  #file = null;
  #up = [];
  // GitHub gives no answer, so the last pass's answers stand.
  #limit = new LaneLimit({ nowText: () => NOW, snapshotChildren: (context, parent, docs) => docs, jobHeads: () => ({ cyclesNow: docs => docs }) });
  end() { this.#back(); fs.rmSync(this.#dir, { recursive: true, force: true }); }

  // The landing steps of `prs`, one each, let through now and not pushed.
  steps(prs) {
    for (const number of this.#up) this.#marks.drop([number], Date.parse(NOW));
    for (const number of this.#up = prs) this.#marks.put([number], 'goes', Date.parse(NOW));
  }
  // The start's count and the queue's, which reads every document.
  start({ parent, docs }) {
    const transport = { request() { throw new state.ProgrammeError('GH_FAILED', 'No answer.'); } };
    const store = { readSnapshot: () => docs, journalTimes: missing => missing.map(({ issue, assignment }) => [`${issue}:${assignment}`, NOW]) };
    return this.#limit.picture({ transport, repository: REPOSITORY, store, settingsHome: this.#kept, binding: { required_checks: ['validate'] } }, parent, this.#deps).cycles.length;
  }
  // The same lanes as THE COUNT says them, which those drawn must equal.
  counted({ parent, docs }) { return new LaneCount(LaneLimit.kept(parent, docs, boardFactsOf(state, parent, docs, { now: NOW })).work).of(this.#up.map(number => ({ prs: [number] }))).lanes; }
  // A whole read's file, as `programme.cjs attention` writes it where none was kept before.
  whole({ parent, docs }) {
    fs.rmSync(cache.cacheFile(REPOSITORY, this.#deps), { force: true });
    const lanes = { ...LaneLimit.kept(parent, docs, boardFactsOf(state, parent, docs, { now: NOW })), picks: [], chores: { items: [], count: 0 }, held: [], builds: [], blocked: [], working: [] };
    if (!cache.writeCache(REPOSITORY, { complete: true, net: [], lanes, lanesAsOf: NOW }, this.#deps)) throw new Error('the file was not written');
    this.#file = fs.readFileSync(cache.cacheFile(REPOSITORY, this.#deps));
  }
  // That file after the accepted write that left task `issue` the document `doc`, as the command patches it.
  wrote({ parent }, issue, doc) {
    fs.writeFileSync(cache.cacheFile(REPOSITORY, this.#deps), this.#file);
    if (!cache.patchLanes(REPOSITORY, issue, { finished: state.TERMINAL_LIFECYCLES.includes(doc.lifecycle), started: state.jobsOf(doc).live().length > 0, wants: this.#limit.wants(parent, issue, doc, this.#deps) }, this.#deps)) throw new Error('the file was not patched');
  }
  // The turn end's count by the file as it stands.
  turnEnd() {
    const read = cache.readCache(REPOSITORY, this.#deps);
    return (read.lanes && lanesNow({ cache: read, landing: {}, live: 9, here: { marks: this.#marks.read(), recorded: [] } })?.inUse) ?? 'not known';
  }
}

// What the readers say of `world` at each moment, beside what is so: [{ kind, moment, right, known, start, count, end }], `known` false where the file must not say a number. One order of its record, in turn.
function moments(world, turn, readers) {
  const orders = ordersFor(world), rec = record(world, orders[(turn * 31) % orders.length], { valid: true }), out = [];
  const say = (kind, moment, docs, right, known = true) => out.push({ kind, moment, right, known, start: readers.start({ parent: rec.parent, docs }), count: readers.counted({ parent: rec.parent, docs }), end: readers.turnEnd() });
  readers.steps([]);
  readers.whole(rec);
  say('whole', 'after a whole read', rec.docs, truth(world).fewest);
  const steps = stepsOf(world, turn);
  for (const prs of steps) { readers.steps(prs); say('steps', `with the landing of ${prs.join(' and ')} under way`, rec.docs, truth(world, { steps: prs }).fewest); }
  for (const [at, { name, issue, change, builds, more: { over, ...more } }] of writesOf(world, rec, turn).entries()) {
    const doc = change(rec.docs.get(issue)), docs = new Map(rec.docs).set(issue, doc), prs = steps[at % 3];
    const then = { ...world, ...more }, known = sayable(world, buildsOf(world)) && sayable(then, builds);
    state.assertValid('child', doc);
    readers.wrote(rec, issue, doc);
    readers.steps([]); say('write', name, docs, truth(then, { builds, over }).fewest, known);
    readers.steps(prs); say('both', `${name}, with the landing of ${prs.join(' and ')} under way`, docs, truth(then, { builds, over, steps: prs }).fewest, known);
  }
  return out;
}

// What is wrong in `worlds` ([[its turn, world]]), asked of the start with the queue, of THE COUNT, which must be as many as are drawn, and of the turn end: { found: [text], writes, text, silent }. Where the file must not say a number only
// "not known" is right, and nowhere else.
function wrongIn(worlds) {
  const readers = new Readers(), found = new Map(), count = new Map(), bad = new Map(), writes = new Set();
  let silent = 0;
  try {
    for (const [at, world] of worlds) for (const { kind, moment, right, known, start, count: counted, end } of moments(world, at, readers)) {
      count.set(kind, (count.get(kind) ?? 0) + 1);
      if (kind === 'write') writes.add(moment.replace(/\d+/g, 'n'));
      if (!known) silent += 1;
      for (const [who, said, is] of [['the start and the queue', start, right], ['the count beside those drawn', counted, right], ['the turn end', end, known ? right : 'not known']]) if (said !== is) {
        const what = `${kind}: ${who}`;
        for (const key of [kind, 'any', ...(typeof said === 'number' && said !== right ? ['number'] : [])]) bad.set(key, (bad.get(key) ?? new Set()).add(at));
        found.set(what, [...(found.get(what) ?? []), `${moment}: ${right} in use${known ? '' : ', which the file cannot know'}, and it says ${said} | ${nameOf(world)}`]);
      }
    }
  } finally { readers.end(); }
  const text = `${worlds.length} worlds at ${[...count].map(([kind, all]) => `${all} moments (${kind})`).join(', ')}; the turn end rightly silent at ${silent}; worlds with a wrong one: ${['whole', 'write', 'steps', 'both', 'any'].map(kind => `${kind} ${bad.get(kind)?.size ?? 0}`).join(', ')}, with a wrong number ${bad.get('number')?.size ?? 0}`;
  return { found: [...found].map(([what, all]) => `${what}: ${all.length}, such as ${all[0]}`), writes, text, silent };
}

module.exports = { nameOf, wrongIn };
