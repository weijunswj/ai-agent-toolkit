'use strict';

// toolkit store, `sync` cancels a half-done merge in the instant that somebody solves a conflict on the disk. Each row
// gives the right answer, and no text may be gone. `before` says what `sync` did until these checks came: 'same' answer,
// 'lost' (the text was gone, and `sync` said done), 'other' (it went on, and kept the text) or 'new' (a step it did not
// have). Real Git, a local bare repository.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const { git, merging, theirs } = require('./support/toolkit-store-world.cjs');
const { read, staged, at, DIED, LATE, held, ask } = require('./support/toolkit-store-rows.cjs');
const { LINES, SOLVED, BOTH, half, text, back, stage } = require('./support/toolkit-store-half-merge.cjs');

// Somebody solves a conflict in that instant and does not stage it. Git names the file, the merge and the text stay, and
// both the step it prints and a plain retry end with that text kept.
const NAMES = file => new RegExp(`^the half-done merge could not be cancelled: Git said: .*${file.replace(/[.*+?^$()[\]{}|\\]/g, '\\$&')}`);
const OWN = /^the half-done merge also holds work that is not the merge's own, so it was left as it is: /;
const kept = (w, file, now) => merging(w) && text(w, file) === now;
// `step` is what a stop for other work prints: a text that is staged too stays named until the merge is cancelled by hand.
const STEP = w => { if (spawnSync('git', ['-C', w.dir, 'merge', '--abort']).status !== 0) git(w.dir, 'merge', '--quit'); };
const aside = (w, file, now, step = null) => {
  const again = w.act(['sync']);
  if (again.code !== 1 || !OWN.test(again.result.stopped) || !again.result.stopped.includes(file) || !kept(w, file, now)) return false;
  fs.renameSync(at(w, file), path.join(w.base, 'aside.md'));
  if (step) step(w);
  const last = w.act(['sync']);
  return last.code === 0 && Boolean(last.result.cancelled_merge) === !step && staged(w) === '' && fs.readFileSync(path.join(w.base, 'aside.md'), 'utf8').replace(/\r/g, '') === now;
};
// `write` comes in the instant before the cancel, once.
const instant = (w, write) => { w.hooks.onCall = args => { if (!args.includes('--abort')) return undefined; w.hooks.onCall = null; write(); return undefined; }; return ['sync']; };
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

// Both sides start from `before`; `a` is their change of it, `b` ours.
const shape = (w, R, before, a, b) => {
  held(w, before);
  theirs(w, a);
  for (const [file, now] of Object.entries(b)) { if (now === null) git(w.dir, 'rm', '--quiet', file); else { w.write(file, now); git(w.dir, 'add', '--', file); } }
  git(w.dir, 'commit', '--quiet', '-m', 'ours'); git(w.dir, 'fetch', '--quiet', 'origin');
  spawnSync('git', ['-C', w.dir, 'merge', '--quiet', '--no-commit', '--no-ff', 'origin/main']);
  assert.ok(merging(w));
  return ['sync'];
};

test('a cancel nobody disturbs still ends well for each shape of conflict', t => {
  const ours = files => (w, R, same, tip, run) => run.result.cancelled_merge === true && !merging(w) && staged(w) === '' && git(w.dir, 'status', '--porcelain') === '' && Object.entries(files(R)).every(([file, now]) => text(w, file) === now);
  ask(t, [
    ['shape', 'both added one file', 'same', (w, R) => shape(w, R, { [`${R}/k.md`]: 'k\n' }, r => r.put(`${R}/new.md`, 'theirs\n'), { [`${R}/new.md`]: 'ours\n' }), 'done', ours(R => ({ [`${R}/new.md`]: 'ours\n' }))],
    ['shape', 'we moved a file they changed, and they moved it elsewhere', 'same', (w, R) => shape(w, R, { [`${R}/m.md`]: LINES('m') }, r => r.mv(`${R}/m.md`, `${R}/their.md`), { [`${R}/m.md`]: null, [`${R}/our.md`]: LINES('m') }), 'done', ours(R => ({ [`${R}/our.md`]: LINES('m'), [`${R}/m.md`]: null, [`${R}/their.md`]: null }))],
    ['shape', 'their folder at the name of our file', 'same', (w, R) => shape(w, R, { [`${R}/k.md`]: 'k\n' }, r => r.put(`${R}/x/in.md`, 'theirs\n'), { [`${R}/x`]: 'ours\n' }), 'done', ours(R => ({ [`${R}/x`]: 'ours\n' }))],
    ['shape', 'a name with a space and letters beyond ASCII', 'same', (w, R) => shape(w, R, { [`${R}/caf\u00e9 n.md`]: LINES('a') }, r => r.put(`${R}/caf\u00e9 n.md`, LINES('T')), { [`${R}/caf\u00e9 n.md`]: LINES('O') }), 'done', ours(R => ({ [`${R}/caf\u00e9 n.md`]: LINES('O') }))],
  ]);
});

test('BREAKS: whatever somebody does to a conflicting file in that instant, its text is kept or sync names it', t => {
  const old = new Date(Date.UTC(2020, 0, 1));
  const older = new Date(Date.UTC(2010, 0, 1));
  const names = file => (w, R, same, tip, run) => NAMES(file(R)).test(run.result.stopped) && kept(w, file(R), SOLVED);
  const slow = (w, R, file, change, others = []) => {
    const argv = half(w, R);
    git(w.dir, 'config', 'core.trustctime', 'false'); // Linux has one more time, which no program can set
    for (const each of [file, ...others]) fs.utimesSync(at(w, each), old, old);
    instant(w, () => { w.write(file, change(read(w, file))); fs.utimesSync(at(w, file), old, old); });
    return argv;
  };
  // Our side has Windows line ends in Git and theirs has not, in a checkout that converts them: the merge writes a mix.
  const windows = now => now.replace(/\r?\n/g, '\r\n');
  const mixed = (w, R) => {
    for (const dir of [w.other, w.dir]) git(dir, 'config', 'core.autocrlf', 'false');
    shape(w, R, { [BOTH(R)]: windows(LINES('a')) }, r => r.put(BOTH(R), LINES('THEIRS')), { [BOTH(R)]: windows(LINES('OURS')) });
    git(w.dir, 'merge', '--abort'); git(w.dir, 'config', 'core.autocrlf', 'true');
    spawnSync('git', ['-C', w.dir, 'merge', '--quiet', '--no-commit', '--no-ff', 'origin/main']);
    for (const dir of [w.other, w.dir]) git(dir, 'config', '--unset', 'core.autocrlf');
    fs.writeFileSync(path.join(w.home, '.gitconfig'), '[core]\n\tautocrlf = true\n\tsafecrlf = true\n');
    assert.ok(merging(w));
    return ['sync'];
  };
  const ours = (w, R) => !merging(w) && text(w, BOTH(R)) === LINES('OURS') && staged(w) === '';
  const untrust = w => { git(w.dir, 'config', '--unset', 'core.trustctime'); return true; };
  ask(t, [
    // Which files get the look: every one that conflicts, by its own name.
    ['listed', 'a file both added, solved', 'lost', (w, R) => { shape(w, R, { [`${R}/k.md`]: 'k\n' }, r => r.put(`${R}/new.md`, 'theirs\n'), { [`${R}/new.md`]: 'ours\n' }); return instant(w, () => w.write(`${R}/new.md`, SOLVED)); }, /./, names(R => `${R}/new.md`)],
    ['listed', 'our file beside their folder of that name, solved', 'lost', (w, R) => { shape(w, R, { [`${R}/k.md`]: 'k\n' }, r => r.put(`${R}/x/in.md`, 'theirs\n'), { [`${R}/x`]: 'ours\n' }); return instant(w, () => w.write(`${R}/x~HEAD`, SOLVED)); }, /./, names(R => `${R}/x~HEAD`)],
    ['listed', 'a file moved to two places, solved at ours', 'lost', (w, R) => { shape(w, R, { [`${R}/m.md`]: LINES('m') }, r => r.mv(`${R}/m.md`, `${R}/their.md`), { [`${R}/m.md`]: null, [`${R}/our.md`]: LINES('m') }); return instant(w, () => w.write(`${R}/our.md`, SOLVED)); }, 'done', (w, R) => !merging(w) && text(w, `${R}/our.md`) === SOLVED && staged(w) === ''],
    ['listed', 'a name with letters beyond ASCII, solved', 'lost', (w, R) => { shape(w, R, { [`${R}/caf\u00e9 n.md`]: LINES('a') }, r => r.put(`${R}/caf\u00e9 n.md`, LINES('T')), { [`${R}/caf\u00e9 n.md`]: LINES('O') }); return instant(w, () => w.write(`${R}/caf\u00e9 n.md`, SOLVED)); }, /./, names(R => `${R}/caf\u00e9 n.md`)],
    // The files are read, or it stops: solved ones are named first.
    ['read', 'they cannot be read, and one was solved before', 'same', (w, R) => { const argv = half(w, R); w.write(BOTH(R), SOLVED); w.hooks.onCall = ([step]) => (step === 'update-index' ? DIED : undefined); return argv; }, OWN, (w, R, same, tip, run) => run.result.stopped.includes(BOTH(R)) && kept(w, BOTH(R), SOLVED)],
    ['read', 'they can never be read, then the step it prints', 'new', (w, R) => { const argv = half(w, R); w.hooks.onCall = ([step]) => (step === 'update-index' ? DIED : undefined); return argv; }, /could not be read, so it was left as it is/, (w, R, same, tip, run) => /^run sync again; if it stops here again, copy the files you still need out .*git merge --abort/.test(run.result.next) && merging(w) && (STEP(w), true) && w.act(['sync']).code === 0 && back(w, R) && staged(w) === ''],
    // An edit that keeps the size and the time of a file.
    ['time', 'the same size and time, over a file we took away', 'lost', (w, R) => slow(w, R, `${R}/gone.md`, now => now.replace('G', 'M')), /./, (w, R, same, tip, run) => untrust(w) && NAMES(`${R}/gone.md`).test(run.result.stopped) && merging(w) && /^M/.test(read(w, `${R}/gone.md`))],
    ['time', 'the same with a second conflict of that age', 'lost', (w, R) => slow(w, R, BOTH(R), now => now.replace('THEIRS', 'MYTEXT'), [`${R}/gone.md`]), /./, (w, R, same, tip, run) => untrust(w) && NAMES(BOTH(R)).test(run.result.stopped) && merging(w) && /MYTEXT/.test(read(w, BOTH(R)))],
    ['time', 'the same beside a file that is gone', 'lost', (w, R) => { const argv = slow(w, R, BOTH(R), now => now.replace('THEIRS', 'MYTEXT')); fs.rmSync(at(w, `${R}/gone.md`)); return argv; }, /./, (w, R, same, tip, run) => untrust(w) && NAMES(BOTH(R)).test(run.result.stopped) && merging(w) && /MYTEXT/.test(read(w, BOTH(R)))],
    ['time', 'the same size as its text was judged, and the old time put back right before the cancel', 'lost', (w, R) => { const argv = slow(w, R, BOTH(R), now => now); w.hooks.onCall = args => { if (args[0] === 'cat-file' && !/MYTEXT/.test(read(w, BOTH(R)))) w.write(BOTH(R), read(w, BOTH(R)).replace('THEIRS', 'MYTEXT')); if (args.includes('--abort')) { w.hooks.onCall = null; fs.utimesSync(at(w, BOTH(R)), old, old); } return undefined; }; return argv; }, /./, (w, R, same, tip, run) => untrust(w) && NAMES(BOTH(R)).test(run.result.stopped) && merging(w) && /MYTEXT/.test(read(w, BOTH(R)))],
    ['time', 'an older time as the files are noted, then the same size with that time', 'lost', (w, R) => { const argv = slow(w, R, BOTH(R), now => now); w.hooks.onCall = args => { if (args[0] === 'update-index') fs.utimesSync(at(w, BOTH(R)), older, older); if (args.includes('--abort')) { w.hooks.onCall = null; w.write(BOTH(R), read(w, BOTH(R)).replace('THEIRS', 'MYTEXT')); fs.utimesSync(at(w, BOTH(R)), older, older); } return undefined; }; return argv; }, /./, (w, R, same, tip, run) => untrust(w) && NAMES(BOTH(R)).test(run.result.stopped) && merging(w) && /MYTEXT/.test(read(w, BOTH(R)))],
    ['time', 'its time cannot be read', 'new', (w, R) => half(w, R), /^Git's index could not be copied to this computer's temp folder \(EACCES\), so nothing was changed\.$/, (w, R) => merging(w) && w.act(['sync']).code === 0 && back(w, R), { fs: { ...fs, lstatSync: (file, ...rest) => { if (String(file).endsWith('both file.md')) throw Object.assign(new Error('no'), { code: 'EACCES' }); return fs.lstatSync(file, ...rest); } } }],
    // Where sync says done, no text of theirs is gone.
    ['done', 'the solved file is given another name', 'same', (w, R) => half(w, R, () => { w.write(BOTH(R), SOLVED); fs.renameSync(at(w, BOTH(R)), at(w, `${R}/mine.md`)); }), 'done', (w, R) => back(w, R) && text(w, `${R}/mine.md`) === SOLVED],
    ['done', 'a folder with a text is put in its place', 'same', (w, R) => half(w, R, () => { fs.rmSync(at(w, BOTH(R))); w.write(`${BOTH(R)}/in.md`, SOLVED); }), /^the half-done merge could not be cancelled: /, (w, R) => kept(w, `${BOTH(R)}/in.md`, SOLVED)],
    ['done', 'the file is saved again as it was, at another time, then a plain retry', 'other', (w, R) => half(w, R, () => { fs.writeFileSync(at(w, BOTH(R)), fs.readFileSync(at(w, BOTH(R)))); fs.utimesSync(at(w, BOTH(R)), old, old); }), NAMES('both file.md'), (w, R) => merging(w) && w.act(['sync']).code === 0 && back(w, R) && staged(w) === ''],
    ['done', 'the file is saved again as it was, at the same time', 'same', (w, R) => slow(w, R, BOTH(R), now => now), 'done', (w, R) => untrust(w) && back(w, R) && staged(w) === ''],
    ['done', 'an editor made its mixed line ends one kind, and nobody solved it', 'same', (w, R) => { const argv = mixed(w, R); w.write(BOTH(R), windows(read(w, BOTH(R)))); return argv; }, 'done', ours],
    ['done', 'its line ends are mixed, and Git no longer has the text the merge stored', 'same', (w, R) => { const argv = mixed(w, R); git(w.dir, 'prune', '--expire=now'); return argv; }, 'done', ours],
    ['done', 'both are solved, one in each of two runs', 'lost', (w, R) => half(w, R, () => w.write(BOTH(R), SOLVED)), /./, (w, R) => { w.write(`${R}/gone.md`, SOLVED); const again = w.act(['sync']); return OWN.test(again.result.stopped) && again.result.stopped.includes(BOTH(R)) && again.result.stopped.includes(`${R}/gone.md`) && kept(w, BOTH(R), SOLVED) && kept(w, `${R}/gone.md`, SOLVED); }],
  ]);
});
