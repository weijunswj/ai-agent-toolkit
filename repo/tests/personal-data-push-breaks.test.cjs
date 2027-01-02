'use strict';

// Each place where the push check for personal data, or the scanner it asks, lets something through, leaves it out, takes
// two things as one or says there is nothing: inputs that meet the place's condition and must still be refused or told,
// and the harmless twins that must run.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { BASE_CONFIG, CONFIG, EMAIL, LINE, PNG, commit, dir, fakeToken, git, pii, refusal, repository, settings, write } = require('./support/personal-data-push-fixtures.cjs');
const scanner = require('../../skills/secure-ci-cd/scripts/personal-data-guard.cjs');

const PUSH = 'git push origin feature';
const NEWER = settings({ quiet_hours: true });
const found = (text) => scanner.detect(scanner.normalise(text).text).length;

test('an address login is skipped, and nothing else beside it', () => {
  const host = ['mailbox', 'sg'].join('.');
  const login = `https://deploy${pii.at}${host}`;
  for (const [name, text, expected] of [
    ['a login alone', `${login}/repo`, 0],
    ['an email as the password of a login', `https://deploy:${EMAIL}/repo`, 0],
    ['a login, then an email', `${login}/repo ${EMAIL}`, 1],
    ['a login, then an email in its query', `${login}/repo?to=${EMAIL}`, 1],
    ['two addresses, the second with an email in its path', `${login}/a ${login}/b/${EMAIL}`, 1],
    ['an address cut off before its host', `https:// ${EMAIL}`, 1],
  ]) assert.equal(found(text), expected, name);
});

test('settings are newer only when they hold something this guard does not know', () => {
  const shape = (config) => { try { return scanner.parseConfig(JSON.stringify(config), 'settings').newer; } catch (error) { return error.newer ? true : `refused: ${error.message}`; } };
  const scope = BASE_CONFIG.scope;
  for (const [name, config, expected] of [
    ['the settings of today', BASE_CONFIG, false],
    ['the two retired ones of older guards, and a schema link', { ...BASE_CONFIG, identity: 'x', identity_reason: 'y', $schema: 'z' }, false],
    ['a later schema', { ...BASE_CONFIG, schema: 'personal-data-guard/v12' }, true],
    ['another tool\'s schema', { ...BASE_CONFIG, schema: 'other-guard/v2' }, /^refused: .*schema must be/],
    ['no schema', { ...BASE_CONFIG, schema: undefined }, /^refused: .*schema must be/],
    ['a scope left out, with a new one beside it', { ...BASE_CONFIG, scope: { ...scope, paths: undefined, release_notes: true } }, /^refused: .*scope\.paths/],
    ['a known scope with a wrong value', { ...BASE_CONFIG, scope: { ...scope, paths: 'on' } }, /^refused: .*scope\.paths/],
    ['a kind of file named twice', { ...BASE_CONFIG, pass_unread: ['images', 'images'] }, /^refused: .*pass_unread/],
    ['a kind of file that is no word', { ...BASE_CONFIG, pass_unread: [7] }, /^refused: .*pass_unread/],
  ]) {
    const actual = shape(config);
    if (expected instanceof RegExp) assert.match(String(actual), expected, name); else assert.equal(actual, expected, name);
  }
});

test('the message of a commit in the same command is read whole; only the address it commits as is left out', () => {
  const repo = repository();
  write(repo, { 'a.md': 'Plain.\n', '.git/asks.txt': `Change\n\nAsk ${EMAIL}\n`, '.git/plain.txt': 'Change\n', '.git/long.txt': 'Plain words.\n'.repeat(90000) });
  const unread = /\(personal data: the message of the commit in this command could not be read before it runs, because [^;]+; nothing of the command has run yet, so run it as two: first the commit on its own, then the push\)/;
  const message = /not committed yet: commit message:\d+: an email address/;
  for (const [name, steps, expected] of [
    ['the setting\'s name inside a message', `git commit -m "Set user.email=${EMAIL} there"`, message],
    ['a commit with its own address, and one in the message', `git -c user.email=${EMAIL} commit -m "Ask ${EMAIL}"`, message],
    ['an author option\'s name inside a second message', `git commit -m "Change" -m "The --author is ${EMAIL}"`, message],
    ['an author, and a message file that asks', `git commit --author "Jane <${EMAIL}>" -F .git/asks.txt`, message],
    ['a second commit\'s message file', 'git commit -F .git/plain.txt && git commit --allow-empty -F .git/asks.txt', message],
    ['a message from the shell\'s own text', `git commit -F - <<'EOF'\nChange\n\nAsk ${EMAIL}\nEOF\n`, message],
    ['a message of several lines', `git commit -m "Change\n\nAsk ${EMAIL}"`, message],
    ['a message a program hands over', `echo "Ask ${EMAIL}" | git commit -F -`, unread],
    ['a message kept in a variable', `M="Ask ${EMAIL}"; git commit -m "$M"`, unread],
    ['a phone number of several words', `git commit -m "Call ${pii.sgPlus()}"`, /commit message:\d+: a phone number/],
    ['a message file that is not there yet', 'git commit -F .git/later.txt', unread],
    ['a message file too long to read', 'git commit -F .git/long.txt', unread],
    ['the address it commits as', `git -c user.email=${EMAIL} commit -m "Change"`, null],
    ['the author it names', `git commit --author "Jane <${EMAIL}>" -m "Change"`, null],
    ['an author line', `git commit -m "Change" -m "Signed-off-by: Jane <${EMAIL}>"`, null],
    ['the address set for the repository first', `git config user.email ${EMAIL} && git commit -m "Change"`, null],
  ]) {
    const reason = refusal(`git add -A && ${steps}${steps.endsWith('\n') ? '' : ' && '}${PUSH}`, repo, { shell: 'posix' });
    if (expected) assert.match(reason, expected, name); else assert.doesNotMatch(reason, /personal data|email/i, name);
  }
});

test('what a commit in the same command could add is read from the index, the folder and the new files', () => {
  const chain = `git add -A && git commit -m "Change" && ${PUSH}`;
  for (const [name, build, expected] of [
    ['staged, then taken out of the folder\'s file', (repo) => { write(repo, { 'a.md': LINE }); git(repo, ['add', 'a.md']); write(repo, { 'a.md': 'Plain.\n' }); }, /not committed yet: a\.md:1: an email/],
    ['staged, then the file deleted', (repo) => { write(repo, { 'a.md': LINE }); git(repo, ['add', 'a.md']); fs.rmSync(path.join(repo, 'a.md')); }, /not committed yet: a\.md:1: an email/],
    ['a deleted file, and a second one that holds it', (repo) => { fs.rmSync(path.join(repo, 'README.md')); write(repo, { 'docs/b.md': LINE }); }, /not committed yet: docs\/b\.md:1: an email/],
    ['a new file with such a name', (repo) => write(repo, { [`${EMAIL}.md`]: 'Plain.\n' }), /not committed yet: path #1 \(name withheld\):1: an email/],
    ['a clean change, and a commit before it', (repo) => { commit(repo, { 'a.md': LINE }); write(repo, { 'b.md': 'Plain.\n' }); }, /\n {2}commit [0-9a-f]{12} a\.md:1: an email/],
    ['a deleted file alone', (repo) => fs.rmSync(path.join(repo, 'old.md')), null],
  ]) {
    const repo = repository();
    build(repo);
    const reason = refusal(chain, repo);
    if (expected) assert.match(reason, expected, name); else assert.equal(reason, '', name);
  }
});

test('a repository counts as one with no guard only when neither the pushed commit nor the base holds its settings', () => {
  const email = /a\.md:1: an email address/;
  for (const [name, build, expected, command = PUSH] of [
    ['settings that come with the pushed commits', () => { const repo = repository(''); commit(repo, { [CONFIG]: settings(), 'a.md': LINE }); return repo; }, email],
    ['settings taken out, on a remote of another name', () => { const repo = repository(settings(), { remote: 'hub' }); git(repo, ['rm', '-q', CONFIG]); commit(repo, { 'a.md': LINE }); return repo; }, email, 'git push hub feature'],
    ['broken base settings, and the change\'s own', () => { const repo = repository('{ broken\n'); commit(repo, { [CONFIG]: settings(), 'a.md': LINE }); return repo; }, email],
    ['newer base settings, and the change\'s own', () => { const repo = repository(NEWER); commit(repo, { [CONFIG]: settings(), 'a.md': LINE }); return repo; }, email],
    ['broken base settings, taken out by the change', () => { const repo = repository('{ broken\n'); git(repo, ['rm', '-q', CONFIG]); commit(repo, { 'a.md': LINE }); return repo; }, /\(personal data: the config file \S+ is not valid JSON\)/],
  ]) assert.match(refusal(command, build()), expected, name);
});

test('a second thing in the same push is refused whatever the first answers', () => {
  const newer = repository(NEWER);
  commit(newer, { 'a.md': LINE });
  const trips = repository();
  commit(trips, { 'a.md': LINE });
  const broken = repository('{ broken\n');
  commit(broken, { 'a.md': 'Plain.\n', 'b.js': `const key = "${fakeToken()}";\n` });
  const at = (repo) => `git -C "${repo.replace(/\\/g, '/')}" ${PUSH.slice(4)}`;
  const notes = [];
  assert.match(refusal(`${at(newer)} && ${at(trips)}`, newer, { notes }), /a\.md:1: an email address/, 'newer settings, then a repository that trips');
  assert.match(refusal(`${at(trips)} && ${at(newer)}`, newer), /a\.md:1: an email address/, 'the other way round');
  assert.match(refusal(at(broken), broken), /b\.js:1 \(commit [0-9a-f]{7}\): GitHub token/, 'a credential beside settings that cannot be read');
  assert.match(refusal(`${at(newer)} && ${at(broken)}`, newer), /GitHub token/, 'newer settings, then a credential');
  commit(newer, { 'c.js': `const key = "${fakeToken()}";\n` });
  assert.match(refusal(at(newer), newer), /c\.js:1 \(commit [0-9a-f]{7}\): GitHub token/, 'a credential under newer settings');
});

test('commits read together keep their own changes, each side of a merge and each kind of entry', () => {
  const sha = 'a'.repeat(40);
  for (const [name, build, expected] of [
    ['a file named like a commit', (repo) => commit(repo, { [sha]: LINE, 'z.md': LINE }), new RegExp(`${sha}:1: an email[^]*z\\.md:1: an email`)],
    ['a history of its own, with its first commit', (repo) => { git(repo, ['checkout', '-q', '--orphan', 'alone']); commit(repo, { 'a.md': LINE }); git(repo, ['branch', '-q', '-M', 'feature']); }, /a\.md:1: an email/],
    ['a merge of a side that is not sent yet', (repo) => { git(repo, ['checkout', '-q', '-b', 'side', 'main']); commit(repo, { 'b.md': LINE }); git(repo, ['checkout', '-q', 'feature']); commit(repo, { 'a.md': 'Plain.\n' }); git(repo, ['merge', '-q', '--no-ff', '-m', 'merge', 'side']); }, /b\.md:1: an email/],
    ['a linked repository, then a file with the text in its place', (repo) => { git(repo, ['update-index', '--add', '--cacheinfo', `160000,${git(repo, ['rev-parse', 'main'])},part`]); git(repo, ['commit', '-q', '-m', 'link']); git(repo, ['rm', '-q', '--cached', 'part']); commit(repo, { part: LINE }); }, /part:1: an email/],
    ['an unreadable file that a later commit takes out', (repo) => { commit(repo, { 'data.bin': PNG }); git(repo, ['rm', '-q', 'data.bin']); commit(repo, {}); }, /data\.bin: content this guard cannot read/],
  ]) {
    const repo = repository();
    build(repo);
    assert.match(refusal(PUSH, repo), expected, name);
  }
});

test('tags and branches pushed by an option are read with every commit they hold', () => {
  const repo = repository();
  git(repo, ['checkout', '-q', '-b', 'second']);
  commit(repo, { 'a.md': LINE });
  git(repo, ['tag', '-a', 'inner', '-m', `Ask ${EMAIL}`, 'main']);
  git(repo, ['tag', '-a', 'outer', '-m', 'Plain', 'inner']);
  git(repo, ['tag', 'light', 'second']);
  git(repo, ['checkout', '-q', 'feature']);
  const email = /a\.md:1: an email address/;
  for (const [command, expected] of [['git push --tags origin', email], ['git push --all origin', email], ['git push origin feature outer', /\n {2}tag [0-9a-f]{12} message:1: an email/], ['git push origin feature light', email]]) assert.match(refusal(command, repo), expected, command);
  assert.equal(refusal(PUSH, repo), '', 'the branch with none of them');
});

test('with no commit yet, a command that makes the first one is read, and one that makes none sends nothing', () => {
  const first = path.join(dir, 'unborn');
  git(dir, ['init', '-q', first]);
  git(first, ['remote', 'add', 'origin', path.join(dir, 'nowhere.git')]);
  write(first, { 'a.md': 'Plain.\n', [CONFIG]: settings() });
  assert.equal(refusal('git push origin main', first), '');
  assert.equal(refusal('git add -A && git commit -m "First" && git push origin main', first), '');
  assert.match(refusal(`git add -A && git commit -m "Ask ${EMAIL}" && git push origin main`, first), /commit message:\d+: an email/);
  write(first, { [CONFIG]: '{ broken\n' });
  assert.match(refusal('git add -A && git commit -m "First" && git push origin main', first), /\(personal data: the config file \S+ is not valid JSON\)/);
});
