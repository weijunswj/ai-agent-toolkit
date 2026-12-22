'use strict';

// Merge train rebuilds, the refusals: a conflict in a hand-written file, or a marker hunk holding a body
// line, still ejects, and verify refuses a rebuilt boarding edited after the rebuild or recorded where
// Git merges cleanly (toolkit-merge-train-regen.cjs). The shapes are the 8 December ejections: PR 1866
// on train 1902 (README's contract BEGIN line plus a test file) and 1883 on train 1904
// (playbook-history.json plus adjacent rows of a hand-written table).

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const train = require('../scripts/toolkit-merge-train.cjs');
const { regenFixture, HISTORY } = require('./support/merge-train-regen-fixture.cjs');

// A conflict's eject reason; `why` is why its generated files were not rebuilt, where every conflict is in one.
const REASON = (why = '') => `conflicts with the train${why && ` (its generated files were not rebuilt: ${why})`}; land it on its own, or rejoin once find --pr says its resolution carries or is reviewed`;

test('a marker conflict beside a hand-written conflict still ejects, with the reason unchanged (1866 at 1902)', t => {
  const f = regenFixture(t);
  f.onMain('Test file', () => f.write('repo/tests/require-cycle-exports.test.cjs', "assert.deepEqual(keys, ['a']);\n"));
  const start = f.git('rev-parse', 'HEAD');
  const member = f.branch('pr-1866', () => { f.editContract(2, '(edited)'); f.write('repo/tests/require-cycle-exports.test.cjs', "assert.deepEqual(keys, ['a', 'member']);\n"); }, start);
  f.onMain('Same assert line', () => f.write('repo/tests/require-cycle-exports.test.cjs', "assert.deepEqual(keys, ['a', 'main']);\n"));
  f.bumpMain();
  const { result } = f.build([f.member(1866, member)]);
  assert.equal(result.ok, false);
  assert.deepEqual(result.ejected.map(row => [row.pr, row.reason]), [[1866, REASON()]]);
  assert.equal(f.git('worktree', 'list', '--porcelain').split('\n\n').filter(Boolean).length, 1);
});

test('the full 1883 shape (history plus adjacent rows of a hand-written table) still ejects (1883 at 1904)', t => {
  const f = regenFixture(t);
  const table = ['| Skill | Use |', '|---|---|', '| [toolkit-playbooks](x) | Pick a playbook. |', '| [toolkit-setup](y) | Set up Toolkit. |', ''];
  f.onMain('Matrix', () => f.write('repo/docs/SKILL-SAFETY-MATRIX.md', table.join('\n')));
  const start = f.git('rev-parse', 'HEAD');
  const names = Object.keys(JSON.parse(f.read(HISTORY)).playbooks);
  const member = f.branch('pr-1883', () => {
    f.appendHistory(names[0], 'b9ed5575ed18a9ff');
    f.write('repo/docs/SKILL-SAFETY-MATRIX.md', table.map(line => line.replace('Set up Toolkit.', 'Set up Toolkit, member.')).join('\n'));
  }, start);
  f.onMain('Main', () => {
    f.appendHistory(names[0], '7f2a3d96a31000ff');
    f.write('repo/docs/SKILL-SAFETY-MATRIX.md', table.map(line => line.replace('Pick a playbook.', 'Pick a playbook, main.')).join('\n'));
  });
  const { result } = f.build([f.member(1883, member)], { bump_command: 'none' });
  assert.equal(result.ok, false);
  assert.deepEqual(result.ejected.map(row => [row.pr, row.reason]), [[1883, REASON()]]);
});

test('a marker hunk that also holds a body line ejects', t => {
  const f = regenFixture(t);
  const heading = (text, to) => text.replace(/^(<!-- AI-AGENT-TOOLKIT:\S+:BEGIN SOURCE-OF-TRUTH-CONTRACT .*-->\n)(.*)$/m, `$1${to}`);
  const member = f.branch('pr-9', () => { f.editContract(2, '(edited)'); f.write('README.md', heading(f.read('README.md'), '## Contract, member')); });
  f.bumpMain();
  f.onMain('Heading', () => f.write('README.md', heading(f.read('README.md'), '## Contract, main')));
  const { result } = f.build([f.member(9, member)]);
  assert.equal(result.ok, false);
  assert.deepEqual(result.ejected.map(row => [row.pr, row.reason]),
    [[9, REASON('README.md: a conflict hunk holds more than Toolkit marker lines')]]);
});

test('a rebuild whose generator fails, is missing or writes another file ejects, saying why, and leaves no tree behind', t => {
  const f = regenFixture(t);
  const SYNC = 'repo/scripts/sync-repo-doc-contract.cjs';
  const real = f.read(SYNC);
  // Each member edits the contract (README's marker line then conflicts with main's bump) and changes the generator.
  const failing = f.branch('pr-21', () => { f.editContract(2, '(21)'); f.write(SYNC, "process.stderr.write('generator broke\\n');\nprocess.exit(1);\n"); });
  const missing = f.branch('pr-22', () => { f.editContract(2, '(22)'); fs.rmSync(path.join(f.repo, SYNC)); });
  const stray = f.branch('pr-23', () => { f.editContract(2, '(23)'); f.write(SYNC, real.replace("'use strict';", "'use strict';\nrequire('node:fs').writeFileSync('a.txt', 'stray\\n');")); });
  // Node.js prints an uncaught error as the script's path and the source line first, then the message.
  const throwing = f.branch('pr-24', () => { f.editContract(2, '(24)'); f.write(SYNC, "throw new Error('contract section Sources was not found');\n"); });
  f.bumpMain();
  const { result, boarded } = f.build([f.member(21, failing), f.member(22, missing), f.member(23, stray), f.member(24, throwing)]);
  assert.equal(result.ok, false);
  assert.deepEqual(result.ejected.map(row => [row.pr, row.reason]), [
    [21, REASON(`${SYNC} --write failed: generator broke`)],
    [22, REASON(`${SYNC} is not in the combined tree`)],
    [23, REASON('the rebuild changed a.txt, which the train may not touch')],
    [24, REASON(`${SYNC} --write failed: Error: contract section Sources was not found`)],
  ]);
  // The train body's table cuts a long reason at its end, so the why still shows.
  const body = train.body(train.checkManifest({ ...boarded, members: [f.member(20, failing)] }));
  for (const why of ['generator broke', 'contract section Sources was not found']) assert.ok(body.split('\n').some(line => line.startsWith('| #2') && line.includes(why)), body);
  // Each eject's next step carries the resolver's reason, so a broken generator does not read as a hand-written conflict.
  assert.equal(result.next.length, 4, result.next.join('\n'));
  result.next.forEach((step, index) => assert.ok(step.endsWith(`(${result.ejected[index].reason})`), step));
  assert.match(result.next[0], /--write failed: generator broke\); land it on its own, /);
  assert.equal(f.git('worktree', 'list', '--porcelain').split('\n\n').filter(Boolean).length, 1, 'no scratch tree left');
  assert.equal(f.git('status', '--porcelain'), '', 'the caller checkout is untouched');
});

test('verify refuses a rebuilt boarding edited after the rebuild, and one recorded where Git merges cleanly', t => {
  const f = regenFixture(t);
  const member = f.branch('pr-1866', () => f.editContract(2, '(edited)'));
  f.bumpMain();
  const { result, out, boarded } = f.build([f.member(1866, member)], { bump_command: 'none' });
  assert.equal(result.ok, true, JSON.stringify(result));
  // The same merge (same parents) with one more line in README after the sync.
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'regen-tamper-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const tree = path.join(scratch, 'tree');
  f.git('worktree', 'add', '--quiet', '--detach', tree, result.head);
  fs.appendFileSync(path.join(tree, 'README.md'), 'Slipped in after the sync.\n');
  const amend = spawnSync('git', ['commit', '--quiet', '--all', '--amend', '--no-edit'], { cwd: tree, encoding: 'utf8' });
  assert.equal(amend.status, 0, amend.stderr);
  const tampered = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: tree, encoding: 'utf8' }).stdout.trim();
  f.git('worktree', 'remove', '--force', tree);
  assert.equal(f.git('rev-list', '--parents', '-n', '1', tampered).split(' ').length, 3, 'still a merge of the same two commits');
  const refused = f.verify(out, tampered);
  assert.equal(refused.ok, false);
  assert.ok(refused.problems.some(problem => /differs from the train's own rebuild of #1866's generated files \(README\.md\): the merge was edited/.test(problem)), refused.problems.join('\n'));
  // Without the record the rebuilt merge is a hand-resolved conflict, as before.
  const unrecorded = path.join(f.root, 'unrecorded.json');
  fs.writeFileSync(unrecorded, JSON.stringify({ ...boarded, members: boarded.members.map(({ regenerated, ...member }) => member) }));
  const bare = f.verify(unrecorded);
  assert.ok(bare.problems.some(problem => /is a merge Git cannot make cleanly: a hand-resolved conflict is not allowed/.test(problem)), bare.problems.join('\n'));
  // A record on a member Git merges cleanly is refused too.
  const clean = f.branch('pr-7', () => f.write('c.txt', 'c\n'), f.git('rev-parse', 'main'));
  const plain = f.build([f.member(7, clean)], { bump_command: 'none' });
  const claimed = path.join(f.root, 'claimed.json');
  fs.writeFileSync(claimed, JSON.stringify({ ...plain.boarded, members: plain.boarded.members.map(member => ({ ...member, regenerated: ['README.md'] })) }));
  const wrong = f.verify(claimed);
  assert.ok(wrong.problems.some(problem => /#7 is recorded as rebuilding README\.md, but Git merges it cleanly/.test(problem)), wrong.problems.join('\n'));
});
