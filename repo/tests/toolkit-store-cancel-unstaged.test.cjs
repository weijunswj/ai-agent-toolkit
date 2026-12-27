'use strict';

// toolkit store, `sync` cancels a half-done merge in the instant that somebody solves a conflict on the disk. Each row
// gives the right answer, and no text may be gone. `before` says what `sync` did until these checks came: 'same' answer,
// 'lost' (the text was gone, and `sync` said done), 'other' (it went on, and kept the text) or 'new' (a step it did not
// have). Real Git, a local bare repository.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { git, merging } = require('./support/toolkit-store-world.cjs');
const { read, staged, at, DIED, LATE, ask } = require('./support/toolkit-store-rows.cjs');
const { LINES, SOLVED, BOTH, NAMES, OWN, STEP, kept, half, shape, text, back, stage } = require('./support/toolkit-store-half-merge.cjs');

const aside = (w, file, now, step = null) => {
  const again = w.act(['sync']);
  if (again.code !== 1 || !OWN.test(again.result.stopped) || !again.result.stopped.includes(file) || !kept(w, file, now)) return false;
  fs.renameSync(at(w, file), path.join(w.base, 'aside.md'));
  if (step) step(w);
  const last = w.act(['sync']);
  return last.code === 0 && Boolean(last.result.cancelled_merge) === !step && staged(w) === '' && fs.readFileSync(path.join(w.base, 'aside.md'), 'utf8').replace(/\r/g, '') === now;
};
const upon = (w, step, write) => { const cancel = w.hooks.onCall; w.hooks.onCall = args => { if (args[0] === step) { w.hooks.onCall = cancel; write(); } return undefined; }; };

test('a conflict that somebody solves and does not stage as a half-done merge is cancelled stops sync, and its text stays', t => {
  const edit = (w, file, to = LINES('SOLVED')) => w.write(file, to);
  ask(t, [
    ['unstaged', 'the conflict, solved', 'lost', (w, R) => half(w, R, () => edit(w, BOTH(R))), /./, (w, R, same, tip, run) => NAMES(BOTH(R)).test(run.result.stopped) && /^move the local files that are not saved aside, then run sync again\.$/.test(run.result.next) && kept(w, BOTH(R), SOLVED) && aside(w, BOTH(R), SOLVED) && back(w, R)],
    ['unstaged', 'the conflict over a file we took away', 'lost', (w, R) => half(w, R, () => edit(w, `${R}/gone.md`)), /./, (w, R, same, tip, run) => NAMES(`${R}/gone.md`).test(run.result.stopped) && kept(w, `${R}/gone.md`, SOLVED) && aside(w, `${R}/gone.md`, SOLVED) && back(w, R) && read(w, `${R}/gone.md`) === null],
    ['unstaged', 'both conflicts', 'lost', (w, R) => half(w, R, () => { edit(w, BOTH(R)); edit(w, `${R}/gone.md`); }), /^the half-done merge could not be cancelled: /, (w, R) => { const again = w.act(['sync']); return kept(w, BOTH(R), SOLVED) && kept(w, `${R}/gone.md`, SOLVED) && again.result.stopped.includes(BOTH(R)) && again.result.stopped.includes(`${R}/gone.md`); }],
    ['unstaged', 'one note of the same length, and the file keeps its time', 'lost', (w, R) => { const argv = half(w, R); const now = text(w, BOTH(R)); const old = new Date(Date.UTC(2020, 0, 1)); git(w.dir, 'config', 'core.trustctime', 'false'); fs.utimesSync(at(w, BOTH(R)), old, old); w.hooks.onCall = args => { if (!args.includes('--abort')) return undefined; w.hooks.onCall = null; w.write(BOTH(R), read(w, BOTH(R)).replace('OURS', 'MINE')); fs.utimesSync(at(w, BOTH(R)), old, old); return undefined; }; assert.match(now, /OURS/); return argv; }, /./, (w, R, same, tip, run) => { git(w.dir, 'config', '--unset', 'core.trustctime'); return NAMES(BOTH(R)).test(run.result.stopped) && merging(w) && /MINE/.test(text(w, BOTH(R))); }],
    ['staged too', 'the conflict, solved', 'other', (w, R) => half(w, R, () => stage(w, BOTH(R), SOLVED)), /./, (w, R, same, tip, run) => NAMES(BOTH(R)).test(run.result.stopped) && kept(w, BOTH(R), SOLVED) && aside(w, BOTH(R), SOLVED, STEP)],
    ['staged too', 'the conflict over a file we took away, and another Git has the list', 'other', (w, R) => half(w, R, () => { stage(w, `${R}/gone.md`, SOLVED); fs.writeFileSync(path.join(w.dir, '.git', 'index.lock'), ''); }), /./, (w, R, same, tip, run) => { fs.rmSync(path.join(w.dir, '.git', 'index.lock')); return NAMES(`${R}/gone.md`).test(run.result.stopped) && kept(w, `${R}/gone.md`, SOLVED) && aside(w, `${R}/gone.md`, SOLVED, STEP); }],
    ['unstaged', 'before the look at its text', 'lost', (w, R) => { const argv = half(w, R); upon(w, 'cat-file', () => edit(w, BOTH(R))); return argv; }, /./, (w, R) => kept(w, BOTH(R), SOLVED) && aside(w, BOTH(R), SOLVED) && back(w, R)],
    ['unstaged', 'a file at a conflict whose own was removed before', 'lost', (w, R) => { const argv = half(w, R, () => edit(w, BOTH(R))); fs.rmSync(at(w, BOTH(R))); return argv; }, /./, (w, R, same, tip, run) => NAMES(BOTH(R)).test(run.result.stopped) && kept(w, BOTH(R), SOLVED) && aside(w, BOTH(R), SOLVED) && back(w, R)],
    ['unstaged', 'a file at a conflict we took away, whose own was removed before', 'lost', (w, R) => { const argv = half(w, R, () => edit(w, `${R}/gone.md`)); fs.rmSync(at(w, `${R}/gone.md`)); return argv; }, 'done', (w, R) => back(w, R) && text(w, `${R}/gone.md`) === SOLVED && staged(w) === ''],
    ['unstaged', 'the conflicting file is only removed: no text goes with it', 'same', (w, R) => half(w, R, () => fs.rmSync(at(w, BOTH(R)))), 'done', (w, R) => back(w, R) && staged(w) === ''],
    ['unstaged', 'an edit right behind the cancel', 'same', (w, R) => { const argv = half(w, R, () => { w.hooks.onCall = ([step]) => { if (step === 'diff') { w.hooks.onCall = null; edit(w, BOTH(R)); } return undefined; }; }); return argv; }, 'done', (w, R) => back(w, R, SOLVED) && staged(w) === ''],
    ['unstaged', 'the files that conflict cannot be read', 'new', (w, R) => { const argv = half(w, R); w.hooks.onCall = ([step]) => (step === 'update-index' ? DIED : undefined); return argv; }, /^the files that conflict in the half-done merge could not be read, so it was left as it is: Git gave no reason/, (w, R) => merging(w) && /OURS/.test(text(w, BOTH(R))) && w.act(['sync']).code === 0 && back(w, R) && staged(w) === ''],
    ['unstaged', 'the clock runs out as they are read', 'new', (w, R) => { const argv = half(w, R); w.hooks.onCall = ([step]) => (step === 'update-index' ? LATE : undefined); return argv; }, /^the files that conflict in the half-done merge could not be read, so it was left as it is: Git ran out of time on this computer\.$/, (w, R) => merging(w) && w.act(['sync']).code === 0 && back(w, R) && staged(w) === ''],
    ['unstaged', 'its copied list cannot be given a time', 'new', (w, R) => half(w, R), /^Git's index could not be copied to this computer's temp folder \(EPERM\), so nothing was changed\.$/, (w, R) => merging(w) && w.act(['sync']).code === 0 && back(w, R), { fs: { ...fs, utimesSync: () => { throw Object.assign(new Error('no'), { code: 'EPERM' }); } } }],
    ['unstaged', 'nobody writes, and Git is asked to refuse other line ends', 'same', (w, R) => { const argv = half(w, R); fs.writeFileSync(path.join(w.home, '.gitconfig'), '[core]\n\tautocrlf = input\n\tsafecrlf = true\n'); w.write(BOTH(R), text(w, BOTH(R)).replace(/\n/g, '\r\n')); return argv; }, 'done', (w, R) => back(w, R)],
  ]);
});

test('a cancel nobody disturbs still ends well for each shape of conflict', t => {
  const ours = files => (w, R, same, tip, run) => run.result.cancelled_merge === true && !merging(w) && staged(w) === '' && git(w.dir, 'status', '--porcelain') === '' && Object.entries(files(R)).every(([file, now]) => text(w, file) === now);
  ask(t, [
    ['shape', 'both added one file', 'same', (w, R) => shape(w, R, { [`${R}/k.md`]: 'k\n' }, r => r.put(`${R}/new.md`, 'theirs\n'), { [`${R}/new.md`]: 'ours\n' }), 'done', ours(R => ({ [`${R}/new.md`]: 'ours\n' }))],
    ['shape', 'we moved a file they changed, and they moved it elsewhere', 'same', (w, R) => shape(w, R, { [`${R}/m.md`]: LINES('m') }, r => r.mv(`${R}/m.md`, `${R}/their.md`), { [`${R}/m.md`]: null, [`${R}/our.md`]: LINES('m') }), 'done', ours(R => ({ [`${R}/our.md`]: LINES('m'), [`${R}/m.md`]: null, [`${R}/their.md`]: null }))],
    ['shape', 'their folder at the name of our file', 'same', (w, R) => shape(w, R, { [`${R}/k.md`]: 'k\n' }, r => r.put(`${R}/x/in.md`, 'theirs\n'), { [`${R}/x`]: 'ours\n' }), 'done', ours(R => ({ [`${R}/x`]: 'ours\n' }))],
    ['shape', 'a name with a space and letters beyond ASCII', 'same', (w, R) => shape(w, R, { [`${R}/caf\u00e9 n.md`]: LINES('a') }, r => r.put(`${R}/caf\u00e9 n.md`, LINES('T')), { [`${R}/caf\u00e9 n.md`]: LINES('O') }), 'done', ours(R => ({ [`${R}/caf\u00e9 n.md`]: LINES('O') }))],
  ]);
});
