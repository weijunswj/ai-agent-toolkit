'use strict';

// toolkit store, what a move leaves beside it: a file that is written, changed or staged at the old or the new place as
// the files move, once they moved, or once the move was stopped. The answer names each, and a move that was stopped,
// also more than once, lands when it is run again. Every row gives the right answer. `before`
// says what the store command did with it until these checks came: 'same' answer, 'silent' (said done and named
// nothing, or lost a text), 'less' (stopped where it had to go on, or with a step that leads nowhere) or 'crash'. Real
// Git, a local bare repository.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { git, heldBack } = require('./support/toolkit-store-world.cjs');
const { save, move, at, read, staged, DIED, LATE, fails, during, held, texts, ask } = require('./support/toolkit-store-rows.cjs');

const TO = R => `${R}-to`;
const start = (w, R) => { held(w, { [`${R}/a.md`]: 'a\n', [`${R}/b.md`]: 'b\n' }); return move(R, TO(R)); };
const went = (w, R) => texts(w, { [`${TO(R)}/a.md`]: 'a\n', [`${TO(R)}/b.md`]: 'b\n' }) && !w.remoteHas(`${R}/a.md`);
const stage = (w, file, text) => { w.write(file, text); git(w.dir, 'add', file); };
// The answer names these files and no other, and each still has this text on the disk.
const names = (w, run, files) => (run.result.left_out || []).join() === Object.keys(files).join() && Object.entries(files).every(([file, text]) => read(w, file) === text);
// The next command says done.
const then = (w, argv) => w.act(argv).code === 0;

test('BREAKS: a move names every text that went along or stayed behind, also when it was stopped before', t => {
  // The first run, stopped once its files had moved, and what is done before the next one.
  const stopped = (w, R, between) => { const argv = start(w, R); fails(w, ([step]) => step === 'commit-tree', DIED); assert.equal(w.act(argv).code, 1); w.hooks.onCall = null; between(argv); return argv; };
  // The move is a commit here that the store refused.
  const kept = (w, R, between) => { const argv = start(w, R); heldBack(w, argv); between(argv); return argv; };
  const edit = (w, R) => w.write(`${TO(R)}/a.md`, 'edited\n');
  const edited = (w, R, same, tip, run) => went(w, R) && names(w, run, { [`${TO(R)}/a.md`]: 'edited\n' });
  const ignored = (w, R) => { fs.appendFileSync(path.join(w.dir, '.git', 'info', 'exclude'), '*.junk\n'); const argv = start(w, R); w.write(`${R}/x.junk`, 'junk\n'); return argv; };
  ask(t, [
    ['along', 'a file written into the folder as it moves', 'silent', (w, R) => { const argv = start(w, R); during(w, ['mv'], () => w.write(`${R}/new.md`, 'new\n')); return argv; }, 'done', (w, R, same, tip, run) => went(w, R) && names(w, run, { [`${TO(R)}/new.md`]: 'new\n' })],
    ['along', 'an edit of a file as it moves', 'silent', (w, R) => { const argv = start(w, R); during(w, ['mv'], () => w.write(`${R}/a.md`, 'edited\n')); return argv; }, 'done', edited],
    ['along', 'a file written to the old name once the folder was gone', 'silent', (w, R) => { const argv = start(w, R); during(w, ['commit-tree'], () => w.write(`${R}/late.md`, 'late\n')); return argv; }, 'done', (w, R, same, tip, run) => went(w, R) && names(w, run, { [`${R}/late.md`]: 'late\n' })],
    ['along', 'an ignored file, named where it is now', 'less', ignored, 'done', (w, R, same, tip, run) => went(w, R) && names(w, run, { [`${TO(R)}/x.junk`]: 'junk\n' })],
    ['stopped', 'a new file at the new place', 'silent', (w, R) => stopped(w, R, () => w.write(`${TO(R)}/new.md`, 'new\n')), 'done', (w, R, same, tip, run) => went(w, R) && names(w, run, { [`${TO(R)}/new.md`]: 'new\n' })],
    ['stopped', 'a new file there, staged', 'same', (w, R) => stopped(w, R, () => stage(w, `${TO(R)}/new.md`, 'new\n')), 'done', (w, R, same, tip, run) => went(w, R) && names(w, run, { [`${TO(R)}/new.md`]: 'new\n' }) && staged(w) === `${TO(R)}/new.md`],
    ['stopped', 'an ignored file that moved along', 'silent', (w, R) => { const argv = ignored(w, R); fails(w, ([step]) => step === 'commit-tree', DIED); w.act(argv); w.hooks.onCall = null; return argv; }, 'done', (w, R, same, tip, run) => went(w, R) && names(w, run, { [`${TO(R)}/x.junk`]: 'junk\n' })],
    ['stopped', 'new files at both places', 'silent', (w, R) => stopped(w, R, () => { w.write(`${R}/late.md`, 'late\n'); w.write(`${TO(R)}/new.md`, 'new\n'); }), 'done', (w, R, same, tip, run) => went(w, R) && names(w, run, { [`${R}/late.md`]: 'late\n', [`${TO(R)}/new.md`]: 'new\n' })],
    ['stopped', 'a moved file taken away since: every file in the way is named', 'less', (w, R) => stopped(w, R, () => fs.rmSync(at(w, `${TO(R)}/a.md`))), /^the store checkout already has staged changes: \S+a\.md, \S+b\.md, \S+a\.md, \S+b\.md\.$/, (w, R, same) => {
      git(w.dir, 'restore', '--staged', '--', R, TO(R));
      return same && w.act(move(R, TO(R))).result.stopped === `the store checkout has changed tracked files: ${R}/a.md, ${R}/b.md.` && /^b\r?\n$/.test(read(w, `${TO(R)}/b.md`));
    }],
    ['again', 'an edit since the store refused it', 'less', (w, R) => kept(w, R, () => edit(w, R)), 'done', edited],
    ['again', 'the same, staged', 'less', (w, R) => kept(w, R, () => stage(w, `${TO(R)}/a.md`, 'edited\n')), 'done', edited],
    ['again', 'stopped, edited, refused, and run a third time', 'less', (w, R) => stopped(w, R, argv => { edit(w, R); heldBack(w, argv); }), 'done', edited],
    ['again', 'the same, refused twice, with one more file', 'less', (w, R) => stopped(w, R, argv => { edit(w, R); heldBack(w, argv); w.write(`${TO(R)}/new.md`, 'new\n'); heldBack(w, argv); }), 'done', (w, R, same, tip, run) => went(w, R) && names(w, run, { [`${TO(R)}/new.md`]: 'new\n', [`${TO(R)}/a.md`]: 'edited\n' })],
    ['again', 'a file elsewhere was changed since', 'less', (w, R) => kept(w, R, () => w.write('archives/old/kept.md', 'theirs\n')), 'done', (w, R, same, tip, run) => went(w, R) && names(w, run, {}) && read(w, 'archives/old/kept.md') === 'theirs\n'],
    ['again', 'somebody tried to save the edit first', 'less', (w, R) => kept(w, R, () => { edit(w, R); assert.equal(w.act(save(TO(R))).code, 1); }), 'done', (w, R, same, tip, run) => edited(w, R, same, tip, run) && then(w, save(TO(R))) && texts(w, { [`${TO(R)}/a.md`]: 'edited\n' })],
    ['again', 'the store has it, and a file there was changed since', 'less', (w, R) => { const argv = start(w, R); assert.equal(w.act(argv).code, 0); edit(w, R); return argv; }, 'done', (w, R, same, tip, run) => run.result.already_moved && edited(w, R, same, tip, run)],
    ['again', 'what is at both places cannot be read', 'silent', (w, R) => kept(w, R, () => fails(w, ([step]) => step === 'hash-object', LATE)), /ran out of time \(a busy computer\)/, (w, R, same) => same && then(w, move(R, TO(R))) && went(w, R)],
  ]);
});
