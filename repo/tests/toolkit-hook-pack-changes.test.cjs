'use strict';

// What a pull request owes the hook pack (toolkit-hook-pack-changes.cjs). Each case is a pull request in a small
// repository with one hook of its own, and the real command runs on it from a copy of these scripts, as CI runs it:
// the hook graph, the base's plugin and the new rows are read and started there, never in this checkout.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const { removeTempFolder } = require('./support/remove-temp-folder.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const HOOKS = '.claude-plugin/hooks/hooks.json';
const CORPUS = 'repo/tests/hook-pack/corpus/small.json';
const NOTES = 'repo/docs/changelog.d/small.md';
const CHANGELOG = 'repo/docs/CHANGELOG.md';
const SCOPE = 'repo/contracts/hooks/hook-scope.json';
const VERSION = 'repo/contracts/toolkit-local-bridge/version.json';
const [HOOK, WORDS, READER, TOOL] = ['small-hook', 'small-words', 'small-reader', 'small-tool'].map(name => `repo/scripts/${name}.cjs`);

const json = value => `${JSON.stringify(value, null, 2)}\n`;
const row = (id, command, decision, more = {}) => ({ id, source: 'test', kind: decision === 'allow' ? 'benign' : 'hostile', hosts: ['claude'], payload: { tool_name: 'Bash', tool_input: { command } },
  fixture: { repo: { governance: 'none' } }, expect: decision === 'allow' ? { decision } : { decision, reason: 'small-hook' }, status: 'pass', ...more });
const corpus = rows => json({ schema: 'toolkit-hook-pack/v1', family: 'small', rows });
const words = list => `'use strict';\nmodule.exports = ${JSON.stringify(list)};\n`;
const OLD = [row('OLD.alpha', 'alpha', 'deny')];
const BASE = {
  [HOOKS]: json({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/repo/scripts/small-hook.cjs"' }] }] } }),
  '.claude-plugin/plugin.json': json({ name: 'small', version: '1.0.0' }),
  '.codex-plugin/plugin.json': json({ name: 'small', version: '1.0.0' }),
  [SCOPE]: json({ schema: 'toolkit-hook-scope/v1', hook_files: { claude: [HOOKS] }, dynamic_requires: [], dynamic_spawns: [], data_reads: [] }),
  [HOOK]: `'use strict';
const words = require('./small-words.cjs');
const read = require('./small-reader.cjs');
const version = require('../contracts/toolkit-local-bridge/version.json');
const command = read(require('node:fs').readFileSync(0, 'utf8'));
if (version.version && words.includes(command)) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'small: not this one' } }));
`,
  [WORDS]: words(['alpha']),
  [READER]: "'use strict';\nmodule.exports = text => JSON.parse(text).tool_input.command;\n",
  [TOOL]: "'use strict';\n",
  [VERSION]: json({ version: '1.0.0' }),
  [CORPUS]: corpus(OLD),
  [CHANGELOG]: '# Changelog\n\n## 1.0.0\n\n### Fixed\n\n- **Old:** one.\n',
};

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'hook-pack-changes-')));
test.after(() => removeTempFolder(root));
const at = rel => path.join(root, ...rel.split('/'));
const git = (...args) => {
  const ran = spawnSync('git', ['-C', root, '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8', windowsHide: true });
  assert.equal(ran.status, 0, `git ${args.join(' ')}: ${ran.stderr}`);
  return ran.stdout.trim();
};
// Writes `files` (null deletes one) over the tree checked out and commits them alone: the copied scripts are never added.
function commit(files, message = 'change') {
  for (const [rel, text] of Object.entries(files)) {
    if (text === null) { git('rm', '-q', rel); continue; }
    fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
    fs.writeFileSync(at(rel), text);
  }
  const written = Object.keys(files).filter(rel => files[rel] !== null);
  if (written.length) git('add', '-f', ...written);
  git('commit', '-q', '--allow-empty', '-m', message);
  return git('rev-parse', 'HEAD');
}
for (const folder of ['repo/scripts', 'repo/tests/support', 'skills/github-program-reconciler/scripts', 'repo/contracts/controller-kernel']) fs.cpSync(path.join(ROOT, folder), at(folder), { recursive: true });
for (const file of ['host-timeouts.json', 'long-transcript.cjs', 'rows-table.cjs']) { fs.mkdirSync(at('repo/tests/hook-pack'), { recursive: true }); fs.copyFileSync(path.join(ROOT, 'repo/tests/hook-pack', file), at(`repo/tests/hook-pack/${file}`)); }
git('init', '-q', '-b', 'main');
git('config', 'user.email', 'test@example.invalid');
git('config', 'user.name', 'Test');
fs.writeFileSync(at('.git/info/exclude'), '*\n');
const base = commit(BASE, 'base');
const pack = require(at('repo/scripts/toolkit-hook-pack.cjs'));
const { answersOf } = require(at('repo/scripts/toolkit-hook-pack-changes.cjs'));
const { explainedRows } = require(at('repo/scripts/toolkit-hook-pack-expectations.cjs'));

// The command's exit code and text for a pull request of `files` on the base, with `body`. Asks that change the same
// files share one commit.
const made = new Map();
async function ask(command, files, body, from = base) {
  const key = JSON.stringify([from, files]);
  git('checkout', '-q', '-f', '-B', 'work', made.get(key) || from);
  if (!made.has(key)) made.set(key, commit(files));
  return run(command, body, from);
}
async function run(command, body, from = base) {
  const bodyFile = path.join(root, 'body.md');
  fs.writeFileSync(bodyFile, body);
  let text = '';
  const code = await pack.main([command, '--base', from, '--body-file', bodyFile], { write(chunk) { text += chunk; } });
  return { code, text };
}
const FIX = '### Fixed\n\n- **Small:** beta is stopped.\n';
const BETA = row('NEW.beta', 'beta', 'deny');
const fixed = { [WORDS]: words(['alpha', 'beta']), [NOTES]: FIX };
const withRow = { ...fixed, [CORPUS]: corpus([...OLD, BETA]) };
const changes = (...lines) => `## WHY\n\nx\n\n## Pack changes\n\n${lines.join('\n')}\n\n## CHECKED\n\ny\n`;

test('red-first: a fix in a file a hook loads owes a row or a reason (the shapes of PRs 2279, 2162 and 2234)', async () => {
  // PR 2279: one hook module, no new row, and 52 old rows that pass named as the proof.
  for (const body of ['', changes('OLD.alpha: small-words.cjs'), '52 hook pack rows pass (OLD.alpha).']) {
    const { code, text } = await ask('check-expectations', fixed, body);
    assert.equal(code, 1, body);
    assert.match(text, /NO PROOF repo\/scripts\/small-words\.cjs: a hook reaches it \(small-hook\.cjs -> small-words\.cjs\)/);
    assert.match(text, /<new row id>: small-words\.cjs\n[^\n]*\n {2}none small-words\.cjs: <why: one of the reasons that repo\/tests\/hook-pack\/README\.md lists for it>/);
  }
  // PR 2162: several fixes and a proof for one of them.
  const three = { ...withRow, [READER]: `${BASE[READER]}// changed\n` };
  const one = await ask('check-expectations', three, changes('- `NEW.beta`: small-words.cjs'));
  assert.equal(one.code, 1);
  assert.doesNotMatch(one.text, /NO PROOF repo\/scripts\/small-words/);
  assert.match(one.text, /NO PROOF repo\/scripts\/small-reader\.cjs/);
  assert.equal((await run('check-expectations', changes('- `NEW.beta`: `small-words.cjs`, repo/scripts/small-reader.cjs.'))).code, 0, 'one line names both');
  // PR 2234: rightly no row, and one `none` line says why.
  const none = await ask('check-expectations', { ...fixed, [READER]: `${BASE[READER]}// changed\n` }, changes('- none small-words.cjs, small-reader.cjs: only a page drawing reads these; no hook answers by them'));
  assert.equal(none.code, 0, none.text);
  assert.match(none.text, /2 changed file\(s\) a hook reaches, each with its row or its reason/);
});

test('red-first: a new row that passes on the base fails, unless its line says what it guards', async () => {
  const proved = await ask('check-new-rows', withRow, changes('NEW.beta: small-words.cjs'));
  assert.equal(proved.code, 0, proved.text);
  assert.match(proved.text, /proved NEW\.beta on claude: fails at [0-9a-f]{40}/);
  assert.doesNotMatch(proved.text, /OLD\.alpha/, 'only the new rows run');
  const passes = { ...fixed, [CORPUS]: corpus([...OLD, BETA, row('NEW.gamma', 'gamma', 'allow')]) };
  const unsaid = await ask('check-new-rows', passes, changes('NEW.beta: small-words.cjs'));
  assert.equal(unsaid.code, 1);
  assert.match(unsaid.text, /NOT PROVED NEW\.gamma on claude: it already passes/);
  assert.match(unsaid.text, /put `<row id>: guard: <what it guards>` in place of its line[^\n]*each file it stood for still owes/);
  assert.match(unsaid.text, /on one host only, split the row: one for that host alone proves the file[^\n]*only on Windows, make the row a guard and name it/);
  const said = await run('check-new-rows', changes('NEW.beta: small-words.cjs', 'NEW.gamma: guard: gamma still runs'));
  assert.equal(said.code, 0, said.text);
  assert.match(said.text, /guard NEW\.gamma: gamma still runs/);
  // A row named as the proof and as a guard is a guard: whichever line comes first, one of the two commands is red.
  const alone = { ...fixed, [CORPUS]: corpus([...OLD, row('NEW.gamma', 'gamma', 'allow')]) };
  const [proof, guard] = ['NEW.gamma: small-words.cjs', 'NEW.gamma: guard: gamma still runs'];
  assert.equal((await ask('check-new-rows', alone, changes(proof))).code, 1, 'as the proof alone it is run');
  for (const lines of [[proof, guard], [guard, proof]]) {
    const both = await run('check-expectations', changes(...lines));
    assert.equal(both.code, 1, both.text);
    assert.match(both.text, /NO PROOF repo\/scripts\/small-words\.cjs/);
    assert.match(both.text, /NOT COUNTED for small-words\.cjs "NEW\.gamma: small-words\.cjs": another line calls its row a guard, which proves no file/);
  }
  // The way out the message names: the guard line in place of the first, and a `none` line for the file.
  const settled = changes(guard, 'none small-words.cjs: it shows only on Windows, where NEW.gamma shows it');
  for (const command of ['check-expectations', 'check-new-rows']) assert.equal((await run(command, settled)).code, 0, command);
  // A row that was known to fail and now passes is a proof as well.
  git('checkout', '-q', '-f', '-B', 'work', base);
  const known = commit({ [CORPUS]: corpus([...OLD, { ...BETA, status: 'known-bad', lane: 'x', added: '2026-12-30' }]) });
  const flipped = await ask('check-new-rows', withRow, changes('NEW.beta: small-words.cjs'), known);
  assert.deepEqual([flipped.code, /proved NEW\.beta on claude/.test(flipped.text)], [0, true], flipped.text);
  assert.equal((await run('check-expectations', changes('NEW.beta: small-words.cjs'), known)).code, 0);
  const nothing = await ask('check-new-rows', fixed, '');
  assert.deepEqual([nothing.code, /no new row to run/.test(nothing.text)], [0, true]);
});

test('a merge train is asked for neither, and a body that only shows a train\'s table is no train', async () => {
  const table = (head, more = 'x |') => `## Merge train\n\n| Member | Reviewed head | Tier | Review |\n|---|---|---|---|\n| #5 | \`${head}\` | RISKY | ${more}\n`;
  const board = (head, pr = 5) => git('merge', '-q', '--no-ff', '-m', `Merge train: board #${pr} at ${head.slice(0, 12)}`, head);
  git('checkout', '-q', '-f', '-B', 'member', base);
  const member = commit(withRow, 'member');
  git('checkout', '-q', '-f', '-B', 'work', base);
  board(member);
  for (const command of ['check-expectations', 'check-new-rows']) {
    const { code, text } = await run(command, table(member));
    assert.equal(code, 0, text);
    assert.match(text, /A merge train: each member/);
  }
  for (const head of [base, 'a'.repeat(40)]) assert.equal((await run('check-expectations', table(head))).code, 1, head);
  assert.equal((await run('check-expectations', `${table(member)}| #6 | \`${base}\` | RISKY | x |\n`)).code, 1, 'one member it does not hold');
  assert.equal((await run('check-expectations', '## Merge train\n\nThis fix once was in a train.\n')).code, 1, 'the heading alone');
  assert.equal((await run('check-expectations', table(member).replace('#5', '#6'))).code, 1, 'boarded under another number');
  // A carried member has no board commit of its own: its head is inside its carrier's.
  const carrier = (git('checkout', '-q', '-f', 'member'), commit({ [READER]: `${BASE[READER]}// more\n` }, 'carrier'));
  const carried = (inside, by = 6) => `${table(inside, `x (carried by #${by}: its head holds #5's) |`)}| #6 | \`${carrier}\` | RISKY | x |\n`;
  git('checkout', '-q', '-f', '-B', 'work', base);
  board(carrier, 6);
  assert.equal((await run('check-expectations', carried(member))).code, 0, 'carried');
  assert.equal((await run('check-expectations', carried(base))).code, 1, 'a carried head its carrier does not hold');
  assert.equal((await run('check-expectations', carried(member, 7))).code, 1, 'carried by one that is not aboard');
  assert.match((await run('check-expectations', carried(member).replace(carrier, 'a'.repeat(40)))).text, /NO PROOF/, 'carried by a head no commit has is asked, not a failed read');
  assert.equal((await run('check-expectations', table(member))).code, 1, 'no board commit and no carrier named');
  // A pull request that lists its own commits, plain or merged by hand, is no train.
  for (const message of [null, 'Merge train', `Merge train: board #5 at ${'b'.repeat(12)}`]) {
    git('checkout', '-q', '-f', '-B', 'work', message ? base : member);
    if (message) git('merge', '-q', '--no-ff', '-m', message, member);
    for (const command of ['check-expectations', 'check-new-rows']) assert.doesNotMatch((await run(command, table(member))).text, /A merge train: each member/, String(message));
  }
});

// A branch is a train only where it holds nothing but its members and what the train tool makes, whatever its commits call
// themselves. The break list of that answer: each thing it lets go, met by one that only looks like it.
test('red-first: a branch with work of its own is asked, whatever train its description lists', async t => {
  const checkout = (name, from) => git('checkout', '-q', '-f', '-B', name, from);
  const table = (members, tail = '') => `## Merge train\n\n| Member | Reviewed head | Tier | Review |\n|---|---|---|---|\n${members.map(([pr, head]) => `| #${pr} | \`${head}\` | RISKY | x |\n`).join('')}${tail}`;
  const merge = (head, message, edit) => {
    git('merge', '-q', '--no-ff', '--no-commit', head);
    if (edit) { fs.mkdirSync(path.dirname(at(edit[0])), { recursive: true }); fs.writeFileSync(at(edit[0]), edit[1]); git('add', '-f', edit[0]); }
    git('commit', '-q', '--allow-empty', '-m', message);
    return git('rev-parse', 'HEAD');
  };
  const board = ([pr, head], edit) => merge(head, `Merge train: board #${pr} at ${head.slice(0, 12)}`, edit);
  const member = (pr, files) => { checkout(`member-${pr}`, base); return [pr, commit(files, `member ${pr}`)]; };
  const five = member(5, { [WORDS]: words(['alpha', 'beta']), [NOTES]: FIX });
  const six = member(6, { 'repo/scripts/small-six.cjs': "'use strict';\n", 'repo/scripts/small-list.cjs': words([]) });
  const bumped = { [VERSION]: json({ version: '1.0.1' }), '.claude-plugin/plugin.json': json({ name: 'small', version: '1.0.1' }), [CHANGELOG]: `# Changelog\n\n## 1.0.1\n\n${FIX}\n${BASE[CHANGELOG].slice('# Changelog\n\n'.length)}`, [NOTES]: null };
  const bump = more => commit({ ...bumped, ...more }, 'Merge train: bump patch for #5');
  checkout('later', base);
  const later = commit({ 'repo/docs/later.md': 'x\n' }, 'main moves on');
  checkout('train', base);
  const boards = [five, six].map(one => board(one));
  const open = boards[1];
  const more = `${BASE[READER]}// by hand\n`;
  let six2, tail;
  const lost = (make, part = `:${READER}`) => {
    const id = make();
    const object = git('rev-parse', `${id}${part}`);
    commit({ [READER]: more });
    const file = at(`.git/objects/${object.slice(0, 2)}/${object.slice(2)}`);
    fs.chmodSync(file, 0o666);
    fs.rmSync(file);
  };
  for (const [why, make, answer, { listed = [five, six], from = base, start = open } = {}] of [
    // What the train tool makes.
    ['its boardings alone', () => {}, 'train'],
    ['its version bump', () => bump(), 'train'],
    ['a bump taken back', () => { bump(); git('revert', '--no-edit', 'HEAD'); }, 'train'],
    ['a member that left', () => git('revert', '--no-edit', '-m', '1', boards[1]), 'train', { listed: [five] }],
    ['a member that left once main was caught up', () => { merge(later, 'Merge train: catch up with main'); git('revert', '--no-edit', '-m', '1', boards[1]); bump(); }, 'train', { listed: [five], from: later }],
    ['a member that boarded again with more', () => { checkout('member-6', six[1]); six2 = [6, commit({ 'repo/scripts/small-six.cjs': '// more\n' }, 'more')]; checkout('train', open); board(six2); }, 'train', { listed: () => [five, six2] }],
    ['a file the train rebuilds', () => board(six, ['README.md', 'rebuilt\n']), 'train', { start: boards[0] }],
    ['the merge that GitHub builds for CI', () => { checkout('ci', later); merge(open, 'Merge it'); }, 'train', { from: later }],
    ['an empty commit', () => commit({}, 'run CI again'), 'train'],
    // A commit of its own: plain, behind a bump, under the words of one, before the boardings, brought in by a merge, and one
    // whose files cannot be read.
    ['a fix on top of an open train', () => commit({ [READER]: more }), /commit [0-9a-f]{7} is no member's/],
    ['a fix behind the bump', () => { bump(); commit({ [READER]: more }); }, /is no member's/],
    ['a fix called a bump', () => commit({ [READER]: more }, 'Merge train: bump patch for #5'), /is no member's/],
    ['a fix called a boarding', () => commit({ [READER]: more }, `Merge train: board #7 at ${five[1].slice(0, 12)}`), /is no member's/],
    ['a fix before the boardings', () => { commit({ [READER]: more }); board(five); board(six); }, /is no member's/, { start: base }],
    ['a branch merged by hand', () => { const [, head] = member(8, { [READER]: more }); checkout('train', open); merge(head, 'Merge branch x'); }, /is no member's/],
    ['a commit whose files cannot be read', () => lost(() => commit({ [READER]: `${BASE[READER]}// lost\n` }, 'Merge train: bump patch for #5')), /commit [0-9a-f]{7} could not be read/],
    ['a fix behind an empty commit', () => { commit({}); commit({ [READER]: more }); }, /is no member's/],
    // A bump with more in it: a file, a line in a stamped file, a new script, and a note that is only changed.
    ['a bump with a fix in it', () => bump({ [READER]: more }), /is no member's/],
    ['a bump with one more line', () => bump({ [VERSION]: json({ version: '1.0.1', more: true }) }), /is no member's/],
    ['a bump with a new file', () => bump({ 'repo/scripts/small-new.cjs': '\n' }), /is no member's/],
    ['a bump that changes a note', () => bump({ [NOTES]: `${FIX}- **More:** x.\n` }), /is no member's/],
    // A merge that changes a file by itself: a boarding, one beside a rebuilt file, a catch-up, and the second of two.
    ['a boarding with a fix in it', () => board(six, [READER, more]), /a merge in it changes repo\/scripts\/small-reader\.cjs by itself/, { start: boards[0] }],
    ['a boarding with a new file', () => board(six, ['repo/scripts/README.md', 'x\n']), /changes repo\/scripts\/README\.md by itself/, { start: boards[0] }],
    ['a boarding whose files cannot be read', () => lost(() => board(six, [READER, `${BASE[READER]}// lost too\n`]), '^{tree}'), /its history could not be read/, { start: boards[0] }],
    ['a catch-up with a fix in it', () => merge(later, 'Merge train: catch up with main', [READER, more]), /changes repo\/scripts\/small-reader\.cjs by itself/, { from: later }],
    ['a fix in the first of two merges', () => { board(six, [READER, more]); merge(later, 'Merge train: catch up with main'); }, /by itself/, { start: boards[0], from: later }],
    // A boarding the description does not list: one more, one in a member's place, and one beside a member that left.
    ['a boarding that is not listed', () => { const seven = member(7, { [READER]: more }); checkout('train', open); board(seven); }, /it does not list #7, which this branch boards/],
    ['a boarding listed only as one that never boarded', () => { const seven = member(7, { [READER]: more }); checkout('train', open); board(seven); tail = `\n### Ejected\n\n| #7 | \`${seven[1]}\` | RISKY | x |\n`; }, /it does not list #7, which/],
    ['a member listed at another head', () => { const again = member(6, { [READER]: more }); checkout('train', open); board(again); }, /it does not list #6, which/],
    ['a boarding that is not listed beside a member that left', () => { const seven = member(7, { [READER]: more }); checkout('train', open); git('revert', '--no-edit', '-m', '1', boards[1]); board(seven); }, /it does not list #7, which/, { listed: [five] }],
    // A member taken out with more: a file, a part only, a commit inside it, and one put back.
    ['a member that left with a fix', () => { git('revert', '--no-commit', '-m', '1', boards[1]); commit({ [READER]: more }, 'Revert "Merge train: board #6"'); }, /is no member's/, { listed: [five] }],
    ['a part of a member taken out', () => commit({ 'repo/scripts/small-six.cjs': null }, 'Revert "Merge train: board #6"'), /is no member's/],
    ['a member put back by hand', () => { git('revert', '--no-edit', '-m', '1', boards[0]); git('revert', '--no-edit', 'HEAD'); }, /is no member's/],
    ['a member of main taken out', () => { merge(later, 'Merge train: catch up with main'); commit({ 'repo/docs/later.md': null }, 'Revert "main moves on"'); }, /is no member's/, { from: later }],
  ]) await t.test(why, async () => {
    checkout('train', start);
    tail = '';
    make();
    const { code, text } = await run('check-expectations', table(typeof listed === 'function' ? listed() : listed, tail), from);
    if (answer === 'train') { assert.equal(code, 0, text); assert.match(text, /A merge train: each member answered/); return; }
    assert.match(text, new RegExp(`The description lists a merge train, but [^\\n]*${answer.source}[^\\n]*, so this is asked like any other pull request\\.`), text);
    assert.doesNotMatch(text, /A merge train: each member/);
    assert.equal(code, 1, text);
    assert.match(text, /NO PROOF repo\/scripts\/small-(?:words|reader)\.cjs/);
  });
  checkout('train', open);
  commit({ [READER]: more });
  assert.match((await run('check-new-rows', table([five, six]))).text, /asked like any other pull request\.\nHook pack: no new row to run/, 'the other command asks the same');
});

// The break list of this change: each place that lets a pull request through, met by one that must still be asked.
test('break list: what must still be asked is asked, and what owes nothing is let go', async t => {
  const move = { [WORDS]: null, 'repo/scripts/small-list.cjs': words(['alpha', 'beta']), [HOOK]: BASE[HOOK].replace('small-words', 'small-list') };
  const twin = { 'repo/scripts/more/small-words.cjs': words(['beta']), [HOOK]: BASE[HOOK].replace("'./small-words.cjs')", "'./small-words.cjs').concat(require('./more/small-words.cjs'))") };
  const bad = { ...BETA, status: 'known-bad', lane: 'x', added: '2026-12-30' };
  const folded = `# Changelog\n\n## 1.0.1\n\n${FIX}\n${BASE[CHANGELOG].slice('# Changelog\n\n'.length)}`;
  const two = { ...BETA, hosts: ['claude', 'codex'] };
  const half = { ...two, status: 'known-bad', known_bad_on: ['codex'], lane: 'x', added: '2026-12-30' };
  const steered = { 'repo/contracts/toolkit-local-bridge/steer.json': json([]), [READER]: `${BASE[READER]}require('node:fs').readFileSync(require('node:path').join(__dirname, '../contracts/toolkit-local-bridge/steer.json'));\n`,
    [SCOPE]: json({ ...JSON.parse(BASE[SCOPE]), data_reads: [{ file: 'repo/contracts/toolkit-local-bridge/steer.json', readers: [READER], reason: 'x' }] }) };
  for (const [why, files, body, owed, before] of [
    // The notes that say "Fixed".
    ['a note that fixes nothing', { ...fixed, [NOTES]: '### Changed\n\n- **Small:** x.\n' }, '', []],
    ['no hook file', { [TOOL]: "'use strict';\n// x\n", [NOTES]: FIX }, '', []],
    ['the notes folded into the changelog by a bump', { [WORDS]: words(['beta']), [CHANGELOG]: folded }, '', ['small-words']],
    ['the notes with Windows line ends', { ...fixed, [NOTES]: FIX.replaceAll('\n', '\r\n') }, '', ['small-words']],
    ['a changed changelog that fixes nothing new', { [WORDS]: words(['beta']), [CHANGELOG]: folded.replace('### Fixed', '### Changed') }, '', []],
    ['"Fixed" behind another section', { ...fixed, [NOTES]: `### Changed\n\n- **x:** y.\n\n${FIX}` }, '', ['small-words']],
    ['a second note that fixes something', { [WORDS]: words(['beta']), [NOTES]: '### Changed\n\n- **Small:** x.\n', 'repo/docs/changelog.d/two.md': FIX }, '', ['small-words']],
    ['a note with a byte-order mark', { ...fixed, [NOTES]: `\uFEFF${FIX}` }, '', ['small-words']],
    ['a note with a title', { ...fixed, [NOTES]: `\uFEFFTitle: Small\n\n${FIX}` }, '', ['small-words']],
    ['a note whose name is beyond ASCII', { [WORDS]: words(['beta']), 'repo/docs/changelog.d/gr\u00f6sse two.md': FIX }, '', ['small-words']],
    ['the notes README', { [WORDS]: words(['beta']), 'repo/docs/changelog.d/README.md': FIX }, '', []],
    ['files the fold does not read as notes', { [WORDS]: words(['beta']), 'repo/docs/changelog.d/small.txt': FIX, 'repo/docs/changelog.d/old/small.md': FIX }, '', []],
    ['a note taken away', { [WORDS]: words(['beta']), [NOTES]: null }, '', [], () => commit({ [NOTES]: FIX })],
    ['a note taken away and folded', { [WORDS]: words(['beta']), [NOTES]: null, [CHANGELOG]: folded }, '', ['small-words'], () => commit({ [NOTES]: FIX })],
    // Which files a hook reaches.
    ['a file moved as it was', { [WORDS]: null, 'repo/scripts/small-list.cjs': BASE[WORDS], [HOOK]: BASE[HOOK].replace('small-words', 'small-list'), [NOTES]: FIX }, '', ['small-hook', 'small-words', 'small-list']],
    ['a data file a hook reads', { 'repo/contracts/toolkit-local-bridge/steer.json': json(['more']), [NOTES]: FIX }, '', ['steer'], () => commit(steered)],
    ['a deleted file', { ...move, [NOTES]: FIX }, '', ['small-hook', 'small-words', 'small-list']],
    ['the hooks file itself', { [HOOKS]: BASE[HOOKS].replace('"Bash"', '"Bash|Monitor"'), [NOTES]: FIX }, '', ['hooks']],
    ['only the version stamp', { [VERSION]: json({ version: '1.0.1' }), [NOTES]: FIX }, '', []],
    ['the version file with more than its stamp', { [VERSION]: json({ version: '1.0.1', more: true }), [NOTES]: FIX }, '', ['version']],
    ['the version stamp beside a fix', { [VERSION]: json({ version: '1.0.1' }), ...fixed }, '', ['small-words']],
    ['the version stamp under another name', { [VERSION]: json({ version: '1.0.0', build: '1.0.1' }), [NOTES]: FIX }, '', ['version']],
    ['a version stamp that is no version', { [VERSION]: json({ version: 'next' }), [NOTES]: FIX }, '', ['version']],
    // The rows that prove, and a file name two files share.
    ['a row that failed on one host only at the base', { ...fixed, [CORPUS]: corpus([...OLD, two]) }, changes('NEW.beta: small-words.cjs'), ['small-words'], () => commit({ [CORPUS]: corpus([...OLD, half]) })],
    ['a new row that is known to fail on one of its hosts', { ...fixed, [CORPUS]: corpus([...OLD, half]) }, changes('NEW.beta: small-words.cjs'), []],
    ['a new row that is known to fail here too', { ...fixed, [CORPUS]: corpus([...OLD, bad]) }, changes('NEW.beta: small-words.cjs'), ['small-words']],
    ['two files of one name, named by it', { ...twin, ...withRow }, changes('NEW.beta: small-words.cjs, small-hook.cjs'), ['small-words', 'more/small-words']],
  ]) await t.test(why, async () => {
    git('checkout', '-q', '-f', '-B', 'work', base);
    const { code, text } = await ask('check-expectations', files, body, before ? before() : base);
    const named = [...text.matchAll(/^NO PROOF (?:repo\/scripts\/|\.claude-plugin\/hooks\/|repo\/contracts\/toolkit-local-bridge\/)([^:]+)\.(?:cjs|json):/gm)].map(match => match[1]).sort();
    assert.deepEqual([named, code], [[...owed].sort(), owed.length ? 1 : 0], text);
  });
});

// The other half of the break list: which files a body's lines answer for. `WORDS` and `READER` owe a line each.
test('break list: a line answers only for the files it names, with a new row or a reason', () => {
  const twins = [WORDS, 'repo/scripts/more/small-words.cjs'];
  for (const [why, body, covered, files = [WORDS, READER]] of [
    ['the line outside the heading', 'none small-words.cjs: x', []],
    ['the line below the next heading', `${changes()}\nnone small-words.cjs: x`, []],
    ['no reason', changes('none small-words.cjs:', 'none small-words.cjs'), []],
    ['the printed blank left in', changes('none small-words.cjs: <why no hook answer changed>'), []],
    ['a reason of stops only', changes('none small-words.cjs: ...', 'none small-reader.cjs: -'), []],
    ['"none" for everything', changes('none *: no answer changed', 'none: no answer changed', 'none all files: x', 'none *.cjs: x'), []],
    ['a longer name', changes('none old-small-words.cjs, small-words.cjs.txt, scripts/small-words.cjs: x'), []],
    ['a file only in the reason', changes('none small-reader.cjs: small-words.cjs calls it'), [READER]],
    ['a row that is not new', changes('OLD.alpha: small-words.cjs'), []],
    ['a new row behind an old one', changes('OLD.alpha NEW.beta: small-words.cjs'), []],
    ['a guard row', changes('NEW.beta: small-words.cjs, guard: beta', 'NEW.beta: guard: small-words.cjs'), []],
    ['a row with no file', changes('NEW.beta:', 'NEW.beta: it is fixed'), []],
    ['another heading of that name in a sentence', '## WHY\n\nPack changes\n\nnone small-words.cjs: x\n', []],
    ['a row line', changes('- `NEW.beta`: small-words.cjs and repo/scripts/small-reader.cjs.'), [WORDS, READER]],
    ['a body with Windows line ends', changes('* None `small-words.cjs`: x').replaceAll('\n', '\r\n'), [WORDS]],
    ['a name two files share', changes('none small-words.cjs: x'), [], twins],
    ['one path of two', changes(`none ${twins[1]}: x`), [twins[1]], twins],
    ['a line below a smaller heading', changes('### More', 'none small-words.cjs: x'), []],
    ['a second heading of that name', `${changes('none small-reader.cjs: x')}\n## Pack changes\n\nnone small-words.cjs: x\n`, [READER]],
    ['the paths of both', changes(`none ${twins.join(', ')}: x`), twins, twins],
    // One row on two lines: a guard proves no file, whatever its other lines say.
    ['a guard line behind the proof', changes('NEW.beta: small-words.cjs', 'NEW.beta: guard: x'), []],
    ['a guard line before the proof', changes('NEW.beta: guard: x', 'NEW.beta: small-words.cjs'), []],
    ['a guard line between two proofs', changes('NEW.beta: small-words.cjs', 'NEW.beta: guard: x', 'NEW.beta: small-reader.cjs'), []],
    ['a guard in another spelling', changes('NEW.beta: small-words.cjs', '- `NEW.beta` : GUARD: x'), []],
    ['a guard for another new row', changes('NEW.beta: small-words.cjs', 'NEW.gamma: guard: x'), [WORDS]],
    ['a guard for a row that is not in the pack', changes('NEW.beta: small-words.cjs', 'NEW.gone: guard: x'), [WORDS]],
    ['a guard for an old row', changes('NEW.beta: small-words.cjs', 'OLD.alpha: guard: x'), [WORDS]],
    ['a row id in small letters', changes('NEW.beta: small-words.cjs', 'new.beta: guard: x'), [WORDS]],
    ['the same proof twice', changes('NEW.beta: small-words.cjs', 'NEW.beta: small-words.cjs'), [WORDS]],
    ['two files on one line, one proved by another row', changes('NEW.beta: small-words.cjs, small-reader.cjs', 'NEW.beta: guard: x', 'NEW.gamma: small-reader.cjs'), [READER]],
    ['a guarded row named in a `none` line', changes('NEW.beta: guard: x', 'none small-words.cjs: only Windows shows it, by NEW.beta'), [WORDS]],
    ['a guarded row before the colon of a `none` line', changes('NEW.beta: guard: x', 'none NEW.beta, small-words.cjs: only Windows shows it'), [WORDS]],
    ['a guard outside the heading', `${changes('NEW.beta: small-words.cjs')}\nNEW.beta: guard: x\n`, [WORDS]],
    ['a proof with the word guard and nothing behind it', changes('NEW.beta: small-words.cjs guard:'), []],
    // Ways to write a line: SHAPES and FILE_SHAPES hold the others.
    ['two lines for one', changes('none', 'small-words.cjs: x'), []],
    ['a reason of numbers', changes('none small-words.cjs: 123'), []],
    ['a reason of two blanks', changes('none small-words.cjs: <why> <what>'), []],
    ['a folder', changes('none repo/scripts/: x'), []],
    ['a star as the list mark', changes('* none small-words.cjs: x'), [WORDS]],
    ['a line pushed in', changes('    - none small-words.cjs: x'), [WORDS]],
    ['a reason in another script', changes('none small-words.cjs: \u4ec5\u753b\u9762'), [WORDS]],
    ['a blank beside words', changes('none small-words.cjs: <page> only a page reads it'), [WORDS]],
    ['a colon in the reason', changes('none small-words.cjs: a page: no hook'), [WORDS]],
    ['brackets round the files', changes('none (small-words.cjs; small-reader.cjs): x'), [WORDS, READER]],
    ['a file named twice', changes('none small-words.cjs, small-words.cjs: x'), [WORDS]],
    ['a heading with a colon', changes('none small-words.cjs: x').replace('Pack changes', 'Pack changes:'), []],
    ['a heading with closing signs', changes('none small-words.cjs: x').replace('Pack changes', 'Pack changes ##'), []],
    ['a heading in bold', changes('none small-words.cjs: x').replace('## Pack changes', '**Pack changes**'), []],
    ['a heading in small letters', changes('none small-words.cjs: x').replace('Pack changes', 'pack changes'), [WORDS]],
    ['no body', undefined, []],
  ]) assert.deepEqual([...answersOf(body, files, new Set(['NEW.beta', 'NEW.gamma'])).covered], covered, why);
  const guards = (...lines) => [...answersOf(changes(...lines), [], new Set(['NEW.beta'])).guards];
  assert.deepEqual(guards('NEW.beta: guard: `beta` still runs'), [['NEW.beta', '`beta` still runs']]);
  for (const line of ['NEW.beta: guard: <what it guards>', 'NEW.beta: guard: ...', 'NEW.beta: guard:', 'NEW.beta: guard', 'OLD.alpha: guard: x', 'NEW.beta, NEW.gamma: guard: x', 'NEW.beta: safeguard: x']) assert.deepEqual(guards(line), [], line);
  // A refusal says nothing of a line that is not about an owed file.
  const why = (body, files = [WORDS]) => answersOf(body, files, new Set(['NEW.beta'])).why.join('');
  for (const body of [changes(), changes('none small-reader.cjs: ...', 'OLD.alpha: its words changed'), `${changes()}\n- **Built on:** small-words.cjs\n`, changes('OLD.alpha: small-words.cjs', 'none small-words.cjs: x')]) assert.equal(why(body), '', body);
  // Reading time grows with the body, never with its square.
  // GitHub takes a body of 65,536 characters. A line that ends in a sign the dot does not match once made one read start
  // again at each `guard:`, for about a second; a whole body now takes a few hundredths.
  const took = text => { const from = process.hrtime.bigint(); const said = answersOf(text, [WORDS], new Set(['NEW.beta'])); said.whyNoGuard(['NEW.beta']); said.whyUnexplained(['OLD.alpha']); explainedRows(text); return Number(process.hrtime.bigint() - from) / 1e6; };
  for (const part of ['**', '. ', 'a.', '_', '1. ', '> ', 'none a ', 'NEW.beta: guard:', 'guard: \t', 'guard: ', '`(,;. ', '- none x: \n', '<', '<a', '!', '-', ' \t', '#', '\n', 'a:\n']) for (const start of ['', 'none small-words.cjs: a', 'NEW.beta: guard: a', 'NEW.beta: ', 'A']) for (const end of ['b', '\rx', '\u2028x', '\u00a0', ':']) {
    const body = `## Pack changes\n${start}`;
    const whole = `${body}${part.repeat(Math.floor((65_536 - body.length - end.length) / part.length))}${end}`;
    let ms = took(whole);
    for (let again = 0; again < 4 && ms >= 400; again += 1) ms = took(whole);
    assert.ok(ms < 400, `${JSON.stringify([start, part, end])} took ${Math.round(ms)} ms`);
  }
});

// Every shape of a line, with '' where it counts and else the reason that both commands print. A shape is written for each of
// the three things a line answers for: a file (`none <file>: <why>`), a guard (`<new row>: guard: <what>`) and a changed row
// (`<row>: <why>`).
const [UNDER, COLON, REASON, ROW, ALONE, NAME, BEFORE] = [/only lines under the first "## Pack changes" heading count/, /it has no colon behind its files or its row/, /it gives no reason/, /no one new row stands before the colon/,
  /that row does not stand first and alone before the colon/, /it does not hold the file as a word of its own/, /a `none` line names its files before its colon/];
const starts = sign => new RegExp(`it starts with ${JSON.stringify(JSON.stringify(sign)).slice(1, -1).replace(/[[|]/g, '\\$&')}: before its first word`);
const all = answer => [answer, answer, answer];
const SHAPES = [
  ['plain', (head, tail) => `${head}: ${tail}`, all('')],
  ['a dash as the list sign', (head, tail) => `- ${head}: ${tail}`, all('')],
  ['a star as the list sign', (head, tail) => `* ${head}: ${tail}`, all('')],
  ['a plus as the list sign', (head, tail) => `+ ${head}: ${tail}`, all('')],
  ['numbered', (head, tail) => `1. ${head}: ${tail}`, all('')],
  ['numbered with a bracket', (head, tail) => `12) ${head}: ${tail}`, all('')],
  ['pushed in', (head, tail) => `    - ${head}: ${tail}`, all('')],
  ['a bold label', (head, tail) => `- **${head}:** ${tail}`, all('')],
  ['a bold label, its colon outside', (head, tail) => `- **${head}**: ${tail}`, all('')],
  ['bold as a whole', (head, tail) => `**${head}: ${tail}**`, all('')],
  ['a label in code marks', (head, tail) => `\`${head}\`: ${tail}`, all('')],
  ['a label in bold and code marks', (head, tail) => `- **\`${head}\`:** ${tail}`, all('')],
  ['quoted', (head, tail) => `> ${head}: ${tail}`, all(starts('>'))],
  ['a table row', (head, tail) => `| ${head}: ${tail} |`, all(starts('|'))],
  ['hidden', (head, tail) => `<!-- ${head}: ${tail} -->`, all(starts('<!--'))],
  ['a box to tick', (head, tail) => `- [ ] ${head}: ${tail}`, all(starts('[ ]'))],
  ['quotes round the label', (head, tail) => `"${head}": ${tail}`, all(starts('"'))],
  ['words before it', (head, tail) => `Here ${head}: ${tail}`, [ROW, ROW, ALONE]],
  ['a dash for the colon', (head, tail) => `${head} - ${tail}`, [COLON, ROW, '']],
  ['nothing for the colon', (head, tail) => `${head} ${tail}`, [COLON, ROW, COLON]],
  ['a second row beside it', (head, tail) => `${head}, NEW.gamma: ${tail}`, ['', ROW, ALONE]],
  ['small letters', (head, tail) => `${head.toLowerCase()}: ${tail}`, ['', ROW, ALONE]],
];
// The shapes only a line about files has.
const FILE_SHAPES = [
  ['no colon and no reason', 'none small-words.cjs', COLON], ['no reason', 'none small-words.cjs:', REASON], ['a reason of numbers', 'none small-words.cjs: 123', REASON], ['a reason of stops', 'none small-words.cjs: ...', REASON],
  ['the printed blank', 'none small-words.cjs: <why> <what>', REASON], ['a bold `none`', '- **none** small-words.cjs: a page only', ''], ['a bold file', '- none **small-words.cjs**: a page only', ''],
  ['the file first', '- small-words.cjs: none, a page only', ROW], ['the file first in bold', '- **small-words.cjs:** none, a page only', ROW], ['the file behind the colon', 'None owed: small-words.cjs is only read by a page', BEFORE],
  ['a comma behind `none`', 'none, small-words.cjs: a page only', ''], ['a word behind `none`', 'none for small-words.cjs: a page only', ''], ['a new row', 'NEW.beta: small-words.cjs', ''], ['a new row in bold', '- **NEW.beta:** small-words.cjs', ''],
  ['an old row', 'OLD.alpha: small-words.cjs', ROW], ['two rows', 'NEW.beta, NEW.gamma: small-words.cjs', ROW], ['two rows and a word', 'NEW.beta and NEW.gamma: small-words.cjs', ROW], ['a row with a dash', 'NEW.beta - small-words.cjs', COLON],
  ['a guard', 'NEW.beta: guard: small-words.cjs', /a guard proves no file/], ['a path with Windows signs', 'none repo\\scripts\\small-words.cjs: x', NAME], ['a path from here', 'none ./repo/scripts/small-words.cjs: x', NAME],
  ['a link', 'none [small-words.cjs](https://example.com/small-words.cjs): x', NAME], ['no ending', 'none small-words: x', NAME], ['a capital', 'none Small-words.cjs: x', NAME], ['a question mark', 'none small-words.cjs?: x', NAME],
  ['quotes', 'none "small-words.cjs": x', NAME], ['a list with strokes', 'none small-words.cjs/small-tool.cjs: x', NAME], ['a list with plus signs', 'none small-words.cjs+small-tool.cjs: x', NAME], ['slanted', 'none _small-words.cjs_: x', NAME],
  ['a row and no ending', 'NEW.beta: small-words', NAME], ['a row and a link', 'NEW.beta: [small-words.cjs](https://example.com)', NAME], ['a sentence', 'See small-words.cjs for more', COLON],
];
const ROWS = new Set(['NEW.beta', 'NEW.gamma']);
// What a body says for each of the three: whether it counts, and the reasons given.
const KINDS = [
  ['none small-words.cjs', 'a page only', body => { const said = answersOf(body, [WORDS], ROWS); return [said.covered.has(WORDS), said.why.join('')]; }],
  ['NEW.beta', 'guard: beta still runs', body => { const said = answersOf(body, [], ROWS); return [said.guards.has('NEW.beta'), said.whyNoGuard(said.guards.has('NEW.beta') ? [] : ['NEW.beta']).join('')]; }],
  ['OLD.alpha', 'its words changed', body => { const has = explainedRows(body).has('OLD.alpha'); return [has, answersOf(body, [], ROWS).whyUnexplained(has ? [] : ['OLD.alpha']).join('')]; }],
];
test('red-first: each shape of a line counts, or is named with its true reason, for a file, a guard and a changed row alike', () => {
  const judge = (ask, body, answer, why) => {
    const [counts, said] = ask(body);
    assert.equal(counts, answer === '', `${why}: ${body}`);
    if (answer === '') assert.equal(said, '', why); else { assert.match(said, answer, why); assert.equal(said.split('\n').length, 2, `${why}: one line, one reason\n${said}`); }
  };
  for (const [kind, [head, tail, ask]] of KINDS.entries()) {
    for (const [why, shape, answers] of SHAPES) judge(ask, changes(shape(head, tail)), answers[kind], `${why}, ${head}`);
    // A right line in the wrong place, bold too.
    for (const line of [`${head}: ${tail}`, `- **${head}:** ${tail}`]) for (const body of [`${changes()}\n## Pack changes\n\n${line}\n`, `${changes()}\n${line}\n`, changes('### More', line), changes(line).replace('Pack changes', 'Pack changes:'), changes(line).replace('## Pack changes', '**Pack changes**')]) judge(ask, body, UNDER, line);
  }
  for (const [why, line, answer] of FILE_SHAPES) judge(KINDS[0][2], changes(line), answer, why);
  for (const [line, answer] of [['NEW.beta: guard:', REASON], ['NEW.beta: guard: <what it guards>', REASON], ['NEW.beta: guard', /a guard reads `<row id>: guard: <what it guards>`/], ['NEW.beta: small-words.cjs, a guard', /a guard reads/], ['NEW.beta: safeguard: x', /a guard reads/], ['NEW.beta guards it', COLON], ['none NEW.beta: guard: x', /a `none` line is no guard/], ['NEW.gamma: small-words.cjs, as the guard NEW.beta', ALONE]]) judge(KINDS[1][2], changes(line), answer, line);
  for (const [line, answer] of [['OLD.alpha:', REASON], ['OLD.alpha', COLON], ['- **OLD.alpha:**', REASON], ['1. OLD.alpha', COLON], ['OLD.alpha: ', REASON], ['(OLD.alpha): x', ALONE], ['none OLD.alpha: x', ALONE], ['NEW.beta: it takes the place of OLD.alpha', ALONE]]) judge(KINDS[2][2], changes(line), answer, line);
  // A line that counts for one file and names another that is still owed says so of that one alone.
  const both = line => answersOf(changes(line), [WORDS, READER], ROWS).why.join('');
  assert.match(both('none small-reader.cjs, small-words: x'), /^NOT COUNTED for small-words\.cjs "none small-reader\.cjs, small-words: x": it does not hold the file as a word of its own[^\n]*\n$/);
  assert.match(both('none small-reader.cjs: small-words.cjs calls it'), /^NOT COUNTED for small-words\.cjs [^\n]*: a `none` line names its files before its colon\n$/);
  // A line without a letter names nothing, so it counts for nothing and gets no message.
  for (const line of ['12: 34', '- ...', '** **', '1. : 2']) { const said = answersOf(changes(line), [WORDS], ROWS); assert.deepEqual([said.covered.size, said.guards.size, said.why, said.whyNoGuard(['NEW.beta']), said.whyUnexplained(['OLD.alpha'])], [0, 0, [], [], []], line); }
  // Nothing is said where nobody asked: a line about another file, a proof line with no word of a guard, a row outside that was explained elsewhere.
  assert.equal(both('NEW.beta: small-words.cjs, small-reader.cjs'), '');
  for (const line of ['NEW.beta: small-words.cjs', 'NEW.beta: small-guard.cjs', 'NEW.beta: guard.cjs', 'NEW.gamma: guard: NEW.beta still runs']) assert.deepEqual(answersOf(changes(line), [], ROWS).whyNoGuard(['NEW.beta']), [], line);
  assert.deepEqual(answersOf(`OLD.alpha is a row\n${changes('OLD.alphabet: x')}`, [], ROWS).whyUnexplained(['OLD.alpha']), []);
});

test('red-first: both commands print those reasons, for a guard line and for a changed row under a second heading too', async () => {
  const gamma = { ...fixed, [CORPUS]: corpus([...OLD, row('NEW.gamma', 'gamma', 'allow')]) };
  const second = line => `${changes()}\n## Pack changes\n\n${line}\n`;
  for (const [body, words] of [[second('NEW.gamma: guard: x'), UNDER], [changes('> NEW.gamma: guard: x'), starts('>')]]) {
    const { code, text } = await ask('check-new-rows', gamma, body);
    assert.equal(code, 1, text);
    assert.match(text, words);
  }
  assert.equal((await run('check-new-rows', changes('- **NEW.gamma:** guard: gamma still runs'))).code, 0, 'a bold guard line');
  const changed = { [CORPUS]: corpus([{ ...OLD[0], note: 'x' }]) };
  for (const [body, words] of [[second('OLD.alpha: x'), UNDER], [changes('| OLD.alpha: x |'), starts('|')]]) {
    const { code, text } = await ask('check-expectations', changed, body);
    assert.equal(code, 1, text);
    assert.match(text, /^UNEXPLAINED OLD\.alpha: note changed$/m);
    assert.match(text, words);
  }
  assert.equal((await run('check-expectations', changes('- **OLD.alpha:** x'))).code, 0, 'a bold line for a changed row');
  assert.equal((await ask('check-expectations', fixed, changes('- **none small-words.cjs:** a page only'))).code, 0, 'a bold `none` line');
});

test('the reasons for `none` stand in the pack\'s README, and the refusal, the note README and the gate rule point there', () => {
  const text = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const [list, ...more] = text('repo/tests/hook-pack/README.md').split('\n').filter(line => line.startsWith('- **The reasons for `none`:**'));
  assert.ok(list && !more.length, 'the README holds the reasons once');
  for (const reason of [/no hook answer changed/, /shows only where CI runs no new rows[^,]*and the named row shows it/, /no pack fixture can hold the changed answer and the named test shows it/, /a hang or a time-out and the named test starts the real hook/]) assert.match(list, reason);
  assert.match(text('repo/docs/changelog.d/README.md'), /`### Fixed` section[^\n]*tests\/hook-pack\/README\.md[^\n]*the reasons for `none`/);
  assert.match(text('repo/contracts/agent-rules/gate-rules.md'), /\(`repo\/tests\/hook-pack\/README\.md`\)[^\n]*a `none` line with a reason that README lists/);
});

// The scripts Codex starts on Windows stand in no hooks file here: setup writes them into the installed copy. They are asked
// for from the list setup itself writes, run here from a second checkout that holds the real setup.
test('red-first: a Windows script that setup starts as a hook owes a row or a reason, at either end', async t => {
  const SETUP = 'repo/scripts/setup-codex-toolkit-plugin.cjs';
  const CODEX_HOOKS = '.codex-plugin/hooks/hooks.json';
  const real = rel => fs.readFileSync(path.join(ROOT, ...rel.split('/')), 'utf8');
  const copy = path.join(root, 'windows');
  const inCopy = rel => path.join(copy, ...rel.split('/'));
  const there = (...args) => { const ran = spawnSync('git', ['-C', copy, '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8', windowsHide: true }); assert.equal(ran.status, 0, ran.stderr); return ran.stdout.trim(); };
  const put = files => {
    for (const [rel, text] of Object.entries(files)) { if (text === null) { fs.rmSync(inCopy(rel)); continue; } fs.mkdirSync(path.dirname(inCopy(rel)), { recursive: true }); fs.writeFileSync(inCopy(rel), text); }
    there('add', '-A', '-f', '.');
    there('commit', '-q', '--allow-empty', '-m', 'change');
    return there('rev-parse', 'HEAD');
  };
  git('worktree', 'add', '-q', '-f', '--detach', copy, base);
  for (const folder of ['repo/scripts', 'repo/contracts', 'skills']) fs.cpSync(path.join(ROOT, folder), inCopy(folder), { recursive: true });
  fs.cpSync(at('repo/tests'), inCopy('repo/tests'), { recursive: true });
  const start = put({ ...BASE, [CODEX_HOOKS]: real(CODEX_HOOKS), 'repo/scripts/small-other.ps1': 'exit 0\n' });
  const launchers = fs.readdirSync(path.join(ROOT, 'repo/scripts')).filter(name => /^toolkit-.*\.ps1$/.test(name)).map(name => `repo/scripts/${name}`);
  assert.ok(launchers.length >= 3, 'the scripts setup starts on Windows');
  const stop = 'repo/scripts/toolkit-programme-checkpoint-hook.ps1';
  const setupWith = (from, to) => { const text = real(SETUP); assert.ok(text.includes(from), from); return text.replace(from, to); };
  const moved = setupWith(`'${stop}'`, "'repo/scripts/toolkit-fourth.ps1'");
  const broken = setupWith('function renderInstalledWindowsHooks(hooks, powershellPath) {', "function renderInstalledWindowsHooks() { throw new Error('no list here');");
  const touched = rel => ({ [rel]: `${fs.existsSync(path.join(ROOT, rel)) ? real(rel) : ''}# changed\n` });
  const note = { [NOTES]: FIX };
  for (const [why, files, owed, { before, body = '', says } = {}] of [
    ['each script setup starts today', Object.assign({}, note, ...launchers.map(touched)), launchers],
    ['one line that names them', Object.assign({}, note, ...launchers.map(touched)), [], { body: changes(`none ${launchers.map(rel => path.posix.basename(rel)).join(', ')}: a row runs on Linux only, and OLD.alpha shows it`) }],
    ['a script nothing starts', { ...note, ...touched('repo/scripts/small-other.ps1') }, []],
    ['one whose name ends in capitals', { ...note, [SETUP]: setupWith(`'${stop}'`, "'repo/scripts/toolkit-fourth.PS1'"), 'repo/scripts/toolkit-fourth.PS1': 'exit 0\n' }, ['repo/scripts/toolkit-fourth.PS1']],
    ['a script nothing starts beside one that is started', { ...note, ...touched('repo/scripts/small-other.ps1'), ...touched(stop) }, [stop]],
    ['a fourth that setup starts from now on', { ...note, [SETUP]: moved, 'repo/scripts/toolkit-fourth.ps1': 'exit 0\n' }, ['repo/scripts/toolkit-fourth.ps1']],
    ['one that only the base starts', { ...note, [SETUP]: moved, [stop]: null, 'repo/scripts/toolkit-fourth.ps1': 'exit 0\n' }, [stop, 'repo/scripts/toolkit-fourth.ps1']],
    ['a base whose setup gives no list', { ...note, [SETUP]: real(SETUP), ...touched('repo/scripts/small-other.ps1') }, ['repo/scripts/small-other.ps1'], { before: { [SETUP]: broken }, says: /could not be read \(no list here\), so each changed Windows script counts as one/ }],
    ['a base with no hooks for Codex', { ...note, [CODEX_HOOKS]: real(CODEX_HOOKS), ...touched('repo/scripts/small-other.ps1') }, ['repo/scripts/small-other.ps1'], { before: { [CODEX_HOOKS]: null }, says: /could not be read \(/ }],
    ['a head whose setup gives no list', { ...note, [SETUP]: broken, ...touched(stop) }, 'fails', { says: /no list here/ }],
  ]) await t.test(why, () => {
    there('checkout', '-q', '-f', '--detach', start);
    const from = before ? put(before) : start;
    put(files);
    const bodyFile = path.join(root, 'windows-body.md');
    fs.writeFileSync(bodyFile, body);
    const ran = spawnSync(process.execPath, [inCopy('repo/scripts/toolkit-hook-pack.cjs'), 'check-expectations', '--base', from, '--body-file', bodyFile], { cwd: copy, encoding: 'utf8', windowsHide: true });
    const text = ran.stdout + ran.stderr;
    if (says) assert.match(text, says);
    if (owed === 'fails') { assert.notEqual(ran.status, 0, text); return; }
    assert.deepEqual([...text.matchAll(/^NO PROOF (\S+\.ps1): a hook reaches it \(setup -> \S+\)$/gim)].map(match => match[1]).sort(), [...owed].sort(), text);
    assert.equal(ran.status, owed.length ? 1 : 0, text);
  });
});

test('what could not be read is said, never passed', async () => {
  const lost = await ask('check-expectations', { ...fixed, [SCOPE]: null }, changes('none small-words.cjs: x'));
  assert.equal(lost.code, 1);
  assert.match(lost.text, /hook-scope\.json is missing at [0-9a-f]{7}, so which files a hook reaches is unknown/);
  const broken = await ask('check-expectations', { ...fixed, [HOOK]: `${BASE[HOOK]}require('./gone.cjs');\n` }, changes('none small-words.cjs, small-hook.cjs: x'));
  assert.equal(broken.code, 1, broken.text);
  assert.match(broken.text, /gone\.cjs/);
  // A base this graph cannot follow owes a line for the file it stopped at, whether or not that file changed.
  git('checkout', '-q', '-f', '-B', 'work', base);
  const loose = commit({ [READER]: `${BASE[READER]}require(process.env.SMALL_EXTRA || './small-words.cjs');\n` });
  const stricter = await ask('check-expectations', { ...fixed, [READER]: BASE[READER] }, changes('none small-words.cjs: x'), loose);
  assert.equal(stricter.code, 1);
  assert.match(stricter.text, /The hooks at [0-9a-f]{7} cannot be followed \([^\n]*small-reader\.cjs/);
  assert.match(stricter.text, /NO PROOF repo\/scripts\/small-reader\.cjs/);
  git('checkout', '-q', '-f', '-B', 'work', base);
  const more = commit({ 'repo/scripts/small-more.cjs': "require(process.env.SMALL_EXTRA || './small-words.cjs');\n", [HOOK]: `${BASE[HOOK]}require('./small-more.cjs');\n` });
  const dropped = { ...fixed, [HOOK]: BASE[HOOK] };
  const quiet = await ask('check-expectations', dropped, changes('none small-words.cjs, small-hook.cjs: x'), more);
  assert.equal(quiet.code, 1, quiet.text);
  assert.match(quiet.text, /NO PROOF repo\/scripts\/small-more\.cjs/);
  assert.equal((await run('check-expectations', changes('none small-words.cjs, small-hook.cjs, small-more.cjs: x'), more)).code, 0);
  // Each other way a base cannot be followed: the file it stops at is owed, and one line that names it settles that.
  for (const [why, broken, stop] of [
    ['a loaded file that is missing', { [READER]: `${BASE[READER]}require('./small-gone.cjs');\n` }, 'small-reader.cjs'],
    ['a scope file that is no JSON', { [SCOPE]: '{' }, 'hook-scope.json'],
    ['a scope file with no list of hooks files', { [SCOPE]: json({ schema: 'toolkit-hook-scope/v1' }) }, 'hook-scope.json'],
    ['a hooks file that is missing', { [SCOPE]: BASE[SCOPE].replace(HOOKS, 'repo/small-hooks.json') }, 'small-hooks.json'],
    ['a hooks file that is no JSON', { [HOOKS]: '{' }, 'hooks.json'],
    ['a load by a made-up name', { [TOOL]: 'require(process.env.SMALL_EXTRA);\n', [HOOK]: `${BASE[HOOK]}require('./small-tool.cjs');\n` }, 'small-tool.cjs'],
  ]) {
    git('checkout', '-q', '-f', '-B', 'work', base);
    const from = commit(broken);
    const whole = Object.fromEntries(Object.keys(broken).map(rel => [rel, BASE[rel]]));
    const asked = await ask('check-expectations', { ...whole, ...fixed }, '', from);
    assert.equal(asked.code, 1, why);
    assert.match(asked.text, new RegExp(`cannot be followed \\([^\\n]*name ${stop.replace('.', '\\.')} in a line too`), why);
    const names = [...asked.text.matchAll(/^NO PROOF (\S+):/gm)].map(match => path.posix.basename(match[1]));
    assert.ok(names.includes(stop) && names.includes('small-words.cjs'), `${why}: ${names}`);
    assert.equal((await run('check-expectations', changes(`none ${names.join(', ')}: x`), from)).code, 0, why);
  }
  for (const command of ['check-expectations', 'check-new-rows']) {
    const { code, text } = await run(command, '', 'f'.repeat(40));
    assert.notEqual(code, 0);
    assert.match(text, /f{40} is not a commit in this checkout/);
  }
});

// The two answers that ask nothing, no base commit and no pull request, are given for nothing that only looks like them.
test('break list: a base or a body that is not there asks nothing only where there is none', async () => {
  await ask('check-expectations', fixed, '');
  const said = async (args, environment = {}) => {
    const names = ['GITHUB_EVENT_NAME', 'PR_BODY', 'DIFF_BASE'];
    const before = names.map(name => process.env[name]);
    const put = values => names.forEach((name, at) => { if (values[at] === undefined) delete process.env[name]; else process.env[name] = values[at]; });
    put(names.map(name => environment[name]));
    let text = '';
    try { return [await pack.main(['check-expectations', ...args], { write(chunk) { text += chunk; } }), text]; } catch (error) { return ['threw', error.message]; } finally { put(before); }
  };
  const pull = { GITHUB_EVENT_NAME: 'pull_request' };
  for (const [why, args, environment] of [
    ['no body at all', ['--base', base], pull],
    ['a body with no line', ['--base', base], { ...pull, PR_BODY: '## WHY\n\nx' }],
    ['the base from the environment', [], { ...pull, DIFF_BASE: base }],
    ['a body file outside a pull request', ['--base', base, '--body-file', path.join(root, 'body.md')], {}],
    ['a body file that is not there', ['--base', base, '--body-file', path.join(root, 'gone.md')], pull],
    ['a base that is no commit', ['--base', 'nope'], pull],
    ['a base of noughts and more', ['--base', `${'0'.repeat(39)}1`], pull],
    ['no base named, and no main to find it by', [], pull],
  ]) assert.notEqual((await said(args, environment))[0], 0, why);
  for (const [args, environment, words] of [[['--base', '0'.repeat(40)], pull, /a new branch/], [['--base', base], { GITHUB_EVENT_NAME: 'push' }, /Outside a pull request no fix is asked/]]) {
    const [code, text] = await said(args, environment);
    assert.equal(code, 0, text);
    assert.match(text, words);
  }
});

test('CI runs both commands on Linux, on the base its merge was built on and with the pull request body', () => {
  const workflow = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'validate.yml'), 'utf8').replaceAll('\r\n', '\n');
  const gate = workflow.slice(workflow.indexOf('\n  gate:\n'), workflow.indexOf('\n  validate:\n'));
  assert.match(gate, /runs-on: ubuntu-latest/);
  const step = gate.slice(gate.indexOf('- name: Run validation'));
  for (const line of ["DIFF_BASE: ${{ github.event_name == 'pull_request' && 'HEAD^1' || github.event.before }}", 'PR_BODY: ${{ github.event.pull_request.body }}', 'node repo/scripts/toolkit-hook-pack.cjs check-expectations', 'node repo/scripts/toolkit-hook-pack.cjs check-new-rows']) assert.ok(step.includes(`\n          ${line}\n`), line);
});
