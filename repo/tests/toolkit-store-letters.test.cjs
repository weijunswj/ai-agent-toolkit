'use strict';

// toolkit store, a text a step would leave out with no race: a path in other capital or small letters than Git or the
// folder has it, and a file Git was told not to look at. `save` and `move` ask the same question: the step names it and
// stops, and what its Next line says puts every text in the store. Real Git against a local bare repository.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { git, pushes, world, done, stopped, fresh, theirs } = require('./support/toolkit-store-world.cjs');

const save = (...files) => ['save', ...files.flatMap(file => ['--path', file]), '--message', 'm'];
const move = (from, to) => ['move', '--from', from, '--to', to, '--message', 'm'];
const write = (w, file, text) => fs.writeFileSync(path.join(w.dir, ...file.split('/')), text);
// Whether this disk takes capital and small letters as the same, as Windows and macOS do.
const folds = w => fs.existsSync(path.join(w.dir, 'ARCHIVES'));
// The folder gets other letters on this disk than Git has.
const respell = (w, from, to) => { const at = name => path.join(w.dir, ...name.split('/')); fs.renameSync(at(from), at(`${from}-away`)); fs.renameSync(at(`${from}-away`), at(to)); };

const ALL = { 'Sub/a.md': 'changed\n', 'Sub/new.md': 'new\n', 'Sub/in/b.md': 'changed\n' };
// [label, how the folder is on the disk, the paths typed, what the line must name, the texts that must land]
const ROWS = [
  ['a folder typed in other letters', 'Sub', ['sub'], /Git \(R\/Sub\) and in the folder \(R\/Sub\)/, ALL],
  ['a folder below it, typed in other letters above', 'Sub', ['sub/in'], /Git \(R\/Sub\/in\) and in the folder \(R\/Sub\/in\)/, { 'Sub/in/b.md': 'changed\n' }],
  ['a changed file typed in other letters', 'Sub', ['Sub/A.md'], /Git \(R\/Sub\/a\.md\) and in the folder \(R\/Sub\/a\.md\)/, { 'Sub/a.md': 'changed\n' }],
  ['a new file, its folder typed in other letters', 'Sub', ['sub/new.md'], /Git \(R\/Sub\/new\.md\) and in the folder \(R\/Sub\/new\.md\)/, { 'Sub/new.md': 'new\n' }],
  ['a second path typed in other letters', 'Sub', ['other.md', 'SUB'], /R\/SUB has other capital or small letters in Git \(R\/Sub\)/, ALL],
  ['a folder the disk has in other letters, typed as the disk has it', 'sub', ['sub'], /in Git \(R\/Sub\), so/, ALL],
  ['the same, typed as Git has it', 'sub', ['Sub'], /in the folder \(R\/sub\), so/, ALL],
];

test('BREAKS: a save of a path in other letters than Git or the folder has it stops, and its Next line saves every text', t => {
  const w = world(t);
  const same = folds(w);
  for (const [index, [label, disk, typed, names, lands]] of ROWS.entries()) {
    const R = `archives/r${index}`;
    theirs(w, r => { r.put(`${R}/Sub/a.md`, 'a\n'); r.put(`${R}/Sub/in/b.md`, 'b\n'); });
    fresh(w);
    if (disk !== 'Sub') respell(w, `${R}/Sub`, `${R}/${disk}`);
    write(w, `${R}/${disk}/a.md`, 'changed\n');
    write(w, `${R}/${disk}/new.md`, 'new\n');
    write(w, `${R}/${disk}/in/b.md`, 'changed\n');
    write(w, `${R}/other.md`, 'other\n');
    const run = w.act(save(...typed.map(name => `${R}/${name}`)));
    if (!same) { if (disk === 'Sub') stopped(run, /does not exist in the store checkout/, `${label}: another folder here`); continue; }
    stopped(run, new RegExp(names.source.replaceAll('R\\/', `${R}\\/`)), label);
    assert.match(run.result.stopped, /so a file there would be left out\. Nothing was saved\.$/, label);
    assert.deepEqual(pushes(w.calls), [], label);
    assert.equal(git(w.dir, 'diff', '--cached', '--name-only'), '', label);
    // The step the line names, done.
    const [, one, both] = /^(?:type it as (\S+)|name it both ways, --path (.+)), then run the store command again\.$/.exec(run.result.next);
    const named = one ? [one] : both.split(' --path ');
    done(w.act(save(...named, `${R}/other.md`)), `${label}, as the line says`);
    for (const [name, text] of Object.entries(lands)) assert.equal(w.remoteFile(`${R}/${name}`), text, `${label}: ${name}`);
  }
  if (!same) return;
  // Named by a folder above, both are saved: Git follows the disk below the path it is given.
  const above = 'archives/above';
  theirs(w, r => r.put(`${above}/Sub/a.md`, 'a\n'));
  fresh(w);
  respell(w, `${above}/Sub`, `${above}/sub`);
  write(w, `${above}/sub/a.md`, 'changed\n');
  write(w, `${above}/sub/new.md`, 'new\n');
  done(w.act(save(above)), 'the folder above');
  assert.deepEqual([w.remoteFile(`${above}/Sub/a.md`), w.remoteFile(`${above}/Sub/new.md`)], ['changed\n', 'new\n']);
});

test('BREAKS: two folders the store keeps apart by letters are one here, and a save names both', t => {
  const w = world(t);
  // Put into Git beside the disk, since this disk may not hold both.
  const blob = git(w.other, 'rev-parse', 'HEAD:archives/old/kept.md');
  for (const file of ['archives/two/a.md', 'archives/TWO/b.md']) git(w.other, 'update-index', '--add', '--cacheinfo', `100644,${blob},${file}`);
  git(w.other, 'commit', '--quiet', '-m', 'two'); git(w.other, 'push', '--quiet', 'origin', 'main');
  fresh(w);
  if (!folds(w)) { write(w, 'archives/two/n.md', 'n\n'); done(w.act(save('archives/two')), 'a disk that keeps them apart'); assert.ok(!w.remoteHas('archives/TWO/n.md')); return; }
  const shown = fs.readdirSync(path.join(w.dir, 'archives')).find(name => name.toLowerCase() === 'two');
  for (const name of ['a.md', 'b.md', 'n.md']) write(w, `archives/two/${name}`, `${name}\n`);
  const run = w.act(save(`archives/${shown}`));
  stopped(run, /has other capital or small letters in Git \(archives\/(?:two|TWO)\), so/, 'one of the two');
  assert.match(run.result.next, /^name it both ways, --path /);
  done(w.act(save('archives/two', 'archives/TWO')), 'both');
  assert.deepEqual(['two/a.md', 'TWO/b.md'].map(file => w.remoteFile(`archives/${file}`)), ['a.md\n', 'b.md\n']);
  assert.ok(w.remoteHas('archives/two/n.md') || w.remoteHas('archives/TWO/n.md'));
});

test('BREAKS: a move says done only when every text of the folder went along, and names the letters or the marked file', t => {
  const w = world(t);
  theirs(w, r => { for (const name of ['F', 'G', 'H']) { r.put(`archives/${name}/a.md`, 'a\n'); r.put(`archives/${name}/b.md`, 'b\n'); } });
  fresh(w);
  // A changed file Git was told not to look at.
  for (const [mark, undo] of [['--assume-unchanged', '--no-assume-unchanged'], ['--skip-worktree', '--no-skip-worktree']]) {
    git(w.dir, 'update-index', mark, 'archives/F/a.md');
    write(w, 'archives/F/a.md', `changed, ${mark}\n`);
    for (const from of ['archives/F', 'archives/F/a.md']) {
      const run = w.act(move(from, 'archives/moved'));
      stopped(run, /^Git was told not to look at 1 file\(s\) under the named paths, .*: archives\/F\/a\.md\. Nothing was moved\.$/, `${mark}, ${from}`);
      assert.ok(fs.existsSync(path.join(w.dir, 'archives', 'F', 'a.md')) && !fs.existsSync(path.join(w.dir, 'archives', 'moved')), mark);
    }
    git(w.dir, 'update-index', undo, 'archives/F/a.md');
    done(w.act(save('archives/F')), `${mark}, undone and saved`);
  }
  git(w.dir, 'update-index', '--assume-unchanged', 'archives/G/a.md');
  done(w.act(move('archives/F', 'archives/moved')), 'a marked file elsewhere stops nothing');
  assert.equal(w.remoteFile('archives/moved/a.md'), 'changed, --skip-worktree\n');
  git(w.dir, 'update-index', '--no-assume-unchanged', 'archives/G/a.md');
  if (!folds(w)) return;
  const typed = w.act(move('archives/g', 'archives/went'));
  stopped(typed, /^archives\/g has other capital or small letters in Git \(archives\/G\) and in the folder \(archives\/G\), .* Nothing was moved\.$/, 'typed in other letters');
  assert.equal(typed.result.next, 'type it as archives/G, then run the store command again.');
  done(w.act(move('archives/G', 'archives/went')), 'typed as it is');
  // The disk has other letters, and a file there that was never saved.
  respell(w, 'archives/H', 'archives/h');
  write(w, 'archives/h/new.md', 'new\n');
  for (const from of ['archives/H', 'archives/h']) {
    const run = w.act(move(from, 'archives/gone'));
    stopped(run, /Nothing was moved\.$/, from);
    assert.equal(run.result.next, 'give it the letters Git has, archives/H, on the disk too, and type it so, then run the store command again.', from);
  }
  respell(w, 'archives/h', 'archives/H');
  stopped(w.act(move('archives/H', 'archives/gone')), /holds 1 file\(s\) that are not in the store, .*archives\/H\/new\.md/, 'the file is seen then');
  done(w.act(save('archives/H')), 'saved');
  done(w.act(move('archives/H', 'archives/gone')), 'moved');
  assert.equal(w.remoteFile('archives/gone/new.md'), 'new\n');
});
