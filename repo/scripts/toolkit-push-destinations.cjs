'use strict';

// Where a git push goes. For the merge hold (toolkit-merge-hold.cjs): the repository, its default and
// current branch, and every address git would push to. It reads local git files and, only where they are
// not plain, asks git for its settings and push list. For the Toolkit commands that push: whether a
// remote group could redirect or repeat that push. It pushes nothing and reads no network.

const fs = require('node:fs');
const path = require('node:path');
const bindingCache = require('./toolkit-governance-binding.cjs');
const { validateRemoteIdentity, repositoryIdForCanonicalRemote } = require('./toolkit-repository-identity.cjs');
const { githubSlug } = require('./toolkit-shell-call.cjs');

// { gitDir, common } for a repository's git folder `dotGit` (a folder, or a file pointing at one),
// common being a worktree's shared folder; null when it cannot be read.
function gitDirsAt(dotGit) {
  let gitDir = dotGit;
  try {
    if (fs.statSync(dotGit).isFile()) {
      const line = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dotGit, 'utf8'));
      if (!line) return null;
      gitDir = path.resolve(path.dirname(dotGit), line[1].trim());
    }
  } catch { return null; }
  let common = gitDir;
  try { common = path.resolve(gitDir, fs.readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim()); } catch { /* not a worktree */ }
  return { gitDir, common };
}

function gitDirs(root) { return gitDirsAt(path.join(root, '.git')); }

function hasRef(common, ref) {
  if (fs.existsSync(path.join(common, ...ref.split('/')))) return true;
  try { return fs.readFileSync(path.join(common, 'packed-refs'), 'utf8').split('\n').some(line => line.endsWith(` ${ref}`)); } catch { return false; }
}

const REMOTE_NAME = /^[A-Za-z0-9._-]+$/;

// { default, current, root, dirs } for a push from `cwd` to `remote`, or null outside a repository.
// `gitDir` (from --git-dir or GIT_DIR) names the repository's git folder itself, in place of the one
// `cwd` is in, which `findGitRoot` finds.
function pushTarget(findGitRoot, cwd, remote, gitDir) {
  let root = null;
  let dirs;
  if (gitDir) {
    dirs = gitDirsAt(gitDir);
    if (dirs && path.basename(dirs.common) === '.git') root = path.dirname(dirs.common);
  } else {
    try { root = findGitRoot(cwd); } catch { root = null; }
    if (!root) return null;
    dirs = gitDirs(root);
  }
  if (!dirs) return null;
  let current = null;
  try { current = (/^ref:\s*refs\/heads\/(.+)$/m.exec(fs.readFileSync(path.join(dirs.gitDir, 'HEAD'), 'utf8')) || [])[1] || null; } catch { current = null; }
  const remoteName = REMOTE_NAME.test(remote) ? remote : null;
  let defaultBranch = null;
  if (remoteName) {
    try { defaultBranch = (/^ref:\s*refs\/remotes\/[^/]+\/(.+)$/m.exec(fs.readFileSync(path.join(dirs.common, 'refs', 'remotes', remoteName, 'HEAD'), 'utf8')) || [])[1] || null; } catch { defaultBranch = null; }
    if (!defaultBranch) defaultBranch = ['main', 'master'].find(name => hasRef(dirs.common, `refs/remotes/${remoteName}/${name}`)) || null;
  } else defaultBranch = ['main', 'master'].find(name => hasRef(dirs.common, `refs/remotes/origin/${name}`)) || null;
  return { default: defaultBranch, current, root, dirs };
}

function repositoryIdOf(url) {
  const remote = validateRemoteIdentity(url);
  return remote.valid ? repositoryIdForCanonicalRemote(remote.canonical) : null;
}

// Where the pushes of one tool call go. Each repository's settings and each remote's addresses are
// read once, so many pushes cost little more than one, and only for a push about to be refused.
//
// git pushes to every `pushurl` of a remote, else to every `url` (an empty value clears the ones before
// it), after `pushInsteadOf` and `insteadOf`. A plain config is read here with no git: every line
// placed, no include or worktree config, no URL rewrite, no remote setting without a value. For any
// other git gives its own list (`git remote get-url --push --all`). What git cannot read, or does not
// answer in time, is no address, so the refusal stays. git gets PUSH_GIT_MS for the whole command.
// Settings outside the repository's own files are the user's own and are read only where git is asked.
// `governance` is the governance state reader (toolkit-governance-state.cjs), passed in because what
// that module loads reaches the merge hold.
const PUSH_GIT_MS = 2 * bindingCache.GIT_TIMEOUT_MS;
class PushDestinations {
  #governance;
  #registryOptions;
  #targets = new Map();
  #settings = new Map();
  #addresses = new Map();
  #stores = new Map();
  #bound = null;
  #gitTime = PUSH_GIT_MS;
  // Whether git was needed and gave no answer (stopped at the time limit, or not started).
  unanswered = false;
  constructor(governance, registryOptions = {}) {
    this.#governance = governance;
    this.#registryOptions = registryOptions;
  }

  #once(map, key, read) {
    if (!map.has(key)) map.set(key, read());
    return map.get(key);
  }

  target(folder, remote, gitDir = null) {
    return this.#once(this.#targets, `${folder}\0${remote}\0${gitDir}`, () => pushTarget(this.#governance.findGitRoot, folder, remote, gitDir));
  }

  // git's output in this repository, or null when it refused or the command's time for git ran out.
  #git(dirs, args) {
    if (this.#gitTime <= 0) { this.unanswered = true; return null; }
    const began = globalThis.performance.now();
    const run = bindingCache.defaultRunGit(['--git-dir', dirs.gitDir, ...args], { cwd: dirs.common, timeout: Math.ceil(this.#gitTime) });
    this.#gitTime -= globalThis.performance.now() - began;
    if (run.status === null) this.unanswered = true;
    return run.status === 0 ? run.stdout.toString('utf8') : null;
  }

  // The repository's settings as entries, or null when they cannot be read.
  #settingsOf(dirs) {
    return this.#once(this.#settings, dirs.gitDir, () => {
      let entries;
      try { entries = this.#governance.placedConfig(fs.readFileSync(path.join(dirs.common, 'config'))); } catch { return null; }
      const elsewhere = ({ section, key }) => /^include(?:if)?$/.test(section) || (section === 'extensions' && key === 'worktreeconfig');
      if (entries && !entries.some(elsewhere)) return entries;
      const listed = this.#git(dirs, ['config', '--list', '-z']);
      return listed === null ? null : this.#governance.listedConfig(listed);
    });
  }

  // The remote git picks for a push that names none.
  #unnamed({ dirs, current }) {
    const last = (section, subsection, key) => this.#settingsOf(dirs)?.findLast(entry => entry.section === section && entry.subsection === subsection && entry.key === key)?.value;
    return last('branch', current, 'pushremote') || last('remote', null, 'pushdefault') || last('branch', current, 'remote') || 'origin';
  }

  // Every address git pushes to for `remote` (a remote's name, or a URL or path), none when unreadable.
  #addressesOf({ dirs }, remote) {
    return this.#once(this.#addresses, `${dirs.gitDir}\0${remote}`, () => {
      const entries = this.#settingsOf(dirs);
      // A remote group of this name (`remotes.<name>`) wins over a remote, and is not followed.
      const group = ({ section, subsection, key }) => section === 'remotes' && [subsection, key].filter(part => part !== null).join('.').toLowerCase() === remote.toLowerCase();
      if (!entries || entries.some(group)) return [];
      const values = key => entries.filter(entry => entry.section === 'remote' && entry.subsection === remote && entry.key === key).map(entry => entry.value);
      const [pushUrls, urls] = [values('pushurl'), values('url')];
      if (entries.some(({ section, value }) => section === 'url' || (section === 'remote' && !value))) {
        return (this.#git(dirs, ['remote', 'get-url', '--push', '--all', remote]) || '').split('\n').filter(Boolean);
      }
      if (pushUrls.length || urls.length) return pushUrls.length ? pushUrls : urls;
      return REMOTE_NAME.test(remote) ? [] : [remote];
    });
  }

  // { store, bound } for a push to `remote` (null when the command names none): whether every address
  // git pushes to is an evidence store, by its name (TRANSPORT-*) or, for origin, as the repository the
  // governance state names one (rule S1), and, when not, whether every one is a store bound on this computer.
  stores(target, remote) {
    const names = remote ? [remote] : [...new Set(['origin', this.#unnamed(target)])];
    const own = () => this.#once(this.#stores, target.root, () => this.#evidenceStoreId(target.root));
    const isStore = (name, url) => /TRANSPORT-[^/\s]*?(?:\.git)?\/?$/i.test(url) || (name === 'origin' && target.root !== null && own() !== null && repositoryIdOf(url) === own());
    const found = names.map(name => ({ name, urls: this.#addressesOf(target, name) }));
    const every = test => found.every(({ name, urls }) => urls.length > 0 && urls.every(url => test(name, url)));
    const store = every(isStore);
    return { store, bound: !store && every((name, url) => this.#boundStore(url)) };
  }

  // The repository ID of the checkout at `root` when the governance state names it an evidence store
  // (rule S1), else null. A state that cannot be read names none.
  #evidenceStoreId(root) {
    try { const state = this.#governance.governanceState(root, this.#registryOptions); return state.rule === 'S1' ? state.repository_id : null; } catch { return null; }
  }

  // Whether a remote URL is an evidence store an enabled binding cached on this computer names, at
  // any freshness (the attribution guard's reading). A cache that cannot be read names none.
  #boundStore(url) {
    const slug = githubSlug(url);
    if (!slug) return false;
    if (!this.#bound) try { this.#bound = this.#governance.evidenceStoreRepositories(this.#registryOptions).stores; } catch { this.#bound = new Set(); }
    return this.#bound.has(slug);
  }
}

// What git is asked before a Toolkit command pushes: the name of every setting it reads there, from the
// repository, the user, the computer, includes and the environment, one to a line.
const SETTING_NAMES = Object.freeze(['config', '--list', '--name-only']);

// Why a Toolkit command must not push to `origin` with these git settings (their names), as { stopped,
// next }, or null. Git reads a remote group (`remotes.<name>`) before the remote of that name and starts
// one new push for each member, so a group called `origin` sends the push elsewhere and, when it names
// itself, starts pushes without end.
function remoteGroupRefusal(names) {
  const groups = [...new Set(names.filter(name => name.toLowerCase().startsWith('remotes.')))];
  if (!groups.length) return null;
  return {
    stopped: `Git's settings have a remote group (${groups.slice(0, 5).join(', ')}), which could send this push elsewhere or repeat it without end, so nothing was pushed.`,
    next: 'remove that setting, then retry; `git config --show-origin --get-regexp ^remotes` names the file it is in.',
  };
}

module.exports = Object.freeze({ PushDestinations, SETTING_NAMES, gitDirs, remoteGroupRefusal });
