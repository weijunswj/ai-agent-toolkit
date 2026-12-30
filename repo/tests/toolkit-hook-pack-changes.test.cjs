'use strict';

// What a pull request owes the hook pack (toolkit-hook-pack-changes.cjs). Each case is a pull request in a small
// repository with one hook of its own, and the real command runs on it from a copy of these scripts, as CI runs it:
// the hook graph, the base's plugin and the new rows are read and started there, never in this checkout.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const {
  BASE, BETA, CHANGELOG, CORPUS, FIX, HOOK, HOOKS, NOTES, OLD, READER, ROOT, SCOPE, TOOL, VERSION, WORDS, answersOf, ask,
  at, base, changes, commit, corpus, explainedRows, fixed, git, json, pack, root, row, run, withRow, words,
} = require('./support/hook-pack-small-repo.cjs');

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
