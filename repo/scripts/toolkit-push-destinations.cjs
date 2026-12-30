'use strict';

// Where a git push goes. For the merge hold (toolkit-merge-hold.cjs): whether a push reaches a default
// branch, read from its words as git reads them, the repository, and every remote and address git would
// push to. It reads local git files and, only where they are not plain, asks git for its settings and
// push list. For the Toolkit commands that push: whether a remote group could redirect or repeat that
// push. It pushes nothing and reads no network.

const fs = require('node:fs');
const path = require('node:path');
const bindingCache = require('./toolkit-governance-binding.cjs');
const { validateRemoteIdentity, repositoryIdForCanonicalRemote } = require('./toolkit-repository-identity.cjs');
const { absoluteShellPath, assignmentOf, folderWord, githubSlug, shellPath } = require('./toolkit-shell-call.cjs');
const { unreadPlace } = require('./toolkit-shell-piped.cjs');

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

// git push's long options that need a value, which may be the next word, and all its others. --signed and
// --force-with-lease take one only after `=`.
const VALUE_OPTIONS = ['repo', 'receive-pack', 'exec', 'push-option', 'recurse-submodules'];
const PLAIN_OPTIONS = ['verbose', 'quiet', 'all', 'branches', 'mirror', 'delete', 'tags', 'dry-run', 'porcelain', 'force', 'force-with-lease', 'force-if-includes',
  'thin', 'set-upstream', 'progress', 'prune', 'verify', 'follow-tags', 'signed', 'atomic', 'ipv4', 'ipv6'];
// The option a long one's letters name: git takes any start that fits only one. null: git refuses it.
function optionNamed(letters) {
  const names = [...VALUE_OPTIONS, ...PLAIN_OPTIONS];
  if (names.includes(letters)) return letters;
  const fits = names.filter(name => name.startsWith(letters));
  return fits.length === 1 ? fits[0] : null;
}

// The words after `git push` as git reads them: { remote, refspecs, everything }. `remote` is the one
// named, by its place or else by the last --repo, or null; `everything` is --all, --branches or --mirror.
function readPush(args) {
  const words = [];
  let repo = null;
  let everything = false;
  for (let at = 0; at < args.length; at += 1) {
    const word = args[at];
    if (word === '--') { words.push(...args.slice(at + 1)); break; }
    if (!word.startsWith('-') || word === '-') { words.push(word); continue; }
    if (!word.startsWith('--')) {
      // Short options share one word; -o's value is the rest of it, else the next word.
      const option = word.indexOf('o', 1);
      if (option !== -1 && option === word.length - 1) at += 1;
      continue;
    }
    const equals = word.indexOf('=');
    const letters = word.slice(2, equals === -1 ? undefined : equals);
    const unset = letters.startsWith('no-');
    const name = optionNamed(unset ? letters.slice(3) : letters);
    if (unset) { if (name === 'repo') repo = null; continue; }
    if (['all', 'branches', 'mirror'].includes(name)) everything = true;
    if (!VALUE_OPTIONS.includes(name)) continue;
    const value = equals === -1 ? args[at += 1] : word.slice(equals + 1).replace(/^(['"])(.*)\1$/s, '$2');
    if (name === 'repo') repo = value || null;
  }
  return { remote: words[0] || repo, refspecs: words.slice(1), everything };
}

const COMMON_DEFAULTS = ['main', 'master'];

// The default branch of `remote` as this repository last saw it, or null.
function knownDefault(dirs, remote) {
  if (!REMOTE_NAME.test(remote)) return null;
  let head = null;
  try { head = (/^ref:\s*refs\/remotes\/[^/]+\/(.+)$/m.exec(fs.readFileSync(path.join(dirs.common, 'refs', 'remotes', remote, 'HEAD'), 'utf8')) || [])[1] || null; } catch { head = null; }
  return head || COMMON_DEFAULTS.find(name => hasRef(dirs.common, `refs/remotes/${remote}/${name}`)) || null;
}

// Every branch a remote this repository knows no default of may have as one: the common names and the
// defaults of the remotes it does know. None when it never fetched anything, since a new repository's
// first push makes the default branch.
function possibleDefaults(dirs) {
  const list = folder => { try { return fs.readdirSync(folder, { withFileTypes: true }); } catch { return []; } };
  // A remote whose refs are gone can leave its empty folder behind.
  const holdsRef = (folder, entry) => !entry.isDirectory() || list(path.join(folder, entry.name)).some(below => holdsRef(path.join(folder, entry.name), below));
  const kept = path.join(dirs.common, 'refs', 'remotes');
  const remotes = list(kept).filter(entry => holdsRef(kept, entry)).map(entry => entry.name);
  const packed = () => { try { return fs.readFileSync(path.join(dirs.common, 'packed-refs'), 'utf8').includes(' refs/remotes/'); } catch { return false; } };
  // A fetch from an empty repository leaves FETCH_HEAD empty.
  const fetched = folder => { try { return fs.statSync(path.join(folder, 'FETCH_HEAD')).size > 0; } catch { return false; } };
  if (!remotes.length && !packed() && !fetched(dirs.gitDir) && !fetched(dirs.common)) return [];
  return [...new Set([...COMMON_DEFAULTS, ...remotes.map(remote => knownDefault(dirs, remote)).filter(Boolean)])];
}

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
  return { default: knownDefault(dirs, remote), current, root, dirs };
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

  // The remotes a push that names none is judged against: the one git picks (its settings, else the only
  // remote, else origin), and origin where there is one. Judging origin too is stricter than git.
  #unnamed({ dirs, current }) {
    const entries = this.#settingsOf(dirs);
    if (!entries) return ['origin'];
    const last = (section, subsection, key) => entries.findLast(entry => entry.section === section && entry.subsection === subsection && entry.key === key)?.value;
    const remotes = new Set(entries.filter(entry => entry.section === 'remote' && entry.subsection !== null).map(entry => entry.subsection));
    const picked = last('branch', current, 'pushremote') || last('remote', null, 'pushdefault') || last('branch', current, 'remote') || (remotes.size === 1 ? [...remotes][0] : 'origin');
    return [...new Set([...(remotes.has('origin') || this.#group(dirs, 'origin') ? ['origin'] : []), picked])];
  }

  // The names in the remote group (`remotes.<name>`) called `name`, or null when there is none. One that differs only in letter case names nothing that can be followed.
  #group(dirs, name) {
    const called = ({ subsection, key }) => [subsection, key].filter(part => part !== null).join('.');
    const entries = (this.#settingsOf(dirs) || []).filter(entry => entry.section === 'remotes' && called(entry).toLowerCase() === name.toLowerCase());
    return entries.length ? entries.filter(entry => called(entry) === name).flatMap(entry => (entry.value || '').split(/\s+/).filter(Boolean)) : null;
  }

  // Every remote git may push to for `name`, as { name, lost }: itself, or each member of the group it
  // names, whose members may be groups too. A remote with the group's own name counts as well, since git
  // before 2.55 pushes to it and not to the group. A group with no member to follow, or reached twice (one
  // that names itself never ends), is `lost`: where its push goes cannot be told.
  #members(target, name, followed = new Set()) {
    const group = this.#group(target.dirs, name);
    if (!group) return [{ name, lost: false }];
    if (!group.length || followed.has(name)) return [{ name, lost: true }];
    followed.add(name);
    const remote = this.#settingsOf(target.dirs).some(({ section, subsection, key }) => section === 'remote' && subsection === name && /^(?:push)?url$/.test(key));
    return [...(remote ? [{ name, lost: false }] : []), ...group.flatMap(member => this.#members(target, member, followed))];
  }

  // Every address git pushes to for the one `remote` (its name, or a URL or path), none when unreadable.
  #addressesOf({ dirs }, remote) {
    return this.#once(this.#addresses, `${dirs.gitDir}\0${remote}`, () => {
      const entries = this.#settingsOf(dirs);
      if (!entries) return [];
      const values = key => entries.filter(entry => entry.section === 'remote' && entry.subsection === remote && entry.key === key).map(entry => entry.value);
      const [pushUrls, urls] = [values('pushurl'), values('url')];
      if (entries.some(({ section, value }) => section === 'url' || (section === 'remote' && !value))) {
        return (this.#git(dirs, ['remote', 'get-url', '--push', '--all', remote]) || '').split('\n').filter(Boolean);
      }
      if (pushUrls.length || urls.length) return pushUrls.length ? pushUrls : urls;
      return REMOTE_NAME.test(remote) ? [] : [remote];
    });
  }

  // What the words `args` after `git push`, run in `folder` (or the git folder `gitDir`), do to default
  // branches: null when they reach none, or only those of evidence stores; else { branch, bound, unseen },
  // the first default branch reached, whether every one is in a store bound on this computer, and the
  // remote whose default is not known here, when `branch` only may be it.
  defaultPush(folder, gitDir, args) {
    const target = this.target(folder, 'origin', gitDir);
    if (!target) return null;
    const { remote, refspecs, everything } = readPush(args);
    const branchOf = spec => {
      const plain = spec.slice(spec.lastIndexOf(':') + 1).replace(/^\+/, '').replace(/^(?:refs\/)?heads\//, '');
      return plain === 'HEAD' || plain === '@' ? target.current : plain;
    };
    const pushed = refspecs.length ? refspecs.map(branchOf) : [target.current];
    const reached = branches => (everything ? branches[0] : branches.find(branch => pushed.includes(branch))) || null;
    // Most pushes name no branch that could be a default one, and end here with no settings read.
    const possible = possibleDefaults(target.dirs);
    if (!reached(possible)) return null;
    const hits = (remote ? [remote] : this.#unnamed(target)).flatMap(name => this.#members(target, name)).map(({ name, lost }) => {
      const known = knownDefault(target.dirs, name);
      const branch = reached(known ? [known] : possible);
      return { branch, unseen: known ? null : name, ...(branch && !lost ? this.stores(target, name) : { store: false, bound: false }) };
    }).filter(({ branch, store }) => branch && !store);
    if (!hits.length) return null;
    const real = hits.find(({ bound }) => !bound);
    return { branch: (real || hits[0]).branch, bound: !real, unseen: (real || hits[0]).unseen };
  }

  // { store, bound } for a push to the one remote `name`: whether every address git pushes to is an
  // evidence store, by its name (TRANSPORT-*) or, for origin, as the repository the governance state names
  // one (rule S1), and, when not, whether every one is a store bound on this computer.
  stores(target, name) {
    const own = () => this.#once(this.#stores, target.root, () => this.#evidenceStoreId(target.root));
    const isStore = url => /TRANSPORT-[^/\s]*?(?:\.git)?\/?$/i.test(url) || (name === 'origin' && target.root !== null && own() !== null && repositoryIdOf(url) === own());
    const urls = this.#addressesOf(target, name);
    const store = urls.length > 0 && urls.every(isStore);
    return { store, bound: !store && urls.length > 0 && urls.every(url => this.#boundStore(url)) };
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

// Where the moves of a call lead, for the folder its pushes run in. A place nobody can tell from the call alone is null, and a push from
// there is refused: a value the call does not set once to a plain text, a pattern, another user's folder, one under /dev or /proc, a link
// the call makes, and home where it sets HOME. `parts` are the words of each command of the call.
const CHANGES = /^(?:let|read|mapfile|readarray|getopts|unset|export|declare|typeset|local|printf|exec|for|select)$/;
const UNTOLD = /[$`*?[\]{}]|^~[^\\/]/;
const BUILT = /^([A-Za-z_]\w*)=(\$\{?[A-Za-z_]\w*\}?[\\/][^$`]*)$/;
// What the push check writes for a folder that the call makes itself, whose inside nobody can tell.
const NEW_PLACE = './.';
// A word that stands in quotes as a whole, with a pattern's signs in it (`cd "app/[id]"`): bash takes it as written, unless something in
// the call reads its words a second time.
const QUOTED = /(?<=\s)(["'])([^"'$`\\*?{}\n[]*\[[^"'$`\\*?{}\n]*)\1(?=$|[\s;&|)])/g;
const READS_AGAIN = /\b(?:eval|source|xargs|env|ssh|(?:ba|z|da|k)?sh)\b|\$[@*\d]|<[(<]|(?:^|[\s;&|])\.\s/;
const MOST_QUOTED = 32;
function quotedFolders(text) {
  if (READS_AGAIN.test(text)) return new Set();
  const rest = text.replace(QUOTED, '');
  return new Set([...text.matchAll(QUOTED)].slice(0, MOST_QUOTED).map(([, , word]) => word).filter(word => !rest.includes(word)));
}
const NAMES_MOVE = /=\W*(?:cd|pushd|popd|builtin|command)\b/;
class PushBearings {
  #shell; #changers; #built; #lists; #links; #functions; #ownHome; #quoted;
  constructor(parts, shell, text = '') {
    this.#shell = shell; this.#quoted = shell === 'posix' ? quotedFolders(text) : new Set();
    this.#changers = parts.filter(words => CHANGES.test(words[0]) || (/^[A-Za-z_]\w*\+?=/.test(words[0]) && (/=\(/.test(words[0]) || !(assignmentOf(words) || BUILT.test(words[0])))));
    this.#built = new Map(parts.map(words => (words.length === 1 && BUILT.exec(words[0])) || []).map(([, name, value]) => [name, value]));
    this.#lists = new Map(parts.filter(words => words[0] === 'for' && words[2] === 'in' && !words.slice(3).some(word => UNTOLD.test(word))).map(words => [words[1], words.slice(3)]));
    this.#links = new Set(parts.filter(words => /^(?:ln|mklink)$/i.test(words[0])).flatMap(words => words.slice(1).map(word => word.split(/[\\/]/).pop())));
    this.#functions = parts.some(words => words[0] === 'function' || words.some(word => /^\w+\(\)/.test(word)));
    this.#ownHome = parts.some(words => words.some(word => /^HOME=/.test(word))) || !this.#holds('HOME');
  }

  // Whether a command gives a move another name, so that no later folder can be told.
  static renames(words) { return words[0] === 'alias' && words.some(word => NAMES_MOVE.test(word)); }
  // Whether the call gives `name` no other value than one plain assignment, or none.
  #holds(name) { return !this.#changers.some(words => words.some(word => word.includes(name))); }
  // What `word` may stand for, its value read (`$W/x`), through the values that one holds.
  #places(word, variables, deep = 0) {
    const [value, name] = /^\$\{?([A-Za-z_]\w*)\}?(?=[\\/]|$)/.exec(word) ?? [];
    if (!value) return [/^\$[1-9]$/.test(word) && this.#functions ? '.' : folderWord(word, variables, this.#shell)];
    const rest = word.slice(value.length);
    if (this.#lists.has(name)) return this.#lists.get(name).map(one => one + rest);
    if (!this.#holds(name) || ['sh', 'ps'].some(kind => variables.get(`${kind}:${name}`)?.reassigned)) return [word];
    const read = this.#built.get(name) ?? folderWord(value, variables, this.#shell);
    return read === value || (read === NEW_PLACE && rest) || deep > 4 ? [word] : this.#places(read + rest, variables, deep + 1);
  }
  // The folders that a move to `word` leads to from each of `roots`, with the values `variables`.
  leads(word, roots, variables) {
    return this.#places(word, variables).flatMap(place => roots.map(root => {
      const full = absoluteShellPath(place);
      if ((UNTOLD.test(place) && !this.#quoted.has(word)) || (this.#ownHome && place.startsWith('~')) || (root === null && !full) || place.split(/[\\/]/).some(part => this.#links.has(part))) return null;
      const written = [...(full ? [] : [root]), place].join('/').replace(/\\/g, '/').replace(/^([A-Za-z]):/, '/$1');
      return this.#shell !== 'powershell' && (unreadPlace(written) || /^\/+(?:dev|proc)(?:$|\/(?!cygdrive\/))/.test(written)) ? null : shellPath(root || process.cwd(), place);
    }));
  }
}

module.exports = Object.freeze({ NEW_PLACE, PushBearings, PushDestinations, SETTING_NAMES, gitDirs, remoteGroupRefusal });
