'use strict';

// toolkit store, what "done" may mean: for each named path, the files on this disk, the names Git has for them and the
// texts the store holds must agree, and no other stored text may have changed. Every row is one state in which they can
// differ without a race, and gives the right answer. `before` says what the store command did with it until its last
// look came: 'same' answer, 'silent' (said done and left a text out, replaced one or wrote over one) or 'less' (stopped
// for the wrong reason, or with a Next line that leads nowhere). Real Git, a local bare repository.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { git } = require('./support/toolkit-store-world.cjs');
const { save, move, at, read, staged, DIED, fails, during, held, heldApart, apart, texts, config, quietly, ask, unsent, foldsLetters } = require('./support/toolkit-store-rows.cjs');

const folds = foldsLetters();

test('BREAKS: a save says done only when the store has every named text, and has lost none it had', t => {
  // The disk has the folder in the letters it was made in, here the first ones.
  const two = (w, R, files = {}) => { held(w, { [`${R}/old/y.md`]: 'y\n' }); apart(w, { [`${R}/OLD/x.md`]: 'x\n', ...files }); };
  const mine = (w, R) => { w.write(`${R}/a.md`, 'mine\n'); return save(`${R}/a.md`); };
  const landed = (w, R) => texts(w, { [`${R}/a.md`]: 'mine\n' }) && staged(w) === '';
  ask(t, [
    ['two spellings', 'a new report by its own path, beside another', 'silent', (w, R) => { two(w, R); w.write(`${R}/old/new.md`, 'new\n'); w.write(`${R}/o.md`, 'o\n'); return save(`${R}/old/new.md`, `${R}/o.md`); }, 'done', (w, R) => texts(w, { [`${R}/old/new.md`]: 'new\n', [`${R}/o.md`]: 'o\n' }) && staged(w) === ''],
    ['two spellings', 'a new report alone', 'less', (w, R) => { two(w, R); w.write(`${R}/old/new.md`, 'new\n'); return save(`${R}/old/new.md`); }, 'done', (w, R) => texts(w, { [`${R}/old/new.md`]: 'new\n' }) && staged(w) === ''],
    ['two spellings', 'the folder that has two is not the one the report is in', 'silent', (w, R) => { two(w, R, { [`${R}/old/sub/z.md`]: 'z\n' }); w.write(`${R}/old/sub/new.md`, 'new\n'); w.write(`${R}/o.md`, 'o\n'); return save(`${R}/old/sub/new.md`, `${R}/o.md`); }, 'done', (w, R) => texts(w, { [`${R}/old/sub/new.md`]: 'new\n' })],
    ['two spellings', 'a new folder below it, named whole', 'silent', (w, R) => { two(w, R); w.write(`${R}/old/deep/new.md`, 'new\n'); w.write(`${R}/o.md`, 'o\n'); return save(`${R}/old/deep`, `${R}/o.md`); }, 'done', (w, R) => texts(w, { [`${R}/old/deep/new.md`]: 'new\n' })],
    ['two spellings', 'a new report, typed in the letters the disk does not have, then as the line says', 'less', (w, R) => { two(w, R); w.write(`${R}/OLD/new.md`, 'new\n'); const run = w.act(save(`${R}/OLD/new.md`)); assert.match(run.result.next, /^name it both ways, --path /); return save(`${R}/old/new.md`, `${R}/OLD/new.md`); }, 'done', (w, R) => [`${R}/old/new.md`, `${R}/OLD/new.md`].some(file => texts(w, { [file]: 'new\n' })) && staged(w) === ''],
    ['two spellings', 'the same save once more', 'less', (w, R) => { two(w, R); w.write(`${R}/old/new.md`, 'new\n'); w.act(save(`${R}/old/new.md`)); return save(`${R}/old/new.md`); }, 'done', (w, R, same, tip, run) => texts(w, { [`${R}/old/new.md`]: 'new\n' }) && run.result.already_stored],
    ['two spellings', 'a changed file that Git has by the typed name', 'same', (w, R) => { two(w, R); w.write(`${R}/old/y.md`, 'changed\n'); return save(`${R}/old/y.md`); }, 'done', (w, R) => texts(w, { [`${R}/old/y.md`]: 'changed\n', [`${R}/OLD/x.md`]: 'x\n' })],
    ['two spellings', 'a changed file in the other one of the two', 'less', (w, R) => { two(w, R); w.write(`${R}/OLD/x.md`, 'changed\n'); return save(`${R}/OLD/x.md`); }, 'done', (w, R) => texts(w, { [`${R}/OLD/x.md`]: 'changed\n', [`${R}/old/y.md`]: 'y\n' })],
    ['time and size', 'another text with the time and size Git remembers', 'silent', (w, R) => { held(w, { [`${R}/a.md`]: 'one\n' }); quietly(w, `${R}/a.md`, 'two\n'); return save(`${R}/a.md`); }, /^Git did not take 1 file\(s\) under the named paths as they are on the disk, .*a\.md\. Nothing was saved\.$/, unsent],
    ['time and size', 'line ends the store has and Git would not write now', 'same', (w, R) => { git(w.dir, 'config', 'core.autocrlf', 'true'); apart(w, { [`${R}/a.md`]: 'a\r\nb\r\n' }); w.write(`${R}/n.md`, 'n\r\nm\r\n'); return save(R); }, 'done', (w, R) => { git(w.dir, 'config', '--unset', 'core.autocrlf'); return texts(w, { [`${R}/a.md`]: 'a\r\nb\r\n', [`${R}/n.md`]: 'n\nm\n' }); }],
    ['in between', 'a file written into the named folder once Git had read it', 'silent', (w, R) => { during(w, ['read-tree'], () => w.write(`${R}/b.md`, 'b\n')); w.write(`${R}/a.md`, 'mine\n'); return save(R); }, 'done', (w, R) => landed(w, R) && texts(w, { [`${R}/b.md`]: 'b\n' })],
    ['in between', 'the named file, changed once Git had read it', 'silent', (w, R) => { during(w, ['read-tree'], () => w.write(`${R}/a.md`, 'newest\n')); return mine(w, R); }, 'done', (w, R) => texts(w, { [`${R}/a.md`]: 'newest\n' })],
    ['in between', 'the last look cannot be made', 'new', (w, R) => { fails(w, ([step]) => step === 'hash-object', DIED); return mine(w, R); }, /^the files under the named paths could not be read again: Git gave no reason \(exit code 3221225794\)\.$/, unsent],
    ['settings', 'the user merges with --squash', 'silent', (w, R) => { config(w, '[branch "main"]\n\tmergeoptions = --squash\n'); return mine(w, R); }, 'done', landed],
    ['settings', 'the user wants every merge signed', 'less', (w, R) => { config(w, '[merge]\n\tverifySignatures = true\n'); return mine(w, R); }, 'done', landed],
    ['settings', 'the same, for the one branch', 'less', (w, R) => { config(w, '[branch "main"]\n\tmergeoptions = --verify-signatures\n'); return mine(w, R); }, 'done', landed],
    ['settings', 'the user stashes for a merge, and somebody stages an edit here', 'silent', (w, R) => { config(w, '[merge]\n\tautoStash = true\n'); during(w, ['cat-file'], () => { w.write('archives/old/kept.md', 'theirs\n'); git(w.dir, 'add', 'archives/old/kept.md'); }); return mine(w, R); }, 'done', (w, R) => { return texts(w, { [`${R}/a.md`]: 'mine\n' }) && staged(w) === 'archives/old/kept.md'; }],
    ['settings', 'a file Git ignores here is in the way of theirs', 'silent', (w, R) => { fs.writeFileSync(path.join(w.home, 'ignore'), '*.log\n'); config(w, `[core]\n\texcludesFile = ${path.join(w.home, 'ignore').replace(/\\/g, '/')}\n`); w.write(`${R}/run.log`, 'only here\n'); heldApart(w, { [`${R}/run.log`]: 'theirs\n' }); return ['sync']; }, /^the store checkout could not fast-forward .*would be overwritten by merge: \S+run\.log\.$/, (w, R) => { const kept = read(w, `${R}/run.log`); fs.rmSync(at(w, `${R}/run.log`)); return kept === 'only here\n'; }],
  ].filter(([place]) => folds || place !== 'two spellings'));
});

test('BREAKS: two files of the store that are one on this disk: no step puts one text in place of the other', { skip: folds ? false : 'this disk keeps capital and small letters apart, so no two of them are one' }, t => {
  const twins = (w, R, more = {}) => apart(w, { [`${R}/report.md`]: 'ours\n', [`${R}/Report.md`]: 'THEIRS\n', ...more });
  const both = (w, R) => texts(w, { [`${R}/report.md`]: 'ours\n', [`${R}/Report.md`]: 'THEIRS\n' });
  ask(t, [
    ['twins', 'theirs came while ours was sent, and the folder is saved next', 'silent', (w, R) => { w.write(`${R}/report.md`, 'ours\n'); w.hooks.racePushes = [() => heldApart(w, { [`${R}/Report.md`]: 'THEIRS\n' })]; w.act(save(`${R}/report.md`)); w.write(`${R}/more.md`, 'more\n'); return save(R); }, 'done', (w, R) => both(w, R) && texts(w, { [`${R}/more.md`]: 'more\n' })],
    ['twins', 'the folder is saved with nothing new', 'less', (w, R) => { twins(w, R); return save(R); }, 'done', (w, R, same, tip, run) => same && run.result.already_stored],
    ['twins', 'a new text at their name, with the folder', 'silent', (w, R) => { twins(w, R); w.write(`${R}/report.md`, 'a third text\n'); return save(R); }, /are one file on this disk, so your text would replace one of them\. Nothing was saved\.$/, (w, R, same) => same && both(w, R) && read(w, `${R}/report.md`) === 'a third text\n'],
    ['twins', 'a new text, named both ways as the line before says', 'silent', (w, R) => { twins(w, R); w.write(`${R}/report.md`, 'a third text\n'); return save(`${R}/report.md`, `${R}/Report.md`); }, /are one file on this disk, so your text would replace one of them\. Nothing was saved\.$/, (w, R, same, tip, run) => same && both(w, R) && /a file with a new name/.test(run.result.next)],
    ['twins', 'another file of the folder', 'same', (w, R) => { twins(w, R); w.write(`${R}/more.md`, 'more\n'); return save(`${R}/more.md`); }, 'done', (w, R) => both(w, R) && texts(w, { [`${R}/more.md`]: 'more\n' })],
    ['twins', 'a move elsewhere in this checkout', 'less', (w, R) => { twins(w, R, { [`${R}/m.md`]: 'm\n' }); return move(`${R}/m.md`, `${R}/n.md`); }, /which are one file on this disk, so this checkout always has a changed file\.$/, (w, R, same, tip, run) => same && both(w, R) && /a disk that keeps capital and small letters apart/.test(run.result.next)],
  ]);
});
