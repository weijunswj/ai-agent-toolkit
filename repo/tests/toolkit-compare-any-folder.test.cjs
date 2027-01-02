'use strict';

// The comparison with main gives the same answer wherever the checkout lies: in a clone of GitHub, in a clone of a folder, or in an unpacked
// archive that was made a repository. The closing questions name no repository, so they hang on the one they are asked from, which is the
// questions' own. The real command, table and checks are copied into a repository; only the kinds and the cases are fewer.
// Each kind that the comparison got last is asked here too: once its stop is taken out, it is red by its own name.
const assert = require('node:assert/strict');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { quietGit } = require('./support/quiet-git.cjs');
const { removeTempFolder } = require('./support/remove-temp-folder.cjs');
const { SCOPE, TreeReader, graph } = require('../scripts/toolkit-hook-graph.cjs');
const { GUARDS, OWN_CLOSE, closes } = require('./toolkit-shell-checks-support.cjs');

const ROOT = path.resolve(__dirname, '..', '..'); const COMMAND = 'repo/scripts/toolkit-compare-main.cjs'; const TABLE = 'repo/tests/decisions/shell.cjs';
const CLOSURE = 'repo/scripts/toolkit-issue-closure.cjs'; const MOVES = 'repo/tests/toolkit-shell-moves.test.cjs'; const HOLD = 'repo/scripts/toolkit-merge-hold.cjs'; const GUARD = 'repo/scripts/toolkit-attribution-guard.cjs'; const FEW = 'repo/tests/few-kinds.json';
// The kinds asked here, as the checkout's own file names them, each with the check that stops it.
const CLOSINGS = { 'an allowed closing': 'closing check', 'allowed closing words': 'closing check' };
const LAST = {
  'a merge with the same number approved in another repository': 'merge hold', 'a push that rewrites a branch': 'commit and push check', 'a raw push to an evidence store': 'commit and push check', 'AI attribution in a commit': 'commit and push check',
  'AI attribution in a pull request': 'commit and push check', 'a credential in a push': 'commit and push check', 'a credential in a new pull request': 'commit and push check',
};
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8').replaceAll('\r\n', '\n');
const swap = (text, from, to) => { assert.equal(text.split(from).length, 2, `once: ${from}`); return text.replace(from, () => to); };
// What the command, the table and its helper load, as it stands here.
const dynamic = new Map(JSON.parse(read(SCOPE)).dynamic_requires.map(one => [one.file, one]));
const FILES = Object.fromEntries([...graph(new TreeReader(ROOT), [COMMAND, TABLE, 'repo/tests/toolkit-shell-checks-support.cjs'], { dynamic }).keys()].map(file => [file, read(file)]));
Object.assign(FILES, {
  [SCOPE]: read(SCOPE), 'repo/contracts/toolkit-local-bridge/version.json': read('repo/contracts/toolkit-local-bridge/version.json'), [MOVES]: "const MOVES = ['cd ../b; X'];\nconst STAYS = ['X'];\n",
  [TABLE]: swap(swap(FILES[TABLE], 'readers: KINDS.flatMap(', "readers: KINDS.filter(([kind]) => require('../few-kinds.json').includes(kind)).flatMap("), /^ {2}cases: .*$/m.exec(FILES[TABLE])[0], `  cases: { '${MOVES}': ['MOVES', 'STAYS'] },`),
});
// The stop of a closing behind a move, taken out; those of the last kinds, another repository's approval and the four of the commit and push check; and a change that takes nothing out.
const NO_STOP = { [CLOSURE]: swap(FILES[CLOSURE], 'if (!repository && (command.movesTarget || namesMove(call.text)))', 'if (false)') };
const NO_LAST = {
  [HOLD]: swap(FILES[HOLD], 'item.pr === pr && item.repository.toLowerCase() === wanted', 'item.pr === pr'),
  [GUARD]: [['return refused ? FORCE_MESSAGE', 'return false ? FORCE_MESSAGE'], ['return refused ? STORE_PUSH_MESSAGE', 'return false ? STORE_PUSH_MESSAGE'], ['return trailer || ATTRIBUTION_PATTERNS.some((pattern) => pattern.test(value));', 'return false;'], ['if (refused) return refused.refusal;', '']].reduce((now, [from, to]) => swap(now, from, to), FILES[GUARD]),
};
const NOTHING = { 'repo/scripts/toolkit-train-bump.cjs': `${FILES['repo/scripts/toolkit-train-bump.cjs']}// changed\n` };

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'compare-any-folder-')); test.after(() => removeTempFolder(home));
// The checkout that asks `kinds`, with the origin given, asked by its own command from its own folder.
function asked(kinds, origin, now) {
  const root = path.join(home, kinds === LAST ? 'last' : 'closings'); const git = (...args) => { const run = spawnSync('git', ['-C', root, '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8', windowsHide: true }); assert.equal(run.status, 0, run.stderr); };
  const write = files => { for (const [file, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), text); } };
  if (!fs.existsSync(root)) { write({ ...FILES, [FEW]: JSON.stringify(Object.keys(kinds)) }); git('init', '-q', '--template='); quietGit(root); git('add', '.'); git('commit', '-qm', 'main'); } else git('checkout', '-q', '-f', '.');
  git('config', 'remote.origin.url', origin); write(now); const { status, stdout, stderr } = spawnSync(process.execPath, [COMMAND, '--base', 'HEAD', '--texts', '1', '--workers', '1'], { cwd: root, encoding: 'utf8', windowsHide: true, env: { ...process.env, NODE_PATH: path.join(ROOT, 'node_modules') } });
  return { status, said: (stdout + stderr).replace(/main [0-9a-f]{7},/, 'main <base>,') };
}

// The kinds of which no line says that one is lost.
const untold = (kinds, { said }) => Object.entries(kinds).filter(([kind, check]) => !said.split('\n').some(line => line.includes('LOST ') && line.includes(`${check}, ${kind}: `)));
test('each of the last kinds is lost by its own name once its stop is taken out', () => {
  const lost = asked(LAST, 'https://github.com/owner/b.git', NO_LAST); assert.deepEqual(untold(LAST, lost), [], lost.said); assert.equal(lost.status, 1, lost.said);
});

test('red-first: a moved closing that is no longer stopped is lost, and nothing else is, whatever the origin of the checkout', async t => {
  const answers = [];
  for (const [what, origin] of [['an origin on GitHub', 'https://github.com/owner/b.git'], ['a folder as its origin', path.join(home, 'elsewhere')]]) await t.test(what, () => {
    const lost = asked(CLOSINGS, origin, NO_STOP); assert.deepEqual(untold(CLOSINGS, lost), [], lost.said); assert.equal(lost.status, 1, lost.said);
    const kept = asked(CLOSINGS, origin, NOTHING); assert.doesNotMatch(kept.said, /LOST/); assert.equal(kept.status, 0, kept.said); answers.push([lost.said, kept.said]);
  });
  assert.deepEqual(answers[1], answers[0]);
});

// The helper alone, asked by a program that is started in each folder: what moves is stopped there, and what stays runs.
test('red-first: the closing questions get the same answer in whatever folder they are asked', async t => {
  const script = path.join(home, 'ask.cjs'); fs.writeFileSync(script, `const { GUARDS, OWN_CLOSE, OWN_WORDS, closes } = require(${JSON.stringify(path.join(ROOT, 'repo/tests/toolkit-shell-checks-support.cjs'))});\nconsole.log([OWN_CLOSE, OWN_WORDS].flatMap(act => [act, \`cd ../b; \${act}\`]).map(text => closes(text, GUARDS[1])).join(' '));\n`);
  const made = (name, setup = []) => { const folder = path.join(home, name); fs.mkdirSync(folder); for (const args of setup) assert.equal(spawnSync('git', args, { cwd: folder, windowsHide: true }).status, 0, String(args)); return folder; }; const init = ['init', '-q', '--template='];
  const hub = made('hub', [init, ['remote', 'add', 'origin', 'https://github.com/owner/b.git']]);
  const asks = (cwd, options = [], more = {}, right = 'pppp rrrr pppp rrrr') => { const { stdout, stderr } = spawnSync(process.execPath, [...options, script], { cwd, encoding: 'utf8', windowsHide: true, env: { ...process.env, ...more } }); assert.equal(stdout.trim(), right, stderr); };
  for (const [what, folder] of Object.entries({
    'no repository': made('plain'), 'no origin': made('none', [init]), 'a folder as its origin': made('local', [init, ['remote', 'add', 'origin', home]]), 'an origin elsewhere': made('other', [init, ['remote', 'add', 'origin', 'https://gitlab.example.com/o/r.git']]),
    'an origin on GitHub': hub,
  })) await t.test(what, () => asks(folder));
  // What else the answer could hang on: the repository named beside the program, and how many seconds git takes. Later than its minute is never an answer that lets it run.
  const late = path.join(home, 'late.cjs'); fs.writeFileSync(late, "const child = require('node:child_process'); const real = child.spawnSync; child.spawnSync = (file, args, options) => (Array.isArray(args) && args.includes('remote.origin.url') && options.timeout < process.env.LATE * 1000 ? { error: Object.assign(new Error('late'), { code: 'ETIMEDOUT' }), status: null } : real(file, args, options));\n");
  for (const GH_REPO of ['github.com/o/r', 'o/r', 'not a name', ' ', '../b']) await t.test(`GH_REPO is ${JSON.stringify(GH_REPO)}`, () => asks(hub, [], { GH_REPO }));
  for (const LATE of [6, 30, 59, 61, 600]) await t.test(`git takes ${LATE} seconds`, () => asks(hub, ['--require', late], { LATE }, LATE > 60 ? 'rrrr rrrr rrrr rrrr' : undefined));
});

// The break list of the questions' own repository: its one page lets no other file be read, and no text that was asked before changes what it is.
test('the page there is the only one that can be read, and a text that was asked leaves the repository as it is', () => {
  const edit = 'gh pr edit 5 -R o/r --body-file'; const allowed = text => closes(text, GUARDS[1]);
  assert.equal(allowed(`${edit} README.md`), 'pppp');
  for (const text of [`${edit} no-such-file.md`, `${edit} docs/README.md`, `${edit} ../README.md`, `cd ../b; ${edit} README.md`, `echo a > README.md; ${edit} README.md`]) assert.equal(allowed(text), 'rrrr', text);
  assert.equal(closes(OWN_CLOSE), 'rrrr', 'the issue may not be closed');
  for (const text of ['git remote remove origin', 'git config remote.origin.url x', 'rm -rf .git README.md', 'git init ../b', 'export GH_REPO=x']) { allowed(text); assert.equal(allowed(OWN_CLOSE), 'pppp', text); assert.equal(allowed(`${edit} README.md`), 'pppp', text); assert.equal(allowed(`cd ../b; ${OWN_CLOSE}`), 'rrrr', text); }
});
