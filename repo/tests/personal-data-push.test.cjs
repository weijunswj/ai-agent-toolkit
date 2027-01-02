'use strict';

// Personal data is caught before a push leaves the computer: in a repository that carries the personal-data guard, the
// push check (toolkit-push-check.cjs) asks Toolkit's own copy of the scanner about the commits a push or a new pull
// request would send. Real git repositories, and both real hooks for what each host prints.

const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');
const { BASE_CONFIG, CONFIG, EMAIL, LINE, PNG, assertNoEcho, commit, dir, fakeToken, git, refusal, repository, settings, write } = require('./support/personal-data-push-fixtures.cjs');
const { quietGit } = require('./support/quiet-git.cjs');

const SCRIPTS = path.resolve(__dirname, '..', 'scripts');
const HOOKS = { claude: path.join(SCRIPTS, 'toolkit-claude-attribution-hook.cjs'), codex: path.join(SCRIPTS, 'toolkit-codex-helper-hook.cjs') };
function hook(host, command, cwd) {
  const input = host === 'claude' ? { hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd, tool_input: { command } } : { hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd, tool_input: { command, workdir: cwd } };
  const result = spawnSync(process.execPath, [HOOKS[host]], { input: JSON.stringify(input), encoding: 'utf8', cwd, windowsHide: true });
  assertNoEcho(assert, result.stdout + result.stderr, EMAIL, `${host}: ${command}`);
  return { status: result.status, output: result.stdout.trim() ? JSON.parse(result.stdout.trim().split('\n').pop()) : null, stderr: result.stderr };
}

test('a push and a new pull request are refused in each form they take, and both hosts refuse them', () => {
  const repo = repository();
  commit(repo, { 'docs/team.md': `One.\n${LINE}` });
  const expected = /^Toolkit checked what this (push|pull request) would send and found 1 item\(s\) to fix first:\n  commit [0-9a-f]{12} docs\/team\.md:2: an email address \(PDG-EMAIL\)\n/;
  for (const command of ['git push', 'git push origin feature', 'git push origin HEAD:refs/heads/other', 'git push -u origin feature', 'gh pr create --fill', 'gh pr create --base main --head feature']) assert.match(refusal(command, repo), expected, command);
  git(repo, ['tag', 'v1']);
  assert.match(refusal('git push origin v1', repo), expected, 'a tag');
  assert.match(refusal('git push --all origin', repo), expected, 'every branch');
  for (const host of Object.keys(HOOKS)) {
    const { status, output } = hook(host, 'git push origin feature', repo);
    assert.equal(status, 2, host);
    assert.equal(output.hookSpecificOutput.permissionDecision, 'deny', host);
    assert.match(output.hookSpecificOutput.permissionDecisionReason, expected, host);
  }
});

test('settings of a newer shape: the push goes on, and the agent is told that only CI judges', () => {
  const newer = [
    ['a newer schema', settings({ schema: 'personal-data-guard/v2' })],
    ['a setting this Toolkit does not know', settings({ quiet_hours: true })],
    ['a scope this Toolkit does not know', settings({ scope: { ...BASE_CONFIG.scope, release_notes: true } })],
    ['a kind of file this Toolkit does not know', settings({ pass_unread: ['images', 'videos'] })],
  ];
  for (const [name, config] of newer) {
    const repo = repository(config);
    commit(repo, { 'a.md': LINE });
    const notes = [];
    assert.equal(refusal('git push origin feature', repo, { notes }), '', name);
    assert.equal(notes.length, 1, name);
    assert.match(notes[0], /^Toolkit did not check this push for personal data: \.github\/personal-data-guard\.json is of a newer shape than this Toolkit knows, so only the check on GitHub judges it\./, name);
  }
  const repo = repository(newer[0][1]);
  commit(repo, { 'a.md': 'Plain.\n' });
  for (const host of Object.keys(HOOKS)) {
    const { status, output } = hook(host, 'git push origin feature', repo);
    assert.equal(status, 0, host);
    assert.equal(output.hookSpecificOutput.permissionDecision, undefined, host);
    assert.match(output.hookSpecificOutput.additionalContext, /of a newer shape than this Toolkit knows/, host);
  }
  // A credential beside it is still refused.
  commit(repo, { 'b.js': `const key = "${fakeToken()}";\n` });
  assert.match(refusal('git push origin feature', repo), /b\.js:1 \(commit [0-9a-f]{7}\): GitHub token/);
});

test('a check that cannot run refuses the push in the words of the credential check, with the cause and the way through', () => {
  const refused = (repo, options) => refusal('git push origin feature', repo, options);
  for (const [name, config, cause] of [
    ['settings that are no JSON', '{ not json\n', 'the config file .github/personal-data-guard.json is not valid JSON'],
    ['settings with a wrong value', settings({ required_check: 'sometimes' }), '.github/personal-data-guard.json: required_check must be'],
  ]) {
    const repo = repository(config);
    commit(repo, { 'a.md': 'Plain.\n' });
    const reason = refused(repo);
    assert.ok(reason.startsWith(`Toolkit could not check this push or pull request for credentials (personal data: ${cause}`), `${name}: ${reason}`);
    assert.match(reason, /, so it refused it\.\n.*for an unreadable setting, fix the file it names/, name);
  }
});

test('a repository with no guard sees no change, and a clean push says nothing on either host', () => {
  const without = repository('');
  commit(without, { 'a.md': LINE, 'data.bin': PNG }, `Ask ${EMAIL}`);
  for (const command of ['git push origin feature', 'gh pr create --fill']) assert.equal(refusal(command, without), '', command);
  const clean = repository();
  commit(clean, { 'a.md': 'Plain.\n' });
  for (const repo of [without, clean]) {
    for (const host of Object.keys(HOOKS)) assert.deepEqual(hook(host, 'git push origin feature', repo), { status: 0, output: null, stderr: '' }, host);
  }
});

test('a credential and personal data in one push are both named', () => {
  const repo = repository();
  commit(repo, { 'a.md': LINE, 'b.js': `const key = "${fakeToken()}";\n` });
  const reason = refusal('git push origin feature', repo);
  assert.match(reason, /found 2 item\(s\) to fix first:/);
  assert.match(reason, /b\.js:1 \(commit [0-9a-f]{7}\): GitHub token/);
  assert.match(reason, /a\.md:1: an email address/);
  assert.match(reason, /\nCredentials: [^\n]+\nPersonal data: /);
});

test('commit and push in one command: what the commit could add is read first, its message too', () => {
  const chain = 'git add -A && git commit -m "Change" && git push origin feature';
  const big = `${'Plain words in a long file.\n'.repeat(60000)}${LINE}`;
  const rows = [
    ['an untracked file', { 'a.md': LINE }, chain, /not committed yet: a\.md:1: an email address/],
    ['a long untracked file', { 'big.csv': big }, chain, /not committed yet: big\.csv:60001: an email address/],
    ['a changed file', { 'README.md': LINE }, 'git commit -am "Change" && git push origin feature', /not committed yet: README\.md:1: an email address/],
    ['a file the guard cannot read', { 'data.bin': PNG }, chain, /not committed yet: data\.bin: content this guard cannot read/],
    ['the message', { 'a.md': 'Plain.\n' }, `git add -A && git commit -m "Ask ${EMAIL}" && git push origin feature`, /not committed yet: commit message:\d+: an email address/],
    ['a message in a file', { '.git/message.txt': `Change\n\nAsk ${EMAIL}\n`, 'a.md': 'Plain.\n' }, 'git add -A && git commit -F .git/message.txt && gh pr create --fill', /not committed yet: commit message:\d+: an email address/],
  ];
  for (const [name, files, command, expected] of rows) {
    const repo = repository();
    write(repo, files);
    const reason = refusal(command, repo);
    assert.match(reason, expected, name);
    assert.match(reason, /If that file will not be in this commit, run the commit and the push as separate commands\./, name);
  }
  const staged = repository();
  write(staged, { 'a.md': LINE });
  git(staged, ['add', '-A']);
  assert.match(refusal('git commit -m "Change" && git push origin feature', staged), /not committed yet: a\.md:1: an email address/, 'a staged file');
  const clean = repository();
  write(clean, { 'a.md': 'Plain.\n', 'old.md': `New first line.\n${LINE}` });
  assert.equal(refusal(chain, clean), '', 'an old line that only moves');
  write(clean, { 'note.md': LINE });
  assert.equal(refusal('git commit -am "Change" && git push origin feature', clean), '', 'an untracked file nothing adds');
  const first = path.join(dir, 'first');
  git(dir, ['init', '-q', first]);
  quietGit(first);
  write(first, { 'a.md': LINE, [CONFIG]: settings() });
  assert.match(refusal(chain.replace('feature', 'main'), first), /not committed yet: a\.md:1: an email address/, 'the first commit of a repository');
});
