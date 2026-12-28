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
// checks where the folder's own commit is (`commit`, once look() ran). `git(cwd, args, env)` starts Git in `cwd`, in
// plain English (toolkit-git-words.cjs), with `env` beside its environment, and answers { ok, stdout, said }.
//
// A removal can stop at any point: a program holds a file, or the clean-up is killed. So before the first file goes it
// notes, in the worktree's Git record, the commit and each file in the order it takes them. The files go in that order
// only, so the ones a stopped removal took are the first of the list and no others. A later look takes just those as
// gone; a file that is missing in any other way is somebody's change. The pointer file is first renamed in its folder, which
// happens in one step, so a kill leaves either the pointer file or that sign that a removal took it. Then the note says so:
// a folder that is missing without that was moved or taken by somebody, and so was one whose record Git changed later. Two removals of one folder can be at work at once.
// One that finds another note than its look read stops before it writes. The record goes last of all, so begunIn() finds
// each removal that did not end, also when the folder itself is gone by then.

const nodeFs = require('node:fs');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { samePath } = require('./toolkit-canonical-path.cjs');
const { FOLDER, HELD_CODES, folderContents, removeHeld, TIMEOUT_MS } = require('./toolkit-held-remove.cjs');

// How a checkout's state is read. Flags and -c beat any config, so a setting that hides untracked
// files, skips submodules or serves a cached answer cannot make unsaved work look clean.
const STATUS = Object.freeze(['-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', 'status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none']);

// The reasons a caller may word its own way.
const WORDS = Object.freeze({
  changed: 'it has uncommitted changes or untracked files',
  ignored: 'it holds ignored files, which removal would delete',
  unlisted: 'it holds a file or a repository that Git does not list',
  unchecked: 'it has files Git was told not to check (assume-unchanged or skip-worktree), so an edit could be hidden',
  unsaved: (id, kind) => `is not on any branch, tag or remote; to keep it, name it with git ${kind} <name> ${id}, and run the clean-up again`,
});
const CHANGED = 'something changed in it while it was being removed';
// In a worktree's own Git folder: what an unfinished step leaves (a rebase can hold unsaved edits there, a merge of notes
// a note, and a patch edited by hand is in a file of its own) or a submodule's repository.
const UNFINISHED = Object.freeze(['rebase-merge', 'rebase-apply', 'sequencer', 'modules', 'BISECT_START', 'MERGE_HEAD', 'MERGE_AUTOSTASH', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'NOTES_MERGE_PARTIAL', 'NOTES_MERGE_REF', 'ADD_EDIT.patch', 'addp-hunk-edit.diff']);
// Git leaves this one empty once a merge of notes is done.
const NOTES = 'NOTES_MERGE_WORKTREE';
// A move in a record of moves: from one commit to another. And a line of a file that is a ref, or the list of what was
// fetched there: a name, and in that list where it came from.
const MOVE = /^([0-9a-f]{40,64}) ([0-9a-f]{40,64}) /;
const NAME = /^([0-9a-f]{40,64})(?:\t|$)/;
// The first move comes from nowhere.
const NOTHING = /^0+$/;
// Names in one question to Git, so the command stays shorter than Windows allows.
const NAMES_AT_ONCE = 400;
// The note of a removal, in the worktree's Git folder: a line { commit, files }, then a line each time a removal went on
// ({ pointer: true, read: how many lines it had read }, or {} when the pointer file was gone), once it took that file
// ({ pointer: false }) and when it stopped ({ gone }: how many of the files were gone by then). Each names its `run`. A line
// that a kill cut short is no line. `beside`: when the first line was written anew, another run may still have been at work.
const NOTE = 'toolkit-removal';
// In the worktree: its pointer file, once a removal took it.
const TAKEN = '.git-toolkit-removal';

// Puts back each file that is missing, and leaves every other one as it is.
const PUT_BACK = 'to end it, run git checkout-index --all --quiet --index in it, which puts back what is missing and leaves every edit, and then the clean-up again';
const TIE = 'git worktree repair, run in the main folder of its repository, ties it to Git again';
const MOVED = 'if it was moved, git worktree repair <its new folder> ties it to Git again';

const lines = text => text.split(/\r?\n/).filter(Boolean);

// The folder stays, for the reason in the message.
class WorktreeKept extends Error {}
const keep = (reason) => { throw new WorktreeKept(reason); };
// Whatever goes wrong in a look, nobody can tell what is there: that keeps the folder too.
const reasonOf = (check) => { try { check(); return null; } catch (error) { return error instanceof WorktreeKept ? error.message : `its state could not be read (${error.message})`; } };

// The folder a worktree's Git record is of, or null.
function treeOf(at, fs) {
  try { return path.dirname(path.resolve(at, fs.readFileSync(path.join(at, 'gitdir'), 'utf8').trim())); } catch { return null; }
}

// The text of a record's note: null when there is none, empty when it cannot be read.
function noteText(at, fs) {
  try { return fs.readFileSync(path.join(at, NOTE), 'utf8'); } catch (error) { return error.code === 'ENOENT' ? null : ''; }
}

// `open`: a run that did not say it stopped was killed, or is still at work. Then, or when another run wrote in between,
// nobody can tell from its count how many files are `gone`: each run counts only what it saw itself. `ended`: the pointer
// file went, and no run that had read so found one there again.
function noteIn(text) {
  const said = lines(text || '').flatMap((line) => { try { return [Object(JSON.parse(line))]; } catch { return []; } });
  if (!Array.isArray(said[0]?.files)) return null;
  const [before, last] = [said.at(-2), said.at(-1)];
  const stopped = new Set(said.filter(line => 'gone' in line).map(line => line.run));
  const open = Boolean(said[0].beside) || said.some(line => !stopped.has(line.run));
  const ended = said.some((line, index) => line.pointer === false && said.slice(index + 1).every(({ pointer, read }) => pointer !== true || read <= index));
  return { ...said[0], open, ended, read: said.length, gone: !open && before?.run === last.run ? last.gone : undefined };
}

// Git's records of the worktrees of the repository with this common Git folder: [{ at, tree }].
function recordsIn(common, { fs = nodeFs } = {}) {
  const all = path.join(common, 'worktrees');
  let names;
  try { names = fs.readdirSync(all); } catch { return []; }
  return names.map(name => path.join(all, name)).map(at => ({ at, tree: treeOf(at, fs) })).filter(({ tree }) => tree);
}

// The removals among them that began and did not end: [{ at, tree, commit }].
function begunIn(common, { fs = nodeFs } = {}) {
  return recordsIn(common, { fs }).flatMap((record) => { const note = noteIn(noteText(record.at, fs)); return note ? [{ ...record, commit: note.commit }] : []; });
}

class WorktreeRemoval {
  #tree; #tie; #taken; #git; #saved; #unchecked; #words; #fs; #heldWaitMs; #at; #lost; #left = null; #there = null; #commit = null; #note = null; #text = null; #run = randomUUID();

  // `saved()` names, for `git rev-list`, the commits that stay without this folder; `unchecked` matches the lines of
  // `git ls-files -v` that keep it. `at` is its record, from begunIn() or recordsIn(), for one whose folder may be gone.
  constructor(tree, { git, saved, at = null, unchecked = /^[a-zS] /, words = {}, fs = nodeFs, heldWaitMs = TIMEOUT_MS }) {
    this.#tree = tree; this.#tie = path.join(tree, '.git'); this.#taken = path.join(tree, TAKEN); this.#git = git; this.#saved = saved;
    this.#unchecked = unchecked; this.#words = { ...WORDS, ...words }; this.#fs = fs; this.#heldWaitMs = heldWaitMs;
    // Without its pointer file Git does not know the folder any more, so the record itself is asked.
    this.#lost = Boolean(at) && !fs.lstatSync(this.#tie, { throwIfNoEntry: false });
    this.#at = this.#lost ? at : null;
  }

  get commit() { return this.#commit; }

  held() { return reasonOf(() => this.#checkRecord()); }
  look() {
    return reasonOf(() => {
      this.#text = noteText(this.#record(), this.#fs);
      if (this.#lost) this.#checkRest(); else this.#checkFiles();
    });
  }

  refuseLocked() {
    const lock = path.join(this.#record(), 'locked');
    if (this.#fs.lstatSync(lock, { throwIfNoEntry: false })) keep(`${['it is a locked working tree', this.#fs.readFileSync(lock, 'utf8').trim()].filter(Boolean).join(', lock reason: ')}; git worktree unlock takes the lock off`);
  }

  #ask(args, { env, what = 'its state' } = {}) {
    const answer = this.#lost ? this.#git(this.#at, args, { ...env, GIT_DIR: this.#at }) : this.#git(this.#tree, args, env);
    if (!answer.ok) keep(`${what} could not be read${answer.said ? ` (${answer.said})` : ''}`);
    return answer.stdout;
  }

  // The folder in which Git keeps this worktree's record, only when that record is of this very folder.
  #record() {
    if (this.#at) return this.#at;
    const at = this.#ask(['rev-parse', '--absolute-git-dir']).trim();
    if (!samePath(treeOf(at, this.#fs), this.#tree)) keep('Git\'s record of it is of another folder');
    this.#at = at;
    return at;
  }

  // Everything that the folder's own Git record names: both sides of each move in its records of moves, and each file
  // that holds names and nothing else, such as ORIG_HEAD, FETCH_HEAD or a name somebody gave. Git cuts old moves from
  // anywhere in such a record, so a commit may be left on one side of one line only. Git empties the record of a folder
  // that nobody used for some weeks, and lets go of what it named: an empty one names nothing. Without the record of the
  // folder's own moves, or with a damaged one, nobody can tell.
  #names(at, what) {
    const read = file => this.#fs.readFileSync(file, 'utf8');
    const own = path.join(at, 'logs', 'HEAD');
    const records = [...(folderContents(path.dirname(own), { fs: this.#fs }) || [])].filter(([, mark]) => mark !== FOLDER).map(([file]) => file);
    if (!records.includes(own)) keep(`${what} could not be read (its record of moves is missing)`);
    const moves = records.map(read).filter(Boolean).flatMap(text => (text.trim() ? lines(text) : [text])).map(line => MOVE.exec(line) || keep(`${what} could not be read (its record of moves is damaged)`));
    const refs = this.#fs.readdirSync(at).map(name => path.join(at, name)).filter(file => this.#fs.lstatSync(file).isFile()).map(file => lines(read(file)).map(line => NAME.exec(line))).filter(names => !names.includes(null)).flat();
    return new Set([...moves, ...refs].flatMap(([, ...names]) => names));
  }

  // Each thing the record names must stay without it. One that Git does not have any more is lost already.
  #checkRecord() {
    const what = 'which commits it was on';
    const at = this.#record();
    const names = this.#fs.readdirSync(at);
    const unfinished = names.find(name => UNFINISHED.includes(name)) || (names.includes(NOTES) && this.#fs.readdirSync(path.join(at, NOTES)).length && NOTES);
    if (unfinished) keep(`a step of Git is not finished in it, or a repository of its own is kept with it (${unfinished})`);
    const [ref] = lines(this.#ask(['for-each-ref', '--format=%(refname)', 'refs/worktree', 'refs/bisect', 'refs/rewritten']));
    if (ref) keep(`only this folder has the ref ${ref}`);
    if (this.#lost && this.#ask(['diff-index', '--cached', '--name-only', 'HEAD', '--'])) keep(`only its Git record has changes that were added for the next commit; ${MOVED}`);
    const named = this.#names(at, what);
    const saved = new Set(lines(this.#ask(['rev-list', ...this.#saved()], { what })));
    const others = [...named].filter(name => !saved.has(name) && !NOTHING.test(name));
    const things = [];
    while (others.length) {
      const some = others.splice(0, NAMES_AT_ONCE);
      const there = lines(this.#ask(['rev-list', '--no-walk', '--ignore-missing', ...some], { what }));
      const unsaved = there.find(commit => !saved.has(commit));
      if (unsaved) keep(`commit ${unsaved.slice(0, 7)}, which its Git record names, ${this.#words.unsaved(unsaved.slice(0, 7), 'branch')}`);
      const rest = some.filter(name => !there.includes(name));
      const found = rest.length ? this.#objects(['--no-walk', '--ignore-missing', ...rest], what) : null;
      things.push(...rest.filter(name => found.has(name)));
    }
    // What is left is no commit: a file, a list of files or the text of a tag. All that is saved is read only for these.
    const kept = things.length ? this.#objects(this.#saved(), what) : null;
    const only = things.find(name => !kept.has(name));
    if (only) keep(`${only.slice(0, 7)}, a file, a list of files or a tag text that its Git record names, ${this.#words.unsaved(only.slice(0, 7), 'tag')}`);
  }

  // Every commit, file, list of files and tag text that `git rev-list` reaches so.
  #objects(args, what) { return new Set(lines(this.#ask(['rev-list', '--objects', ...args], { what })).map(line => line.split(' ')[0])); }

  // With the time of the last change of any kind, which nobody can put back as they can the time of the last edit.
  #contents(at = this.#tree) { return folderContents(at, { fs: this.#fs, mark: stat => `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}` }); }

  // Whether a removal took the pointer file of this very worktree and got no further. Any other file of that name is a file
  // like all others.
  #took() {
    try { return this.#fs.lstatSync(this.#taken).isFile() && samePath(path.resolve(this.#tree, /^gitdir: (.+?)\r?\n?$/.exec(this.#fs.readFileSync(this.#taken, 'utf8'))[1]), this.#at); } catch { return false; }
  }

  // Reads the note of an earlier removal: whether that removal took a part of the folder, and which files it took. None are
  // its own when others are missing than the first of its list, or, where it could still count them, another number.
  #earlier(there) {
    const note = noteIn(this.#text);
    const missing = note?.commit === this.#commit ? note.files.filter(name => !there.has(path.join(this.#tree, name))) : [];
    const own = missing.every((name, index) => name === note.files[index]) && [undefined, missing.length].includes(note?.gone);
    this.#note = missing.length && own ? note : null;
    // Once every file went, so did folders: the empty one of a submodule that nobody filled is on Git's list as well.
    return { half: missing.length > 0, taken: new Set(this.#note ? missing : []), all: Boolean(this.#note) && missing.length === this.#note.files.length };
  }

  // What a removal leaves when only its last steps are open: the record, and the empty folder, maybe with the pointer file it
  // took, or no folder.
  #checkRest() {
    this.refuseLocked();
    const there = this.#fs.lstatSync(this.#tree, { throwIfNoEntry: false }) ? this.#contents() : new Map();
    this.#left = this.#took() ? this.#taken : null;
    if (!there || [...there.keys()].some(at => at !== this.#tree && at !== this.#left)) keep(`its Git pointer file is missing, so what is in it cannot be compared with its commit; ${TIE}`);
    this.#commit = this.#ask(['rev-parse', 'HEAD^{commit}']).trim();
    this.#note = noteIn(this.#text);
    if (this.#note?.commit !== this.#commit || !(this.#note.ended || this.#left)) keep(`its files are not there, and no clean-up took them all; ${MOVED}`);
    // Git writes its list of files anew when somebody puts them back. Where it refused one of them it does not, but its lock
    // was in the record's folder, whose time that changes. Notes and reads of a clean-up do not.
    const written = name => this.#fs.statSync(path.join(this.#at, name)).mtimeMs;
    if (['index', '.'].some(name => written(name) > written(NOTE))) {
      this.#checkRecord(); // What only the record has says more.
      keep(`its files are not there, and Git changed its record after a clean-up took them, so somebody may have put them back; ${MOVED}`);
    }
    this.#there = there;
  }

  // The files are compared with their commit through a new list of files, in which Git remembers no size or time and was
  // told to skip nothing, so it reads each one. The folder's own list is asked beside it, for what was only added there and
  // for an edit that a filter of Git's takes out of what it compares.
  #checkFiles() {
    this.refuseLocked();
    // The folder's own Git settings can make Git compare the files of another one.
    if (!samePath(path.resolve(this.#ask(['rev-parse', '--show-toplevel']).replace(/\r?\n$/, '')), this.#tree)) keep('its Git settings make Git look at another folder');
    const there = this.#contents();
    if (!there) keep('a part of it could not be read');
    this.#commit = this.#ask(['rev-parse', 'HEAD^{commit}']).trim();
    const { half, taken, all } = this.#earlier(there);
    // Somebody tied the folder to Git again after a removal took its pointer file.
    this.#left = this.#took() ? this.#taken : null;
    const staged = this.#ask(['diff-index', '--cached', '--name-only', 'HEAD', '--']);
    const listed = this.#ask(['ls-files', '-v', '-z']).split('\0').filter(Boolean);
    const scratch = nodeFs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-worktree-look-'));
    let found;
    try {
      const env = { GIT_INDEX_FILE: path.join(scratch, 'index') };
      this.#ask(['-c', 'core.sparseCheckout=false', 'read-tree', 'HEAD'], { env });
      found = this.#ask([...STATUS, '-z', '--no-renames', '--ignored'], { env }).split('\0').filter(Boolean);
    } finally { removeHeld(scratch); }
    found.push(...this.#ask(['--no-optional-locks', ...STATUS, '-z', '--no-renames']).split('\0').filter(Boolean));
    const unchecked = new Set(listed.filter(entry => this.#unchecked.test(entry)).map(entry => entry.slice(2)));
    if (this.#left) found = found.filter(entry => !['?? ', '!! '].some(mark => entry === `${mark}${TAKEN}`));
    const known = entry => entry.startsWith('!! ') || unchecked.has(entry.slice(3)) || (entry.startsWith(' D ') && (all || taken.has(entry.slice(3))));
    if (staged || !found.every(known)) keep(`${this.#words.changed}${half ? `; an earlier clean-up stopped half way in it, and what that took is in commit ${this.#commit.slice(0, 7)}; ${PUT_BACK}` : ''}`);
    if (found.some(entry => entry.startsWith('!! '))) keep(this.#words.ignored);
    if (unchecked.size) keep(this.#words.unchecked);
    const own = new Set([this.#tie, this.#left, ...listed.map(entry => path.join(this.#tree, entry.slice(2)))]);
    if ([...there].some(([at, mark]) => mark !== FOLDER && !own.has(at))) keep(this.#words.unlisted);
    this.#there = there;
  }

  #removeOne(at) {
    const mark = this.#there.get(at);
    const same = mark === FOLDER
      ? () => { if (this.#fs.readdirSync(at).some(name => !this.#there.has(path.join(at, name)))) keep(CHANGED); }
      : () => { if (this.#contents(at)?.get(at) !== mark) keep(CHANGED); };
    same();
    // A folder goes only empty, never with what is in it. The pointer file gets its other name.
    let fs = this.#fs;
    if (mark === FOLDER) fs = { rmSync: folder => this.#fs.rmdirSync(folder) };
    else if (at === this.#tie) fs = { rmSync: file => this.#fs.renameSync(file, this.#taken) };
    removeHeld(at, { fs, recursive: false, what: mark === FOLDER ? 'the folder' : 'the file', timeoutMs: this.#heldWaitMs, beforeRetry: same });
  }

  // On the disk before the next file goes, so that it is there whatever stops the removal.
  #write(said, flag = 'a') {
    this.#fs.writeFileSync(path.join(this.#at, NOTE), `${flag === 'a' ? '\n' : ''}${JSON.stringify({ ...said, run: this.#run })}\n`, { flag, flush: true });
  }

  // Another removal may have begun since the look: what it wrote stays, or the next look takes the files it took for lost.
  #begin(files) {
    if (noteText(this.#at, this.#fs) !== this.#text) keep(CHANGED);
    if (this.#note) { this.#write(this.#lost ? {} : { pointer: true, read: this.#note.read }); return; }
    const beside = this.#text !== null && (noteIn(this.#text)?.open ?? true);
    try { this.#write({ commit: this.#commit, files, beside }, this.#text === null ? 'wx' : 'w'); } catch (error) {
      if (error.code === 'EEXIST') keep(CHANGED);
      throw error;
    }
  }

  // Nothing goes when a second look differs or the folder's record names new work. The files go first, in the order of the
  // note, then the folders, and after one more check the file that ties the worktree to its repository, in two steps, and the
  // folder.
  remove() {
    const there = this.#there;
    if (!there) throw new Error('look() found nothing to remove yet');
    const check = () => { this.refuseLocked(); this.#checkRecord(); };
    const now = there.size ? this.#contents() : there;
    if (now?.size !== there.size || [...now].some(([at, mark]) => there.get(at) !== mark)) keep(CHANGED);
    check();
    const inside = [...there].reverse().filter(([at]) => ![this.#tree, this.#tie, this.#left].includes(at));
    const files = this.#note?.files || inside.filter(([, mark]) => mark !== FOLDER).map(([at]) => path.relative(this.#tree, at).replaceAll(path.sep, '/'));
    this.#begin(files);
    let gone = 0;
    let next = this.#tree;
    const take = (at) => { next = at; if (there.has(at)) this.#removeOne(at); };
    try {
      for (const name of files) { take(path.join(this.#tree, name)); gone += 1; }
      for (const [at, mark] of inside) if (mark === FOLDER) take(at);
      check();
      if (there.has(this.#tie)) {
        if (this.#fs.readdirSync(this.#tree).some(name => ![this.#tie, this.#left].includes(path.join(this.#tree, name)))) keep(CHANGED);
        take(this.#tie);
        if (!this.#took()) keep(CHANGED);
        there.set(this.#taken, this.#contents(this.#taken)?.get(this.#taken));
      }
      this.#write({ pointer: false });
      take(this.#taken);
      take(this.#tree);
    } catch (error) {
      // Without this line the next look still knows the files by their order.
      try { this.#write({ gone }); } catch { /* the reason below is the one to tell */ }
      if (error instanceof WorktreeKept) throw error;
      const why = HELD_CODES.has(error.code) ? `a program still uses ${next}` : `${next} could not be removed`;
      throw Object.assign(new Error(`${why} (${error.code || error.message}), so the clean-up stopped ${gone ? 'half way' : 'before any file was gone'}. Nothing is lost: each file is in commit ${this.#commit.slice(0, 7)}. Close that program and run this again; it takes the rest`, { cause: error }), { code: error.code });
    }
  }
}

module.exports = Object.freeze({ STATUS, WorktreeKept, WorktreeRemoval, begunIn, recordsIn });
