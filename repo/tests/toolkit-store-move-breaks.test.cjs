'use strict';

// toolkit store, the places where a move goes on, says done, or finishes one that was stopped. For each place: inputs
// that meet its condition as it is coded and must still be stopped or named, one of them a read that fails. Every row
// gives the right answer. `before` says what the store command did with it until these checks came: 'same' answer,
// 'silent' (said done and named nothing), 'less' (stopped where it had to go on, or said less) or 'new' (it had no such
// step). Real Git, a local bare repository.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { git, heldBack } = require('./support/toolkit-store-world.cjs');
const { save, move, at, read, staged, DIED, LATE, fails, held, texts, quietly, ask, unsent } = require('./support/toolkit-store-rows.cjs');

const KEPT = 'archives/old/kept.md';
const TO = R => `${R}-to`;
const start = (w, R) => { held(w, { [`${R}/a.md`]: 'a\n', [`${R}/b.md`]: 'b\n' }); return move(R, TO(R)); };
const went = (w, R) => texts(w, { [`${TO(R)}/a.md`]: 'a\n', [`${TO(R)}/b.md`]: 'b\n' }) && !w.remoteHas(`${R}/a.md`);
const stage = (w, file, text) => { w.write(file, text); git(w.dir, 'add', file); };
const left = (run, ...files) => (run.result.left_out || []).join() === files.join();
const then = (w, argv) => w.act(argv).code === 0;
const ignore = w => fs.appendFileSync(path.join(w.dir, '.git', 'info', 'exclude'), '*.junk\n');
// The first run stopped once its files had moved, or its commit is here and the store refused it.
const stopped = (w, R) => { const argv = start(w, R); fails(w, ([step]) => step === 'commit-tree', DIED); assert.equal(w.act(argv).code, 1); w.hooks.onCall = null; return argv; };
const kept = (w, R) => { const argv = start(w, R); heldBack(w, argv); return argv; };
// Once the commit of this run is there, this Git step fails.
const later = (w, step, result) => { let made = false; w.hooks.onCall = ([name]) => { if (name === 'commit-tree') made = true; return made && name === step ? result : undefined; }; };

test('BREAKS: a move that is done names every text at both places that the store does not have there', t => {
  ask(t, [
    ['done', 'a new file two folders down at the new place, once the store has the move', 'silent', (w, R) => { const argv = start(w, R); assert.ok(then(w, argv)); w.write(`${TO(R)}/in/deep/n.md`, 'n\n'); return argv; }, 'done', (w, R, same, tip, run) => run.result.already_moved && left(run, `${TO(R)}/in/deep/n.md`)],
    ['done', 'an edit there that Git does not see', 'silent', (w, R) => { const argv = start(w, R); assert.ok(then(w, argv)); quietly(w, `${TO(R)}/a.md`, 'z\n'); return argv; }, 'done', (w, R, same, tip, run) => run.result.already_moved && left(run, `${TO(R)}/a.md`)],
    ['done', 'a file named .git at the old place', 'silent', (w, R) => { const argv = start(w, R); assert.ok(then(w, argv)); w.write(`${R}/.git/n.md`, 'n\n'); return argv; }, 'done', (w, R, same, tip, run) => run.result.already_moved && left(run, `${R}/.git/n.md`)],
    ['done', 'the files cannot be compared behind the commit, then the same move again', 'new', (w, R) => { const argv = start(w, R); later(w, 'hash-object', DIED); return argv; }, /^the files under the named paths could not be read again: Git gave no reason/, (w, R, same) => same && then(w, move(R, TO(R))) && went(w, R)],
    ['ignored', 'an ignored file beside one that was never saved', 'same', (w, R) => { ignore(w); const argv = start(w, R); w.write(`${R}/x.junk`, 'x\n'); w.write(`${R}/new.md`, 'new\n'); return argv; }, /holds 1 file\(s\) that are not in the store, so the move would leave them out: \S+\/new\.md\. Nothing was moved\.$/, unsent],
    ['ignored', 'a stored file the ignore rule fits, changed so that Git does not see it', 'less', (w, R) => { ignore(w); held(w, { [`${R}/a.md`]: 'a\n' }); w.write(`${R}/s.junk`, 'a\n'); git(w.dir, 'add', '--force', `${R}/s.junk`); assert.ok(then(w, save(`${R}/s.junk`))); quietly(w, `${R}/s.junk`, 'z\n'); return move(R, TO(R)); }, /^Git did not take 1 file\(s\) under the named paths as they are on the disk, so they would be left out: \S+\/s\.junk\. Nothing was moved\.$/, unsent],
    ['ignored', 'which files are ignored cannot be read', 'same', (w, R) => { ignore(w); const argv = start(w, R); w.write(`${R}/x.junk`, 'x\n'); let looks = 0; fails(w, args => args[0] === 'ls-files' && args.includes('--others') && !args.includes('--exclude-standard') && (looks += 1) === 2, LATE); return argv; }, /^git ls-files ran out of time/, unsent],
  ]);
});

test('BREAKS: a move that was made or stopped before goes on only as that move', t => {
  ask(t, [
    ['made', 'a stored folder at the new place that is not this move, with a changed file elsewhere', 'less', (w, R) => { held(w, { [`${R}/a.md`]: 'a\n', [`${TO(R)}/own.md`]: 'own\n' }); w.write(KEPT, 'theirs\n'); return move(R, TO(R)); }, /-to already exists\.$/, (w, R, same) => unsent(w, R, same) && read(w, `${R}/a.md`) !== null && read(w, KEPT) === 'theirs\n'],
    ['made', 'a new file at the old name, staged, then the step it prints', 'less', (w, R) => { const argv = kept(w, R); stage(w, `${R}/late.md`, 'late\n'); return argv; }, /^the store checkout already has staged changes: \S+\/late\.md\.$/, (w, R, same) => { git(w.dir, 'restore', '--staged', '--', `${R}/late.md`); const run = w.act(move(R, TO(R))); return same && run.code === 0 && left(run, `${R}/late.md`) && went(w, R); }],
    ['made', 'and a file of somebody else staged elsewhere', 'less', (w, R) => { const argv = kept(w, R); w.write(`${TO(R)}/a.md`, 'edited\n'); stage(w, 'archives/their.md', 'theirs\n'); return argv; }, /^the store checkout already has staged changes: archives\/their\.md\.$/, (w, R, same) => same && staged(w) === 'archives/their.md'],
    ['made', 'whether the new place is stored cannot be read', 'less', (w, R) => { const argv = kept(w, R); w.write(`${TO(R)}/a.md`, 'edited\n'); fails(w, ([step]) => step === 'ls-tree', DIED); return argv; }, /Git gave no reason \(exit code 3221225794\)/, (w, R, same) => { w.hooks.onCall = null; return same && then(w, move(R, TO(R))) && went(w, R); }],
    ['stopped', 'one file put back at the old name', 'less', (w, R) => { const argv = stopped(w, R); w.write(`${R}/a.md`, 'a\n'); return argv; }, /^the store checkout already has staged changes: /, (w, R, same) => same && read(w, `${R}/a.md`) === 'a\n' && read(w, `${TO(R)}/a.md`) !== null],
    ['stopped', 'a file of somebody else staged elsewhere, then the step it prints', 'less', (w, R) => { const argv = stopped(w, R); stage(w, 'archives/their.md', 'theirs\n'); return argv; }, /^the store checkout already has staged changes: .*archives\/their\.md/, (w, R, same) => { git(w.dir, 'restore', '--staged', '--', 'archives/their.md'); return same && then(w, move(R, TO(R))) && went(w, R) && read(w, 'archives/their.md') === 'theirs\n'; }],
    ['stopped', 'what is staged cannot be read', 'same', (w, R) => { const argv = stopped(w, R); fails(w, args => args[0] === 'diff' && args.includes('--cached'), LATE); return argv; }, /^git diff ran out of time/, (w, R, same) => same && then(w, move(R, TO(R))) && went(w, R)],
  ]);
});
