'use strict';

// The Truthstone Practices parts Toolkit adopted (re-authored, Apache-2.0) stay in the playbooks
// their vet placed them in, keep their attribution and pinned, path-watched lock, and never carry
// the parts the vet rejected: the remote "checks" tool calls and the ask-before-every-irreversible-step rule.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
// Windows CI checks files out with CRLF line endings; sections are found on LF text.
const read = (rel) => fs.readFileSync(path.join(repoRoot, rel), 'utf8').replace(/\r\n/g, '\n');
const exists = (rel) => fs.existsSync(path.join(repoRoot, rel));

const LOCK = 'repo/source-watch/provenance/truthstone-practices/SOURCE-LOCK.json';
const PLUGIN = 'plugins/truthstone-practices';
const PIN = '7a25a66dc0a0fa31e5f571ef9ec6b4be0927ff17';
const ADOPTED = {
  [`${PLUGIN}/skills/evidence-before-done/SKILL.md`]: ['skills/toolkit-playbooks/git-completion.md', 'fa4895bbc3ee2652389db1297f4cfe84565d2e6d'],
  [`${PLUGIN}/skills/diff-review/SKILL.md`]: ['skills/toolkit-playbooks/git-completion.md', '832592d57563dd82c62738e4dc7d84b3c7203847'],
  [`${PLUGIN}/skills/ground-claims/SKILL.md`]: ['skills/toolkit-playbooks/local-docs.md', '56391c2be005bece18529164a8cf7501c4e1a60c'],
  [`${PLUGIN}/skills/safe-shell/SKILL.md`]: ['skills/toolkit-playbooks/safety-gates.md', 'ab72e57fc1cf9c98e4bcf4ace55553680d3493a3']
};
const REJECTED_SKILLS = ['proportional-planning', 'scope-discipline'];
const REMOTE_CHECK_CALLS = /check_test_runs|check_test_edit|check_shell_command|Truthstone checks/;

function section(text, heading) {
  const start = text.indexOf(`\n## ${heading}\n`);
  assert.notEqual(start, -1, `missing section: ${heading}`);
  const next = text.indexOf('\n## ', start + 1);
  return next === -1 ? text.slice(start) : text.slice(start, next);
}

test('git completion carries the evidence ledger and the own-diff read', () => {
  const playbook = read('skills/toolkit-playbooks/git-completion.md');
  const evidence = section(playbook, 'Evidence Before Done');
  // Prohibitions count as ledger items; proof comes after the last edit; cut-off or unread output proves nothing.
  assert.match(evidence, /must not change/i);
  assert.match(evidence, /after the last edit/i);
  assert.match(evidence, /cut off|timed out/i);
  for (const status of ['verified', 'failed', 'not verified']) assert.match(evidence, new RegExp(`\\*\\*${status}\\b`, 'i'), status);
  assert.match(evidence, /never reported as passed/i);
  assert.match(evidence, /Name what ran/i);
  const diff = section(playbook, 'Read Your Own Diff');
  for (const item of [/deleted test/, /new skip/, /looser assertion/, /expected value edited/, /longer timeout/, /fewer test inputs/]) assert.match(diff, item);
  assert.match(diff, /string forms/i);
  assert.match(diff, /swallowed errors/i);
  assert.match(diff, /not a review/i);
});

test('local docs carries the absence rule and the recheck-when-challenged rule', () => {
  const claims = section(read('skills/toolkit-playbooks/local-docs.md'), 'Claims About The Code');
  assert.match(claims, /base class/i);
  assert.match(claims, /re-export/i);
  assert.match(claims, /not verified/i);
  assert.match(claims, /challenged/i);
});

test('safety gates takes only the target-expansion technique from safe-shell', () => {
  const gates = section(read('skills/toolkit-playbooks/safety-gates.md'), 'Destructive Command Targets');
  assert.match(gates, /dry-run|preview/i);
  assert.ok(gates.includes('${VAR:?}'), 'the empty-variable stop');
  assert.match(gates, /adds no ask/i);
  // The rejected rule: a general request never authorises an irreversible step, so ask first.
  assert.doesNotMatch(gates, /general (request|instruction) does not authori[sz]e/i);
});

test('the playbook index routes the new triggers to their playbooks', () => {
  const index = read('skills/toolkit-playbooks/SKILL.md');
  assert.match(index, /- [^\n]*done[^\n]*own diff[^\n]*: read \[Git completion\]\(git-completion\.md\)\./);
  assert.match(index, /- [^\n]*not in the code[^\n]*: read \[Local docs\]\(local-docs\.md\)\./);
  assert.match(index, /- [^\n]*variable or glob target[^\n]*: read \[Safety gates\]\(safety-gates\.md\)\./);
  // This repository routes through its own index, which points at the shipped sections.
  const repoIndex = read('repo/docs/agent-playbooks/INDEX.md');
  for (const pointer of ['Evidence Before Done and Read Your Own Diff in `skills/toolkit-playbooks/git-completion.md`',
    'Claims About The Code in `skills/toolkit-playbooks/local-docs.md`',
    'Destructive Command Targets in `skills/toolkit-playbooks/safety-gates.md`']) assert.ok(repoIndex.includes(pointer), pointer);
});

test('the Truthstone lock pins every adopted file, excludes the rest and watches the plugin folder and root licence', () => {
  const lock = JSON.parse(read(LOCK));
  assert.equal(lock.source_repo, 'tohin003/Truthstone');
  assert.equal(lock.source_commit, PIN);
  assert.equal(lock.source_lifecycle, 'active');
  assert.equal(lock.source_role, 'third_party_attribution_source');
  assert.equal(lock.source_update_policy, 'manual_review_required');
  assert.equal(lock.public_attribution_required, true);
  assert.equal(lock.watch_path, PLUGIN);
  assert.deepEqual(lock.watch_also, ['LICENSE']);
  const adapted = lock.files.filter((file) => file.mode === 'adapted');
  assert.deepEqual(adapted.map((file) => file.source_path).sort(), Object.keys(ADOPTED).sort());
  for (const file of adapted) {
    const [surface, blob] = ADOPTED[file.source_path];
    assert.equal(file.root_surface_path, surface, file.source_path);
    assert.equal(file.source_blob_sha, blob, file.source_path);
    assert.match(file.notes, /no text copied verbatim/i, file.source_path);
  }
  const excluded = new Set(lock.files.filter((file) => file.mode === 'excluded').map((file) => file.source_path));
  for (const name of REJECTED_SKILLS) assert.ok(excluded.has(`${PLUGIN}/skills/${name}/SKILL.md`), name);
  assert.equal(lock.files.every((file) => ['adapted', 'excluded'].includes(file.mode)), true, 'nothing is copied exactly');
});

test('attribution sits beside every adapted section and the review cursor sits at the pin', () => {
  const notes = read('skills/toolkit-playbooks/LICENSE-THIRD-PARTY-NOTES.md');
  assert.match(notes, /Apache-2\.0/);
  assert.match(notes, /tohin003\/Truthstone/);
  assert.match(notes, /changed by AI Agent Toolkit/i);
  assert.ok(exists('repo/source-watch/provenance/truthstone-practices/LICENSE-THIRD-PARTY-NOTES.md'));
  for (const [rel, heading] of [
    ['skills/toolkit-playbooks/git-completion.md', 'Evidence Before Done'],
    ['skills/toolkit-playbooks/git-completion.md', 'Read Your Own Diff'],
    ['skills/toolkit-playbooks/local-docs.md', 'Claims About The Code'],
    ['skills/toolkit-playbooks/safety-gates.md', 'Destructive Command Targets']
  ]) assert.match(section(read(rel), heading), /\(LICENSE-THIRD-PARTY-NOTES\.md\)/, `${rel} ${heading}`);
  const record = JSON.parse(read('repo/source-watch/review-state.json')).records
    .find((entry) => entry.target_key === 'source-lock:repo/source-watch/provenance/truthstone-practices');
  assert.ok(record, 'review-state record');
  assert.equal(record.reviewed_through_sha, PIN);
  assert.equal(record.source_lock_path, LOCK);
  for (const rel of ['repo/docs/THIRD-PARTY-SOURCE-NOTES.md', 'repo/docs/SAFE-UPDATES.md', 'repo/docs/SKILL-SAFETY-MATRIX.md']) {
    assert.match(read(rel), /tohin003\/Truthstone/, rel);
  }
});

test('the leftover scan never takes the third-party notes for a playbook Toolkit copied into repositories', () => {
  const shipped = require('../scripts/toolkit-playbooks.cjs').repositoryPlaybooks();
  assert.ok(exists('skills/toolkit-playbooks/LICENSE-THIRD-PARTY-NOTES.md'));
  assert.equal(Object.hasOwn(shipped, 'LICENSE-THIRD-PARTY-NOTES.md'), false);
  for (const name of ['INDEX.md', 'git-completion.md', 'local-docs.md', 'safety-gates.md']) assert.ok(Object.hasOwn(shipped, name), name);
});

test('no shipped skill text carries the rejected remote check calls', () => {
  const walk = (dir) => fs.readdirSync(path.join(repoRoot, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return walk(rel);
    return /\.(md|ya?ml|json)$/.test(entry.name) ? [rel] : [];
  });
  for (const rel of walk('skills')) assert.doesNotMatch(read(rel), REMOTE_CHECK_CALLS, rel);
});
