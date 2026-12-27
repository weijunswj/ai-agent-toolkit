'use strict';

// toolkit store, `sync` cancels a half-done merge in the instant that somebody works on a conflict: for each place of
// the cancel, the inputs that could break it. Each row gives the right answer, and no text may be gone. `before` says
// what `sync` did until these checks came: 'same' answer, 'lost' (the text was gone, and `sync` said done), 'other' (it
// went on, and kept the text) or 'new' (a step it did not have). Real Git, a local bare repository.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const { git, merging } = require('./support/toolkit-store-world.cjs');
const { read, staged, at, DIED, ask } = require('./support/toolkit-store-rows.cjs');
const { LINES, SOLVED, BOTH, NAMES, OWN, STEP, kept, half, shape, text, back } = require('./support/toolkit-store-half-merge.cjs');

// `write` comes in the instant before the cancel, once.
const instant = (w, write) => { w.hooks.onCall = args => { if (!args.includes('--abort')) return undefined; w.hooks.onCall = null; write(); return undefined; }; return ['sync']; };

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
