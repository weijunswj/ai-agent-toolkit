'use strict';

// bump-version.cjs --next, the version bump at merge time: it takes the next version after the base's at
// the level the branch's own notes name, folds those notes into the CHANGELOG, sets each readers gate the
// branch changed, and refuses a branch that is not ready without writing. It is a file of its own, beside
// toolkit-version.test.cjs, so that each stays well inside its time limit on Windows.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { FRAGMENT, NOTES, SKILL, gitCopy, withParser } = require('./support/version-lane.cjs');
const { readersFirstProblems } = require('../scripts/toolkit-readers-first.cjs');
const { TOOLKIT_VERSION, VERSION_REL_PATH, readToolkitVersion } = require('../scripts/toolkit-version.cjs');
const { MANIFEST_REL_PATHS, bumpNext } = require('../scripts/bump-version.cjs');
const { LIST_REL_PATH } = require('../scripts/toolkit-installed-files.cjs');
const { CHANGELOG_REL_PATH, changelogAt, changelogHeadings, nextVersion, topChangelogVersion, versionProblems } = require('../scripts/toolkit-version-at-merge.cjs');

const repoRoot = path.resolve(__dirname, '..', '..');

for (const [level, said] of [['patch', /^The notes ask for a minor release, and --next patch set a patch one instead\.$/m], ['minor', null]]) {
  test(`--next ${level} says so only when the level typed is not the one the notes ask for`, (t) => {
    const lane = gitCopy(t);
    lane.write(FRAGMENT, NOTES.replace('### Lane', '### Added'));
    lane.commit('lane work');
    const result = lane.bump('--next', level, '--base', 'base');
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.ok(result.stdout.includes(`Toolkit version is now ${nextVersion(TOOLKIT_VERSION, level)} `), result.stdout);
    if (said) assert.match(result.stdout, said);
    else assert.doesNotMatch(result.stdout, /The notes ask for/);
  });
}

test('--next sets the base version plus one, folds the fragment and bumps a changed Projects skill', (t) => {
  const lane = gitCopy(t);
  lane.write(FRAGMENT, NOTES.replace('### Lane', '### Added'));
  lane.write(SKILL, `${lane.read(SKILL)}\n- A lane rule.\n`);
  lane.commit('lane work');
  assert.deepEqual(versionProblems({ workspace: lane.copy, base: 'base' }), [], 'a lane holding the base version passes CI');
  const rootRules = lane.read('AGENTS.md');

  const result = lane.bump('--next', '--base', 'base');
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const expected = nextVersion(TOOLKIT_VERSION, 'minor');
  assert.ok(result.stdout.includes(`Toolkit version is now ${expected} `), result.stdout);
  assert.ok(result.stdout.includes(`base at ${lane.run('rev-parse', 'base')} was ${TOOLKIT_VERSION}`), result.stdout);
  assert.ok(!result.stdout.includes('Older copies must update'), 'a release without the section names no min_toolkit raise');
  assert.equal(readToolkitVersion(path.join(lane.copy, ...VERSION_REL_PATH.split('/'))), expected);
  for (const rel of MANIFEST_REL_PATHS) assert.equal(JSON.parse(lane.read(rel)).version, expected, rel);
  assert.ok(lane.read('README.md').includes(`toolkit=${expected} `), 'markers carry the new version');
  // Root AGENTS.md is all hand-written, so a bump (which runs both syncs with --write) leaves it as it was.
  assert.equal(lane.read('AGENTS.md'), rootRules, 'the bump leaves root AGENTS.md unchanged');
  const changelog = lane.read(CHANGELOG_REL_PATH);
  assert.equal(topChangelogVersion(changelog), expected);
  assert.ok(changelog.includes(`## ${expected} (lane work)\n\n### Added\n\n- **A change:** what it does.\n\n## ${TOOLKIT_VERSION}`), 'the notes sit under the new heading, above the base entry');
  assert.equal(fs.existsSync(path.join(lane.copy, FRAGMENT)), false, 'the fragment is folded away');
  assert.ok(fs.existsSync(path.join(lane.copy, 'repo/docs/changelog.d/README.md')), 'the folder guide stays');
  assert.match(lane.read(SKILL), /^Version: \d{4}-\d{2}-\d{2}\.\d+$/m);
  assert.notEqual(/^Version: (.*)$/m.exec(lane.read(SKILL))[1], /^Version: (.*)$/m.exec(fs.readFileSync(path.join(repoRoot, SKILL), 'utf8'))[1]);

  lane.commitTracked('bump');
  assert.deepEqual(versionProblems({ workspace: lane.copy, base: 'base' }), [], 'the bumped head passes CI');
  const validation = spawnSync(process.execPath, [path.join(lane.copy, 'repo', 'scripts', 'validate-toolkit.cjs')], { cwd: lane.copy, encoding: 'utf8', env: withParser({ ...process.env, DIFF_BASE: 'base' }) });
  assert.equal(validation.status, 0, validation.stderr || validation.stdout);
});

test('--next major leaves an unchanged Projects skill alone and passes the guard', (t) => {
  const lane = gitCopy(t);
  const skill = lane.read(SKILL);
  lane.write(FRAGMENT, '### Lane\n\n- **A change:** what it does.\n\n### Older copies must update\n\n- **Governed repositories raise min_toolkit to this release:** it adds EXAMPLE_CODE.\n');
  lane.commit('lane work');
  const result = lane.bump('--next', 'major', '--base', 'base');
  assert.equal(result.status, 0, result.stderr || result.stdout);
  // The merging agent is told the release raises min_toolkit in governed repositories.
  assert.ok(result.stdout.includes(`This release carries an "Older copies must update" section: governed repositories raise min_toolkit to ${nextVersion(TOOLKIT_VERSION, 'major')}.`), result.stdout);
  assert.equal(lane.read(SKILL), skill);
  assert.ok(lane.read(CHANGELOG_REL_PATH).includes(`## ${nextVersion(TOOLKIT_VERSION, 'major')}\n\n### Lane`), 'no title, plain heading');
  assert.deepEqual(versionProblems({ workspace: lane.copy, base: 'base' }), []);
});

// Red on the base-read helper with git's default 1 MiB output limit: the bump read the base CHANGELOG as
// missing once it passed 1 MiB ("base has no readable repo/docs/CHANGELOG.md"), so every merge-time bump
// stopped. The base here holds a CHANGELOG over 1.25 MiB, as main's grows past the limit.
test('red-first: --next and the CI guard read a base CHANGELOG over 1 MiB whole', (t) => {
  const lane = gitCopy(t);
  lane.run('checkout', '-q', 'main');
  const older = Array.from({ length: 4000 }, (_, at) => `- **Older note ${at}:** ${'kept as it was in that release. '.repeat(3)}`).join('\n');
  lane.write(CHANGELOG_REL_PATH, `${lane.read(CHANGELOG_REL_PATH).replace(/\r\n/g, '\n').trimEnd()}\n${older}\n`);
  lane.run('commit', '-q', '-a', '--amend', '-m', 'base');
  lane.run('tag', '-f', 'base');
  lane.run('checkout', '-q', '-B', 'lane');
  const size = Number(lane.run('cat-file', '-s', `base:${CHANGELOG_REL_PATH}`));
  assert.ok(size > 1.25 * 1024 * 1024, `the base CHANGELOG is over 1.25 MiB: ${size} bytes`);
  assert.equal(Buffer.byteLength(changelogAt(lane.copy, 'base') ?? ''), size, 'the base CHANGELOG is read whole');
  lane.write(FRAGMENT, NOTES);
  lane.commit('lane work');
  const result = lane.bump('--next', 'patch', '--base', 'base');
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const changelog = lane.read(CHANGELOG_REL_PATH);
  assert.equal(topChangelogVersion(changelog), nextVersion(TOOLKIT_VERSION, 'patch'));
  assert.ok(changelog.endsWith(`${older}\n`), 'the older entries are kept to the end');
  lane.commitTracked('bump');
  assert.deepEqual(versionProblems({ workspace: lane.copy, base: 'base' }), [], 'the bumped head passes CI');
});

test('--next refuses without writing when the lane is not ready', (t) => {
  const lane = gitCopy(t);
  const refuse = (pattern, message, { version = TOOLKIT_VERSION, base = 'base', status = '' } = {}) => {
    let said = '';
    assert.throws(() => bumpNext({ level: 'patch', base, workspace: lane.copy }), (error) => { said = error.message; return true; }, message);
    assert.match(said, pattern, message);
    assert.equal(lane.run('status', '--porcelain'), status, `${message}: nothing written`);
    assert.equal(readToolkitVersion(path.join(lane.copy, ...VERSION_REL_PATH.split('/'))), version, message);
    return said;
  };
  // The command itself exits 1 with the refusal and writes nothing; every other refusal is asked of the
  // function it runs, without a new process for each.
  const said = refuse(/no changelog fragment/, 'no fragment');
  const command = lane.bump('--next', 'patch', '--base', 'base');
  assert.deepEqual([command.status, command.stdout, command.stderr.trim()], [1, '', `bump-version: ${said}`]);
  assert.equal(lane.run('status', '--porcelain'), '', 'the command wrote nothing');

  lane.write(FRAGMENT, NOTES);
  refuse(/uncommitted changes/, 'dirty tree', { status: `?? ${FRAGMENT}` });
  lane.commit('lane work');

  for (const [bad, pattern, message] of [
    ['## 9.9.9\n\n- **A change:** what it does.\n', /"###" section headings only/, 'a fragment with its own version heading'],
    ['Title:\n\n### Lane\n\n- A change.\n', /empty Title: line/, 'an empty title'],
    ['### Lane\n\nTitle: late\n\n- A change.\n', /Title: line that is not its first line/, 'a late title'],
    ['Some words first.\n\n### Lane\n\n- A change.\n', /text before its first "###"/, 'stray text before the first section'],
    ['- A change with no section.\n', /no "###" section heading/, 'no section heading'],
  ]) {
    lane.write(FRAGMENT, bad);
    lane.commitTracked(message);
    refuse(pattern, message);
  }
  lane.write(FRAGMENT, NOTES);

  // Each edit starts from the base's changelog.
  const changelog = lane.read(CHANGELOG_REL_PATH);
  const top = changelog.match(/^## .*$/m)[0].trimEnd();
  for (const [edit, pattern, message] of [
    [(text) => text.replace('# Toolkit Changelog\n\n', '# Toolkit Changelog\n\n## 9.9.9\n\n- Old style.\n\n'), /it adds "## 9\.9\.9"/, 'an old-style heading on top'],
    [(text) => text.replace('# Toolkit Changelog\n\n', `# Toolkit Changelog\n\n${top}\n\n- Reused number.\n\n`), /headings differ from the base's/, "a heading that reuses main's number"],
    [(text) => text.replace(/(^## [^\n]*\n[\s\S]*?)\n## /m, '$1\n## 9.9.9\n\n- Below the top.\n\n## '), /it adds "## 9\.9\.9"/, "a heading below main's top one"],
    [(text) => text.replace('# Toolkit Changelog\n\n', '# Toolkit Changelog\n\n## Unreleased\n\n- Notes.\n\n## Unreleased\n\n- More.\n\n'), /headings differ from the base's/, 'two Unreleased sections'],
  ]) {
    lane.write(CHANGELOG_REL_PATH, edit(changelog.replace(/\r\n/g, '\n')));
    lane.commitTracked(message);
    refuse(pattern, message);
  }
  lane.write(CHANGELOG_REL_PATH, changelog);
  lane.commitTracked('the notes and changelog as they were');

  const setOwn = lane.bump('9.9.9');
  assert.equal(setOwn.status, 0, setOwn.stderr);
  lane.commitTracked('own version');
  refuse(/this branch sets 9\.9\.9/, 'a lane that set its own version', { version: '9.9.9' });
  lane.run('reset', '-q', '--hard', 'HEAD~1');

  const bumped = lane.bump('--next', 'patch', '--base', 'base');
  assert.equal(bumped.status, 0, bumped.stderr);
  lane.commitTracked('bump');
  refuse(/already bumped to .*run toolkit-rebump-prs/, 'a second --next', { version: nextVersion(TOOLKIT_VERSION, 'patch') });
  lane.run('reset', '-q', '--hard', 'HEAD~1');

  lane.run('checkout', '-q', 'main');
  const next = nextVersion(TOOLKIT_VERSION, 'patch');
  lane.write(CHANGELOG_REL_PATH, `${lane.read(CHANGELOG_REL_PATH).replace(/\r\n/g, '\n').trimEnd()}\n\n##\t${next}\n\n- An old entry that took the number.\n`);
  lane.commitTracked('main moved');
  lane.run('checkout', '-q', 'lane');
  refuse(/does not contain main yet; merge it in first/, 'a lane behind main', { base: 'main' });
  lane.run('merge', '-q', '--no-edit', 'main');
  assert.ok(refuse(/the CHANGELOG already has a /, 'a taken number', { base: 'main' }).includes(`the CHANGELOG already has a ${next} heading`));
});

// A readers gate a branch adds or changes names the release that branch becomes, which only the merge
// bump knows: main can ship the release the gate named at review first, and a merge train can bump
// above the branch's own level. Red before the bump set it: the gate stayed at the review-time value,
// a release that shipped without its readers (or not the one the branch became), and every later run
// of readers-first refused the head, with no bump able to fix it.
const GATED = 'skills/github-program-reconciler/scripts/programme-readers.cjs';
const GATED_NOTES = '### Lane\n\n- **A change:** what it does.\n\n### Older copies must update\n\n- **Governed repositories raise min_toolkit to this release:** `FREEZE_REASONS_READERS_SINCE` waits for readers it brings.\n';
const gateOf = (text, name) => new RegExp(`^const ${name} = '([^']+)';`, 'm').exec(text)?.[1];
function gatedLane(t, version) {
  const lane = gitCopy(t);
  lane.untouched = gateOf(lane.read(GATED), 'NEW_READERS_SINCE');
  assert.ok(lane.untouched, 'the copy holds a gate this branch leaves alone');
  lane.write(GATED, lane.read(GATED).replace(/^(const FREEZE_REASONS_READERS_SINCE = ')[^']+(';)/m, `$1${version}$2`));
  lane.write(FRAGMENT, GATED_NOTES);
  lane.commit('lane work at review');
  return lane;
}

test('red-first: --next sets a gate the branch changed to the release it becomes after main ships the reviewed release first', (t) => {
  const reviewed = nextVersion(TOOLKIT_VERSION, 'patch');
  const lane = gatedLane(t, reviewed);
  assert.deepEqual(readersFirstProblems({ workspace: lane.copy, base: 'base' }), [], 'the review head passes against the base it saw');
  // Another branch lands first and ships the release this branch's gate names.
  lane.run('checkout', '-q', '-b', 'other', 'base');
  lane.write('repo/docs/changelog.d/other.md', '### Other\n\n- **Another change:** landed first.\n');
  lane.commit('other work');
  const other = lane.bump('--next', 'patch', '--base', 'base');
  assert.equal(other.status, 0, other.stderr || other.stdout);
  lane.commitTracked('other bump');
  lane.run('checkout', '-q', 'main');
  lane.run('merge', '-q', '--ff-only', 'other');
  lane.run('checkout', '-q', 'lane');
  lane.run('merge', '-q', '--no-edit', 'main');
  assert.equal(readToolkitVersion(path.join(lane.copy, ...VERSION_REL_PATH.split('/'))), reviewed, 'main shipped the reviewed release');
  // Before the bump a gate this branch sets needs only its section: the bump sets it (#1808, PR 1891 G2 L5).
  assert.deepEqual(readersFirstProblems({ workspace: lane.copy, base: 'main' }), [], 'the stale gate waits for the bump, with no gate-only commit');

  const landed = lane.bump('--next', 'patch', '--base', 'main');
  assert.equal(landed.status, 0, landed.stderr || landed.stdout);
  const becomes = nextVersion(reviewed, 'patch');
  assert.equal(gateOf(lane.read(GATED), 'FREEZE_REASONS_READERS_SINCE'), becomes, 'the gate names the release this branch becomes');
  assert.equal(gateOf(lane.read(GATED), 'NEW_READERS_SINCE'), lane.untouched, 'a gate this branch left alone stays');
  assert.ok(landed.stdout.includes(`Set FREEZE_REASONS_READERS_SINCE in ${GATED} from ${reviewed} to ${becomes}, the release this branch becomes.`), landed.stdout);
  lane.commitTracked('bump');
  assert.deepEqual(readersFirstProblems({ workspace: lane.copy, base: 'main' }), [], 'the bumped head passes readers-first');
});

test('red-first: a merge train bump above the branch\'s own level sets the gate to the release it picks, the same on every run', (t) => {
  const lane = gatedLane(t, nextVersion(TOOLKIT_VERSION, 'patch'));
  const reviewHead = lane.run('rev-parse', 'HEAD');
  const train = lane.bump('--next', 'minor', '--base', 'base');
  assert.equal(train.status, 0, train.stderr || train.stdout);
  const becomes = nextVersion(TOOLKIT_VERSION, 'minor');
  assert.equal(gateOf(lane.read(GATED), 'FREEZE_REASONS_READERS_SINCE'), becomes);
  lane.run('add', '-A');
  const tree = lane.run('write-tree');
  lane.run('commit', '-q', '-m', 'train bump');
  assert.deepEqual(readersFirstProblems({ workspace: lane.copy, base: 'base' }), [], 'the train head passes readers-first');
  // A merge train's verify reruns the bump command on the same members and needs the same tree.
  lane.run('checkout', '-q', '-b', 'fresh', reviewHead);
  const again = lane.bump('--next', 'minor', '--base', 'base');
  assert.equal(again.status, 0, again.stderr || again.stdout);
  lane.run('add', '-A');
  assert.equal(lane.run('write-tree'), tree, 'a fresh run of the bump gives the same tree');
});

// A commit's files as GitHub's commit read gives them ({ filename, status, patch }), from the copy's git.
function commitFiles(lane, sha) {
  const statuses = { M: 'modified', A: 'added', D: 'removed' };
  return lane.run('diff-tree', '--no-commit-id', '--name-status', '-r', sha).split('\n').filter(Boolean).map(line => {
    const [status, filename] = line.split('\t');
    const diff = lane.run('show', '--format=', '-U3', sha, '--', filename).split('\n');
    return { filename, status: statuses[status[0]] || status, patch: diff.slice(diff.findIndex(text => text.startsWith('@@'))).join('\n') };
  });
}

// #1808, PR 1891 G2 M4: the merge bump moves a gate the branch changed, and the reader that proves a
// commit changes only version stamps (toolkit-train-bump.cjs trainBumpFiles, used by the carry reader
// and the issue-closure train check) refused it, so a PASS did not carry over a solo landing's bump and an
// owner-test train was not proved a train. Red-first: false for the real bump commit and its revert.
test('red-first: the real --next bump that moves a gate, and eject\'s revert of it, read as version-only', (t) => {
  const { trainBumpFiles } = require('../scripts/toolkit-train-bump.cjs');
  const lane = gatedLane(t, nextVersion(TOOLKIT_VERSION, 'major'));
  const bumped = lane.bump('--next', 'patch', '--base', 'base');
  assert.equal(bumped.status, 0, bumped.stderr || bumped.stdout);
  lane.commitTracked('bump');
  const bump = commitFiles(lane, 'HEAD');
  assert.ok(bump.some(file => file.filename === GATED), 'the bump commit moves the gate');
  assert.equal(trainBumpFiles(bump), true, 'the bump commit is version-only');
  lane.run('revert', '--no-edit', 'HEAD');
  assert.equal(trainBumpFiles(commitFiles(lane, 'HEAD')), true, 'eject\'s revert of the bump is version-only');
  // Controls: the same gate line with any other value, a gate moved with no version move, and another
  // line in the gate file are not a bump.
  const gatePatch = bump.find(file => file.filename === GATED).patch;
  const becomes = nextVersion(TOOLKIT_VERSION, 'patch');
  const swap = (from, to) => bump.map(file => (file.filename === GATED ? { ...file, patch: file.patch.split(from).join(to) } : file));
  assert.equal(trainBumpFiles(swap(`+const FREEZE_REASONS_READERS_SINCE = '${becomes}';`, "+const FREEZE_REASONS_READERS_SINCE = '9.9.9';")), false, 'a gate set to another release');
  assert.equal(trainBumpFiles(bump.filter(file => file.filename !== VERSION_REL_PATH)), false, 'a gate moved while the version stays');
  assert.equal(trainBumpFiles(swap(`+const FREEZE_REASONS_READERS_SINCE = '${becomes}';`, `+const FREEZE_REASONS_READERS_SINCE = '${becomes}'; const other = 1;`)), false, 'more than the gate on its line');
  assert.equal(trainBumpFiles([...bump.filter(file => file.filename !== GATED), { filename: GATED, status: 'modified', patch: `${gatePatch}\n@@ -1,1 +1,1 @@\n-'use strict';\n+'use strict'; void 0;` }]), false, 'another line in the gate file');
  assert.equal(trainBumpFiles(bump.map(file => (file.filename === GATED ? { ...file, filename: 'repo/docs/notes.cjs' } : file))), false, 'a gate line outside the script folders');
  // PR 1974 G2 L1: a bump up that moves a gate off the old version to any other release is no bump (only
  // a revert, which moves the version down, may move a gate off the version it moves from).
  const old = /-const FREEZE_REASONS_READERS_SINCE = '([^']+)';/.exec(gatePatch)[1];
  for (const value of ['1.0.0', '99.0.0']) {
    const offFrom = bump.map(file => (file.filename === GATED ? { ...file, patch: file.patch
      .replace(`-const FREEZE_REASONS_READERS_SINCE = '${old}';`, `-const FREEZE_REASONS_READERS_SINCE = '${TOOLKIT_VERSION}';`)
      .replace(`+const FREEZE_REASONS_READERS_SINCE = '${becomes}';`, `+const FREEZE_REASONS_READERS_SINCE = '${value}';`) } : file));
    assert.equal(trainBumpFiles(offFrom), false, `a bump up that moves a gate off the old version to ${value}`);
  }
  // The bump also writes the list of files setup compares an installed copy by: paths in it, beside a moved version.
  const listed = (...lines) => ({ filename: LIST_REL_PATH, status: 'modified', patch: `@@ -9,1 +9,${lines.length + 1} @@\n     "repo/scripts/a.cjs",\n${lines.join('\n')}` });
  const withList = (...lines) => trainBumpFiles([...bump.filter(file => file.filename !== LIST_REL_PATH), listed(...lines)]);
  assert.equal(withList('+    "repo/scripts/new.cjs",', '-    "repo/scripts/old.cjs",'), true, 'a path in, a path out');
  assert.equal(trainBumpFiles([listed('-    "repo/scripts/old.cjs",')]), false, 'the list alone, with no version moved');
  assert.equal(trainBumpFiles([...bump.filter(file => file.filename !== LIST_REL_PATH), { filename: LIST_REL_PATH, status: 'removed' }]), false, 'the list removed');
  for (const line of ['+    "../outside.cjs",', '+  "files": [],', '-  "note": "Written by a script."', '+    "repo/scripts/a.cjs", "repo/scripts/b.cjs",', '+    "repo/scripts/a.cjs" // kept']) {
    assert.equal(withList('+    "repo/scripts/new.cjs",', line), false, line);
  }
});

test('--next folds an older "## Unreleased" section with the fragments', (t) => {
  const lane = gitCopy(t);
  lane.write(CHANGELOG_REL_PATH, lane.read(CHANGELOG_REL_PATH).replace(/\r\n/g, '\n').replace('# Toolkit Changelog\n\n', '# Toolkit Changelog\n\n## Unreleased\n\n### Older lane\n\n- **Old way:** a note.\n\n'));
  lane.commitTracked('unreleased notes');
  assert.deepEqual(versionProblems({ workspace: lane.copy, base: 'base' }), [], 'one Unreleased section on top is allowed while open');
  const alone = lane.bump('--next', 'minor', '--base', 'base');
  assert.equal(alone.status, 0, alone.stderr || alone.stdout);
  assert.ok(lane.read(CHANGELOG_REL_PATH).includes(`## ${nextVersion(TOOLKIT_VERSION, 'minor')}\n\n### Older lane`), 'an Unreleased section alone is enough notes');
  lane.run('checkout', '-q', '--', '.');
  lane.write(FRAGMENT, NOTES);
  lane.commit('and a fragment');
  const result = lane.bump('--next', '--base', 'base');
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const next = nextVersion(TOOLKIT_VERSION, 'patch');
  const folded = lane.read(CHANGELOG_REL_PATH);
  assert.ok(folded.includes(`## ${next} (lane work)\n\n### Lane\n\n- **A change:** what it does.\n\n### Older lane\n\n- **Old way:** a note.\n\n## ${TOOLKIT_VERSION}`), folded.slice(0, 600));
  assert.equal(changelogHeadings(folded).some((heading) => heading.startsWith('## Unreleased')), false, 'no Unreleased heading is left');
  lane.commitTracked('bump');
  assert.deepEqual(versionProblems({ workspace: lane.copy, base: 'base' }), []);
});

test('a base that already holds "## Unreleased" folds with the lane at merge', (t) => {
  const lane = gitCopy(t);
  lane.run('checkout', '-q', 'main');
  lane.write(CHANGELOG_REL_PATH, lane.read(CHANGELOG_REL_PATH).replace(/\r\n/g, '\n').replace('# Toolkit Changelog\n\n', '# Toolkit Changelog\n\n## Unreleased (older lane)\n\n### Lane\n\n- **Old way:** a note.\n\n'));
  lane.commitTracked('main holds unreleased notes');
  lane.run('checkout', '-q', 'lane');
  lane.run('merge', '-q', '--no-edit', 'main');
  lane.write(FRAGMENT, NOTES);
  lane.write('repo/docs/changelog.d/other.md', '\uFEFFTitle: other work\r\n\r\n### Lane\r\n\r\n- **Other:** more.\r\n');
  lane.commit('lane work');
  assert.deepEqual(versionProblems({ workspace: lane.copy, base: 'main' }), [], 'the held lane passes');

  const withUnreleased = lane.read(CHANGELOG_REL_PATH).replace(/\r\n/g, '\n');
  lane.write(CHANGELOG_REL_PATH, withUnreleased.split('## Unreleased (older lane)\n\n### Lane\n\n- **Old way:** a note.\n\n').join(''));
  lane.commitTracked('drop main notes');
  assert.match(versionProblems({ workspace: lane.copy, base: 'main' }).join('\n'), /base's "## Unreleased" section is missing from this branch/);
  const dropped = lane.bump('--next', 'patch', '--base', 'main');
  assert.equal(dropped.status, 1, 'notes main holds are never dropped');
  assert.match(dropped.stderr, /base's "## Unreleased" section is missing from this branch/);
  lane.run('revert', '--no-edit', 'HEAD');
  lane.write(CHANGELOG_REL_PATH, withUnreleased.replace('- **Old way:** a note.\n', '- **New way:** another note.\n'));
  lane.commitTracked('rewrite main notes');
  assert.match(versionProblems({ workspace: lane.copy, base: 'main' }).join('\n'), /drops notes the base holds there \(missing "- \*\*Old way:\*\* a note\."\)/);
  const rewritten = lane.bump('--next', 'patch', '--base', 'main');
  assert.equal(rewritten.status, 1, 'notes main holds are never rewritten away');
  assert.match(rewritten.stderr, /drops notes the base holds there/);
  lane.run('revert', '--no-edit', 'HEAD');

  const result = lane.bump('--next', 'patch', '--base', 'main');
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const next = nextVersion(TOOLKIT_VERSION, 'patch');
  const folded = lane.read(CHANGELOG_REL_PATH);
  assert.ok(folded.includes(`## ${next} (lane work; other work; older lane)\n\n### Lane\n\n- **A change:** what it does.\n- **Other:** more.\n- **Old way:** a note.\n\n## ${TOOLKIT_VERSION}`), folded.slice(0, 600));
  assert.equal(changelogHeadings(folded).some((heading) => heading.startsWith('## Unreleased')), false, 'no Unreleased heading is left');
  assert.equal(folded.includes('\uFEFF'), false, 'the byte order mark is dropped');
  lane.commitTracked('bump');
  assert.deepEqual(versionProblems({ workspace: lane.copy, base: 'main' }), [], 'the bumped lane passes against a base with Unreleased');
  lane.write(CHANGELOG_REL_PATH, folded.replace('- **Old way:** a note.\n', ''));
  assert.match(versionProblems({ workspace: lane.copy, base: 'main' }).join('\n'), /notes are not all under the new heading \(missing "- \*\*Old way:\*\* a note\."\)/, 'a bump that drops main\'s notes');
});
