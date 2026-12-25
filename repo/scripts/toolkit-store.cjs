#!/usr/bin/env node
'use strict';

// `toolkit store`: every evidence store step in one command that checks itself, so one permission
// line per host can let it run without asking.
//
//   node repo/scripts/toolkit-store.cjs status               --store <folder> [--repo-root <checkout>] [--json]
//   node repo/scripts/toolkit-store.cjs sync                 --store <folder> [--repo-root <checkout>] [--json]
//   node repo/scripts/toolkit-store.cjs save                 --store <folder> --path <store path>... --message <text> [--repo-root <checkout>] [--json]
//   node repo/scripts/toolkit-store.cjs move                 --store <folder> --from <store path> --to <store path> --message <text> [--repo-root <checkout>] [--json]
//   node repo/scripts/toolkit-store.cjs merge-branch         --store <folder> --branch <name> --message <text> [--repo-root <checkout>] [--json]
//   node repo/scripts/toolkit-store.cjs delete-merged-branch --store <folder> --branch <name> [--repo-root <checkout>] [--json]
//
// Every subcommand first runs the same pre-flight and writes nothing when any part fails:
//   - the governed repository (--repo-root, default the current folder) has a fresh, enabled merged
//     binding on this computer that names a GitHub evidence store and its branch;
//   - --store is the top of a Git checkout whose origin fetch and push addresses are all that store;
//   - the checkout's own config (local and worktree) holds only plain keys from a short list, so no
//     push rule, mirror, URL rewrite, proxy, credential helper, filter or program setting of its own
//     can change what a step does, and the user's global or system config holds no setting that
//     widens a push (remote.origin.* beyond its URLs, push.followTags and the like);
//   - Git is found by its full path on PATH (never inside the store) and runs with no GIT_*
//     environment variable except the ssh ones, with hooks pointed at an empty folder this run owns,
//     pathspec magic off, and no grafts, replace refs or commit-graph file, so every ancestry answer
//     comes from real commits;
//   - the checkout is a full (not shallow) clone on the bound branch;
//   - GitHub says the store is private, writable, and its default branch is the bound branch.
//
// status   read-only: the checks above, clean or not, ahead or behind the last fetch.
// sync     fetches the bound branch and fast-forwards only.
// save     stages only the named paths (adds and changes, never deletions) inside the binding's store
//          path, archives/ or evidence/, secret-scans exactly the staged content and the message,
//          commits, pushes the bound branch with a plain push and reads it back with one fetch. A
//          file the text scan cannot read (over 5 MB, binary, not UTF-8) is refused. Before each push
//          the tip GitHub served at that try's read must be in the pushed commit, and after it GitHub
//          must show that old tip inside the new one. Run again with nothing new, it pushes the
//          commits an earlier run kept, or says the files are already stored. A file under a named path
//          that Git would leave out (an ignored one) stops the save, which names it.
// move     reorganises with `git mv` only, so content is kept; the target is inside the same folders.
//          Run again, it finishes and pushes the move an earlier run began, or says already_moved.
// merge-branch          merges a store branch into the bound branch with a merge commit, refusing a
//                       merge that deletes or changes away any file or writes outside the same
//                       folders, and scanning every blob in every commit it brings in. Run again, it
//                       pushes the merge an earlier run kept; nothing_to_merge is said only when the
//                       store itself holds the branch.
// delete-merged-branch  deletes a remote store branch only when GitHub shows its tip already in the
//                       bound branch, never the bound branch (in any letter case); the delete holds
//                       only while the tip is unchanged, and GitHub is asked again afterwards.
//
// Commits the remote lacks (kept by a failed push, made by hand, or a merge of the remote) are checked
// again right before every push: every blob and every message scanned (once per run for the same
// content), and each change only adds, changes or renames plain files inside the same folders. The
// push names the exact commit that was checked.
//
// Other writers move the store every few seconds, so a push often loses the race. Each try reads the
// store, merges what moved with a merge commit made beside the checkout (merging in the checkout reads
// every file and loses the next race too), checks it and pushes. A lost race or a dropped network is
// tried again after a random wait until BUDGET_MS, counted from the command's start, has passed; a
// refusal trying again cannot fix stops at once with its own reason (toolkit-store-push.cjs). The
// store is read before every try, so a push that landed is never sent again. When a merge conflicts,
// the store's copy stays in place and ours is kept under evidence/store-conflicts/. No step merges in the
// checkout, so none leaves a half-done merge or has one to undo; sync cancels one somebody left there.
//
// One store command at a time works in a checkout: sync, save, move and merge-branch take a lock in
// its Git folder and wait for it inside the same budget. The lock of a command that was stopped is
// taken over at once, and a save or move stopped before its commit goes on when it is run again.
//
// It never force-pushes, mirrors, rebases or resets anything on the remote, never pushes a branch but
// the bound one (except the checked branch delete), never touches another repository and never runs a
// program the caller names. It never deletes a file: a deletion by any subcommand, or in any commit
// checked before a push, is refused. A secret finding names file, line and rule only, never the text.
//
// Exit codes: 0 done, 1 stopped (nothing pushed unless the line says so), 2 usage.

const nodeFs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { githubSlug } = require('./toolkit-permissions.cjs');
const governanceState = require('./toolkit-governance-state.cjs');
const bindingCache = require('./toolkit-governance-binding.cjs');
const { remoteGroupRefusal } = require('./toolkit-push-destinations.cjs');
const { scanText } = require('../../skills/secure-ci-cd/scripts/secret-patterns.cjs');
const { resolveGit } = require('../../skills/secure-ci-cd/scripts/local-security-scan.cjs');
const { takeLock, lockState } = require('../../skills/github-program-reconciler/scripts/programme-lock.cjs');
const { StoreBudget, gitSaid, readFailure } = require('./toolkit-store-push.cjs');

class StoreError extends Error {
  constructor(stopped, next, exitCode = 1) { super(`Stopped: ${stopped} Next: ${next}`); this.exitCode = exitCode; this.stopped = stopped; this.next = next; }
}

const COMMANDS = Object.freeze(['status', 'sync', 'save', 'move', 'merge-branch', 'delete-merged-branch']);
// Every flag each subcommand takes. A test pins this table, so a new flag fails until someone
// decides whether the store permission line may still cover it.
const VALUE_FLAGS = Object.freeze({
  status: ['--store', '--repo-root'],
  sync: ['--store', '--repo-root'],
  save: ['--store', '--repo-root', '--path', '--message'],
  move: ['--store', '--repo-root', '--from', '--to', '--message'],
  'merge-branch': ['--store', '--repo-root', '--branch', '--message'],
  'delete-merged-branch': ['--store', '--repo-root', '--branch'],
});

const BRANCH = /^(?![-/.])[A-Za-z0-9._/-]{1,200}(?<![/.])$/;
const MAX_BLOB_BYTES = 5 * 1024 * 1024;
const MESSAGE = /^[^\0-\x1f\x7f]{1,200}$/;
// The only keys the store checkout's own config may hold (git lowercases section and key names).
const PLAIN_CONFIG = /^(?:core\.(?:repositoryformatversion|filemode|bare|logallrefupdates|symlinks|ignorecase|precomposeunicode|autocrlf|safecrlf|eol|longpaths|checkstat|trustctime)|extensions\.(?:objectformat|worktreeconfig)|remote\.origin\.(?:url|pushurl|fetch)|branch\..+\.(?:remote|merge)|user\.(?:name|email)|gc\.auto)$/;
// The GIT_* variables kept from the caller's environment: the user's own ssh setup. Every other one
// (GIT_DIR, GIT_CONFIG_*, GIT_EXEC_PATH and the rest) could point Git at other data or programs.
const KEPT_GIT_ENVIRONMENT = new Set(['GIT_SSH', 'GIT_SSH_COMMAND', 'GIT_SSH_VARIANT']);
// Keys in the user's global or system config that would widen what a push sends or where. The rest
// of the user's own config (credential helper, ssh command, signing) is the user's and is trusted.
const WIDENING_CONFIG = /^(?:remote\.origin\.(?!(?:url|pushurl|fetch)$)[^.]+|remote\.pushdefault|push\.(?:followtags|recursesubmodules|pushoption))$/;
// Pinned on every call: the commit-graph file is ignored (grafts are pinned by environment and
// replace refs by GIT_NO_REPLACE_OBJECTS), so ancestry and the fast-forward test read real commits.
const PINNED_CONFIG = Object.freeze(['core.fsmonitor=false', 'core.commitGraph=false', 'push.followTags=false', 'push.recurseSubmodules=no', 'fetch.recurseSubmodules=false', 'gc.auto=0', 'maintenance.auto=false']);
// Another branch is fetched into this private namespace, never beside the bound branch's tracking
// ref, so a name that differs only by case cannot land on it on a case-insensitive disk.
const OTHER_REFS = 'refs/toolkit-store';
// How long one command starts new tries, from its start. Under the 10 minutes a coding app lets one
// command run, with room for the last try and the read-back.
const BUDGET_MS = 5 * 60 * 1000;
// Tries in a row that may fail for a reason Toolkit does not know, so a refusal it cannot read is not
// tried for minutes.
const UNSURE_TRIES = 4;
// The commands that change the checkout, one at a time.
const LOCKED = new Set(['sync', 'save', 'move', 'merge-branch']);
// Git steps that write the checkout or its index. Windows ends a timed-out Git with its index lock left
// behind, and a merge that takes 6 seconds on a quiet computer takes a minute on a full one.
const CHECKOUT_WRITES = new Set(['add', 'checkout', 'commit', 'merge', 'mv', 'reset']);
// Where a conflicting race merge keeps our version, beside the store's.
const CONFLICTS = 'evidence/store-conflicts';
// Git before 2.38 cannot merge beside the checkout, and answers with how to use the older form.
const OLD_GIT = /^usage: git merge-tree/m;
const NEWER_GIT = 'install Git 2.38 or newer';
// The step that loses nothing when a half-done merge holds other work too.
const OWN_CANCEL = 'copy the files you still need out of the store checkout, cancel the merge there with git merge --abort, then run sync again.';
// The Next line for a kept commit the same command sends when it is run again.
const KEPT_AGAIN = 'run the same store command again; it checks the kept commit again and carries on.';
// The Next line for a step that Git refused in its own words.
const FIX_NAMED = 'fix what Git names, then run the same store command again.';
const BEHIND = why => `the store checkout could not fast-forward to the remote: ${why}.`;
const CLEAR_WAY = 'move any local files that Git says are in the way aside, or fix what else it names, then run the same store command again.';
// What `git mv` says of a file or folder that Git does not track.
const NOT_TRACKED = /^fatal: (?:not under version control|source directory is empty), source=/m;
// The one Next line for a kept commit the checks refuse: no store step will ever push it.
const KEPT_REFUSED = 'the store command never pushes that commit; copy your new files out of the store checkout, then save them from a fresh clone of the store.';
const RAW_DIFF = ['--raw', '-z', '--no-abbrev', '-M100%'];
const waitSync = ms => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
const UTF8 = new TextDecoder('utf-8', { fatal: true });

// A store path as typed: relative, forward slashes, plain characters, no `.` or `..` part, no `.git`
// part in any spelling. Null when refused.
function storePath(text) {
  if (typeof text !== 'string' || !text || text.length > 300) return null;
  const clean = text.replace(/\\/g, '/').replace(/\/+$/, '');
  if (!/^[A-Za-z0-9 _.\-/]+$/.test(clean) || clean.startsWith('/') || clean.startsWith('-') || /\/\//.test(clean)) return null;
  if (clean.split('/').some(part => part === '' || part === '.' || part === '..' || part.toLowerCase() === '.git' || /^\s|\s$/.test(part))) return null;
  return clean;
}

// The binding the merged default branch holds for the repository at `repoRoot`, from this
// computer's cache; never the working tree, which any agent can edit.
function mergedStoreBinding(repoRoot, { stateOptions = {}, now = new Date() } = {}) {
  let identity;
  try { identity = governanceState.readIdentity(repoRoot); } catch { identity = null; }
  if (!identity || !identity.valid) return { ok: false, reason: 'that folder is not a GitHub repository checkout with one origin' };
  let judged;
  try { judged = governanceState.judgeMerged(bindingCache.readBindingCache(identity, governanceState.userStateDirectory(stateOptions)), identity, now); } catch { judged = { status: 'unknown' }; }
  if (judged.status !== 'enabled') return { ok: false, reason: 'this computer has no enabled merged Toolkit binding for that repository' };
  if (!judged.fresh) return { ok: false, reason: 'the merged binding was not read in the last day' };
  return { ok: true, store: judged.binding.store };
}

function defaultReadGitHub(apiPath, { environment = process.env, cwd = process.cwd() } = {}) {
  const { GitHubTransport } = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
  const { resolveExecutable } = require('../../skills/github-program-reconciler/scripts/resolve-executable.cjs');
  const response = new GitHubTransport({ ghPath: resolveExecutable('gh', { environment, cwd }), timeoutMs: 30000 }).request('GET', apiPath);
  if (response?.status !== 200 || !response.json) throw new Error('unreadable');
  return response.json;
}

class EvidenceStore {
  #fs; #run; #environment; #cwd; #readBinding; #readGitHub; #tmpdir; #platform; #findGit; #budget; #say; #sleep;
  #dir = null; #hooks = null; #gitPath = null; #repository = null; #store = null; #branch = null; #allowed = [];
  #resumed = 0; #kept = []; #lock = null; #sign = null;
  // Commits and blobs this run has checked and found clean. A name is the hash of its content.
  #clean = new Set();

  constructor({ fs = nodeFs, run = spawnSync, environment = process.env, cwd = process.cwd(), readBinding = mergedStoreBinding, readGitHub = defaultReadGitHub, tmpdir = os.tmpdir(), platform = process.platform, findGit = resolveGit, sleep = waitSync, clock = () => performance.now(), random = Math.random, say = () => {} } = {}) {
    this.#fs = fs; this.#run = run; this.#environment = environment; this.#cwd = cwd;
    this.#readBinding = readBinding; this.#readGitHub = readGitHub; this.#tmpdir = tmpdir; this.#platform = platform; this.#findGit = findGit; this.#say = say; this.#sleep = sleep;
    this.#budget = new StoreBudget({ limitMs: BUDGET_MS, clock, sleep, random });
  }

  #gitEnvironment() {
    const kept = {};
    for (const [key, value] of Object.entries(this.#environment)) if (!/^GIT_/i.test(key) || KEPT_GIT_ENVIRONMENT.has(key.toUpperCase())) kept[key] = value;
    // A graft file that never exists: `.git/info/grafts` could otherwise make unrelated commits look related.
    // Git's words are read to tell a lost race from a refusal, so they are always the English ones.
    return { ...kept, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GIT_NO_REPLACE_OBJECTS: '1', GIT_GRAFT_FILE: path.join(this.#hooks, '..', `${path.basename(this.#hooks)}-no-grafts`) };
  }

  // Every Git call: git by its full path, pathspec magic off, hooks pointed at this run's empty
  // folder, the settings in PINNED_CONFIG. `buffer` returns the raw bytes; `input` is written to stdin.
  // `index` names a file to use as Git's index in place of the checkout's own.
  #git(args, { timeout = CHECKOUT_WRITES.has(args[0]) ? 300000 : 60000, buffer = false, input, index } = {}) {
    if (this.#lock && (CHECKOUT_WRITES.has(args[0]) || args[0] === 'push')) this.#stillOurs();
    const pinned = ['--literal-pathspecs', '-c', `core.hooksPath=${this.#hooks}`, ...PINNED_CONFIG.flatMap(setting => ['-c', setting]), '-C', this.#dir];
    const result = this.#run(this.#gitPath, [...pinned, ...args], { encoding: buffer ? 'buffer' : 'utf8', input, env: { ...this.#gitEnvironment(), ...(index ? { GIT_INDEX_FILE: index } : {}) }, timeout, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    const ok = Boolean(result) && !result.error && result.status === 0;
    return { ok, status: result?.status ?? null, timedOut: result?.error?.code === 'ETIMEDOUT', out: buffer ? result?.stdout || Buffer.alloc(0) : String(result?.stdout || ''), err: String(result?.stderr || '') || (result?.error ? `error: Git could not be run (${result.error.code || 'no code'})` : '') };
  }

  // GitHub's own answer to "how does `to` relate to `from`": identical, ahead, behind or diverged.
  // The checkout's commit graph never decides whether a branch is merged or a push keeps history.
  #compare(from, to) {
    let answer;
    try { answer = this.#readGitHub(`repos/${this.#repository}/compare/${from}...${to}`); } catch { answer = null; }
    if (!answer || !['identical', 'ahead', 'behind', 'diverged'].includes(answer.status)) throw new StoreError('GitHub could not compare the store commits, so nothing was changed on trust.', 'check gh auth status and the network, then retry.');
    return answer.status;
  }

  // The tip GitHub serves for a store branch, or null when the branch does not exist.
  #remoteTip(branch) {
    const listed = this.#must(['ls-remote', '--heads', 'origin', `refs/heads/${branch}`], 'the store branches could not be listed.', 'check the network, then retry.', { timeout: 120000 }).trim();
    const line = listed.split(/\r?\n/).map(entry => entry.split('\t')).find(([sha, ref]) => ref === `refs/heads/${branch}` && /^[0-9a-f]{40,64}$/.test(sha));
    return line ? line[0] : null;
  }

  // One Git step that has to work. `stopped` and `next` are the words for when it does not, or make them from
  // why it failed (#why) and Git's own error text.
  #must(args, stopped, next, options) {
    const result = this.#git(args, options);
    if (/index\.lock/.test(result.err) && !result.ok) throw new StoreError('another Git program is working in the store checkout, or one was stopped and left its index.lock file there.', 'wait until no Git program runs in the store checkout, then run the same store command again; if it still stops here, remove .git/index.lock there first.');
    if (result.timedOut) throw new StoreError(`git ${args[0]} ran out of time (${['fetch', 'ls-remote', 'push'].includes(args[0]) ? 'a slow network or a busy computer' : 'a busy computer'}), so this step was not finished.`, 'run the same store command again.');
    if (!result.ok) throw new StoreError(...[stopped, next].map(words => (typeof words === 'function' ? words(this.#why(result, 3), result.err) : words)));
    return result.out;
  }

  // Why a Git step failed, in Git's own words or the clock's, never a guess.
  #why(result, most = 1) {
    if (result.timedOut) return 'Git ran out of time on this computer';
    const said = gitSaid(result.err, this.#dir, most);
    return said ? `Git said: ${said}` : 'Git gave no reason';
  }

  #same(a, b) { return this.#platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b; }

  // ---- pre-flight -----------------------------------------------------------------------------

  open({ store, repoRoot = null }) {
    const bound = this.#readBinding(path.resolve(this.#cwd, repoRoot || '.'));
    if (!bound.ok) throw new StoreError(`no bound evidence store: ${bound.reason}.`, 'run toolkit governance status in the governed repository, or name it with --repo-root.');
    const wanted = bound.store?.kind === 'github' && typeof bound.store.repository === 'string' ? bound.store.repository.toLowerCase() : '';
    if (!wanted) throw new StoreError('the merged binding names no GitHub evidence store.', 'bind a store in the programme file first.');
    if (typeof bound.store.branch !== 'string' || !BRANCH.test(bound.store.branch) || bound.store.branch.includes('..')) throw new StoreError('the bound store branch is not a plain branch name.', 'fix the store branch in the programme file.');
    this.#store = wanted;
    this.#branch = bound.store.branch;
    const bindingPath = typeof bound.store.path === 'string' ? storePath(bound.store.path) : null;
    this.#allowed = [...new Set([...(bindingPath ? [`${bindingPath}/`] : []), 'archives/', 'evidence/'])];

    if (!store) throw new StoreError('no evidence store folder was named.', 'add --store <the store checkout folder>.', 2);
    let dir;
    try { dir = this.#fs.realpathSync.native(path.resolve(this.#cwd, store)); } catch { throw new StoreError('the --store folder does not exist.', 'clone the evidence store and name that folder.'); }
    this.#dir = dir;
    this.#hooks = this.#fs.mkdtempSync(path.join(this.#tmpdir, 'ai-agent-toolkit-store-hooks-'));
    this.#repository = bound.store.repository;
    try { this.#gitPath = this.#findGit({ env: this.#environment, platform: this.#platform, exclude: dir }); } catch { this.#gitPath = null; }
    if (!this.#gitPath) throw new StoreError('git was not found in an absolute PATH folder outside the store.', 'install Git, then retry.');

    const top = this.#git(['rev-parse', '--show-toplevel']);
    let real = '';
    try { real = top.ok ? this.#fs.realpathSync.native(top.out.trim()) : ''; } catch { real = ''; }
    if (!real || !this.#same(real, dir)) throw new StoreError('the --store folder is not the top of a Git checkout.', 'name the store checkout\'s top folder.');
    if (githubSlug(this.#git(['remote', 'get-url', 'origin']).out) !== wanted) throw new StoreError('that folder is not a checkout of the bound evidence store (its origin differs).', `name a checkout of ${bound.store.repository}.`);
    const pushTo = this.#git(['remote', 'get-url', '--push', '--all', 'origin']).out.split(/\r?\n/).filter(Boolean);
    if (!pushTo.length || pushTo.some(url => githubSlug(url) !== wanted)) throw new StoreError('that folder pushes somewhere other than the evidence store (its push address differs).', 'remove the extra push address from the store checkout.');
    const config = this.#git(['config', '--list', '--show-scope', '--includes']);
    if (!config.ok) throw new StoreError('the store checkout\'s config could not be read.', 'check the store checkout with git status.');
    const entries = config.out.split(/\r?\n/).map(line => line.split('\t')).filter(([, setting]) => setting).map(([scope, setting]) => [scope, setting.split('=')[0].toLowerCase()]);
    const odd = entries.filter(([scope, key]) => ['local', 'worktree'].includes(scope) && !PLAIN_CONFIG.test(key)).map(([, key]) => key);
    if (odd.length) throw new StoreError(`the store checkout has its own config that could change a step (${[...new Set(odd)].slice(0, 5).join(', ')}).`, 'remove those settings from the store checkout, or use a fresh clone.');
    const group = remoteGroupRefusal(entries.map(([, key]) => key));
    if (group) throw new StoreError(group.stopped, group.next);
    const widening = entries.filter(([scope, key]) => ['global', 'system'].includes(scope) && WIDENING_CONFIG.test(key)).map(([, key]) => key);
    if (widening.length) throw new StoreError(`this computer's Git config has a setting that could widen a store push (${[...new Set(widening)].slice(0, 5).join(', ')}).`, 'remove it from your global Git config, then retry.');
    if (this.#git(['rev-parse', '--is-shallow-repository']).out.trim() !== 'false') throw new StoreError('the store checkout is shallow (or its history could not be read), so its history cannot be checked.', 'use a full clone of the store.');
    const head = this.#git(['symbolic-ref', '-q', 'HEAD']).out.trim();
    if (head !== `refs/heads/${this.#branch}`) throw new StoreError(`the store checkout is not on the bound branch ${this.#branch}.`, `switch the store checkout to ${this.#branch}.`);

    let repo;
    try { repo = this.#readGitHub(`repos/${bound.store.repository}`); } catch { repo = null; }
    if (!repo) throw new StoreError('GitHub could not be read, so the store was not checked as private and writable.', 'check gh auth status and the network, then retry.');
    if (typeof repo.full_name !== 'string' || repo.full_name.toLowerCase() !== wanted) throw new StoreError('GitHub names a different repository for the store.', 'check the store binding.');
    if (repo.private !== true) throw new StoreError('the evidence store is not private.', 'make the store private before any upload.');
    if (repo.permissions?.push !== true) throw new StoreError('this account cannot write to the evidence store.', 'sign gh in with an account that can write to it.');
    if (repo.default_branch !== this.#branch) throw new StoreError('the bound store branch is not the store\'s default branch.', 'fix the store branch in the programme file.');
    return this;
  }

  // One store command at a time in this checkout: two at once would commit each other's files, or
  // cancel each other's merge. Only a command that has ended loses its lock. A file's age proves nothing
  // about one on another computer that shares the folder, since either clock can be wrong or can jump:
  // that lock is never taken over (staleMs), and the message says what to remove when it was left behind.
  hold() {
    const file = path.join(this.#must(['rev-parse', '--absolute-git-dir'], 'the store checkout could not be read.', 'check the store checkout with git status.').trim(), 'toolkit-store.lock');
    for (let tries = 1; ; tries += 1) {
      let refused = null;
      // Windows refuses the file for a moment while another command removes it.
      try { this.#lock = takeLock(file, { staleMs: Infinity }); } catch (error) { refused = error?.code || 'unknown'; }
      if (this.#lock) return;
      if (tries === 1) this.#say('Toolkit store: another store command is working in this checkout; waiting for it.\n');
      if (this.#budget.wait(tries, 1000)) continue;
      if (refused) throw new StoreError(`the store checkout's lock could not be taken (${refused}); nothing was changed.`, 'check that this account can write in the store checkout, then run the same store command again.');
      const host = lockState(file, Date.now()).seen?.lock?.host;
      const elsewhere = typeof host === 'string' && host !== os.hostname();
      throw new StoreError(`ran out of time waiting for another store command in this checkout${elsewhere ? ', started on another computer' : ''}; nothing was changed.`,
        `run the same store command again when that one has ended, or save from another clone of the store.${elsewhere ? ' If no store command runs in this folder on any computer, remove .git/toolkit-store.lock there first.' : ''}`);
    }
  }

  // Asked before each step that writes: a command held up for hours (a sleeping computer) can find that
  // another one took its lock over. One failed read is no answer, so it is read again.
  #stillOurs() {
    for (let reads = 1; !this.#lock.owns(); reads += 1) {
      if (reads === 3) throw new StoreError('another store command took over this checkout while this one was held up; this one changed nothing more.', 'run the same store command again; it checks what is kept here and in the store, and carries on.');
      this.#sleep(100);
    }
  }

  close() {
    if (this.#lock) this.#lock.release();
    this.#lock = null;
    if (this.#hooks) { try { this.#fs.rmSync(this.#hooks, { recursive: true, force: true }); } catch { /* an empty temp folder */ } }
    this.#hooks = null;
  }

  // ---- shared steps ---------------------------------------------------------------------------

  get #tracking() { return `refs/remotes/origin/${this.#branch}`; }

  #fetch(branch = this.#branch) {
    const into = branch === this.#branch ? this.#tracking : `${OTHER_REFS}/${branch}`;
    this.#must(['fetch', '--quiet', '--no-tags', '--no-recurse-submodules', 'origin', `+refs/heads/${branch}:${into}`],
      `the store branch ${branch} could not be fetched.`, 'check the network and gh auth status, then retry.', { timeout: 120000 });
  }

  #position() {
    const counts = this.#git(['rev-list', '--left-right', '--count', `HEAD...${this.#tracking}`]);
    const [ahead, behind] = counts.ok ? counts.out.trim().split(/\s+/).map(Number) : [NaN, NaN];
    return { ahead, behind };
  }

  #merging() { return this.#git(['rev-parse', '-q', '--verify', 'MERGE_HEAD']).ok; }

  // No half-done merge and nothing staged, so a step commits only its own work. The checkout is
  // brought up to the remote, and commits the remote lacks (an earlier run kept them, or they were
  // made by hand) are checked now and pushed with this step's own commit. `mine` names the paths this
  // step stages itself: a run of it that was stopped before its commit left only those staged.
  #ready({ cleanTree = false, mine = [] } = {}) {
    if (this.#merging()) throw new StoreError('the store checkout has a half-done merge.', 'run sync; it cancels the half-done merge, keeps every commit and stops when the merge holds work of somebody else. Then retry.');
    if (!this.#git(['diff', '--cached', '--quiet']).ok) {
      const staged = this.#must(['diff', '--cached', '--name-only', '--no-renames', '-z'], 'the staged change could not be read.', 'retry.').split('\0').filter(Boolean);
      if (!staged.length || !staged.every(file => mine.some(named => file === named || file.startsWith(`${named}/`)))) throw new StoreError('the store checkout already has staged changes.', 'unstage them (git restore --staged) so only the named paths are committed.');
    }
    if (cleanTree && !this.#git(['diff', '--quiet']).ok) throw new StoreError('the store checkout has changed tracked files.', 'save or restore them first.');
    const { ahead, behind } = this.#position();
    if (!Number.isInteger(ahead)) throw new StoreError('the store branch has no fetched remote copy to compare with.', 'run sync first.');
    this.#resumed = ahead;
    if (ahead > 0) this.#checkKept(this.#sha('HEAD'));
    else if (behind > 0) this.#must(['merge', '--ff-only', '--quiet', this.#tracking], BEHIND, CLEAR_WAY);
  }

  #sha(ref) { return this.#must(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], `${ref} could not be read.`, 'run the same store command again.').trim(); }

  // Whether `commit` is `inside` or an ancestor of it, by real commits only. A read that failed is no
  // answer: taken as "not there", it would send a commit that landed again.
  #contains(inside, commit) {
    const { status } = this.#git(['merge-base', '--is-ancestor', commit, inside]);
    if (status !== 0 && status !== 1) throw new StoreError('the store checkout could not say which commits the store holds; nothing more was pushed.', 'run the same store command again.');
    return status === 0;
  }

  // `theirs` merged into `ours` without the checkout: Git's answer (`merged`), the `tree` it made, or null, and
  // the files that conflict in it.
  #mergeTree(ours, theirs) {
    const merged = this.#git(['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', ours, theirs]);
    const [tree, ...conflicted] = merged.out.split('\0').filter(Boolean);
    const made = /^[0-9a-f]{40,64}$/.test(tree || '') && (merged.ok || (merged.status === 1 && conflicted.length > 0));
    return { merged, tree: made ? tree : null, conflicted };
  }

  // One merge commit of `tree`, made without the checkout. It is signed when the user's own config says so, as
  // Git does for a commit in the checkout. `stopped` makes the line for when it cannot be made.
  #commitTree(tree, parents, message, stopped) {
    this.#sign ??= this.#git(['config', '--type=bool', '--get', 'commit.gpgsign']).out.trim() === 'true' ? ['-S'] : [];
    const made = this.#git(['commit-tree', ...this.#sign, ...parents.flatMap(parent => ['-p', parent]), '-m', message, tree]);
    if (!made.ok) throw new StoreError(stopped(this.#why(made, 3)), made.timedOut ? 'run the same store command again.' : FIX_NAMED);
    return made.out.trim();
  }

  // Our commit `ours` with the store's `tip` in it: ours when it holds the tip already, else one merge
  // commit made without the checkout, which keeps both versions of what conflicts.
  #onTopOf(tip, ours) {
    this.#kept = [];
    if (this.#contains(ours, tip)) return ours;
    const { merged, tree, conflicted } = this.#mergeTree(ours, tip);
    if (!tree) throw this.#mergeFailed(merged, ours, tip);
    const whole = conflicted.length ? this.#keepBoth(ours, tip, tree, conflicted) : tree;
    return this.#commitTree(whole, [ours, tip], `Merge the store's ${this.#branch}${conflicted.length ? `, keeping both versions of ${conflicted.length} file(s)` : ''}`,
      why => `the merge with the store could not be committed; your commits are kept, nothing was pushed: ${why}.`);
  }

  // Why the merge beside the checkout failed, and the step that helps in that case.
  #mergeFailed(merged, ours, tip) {
    const stop = (why, next) => new StoreError(`the store moved and merging it failed; your commits are kept, nothing was pushed: ${why}.`, next);
    if (merged.timedOut) return stop(this.#why(merged), KEPT_AGAIN);
    if (OLD_GIT.test(merged.err)) return stop('this Git is too old for it', `${NEWER_GIT}, then ${KEPT_AGAIN}`);
    if (merged.status !== 1) return stop(this.#why(merged), `${KEPT_AGAIN} If it stops here again, do the same step in a fresh clone of the store.`);
    // Git found a conflict and names no file for it, as when one side split a folder into equal halves
    // and the other added a file to it. The same two sides give the same answer every time.
    const told = this.#git(['merge-tree', '--write-tree', '--name-only', '--messages', ours, tip]).out.split(/\r?\n/).find(line => line.startsWith('CONFLICT'));
    return stop(told ? `a conflict that has no file to keep both versions of. Git said: ${gitSaid(told, this.#dir)}` : 'a conflict Git named no file for',
      'trying again here stops the same way while the store stays like this: copy your new files out of the store checkout, then do the same step in a fresh clone of the store.');
  }

  // One tree entry ({ mode, sha }) of a commit, or null when the commit lacks that path.
  #entry(commit, file) {
    const listed = this.#git(['ls-tree', '-z', commit, '--', file]).out.split('\0').find(line => line.endsWith(`\t${file}`));
    const head = listed && /^(\d{6}) \w+ ([0-9a-f]+)\t/.exec(listed);
    return head ? { mode: head[1], sha: head[2] } : null;
  }

  // `tree`, a merge of `ours` and `tip` with conflicts, with both versions kept: the store's copy stays where it
  // is, and ours goes beside it under evidence/store-conflicts/<time>-<our commit>/<path>. A path the store lacks
  // keeps what the merge left there. The checkout and its index are not touched.
  #keepBoth(ours, tip, tree, conflicted) {
    const folder = `${CONFLICTS}/${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}-${ours.slice(0, 7)}`;
    const entries = [];
    for (const file of conflicted) {
      const theirs = this.#entry(tip, file);
      if (!theirs) continue;
      entries.push({ ...theirs, file });
      const mine = this.#entry(ours, file);
      if (!mine) continue;
      const target = `${folder}/${file}`;
      if (!storePath(target) || this.#entry(tree, target)) throw new StoreError(`${file} conflicts with the store, and our copy cannot be kept beside it.`, 'tell the owner; your commits are kept, nothing was pushed.');
      entries.push({ ...mine, file: target });
      this.#kept.push({ file, ours: target });
    }
    const index = `${this.#hooks}-index`;
    const step = (args, options) => this.#must(args, why => `the merge that keeps both versions could not be made; your commits are kept, nothing was pushed: ${why}.`, KEPT_AGAIN, { index, timeout: 300000, ...options });
    try {
      step(['read-tree', tree]);
      step(['update-index', '-z', '--index-info'], { input: entries.map(({ mode, sha, file }) => `${mode} ${sha}\t${file}\0`).join('') });
      return step(['write-tree']).trim();
    } finally { for (const left of [index, `${index}.lock`]) this.#fs.rmSync(left, { force: true }); }
  }

  // Creates a target's folders inside the checkout; a link on the way is refused.
  #makeParent(target) {
    const parent = path.posix.dirname(target);
    if (parent === '.') return;
    let existing = parent;
    while (existing !== '.' && !this.#exists(existing)) existing = path.posix.dirname(existing);
    if (existing !== '.' && !this.#realInside(existing)) throw new StoreError(`${existing} leads out of the store checkout through a link.`, 'pick another target path.');
    this.#fs.mkdirSync(path.join(this.#dir, ...parent.split('/')), { recursive: true });
  }

  // Every commit `commit` holds and the store's `tip` lacks, checked right before it is sent, whoever
  // made it: every blob in every commit and every commit message scanned, each single-parent commit's
  // own change and the whole change from the tip only adding, changing or exactly renaming plain files
  // inside the store folders. This covers commits an earlier run kept, commits made by hand, and blobs
  // a race merge wrote that no earlier scan saw. What this run already found clean is not read again.
  // `from` is where the whole change is measured from.
  #checkPending(tip, commit, from = tip) {
    const pending = this.#unchecked(`${tip}..${commit}`);
    const findings = [];
    const passed = [];
    for (const { type, sha } of pending) {
      if (type !== 'commit') continue;
      const raw = this.#must(['cat-file', 'commit', sha], `commit ${sha.slice(0, 7)} could not be read.`, 'retry.');
      const split = raw.indexOf('\n\n');
      const parents = (split === -1 ? raw : raw.slice(0, split)).split('\n').filter(line => line.startsWith('parent ')).map(line => line.slice(7));
      for (const hit of scanText(split === -1 ? '' : raw.slice(split + 2))) findings.push(`commit ${sha.slice(0, 7)} message:${hit.line} (${hit.rule})`);
      if (!parents.length) throw new StoreError(`commit ${sha.slice(0, 7)} has no parent, so it does not continue the store's history.`, KEPT_REFUSED);
      if (parents.length === 1) this.#checkChange(['diff-tree', '-r', ...RAW_DIFF, parents[0], sha], `commit ${sha.slice(0, 7)}`);
      passed.push(sha);
    }
    this.#checkChange(['diff-tree', '-r', ...RAW_DIFF, from, commit], `the change since the store commit ${from.slice(0, 7)}`);
    const scan = this.#scanBlobs(pending, { findings, next: KEPT_REFUSED });
    if (scan) throw scan;
    for (const sha of passed) this.#clean.add(sha);
  }

  // The same check before the store's newest commits are merged in: measured from the last commit both
  // hold, since a file only the store has would read as one we delete.
  #checkKept(ours) {
    const tip = this.#sha(this.#tracking);
    const shared = this.#must(['merge-base', tip, ours], 'the kept commits do not continue the store\'s history.', KEPT_REFUSED).trim();
    this.#checkPending(tip, ours, shared);
  }

  #checkChange(args, label) {
    const entries = this.#rawEntries(this.#must(args, `${label} could not be read.`, 'retry.'));
    try { this.#check(entries, { scan: false, empty: true }); } catch (error) {
      if (!(error instanceof StoreError)) throw error;
      throw new StoreError(`${label}: ${error.stopped}`, KEPT_REFUSED);
    }
  }

  #inside(file) { return this.#allowed.some(prefix => file.startsWith(prefix)); }

  // The staged change against HEAD: [{ status, score, mode, sha, file }], renames found only when exact.
  #staged() {
    return this.#rawEntries(this.#must(['diff', '--cached', ...RAW_DIFF, 'HEAD'], 'the staged change could not be read.', 'retry.'));
  }

  #rawEntries(raw) {
    const parts = raw.split('\0');
    const entries = [];
    for (let index = 0; index < parts.length - 1;) {
      const head = /^:(\d{6}) (\d{6}) ([0-9a-f]+) ([0-9a-f]+) ([A-Z])(\d*)$/.exec(parts[index]);
      if (!head) break;
      const renamed = head[5] === 'R' || head[5] === 'C';
      entries.push({ status: head[5], score: head[6] ? Number(head[6]) : null, mode: head[2], sha: head[4], from: renamed ? parts[index + 1] : null, file: parts[index + (renamed ? 2 : 1)] });
      index += renamed ? 3 : 2;
    }
    return entries;
  }

  // Refuses links, submodules and deletions; scans each new or changed blob as staged.
  #check(entries, { prefixes = true, scan = true, empty = false } = {}) {
    if (!entries.length && !empty) throw new StoreError('nothing would change in the store.', 'name a path with new or changed files.');
    const findings = [];
    const unread = [];
    for (const entry of entries) {
      if (entry.status === 'D' || (entry.status === 'R' && entry.score !== 100)) throw new StoreError(`${entry.from || entry.file} would be deleted or changed away; the store never loses a file this way.`, 'leave it in place.');
      if (!/^(?:A|M|R|C)$/.test(entry.status)) throw new StoreError(`${entry.file} has a change of type ${entry.status} the store command does not make.`, 'save a plain added or changed file instead.');
      if (!/^1006(?:44|55)$/.test(entry.mode)) throw new StoreError(`${entry.file} is a link or a nested repository, which the store command never commits.`, 'copy the real file in instead.');
      if (prefixes && !this.#inside(entry.file)) throw new StoreError(`${entry.file} is outside the store folders this command writes (${this.#allowed.join(', ')}).`, 'write the file under one of those folders.');
      if (entry.status === 'R' || !scan) continue; // a rename keeps a blob already in the store
      this.#scanBlob(entry.sha, entry.file, findings, unread);
    }
    return { stop: this.#scanStop(findings, unread) };
  }

  // Scans one blob as stored. A blob over 5 MB, with a NUL byte or not valid UTF-8 (a compressed
  // file, UTF-16 text) cannot be read by the text scan, so it counts as unread and is refused.
  #scanBlob(sha, file, findings, unread) {
    if (this.#clean.has(sha)) return;
    const size = Number(this.#git(['cat-file', '-s', sha]).out.trim());
    if (!Number.isFinite(size) || size > MAX_BLOB_BYTES) { unread.push(file); return; }
    const blob = this.#git(['cat-file', 'blob', sha], { buffer: true });
    let text = null;
    try { text = blob.ok && !blob.out.includes(0) ? UTF8.decode(blob.out) : null; } catch { text = null; }
    if (text === null) { unread.push(file); return; }
    const hits = scanText(text);
    if (!hits.length) this.#clean.add(sha);
    for (const hit of hits) findings.push(`${file}:${hit.line} (${hit.rule})`);
  }

  #scanStop(findings, unread, next = null) {
    if (findings.length) return new StoreError(`the secret scan found ${findings.length} match(es): ${[...new Set(findings)].slice(0, 10).join(', ')}.`, next || 'remove the secret (from every commit that holds it), or mark a reviewed false match with "secret-scan: allow <reason>" on its line, then retry.');
    if (unread.length) return new StoreError(`these files could not be scanned (over 5 MB, binary or not UTF-8): ${[...new Set(unread)].slice(0, 10).join(', ')}.`, next || 'store them as plain UTF-8 text under 5 MB, then retry.');
    return null;
  }

  // Every object the commits in `range` bring in and this run has not found clean, from every commit
  // (not only the final tree), so a secret added and removed again inside a branch is still found.
  #unchecked(range) {
    const listed = this.#must(['rev-list', '--objects', range], 'the commits the remote lacks could not be listed.', 'retry.').split(/\r?\n/).filter(Boolean);
    const named = new Map(listed.map(line => { const [, sha, file] = /^(\S+) ?(.*)$/.exec(line); return [sha, file]; }).filter(([sha]) => !this.#clean.has(sha)));
    if (!named.size) return [];
    const types = this.#must(['cat-file', '--batch-check=%(objecttype) %(objectname)'], 'the objects the remote lacks could not be read.', 'retry.', { input: `${[...named.keys()].join('\n')}\n` });
    const read = types.split(/\r?\n/).filter(Boolean).map(line => line.split(' ')).map(([type, sha]) => ({ type, sha, file: named.get(sha) }));
    if (read.length !== named.size || read.some(({ type, file }) => file === undefined || !['commit', 'tree', 'blob', 'tag'].includes(type))) throw new StoreError('some objects the remote lacks could not be read, so they were not checked; nothing was pushed.', 'run the same store command again.');
    return read;
  }

  #scanBlobs(objects, { findings = [], next = null } = {}) {
    const unread = [];
    for (const { type, sha, file } of objects) if (type === 'blob') this.#scanBlob(sha, file || sha, findings, unread);
    return this.#scanStop(findings, unread, next);
  }

  // Reads the bound branch: null, or why it could not be read (toolkit-store-push.cjs).
  #readStore() {
    const read = this.#git(['fetch', '--quiet', '--no-tags', '--no-recurse-submodules', 'origin', `+refs/heads/${this.#branch}:${this.#tracking}`], { timeout: this.#budget.network(120000) });
    return read.ok ? null : { ...readFailure(read), doubt: false };
  }

  // A plain push of the bound branch, naming the exact commit that was checked: null, or why it failed.
  #send(commit) {
    const push = this.#git(['push', '--quiet', '--porcelain', 'origin', `${commit}:refs/heads/${this.#branch}`], { timeout: this.#budget.network(180000) });
    return push.ok ? null : readFailure(push);
  }

  // Gets HEAD into the store: reads the store, merges what moved, checks what is new and pushes, again
  // and again until it lands, the budget runs out or the store refuses it for good. What decides a race
  // is the time from the read to the push, so everything that can be checked before the read is.
  // Returns the commit that landed and the store's tip before it.
  #push() {
    const ours = this.#sha('HEAD');
    this.#checkKept(ours);
    let sent = null;
    let doubt = false;
    let unsure = 0;
    const lost = { moved: 0, unreachable: 0, strained: 0, faulty: 0, unsure: 0 };
    let fault = '';
    // The commit of ours the store holds, or null: a push that timed out but landed is found here.
    const landed = tip => {
      if (!this.#contains(tip, ours)) return null;
      return sent && this.#contains(tip, sent.commit) ? sent : { commit: ours, before: sent && sent.before };
    };
    const kept = () => (doubt ? 'your commit is kept in the store checkout, and whether the last push landed could not be read' : 'your commit is kept in the store checkout, not pushed');
    for (let tries = 1; ; tries += 1) {
      let failure = this.#readStore();
      if (!failure) {
        const tip = this.#sha(this.#tracking);
        const done = landed(tip);
        if (done) return done;
        doubt = false;
        const commit = this.#onTopOf(tip, ours);
        this.#checkPending(tip, commit);
        sent = { commit, before: tip };
        failure = this.#send(commit);
        if (!failure) return sent;
        doubt = failure.doubt;
      }
      if (failure.kind === 'refused') throw new StoreError(`the store refused it, and trying again cannot fix that: ${failure.reason}; ${kept()}.`, `fix what the reason names, then ${KEPT_AGAIN}`);
      lost[failure.kind] += 1;
      if (failure.kind === 'faulty') fault = failure.reason;
      unsure = failure.kind === 'unsure' ? unsure + 1 : 0;
      if (unsure < UNSURE_TRIES) {
        if (tries === 1) this.#say(`Toolkit store: the first try did not land (${failure.reason}); trying again for up to ${BUDGET_MS / 60000} minutes.\n`);
        if (this.#budget.wait(tries)) continue;
      }
      if (!this.#readStore()) {
        const done = landed(this.#sha(this.#tracking));
        if (done) return done;
        doubt = false;
      }
      if (unsure >= UNSURE_TRIES) throw new StoreError(`${unsure} tries in a row failed for a reason Toolkit does not know: ${failure.reason}; ${kept()}.`, KEPT_AGAIN);
      const why = [[lost.moved, 'another writer got in first'], [lost.unreachable, 'the store could not be reached or took too long'], [lost.strained, 'this computer was out of memory or processes'], [lost.faulty, `the store named a fault of its own, "${fault}"`], [lost.unsure, 'the reason is not known']].filter(([count]) => count).map(([count, words]) => `${words}: ${count}`).join(', ');
      throw new StoreError(`ran out of time after ${this.#budget.minutes} min and ${tries} tries (${why}); ${kept()}.`, KEPT_AGAIN);
    }
  }

  // One read made after the store took a change: when it fails, the change stands and only the check of
  // it is missing, so the line says that and never that nothing was changed.
  #checkAfter(done, what, next, read) {
    try { return read(); } catch (error) {
      if (!(error instanceof StoreError)) throw error;
      throw new StoreError(`${done}; only the check afterwards did not finish: ${what}.`, next);
    }
  }

  #readBack(commit, before = null) {
    const after = (what, read) => this.#checkAfter(`commit ${commit.slice(0, 7)} was sent and the store took it`, what, 'run the same store command again; it asks the store and says when nothing is left to send.', read);
    after('the store could not be fetched', () => this.#fetch());
    const tip = after('the store branches could not be listed', () => this.#remoteTip(this.#branch));
    if (!tip || (tip !== commit && !after('the store checkout could not say which commits the store holds', () => this.#contains(this.#tracking, commit)))) throw new StoreError(`the read-back did not find commit ${commit.slice(0, 7)} on the store branch.`, 'run status and check the store on GitHub before relying on it.');
    if (before && !['ahead', 'identical'].includes(after('GitHub could not compare the store commits', () => this.#compare(before, tip)))) throw new StoreError(`GitHub no longer shows the old store tip ${before.slice(0, 7)} inside ${this.#branch}: history was replaced.`, 'tell the owner now; the old commits may still be recoverable on GitHub.');
  }

  #commit(message) {
    this.#must(['commit', '--quiet', '--no-edit', '-m', message], why => `the commit failed, so nothing was pushed: ${why}.`, FIX_NAMED);
    return this.#must(['rev-parse', 'HEAD'], 'the new commit could not be read.', 'retry.').trim();
  }

  #finish(commit, extra = {}) {
    const landed = this.#push();
    this.#readBack(landed.commit, landed.before);
    // The checkout follows after the race is won. A local file in the way leaves it behind, and the next
    // step says so; what was saved is in the store either way.
    let current = false;
    try { current = this.#sha('HEAD') === landed.commit || this.#git(['merge', '--ff-only', '--quiet', landed.commit]).ok; } catch (error) { if (!(error instanceof StoreError)) throw error; }
    const kept = this.#kept.length ? { conflicts: this.#kept.map(entry => entry.file), kept_ours: this.#kept.map(entry => entry.ours) } : {};
    return { store: this.#store, branch: this.#branch, commit: landed.commit, ...(landed.commit !== commit ? { merged_remote: true } : {}), read_back: true, ...(current ? {} : { checkout_behind: true }), ...(this.#resumed ? { resumed: this.#resumed } : {}), ...kept, ...extra };
  }

  // Whether the store already holds every file under each named path exactly as it is here: the path
  // has tracked files, none changed or missing, none Git was told not to look at (its tag is not H),
  // and no file Git does not track (an ignored one too). Asked only when HEAD is the store's tip as
  // this run read it.
  #alreadyStored(files) {
    if (!this.#git(['diff', '--quiet', 'HEAD', '--', ...files]).ok) return false;
    return this.#tracked(files) && files.every(file => {
      const untracked = this.#git(['ls-files', '-z', '--others', '--', file]);
      return untracked.ok && untracked.out === '';
    });
  }

  // Whether each named path has files Git tracks, none of which it was told not to look at.
  #tracked(files) {
    return files.every(file => {
      const listed = this.#git(['ls-files', '-z', '-v', '--', file]);
      const entries = listed.out.split('\0').filter(Boolean);
      return listed.ok && entries.length > 0 && entries.every(entry => entry.startsWith('H '));
    });
  }

  // Stops a save that would leave a file of the named paths out without a word: one in a folder Git cannot
  // open, one Git ignores, or one it was told not to look at. An ignored file the store already tracks is saved
  // like any other.
  #nothingLeftOut(files) {
    const names = list => `${list.slice(0, 10).join(', ')}${list.length > 10 ? ` and ${list.length - 10} more` : ''}`;
    this.#allOpened(files, names);
    const ignored = this.#must(['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--', ...files], 'the files Git ignores could not be listed.', 'run the same store command again.').split('\0').filter(Boolean);
    if (ignored.length) throw new StoreError(`Git ignores ${ignored.length} file(s) under the named paths, so they would not be saved: ${names(ignored)}. Nothing was saved.`, 'rename them or change the ignore rule that covers them, or move the ones you do not want out of the named path, then run the same store command again.');
    const unseen = this.#must(['ls-files', '-z', '-v', '--', ...files], 'the tracked files could not be listed.', 'run the same store command again.').split('\0').filter(entry => /^(?:[a-z]|S) /.test(entry)).map(entry => entry.slice(2));
    if (unseen.length) throw new StoreError(`Git was told not to look at ${unseen.length} file(s) under the named paths, so a change in them would not be saved: ${names(unseen)}. Nothing was saved.`, 'undo that in the store checkout with git update-index --no-assume-unchanged --no-skip-worktree -- <file>, then run the same store command again.');
  }

  // A folder Git cannot open (its path is too long for it on Windows, or this account may not read it) is only a
  // warning to Git, which goes on without what is inside.
  #allOpened(files, names) {
    const looked = this.#git(['ls-files', '-z', '--others', '--', ...files]);
    if (!looked.ok) throw new StoreError(`the files under the named paths could not be listed: ${this.#why(looked)}. Nothing was saved.`, 'run the same store command again.');
    if (!/could not open directory/i.test(looked.err)) return;
    const shut = [...looked.err.matchAll(/^warning: could not open directory '(.+?)\/?': (.+)$/gm)].map(([, folder, why]) => `${folder} (${why.trim()})`);
    throw new StoreError(`Git could not open a folder under the named paths, so what is in it would not be saved: ${shut.length ? names(shut) : this.#why(looked)}. Nothing was saved.`, 'use shorter folder names, or set core.longpaths to true in the store checkout, when the path is too long; else let this account read the folder; then run the same store command again.');
  }

  // The --message text is scanned before anything is committed, so a commit never carries a secret.
  #checkMessage(message) {
    const hits = scanText(message);
    if (hits.length) throw new StoreError(`the secret scan found ${hits.length} match(es) in --message (${[...new Set(hits.map(hit => hit.rule))].join(', ')}).`, 'write the message without the secret, then retry.');
  }

  // ---- subcommands ----------------------------------------------------------------------------

  status() {
    const { ahead, behind } = this.#position();
    const changes = this.#git(['status', '--porcelain', '--untracked-files=all']).out.split(/\r?\n/).filter(Boolean).length;
    return { store: this.#store, branch: this.#branch, folder: this.#dir, ahead: Number.isInteger(ahead) ? ahead : null, behind: Number.isInteger(behind) ? behind : null, changes, ...(this.#merging() ? { half_done_merge: true } : {}), checked: true };
  }

  // Cancels a half-done merge somebody left in the checkout. Git's own cancel also drops what anybody staged
  // since and any conflict solved by hand, so it runs only when all that is there came from the merge itself.
  #cancelMerge() {
    const { merged, tree } = this.#mergeTree('HEAD', 'MERGE_HEAD');
    if (!tree) throw new StoreError(`the half-done merge could not be told from other work, so it was left as it is: ${OLD_GIT.test(merged.err) ? 'this Git is too old for it' : this.#why(merged)}.`, OLD_GIT.test(merged.err) ? `${NEWER_GIT}, then run sync again.` : `run sync again; if it stops here again, ${OWN_CANCEL}`);
    const own = this.#rawEntries(this.#must(['diff', '--cached', ...RAW_DIFF, '--no-renames', tree], 'the half-done merge could not be read.', 'run sync again.'))
      .filter(({ status, file }) => status !== 'U' || this.#solved(tree, file)).map(({ file }) => file);
    if (own.length) throw new StoreError(`the half-done merge also holds work that is not the merge's own, so it was left as it is: ${own.slice(0, 10).join(', ')}${own.length > 10 ? ` and ${own.length - 10} more` : ''}.`, OWN_CANCEL);
    this.#must(['merge', '--abort'], 'the half-done merge could not be cancelled.', 'move the local files that are not saved aside, then run sync again.');
  }

  // Whether a file that conflicts was changed since the merge wrote it: its text is not the one the merge makes,
  // apart from the names on its marker lines.
  #solved(tree, file) {
    let here;
    try { here = this.#fs.readFileSync(path.join(this.#dir, ...file.split('/'))); } catch { return this.#exists(file); }
    const made = this.#entry(tree, file);
    const text = bytes => bytes.toString('latin1').replace(/\r\n/g, '\n').replace(/^([<|>])\1{6} .*$/gm, '$1');
    return !made || text(here) !== text(this.#git(['cat-file', 'blob', made.sha], { buffer: true }).out);
  }

  // Fetches and fast-forwards only. It never pushes and never merges; it cancels a half-done merge
  // somebody left (every commit stays), and reports commits the remote lacks as pending: the
  // next save, move or merge-branch that sends anything checks them again and pushes them.
  sync() {
    this.#fetch();
    const cancelled = this.#merging();
    if (cancelled) this.#cancelMerge();
    if (!this.#git(['diff', '--cached', '--quiet']).ok) throw new StoreError('the store checkout already has staged changes.', 'unstage them (git restore --staged) so only the named paths are committed.');
    const { ahead, behind } = this.#position();
    if (!Number.isInteger(ahead)) throw new StoreError('the store branch has no fetched remote copy to compare with.', 'check the network, then run sync again.');
    if (behind > 0 && ahead === 0) this.#must(['merge', '--ff-only', '--quiet', this.#tracking], BEHIND, CLEAR_WAY);
    return { store: this.#store, branch: this.#branch, commit: this.#must(['rev-parse', 'HEAD'], 'HEAD could not be read.', 'retry.').trim(), ...(ahead > 0 ? { pending: ahead } : {}), ...(cancelled ? { cancelled_merge: true } : {}) };
  }

  save({ paths, message }) {
    const files = paths.map(storePath);
    if (!files.length || files.some(file => !file)) throw new StoreError('a --path is not a plain path inside the store.', 'name each path relative to the store top, with no .. or .git part.', 2);
    for (const file of files) {
      if (!this.#inside(`${file}/`) && !this.#inside(file)) throw new StoreError(`${file} is outside the store folders this command writes (${this.#allowed.join(', ')}).`, 'write the file under one of those folders.');
      const real = this.#realInside(file);
      if (!real) throw new StoreError(`${file} does not exist in the store checkout or leads out of it through a link.`, 'write the file inside the store checkout first.');
    }
    this.#checkMessage(message);
    this.#fetch();
    this.#ready({ mine: files });
    this.#nothingLeftOut(files);
    this.#must(['add', '--ignore-removal', '--', ...files], why => `git add refused the paths: ${why}.`, FIX_NAMED);
    const entries = this.#staged();
    // The same save run again: the files are already in the kept commit, or already in the store because
    // that commit landed (another store command in this checkout pushes it too).
    const { ahead, behind } = entries.length ? {} : this.#position();
    if (ahead === 0 && behind === 0 && this.#alreadyStored(files)) return { store: this.#store, branch: this.#branch, commit: this.#sha('HEAD'), files: files.length, already_stored: true };
    if (ahead > 0 && this.#tracked(files)) return this.#finish(this.#must(['rev-parse', 'HEAD'], 'HEAD could not be read.', 'retry.').trim(), { files: files.length });
    let scan;
    try { scan = this.#check(entries).stop; } catch (error) { scan = error; }
    // Only what this save staged is taken back.
    if (scan) { this.#git(['reset', '--quiet', '--', ...files]); throw scan; }
    const commit = this.#commit(message);
    return this.#finish(commit, { files: files.length });
  }

  move({ from, to, message }) {
    const source = storePath(from);
    const target = storePath(to);
    if (!source || !target) throw new StoreError('--from and --to must be plain paths inside the store.', 'name them relative to the store top, with no .. or .git part.', 2);
    if (!this.#inside(`${target}/`)) throw new StoreError(`${target} is outside the store folders this command writes (${this.#allowed.join(', ')}).`, 'move it under one of those folders.');
    this.#checkMessage(message);
    this.#fetch();
    this.#finishStoppedMove(source, target, message);
    this.#ready({ cleanTree: true });
    if (!this.#realInside(source) || this.#exists(target)) {
      const again = this.#movedBefore(source, target);
      if (again) return again;
      if (!this.#realInside(source)) throw new StoreError(`${source} does not exist in the store checkout or leads out of it through a link.`, 'name a tracked file or folder.');
      throw new StoreError(`${target} already exists.`, 'pick a new target path.');
    }
    // git mv needs the target's folder; create it inside the checkout (a link on the way is refused).
    this.#makeParent(target);
    this.#must(['mv', '--', source, target], why => `git mv could not move ${source}: ${why}.`, (why, err) => (NOT_TRACKED.test(err) ? 'commit it with save first, then move it.' : FIX_NAMED));
    // A pure rename brings no new content, so the check refuses only a link, a nested repository or
    // a target outside the folders; the move is then undone the same way it was made.
    let scan;
    try { scan = this.#check(this.#staged()).stop; } catch (error) { scan = error; }
    if (scan) { this.#git(['mv', '--', target, source]); throw scan; }
    const commit = this.#commit(message);
    return this.#finish(commit, { from: source, to: target });
  }

  // What a commit or tree holds at one path: "<mode> <type> <sha>", or null when it holds nothing there.
  #at(commit, file) {
    const line = this.#must(['ls-tree', '-z', commit, '--', file], `${file} could not be read in the store checkout.`, 'run the same store command again.').split('\0').find(entry => entry.endsWith(`\t${file}`));
    return line ? line.slice(0, line.indexOf('\t')) : null;
  }

  // Whether going from `before` to `after` is this very move: the whole of `source` is now at `target`,
  // which was free, and `source` is gone.
  #isMove(before, after, source, target) {
    const was = this.#at(before, source);
    return was !== null && was === this.#at(after, target) && this.#at(after, source) === null && this.#at(before, target) === null;
  }

  // A run of this move that was stopped before its commit left the move staged, or, stopped inside
  // `git mv`, made on disk and not staged. When what is there is exactly this move, it is committed now;
  // anything else is left as it is, and #ready says what is in the way.
  #finishStoppedMove(source, target, message) {
    if (this.#merging()) return;
    const clean = this.#git(['diff', '--cached', '--quiet']);
    if (clean.ok && (this.#exists(source) || !this.#exists(target) || this.#at('HEAD', source) === null || this.#at('HEAD', target) !== null)) return;
    if (clean.ok) this.#must(['add', '--all', '--', source, target], 'the move an earlier run began could not be read.', 'run the same store command again.');
    const tree = this.#git(['write-tree']);
    const entries = this.#staged();
    const whole = tree.ok && entries.length > 0 && entries.every(({ status, score, from, file }) => status === 'R' && score === 100 && (from === source || from.startsWith(`${source}/`)) && (file === target || file.startsWith(`${target}/`)));
    let refused = null;
    if (whole && this.#isMove('HEAD', tree.out.trim(), source, target)) {
      try { this.#check(entries); } catch (error) { refused = error; }
      if (!refused) { this.#commit(message); return; }
    }
    if (clean.ok) this.#git(['reset', '--quiet', '--', source, target]);
    if (refused) throw refused;
  }

  // The answer for a move whose source is gone or whose target is taken, when an earlier commit made this
  // very move: sent now if the store lacks it, already_moved if the store has it. Null when none did.
  #movedBefore(source, target) {
    if (this.#at('HEAD', target) === null) return null;
    // The store never deletes a file, so the commits that took one away from `source` are moves, and few.
    const made = this.#must(['log', '--format=%H', '--no-merges', '--no-renames', '--no-follow', '--no-show-signature', '--diff-filter=D', 'HEAD', '--', source], 'the earlier moves could not be read.', 'run the same store command again.', { timeout: 300000 }).split(/\r?\n/).filter(Boolean)
      .find(commit => this.#isMove(`${commit}^`, commit, source, target));
    if (!made) return null;
    if (!this.#contains(this.#tracking, made)) return this.#finish(this.#sha('HEAD'), { from: source, to: target });
    if (this.#at(this.#tracking, target) === null || this.#at(this.#tracking, source) !== null) throw new StoreError(`the store already has this move (commit ${made.slice(0, 7)}), and ${source} or ${target} changed there since.`, 'run sync, look at both paths, then name what is still to move and a new target path.');
    return { store: this.#store, branch: this.#branch, commit: made, from: source, to: target, already_moved: true, ...this.#pending() };
  }

  // Commits kept here that the store lacks, for an answer that sends nothing.
  #pending() { return this.#resumed ? { pending: this.#resumed } : {}; }

  mergeBranch({ branch, message }) {
    this.#checkBranch(branch);
    this.#checkMessage(message);
    this.#fetch();
    // A branch deleted since an earlier run merged it is still known here as it was last fetched.
    const other = `${OTHER_REFS}/${branch}`;
    const gone = this.#remoteTip(branch) === null;
    if (!gone) this.#fetch(branch);
    this.#ready({ cleanTree: true });
    const known = !gone || this.#must(['for-each-ref', '--format=%(refname)', other], 'the branches fetched before could not be listed.', 'run the same store command again.').split(/\r?\n/).includes(other);
    const here = known && this.#contains('HEAD', other);
    if (gone && !here) throw new StoreError(`the store has no branch ${branch}.`, 'check the name; a branch that was merged and deleted needs no merge.');
    // Merged here is not merged in the store: an earlier run may have kept the merge unsent.
    if (here && this.#contains(this.#tracking, other)) return { store: this.#store, branch: this.#branch, merged: branch, nothing_to_merge: true, ...(gone ? { branch_gone: true } : {}), ...this.#pending() };
    if (here) return this.#finish(this.#sha('HEAD'), { merged: branch });
    const history = this.#scanBlobs(this.#unchecked(`HEAD..${other}`));
    if (history) throw history;
    // Made beside the checkout, which then moves to it: a step that stops on the way has nothing to undo, and no
    // other writer's files are in the commit or taken off the disk.
    const ours = this.#sha('HEAD');
    const { merged, tree } = this.#mergeTree(ours, other);
    if (merged.status === 1) throw new StoreError(`${branch} does not merge cleanly into ${this.#branch}.`, 'update that branch from the store branch first.');
    const failed = why => `merging ${branch} failed, and nothing was merged: ${why}.`;
    if (OLD_GIT.test(merged.err)) throw new StoreError(failed('this Git is too old for it'), `${NEWER_GIT}, then run the same store command again.`);
    if (!tree) throw new StoreError(failed(this.#why(merged)), 'fix what the reason names, if anything, then run the same store command again.');
    const { stop } = this.#check(this.#rawEntries(this.#must(['diff-tree', '-r', ...RAW_DIFF, ours, tree], 'the merged change could not be read.', 'retry.')));
    if (stop) throw stop;
    const commit = this.#commitTree(tree, [ours, other], message, why => `the commit failed, so nothing was pushed: ${why}.`);
    this.#must(['merge', '--ff-only', '--quiet', commit], failed, CLEAR_WAY);
    return this.#finish(commit, { merged: branch });
  }

  deleteMergedBranch({ branch }) {
    this.#checkBranch(branch);
    const bound = this.#remoteTip(this.#branch);
    const tip = this.#remoteTip(branch);
    if (!tip) throw new StoreError(`the store has no branch ${branch}.`, 'nothing to delete: an earlier run deleted it, or the name is wrong.');
    // GitHub decides "already merged": the branch tip must be the bound tip or behind it.
    if (!bound || !['identical', 'behind'].includes(this.#compare(bound, tip))) throw new StoreError(`${branch} has commits that are not in ${this.#branch}, so deleting it could lose the only copy.`, `merge it first with merge-branch --branch ${branch}.`);
    // The lease makes the delete hold only while the branch tip is still the one checked above; it
    // never forces an update.
    const asked = this.#git(['push', '--quiet', '--porcelain', `--force-with-lease=refs/heads/${branch}:${tip}`, 'origin', '--delete', `refs/heads/${branch}`], { timeout: 120000 });
    // The store says what became of it, whatever the push said.
    const left = this.#checkAfter(`the delete of ${branch} was sent`, 'the store branches could not be listed, so whether it is gone is not known', 'run the same store command again; it says when the store has no such branch.', () => this.#remoteTip(branch));
    if (left && asked.ok) throw new StoreError(`the read-back still lists ${branch} on the store.`, 'check the store on GitHub.');
    if (left) throw new StoreError(`the store did not delete ${branch}: ${left === tip ? readFailure(asked).reason : 'it moved meanwhile'}.`, 'fix what the reason names, if anything, then run the same store command again.');
    const deleted = (what, read) => this.#checkAfter(`${branch} is deleted from the store`, what, `check on GitHub that ${this.#branch} holds commit ${tip.slice(0, 7)}, the deleted branch's last one.`, read);
    const after = deleted('the store branches could not be listed', () => this.#remoteTip(this.#branch));
    if (!after || !['identical', 'behind'].includes(deleted('GitHub could not compare the store commits', () => this.#compare(after, tip)))) throw new StoreError(`the read-back on GitHub does not show ${tip.slice(0, 7)} inside ${this.#branch}.`, 'tell the owner now; GitHub may still hold the commit.');
    return { store: this.#store, branch: this.#branch, deleted: branch, tip, read_back: true };
  }

  #checkBranch(branch) {
    if (typeof branch !== 'string' || !BRANCH.test(branch) || branch.includes('..') || branch.endsWith('.lock')) throw new StoreError('--branch is not a plain branch name.', 'name the store branch.', 2);
    if (branch.toLowerCase() === this.#branch.toLowerCase()) throw new StoreError(`${branch} is the bound store branch itself.`, 'name another store branch.');
  }

  #exists(file) {
    try { this.#fs.lstatSync(path.join(this.#dir, ...file.split('/'))); return true; } catch { return false; }
  }

  // Whether the path exists and its real path stays inside the store checkout (no link leads out).
  #realInside(file) {
    try {
      const real = this.#fs.realpathSync.native(path.join(this.#dir, ...file.split('/')));
      const relative = path.relative(this.#dir, real);
      return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
    } catch { return false; }
  }
}

// ---- command line --------------------------------------------------------------------------------

const USAGE = `Usage: node repo/scripts/toolkit-store.cjs <${COMMANDS.join('|')}> --store <folder> [options] [--json]\n`;

function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (!COMMANDS.includes(command)) throw new StoreError(`unknown command ${JSON.stringify(command || '')}.`, 'see the usage line.', 2);
  const options = { command, json: false, paths: [] };
  const names = { '--store': 'store', '--repo-root': 'repoRoot', '--path': 'paths', '--message': 'message', '--from': 'from', '--to': 'to', '--branch': 'branch' };
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    if (arg === '--json') { options.json = true; continue; }
    const value = rest[index += 1];
    if (!VALUE_FLAGS[command].includes(arg) || value === undefined || value.startsWith('--')) throw new StoreError(`unknown or incomplete argument ${JSON.stringify(arg)} for ${command}.`, 'see the usage line.', 2);
    if (arg === '--path') options.paths.push(value);
    else if (options[names[arg]] !== undefined) throw new StoreError(`${arg} was given twice.`, 'give it once.', 2);
    else options[names[arg]] = value;
  }
  if (['save', 'move', 'merge-branch'].includes(command) && !MESSAGE.test(options.message || '')) throw new StoreError('--message is missing or not one plain line of at most 200 characters.', 'add --message "<what this saves>".', 2);
  if (command === 'save' && !options.paths.length) throw new StoreError('save needs at least one --path.', 'add --path <store path>.', 2);
  if (command === 'move' && (!options.from || !options.to)) throw new StoreError('move needs --from and --to.', 'add both.', 2);
  if (['merge-branch', 'delete-merged-branch'].includes(command) && !options.branch) throw new StoreError(`${command} needs --branch.`, 'add --branch <store branch>.', 2);
  return options;
}

function run(options, deps = {}) {
  const store = new EvidenceStore(deps);
  try {
    store.open({ store: options.store, repoRoot: options.repoRoot });
    if (LOCKED.has(options.command)) store.hold();
    switch (options.command) {
      case 'status': return store.status();
      case 'sync': return store.sync();
      case 'save': return store.save({ paths: options.paths, message: options.message });
      case 'move': return store.move({ from: options.from, to: options.to, message: options.message });
      case 'merge-branch': return store.mergeBranch({ branch: options.branch, message: options.message });
      default: return store.deleteMergedBranch({ branch: options.branch });
    }
  } finally { store.close(); }
}

function main(argv = process.argv.slice(2), deps = {}) {
  const out = deps.stdout || (text => process.stdout.write(text));
  const err = deps.stderr || (text => process.stderr.write(text));
  let options;
  try { options = parseArgs(argv); } catch (error) { err(`${error.message}\n${USAGE}`); return 2; }
  try {
    const result = run(options, { say: err, ...deps });
    out(options.json ? `${JSON.stringify({ command: options.command, ok: true, ...result }, null, 2)}\n`
      : `Done: ${options.command} ${Object.entries(result).map(([key, value]) => `${key}=${value}`).join(' ')}\n`);
    return 0;
  } catch (error) {
    if (!(error instanceof StoreError)) throw error;
    if (options.json) out(`${JSON.stringify({ command: options.command, ok: false, stopped: error.stopped, next: error.next }, null, 2)}\n`);
    else err(`${error.message}\n`);
    return error.exitCode;
  }
}

if (require.main === module) process.exitCode = main();

module.exports = Object.freeze({ COMMANDS, VALUE_FLAGS, PLAIN_CONFIG, EvidenceStore, StoreError, mergedStoreBinding, parseArgs, storePath, main });
