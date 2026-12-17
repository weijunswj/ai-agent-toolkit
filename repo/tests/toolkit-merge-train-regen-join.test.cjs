'use strict';

// #1030, "Generated files never eject a member" (INT-TK421-1646): build already boarded a member whose only
// conflicts are in files the train rebuilds (toolkit-merge-train-regen.cjs); join dropped the same pull
// request and catchup refused the same merge of main, and repo/CONTROLLER.md's page hashes, which each
// change to a controller page rewrites, were no file the train knew. Red on 449f78e: the joiner is dropped,
// the catch-up refuses and the second page's member is ejected. Real git merges and the real generators.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const train = require('../scripts/toolkit-merge-train.cjs');
const regen = require('../scripts/toolkit-merge-train-regen.cjs');
const { BACK_POINTER, CORE, pageHash } = require('../scripts/sync-controller-pages.cjs');
const { findBlocks, bodyDigest } = require('../scripts/toolkit-managed-block.cjs');
const { regenFixture, CONTRACT, HISTORY } = require('./support/merge-train-regen-fixture.cjs');

const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const blockOf = text => findBlocks(text).blocks.find(block => block.name === 'SOURCE-OF-TRUTH-CONTRACT');
const trees = f => f.git('worktree', 'list', '--porcelain').split('\n\n').filter(Boolean).length;

// Facts in find's --live format with one open train of ours at `head`.
function openTrain(f, name, { pr, branch, head, base = 'main', members }) {
  const file = path.join(f.root, `${name}.json`);
  const table = members.map(entry => `| #${entry.pr} | \`${entry.head}\` | NORMAL | x |`).join('\n');
  fs.writeFileSync(file, JSON.stringify({ default_branch: 'main', viewer: 'example-builder', pulls: [{ number: pr, draft: false, user: { login: 'example-builder' }, base: { ref: base },
    head: { ref: branch, sha: head, repo: { full_name: 'example/repo' } }, body: `## Merge train\n\n| Member | Reviewed head | Tier | Review |\n|---|---|---|---|\n${table}\n` }] }));
  return file;
}

// Joins `joiners` to train #50 (toolkit-train/one at `head`, its manifest `out`).
function joinTrain(f, { out, head, aboard, joiners }) {
  const add = f.manifestFile({ join: { pr: 50, branch: 'toolkit-train/one', head }, members: joiners }, 'joiners.json');
  const live = openTrain(f, 'open', { pr: 50, branch: 'toolkit-train/one', head, members: aboard });
  return train.run(['join', '--manifest', out, '--add', add, '--main', 'main', '--live', live], f.repo, f.opts);
}

// The same merge as `commit`, with `change` made to its files afterwards.
function edited(f, commit, change) {
  const tree = path.join(f.root, 'edited');
  f.git('worktree', 'add', '--quiet', '--detach', tree, commit);
  change(tree);
  const amend = spawnSync('git', ['commit', '--quiet', '--all', '--amend', '--no-edit'], { cwd: tree, encoding: 'utf8' });
  assert.equal(amend.status, 0, amend.stderr);
  const sha = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: tree, encoding: 'utf8' }).stdout.trim();
  f.git('worktree', 'remove', '--force', tree);
  return sha;
}

test('a joiner whose only conflicts are generated files joins with them rebuilt; one with a hand-written conflict too is dropped', t => {
  const f = regenFixture(t);
  const name = Object.keys(JSON.parse(f.read(HISTORY)).playbooks)[0];
  const before = JSON.parse(f.read(HISTORY)).playbooks[name];
  const one = f.branch('pr-1', () => { f.editContract(4, '(first)'); f.appendHistory(name, '7f2a3d96a31000ff'); f.write('a.txt', 'one, first\ntwo\nthree\n'); });
  const two = f.branch('pr-2', () => { f.editContract(2, '(second)'); f.appendHistory(name, 'b9ed5575ed18a9ff'); });
  const hand = f.branch('pr-3', () => { f.editContract(1, '(third)'); f.write('a.txt', 'one, third\ntwo\nthree\n'); });
  f.bumpMain();
  const first = f.build([f.member(1, one)]);
  assert.equal(first.result.ok, true, JSON.stringify(first.result));

  const joined = joinTrain(f, { out: first.out, head: first.result.head, aboard: [f.member(1, one)], joiners: [f.member(2, two), f.member(3, hand)] });
  assert.equal(joined.ok, true, JSON.stringify(joined));
  assert.deepEqual(joined.joined, [2]);
  assert.deepEqual(joined.dropped.map(row => [row.pr, row.reason]), [[3, 'conflicts with the train']], 'a.txt is hand-written');
  const manifest = read(first.out);
  assert.deepEqual(manifest.members.map(member => [member.pr, member.regenerated]), [[1, ['README.md']], [2, ['README.md', HISTORY]]], 'the join records what it rebuilt');
  const block = blockOf(f.git('show', `${joined.head}:README.md`));
  assert.equal(block.digest, bodyDigest(block.body));
  assert.equal(block.body, f.git('show', `${joined.head}:${CONTRACT}`).replace(/\n+$/, ''), 'README holds the combined contract');
  assert.ok(block.body.includes('(first)') && block.body.includes('(second)') && !block.body.includes('(third)'));
  assert.deepEqual(JSON.parse(f.git('show', `${joined.head}:${HISTORY}`)).playbooks[name], [...before, '7f2a3d96a31000ff', 'b9ed5575ed18a9ff']);
  const verified = f.verify(first.out);
  assert.equal(verified.ok, true, verified.problems.join('\n'));
  assert.equal(trees(f), 1, 'no scratch tree left');
});

test('a joiner whose rebuild fails is dropped, and its next step says why', t => {
  const f = regenFixture(t);
  const one = f.branch('pr-1', () => f.editContract(4, '(first)'));
  const broken = f.branch('pr-2', () => { f.editContract(2, '(second)'); f.write('repo/scripts/sync-repo-doc-contract.cjs', "process.stderr.write('generator broke\\n');\nprocess.exit(1);\n"); });
  f.bumpMain();
  const first = f.build([f.member(1, one)]);
  const refused = joinTrain(f, { out: first.out, head: first.result.head, aboard: [f.member(1, one)], joiners: [f.member(2, broken)] });
  assert.equal(refused.ok, false);
  assert.deepEqual(refused.dropped.map(row => [row.pr, row.reason]), [[2, 'conflicts with the train']]);
  assert.match(refused.next[0], /^#2 conflicts with train toolkit-train\/one \(its generated files were not rebuilt: repo\/scripts\/sync-repo-doc-contract\.cjs --write failed: generator broke\), so it is dropped/);
  assert.equal(f.git('rev-parse', 'toolkit-train/one'), first.result.head, 'the train is left as it was');
});

test('a stacked train catches up when main\'s changes meet its own only in generated files; an edited, unrecorded or wrongly recorded catch-up is refused', t => {
  const f = regenFixture(t);
  const name = Object.keys(JSON.parse(f.read(HISTORY)).playbooks)[0];
  const before = JSON.parse(f.read(HISTORY)).playbooks[name];
  const one = f.branch('pr-1', () => f.write('c.txt', 'c\n'));
  const two = f.branch('pr-2', () => { f.editContract(2, '(second)'); f.appendHistory(name, 'b9ed5575ed18a9ff'); });
  const first = f.build([f.member(1, one)], { bump_command: 'none' });
  assert.equal(first.result.ok, true, JSON.stringify(first.result));
  const out = path.join(f.root, 'two.json');
  const onto = { pr: 50, branch: 'toolkit-train/one', head: first.result.head };
  const live = openTrain(f, 'under', { pr: 50, branch: 'toolkit-train/one', head: first.result.head, members: [f.member(1, one)] });
  const manifest = f.manifestFile({ onto, members: [f.member(2, two)], bump_command: 'node scripts/toolkit-bump.cjs {level}' }, 'two-in.json');
  const second = train.run(['build', '--manifest', manifest, '--branch', 'toolkit-train/two', '--main', 'main', '--live', live, '--out', out], f.repo, f.opts);
  assert.equal(second.ok, true, JSON.stringify(second));
  // #50 lands, then main takes a bump (README's marker line) and a hash in the list #2 appends to.
  f.git('merge', '--quiet', '--no-ff', '--no-edit', first.result.head);
  f.bumpMain();
  f.onMain('Another playbook change', () => f.appendHistory(name, '7f2a3d96a31000ff'));
  const stackedText = fs.readFileSync(out, 'utf8');

  const caught = train.run(['catchup', '--manifest', out, '--branch', 'toolkit-train/two', '--main', 'main'], f.repo, f.opts);
  assert.equal(caught.ok, true, JSON.stringify(caught));
  const merge = f.git('rev-parse', `${caught.head}^`);
  const record = read(out);
  assert.deepEqual(record.catchups, [{ commit: merge, regenerated: ['README.md', HISTORY] }]);
  assert.equal(record.stacked, undefined, 'caught up, it is stacked no more');
  assert.match(f.git('log', '-1', '--format=%B', merge), /^Merge train: catch up with main at [0-9a-f]{12}\n\nTrain-Regenerated: README\.md, repo\/contracts\/agent-rules\/playbook-history\.json$/);
  const block = blockOf(f.git('show', `${caught.head}:README.md`));
  assert.equal(block.digest, bodyDigest(block.body));
  assert.ok(block.body.includes('(second)'));
  assert.deepEqual(JSON.parse(f.git('show', `${caught.head}:${HISTORY}`)).playbooks[name], [...before, '7f2a3d96a31000ff', 'b9ed5575ed18a9ff'], 'main\'s hash first, as a fresh build on main gives');
  const verified = f.verify(out, caught.head);
  assert.equal(verified.ok, true, verified.problems.join('\n'));
  assert.match(train.body(train.checkManifest(record)), /^Rebuilt files: catch-up with main: README\.md, repo\/contracts\/agent-rules\/playbook-history\.json \(/m);

  const variant = (name_, value) => { const file = path.join(f.root, `${name_}.json`); fs.writeFileSync(file, JSON.stringify(value)); return file; };
  const { catchups, ...unrecorded } = record;
  assert.ok(f.verify(variant('unrecorded', unrecorded), caught.head).problems.some(problem => /is a merge Git cannot make cleanly: a hand-resolved conflict is not allowed/.test(problem)), 'no record');
  assert.ok(f.verify(variant('partial', { ...record, catchups: [{ commit: merge, regenerated: ['README.md'] }] }), caught.head).problems.some(problem => /the catch-up with main is recorded as rebuilding README\.md, but a replay rebuilds README\.md, repo/.test(problem)), 'a record that leaves a file out');
  // The same merge of the same two commits with one hand-written line slipped in.
  const tampered = edited(f, merge, tree => fs.appendFileSync(path.join(tree, 'README.md'), 'Slipped in after the sync.\n'));
  const refused = f.verify(variant('tampered', { ...record, catchups: [{ ...catchups[0], commit: tampered }] }), tampered);
  assert.ok(refused.problems.some(problem => /differs from the train's own rebuild of the catch-up with main's generated files \(README\.md, .*\): the merge was edited/.test(problem)), refused.problems.join('\n'));
  for (const [bad, reason] of [[[{ commit: merge, regenerated: ['a.txt'] }], /"regenerated" must list only the files the train rebuilds/], [[{ commit: 'main', regenerated: ['README.md'] }], /needs its merge "commit" as a full SHA/], [{}, /"catchups" must be a list/]]) {
    assert.throws(() => f.verify(variant('bad', { ...record, catchups: bad }), caught.head), reason);
  }

  // The same train with a hand-written conflict too: refused, and the branch stays.
  f.git('branch', '--force', 'toolkit-train/two', second.head);
  fs.writeFileSync(out, stackedText);
  f.onMain('A hand-written conflict', () => f.write(CONTRACT, f.read(CONTRACT).split('\n').map(line => (line.startsWith('- ') ? `${line} (main)` : line)).join('\n')));
  const hand = train.run(['catchup', '--manifest', out, '--branch', 'toolkit-train/two', '--main', 'main'], f.repo, f.opts);
  assert.equal(hand.ok, false);
  assert.deepEqual(hand.problems, ['main does not merge cleanly into the train: eject the clashing member (split or rebuild without it), never hand-fix']);
  assert.equal(f.git('rev-parse', 'toolkit-train/two'), second.head);
  assert.equal(trees(f), 1);
});

// A core with three controller pages, as repo/CONTROLLER.md lists them.
const PAGES = ['gates', 'principles', 'routes'];
const page = (name, notes = []) => [`# The ${name} page`, BACK_POINTER, '', `- The ${name} rule.`, '', '', '', `- The last ${name} rule.`, ...notes, ''].join('\n');
const entry = (name, text, when = `before ${name}`) => `- [${name}](controller/${name}.md) \`${pageHash(text)}\`: ${when}.`;
const core = entries => ['# Toolkit Controller', '', 'The core.', '', '## Pages', 'Read each page before its step.', ...entries, ''].join('\n');

function controllerFixture(t) {
  const f = regenFixture(t);
  f.onMain('Controller pages', () => {
    f.write('repo/scripts/sync-controller-pages.cjs', fs.readFileSync(path.join(__dirname, '..', 'scripts', 'sync-controller-pages.cjs'), 'utf8').replace(/\r\n/g, '\n'));
    for (const name of PAGES) f.write(`repo/controller/${name}.md`, page(name));
    f.write(CORE, core(PAGES.map(name => entry(name, page(name)))));
  });
  // A branch that edits one page (`change` its text) and refreshes the core as its builder does.
  const start = f.git('rev-parse', 'HEAD');
  const edits = (pr, name, change, when) => f.branch(`pr-${pr}`, () => {
    const text = change(page(name));
    f.write(`repo/controller/${name}.md`, text);
    f.write(CORE, core(PAGES.map(other => (other === name ? entry(name, text, when) : entry(other, page(other))))));
  }, start);
  return { ...f, edits };
}

test('members that change different controller pages, or different lines of one, board with CONTROLLER.md\'s page hashes rebuilt', t => {
  const f = controllerFixture(t);
  const gates = f.edits(1, 'gates', text => `${text}- A new gates rule.\n`);
  const principles = f.edits(2, 'principles', text => `${text}- A new principles rule.\n`);
  const top = f.edits(3, 'gates', text => text.replace('- The gates rule.', '- The gates rule, reworded.'));
  const { result, out, boarded } = f.build([f.member(1, gates), f.member(2, principles), f.member(3, top)], { bump_command: 'none' });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.boarded, [1, 2, 3]);
  assert.deepEqual(boarded.members.map(member => member.regenerated), [undefined, [CORE], [CORE]]);
  const text = f.git('show', `${result.head}:${CORE}`);
  for (const name of PAGES) assert.ok(text.includes(entry(name, `${f.git('show', `${result.head}:repo/controller/${name}.md`)}\n`)), `${name}'s hash is its landed page's\n${text}`);
  const verified = f.verify(out);
  assert.equal(verified.ok, true, verified.problems.join('\n'));
  assert.deepEqual(verified.overlap.map(row => row.file), ['repo/controller/gates.md'], 'the page two members change is shared; the rebuilt hashes are not');
});

test('a conflict in a controller page, or in the words of its CONTROLLER.md line, still ejects', t => {
  const f = controllerFixture(t);
  const first = f.edits(1, 'gates', text => text.replace('- The gates rule.', '- The gates rule, one way.'));
  const samePage = f.edits(2, 'gates', text => text.replace('- The gates rule.', '- The gates rule, another way.'));
  const words = f.edits(3, 'gates', text => `${text}- A new gates rule.\n`, 'before every gate');
  const { result } = f.build([f.member(1, first), f.member(2, samePage), f.member(3, words)], { bump_command: 'none' });
  assert.deepEqual(result.boarded, [1], JSON.stringify(result));
  const AFTER = '; land it on its own, or rejoin once find --pr says its resolution carries or is reviewed';
  assert.deepEqual(result.ejected.map(row => [row.pr, row.reason]), [
    [2, `conflicts with the train${AFTER}`],
    [3, `conflicts with the train (its generated files were not rebuilt: ${CORE}: a conflict hunk holds more than controller page lines that differ only in their hash)${AFTER}`],
  ]);
});

test('the page-hash rule: only page lines equal but for the hash, the same number on each side', () => {
  const [open, mid, split, close] = [`${'<'.repeat(40)} train`, `${'|'.repeat(40)} base`, '='.repeat(40), `${'>'.repeat(40)} member`];
  const hunk = (ours, base, theirs) => ['before', open, ...ours, mid, ...base, split, ...theirs, close, 'after'].join('\n');
  const line = (name, text, when) => entry(name, text, when);
  const at = text => [line('gates', text), line('routes', text)];
  assert.deepEqual(regen.pageHashResolution(hunk(at('x'), at('y'), at('z'))), { text: ['before', ...at('x'), 'after'].join('\n') });
  const refused = /more than controller page lines that differ only in their hash/;
  assert.match(regen.pageHashResolution(hunk([line('gates', 'x')], [line('gates', 'y')], [line('gates', 'z', 'before all')])).reason, refused, 'other words');
  assert.match(regen.pageHashResolution(hunk([line('gates', 'x')], [line('gates', 'y')], [line('routes', 'z')])).reason, refused, 'another page');
  assert.match(regen.pageHashResolution(hunk(at('x'), at('y'), [line('gates', 'z')])).reason, refused, 'a line removed');
  assert.match(regen.pageHashResolution(hunk(['A hand-written rule.'], ['A rule.'], ['Another rule.'])).reason, refused, 'a rule line');
});
