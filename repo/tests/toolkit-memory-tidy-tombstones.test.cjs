'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp: the last test runs the bridge

// Memory tidy, the notes it removed, checked again (#1980 S2, G0 tests T8 to T14): apply records
// each removal in its backup, recheck checks each one is still gone, still in its backup and still
// covered by the Toolkit text its removal quoted, restore-note puts one back, and the bridge names a
// lost cover after a Toolkit update. Fixtures only: a temp HOME with its own Claude Code config folder
// and backups folder, real Git repositories, and small copies of a release that drop or move text.
// Each test names the command x state x role row of the G0 model it proves.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const tombstones = require('../scripts/toolkit-memory-tidy-tombstones.cjs');
const {
  ROOT, VERSION, RULE_FILE, RULE_QUOTE, world, cli, sheetFile, verified, previewCode, snapshot, backupOf,
} = require('./support/memory-tidy-fixture.cjs');

const VERSION_FILE = 'repo/contracts/toolkit-local-bridge/version.json';
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const ledgerOf = dir => JSON.parse(fs.readFileSync(path.join(dir, 'removed.json'), 'utf8'));
const states = dir => ledgerOf(dir).notes.map(entry => [entry.file, entry.state]);

// A small copy of this release as a recheck reads it (its version and the rule file the standard
// notes cite), with `change(dir)` making a later release of it.
let releases = 0;
function release(w, change = () => {}) {
  const dir = path.join(w.base, `release-${releases += 1}`);
  for (const file of [VERSION_FILE, RULE_FILE]) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, file), path.join(dir, file));
  }
  change(dir);
  return dir;
}
const dropQuote = dir => {
  const file = path.join(dir, RULE_FILE);
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(text.includes(RULE_QUOTE));
  fs.writeFileSync(file, text.split(RULE_QUOTE).join('Attribution rules moved elsewhere.'));
};

// The standard notes, verified, with a-default (quoting RULE_FILE) and b-outdated (a missing Toolkit
// path) removed by an applied preview. Returns the world, the preview code and its backup folder.
function removed(t) {
  const w = world(t);
  const { plan } = verified(w);
  const code = previewCode(cli(w, ['preview', '--worksheet', sheetFile(w), '--plan', plan, '--pick', '1,2']).out);
  const applied = cli(w, ['apply', '--worksheet', sheetFile(w), '--pick', '1,2', '--preview', code]);
  assert.equal(applied.code, 0, applied.err);
  return { w, code, dir: backupOf(w, code), applied };
}

test('apply records each removal in its backup before any note changes, and rechecks them after (#1980 T8, apply row)', t => {
  const { w, dir, applied } = removed(t);
  const ledger = ledgerOf(dir);
  assert.equal(ledger.schema, 'toolkit-memory-tidy-removed/1');
  assert.equal(ledger.folder, w.memory);
  assert.deepEqual(ledger.release.version, VERSION);
  assert.deepEqual(ledger.notes.map(entry => [entry.file, entry.verdict, entry.state]), [['a-default.md', 'default', 'applied'], ['b-outdated.md', 'outdated', 'applied']]);
  assert.deepEqual(ledger.notes[0].evidence, { file: RULE_FILE, quote: RULE_QUOTE });
  assert.equal(ledger.notes[0].sha256, sha(fs.readFileSync(path.join(dir, 'files', 'a-default.md'))));
  assert.match(applied.out, /\*\*Removed notes, checked again\*\* \(2 removed notes against Toolkit [0-9.]+\)\n- \*\*Hold:\*\* 2 removed notes: gone from memory, in their backup, and what their removal cited still holds in this release\./);
});

test('recheck: a removal whose quoted Toolkit text a later release drops is named with the offer; restore-note puts back only that note and its MEMORY.md line (#1980 T8, T11 restore-note rows)', t => {
  const { w, code, dir } = removed(t);
  fs.appendFileSync(path.join(w.memory, 'c-fact.md'), 'Edited after the tidy.\n');
  const later = release(w, dropQuote);
  const rechecked = cli(w, ['recheck'], { root: later });
  assert.equal(rechecked.code, 0, rechecked.err);
  const lost = new RegExp(`- \\*\\*Needs a look: a-default\\.md\\*\\* \\(\`~/\\.claude/projects/[^\`]+/memory\`, removed by preview ${code}\\): the Toolkit text its removal quoted is no longer in this release: "${RULE_QUOTE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}" \\(\`repo/contracts/agent-rules/global-rules\\.md\`\\)\\. \\*\\*Offer the owner:\\*\\* put it back from its backup on their yes: \`node ".+toolkit-memory-tidy\\.cjs" restore-note --backup ".+" --note a-default\\.md\``);
  assert.match(rechecked.out, lost);
  assert.match(rechecked.out, /- \*\*Hold:\*\* 1 removed note: gone from memory, in its backup/, 'b-outdated: its path is still missing');
  // Each later check prints the same recheck first-hand.
  fs.rmSync(sheetFile(w), { force: true });
  const checked = cli(w, ['check', '--out', sheetFile(w)], { root: later });
  assert.equal(checked.code, 0, checked.err);
  assert.match(checked.out, lost);
  // restore-note: only the controller, and never over a different note of that name.
  const before = snapshot(w.memory);
  assert.match(cli(w, ['restore-note', '--backup', dir, '--note', 'a-default.md'], { env: { ...w.env, TOOLKIT_GATE_ROLE: 'G2' } }).err, /cannot put a memory note back: only the controller does/);
  fs.writeFileSync(path.join(w.memory, 'a-default.md'), 'Another note the owner wrote since.\n');
  const other = cli(w, ['restore-note', '--backup', dir, '--note', 'a-default.md']);
  assert.equal(other.code, 1);
  assert.match(other.err, /A different a-default\.md is in .* now, so nothing was put back/);
  fs.rmSync(path.join(w.memory, 'a-default.md'));
  assert.deepEqual(snapshot(w.memory), before);
  assert.match(cli(w, ['restore-note', '--backup', dir, '--note', 'c-fact.md']).err, /records no removed note c-fact\.md that is still removed/);
  const put = cli(w, ['restore-note', '--backup', dir, '--note', 'a-default.md']);
  assert.equal(put.code, 0, put.err);
  assert.match(put.out, /\*\*Put back\*\* a-default\.md in .* from the backup, read back; every other file in the folder is as it was\. Its MEMORY\.md line is back: - \[A default\]\(a-default\.md\) - attribution/);
  const after = snapshot(w.memory);
  assert.equal(after['a-default.md'], snapshot(path.join(dir, 'files'))['a-default.md'], 'the note as it was removed');
  assert.equal(after['c-fact.md'], before['c-fact.md'], 'a later edit in the folder stays');
  assert.equal(after['b-outdated.md'], undefined, 'the other removed note stays removed');
  assert.equal(Buffer.from(after['MEMORY.md'], 'base64').toString(), `${Buffer.from(before['MEMORY.md'], 'base64').toString()}- [A default](a-default.md) - attribution\n`);
  assert.deepEqual(states(dir), [['a-default.md', 'restored'], ['b-outdated.md', 'applied']]);
  assert.doesNotMatch(cli(w, ['recheck'], { root: later }).out, /Needs a look/);
  assert.match(cli(w, ['restore-note', '--backup', dir, '--note', 'a-default.md']).err, /records no removed note a-default\.md that is still removed/, 'once');
});

test('recheck: a removed note missing from its backup, or whose backup copy no longer matches, is named (#1980 T9)', t => {
  const { w, dir } = removed(t);
  const copy = path.join(dir, 'files', 'b-outdated.md');
  const kept = fs.readFileSync(copy);
  const named = /- \*\*Needs a look: b-outdated\.md\*\* \(.*\): its backup copy in `~\/\.ai-agent-toolkit\/backups\/memory-tidy\/f[0-9a-f]{8}\/[0-9a-f]{16}` is gone or does not match its checksum, so it cannot be put back from there\./;
  fs.rmSync(copy);
  assert.match(cli(w, ['recheck']).out, named);
  fs.writeFileSync(copy, Buffer.concat([kept, Buffer.from('tampered\n')]));
  assert.match(cli(w, ['recheck']).out, named);
  assert.match(cli(w, ['restore-note', '--backup', dir, '--note', 'b-outdated.md']).err, /backup copy of b-outdated\.md does not match its checksum/);
});

test('recheck: a quote moved to another current Toolkit file still covers its note; one left only in history does not (#1980 T10)', t => {
  const { w } = removed(t);
  const moved = release(w, dir => { dropQuote(dir); fs.mkdirSync(path.join(dir, 'repo', 'docs'), { recursive: true }); fs.writeFileSync(path.join(dir, 'repo', 'docs', 'commit-rules.md'), `# Commits\n\n- ${RULE_QUOTE}\n`); });
  const out = cli(w, ['recheck'], { root: moved }).out;
  assert.match(out, /- \*\*Moved, still covered: a-default\.md\*\* \(.*\): the text its removal quoted is now in `repo\/docs\/commit-rules\.md`\./);
  assert.doesNotMatch(out, /Needs a look/);
  const history = release(w, dir => { dropQuote(dir); fs.mkdirSync(path.join(dir, 'repo', 'docs', 'changelog.d'), { recursive: true }); fs.writeFileSync(path.join(dir, 'repo', 'docs', 'changelog.d', 'old.md'), `- ${RULE_QUOTE}\n`); });
  assert.match(cli(w, ['recheck'], { root: history }).out, /Needs a look: a-default\.md/);
});

test('recheck: states and roles: a pending record, a failed apply put back, a note put back by hand or by restore, another note of that name; read only in any session and any repository (#1980 T11, T12)', t => {
  const { w, dir } = removed(t);
  const later = release(w, dropQuote);
  // Read only, in a gate session, in a repository with no programme or governance.
  const memoryBefore = snapshot(w.memory);
  const backupBefore = snapshot(dir);
  const offline = () => { throw Object.assign(new Error('Toolkit\'s GitHub governance is OFF'), { code: 'GITHUB_GOVERNANCE_OFF' }); };
  const gate = cli(w, ['recheck'], { root: later, env: { ...w.env, TOOLKIT_GATE_ROLE: 'G2' }, programme: offline });
  assert.equal(gate.code, 0, gate.err);
  assert.match(gate.out, /Needs a look: a-default\.md/);
  assert.deepEqual([snapshot(w.memory), snapshot(dir)], [memoryBefore, backupBefore], 'recheck writes nothing');
  // A record left pending (a run that stopped between the removal and the record) is named, never dropped.
  const ledger = ledgerOf(dir);
  fs.writeFileSync(path.join(dir, 'removed.json'), JSON.stringify({ ...ledger, notes: ledger.notes.map(entry => ({ ...entry, state: 'pending' })) }, null, 2));
  assert.match(cli(w, ['recheck']).out, /- \*\*Needs a look: a-default\.md\*\* \(.*\): the run that removed it stopped part-way, so its record is still pending\./);
  fs.writeFileSync(path.join(dir, 'removed.json'), `${JSON.stringify(ledger, null, 2)}\n`);
  // Put back by hand, as it was: no longer checked. Another note of that name: named, left alone.
  fs.copyFileSync(path.join(dir, 'files', 'a-default.md'), path.join(w.memory, 'a-default.md'));
  let out = cli(w, ['recheck'], { root: later }).out;
  assert.match(out, /- \*\*Put back by hand:\*\* a-default\.md \(back in memory as they were, so no longer checked\)\./);
  assert.doesNotMatch(out, /Needs a look/);
  fs.writeFileSync(path.join(w.memory, 'a-default.md'), 'A new note with the old name.\n');
  assert.match(cli(w, ['recheck']).out, /- \*\*Needs a look: a-default\.md\*\* \(.*\): a note of that name with other text is in the folder now; this tool leaves it alone\./);
  fs.rmSync(path.join(w.memory, 'a-default.md'));
  // A record that is not one memory tidy wrote is named, never read as valid.
  fs.writeFileSync(path.join(dir, 'removed.json'), JSON.stringify({ ...ledger, notes: [{ ...ledger.notes[0], state: 'gone' }] }));
  assert.match(cli(w, ['recheck']).out, /- \*\*Needs a look:\*\* the backup `~\/\.ai-agent-toolkit\/backups\/memory-tidy\/f[0-9a-f]{8}\/[0-9a-f]{16}`: its record of removed notes is not one memory tidy wrote, so its removed notes were not checked\./);
  fs.writeFileSync(path.join(dir, 'removed.json'), `${JSON.stringify(ledger, null, 2)}\n`);
  // Restoring the whole folder puts every removal of that backup back.
  const restored = cli(w, ['restore', '--backup', dir]);
  assert.equal(restored.code, 0, restored.err);
  assert.deepEqual(states(dir), [['a-default.md', 'put-back'], ['b-outdated.md', 'put-back']]);
  out = cli(w, ['recheck'], { root: later }).out;
  assert.match(out, /memory tidy has removed none of this repository's notes on this computer/);
});

test('apply: a run that fails and is put back records its removals as put back, so recheck never counts them as removed (#1980 T11)', t => {
  const w = world(t);
  const { plan } = verified(w);
  const code = previewCode(cli(w, ['preview', '--worksheet', sheetFile(w), '--plan', plan, '--pick', '1,2']).out);
  const real = require('../scripts/toolkit-controller-settings.cjs');
  const files = { write: (file, from, next) => real.replaceFile(file, from, next), remove: () => { throw Object.assign(new Error('the note is held open'), { code: 'EBUSY' }); } };
  const failed = cli(w, ['apply', '--worksheet', sheetFile(w), '--pick', '1,2', '--preview', code], { files });
  assert.equal(failed.code, 1);
  assert.deepEqual(states(backupOf(w, code)), [['a-default.md', 'put-back'], ['b-outdated.md', 'put-back']]);
  assert.doesNotMatch(cli(w, ['recheck']).out, /Needs a look/);
});

test('recheck: when the user\'s global rules came from another release, the Toolkit text is not compared and it says so, never a pass (#1980 T14)', t => {
  const { w } = removed(t);
  const later = release(w, dropQuote);
  const rules = path.join(w.config, 'CLAUDE.md');
  fs.writeFileSync(rules, fs.readFileSync(rules, 'utf8').replace(`toolkit=${VERSION}`, 'toolkit=0.0.1'));
  const out = cli(w, ['recheck'], { root: later }).out;
  assert.match(out, new RegExp(`- \\*\\*Not checked against this release:\\*\\* 2 removed notes \\(gone from memory and in their backup\\): This Toolkit checkout is ${VERSION.replace(/\./g, '\\.')} but your Claude Code global rules came from 0\\.0\\.1`));
  assert.doesNotMatch(out, /Hold:|Needs a look/);
});

test('recheck --all reads every memory folder on this computer; the bridge line is empty when all hold and says why when it cannot run (#1980 T13, unit)', t => {
  const { w } = removed(t);
  const other = world(t);
  assert.match(cli(w, ['recheck'], { cwd: other.main }).out, /has removed none of this repository's notes/, 'another repository sees only its own');
  assert.match(cli(w, ['recheck', '--all'], { cwd: other.main }).out, /- \*\*Hold:\*\* 2 removed notes/);
  assert.match(cli(w, ['recheck', '--all', '--all']).err, /--all is given twice/);
  assert.equal(tombstones.afterUpdateLine({ root: ROOT, environment: w.env }), '', 'every removal still holds');
  assert.match(tombstones.afterUpdateLine({ root: release(w, dropQuote), environment: w.env }), /^Memory tidy: 1 note it removed needs a look after this update \(a-default\.md in ~\/\.claude\/projects\/[^ ]+\/memory: the Toolkit text that covered it is gone\); say toolkit memory tidy in that repository to see them and the offer to put them back\.$/);
  const blocked = world(t, { notes: false });
  fs.mkdirSync(path.join(blocked.home, '.ai-agent-toolkit', 'backups'), { recursive: true });
  fs.writeFileSync(path.join(blocked.home, '.ai-agent-toolkit', 'backups', 'memory-tidy'), 'not a folder\n');
  assert.match(tombstones.afterUpdateLine({ root: ROOT, environment: blocked.env }), /^Memory tidy: the notes it removed were not checked again after this update \(ENOTDIR\); say toolkit memory tidy in a repository to check them\.$/);
  assert.equal(tombstones.afterUpdateLine({ root: ROOT, environment: world(t, { notes: false }).env }), '', 'nothing recorded, nothing said');
});

test('the bridge run that moves the Toolkit checkout adds one line when a removed note lost its Toolkit text in the update (#1980 T13)', t => {
  const fixture = require('./support/toolkit-auto-update-fixture.cjs');
  const root = fixture.tmpRoot(t);
  const { origin, seed, managed } = fixture.staleManagedCheckout(root);
  // The next release drops the rule text a removal quoted.
  const rules = path.join(seed, RULE_FILE);
  fs.writeFileSync(rules, fs.readFileSync(rules, 'utf8').split(RULE_QUOTE).join('Attribution rules moved elsewhere.'));
  fixture.git(seed, ['commit', '-am', 'drop the rule text']);
  fixture.git(seed, ['push', 'origin', 'main']);
  fixture.installToolkit(root, managed);
  const hub = fixture.recordCheckout(root, managed, origin);
  // One note memory tidy removed on this computer, quoting that text, with its backup.
  const memory = path.join(root, '.claude', 'projects', 'fixture-repo', 'memory');
  fs.mkdirSync(memory, { recursive: true });
  const text = '---\nname: a-default\ndescription: attribution\n---\n\nNever add attribution footers to commits or pull requests.\n';
  const preview = '0123456789abcdef';
  const dir = path.join(root, '.ai-agent-toolkit', 'backups', 'memory-tidy', tombstones.folderId(memory), preview);
  fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'files', 'a-default.md'), text);
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ schema: tombstones.MANIFEST_SCHEMA, folder: memory, preview, made_at: '2026-12-01T00:00:00.000Z', files: { 'a-default.md': sha(text) } }));
  tombstones.recordRemovals(dir, { folder: memory, preview, release: { version: VERSION, commit: null }, madeAt: '2026-12-01T00:00:00.000Z', removes: [{ file: 'a-default.md', sha256: sha(text), verdict: 'default', evidence: { file: RULE_FILE, quote: RULE_QUOTE } }] });
  tombstones.settle(dir, 'applied');
  const run = fixture.hook(root, hub, managed, { bridge: path.join(managed, 'repo', 'scripts', 'toolkit-local-bridge.cjs'), extra: { TOOLKIT_TEST_VALIDATION_LOG: path.join(root, 'validations.log') } });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, fixture.NOTICE);
  assert.match(run.stdout, /^Memory tidy: 1 note it removed needs a look after this update \(a-default\.md in ~\/\.claude\/projects\/fixture-repo\/memory: the Toolkit text that covered it is gone\); say toolkit memory tidy in that repository to see them and the offer to put them back\.$/m);
  assert.equal(run.stdout.match(/^Memory tidy:/gm).length, 1, 'one line');
});
