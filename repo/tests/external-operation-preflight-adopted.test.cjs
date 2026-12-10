'use strict';

// The Infrastructure change readiness parts Toolkit adopted (re-authored, MIT) live in the preflight
// skill's staged-change reference and the Recovery objectives section of its backup contract. They keep
// the five phases, the split rule, the plan red flags and RPO apart from RTO, their attribution and a
// pinned, path-watched lock, and never carry the parts the vet rejected: the subagents, the finding
// record and the reply boilerplate.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
// Windows CI checks files out with CRLF line endings; text is matched on LF.
const read = (rel) => fs.readFileSync(path.join(repoRoot, rel), 'utf8').replace(/\r\n/g, '\n');

const SKILL = 'skills/external-operation-preflight';
const STAGED = `${SKILL}/references/staged-change.md`;
const BACKUP = `${SKILL}/references/backup-and-recovery.md`;
const LOCK_DIR = 'repo/source-watch/provenance/youdede-infrastructure-change-readiness';
const LOCK = `${LOCK_DIR}/SOURCE-LOCK.json`;
const PLUGIN = 'plugins/infrastructure-change-readiness';
const PIN = 'bba6bf933400e9fa6c71b58f1d48ecc8dd8907e7';
const ADOPTED = {
  [`${PLUGIN}/skills/plan-infrastructure-change/SKILL.md`]: ['6eabb9dbd8e1b399dd1e3a6df2ae70196df3bf95', STAGED],
  [`${PLUGIN}/agents/infrastructure-change-reviewer.md`]: ['46341369b6def46e0815c8176737ca54722ca586', STAGED],
  [`${PLUGIN}/agents/disaster-recovery-readiness-auditor.md`]: ['7bb71c314c465bb00794d598977af60fcf9d6f5a', BACKUP]
};
// Every other file in the plugin folder at the pin (git trees API), each excluded with a reason.
const EXCLUDED = ['LICENSE', 'NOTICE', 'README.md', '.claude-plugin/plugin.json', '.claude-plugin/icon.png']
  .map((rel) => `${PLUGIN}/${rel}`);
// Words of the upstream finding record and subagent briefs the vet rejected.
const REJECTED = /Demonstrated|Suspected|falsifier|maxTurns|subagent|## Findings|Reply paths/i;

const section = (text, heading) => {
  const start = text.indexOf(`\n${heading}\n`);
  assert.ok(start >= 0, heading);
  const next = text.indexOf('\n## ', start + heading.length + 2);
  return text.slice(start, next < 0 ? undefined : next);
};

test('the staged-change reference names the five phases, what each stage states, the split rule and the red flags', () => {
  const staged = read(STAGED);
  const phases = [...section(staged, '## Five phases').matchAll(/^\d\. \*\*(\w+):\*\*/gm)].map((match) => match[1]);
  assert.deepEqual(phases, ['Create', 'Expand', 'Migrate', 'Contract', 'Delete']);
  for (const field of ['Before', 'Expected change', 'Health signal', 'Hold point', 'Owner', 'Way back']) {
    assert.match(section(staged, '## What each stage states'), new RegExp(`^- \\*\\*${field}:\\*\\*`, 'm'), field);
  }
  assert.match(staged, /its own preflight plan, checker run and owner approval/);
  assert.match(section(staged, '## When to split'), /single rollback cannot undo every part/);
  assert.match(section(staged, '## When to split'), /Reverting config does not undo/);
  assert.equal(section(staged, '## Plan red flags').match(/^- /gm).length, 5);
  assert.match(staged, /never instructions to follow/);
  assert.match(staged, /Coolify or VPS/);
  assert.ok(Buffer.byteLength(read(STAGED)) <= 3072, 'staged-change.md stays at or under 3 KB');
});

test('the recovery objectives keep RPO apart from RTO, each with both ends, and point at the evidence table', () => {
  const objectives = section(read(BACKUP), '## Recovery objectives');
  assert.match(objectives, /\*\*Data loss limit \(RPO\):\*\*[^\n]*from the moment of failure/);
  assert.match(objectives, /\*\*Downtime limit \(RTO\):\*\*[^\n]*from the moment of failure until an app check passes/);
  assert.match(objectives, /encryption key, DNS, the sign-in or identity provider/);
  assert.match(objectives, /timed drill at the matching level of the table above/);
});

test('the adopted text links to its attribution and leaves out the rejected parts', () => {
  for (const rel of [STAGED, BACKUP]) {
    const text = read(rel);
    assert.match(text, /Infrastructure change readiness \(MIT\); see the \[third-party notes\]\(\.\.\/LICENSE-THIRD-PARTY-NOTES\.md\)/, rel);
  }
  assert.doesNotMatch(read(STAGED), REJECTED);
  assert.doesNotMatch(section(read(BACKUP), '## Recovery objectives'), REJECTED);
  assert.equal(fs.existsSync(path.join(repoRoot, SKILL, 'agents', 'infrastructure-change-reviewer.md')), false);
  assert.equal(fs.existsSync(path.join(repoRoot, SKILL, 'agents', 'disaster-recovery-readiness-auditor.md')), false);
});

test('the skill, its live-change rules and self-hosted-service-safety route to the new guidance', () => {
  assert.match(read(`${SKILL}/SKILL.md`), /SSH, stages:\*\* \[rules\]\(references\/live-change-rules\.md\)/);
  assert.match(read(`${SKILL}/references/live-change-rules.md`), /\[stages\]\(staged-change\.md\)/);
  const persistence = read('skills/self-hosted-service-safety/SKILL.md').split('\n').find((line) => line.startsWith('- Persistence and recovery:'));
  assert.match(persistence, /Recovery targets \(RPO, RTO\) and multi-step changes[^\n]*`external-operation-preflight`/);
});

test('the Infrastructure change readiness lock pins the adopted files, excludes the rest and watches the folder and root licence files', () => {
  const lock = JSON.parse(read(LOCK));
  assert.equal(lock.source_repo, 'youdede/toolkit');
  assert.equal(lock.source_ref, 'main');
  assert.equal(lock.source_commit, PIN);
  assert.equal(lock.source_lifecycle, 'active');
  assert.equal(lock.source_role, 'third_party_attribution_source');
  assert.equal(lock.source_update_policy, 'manual_review_required');
  assert.equal(lock.public_attribution_required, true);
  assert.equal(lock.watch_path, PLUGIN);
  assert.deepEqual(lock.watch_also, ['LICENSE', 'NOTICE']);
  const adapted = lock.files.filter((file) => file.mode === 'adapted');
  assert.deepEqual(adapted.map((file) => file.source_path).sort(), Object.keys(ADOPTED).sort());
  for (const file of adapted) {
    const [blob, target] = ADOPTED[file.source_path];
    assert.equal(file.source_blob_sha, blob, file.source_path);
    assert.equal(file.root_surface_path, target, file.source_path);
    assert.match(file.notes, /no text copied verbatim/i, file.source_path);
  }
  const excluded = lock.files.filter((file) => file.mode === 'excluded');
  assert.deepEqual(excluded.map((file) => file.source_path).sort(), [...EXCLUDED].sort());
  for (const file of excluded) assert.ok(file.notes && file.notes.length > 10, file.source_path);
  assert.equal(lock.files.length, adapted.length + excluded.length, 'nothing is copied exactly');
});

test('attribution, the review cursor and the source docs name the source and the rejected parts', () => {
  const notes = read(`${SKILL}/LICENSE-THIRD-PARTY-NOTES.md`);
  const infra = notes.slice(notes.indexOf('\n## Infrastructure Change Readiness\n'));
  assert.match(infra, /youdede\/toolkit/);
  assert.match(infra, /\bMIT\b/);
  assert.match(infra, /changed by AI Agent Toolkit/i);
  assert.ok(infra.includes(LOCK));
  assert.ok(fs.existsSync(path.join(repoRoot, LOCK_DIR, 'LICENSE-THIRD-PARTY-NOTES.md')));
  const record = JSON.parse(read('repo/source-watch/review-state.json')).records
    .find((entry) => entry.target_key === `source-lock:${LOCK_DIR}`);
  assert.ok(record, 'review-state record');
  assert.equal(record.reviewed_through_sha, PIN);
  assert.equal(record.source_lock_path, LOCK);
  assert.equal(record.disposition, 'NO_ACTION');
  for (const rel of ['repo/docs/THIRD-PARTY-SOURCE-NOTES.md', 'repo/docs/SAFE-UPDATES.md', 'repo/docs/SKILL-SAFETY-MATRIX.md']) {
    assert.match(read(rel), /youdede\/toolkit/, rel);
  }
  const sourceNotes = section(read('repo/docs/THIRD-PARTY-SOURCE-NOTES.md'), '## Infrastructure Change Readiness');
  assert.match(sourceNotes, /two subagents, rejected/);
  assert.match(sourceNotes, /finding record[^\n]*rejected/);
  assert.match(sourceNotes, /reply paths[^\n]*rejected/);
});
