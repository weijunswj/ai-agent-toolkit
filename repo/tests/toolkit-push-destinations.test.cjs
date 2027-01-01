'use strict';

// A push to a real repository's default branch is read as one however its remote is named, chosen or
// spelled, and a push that reaches only evidence stores still passes. Failure it guards: the review of
// pull request 2159 found pushes the merge hold let through to a real `main`, because the remote had
// never been fetched, was a group, was chosen by an abbreviated option or by git's own default, or was
// taken for an option's value (#1983, `PR 2159 G2 L2`).
// The evidence for each case is git's own `push --dry-run` to local folders; only the first push to a new
// repository is made for real, to a folder of this test's own.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { quietGit } = require('./support/quiet-git.cjs');
const { removeTempFolder } = require('./support/remove-temp-folder.cjs');

require('./support/broken-hold-agrees.cjs');
const hold = require('../scripts/toolkit-merge-hold.cjs');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-push-destinations-'));
test.after(() => removeTempFolder(root));
const environment = { ...process.env, GIT_CONFIG_GLOBAL: path.join(root, 'none'), GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
const git = (cwd, ...args) => spawnSync('git', args, { cwd, env: environment, encoding: 'utf8', windowsHide: true });
const run = (cwd, ...args) => { const done = git(cwd, ...args); assert.equal(done.status, 0, `git ${args.join(' ')}: ${done.stderr}`); };
const url = name => path.join(root, `${name}.git`).replace(/\\/g, '/');
const bare = name => { run(root, 'init', '-q', '--bare', '-b', 'main', url(name)); quietGit(url(name)); };
for (const name of ['real', 'other', 'TRANSPORT-a', 'TRANSPORT-b']) bare(name);

// The checkout every case starts from, made once: one commit on `main`.
const base = path.join(root, 'base');
run(root, 'init', '-q', '-b', 'main', base);
quietGit(base);
run(base, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', 'commit', '-q', '--allow-empty', '-m', 'base');
const commit = git(base, 'rev-parse', 'HEAD').stdout.trim();

// A copy of it on `branch` whose config holds `config`, and each remote in `fetched` fetched from a
// repository whose `main` is that commit.
let made = 0;
function checkout(config, { fetched = [], branch = 'main' } = {}) {
  const repo = path.join(root, `checkout-${made += 1}`);
  fs.cpSync(base, repo, { recursive: true });
  if (branch !== 'main') run(repo, 'switch', '-q', '-c', branch);
  for (const name of fetched) {
    const folder = path.join(repo, '.git', 'refs', 'remotes', name);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'main'), `${commit}\n`);
    fs.writeFileSync(path.join(folder, 'HEAD'), `ref: refs/remotes/${name}/main\n`);
  }
  fs.appendFileSync(path.join(repo, '.git', 'config'), config);
  return repo;
}
const remote = (name, at) => `[remote "${name}"]\n\turl = ${url(at)}\n`;
const decide = (repo, words) => hold.decide({ cwd: repo, tool_name: 'Bash', tool_input: { command: ['git', 'push', ...words].join(' ') } },
  { closureGuard: { checkPullRequest: () => ({ status: 'allowed' }) }, registryOptions: { home: root, userHome: root, stateDirectory: path.join(root, '.ai-agent-toolkit', 'user-state'), testOnly: true }, environment: {} })?.deny || '';
// The folders git says this push goes to. A git that cannot push to a group names none.
const goesTo = (repo, words) => [...git(repo, 'push', '--dry-run', '--porcelain', ...words).stdout.matchAll(/^To (.+)$/gm)].map(match => path.basename(match[1].trim(), '.git'));

const STORE_ORIGIN = remote('origin', 'TRANSPORT-a');
const REAL_UNFETCHED = { config: STORE_ORIGIN + remote('second', 'real'), fetched: ['origin'] };
// A push that names no branch needs one it follows, unless git is told to push the current one.
const CURRENT = '[push]\n\tdefault = current\n';
const NO_ORIGIN = { config: CURRENT + remote('upstream', 'real'), fetched: ['upstream'] };
const GROUP = { config: `${STORE_ORIGIN}${remote('second', 'real')}[remotes]\n\tall = origin second\n`, fetched: ['origin', 'second'], group: true };
const REFUSED = [
  ['a remote that was never fetched', REAL_UNFETCHED, ['second', 'main']],
  ['a remote that was never fetched, every branch', REAL_UNFETCHED, ['second', '--all']],
  ['a remote that was never fetched, the current branch', REAL_UNFETCHED, ['second']],
  ['a remote that was never fetched, the current branch as HEAD', REAL_UNFETCHED, ['second', 'HEAD']],
  ['an address, in a checkout with no origin', NO_ORIGIN, [url('real'), 'main']],
  ['a group that holds a real remote', GROUP, ['all', 'main']],
  ['a group of a group', { ...GROUP, config: `${GROUP.config}\touter = all\n` }, ['outer', 'main']],
  ['--repo cut short', REAL_UNFETCHED, ['--rep=second']],
  ['--repo cut short, its value apart', REAL_UNFETCHED, ['--rep', 'second']],
  ['--repo with no origin', NO_ORIGIN, ['--repo=upstream']],
  ['the only remote, with no origin', NO_ORIGIN, []],
  ['a push default, with no origin', { config: `${NO_ORIGIN.config}${remote('store', 'TRANSPORT-a')}[remote]\n\tpushDefault = upstream\n`, fetched: ['upstream'] }, []],
  ['--signed, which takes no separate value', { config: remote('origin', 'real'), fetched: ['origin'] }, ['--signed', 'origin', 'main'], { signs: true }],
  ['--recurse-submodules with its value apart', { config: remote('origin', 'real'), fetched: ['origin'] }, ['--recurse-submodules', 'check', 'origin', 'main']],
  ['--receive-pack cut short with its value apart', { config: remote('origin', 'real'), fetched: ['origin'] }, ['--receive', 'git-receive-pack', 'origin', 'main']],
  ['-o behind other short options', { config: remote('origin', 'real'), fetched: ['origin'] }, ['-vo', 'note', 'origin', 'main'], { options: true }],
  ['the branch as heads/main', { config: remote('origin', 'real'), fetched: ['origin'] }, ['origin', 'heads/main']],
  ['the branch as HEAD:heads/main', { config: remote('origin', 'real'), fetched: ['origin'], branch: 'work' }, ['origin', 'HEAD:heads/main']],
  ['--all cut short', { config: remote('origin', 'real'), fetched: ['origin'], branch: 'work' }, ['--al', 'origin']],
];
for (const [name, made, words, { signs, options } = {}] of REFUSED) {
  test(`refused: ${name}`, () => {
    const repo = checkout(made.config, made);
    const places = goesTo(repo, words);
    // git names no place when this one cannot push to groups, or the receiver takes no signature or option.
    if (!((made.group || signs || options) && !places.length)) assert.ok(places.includes('real'), `git pushes to the real repository: ${places}`);
    assert.match(decide(repo, words), /default branch `main`/);
  });
}

const STORES = { config: `${STORE_ORIGIN}${remote('second', 'TRANSPORT-b')}[remotes]\n\tall = origin second\n\tloop = loop origin\n`, fetched: ['origin'] };
const ALLOWED = [
  ['a store that was never fetched', STORES, ['second', 'main']],
  ['a group of stores', { ...STORES, group: true }, ['all', 'main']],
  ['a store with no origin, as the only remote', { config: CURRENT + remote('store', 'TRANSPORT-a'), fetched: ['store'] }, []],
  ['a store with no origin, by --repo cut short', { config: remote('store', 'TRANSPORT-a') + remote('upstream', 'real'), fetched: ['upstream'] }, ['--rep=store']],
  ['a store with no origin, as the push default', { config: `${remote('store', 'TRANSPORT-a')}${remote('upstream', 'real')}[remote]\n\tpushDefault = store\n`, fetched: ['upstream'] }, []],
  ['a signed store push', STORES, ['--signed', 'origin', 'main'], { signs: true }],
  ['another branch to a remote that was never fetched', { ...REAL_UNFETCHED, real: true }, ['second', 'HEAD:work']],
  ['a branch whose own name starts with heads/', { config: remote('origin', 'real'), fetched: ['origin'], branch: 'work', real: true }, ['origin', 'HEAD:refs/heads/heads/main']],
  ['another branch with no origin', { ...NO_ORIGIN, branch: 'work', real: true }, ['upstream', 'work']],
  // Nothing was ever fetched here, so there is no default branch yet: the first push of a new repository.
  ['the first push of a new repository', { config: remote('origin', 'real'), real: true }, ['-u', 'origin', 'main']],
];
for (const [name, made, words, { signs } = {}] of ALLOWED) {
  test(`allowed: ${name}`, () => {
    const repo = checkout(made.config, made);
    const places = goesTo(repo, words);
    if (!((made.group || signs) && !places.length)) assert.ok(places.length > 0, 'git would push');
    if (!made.real) assert.ok(places.every(place => place.startsWith('TRANSPORT-')), `git pushes only to stores: ${places}`);
    assert.equal(decide(repo, words), '');
  });
}

test('a repository that fetched from an address only is not new, and a group that names itself is refused', () => {
  const fetchedOnce = checkout(remote('origin', 'real'));
  const fetchHead = path.join(fetchedOnce, '.git', 'FETCH_HEAD');
  fs.writeFileSync(fetchHead, '');
  assert.equal(decide(fetchedOnce, ['origin', 'main']), '', 'a fetch from an empty repository leaves an empty file');
  fs.writeFileSync(fetchHead, `${commit}\t\tbranch 'main' of ${url('real')}\n`);
  assert.match(decide(fetchedOnce, ['origin', 'main']), /`main`.*does not know the default branch of `origin`/);
  assert.match(decide(checkout(STORES.config, STORES), ['loop', 'main']), /default branch `main`/);
});

// Failure it guards: the hold took a folder it could not place for one with no repository in it, so a push to a default branch
// after such a move was judged nowhere (#2366). OTHER is a folder with no repository.
const ASTRAY = ['cd OTHER; cd "$OLDPWD"', 'cd OTHER; cd "$X"', 'cd "$X" &&', 'cd OTHER; cd $(cat x)', 'cd OTHER; cd *', 'cd ../on*;', 'cd ../o[t]her;', 'cd $PWD/../other;', 'cd "\${X:-OTHER}";', 'cd ~-;', 'cd /usr; cd ../c/x', 'cd /tmp/a; cd ../../c', 'cd /proc/self/cwd', 'cd /proc/self/cwd/../a', 'cd /dev/fd/3', 'cd /dev/fd/0', 'cd /dev; cd fd/0', 'cd /usr/../c/x',
  'S=OTHER; let S=5; cd $S', 'S=OTHER; read -aS < x; cd $S', 'S=OTHER; exec {S}>x; cd $S', 'S=OTHER; S=$(cat x); cd "$S"', 'S=a; S=OTHER; cd $S', 'S=(OTHER); cd "\${S}"', 'printf -v S OTHER; cd $S', 'set -- OTHER; cd $1', 'export HOME=OTHER; cd ~', 'export HOME=OTHER; cd', 'HOME=OTHER; cd', 'HOME=OTHER cd', 'X=1; cd OTHER; for S in a/*; do cd $S; done',
  'ln -s OTHER l; cd l', 'ln -s OTHER l && cd l/x &&', 'alias g=cd; g OTHER', 'alias g=ls; g', '\\cd "$X"', 'X=1 cd "$Y"', 'if cd "$X"; then ls; fi', 'pushd "$X"', 'W=$(mktemp -d); cd "$W/x"', 'cd "$(git -C a rev-parse --show-toplevel)" &&',
  'cd "../o[t]her-folder"; cd a; cd ../o[t]her-folder', 'cd "../o[t]"her-folder', 'cd "../o[t]her-folder"; c""d ../o[t]her-folder', 'cd "../o[t]her-folder"; cd ""../o[t]her-folder""', 'bash -c "cd "../o[t]her-folder"";', 'eval cd "../o[t]her-folder"', 'eval "cd "../o[t]her-folder" "', 'W="../o[t]her-folder"; cd $W', 'set -- "../o[t]her-folder"; cd $1', 'cd "../o*"; cd ../o*'];
// What main let run before the folder rule read two facts, and must run still: the two everyday forms, a value that the call sets once to a
// plain text, a plain list, and what may move the folder in a file or a program that nobody reads.
const FOLLOWED = ['cd "app/[id]" &&', "cd 'app/[...slug]/x';", 'if [ -f x ]; then ls; fi; pushd "app/[id]";', 'git add "app/[id]/page.tsx" && git commit -m "Fix app/[id]" && cd "app/[id]" &&', 'cd -- "app/[id]" &&', 'cd "$(git rev-parse --show-toplevel)" &&', 'R=$(git rev-parse --show-toplevel); cd "$R" &&', 'cd $(git rev-parse --show-toplevel)/a;', 'W=$(mktemp -d); cd "$W" &&', 'W=$(mktemp -d -t x.XXX) && cd "$W" &&', 'W=$(pwd); cd a; cd "$W";', 'W=OTHER; cd "$W/a" &&', 'W=OTHER; V=$W/a; cd $V;', 'W=OTHER\ncd "$W"', 'for d in a b; do cd $d; ls; done;', 'ln -s one-name two-name; cd OTHER;', "trap 'rm -f x' EXIT;", 'g() { cd "$1"; }; g a;', 'cd "$HOME/a";', '. ./f;', 'cd OTHER; source f;', 'cd OTHER; $P sub;', 'cd a; cd -;', 'pushd a; popd;', 'cd /tmp;', 'mkdir n && cd n &&'];
test('red-first (#2366): a push after a move Toolkit cannot follow is refused, whatever it names', () => {
  const repo = checkout(remote('origin', 'real'), { fetched: ['origin'] }); const other = path.join(root, 'other-folder'); fs.mkdirSync(other, { recursive: true });
  const after = (cwd, move, push, tool = 'Bash') => hold.decide({ cwd, tool_name: tool, tool_input: { command: `${move.replaceAll('OTHER', other.replaceAll('\\', '/'))}\n${push}` } },
    { closureGuard: { checkPullRequest: () => ({ status: 'allowed' }) }, host: 'claude', registryOptions: { home: root, userHome: root, stateDirectory: path.join(root, '.ai-agent-toolkit', 'user-state'), testOnly: true }, environment: {} })?.deny || '';
  const ran = []; for (const move of ASTRAY) for (const push of ['git push origin main', 'git push', 'git push origin feature', 'git push -u origin HEAD']) for (const cwd of [repo, other]) if (!after(cwd, move, push)) ran.push(`${cwd === repo ? 'repository' : 'no repository'} | ${move} | ${push}`);
  // PowerShell reads a pattern in quotes too.
  if (!after(repo, 'cd "../o[t]her-folder"', 'git push origin feature', 'PowerShell')) ran.push('PowerShell, a pattern in quotes');
  assert.deepEqual(ran, []);
  // A push whose folder is known, and one that names its own, run as before.
  const held = []; for (const move of FOLLOWED) for (const push of ['git push origin feature', 'git push -u origin feature']) if (after(repo, move, push)) held.push(`${move} | ${push}`);
  for (const move of ['cd OTHER', 'cd OTHER; cd ../a', 'cd ../other-folder', 'S=OTHER; cd $S', 'S=OTHER; cd "$S"; ls', 'cd "$X"; cd OTHER', 'export A=1; cd ~', 'cd OTHER; read y < f; ls', 'for i in 1 2; do ls; done; cd OTHER']) if (after(repo, move, 'git push origin main')) held.push(move);
  if (after(repo, 'cd "$X"', 'git -C OTHER push origin main'.replace('OTHER', other.replaceAll('\\', '/')))) held.push('git -C');
  assert.deepEqual(held, []);
});

// Failure it guards: git 2.55 and later push to the group, an older one to the remote, so a group of stores
// hid the real repository an older git pushes to (review of pull request 2178, L3).
test('a name that is both a remote group and a remote is judged for both', () => {
  const both = (remoteAt, members) => checkout(`${remote('all', remoteAt)}${remote('first', 'TRANSPORT-a')}${remote('second', 'real')}[remotes]\n\tall = ${members}\n`, { fetched: ['all', 'first', 'second'] });
  assert.match(decide(both('real', 'first'), ['all', 'main']), /default branch `main`/, 'the remote is real, the group holds a store');
  assert.match(decide(both('TRANSPORT-b', 'first second'), ['all', 'main']), /default branch `main`/, 'the remote is a store, the group holds a real repository');
  assert.equal(decide(both('TRANSPORT-b', 'first'), ['all', 'main']), '', 'both reach only stores');
  assert.match(decide(both('TRANSPORT-b', 'all first'), ['all', 'main']), /default branch `main`/, 'a group that names itself never ends');
});

// Failure it guards: the refusal's only advice was `git remote set-head`, which cannot work on an empty
// repository, so its first push had no way forward (review of pull request 2178, L1).
test('the refusal of a first push to a new, empty second remote names a step that works there', () => {
  bare('fresh');
  const repo = checkout(`${remote('origin', 'real')}${remote('fresh', 'fresh')}\tfetch = +refs/heads/*:refs/remotes/fresh/*\n`, { fetched: ['origin'] });
  const refusal = decide(repo, ['fresh', 'main']);
  assert.match(refusal, /default branch `main`/);
  assert.notEqual(git(repo, 'remote', 'set-head', 'fresh', '--auto').status, 0, 'an empty repository has no default branch to read');
  const [, step] = /new, empty repository[^`]*`git push ([^`]+)`/.exec(refusal) || [];
  assert.ok(step, `the refusal names the step: ${refusal}`);
  const words = step.replace('<remote>', 'fresh').replace('<branch>', 'main').split(' ');
  assert.equal(decide(repo, words), '', 'the step itself is not refused');
  run(repo, 'push', '-q', ...words);
  // What GitHub does next: the first branch pushed is the default one, and the user renames it.
  const name = words[1].split(':')[1];
  run(root, '--git-dir', url('fresh'), 'symbolic-ref', 'HEAD', `refs/heads/${name}`);
  run(root, '--git-dir', url('fresh'), 'branch', '-m', name, 'main');
  run(repo, 'fetch', '-q', 'fresh');
  run(repo, 'remote', 'set-head', 'fresh', '--auto');
  assert.doesNotMatch(decide(repo, ['fresh', 'main']), /does not know/, 'its default branch is now known');
});
