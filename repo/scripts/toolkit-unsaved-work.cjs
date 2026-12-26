'use strict';

// Work of an open build that is only on this computer: who is told, when, and the one step that saves it.
//
// The failure it prevents: on 26 December 2026 three builds held seven commits that no remote had, the oldest for over an
// hour, while the computer had crashed once that day. A builder's turn can run for hours, so its turn-end record comes
// too late, and nobody else looked at its folder (#1546).
//
// What counts: commits reachable from HEAD that no remote-tracking branch holds, and changed or new files git does not
// ignore. Since when: the oldest of those commits, the oldest of those files, and the first time a look here found the
// folder unsaved, since a file edited all day always looks new. The clock starts again once nothing is unsaved, or once
// this branch was pushed below what is left.
//
// - UnsavedWork reads one build's folder and keeps what it found beside the chat's binding, so the builder's own hook and
//   the controller's list share one clock.
// - SaveReminder decides what a builder (a chat bound to a G1) is told after a shell call and at turn end.
// - UnsavedBuilds lists the open builds of this computer for the controller.
//
// A folder that could not be read is "not read", never "saved": the builder's next call tries again, and the controller's
// list names it with why. Nothing here commits, pushes or stops a call; it only says what to do.
//
// Accepted gaps: one shell call that runs for hours, or a turn with no shell call, tells nothing until it ends. Stashes,
// other local branches, worktrees other than the bound folder and files git was told to skip are not read. Git's own record of the remote is taken
// as it stands: a push to a typed address reads as unsaved until a fetch, and a branch deleted on the remote reads as
// saved until one. A repository that merges by squash could carry `[skip ci]` to its default branch; governed
// repositories use merge commits only, which governance checks.

const fs = require('node:fs');
const path = require('node:path');

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
// After a shell call: git is read at most this often, the builder is told from this age on, and again this long after.
const READ_GAP_MS = 10 * MINUTE_MS;
const TELL_AFTER_MS = 90 * MINUTE_MS;
const TELL_AGAIN_MS = 30 * MINUTE_MS;
// At turn end, where a resting chat may rest for hours.
const REST_AFTER_MS = 30 * MINUTE_MS;
// The controller: a build is listed from this age on, and the folders are read at most this often.
const LIST_AFTER_MS = 2 * HOUR_MS;
const LIST_GAP_MS = 30 * MINUTE_MS;
// The time git gets for one look, and for one pass of the controller over all of them.
const LOOK_MS = 5000;
const PASS_MS = 8000;
// Two hooks of one chat at once: the second leaves the read to the first rather than wait.
const CLAIM_WAIT_MS = 200;

const MEMORY_SCHEMA = 'toolkit.unsaved-work.v1';
const GUARD = 'skills/secure-ci-cd/scripts/personal-data-guard.cjs';
// A name that needs no quoting in any shell.
const PLAIN_REF = /^(?!-)[A-Za-z0-9._/-]{1,200}$/;
const isTime = value => Number.isSafeInteger(value) && value > 0;
const checkpoint = () => require('../../skills/github-program-reconciler/scripts/programme-checkpoint.cjs');
const ageText = ms => require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs').ageText(ms);
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const amount = ({ commits, files }) => [commits ? plural(commits, 'commit') : '', files ? plural(files, 'changed file') : ''].filter(Boolean).join(' and ');

class NotRead extends Error {}

// The memory of the chat with this hash, kept beside its binding.
function memoryOf(hash, deps) {
  const { ChatMemory } = require('./toolkit-owed-turn-end.cjs');
  return new ChatMemory(path.join(checkpoint().sessionsDir(deps), `${hash}.unsaved.json`), MEMORY_SCHEMA);
}

class UnsavedWork {
  #folder;
  #memory;
  #runGit;
  #clock;
  #nowMs;
  // `runGit` is the shared git runner (toolkit-governance-binding.cjs defaultRunGit), `clock` a running clock for the time
  // limit and `nowMs` the time ages are counted from.
  constructor({ folder, memory, runGit, clock, nowMs }) {
    this.#folder = folder;
    this.#memory = memory;
    this.#runGit = runGit;
    this.#clock = clock;
    this.#nowMs = nowMs;
  }

  // What the last look found, as the chat's memory holds it: { at, commits, files, since }, or null; and why a later one
  // did not finish: { at, why }, or null.
  get last() { const kept = this.#memory.read(); return kept?.look && isTime(kept.look.at) ? kept.look : null; }
  get missed() { const kept = this.#memory.read(); return kept?.missed && isTime(kept.missed.at) ? kept.missed : null; }

  // Notes that a look was due and did not come.
  miss(why) {
    this.#memory.update(kept => ({ ...kept, missed: { at: this.#nowMs, why } }));
    return { read: false, why };
  }

  // Reads the folder within `limitMs`: { read: true, commits, files, since, branch, base } with `since` null when nothing is
  // unsaved, or { read: false, why }.
  look(limitMs) {
    const until = this.#clock() + limitMs;
    let found;
    try { found = this.#read(until); } catch (error) { return this.miss(error instanceof NotRead ? error.message : 'git could not read it'); }
    const { commits, files, oldest, pushed, branch, base } = found;
    let since = null;
    const settle = kept => {
      const seen = isTime(kept?.seen) && kept.seen <= this.#nowMs && !(pushed && pushed !== kept.pushed) ? kept.seen : this.#nowMs;
      since = commits || files ? Math.min(oldest, seen) : null;
      const unsaved = since !== null;
      return { ...kept, seen: unsaved ? seen : null, pushed: pushed ?? kept?.pushed ?? null, told_at: unsaved ? kept?.told_at ?? null : null, missed: null, look: { at: this.#nowMs, commits, files, since } };
    };
    // A memory that cannot be saved still gives this look's own answer.
    if (!this.#memory.update(settle) && since === null) settle(this.#memory.read());
    return { read: true, commits, files, since, branch, base };
  }

  #read(until) {
    // A folder without its own .git would be read as the repository around it.
    if (!fs.existsSync(this.#folder)) throw new NotRead('its folder is gone');
    if (!fs.existsSync(path.join(this.#folder, '.git'))) throw new NotRead('its folder is no git checkout any more');
    const git = args => {
      const left = until - this.#clock();
      const late = () => new NotRead('this computer ran out of time for it');
      if (left <= 0) throw late();
      // The checkout's own settings start no program here, and git's index lock is left to the builder.
      const { status, stdout } = this.#runGit(['-C', this.#folder, '--no-optional-locks', '-c', 'core.fsmonitor=false', ...args], { timeout: Math.ceil(left), maxBuffer: 16 * 1024 * 1024 });
      if (status !== 0) throw this.#clock() >= until ? late() : new NotRead('git could not read it');
      return stdout.toString('utf8');
    };
    const commits = git(['rev-list', '--timestamp', '--parents', 'HEAD', '--not', '--remotes']).split('\n').filter(Boolean).map(line => line.trim().split(' '));
    const status = this.#status(git(['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all', '--no-renames']));
    const refs = this.#refs(git(['for-each-ref', '--format=%(refname:lstrip=3) %(objectname) %(symref:lstrip=3)',
      ...['HEAD', 'main', 'master', ...(status.branch ? [status.branch] : [])].map(name => `refs/remotes/origin/${name}`)]));
    const times = [...commits.map(([seconds]) => Number(seconds) * 1000), ...this.#changedAt(status.files, until)];
    // Where this branch was last pushed, when what is unsaved sits on it: someone else's push that is not here is not ours.
    const tip = status.branch ? refs.get(status.branch)?.sha : null;
    const under = commits.length ? commits.some(([, , ...parents]) => parents.includes(tip)) : tip === status.head;
    return { commits: commits.length, files: status.files.length, oldest: times.reduce((least, at) => Math.min(least, at), this.#nowMs), pushed: tip && under ? tip : null,
      branch: status.branch, base: refs.get('HEAD')?.of || ['main', 'master'].find(name => refs.has(name)) || null };
  }

  // { head, branch (null for none), files } from `git status --porcelain=v2 --branch -z`. A row of an unknown kind throws:
  // skipped, it would read as saved.
  #status(text) {
    const found = { head: null, branch: null, files: [] };
    for (const row of text.split('\0').filter(Boolean)) {
      const [kind, ...rest] = row.split(' ');
      if (kind === '#') {
        if (rest[0] === 'branch.oid') [, found.head] = rest;
        if (rest[0] === 'branch.head' && rest[1] !== '(detached)') [, found.branch] = rest;
      } else if (kind === '?') found.files.push(rest.join(' '));
      else if (kind === '1') found.files.push(rest.slice(7).join(' '));
      else if (kind === 'u') found.files.push(rest.slice(9).join(' '));
      else throw new NotRead('git answered in a form this Toolkit does not know');
    }
    return found;
  }

  #refs(text) {
    return new Map(text.split('\n').filter(Boolean).map(line => { const [name, sha, of] = line.split(' '); return [name, { sha, of: of || null }]; }));
  }

  // When each file last changed, for those there is time for: the later of its two times, since a copied or unpacked file
  // keeps its old one. A deleted file has none; the first look's time stands for it.
  *#changedAt(files, until) {
    for (const file of files) {
      if (this.#clock() >= until) return;
      const stat = fs.lstatSync(path.join(this.#folder, file), { throwIfNoEntry: false });
      if (stat) yield Math.round(Math.max(stat.mtimeMs, stat.ctimeMs));
    }
  }
}

// The step that saves `found`: words, then the one line to run.
function saveStep({ commits, files, branch, base }, deps) {
  if (!branch || branch === base || (!base && ['main', 'master'].includes(branch))) {
    return `This folder is on ${branch ? `\`${branch}\`, the default branch` : 'no branch'}: put the work on this build's own branch first (\`git switch -c <branch>\`), commit it, and end your turn or go on; the line to save it comes then. Never push the default branch.`;
  }
  const skip = 'With an open pull request, end the last commit\'s message with `[skip ci]`, so the save starts no test run; the next ordinary commit runs them all';
  const commit = files ? `Commit what belongs to this build and leave out or ignore the rest. ${skip}.` : `${commits === 1 ? 'The commit is' : 'The commits are'} there already. ${skip} (\`git commit --amend\` before the push).`;
  if (!PLAIN_REF.test(branch) || !PLAIN_REF.test(base || '')) {
    return `${commit} Then run the personal-data check on the new commits, and push this branch by its name only once it found nothing.`;
  }
  const guard = require('./toolkit-user-state.cjs').managedToolkitFile(GUARD, { userHome: deps.home }).replace(/\\/g, '/');
  return `${commit} Then run this one line, which pushes only when the personal-data check finds nothing (in a shell without \`&&\`, run its second half only after the first passed):\n`
    + `node "${guard}" range HEAD --not origin/${base} && git push origin ${branch}\n`
    + 'If the check finds something, correct the local commit first: once pushed, it cannot be taken back. A save is no hand-over; ready is still said by your return.';
}

class SaveReminder {
  #deps;
  #hash;
  #nowMs;
  #timeLeft;
  #afterStop;
  // `timeLeft()` is how long this hook may still run. `input` is the host's own turn or call.
  constructor(input, deps, timeLeft) {
    const session = typeof input.session_id === 'string' ? input.session_id.trim() : '';
    // A helper's call carries its lead's session, and only the lead can save.
    this.#hash = session && !input.agent_id ? checkpoint().sessionHash(session) : null;
    this.#deps = deps;
    this.#nowMs = deps.nowMs ?? Date.now();
    this.#timeLeft = timeLeft;
    this.#afterStop = input.stop_hook_active === true;
  }

  // The folder this chat builds in, or null: only a chat bound to a G1 is a builder. A binding written before the role was
  // kept names none, and the controller's list covers it.
  get #folder() {
    const binding = this.#hash ? checkpoint().readLocalBinding(this.#hash, this.#deps) : null;
    return binding?.role === 'G1' && typeof binding.repo_root === 'string' && binding.repo_root ? binding.repo_root : null;
  }

  #look(folder, memory) {
    const limit = Math.min(LOOK_MS, this.#timeLeft());
    const work = workIn(folder, memory, this.#deps);
    return limit > 0 ? work.look(limit) : work.miss('this computer ran out of time for it');
  }

  // After a shell call: { text, told } to tell the builder, or null. `told` notes that it was, once it is printed.
  afterCall() {
    const folder = this.#folder;
    if (!folder) return null;
    const memory = memoryOf(this.#hash, this.#deps);
    const recent = kept => isTime(kept?.read_at) && kept.read_at <= this.#nowMs && this.#nowMs - kept.read_at < READ_GAP_MS;
    if (recent(memory.read())) return null;
    // Claimed before the read, so calls that end together read once. Without a memory to claim in there is no "once":
    // the turn end asks instead.
    if (!memory.update(kept => (recent(kept) ? undefined : { ...kept, read_at: this.#nowMs }), CLAIM_WAIT_MS)) return null;
    const again = () => { memory.update(kept => ({ ...kept, read_at: null })); return null; };
    if (!checkpoint().githubGovernanceOn(folder, this.#deps)) return null;
    const found = this.#look(folder, memory);
    if (!found.read) return again();
    if (found.since === null || this.#nowMs - found.since < TELL_AFTER_MS) return null;
    const told = memory.read()?.told_at;
    if (isTime(told) && told <= this.#nowMs && this.#nowMs - told < TELL_AGAIN_MS) return null;
    return this.#say(found, memory, 'Save it at the end of the step you are on.');
  }

  // At turn end: { text, told } to ask for the save before the chat rests, or null. The turn end after a stop always passes.
  turnEnd() {
    const folder = this.#afterStop ? null : this.#folder;
    if (!folder || !checkpoint().githubGovernanceOn(folder, this.#deps)) return null;
    const memory = memoryOf(this.#hash, this.#deps);
    const found = this.#look(folder, memory);
    if (!found.read || found.since === null || this.#nowMs - found.since < REST_AFTER_MS) return null;
    return this.#say(found, memory, 'Save it before this chat rests, then end your turn with the same closing message, its return block included. Asked once per turn.');
  }

  #say(found, memory, when) {
    return { text: `Toolkit: ${amount(found)} of this build ${found.commits + found.files === 1 ? 'is' : 'are'} only on this computer, the oldest for about ${ageText(this.#nowMs - found.since)}. ${when}\n${saveStep(found, this.#deps)}`,
      told: () => memory.update(kept => ({ ...kept, told_at: this.#nowMs })) };
  }
}

function workIn(folder, memory, deps) {
  return new UnsavedWork({ folder, memory, runGit: deps.runGit || require('./toolkit-governance-binding.cjs').defaultRunGit, clock: deps.runningClock || (() => performance.now()), nowMs: deps.nowMs ?? Date.now() });
}

// Whether a record is a build's: by its binding's role, else by the first gate its id names (`g0-...`, `g2d-...` and
// `1265-g2-pr1480` are other gates, `g1-1808-g2-lows` is a build). One that names none counts.
const isBuild = (assignment, role) => (role ? role === 'G1' : ['1', undefined].includes(/(?:^|-)g([012])d?(?=-|$)/i.exec(assignment)?.[1]));

class UnsavedBuilds {
  #builds;
  #pass;
  #deps;
  #nowMs;
  // `records`: this computer's gate session records (readGateSessions); `working`: the sessions the programme says are at
  // work and when it said so ({ sessions, at }), or null where it does not say; `elsewhere(host)`: whether a host keeps its
  // chats off this computer. A second chat on one assignment has a folder of its own, so each binding is a build here.
  constructor({ repository, records, working, elsewhere, deps }) {
    this.#deps = deps;
    this.#nowMs = deps.nowMs ?? Date.now();
    this.#pass = memoryOf(`builds-${checkpoint().sessionHash(repository.toLowerCase())}`, deps);
    const bindings = checkpoint().localBindings(deps).filter(binding => String(binding.repository).toLowerCase() === repository.toLowerCase());
    const boundTo = ({ issue, assignment }) => bindings.filter(binding => binding.repo_root && binding.issue === issue && binding.assignment === assignment);
    // A chat that went on under a newer build is bound to that one.
    const goneOn = record => records.some(other => other !== record && !other.closed && isBuild(other.assignment) && other.sessions.at(-1) === record.sessions.at(-1) && Date.parse(other.at) > Date.parse(record.at));
    this.#builds = records.filter(record => !record.closed && record.sessions.length).flatMap(record => {
      const { issue, assignment, host, sessions } = record;
      const found = boundTo(record);
      const at = Date.parse(record.at);
      const build = { name: `${assignment} on #${issue}`, key: `${issue}:${assignment}`, at,
        // Over by the programme's own word, said after this build was handed out.
        over: working !== null && Date.parse(working.at) >= at && !working.sessions.some(session => sessions.includes(session)) };
      if (!found.length) return isBuild(assignment) && !goneOn(record) && !elsewhere(host) ? [{ ...build, work: null }] : [];
      return found.filter(({ role }) => isBuild(assignment, role)).map(({ repo_root: folder, session_hash: hash }) => ({ ...build, work: workIn(folder, memoryOf(hash, deps), deps),
        ...(found.length > 1 ? { name: `${build.name} (folder ${path.basename(folder)})`, key: `${build.key}:${hash}` } : {}) }));
    });
  }

  // { items: [{ key, text }], unread: [{ key, text }] }. The folders are read when a read is due and `timeLeft()` allows it;
  // between reads, what the last look found stands, the builder's own looks included.
  list(timeLeft) {
    const withWork = this.#builds.filter(build => build.work);
    if (withWork.length && this.#due(timeLeft)) this.#lookAt(withWork, timeLeft);
    const items = [];
    const unread = [];
    for (const { name, key, work, over, at } of this.#builds) {
      const [last, missed] = work ? [work.last, work.missed] : [null, null];
      // A finished build's folder may be gone for good, with what it left.
      if (over && missed) continue;
      if (last && last.since !== null && this.#nowMs - last.since >= LIST_AFTER_MS) {
        items.push({ key, text: `${name}: ${amount(last)} only on this computer, the oldest for about ${ageText(this.#nowMs - last.since)} (read ${ageText(this.#nowMs - last.at)} ago)` });
      }
      if (over) continue;
      // A builder binds in its first minutes, and nothing of a younger one can be over the limit. A look as old as the limit
      // says nothing any more: turn ends with no time left take none.
      const stale = this.#nowMs - (last ? last.at : at) >= LIST_AFTER_MS;
      const why = missed ? missed.why : !stale ? null : work ? 'no turn end had the time' : 'its chat has no folder on record on this computer';
      if (why) unread.push({ key, text: `${name}: whether its work is on GitHub was not read (${why})${last ? `; last read ${ageText(this.#nowMs - last.at)} ago` : ''}` });
    }
    return { items, unread };
  }

  // Takes the one read of LIST_GAP_MS. A memory that cannot be written reads again each time rather than never.
  #due(timeLeft) {
    const kept = this.#pass.read();
    if (timeLeft() <= 0 || (isTime(kept?.read_at) && kept.read_at <= this.#nowMs && this.#nowMs - kept.read_at < LIST_GAP_MS)) return false;
    this.#pass.write({ read_at: this.#nowMs });
    return true;
  }

  // The folder unread for the longest first, all within one limit.
  #lookAt(builds, timeLeft) {
    const clock = this.#deps.runningClock || (() => performance.now());
    const until = clock() + Math.min(PASS_MS, timeLeft());
    for (const { work } of [...builds].sort((one, other) => (one.work.last?.at ?? 0) - (other.work.last?.at ?? 0))) {
      const left = until - clock();
      if (left > 0) work.look(Math.min(LOOK_MS, left)); else work.miss('this computer ran out of time for it');
    }
  }
}

module.exports = Object.freeze({ LIST_AFTER_MS, SaveReminder, UnsavedBuilds, UnsavedWork, memoryOf });
