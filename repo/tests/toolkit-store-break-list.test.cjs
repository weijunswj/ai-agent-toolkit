'use strict';

// toolkit store, the places where a step lets something through or says done, each asked with inputs that meet its
// condition as written and must still be stopped, kept back or named. Every row gives the right answer. `before` says
// what the store command did with it until these checks came: 'same' answer, 'silent' (said done and left something
// out, or sent something unnamed), 'less' (stopped, without the real reason or with a wrong one), 'crash', or 'new'
// (it had no such step). Real Git, a local bare repository.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const { gitSaid } = require('../scripts/toolkit-store-push.cjs');
const { PLANTED, git, commitIn, merging, world, fresh, theirs } = require('./support/toolkit-store-world.cjs');

const save = (...files) => ['save', ...files.flatMap(file => ['--path', file]), '--message', 'm'];
const move = (from, to) => ['move', '--from', from, '--to', to, '--message', 'm'];
const at = (w, file) => path.join(w.dir, ...file.split('/'));
const read = (w, file) => (fs.existsSync(at(w, file)) ? fs.readFileSync(at(w, file), 'utf8') : null);
const staged = w => git(w.dir, 'diff', '--cached', '--name-only', '--no-renames');
const DIED = { status: 3221225794, stdout: '', stderr: '' };
const DIED_SAID = /Git gave no reason \(exit code 3221225794\)/;
const LATE = { status: null, stdout: '', stderr: '', error: { code: 'ETIMEDOUT' } };
const fails = (w, match, result) => { w.hooks.onCall = args => (match(args) ? result : undefined); };
// Another writer, once, right before the first Git step of one of these names.
const during = (w, steps, write) => { let met = false; w.hooks.onCall = ([step]) => { if (!met && steps.includes(step)) { met = true; write(); } return undefined; }; };
// What the store holds before the row.
const held = (w, files) => { theirs(w, r => { for (const [file, text] of Object.entries(files)) r.put(file, text); }); fresh(w); };
// Files the store holds that a disk may not be able to: a link, or two names that are one here.
const heldInGit = (w, entries) => {
  git(w.other, 'pull', '--quiet', '--ff-only', 'origin', 'main');
  const blob = git(w.other, 'rev-parse', 'HEAD:archives/old/kept.md');
  for (const [mode, file] of entries) git(w.other, 'update-index', '--add', '--cacheinfo', `${mode},${blob},${file}`);
  git(w.other, 'commit', '--quiet', '-m', 'held'); git(w.other, 'push', '--quiet', 'origin', 'main');
  for (const dir of [w.other, w.dir]) git(dir, 'config', 'core.symlinks', 'false');
  git(w.other, 'reset', '--quiet', '--hard');
  fresh(w);
};

// Asks every row and lists each wrong one, so one run shows them all.
function ask(t, rows) {
  const w = world(t);
  const wrong = [];
  for (const [index, [place, input, , arrange, said, holds, extra = {}]] of rows.entries()) {
    const R = `archives/r${index}`;
    fresh(w);
    const argv = arrange(w, R);
    const tip = w.remoteTip();
    let run;
    try { run = w.act(argv, extra); } catch (error) { run = { code: null, result: { stopped: `crash: ${error.message}` } }; }
    w.hooks.onCall = null;
    const line = run.code === 0 ? 'done' : run.result.stopped;
    if (said === 'done' ? run.code !== 0 : run.code !== 1 || !said.test(line)) wrong.push(`${place} | ${input} | ${line}`);
    else if (!holds(w, R, w.remoteTip() === tip, tip, run)) wrong.push(`${place} | ${input} | ${line} | but what it left is wrong`);
    // Nothing of a row stays for the next one: `fresh` takes back files only.
    if (merging(w)) git(w.dir, 'merge', '--abort');
    for (const entry of git(w.dir, 'ls-files', '-v').split('\n')) if (!entry.startsWith('H ')) git(w.dir, 'update-index', '--no-assume-unchanged', '--no-skip-worktree', '--', entry.slice(2));
  }
  assert.deepEqual(wrong, []);
}
const unsent = (w, R, same) => same && staged(w) === '';

test('BREAKS: a path in the same letters, a file Git may look at and one it sees: each is asked of every named path', t => {
  const probe = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-letters-'));
  const folds = fs.existsSync(path.join(path.dirname(probe), path.basename(probe).toUpperCase()));
  fs.rmdirSync(probe);
  // A disk that keeps capital and small letters apart has nothing at a path in other letters.
  const letters = said => (folds ? said : /does not exist in the store checkout/);
  // How the disk writes a path that ends like this cannot be read, once the step has seen that it is there.
  const shut = end => { let asked = 0; const native = file => { if (file.split(path.sep).join('/').endsWith(end) && (asked += 1) > 1) throw Object.assign(new Error('shut'), { code: 'EACCES' }); return fs.realpathSync.native(file); }; return { fs: { ...fs, realpathSync: Object.assign(file => fs.realpathSync(file), { native }) } }; };
  const own = (w, dir) => { w.write(`${dir}/in.md`, 'in\n'); git(at(w, dir), 'init', '--quiet'); };
  ask(t, [
    ['letters', 'two folders down, all typed small', 'less', (w, R) => { held(w, { [`${R}/Deep/In/Report.md`]: 'a\n' }); w.write(`${R}/Deep/In/Report.md`, 'changed\n'); return save(`${R}/deep/in/report.md`); }, letters(/has other capital or small letters in Git \(\S+\/Deep\/In\/Report\.md\) and in the folder/), unsent],
    ['letters', 'the folder in other letters, behind one of its files typed right', 'less', (w, R) => { held(w, { [`${R}/Sub/a.md`]: 'a\n', [`${R}/Sub/b.md`]: 'b\n' }); w.write(`${R}/Sub/a.md`, 'changed\n'); w.write(`${R}/Sub/b.md`, 'changed\n'); return save(`${R}/Sub/a.md`, `${R}/sub`); }, letters(/\/sub has other capital or small letters/), unsent],
    ['letters', 'two of Git\'s files that are one on this disk', 'silent', (w, R) => { heldInGit(w, [['100644', `${R}/N.md`], ['100644', `${R}/n.md`]]); w.write(`${R}/n.md`, 'changed\n'); return save(`${R}/n.md`); }, folds ? /has other capital or small letters in Git \(\S+\/N\.md\)/ : 'done', (w, R, same) => same === folds],
    ['letters', 'other letters, and how the disk has them cannot be read', 'less', (w, R) => { held(w, { [`${R}/Sub/a.md`]: 'a\n' }); w.write(`${R}/Sub/a.md`, 'changed\n'); return save(`${R}/sub/a.md`); }, letters(/sub\/a\.md could not be read in the store checkout \(EACCES\)/), unsent, shut('/sub/a.md')],
    ['marks', 'a marked file deep in the second folder of a save', 'same', (w, R) => { held(w, { [`${R}/a/a.md`]: 'a\n', [`${R}/b/c/d.md`]: 'd\n' }); git(w.dir, 'update-index', '--skip-worktree', `${R}/b/c/d.md`); w.write(`${R}/b/c/d.md`, 'changed\n'); w.write(`${R}/a/a.md`, 'changed\n'); return save(`${R}/a`, `${R}/b`); }, /^Git was told not to look at 1 file\(s\) .*b\/c\/d\.md\. Nothing was saved\.$/, unsent],
    ['marks', 'a file marked both ways, in a folder that moves', 'silent', (w, R) => { held(w, { [`${R}/in/a.md`]: 'a\n', [`${R}/in/b.md`]: 'b\n' }); for (const mark of ['--skip-worktree', '--assume-unchanged']) git(w.dir, 'update-index', mark, `${R}/in/b.md`); w.write(`${R}/in/b.md`, 'changed\n'); return move(R, `${R}-to`); }, /^Git was told not to look at 1 file\(s\) .*in\/b\.md\. Nothing was moved\.$/, unsent],
    ['marks', 'a marked file that is gone from the disk, in a folder that moves', 'less', (w, R) => { held(w, { [`${R}/a.md`]: 'a\n', [`${R}/b.md`]: 'b\n' }); git(w.dir, 'update-index', '--assume-unchanged', `${R}/b.md`); fs.rmSync(at(w, `${R}/b.md`)); return move(R, `${R}-to`); }, /^Git was told not to look at 1 file\(s\)/, unsent],
    ['marks', 'the list of them cannot be read before a move', 'new', (w, R) => { held(w, { [`${R}/a.md`]: 'a\n' }); fails(w, args => args[0] === 'ls-files' && args.includes('-v'), DIED); return move(R, `${R}-to`); }, /^the tracked files could not be listed: Git gave no reason \(exit code 3221225794\)\.$/, unsent],
    ['seen', 'a file in a Git repository of its own, behind a good path', 'same', (w, R) => { w.write(`${R}/a.md`, 'a\n'); own(w, `${R}/own`); return save(`${R}/a.md`, `${R}/own/in.md`); }, /^Git sees no file at \S+\/own\/in\.md\b.*\. Nothing was saved\.$/, unsent],
    ['seen', 'a repository of its own that has a commit, below the named folder', 'same', (w, R) => { w.write(`${R}/a.md`, 'a\n'); own(w, `${R}/own`); git(at(w, `${R}/own`), 'add', '-A'); git(at(w, `${R}/own`), '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--quiet', '-m', 'own'); return save(R); }, /own is a link or a nested repository/, unsent],
    ['seen', 'a repository of its own, in a folder that moves', 'same', (w, R) => { held(w, { [`${R}/a.md`]: 'a\n' }); own(w, `${R}/own`); return move(R, `${R}-to`); }, /holds 1 file\(s\) that are not in the store, .*own\/\. Nothing was moved\.$/, unsent],
    ['seen', 'the untracked files cannot be listed before a move', 'less', (w, R) => { held(w, { [`${R}/a.md`]: 'a\n' }); fails(w, args => args[0] === 'ls-files' && args.includes('--others'), DIED); return move(R, `${R}-to`); }, /^the files under the named paths could not be listed: Git gave no reason \(exit code 3221225794\)\. Nothing was moved\.$/, unsent],
  ]);
});

test('BREAKS: a save or a move leaves to another writer what is theirs, and commits only what it checked', t => {
  const mine = (w, R) => { w.write(`${R}/a.md`, 'mine\n'); return save(`${R}/a.md`); };
  const only = (w, R, tip) => git(w.remote, 'diff', '--name-only', tip, 'main') === `${R}/a.md`;
  const stage = (w, file, text) => { w.write(file, text); git(w.dir, 'add', file); };
  const unmoved = (w, R, same) => unsent(w, R, same) && fs.existsSync(at(w, `${R}/a.md`)) && !fs.existsSync(at(w, `${R}-to`));
  ask(t, [
    ['others', 'theirs, whose name starts like ours', 'silent', (w, R) => { during(w, ['add'], () => stage(w, `${R}/a.md.old`, 'theirs\n')); return mine(w, R); }, 'done', (w, R, same, tip) => only(w, R, tip) && staged(w) === `${R}/a.md.old`],
    ['others', 'theirs, outside the store folders', 'less', (w, R) => { during(w, ['add'], () => stage(w, 'notes.txt', 'theirs\n')); return mine(w, R); }, 'done', (w, R, same, tip) => only(w, R, tip) && staged(w) === 'notes.txt'],
    ['others', 'a secret they put into the folder we name', 'same', (w, R) => { w.write(`${R}/a.md`, 'mine\n'); during(w, ['add'], () => stage(w, `${R}/key.md`, `key ${PLANTED}\n`)); return save(R); }, /secret scan found 1 match/, unsent],
    ['others', 'a deletion they stage in the folder we name', 'same', (w, R) => { held(w, { [`${R}/gone.md`]: 'x\n' }); w.write(`${R}/a.md`, 'mine\n'); during(w, ['add'], () => git(w.dir, 'rm', '--quiet', `${R}/gone.md`)); return save(R); }, /gone\.md would be deleted or changed away/, (w, R, same) => same],
    ['others', 'what is staged cannot be read', 'less', (w, R) => { fails(w, args => args[0] === 'diff' && args.includes('--raw'), DIED); return mine(w, R); }, /^the staged change could not be read: Git gave no reason \(exit code 3221225794\)\.$/, (w, R, same) => same],
    ['commit', 'an edit of our own file they stage once it is checked', 'silent', (w, R) => { during(w, ['merge', 'commit'], () => stage(w, `${R}/a.md`, 'theirs\n')); return mine(w, R); }, /^the commit failed, so nothing was pushed: Git said: /, (w, R, same) => same && read(w, `${R}/a.md`) === 'theirs\n'],
    ['commit', 'an edit of the file that moves, staged once it moved', 'less', (w, R) => { held(w, { [`${R}/a.md`]: 'x\n' }); during(w, ['commit-tree', 'commit'], () => stage(w, `${R}/to.md`, 'theirs\n')); return move(`${R}/a.md`, `${R}/to.md`); }, /^the commit failed, so nothing was pushed: Git said: /, (w, R, same) => same && read(w, `${R}/to.md`) === 'theirs\n'],
    ['commit', 'a merge they open before the files move', 'silent', (w, R) => {
      held(w, { [`${R}/a.md`]: 'x\n' });
      git(w.other, 'fetch', '--quiet', 'origin'); git(w.other, 'checkout', '--quiet', '-B', 'hand', 'origin/main');
      commitIn(w.other, `${R}/hand.md`, 'hand\n', 'hand'); git(w.other, 'push', '--quiet', 'origin', 'hand'); git(w.other, 'checkout', '--quiet', '-B', 'main', 'origin/main');
      during(w, ['mv'], () => { git(w.dir, 'fetch', '--quiet', 'origin', 'hand'); spawnSync('git', ['-C', w.dir, 'merge', '--quiet', '--no-commit', '--no-ff', 'FETCH_HEAD']); });
      return move(`${R}/a.md`, `${R}/to.md`);
    }, /^the commit failed, so nothing was pushed: Git said: /, (w, R, same) => same && merging(w)],
    ['commit', 'Git runs out of time as the checkout moves on', 'same', (w, R) => { fails(w, ([step]) => ['merge', 'commit'].includes(step), LATE); return mine(w, R); }, /^git (?:merge|commit) ran out of time \(a busy computer\)/, (w, R, same) => same],
    ['move', 'a link among the files that move', 'same', (w, R) => { heldInGit(w, [['100644', `${R}/a.md`], ['120000', `${R}/link`]]); return move(R, `${R}-to`); }, /link is a link or a nested repository/, unmoved],
    ['move', 'into a folder that is a file of the store', 'crash', (w, R) => { held(w, { [`${R}/a.md`]: 'x\n', [`${R}/file`]: 'x\n' }); return move(`${R}/a.md`, `${R}/file/a.md`); }, /^archives\/r\d+\/file would be deleted or changed away; the store never loses a file this way\.$/, unmoved],
    ['move', 'into a folder that is a file nobody saved', 'crash', (w, R) => { held(w, { [`${R}/a.md`]: 'x\n' }); w.write('archives/taken', 'x\n'); return move(`${R}/a.md`, 'archives/taken/a.md'); }, /^the folder archives\/taken could not be made \(EEXIST\), so nothing was moved\.$/, unmoved],
    ['move', 'what the store holds there cannot be read', 'new', (w, R) => { held(w, { [`${R}/a.md`]: 'x\n' }); fails(w, args => args[0] === 'ls-tree' && args.includes('-r'), DIED); return move(R, `${R}-to`); }, /could not be read in the store checkout: Git gave no reason \(exit code 3221225794\)\.$/, unmoved],
    ['move', 'the check of the files that move cannot be read', 'less', (w, R) => { held(w, { [`${R}/a.md`]: 'x\n' }); fails(w, ([step]) => step === 'diff-tree', DIED); return move(R, `${R}-to`); }, /^the move could not be read, and nothing was moved: Git gave no reason \(exit code 3221225794\)\.$/, unmoved],
  ]);
});

test('BREAKS: a kept copy with a short name, and a half-done merge that looks untouched: each text is still there after', t => {
  const windows = process.platform === 'win32' ? {} : { platform: 'win32', findGit: () => (process.env.PATH || '').split(path.delimiter).map(dir => path.join(dir, 'git')).find(file => fs.existsSync(file)) };
  // A path of 250 letters on the disk, which leaves no room for a whole copy name.
  const long = (w, R, name = 'REPORT.md') => `${R}/${'f'.repeat(120)}/${'g'.repeat(250 - w.dir.length - R.length - name.length - 124)}/${name}`;
  const race = (w, ours) => { for (const [file, text] of ours) w.write(file, text); w.hooks.racePushes = [() => { for (const [file] of ours) w.raceIn(file, 'theirs\n')(); }]; return save(...ours.map(([file]) => file)); };
  const kept = (w, run, texts) => { const copies = run.result.kept_ours; return copies.length === texts.length && new Set(copies).size === texts.length && copies.every((copy, index) => w.remoteFile(copy) === texts[index] && at(w, copy).length <= 259) && !run.result.checkout_behind; };
  const half = (w, R, change) => {
    const lines = (one, two) => `${one}\nb\nc\nd\ne\nf\ng\nh\n${two}\n`;
    held(w, { [`${R}/both.md`]: lines('a', 'i') });
    git(w.other, 'checkout', '--quiet', '-B', 'clash'); commitIn(w.other, `${R}/both.md`, lines('THEIRS', 'THEIRS'), 'theirs'); git(w.other, 'push', '--quiet', '--force', 'origin', 'clash'); git(w.other, 'checkout', '--quiet', 'main');
    commitIn(w.dir, `${R}/both.md`, lines('OURS', 'OURS'), 'ours');
    git(w.dir, 'fetch', '--quiet', 'origin', 'clash');
    spawnSync('git', ['-C', w.dir, 'merge', '--quiet', '--no-commit', '--no-ff', 'FETCH_HEAD']);
    w.write(`${R}/both.md`, change(read(w, `${R}/both.md`).replace(/\r\n/g, '\n')));
    return ['sync'];
  };
  const LEFT = /^the half-done merge also holds work that is not the merge's own, so it was left as it is: \S+both\.md\.$/;
  const there = text => (w, R) => merging(w) && text.test(read(w, `${R}/both.md`));
  ask(t, [
    ['half', 'a note behind the last marker, the first one untouched', 'silent', (w, R) => half(w, R, text => text.replace(/(>{7} .*)(?![^]*>{7} )/, '$1 NOTE')), LEFT, there(/ NOTE$/m)],
    ['half', 'a marker line taken out', 'same', (w, R) => half(w, R, text => text.replace(/^>{7} .*\n/m, '')), LEFT, there(/^={7}$/m)],
    ['half', 'an empty line put at the end', 'same', (w, R) => half(w, R, text => `${text}\n`), LEFT, there(/\n\n$/)],
    ['half', 'whose name for their side cannot be looked up', 'silent', (w, R) => { const argv = half(w, R, text => text); fails(w, args => args[0] === 'rev-parse' && args.includes('--end-of-options'), LATE); return argv; }, LEFT, there(/^>{7} /m)],
    ['copy', 'long paths switched off by name', 'silent', (w, R) => { git(w.dir, 'config', 'core.longpaths', 'false'); return race(w, [[long(w, R), 'ours\n']]); }, 'done', (w, R, same, tip, run) => { git(w.dir, 'config', '--unset', 'core.longpaths'); return kept(w, run, ['ours\n']); }, windows],
    ['copy', 'two long files with one text and one ending', 'silent', (w, R) => race(w, [[long(w, `${R}/a`), 'ours\n'], [long(w, `${R}/b`), 'ours\n']]), 'done', (w, R, same, tip, run) => kept(w, run, ['ours\n', 'ours\n']), windows],
    ['copy', 'a long file beside a short one', 'silent', (w, R) => race(w, [[`${R}/a.md`, 'short\n'], [long(w, R), 'long\n']]), 'done', (w, R, same, tip, run) => kept(w, run, ['short\n', 'long\n']) && run.result.kept_ours[0].endsWith(`/${R}/a.md`), windows],
    ['copy', 'the long path setting cannot be read', 'silent', (w, R) => { fails(w, args => args[0] === 'config' && args.includes('core.longpaths'), DIED); return race(w, [[long(w, R), 'ours\n']]); }, /^the long path setting of the store checkout could not be read: Git gave no reason \(exit code 3221225794\)\.$/, (w, R) => w.remoteFile(long(w, R)) === 'theirs\n' && git(w.dir, 'show', `HEAD:${long(w, R)}`) === 'ours', windows],
  ]);
});

test('BREAKS: a stop gives the real reason, a change that landed is called landed, and no address is shown', t => {
  const mine = (w, R) => { w.write(`${R}/a.md`, 'mine\n'); return save(`${R}/a.md`); };
  const says = (w, R, step, stderr, status = 128) => { fails(w, ([name]) => name === step, { ...DIED, status, stderr }); return mine(w, R); };
  // The first Git step of this name after the send.
  const later = (w, R, step, result) => { let sent = false; w.hooks.onCall = ([name]) => { if (name === 'push') sent = true; return sent && name === step ? result : undefined; }; return mine(w, R); };
  const landed = (w, R, same) => !same && w.remoteFile(`${R}/a.md`) === 'mine\n';
  const keepsLock = (w, R, same, tip, run) => same && !/index\.lock/.test(run.result.next);
  const without = (name, code, match) => ({ fs: { ...fs, [name]: (file, ...rest) => { if (match.test(String(file))) throw Object.assign(new Error(code), { code }); return fs[name](file, ...rest); } } });
  const OWN = /ai-agent-toolkit-store-/;
  ask(t, [
    ['reason', 'two warnings before it died', 'less', (w, R) => says(w, R, 'add', 'warning: one\nwarning: two\n', DIED.status), DIED_SAID, unsent],
    ['reason', 'only a hint before it died', 'less', (w, R) => says(w, R, 'add', 'hint: one\n', DIED.status), DIED_SAID, unsent],
    ['reason', 'nothing but empty lines', 'less', (w, R) => says(w, R, 'add', '\n  \n', DIED.status), DIED_SAID, unsent],
    ['reason', 'what the store holds cannot be told: ended by a signal', 'less', (w, R) => { fails(w, ([step]) => step === 'merge-base', { status: null, signal: 'SIGTERM', stdout: '', stderr: '' }); return mine(w, R); }, /could not (?:be read|say which commits the store holds): Git gave no reason \(ended by SIGTERM\)\.$/, (w, R, same) => same],
    ['reason', 'a history that does not continue the store\'s', 'same', (w, R) => { git(w.dir, 'reset', '--quiet', '--soft', git(w.dir, 'commit-tree', 'HEAD^{tree}', '-m', 'alone')); return mine(w, R); }, /^the kept commits do not continue the store's history\.$/, (w, R, same) => same],
    ['lock', 'a lock on an index of this run\'s own', 'new', (w, R) => says(w, R, 'read-tree', 'fatal: Unable to create \'C:/temp/own/index-1.lock\': File exists.\n'), /index-1\.lock': File exists\.$/, keepsLock],
    ['lock', 'the store\'s own lock, that may not be made', 'less', (w, R) => says(w, R, 'add', 'fatal: Unable to create \'/store/.git/index.lock\': Permission denied\n'), /index\.lock': Permission denied\.$/, keepsLock],
    ['lock', 'a file of that name that cannot be opened', 'less', (w, R) => says(w, R, 'add', 'error: open("archives/index.lock"): Permission denied\nfatal: adding files failed\n'), /Permission denied.*adding files failed\.$/, keepsLock],
    ['after', 'the read of the store runs out of time', 'less', (w, R) => later(w, R, 'fetch', LATE), /^commit \w{7} was sent and the store took it; only the check afterwards did not finish: git fetch ran out of time /, landed],
    ['after', 'the list of its branches dies', 'less', (w, R) => later(w, R, 'ls-remote', DIED), /^commit \w{7} was sent and the store took it; only the check afterwards did not finish: .* \(exit code 3221225794\)\.$/, landed],
    ['after', 'the read of the store dies after a move', 'less', (w, R) => { held(w, { [`${R}/b.md`]: 'mine\n' }); later(w, R, 'fetch', DIED); fs.rmSync(at(w, `${R}/a.md`)); return move(`${R}/b.md`, `${R}/a.md`); }, /was sent and the store took it; only the check afterwards did not finish: .* \(exit code 3221225794\)\.$/, landed],
    ['temp', 'no room for the hooks folder', 'new', mine, /^this computer's temp folder could not be written \(ENOSPC\), so nothing was done\.$/, unsent, without('mkdirSync', 'ENOSPC', /ai-agent-toolkit-store-\w+[\\/]hooks$/)],
    ['temp', 'a refused save whose folder cannot be removed', 'less', (w, R) => { w.write(`${R}/a.md`, `key ${PLANTED}\n`); return save(`${R}/a.md`); }, /secret scan found 1 match/, (w, R, same, tip, run) => unsent(w, R, same) && /temp folder .* could not be removed \(EACCES\)/.test(run.err), without('rmSync', 'EACCES', OWN)],
  ]);
  // A version or a picture size hides no address behind it, and no mail host that starts like one.
  const shown = ['fatal: a/tool@1.2.json,eve@3.example', 'fatal: a/logo@2x.png@4.example', 'fatal: kim@1.2.3.example/x', 'fatal: lee@7.zip.example', 'fatal: bob%402x.example', 'fatal: ops@2x.example.'].filter(line => /\.example/.test(gitSaid(`${line}\n`)));
  assert.deepEqual(shown, []);
});
