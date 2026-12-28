'use strict';

// The one version source: every runtime constant reads version.json, bump-version.cjs changes the version
// everywhere it appears and nowhere else, and the CI guard checks a branch's version and notes against its
// base. The bump at merge time (--next) has its own file, bump-version-next.test.cjs.

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { FRAGMENT, NOTES, SKILL, gitCopy, trackedFiles, withParser } = require('./support/version-lane.cjs');
const { TOOLKIT_VERSION, VERSION_REL_PATH, compareVersions, readToolkitVersion } = require('../scripts/toolkit-version.cjs');
const { MANIFEST_REL_PATHS, parseArgs } = require('../scripts/bump-version.cjs');
const { LIST_REL_PATH } = require('../scripts/toolkit-installed-files.cjs');
const {
  CHANGELOG_REL_PATH, changelogAt, filesAtCommit, headingOf, heldHeadingsProblem, levelAt, mergeSections, nextSkillVersion, nextVersion, topChangelogVersion,
  unreleasedProblems, versionAt, versionProblems,
} = require('../scripts/toolkit-version-at-merge.cjs');

const repoRoot = path.resolve(__dirname, '..', '..');

test('every runtime version constant equals version.json', () => {
  const recorded = JSON.parse(fs.readFileSync(path.join(repoRoot, ...VERSION_REL_PATH.split('/')), 'utf8')).version;
  assert.equal(TOOLKIT_VERSION, recorded);
  assert.equal(require('../scripts/toolkit-local-bridge.cjs').BRIDGE_VERSION, recorded);
  assert.equal(require('../scripts/setup-codex-toolkit-plugin.cjs').EXPECTED_TOOLKIT_VERSION, recorded);
  assert.equal(require('../scripts/toolkit-agent-control.cjs').CONTROL_VERSION, recorded);
  const delegation = fs.readFileSync(path.join(repoRoot, 'repo', 'scripts', 'codex-app-server.cjs'), 'utf8');
  assert.match(delegation, /^const TOOLKIT_CLIENT_VERSION = TOOLKIT_VERSION;$/m);
  for (const rel of MANIFEST_REL_PATHS) {
    assert.equal(JSON.parse(fs.readFileSync(path.join(repoRoot, ...rel.split('/')), 'utf8')).version, recorded, rel);
  }
});

test('the version source refuses a version.json without a semver version', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-version-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'version.json');
  fs.writeFileSync(file, JSON.stringify({ version: '3.x' }));
  assert.throws(() => readToolkitVersion(file), /must contain a semver version/);
  fs.writeFileSync(file, JSON.stringify({ version: '3.10.0' }));
  assert.equal(readToolkitVersion(file), '3.10.0');
});

function digest(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

test('bump-version changes the version everywhere it appears and nothing else', (t) => {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-bump-'));
  t.after(() => fs.rmSync(copy, { recursive: true, force: true }));
  const files = trackedFiles();
  const before = new Map();
  for (const rel of files) {
    const target = path.join(copy, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(repoRoot, rel), target);
    before.set(rel, digest(target));
  }

  const result = spawnSync(process.execPath, [path.join(copy, 'repo', 'scripts', 'bump-version.cjs'), '9.9.9'], { cwd: copy, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /Toolkit version is now 9\.9\.9\./);

  const changed = files.filter((rel) => digest(path.join(copy, rel)) !== before.get(rel));
  for (const rel of [VERSION_REL_PATH, ...MANIFEST_REL_PATHS, 'repo/docs/published-surface-audit-baseline.json', 'README.md']) {
    assert.ok(changed.includes(rel), `${rel} should carry the new version`);
  }
  // Every changed file differs from the original only by the version number. The syncs write LF;
  // a Windows checkout holds CRLF, which git stores as the same LF content, so compare as LF.
  const lf = (rel, root) => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');
  for (const rel of changed) {
    assert.equal(lf(rel, copy).split('9.9.9').join(TOOLKIT_VERSION), lf(rel, repoRoot), `${rel} changed beyond the version`);
  }

  const runtime = spawnSync(process.execPath, ['-e', [
    "const v = require('./repo/scripts/toolkit-version.cjs').TOOLKIT_VERSION;",
    "const b = require('./repo/scripts/toolkit-local-bridge.cjs').BRIDGE_VERSION;",
    "const c = require('./repo/scripts/toolkit-agent-control.cjs').CONTROL_VERSION;",
    "const s = require('./repo/scripts/setup-codex-toolkit-plugin.cjs').EXPECTED_TOOLKIT_VERSION;",
    'process.stdout.write([v, b, c, s].join(" "));',
  ].join('\n')], { cwd: copy, encoding: 'utf8' });
  assert.equal(runtime.status, 0, runtime.stderr);
  assert.equal(runtime.stdout, '9.9.9 9.9.9 9.9.9 9.9.9');

  const validation = spawnSync(process.execPath, [path.join(copy, 'repo', 'scripts', 'validate-toolkit.cjs')], { cwd: copy, encoding: 'utf8' });
  assert.equal(validation.status, 0, validation.stderr || validation.stdout);
});

test('bump-version refuses a non-semver version without writing', () => {
  const result = spawnSync(process.execPath, [path.join(repoRoot, 'repo', 'scripts', 'bump-version.cjs'), 'next'], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /usage: node repo\/scripts\/bump-version\.cjs <x\.y\.z>/);
  assert.equal(readToolkitVersion(), TOOLKIT_VERSION);
});

test('next versions count from the base', () => {
  assert.equal(nextVersion('3.15.0', 'patch'), '3.15.1');
  assert.equal(nextVersion('3.15.4', 'minor'), '3.16.0');
  assert.equal(nextSkillVersion('2026-10-25.9', '2026-10-26'), '2026-10-26.1');
  assert.equal(nextSkillVersion('2026-10-26.2', '2026-10-26'), '2026-10-26.3');
  assert.equal(nextSkillVersion('2026-10-27.1', '2026-10-26'), '2026-10-27.2', 'never older than the base');
  assert.equal(nextVersion('3.15.4', 'major'), '4.0.0');
  assert.equal(parseArgs(['--next', 'major']).next, 'major');
  assert.throws(() => parseArgs(['--next', 'invalid']), /--next takes patch, minor or major/);
  assert.equal(parseArgs(['--next', '--base', 'main']).base, 'main', 'no level: the notes name it');
  assert.throws(() => nextVersion('3.15.4', 'invalid'), /patch, minor or major/);
  assert.throws(() => parseArgs(['--next', 'patch', '1.2.3']), /not both/);
});

// The level comes from the changelog notes at a commit, and nowhere else: a feature whose pull request said
// patch once shipped as one. A quick git copy of only the notes, since the level reads nothing more.
test('the release level is read from a commit\'s own changelog notes', (t) => {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-level-'));
  t.after(() => fs.rmSync(copy, { recursive: true, force: true }));
  const run = (...args) => { const out = spawnSync('git', args, { cwd: copy, encoding: 'utf8' }); assert.equal(out.status, 0, out.stderr); return out.stdout.trim(); };
  run('init', '-q', '-b', 'main');
  const at = (files) => {
    for (const name of fs.readdirSync(copy)) if (name !== '.git') fs.rmSync(path.join(copy, name), { recursive: true });
    for (const [rel, text] of Object.entries({ [CHANGELOG_REL_PATH]: '# Toolkit Changelog\n\n## 1.0.0\n\n### Added\n\n- Old.\n', 'repo/docs/changelog.d/README.md': '### Added\n', ...files })) {
      fs.mkdirSync(path.dirname(path.join(copy, rel)), { recursive: true });
      fs.writeFileSync(path.join(copy, rel), text);
    }
    run('add', '-A');
    // The commit's own line names it: "[main 0123abc] notes".
    return /^\[main (?:\(root-commit\) )?([0-9a-f]+)\]/.exec(run('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-m', 'notes'))[1];
  };
  const fixed = '### Fixed\n\n- A fix that says ### Added in its words.\n';
  const none = at({});
  const patch = at({ [FRAGMENT]: fixed });
  const minor = at({ [FRAGMENT]: fixed, 'repo/docs/changelog.d/other.md': 'Title: more\r\n\r\n### Changed\r\n\r\n- One.\r\n\r\n### Added\r\n\r\n- Two.\r\n' });
  const unreleased = at({ [CHANGELOG_REL_PATH]: '# Toolkit Changelog\n\n## Unreleased\n\n### Added\n\n- New.\n\n## 1.0.0\n\n### Fixed\n\n- Old.\n' });
  assert.deepEqual([none, patch, minor, unreleased].map((commit) => levelAt(copy, commit)), ['none', 'patch', 'minor', 'minor'], 'each commit by its own notes, whatever is checked out');
  assert.throws(() => levelAt(copy, 'no-such-commit'), /could not be read/);
  // PR 2125 review L3. Red before: each of these passed the fragment check and read as patch.
  for (const heading of ['### added', '###  Added', '### Added ###', '\uFEFF### Added', '### **Added**', '### Added:', ' ### Added']) {
    const commit = at({ [FRAGMENT]: `${heading}\n\n- New.\n` });
    assert.equal(levelAt(copy, commit), 'minor', JSON.stringify(heading));
    const problems = versionProblems({ workspace: copy });
    if (heading === '\uFEFF### Added') assert.deepEqual(problems, [], 'a byte order mark is no fault of the notes');
    else assert.match(problems.join('; '), /write it exactly as "### Added"/, JSON.stringify(heading));
  }
  at({ [FRAGMENT]: '### older copies must update\n\n- **Raise it:** it adds `X`.\n' });
  assert.match(versionProblems({ workspace: copy }).join('; '), /write it exactly as "### Older copies must update"/);
  for (const heading of ['### Added checks', '### Not added', '#### Added']) assert.equal(levelAt(copy, at({ [FRAGMENT]: `### Fixed\n\n${heading}\n\n- One.\n` })), 'patch', heading);
});

test('headings are read as GitHub shows them and every difference is named', () => {
  assert.equal(headingOf('##\t3.1.0'), '## 3.1.0', 'a tab after ##');
  assert.equal(headingOf('   ## 3.1.0  '), '## 3.1.0', 'up to three spaces before ##');
  assert.equal(headingOf('    ## 3.1.0'), '', 'four spaces is a code block');
  assert.equal(headingOf('##3.1.0'), '');
  assert.equal(headingOf('### Lane'), '');
  assert.equal(topChangelogVersion('## 3.1.0 (words)'), '3.1.0');

  const base = ['## 1.0.1', '## 1.0.0', '## 0.9.0'];
  assert.equal(heldHeadingsProblem(base, base), '');
  assert.equal(heldHeadingsProblem(['## Unreleased (older lane)', ...base], base), '', 'a titled Unreleased on top');
  assert.equal(heldHeadingsProblem(base, ['## Unreleased', ...base]), '', 'the base already has Unreleased');
  assert.equal(heldHeadingsProblem(['## Unreleased', ...base], ['## Unreleased', ...base]), '');
  assert.match(heldHeadingsProblem(['## 1.0.1', '## 1.0.0'], base), /it drops "## 0\.9\.0"/);
  assert.match(heldHeadingsProblem(['## 1.0.1', ...base], base), /it repeats "## 1\.0\.1"/);
  assert.match(heldHeadingsProblem(['## 1.0.0'], ['## 1.0.0', '## 1.0.0']), /it drops "## 1\.0\.0"/, 'one fewer of a repeated heading');
  assert.match(heldHeadingsProblem(['## 1.0.0', '## 1.0.1', '## 0.9.0'], base), /in a different order/);
  assert.match(heldHeadingsProblem(['## Unreleased', '## Unreleased', ...base], base), /it adds "## Unreleased"/);

  assert.deepEqual(mergeSections(['### A\n\n- one\n\n### B\n\n- two\n', '### A\n\n- three\n']), ['### A\n\n- one\n- three', '### B\n\n- two'], 'one section per name');
});

test('the CI guard reads indented and tab headings', (t) => {
  const lane = gitCopy(t);
  const text = lane.read(CHANGELOG_REL_PATH).replace(/\r\n/g, '\n');
  for (const heading of ['##\t9.9.9', '  ## 9.9.9']) {
    lane.write(CHANGELOG_REL_PATH, text.replace('# Toolkit Changelog\n\n', `# Toolkit Changelog\n\n${heading}\n\n- Old style.\n\n`));
    assert.match(versionProblems({ workspace: lane.copy, base: 'base' }).join('\n'), /it adds "## 9\.9\.9"/, JSON.stringify(heading));
  }
});

test('the guard and --next check the format of "## Unreleased" notes', (t) => {
  const lane = gitCopy(t);
  lane.write(CHANGELOG_REL_PATH, lane.read(CHANGELOG_REL_PATH).replace(/\r\n/g, '\n').replace('# Toolkit Changelog\n\n', '# Toolkit Changelog\n\n## Unreleased\n\n- A bullet with no section.\n\n'));
  lane.commitTracked('bare unreleased');
  assert.match(versionProblems({ workspace: lane.copy, base: 'base' }).join('\n'), /the "## Unreleased" section has no "###" section heading/);
  const result = lane.bump('--next', 'patch', '--base', 'base');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /the "## Unreleased" section has no "###" section heading/);
  assert.equal(readToolkitVersion(path.join(lane.copy, ...VERSION_REL_PATH.split('/'))), TOOLKIT_VERSION);
  assert.match(unreleasedProblems('Title: words\n\n### Lane\n\n- A note.').join('\n'), /cannot start with a Title: line/, 'a title belongs in the heading');
  assert.deepEqual(unreleasedProblems('### Lane\n\n- A note.'), []);
  lane.run('checkout', '-q', '--', '.');
  lane.write(CHANGELOG_REL_PATH, lane.read(CHANGELOG_REL_PATH).replace('- A bullet with no section.\n', 'Title: words\n\n### Lane\n\n- A note.\n'));
  lane.commitTracked('titled unreleased notes');
  assert.match(versionProblems({ workspace: lane.copy, base: 'base' }).join('\n'), /the "## Unreleased" section cannot start with a Title: line/);
  const titled = lane.bump('--next', 'patch', '--base', 'base');
  assert.equal(titled.status, 1);
  assert.match(titled.stderr, /cannot start with a Title: line/);
});

test('the CI guard fails stale, skipped and half-done versions', (t) => {
  const lane = gitCopy(t);
  const check = () => versionProblems({ workspace: lane.copy, base: 'base' }).join('\n');
  // PR 1940 G2 L2: the guard reads its base files with one git run (filesAtCommit), not one each, so
  // the readers-first table test fits its time budget. It reads what one `git show` each reads (the
  // test helper trims its output): a path the commit lacks, a folder and a commit git cannot find each
  // read as no file.
  const rels = [VERSION_REL_PATH, CHANGELOG_REL_PATH, SKILL, 'repo/docs/no-such-file.md', 'repo/docs'];
  const files = filesAtCommit(lane.copy, 'base', rels);
  assert.deepEqual([...files.keys()], rels);
  assert.equal(files.get(VERSION_REL_PATH).trim(), lane.run('show', `base:${VERSION_REL_PATH}`));
  assert.equal(files.get(CHANGELOG_REL_PATH), changelogAt(lane.copy, 'base'));
  assert.equal(files.get(SKILL).trim(), lane.run('show', `base:${SKILL}`));
  assert.equal(JSON.parse(files.get(VERSION_REL_PATH)).version, versionAt(lane.copy, 'base'));
  assert.equal(files.get('repo/docs/no-such-file.md'), null, 'a path the commit lacks');
  assert.equal(files.get('repo/docs'), null, 'a folder is no file');
  assert.deepEqual([...filesAtCommit(lane.copy, 'no-such-commit', rels).values()], rels.map(() => null), 'a commit git cannot find');
  assert.equal(filesAtCommit(path.join(lane.copy, 'no-such-folder'), 'base', rels), null, 'git that cannot run reads nothing');
  lane.write(FRAGMENT, NOTES);
  lane.commit('lane work');
  assert.equal(check(), '');

  const skipped = nextVersion(nextVersion(TOOLKIT_VERSION, 'patch'), 'patch');
  assert.equal(lane.bump(skipped).status, 0);
  const ahead = check();
  assert.ok(ahead.includes(`version ${skipped} is not the next version after the base's`), ahead);

  const next = nextVersion(TOOLKIT_VERSION, 'patch');
  assert.equal(lane.bump(next).status, 0);
  const problems = check();
  assert.match(problems, /needs its CHANGELOG heading first/);
  assert.match(problems, /is not folded into the CHANGELOG/);

  lane.run('checkout', '-q', '--', '.');
  lane.write(SKILL, lane.read(SKILL).replace(/^Version: .*$/m, 'Version: 2000-01-01.1'));
  assert.match(check(), /Projects skill Version 2000-01-01\.1 is older than the base's/);
  assert.equal(versionProblems({ workspace: lane.copy, base: '' }).length, 0, 'without a base only fragments are checked');
  assert.match(versionProblems({ workspace: lane.copy, base: 'no-such-commit' }).join('\n'), /cannot be checked; fetch full history/);
  lane.run('checkout', '-q', '--', '.');

  const text = lane.read(CHANGELOG_REL_PATH).replace(/\r\n/g, '\n');
  lane.write(CHANGELOG_REL_PATH, text.replace('# Toolkit Changelog\n\n', '# Toolkit Changelog\n\n## 9.9.9\n\n- Old style.\n\n'));
  assert.match(check(), /it adds "## 9\.9\.9"/, 'an open branch with its own numbered heading');
  lane.run('checkout', '-q', '--', '.');

  const bumped = lane.bump('--next', 'patch', '--base', 'base');
  assert.equal(bumped.status, 0, bumped.stderr);
  assert.equal(check(), '');
  const folded = lane.read(CHANGELOG_REL_PATH).replace(/\r\n/g, '\n');
  lane.write(CHANGELOG_REL_PATH, folded.replace(/(^## [^\n]*\n[\s\S]*?)\n## /m, '$1\n## Unreleased\n\n- Left behind.\n\n## '));
  assert.match(check(), /below the .* heading the CHANGELOG headings must be the base's, with any "## Unreleased" folded in \(it adds "## Unreleased"\)/, 'a stale section left under the new heading');
});

test('the validator runs the CI guard against DIFF_BASE and fails closed', (t) => {
  const lane = gitCopy(t);
  lane.write(FRAGMENT, NOTES);
  // The version bump writes the list of files setup compares, so a head that holds main's version may be behind.
  const LISTED = 'repo/scripts/toolkit-canonical-path.cjs';
  const forget = () => { const list = JSON.parse(lane.read(LIST_REL_PATH)); lane.write(LIST_REL_PATH, `${JSON.stringify({ ...list, files: list.files.filter(rel => rel !== LISTED) }, null, 2)}\n`); };
  forget();
  lane.commit('lane work');
  const validate = (base) => spawnSync(process.execPath, [path.join(lane.copy, 'repo', 'scripts', 'validate-toolkit.cjs')], {
    cwd: lane.copy, encoding: 'utf8', env: withParser({ ...process.env, DIFF_BASE: base }),
  });
  const held = validate('base');
  assert.equal(held.status, 0, held.stderr || held.stdout);
  const skipped = nextVersion(nextVersion(TOOLKIT_VERSION, 'patch'), 'patch');
  lane.write(LISTED, `${lane.read(LISTED)}\nmodule.exports.extra = name => require(name);\n`);
  const stopped = lane.bump(skipped);
  assert.equal(stopped.status, 1, 'a load the list cannot follow stops the bump');
  assert.match(`${stopped.stdout}${stopped.stderr}`, /toolkit-canonical-path\.cjs: require\(name\) cannot be followed/);
  lane.run('checkout', '-q', '--', '.');
  assert.equal(lane.bump(skipped).status, 0);
  assert.ok(JSON.parse(lane.read(LIST_REL_PATH)).files.includes(LISTED), 'the bump writes the list again');
  forget();
  const stale = validate('base');
  assert.equal(stale.status, 1);
  assert.ok(`${stale.stdout}${stale.stderr}`.includes(`version ${skipped} is not the next version`), stale.stderr);
  assert.match(`${stale.stdout}${stale.stderr}`, /installed-files\.json is not the one this version needs \(it lacks repo\/scripts\/toolkit-canonical-path\.cjs\)/);
  lane.run('checkout', '-q', '--', '.');
  const unknown = validate('no-such-commit');
  assert.equal(unknown.status, 1);
  assert.match(`${unknown.stdout}${unknown.stderr}`, /DIFF_BASE no-such-commit is not a commit in this checkout/);
});

// The one version order every caller shares: parts compare as whole numbers of any size, and a value
// that is not MAJOR.MINOR.PATCH is refused rather than ordered.
test('compareVersions orders versions by number and refuses anything else', () => {
  for (const [left, right, expected] of [
    ['3.10.0', '3.9.0', 1], ['3.9.0', '3.10.0', -1], ['3.9.0', '3.9.0', 0], ['10.0.0', '9.99.99', 1], ['3.0.1', '3.0.0', 1],
    ['99999999999999999999.0.0', '99999999999999999998.0.0', 1],
  ]) assert.equal(compareVersions(left, right), expected, `${left} vs ${right}`);
  for (const bad of ['3.9', '3.9.0.1', 'v3.9.0', '', null, undefined, '3.x.0']) {
    assert.throws(() => compareVersions(bad, '3.9.0'), /Not a MAJOR\.MINOR\.PATCH version/, String(bad));
    assert.throws(() => compareVersions('3.9.0', bad), /Not a MAJOR\.MINOR\.PATCH version/, String(bad));
  }
});

test("1.7 the installed version a new chat loads: this account's own Claude app copy, or the running copy outside the app", (t) => {
  const { installedToolkitVersion } = require('../scripts/toolkit-claude-account-copy.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-installed-version-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const LOCALAPPDATA = path.join(root, 'LocalAppData');
  const copy = (account, organisation, version, id = 'plugin_toolkit') => {
    const folder = path.join(LOCALAPPDATA, 'Claude-Data', 'claude_example', 'rpm', account, organisation);
    fs.mkdirSync(path.join(folder, id, '.claude-plugin'), { recursive: true });
    fs.writeFileSync(path.join(folder, 'manifest.json'), JSON.stringify({ plugins: [{ id, name: 'ai-agent-toolkit' }] }));
    if (version !== null) fs.writeFileSync(path.join(folder, id, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'ai-agent-toolkit', version }));
  };
  const app = { LOCALAPPDATA, CLAUDE_CODE_ENTRYPOINT: 'claude-desktop', CLAUDE_CODE_ACCOUNT_UUID: 'aaaaaaaa-0000-4000-8000-000000000001', CLAUDE_CODE_ORGANIZATION_UUID: 'bbbbbbbb-0000-4000-8000-000000000002' };
  assert.equal(installedToolkitVersion(app, '3.213.6'), '', 'no account copy yet: not known, never the running copy');
  // Another account's newer copy sits beside this account's: it is never the one this account loads.
  copy('11111111', '22222222', '3.213.9');
  copy('aaaaaaaa', 'bbbbbbbb', '3.213.1');
  assert.equal(installedToolkitVersion(app, '3.213.6'), '3.213.1');
  copy('aaaaaaaa', 'bbbbbbbb', '3.213.4');
  assert.equal(installedToolkitVersion(app, '3.213.1'), '3.213.4', 'claude.ai synced a newer copy: a new chat loads it');
  copy('aaaaaaaa', 'bbbbbbbb', null, 'plugin_unreadable');
  assert.equal(installedToolkitVersion(app, '3.213.6'), '', 'this account\'s copy has no readable version');
  assert.equal(installedToolkitVersion({ ...app, CLAUDE_CODE_ACCOUNT_UUID: '' }, '3.213.6'), '', 'no account id: not known');
  assert.equal(installedToolkitVersion({ LOCALAPPDATA, CLAUDE_CODE_ENTRYPOINT: 'cli' }, '3.213.6'), '3.213.6', 'a terminal chat: the running copy');
  assert.equal(installedToolkitVersion({ LOCALAPPDATA }, 'not a version'), '');
});