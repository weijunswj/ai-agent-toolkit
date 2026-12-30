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
  'repo/contracts/hooks/hook-scope.json': json({ schema: 'toolkit-hook-scope/v1', hook_files: { claude: [HOOKS] }, dynamic_requires: [], dynamic_spawns: [], data_reads: [] }),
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
    assert.match(text, /<new row id>: small-words\.cjs\n[^\n]*\n {2}none small-words\.cjs: <why no hook answer changed>/);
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
  assert.match(unsaid.text, /`<row id>: guard: <what it guards>`/);
  const said = await run('check-new-rows', changes('NEW.beta: small-words.cjs', 'NEW.gamma: guard: gamma still runs'));
  assert.equal(said.code, 0, said.text);
  assert.match(said.text, /guard NEW\.gamma: gamma still runs/);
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
  const table = head => `## Merge train\n\n| Member | Reviewed head | Tier | Review |\n|---|---|---|---|\n| #5 | \`${head}\` | RISKY | x |\n`;
  git('checkout', '-q', '-f', '-B', 'member', base);
  const member = commit(withRow, 'member');
  git('checkout', '-q', '-f', '-B', 'work', base);
  git('merge', '-q', '--no-ff', '-m', 'Merge train', member);
  for (const command of ['check-expectations', 'check-new-rows']) {
    const { code, text } = await run(command, table(member));
    assert.equal(code, 0, text);
    assert.match(text, /A merge train: each member/);
  }
  for (const head of [base, 'a'.repeat(40)]) assert.equal((await run('check-expectations', table(head))).code, 1, head);
  assert.equal((await run('check-expectations', `${table(member)}| #6 | \`${base}\` | RISKY | x |\n`)).code, 1, 'one member it does not hold');
  assert.equal((await run('check-expectations', '## Merge train\n\nThis fix once was in a train.\n')).code, 1, 'the heading alone');
});

// The break list of this change: each place that lets a pull request through, met by one that must still be asked.
test('break list: what must still be asked is asked, and what owes nothing is let go', async t => {
  const move = { [WORDS]: null, 'repo/scripts/small-list.cjs': words(['alpha', 'beta']), [HOOK]: BASE[HOOK].replace('small-words', 'small-list') };
  const twin = { 'repo/scripts/more/small-words.cjs': words(['beta']), [HOOK]: BASE[HOOK].replace("'./small-words.cjs')", "'./small-words.cjs').concat(require('./more/small-words.cjs'))") };
  const bad = { ...BETA, status: 'known-bad', lane: 'x', added: '2026-12-30' };
  const folded = `# Changelog\n\n## 1.0.1\n\n${FIX}\n${BASE[CHANGELOG].slice('# Changelog\n\n'.length)}`;
  for (const [why, files, body, owed] of [
    // The notes that say "Fixed".
    ['a note that fixes nothing', { ...fixed, [NOTES]: '### Changed\n\n- **Small:** x.\n' }, '', []],
    ['no hook file', { [TOOL]: "'use strict';\n// x\n", [NOTES]: FIX }, '', []],
    ['the notes folded into the changelog by a bump', { [WORDS]: words(['beta']), [CHANGELOG]: folded }, '', ['small-words']],
    ['the notes with Windows line ends', { ...fixed, [NOTES]: FIX.replaceAll('\n', '\r\n') }, '', ['small-words']],
    ['a changed changelog that fixes nothing new', { [WORDS]: words(['beta']), [CHANGELOG]: folded.replace('### Fixed', '### Changed') }, '', []],
    ['"Fixed" behind another section', { ...fixed, [NOTES]: `### Changed\n\n- **x:** y.\n\n${FIX}` }, '', ['small-words']],
    ['a second note that fixes something', { [WORDS]: words(['beta']), [NOTES]: '### Changed\n\n- **Small:** x.\n', 'repo/docs/changelog.d/two.md': FIX }, '', ['small-words']],
    // Which files a hook reaches.
    ['a deleted file', { ...move, [NOTES]: FIX }, '', ['small-hook', 'small-words', 'small-list']],
    ['the hooks file itself', { [HOOKS]: BASE[HOOKS].replace('"Bash"', '"Bash|Monitor"'), [NOTES]: FIX }, '', ['hooks']],
    ['only the version stamp', { [VERSION]: json({ version: '1.0.1' }), [NOTES]: FIX }, '', []],
    ['the version file with more than its stamp', { [VERSION]: json({ version: '1.0.1', more: true }), [NOTES]: FIX }, '', ['version']],
    ['the version stamp beside a fix', { [VERSION]: json({ version: '1.0.1' }), ...fixed }, '', ['small-words']],
    ['the version stamp under another name', { [VERSION]: json({ version: '1.0.0', build: '1.0.1' }), [NOTES]: FIX }, '', ['version']],
    ['a version stamp that is no version', { [VERSION]: json({ version: 'next' }), [NOTES]: FIX }, '', ['version']],
    // The rows that prove, and a file name two files share.
    ['a new row that is known to fail here too', { ...fixed, [CORPUS]: corpus([...OLD, bad]) }, changes('NEW.beta: small-words.cjs'), ['small-words']],
    ['two files of one name, named by it', { ...twin, ...withRow }, changes('NEW.beta: small-words.cjs, small-hook.cjs'), ['small-words', 'more/small-words']],
  ]) await t.test(why, async () => {
    const { code, text } = await ask('check-expectations', files, body);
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
  ]) assert.deepEqual([...answersOf(body, files, new Set(['NEW.beta'])).covered], covered, why);
  const guards = (...lines) => [...answersOf(changes(...lines), [], new Set(['NEW.beta'])).guards];
  assert.deepEqual(guards('NEW.beta: guard: `beta` still runs'), [['NEW.beta', '`beta` still runs']]);
  for (const line of ['NEW.beta: guard: <what it guards>', 'NEW.beta: guard: ...', 'NEW.beta: guard:', 'NEW.beta: guard', 'OLD.alpha: guard: x', 'NEW.beta, NEW.gamma: guard: x', 'NEW.beta: safeguard: x']) assert.deepEqual(guards(line), [], line);
  // Reading time grows with the body, never with its square.
  const took = text => { const from = process.hrtime.bigint(); answersOf(text, [WORDS], new Set(['NEW.beta'])); return Number(process.hrtime.bigint() - from) / 1e6; };
  for (const part of ['none a ', 'NEW.beta: guard:', 'guard: \t', '`(,;. ', '- none x: \n', '<', '!', ' \t']) for (const start of ['', 'none small-words.cjs: a', 'NEW.beta: guard: a']) {
    const ms = took(changes(`${start}${part.repeat(400_000 / part.length)}b`));
    assert.ok(ms < 5_000, `${JSON.stringify(part)} took ${Math.round(ms)} ms`);
  }
});

test('what could not be read is said, never passed', async () => {
  const lost = await ask('check-expectations', { ...fixed, 'repo/contracts/hooks/hook-scope.json': null }, changes('none small-words.cjs: x'));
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
