'use strict';

// What the refusal of a commit and push in one command asks for works as the two commands it names, and what a push sends
// is read whatever its size: many tags at once, a file too large to read, a deletion, commits over the limit of one group.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');
const { CONFIG, EMAIL, LINE, PNG, BASE_CONFIG, commit, git, refusal, repository, settings, write } = require('./support/personal-data-push-fixtures.cjs');
const scanner = require('../../skills/secure-ci-cd/scripts/personal-data-guard.cjs');

const PUSH = 'git push origin feature';
const LISTED = settings({ not_scanned: [{ path: '*.bin', reason: 'a fixture file' }] });

test('each mend the refusal asks for is refused beside the push, and goes as the two commands it names', () => {
  for (const [name, build, steps, expected] of [
    ['an amend that takes it out', (repo) => { commit(repo, {}, `Ask ${EMAIL}`); }, ['git commit -q --allow-empty --amend -m "Change"'], /message:1: an email address/],
    ['a file listed in the settings in the same commit', (repo) => write(repo, { 'data.bin': PNG, [CONFIG]: LISTED }), ['git add -A', 'git commit -q -m "Change"'], /data\.bin: content this guard cannot read/],
    ['broken settings put right', (repo) => { commit(repo, { [CONFIG]: '{ broken\n' }); git(repo, ['reset', '-q', '--soft', 'main']); git(repo, ['commit', '-q', '-m', 'break']); write(repo, { [CONFIG]: `${settings()}\n` }); }, ['git commit -q --amend -am "Change"'], /\(personal data: the config file \S+ is not valid JSON\)/],
    ['a file git keeps as a pointer', (repo) => { git(repo, ['config', 'filter.keep.clean', 'echo pointer']); write(repo, { '.gitattributes': '*.psd filter=keep\n', 'art.psd': PNG }); }, ['git add -A', 'git commit -q -m "Change"'], /art\.psd: content this guard cannot read/],
  ]) {
    const repo = repository();
    build(repo);
    const reason = refusal([...steps, PUSH].join(' && '), repo);
    assert.match(reason, expected, name);
    assert.match(reason, /run (?:it|that commit) on its own first, then the push/, name);
    assert.equal(refusal(steps.join(' && '), repo), '', name);
    for (const step of steps) git(repo, [...step.matchAll(/"([^"]*)"|(\S+)/g)].slice(1).map(([, quoted, plain]) => quoted ?? plain));
    assert.equal(refusal(PUSH, repo), '', name);
    git(repo, ['push', '-q', 'origin', `feature:${path.basename(repo)}`]);
  }
});

test('a new file that no git add names stops nothing, however large; one it takes is named', (t) => {
  const repo = repository();
  write(repo, { 'a.md': 'Plain.\n', 'sub/b.md': 'Plain.\n', 'scratch.zip': PNG, 'dump.sql': 'Plain.\n', 'sub/c.md': LINE });
  const real = fs.lstatSync;
  const large = path.join(repo, 'dump.sql');
  t.mock.method(fs, 'lstatSync', (file, options) => { const stat = real(file, options); if (path.resolve(String(file)) === large) stat.size = 2 ** 31 + 1; return stat; });
  t.mock.method(fs, 'readFileSync', ((read) => (file, ...rest) => { assert.notEqual(path.resolve(String(file)), large, 'the large file is not read'); return read(file, ...rest); })(fs.readFileSync));
  const chain = (...adds) => `${adds.join(' && ')} && git commit -m "Change" && ${PUSH}`;
  for (const [command, expected, shell = 'posix'] of [
    [chain('git add a.md sub/b.md'), null],
    [chain('git add a.md', 'git -C sub add b.md'), null],
    [chain('git add a.md', 'git add -u'), null],
    [chain('git add a.md', 'git -C sub add .'), /sub\/c\.md:1: an email address/],
    [chain('git add "sub/*"'), /sub\/c\.md:1: an email address/],
    // Windows takes a name in any letter case, so the check does too.
    [chain('cd sub', 'git add C.md'), /sub\/c\.md:1: an email address/],
    [chain('git add a.md', 'git add sub/c.md'), /sub\/c\.md:1: an email address/],
    // Where the names are not certain, every new file counts.
    ...['git add -A', 'git add $FILES', 'git add *.md', 'git add /nowhere/a.md', 'git add . /nowhere/a.md'].map((add) => [chain(add), /\(personal data: not committed yet: dump\.sql is larger than 1 GB, more than the check reads; leave it out of the commit\)/]),
    ...(process.platform === 'win32' ? [['git add sub\\c.md; git commit -m "Change"; git push origin feature', /sub\/c\.md:1: an email address/, 'powershell']] : []),
  ]) {
    const reason = refusal(command, repo, { shell });
    if (expected) assert.match(reason, expected, command); else assert.equal(reason, '', command);
  }
});

test('a push of 2,000 tags is read, each of them', () => {
  const repo = repository();
  const main = git(repo, ['rev-parse', 'main']);
  // Written as git packs them, since 2,000 files take long on a busy computer.
  fs.writeFileSync(path.join(repo, '.git', 'packed-refs'), `# pack-refs with: sorted \n${Array.from({ length: 2000 }, (_, index) => `${main} refs/tags/release-candidate-${index + 1000}\n`).join('')}`);
  assert.equal(git(repo, ['tag']).split('\n').length, 2000);
  assert.equal(refusal('git push --tags', repo), '');
  commit(repo, { 'a.md': LINE });
  git(repo, ['tag', 'release-candidate-0']);
  assert.match(refusal('git push --tags', repo), /found 1 item\(s\) to fix first:\n {2}commit [0-9a-f]{12} a\.md:1: an email address/);
});

// A guard whose git calls are noted: what it finds, and the ids it asked git for.
function scanned(repo, options = {}, commits = null) {
  const asked = [];
  const git_ = new scanner.GitReader(repo, { spawn: (program, args, given) => { if (args.at(-1) === '--batch') asked.push(...String(given.input).split('\n')); return spawnSync(program, args, given); } });
  const guard = new scanner.PersonalDataGuard({ config: scanner.validateConfig(BASE_CONFIG), git: git_, ...options });
  guard.scanCommits(commits || git_.revList(['feature', '^main']));
  return { asked, places: guard.findings.map(({ place, line }) => `${place}:${line}`), commits: git_.revList(['feature', '^main']) };
}

test('a deleted file\'s old text is not read, and a file changed beside it is', () => {
  const repo = repository();
  const gone = git(repo, ['rev-parse', 'HEAD:old.md']);
  git(repo, ['rm', '-q', 'old.md']);
  commit(repo, { 'README.md': `A fixture.\n${LINE}` });
  const { asked, places } = scanned(repo);
  assert.equal(places.length, 1);
  assert.match(places[0], /README\.md:2$/);
  assert.ok(asked.includes(git(repo, ['rev-parse', 'HEAD:README.md'])) && asked.includes(git(repo, ['rev-parse', 'main:README.md'])), 'the changed file, new and old');
  assert.ok(!asked.includes(gone), 'the deleted file');
});

test('commits over the limit of one group are read in smaller ones, with the answer each alone gives', () => {
  const repo = repository();
  for (let index = 1; index <= 7; index += 1) commit(repo, { [`part-${index}.md`]: index % 3 ? LINE.repeat(index) : 'Plain.\n' });
  const whole = scanned(repo);
  const alone = whole.commits.flatMap((one) => scanned(repo, {}, [one]).places);
  assert.equal(alone.length, 1 + 2 + 4 + 5 + 7);
  for (const heldBytes of [1, 100, 300, 1_000_000]) assert.deepEqual(scanned(repo, { heldBytes }).places, alone, `${heldBytes} bytes at once`);
  assert.deepEqual(whole.places, alone);
});
