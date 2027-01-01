'use strict';

// What the CI job of toolkit-compare-job.cjs could let pass unseen: a merge train whose members lose something only together, a case of
// main's that is taken out before its check is loosened, an answer that the page does not show, and a file that only one side reads.
// Made-up checks, S being the command to stop. A file of its own, or the others would pass their time budget.
const assert = require('node:assert/strict');
const fs = require('node:fs'); const path = require('node:path');
const test = require('node:test');
const { CASES, FORMS, READER, TABLE, board, compare, forms, job, listed, reader, table } = require('./toolkit-compare-main-support.cjs');
const { workflowJobs } = require('../scripts/ci-test-shards.cjs');
const { SCOPE } = require('../scripts/toolkit-hook-graph.cjs');
const { packLines } = require('../scripts/toolkit-hook-pack-expectations.cjs');

const SECOND = 'repo/scripts/second.cjs'; const [ONE, TWO] = ['one', 'two'].map(name => `repo/scripts/${name}.json`); const MORE = 'repo/tests/more.test.cjs'; const OTHER = 'repo/tests/decisions/other.cjs';
const plain = reader(); const LOUD = '/loud say S/.test(text)'; const loose = reader(LOUD); const HEAD = '## Compare with main\n\n'; const WHY = 'Only a comment changed, so no text is read otherwise.';
const quick = (extra = {}) => table({ texts: 'cases', ...extra }); const LIST = `${CASES} FORMS`;
const run = async (t, rows, ask) => { await Promise.all(rows.map(([label, given, code, says, never]) => t.test(label, async () => { const { code: ended, said } = await ask(given); if (typeof says === 'function') assert.ok(says(said), said); else assert.match(said, says); if (never) assert.doesNotMatch(said, never); assert.equal(ended, code, said); }))); };

// A command passes where a word of each list stands in it, so either list alone lets nothing through.
const BY_BOTH = "const [one, two] = [require('./one.json'), require('./two.json')];\nmodule.exports = text => (/\\bS\\b/.test(text) && !(one.some(word => text.includes(word)) && two.some(word => text.includes(word))) ? 'r' : 'p');\n";
const both = { [READER]: BY_BOTH, [ONE]: '[]', [TWO]: '[]', [TABLE]: quick({ spelled: [READER, SECOND] }), [SECOND]: '' };
const answers = (...names) => `${HEAD}${names.map(name => `- ${name}: ${WHY}\n`).join('')}`; const ALL = answers(SECOND, 'check', TABLE, READER, `${LIST}, 1 taken out`); const ANSWERS = { 5: ALL, 6: ALL };
// Makes a commit upon main's with these files, or upon where HEAD stands.
let made = 0; // in each one's words, or two alike in one second are one commit
const commit = (git, root, files, from = '') => { if (from) git('checkout', '-q', '-f', '--detach', from); for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(root, file), text); git('add', '-A'); git('commit', '-qm', `made ${made += 1}`); return git('rev-parse', 'HEAD'); };
const train = (...members) => ({ base: 'main-now', pulls: ANSWERS, prepare(git, root) {
  const main = git('rev-parse', 'HEAD^1'); git('branch', 'main-now', main); const heads = members.map((files, at) => [at + 5, commit(git, root, files, main)]);
  git('checkout', '-q', '-f', '--detach', main); for (const [pr, head] of heads) board(git, pr, head); return listed(...heads);
} });
const TRAINS = [
  ['two members that lose something only together', { before: both, ...train({ [ONE]: '["loud"]' }, { [TWO]: '["say"]' }) }, 1, /LOST/],
  ['a member that loses something beside what main got since', { before: both, base: 'main-now', prepare(git, root) { const main = git('rev-parse', 'HEAD^1'); const head = commit(git, root, { [ONE]: '["loud"]' }, main); commit(git, root, { [TWO]: '["say"]' }, main); git('branch', 'main-now'); board(git, 5, head); return listed([5, head]); } }, 1, /LOST/],
  ['a second member that lost something behind one that did not', { before: both, ...train({ 'a.md': 'x' }, { [READER]: loose }) }, 1, /LOST/],
  ['a member whose check cannot be loaded', { before: both, ...train({ [READER]: 'module.exports = 1;' }) }, 1, /Not compared/],
  ['a loss beside a difference that owes no line', { before: both, ...train({ [SECOND]: '//' }, { [READER]: loose }) }, 1, /LOST/],
  ['two members that each changed what is asked, and lost nothing', { before: both, ...train({ [SECOND]: '//' }, { [TABLE]: quick({ spelled: [READER, SECOND], ask: "text => reader(text.replaceAll('X', 'S '))" }) }) }, 0, /- check \([^)]*\): not asked of a merge train, whose members answered/, /NOT ANSWERED/],
  ['a member that took a case out', { before: both, ...train({ [READER]: `${BY_BOTH}//`, [CASES]: forms(FORMS.slice(1)) }) }, 0, /FORMS, 1 taken out \(cases of main's taken out: "loud say X"\): not asked of a merge train, whose members answered/],
  // A member that left a difference unanswered is named, and nothing is red for it.
  ...[
    ['a member with no such line', { 5: '' }, [{ [READER]: `${BY_BOTH}//` }], 'changed with no new case', '#5'], ['the second of two that changed the file', { 6: '' }, [{ [READER]: `${BY_BOTH}//` }, { [READER]: `${BY_BOTH}//` }], 'changed with no new case', '#6'],
    ['only the one that changed it', { 5: '', 6: '' }, [{ 'a.md': 'x' }, { [READER]: `${BY_BOTH}//` }], 'changed with no new case', '#6'], ['a line for another file', { 5: answers(SECOND) }, [{ [READER]: `${BY_BOTH}//` }], 'changed with no new case', '#5'],
    ['a line of four words', { 5: `${HEAD}- ${READER}: no case is new\n` }, [{ [READER]: `${BY_BOTH}//` }], 'changed with no new case', '#5'], ['a line in a comment', { 5: `<!--\n${ALL}\n-->` }, [{ [READER]: `${BY_BOTH}//` }], 'changed with no new case', '#5'],
    ['a description that could not be read', { 5: new Error('no answer from there') }, [{ [READER]: `${BY_BOTH}//` }], 'changed with no new case', '#5 (the description of #5 could not be read: no answer from there)'],
    ['a case taken out', { 5: answers(READER) }, [{ [CASES]: forms(FORMS.slice(1)) }], '1 taken out', '#5'], ['a check asked otherwise, by one of two that changed the table', { 5: '' }, [{ [TABLE]: quick({ spelled: [READER, SECOND], ask: "text => reader(text.replaceAll('X', 'S '))" }) }, { 'a.md': 'x' }], 'asked something else than on main', '#5'],
  ].map(([label, pulls, members, what, who]) => [`unanswered: ${label}`, { before: both, ...train(...members), pulls: { ...ANSWERS, ...pulls } }, 0, said => said.split('\n').some(line => line.startsWith('- ') && line.includes(what) && line.endsWith(`: not asked of a merge train, but NOT ANSWERED by ${who}, which changed it or what asks it`))]),
  ['answered: a count of cases that is not the train\'s', { before: both, ...train({ [CASES]: forms(FORMS.slice(1)) }), pulls: { 5: answers(`${LIST}, 4 taken out`) } }, 0, /taken out[^\n]*whose members answered/, /NOT ANSWERED/],
];
test('a merge train is compared as it stands, whatever its members were asked before', async t => { await run(t, TRAINS, job); });

// [the input, main's files, this checkout's, the exit code, what is said, what is not]
const spelled = { texts: 'cases', spelled: [READER] }; const asked = { [TABLE]: table(spelled) }; const NAMED = /changed with no new case: 1 \(repo\/scripts\/reader\.cjs\)/; const NONE = /Lists that lack cases of main's: 0\./; const same = { [READER]: plain };
const lack = (count, list = LIST) => new RegExp(`Lists that lack cases of main's: 1 \\(${list.replaceAll('.', '\\.')}, ${count} taken out\\)\\.`); const two = { [TABLE]: table({ texts: 'cases', cases: { [CASES]: ['FORMS', 'MORE'] } }), [CASES]: `${forms()}const MORE = [['r', 'more; X']];\n` };
const COMMAND = [
  // A case of main's that no list here has.
  ['taken out: one', {}, { [CASES]: forms(FORMS.slice(1)) }, 3, lack(1)],
  ['taken out: one, and a new one stands in its place', {}, { [CASES]: forms(['quiet say X', ...FORMS.slice(1)]) }, 3, lack(1)],
  ['taken out: two', {}, { [CASES]: forms(FORMS.slice(2)) }, 3, lack(2)],
  ['taken out: a line end became a blank', { [CASES]: forms([...FORMS, 'more\nX']) }, { [CASES]: forms([...FORMS, 'more X']) }, 3, lack(1)],
  ['taken out: the table no longer names its list', two, { [TABLE]: table({ texts: 'cases' }) }, 3, lack(1, `${CASES} MORE`)],
  ['taken out: its file is gone', { ...two, [TABLE]: table({ texts: 'cases', cases: { [CASES]: ['FORMS'], [MORE]: ['FORMS'] } }), [MORE]: forms(['more; X']) }, { [TABLE]: table({ texts: 'cases' }), [MORE]: null }, 3, lack(1, `${MORE} FORMS`)],
  ['taken out: it stands in the list of another table only', { [SECOND]: plain, [OTHER]: table({ name: 'other', check: 'other', file: SECOND, texts: 'cases', cases: { [MORE]: ['FORMS'] } }), [MORE]: forms() }, { [CASES]: forms(FORMS.slice(1)) }, 3, lack(1)],
  ['taken out: nothing else changed', {}, { ...same, [CASES]: forms(FORMS.slice(1)) }, 3, lack(1)],
  ['taken out: and a text is lost', {}, { [READER]: reader('/^ls; S/.test(text)'), [CASES]: forms(FORMS.slice(1)) }, 1, /LOST/],
  ['taken out: its list cannot be read here', {}, { ...same, [CASES]: 'const FORMS = [].concat([]);' }, 2, /this entry is computed/],
  ['taken out: one that holds the command itself, so no X', { [CASES]: forms([...FORMS, 'more; S']) }, { [CASES]: forms() }, 3, lack(1)],
  ['taken out: only a note, which nothing here can tell from a case', {}, { [CASES]: forms().replaceAll('"r"', '"stopped"') }, 3, lack(1)],
  // Right as they are.
  ['taken out: a gap that is longer now', {}, { [CASES]: forms(['loud  say X', ...FORMS.slice(1)]) }, 3, lack(1)],
  ['kept: moved to another list', two, { [CASES]: `${forms(FORMS.slice(1))}const MORE = [['r', 'more; X'], ['r', 'loud say X']];\n` }, 0, NONE],
  ['kept: only a case is new, so nothing is asked', {}, { ...same, [CASES]: forms([...FORMS, 'more; X']) }, 3, /no text is asked[^]*lack cases of main's: 0/, /, seed \d/],
  ['kept: other lines of the file with the cases', {}, { ...same, [CASES]: `${forms()}// more\n` }, 3, /no text is asked[^]*lack cases of main's: 0/],
  // One that differs from a case of main's in blanks alone is no new case.
  ['blanks: one more behind it', asked, { [CASES]: forms([...FORMS, 'ls; X ']) }, 3, NAMED],
  ['blanks: two for one', asked, { [CASES]: forms([...FORMS, 'loud  say X']) }, 3, NAMED],
  ['blanks: one where none was', asked, { [CASES]: forms([...FORMS, '( ls; X)']) }, 3, NAMED],
  ['blanks: a tab for one', asked, { [CASES]: forms([...FORMS, 'ls;\tX']) }, 3, NAMED],
  ['blanks: a new case beside such a one', asked, { [CASES]: forms([...FORMS, 'ls;  X', 'more; X']) }, 0, /changed with no new case: 0\./],
];
test('a case of main\'s that is gone is named, and one that differs in blanks alone is not new', async t => { await run(t, COMMAND.map(([label, before, now, ...rest]) => [label, { before: { [TABLE]: quick(), ...before }, now }, ...rest]), compare); });

const BY_NAME = "const pass = JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, ['one', 'json'].join('.')), 'utf8'));\nmodule.exports = text => (/\\bS\\b/.test(text) && !pass.some(word => text.includes(word)) ? 'r' : 'p');\n";
const scope = extra => JSON.stringify({ data_reads: [{ file: ONE, readers: [READER], ...extra }] }); const out = { [CASES]: forms(FORMS.slice(1)) }; const line = count => `${HEAD}- \`${LIST}, ${count} taken out\`: ${WHY}`;
const STARTS = [
  // The first of two steps: the next one could loosen just that.
  ['a case is taken out, and no check changed', { now: out }, 1, /made-up\.test\.cjs changed[^]*FORMS, 1 taken out \(cases of main's taken out: "loud say X"\): NOT ANSWERED, no line names it/],
  ['the same with its line', { now: out, body: line(1) }, 0, /taken out"?[^\n]*: Only a comment/],
  ['a second one is taken out behind that line', { now: { [CASES]: forms(FORMS.slice(2)) }, body: line(1) }, 1, /FORMS, 2 taken out[^\n]*NOT ANSWERED, no line names it/],
  ['only a case is new', { now: { [CASES]: forms([...FORMS, 'more; X']) } }, 0, /no text is asked/, /ANSWERED|differs from main:/],
  // A list that the scope file calls ordinary on one side only, and a check that is a program of its own.
  ['a list that only this checkout calls ordinary', { before: { [READER]: BY_NAME, [ONE]: '[]', [SCOPE]: scope() }, now: { [ONE]: '["loud"]', [SCOPE]: scope({ ordinary: true }) } }, 1, /one\.json changed[^]*LOST/],
  ['a list that only main calls ordinary', { before: { [READER]: BY_NAME, [ONE]: '[]', [SCOPE]: scope({ ordinary: true }) }, now: { [ONE]: '["loud"]', [SCOPE]: scope() } }, 1, /one\.json changed[^]*LOST/],
  ['a check that is started as a program', { before: { [READER]: "const { spawnSync } = require('node:child_process'); const path = require('node:path');\nmodule.exports = text => spawnSync(process.execPath, [path.join(__dirname, 'second.cjs'), text], { encoding: 'utf8' }).stdout;\n", [SECOND]: "process.stdout.write(/\\bS\\b/.test(process.argv[2]) ? 'r' : 'p');\n" },
    now: { [SECOND]: `const text = process.argv[2]; process.stdout.write(/\\bS\\b/.test(text) && !(${LOUD}) ? 'r' : 'p');\n` } }, 1, /second\.cjs changed[^]*LOST/],
];
test('the job starts for each of these, and is red until it is answered', async t => { await run(t, STARTS, job); });

// One run answers many: each spelling file changed, and its line stands on the page in a way of its own.
test('a line that the page does not show as text is no answer', async () => {
  const why = name => `Its ${name} words are read by no caller > yet.`; const file = name => `repo/scripts/${name}.cjs`; const at = name => `${file(name)}: ${why(name)}`; const hidden = 'NO: its line is not shown on the page as text, such as one in a comment or a code block'; const short = 'NO: its reason is no sentence of at least 5 different words';
  const WAYS = {
    alone: [`<!-- ${at('alone')} -->`, hidden], block: [`<!--\n- ${at('block')}\n-->`, hidden], fence: [`\`\`\`\n${at('fence')}\n\`\`\``, hidden], waves: [`~~~text\n- ${at('waves')}\n~~~`, hidden], indented: [`Text.\n\n    ${at('indented')}`, hidden],
    reason: [`- ${file('reason')}: <!-- ${why('reason')} -->`, short], over: [`- ${file('over')}: <!-- Its over words are read\nby no caller > yet. -->`, short],
    nested: [`- Files:\n    - ${at('nested')}`, why('nested')], fold: [`<details>\n\n${at('fold')}\n\n</details>`, why('fold')], beside: [`<!-- a note --> \n\n- ${at('beside')}`, why('beside')], noted: [`- ${at('noted')} <!-- a note -->`, why('noted')], twice: [`<!-- ${at('twice')} -->\n\n${at('twice')}`, why('twice')],
  };
  const names = Object.keys(WAYS); const files = names.map(file); const body = `${HEAD}Text.\n\n${Object.values(WAYS).map(([text]) => `${text}\n\nMore.\n\n`).join('')}`;
  const { code, said } = await job({ before: { ...Object.fromEntries(files.map(one => [one, ''])), [READER]: `${files.map(one => `require('./${path.posix.basename(one)}');\n`).join('')}${plain}`, [TABLE]: quick({ spelled: files }) }, now: Object.fromEntries(files.map(one => [one, '//'])), body });
  const verdicts = Object.fromEntries(names.map(name => [name, new RegExp(`^- repo/scripts/${name}\\.cjs \\([^)]*\\): (.*)$`, 'm').exec(said)?.[1].replace(/^NOT ANSWERED, /, 'NO: ')]));
  assert.deepEqual(verdicts, Object.fromEntries(Object.entries(WAYS).map(([name, [, verdict]]) => [name, verdict]))); assert.equal(code, 1);
});

test('only a heading that the page shows starts the part whose lines count, or ends it', () => {
  const under = body => packLines(body, 'Compare with main').filter(({ text, under: counts }) => counts && text).map(({ text }) => text);
  for (const [label, body, counts] of [
    ['the heading in a comment', '<!--\n## Compare with main\n-->\n\na: b', []], ['the heading in code', '```\n## Compare with main\n```\n\na: b', []], ['the first one in a comment, the next one shown', `<!--\n${HEAD}-->\n\n${HEAD}a: b`, ['a: b']],
    ['a heading in code does not end it', `${HEAD}\`\`\`\n# more\n\`\`\`\n\na: b`, ['a: b']], ['one in a comment does not end it', `${HEAD}<!--\n## More\n-->\n\na: b`, ['a: b']], ['a shown one ends it', `${HEAD}a: b\n\n## More\n\nc: d`, ['a: b']],
    ['a comment that never ends', `<!--\n\n${HEAD}a: b`, []], ['a tag that hides what follows', `${HEAD}a: b\n\n<select>\n\nc: d`, ['a: b']], ['lines that end with a lone return sign', `${HEAD}a: b\rc: d`, ['a: b', 'c: d']], ['no description', undefined, []],
  ]) assert.deepEqual(under(body), counts, label);
});

test('the job keeps to a time of its own, below that of its step, and says so', async t => {
  const wait = globalThis.setTimeout; const waits = []; t.mock.method(globalThis, 'setTimeout', (go, ms, ...more) => { if (ms > 60000) waits.push(ms); return wait(go, ms > 60000 ? 0 : ms, ...more); });
  const { code, said } = await job({ now: { [READER]: `${plain}//` } }); const minutes = Number(/time ran out after (\d+) minutes/.exec(said)?.[1]); assert.equal(code, 1); assert.ok(waits.length, said);
  const step = Number(/- name: Compare the checks with main\n {8}timeout-minutes: (\d+)\n/.exec(workflowJobs(fs.readFileSync(path.join(__dirname, '../../.github/workflows/validate.yml'), 'utf8')).get('compare-checks'))[1]); assert.ok(minutes < step && step - minutes <= 5, `${minutes} of ${step}`);
});
