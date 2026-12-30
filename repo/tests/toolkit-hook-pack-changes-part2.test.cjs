'use strict';

// What a pull request owes the hook pack, second part: which branches are merge trains, and the scripts setup starts on Windows.
// The first part is toolkit-hook-pack-changes.test.cjs.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const {
  BASE, CHANGELOG, FIX, NOTES, READER, ROOT, VERSION, WORDS, at, base, changes, commit, git, json, root, run, withRow,
  words,
} = require('./support/hook-pack-small-repo.cjs');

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
