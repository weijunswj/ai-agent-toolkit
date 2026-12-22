'use strict';

// Merge train: a member whose only conflicts are in Toolkit-generated files boards with those files
// rebuilt (toolkit-merge-train-regen.cjs), and build, verify, eject and the fresh build agree. The
// shapes are the 8 December ejections: PR 1866 on train 1896 (only README's contract BEGIN line) and
// 1883 on train 1904 with its playbook-history.json conflict alone. The refusals are in
// toolkit-merge-train-regen-eject.test.cjs.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const train = require('../scripts/toolkit-merge-train.cjs');
const regen = require('../scripts/toolkit-merge-train-regen.cjs');
const { findBlocks, bodyDigest } = require('../scripts/toolkit-managed-block.cjs');
const { regenFixture, CONTRACT, HISTORY, BASELINE } = require('./support/merge-train-regen-fixture.cjs');

const blockOf = text => findBlocks(text).blocks.find(block => block.name === 'SOURCE-OF-TRUTH-CONTRACT');

test('a member whose only conflict is README\'s contract marker line boards with README rebuilt, and verify replays it (1866 at 1896)', t => {
  const f = regenFixture(t);
  // Two members edit the contract and re-run the sync, as PRs 1865 and 1866 did; main then takes a bump.
  const one = f.branch('pr-1865', () => f.editContract(4, '(edited by the first member)'));
  const two = f.branch('pr-1866', () => f.editContract(2, '(edited by the second member)'));
  f.bumpMain();
  const { result, out, boarded } = f.build([f.member(1865, one), f.member(1866, two)]);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.boarded, [1865, 1866], 'neither is ejected for the marker line');
  assert.deepEqual(result.ejected, []);
  assert.deepEqual(boarded.members.map(member => member.regenerated), [['README.md'], ['README.md']], 'each boarding records what it rebuilt');
  const readme = f.git('show', `${result.head}:README.md`);
  const block = blockOf(readme);
  assert.equal(block.version, '3.262.2', 'the train\'s bump stamps the block');
  assert.equal(block.digest, bodyDigest(block.body), 'the block matches its own body');
  assert.equal(block.body, f.git('show', `${result.head}:${CONTRACT}`).replace(/\n+$/, ''), 'the block is the combined contract');
  assert.match(block.body, /edited by the first member/);
  assert.match(block.body, /edited by the second member/);
  assert.match(readme, /^Hand-written text\.$/m);
  const merge = f.git('rev-parse', `${result.head}^`);
  assert.match(f.git('log', '-1', '--format=%B', merge), /^Merge train: board #1866 at [0-9a-f]{12}\n\nTrain-Regenerated: README\.md$/);
  const verified = f.verify(out);
  assert.equal(verified.ok, true, verified.problems.join('\n'));
  assert.deepEqual(verified.overlap.map(entry => entry.file), [CONTRACT], 'the rebuilt README is no shared file of its own; the contract both edited is');
  assert.match(train.body(train.checkManifest(boarded)), /^Rebuilt files: #1865: README\.md; #1866: README\.md \(Toolkit-generated: the train rebuilt them from the combined sources\)\.$/m);
  assert.equal(f.git('status', '--porcelain'), '', 'the caller\'s checkout is untouched');
  assert.equal(f.git('worktree', 'list', '--porcelain').split('\n\n').filter(Boolean).length, 1, 'no worktree is left behind');

  // eject keeps the record, so verify still accepts the rebuilt boarding it reverts.
  const ejected = train.run(['eject', '--manifest', out, '--branch', 'toolkit-train/one', '--pr', '1866', '--reason', 'failed its review after boarding', '--main', 'main'], f.repo, f.opts);
  assert.equal(ejected.ok, true, JSON.stringify(ejected));
  const record = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.deepEqual(record.ejected[0].regenerated, ['README.md']);
  const after = f.verify(out);
  assert.equal(after.ok, true, after.problems.join('\n'));
});

test('playbook-history.json appended on both sides boards with both hashes kept in order (1883 history only)', t => {
  const f = regenFixture(t);
  const names = Object.keys(JSON.parse(f.read(HISTORY)).playbooks);
  const name = names[names.length - 2];
  const before = JSON.parse(f.read(HISTORY)).playbooks[name];
  const member = f.branch('pr-1883', () => f.appendHistory(name, 'b9ed5575ed18a9ff'));
  f.onMain('Another playbook change', () => f.appendHistory(name, '7f2a3d96a31000ff'));
  const { result, out, boarded } = f.build([f.member(1883, member)], { bump_command: 'none' });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(boarded.members[0].regenerated, [HISTORY]);
  const text = f.git('show', `${result.head}:${HISTORY}`);
  assert.deepEqual(JSON.parse(text).playbooks[name], [...before, '7f2a3d96a31000ff', 'b9ed5575ed18a9ff'], 'the train\'s hash, then the member\'s');
  assert.equal(`${text}\n`, `${JSON.stringify(JSON.parse(text), null, 2)}\n`, 'the file keeps its format (git show drops the last newline)');
  const verified = f.verify(out);
  assert.equal(verified.ok, true, verified.problems.join('\n'));
  assert.deepEqual(verified.overlap, []);
});

test('a manifest naming a rebuilt file outside the fixed list is refused', t => {
  const f = regenFixture(t);
  const member = f.branch('pr-5', () => f.write('c.txt', 'c\n'));
  const { out, boarded } = f.build([f.member(5, member)], { bump_command: 'none' });
  for (const regenerated of [['repo/tests/require-cycle-exports.test.cjs'], ['README.md', 'README.md'], [], 'README.md']) {
    fs.writeFileSync(out, JSON.stringify({ ...boarded, members: [{ ...boarded.members[0], regenerated }] }));
    assert.throws(() => f.verify(out), /"regenerated" must list only the files the train rebuilds/);
  }
});

test('the published-surface baseline changed on both sides boards rebuilt from the combined tree', t => {
  const f = regenFixture(t, { audit: true });
  const skill = name => () => {
    f.write(`skills/${name}/SKILL.md`, `---\nname: ${name}\ndescription: The ${name} skill.\n---\n\n# ${name}\n`);
    f.write(`skills/${name}/README.md`, `# ${name}\n`);
    f.rebaseline();
  };
  const member = f.branch('pr-11', skill('beta'));
  f.onMain('Add alpha', skill('alpha'));
  const { result, out, boarded } = f.build([f.member(11, member)], { bump_command: 'none' });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(boarded.members[0].regenerated, [BASELINE]);
  const baseline = JSON.parse(f.git('show', `${result.head}:${BASELINE}`));
  assert.deepEqual(baseline.skills, ['skills/alpha', 'skills/beta', 'skills/skill-product-review']);
  assert.equal(baseline.skill_count, 3);
  const verified = f.verify(out);
  assert.equal(verified.ok, true, verified.problems.join('\n'));
});

test('the rules: a history side that drops or reorders a hash, or differs outside the lists, and a marker hunk with other lines, are refused', () => {
  const doc = playbooks => `${JSON.stringify({ schema: 'toolkit.playbook-history.v1', playbooks }, null, 2)}\n`;
  const [a, b, c, d] = ['aaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbb', 'cccccccccccccccc', 'dddddddddddddddd'];
  const base = doc({ 'INDEX.md': [a, b] });
  assert.deepEqual(regen.historyUnion(base, doc({ 'INDEX.md': [a, b, c] }), doc({ 'INDEX.md': [a, b, d], 'new.md': [d] })),
    { text: doc({ 'INDEX.md': [a, b, c, d], 'new.md': [d] }) });
  assert.deepEqual(regen.historyUnion(base, doc({ 'INDEX.md': [a, b, c] }), doc({ 'INDEX.md': [a, b, c] })), { text: doc({ 'INDEX.md': [a, b, c] }) }, 'the same hash on both sides once');
  assert.match(regen.historyUnion(base, doc({ 'INDEX.md': [a, c] }), doc({ 'INDEX.md': [a, b, d] })).reason, /removed or reordered a hash in the INDEX\.md list/);
  assert.match(regen.historyUnion(base, doc({ 'INDEX.md': [b, a, c] }), doc({ 'INDEX.md': [a, b, d] })).reason, /removed or reordered/);
  assert.match(regen.historyUnion(base, doc({ 'INDEX.md': [] }), doc({ 'INDEX.md': [a, b, d] })).reason, /removed or reordered/);
  assert.match(regen.historyUnion(base, doc({}), doc({ 'INDEX.md': [a, b, d] })).reason, /removed the INDEX\.md list/);
  assert.match(regen.historyUnion(base, doc({ 'INDEX.md': [a, b, c, c] }), doc({ 'INDEX.md': [a, b, d] })).reason, /not a list of distinct playbook hashes/);
  assert.match(regen.historyUnion(base, doc({ 'INDEX.md': [a, b, 'not-a-hash'] }), doc({ 'INDEX.md': [a, b, d] })).reason, /not a list of distinct playbook hashes/);
  const other = `${JSON.stringify({ schema: 'toolkit.playbook-history.v2', playbooks: { 'INDEX.md': [a, b, d] } }, null, 2)}\n`;
  assert.match(regen.historyUnion(base, doc({ 'INDEX.md': [a, b, c] }), other).reason, /differ outside the playbook lists/);
  assert.match(regen.historyUnion(base, '{ broken', doc({ 'INDEX.md': [a, b, d] })).reason, /train side is not a JSON object/);
  // A list name JSON can carry but a plain object would swallow, or any name not shaped like a playbook file.
  const raw = extra => `{"schema":"toolkit.playbook-history.v1","playbooks":{"INDEX.md":["${a}","${b}"],${extra}}}\n`;
  assert.match(regen.historyUnion(base, doc({ 'INDEX.md': [a, b, c] }), raw(`"__proto__":["${d}"]`)).reason, /"__proto__" is not a playbook file name/);
  assert.match(regen.historyUnion(base, raw(`"constructor":["${d}"]`), doc({ 'INDEX.md': [a, b, d] })).reason, /"constructor" is not a playbook file name/);
  assert.match(regen.historyUnion(base, doc({ 'INDEX.md': [a, b, c] }), doc({ 'INDEX.md': [a, b, d], '../x.md': [d] })).reason, /"\.\.\/x\.md" is not a playbook file name/);

  const mark = (version, digest, name = 'SOURCE-OF-TRUTH-CONTRACT') => `<!-- AI-AGENT-TOOLKIT:repo/contracts/source-of-truth-contract.md:BEGIN ${name} v2 toolkit=${version} sha256=${digest} -->`;
  const [open, mid, split, close] = [`${'<'.repeat(40)} train`, `${'|'.repeat(40)} base`, '='.repeat(40), `${'>'.repeat(40)} member`];
  const hunk = (ours, base, theirs) => ['before', open, ...ours, mid, ...base, split, ...theirs, close, 'after'].join('\n');
  const blocks = ['SOURCE-OF-TRUTH-CONTRACT'];
  assert.deepEqual(regen.markerResolution(hunk([mark('3.262.1', 'c117d9f1e540')], [mark('3.262.0', 'c117d9f1e540')], [mark('3.262.0', '64008ff0f6df')]), blocks),
    { text: ['before', mark('3.262.1', 'c117d9f1e540'), 'after'].join('\n') }, 'the train\'s marker line');
  assert.match(regen.markerResolution(hunk([mark('3.262.1', 'c117d9f1e540'), 'body'], [mark('3.262.0', 'c117d9f1e540'), 'body'], [mark('3.262.0', '64008ff0f6df'), 'other']), blocks).reason, /more than Toolkit marker lines/);
  assert.match(regen.markerResolution(hunk([mark('3.262.1', 'c117d9f1e540', 'OTHER')], [mark('3.262.0', 'c117d9f1e540', 'OTHER')], [mark('3.262.0', '64008ff0f6df', 'OTHER')]), blocks).reason, /OTHER is not one its generator rewrites/);
  assert.match(regen.markerResolution(hunk([mark('3.262.1', 'c117d9f1e540')], [mark('3.262.0', 'c117d9f1e540')], [mark('3.262.0', '64008ff0f6df', 'OTHER')]), blocks).reason, /pairs different Toolkit blocks/);
  assert.match(regen.markerResolution(hunk([mark('3.262.1', 'c117d9f1e540')], [], [mark('3.262.0', '64008ff0f6df')]), blocks).reason, /more than Toolkit marker lines/);
  assert.match(regen.markerResolution(['x', open, mark('3.262.1', 'c117d9f1e540'), mid].join('\n'), blocks).reason, /could not be read/);
  assert.deepEqual(Object.keys(regen.REBUILDABLE), ['README.md', BASELINE, HISTORY, 'repo/CONTROLLER.md'], 'the fixed list');
});
