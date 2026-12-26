'use strict';

// toolkit store, a step whose change is one the store never takes together with the commits still to send. It has to stop
// before it changes anything, and what it prints is done and has to land. `before` says what the store command did with
// it until this check came: 'less' (stopped, with less said) or 'stuck' (every later step in the checkout stopped).
// Real Git, a local bare repository.
const test = require('node:test');
const { git, ahead, heldBack } = require('./support/toolkit-store-world.cjs');
const { save, move, read, staged, DIED, held, texts, merge, branch, keptEdit, ask } = require('./support/toolkit-store-rows.cjs');

const then = (w, argv) => w.act(argv).code === 0;
// A file nobody has named yet, saved: the checkout goes on working and sends what it kept.
const goesOn = (w, R) => { w.write(`${R}/more.md`, 'more\n'); return then(w, save(`${R}/more.md`)) && ahead(w) === 0; };

test('a step on top of commits still to send stops before it changes anything', t => {
  const NEVER = /^this change and the commits still to send, taken together: .* Nothing was changed\.$/;
  const lines = last => `one\ntwo\nthree\nfour\n${last}\n`;
  const moved = (w, R, text = 'm\n') => { held(w, { [`${R}/m.md`]: text }); return () => heldBack(w, move(`${R}/m.md`, `${R}/n.md`)); };
  const as = (w, R, same) => same && ahead(w) === 1 && staged(w) === '';
  const landsAfter = (w, R, first, argv, files) => then(w, first) && then(w, argv) && ahead(w) === 0 && texts(w, files);
  const G = R => ({ [`${R}/g/x.md`]: 'edited\n', [`${R}/g/y.md`]: 'y\n' });
  ask(t, [
    ['kept', 'a move of a folder with a kept edit in it', 'stuck', keptEdit, NEVER, (w, R, same) => as(w, R, same) && read(w, `${R}/f/x.md`) === 'edited\n' && read(w, `${R}/g/x.md`) === null && landsAfter(w, R, save(`${R}/f/x.md`), move(`${R}/f`, `${R}/g`), G(R))],
    ['kept', 'the same, and another file is saved first', 'stuck', keptEdit, NEVER, (w, R, same) => as(w, R, same) && goesOn(w, R) && then(w, move(`${R}/f`, `${R}/g`)) && texts(w, G(R))],
    ['kept', 'a move of that one file', 'stuck', (w, R) => { keptEdit(w, R); return move(`${R}/f/x.md`, `${R}/z.md`); }, NEVER, (w, R, same) => as(w, R, same) && landsAfter(w, R, save(`${R}/f/x.md`), move(`${R}/f/x.md`, `${R}/z.md`), { [`${R}/z.md`]: 'edited\n' })],
    ['kept', 'a branch that changed a file a kept commit moved', 'stuck', (w, R) => { const keep = moved(w, R, lines('five')); const argv = branch(w, 'side1', r => r.put(`${R}/m.md`, lines('FIVE'))); keep(); return argv; }, NEVER, (w, R, same) => as(w, R, same) && landsAfter(w, R, move(`${R}/m.md`, `${R}/n.md`), merge('side1'), { [`${R}/n.md`]: lines('FIVE') })],
    ['kept', 'a branch that moved a file a kept commit changed', 'stuck', (w, R) => { held(w, { [`${R}/m.md`]: lines('five') }); const argv = branch(w, 'side2', r => r.mv(`${R}/m.md`, `${R}/n.md`)); w.write(`${R}/m.md`, lines('FIVE')); heldBack(w, save(`${R}/m.md`)); return argv; }, NEVER, (w, R, same) => as(w, R, same) && landsAfter(w, R, save(`${R}/m.md`), merge('side2'), { [`${R}/n.md`]: lines('FIVE') })],
    ['kept', 'a save of an edit of a file a kept commit moved', 'stuck', (w, R) => { moved(w, R)(); w.write(`${R}/n.md`, 'edited\n'); return save(`${R}/n.md`); }, NEVER, (w, R, same) => as(w, R, same) && landsAfter(w, R, move(`${R}/m.md`, `${R}/n.md`), save(`${R}/n.md`), { [`${R}/n.md`]: 'edited\n' })],
    ['kept', 'a save of an edit of a file a kept merge moved: the merge runs again beside that edit', 'stuck', (w, R) => { held(w, { [`${R}/m.md`]: 'm\n' }); const argv = branch(w, 'side3', r => r.mv(`${R}/m.md`, `${R}/n.md`)); heldBack(w, argv); w.write(`${R}/n.md`, 'edited\n'); return save(`${R}/n.md`); }, NEVER, (w, R, same) => same && landsAfter(w, R, merge('side3'), save(`${R}/n.md`), { [`${R}/n.md`]: 'edited\n' })],
    ['kept', 'what the checkout and the store share cannot be read', 'less', (w, R) => { const argv = keptEdit(w, R); let looked = false; w.hooks.onCall = ([step, ...rest]) => { if (step === 'read-tree') looked = true; return looked && step === 'merge-base' && !rest.includes('--is-ancestor') ? DIED : undefined; }; return argv; }, /^the last commit that the checkout and the store share could not be read: Git gave no reason/, (w, R, same) => as(w, R, same) && read(w, `${R}/f/x.md`) === 'edited\n'],
  ]);
});
