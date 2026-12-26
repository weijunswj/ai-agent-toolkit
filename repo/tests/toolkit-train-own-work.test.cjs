'use strict';

// What a merge train changes itself, under an always-ask list (toolkit-train-owner.cjs OwnWork): every such file needs a
// review of the train, and only one that is really put back does not. The train check is asked directly here, over the
// facts the merge check reads, so many shapes of commit fit one file's time (the merge check's own answers:
// toolkit-owner-ask-landing.test.cjs).
// Red before: a commit's files were counted only up to the sixth, before the ones put back were left out, and a file
// counted as put back when it was as any earlier commit of the train had it, also one from before the default branch
// changed it. So a train could take out what the default branch had just got, and no one was asked. The second test's
// failure: an earlier text counted as put back whoever made it, so work made, put back and made again landed unasked.

const assert = require('node:assert/strict');
const test = require('node:test');

const { scene, commit, merge, clean } = require('./support/train-owner-scene.cjs');
const { LOGIN } = require('./support/own-account-github.cjs');
const { TrainOwner } = require('../scripts/toolkit-train-owner.cjs');
const eligible = require('../scripts/toolkit-auto-merge-eligible.cjs');
const finder = require('../scripts/toolkit-merge-train-finder.cjs');
const { AskList } = require('../../skills/github-program-reconciler/scripts/owner-ask.cjs');
const { OwnAccount } = require('../../skills/github-program-reconciler/scripts/own-account.cjs');

test.after(clean);

// Why the train at `s.head` asks, as the train check says it, or '' when it does not.
function own(s) {
  const listed = { list: AskList.of([{ words: 'Who can sign in', paths: ['auth/**'] }]), account: () => OwnAccount.of(LOGIN), always: [], reviews: () => finder, listedAt: eligible.listedAt };
  return new TrainOwner({ cwd: s.f.repo, base: s.main, repository: 'example/repo', transport: () => s.transport, listed })
    .asks({ number: 50, title: 'Merge train', body: s.body, user: { login: LOGIN, type: 'User' } }, s.head).lines.join('; ');
}

// The train, with what makes one more commit on it: `on(from, make)`, and `drop` the files it takes out.
function train() {
  const start = scene('asking');
  const { f } = start;
  const on = (from, make) => {
    f.git('switch', '--quiet', '--detach', from);
    make();
    f.git('add', '--all');
    f.git('commit', '--quiet', '--allow-empty', '-m', 'work');
    const made = f.git('rev-parse', 'HEAD');
    f.git('switch', '--quiet', 'main');
    return made;
  };
  // Member `pr`, whose head on `from` changes `files`, boarded on `train`.
  const board = (pr, from, files, train) => {
    start.heads[pr] = commit(f, from, files);
    return on(train, () => f.git('merge', '--quiet', '--no-ff', '-m', `Merge train: board #${pr} at ${start.heads[pr].slice(0, 12)}`, start.heads[pr]));
  };
  return { ...start, on, board, drop: (...files) => () => files.forEach(file => f.git('rm', '--quiet', file)) };
}
// The `shapes` ({ name: [head, what it must say or null for nothing, the default branch's commit] }) that say otherwise.
function wrong(shapes) {
  return Object.entries(shapes).flatMap(([name, [head, asks, main]]) => {
    const s = Object.assign(scene('asking'), { reviewer: LOGIN, head });
    if (main) s.main = main;
    const said = own(s);
    return (said === '') !== (asks === null) || (asks && !asks.test(said)) ? [`${name}: ${said || 'silent'}`] : [];
  });
}

test('every file a train changes itself counts, however many it put back, and so does one it takes away from the default branch', () => {
  const { f, built, on, board, drop } = train();
  const six = Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map(n => [`own-${n}.js`, 'x\n']));
  const ahead = commit(f, 'main', { 'other.js': 'main moved\n', 'second.js': 'main moved\n' });
  const further = commit(f, ahead, { 'other.js': 'main moved again\n' });
  const caughtUp = merge(f, built, ahead);
  const dropped = on(caughtUp, drop('other.js'));
  const inMerge = on(built, () => { f.git('merge', '--quiet', '--no-ff', '--no-commit', ahead); f.git('rm', '--quiet', '-f', 'other.js'); });
  const ours = on(built, () => f.git('merge', '--quiet', '-s', 'ours', '-m', 'Catch up', ahead));
  const added = commit(f, built, six);
  const mixed = on(added, () => { drop(...Object.keys(six))(); f.write('z.js', 'x\n'); });
  const many = commit(f, built, Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map(n => [`many-${n}.js`, 'x\n'])));
  // A third member, #3, that changes two files.
  const two = board(3, 'main', { 'two-a.js': 'x\n', 'two-b.js': 'x\n' }, built);
  const undo = from => on(from, () => f.git('revert', '--no-commit', '-m', '1', f.git('log', '--first-parent', '--format=%H', '--grep=board #1 ', built)));
  const both = on(commit(f, built, { 'b.js': 'edited\n' }), () => { f.write('b.js', 'change 1\n'); f.write('y.js', 'x\n'); });
  const shapes = {
    'seven files put back and one added': [mixed, /changes z\.js outside its members/],
    'seven files added': [many, /changes many-1\.js, many-2\.js, many-3\.js, many-4\.js, many-5\.js and 2 more outside its members/],
    'a member\'s file put back and one added': [both, /changes y\.js outside its members/],
    'a catch-up merge that drops a file the default branch just got': [inMerge, /changes other\.js outside its members/, ahead],
    'a catch-up that takes nothing of the default branch\'s': [ours, /changes other\.js, second\.js outside its members/, ahead],
    'a clean catch-up, then a commit that takes the file out again': [dropped, /changes other\.js outside its members/, ahead],
    'the older text of a file the default branch changed again': [on(merge(f, caughtUp, further), () => f.write('other.js', 'main moved\n')), /changes other\.js outside its members/, further],
    'half of a member taken off': [on(two, drop('two-a.js')), /changes two-a\.js outside its members/],
    // Controls: nothing of the train's own lands.
    'a clean catch-up': [caughtUp, null, ahead],
    'seven files added and all put back': [on(added, drop(...Object.keys(six))), null],
    'the file taken out and put back as the default branch has it': [on(dropped, () => f.write('other.js', 'main moved\n')), null, ahead],
    'a member taken off whole': [undo(built), null],
    'both files of a member taken off': [on(two, drop('two-a.js', 'two-b.js')), null],
    'a member taken off whole, then a clean catch-up': [merge(f, undo(built), ahead), null, ahead],
    'a clean catch-up, then a member taken off whole': [undo(caughtUp), null, ahead],
  };
  assert.deepEqual(wrong(shapes), []);
});

test('a train\'s own work that is put back and then made again counts, and only a text a member or the default branch gave is put back', () => {
  const { f, built, on, board, drop } = train();
  const files = (from, texts) => commit(f, from, texts);
  // One commit after another on `from`, each an object of texts or a function.
  const steps = (from, ...makes) => makes.reduce((at, make) => (typeof make === 'function' ? on(at, make) : files(at, make)), from);
  const revert = () => f.git('revert', '--no-commit', 'HEAD');
  const six = Object.fromEntries([1, 2, 3, 4, 5, 6].map(n => [`own-${n}.js`, 'x\n']));
  const member = { 'b.js': 'change 1\n' }, edited = { 'b.js': 'edited\n' };
  const two = board(3, 'main', { 'two-a.js': 'x\n', 'two-b.js': 'x\n' }, built);
  const ahead = commit(f, 'main', { 'other.js': 'main moved\n' });
  const caughtUp = merge(f, built, ahead);
  const off = steps(two, drop('two-a.js', 'two-b.js'));
  const editedIn = merge(f, built, commit(f, 'main', { 'side.js': 'x\n' }), edited, 'Merge by hand');
  const overwritten = board(4, 'main', { 'two-b.js': 'x\n', 'four.js': 'x\n' }, two);
  const shapes = {
    'a new file added, taken out and added again': [steps(built, { 'x.js': 'x\n' }, drop('x.js'), { 'x.js': 'x\n' }), /changes x\.js outside its members/],
    'a fix, its revert and a revert of that': [steps(built, { 'x.js': 'x\n' }, revert, revert), /changes x\.js outside its members/],
    'the same on a member\'s own file': [steps(built, edited, revert, revert), /changes b\.js outside its members/],
    'the same with six files': [steps(built, six, revert, revert), /changes own-1\.js, .* and 1 more outside its members/],
    'made a third time': [steps(built, edited, member, edited, member, edited), /changes b\.js outside its members/],
    'its own text, another of its own, then the first again': [steps(built, edited, { 'b.js': 'other\n' }, edited), /changes b\.js outside its members/],
    'put back, a member boards, then made again': [steps(board(5, 'main', { 'five.js': 'x\n' }, steps(built, { 'x.js': 'x\n' }, drop('x.js'))), { 'x.js': 'x\n' }), /changes x\.js outside its members/],
    'put back, a clean catch-up, then made again': [steps(merge(f, steps(built, edited, member), ahead), edited), /changes b\.js outside its members/, ahead],
    'first made inside a merge': [steps(editedIn, member, edited), /changes b\.js outside its members/],
    'a file of the default branch taken out, put back and taken out again': [steps(caughtUp, drop('other.js'), { 'other.js': 'main moved\n' }, drop('other.js')), /changes other\.js outside its members/, ahead],
    'one of two files made again': [steps(built, { 'x.js': 'x\n', 'y.js': 'x\n' }, drop('x.js', 'y.js'), { 'y.js': 'x\n' }), /changes y\.js outside its members/],
    'half of a member brought back': [steps(off, { 'two-a.js': 'x\n' }), /changes two-a\.js outside its members/],
    // Controls: nothing of the train's own lands.
    'made and put back twice': [steps(built, edited, member, { 'b.js': 'other\n' }, member), null],
    'a new file made and put back twice': [steps(built, { 'x.js': 'x\n' }, drop('x.js'), { 'x.js': 'x\n' }, drop('x.js')), null],
    'a member taken off whole and brought back whole': [steps(off, revert), null],
    'brought back in two commits': [steps(off, { 'two-a.js': 'x\n' }, { 'two-b.js': 'x\n' }), null],
    'a member\'s file put back after another member changed its other file': [steps(overwritten, { 'two-a.js': 'edited\n' }, { 'two-a.js': 'x\n' }), null],
    'a member\'s file put back after a clean catch-up': [steps(merge(f, steps(built, edited), ahead), member), null, ahead],
    'a file of the default branch taken out twice and put back twice': [steps(caughtUp, drop('other.js'), { 'other.js': 'main moved\n' }, drop('other.js'), { 'other.js': 'main moved\n' }), null, ahead],
  };
  assert.deepEqual(wrong(shapes), []);
});
