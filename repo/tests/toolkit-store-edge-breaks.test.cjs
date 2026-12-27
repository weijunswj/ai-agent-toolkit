'use strict';

// toolkit store, the places where a save or a cancel leaves something out of its way, says done, or takes back what it
// staged. For each place: inputs that meet its condition as it is coded and must still be stopped or named, one of them
// a read that fails. Every row gives the right answer. `before` says what the store command did with it until these
// checks came: 'same' answer, 'silent' (said done and named nothing, or lost a text), 'less' (stopped with less said, or
// with a step that leads nowhere) or 'new' (it had no such step). Real Git, a local bare repository.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const { PLANTED, git, merging, ahead, heldBack, theirs } = require('./support/toolkit-store-world.cjs');
const { save, move, at, read, staged, DIED, LATE, fails, held, texts, config, quietly, ask, unsent } = require('./support/toolkit-store-rows.cjs');

const KEPT = 'archives/old/kept.md';
const stage = (w, file, text) => { w.write(file, text); git(w.dir, 'add', file); };
const then = (w, argv) => w.act(argv).code === 0;
const mine = (w, R) => { w.write(`${R}/a.md`, 'mine\n'); return save(`${R}/a.md`); };
const landed = (w, R) => texts(w, { [`${R}/a.md`]: 'mine\n' });
// The Git step number `count` that `match` is true for gets this result.
const nth = (w, count, match, result) => { let met = 0; w.hooks.onCall = args => (match(args) && (met += 1) === count ? result : undefined); };
// Another program works each time the save makes its tree.
const live = (w, write) => { let looked = 0; w.hooks.onCall = ([step]) => { if (step === 'read-tree') write(looked += 1); return undefined; }; };
const listsStaged = args => args[0] === 'diff' && args.includes('--cached') && args.includes('--name-only');

test('BREAKS: a save stops for work that is not its own, and names each file it did not take', t => {
  const STAGED = files => new RegExp(`^the store checkout already has staged changes: ${files.map(file => `\\S+/${file.replace('.', '\\.')}`).join(', ')}\\.$`);
  const running = (w, R, files) => { for (const file of files) w.write(`${R}/${file}`, `${file}\n`); live(w, n => { for (const file of files) fs.appendFileSync(at(w, `${R}/${file}`), `${n}\n`); }); };
  const keptMove = (w, R) => { held(w, { [`${R}/m.md`]: 'm\n' }); heldBack(w, move(`${R}/m.md`, `${R}/n.md`)); };
  ask(t, [
    ['staged', 'their file with a name that starts like the named one', 'less', (w, R) => { stage(w, `${R}/a.md.old`, 'theirs\n'); return mine(w, R); }, STAGED(['a.md.old']), (w, R, same) => same && staged(w) === `${R}/a.md.old`],
    ['staged', 'two of theirs behind one of ours: only theirs are named', 'less', (w, R) => { stage(w, `${R}/a.md`, 'mine\n'); stage(w, `${R}/y.md`, 'y\n'); stage(w, `${R}/z.md`, 'z\n'); return mine(w, R); }, STAGED(['y.md', 'z.md']), (w, R, same) => { git(w.dir, 'restore', '--staged', '--', `${R}/y.md`, `${R}/z.md`); return same && then(w, mine(w, R)) && landed(w, R); }],
    ['staged', 'a deletion of theirs', 'less', (w, R) => { git(w.dir, 'rm', '--quiet', KEPT); return mine(w, R); }, STAGED(['kept.md']), (w, R, same) => same && staged(w) === KEPT],
    ['staged', 'the list of what is staged cannot be read', 'same', (w, R) => { stage(w, `${R}/y.md`, 'y\n'); fails(w, listsStaged, LATE); return mine(w, R); }, /^git diff ran out of time/, (w, R, same) => same && staged(w) === `${R}/y.md`],
    ['kept', 'an edit of a file that a kept commit moved, beside a new one', 'less', (w, R) => { keptMove(w, R); w.write(`${R}/n.md`, 'edited\n'); w.write(`${R}/b.md`, 'b\n'); return save(`${R}/n.md`, `${R}/b.md`); }, /m\.md would be deleted or changed away/, (w, R, same) => unsent(w, R, same) && ahead(w) === 1 && then(w, save(`${R}/b.md`)) && texts(w, { [`${R}/n.md`]: 'm\n', [`${R}/b.md`]: 'b\n' }) && then(w, save(`${R}/n.md`)) && texts(w, { [`${R}/n.md`]: 'edited\n' })],
    ['kept', 'the same with a second kept commit behind it', 'less', (w, R) => { keptMove(w, R); heldBack(w, mine(w, R)); w.write(`${R}/n.md`, 'edited\n'); return save(`${R}/n.md`); }, /m\.md would be deleted or changed away/, (w, R, same) => unsent(w, R, same) && ahead(w) === 2 && read(w, `${R}/n.md`) === 'edited\n' && then(w, mine(w, R)) && landed(w, R)],
    ['staged', 'a save whose commit cannot be made, then a save of another file', 'less', (w, R) => { fails(w, ([step]) => step === 'commit-tree', DIED); return mine(w, R); }, /^the commit failed, so nothing was pushed: Git gave no reason/, (w, R, same) => { const clean = unsent(w, R, same); w.write(`${R}/b.md`, 'b\n'); return clean && then(w, save(`${R}/b.md`)) && !w.remoteHas(`${R}/a.md`) && then(w, save(`${R}/a.md`)) && landed(w, R); }],
    ['kept', 'the new commit cannot be checked', 'same', (w, R) => { heldBack(w, mine(w, R)); w.write(`${R}/b.md`, 'b\n'); let made = false; w.hooks.onCall = ([step]) => { if (step === 'commit-tree') made = true; return made && step !== 'commit-tree' ? DIED : undefined; }; return save(`${R}/b.md`); }, /Git gave no reason/, (w, R, same) => same && ahead(w) === 1 && then(w, save(`${R}/b.md`)) && landed(w, R) && texts(w, { [`${R}/b.md`]: 'b\n' })],
    ['live', 'two logs in two folders', 'less', (w, R) => { running(w, R, ['x/one.log', 'y/two.log']); return save(`${R}/x`, `${R}/y`); }, 'done', (w, R, same, tip, run) => run.result.left_out?.join() === `${R}/x/one.log,${R}/y/two.log` && texts(w, { [`${R}/x/one.log`]: 'x/one.log\n1\n2\n', [`${R}/y/two.log`]: 'y/two.log\n1\n2\n' })],
    ['live', 'beside a log, a file whose change Git does not see', 'less', (w, R) => { held(w, { [`${R}/q.md`]: 'a\n' }); quietly(w, `${R}/q.md`, 'z\n'); running(w, R, ['one.log']); return save(R); }, /^Git did not take 1 file\(s\) under the named paths as they are on the disk, so they would be left out: \S+\/q\.md\. Nothing was saved\.$/, (w, R, same) => { const clean = unsent(w, R, same); w.write(`${R}/q.md`, 'zz\n'); return clean && then(w, save(R)) && texts(w, { [`${R}/q.md`]: 'zz\n' }); }],
    ['live', 'a log that goes back and forth between two texts', 'less', (w, R) => { w.write(`${R}/one.log`, 'A\n'); live(w, n => w.write(`${R}/one.log`, n % 2 ? 'BB\n' : 'A\n')); return save(R); }, 'done', (w, R, same, tip, run) => run.result.left_out?.join() === `${R}/one.log` && texts(w, { [`${R}/one.log`]: 'A\n' }) && read(w, `${R}/one.log`) === 'BB\n'],
    ['live', 'the last look cannot be read', 'same', (w, R) => { running(w, R, ['one.log']); const [write, looks] = [w.hooks.onCall, { made: 0 }]; w.hooks.onCall = args => { write(args); return args[0] === 'hash-object' && (looks.made += 1) > 4 ? DIED : undefined; }; return save(R); }, /^the files under the named paths could not be read again: Git gave no reason/, unsent],
    ['live', 'a secret in a new file of the last look only', 'same', (w, R) => { w.write(`${R}/one.log`, 'line\n'); live(w, n => (n === 2 ? w.write(`${R}/late.md`, `key ${PLANTED}\n`) : fs.appendFileSync(at(w, `${R}/one.log`), `${n}\n`))); return save(R); }, /secret scan found 1 match/, unsent],
    ['never', 'two of them, in two named folders', 'less', (w, R) => { for (const one of ['x', 'y']) { w.write(`${R}/${one}/a.md`, 'a\n'); w.write(`${R}/${one}/.git/n.md`, 'n\n'); } return save(`${R}/x`, `${R}/y`); }, /^Git keeps nothing under 2 name\(s\) .*: \S+\/x\/\.git\/n\.md, \S+\/y\/\.git\/n\.md\. Nothing was saved\.$/, unsent],
    ['never', 'one deep in a folder, behind a good file', 'same', (w, R) => { w.write(`${R}/a.md`, 'a\n'); w.write(`${R}/in/b.md`, 'b\n'); w.write(`${R}/in/deep/.git/n.md`, 'n\n'); return save(`${R}/a.md`, `${R}/in`); }, /\S+\/in\/deep\/\.git\/n\.md/, unsent],
    ['never', 'beside a file whose change Git does not see: both are stopped for, one after the other', 'less', (w, R) => { held(w, { [`${R}/q.md`]: 'a\n' }); quietly(w, `${R}/q.md`, 'z\n'); w.write(`${R}/.git/n.md`, 'n\n'); return save(R); }, /^Git keeps nothing under 1 name/, (w, R, same) => { fs.renameSync(at(w, `${R}/.git`), at(w, `${R}/n`)); const next = w.act(save(R)); return same && next.code === 1 && /^Git did not take 1 file\(s\) .*\/q\.md\. Nothing was saved\.$/.test(next.result.stopped) && staged(w) === ''; }],
  ]);
});

test('BREAKS: a cancel of a half-done merge takes back only what the merge brought', t => {
  const LINES = one => `${one}\nb\nc\n`;
  // A half-done merge that conflicts in one file, brings a new one, changes one and removes none; `write` comes in the
  // instant before Git's own cancel.
  const half = (w, R, write = () => {}) => {
    held(w, { [`${R}/both.md`]: LINES('a'), [`${R}/other.md`]: 'other\n', [`${R}/changed.md`]: 'one\n' });
    theirs(w, r => { r.put(`${R}/both.md`, LINES('THEIRS')); r.put(`${R}/came.md`, 'came\n'); r.put(`${R}/changed.md`, 'two\n'); });
    w.write(`${R}/both.md`, LINES('OURS')); git(w.dir, 'commit', '--quiet', '-m', 'ours', '--', `${R}/both.md`);
    git(w.dir, 'fetch', '--quiet', 'origin');
    spawnSync('git', ['-C', w.dir, 'merge', '--quiet', '--no-commit', '--no-ff', 'origin/main']);
    assert.ok(merging(w));
    w.hooks.onCall = args => { if (args[0] === 'merge' && args.includes('--abort')) { w.hooks.onCall = null; write(); } return undefined; };
    return ['sync'];
  };
  const text = (w, file) => (read(w, file) || '').replace(/\r/g, '');
  const back = (w, R) => !merging(w) && text(w, `${R}/both.md`) === LINES('OURS') && read(w, `${R}/came.md`) === null && text(w, `${R}/changed.md`) === 'one\n';
  const STAGED = /^the store checkout already has staged changes: /;
  ask(t, [
    ['cancel', 'a file they give a new name', 'silent', (w, R) => half(w, R, () => git(w.dir, 'mv', `${R}/other.md`, `${R}/named.md`)), STAGED, (w, R) => back(w, R) && staged(w) === `${R}/named.md\n${R}/other.md` && text(w, `${R}/named.md`) === 'other\n'],
    ['cancel', 'a new file and a deletion of the one that conflicts', 'less', (w, R) => half(w, R, () => { stage(w, `${R}/new.md`, 'new\n'); git(w.dir, 'rm', '--quiet', '--cached', `${R}/both.md`); }), STAGED, (w, R) => !merging(w) && staged(w) === `${R}/both.md\n${R}/new.md` && read(w, `${R}/new.md`) === 'new\n'],
    ['cancel', 'they finish the merge themselves', 'same', (w, R) => half(w, R, () => { w.write(`${R}/both.md`, LINES('SOLVED')); git(w.dir, 'commit', '--quiet', '-am', 'theirs'); }), /^the half-done merge could not be cancelled: Git said: /, (w, R) => git(w.dir, 'show', `HEAD:${R}/both.md`) === LINES('SOLVED').trimEnd() && text(w, `${R}/both.md`) === LINES('SOLVED') && read(w, `${R}/came.md`) !== null && then(w, ['sync'])],
    ['cancel', 'what is staged cannot be read behind the cancel, then the step it prints', 'new', (w, R) => half(w, R, () => fails(w, args => args[0] === 'diff', DIED)), /^the half-done merge was cancelled, and its files are still staged: the half-done merge could not be read: Git gave no reason/, (w, R) => { const stays = back(w, R); const next = w.act(['sync']); git(w.dir, 'restore', '--staged', '--', ...staged(w).split('\n')); return stays && STAGED.test(next.result.stopped) && then(w, ['sync']) && staged(w) === '' && back(w, R); }],
    ['cancel', 'a report staged before the look, and a second one behind it', 'same', (w, R) => { const argv = half(w, R, () => stage(w, `${R}/late.md`, 'late\n')); stage(w, `${R}/early.md`, 'early\n'); return argv; }, /^the half-done merge also holds work that is not the merge's own, so it was left as it is: \S+\/early\.md\.$/, (w, R) => merging(w) && read(w, `${R}/early.md`) === 'early\n'],
  ]);
});

test('BREAKS: a move that needs a clean checkout stops for each changed file, and only for a change', t => {
  const plain = (w, R) => { held(w, { [`${R}/m.md`]: 'm\n', [`${R}/n.md`]: 'n\n' }); return move(`${R}/m.md`, `${R}/to.md`); };
  const listsChanged = args => args[0] === 'diff' && args.includes('--name-only') && !args.includes('--cached');
  ask(t, [
    ['clean', 'a stored file elsewhere that is gone from the disk', 'less', (w, R) => { const argv = plain(w, R); fs.rmSync(at(w, KEPT)); return argv; }, /^the store checkout has changed tracked files: archives\/old\/kept\.md\.$/, (w, R, same) => { git(w.dir, 'restore', '--', KEPT); return same && then(w, move(`${R}/m.md`, `${R}/to.md`)); }],
    ['clean', 'two changed files, one of them the one that moves', 'less', (w, R) => { const argv = plain(w, R); w.write(`${R}/m.md`, 'edited\n'); w.write(`${R}/n.md`, 'edited\n'); return argv; }, /^the store checkout has changed tracked files: \S+\/m\.md, \S+\/n\.md\.$/, unsent],
    ['clean', 'a change of the same length, for a user who turned Git\'s own second look off', 'less', (w, R) => { const argv = plain(w, R); config(w, '[diff]\n\tautoRefreshIndex = false\n'); w.write(KEPT, 'KEPT\n'); return argv; }, /^the store checkout has changed tracked files: archives\/old\/kept\.md\.$/, unsent],
    ['clean', 'a changed file, and the names Git holds cannot be listed', 'same', (w, R) => { const argv = plain(w, R); w.write(KEPT, 'edited\n'); let listed = false; w.hooks.onCall = args => { if (listsChanged(args)) listed = true; return listed && args[0] === 'ls-files' ? LATE : undefined; }; return argv; }, /^git ls-files ran out of time/, unsent],
    ['clean', 'a changed file, listed by a Git that ends', 'same', (w, R) => { const argv = plain(w, R); w.write(KEPT, 'edited\n'); nth(w, 1, listsChanged, DIED); return argv; }, /^the changed files could not be read: Git gave no reason/, unsent],
  ]);
});
