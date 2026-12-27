'use strict';

// A test file that loads support/git-answers-kept.cjs asks git once about a commit named by its whole id. The failure this
// prevents: an answer kept where git would by then say something else, so that a test passes on what is no longer so.
const assert = require('node:assert/strict');
const children = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const straight = children.spawnSync;
let starts = 0;
children.spawnSync = (...call) => { starts += 1; return straight(...call); };
require('./support/git-answers-kept.cjs');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-answers-kept-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
// Else a commit's age is told in seconds, and two honest answers differ on a slow computer.
const LONG_AGO = '2020-01-01T12:00:00Z';
const options = { cwd: root, encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_CONFIG_GLOBAL: '', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: LONG_AGO, GIT_COMMITTER_DATE: LONG_AGO, GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com' } };
const git = (...args) => { const result = straight('git', args, options); assert.equal(result.status, 0, result.stderr); return result.stdout.trim(); };
let count = 0;
const commit = () => { fs.writeFileSync(path.join(root, 'a.txt'), `${count += 1}\n`); git('add', '.'); git('commit', '-qm', `work ${count}`); return git('rev-parse', 'HEAD'); };
git('init', '-q', '-b', 'main');
const [one, two] = [commit(), commit()];
const ask = (args, more = {}) => { const before = starts; const { status, stdout } = children.spawnSync('git', args, { ...options, ...more }); return { status, stdout, starts: starts - before }; };

const LASTS = [
  ['a file at a commit', ['show', `${one}:a.txt`]],
  ['the parent of a commit', ['rev-parse', `${two}^`]],
  ['a range between two commits', ['rev-list', `${one}..${two}`]],
  ['what two commits differ in', ['diff', '--name-only', one, two]],
  ['objects by id, read as input', ['cat-file', '--batch'], { input: `${one}\n${two}\n` }],
  ['the message of a commit', ['log', '-1', '--format=%B', two]],
  ['the kind of an object', ['cat-file', 'commit', one]],
  ['the files of the tree of a parent', ['ls-tree', '-r', '--name-only', `${two}^1^{tree}`]],
  ['what changed since two commits parted', ['diff', '--name-only', `${one}...${two}`]],
  ['every best common ancestor of two commits', ['--no-replace-objects', 'merge-base', '--all', one, two]],
  ['whether a commit is an ancestor of another, when it is', ['merge-base', '--is-ancestor', one, two]],
  ['the files a commit has at a path', ['ls-tree', '-z', '--name-only', one, 'a.txt']],
  ['the sizes of those files, their names as they are', ['-c', 'core.quotePath=false', 'ls-tree', '-l', '-z', one, '--', 'a.txt']],
  ['the tree of a merge of two commits', ['merge-tree', '--write-tree', '--no-messages', one, two]],
  ['the message of a commit, shown alone', ['show', '-s', '--no-show-signature', '--format=%B', two]],
  ['ids, parents and messages of a range', ['log', '--first-parent', '--format=%x01%H %P%x09%s', `${one}..${two}`]],
];
for (const [name, args, more] of LASTS) {
  test(`git is asked once: ${name}`, () => {
    const first = ask(args, more);
    const again = ask(args, more);
    assert.deepEqual([first.status, first.starts, again.starts], [0, 1, 0]);
    assert.equal(again.stdout, first.stdout);
  });
}

test('the same words in another folder, with other options or other input are another question', () => {
  const other = path.join(root, 'sub');
  fs.mkdirSync(other, { recursive: true });
  ask(['rev-parse', one]);
  assert.equal(ask(['rev-parse', one], { cwd: other }).starts, 1);
  assert.equal(ask(['rev-parse', one], { encoding: 'latin1' }).starts, 1);
  ask(['cat-file', '--batch-check'], { input: `${one}\n` });
  assert.equal(ask(['cat-file', '--batch-check'], { input: `${two}\n` }).starts, 1);
});

// The id a file of these words has, before and after git holds it.
const idOf = words => straight('git', ['hash-object', '--stdin'], { ...options, input: words }).stdout.trim();
const made = words => straight('git', ['hash-object', '-w', '--stdin'], { ...options, input: words });

// Each: a question whose answer the next commit, edit or branch changes. It is asked, that happens, and it is asked again.
const CHANGES = [
  ['a branch by name', () => ['rev-parse', 'main'], commit],
  ['the checked-out commit', () => ['log', '--format=%H', 'HEAD'], commit],
  ['a file on a branch', () => ['show', 'main:a.txt'], commit],
  ['a range that ends at a branch', () => ['rev-list', `${one}..main`], commit],
  ['a range with no end, which is the checked-out commit', () => ['rev-list', `${one}..`], commit],
  ['a commit against the folder', () => ['diff', '--name-only', git('rev-parse', 'HEAD')], () => fs.writeFileSync(path.join(root, 'a.txt'), 'edited\n')],
  ['a commit against the index', () => ['diff', '--cached', git('rev-parse', 'HEAD')], () => { fs.writeFileSync(path.join(root, 'a.txt'), 'staged\n'); git('add', '.'); }],
  ['commits on no branch', () => ['rev-list', two, '--not', '--exclude=main', '--branches'], () => git('branch', 'other', two)],
  ['all branches, beside a commit', () => ['log', '--format=%H', '--all', one], commit],
  ['the names of a commit', () => ['log', '-1', '--format=%s', '--decorate', '--oneline', two], () => git('branch', 'named', two)],
  ['a branch, read as input', () => ['cat-file', '--batch-check'], commit, { input: 'main\n' }],
  ['a short id', () => ['rev-parse', '--symbolic-full-name', 'main', one.slice(0, 7)], commit],
  ['the names of a commit, asked for in the format', () => ['log', '-1', '--format=%D', two], () => git('branch', 'in-format', two)],
  ['the names of a commit, asked for with pretty', () => ['show', '-s', '--pretty=%d', two], () => git('branch', 'in-pretty', two)],
  ['branches that match, by a flag', () => ['rev-parse', '--symbolic', '--branches=match*', two], () => git('branch', 'match-1', two)],
  ['commits named on standard input beside one named here', () => ['rev-list', '--stdin', two], commit, { input: 'main\n' }],
  ['notes on a commit', () => ['log', '-1', '--format=%N', two], () => git('notes', 'add', '-f', '-m', 'a note', two)],
  ['notes on a commit, shown without a format', () => ['show', '-s', two], () => git('notes', 'add', '-f', '-m', 'shown note', two)],
  ['notes on a commit, in a named format', () => ['log', '-1', '--format=medium', two], () => git('notes', 'add', '-f', '-m', 'medium note', two)],
  ['a range from the parent of a commit to a branch', () => ['rev-list', `${two}^..main`], commit],
  ['what changed from the parent of a commit to the checked-out one', () => ['diff', '--name-only', `${two}^...HEAD`], () => { fs.writeFileSync(path.join(root, 'b.txt'), 'b'); commit(); }],
  ['a commit and all its parents but one, with a branch behind it', () => ['rev-list', `${two}^{}..main`], commit],
  ['an object that is not there yet', () => ['cat-file', '--batch-check'], () => made('one'), { input: `${idOf('one')}\n` }],
  ['an object that is not there yet, beside one that is, read as bytes', () => ['cat-file', '--batch'], () => made('two'), { input: `${one}\n${idOf('two')}\n`, encoding: undefined }],
  ['how long ago a commit was made', () => ['log', '-1', '--format=%cr', two], () => {}],
  ['how long ago a commit was written', () => ['log', '-1', '--format=%H %ar', two], () => {}],
  ['a date that says today', () => ['log', '-1', '--format=%ch', two], () => {}],
  ['a date by a flag that counts from now', () => ['log', '-1', '--date=relative', '--format=%cd', two], () => {}],
  ['the names of a commit, on a line of their own', () => ['log', '-1', '--format=%+d', two], () => git('branch', 'own-line', two)],
  ['the name of who made it, as a file of the folder has it', () => ['log', '-1', '--format=%aN', two], () => fs.writeFileSync(path.join(root, '.mailmap'), 'Other <test@example.com>\n')],
  ['a shortened id', () => ['log', '-1', '--format=%h', two], () => git('config', 'core.abbrev', '12')],
  ['a shortened id, by a flag', () => ['rev-parse', '--short', two], () => git('config', 'core.abbrev', '14')],
  ['only the commits that have a name', () => ['rev-list', '--simplify-by-decoration', git('rev-parse', 'HEAD')], () => { git('branch', 'named-later', two); }],
  ['where the repository is, beside a commit', () => ['rev-parse', '--is-inside-work-tree', two], () => {}],
  ['the text of a change, which an attributes file rules', () => ['diff', one, two], () => fs.writeFileSync(path.join(root, '.gitattributes'), '*.txt binary\n')],
  ['the checked-out commit, while a commit is on standard input', () => ['log', '--format=%H'], commit, { input: `${two}\n` }],
  ['a commit against the folder, while a commit is on standard input', () => { const now = commit(); fs.writeFileSync(path.join(root, 'a.txt'), 'edited again\n'); return ['diff', '--name-only', now]; }, () => git('checkout', '--', 'a.txt'), { input: `${two}\n` }],
  ['the files of a branch at a path', () => ['ls-tree', '--name-only', '-l', 'main', 'a.txt'], commit],
  ['the common ancestor of a commit and a branch', () => ['merge-base', '--all', git('rev-parse', 'HEAD'), 'main'], commit],
  ['a commit on all branches, beside another', () => ['rev-list', '--all', one], commit],
  ['a merge of a commit and a branch', () => ['merge-tree', '--write-tree', '--no-messages', one, 'main'], commit],
  ['a file whose name a setting shows, with another setting before the command', () => ['-c', `user.name=${count}`, 'rev-parse', two], () => {}],
  ['the folder a question is asked from', () => ['rev-parse', '--abbrev-ref', '--show-toplevel', 'HEAD'], () => git('checkout', '-qb', 'moved')],
];
for (const [name, args, change, more] of CHANGES) {
  test(`git is asked each time: ${name}`, () => {
    const words = args();
    ask(words, more);
    change();
    const now = straight('git', words, { ...options, ...more });
    const again = ask(words, more);
    assert.deepEqual([again.status, again.stdout, again.starts], [now.status, now.stdout, 1], words.join(' '));
  });
}

for (const [name, here, gone] of [
  ['folder', () => process.chdir(root), () => process.chdir(os.tmpdir())],
  ['settings', () => { process.env.GIT_DIR = path.join(root, '.git'); }, () => { process.env.GIT_DIR = path.join(root, 'none'); }],
]) {
  test(`a question that names no ${name} is another one once this program changed its own`, (t) => {
    const from = process.cwd();
    t.after(() => { process.chdir(from); delete process.env.GIT_DIR; });
    const bare = () => ask(['show', `${one}:a.txt`], { cwd: undefined, env: undefined }).status;
    here();
    assert.equal(bare(), 0);
    gone();
    assert.equal(bare(), 128);
  });
}

test('a failure and an answer without words are asked again', () => {
  const missing = '0'.repeat(40);
  for (const args of [['cat-file', '-e', one], ['merge-base', '--is-ancestor', two, one], ['ls-tree', '-z', one, 'none/'], ['show', missing]]) {
    ask(args);
    assert.equal(ask(args).starts, 1, args.join(' '));
  }
});
