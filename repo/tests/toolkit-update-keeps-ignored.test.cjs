'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// An update never writes over a file that git ignores in the folder it moves: it stops, names the file and leaves the
// folder where it was; once the file is out of the way, the same update goes through. Git's own default writes over it.
// One row per input at each place where setup or the session start's updater moves a folder: [input, the person's
// file, the file the update brings, anything else about the folder]. Git is real, on local repositories. The last
// inputs are the break list of the one place that lets a move through: git found nothing in its way. Until the updates
// asked git to stop, each row here lost the person's file.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { loadPrivate } = require('./support/toolkit-fetch-race-fixture.cjs');
const { currentCommit, git, tmpRoot, writeFile } = require('./support/toolkit-local-bridge-fixture.cjs');

const OWN = 'of a person';
// The first two inputs are tried at every place, and there the same update then goes through. The others are tried at
// the first place: git itself is the same everywhere.
const EVERYWHERE = 2;
const INPUTS = [
  ['a file of the same name', 'notes.txt', 'notes.txt'],
  ['a folder, and the update brings a file of that name', 'build/notes.txt', 'build'],
  ['a file in a folder git ignores', 'build/notes.txt', 'build/notes.txt'],
  ['a file, and the update brings a folder of that name', 'build', 'build/notes.txt'],
  ['a second file, while the first is not in the way', 'second.txt', 'second.txt', folder => writeFile(path.join(folder, 'first.txt'), OWN)],
  ['a file, and their own git settings ask to write over it', 'notes.txt', 'notes.txt', (folder, branch) => git(folder, ['config', `branch.${branch}.mergeOptions`, '--overwrite-ignore'])],
  ['two files, both in the way', 'same.txt', 'same.txt', folder => writeFile(path.join(folder, 'also.txt'), OWN)],
  ['a file that only the ignore list of their whole computer names', 'mine.txt', 'mine.txt', (folder) => { const list = path.join(path.dirname(folder), 'ignored'); fs.writeFileSync(list, 'mine.txt\n'); git(folder, ['config', 'core.excludesFile', list]); }],
  ['a file in a repository of their own, in a folder git ignores', 'build/own.txt', 'build/own.txt', folder => git(path.join(folder, 'build'), ['init', '--quiet'])],
  ['a file, and the look for changed files does not tell of any', 'notes.txt', 'notes.txt', folder => git(folder, ['config', 'status.showUntrackedFiles', 'no'])],
];
const branchOf = index => `update-${index}`;

let shared;
// One origin with a first commit, and one branch per input with the files its update brings, made in one start of git.
function origin() {
  if (shared) return shared;
  const root = tmpRoot();
  const bare = path.join(root, 'origin.git');
  git(root, ['init', '--quiet', '--bare', '-b', 'main', bare]);
  const text = words => `data ${Buffer.byteLength(words)}\n${words}\n`;
  const commit = (branch, mark, files, from = '') => `commit refs/heads/${branch}\nmark :${mark}\ncommitter t <t@example.com> 1700000000 +0000\n${text(branch)}${from}${files.map(([file, words]) => `M 100644 inline ${file}\n${text(words)}`).join('')}\n`;
  const first = [...['AGENTS.md', ...['setup-toolkit', 'setup-codex-toolkit-plugin', 'setup-claude-toolkit-plugin', 'toolkit-local-bridge', 'validate-toolkit'].map(name => `repo/scripts/${name}.cjs`)].map(file => [file, '// fixture\n']),
    ['repo/tests/toolkit-local-bridge-hook-light.test.cjs', "require('node:test')('fixture', () => {});\n"]];
  const updates = INPUTS.map(([, , brought], index) => commit(branchOf(index), index + 2, [brought, ...(brought === 'same.txt' ? ['also.txt'] : [])].map(file => [file, 'of the update\n']), 'from :1\n'));
  const made = spawnSync('git', ['fast-import', '--quiet'], { cwd: bare, input: commit('main', 1, first) + updates.join(''), encoding: 'utf8', windowsHide: true });
  assert.equal(made.status, 0, made.stderr);
  shared = { root, bare };
  return shared;
}
test.after(() => { if (shared) fs.rmSync(shared.root, { recursive: true, force: true }); });

const { fastForwardLocalClone, verifyAndUpdateTrustedRepo } = loadPrivate('setup-toolkit-core.cjs', ['fastForwardLocalClone', 'verifyAndUpdateTrustedRepo']);
const { validateAndUpdateRepo } = loadPrivate('toolkit-local-bridge.cjs', ['validateAndUpdateRepo']);
const hub = folder => path.join(path.dirname(folder), 'control', 'current');
const setupArgs = (folder, branch) => ({ repoRoot: folder, repoRemote: origin().bare, repoBranch: branch, repoRootExplicit: true, hub: hub(folder) });
// What each says when it stopped, or '' when the folder moved.
const ownClone = (folder, branch) => { const answer = fastForwardLocalClone({ ...setupArgs(folder, branch), repoRoot: path.join(path.dirname(folder), 'managed') }, folder); return answer.status === 'skipped' ? answer.reason : ''; };
const setup = (folder, branch) => { try { verifyAndUpdateTrustedRepo(setupArgs(folder, branch), []); return ''; } catch (error) { return error.message; } };
const updater = (folder, branch) => { try { validateAndUpdateRepo({ repo_path: folder, repo_remote: origin().bare, repo_branch: branch }, { hook: true, hub: hub(folder) }); return ''; } catch (error) { return error.repoUpdateDetails?.reason || `no reason was given: ${error.message}`; } };

// `behind`: the folder is on the branch, before the update. Else it is on another branch, and the switch brings the file.
const PLACES = [
  ['setup moves the clone of a person on', ownClone, true],
  ['setup moves its managed copy on', setup, true],
  ['setup switches its managed copy back', setup, false],
  ['the updater moves the folder on', updater, true],
  ['the updater switches the folder back', updater, false],
];

let made = 0;
PLACES.forEach(([place, update, behind], nth) => INPUTS.slice(0, nth ? EVERYWHERE : INPUTS.length).forEach(([input, own, brought, more = () => {}], index) => test(`${place} | ${input}`, (t) => {
  for (const way of ['log', 'warn']) t.mock.method(console, way, () => {});
  const branch = branchOf(index);
  const folder = path.join(origin().root, `computer-${made += 1}`, 'toolkit');
  fs.mkdirSync(path.dirname(folder));
  git(origin().root, ['clone', '--quiet', '--config', 'core.autocrlf=false', '--branch', branch, origin().bare, folder]);
  git(folder, behind ? ['reset', '--quiet', '--hard', 'origin/main'] : ['switch', '--quiet', '-c', 'other', 'origin/main']);
  fs.writeFileSync(path.join(folder, '.git', 'info', 'exclude'), 'notes.txt\nfirst.txt\nsecond.txt\nsame.txt\nalso.txt\nbuild\n');
  writeFile(path.join(folder, own), OWN);
  more(folder, branch);
  const place = () => git(folder, ['log', '-1', '--format=%H %D']);
  const before = place();

  const said = update(folder, branch);
  assert.equal(fs.readFileSync(path.join(folder, own), 'utf8'), OWN, 'the file of the person is as it was');
  if (own === 'same.txt') { assert.equal(fs.readFileSync(path.join(folder, 'also.txt'), 'utf8'), OWN); assert.match(said, /also\.txt/); }
  assert.match(said, /untracked (?:working tree )?files/);
  assert.ok(said.split(/\s+/).some(word => [own, brought].includes(word)), `it names the file: ${said}`);
  assert.equal(place(), before, 'the folder did not move');

  if (index >= EVERYWHERE) return;
  fs.renameSync(path.join(folder, own.split('/')[0]), path.join(path.dirname(folder), 'moved-aside'));
  assert.equal(update(folder, branch), '', 'the same update goes through once the file is out of the way');
  assert.equal(currentCommit(folder), git(folder, ['rev-parse', `origin/${branch}`]));
  assert.equal(fs.readFileSync(path.join(folder, brought), 'utf8').trim(), 'of the update');
})));
