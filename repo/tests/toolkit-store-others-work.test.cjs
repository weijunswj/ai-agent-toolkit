'use strict';

// toolkit store, another writer in the same checkout: a step takes back only what it did itself. Whatever somebody
// else stages, writes or merges there while a step runs, or left there before, is neither lost nor sent to the
// store under this step's name. `sync` and a half-done merge: toolkit-store-sync-merge.test.cjs. Real Git against a local bare repository; Git's own faults are faked.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const { PLANTED, git, commitIn, world, merging, done, stopped } = require('./support/toolkit-store-world.cjs');

const THEIRS = 'evidence/their/report.md';
const read = (w, file) => { try { return fs.readFileSync(path.join(w.dir, file), 'utf8').replace(/\r\n/g, '\n'); } catch { return null; } };
const stagedText = (w, file) => { const shown = spawnSync('git', ['-C', w.dir, 'show', `:${file}`], { encoding: 'utf8' }); return shown.status === 0 ? shown.stdout : null; };
const stage = (w, file, text) => { w.write(file, text); git(w.dir, 'add', file); };
const failed = stderr => ({ status: 128, stdout: '', stderr });
const LATE = { status: null, stdout: '', stderr: '', error: { code: 'ETIMEDOUT' } };
const UNSIGNED = 'error: gpg failed to sign the data\nfatal: failed to write commit object\n';

// The checkout and the branches as the store has them, with nothing of an earlier row in the way.
function fresh(w) {
  w.hooks.onCall = null;
  spawnSync('git', ['-C', w.dir, 'merge', '--abort']);
  git(w.dir, 'fetch', '--quiet', 'origin');
  git(w.dir, 'checkout', '--quiet', '--force', '-B', 'main', 'origin/main');
  git(w.dir, 'clean', '-fdq');
}

function branchWith(w, name, files) {
  git(w.other, 'fetch', '--quiet', 'origin');
  git(w.other, 'checkout', '--quiet', '-B', name, 'origin/main');
  for (const [file, text] of Object.entries(files)) commitIn(w.other, file, text, name);
  git(w.other, 'push', '--quiet', '--force', 'origin', name);
  git(w.other, 'checkout', '--quiet', '-B', 'main', 'origin/main');
}

// Runs `write` once, right before the first Git step called one of `steps`, which then answers `answer`, if given.
function during(w, steps, write, answer) {
  let met = false;
  w.hooks.onCall = args => {
    if (!steps.includes(args[0])) return undefined;
    if (!met) { met = true; write(); }
    return answer;
  };
  return () => { w.hooks.onCall = null; assert.ok(met, `none of ${steps.join(', ')} ran`); };
}

// What another writer may do in the checkout meanwhile: [name, what they do, what must still hold afterwards].
const WRITERS = [
  ['a new report, staged', w => stage(w, THEIRS, 'theirs\n'), w => [read(w, THEIRS), stagedText(w, THEIRS)], ['theirs\n', 'theirs\n']],
  ['an edit of another file, staged', w => stage(w, 'archives/old/kept.md', 'edited\n'), w => [read(w, 'archives/old/kept.md'), stagedText(w, 'archives/old/kept.md')], ['edited\n', 'edited\n']],
  ['a staged text that was edited again', w => { stage(w, THEIRS, 'first\n'); w.write(THEIRS, 'second\n'); }, w => [read(w, THEIRS), stagedText(w, THEIRS)], ['second\n', 'first\n']],
  ['a new report, not staged', w => w.write(THEIRS, 'theirs\n'), w => [read(w, THEIRS)], ['theirs\n']],
];

test('BREAKS: merge-branch takes nothing of another writer off the disk, and sends none of it, whether its commit works or not', t => {
  const w = world(t);
  // The step that makes the commit, by the name Git has for it.
  const COMMIT = ['commit-tree'];
  let n = 0;
  for (const [label, write, held, wanted] of WRITERS) {
    for (const [how, answer] of [['the commit fails', failed(UNSIGNED)], ['the commit runs out of time', LATE], ['the commit works', undefined]]) {
      if (answer === LATE && n > 3) continue; // once is enough
      n += 1;
      branchWith(w, `side${n}`, { [`archives/side${n}.md`]: `${n}\n` });
      fresh(w);
      const met = during(w, COMMIT, () => write(w), answer);
      const run = w.act(['merge-branch', '--branch', `side${n}`, '--message', 'm']);
      met();
      if (answer) stopped(run, /^the commit failed, so nothing was pushed: Git (?:said: error: gpg|ran out of time)/, `${label}, ${how}`); else done(run, `${label}, ${how}`);
      assert.deepEqual(held(w), wanted, `${label}, ${how}`);
      assert.ok(!merging(w), `${label}, ${how}: no half-done merge`);
      assert.equal(w.remoteHas(THEIRS), false, `${label}, ${how}: their file is theirs to save`);
      assert.equal(w.remoteFile('archives/old/kept.md'), 'kept\n', `${label}, ${how}`);
      assert.equal(w.remoteHas(`archives/side${n}.md`), !answer, `${label}, ${how}`);
      // The step the line names loses nothing either.
      if (!answer) continue;
      w.act(['merge-branch', '--branch', `side${n}`, '--message', 'm']);
      w.act(['sync']);
      assert.deepEqual(held(w), wanted, `${label}, ${how}, run again`);
    }
  }
});

test('BREAKS: a merge that somebody else has open is left as it is, whenever it began', t => {
  const w = world(t);
  branchWith(w, 'side', { 'archives/side.md': 'side\n' });
  branchWith(w, 'hand', { 'archives/hand.md': 'hand\n' });
  for (const steps of [['merge-tree', 'merge'], ['commit-tree']]) {
    fresh(w);
    git(w.dir, 'fetch', '--quiet', 'origin', 'hand');
    const hand = git(w.dir, 'rev-parse', 'FETCH_HEAD');
    const met = during(w, steps, () => { spawnSync('git', ['-C', w.dir, 'merge', '--no-ff', '--no-commit', '--quiet', hand]); stage(w, THEIRS, 'theirs\n'); });
    const run = w.act(['merge-branch', '--branch', 'side', '--message', 'm']);
    met();
    stopped(run, /^merging side failed, and nothing was merged: Git said: /, steps[0]);
    assert.equal(git(w.dir, 'rev-parse', 'MERGE_HEAD'), hand, `${steps[0]}: their merge is still open`);
    assert.deepEqual([read(w, 'archives/hand.md'), read(w, THEIRS), stagedText(w, THEIRS)], ['hand\n', 'theirs\n', 'theirs\n'], steps[0]);
    assert.equal(w.remoteHas('archives/side.md'), false, steps[0]);
  }
});

test('BREAKS: a race merge that keeps both versions leaves another writer\'s work alone, whether it works or not', t => {
  const w = world(t);
  let n = 0;
  for (const [label, write, held, wanted] of WRITERS.slice(0, 3)) {
    for (const [how, answer] of [['the commit fails', failed(UNSIGNED)], ['the commit works', undefined]]) {
      n += 1;
      const file = `archives/same${n}.md`;
      fresh(w);
      w.write(file, 'ours\n');
      w.hooks.racePushes = [w.raceIn(file, 'the store\'s\n')];
      // The first commit is the save's own; what counts is the one that merges.
      let commits = 0;
      let met = false;
      w.hooks.onCall = args => {
        if (args[0] !== 'commit-tree' || (commits += 1) < 2) return undefined;
        if (!met) { met = true; write(w); }
        return answer;
      };
      const run = w.act(['save', '--path', file, '--message', 'm']);
      w.hooks.onCall = null;
      assert.ok(met, `${label}, ${how}`);
      if (answer) stopped(run, /could not be committed; your commits are kept, nothing was pushed: /, `${label}, ${how}`); else done(run, `${label}, ${how}`);
      assert.deepEqual(held(w), wanted, `${label}, ${how}`);
      assert.ok(!merging(w), `${label}, ${how}`);
      assert.equal(w.remoteHas(THEIRS), false, `${label}, ${how}`);
      assert.equal(w.remoteFile('archives/old/kept.md'), 'kept\n', `${label}, ${how}`);
      if (!answer) { assert.equal(w.remoteFile(file), 'the store\'s\n', label); assert.equal(w.remoteFile(run.result.kept_ours[0]), 'ours\n', label); }
    }
  }
});

test('BREAKS: a save or a move sends its own files only, whenever another writer stages something', t => {
  const w = world(t);
  // The first Git step after the step's own look at what is staged, and each one until its commit is made.
  const POINTS = { save: ['add', 'diff', 'cat-file', 'read-tree', 'commit-tree', 'merge'], move: ['ls-tree', 'mv', 'commit-tree', 'merge'] };
  const OTHERS = [...WRITERS.slice(0, 3),
    ['a file they moved whose text we save too', x => { fs.mkdirSync(path.join(x.dir, 'evidence', 'their'), { recursive: true }); git(x.dir, 'mv', 'archives/old/kept.md', THEIRS); }, x => [read(x, THEIRS), stagedText(x, THEIRS), stagedText(x, 'archives/old/kept.md')], ['kept\n', 'kept\n', null]]];
  let n = 0;
  for (const [command, points] of Object.entries(POINTS)) {
    for (const [index, point] of points.entries()) {
      n += 1;
      const [label, write, held, wanted] = OTHERS[(index + (command === 'move' ? 3 : 0)) % OTHERS.length];
      const where = command + ', before ' + point + ': ' + label;
      const [file, to] = ['archives/mine' + n + '.md', 'archives/to' + n + '.md'];
      fresh(w);
      if (command === 'move') { w.raceIn(file, 'kept\n')(); fresh(w); } else w.write(file, 'kept\n');
      let ready = false;
      let met = false;
      w.hooks.onCall = args => {
        // Its look at what is staged ends with the count of the commits it holds.
        if (args[0] === 'rev-list' && args.includes('--left-right')) { ready = true; return undefined; }
        if (ready && !met && args[0] === point) { met = true; write(w); }
        return undefined;
      };
      const run = w.act(command === 'save' ? ['save', '--path', file, '--message', 'm'] : ['move', '--from', file, '--to', to, '--message', 'm']);
      w.hooks.onCall = null;
      assert.ok(met, where);
      done(run, where);
      assert.equal(w.remoteFile(command === 'save' ? file : to), 'kept\n', where);
      assert.deepEqual(held(w), wanted, where + ': theirs is as they left it');
      assert.deepEqual([w.remoteHas(THEIRS), w.remoteFile('archives/old/kept.md')], [false, 'kept\n'], where + ': and is not sent');
    }
  }
  // A commit they make meanwhile: the step stops, and run again it lands beside theirs.
  for (const command of ['save', 'move']) {
    fresh(w);
    w.write('archives/last.md', 'last\n');
    const argv = command === 'save' ? ['save', '--path', 'archives/last.md', '--message', 'm'] : ['move', '--from', 'archives/last.md', '--to', 'archives/end.md', '--message', 'm'];
    if (command === 'move') fresh(w);
    const met = during(w, ['commit-tree'], () => { w.write(THEIRS, command + '\n'); git(w.dir, 'add', THEIRS); git(w.dir, 'commit', '--quiet', '-m', 'theirs', '--', THEIRS); });
    stopped(w.act(argv), /^the commit failed, so nothing was pushed: Git said: .*(?:fast-forward|Diverging)/i, command);
    met();
    done(w.act(argv), command + ', again');
    assert.equal(w.remoteFile(command === 'save' ? 'archives/last.md' : 'archives/end.md'), 'last\n', command);
    assert.equal(w.remoteFile(THEIRS), command + '\n', 'a commit made here goes with the next push');
  }
});

test('a save that its own check refuses unstages its own files only', t => {
  const w = world(t);
  w.write('archives/mine.md', `key ${PLANTED}\n`);
  const met = during(w, ['cat-file'], () => stage(w, THEIRS, 'theirs\n'));
  stopped(w.act(['save', '--path', 'archives/mine.md', '--message', 'm']), /secret scan found 1 match/, 'the scan');
  met();
  assert.equal(git(w.dir, 'diff', '--cached', '--name-only'), THEIRS);
});
