'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { detectIntent, recoverNotes, mergeJson, safeRef, repositoryFromOrigin, parseArgs } = require('../scripts/toolkit-rebump-prs.cjs');
const { VERSION_REL_PATH } = require('../scripts/toolkit-version.cjs');
const { MANIFEST_REL_PATHS } = require('../scripts/bump-version.cjs');
const { CHANGELOG_REL_PATH, foldFragments, nextVersion, versionProblems } = require('../scripts/toolkit-version-at-merge.cjs');
const hostile = require('./support/hostile-inputs.cjs');
const ROOT = path.resolve(__dirname, '../..');
const NOTES = '### Changed\n\n- Keep the branch change.\n';
const BASE_LOG = '# Toolkit Changelog\n\n## 3.1.0\n\n### Changed\n\n- A released note.\n';
const write = (root, rel, text) => { const target = path.join(root, rel); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, text); };
const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const { fixture } = require('./support/toolkit-rebump-fixture.cjs');
const { holdOnRemove } = require('./support/remove-temp-folder.cjs');

test('intent is exactly the next patch, minor or major, never a guessed level', () => {
  for (const level of ['patch', 'minor', 'major']) assert.equal(detectIntent('3.1.4', nextVersion('3.1.4', level)), level);
  assert.equal(detectIntent('3.1.4', '3.1.4'), '');
  for (const version of ['3.1.6', '3.3.0', '2.0.0', '5.0.0', 'bad', undefined]) assert.throws(() => detectIntent('3.1.4', version));
});

test('refs and repository identity refuse option injection, paths and hostile text', () => {
  assert.equal(safeRef('claude/branch-1'), 'claude/branch-1');
  for (const ref of ['--upload-pack=x', '../main', 'a..b', '/main', 'a.lock', 'a//b', 'a\\b', 'a@{x}', 'a.', 'a/']) assert.throws(() => safeRef(ref));
  hostile.expectDefaultDeny(assert, text => { try { safeRef(text); return true; } catch { return false; } }, hostile.cases(['invisible', 'line-breaks']));
  assert.equal(repositoryFromOrigin('git@github.com:example/toolkit.git'), 'example/toolkit');
  assert.equal(repositoryFromOrigin('https://github.com/example/toolkit.git'), 'example/toolkit');
  for (const origin of ['https://token@github.com/example/toolkit', 'https://example.com/a/b', '/local/path']) assert.throws(() => repositoryFromOrigin(origin));
  assert.equal(parseArgs([]).apply, false);
  assert.equal(parseArgs(['--apply']).apply, true);
  assert.throws(() => parseArgs(['--force']));
});

test('JSON fields merge independently while conflicting edits and deletions hold', () => {
  const result = mergeJson({ name: 'fixture', nested: { keep: true }, removed: true },
    { name: 'fixture', nested: { keep: true, branch: true } },
    { name: 'fixture', nested: { keep: true, main: true }, removed: true });
  assert.equal(result.nested.branch, true); assert.equal(result.nested.main, true);
  assert.equal(Object.hasOwn(result, 'removed'), false);
  assert.throws(() => mergeJson({ name: 'base' }, { name: 'branch' }, { name: 'main' }), /non-version/);
  assert.throws(() => mergeJson({ field: 'base' }, {}, { field: 'main' }), /non-version/);
});

test('release recovery preserves frozen bodies and refuses duplicate or inherited notes', () => {
  const head = foldFragments(BASE_LOG, '3.2.0', [{ title: 'branch change', body: NOTES.trim() }]);
  assert.equal(recoverNotes(BASE_LOG, head, '3.2.0'), `Title: branch change\n\n${NOTES}`);
  assert.throws(() => recoverNotes(BASE_LOG, head.replace('A released note', 'Edited history'), '3.2.0'), /byte for byte/);
  assert.throws(() => recoverNotes(BASE_LOG, head + '\n## 3.1.0\n', '3.2.0'), /duplicate/);
  assert.throws(() => recoverNotes(BASE_LOG.replace('## 3.1.0', '## Unreleased'), head, '3.2.0'), /Unreleased/);
});

for (const level of ['patch', 'minor']) {
  test(`${level} is preserved across repeated main moves with ordinary merge parents and push`, t => {
    const f = fixture(t, level);
    const before = f.git(f.repo, 'status', '--porcelain');
    const report = f.operation(false).process(f.pr());
    assert.equal(report.status, 'eligible', JSON.stringify(report));
    assert.equal(f.git(f.repo, 'status', '--porcelain'), before);
    const oldHead = f.pr().head.sha;
    const first = f.operation().process(f.pr());
    assert.equal(first.status, 'verified', JSON.stringify(first));
    assert.equal(first.version, nextVersion('3.1.1', level));
    // The scratch clone is gone after a verified push, so the pushed commits are read from origin.
    assert.deepEqual(f.clones(), [], 'a verified run removes its scratch clone');
    assert.equal(f.pr().head.sha, first.head);
    assert.equal(f.git(f.remote, 'show', '-s', '--format=%P', `${first.head}~1`), `${oldHead} ${f.main}`);
    assert.equal(f.git(f.remote, 'merge-base', '--is-ancestor', oldHead, first.head), '');
    assert.deepEqual(f.git(f.remote, 'log', '-2', '--format=%an <%ae>|%cn <%ce>', first.head).split('\n'),
      Array(2).fill('Release test <release@example.com>|Release test <release@example.com>'));
    assert.doesNotMatch(f.git(f.remote, 'log', '-2', '--format=%B', first.head), /Co-Authored-By|Generated[ -]with|session|\bAI\b/i);
    assert.equal(f.operation().process(f.pr()).status, 'unchanged');
    assert.deepEqual(f.clones(), [], 'an unchanged run removes its scratch clone');
    f.mainRelease(level === 'major' ? '4.1.0' : '3.2.0');
    const second = f.operation().process(f.pr());
    assert.equal(second.status, 'verified', JSON.stringify(second));
    assert.equal(second.level, level);
    assert.equal(second.version, nextVersion(level === 'major' ? '4.1.0' : '3.2.0', level));
    assert.equal(read(f.repo, 'branch.txt'), 'branch change\n', 'caller branch stays untouched');
    assert.equal(f.git(f.repo, 'status', '--porcelain'), before);
  });
}

test('a clone that cannot be removed is named in scratch_left and the result stands; a held file is retried', async t => {
  const f = fixture(t);
  const isClone = target => path.dirname(path.resolve(target)) === path.join(f.repo, '.tmp') && path.basename(target).startsWith('rebump-');
  const rmSync = fs.rmSync;
  // A refusal no retry can fix (not a held file), so the removal gives up at once.
  t.mock.method(fs, 'rmSync', (target, options) => {
    if (isClone(target)) throw Object.assign(new Error('operation not permitted'), { code: 'EACCES' });
    return rmSync.call(fs, target, options);
  });
  const result = f.operation().process(f.pr());
  t.mock.restoreAll();
  assert.equal(result.status, 'verified', JSON.stringify(result));
  assert.equal(f.pr().head.sha, result.head, 'the push stands');
  assert.equal(f.clones().length, 1);
  assert.equal(result.scratch_left, f.clones()[0]);
  assert.equal(result.scratch_left_reason, 'EACCES', 'the remover\'s error code says why the clone was left');
  fs.rmSync(result.scratch_left, { recursive: true, force: true });

  // Windows can hold a file in the clone for a moment after git is done with it.
  const seen = holdOnRemove(t, isClone);
  const unchanged = f.operation().process(f.pr());
  assert.ok(seen.hold, 'the clone removal ran');
  await seen.hold.released;
  assert.equal(unchanged.status, 'unchanged', JSON.stringify(unchanged));
  assert.equal(Object.hasOwn(unchanged, 'scratch_left'), false, JSON.stringify(unchanged));
  assert.equal(Object.hasOwn(unchanged, 'scratch_left_reason'), false, JSON.stringify(unchanged));
  assert.deepEqual(f.clones(), []);
});

test('missing configured identity holds with a Git failure and never pushes', t => {
  const f = fixture(t); const head = f.pr().head.sha;
  let failure, pushes = 0;
  const result = f.operation(true, { git: (cwd, args) => {
    if (args[0] === 'push') pushes += 1;
    const response = f.raw(cwd, args);
    if (args[0] === 'clone' && response.status === 0) {
      const clone = args.at(-1);
      f.git(clone, 'config', 'user.useConfigOnly', 'true');
      f.git(clone, 'config', 'user.name', '');
      f.git(clone, 'config', 'user.email', '');
    }
    if (['merge', 'commit'].includes(args[0]) && response.status !== 0) failure = response;
    return response;
  } }).process(f.pr());
  assert.equal(result.status, 'held'); assert.match(result.reason, /merge failed|commit failed/);
  assert.ok(failure); assert.match(failure.stderr, /identity|ident|user\.name|user\.email/i);
  assert.equal(pushes, 0); assert.equal(f.pr().head.sha, head);
});

test('report discovery verifies origin and account, pages PRs and executes no mutating git command', t => {
  const f = fixture(t); const commands = [], pages = [];
  const op = f.operation(false, {
    git: (cwd, args) => { commands.push(args[0]); return args[0] === 'remote' ? { status: 0, stdout: 'https://github.com/example/toolkit.git\n' } : f.raw(cwd, args); },
    github: args => {
      if (args[0] === 'auth') return '';
      if (args[1] === 'user') return JSON.stringify({ login: 'release-test' });
      pages.push(args[1]);
      const current = f.pr();
      return JSON.stringify(pages.length === 1 ? Array.from({ length: 100 }, (_, i) => ({ ...current, number: i + 1, draft: true })) : [current]);
    },
  });
  const result = op.run();
  assert.equal(result.results.length, 101); assert.equal(pages.length, 2);
  assert.ok(commands.every(command => ['remote', 'ls-remote', 'merge-base', 'show'].includes(command)), commands.join(','));
  f.git(f.repo, 'branch', 'other'); f.git(f.repo, 'push', '-q', 'origin', 'other');
  const first = f.operation(false).process(f.pr());
  const second = f.operation(false).process({ ...f.pr(), number: 8, head: { ...f.pr().head, ref: 'other' } });
  assert.equal(first.status, 'eligible'); assert.equal(second.status, 'eligible');
  assert.equal(first.target, second.target, 'proposed versions are not reserved between PRs');
});

// A landing that holds no lane waits for one before it gets a new version, whose push has the checks run again (#1808 row 443). Red
// before: the re-bump pushed past the limit without asking.
test('--apply pushes no new version while every lane is in use, and says so', t => {
  const { LaneWorld } = require('./support/lane-world.cjs');
  const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
  const w = new LaneWorld({ tasks: [250, 260] });
  w.built(250, 7); w.passed(250, 7); w.pass(250, 7);
  w.lanes(1);
  const f = fixture(t, 'patch'), lane = prs => { assert.deepEqual(prs, [7]); return cli.landingLane('.', prs, w.deps()); };
  const main = f.pr(), op = f.operation(true, { lane });
  w.gate(260, 'G0', 'g0-b');
  const waits = op.process(main);
  assert.equal(waits.status, 'skipped', waits.reason);
  assert.match(waits.reason, /^every lane is in use \(1 of 1: #260 G0\)/);
  assert.equal(op.remoteSha(main.head.ref), main.head.sha, 'nothing pushed');
  assert.deepEqual(f.clones(), []);
  assert.equal(f.operation(false, { lane }).process(main).status, 'eligible', 'a report asks nothing');
  w.unread();
  const said = op.process(main);
  assert.equal(said.status, 'verified', 'where the lanes cannot be read it goes on');
  assert.match(said.lane_note, /could not be read/);
});

// The re-bump's landing was let through and has a lane (programme-landing-marks.cjs). The failure it prevents: a re-bump that a check
// stopped kept new work out for half an hour with nothing landing.
test('a re-bump that ends before its push gives its lane back; one that pushed, or may have, keeps it', t => {
  let given = 0;
  const f = fixture(t, 'patch'), main = f.pr(), lane = () => ({ ended: () => { given += 1; } });
  assert.equal(f.operation(true, { lane, validate: () => { throw new Error('a check failed'); } }).process(main).status, 'held');
  assert.equal(given, 1);
  const lost = f.operation(true, { lane }), git = lost.git;
  lost.git = (cwd, args) => (args[0] === 'push' ? { status: 1, stdout: '', stderr: 'the connection was lost' } : git(cwd, args));
  assert.match(lost.process(main).reason, /push failed or uncertain/);
  assert.equal(given, 1);
  assert.equal(f.operation(true, { lane }).process(main).status, 'verified');
  assert.equal(given, 1);
});
