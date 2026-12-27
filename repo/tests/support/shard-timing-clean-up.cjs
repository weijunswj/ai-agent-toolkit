'use strict';

// One clean-up of the shard timing run, and what somebody does in its temporary folder before or during it. Git is real,
// on a local repository; only GitHub's answers are faked.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { git } = require('./toolkit-local-bridge-fixture.cjs');
const { FakeGitHub, repository, run } = require('./shard-timing-github.cjs');

const OWN = 'of a person';
const lines = text => text.split(/\r?\n/).filter(Boolean);
const worktrees = () => lines(git(repository().repo, ['worktree', 'list', '--porcelain'])).filter(line => line.startsWith('worktree ')).map(line => line.slice(9));
const put = (...at) => { const file = path.join(...at); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, OWN); return file; };
// With a name of its own: a repository somebody just made has none where this computer's git has none.
const commitIn = (tree, message) => { git(tree, ['-c', 'user.name=Toolkit Test', '-c', 'user.email=toolkit-test@example.invalid', 'commit', '--quiet', '--allow-empty', '-m', message]); return git(tree, ['rev-parse', 'HEAD']); };
const back = (tree, to) => git(tree, ['checkout', '--quiet', '--detach', to]);
const locksIndex = tree => fs.writeFileSync(path.join(git(tree, ['rev-parse', '--absolute-git-dir']), 'index.lock'), '');

// One run that fails once its folder is made and measured, so all it has to do is clean up. `act` is what somebody does
// in the folder while the run reads its times, `late` what they do right after the run's last look at the folder
// (`meanwhile`: once its files are going, right before the folder `repo/tests` in it goes, or its last file) and `after`
// what a row puts right again once the run is over. A step of somebody that fails fails the row: the run would take it as
// a failure of its own.
let cases = 0;
function once({ act = () => {}, late = null, meanwhile = {}, after = () => {}, git: speak = (program, args, options) => spawnSync(program, args, options), settings = [] }) {
  const { repo } = repository();
  for (const [name, value] of settings) git(repo, ['config', name, value]);
  const had = worktrees();
  let tree; let looked = false; let asked = 0; let checks = 0;
  const wrong = [];
  const does = (step) => { try { step?.(tree); } catch (error) { wrong.push(error); throw error; } };
  const { rmdirSync } = fs;
  fs.rmdirSync = (at) => { if (tree && at === path.join(tree, 'repo', 'tests')) does(meanwhile.folder); return rmdirSync(at); };
  const github = new FakeGitHub({
    headSha: (0xace0000 + (cases += 1)).toString(16).padEnd(40, '0'),
    fail: verb => (verb === 'pr list' && ++asked === 2 ? 'HTTP 502' : null),
    on: (verb) => { if (verb === 'run download') { tree = path.normalize(worktrees().find(one => !had.includes(one))); does(act); } },
  });
  const answer = run(github, { fixture: repository(), git: (program, args, options) => {
    const result = speak(program, args, options);
    if (args.includes('--no-optional-locks') && !looked) { looked = true; does(late); }
    if (args[0] === 'rev-list' && (checks += 1) === 3) does(meanwhile.last);
    return result;
  } });
  fs.rmdirSync = rmdirSync;
  for (const [name] of settings) git(repo, ['config', '--unset', name]);
  after(tree);
  if (wrong.length) throw wrong[0];
  assert.equal(answer.code, 2, answer.said + answer.errors);
  assert.ok(looked || !late, 'the run looked at the folder');
  return { ...answer, tree, stays: fs.existsSync(tree), known: worktrees().map(path.normalize).includes(tree) };
}
// What stays is looked at by the row, then goes, so each row starts alike.
const forced = ({ tree, known }) => { fs.rmSync(tree, { recursive: true, force: true }); if (known) git(repository().repo, ['worktree', 'remove', '--force', '--force', tree]); };
// The folder and each file of somebody in it stay, and the run says `why`; `whole`: with the run's own files.
const stays = (whole, why, files) => (one) => {
  assert.deepEqual([one.stays, one.known], [true, true], one.said);
  if (whole) assert.ok(fs.existsSync(path.join(one.tree, 'repo', 'tests', 'a.test.cjs')), 'nothing went');
  for (const file of files) assert.equal(fs.readFileSync(path.join(one.tree, file), 'utf8'), OWN);
  assert.match(one.said, why);
};
const keeps = (why, ...files) => stays(true, why, files);
const keepsRest = (why, ...files) => stays(false, why, files);
const goes = (one) => { assert.deepEqual([one.stays, one.known, fs.existsSync(path.dirname(one.tree))], [false, false, false], one.said); assert.doesNotMatch(one.said, /worktree|folder/); };
const MORE = /could not remove the temporary worktree \S+; it may remain \(it holds more than this run put there\)\. Once nobody needs it, remove it with git worktree remove --force\./;
const LATE = /could not remove the temporary worktree \S+; it may remain \(something changed in it while it was being removed\)\. Once nobody needs it, remove it with git worktree remove --force\./;
const LOCKED = /could not remove the temporary worktree \S+; it may remain \(it is a locked working tree[^)\n]*; git worktree unlock takes the lock off\)\. Once nobody needs it, remove it with git worktree remove --force\./;
const UNREAD = /which commits it was on could not be read/;
const LEFT = /commit [0-9a-f]{7}, which its Git record names, is not known to be on GitHub/;
const holds = message => (one) => {
  keeps(LEFT)(one);
  assert.ok(lines(git(one.tree, ['log', '--walk-reflogs', '--format=%s', 'HEAD'])).includes(message));
};
const ignore = (...names) => () => { fs.mkdirSync(path.join(repository().repo, '.git', 'info'), { recursive: true }); fs.writeFileSync(path.join(repository().repo, '.git', 'info', 'exclude'), `${names.join('\n')}\n`); };
const check = (how, right) => () => { const one = once(how); try { right(one); } finally { forced(one); ignore('')(); } };

module.exports = Object.freeze({ LATE, LEFT, LOCKED, MORE, OWN, UNREAD, back, check, commitIn, goes, holds, ignore, keeps, keepsRest, locksIndex, once, put, worktrees });
