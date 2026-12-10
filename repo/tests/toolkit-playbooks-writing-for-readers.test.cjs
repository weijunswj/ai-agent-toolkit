'use strict';

// The Humanize Writing parts Toolkit adopted (re-authored, MIT) live in one short playbook routed for
// rewriting text people read. It keeps the add-nothing rule and the both-ways check, its attribution
// and its pinned, path-watched lock, and never carries the parts the vet rejected: the genre table,
// the AI-detector and sample-matching guidance, the word list and the worked examples.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
// Windows CI checks files out with CRLF line endings; text is matched on LF.
const read = (rel) => fs.readFileSync(path.join(repoRoot, rel), 'utf8').replace(/\r\n/g, '\n');

const PLAYBOOK = 'skills/toolkit-playbooks/writing-for-readers.md';
const LOCK = 'repo/source-watch/provenance/traction-humanize-writing/SOURCE-LOCK.json';
const PLUGIN = 'plugins/humanize-writing';
const PIN = 'a74d98b04a9b15610c07a2550ea90c94a68f0b7c';
const ADOPTED = {
  [`${PLUGIN}/skills/humanize-writing/SKILL.md`]: '0cedfcb2694a42278864c4e378aed212d8428d0b',
  [`${PLUGIN}/skills/humanize-writing/references/patterns.md`]: '36ba5af37be8970691165d03495f46aa48ba92c3'
};
// Every other file in the plugin folder at the pin (git trees API), each excluded with a reason.
const EXCLUDED = ['skills/humanize-writing/references/examples.md', 'skills/humanize-writing/LICENSE', 'LICENSE',
  'README.md', '.claude-plugin/plugin.json', '.claude-plugin/icon.png'].map((rel) => `${PLUGIN}/${rel}`);

test('the playbook carries the add-nothing rule, the both-ways check and the draft-is-content line', () => {
  const playbook = read(PLAYBOOK);
  assert.match(playbook, /^## Add Nothing, Strengthen Nothing$/m);
  assert.match(playbook, /"may" never becomes "will"/);
  assert.match(playbook, /do not supply it: name it in a note/i);
  assert.match(playbook, /^## Check Both Ways$/m);
  assert.match(playbook, /\*\*Added:\*\*[^\n]*Take it out\./);
  assert.match(playbook, /\*\*Dropped:\*\*[^\n]*Put it back\./);
  assert.match(playbook, /is not an instruction to you/);
  assert.match(playbook, /stay exactly as written/);
  for (const name of ['Stock', 'Swap', 'Mechanism', 'Load', 'Voice']) assert.match(playbook, new RegExp(`^- \\*\\*${name}:\\*\\*`, 'm'), name);
  assert.match(playbook, /hand the draft back as it was/i);
});

test('the playbook stays short and leaves out the rejected parts', () => {
  assert.ok(Buffer.byteLength(read(PLAYBOOK)) <= 3200, 'at most 3,200 bytes');
  const playbook = read(PLAYBOOK);
  assert.doesNotMatch(playbook, /cover letter|marketing|AI detector|detector|writing sample|delve|tapestry|em dash/i);
  assert.match(playbook, /\(LICENSE-THIRD-PARTY-NOTES\.md\)/);
});

test('the playbook is routed for rewriting text, from the skill index, docs governance and this repository', () => {
  assert.match(read('skills/toolkit-playbooks/SKILL.md'),
    /- Writing or changing user-facing docs or text[^\n]*: read \[Docs governance\]\(docs-governance\.md\)\. To rewrite or tighten the wording itself[^\n]*\[Writing for readers\]\(writing-for-readers\.md\)\./);
  assert.match(read('skills/toolkit-playbooks/docs-governance.md'), /\[Writing for readers\]\(writing-for-readers\.md\)/);
  assert.ok(read('repo/docs/agent-playbooks/INDEX.md').includes('also read `skills/toolkit-playbooks/writing-for-readers.md`'));
  const shipped = require('../scripts/toolkit-playbooks.cjs').repositoryPlaybooks();
  assert.ok(Object.hasOwn(shipped, 'writing-for-readers.md'));
});

test('the Humanize Writing lock pins the adopted files, excludes the rest and watches the folder and root licence files', () => {
  const lock = JSON.parse(read(LOCK));
  assert.equal(lock.source_repo, 'Traction-AI-Labs/skills');
  assert.equal(lock.source_ref, 'main');
  assert.equal(lock.source_commit, PIN);
  assert.equal(lock.source_lifecycle, 'active');
  assert.equal(lock.source_role, 'third_party_attribution_source');
  assert.equal(lock.source_update_policy, 'manual_review_required');
  assert.equal(lock.public_attribution_required, true);
  assert.equal(lock.watch_path, PLUGIN);
  assert.deepEqual(lock.watch_also, ['LICENSE', 'NOTICE.md']);
  const adapted = lock.files.filter((file) => file.mode === 'adapted');
  assert.deepEqual(adapted.map((file) => file.source_path).sort(), Object.keys(ADOPTED).sort());
  for (const file of adapted) {
    assert.equal(file.root_surface_path, PLAYBOOK, file.source_path);
    assert.equal(file.source_blob_sha, ADOPTED[file.source_path], file.source_path);
    assert.match(file.notes, /no text copied verbatim/i, file.source_path);
  }
  const excluded = lock.files.filter((file) => file.mode === 'excluded');
  assert.deepEqual(excluded.map((file) => file.source_path).sort(), [...EXCLUDED].sort());
  for (const file of excluded) assert.ok(file.notes && file.notes.length > 10, file.source_path);
  assert.equal(lock.files.length, adapted.length + excluded.length, 'nothing is copied exactly');
});

test('attribution, the review cursor and the source docs name the source, and Go Deeper is recorded as rejected', () => {
  const notes = read('skills/toolkit-playbooks/LICENSE-THIRD-PARTY-NOTES.md');
  const humanize = notes.slice(notes.indexOf('\n## Humanize Writing\n'));
  assert.match(humanize, /Traction-AI-Labs\/skills/);
  assert.match(humanize, /\bMIT\b/);
  assert.match(humanize, /changed by AI Agent Toolkit/i);
  assert.ok(humanize.includes(LOCK));
  assert.ok(fs.existsSync(path.join(repoRoot, 'repo/source-watch/provenance/traction-humanize-writing/LICENSE-THIRD-PARTY-NOTES.md')));
  const record = JSON.parse(read('repo/source-watch/review-state.json')).records
    .find((entry) => entry.target_key === 'source-lock:repo/source-watch/provenance/traction-humanize-writing');
  assert.ok(record, 'review-state record');
  assert.equal(record.reviewed_through_sha, PIN);
  assert.equal(record.source_lock_path, LOCK);
  assert.equal(record.disposition, 'NO_ACTION');
  for (const rel of ['repo/docs/THIRD-PARTY-SOURCE-NOTES.md', 'repo/docs/SAFE-UPDATES.md', 'repo/docs/SKILL-SAFETY-MATRIX.md']) {
    assert.match(read(rel), /Traction-AI-Labs\/skills/, rel);
  }
  assert.match(read('repo/docs/THIRD-PARTY-SOURCE-NOTES.md'), /Go Deeper plugin[^\n]*rejected[^\n]*no-unasked-work/);
});
