'use strict';

// The Smooth UX parts Toolkit adopted (re-authored, MIT) live in the Responsiveness section of the
// frontend component patterns and one minimum-bar line of the quality rubric. They keep the
// optimistic-update limit, the busy-is-not-disabled and motion rules, their attribution and a
// pinned, path-watched lock, and never carry the parts the vet rejected: the code templates, the
// audit recipe and the parallel-subagent split.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
// Windows CI checks files out with CRLF line endings; text is matched on LF.
const read = (rel) => fs.readFileSync(path.join(repoRoot, rel), 'utf8').replace(/\r\n/g, '\n');

const SKILL = 'skills/frontend-art-direction';
const PATTERNS = `${SKILL}/references/component-patterns.md`;
const RUBRIC = `${SKILL}/references/frontend-quality-rubric.md`;
const LOCK_DIR = 'repo/source-watch/provenance/smooth-ux';
const LOCK = `${LOCK_DIR}/SOURCE-LOCK.json`;
const PIN = '0ef135e5738ab465c7a2ab1bbe6a2972c1041f99';
const SKILL_BLOB = '786a5003b984632288de7ef6be9a5527c8c15a69';
const ATTRIBUTION = 'Adapted from Smooth UX by Thinh Le (https://github.com/thinhledev/smooth-ux, commit 0ef135e), MIT. Re-authored and changed by AI Agent Toolkit.';
// Words of the upstream code templates, audit step and helper split the vet rejected.
const REJECTED = /useAction|useLinkStatus|template\.tsx|loading\.tsx|AskUserQuestion|subagent|grep|cubic-bezier|Next\.js|React/i;

const section = (text, heading) => {
  const start = text.indexOf(`\n${heading}\n`);
  assert.ok(start >= 0, heading);
  const next = text.indexOf('\n## ', start + heading.length + 2);
  return text.slice(start, next < 0 ? undefined : next);
};

test('component patterns has a short, stack-neutral Responsiveness section after Loading states', () => {
  const patterns = read(PATTERNS);
  const headings = [...patterns.matchAll(/^## (.+)$/gm)].map((match) => match[1]);
  assert.equal(headings[headings.indexOf('Loading states') + 1], 'Responsiveness');
  const responsiveness = section(patterns, '## Responsiveness');
  assert.match(responsiveness, /pressed, while its work runs, and when the result is in/);
  assert.match(responsiveness, /Busy is not disabled: [^\n]*full strength[^\n]*resting width[^\n]*ignores a repeat press/);
  assert.match(responsiveness, /Never guess for create, publish, pay, upload/);
  assert.match(responsiveness, /on failure, restore the earlier state and say why/);
  assert.match(responsiveness, /Report a failure once: beside its control[^\n]*else in a toast/);
  assert.match(responsiveness, /Animate only transform and opacity/);
  assert.match(responsiveness, /Never fade in the first page load/);
  assert.match(responsiveness, /reduced motion, drop movement but keep work indicators as a slow fade/);
  assert.ok(responsiveness.trimEnd().endsWith(ATTRIBUTION), 'attribution line at the section foot');
  assert.doesNotMatch(responsiveness, /```/, 'no code block');
  assert.doesNotMatch(responsiveness, REJECTED);
  assert.ok(Buffer.byteLength(responsiveness) <= 1700, `Responsiveness section is ${Buffer.byteLength(responsiveness)} bytes`);
});

test('the SKILL.md performance gate keeps work indicators as a slow fade under reduced motion, as Responsiveness says', () => {
  const gates = section(read(`${SKILL}/SKILL.md`), '## Performance gates');
  const motion = gates.split('\n').filter((line) => /reduced motion/.test(line));
  assert.equal(motion.length, 1, 'one reduced-motion line');
  assert.match(motion[0], /When reduced motion is requested, disable it, but keep work indicators as a slow fade\./);
});

test('Loading states no longer says to disable submit controls without the busy rule, and the rubric names responsiveness', () => {
  const loading = section(read(PATTERNS), '## Loading states');
  assert.doesNotMatch(loading, /Disable risky duplicate actions during submission/);
  assert.match(loading, /Block a second submit of a risky action while the first runs, using the busy state below rather than a faded disabled control/);
  const minimum = section(read(RUBRIC), '## Minimum bar before delivery');
  assert.match(minimum, /Interaction states must show responsiveness:[^\n]*no server-decided action looks finished before the server confirms it \(component patterns, Responsiveness\)/);
});

test('the Smooth UX lock pins the adapted skill file, excludes the code templates and watches the folder and root licence', () => {
  const lock = JSON.parse(read(LOCK));
  assert.equal(lock.source_repo, 'thinhledev/smooth-ux');
  assert.equal(lock.source_ref, 'main');
  assert.equal(lock.source_commit, PIN);
  assert.equal(lock.source_lifecycle, 'active');
  assert.equal(lock.source_role, 'third_party_attribution_source');
  assert.equal(lock.source_update_policy, 'manual_review_required');
  assert.equal(lock.public_attribution_required, true);
  assert.equal(lock.watch_path, 'skills/smooth-ux');
  assert.deepEqual(lock.watch_also, ['LICENSE']);
  const adapted = lock.files.filter((file) => file.mode === 'adapted');
  assert.deepEqual(adapted.map((file) => file.root_surface_path).sort(), [PATTERNS, RUBRIC].sort());
  for (const file of adapted) {
    assert.equal(file.source_path, 'skills/smooth-ux/SKILL.md', file.root_surface_path);
    assert.equal(file.source_blob_sha, SKILL_BLOB, file.root_surface_path);
    assert.match(file.notes, /no text copied verbatim/i, file.root_surface_path);
  }
  const excluded = lock.files.filter((file) => file.mode === 'excluded');
  assert.deepEqual(excluded.map((file) => file.source_path), ['skills/smooth-ux/references/primitives.md']);
  assert.ok(excluded[0].notes.length > 10);
  assert.equal(lock.files.length, adapted.length + excluded.length, 'nothing is copied exactly');
});

test('attribution, the review cursor and the source docs name Smooth UX and the rejected parts', () => {
  const notes = read(`${SKILL}/LICENSE-THIRD-PARTY-NOTES.md`);
  const smooth = section(notes, '## Smooth UX');
  assert.match(smooth, /thinhledev\/smooth-ux/);
  assert.match(smooth, /\bMIT\b/);
  assert.ok(smooth.includes(ATTRIBUTION));
  assert.ok(smooth.includes(LOCK));
  assert.ok(fs.existsSync(path.join(repoRoot, LOCK_DIR, 'LICENSE-THIRD-PARTY-NOTES.md')));
  const record = JSON.parse(read('repo/source-watch/review-state.json')).records
    .find((entry) => entry.target_key === `source-lock:${LOCK_DIR}`);
  assert.ok(record, 'review-state record');
  assert.equal(record.repository, 'thinhledev/smooth-ux');
  assert.equal(record.reviewed_through_sha, PIN);
  assert.equal(record.source_lock_path, LOCK);
  assert.equal(record.disposition, 'NO_ACTION');
  assert.equal(record.owning_tracker, '#1336');
  for (const rel of ['repo/docs/THIRD-PARTY-SOURCE-NOTES.md', 'repo/docs/SAFE-UPDATES.md', 'repo/docs/SKILL-SAFETY-MATRIX.md']) {
    assert.match(read(rel), /thinhledev\/smooth-ux/, rel);
  }
  const sourceNotes = section(read('repo/docs/THIRD-PARTY-SOURCE-NOTES.md'), '## Smooth UX');
  assert.match(sourceNotes, /code templates, rejected/);
  assert.match(sourceNotes, /audit grep recipe[^\n]*rejected/);
  assert.match(sourceNotes, /parallel subagents, rejected/);
});
