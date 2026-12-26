'use strict';

// What a merge train changes itself, under an always-ask list (toolkit-train-owner.cjs OwnWork): every such file needs a
// review of the train, and only one that is really put back does not. The train check is asked directly here, over the
// facts the merge check reads, so many shapes of commit fit one file's time (the merge check's own answers:
// toolkit-owner-ask-landing.test.cjs).
// Red before: a commit's files were counted only up to the sixth, before the ones put back were left out, and a file
// counted as put back when it was as any earlier commit of the train had it, also one from before the default branch
// changed it. So a train could take out what the default branch had just got, and no one was asked.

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

test('every file a train changes itself counts, however many it put back, and so does one it takes away from the default branch', () => {
  const start = scene('asking');
  const { f, built } = start;
  const on = (from, make) => {
    f.git('switch', '--quiet', '--detach', from);
    make();
    f.git('add', '--all');
    f.git('commit', '--quiet', '--allow-empty', '-m', 'work');
    const made = f.git('rev-parse', 'HEAD');
    f.git('switch', '--quiet', 'main');
    return made;
  };
  const drop = (...files) => () => files.forEach(file => f.git('rm', '--quiet', file));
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
  start.heads[3] = commit(f, 'main', { 'two-a.js': 'x\n', 'two-b.js': 'x\n' });
  const two = on(built, () => f.git('merge', '--quiet', '--no-ff', '-m', `Merge train: board #3 at ${start.heads[3].slice(0, 12)}`, start.heads[3]));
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
  const wrong = [];
  for (const [name, [head, asks, main]] of Object.entries(shapes)) {
    const s = Object.assign(scene('asking'), { reviewer: LOGIN, head });
    if (main) s.main = main;
    const said = own(s);
    if ((said === '') !== (asks === null) || (asks && !asks.test(said))) wrong.push(`${name}: ${said || 'silent'}`);
  }
  assert.deepEqual(wrong, []);
});
