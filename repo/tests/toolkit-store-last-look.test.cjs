'use strict';

// toolkit store, what "done" may mean: for each named path, the files on this disk, the names Git has for them and the
// texts the store holds must agree, and no other stored text may have changed. Every row is one state in which they can
// differ without a race, and gives the right answer. `before` says what the store command did with it until its last
// look came: 'same' answer, 'silent' (said done and left a text out, replaced one or wrote over one) or 'less' (stopped
// for the wrong reason, or with a Next line that leads nowhere). Real Git, a local bare repository.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const { GitHubTransport } = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { git, merging, fresh } = require('./support/toolkit-store-world.cjs');
const { save, move, at, read, staged, DIED, fails, during, held, heldApart, ask, unsent, foldsLetters } = require('./support/toolkit-store-rows.cjs');

const folds = foldsLetters();
// Rows about two names that are one file only where the disk takes capital and small letters as the same.
const here = rows => (folds ? rows : []);
const apart = (w, files) => { heldApart(w, files); fresh(w); };
const texts = (w, files) => Object.entries(files).every(([file, text]) => w.remoteFile(file) === text);
const config = (w, text) => fs.writeFileSync(path.join(w.home, '.gitconfig'), text);
// The file gets another text of the same length, and its time stays the one Git remembers.
const quietly = (w, file, text) => {
  const when = new Date(Date.UTC(2020, 0, 1));
  git(w.dir, 'config', 'core.trustctime', 'false'); // Linux has one more time, which no program can set
  fs.utimesSync(at(w, file), when, when); git(w.dir, 'update-index', '--refresh');
  w.write(file, read(w, file).includes('\r\n') ? text.replace(/\n/g, '\r\n') : text); fs.utimesSync(at(w, file), when, when);
};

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
    ['settings', 'the user stashes for a merge, and somebody stages an edit here', 'silent', (w, R) => { config(w, '[merge]\n\tautoStash = true\n'); during(w, ['cat-file'], () => { w.write('archives/old/kept.md', 'theirs\n'); git(w.dir, 'add', 'archives/old/kept.md'); }); return mine(w, R); }, 'done', (w, R) => { config(w, ''); return texts(w, { [`${R}/a.md`]: 'mine\n' }) && staged(w) === 'archives/old/kept.md'; }],
    ['settings', 'a file Git ignores here is in the way of theirs', 'silent', (w, R) => { fs.writeFileSync(path.join(w.home, 'ignore'), '*.log\n'); config(w, `[core]\n\texcludesFile = ${path.join(w.home, 'ignore').replace(/\\/g, '/')}\n`); w.write(`${R}/run.log`, 'only here\n'); heldApart(w, { [`${R}/run.log`]: 'theirs\n' }); return ['sync']; }, /^the store checkout could not fast-forward .*would be overwritten by merge: \S+run\.log\.$/, (w, R) => { config(w, ''); const kept = read(w, `${R}/run.log`); fs.rmSync(at(w, `${R}/run.log`)); return kept === 'only here\n'; }],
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

test('BREAKS: a move says done only when every text went along, and one that was stopped lands when it is run again', t => {
  const TO = R => `${R}-to`;
  const start = (w, R) => held(w, { [`${R}/a.md`]: 'a\n', [`${R}/b.md`]: 'b\n' });
  const stage = (w, file, text) => { w.write(file, text); git(w.dir, 'add', file); };
  const went = (w, R) => texts(w, { [`${TO(R)}/a.md`]: 'a\n', [`${TO(R)}/b.md`]: 'b\n' }) && !w.remoteHas(`${R}/a.md`);
  // The first run, stopped as `break_` says, and what is done before the second one.
  const stopped = (w, R, break_, then = () => {}) => { start(w, R); break_(); const run = w.act(move(R, TO(R))); assert.equal(run.code, 1, JSON.stringify(run.result)); w.hooks.onCall = null; then(); return move(R, TO(R)); };
  const edit = (w, R) => during(w, ['commit-tree'], () => stage(w, `${TO(R)}/a.md`, 'edited\n'));
  const named = (w, R, same, tip, run) => went(w, R) && run.result.left_out?.join() === `${TO(R)}/a.md` && read(w, `${TO(R)}/a.md`) === 'edited\n';
  ask(t, [
    ...here([
      ['letters', 'to a folder Git has in other letters', 'silent', (w, R) => { held(w, { [`${R}/old/a.md`]: 'a\n', [`${R}/x.md`]: 'x\n' }); return move(`${R}/x.md`, `${R}/OLD/x.md`); }, /^the folder \S+\/OLD is there in other capital or small letters \(\S+\/old\), .* Nothing was moved\.$/, (w, R, same, tip, run) => same && run.result.next.startsWith(`type it as ${R}/old/x.md,`)],
      ['letters', 'to a folder only the disk has', 'silent', (w, R) => { held(w, { [`${R}/x.md`]: 'x\n' }); w.write(`${R}/Loose/l.md`, 'l\n'); return move(`${R}/x.md`, `${R}/loose/in/x.md`); }, /^the folder \S+\/loose is there in other capital or small letters \(\S+\/Loose\)/, (w, R, same) => same],
      ['letters', 'a file out of a folder with two spellings', 'less', (w, R) => { apart(w, { [`${R}/old/y.md`]: 'y\n', [`${R}/OLD/x.md`]: 'x\n' }); return move(`${R}/OLD/x.md`, `${R}/went/x.md`); }, 'done', (w, R) => texts(w, { [`${R}/went/x.md`]: 'x\n', [`${R}/old/y.md`]: 'y\n' })],
      ['letters', 'that folder whole', 'less', (w, R) => { apart(w, { [`${R}/old/y.md`]: 'y\n', [`${R}/OLD/x.md`]: 'x\n' }); return move(`${R}/old`, `${R}/went`); }, /has other capital or small letters in Git/, (w, R, same, tip, run) => same && /^move its files one at a time/.test(run.result.next)],
    ]),
    ['letters', 'to a new folder', 'same', (w, R) => { start(w, R); return move(R, TO(R)); }, 'done', went],
    ['time and size', 'another text there with the time and size Git remembers', 'silent', (w, R) => { start(w, R); quietly(w, `${R}/a.md`, 'z\n'); return move(R, TO(R)); }, /holds 1 file\(s\) whose text is not the one in the store: \S+a\.md\. Nothing was moved\.$/, unsent],
    ['stopped', 'an edit they staged once the files had moved', 'less', (w, R) => stopped(w, R, () => edit(w, R)), 'done', named],
    ['stopped', 'the same, unstaged as the line said', 'less', (w, R) => stopped(w, R, () => edit(w, R), () => git(w.dir, 'restore', '--staged', '.')), 'done', named],
    ['stopped', 'their merge was open, and they committed it with the move in it', 'less', (w, R) => {
      const theirs = `evidence/hand-${path.posix.basename(R)}.md`;
      return stopped(w, R, () => during(w, ['mv'], () => { heldApart(w, { [theirs]: 'hand\n' }); git(w.dir, 'fetch', '--quiet', 'origin'); spawnSync('git', ['-C', w.dir, 'merge', '--quiet', '--no-commit', '--no-ff', 'origin/main']); }), () => { assert.ok(merging(w)); git(w.dir, 'commit', '--quiet', '-m', 'theirs'); });
    }, 'done', went],
    ['stopped', 'an edit they staged there and changed again', 'less', (w, R) => stopped(w, R, () => edit(w, R), () => w.write(`${TO(R)}/a.md`, 'edited twice\n')), 'done', (w, R) => went(w, R) && read(w, `${TO(R)}/a.md`) === 'edited twice\n' && git(w.dir, 'show', `:${TO(R)}/a.md`) === 'edited'],
    ['stopped', 'and stopped again as the branch moved on', 'same', (w, R) => stopped(w, R, () => fails(w, ([step]) => step === 'commit-tree', DIED), () => { fails(w, ([step]) => step === 'merge', DIED); assert.equal(w.act(move(R, TO(R))).code, 1); w.hooks.onCall = null; }), 'done', went],
    ['stopped', 'a source nobody saved, staged by them as it moves', 'less', (w, R) => { w.write(`${R}/a.md`, 'a\n'); during(w, ['mv'], () => git(w.dir, 'add', `${R}/a.md`)); return move(`${R}/a.md`, `${R}/b.md`); }, /^\S+a\.md is not in the store, so there is nothing to move there\.$/, unsent],
  ]);
});

test('BREAKS: a stop names the real cause, never GitHub for a read that ran out of time, and no folder of this account', t => {
  const mine = (w, R) => { w.write(`${R}/a.md`, 'mine\n'); return save(`${R}/a.md`); };
  const same = (w, R, unchanged) => unchanged;
  // What the real GitHub reader makes of this answer of gh.
  const gh = (w, answer, when) => ({ readGitHub: apiPath => (when(apiPath) ? new GitHubTransport({ ghPath: 'gh', run: () => answer }).request('GET', apiPath) : w.deps.readGitHub(apiPath)) });
  const late = { error: Object.assign(new Error('spawnSync gh ETIMEDOUT'), { code: 'ETIMEDOUT' }) };
  const reads = (answer, when) => { let deps; return { get readGitHub() { return deps.readGitHub; }, set world(w) { deps = gh(w, answer, when); } }; };
  const github = (answer, when) => { const extra = reads(answer, when); return [(w, R) => { extra.world = w; return mine(w, R); }, extra]; };
  const [first, firstLate] = github(late, apiPath => !apiPath.includes('/compare/'));
  const [after, afterLate] = github(late, apiPath => apiPath.includes('/compare/'));
  const [out, signedOut] = github({ status: 4, stdout: '', stderr: 'gh auth login' }, () => true);
  let tries = 0;
  const heldOpen = { fs: { ...fs, rmSync: (file, ...rest) => { if (!/ai-agent-toolkit-store-/.test(String(file))) return fs.rmSync(file, ...rest); tries += 1; throw Object.assign(new Error('held'), { code: 'EBUSY' }); } } };
  // No path of this account in anything the step printed.
  const hides = (w, run) => { const text = `${JSON.stringify(run.result)}${run.err}`.replace(/\\+/g, '/'); return [os.homedir(), w.base].every(folder => !text.toLowerCase().includes(folder.replace(/\\/g, '/').toLowerCase())); };
  ask(t, [
    ['cause', 'the objects folder is shut: Git gives four reasons, and the first is the cause', 'less', (w, R) => {
      const sha = spawnSync('git', ['hash-object', '--stdin'], { encoding: 'utf8', input: 'shut out\n' }).stdout.trim();
      fs.writeFileSync(path.join(w.dir, '.git', 'objects', sha.slice(0, 2)), ''); w.write(`${R}/a.md`, 'shut out\n'); return save(`${R}/a.md`);
    }, /^git add refused the paths: Git said: error: unable to create temporary file: [^;]+; .*fatal: adding files failed\.$/, (w, R, unchanged) => { for (const name of fs.readdirSync(path.join(w.dir, '.git', 'objects'))) { const file = path.join(w.dir, '.git', 'objects', name); if (fs.statSync(file).isFile()) fs.rmSync(file); } return unchanged; }],
    ['cause', 'the first read of GitHub runs out of time', 'less', first, /^the store could not be checked on GitHub as private and writable: the read ran out of time \(a slow network or a busy computer\)\.$/, same, firstLate],
    ['cause', 'the compare after the send runs out of time', 'less', after, /^commit \w{7} was sent and the store took it; .*: the read ran out of time \(a slow network or a busy computer\)\.$/, (w, R) => texts(w, { [`${R}/a.md`]: 'mine\n' }), afterLate],
    ['cause', 'gh is not signed in', 'less', out, /: gh is not signed in on this computer\.$/, same, signedOut],
    ['cause', 'the user\'s own Git config cannot be read', 'less', (w, R) => { config(w, '[broken\n'); return mine(w, R); }, /^the top folder of the store checkout could not be read: Git said: fatal: bad config line 1 in file /, (w, R, unchanged, tip, run) => { config(w, ''); return unchanged && hides(w, run); }],
    ['folder', 'a real lock on this run\'s own index', 'less', (w, R) => { during(w, ['read-tree'], () => { const [own] = fs.readdirSync(w.tmp); fs.writeFileSync(path.join(w.tmp, own, 'index-1.lock'), ''); }); return mine(w, R); }, /Unable to create '<temp folder>[\\/]index-1\.lock': File exists/, (w, R, unchanged, tip, run) => unchanged && hides(w, run)],
    ['folder', 'a fetch that names a file of the checkout', 'less', (w, R) => { const name = path.join(w.dir, '.git', 'shallow.lock').replace(/\\/g, '/'); let asked = 0; w.hooks.onCall = ([step]) => (step === 'fetch' && (asked += 1) > 1 ? { status: 128, stdout: '', stderr: `fatal: Unable to create '${name}': Permission denied\n` } : undefined); return mine(w, R); }, /<checkout>\/\.git\/shallow\.lock/, (w, R, unchanged, tip, run) => unchanged && hides(w, run)],
    ['folder', 'a held temp folder: the answer does not wait ten seconds for it', 'less', mine, 'done', (w, R, unchanged, tip, run) => tries > 1 && tries <= 12 && hides(w, run) && /the folder ai-agent-toolkit-store-\w+ in this computer's temp folder could not be removed \(EBUSY\)/.test(run.err), heldOpen],
  ]);
});
