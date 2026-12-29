'use strict';

// The cleanup route for a governed repository: the leftover scan's instruction copies are removed from
// the working tree (every byte outside the markers kept), the programme file gains min_toolkit, and
// nothing else changes. A preview writes nothing.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cleanup = require('../scripts/toolkit-governance-cleanup.cjs');

const { antigravityBootstrapCopy, managedAgentsCopy } = require('./support/retired-instruction-copies.cjs');
const { BorrowedToolkit } = require('./support/borrowed-toolkit.cjs');
const PLAYBOOKS = require('../scripts/toolkit-playbooks.cjs').repositoryPlaybooks();
const BLOCK = /<!-- AI-AGENT-TOOLKIT:\S+:BEGIN TOOLKIT-GOVERNED-RULES[\s\S]*?END TOOLKIT-GOVERNED-RULES -->/.exec(managedAgentsCopy())[0];
const CHECK = `#!/usr/bin/env node\n// AI-AGENT-TOOLKIT:secure-ci-cd:VENDORED plain-text-check check=3 sha256=0123456789ab\n'use strict';\n`;
const BINDING = '{\n  "schema": "toolkit.programme-binding.v2",\n  "repository": "example/adopter",\n  "governance": "enabled"\n}\n';

function repo(t, files, state = 'ENABLED') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-cleanup-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, '.git'));
  for (const [file, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), text); }
  const governance = {
    readIdentity: dir => ({ valid: true, root: dir, remote: { host: 'github.com', path: '/example/adopter.git' } }),
    governanceState: () => ({ state }),
  };
  return { root, governance };
}
const read = (root, file) => { try { return fs.readFileSync(path.join(root, file), 'utf8'); } catch { return null; } };
const NONE_OLD = () => ({ tooOld: [], unchecked: [] });
const BROKEN_AGENTS = `${BLOCK}\n\n<!-- AI-AGENT-TOOLKIT:x:BEGIN EXTRA v1 -->\n# Own rules\n`;

test('a preview lists the changes and writes nothing; the cleanup removes only the copies and sets min_toolkit', t => {
  const own = '# Adopter rules\r\n\r\nKeep these exactly.\r\n';
  const r = repo(t, {
    'AGENTS.md': `${BLOCK.replace(/\n/g, '\r\n')}\r\n\r\n${own}`,
    'CLAUDE.md': '@AGENTS.md\n',
    'docs/agent-playbooks/INDEX.md': PLAYBOOKS['INDEX.md'],
    'docs/agent-playbooks/safety-gates.md': PLAYBOOKS['safety-gates.md'],
    'docs/agent-playbooks/our-own.md': '# Ours\n',
    '.github/scripts/plain-text-check.cjs': CHECK,
    '.github/toolkit-programme.json': BINDING,
  });
  const preview = cleanup.run({ root: r.root, write: false, governance: r.governance });
  assert.equal(preview.ok, true, preview.lines.join('\n'));
  assert.deepEqual(preview.changes.map(change => [change.file, change.action]), [
    ['AGENTS.md', 'remove-block'], ['docs/agent-playbooks/INDEX.md', 'delete'], ['docs/agent-playbooks/safety-gates.md', 'delete'],
    ['.github/toolkit-programme.json', 'set-min-toolkit']]);
  assert.equal(read(r.root, 'docs/agent-playbooks/INDEX.md'), PLAYBOOKS['INDEX.md'], 'a preview writes nothing');

  const done = cleanup.run({ root: r.root, write: true, governance: r.governance });
  assert.equal(done.ok, true, done.lines.join('\n'));
  assert.equal(read(r.root, 'AGENTS.md'), own, 'every byte outside the markers is kept');
  assert.equal(read(r.root, 'CLAUDE.md'), '@AGENTS.md\n', 'the shim that loads the repository\'s own rules stays');
  assert.equal(read(r.root, 'docs/agent-playbooks/INDEX.md'), null);
  assert.equal(read(r.root, 'docs/agent-playbooks/safety-gates.md'), null);
  assert.equal(read(r.root, 'docs/agent-playbooks/our-own.md'), '# Ours\n');
  assert.equal(read(r.root, '.github/scripts/plain-text-check.cjs'), CHECK, 'the check governance uses stays');
  assert.deepEqual(JSON.parse(read(r.root, '.github/toolkit-programme.json')), { ...JSON.parse(BINDING), min_toolkit: cleanup.MIN_TOOLKIT });
  assert.match(done.lines.join('\n'), /pull request/);
  // Running again finds nothing more to do.
  assert.deepEqual(cleanup.run({ root: r.root, write: false, governance: r.governance }).changes, []);
});

test('an AGENTS.md left with nothing of its own goes, with the bootstrap; its one-line CLAUDE.md stays', t => {
  const r = repo(t, {
    'AGENTS.md': managedAgentsCopy(),
    'CLAUDE.md': '@AGENTS.md\n',
    '.agents/rules/00-agent-toolkit-bootstrap.md': antigravityBootstrapCopy(),
    '.github/toolkit-programme.json': BINDING,
  });
  const done = cleanup.run({ root: r.root, write: true, governance: r.governance });
  assert.equal(done.ok, true, done.lines.join('\n'));
  for (const file of ['AGENTS.md', '.agents/rules/00-agent-toolkit-bootstrap.md']) assert.equal(read(r.root, file), null, file);
  assert.equal(read(r.root, 'CLAUDE.md'), '@AGENTS.md\n', 'a CLAUDE.md is never Toolkit\'s to remove');
});

// The global rules carry the n8n rules, so the n8n block older setups copied into AGENTS.md goes with
// the other copies where governance is on: the owner's text stays byte for byte, a file that held only
// the block goes (its one-line CLAUDE.md stays), and with governance off nothing changes.
const N8N_BLOCK_V2 = require('../scripts/toolkit-managed-block.cjs').renderBlock({
  source: 'repo/contracts/agent-rules/n8n-safety-router-adapter.md', name: 'N8N-AGENT-RULES-ADAPTER', version: '3.167.1',
  body: '## n8n Safety Router\n\nUse the n8n Safety Router skill before any n8n work.',
});
const N8N_BLOCK_V1 = '<!-- AI-AGENT-TOOLKIT:repo/contracts/agent-rules/n8n-safety-router-adapter.md:BEGIN N8N-AGENT-RULES-ADAPTER v1 -->\n## n8n Safety Router\n\nLoad n8n-safety-router before n8n work.\n<!-- AI-AGENT-TOOLKIT:repo/contracts/agent-rules/n8n-safety-router-adapter.md:END N8N-AGENT-RULES-ADAPTER -->';
const N8N_OWN = '# Adopter rules\n\nKeep these exactly.\n';
const N8N_CLEANUP_ROWS = [
  ['v2 block beside own text, governance on', 'ENABLED', `${N8N_OWN}\n${N8N_BLOCK_V2}\n`, { 'AGENTS.md': N8N_OWN, 'CLAUDE.md': '@AGENTS.md\n' }],
  ['v1 block beside own text, governance on', 'ENABLED', `${N8N_OWN}\n${N8N_BLOCK_V1}\n`, { 'AGENTS.md': N8N_OWN, 'CLAUDE.md': '@AGENTS.md\n' }],
  ['block only, governance on', 'ENABLED', `${N8N_BLOCK_V2}\n`, { 'AGENTS.md': null, 'CLAUDE.md': '@AGENTS.md\n' }],
  ['v2 block beside own text, governance off', 'DISABLED', `${N8N_OWN}\n${N8N_BLOCK_V2}\n`, null],
];
for (const [label, state, agents, expected] of N8N_CLEANUP_ROWS) {
  test(`the cleanup removes an older n8n block from AGENTS.md only where governance is on (${label})`, t => {
    const r = repo(t, { 'AGENTS.md': agents, 'CLAUDE.md': '@AGENTS.md\n', '.github/toolkit-programme.json': BINDING }, state);
    const done = cleanup.run({ root: r.root, write: true, governance: r.governance });
    if (!expected) {
      assert.equal(done.ok, false, label);
      assert.equal(read(r.root, 'AGENTS.md'), agents, 'nothing changes with governance off');
      return;
    }
    assert.equal(done.ok, true, done.lines.join('\n'));
    for (const [file, text] of Object.entries(expected)) assert.equal(read(r.root, file), text, `${label}: ${file}`);
    assert.deepEqual(cleanup.run({ root: r.root, write: false, governance: r.governance }).changes.filter(change => change.file === 'AGENTS.md'), [], 'a second run finds no n8n block');
  });
}

test('only a governed repository is cleaned, and a broken or unreadable programme file stops it', t => {
  const off = repo(t, { 'AGENTS.md': BLOCK, '.github/toolkit-programme.json': BINDING }, 'DISABLED');
  const refused = cleanup.run({ root: off.root, write: true, governance: off.governance });
  assert.equal(refused.ok, false);
  assert.match(refused.lines.join('\n'), /governance is not on/);
  assert.equal(read(off.root, 'AGENTS.md'), BLOCK);
  const broken = repo(t, { 'AGENTS.md': BLOCK, '.github/toolkit-programme.json': 'not json' });
  const stopped = cleanup.run({ root: broken.root, write: true, governance: broken.governance });
  assert.equal(stopped.ok, false);
  assert.equal(read(broken.root, 'AGENTS.md'), BLOCK, 'nothing is removed when the programme file cannot be updated');
});

test('a version 1 programme file and a Toolkit source checkout are refused, so a merge never leaves an unusable binding or breaks the source sync', t => {
  const v1 = '{\n  "schema": "toolkit.programme-binding.v1",\n  "repository": "example/adopter",\n  "parent_issue": 1\n}\n';
  const old = repo(t, { 'AGENTS.md': BLOCK, '.github/toolkit-programme.json': v1 });
  const refused = cleanup.run({ root: old.root, write: true, governance: old.governance });
  assert.equal(refused.ok, false);
  assert.match(refused.lines.join('\n'), /version 2/);
  assert.deepEqual([refused.files, refused.refused], [1, '.github/toolkit-programme.json is not a version 2 programme file, and only version 2 can carry min_toolkit. Move it to version 2 first'], 'the bank names the refusal');
  assert.equal(read(old.root, 'AGENTS.md'), BLOCK);
  assert.equal(read(old.root, '.github/toolkit-programme.json'), v1);
  // A source checkout is known by files every Toolkit tree keeps, not by an instruction template.
  const source = repo(t, {
    'AGENTS.md': BLOCK, '.github/toolkit-programme.json': BINDING,
    'repo/scripts/sync-agent-instruction-shims.cjs': '// sync\n',
    'repo/contracts/toolkit-local-bridge/version.json': '{"version":"1.0.0"}\n',
    '.claude-plugin/plugin.json': '{"name":"ai-agent-toolkit"}\n',
  });
  const held = cleanup.run({ root: source.root, write: true, governance: source.governance });
  assert.equal(held.ok, false);
  assert.match(held.lines.join('\n'), /Toolkit source checkout/);
  assert.equal(read(source.root, 'AGENTS.md'), BLOCK);
});

test('min_toolkit goes into the programme file in its own layout, so the pull request shows one added line', t => {
  const crlf = '{\r\n    "schema": "toolkit.programme-binding.v2",\r\n    "repository": "example/adopter",\r\n    "governance": "enabled",\r\n    "required_checks": ["validate", "plain-text"]\r\n}\r\n';
  const r = repo(t, { 'AGENTS.md': BLOCK, '.github/toolkit-programme.json': crlf });
  assert.equal(cleanup.run({ root: r.root, write: true, governance: r.governance }).ok, true);
  assert.equal(read(r.root, '.github/toolkit-programme.json'), crlf.replace('"plain-text"]\r\n}', `"plain-text"],\r\n    "min_toolkit": "${cleanup.MIN_TOOLKIT}"\r\n}`));
  const older = repo(t, { 'AGENTS.md': BLOCK, '.github/toolkit-programme.json': BINDING.replace('"enabled"', '"enabled",\n  "min_toolkit": "3.100.0"') });
  assert.equal(cleanup.run({ root: older.root, write: true, governance: older.governance }).ok, true);
  assert.equal(read(older.root, '.github/toolkit-programme.json'), BINDING.replace('"enabled"', `"enabled",\n  "min_toolkit": "${cleanup.MIN_TOOLKIT}"`), 'an older value is raised in place');
});

test('setting min_toolkit also deletes a retired key\'s line (detach_finished_children, ci_shards) in the file\'s own layout, and the preview says so', t => {
  const crlf = BINDING.replace(/\n  /g, '\n    ').replace(/\n/g, '\r\n');
  for (const [layout, base, indent, newline] of [['two spaces', BINDING, '  ', '\n'], ['four spaces and CRLF', crlf, '    ', '\r\n']]) {
    const plain = repo(t, { 'AGENTS.md': BLOCK, '.github/toolkit-programme.json': base });
    assert.match(cleanup.run({ root: plain.root, write: false, governance: plain.governance }).lines.join('\n'), /- \.github\/toolkit-programme\.json: set min_toolkit to \d+\.\d+\.\d+\.\n/, 'without the key, the line is as before');
    assert.equal(cleanup.run({ root: plain.root, write: true, governance: plain.governance }).ok, true);
    const expected = read(plain.root, '.github/toolkit-programme.json');
    // detach_finished_children is a retired plain value; ci_shards is the retired parallel CI shards
    // answer an older Toolkit wrote: an object on one line.
    for (const [name, key] of [['detach_finished_children', '"detach_finished_children": false'], ['ci_shards', '"ci_shards": { "answer": "yes", "offered_at": "2026-11-01T00:00:00Z" }']]) {
      for (const carried of [base.replace('"enabled"', `"enabled",${newline}${indent}${key}`), base.replace('"governance"', `${key},${newline}${indent}"governance"`)]) {
        const r = repo(t, { 'AGENTS.md': BLOCK, '.github/toolkit-programme.json': carried });
        const preview = cleanup.run({ root: r.root, write: false, governance: r.governance });
        assert.match(preview.lines.join('\n'), new RegExp(`- \\.github/toolkit-programme\\.json: set min_toolkit to \\d+\\.\\d+\\.\\d+, and delete the retired ${name}, which nothing reads any more\\.`), `${layout}: ${name}`);
        assert.equal(cleanup.run({ root: r.root, write: true, governance: r.governance }).ok, true);
        assert.equal(read(r.root, '.github/toolkit-programme.json'), expected, `${layout}: the ${name} line goes and nothing else changes`);
      }
    }
  }
});

test('a sweep copy pinned to a Toolkit that does not know min_toolkit holds the cleanup, so the programme board keeps updating', t => {
  // A copy pinned to a commit from before min_toolkit: its validator would read the cleaned binding as
  // invalid. The commit is made here, with the keys that validator knew: its own line at d071a34a5e
  // (14 Nov 2026), word for word.
  const OLD_KEYS = "const BINDING_V2_KEYS = Object.freeze(['schema', 'repository', 'governance', 'parents', 'store', 'required_checks', 'paid_security', 'dependency_updates', 'task_prs', 'ci_shards', 'projection', 'schedule_folder', 'state', 'parent_lifecycle', 'detach_finished_children']);\n";
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-cleanup-toolkit-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const toolkit = new BorrowedToolkit(home), sweepReaders = root => cleanup.sweepCopiesWithoutMinToolkit(root, toolkit.root);
  const sweepAt = commit => `# AI-AGENT-TOOLKIT:cloud-workflows:RENDERED programme-sweep toolkit=${commit} sha256=000000000000\nname: Toolkit Programme Sweep\n`;
  const pinnedTo = commit => repo(t, { 'AGENTS.md': `${BLOCK}\n\n# Own\n`, '.github/toolkit-programme.json': BINDING, '.github/workflows/toolkit-programme-sweep.yml': sweepAt(commit) });
  const pinned = pinnedTo(toolkit.commit('before min_toolkit', { files: { 'skills/github-program-reconciler/scripts/programme-state.cjs': OLD_KEYS } }));
  const held = cleanup.run({ root: pinned.root, write: true, governance: pinned.governance, sweepReaders });
  assert.equal(held.ok, false);
  assert.equal(held.files, 1, 'the copies it would remove are still counted for the bank');
  assert.match(held.held, /\.github\/workflows\/toolkit-programme-sweep\.yml run a Toolkit that does not know min_toolkit/);
  assert.match(held.lines.join('\n'), /Nothing was changed: .+ Refresh them first \(toolkit-cloud-workflows\.cjs --repo <repository>/);
  assert.equal(read(pinned.root, 'AGENTS.md'), `${BLOCK}\n\n# Own\n`);
  assert.equal(read(pinned.root, '.github/toolkit-programme.json'), BINDING);
  // Pinned to a commit whose validator knows the key, the same copy does not hold it.
  const newer = pinnedTo(toolkit.commit('the Toolkit now'));
  assert.equal(cleanup.run({ root: newer.root, write: true, governance: newer.governance, sweepReaders }).ok, true);
  // Copies that read min_toolkit let it run; the check is skipped when min_toolkit is already current.
  const ready = repo(t, { 'AGENTS.md': `${BLOCK}\n\n# Own\n`, '.github/toolkit-programme.json': BINDING });
  assert.equal(cleanup.run({ root: ready.root, write: true, governance: ready.governance, sweepReaders: NONE_OLD }).ok, true);
  const current = repo(t, { 'AGENTS.md': `${BLOCK}\n\n# Own\n`, '.github/toolkit-programme.json': BINDING.replace('"enabled"', `"enabled",\n  "min_toolkit": "${cleanup.MIN_TOOLKIT}"`) });
  assert.equal(cleanup.run({ root: current.root, write: false, governance: current.governance, sweepReaders: () => { throw new Error('not asked'); } }).ok, true);

  // The summary shows the held cleanup with why, and no change in words runs it.
  const summary = require('../scripts/toolkit-governance-summary.cjs');
  const row = summary.summaryRows({ permissions: { checked: true, missing: 0, stale: 0 }, copies: { files: 1, held: held.held, step: held.step } }).rows.find(entry => entry.key === 'copies');
  assert.match(row.status, /^OUT OF DATE - 1 file left, cleanup held\. Not removed yet: .+ does not know min_toolkit.+\. Refresh them first/);
  assert.throws(() => summary.parseChange('clean up copies', { copies: false }), /not read as a change/);
});

// A sweep copy pinned to a commit this Toolkit copy cannot read is not called too old: it is named as
// not checked, with the step that settles it, and it still holds the cleanup.
test('a sweep copy whose commit cannot be checked holds the cleanup and says so, apart from a too old one', t => {
  const unknown = `# AI-AGENT-TOOLKIT:cloud-workflows:RENDERED programme-sweep toolkit=${'e'.repeat(40)} sha256=000000000000\nname: Toolkit Programme Sweep\n`;
  const r = repo(t, { 'AGENTS.md': `${BLOCK}\n\n# Own\n`, '.github/toolkit-programme.json': BINDING, '.github/workflows/toolkit-programme-sweep.yml': unknown });
  const held = cleanup.run({ root: r.root, write: true, governance: r.governance });
  assert.equal(held.ok, false);
  assert.match(held.held, /^the pinned Toolkit copies \.github\/workflows\/toolkit-programme-sweep\.yml could not be checked, because this Toolkit copy cannot read the commit they are pinned to/);
  assert.doesNotMatch(held.held, /does not know min_toolkit/);
  assert.match(held.lines.join('\n'), /Run this from a Toolkit git checkout that has their commit, or refresh them first \(toolkit-cloud-workflows\.cjs/);
  assert.equal(read(r.root, 'AGENTS.md'), `${BLOCK}\n\n# Own\n`, 'it still holds');
  const both = cleanup.run({ root: r.root, governance: r.governance, sweepReaders: () => ({ tooOld: ['a.yml'], unchecked: ['b.yml'] }) });
  assert.match(both.held, /copies a\.yml run a Toolkit that does not know min_toolkit.+; the pinned Toolkit copies b\.yml could not be checked/);
  assert.equal(both.step, 'Refresh them first');
});

// Broken markers beside a governed block: the file is left alone and named once, everything else that
// is proven Toolkit's is still cleaned, and nothing throws.
test('a file with broken Toolkit markers is left in place and the other copies are still cleaned', t => {
  const r = repo(t, {
    'AGENTS.md': BROKEN_AGENTS, 'CLAUDE.md': '@AGENTS.md\n',
    'docs/agent-playbooks/INDEX.md': PLAYBOOKS['INDEX.md'],
    '.github/toolkit-programme.json': BINDING,
  });
  for (const write of [false, true]) {
    const done = cleanup.run({ root: r.root, write, governance: r.governance, sweepReaders: NONE_OLD });
    assert.equal(done.ok, true, done.lines.join('\n'));
    assert.deepEqual(done.changes.map(change => change.file), ['docs/agent-playbooks/INDEX.md', '.github/toolkit-programme.json']);
    assert.equal(done.lines.filter(line => line.includes('AGENTS.md')).length, 1, 'named once');
    assert.match(done.lines.join('\n'), /- Left in place: AGENTS\.md, because its Toolkit markers are broken, so Toolkit cannot tell its text from the rest; fixing them by hand is the owner's choice\./);
  }
  assert.equal(read(r.root, 'AGENTS.md'), BROKEN_AGENTS, 'byte for byte unchanged');
  assert.equal(read(r.root, 'CLAUDE.md'), '@AGENTS.md\n', 'AGENTS.md still has its own text, so its shim stays');
  assert.equal(read(r.root, 'docs/agent-playbooks/INDEX.md'), null);
  const cli = require('node:child_process').spawnSync(process.execPath, [require.resolve('../scripts/toolkit-governance-cleanup.cjs'), '--repo', r.root], { encoding: 'utf8' });
  assert.doesNotMatch(cli.stderr, /MANAGED_BLOCK_BROKEN|at .+\.cjs:\d+/, 'no stack trace');
});

// The curated-source comment older setups wrote sits above the governed block. Once the block goes it
// is Toolkit's text too, so it goes with it, whether or not the owner's text follows.
test('the template header above a removed block goes with it', t => {
  const templateText = managedAgentsCopy();
  for (const [label, text, expected] of [
    ['LF', `${templateText}\n# Own rules\n`, '# Own rules\n'],
    ['CRLF', `${templateText.replace(/\n/g, '\r\n')}\r\n# Own rules\r\n`, '# Own rules\r\n'],
    ['own text first', `# Own rules\n\n${templateText}`, `# Own rules\n\n${/^<!--[\s\S]*?-->\n/.exec(templateText)[0]}`],
  ]) {
    const r = repo(t, { 'AGENTS.md': text, '.github/toolkit-programme.json': BINDING });
    const done = cleanup.run({ root: r.root, write: true, governance: r.governance, sweepReaders: NONE_OLD });
    assert.equal(done.ok, true, done.lines.join('\n'));
    assert.equal(read(r.root, 'AGENTS.md'), expected, label);
  }
});

// After the cleanup, a Toolkit copy older than min_toolkit reads the programme file as unusable, so
// the step before merging is to update every app, never to take min_toolkit out.
test('the cleanup\'s next step names updating Toolkit on every app first', t => {
  const r = repo(t, { 'AGENTS.md': `${BLOCK}\n\n# Own\n`, '.github/toolkit-programme.json': BINDING });
  const preview = cleanup.run({ root: r.root, governance: r.governance, sweepReaders: NONE_OLD });
  assert.doesNotMatch(preview.lines.join('\n'), /update Toolkit on every app/);
  const done = cleanup.run({ root: r.root, write: true, governance: r.governance, sweepReaders: NONE_OLD });
  assert.match(done.lines.join('\n'), /Before merging, update Toolkit on every app that works in this repository \(setup toolkit\), so each copy is \d+\.\d+\.\d+ or later\. A copy that then reads the programme file as unusable needs updating; never remove min_toolkit to quiet it\./);
  const current = repo(t, { 'AGENTS.md': `${BLOCK}\n\n# Own\n`, '.github/toolkit-programme.json': BINDING.replace('"enabled"', `"enabled",\n  "min_toolkit": "${cleanup.MIN_TOOLKIT}"`) });
  assert.doesNotMatch(cleanup.run({ root: current.root, write: true, governance: current.governance }).lines.join('\n'), /Before merging/, 'min_toolkit was already set');
  const odd = repo(t, { 'AGENTS.md': `${BLOCK}\n\n# Own\n`, '.github/toolkit-programme.json': BINDING.replace('"enabled"', '"enabled",\n  "min_toolkit": "soon"') });
  assert.equal(cleanup.run({ root: odd.root, write: true, governance: odd.governance, sweepReaders: NONE_OLD }).ok, true);
  assert.equal(JSON.parse(read(odd.root, '.github/toolkit-programme.json')).min_toolkit, cleanup.MIN_TOOLKIT, 'a value that is not a version is replaced');
});

test('a governed block edited by hand is named in the preview, because those edits go with it', t => {
  const edited = BLOCK.replace(/(BEGIN TOOLKIT-GOVERNED-RULES[^\n]*-->\n)/, '$1Our own extra line.\n');
  const r = repo(t, { 'AGENTS.md': `${edited}\n\n# Own\n`, '.github/toolkit-programme.json': BINDING });
  const preview = cleanup.run({ root: r.root, governance: r.governance, sweepReaders: NONE_OLD });
  assert.equal(preview.ok, true);
  assert.match(preview.lines.join('\n'), /- AGENTS\.md: remove the Toolkit block, keeping the rest of the file \(the block was edited by hand since Toolkit wrote it, and those edits go with it\)\./);
  const plain = repo(t, { 'AGENTS.md': `${BLOCK}\n\n# Own\n`, '.github/toolkit-programme.json': BINDING });
  assert.doesNotMatch(cleanup.run({ root: plain.root, governance: plain.governance, sweepReaders: NONE_OLD }).lines.join('\n'), /edited by hand/);
});

// The cleanup is wired into refresh governance: the bank of a governed repository with copies asks
// about them, and only the owner's ticketed Clean up writes the cleanup in the working tree.
const V2_BINDING = `${JSON.stringify({ schema: 'toolkit.programme-binding.v2', repository: 'toolkit-test-fixture/adopter', governance: 'enabled',
  parents: [{ issue: 1, record_prefix: 'INT-FX', writer_prefix: 'FX' }], store: { kind: 'github', repository: 'toolkit-test-fixture/store', branch: 'main', path: 'state/' },
  required_checks: ['validate'] }, null, 2)}\n`;
const COPIES_ROW = /^\| 1\.13 \| Toolkit instruction copies \| Left by an older setup \| OUT OF DATE - (\d+) files? left; say clean up copies \|/m;

// A governed fixture repository with `files` and a working-tree programme file `binding` (the merged
// one stays version 2, so governance is on), and the owner's bank: cli(argv) and answer(reply).
function governedBank(t, files, binding = V2_BINDING) {
  const { makeGoverned, recordMerged } = require('./toolkit-governed-fixture-support.cjs');
  const gate = require('../scripts/toolkit-governance-gate.cjs');
  const governance = require('../scripts/toolkit-governance-state.cjs');
  const { ToolkitGovernanceCli } = require('../scripts/toolkit-governance.cjs');
  const { BankTickets } = require('../scripts/toolkit-governance-bank.cjs');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-cleanup-bank-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  const repoDir = makeGoverned(path.join(base, 'adopter'), 'adopter', { home });
  const registryPath = path.join(home, '.ai-agent-toolkit', 'user-state', 'repository-governance.v1.json');
  const registryOptions = { registryPath, testOnly: true };
  for (const [file, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(repoDir, file)), { recursive: true }); fs.writeFileSync(path.join(repoDir, file), text); }
  fs.writeFileSync(path.join(repoDir, '.github', 'toolkit-programme.json'), binding);
  recordMerged(repoDir, { registryPath, text: V2_BINDING });
  const SESSION = 'session-owner-cleanup';
  const cli = async argv => {
    let out = '', err = '';
    const code = await new ToolkitGovernanceCli({
      stdout: { write: text => { out += text; return true; } }, stderr: { write: text => { err += text; return true; } },
      cwd: repoDir, interactive: false, registryOptions, ask: async () => '', refresh: () => ({ refreshed: true }), hookReader: () => null, queueReader: () => null,
      permissionsChecker: () => ({ checked: true, host: 'claude', missing: 0, stale: 0, update: 'x', remove: 'y' }), environment: { TOOLKIT_HOST_SESSION: SESSION },
    }).main(argv);
    return { code, out, err };
  };
  const answer = async reply => {
    new gate.SessionEpochs({ registryOptions }).start(SESSION, 'startup', governance.governanceState(repoDir, registryOptions).repository_id);
    const shown = await cli(['setup']);
    assert.equal(shown.code, 0, shown.err);
    const epoch = new gate.SessionEpochs({ registryOptions }).get(SESSION);
    const reference = new BankTickets({ registryOptions }).pendingFor(SESSION, epoch).bank_reference;
    const ticket = new BankTickets({ registryOptions }).issue(SESSION, epoch);
    return { shown, ...(await cli(['setup', '--answers', `${reference}: ${reply}`, '--ticket', ticket])) };
  };
  return { repoDir, cli, answer };
}

test('refresh governance shows the copies left, and the owner\'s clean up copies writes the cleanup', async t => {
  const own = '# Adopter rules\n';
  const { repoDir, cli, answer } = governedBank(t, { 'AGENTS.md': `${BLOCK}\n\n${own}`, 'docs/agent-playbooks/INDEX.md': PLAYBOOKS['INDEX.md'] });
  const shown = await cli(['setup']);
  assert.equal(COPIES_ROW.exec(shown.out)?.[1], '2', shown.out);

  const cleaned = await answer('clean up copies');
  assert.equal(cleaned.code, 0, cleaned.err);
  assert.equal(read(repoDir, 'AGENTS.md'), own, 'every byte outside the markers is kept');
  assert.equal(read(repoDir, 'docs/agent-playbooks/INDEX.md'), null);
  assert.equal(JSON.parse(read(repoDir, '.github/toolkit-programme.json')).min_toolkit, cleanup.MIN_TOOLKIT);
  assert.match(cleaned.out, /Changed in .*:\n- AGENTS\.md: remove the Toolkit block/);
  assert.match(cleaned.out, /one pull request for the owner to merge/);
  assert.doesNotMatch((await cli(['setup'])).out, /Toolkit instruction copies/, 'nothing left to show');
});

// Broken markers never take the row away: the other copies are still cleaned. A programme file that
// stops the cleanup after the scan shows as a status row naming why, never as nothing.
test('the summary keeps the copies row beside broken markers, and names a programme file that stops the cleanup', async t => {
  const broken = governedBank(t, { 'AGENTS.md': BROKEN_AGENTS, 'docs/agent-playbooks/INDEX.md': PLAYBOOKS['INDEX.md'] });
  const shown = await broken.cli(['setup']);
  assert.equal(shown.code, 0, shown.err);
  assert.equal(COPIES_ROW.exec(shown.out)?.[1], '1', shown.out);

  const v1 = '{\n  "schema": "toolkit.programme-binding.v1",\n  "repository": "toolkit-test-fixture/adopter",\n  "parent_issue": 1\n}\n';
  const old = governedBank(t, { 'AGENTS.md': `${BLOCK}\n\n# Own\n` }, v1);
  const status = await old.cli(['setup']);
  assert.equal(status.code, 0, status.err);
  assert.doesNotMatch(status.out, COPIES_ROW);
  assert.match(status.out, /^\| 1\.13 \| Toolkit instruction copies \| Left by an older setup \| OUT OF DATE - 1 file left, cleanup cannot run\. Not removed yet: /m);
  const summary = require('../scripts/toolkit-governance-summary.cjs');
  const row = summary.summaryRows({ permissions: { checked: true, missing: 0, stale: 0 }, copies: { files: 1, refused: 'the reason' } }).rows.find(entry => entry.key === 'copies');
  assert.equal(row.status, 'OUT OF DATE - 1 file left, cleanup cannot run. Not removed yet: the reason');
});

// A cleanup whose write fails is not a success: the command exits 1 and says to check the working tree.
test('a cleanup whose write fails exits 1', async t => {
  const { repoDir, answer } = governedBank(t, { 'AGENTS.md': `${BLOCK}\n\n# Own\n`, 'docs/agent-playbooks/INDEX.md': PLAYBOOKS['INDEX.md'] });
  const rmSync = fs.rmSync;
  const target = path.resolve(repoDir, 'docs', 'agent-playbooks', 'INDEX.md');
  t.mock.method(fs, 'rmSync', (file, ...rest) => {
    if (path.resolve(String(file)) === target) throw Object.assign(new Error('refused by the test'), { code: 'EPERM' });
    return rmSync(file, ...rest);
  });
  const failed = await answer('clean up copies');
  assert.ok(COPIES_ROW.exec(failed.shown.out), failed.shown.out);
  assert.equal(failed.code, 1, failed.out);
  assert.match(failed.out, /The instruction copies could not be cleaned up \(EPERM\)\. Check the working tree with git status before committing anything\./);
});

// The shim blocks older setups wrote, as a `repository-agent-rules` refresh treats them: GEMINI.SHIM goes
// (the file too when nothing else is in it), and CLAUDE.SHIM becomes the line `@AGENTS.md`, since a
// CLAUDE.md is never Toolkit's to remove.
const { renderBlock } = require('../scripts/toolkit-managed-block.cjs');
const GEMINI_SHIM = renderBlock({ source: 'repo/contracts/agent-rules/repo-local/GEMINI.shim.template.md', name: 'GEMINI.SHIM', version: '3.5.0', body: '@AGENTS.md' });
const CLAUDE_SHIM = renderBlock({ source: 'repo/contracts/agent-rules/repo-local/CLAUDE.shim.template.md', name: 'CLAUDE.SHIM', version: '3.5.0', body: '# Claude Code Instructions\n\n@AGENTS.md\n\nRoot `AGENTS.md` is canonical.' });
// [label, files, expected files after --write (null: deleted)].
const SHIM_CLEANUP_ROWS = [
  ['a GEMINI.md holding only the shim block goes', { 'AGENTS.md': '# Mine\n', 'GEMINI.md': `${GEMINI_SHIM}\n` }, { 'AGENTS.md': '# Mine\n', 'GEMINI.md': null }],
  ['a GEMINI.md with own text loses only the block', { 'AGENTS.md': '# Mine\n', 'GEMINI.md': `# My Gemini notes\n\n${GEMINI_SHIM}\n` }, { 'GEMINI.md': '# My Gemini notes\n' }],
  ['a CLAUDE.md holding only the shim block becomes the line', { 'AGENTS.md': '# Mine\n', 'CLAUDE.md': `${CLAUDE_SHIM}\n` }, { 'AGENTS.md': '# Mine\n', 'CLAUDE.md': '@AGENTS.md\n' }],
  ['a CLAUDE.md with own text keeps it, the block becoming the line', { 'AGENTS.md': '# Mine\n', 'CLAUDE.md': `# My Claude notes\r\n\r\n${CLAUDE_SHIM.replace(/\n/g, '\r\n')}\r\n` }, { 'CLAUDE.md': '# My Claude notes\r\n\r\n@AGENTS.md\r\n' }],
  ['a CLAUDE.md that already has the line loses only the block', { 'AGENTS.md': '# Mine\n', 'CLAUDE.md': `@AGENTS.md\n\n${CLAUDE_SHIM}\n` }, { 'CLAUDE.md': '@AGENTS.md\n' }],
  ['a block-only AGENTS.md goes, and its marked CLAUDE.md becomes the line', { 'AGENTS.md': `${BLOCK}\n`, 'CLAUDE.md': `${CLAUDE_SHIM}\n` }, { 'AGENTS.md': null, 'CLAUDE.md': '@AGENTS.md\n' }],
  // G2 1543 L2: one run cleans every listed block in the file, not only the shim.
  ['a CLAUDE.md holding the shim and a governed copy loses both in one run, the shim becoming the line', { 'AGENTS.md': '# Mine\n', 'CLAUDE.md': `# Notes\n\n${BLOCK}\n\n${CLAUDE_SHIM}\n` }, { 'AGENTS.md': '# Mine\n', 'CLAUDE.md': '# Notes\n\n@AGENTS.md\n' }],
  // G2 1543 L1: a fenced `@AGENTS.md` loads nothing, so the shim still becomes the live line.
  ['a CLAUDE.md whose only line sits in a fenced code block keeps the fence and gets the live line', { 'AGENTS.md': '# Mine\n', 'CLAUDE.md': `\`\`\`\n@AGENTS.md\n\`\`\`\n\n${CLAUDE_SHIM}\n` }, { 'CLAUDE.md': '```\n@AGENTS.md\n```\n\n@AGENTS.md\n' }],
];
for (const [label, files, expected] of SHIM_CLEANUP_ROWS) {
  test(`scan gap cleanup: ${label}`, t => {
    const r = repo(t, { ...files, '.github/toolkit-programme.json': BINDING });
    const done = cleanup.run({ root: r.root, write: true, governance: r.governance, sweepReaders: NONE_OLD });
    assert.equal(done.ok, true, done.lines.join('\n'));
    for (const [file, text] of Object.entries(expected)) assert.equal(read(r.root, file), text, file);
    assert.deepEqual(cleanup.run({ root: r.root, write: false, governance: r.governance, sweepReaders: NONE_OLD }).changes, [], 'a second run finds nothing more');
  });
}

test('scan gap cleanup: the preview names the shim replacement in plain words', t => {
  const r = repo(t, { 'AGENTS.md': '# Mine\n', 'CLAUDE.md': `${CLAUDE_SHIM}\n`, '.github/toolkit-programme.json': BINDING });
  const preview = cleanup.run({ root: r.root, write: false, governance: r.governance, sweepReaders: NONE_OLD });
  assert.deepEqual(preview.changes.find(change => change.file === 'CLAUDE.md'), { file: 'CLAUDE.md', action: 'replace-shim' });
  assert.match(preview.lines.join('\n'), /- CLAUDE\.md: replace the old Toolkit shim block with the line @AGENTS\.md, keeping the rest of the file\./);
  assert.equal(read(r.root, 'CLAUDE.md'), `${CLAUDE_SHIM}\n`, 'a preview writes nothing');
  // G2 1543 L2: the preview names every block the run takes out of the file, as the scan lists them.
  const both = repo(t, { 'AGENTS.md': '# Mine\n', 'CLAUDE.md': `${BLOCK}\n\n${CLAUDE_SHIM}\n`, '.github/toolkit-programme.json': BINDING });
  assert.match(cleanup.run({ root: both.root, write: false, governance: both.governance, sweepReaders: NONE_OLD }).lines.join('\n'),
    /- CLAUDE\.md: replace the old Toolkit shim block with the line @AGENTS\.md, keeping the rest of the file, and remove the Toolkit TOOLKIT-GOVERNED-RULES block\./);
});

// The floor the cleanup writes is the first release with S2, S3 and the session-start truncation fix,
// so it can never be newer than this Toolkit. Toolkit's own binding needs a floor at or above it (the
// cleanup accepts any such floor) and no newer than this Toolkit, else this Toolkit reads its own
// repository as ERROR toolkit-too-old. It need not equal MIN_TOOLKIT: a programme file update raises it
// to the running release, and an equality check failed that update on every OS.
const OWN_ROOT = path.join(__dirname, '..', '..');
const ownVersion = () => JSON.parse(fs.readFileSync(path.join(OWN_ROOT, 'repo', 'contracts', 'toolkit-local-bridge', 'version.json'), 'utf8')).version;
function assertOwnFloor(minToolkit, label) {
  const { compareVersions } = require('../scripts/toolkit-version.cjs');
  assert.match(String(minToolkit), /^\d+\.\d+\.\d+$/, `${label}: min_toolkit is a release`);
  assert.ok(compareVersions(minToolkit, cleanup.MIN_TOOLKIT) >= 0, `${label}: min_toolkit ${minToolkit} is below MIN_TOOLKIT ${cleanup.MIN_TOOLKIT}`);
  assert.ok(compareVersions(minToolkit, ownVersion()) <= 0, `${label}: min_toolkit ${minToolkit} is newer than version.json ${ownVersion()}`);
}

test('MIN_TOOLKIT is no newer than this Toolkit, and Toolkit\'s own binding asks for at least it and no newer than this Toolkit', () => {
  const { compareVersions } = require('../scripts/toolkit-version.cjs');
  assert.ok(compareVersions(cleanup.MIN_TOOLKIT, ownVersion()) <= 0, `MIN_TOOLKIT ${cleanup.MIN_TOOLKIT} is newer than version.json ${ownVersion()}`);
  assertOwnFloor(JSON.parse(fs.readFileSync(path.join(OWN_ROOT, '.github', 'toolkit-programme.json'), 'utf8')).min_toolkit, 'own binding');
});

// The programme file update Toolkit opens on this repository (toolkit-governance-summary.cjs, as the
// governance command and the owed-check hook build it) raises min_toolkit to the newest release older
// copies must update to (toolkit-readers-first.cjs neededRelease); the binding it writes still passes
// the floor check above.
test('a programme file update of Toolkit\'s own binding still passes the floor check', () => {
  const summary = require('../scripts/toolkit-governance-summary.cjs');
  const text = fs.readFileSync(path.join(OWN_ROOT, '.github', 'toolkit-programme.json'), 'utf8');
  const binding = JSON.parse(text);
  const running = ownVersion();
  // Built as it would be when the file asks for an older floor than the running release.
  const older = { ...binding, min_toolkit: cleanup.MIN_TOOLKIT };
  const update = summary.programmeUpdate({ binding: older, running });
  assert.ok(update?.min_toolkit, 'an update from the cleanup floor raises min_toolkit');
  assert.equal(update.min_toolkit.to, require('../scripts/toolkit-readers-first.cjs').neededRelease(running));
  const updated = JSON.parse(summary.programmeUpdateText(JSON.stringify(older, null, 2), older, update));
  assertOwnFloor(updated.min_toolkit, 'after the programme file update');
});

// CLAUDE.md is never Toolkit's to remove, whatever it holds (owner, 4 Dec 2026): the cleanup keeps it
// whatever AGENTS.md holds. Toolkit's own marked shim inside one becomes the line, and a Toolkit block
// whose removal would leave the file with nothing in it stays.
// [label, files, expected files after --write (null: deleted)].
const KEEP_CLAUDE_CLEANUP_ROWS = [
  ['a one-line CLAUDE.md beside an AGENTS.md holding only a governed copy', { 'AGENTS.md': `${BLOCK}\n`, 'CLAUDE.md': '@AGENTS.md\n' }, { 'AGENTS.md': null, 'CLAUDE.md': '@AGENTS.md\n' }],
  ['a one-line CLAUDE.md beside an older setup\'s whole AGENTS.md', { 'AGENTS.md': managedAgentsCopy(), 'CLAUDE.md': '@AGENTS.md\n' }, { 'AGENTS.md': null, 'CLAUDE.md': '@AGENTS.md\n' }],
  ['a one-line CLAUDE.md beside an empty AGENTS.md: both stay as they are', { 'AGENTS.md': '', 'CLAUDE.md': '@AGENTS.md\n' }, { 'AGENTS.md': '', 'CLAUDE.md': '@AGENTS.md\n' }],
  ['a one-line CLAUDE.md with no AGENTS.md', { 'CLAUDE.md': '@AGENTS.md\n' }, { 'CLAUDE.md': '@AGENTS.md\n' }],
  ['a marked shim beside a block-only AGENTS.md becomes the line', { 'AGENTS.md': `${BLOCK}\n`, 'CLAUDE.md': `${CLAUDE_SHIM}\n` }, { 'AGENTS.md': null, 'CLAUDE.md': '@AGENTS.md\n' }],
  ['a CLAUDE.md holding only a governed copy stays as it is', { 'AGENTS.md': '# Mine\n', 'CLAUDE.md': `${BLOCK}\n` }, { 'AGENTS.md': '# Mine\n', 'CLAUDE.md': `${BLOCK}\n` }],
];
for (const [label, files, expected] of KEEP_CLAUDE_CLEANUP_ROWS) {
  test(`the cleanup never deletes CLAUDE.md (${label})`, t => {
    const r = repo(t, { ...files, '.github/toolkit-programme.json': BINDING });
    const preview = cleanup.run({ root: r.root, write: false, governance: r.governance, sweepReaders: NONE_OLD });
    assert.equal(preview.changes.some(change => change.file === 'CLAUDE.md' && change.action === 'delete'), false, preview.lines.join('\n'));
    const done = cleanup.run({ root: r.root, write: true, governance: r.governance, sweepReaders: NONE_OLD });
    assert.equal(done.ok, true, done.lines.join('\n'));
    for (const [file, text] of Object.entries(expected)) assert.equal(read(r.root, file), text, file);
    assert.deepEqual(cleanup.run({ root: r.root, write: false, governance: r.governance, sweepReaders: NONE_OLD }).changes, [], 'a second run finds nothing more');
  });
}

// Loading the governance command, which loads this cleanup, reads no version file: the version is read
// only when a cleanup runs.
test('loading the governance command reads no Toolkit version file', () => {
  const entry = require.resolve('../scripts/toolkit-governance.cjs');
  const child = [
    "const fs = require('node:fs'); const read = fs.readFileSync; let reads = 0;",
    "fs.readFileSync = function (file, ...rest) { if (/version\\.json$/.test(String(file))) reads += 1; return read.call(this, file, ...rest); };",
    `require(${JSON.stringify(entry)});`,
    'process.stdout.write(String(reads));',
  ].join('\n');
  const result = require('node:child_process').spawnSync(process.execPath, ['-e', child], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '0');
});

// A copy of Toolkit's retired n8n helpers is the repository's own now (its CI may run it): the scan names
// it apart from the leftovers, and the cleanup removes the real leftovers and leaves every helper file
// byte for byte.
test('the cleanup never deletes a retired n8n helper copy the scan names', t => {
  const manifest = `${JSON.stringify({ schemaVersion: 1, kind: 'ai-agent-toolkit n8n import-export helpers', setId: '35defa821c2b', files: {} })}\n`;
  const helpers = { 'n8n-workflows/scripts/n8n-helper-set.json': manifest, 'n8n-workflows/scripts/validate-n8n-workflows.cjs': '// validator\r\n', 'scripts/n8n-helper-set.json': manifest };
  const r = repo(t, { 'docs/agent-playbooks/INDEX.md': PLAYBOOKS['INDEX.md'], '.github/toolkit-programme.json': BINDING, ...helpers });
  const { LeftoverScan } = require('../scripts/toolkit-leftover-files.cjs');
  assert.deepEqual(new LeftoverScan({ discover: () => [], governance: r.governance }).inspect(r.root).retired.map(item => item.folder), ['n8n-workflows/scripts', 'scripts']);
  const done = cleanup.run({ root: r.root, write: true, governance: r.governance });
  assert.equal(done.ok, true, done.lines.join('\n'));
  assert.deepEqual(done.changes.map(change => change.file), ['docs/agent-playbooks/INDEX.md', '.github/toolkit-programme.json']);
  assert.equal(read(r.root, 'docs/agent-playbooks/INDEX.md'), null);
  for (const [file, text] of Object.entries(helpers)) assert.equal(read(r.root, file), text, file);
});
