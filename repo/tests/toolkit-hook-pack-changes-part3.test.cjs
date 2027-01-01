'use strict';

// What a pull request owes the hook pack, third part: what is let go and what is still asked, for a train's table, for notes and
// files, and for the scripts setup starts on Windows. The first part is toolkit-hook-pack-changes.test.cjs.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const {
  BASE, BETA, CHANGELOG, CORPUS, FIX, HOOK, HOOKS, NOTES, OLD, READER, ROOT, SCOPE, TOOL, VERSION, WORDS, ask, at, base,
  changes, commit, corpus, fixed, git, json, root, run, withRow, words,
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

// A member may come aboard without an answer: its checks ran before a command was there, or its description changed since. The train says so, and stays green.
test('red-first: a merge train names each member that did not answer for its fixes or its new rows', async t => {
  const board = ([pr, head]) => git('merge', '-q', '--no-ff', '-m', `Merge train: board #${pr} at ${head.slice(0, 12)}`, head); const table = (...members) => `## Merge train\n\n| Member | Reviewed head | Tier | Review |\n|---|---|---|---|\n${members.map(([pr, head, by]) => `| #${pr} | \`${head}\` | RISKY | x${by ? ` (carried by #${by}: its head holds #${pr}'s)` : ''} |\n`).join('')}`;
  const member = (pr, files, from = base) => { git('checkout', '-q', '-f', '-B', `told-${pr}`, from); return [pr, commit(files, `told ${pr}`)]; }; const notes = name => `repo/docs/changelog.d/${name}.md`; const other = 'repo/tests/hook-pack/corpus/other.json';
  const five = member(5, { ...fixed }); const six = member(6, { [READER]: `${BASE[READER]}// more\n`, [notes('six')]: FIX }); const seven = member(7, { [TOOL]: '// x\n', [notes('seven')]: FIX }); const quiet = member(8, { [HOOK]: `${BASE[HOOK]}// more\n` });
  const passing = JSON.parse(corpus([{ ...BETA, id: 'OTHER.beta', payload: { tool_name: 'Bash', tool_input: { command: 'gamma' } }, kind: 'benign', expect: { decision: 'allow' } }])); const nine = member(9, { [other]: json({ ...passing, family: 'other' }) }); const ten = member(10, { [other]: json({ ...passing, family: 'other', rows: ['OTHER.beta', 'OTHER.more'].map(id => ({ ...passing.rows[0], id })) }) }); const pair = member(11, { ...fixed, [READER]: `${BASE[READER]}// pair\n` }); const proved = member(4, withRow); const over = member(3, { [HOOK]: `${BASE[HOOK]}// over\n`, [notes('over')]: FIX }, five[1]);
  const none = (...files) => changes(`none ${files.join(', ')}: only a page reads it`); const lost = new Error('no answer from there'); const warned = '::warning title=A member of this train did not answer::';
  const EXPECT = 'check-expectations'; const ROWS = 'check-new-rows'; const all = 'A merge train: each member answered for its own ';
  for (const [why, command, members, pulls, ...says] of [
    ['both answered', EXPECT, [five, six], {}, `${all}fixes.`], ['one has no such line', EXPECT, [five, six], { 5: '## WHY\n\nx\n' }, `${warned}#5 owes an answer for its own fixes: ${WORDS}\n`],
    ['the second one has none', EXPECT, [five, six], { 6: '' }, `#6 owes an answer for its own fixes: ${READER}\n`], ['neither has', EXPECT, [five, six], { 5: '', 6: '' }, '#5 owes', '#6 owes'],
    ["it answers for another member's file", EXPECT, [five, six], { 5: none('small-reader.cjs'), 6: none('small-words.cjs') }, `#5 owes an answer for its own fixes: ${WORDS}\n`, `#6 owes an answer for its own fixes: ${READER}\n`],
    ['its line is in a comment', EXPECT, [five], { 5: changes('<!-- none small-words.cjs: x -->') }, '#5 owes'], ['its description could not be read', EXPECT, [five, six], { 5: lost }, `#5 owes an answer for its own fixes: ${WORDS} (the description of #5 could not be read: no answer from there)`],
    ['one that owes nothing could not be read', EXPECT, [six, seven], { 7: lost }, `${all}fixes.`], ['one without a fix in its notes', EXPECT, [six, quiet], { 8: '' }, `${all}fixes.`],
    ['a carried member answered for itself', EXPECT, [[...five, 3], over], { 3: none('small-hook.cjs'), 5: none('small-words.cjs') }, `${all}fixes.`], ['a carried member did not', EXPECT, [[...five, 3], over], { 3: none('small-hook.cjs'), 5: '' }, '#5 owes', `#3 owes an answer for its own fixes: ${WORDS}\n`],
    ['a new row that fails on the base', ROWS, [proved], { 4: '' }, 'proved NEW.beta', `${all}new rows.`], ['a new row that passes there', ROWS, [proved, nine], { 9: '' }, `${warned}#9 owes an answer for its own new rows: OTHER.beta\n`], ['the same with its line', ROWS, [nine], { 9: changes('OTHER.beta: guard: gamma still runs') }, `${all}new rows.`],
    ["the line in another member's description", ROWS, [proved, nine], { 4: changes('OTHER.beta: guard: gamma still runs'), 9: '' }, '#9 owes an answer for its own new rows: OTHER.beta'],
    // The break list: a member that is said to have answered, where it did not.
    ["its line is within a picture's words", EXPECT, [five], { 5: changes('![a', 'none small-words.cjs: only a page reads it', 'b](c)') }, `#5 owes an answer for its own fixes: ${WORDS}\n`], ['it answers for one of its two files', EXPECT, [pair], { 11: none('small-words.cjs') }, `#11 owes an answer for its own fixes: ${READER}\n`],
    ['it answers for one of its two new rows', ROWS, [ten], { 10: changes('OTHER.beta: guard: gamma still runs') }, '#10 owes an answer for its own new rows: OTHER.more\n'], ['the description with the line of its new row could not be read', ROWS, [nine], { 9: lost }, '#9 owes an answer for its own new rows: OTHER.beta (the description of #9 could not be read: no answer from there)'],
    ['no new row', ROWS, [five, six], { 5: '', 6: '' }, `${all}new rows.`],
  ]) await t.test(why, async () => {
    git('checkout', '-q', '-f', '-B', 'told', base); for (const one of members) if (!one[2]) board(one); const { code, text } = await run(command, table(...members), base, pulls);
    for (const said of says) assert.ok(text.includes(said), `${said}\n${text}`); assert.equal(text.split('#').length - 1, says.filter(said => said.includes('#')).reduce((sum, said) => sum + said.split('#').length - 1, 0), text); assert.equal(code, 0, text);
  });
  // What cannot be followed is told too, and never said to be answered for.
  const broken = member(2, { [HOOK]: `${BASE[HOOK]}require(process.env.NO_SUCH);\n`, [notes('two')]: FIX }); git('checkout', '-q', '-f', '-B', 'told', base); board(broken); const { code, text } = await run(EXPECT, table(broken), base, { 2: '' });
  assert.match(text, /whether each answered for its own fixes could not be seen: /); assert.doesNotMatch(text, /each member answered/); assert.equal(code, 0, text);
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
    if (before) git('checkout', '-q', '-f', '-B', 'work', base);
    const { code, text } = await ask('check-expectations', files, body, before ? before() : base);
    const named = [...text.matchAll(/^NO PROOF (?:repo\/scripts\/|\.claude-plugin\/hooks\/|repo\/contracts\/toolkit-local-bridge\/)([^:]+)\.(?:cjs|json):/gm)].map(match => match[1]).sort();
    assert.deepEqual([named, code], [[...owed].sort(), owed.length ? 1 : 0], text);
  });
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
