'use strict';

// A push whose check runs out of its 30 seconds: the way through the refusal names always works, however busy the
// computer, and a credential found before the time ran out is what the refusal names. Each test sets the clock itself and
// waits for nothing; the remotes are folders of its own.

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { attributionDecision } = require('../scripts/toolkit-attribution-guard.cjs');
const { checkOutgoing } = require('../scripts/toolkit-push-check.cjs');
const scanner = require('../../skills/secure-ci-cd/scripts/personal-data-guard.cjs');
const { CONFIG, EMAIL, LINE, commit, fakeToken, git, refusal, repository, settings } = require('./support/personal-data-push-fixtures.cjs');

const OUT_OF_TIME = /^Toolkit could not check this push or pull request for credentials \((personal data: )?it took longer than 30 seconds\), so it refused it\.\n/;
// A shell call as each app gives it to its hook.
const CALLS = {
  'Claude Code, Bash': [(command, cwd) => ({ tool_name: 'Bash', cwd, tool_input: { command } }), { host: 'claude' }],
  'Claude Code, PowerShell': [(command, cwd) => ({ tool_name: 'PowerShell', cwd, tool_input: { command } }), { host: 'claude' }],
  Codex: [(cmd, workdir) => ({ tool_name: 'exec_command', cwd: workdir, tool_input: { cmd, workdir } }), { sessionFolderOnly: true }],
};

// A clock on which each look at the time costs `step` ms, so a check's time grows with what it reads.
function clock(t, step) {
  const time = { now: 1_800_000_000_000, step };
  t.mock.method(Date, 'now', () => (time.now += time.step));
  return time;
}
// `count` commits of one file each on feature, the one at `at` with personal data, on top of `from` (none: a history of its
// own), and `last`, a file of a further one. One git call makes them all.
const data = (text) => `data ${Buffer.byteLength(text)}\n${text}\n`;
function many(repo, count, { at = null, from = 'refs/heads/feature^0', last = null } = {}) {
  const files = [...Array.from({ length: count }, (_, index) => [`part-${index + 1}.md`, index + 1 === at ? LINE : `Part ${index + 1}.\n`]), ...(last ? [last] : [])];
  const input = files.map(([name, text], index) => `commit refs/heads/feature\ncommitter Fixture Author <fixture@example.test> ${1_700_000_000 + index} +0000\n${data(`part ${index + 1}`)}${index || !from ? '' : `from ${from}\n`}M 100644 inline ${name}\n${data(text)}\n`).join('');
  git(repo, ['fast-import', '--quiet', '--force'], { input });
}
// The command the refusal itself names, filled in, as its words.
const named = (reason, remote, from) => {
  const [, form] = /first an earlier commit of the same branch, `(git push [^`]+)`/.exec(reason) || assert.fail(reason);
  return form.replace('<remote>', remote).replace('<earlier commit>', from).replace('<branch>', 'feature');
};
// Checked by everything a hook asks of a shell call, as each app gives it, then really run.
const send = (repo, command, apps = Object.keys(CALLS)) => {
  for (const app of apps) { const [call, options] = CALLS[app]; assert.deepEqual(attributionDecision(call(command, repo), { ...options, check: checkOutgoing }), {}, `${app}: ${command}`); }
  git(repo, command.split(' ').slice(1));
};

test('a push that runs out of time goes through in two parts, each checked in full, and its pull request opens after', (t) => {
  clock(t, 1000);
  const repo = repository();
  many(repo, 12);
  const whole = refusal('git push origin feature', repo);
  assert.match(whole, OUT_OF_TIME);
  assert.match(refusal('gh pr create --fill', repo), OUT_OF_TIME, 'a pull request of commits not sent yet');
  send(repo, named(whole, 'origin', git(repo, ['rev-parse', 'feature~6'])));
  send(repo, 'git push origin feature');
  assert.equal(git(repo, ['rev-parse', 'origin/feature']), git(repo, ['rev-parse', 'feature']));
  assert.equal(refusal('gh pr create --fill', repo), '');
  // A part that holds personal data is refused, the first one and the last one.
  for (const [at, sent] of [[3, 0], [10, 1]]) {
    const held = repository(`${settings()}\n`); // with a remote of its own
    many(held, 12, { at });
    assert.match(refusal('git push origin feature', held), OUT_OF_TIME, `part ${at}`);
    const first = named(whole, 'origin', git(held, ['rev-parse', 'feature~6']));
    if (sent) send(held, first, ['Codex']);
    const reason = refusal(sent ? 'git push origin feature' : first, held);
    assert.match(reason, new RegExp(`found 1 item\\(s\\) to fix first:\\n  commit [0-9a-f]{12} part-${at}\\.md:1: an email address \\(PDG-EMAIL\\)`), `part ${at}`);
  }
});

test('a first push to a remote nothing is known of goes in parts too, and a part from before the settings is read by them', (t) => {
  clock(t, 1000);
  for (const at of [null, 3]) {
    const repo = repository(null, { remote: 'old' });
    git(repo, ['update-ref', '-d', 'refs/heads/feature']);
    many(repo, 10, { at, from: null, last: [CONFIG, settings()] });
    const url = git(repo, ['remote', 'get-url', 'old']).replace(/\\/g, '/');
    git(repo, ['remote', 'remove', 'old']);
    const whole = refusal(`git push ${url} feature`, repo);
    assert.match(whole, OUT_OF_TIME, 'a bare URL');
    assert.match(whole, /name a bare URL with `git remote add` first/);
    git(repo, ['remote', 'add', 'fresh', url]);
    assert.match(refusal('git push fresh feature', repo), OUT_OF_TIME);
    const first = named(whole, 'fresh', git(repo, ['rev-parse', 'feature~5']));
    if (at) { assert.match(refusal(first, repo), /part-3\.md:1: an email address \(PDG-EMAIL\)/); continue; }
    send(repo, first);
    send(repo, 'git push fresh feature');
  }
});

test('where the time runs out on the personal data, a credential found before is what the refusal names', (t) => {
  const time = clock(t, 0);
  // The time ends before the scanner's first git call, and after its last one, with only text left to read.
  const before = () => { time.now += 31_000; return scanner; };
  const after = () => ({ ...scanner, GitReader: class extends scanner.GitReader { blobsOf(...args) { const blobs = super.blobsOf(...args); time.now += 31_000; return blobs; } } });
  for (const [name, load] of [['before its first git call', before], ['with only text left to read', after]]) {
    const check = (target, options) => checkOutgoing(target, { ...options, scanner: load });
    const repo = repository();
    commit(repo, { 'a.md': LINE });
    assert.match(refusal('git push origin feature', repo, { check }), OUT_OF_TIME, name);
    commit(repo, { 'b.js': `const key = "${fakeToken()}";\n` });
    const reason = refusal('git push origin feature', repo, { check });
    assert.match(reason, /found 1 item\(s\) to fix first:\n {2}b\.js:1 \(commit [0-9a-f]{7}\): GitHub token\n/, name);
    assert.ok(!reason.includes(fakeToken()) && !reason.includes(EMAIL), name);
  }
});
