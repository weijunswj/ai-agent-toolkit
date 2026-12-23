'use strict';

// #1030 row 152: catchup wrote the manifest and then could not move the train's branch (its ref was locked), so the
// manifest named a revert the branch lacked and a plain retry was refused. Every train step that writes the manifest
// and moves a branch now does both or neither, whichever of the two fails, and the same command run again works.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const train = require('../scripts/toolkit-merge-train.cjs');
const { fixture, built } = require('./support/merge-train-fixture.cjs');

const TRAIN = 'toolkit-train/one';
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));

// Train #50 of #1 and #2 with its manifest, and #3 ready to join.
function scene(t) {
  const f = fixture(t);
  const [one, two, three] = [['pr-1', 'b'], ['pr-2', 'c'], ['pr-3', 'g']].map(([name, file]) => f.branch(name, { [`${file}.txt`]: `${file}\n` }));
  const first = built(f, [f.member(1, one), f.member(2, two)]);
  const mainMoves = files => { for (const [rel, text] of Object.entries(files)) f.write(rel, text); f.git('add', '--all'); f.git('commit', '--quiet', '-m', 'main moves on'); };
  return { f, one, two, three, first, mainMoves };
}

const STEPS = {
  catchup: ({ first, mainMoves }) => { mainMoves({ 'd.txt': 'd\n' }); return { manifest: first.out, branch: TRAIN, args: ['catchup', '--branch', TRAIN] }; },
  'catchup of a stacked train': ({ f, three, first, mainMoves }) => {
    const out = path.join(f.root, 'stacked.json');
    const input = f.manifestFile({ members: [f.member(3, three)] }, 'stacked-in.json');
    const result = train.run(['build', '--manifest', input, '--branch', 'toolkit-train/two', '--onto', TRAIN, '--main', 'main', '--live', first.open, '--out', out], f.repo, f.opts);
    assert.equal(result.ok, true, JSON.stringify(result));
    f.git('merge', '--quiet', '--no-ff', '--no-edit', TRAIN);
    mainMoves({ 'd.txt': 'd\n' });
    return { manifest: out, branch: 'toolkit-train/two', args: ['catchup', '--branch', 'toolkit-train/two'] };
  },
  join: ({ f, three, first }) => {
    const add = f.manifestFile({ join: { pr: 50, branch: TRAIN, head: first.result.head }, members: [f.member(3, three)] }, 'add.json');
    return { manifest: first.out, branch: TRAIN, args: ['join', '--add', add, '--live', f.noTrains] };
  },
  eject: ({ first }) => ({ manifest: first.out, branch: TRAIN, args: ['eject', '--branch', TRAIN, '--pr', '2', '--reason', 'red CI'] }),
  // The rebuild line build prints writes over the manifest it reads. #1 conflicts with main now, so the new
  // manifest records why it was left off, which a second build of the same file would no longer know.
  'build of a replacement': ({ first, mainMoves }) => { mainMoves({ 'b.txt': 'other\n' }); return { manifest: first.out, branch: `${TRAIN}-r2`, args: ['build', '--branch', `${TRAIN}-r2`, '--replaces', '50', '--live', first.open, '--out', first.out] }; },
};

for (const [name, prepare] of Object.entries(STEPS)) {
  test(`row 152: ${name}: a branch or a manifest that cannot be written leaves both as they were, and a retry works`, t => {
    const s = scene(t);
    const { f } = s;
    const { manifest, branch, args } = prepare(s);
    const run = (out = null) => train.run([...args.filter((arg, at) => !out || (arg !== '--out' && args[at - 1] !== '--out')), '--manifest', manifest, '--main', 'main', ...(out ? ['--out', out] : [])], f.repo, f.opts);
    const tip = () => f.git('for-each-ref', '--format=%(objectname)', `refs/heads/${branch}`);
    const before = [fs.readFileSync(manifest, 'utf8'), tip()];
    const same = what => assert.deepEqual([fs.readFileSync(manifest, 'utf8'), tip()], before, what);

    const lock = path.join(f.repo, '.git', 'refs', 'heads', ...`${branch}.lock`.split('/'));
    fs.writeFileSync(lock, '');
    assert.throws(() => run(), /cannot lock ref/);
    fs.rmSync(lock);
    same('the branch could not move');
    // A folder in the manifest's place stands for a file that cannot be written.
    assert.throws(() => run(f.root), /EISDIR|EPERM|EACCES|ENOENT/);
    same('the manifest could not be written');

    const again = run();
    assert.equal(again.ok, true, JSON.stringify(again));
    assert.equal(tip(), again.head);
    if (name.startsWith('build')) assert.deepEqual(read(manifest).ejected.map(entry => entry.pr), [1]);
    const checked = train.run(['verify', '--manifest', manifest, '--head', again.head, '--main', 'main'], f.repo, f.opts);
    assert.equal(checked.ok, true, checked.problems.join('\n'));
  });
}
