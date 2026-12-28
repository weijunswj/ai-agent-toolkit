'use strict';

// toolkit store, what "done" may mean for a move, also for one that was stopped and is run again, and what a stop may
// blame. Every row gives the right answer. `before` says what the store command did with it until its last look came:
// 'same' answer, 'silent' (said done and left a text out) or 'less' (stopped for the wrong reason, or with a Next line
// that leads nowhere). Real Git, a local bare repository.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const { GitHubTransport } = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { git, merging } = require('./support/toolkit-store-world.cjs');
const { save, move, at, read, DIED, fails, during, held, heldApart, apart, texts, config, quietly, ask, unsent, foldsLetters } = require('./support/toolkit-store-rows.cjs');

const folds = foldsLetters();
// Rows about two names that are one file only where the disk takes capital and small letters as the same.
const here = rows => (folds ? rows : []);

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
      ['letters', 'a file out of a folder with two spellings', 'less', (w, R) => { apart(w, { [`${R}/old/y.md`]: 'y\n', [`${R}/OLD/x.md`]: 'x\n' }); return move(`${R}/old/y.md`, `${R}/went/y.md`); }, 'done', (w, R) => texts(w, { [`${R}/went/y.md`]: 'y\n', [`${R}/OLD/x.md`]: 'x\n' }) && !w.remoteHas(`${R}/old/y.md`)],
      ['letters', 'that folder whole', 'less', (w, R) => { apart(w, { [`${R}/old/y.md`]: 'y\n', [`${R}/OLD/x.md`]: 'x\n' }); return move(`${R}/old`, `${R}/went`); }, /has other capital or small letters in Git/, (w, R, same, tip, run) => same && /^move its files one at a time/.test(run.result.next)],
    ]),
    ['letters', 'to a new folder', 'same', (w, R) => { start(w, R); return move(R, TO(R)); }, 'done', went],
    ['time and size', 'another text there with the time and size Git remembers', 'silent', (w, R) => { start(w, R); quietly(w, `${R}/a.md`, 'z\n'); return move(R, TO(R)); }, /^Git did not take 1 file\(s\) under the named paths as they are on the disk, so they would be left out: \S+a\.md\. Nothing was moved\.$/, unsent],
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
  // Git keeps a text in a folder named by the first two characters of its id. Which folders the sample store has changes
  // with each run, as its commits hold the time, so the text is one whose folder is not there yet.
  const objectsOf = w => path.join(w.dir, '.git', 'objects');
  const folderOf = (w, text) => path.join(objectsOf(w), spawnSync('git', ['hash-object', '--stdin'], { encoding: 'utf8', input: text }).stdout.trim().slice(0, 2));
  const SHUT = Array.from({ length: 40 }, (_, more) => `shut out${'!'.repeat(more)}\n`);
  const shut = (w, R) => {
    const text = SHUT.find(one => !fs.existsSync(folderOf(w, one)));
    assert.ok(text, `the sample store has an object folder for each of the ${SHUT.length} texts, so none can be shut`);
    fs.writeFileSync(folderOf(w, text), ''); w.write(`${R}/a.md`, text); return save(`${R}/a.md`);
  };
  const SHUT_OUT = /^git add refused the paths: Git said: error: unable to create temporary file: [^;]+; .*fatal: adding files failed\.$/;
  const opened = (w, R, unchanged) => { for (const name of fs.readdirSync(objectsOf(w))) { const file = path.join(objectsOf(w), name); if (fs.statSync(file).isFile()) fs.rmSync(file); } return unchanged; };
  // No path of this account in anything the step printed.
  const hides = (w, run) => { const text = `${JSON.stringify(run.result)}${run.err}`.replace(/\\+/g, '/'); return [os.homedir(), w.base].every(folder => !text.toLowerCase().includes(folder.replace(/\\/g, '/').toLowerCase())); };
  ask(t, [
    ['cause', 'the objects folder is shut: Git gives four reasons, and the first is the cause', 'less', shut, SHUT_OUT, opened],
    ['cause', 'the same, in a store that has the folder of the first text already', 'less', (w, R) => { fs.mkdirSync(folderOf(w, SHUT[0]), { recursive: true }); return shut(w, R); }, SHUT_OUT, opened],
    ['cause', 'the first read of GitHub runs out of time', 'less', first, /^the store could not be checked on GitHub as private and writable: the read ran out of time \(a slow network or a busy computer\)\.$/, same, firstLate],
    ['cause', 'the compare after the send runs out of time', 'less', after, /^commit \w{7} was sent and the store took it; .*: the read ran out of time \(a slow network or a busy computer\)\.$/, (w, R) => texts(w, { [`${R}/a.md`]: 'mine\n' }), afterLate],
    ['cause', 'gh is not signed in', 'less', out, /: gh is not signed in on this computer\.$/, same, signedOut],
    ['cause', 'the user\'s own Git config cannot be read', 'less', (w, R) => { config(w, '[broken\n'); return mine(w, R); }, /^the top folder of the store checkout could not be read: Git said: fatal: bad config line 1 in file /, (w, R, unchanged, tip, run) => { return unchanged && hides(w, run); }],
    ['folder', 'a real lock on this run\'s own index', 'less', (w, R) => { during(w, ['read-tree'], () => { const [own] = fs.readdirSync(w.tmp); fs.writeFileSync(path.join(w.tmp, own, 'index-1.lock'), ''); }); return mine(w, R); }, /Unable to create '<temp folder>[\\/]index-1\.lock': File exists/, (w, R, unchanged, tip, run) => unchanged && hides(w, run)],
    ['folder', 'a fetch that names a file of the checkout', 'less', (w, R) => { const name = path.join(w.dir, '.git', 'shallow.lock').replace(/\\/g, '/'); let asked = 0; w.hooks.onCall = ([step]) => (step === 'fetch' && (asked += 1) > 1 ? { status: 128, stdout: '', stderr: `fatal: Unable to create '${name}': Permission denied\n` } : undefined); return mine(w, R); }, /<checkout>\/\.git\/shallow\.lock/, (w, R, unchanged, tip, run) => unchanged && hides(w, run)],
    ['folder', 'a held temp folder: the answer does not wait ten seconds for it', 'less', mine, 'done', (w, R, unchanged, tip, run) => tries > 1 && tries <= 12 && hides(w, run) && /the folder ai-agent-toolkit-store-\w+ in this computer's temp folder could not be removed \(EBUSY\)/.test(run.err), heldOpen],
  ]);
});
