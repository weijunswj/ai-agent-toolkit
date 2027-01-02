'use strict';

// What a commit holds, and which settings it is read by: the push check (toolkit-push-check.cjs) gives the answer the
// personal-data guard gives in CI, place by place, with Toolkit's own copy of the scanner. Real repositories, and the
// real guard beside it.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');
const { BASE_CONFIG, CONFIG, EMAIL, LINE, PNG, ciFindings, commit, dir, git, pii, pushFindings, refusal, repository, settings, write } = require('./support/personal-data-push-fixtures.cjs');
const scanner = require('../../skills/secure-ci-cd/scripts/personal-data-guard.cjs');

// What a commit can hold and CI refuses, each as [name, build(repo), place and rule in the refusal].
const TRIPS = [
  ['a commit message', (repo) => commit(repo, { 'a.md': 'Plain.\n' }, `Plain\n\nAsk ${EMAIL}`), /commit [0-9a-f]{12} message:3: an email address \(PDG-EMAIL\)/],
  ['a message alone', (repo) => commit(repo, {}, `Ask ${EMAIL}`), /commit [0-9a-f]{12} message:1: an email address/],
  ['a phone number', (repo) => commit(repo, { 'a.md': `Call ${pii.sgPlus()}\n` }), /a\.md:1: a phone number with a \+ country code \(PDG-PHONE-E164\)/],
  ['a file name, which is withheld', (repo) => commit(repo, { [`${EMAIL}.txt`]: 'Plain.\n' }), /commit [0-9a-f]{12} path #1 \(name withheld\):1: an email address/],
  ['a file renamed to such a name', (repo) => { git(repo, ['mv', 'old.md', `${EMAIL}.md`]); git(repo, ['commit', '-q', '-m', 'move']); }, /path #1 \(name withheld\):1: an email address/],
  ['a commit whose text a later one takes out', (repo) => { commit(repo, { 'a.md': LINE }); commit(repo, { 'a.md': 'Plain.\n' }); }, /a\.md:1: an email address/],
  ['a file the guard cannot read', (repo) => commit(repo, { 'data.bin': PNG }), /commit [0-9a-f]{12} data\.bin: content this guard cannot read, not listed in not_scanned \(PDG-UNSCANNABLE\)/],
  ['text in UTF-16, binary to git', (repo) => commit(repo, { 'a.txt': Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from(LINE, 'utf16le')]) }), /a\.txt:1: an email address/],
  ['a merge that adds it itself', (repo) => {
    commit(repo, { 'a.md': 'Plain.\n' });
    git(repo, ['checkout', '-q', '-b', 'side', 'main']);
    commit(repo, { 'b.md': 'Plain.\n' });
    git(repo, ['checkout', '-q', 'feature']);
    git(repo, ['merge', '-q', '--no-ff', '--no-commit', 'side']);
    commit(repo, { 'c.md': LINE }, 'merge');
  }, /c\.md:1: an email address/],
];

test('whatever a commit holds, the push check and CI give the same answer, place by place', () => {
  for (const [name, build, expected] of TRIPS) {
    const repo = repository();
    build(repo);
    const reason = refusal('git push origin feature', repo);
    assert.match(reason, expected, name);
    assert.deepEqual(pushFindings(reason), ciFindings(repo), name);
  }
  // What CI lets through passes here too: an old line moved within its file, an author line, a merge of what is on the remote.
  const repo = repository();
  commit(repo, { 'old.md': `New first line.\n${LINE}` }, `Change\n\nSigned-off-by: Jane <${EMAIL}>`);
  git(repo, ['merge', '-q', '--no-ff', '-m', 'merge', 'main']);
  assert.deepEqual(ciFindings(repo), []);
  assert.equal(refusal('git push origin feature', repo), '');
});

test('an annotated tag is read with its message', () => {
  const repo = repository();
  git(repo, ['tag', '-a', 'v1', '-m', `Ask ${EMAIL}`]);
  assert.match(refusal('git push origin v1', repo), /\n  tag [0-9a-f]{12} message:1: an email address \(PDG-EMAIL\)\n/);
});

test('Toolkit\'s own scanner runs, never the script the pushed repository brings along', () => {
  const repo = repository();
  const ran = path.join(dir, 'ran.txt');
  commit(repo, { '.github/scripts/personal-data-guard.cjs': `require('node:fs').writeFileSync(${JSON.stringify(ran)}, 'ran');\n`, 'a.md': LINE });
  assert.match(refusal('git push origin feature', repo), /a\.md:1: an email address/);
  assert.equal(fs.existsSync(ran), false);
});

test('the settings count as committed on the pushed branch, held to the base as in CI', () => {
  const listed = [{ path: 'data.bin', reason: 'a fixture file' }];
  const passes = [
    ['a listed path', settings({ not_scanned: listed }), { 'data.bin': PNG }],
    ['a path the change itself lists', settings(), { 'data.bin': PNG, [CONFIG]: settings({ not_scanned: listed }) }],
    ['a marker with a reason', settings(), { 'a.md': `${LINE.trim()} personal-data-guard: allow a fixture\n` }],
    ['an allowed role address', settings({ allow: [{ value: pii.email('security'), reason: 'the public address' }] }), { 'a.md': `${pii.email('security')}\n` }],
  ];
  for (const [name, config, files] of passes) {
    const repo = repository(config);
    commit(repo, files);
    assert.deepEqual(ciFindings(repo), [], name);
    assert.equal(refusal('git push origin feature', repo), '', name);
  }
  const off = settings({ scope: { ...BASE_CONFIG.scope, file_content: false } });
  const refused = [
    ['a check the change switches off for itself', { 'a.md': LINE, [CONFIG]: off }, () => {}],
    ['settings changed in the folder and not committed', { 'a.md': LINE }, (repo) => write(repo, { [CONFIG]: off })],
  ];
  for (const [name, files, then] of refused) {
    const repo = repository();
    commit(repo, files);
    then(repo);
    assert.match(refusal('git push origin feature', repo), /a\.md:1: an email address/, name);
  }
  // A change that takes the settings out is still read by the base's.
  const repo = repository();
  git(repo, ['rm', '-q', CONFIG]);
  commit(repo, { 'a.md': LINE });
  assert.match(refusal('git push origin feature', repo), /a\.md:1: an email address/, 'settings taken out');
});

test('branches with settings of their own are each read by their own', () => {
  const repo = repository();
  commit(repo, { 'data.bin': PNG, [CONFIG]: settings({ not_scanned: [{ path: 'data.bin', reason: 'a fixture file' }] }) });
  git(repo, ['checkout', '-q', '-b', 'second', 'main']);
  commit(repo, { 'b.md': 'Plain.\n' });
  assert.equal(refusal('git push origin feature second', repo), '');
  commit(repo, { 'data.bin': Buffer.concat([PNG, PNG]) });
  const reason = refusal('git push origin feature second', repo);
  assert.match(reason, /found 1 item\(s\)/);
  assert.match(reason, new RegExp(`commit ${git(repo, ['rev-parse', 'HEAD']).slice(0, 12)} data\\.bin: content this guard cannot read`));
});

test('commits are read in groups: many of them cost few git calls, with the answer each alone gives', () => {
  const repo = repository();
  const main = git(repo, ['rev-parse', 'main']);
  const mark = (text) => `data ${Buffer.byteLength(text)}\n${text}\n`;
  const stream = Array.from({ length: 230 }, (_, index) => `commit refs/heads/many\ncommitter F <fixture@example.test> ${1700000000 + index} +0000\n${mark(`change ${index}`)}${index ? '' : `from ${main}\n`}M 100644 inline many/${index % 7}.md\n${mark(index % 100 === 50 ? LINE : `Plain ${index}.\n`)}`).join('');
  git(repo, ['fast-import', '--quiet'], { input: stream });
  const calls = [];
  const reader = new scanner.GitReader(repo, { spawn: (program, args, options) => { calls.push(args[0]); return spawnSync(program, args, options); } });
  const guard = new scanner.PersonalDataGuard({ config: scanner.validateConfig(BASE_CONFIG), git: reader });
  const commits = reader.revList(['many', '^main']);
  assert.equal(commits.length, 230);
  guard.scanCommits(commits);
  assert.deepEqual(guard.findings.map(({ place }) => place), [50, 150].map((index) => `commit ${commits[index].slice(0, 12)} many/${index % 7}.md`));
  assert.ok(calls.length <= 31, `${calls.length} git calls`);
  const reason = refusal('git push origin many', repo);
  assert.match(reason, /found 2 item\(s\)/);
});
