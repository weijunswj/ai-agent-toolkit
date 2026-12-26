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
const options = { cwd: root, encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_CONFIG_GLOBAL: '', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com' } };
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

test('a failure and an answer without words are asked again', () => {
  const missing = '0'.repeat(40);
  for (const args of [['cat-file', '-e', one], ['merge-base', '--is-ancestor', two, one], ['show', missing]]) {
    ask(args);
    assert.equal(ask(args).starts, 1, args.join(' '));
  }
});
