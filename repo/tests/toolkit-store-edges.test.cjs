'use strict';

// toolkit store, the edges of a step: what somebody writes, stages or takes back in the instant a step works, what a
// stopped save leaves staged, and whether each step a stop prints works when it is followed. Every row gives the right
// answer. `before` says what the store command did with it until these checks came: 'same' answer, 'silent' (said done and
// named nothing, or lost a text), 'less' (stopped where it had to go on, or with a step that leads nowhere), 'crash', or
// 'new' for a step it did not have. Real Git, a local bare repository.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const { PLANTED, git, commitIn, merging, theirs } = require('./support/toolkit-store-world.cjs');
const { save, move, at, read, staged, DIED, LATE, fails, held, apart, texts, ask, unsent, foldsLetters } = require('./support/toolkit-store-rows.cjs');

const folds = foldsLetters();
const TO = R => `${R}-to`;
const start = (w, R) => { held(w, { [`${R}/a.md`]: 'a\n', [`${R}/b.md`]: 'b\n' }); return move(R, TO(R)); };
const went = (w, R) => texts(w, { [`${TO(R)}/a.md`]: 'a\n', [`${TO(R)}/b.md`]: 'b\n' }) && !w.remoteHas(`${R}/a.md`);
const stage = (w, file, text) => { w.write(file, text); git(w.dir, 'add', file); };
// The answer names these files and no other, and each still has this text on the disk.
const names = (w, run, files) => (run.result.left_out || []).join() === Object.keys(files).join() && Object.entries(files).every(([file, text]) => read(w, file) === text);
// The next command says done.
const then = (w, argv) => w.act(argv).code === 0;

test('BREAKS: a save or a move stops only for what is there, names it, and the step it prints works', t => {
  const KEPT = 'archives/old/kept.md';
  const plain = (w, R) => { held(w, { [`${R}/m.md`]: 'm\n' }); return move(`${R}/m.md`, `${R}/n.md`); };
  const moved = (w, R) => texts(w, { [`${R}/n.md`]: 'm\n' }) && !w.remoteHas(`${R}/m.md`);
  // Once, right before the first Git call that `match` is true for.
  const before = (w, match, act) => { let met = false; w.hooks.onCall = args => { if (!met && match(args)) { met = true; act(); } return undefined; }; };
  const looks = cached => args => args[0] === 'diff' && (args.includes('--name-only') || (cached && args.includes('--quiet'))) && args.includes('--cached') === cached;
  const two = (w, R, files = {}) => { held(w, { [`${R}/old/y.md`]: 'y\n' }); apart(w, { [`${R}/OLD/x.md`]: 'x\n', ...files }); w.write(`${R}/old/new.md`, 'new\n'); return save(`${R}/old/new.md`); };
  const NONE = /^Git keeps nothing under 1 name\(s\) in the named paths \(a link, a pipe or a file in a folder named \.git\), so they would be left out: \S+\. Nothing was /;
  // Another program writes each time the save makes its tree.
  const live = (w, write) => { let looked = 0; w.hooks.onCall = ([step]) => { if (step === 'read-tree') write(looked += 1); return undefined; }; };
  const log = (w, R, last = n => `line ${n}\n`) => { w.write(`${R}/run.log`, 'line\n'); live(w, n => fs.appendFileSync(at(w, `${R}/run.log`), last(n))); return save(R); };
  ask(t, [
    ['clean', 'a changed file that is put back as the move asks', 'crash', (w, R) => { const argv = plain(w, R); w.write(KEPT, 'theirs\n'); before(w, looks(false), () => git(w.dir, 'checkout', '--', KEPT)); return argv; }, 'done', moved],
    ['clean', 'a staged file that is taken back as the move asks', 'same', (w, R) => { const argv = plain(w, R); stage(w, KEPT, 'theirs\n'); before(w, looks(true), () => git(w.dir, 'reset', '--quiet', '--hard')); return argv; }, 'done', moved],
    ['clean', 'a changed file, then the step it prints', 'less', (w, R) => { held(w, { [`${R}/c.md`]: 'c\n' }); const argv = plain(w, R); w.write(`${R}/c.md`, 'changed\n'); return argv; }, /^the store checkout has changed tracked files: \S+\/c\.md\.$/, (w, R, same) => same && then(w, save(`${R}/c.md`)) && then(w, move(`${R}/m.md`, `${R}/n.md`)) && moved(w, R)],
    ['clean', 'a staged file, then the step it prints', 'less', (w, R) => { stage(w, `${R}/s.md`, 's\n'); w.write(`${R}/a.md`, 'a\n'); return save(`${R}/a.md`); }, /^the store checkout already has staged changes: \S+\/s\.md\.$/, (w, R, same, tip, run) => { git(w.dir, 'restore', '--staged', '--', `${R}/s.md`); return same && /git restore --staged -- <file>/.test(run.result.next) && then(w, save(`${R}/a.md`)) && read(w, `${R}/s.md`) === 's\n'; }],
    ['clean', 'a file with a new time only, for a user who asked Git to list such files', 'same', (w, R) => { const argv = plain(w, R); fs.writeFileSync(path.join(w.home, '.gitconfig'), '[diff]\n\tautoRefreshIndex = false\n'); fs.utimesSync(at(w, KEPT), 5, 5); return argv; }, 'done', moved],
    ['clean', 'the changed files cannot be listed', 'same', (w, R) => { const argv = plain(w, R); w.write(KEPT, 'theirs\n'); fails(w, args => looks(false)(args), DIED); return argv; }, /^the changed files could not be read: Git gave no reason \(exit code 3221225794\)\.$/, unsent],
    ...(folds ? [
      ['spelling', 'a save that stops right behind git add', 'less', (w, R) => { const argv = two(w, R); let added = false; w.hooks.onCall = ([step]) => { if (step === 'add') added = true; return added && step === 'rev-parse' ? LATE : undefined; }; return argv; }, /ran out of time/, (w, R, same) => unsent(w, R, same) && then(w, save(`${R}/old/new.md`)) && texts(w, { [`${R}/old/new.md`]: 'new\n' })],
      ['spelling', 'a save that was ended right behind git add', 'less', (w, R) => { const argv = two(w, R); git(w.dir, 'add', `${R}/old/new.md`); assert.equal(staged(w), `${R}/OLD/new.md`); return argv; }, 'done', (w, R) => texts(w, { [`${R}/old/new.md`]: 'new\n' }) && staged(w) === ''],
      ['spelling', 'one that stops for another file, then the step it prints', 'less', (w, R) => { two(w, R, { [`${R}/t/R.md`]: 'one\n', [`${R}/t/r.md`]: 'two\n' }); w.write(`${R}/t/r.md`, 'three\n'); return save(`${R}/old/new.md`, `${R}/t`); }, /are one file on this disk, so your text would replace one of them\. Nothing was saved\.$/, (w, R, same) => {
        const clean = unsent(w, R, same);
        git(w.dir, 'checkout', '--', `${R}/t`); w.write(`${R}/t/r2.md`, 'three\n');
        return clean && then(w, save(`${R}/old/new.md`, `${R}/t`)) && texts(w, { [`${R}/old/new.md`]: 'new\n', [`${R}/t/r2.md`]: 'three\n', [`${R}/t/R.md`]: 'one\n', [`${R}/t/r.md`]: 'two\n' });
      }],
      ['spelling', 'a file somebody else staged in that folder', 'same', (w, R) => { const argv = two(w, R); stage(w, `${R}/old/other.md`, 'theirs\n'); return argv; }, /^the store checkout already has staged changes/, (w, R, same) => same && staged(w) === `${R}/OLD/other.md`],
    ] : []),
    ['live', 'a log another program writes at each look', 'less', (w, R) => { w.write(`${R}/report.md`, 'report\n'); return log(w, R); }, 'done', (w, R, same, tip, run) => texts(w, { [`${R}/report.md`]: 'report\n', [`${R}/run.log`]: 'line\nline 1\nline 2\n' }) && names(w, run, { [`${R}/run.log`]: 'line\nline 1\nline 2\nline 3\n' })],
    ['live', 'a new file at each look', 'less', (w, R) => { w.write(`${R}/report.md`, 'report\n'); live(w, n => w.write(`${R}/part${n}.md`, `${n}\n`)); return save(R); }, 'done', (w, R, same, tip, run) => texts(w, { [`${R}/report.md`]: 'report\n', [`${R}/part1.md`]: '1\n', [`${R}/part2.md`]: '2\n' }) && names(w, run, { [`${R}/part3.md`]: '3\n' })],
    ['live', 'a secret written into it meanwhile', 'same', (w, R) => log(w, R, n => (n === 2 ? `key ${PLANTED}\n` : `line ${n}\n`)), /secret scan found 1 match/, unsent],
    ['live', 'the same log saved again once it is quiet', 'same', (w, R) => { w.act(log(w, R)); w.hooks.onCall = null; return save(R); }, 'done', (w, R, same, tip, run) => texts(w, { [`${R}/run.log`]: read(w, `${R}/run.log`) }) && names(w, run, {})],
    ['never', 'a folder named .git that is no repository, then the step it prints', 'less', (w, R) => { w.write(`${R}/a.md`, 'a\n'); w.write(`${R}/.git/note.md`, 'inside\n'); return save(R); }, NONE, (w, R, same, tip, run) => { const clean = unsent(w, R, same); fs.renameSync(at(w, `${R}/.git`), at(w, `${R}/notes`)); return clean && /^copy the real files into a plain folder there/.test(run.result.next) && then(w, save(R)) && texts(w, { [`${R}/a.md`]: 'a\n', [`${R}/notes/note.md`]: 'inside\n' }); }],
    ['never', 'the same in a folder that moves', 'less', (w, R) => { const argv = start(w, R); w.write(`${R}/.git/note.md`, 'inside\n'); return argv; }, NONE, (w, R, same) => { fs.renameSync(at(w, `${R}/.git`), at(w, `${R}/notes`)); return same && then(w, save(R)) && then(w, move(R, TO(R))) && went(w, R) && texts(w, { [`${TO(R)}/notes/note.md`]: 'inside\n' }); }],
    ['never', 'a link to a folder elsewhere, then the step it prints', 'less', (w, R) => {
      const outside = path.join(w.base, 'outside'); fs.mkdirSync(outside); fs.writeFileSync(path.join(outside, 'o.md'), 'outside\n');
      w.write(`${R}/a.md`, 'a\n'); fs.symlinkSync(outside, at(w, `${R}/link`), 'junction'); return save(R);
    }, process.platform === 'win32' ? NONE : /is a link or a nested repository/, (w, R, same) => { const clean = unsent(w, R, same); fs.unlinkSync(at(w, `${R}/link`)); w.write(`${R}/in/o.md`, 'outside\n'); return clean && then(w, save(R)) && texts(w, { [`${R}/a.md`]: 'a\n', [`${R}/in/o.md`]: 'outside\n' }); }],
  ]);
});

test('BREAKS: sync cancels a half-done merge, and what somebody stages in that instant stays', t => {
  const LINES = one => `${one}\nb\nc\n`;
  // A half-done merge with one conflict and one new file, and `write` right before Git's own cancel.
  const half = (w, R, write = () => {}) => {
    held(w, { [`${R}/both.md`]: LINES('a'), [`${R}/other.md`]: 'other\n' });
    theirs(w, r => { r.put(`${R}/both.md`, LINES('THEIRS')); r.put(`${R}/came.md`, 'came\n'); });
    commitIn(w.dir, `${R}/both.md`, LINES('OURS'), 'ours');
    git(w.dir, 'fetch', '--quiet', 'origin');
    spawnSync('git', ['-C', w.dir, 'merge', '--quiet', '--no-commit', '--no-ff', 'origin/main']);
    assert.ok(merging(w));
    w.hooks.onCall = args => { if (args[0] === 'merge' && args.includes('--abort')) { w.hooks.onCall = null; write(); } return undefined; };
    return ['sync'];
  };
  const STAGED = /^the store checkout already has staged changes: \S+\.$/;
  const text = (w, file) => (read(w, file) || '').replace(/\r/g, '');
  const cancelled = (w, R) => !merging(w) && text(w, `${R}/both.md`) === LINES('OURS') && read(w, `${R}/came.md`) === null;
  const inIndex = (w, file) => `${git(w.dir, 'show', `:${file}`)}\n`;
  const full = { fs: { ...fs, cpSync: () => { throw Object.assign(new Error('full'), { code: 'ENOSPC' }); } } };
  ask(t, [
    ['cancel', 'nothing', 'same', (w, R) => half(w, R), 'done', (w, R, same, tip, run) => cancelled(w, R) && run.result.cancelled_merge && staged(w) === ''],
    ['cancel', 'a new report, then the step it prints', 'silent', (w, R) => half(w, R, () => stage(w, `${R}/their.md`, 'their\n')), STAGED, (w, R) => { const stays = cancelled(w, R) && staged(w) === `${R}/their.md`; git(w.dir, 'restore', '--staged', '--', `${R}/their.md`); return stays && then(w, ['sync']) && read(w, `${R}/their.md`) === 'their\n'; }],
    ['cancel', 'a new report, changed again on the disk', 'less', (w, R) => half(w, R, () => { stage(w, `${R}/their.md`, 'their\n'); w.write(`${R}/their.md`, 'newer\n'); }), STAGED, (w, R) => cancelled(w, R) && read(w, `${R}/their.md`) === 'newer\n' && inIndex(w, `${R}/their.md`) === 'their\n'],
    ['cancel', 'an edit of another file', 'silent', (w, R) => half(w, R, () => stage(w, `${R}/other.md`, 'edited\n')), STAGED, (w, R) => cancelled(w, R) && read(w, `${R}/other.md`) === 'edited\n' && staged(w) === `${R}/other.md`],
    ['cancel', 'a deletion of another file', 'silent', (w, R) => half(w, R, () => git(w.dir, 'rm', '--quiet', `${R}/other.md`)), STAGED, (w, R) => cancelled(w, R) && staged(w) === `${R}/other.md`],
    ['cancel', 'an edit of the file the merge brought', 'silent', (w, R) => half(w, R, () => stage(w, `${R}/came.md`, 'edited\n')), /^the half-done merge could not be cancelled: Git said: .*came\.md/, (w, R) => merging(w) && read(w, `${R}/came.md`) === 'edited\n' && inIndex(w, `${R}/came.md`) === 'edited\n'],
    ['cancel', 'the conflict, solved', 'silent', (w, R) => half(w, R, () => stage(w, `${R}/both.md`, LINES('SOLVED'))), /^the half-done merge could not be cancelled: Git said: .*both\.md/, (w, R) => merging(w) && inIndex(w, `${R}/both.md`) === LINES('SOLVED') && read(w, `${R}/both.md`) === LINES('SOLVED')],
    ['cancel', 'a report that is not staged', 'same', (w, R) => half(w, R, () => w.write(`${R}/their.md`, 'their\n')), 'done', (w, R) => cancelled(w, R) && read(w, `${R}/their.md`) === 'their\n'],
    ['cancel', 'Git ends before its own list is right again, then the step it prints', 'new', (w, R) => half(w, R, () => fails(w, ([step]) => step === 'update-index', DIED)), /^the half-done merge was cancelled, and its files are still staged: its files could not be unstaged: Git gave no reason/, (w, R) => { const left = cancelled(w, R) && staged(w).split('\n'); git(w.dir, 'restore', '--staged', '--', ...left); return left.length === 2 && then(w, ['sync']) && staged(w) === ''; }],
    ['cancel', 'Git\'s list cannot be copied', 'new', (w, R) => half(w, R), /^Git's index could not be copied to this computer's temp folder \(ENOSPC\), so nothing was changed\.$/, (w, R) => merging(w) && then(w, ['sync']) && cancelled(w, R), full],
  ]);
});
