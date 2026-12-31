'use strict';

// Work of an open build that is only on this computer: who is told, when, and the one step that saves it.
//
// The failure it prevents: on 26 December 2026 three builds held seven commits that no remote had, the oldest for over an
// hour, while the computer had crashed once that day. A builder's turn can run for hours, so its turn-end record comes
// too late, and nobody else looked at its folder (#1546).
//
// What counts: commits that `origin` does not show, reachable from HEAD or from a branch this folder was on when a look
// found it unsaved, and changed or new files git does not ignore. Since when: the oldest of those commits, the oldest of
// those files, and the first time a look here found the folder unsaved, since a file edited all day always looks new. The
// clock starts again once nothing is unsaved, or once this branch was pushed below what is left.
//
// - UnsavedWork reads one build's folder and keeps what it found beside the chat's binding, so the builder's own hook and
//   the controller's list share one clock.
// - SaveReminder decides what a builder (a chat bound to a G1) is told after a shell call and at turn end.
// - UnsavedBuilds lists the open builds of this computer for the controller, and a closed one for as long as work known to be
//   unsaved in it was not found on `origin`: a takeover closes a lost chat's record while its folder still holds the work. Only
//   the controller's word (`gone`) ends one earlier, and only where neither its folder nor this repository holds the work. A
//   build's folder that git moved is followed to where it is now.
//
// Three rules hold every path here:
// - After a shell call git is asked at most once in READ_GAP_MS, whatever the last look came to: a computer at full load is
//   the one place where a second try costs the most.
// - Work known to be unsaved stays so until a look that finished says it is saved. A look that failed is "not read", with
//   since when and why; it never takes a build off a list.
// - The check and the push name one folder and one branch, so the line means the same wherever it is run.
// Nothing here commits, pushes or stops a call; it only says what to do.
//
// Accepted gaps: one shell call that runs for hours, or a turn with no shell call, tells nothing until it ends. Stashes,
// branches no look here found this folder on, worktrees other than the bound folder, commits inside a submodule and files git
// was told to skip are not read, nor is a closed build whose chat left no memory here (from before there was one); a chat bound
// to a second folder leaves the first one's files unread. Only `origin` counts as saved, since another remote may be a folder
// on this computer; git's own record of it is taken as it stands: a push to a typed address or to another remote reads as
// unsaved, and a branch deleted there reads as saved until a fetch. A commit on no branch counts as written anew where its
// branch holds a later one of the same author and author's second; the list and `gone` name both. A repository that merges by
// squash could carry `[skip ci]` to its default branch; governed repositories use merge commits only, which governance checks.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const quotedPath = at => { try { return require('./toolkit-printed-path.cjs').quotedPath(at); } catch { return `"${at}"`; } };
const { samePath } = require('./toolkit-canonical-path.cjs');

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
// The controller's word that a drive which is not there is gone for good.
const DRIVE_LOST = '--drive-lost';
// So many left-out files are remembered; one past them is asked about again.
const LEFT_MAX = 1000;
// A name that needs no quoting in any shell.
const PLAIN_REF = /^(?!-)[A-Za-z0-9._/-]{1,200}$/;
// A folder that is safe in double quotes in any shell.
const PLAIN_FOLDER = /^[^"'`$%!^&|<>\r\n]{1,400}$/;
const isTime = value => Number.isSafeInteger(value) && value > 0;
const checkpoint = () => require('../../skills/github-program-reconciler/scripts/programme-checkpoint.cjs');
const ageText = ms => require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs').ageText(ms);
const stamp = ms => `${new Date(ms).toISOString().slice(0, 16)}Z`;
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const amount = ({ commits, files }) => [commits ? plural(commits, 'commit') : '', files ? plural(files, 'changed file') : ''].filter(Boolean).join(' and ');

class NotRead extends Error {}

// What is at `place`: 'there', 'gone', 'away' where its drive or a link on the way leads nowhere now, or null where the system
// refused to say.
function placeState(place) {
  try {
    if (fs.statSync(place, { throwIfNoEntry: false })) return 'there';
    for (let up = path.resolve(place); ; up = path.dirname(up)) {
      if (fs.lstatSync(up, { throwIfNoEntry: false })) return fs.existsSync(up) ? 'gone' : 'away';
      if (up === path.dirname(up)) return 'away';
    }
  } catch { return null; }
}
// Whether nothing is at `place`: true or false, or null where that is not known.
const absent = place => ({ there: false, gone: true })[placeState(place)] ?? null;

// Git's own record of the worktree in `folder`: { at, mark }, or null for none. A name of a removed worktree is given out
// again, so `mark` tells one record from the next.
const markOf = at => { const { ino, birthtimeMs } = fs.statSync(at); return `${ino}:${Math.round(birthtimeMs)}`; };
function worktreeRecord(folder) {
  try {
    const at = path.resolve(folder, /^gitdir: (.+?)\s*$/.exec(fs.readFileSync(path.join(folder, '.git'), 'utf8'))[1]);
    return { at, mark: markOf(at) };
  } catch { return null; }
}
// The branch a folder is on, by its own .git, or null for none.
const branchOf = folder => /^ref: refs\/heads\/(.+?)\s*$/.exec(fs.readFileSync(path.join(worktreeRecord(folder)?.at ?? path.join(folder, '.git'), 'HEAD'), 'utf8'))?.[1] ?? null;
// The checkout a place is in: the nearest folder up from it with a .git, else the top one.
const checkoutOf = place => (fs.existsSync(path.join(place, '.git')) || place === path.dirname(place) ? place : checkoutOf(path.dirname(place)));
// A place whose name only a shell can read.
const SHELL_NAME = /[$`%]|[\\/]~(?:[\\/]|$)/;
// The place that record gives now, or null where it is another's or gone: git writes a worktree's new place there when it moves one.
function placeOf(record) {
  try { return record.mark === markOf(record.at) ? path.dirname(path.resolve(record.at, fs.readFileSync(path.join(record.at, 'gitdir'), 'utf8').trim())) : null; } catch { return null; }
}
const movedTo = (folder, record) => (absent(path.join(folder, '.git')) === true && placeOf(record)) || folder;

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
    this.#folder = movedTo(folder, memory.read()?.record);
    this.#memory = memory;
    this.#runGit = runGit;
    this.#clock = clock;
    this.#nowMs = nowMs;
  }

  // What the last look that finished found, as the chat's memory holds it: { at, commits, files, since, asks }, or null;
  // and why none has finished after it: { since, at, why, gone, away, held }, or null.
  get last() { const kept = this.#memory.read(); return kept?.look && isTime(kept.look.at) ? kept.look : null; }
  get missed() { const kept = this.#memory.read(); return kept?.missed && isTime(kept.missed.at) ? kept.missed : null; }
  get folder() { return this.#folder; }
  // The step that saves what `seek` last found in this repository, or ''; and what it let go as written anew, in words, or ''.
  get step() { return heldStep(this.missed?.held); }
  get letGo() { return olderText(this.missed?.older); }
  // Whether its memory was damaged and no look finished since: what it knew may still be unsaved.
  get lost() { const kept = this.#memory.read(); return kept ? kept.lost === true : this.#memory.kept; }
  // Which of two builds is looked at first: the one not tried for the longest, and on equal times the one whose look did not
  // finish.
  before(other) {
    const [one, two] = [this, other].map(work => { const kept = work.#memory.read(); return [isTime(kept?.tried_at) ? kept.tried_at : 0, kept?.missed ? 0 : 1]; });
    return one[0] - two[0] || one[1] - two[1];
  }

  // Notes that a look was due and did not finish. Whether the folder is gone is asked first, since that needs no git: only
  // this says a build's folder is gone, or `away` with its drive. `tried` notes when it was tried. A memory that could not
  // be read is noted as `lost` until a look finishes: what it knew may still be unsaved.
  miss(reason, tried = {}) {
    const gone = this.#gone();
    const why = gone || reason;
    const away = !gone && placeState(this.#folder) === 'away';
    this.#memory.update((kept, lost) => {
      const { since, at, held, older, asked } = kept?.missed ?? {};
      return { ...kept, ...tried, ...(lost ? { lost } : {}), missed: { since: [since, at].find(isTime) ?? this.#nowMs, at: this.#nowMs, why, gone: Boolean(gone), away, ...(gone || away ? { held, older, asked } : {}) } };
    });
    return { read: false, why };
  }
  // A folder without its own .git would be read as the repository around it.
  #gone() {
    const gone = absent(this.#folder);
    if (gone !== false) return gone && 'its folder is gone';
    return absent(path.join(this.#folder, '.git')) ? 'its folder is no git checkout any more' : null;
  }
  // Whether something is still in the folder: true or false, or null where that is not known.
  get filled() {
    const gone = absent(this.#folder);
    if (gone !== false) return gone && false;
    try { return fs.readdirSync(this.#folder).length > 0; } catch { return null; }
  }

  // Reads the folder within `limitMs`: { read: true, commits, files, since, asks } with `since` null when nothing is unsaved,
  // or { read: false, why }. `asks` is what a builder is asked to save, { commits, files, since, branch, base, away }: the
  // same without the files it was asked about before and left unchanged. `away` says the commits are on `branch` while the
  // folder is not. One that did not finish in the time others `left` it is no try: it goes first the next time.
  look(limitMs, { left = false } = {}) {
    const until = this.#clock() + limitMs;
    const tried = { tried_at: this.#nowMs };
    let found;
    try { found = this.#read(until); } catch (error) { return this.miss(error instanceof NotRead ? error.message : 'git could not read it', left ? {} : tried); }
    const { commits, files, pushed, head, branch, base, tips } = found;
    let look = null;
    const settle = kept => {
      const since = (first, rest) => (commits.length || rest.length ? Math.min(first, ...[...commits, ...rest].map(({ at }) => at ?? first)) : null);
      const seen = first => (isTime(first) && first <= this.#nowMs && !(pushed && pushed !== kept.pushed) ? first : this.#nowMs);
      const left = files.map(({ key }) => key).filter(key => key && kept?.left?.includes(key));
      const rest = files.filter(({ key }) => !left.includes(key));
      const [first, restFirst] = [seen(kept?.seen), seen(kept?.rest_seen)];
      const away = !rest.length && commits.length && !commits.some(({ sha }) => sha === head) ? [...tips].find(([, sha]) => commits.some(commit => commit.sha === sha))?.[0] : null;
      const under = new Set(commits.flatMap(({ parents }) => parents));
      look = { at: this.#nowMs, commits: commits.length, files: files.length, since: since(first, files), last: commits.map(({ sha }) => sha).filter(sha => !under.has(sha)),
        asks: { commits: commits.length, files: rest.length, since: since(restFirst, rest), branch: away || branch, base, away: Boolean(away) } };
      return { ...kept, seen: look.since === null ? null : first, rest_seen: look.asks.since === null ? null : restFirst, left, pushed: pushed ?? kept?.pushed ?? null,
        // A branch is followed after the folder left it for as long as it holds a commit `origin` does not.
        branches: [...new Set([branch, ...[...tips].filter(([, sha]) => commits.some(commit => commit.sha === sha)).map(([name]) => name)])].filter(Boolean),
        told_at: look.since === null ? null : kept?.told_at ?? null, ...tried, record: worktreeRecord(this.#folder), lost: undefined, missed: null, look };
    };
    // A memory that cannot be saved still gives this look's own answer.
    if (!this.#memory.update(settle) && !look) settle(this.#memory.read());
    return { read: true, keys: files.map(({ key }) => key).filter(Boolean), ...look };
  }

  // For a folder that is gone, or away with its drive: asks `root`, another checkout of this repository, for the commits last
  // seen in it, for its branches, and for what git's own list of worktrees says it was on since. Once `origin` shows all of
  // them they are off its list; a changed file that was never committed is only in the folder. Else kept as `missed.held` and
  // returned: what is still to be saved from here, [{ sha, branches }], a commit on no branch only where the build's own branch
  // holds none written anew from it; those are kept as `missed.older`, so that they are said. Or { why } where `root` gave no
  // answer. `missed.asked`: when it gave an answer nothing in the folder can change any more: the folder is gone, or is a worktree
  // of this repository, whose commits are all here, on a drive that is not. `missed.whole`: git's own list knows that worktree.
  seek(root, limitMs) {
    const { last, missed } = this;
    if (!missed?.gone && !missed?.away) return [];
    let found;
    try { found = this.#heldIn(root, last, this.#clock() + limitMs); } catch (error) {
      const why = error instanceof NotRead ? error.message : 'git could not read it';
      this.#memory.update(kept => (kept?.missed ? { ...kept, missed: { ...kept.missed, unasked: why } } : undefined));
      return { why };
    }
    const without = asks => asks && { ...asks, commits: 0, since: asks.files ? asks.since : null };
    this.#memory.update(kept => (kept?.missed && kept.look?.at === last?.at ? { ...kept, missed: { ...kept.missed, held: found.held, older: found.older, asked: kept.missed.gone || found.whole ? this.#nowMs : null, whole: found.whole }, ...(found.saved ? { look: { ...without(kept.look), asks: without(kept.look.asks) } } : {}) } : undefined));
    return found.held;
  }
  #heldIn(root, last, until) {
    if (!root) throw new NotRead('no checkout of this repository was named');
    const git = this.#git(root, until);
    const lines = args => git(args).split('\n').filter(Boolean);
    const { branch, base } = last?.asks ?? {};
    const listed = this.#listed(git(['worktree', 'list', '--porcelain']));
    const named = name => typeof name === 'string' && name && ![base, 'main', 'master'].includes(name);
    const names = [...new Set([branch, ...(this.#memory.read()?.branches ?? []), listed.branch])].filter(named);
    const refs = names.length ? this.#refs(git(['for-each-ref', '--format=%(refname) %(objectname)', ...names.map(name => `refs/heads/${name}`)])) : new Map();
    const own = [...new Set([...refs.values()].map(({ sha }) => sha))];
    const known = [...new Set([...(last?.last ?? []), listed.head])].filter(sha => /^(?!0+$)[0-9a-f]{40,64}$/.test(sha ?? ''));
    const tips = [...new Set([...known, ...own])];
    const unsaved = new Set(tips.length ? lines(['rev-list', '--ignore-missing', ...tips, '--not', '--remotes=origin']) : []);
    // Its own branch first; the default branch is none to save it on. A tip of its own branches needs no asking.
    const order = branches => branches.filter(named).sort((one, other) => names.includes(other) - names.includes(one));
    const held = tips.filter(sha => unsaved.has(sha)).map(sha => {
      const at = names.filter(name => refs.get(`refs/heads/${name}`)?.sha === sha);
      return { sha, branches: at.length ? at : lines(['for-each-ref', '--format=%(refname:lstrip=2)', '--contains', sha, 'refs/heads']) };
    });
    const saved = !held.length && last?.commits > 0 && known.length > 0 && lines(['rev-list', '--no-walk', '--ignore-missing', ...known]).length === known.length;
    const older = held.filter(({ branches }) => !branches.length && own.length).map(({ sha }) => this.#writtenAnew(git, sha, own)).filter(Boolean);
    return { saved, older, whole: Boolean(listed.head), held: held.filter(({ sha }) => !older.some(one => one.sha === sha)).map(({ sha, branches }) => ({ sha, branches: order(branches) })) };
  }
  // What git's own list of worktrees says of this folder, kept there after the folder is gone: { head, branch }, each undefined
  // where it says none.
  #listed(text) {
    const places = [this.#folder, placeOf(this.#memory.read()?.record)];
    const entry = text.split('\n\n').map(block => block.split('\n')).find(([first]) => first.startsWith('worktree ') && places.some(place => samePath(first.slice(9), place))) ?? [];
    const said = word => entry.find(line => line.startsWith(word))?.slice(word.length);
    return { head: said('HEAD '), branch: said('branch refs/heads/') };
  }
  // Where the branches at `own` hold a commit written anew from `sha` and from each one under it that no branch holds:
  // { sha, copy, under }, `copy` the one taken for its later form and `under` how many it stands on went the same way; else null.
  // An amend and a rebase keep the author and the author's date, and are committed later. Each such commit stands for one, and
  // none that `sha` itself is built on.
  #writtenAnew(git, sha, own) {
    const written = args => git(['rev-list', '--format=%ct %at %ae %H', ...args]).split('\n').map(line => /^(\d+) (\d+ .*) ([0-9a-f]+)$/.exec(line)).filter(Boolean)
      .map(([, at, by, id]) => ({ at: Number(at), by, id })).sort((one, other) => one.at - other.at);
    const anew = written([...own, '--not', sha]);
    const copies = new Map();
    for (const { at, by, id } of written([sha, '--not', '--branches', '--remotes=origin'])) {
      const found = anew.findIndex(copy => copy.by === by && copy.at >= at);
      if (found < 0) return null;
      copies.set(id, anew.splice(found, 1)[0].id);
    }
    return copies.has(sha) ? { sha, copy: copies.get(sha), under: copies.size - 1 } : null;
  }

  // Whether the branch this folder is on, or one of its own that it left (`branches` of the memory), or one of `folders`, where
  // that is another worktree of this repository, holds a commit made after `since` that no branch of `origin` does: true or false,
  // or why that cannot be told, as a text. A folder on no branch, or on one not known as its own with nothing new there, may have left the
  // commit where nothing here names it, and so may a call whose folder is gone, or only a shell can name.
  made({ since, folders }, limitMs) {
    try {
      const git = this.#reach(this.#clock() + limitMs);
      const own = this.#memory.read()?.branches ?? [];
      const on = branchOf(this.#folder);
      const here = worktreeRecord(this.#folder)?.at, shared = here ? path.dirname(here) : path.join(this.#folder, '.git', 'worktrees');
      const beside = folders.map(folder => worktreeRecord(checkoutOf(folder))?.at).filter(at => at && samePath(path.dirname(at), shared));
      const tips = ['HEAD', ...own.map(name => `refs/heads/${name}`), ...beside.map(at => `worktrees/${path.basename(at)}/HEAD`)];
      const newer = Number(git(['log', '-1', '--format=%ct', '--ignore-missing', ...tips, '--not', '--remotes=origin', '--'])) * 1000 > since;
      if (on === null) return 'its folder is on no branch now';
      if (!newer && folders.some(folder => SHELL_NAME.test(folder))) return 'its command names the folder of that commit by a variable';
      if (!newer && folders.some(folder => absent(folder) !== false)) return 'the folder of that commit cannot be reached now';
      return newer || own.includes(on) ? newer : own.length ? 'its folder is on another branch now' : 'which branch is its own is not known here';
    } catch (error) { return error instanceof NotRead ? error.message : 'git could not read it'; }
  }

  // The controller looked for this work and did not find it: named no more, until its folder is back or a look finds something.
  giveUp() { return this.#memory.update(kept => ({ ...kept, look: kept?.look ?? null, given_up: kept?.look?.at ?? null })); }
  // For a build closed at `closedAt`: whether it may still hold work. A memory that cannot be read says nothing, so it may. With
  // nothing known in it, it may until one answer given after the close: a look that finished, or this repository's own
  // (`missed.asked`) while nothing is in the folder. That one counts only for a build this repository knows: one a look
  // finished on, or one git's own list of worktrees names. So a build with everything on `origin` is asked about once.
  mayHold(closedAt) {
    const kept = this.#memory.read();
    if (!kept) return this.#memory.kept;
    if (kept.given_up !== undefined && kept.given_up === (kept.look?.at ?? null)) return this.filled === true;
    if (Number.isFinite(kept.look?.since) || kept.lost === true || kept.missed?.held?.length || kept.missed?.older?.length) return true;
    if (kept.missed) return !(kept.missed.asked > closedAt && (kept.look || kept.missed.whole) && (absent(this.#folder) !== false || this.filled === false));
    return !isTime(kept.look?.at) || kept.look.at <= closedAt;
  }

  // Git in this folder until then, or NotRead where the folder is gone or cannot be reached.
  #reach(until) {
    const gone = this.#gone();
    if (gone) throw new NotRead(gone);
    if (absent(this.#folder) !== false) throw new NotRead('its folder, or the drive it is on, cannot be reached now');
    return this.#git(this.#folder, until);
  }

  #read(until) {
    const git = this.#reach(until);
    const status = this.#status(git(['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all', '--no-renames', '--ignore-submodules=none']));
    const kept = this.#memory.read()?.branches;
    const followed = (Array.isArray(kept) ? kept : []).filter(name => typeof name === 'string' && name !== status.branch);
    const refs = this.#refs(git(['for-each-ref', '--format=%(refname) %(objectname) %(symref:lstrip=3)',
      ...['HEAD', 'main', 'master', ...(status.branch ? [status.branch] : [])].map(name => `refs/remotes/origin/${name}`), ...followed.map(name => `refs/heads/${name}`)]));
    const remote = name => refs.get(`refs/remotes/origin/${name}`);
    const tips = new Map(followed.filter(name => refs.has(`refs/heads/${name}`)).map(name => [name, refs.get(`refs/heads/${name}`).sha]));
    const commits = git(['rev-list', '--timestamp', '--parents', 'HEAD', ...tips.values(), '--not', '--remotes=origin']).split('\n').filter(Boolean).map(line => line.trim().split(' '))
      .map(([seconds, sha, ...parents]) => ({ at: Number(seconds) * 1000, sha, parents }));
    // Where this branch was last pushed, when what is unsaved sits on it: someone else's push that is not here is not ours.
    const tip = status.branch ? remote(status.branch)?.sha : null;
    const under = commits.length ? commits.some(({ parents }) => parents.includes(tip)) : tip === status.head;
    return { commits, files: [...this.#filesOf(status.files, until)], pushed: tip && under ? tip : null, tips,
      head: status.head, branch: status.branch, base: remote('HEAD')?.of || ['main', 'master'].find(remote) || null };
  }

  // Runs git in `folder` until then: its output, or NotRead.
  #git(folder, until) {
    return args => {
      const left = until - this.#clock();
      const late = () => new NotRead('this computer ran out of time for it');
      if (left <= 0) throw late();
      // The checkout's own settings start no program here, and git's index lock is left to the builder. So nothing is lost by
      // ending a git that ran out of time the hard way: one that ignored a plain stop would hold this hook past its limit.
      const { status, stdout } = this.#runGit(['-C', folder, '--no-optional-locks', '-c', 'core.fsmonitor=false', ...args], { timeout: Math.ceil(left), killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024 });
      if (status !== 0) throw this.#clock() >= until ? late() : new NotRead('git could not read it');
      return stdout.toString('utf8');
    };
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

  // Each file with when it last changed (`at`: the later of its two times, since a copied or unpacked file keeps its old
  // one) and a `key` that stays while it is unchanged. A deleted file has no time; the first look's stands for it. A folder
  // (a submodule) does not show what changed in it, and there may be no time left to ask: neither has a key.
  *#filesOf(files, until) {
    for (const file of files) {
      if (this.#clock() >= until) { yield { at: null, key: null }; continue; }
      const stat = fs.lstatSync(path.join(this.#folder, file), { throwIfNoEntry: false });
      const at = stat ? Math.round(Math.max(stat.mtimeMs, stat.ctimeMs)) : null;
      yield { at, key: stat?.isDirectory() ? null : crypto.createHash('sha256').update(`${file}\0${at}\0${stat?.size}`).digest('hex').slice(0, 16) };
    }
  }
}

// The step that saves `found`: words, then the one line to run.
function saveStep({ commits, files, branch, base, away }, folder, deps) {
  const at = folder.replace(/\\/g, '/');
  const plain = PLAIN_REF.test(branch || '');
  if (!branch || branch === base || (!base && ['main', 'master'].includes(branch))) {
    return `${away ? 'The commits are' : 'This folder is'} on ${branch ? `\`${branch}\`, the default branch` : 'no branch'}: put the work on this build's own branch first (\`git switch -c <branch>${away ? ` ${branch}` : ''}\`), commit it, and end your turn or go on; the line to save it comes then. With a rebase open, finish or abort that first. Never push the default branch.`;
  }
  const skip = 'With an open pull request, end the last commit\'s message with `[skip ci]`, so the save starts no test run; the next ordinary commit runs them all';
  const there = `${commits === 1 ? 'The commit is' : 'The commits are'} ${away ? `on ${plain ? `\`${branch}\`` : 'another branch'}, which this folder is not on now: finish or abort an open rebase, or switch back to it (a branch that is no work of this build can be deleted)` : 'there already'}`;
  const commit = files ? `Commit what belongs to this build. For a file that does not, delete it, undo its change or add its path to the file \`git rev-parse --git-path info/exclude\` names, which has git ignore it; one left as it is counts as unsaved, and is asked about at a turn end only once while it stays unchanged. ${skip}.` : `${there}. ${skip} (\`git commit --amend\` before the push).`;
  if (!plain || !PLAIN_REF.test(base || '') || !PLAIN_FOLDER.test(at)) {
    return `${commit} Then run the personal-data check on that branch's own new commits, naming the branch and not \`HEAD\`, and push the same branch by its name only once it found nothing.`;
  }
  const guard = require('./toolkit-user-state.cjs').managedToolkitFile(GUARD, { userHome: deps.home }).replace(/\\/g, '/');
  return `${commit} Then run this one line, which pushes only when the personal-data check finds nothing (in a shell without \`&&\`, run its second half only after the first passed):\n`
    + `node ${quotedPath(guard)} range refs/heads/${branch} --not refs/remotes/origin/${base} --repo ${quotedPath(at)} && git -C ${quotedPath(at)} push origin ${branch}\n`
    + 'If the check finds something, correct the local commit first: once pushed, it cannot be taken back. A save is no hand-over; ready is still said by your return. Only what `origin` holds counts as saved.';
}

// The step that saves what UnsavedWork.seek found in this repository, or '' for nothing.
function heldStep(held) {
  if (!held?.length) return '';
  const branches = [...new Set(held.flatMap(({ branches: names }) => names.slice(0, 1)))];
  const loose = held.filter(({ branches: names }) => !names.length).map(({ sha }) => sha.slice(0, 12));
  return [branches.length ? `its work is still in this repository on branch ${branches.join(', ')}: run the personal-data check on it and push it` : '',
    loose.length ? `commit ${loose.join(', ')} is still in this repository on no branch of its own: put it on one (\`git branch <name> ${loose[0]}\`), run the personal-data check on it and push it` : ''].filter(Boolean).join('; ');
}

// What UnsavedWork.seek let go as written anew, each with the commit taken for its later form, or '' for nothing.
function olderText(older) {
  return (older ?? []).map(({ sha, copy, under }) => {
    const [one, other] = [sha, copy].map(id => id.slice(0, 12));
    return `commit ${one}${under ? ` (and ${under} under it)` : ''} is here on no branch and is taken for the older form of ${other} on the build's branch: compare them (\`git diff ${one} ${other}\`), and where something is missing put it on a branch (\`git branch <name> ${one}\`)`;
  }).join('; ');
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
    if (!memory.update((kept, lost) => (recent(kept) ? undefined : { ...kept, ...(lost ? { lost } : {}), read_at: this.#nowMs }), CLAIM_WAIT_MS)) return null;
    if (!checkpoint().githubGovernanceOn(folder, this.#deps)) return null;
    const found = this.#look(folder, memory);
    const kept = memory.read();
    // A look that failed changes nothing about work an earlier one found; without any it waits for the next window.
    const asks = found.read ? found.asks : kept?.look?.asks;
    if (!asks || asks.since === null || this.#nowMs - asks.since < TELL_AFTER_MS) return null;
    if (isTime(kept?.told_at) && kept.told_at <= this.#nowMs && this.#nowMs - kept.told_at < TELL_AGAIN_MS) return null;
    const unread = found.read ? '' : `That is from the last look, ${ageText(this.#nowMs - kept.look.at)} ago; the folder could not be read since ${stamp(kept.missed?.since ?? this.#nowMs)} (${found.why}). If you saved it since, go on. `;
    return this.#say(asks, folder, `${unread}Save it at the end of the step you are on.`, () => memory.update(now => ({ ...now, told_at: this.#nowMs })));
  }

  // At turn end: { text, told } to ask for the save before the chat rests, or null. The turn end after a stop always passes.
  turnEnd() {
    const folder = this.#afterStop ? null : this.#folder;
    if (!folder || !checkpoint().githubGovernanceOn(folder, this.#deps)) return null;
    const memory = memoryOf(this.#hash, this.#deps);
    // This look counts for the calls after it too.
    memory.update((kept, lost) => ({ ...kept, ...(lost ? { lost } : {}), read_at: this.#nowMs }), CLAIM_WAIT_MS);
    const { read, asks, keys } = this.#look(folder, memory);
    if (!read || asks.since === null || this.#nowMs - asks.since < REST_AFTER_MS) return null;
    // What is still there unchanged at the next turn end was left on purpose.
    return this.#say(asks, folder, 'Save it before this chat rests, then end your turn with the same closing message, its return block included. Asked once per turn.',
      () => memory.update(kept => ({ ...kept, told_at: this.#nowMs, rest_seen: null, left: keys.slice(0, LEFT_MAX) })));
  }

  #say(asks, folder, when, told) {
    return { text: `Toolkit: ${amount(asks)} of this build ${asks.commits + asks.files === 1 ? 'is' : 'are'} only on this computer, the oldest for about ${ageText(this.#nowMs - asks.since)}. ${when}\n${saveStep(asks, folder, this.#deps)}`, told };
  }
}

function workIn(folder, memory, deps) {
  return new UnsavedWork({ folder, memory, runGit: deps.runGit || require('./toolkit-governance-binding.cjs').defaultRunGit, clock: deps.runningClock || (() => performance.now()), nowMs: deps.nowMs ?? Date.now() });
}

// Whether the build of the chat with the session ids `ids` made a commit (`kept` of whereStands) that is only on this computer, or
// why that cannot be told (UnsavedWork.made).
function madeSince(ids, kept, limitMs, deps) {
  for (const hash of ids.map(id => checkpoint().sessionHash(id))) {
    const folder = checkpoint().readLocalBinding(hash, deps)?.repo_root;
    if (folder) return workIn(folder, memoryOf(hash, deps), deps).made(kept, limitMs);
  }
  return 'its folder is not known here';
}

// Whether a record is a build's: by its binding's role, else by the first gate its id names (`g0-...`, `g2d-...` and
// `1265-g2-pr1480` are other gates, `g1-1808-g2-lows` is a build). One that names none counts.
const isBuild = (assignment, role) => (role ? role === 'G1' : ['1', undefined].includes(/(?:^|-)g([012])d?(?=-|$)/i.exec(assignment)?.[1]));

class UnsavedBuilds {
  #builds;
  #pass;
  #deps;
  #nowMs;
  #root;
  // `root`: a checkout of the repository here, asked about a build whose folder is gone. `records`: this computer's gate session records (readGateSessions); `working`: the sessions the programme says are at
  // work and when it said so ({ sessions, at }), or null where it does not say; `elsewhere(host)`: whether a host keeps its
  // chats off this computer. A second chat on one assignment has a folder of its own, so each binding is a build here.
  constructor({ repository, root = null, records, working, elsewhere, deps }) {
    this.#deps = deps;
    this.#root = root;
    this.#nowMs = deps.nowMs ?? Date.now();
    this.#pass = memoryOf(`builds-${checkpoint().sessionHash(repository.toLowerCase())}`, deps);
    const bindings = checkpoint().localBindings(deps).filter(binding => String(binding.repository).toLowerCase() === repository.toLowerCase());
    const boundTo = ({ issue, assignment }) => bindings.filter(binding => binding.repo_root && binding.issue === issue && binding.assignment === assignment);
    // A chat that went on under a newer build is bound to that one.
    const goneOn = record => records.some(other => other !== record && !other.closed && isBuild(other.assignment) && other.sessions.at(-1) === record.sessions.at(-1) && Date.parse(other.at) > Date.parse(record.at));
    // A closed build stays only with work the last finished look found unsaved, or where that is not known.
    const mayHold = ({ repo_root: folder, session_hash: hash }, at) => workIn(folder, memoryOf(hash, deps), deps).mayHold(at);
    // A record goes 30 days after its close, and with it the word that there was a build: the chat's own binding still says so.
    const forgotten = bindings.filter(({ issue, assignment, role }) => isBuild(assignment, role) && !records.some(record => record.issue === issue && record.assignment === assignment))
      .filter(({ issue, assignment }, at, all) => all.findIndex(one => one.issue === issue && one.assignment === assignment) === at)
      .map(({ issue, assignment, session_hash: hash, bound_at: at }) => ({ issue, assignment, host: null, sessions: [hash], closed: true, forgotten: true, at }));
    this.#builds = [...records, ...forgotten].filter(record => record.sessions.length).flatMap(record => {
      const { issue, assignment, host, sessions, closed } = record;
      const at = Date.parse(record.at);
      const found = boundTo(record).filter(binding => !closed || mayHold(binding, record.forgotten ? 0 : at));
      const build = { name: `${assignment} on #${issue}`, assignment, key: `${issue}:${assignment}`, at, closed,
        // Over by the programme's own word, said after this build was handed out.
        over: working !== null && Date.parse(working.at) >= at && !working.sessions.some(session => sessions.includes(session)) };
      if (!found.length) return !closed && isBuild(assignment) && !goneOn(record) && !elsewhere(host) ? [{ ...build, work: null }] : [];
      return found.filter(({ role }) => isBuild(assignment, role)).map(({ repo_root: folder, session_hash: hash }) => {
        const work = workIn(folder, memoryOf(hash, deps), deps);
        return { ...build, work, ...(found.length > 1 || closed ? { name: `${build.name} (${record.forgotten ? 'no record of it is kept any more; ' : closed ? 'its record is closed; ' : ''}folder ${path.basename(work.folder)})` } : {}), ...(found.length > 1 ? { key: `${build.key}:${hash}` } : {}) };
      });
    });
  }

  // Every build here with its branch and whether its work is on `origin`, for the controller's notes: [{ text, safe }].
  each(timeLeft) {
    const withWork = this.#builds.filter(build => build.work);
    if (withWork.length) this.#lookAt(withWork, timeLeft);
    return this.#builds.filter(({ closed, work, at }) => !closed || work.mayHold(at)).map(({ name, work }) => {
      const [last, missed] = work ? [work.last, work.missed] : [null, null];
      const step = work && [work.step, work.letGo].filter(Boolean).join('; ');
      const failed = missed ? `not read since ${stamp([missed.since, missed.at].find(isTime))}: ${missed.why}${step && `, but ${step}`}` : work ? '' : 'not read: its chat has no folder on record on this computer';
      const found = last && `${last.asks?.branch ? `branch ${last.asks.branch}` : 'on no branch'}, ${last.since === null ? 'all of it on GitHub' : `${amount(last)} only on this computer`} (read ${ageText(this.#nowMs - last.at)} ago)`;
      return { text: `${name}: ${[found, failed].filter(Boolean).join('; ') || 'not read yet'}`, safe: Boolean(last) && last.since === null && !missed };
    });
  }

  // { items: [{ key, text, closed }], unread: [{ key, text }] }. The folders are read when a read is due and `timeLeft()` allows it;
  // between reads, what the last look found stands, the builder's own looks included.
  list(timeLeft) {
    const withWork = this.#builds.filter(build => build.work);
    if (withWork.length && this.#due(timeLeft)) this.#lookAt(withWork, timeLeft);
    const items = [];
    const unread = [];
    for (const { name, assignment, key, work, over, at, closed } of this.#builds) {
      const [last, missed] = work ? [work.last, work.missed] : [null, null];
      const step = work && [work.step, work.letGo].filter(Boolean).join('; ');
      const lost = missed?.gone ? work.filled === false : missed?.away;
      const end = closed && lost && !work.step ? `. Where ${missed.away ? 'that drive or link is gone for good' : step ? 'nothing is missing' : 'it cannot be found'}, \`${require('./toolkit-user-state.cjs').scriptCommand('toolkit-owed-check-hook.cjs', `gone ${assignment}${missed.away ? ` ${DRIVE_LOST}` : ''}`, { userHome: this.#deps.home })}\` takes it off this list` : '';
      const since = missed && stamp([missed.since, missed.at].find(isTime));
      if (last && last.since !== null && this.#nowMs - last.since >= LIST_AFTER_MS) {
        const failed = !missed ? '' : missed.gone ? `; since ${since} ${missed.why}${step ? `, but ${step}${work.step && '; this ends once `origin` shows it here'}` : `, so this may be lost${last.commits ? `: look for ${last.last?.length ? `commit ${last.last.map(sha => sha.slice(0, 7)).join(', ')}` : 'its commits'}${last.asks?.branch ? ` or branch ${last.asks.branch}` : ''} in the repository's other folders and push it; this ends once \`git fetch origin\` shows it here` : ''}${missed.unasked ? `; this repository was not read for it just now: ${missed.unasked}` : ''}`}${last.files ? `; the changed files ${work.filled === false ? 'went with the folder' : 'may still be in the folder: take out what belongs to the build'}` : ''}` : `; could not be read since ${since}: ${missed.why}${step && `, but ${step}`}`;
        items.push({ key, closed, text: `${name}: ${amount(last)} only on this computer, the oldest for about ${ageText(this.#nowMs - last.since)} (read ${ageText(this.#nowMs - last.at)} ago${failed}${end})` });
        continue;
      }
      // A closed one goes by UnsavedWork.mayHold alone. One that is over leaves nothing to ask about where its last look
      // finished, where it has no folder on record, or where its folder was cleaned up with nothing known in it, its memory whole
      // and this repository asked.
      const asked = missed?.asked || (missed?.gone && !this.#root);
      if (closed ? !work.mayHold(at) : over && !step && (!work || (missed ? asked && !work.lost && last?.since == null : last))) continue;
      // A builder binds in its first minutes, and nothing of a younger one can be over the limit. A look as old as the limit
      // says nothing any more: turn ends with no time left take none.
      const stale = this.#nowMs - (last ? last.at : at) >= LIST_AFTER_MS;
      if (closed && last && !step && !stale) continue;
      const why = missed ? missed.why : !stale ? null : work ? 'no turn end had the time' : 'its chat has no folder on record on this computer';
      if (why) unread.push({ key, text: `${name}: whether its work is on GitHub was not read (${why}${missed && step ? `, but ${step}` : ''}${missed?.unasked && this.#root ? `; this repository was not read for it just now: ${missed.unasked}` : ''})${missed ? ` since ${since}` : ''}${last ? `; last read ${ageText(this.#nowMs - last.at)} ago` : ''}${end}` });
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

  // The folder not tried for the longest first (UnsavedWork.before), all within one limit: by its last finished look, folders git is always too
  // slow for would come first each time and take it all. Returns what this repository still holds of each (UnsavedWork.seek).
  #lookAt(builds, timeLeft) {
    const held = new Map();
    const clock = this.#deps.runningClock || (() => performance.now());
    const until = clock() + Math.min(PASS_MS, timeLeft());
    for (const [at, { work }] of [...builds].sort((one, other) => one.work.before(other.work)).entries()) {
      const left = until - clock();
      if (left > 0) work.look(Math.min(LOOK_MS, left), { left: at > 0 }); else work.miss('this computer ran out of time for it');
      held.set(work, work.seek(this.#root, Math.min(LOOK_MS, until - clock())));
    }
    return held;
  }

  // `gone <assignment>`: ends a closed build by the controller's own word, only where a look just now says its folder is gone and
  // this repository holds none of its commits: whatever could not be read may still be saved. The words to print, or throws why
  // nothing ended. Of several folders, the ones that are gone end. `driveLost` is the controller's word that a drive or link
  // that is not there now never comes back; where it does, the build is named again.
  gone(assignment, { driveLost = false } = {}) {
    const stop = why => { throw new Error(`Nothing ended: ${why}.`); };
    const named = this.#builds.filter(build => build.assignment === assignment && build.work);
    if (!named.length) stop(`no build ${assignment} with work only on this computer is on this list`);
    if (named.some(build => !build.closed)) stop(`the record of ${assignment} is open, so its chat can still save the work; close the record first where that chat is gone`);
    const held = this.#lookAt(named, () => PASS_MS);
    const kept = named.map(({ name, work, at }) => ({ name, work, why: this.#savable(work, held.get(work), driveLost, at) }));
    const ended = kept.filter(({ why }) => !why);
    const left = kept.filter(({ why }) => why).map(({ name, why }) => `${name}: ${why}`).join('; ');
    if (!ended.length) stop(left);
    if (!ended.every(({ work }) => work.giveUp())) stop('this computer\'s Toolkit state folder could not be written');
    return `Named no more: ${ended.map(({ name, work: { last, letGo } }) => `${name}, ${last ? `${amount(last) || 'nothing'} not on GitHub${last.asks?.branch ? `, branch ${last.asks.branch}` : ''}` : 'what it held is not known'}${letGo && `; ${letGo}`}`).join('; ')}.${left ? ` Still named: ${left}.` : ''}`;
  }
  // Why the work of a build just looked at can still be saved, or null where it is gone. `held` is what UnsavedWork.seek gave.
  #savable(work, held, driveLost, closedAt) {
    const { last, missed } = work;
    const away = missed?.away && driveLost;
    if (last && last.since === null && !work.mayHold(closedAt)) return 'its work was found on GitHub, so it leaves the list by itself';
    if (!missed) return 'its folder is there and can be read: save its work from it, or clear what does not belong to it';
    if (missed.away && !driveLost) return `${missed.why}, so its work may still be there: run this again once it is back, or with ${DRIVE_LOST} where that drive or link is gone for good`;
    if (!missed.gone && !away) return `its folder could not be read just now (${missed.why}), so its work may still be there: run this again later, and where it stays so, repair the folder or take the work out of it`;
    if (!away && work.filled !== false) return `${missed.why}, but files may still be in it: take out what belongs to the build and leave the folder empty`;
    if (!Array.isArray(held)) return `this repository was not read for its commits (${held.why}): run this again`;
    return heldStep(held) || null;
  }
}

module.exports = Object.freeze({ DRIVE_LOST, LIST_AFTER_MS, SaveReminder, UnsavedBuilds, UnsavedWork, madeSince, memoryOf });
