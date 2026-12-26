'use strict';

// toolkit store, a move to a place the store holds and the disk may have lost, a move somebody made by hand on top of
// commits still to send, and steps on top of such commits that have to land. Each row gives the right answer, and where
// the step stops, what it prints is done and has to land. `before` says what the store command did with it until these
// checks came: 'same' answer, 'silent' (said done and named nothing), 'less' (stopped, with a step that leads nowhere) or
// 'stuck' (every later step in the checkout stopped).
// Real Git, a local bare repository.
const fs = require('node:fs');
const test = require('node:test');
const { git, ahead, heldBack, theirs } = require('./support/toolkit-store-world.cjs');
const { save, move, at, read, staged, DIED, fails, during, held, texts, branch, keptEdit, ask, unsent, foldsLetters } = require('./support/toolkit-store-rows.cjs');

const then = (w, argv) => w.act(argv).code === 0;
const gone = (w, file) => fs.rmSync(at(w, file), { recursive: true });

test('a move into a place the store holds never mixes two folders, whatever the disk has there', t => {
  const two = (w, R) => { held(w, { [`${R}/f/s.md`]: 's\n', [`${R}/g/t.md`]: 't\n', [`${R}/g/u.md`]: 'u\n' }); return move(`${R}/f`, `${R}/g`); };
  const CHANGED = /^the store checkout has changed tracked files: \S+\/g\/t\.md/;
  const apart = (w, R, same) => unsent(w, R, same) && ahead(w) === 0 && read(w, `${R}/f/s.md`) !== null;
  ask(t, [
    ['taken', 'the folder there is gone from the disk, then the step it prints', 'silent', (w, R) => { const argv = two(w, R); gone(w, `${R}/g`); return argv; }, CHANGED, (w, R, same) => { const clean = apart(w, R, same); git(w.dir, 'restore', '--', `${R}/g/t.md`, `${R}/g/u.md`); return clean && /\/g already exists\.$/.test(w.act(move(`${R}/f`, `${R}/g`)).result.stopped) && then(w, move(`${R}/f`, `${R}/h`)) && texts(w, { [`${R}/h/s.md`]: 's\n', [`${R}/g/t.md`]: 't\n' }); }],
    ['taken', 'it was renamed by hand', 'silent', (w, R) => { const argv = two(w, R); fs.renameSync(at(w, `${R}/g`), at(w, `${R}/h`)); return argv; }, CHANGED, apart],
    ['taken', 'it goes from the disk behind the look', 'silent', (w, R) => { const argv = two(w, R); during(w, ['rev-list'], () => gone(w, `${R}/g`)); return argv; }, /\/g already exists\.$/, apart],
    ['taken', 'one file of it is gone from the disk', 'same', (w, R) => { const argv = two(w, R); gone(w, `${R}/g/t.md`); return argv; }, /\/g already exists\.$/, apart],
    ['taken', 'one file to the name of a stored file that is gone from the disk', 'same', (w, R) => { two(w, R); gone(w, `${R}/g/t.md`); return move(`${R}/f/s.md`, `${R}/g/t.md`); }, CHANGED, apart],
    ['taken', 'a place inside a stored folder that is gone from the disk', 'same', (w, R) => { two(w, R); gone(w, `${R}/g`); return move(`${R}/f`, `${R}/g/in`); }, CHANGED, apart],
    ['taken', 'whether the store has something there cannot be read', 'same', (w, R) => { const argv = two(w, R); gone(w, `${R}/g`); fails(w, ([step]) => step === 'ls-tree', DIED); return argv; }, /./, apart],
    ...(foldsLetters() ? [['taken', 'the folder that is gone, in other letters', 'same', (w, R) => { two(w, R); gone(w, `${R}/g`); return move(`${R}/f`, `${R}/G`); }, CHANGED, apart]] : []),
    ['taken', 'the move is kept here, and its new place is gone from the disk, then the step it prints', 'same', (w, R) => { held(w, { [`${R}/f/s.md`]: 's\n' }); heldBack(w, move(`${R}/f`, `${R}/g`)); gone(w, `${R}/g`); return move(`${R}/f`, `${R}/g`); }, /^the store checkout has changed tracked files: \S+\/g\/s\.md\.$/, (w, R, same) => { git(w.dir, 'restore', '--', `${R}/g/s.md`); return same && then(w, move(`${R}/f`, `${R}/g`)) && texts(w, { [`${R}/g/s.md`]: 's\n' }); }],
  ]);
});

test('a move made by hand on top of commits still to send stops as it is, and other steps on them land', t => {
  const NEVER = /^this change and the commits still to send, taken together: .* Nothing was changed\.$/;
  const lines = last => `one\ntwo\nthree\nfour\n${last}\n`;
  const as = (w, R, same) => same && ahead(w) === 1 && staged(w) === '';
  const landsAfter = (w, R, first, argv, files) => then(w, first) && then(w, argv) && ahead(w) === 0 && texts(w, files);
  const G = R => ({ [`${R}/g/x.md`]: 'edited\n', [`${R}/g/y.md`]: 'y\n' });
  ask(t, [
    ['stopped', 'a kept edit, and the files moved by hand with Git', 'stuck', (w, R) => { const argv = keptEdit(w, R); git(w.dir, 'mv', `${R}/f`, `${R}/g`); return argv; }, NEVER, (w, R, same) => { const left = same && ahead(w) === 1; git(w.dir, 'mv', `${R}/g`, `${R}/f`); return left && landsAfter(w, R, save(`${R}/f/x.md`), move(`${R}/f`, `${R}/g`), G(R)); }],
    ['stopped', 'the same without Git', 'stuck', (w, R) => { const argv = keptEdit(w, R); fs.renameSync(at(w, `${R}/f`), at(w, `${R}/g`)); return argv; }, NEVER, (w, R, same) => { const left = as(w, R, same); fs.renameSync(at(w, `${R}/g`), at(w, `${R}/f`)); return left && landsAfter(w, R, save(`${R}/f/x.md`), move(`${R}/f`, `${R}/g`), G(R)); }],
    ['stopped', 'a commit made by hand that the store never takes: no step here sends it', 'less', (w, R) => { held(w, { [`${R}/f/x.md`]: 'x\n' }); w.write('loose.json', '{"a":1}\n'); git(w.dir, 'commit', '--quiet', '-am', 'by hand'); git(w.dir, 'mv', `${R}/f`, `${R}/g`); return move(`${R}/f`, `${R}/g`); }, /^the commits still to send: .*loose\.json/, (w, R, same, tip, run) => same && ahead(w) === 1 && /fresh clone of the store\.$/.test(run.result.next)],
    ['goes', 'a kept edit of a file that does not move', 'same', (w, R) => { keptEdit(w, R); return move(`${R}/f/y.md`, `${R}/z.md`); }, 'done', (w, R) => texts(w, { [`${R}/f/x.md`]: 'edited\n', [`${R}/z.md`]: 'y\n' })],
    ['goes', 'a kept new file, then a move of its folder', 'same', (w, R) => { w.write(`${R}/f/x.md`, 'x\n'); heldBack(w, save(`${R}/f/x.md`)); return move(`${R}/f`, `${R}/g`); }, 'done', (w, R) => texts(w, { [`${R}/g/x.md`]: 'x\n' })],
    ['goes', 'a kept move, then the way back', 'same', (w, R) => { held(w, { [`${R}/m.md`]: 'm\n' }); heldBack(w, move(`${R}/m.md`, `${R}/n.md`)); return move(`${R}/n.md`, `${R}/m.md`); }, 'done', (w, R) => texts(w, { [`${R}/m.md`]: 'm\n' }) && !w.remoteHas(`${R}/n.md`)],
    ['goes', 'a branch of the store as it is now, where a file has our kept edit and was moved since', 'same', (w, R) => { held(w, { [`${R}/m.md`]: lines('five') }); w.write(`${R}/m.md`, lines('FIVE')); heldBack(w, save(`${R}/m.md`)); theirs(w, r => r.put(`${R}/m.md`, lines('FIVE'))); theirs(w, r => r.mv(`${R}/m.md`, `${R}/n.md`)); return branch(w, 'side4', r => r.put(`${R}/n2.md`, 'side\n')); }, 'done', (w, R) => texts(w, { [`${R}/n.md`]: lines('FIVE'), [`${R}/n2.md`]: 'side\n' }) && !w.remoteHas(`${R}/m.md`)],
  ]);
});
