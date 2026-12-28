'use strict';

// The list of toolkit cleanup on a computer with hundreds of scraps: it says each line as it goes and what it did not look
// at, asks Git once for all of them, and no answer that it shares lets a folder go that somebody still needs.

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { byPath, git, world } = require('./support/cleanup-world.cjs');

const CLEANUP = path.resolve(__dirname, '..', 'scripts', 'toolkit-cleanup.cjs');
const DAY = 24 * 60 * 60 * 1000;
const scratch = (w, ...at) => path.join(w.main, '.tmp', ...at);
// Makes a file or folder and everything in it as old as somebody left it 8 days ago.
const age = (at) => {
  if (fs.lstatSync(at).isDirectory()) for (const name of fs.readdirSync(at)) age(path.join(at, name));
  const past = new Date(Date.now() - 8 * DAY);
  fs.utimesSync(at, past, past);
};
const scrap = (w, name, files = { 'a.txt': 'x' }) => {
  for (const [file, text] of Object.entries(files)) { const at = scratch(w, name, file); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, text); }
  return scratch(w, name);
};
const oldScrap = (w, name, files) => { const at = scrap(w, name, files); age(at); return at; };
const asks = (args, word) => args.includes(word);
const failed = { status: 128, stdout: '', stderr: 'fatal: no' };
const late = { status: null, stdout: '', stderr: '', error: Object.assign(new Error('late'), { code: 'ETIMEDOUT' }) };
const names = list => list.map(at => path.basename(at)).sort();

test('red-first: the list asks Git once for all scraps, and looks up each worktree once', t => {
  const w = world(t);
  const trees = ['one', 'two', 'three'].map(name => w.worktree(name));
  const scraps = Array.from({ length: 12 }, (_, k) => oldScrap(w, `scrap-${k}`));
  const count = {};
  const seen = (word) => { count[word] = (count[word] || 0) + 1; };
  const run = (cmd, args, options) => { for (const word of ['ls-files', 'check-ignore']) if (asks(args, word)) seen(word); return w.run(cmd, args, options); };
  const real = at => { if (trees.includes(at)) seen(`real ${path.basename(at)}`); return fs.realpathSync.native(at); };
  const files = { ...fs, realpathSync: Object.assign(real, { native: real }) };
  const plan = w.cleaner({ run, fs: files }).plan({ paths: scraps });
  assert.deepEqual(plan.items.map(item => item.action), scraps.map(() => 'remove'));
  assert.deepEqual(count, { 'ls-files': 1, 'check-ignore': 1, 'real one': 1, 'real two': 1, 'real three': 1 });
});

test('red-first: the age of a folder is known at its first recent file', t => {
  const w = world(t);
  const live = scrap(w, 'live', Object.fromEntries(Array.from({ length: 40 }, (_, k) => [`deep/${k}.txt`, 'x'])));
  let looks = 0;
  const files = { ...fs, lstatSync: (at, ...rest) => { if (String(at).startsWith(`${live}${path.sep}`)) looks += 1; return fs.lstatSync(at, ...rest); } };
  const past = new Date(Date.now() - 8 * DAY);
  fs.utimesSync(live, past, past);
  assert.deepEqual(w.cleaner({ fs: files }).plan({ stale: true }).items, []);
  assert.ok(looks <= 2, `${looks} looks`);
});

test('red-first: each line is out before the next scrap is looked at, says how many are left, and the end says that it is all', t => {
  const w = world(t);
  const trees = ['one', 'two'].map(name => { const tree = w.worktree(name); age(tree); return tree; });
  const file = oldScrap(w, 'zz');
  scrap(w, 'aa-live');
  const events = [];
  const said = w.cli(['plan', '--stale'], { run: (cmd, args, options) => { if (args[1] === trees[1]) events.push('git in two'); return w.run(cmd, args, options); }, stdout: text => events.push(text) });
  assert.equal(said.code, 0, said.err);
  assert.equal(said.err, '');
  const [first, one] = events;
  assert.equal(first, 'Looking at 4. A list that ends without "Looked at all 4" was cut off: what its last line says is left was not looked at.\n');
  assert.equal(one, `- would remove (worktree): ${trees[0]} (2 left to look at)\n`);
  assert.equal(events[2], 'git in two');
  assert.deepEqual(events.filter(text => text !== 'git in two').slice(2), [`- would remove (worktree): ${trees[1]} (1 left to look at)\n`, `- would remove (folder): ${file}\n`, 'Looked at all 4: 3 would go, 1 changed in the last 7 days.\n']);
});

test('red-first: a list that is killed has said its lines, and how many it did not look at', async t => {
  const w = world(t);
  const trees = ['one', 'two', 'three'].map(name => w.worktree(name));
  const child = spawn(process.execPath, [CLEANUP, 'plan', ...trees.flatMap(tree => ['--path', tree])], { cwd: w.main, windowsHide: true, env: { ...process.env, HOME: w.home, USERPROFILE: w.home, GIT_CEILING_DIRECTORIES: w.base } });
  let out = '';
  child.stdout.on('data', (data) => { out += data; if (/left to look at/.test(out)) child.kill('SIGKILL'); });
  await new Promise(done => { child.on('close', done); });
  assert.match(out, /^Looking at 3\. A list that ends without "Looked at all 3" was cut off/);
  assert.match(out, /\n- would remove \(worktree\): .*one \(2 left to look at\)\n/);
  assert.doesNotMatch(out, /\nLooked at all/);
});

test('red-first: after 10 quiet seconds the error output says what it is at; a program that reads --json gets one answer', t => {
  const w = world(t);
  const tree = w.worktree('one');
  const other = scrap(w, 'zz');
  let clock = 0;
  const slow = { clock: () => clock, run: (cmd, args, options) => { clock += 4000; return w.run(cmd, args, options); } };
  const paths = ['--path', tree, '--path', other];
  const plan = w.cli(['plan', ...paths], slow);
  assert.match(plan.err, /^(?:Still reading the list of worktrees\.\n)?(?:Still looking at .*one: 1 left after it\.\n)+(?:Still looking at .*zz: 0 left after it\.\n)?$/);
  const gone = w.cli(['apply', ...paths, '--store', w.storeDir, '--json'], slow);
  assert.equal(gone.err, '');
  const answer = JSON.parse(gone.out);
  assert.deepEqual([answer.complete, answer.not_looked_at, answer.cleaned.worktrees, answer.cleaned.files], [true, [], 1, 1]);
  const again = w.worktree('two');
  const text = w.cli(['apply', '--path', again, '--store', w.storeDir], slow);
  assert.equal(text.out, 'cleaned: 1 worktree (evidence store read back)\n');
  assert.match(text.err, /^(?:Still reading the list of worktrees\.\n)?Still looking at .*two: 0 left after it\.\n[^]*Still reading back the evidence store\.\n[^]*Still removing .*two: 0 left after it\.\n/);
});

test('red-first: --minutes ends the looking, names what was not looked at, and nothing of that goes', async t => {
  const w = world(t);
  const trees = ['one', 'two', 'three'].map(name => w.worktree(name));
  const paths = trees.flatMap(tree => ['--path', tree]);
  // The clock stands still until `at` is asked about, and then so many minutes are over.
  const until = (at, minutes = 6) => { let clock = 0; return { clock: () => clock, run: (cmd, args, options) => { if (at(args)) clock = minutes * 60000; return w.run(cmd, args, options); } }; };
  const inTwo = args => args[1] === trees[1];
  await t.test('the list', () => {
    const said = w.cli(['plan', ...paths, '--minutes', '5'], until(inTwo));
    assert.equal(said.code, 1);
    assert.deepEqual(said.out.split('\n').slice(1), [`- would remove (worktree): ${trees[0]} (2 left to look at)`, `- would remove (worktree): ${trees[1]} (1 left to look at)`, `- not looked at: ${trees[2]}`,
      'Not complete: the time that was given was over with 1 of 3 not looked at. Nothing is known about those, and nothing of them went. Next: run this again with more --minutes, or name some of them with --path.', '']);
    const answer = JSON.parse(w.cli(['plan', ...paths, '--branch', 'main', '--minutes', '5', '--json'], until(inTwo)).out);
    assert.deepEqual([answer.complete, answer.not_looked_at, answer.items.length], [false, [trees[2], 'branch main'], 2]);
  });
  await t.test('time is over before the first one', () => {
    const answer = JSON.parse(w.cli(['plan', ...paths, '--minutes', '5', '--json'], until(() => true)).out);
    assert.deepEqual([answer.complete, answer.not_looked_at, answer.items], [false, trees, []]);
    const said = w.cli(['plan', ...paths, '--minutes', '5'], until(() => true));
    assert.match(said.out, /^Looking at 3\.[^\n]*\nNothing it looked at can be removed without asking\.\n(?:- not looked at: [^\n]*\n){3}Not complete: /);
  });
  await t.test('a removal whose looking took half of the time, so that a second run goes on', () => {
    const extra = ['x1', 'x2'].map(name => w.worktree(name));
    const more = extra.flatMap(tree => ['--path', tree]);
    const said = w.cli(['apply', ...more, '--store', w.storeDir, '--minutes', '5'], until(args => args[1] === extra[0], 3));
    assert.equal(said.code, 1);
    assert.match(said.out, /^cleaned: 1 worktree \(evidence store read back\)\n- not looked at: .*x2\nNot complete: .* 1 of 2 not looked at\./);
    assert.ok(fs.existsSync(path.join(extra[1], 'work.txt')));
    const again = w.cli(['apply', ...more, '--store', w.storeDir, '--minutes', '5'], until(args => args[1] === extra[1], 3));
    assert.equal(again.out, 'cleaned: 1 worktree (evidence store read back)\n');
  });
  await t.test('a removal', () => {
    let looks = 0;
    const said = w.cli(['apply', ...paths, '--store', w.storeDir, '--minutes', '5'], until(args => inTwo(args) && asks(args, '--contains') && (looks += 1) === 2));
    assert.equal(said.code, 1);
    assert.match(said.out, /^cleaned: 2 worktrees \(evidence store read back\)\n- kept, ask the owner: .*three: the time that was given was over before its last look, so nothing of it went\. Run this again\nNot complete: the time that was given was over before everything was removed\. Next: run this again\.\n$/);
    assert.ok(fs.existsSync(path.join(trees[2], 'work.txt')));
    const rest = w.cli(['apply', ...paths, '--store', w.storeDir]);
    assert.equal(rest.out, 'cleaned: 1 worktree (evidence store read back)\n');
  });
  await t.test('a number that is none', () => {
    for (const value of ['0', '-1', 'five', '1e9', '']) assert.equal(w.cli(['plan', '--stale', '--minutes', value]).code, 2, value);
  });
});

// The break list of what the list takes as an answer. [place, input, what main said, what somebody does there, the right
// answer]: 'keeps' with its reason, or 'unnamed' for one that changed lately. `list` changes how Git or the disk answers.
// The right answer is asked of the list and of a removal, and the scrap is there after both.
const ONCE = 'one question to Git for all scraps (ListAnswers)';
const NONE = 'nothing in the scratch folder is tracked (ListAnswers)';
const PLACES = 'the real path of a worktree is looked up once (ListAnswers.real)';
const AGE = 'a recent change leaves a scrap out (#age)';
const FOUND = 'a scratch folder with nothing in it (#staleWork)';
const TRACKED = /^Git tracks files in it$/;
const NOT_IGNORED = /^Git does not ignore it, so it may be real work$/;
const LATE = /^time ran out: Git was still working/;
// Git ignores everything in the scratch folder but this one. A ? in a rule stands for any one character.
const free = (w, at) => fs.writeFileSync(path.join(w.main, '.gitignore'), `/.tmp/*\n!/.tmp/${path.basename(at).replace(/\W/g, '?')}\n`);
const all = args => asks(args, '--stdin');
const deny = (at, call = 'readdirSync', code = 'EACCES') => ({ fs: { ...fs, [call]: (target, ...rest) => { if (String(target) === at) throw Object.assign(new Error(code), { code }); return fs[call](target, ...rest); } } });
const notNamed = 'unnamed';
const once = act => { let done = false; return (...given) => { if (done) return; done = act(...given); }; };
const holdsTree = (w, at) => git(w.main, 'worktree', 'add', '--quiet', '--detach', path.join(at, 'tree'));
const HOLDS = /^it holds a registered worktree/;
const ROWS = [
  [ONCE, 'plain: one that Git does not ignore', 'same', free, NOT_IGNORED],
  [ONCE, 'its name reads as a pattern', 'same', free, NOT_IGNORED, { name: 'a[1]' }],
  [ONCE, 'the question failed', 'same', free, NOT_IGNORED, { run: args => all(args) && failed }],
  [ONCE, 'time ran out in that question', 'same', free, NOT_IGNORED, { run: args => all(args) && late }],
  [ONCE, 'time ran out in every question', 'same', () => {}, LATE, { run: args => asks(args, 'check-ignore') && late }],
  [ONCE, 'somebody adds it to Git right after that question', 'same', () => {}, TRACKED, { after: once((args, w, at) => asks(args, 'check-ignore') && (git(w.main, 'add', '--force', at), true)), onlyApply: true }],
  [NONE, 'plain: a file in it was added', 'same', (w, at) => git(w.main, 'add', '--force', at), TRACKED],
  [NONE, 'one file deep in it is in a commit', 'same', (w, at) => { git(w.main, 'add', '--force', path.join(at, 'deep', 'b.txt')); git(w.main, 'commit', '--quiet', '-m', 'work'); }, TRACKED],
  [NONE, 'the question failed for all, and for it', 'same', () => {}, TRACKED, { run: args => asks(args, 'ls-files') && failed }],
  [NONE, 'time ran out', 'same', () => {}, LATE, { run: args => asks(args, 'ls-files') && late }],
  [PLACES, 'plain: it holds a worktree', 'same', holdsTree, HOLDS],
  [PLACES, 'it holds a worktree without its pointer file', 'same', (w, at) => { holdsTree(w, at); fs.rmSync(path.join(at, 'tree', '.git')); }, HOLDS],
  [PLACES, 'the folder of the worktree in it is gone', 'same', (w, at) => { holdsTree(w, at); fs.rmSync(path.join(at, 'tree'), { recursive: true }); }, HOLDS],
  [PLACES, 'no real path can be read', 'same', holdsTree, HOLDS, { disk: (w, at) => { const native = (target) => { if (String(target).endsWith('tree')) throw new Error('no'); return fs.realpathSync.native(target); }; return { fs: { ...fs, realpathSync: Object.assign(native, { native }) } }; } }],
  [AGE, 'plain: a new file deep in it', 'same', (w, at) => fs.writeFileSync(path.join(at, 'deep', 'new.txt'), 'x'), notNamed, { stale: true }],
  [AGE, 'a part of it cannot be read, the rest is old', 'said nothing', () => {}, /^part of it could not be read, so nobody can tell whether something in it changed in the last 7 days$/, { stale: true, disk: (w, at) => deny(path.join(at, 'deep')) }],
  [AGE, 'the entry of one file cannot be read', 'said nothing', () => {}, /^part of it could not be read, so nobody can tell/, { stale: true, disk: (w, at) => deny(path.join(at, 'deep', 'b.txt'), 'lstatSync', 'EPERM') }],
  [AGE, 'a part of it cannot be read, and a file is new', 'same', (w, at) => fs.writeFileSync(path.join(at, 'a.txt'), 'new'), notNamed, { stale: true, disk: (w, at) => deny(path.join(at, 'deep')) }],
  [AGE, 'it holds more than anybody looks at', 'said nothing', () => {}, /^it holds more than 50000 entries, so nobody can tell/, { stale: true, disk: (w, at) => ({ fs: { ...fs, readdirSync: (target, ...rest) => (target === path.join(at, 'deep') ? Array(50001).fill('b.txt') : fs.readdirSync(target, ...rest)) } }) }],
  [AGE, 'a file of it went while it was looked at', 'same', () => {}, notNamed, { stale: true, disk: (w, at) => deny(path.join(at, 'a.txt'), 'lstatSync', 'ENOENT') }],
];
// Every row has the repository as it was at first: making a new one for each takes minutes on Windows.
let shared = null;
function asFirst(w) {
  shared.start ??= git(w.main, 'rev-parse', 'HEAD');
  fs.rmSync(scratch(w), { recursive: true, force: true });
  git(w.main, 'reset', '--quiet', '--hard', shared.start);
  git(w.main, 'worktree', 'prune');
  fs.mkdirSync(scratch(w, 'worktrees'), { recursive: true });
}
for (const place of [ONCE, NONE, PLACES, AGE]) {
  test(`break list of the list | ${place}`, async (t) => {
    const w = world(t);
    shared = {};
    for (const [, input, main, act, right, { name = 'work', run: answer = () => null, after = () => {}, disk = () => ({}), stale = false, onlyApply = false } = {}] of ROWS.filter(row => row[0] === place)) {
      await t.test(`${input} (main: ${main})`, () => {
        asFirst(w);
        const at = oldScrap(w, name, { 'a.txt': 'x', 'deep/b.txt': 'x' });
        const other = oldScrap(w, 'other');
        act(w, at);
        if (stale) { const past = new Date(Date.now() - 8 * DAY); fs.utimesSync(path.join(at, 'deep'), past, past); fs.utimesSync(at, past, past); }
        const run = (cmd, args, options) => { const given = answer(args) || w.run(cmd, args, options); after(args, w, at); return given; };
        const how = { run, ...disk(w, at) };
        const options = stale ? { stale: true } : { paths: [at, other] };
        for (const result of [...(onlyApply ? [] : [w.cleaner(how).plan(options)]), w.apply(options, how)]) {
          const item = byPath(result, at);
          if (right === notNamed) assert.equal(item, undefined);
          else { assert.equal(item?.action, 'keep', item?.reason); assert.match(item.reason, right); }
        }
        assert.ok(fs.existsSync(path.join(at, 'deep', 'b.txt')), 'nothing of it went');
      });
    }
  });
}

// What the end of a list says about the whole. [input, the scratch folder that cannot be read, its code, the right answer].
test(`break list of the list | ${FOUND}`, async (t) => {
  const w = world(t);
  const NOTHING = 'Nothing here can be removed without asking.\n';
  for (const [input, folder, code, right] of [
    ['plain: the scratch folder cannot be read (main: nothing here)', ['.tmp'], 'EACCES', /^- kept, ask the owner: .*\.tmp: it could not be read \(EACCES\), so nobody can tell what is in it\nNothing here can be removed without asking\.\nLooked at all 1: 1 kept\.\n$/],
    ['the folder of the worktrees cannot be read (main: nothing here)', ['.tmp', 'worktrees'], 'EPERM', /worktrees: it could not be read \(EPERM\), so nobody can tell what is in it\n/],
    ['too many files are open (main: nothing here)', ['.tmp', 'worktrees'], 'EMFILE', /worktrees: it could not be read \(EMFILE\)/],
    ['it is not there', ['.tmp'], 'ENOENT', new RegExp(`^${NOTHING.replaceAll('.', '\\.')}Looked at all 0\\.\\n$`)],
  ]) {
    await t.test(input, () => {
      const at = path.join(w.main, ...folder);
      const gone = code === 'ENOENT' ? { lstatSync: deny(at, 'lstatSync', code).fs.lstatSync } : {};
      const said = w.cli(['plan', '--stale'], { fs: { ...deny(at, 'readdirSync', code).fs, ...gone } });
      assert.match(said.out, right);
    });
  }
  assert.deepEqual(names(fs.readdirSync(path.join(w.main, '.tmp'))), ['worktrees']);
});
