'use strict';

// Takes away a Git worktree, and never work that exists nowhere else. Where it cannot tell, the folder stays and it says
// why. Git's own `worktree remove` is not enough: it takes ignored files, and it does not see a repository made in a
// folder Git tracks, an edit whose size and times look unchanged, a commit somebody made there and went back from, or a
// ref only that folder has.
//
// held()    why its Git record may name work that nothing else names, or null
// look()    why its files may hold work, or null; it keeps what it found
// remove()  takes away exactly what look() found, one by one, and stops at the first thing that came or changed since
//
// A caller asks for all three, in an order it likes, then has Git drop the record with `git worktree remove`. It also
// checks where the folder's own commit is. `git(args, env)` starts Git in the folder, in plain English
// (toolkit-git-words.cjs), with `env` beside its environment, and answers { ok, stdout, said }.

const nodeFs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { samePath } = require('./toolkit-canonical-path.cjs');
const { FOLDER, folderContents, removeHeld, TIMEOUT_MS } = require('./toolkit-held-remove.cjs');

// How a checkout's state is read. Flags and -c beat any config, so a setting that hides untracked
// files, skips submodules or serves a cached answer cannot make unsaved work look clean.
const STATUS = Object.freeze(['-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', 'status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none']);

// The reasons a caller may word its own way.
const WORDS = Object.freeze({
  changed: 'it has uncommitted changes or untracked files',
  ignored: 'it holds ignored files, which removal would delete',
  unlisted: 'it holds a file or a repository that Git does not list',
  unchecked: 'it has files Git was told not to check (assume-unchanged or skip-worktree), so an edit could be hidden',
  unsaved: 'is not on any branch, tag or remote',
});
const CHANGED = 'something changed in it while it was being removed';
// In a worktree's own Git folder: what an unfinished step leaves (a rebase can hold unsaved edits there) or a
// submodule's repository, and the files that name one commit.
const UNFINISHED = Object.freeze(['rebase-merge', 'rebase-apply', 'sequencer', 'modules', 'BISECT_START', 'MERGE_HEAD', 'MERGE_AUTOSTASH', 'CHERRY_PICK_HEAD', 'REVERT_HEAD']);
const COMMIT_FILES = Object.freeze(['ORIG_HEAD', 'REBASE_HEAD']);

const lines = text => text.split(/\r?\n/).filter(Boolean);

// The folder stays, for the reason in the message.
class WorktreeKept extends Error {}
const keep = (reason) => { throw new WorktreeKept(reason); };
// Whatever goes wrong in a look, nobody can tell what is there: that keeps the folder too.
const reasonOf = (check) => { try { check(); return null; } catch (error) { return error instanceof WorktreeKept ? error.message : `its state could not be read (${error.message})`; } };

class WorktreeRemoval {
  #tree; #tie; #git; #saved; #unchecked; #words; #fs; #heldWaitMs; #at = null; #there = null;

  // `saved()` names, for `git rev-list`, the commits that stay without this folder; `unchecked` matches the lines of
  // `git ls-files -v` that keep it.
  constructor(tree, { git, saved, unchecked = /^[a-zS] /, words = {}, fs = nodeFs, heldWaitMs = TIMEOUT_MS }) {
    this.#tree = tree; this.#tie = path.join(tree, '.git'); this.#git = git; this.#saved = saved;
    this.#unchecked = unchecked; this.#words = { ...WORDS, ...words }; this.#fs = fs; this.#heldWaitMs = heldWaitMs;
  }

  held() { return reasonOf(() => this.#checkRecord()); }
  look() { return reasonOf(() => this.#checkFiles()); }

  refuseLocked() {
    const lock = path.join(this.#record(), 'locked');
    if (this.#fs.lstatSync(lock, { throwIfNoEntry: false })) keep(['it is a locked working tree', this.#fs.readFileSync(lock, 'utf8').trim()].filter(Boolean).join(', lock reason: '));
  }

  #ask(args, { env, what = 'its state' } = {}) {
    const answer = this.#git(args, env);
    if (!answer.ok) keep(`${what} could not be read${answer.said ? ` (${answer.said})` : ''}`);
    return answer.stdout;
  }

  // The folder in which Git keeps this worktree's record, only when that record is of this very folder.
  #record() {
    if (this.#at) return this.#at;
    const at = this.#ask(['rev-parse', '--absolute-git-dir']).trim();
    let of;
    try { of = path.resolve(at, this.#fs.readFileSync(path.join(at, 'gitdir'), 'utf8').trim()); } catch { of = null; }
    if (!of || !samePath(path.dirname(of), this.#tree)) keep('Git\'s record of it is of another folder');
    this.#at = at;
    return at;
  }

  // Each commit the folder was on, or its Git record names, must stay without it. So its record of moves must be there.
  #checkRecord() {
    const what = 'which commits it was on';
    const at = this.#record();
    const names = this.#fs.readdirSync(at);
    const unfinished = names.find(name => UNFINISHED.includes(name));
    if (unfinished) keep(`a step of Git is not finished in it, or a repository of its own is kept with it (${unfinished})`);
    const [ref] = lines(this.#ask(['for-each-ref', '--format=%(refname)', 'refs/worktree', 'refs/bisect', 'refs/rewritten']));
    if (ref) keep(`only this folder has the ref ${ref}`);
    // Without a record of the folder's own moves git answers with those of its branch. Git also drops old moves from the
    // record; the first one left still names where the folder was before it.
    let before = '';
    try { [before] = this.#fs.readFileSync(path.join(at, 'logs', 'HEAD'), 'utf8').split(' ', 1); } catch { /* said below */ }
    if (!before) keep(`${what} could not be read`);
    const been = lines(this.#ask(['rev-list', '--walk-reflogs', 'HEAD'], { what }));
    if (!/^0+$/.test(before)) been.push(before);
    been.push(...COMMIT_FILES.filter(name => names.includes(name)).map(name => this.#ask(['rev-parse', '--verify', '--quiet', `${name}^{commit}`], { what }).trim()));
    const saved = new Set(lines(this.#ask(['rev-list', ...this.#saved()], { what })));
    const unsaved = been.find(commit => !saved.has(commit));
    if (unsaved) keep(`commit ${unsaved.slice(0, 7)}, which it was on, ${this.#words.unsaved}`);
  }

  // With the time of the last change of any kind, which nobody can put back as they can the time of the last edit.
  #contents(at = this.#tree) { return folderContents(at, { fs: this.#fs, mark: stat => `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}` }); }

  // The files are compared with their commit through a new list of files, in which Git remembers no size or time and was
  // told to skip nothing, so it reads each one. What was only added to the folder's own list is asked for beside it.
  #checkFiles() {
    this.refuseLocked();
    const there = this.#contents();
    if (!there) keep('a part of it could not be read');
    const staged = this.#ask(['diff-index', '--cached', '--name-only', 'HEAD', '--']);
    const listed = this.#ask(['ls-files', '-v', '-z']).split('\0').filter(Boolean);
    const scratch = nodeFs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-worktree-look-'));
    let found;
    try {
      const env = { GIT_INDEX_FILE: path.join(scratch, 'index') };
      this.#ask(['-c', 'core.sparseCheckout=false', 'read-tree', 'HEAD'], { env });
      found = this.#ask([...STATUS, '-z', '--no-renames', '--ignored'], { env }).split('\0').filter(Boolean);
    } finally { removeHeld(scratch); }
    const unchecked = new Set(listed.filter(entry => this.#unchecked.test(entry)).map(entry => entry.slice(2)));
    if (staged || found.some(entry => !entry.startsWith('!! ') && !unchecked.has(entry.slice(3)))) keep(this.#words.changed);
    if (found.some(entry => entry.startsWith('!! '))) keep(this.#words.ignored);
    if (unchecked.size) keep(this.#words.unchecked);
    const known = new Set([this.#tie, ...listed.map(entry => path.join(this.#tree, entry.slice(2)))]);
    if ([...there].some(([at, mark]) => mark !== FOLDER && !known.has(at))) keep(this.#words.unlisted);
    this.#there = there;
  }

  #removeOne(at) {
    const mark = this.#there.get(at);
    const same = mark === FOLDER
      ? () => { if (this.#fs.readdirSync(at).some(name => !this.#there.has(path.join(at, name)))) keep(CHANGED); }
      : () => { if (this.#contents(at)?.get(at) !== mark) keep(CHANGED); };
    same();
    // A folder goes only empty, never with what is in it.
    const fs = mark === FOLDER ? { rmSync: folder => this.#fs.rmdirSync(folder) } : this.#fs;
    removeHeld(at, { fs, recursive: false, what: mark === FOLDER ? 'the folder' : 'the file', timeoutMs: this.#heldWaitMs, beforeRetry: same });
  }

  // Nothing goes when a second look differs or the folder's record names new work. The file that ties the worktree to its
  // repository goes last, after one more check, so what stays is still a worktree.
  remove() {
    const there = this.#there;
    if (!there) throw new Error('look() found nothing to remove yet');
    const check = () => { this.refuseLocked(); this.#checkRecord(); };
    const now = this.#contents();
    if (now?.size !== there.size || [...now].some(([at, mark]) => there.get(at) !== mark)) keep(CHANGED);
    check();
    for (const at of [...there.keys()].reverse()) if (at !== this.#tree && at !== this.#tie) this.#removeOne(at);
    check();
    if (this.#fs.readdirSync(this.#tree).length > 1) keep(CHANGED);
    this.#removeOne(this.#tie);
    this.#removeOne(this.#tree);
  }
}

module.exports = Object.freeze({ STATUS, WorktreeKept, WorktreeRemoval });
