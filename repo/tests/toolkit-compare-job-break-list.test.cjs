'use strict';

// Each place where the CI job of toolkit-compare-job.cjs, or what it asks of toolkit-compare-main.cjs, lets a pull request pass, skips it or
// takes two things as the same, with inputs that meet its condition and must still be compared, named or red. Made-up checks, S being
// the command to stop. A file of its own, or the others would pass their time budget.
const assert = require('node:assert/strict');
const fs = require('node:fs'); const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { CASES, FORMS, READER, TABLE, compare, forms, pullRequest, reader, table } = require('./toolkit-compare-main-support.cjs');
const { main } = require('../scripts/toolkit-compare-job.cjs');
const { SCOPE } = require('../scripts/toolkit-hook-graph.cjs');

const SECOND = 'repo/scripts/second.cjs'; const WORDS = 'repo/scripts/words.json'; const ASK = 'repo/tests/ask.cjs'; const DEEP = 'repo/tests/deep.cjs'; const OTHER = 'repo/tests/decisions/other.cjs';
const LOUD = '/loud say S/.test(text)'; const HEAD = '## Compare with main\n\n'; const WHY = 'Only a comment changed, so no text is read otherwise.';
const quick = (extra = {}) => table({ texts: 'cases', ...extra }); const plain = reader(); const same = { [READER]: plain }; // the reader as main has it
async function job({ before = {}, now = {}, body = '', event = 'pull_request', base = 'HEAD^1', prepare = () => body }) {
  let said = ''; if (event !== 'pull_request') { const code = await main({ root: '/none', out: { write: more => { said += more; } }, environment: { GITHUB_EVENT_NAME: event } }); return { code, said }; }
  const root = pullRequest({ before: { [SCOPE]: '{}', [TABLE]: quick(), ...before }, now: { [READER]: before[READER] ?? plain, ...now } });
  const git = (...args) => { const run = spawnSync('git', ['-C', root, '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }); assert.equal(run.status, 0, run.stderr); return run.stdout.trim(); };
  const text = prepare(git, root); const code = await main({ root, out: { write: more => { said += more; } }, environment: { GITHUB_EVENT_NAME: event, DIFF_BASE: base, PR_BODY: text } }); return { code, said };
}
const loose = reader(LOUD); const scope = data_reads => JSON.stringify({ data_reads });
// A reader that lets through each word of a JSON file, which it loads, or reads by a name that only the scope file gives.
const BY_WORDS = "const { pass } = require('./words.json');\nmodule.exports = text => (/\\bS\\b/.test(text) && !pass.some(word => text.includes(word)) ? 'r' : 'p');\n";
const BY_NAME = BY_WORDS.replace("require('./words.json')", "JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, ['words', 'json'].join('.')), 'utf8'))"); const no = '{"pass":[]}'; const loud = '{"pass":["loud"]}';
const asks = extra => quick({ ask: "text => reader(text.replaceAll('X', require('../ask.cjs')))", asks: [ASK], ...extra });
const listed = (...rows) => `## Merge train\n\n| Member | Reviewed head | Tier | Review |\n|---|---|---|---|\n${rows.map(([pr, head]) => `| #${pr} | \`${head}\` | RISKY | x |\n`).join('')}`;
const board = (git, pr, head) => git('merge', '-q', '--no-ff', '-m', `Merge train: board #${pr} at ${head.slice(0, 12)}`, head);

// [the place and the input, what the job is given, the exit code, what is said]
const STILL_RED = [
  // A push passes, as its pull requests were compared.
  ['push: the event has no name', { now: { [READER]: loose }, event: '' }, 1, /the event is not named/],
  ['push: a run by hand', { now: { [READER]: loose }, event: 'workflow_dispatch' }, 1, /the event is workflow_dispatch/],
  ['push: a merge queue', { now: { [READER]: loose }, event: 'merge_group' }, 1, /the event is merge_group/],
  ['push: a pull request run with the rights of its target', { now: { [READER]: loose }, event: 'pull_request_target' }, 1, /the event is pull_request_target/],
  // Nothing to compare: no file changed that the checks load, start or read, and nothing that asks them.
  ['nothing: a data file that a check loads', { before: { [READER]: BY_WORDS, [WORDS]: no }, now: { [WORDS]: loud } }, 1, /words\.json changed[^]*LOST/],
  ['nothing: a data file that only the scope file names', { before: { [READER]: BY_NAME, [WORDS]: no, [SCOPE]: scope([{ file: WORDS, readers: [READER] }]) }, now: { [WORDS]: loud } }, 1, /words\.json changed[^]*LOST/],
  ['nothing: a file that a loaded file loads', { before: { [READER]: `module.exports = require('./second.cjs');\n`, [SECOND]: "module.exports = require('./third.cjs');\n", 'repo/scripts/third.cjs': plain }, now: { 'repo/scripts/third.cjs': loose } }, 1, /third\.cjs changed[^]*LOST/],
  ['nothing: a test file that only what is asked loads', { before: { [TABLE]: asks({ asks: [ASK, DEEP] }), [ASK]: "module.exports = require('./deep.cjs');", [DEEP]: "module.exports = 'S';" }, now: { [DEEP]: "module.exports = 'S ';" } }, 1, /deep\.cjs changed[^]*deep\.cjs \(differs from main[^]*NOT ANSWERED/],
  ['nothing: the table alone', { now: { [TABLE]: quick({ settings: ['shell', 'tab'], ask: "text => reader(text.replaceAll('X', 'S')).repeat(2)" }) } }, 1, /made-up\.cjs changed, which decides what is asked/],
  // What cannot be followed is compared.
  ['followed: the scope file is broken', { before: { [SCOPE]: '{' }, now: { 'a.md': 'x' } }, 1, /cannot be followed[^]*the same as in main/],
  ['followed: a file is loaded by a name made of parts', { before: { [READER]: "module.exports = require('./' + ['second', 'cjs'].join('.'));\n", [SECOND]: plain }, now: { [SECOND]: loose } }, 1, /cannot be followed[^]*LOST/],
  ['followed: a program is started by a name made of parts', { before: { [READER]: `const start = () => require('node:child_process').spawnSync(process.execPath, [['a', 'b'].join('')]);\n${plain}` }, now: { 'a.md': 'x' } }, 1, /cannot be followed/],
  ['followed: a loaded file is not there', { before: { [READER]: `const gone = () => require('./gone.cjs');\n${plain}` }, now: { 'a.md': 'x' } }, 1, /cannot be followed[^]*the same as in main/],
  // An ordinary data file starts nothing.
  ['ordinary: only a word says so', { before: { [READER]: BY_NAME, [WORDS]: no, [SCOPE]: scope([{ file: WORDS, readers: [READER], ordinary: 'yes' }]) }, now: { [WORDS]: loud } }, 1, /words\.json changed[^]*LOST/],
  ['ordinary: a second entry of the file is none', { before: { [READER]: BY_NAME, [WORDS]: no, [SCOPE]: scope([{ file: WORDS, readers: [READER], ordinary: true }, { file: WORDS, readers: [READER] }]) }, now: { [WORDS]: loud } }, 1, /words\.json changed[^]*LOST/],
  ['ordinary: the check loads it like a script', { before: { [READER]: BY_WORDS, [WORDS]: no, [SCOPE]: scope([{ file: WORDS, readers: [READER], ordinary: true }]) }, now: { [WORDS]: loud } }, 1, /words\.json changed[^]*LOST/],
  ['ordinary: a check changed beside it', { before: { [WORDS]: no, [SCOPE]: scope([{ file: WORDS, readers: [READER], ordinary: true }]) }, now: { [WORDS]: loud, [READER]: loose } }, 1, /reader\.cjs changed[^]*LOST/],
  // A merge train passes.
  ['train: a fix on top of it', { now: { 'a.md': 'x' }, prepare(git, root) { const head = git('rev-parse', 'HEAD'); git('checkout', '-q', '--detach', 'HEAD^1'); board(git, 5, head); fs.writeFileSync(path.join(root, READER), loose); git('commit', '-qam', 'more'); return listed([5, head]); }, base: 'HEAD~2' }, 1, /is no member's[^]*LOST/],
  ['train: a second member that the description leaves out', { now: { [READER]: loose }, prepare(git) { const head = git('rev-parse', 'HEAD'); git('checkout', '-q', '--detach', 'HEAD^1'); board(git, 5, head); board(git, 6, git('commit-tree', `${head}^{tree}`, '-p', head, '-m', 'six')); return listed([5, head]); }, base: 'HEAD~2' }, 1, /does not list #6[^]*LOST/],
  ['train: another head than the one that boarded', { now: { [READER]: loose }, prepare(git) { const head = git('rev-parse', 'HEAD'); git('checkout', '-q', '--detach', 'HEAD^1'); board(git, 5, head); return listed([5, 'a'.repeat(40)]); } }, 1, /LOST/],
  ['train: the heading alone', { now: { [READER]: loose }, body: '## Merge train\n\nSoon.\n' }, 1, /LOST/],
  // All that differs is answered.
  ['answered: one of two', { before: { [SECOND]: '', [TABLE]: quick({ spelled: [READER, SECOND] }) }, now: { [READER]: `${plain}//`, [SECOND]: '//' }, body: `${HEAD}${READER}: ${WHY}` }, 1, /reader\.cjs \([^)]*\): Only[^]*second\.cjs \([^)]*\): NOT ANSWERED, no line/],
  ['answered: every line is there, and a text is lost', { before: { [TABLE]: quick({ spelled: [READER] }) }, now: { [READER]: loose }, body: `${HEAD}${READER}: ${WHY}` }, 1, /LOST/],
  ['answered: every line is there, and nothing was compared', { before: { [TABLE]: quick({ spelled: [READER] }) }, now: { [READER]: 'module.exports = 1;' }, body: `${HEAD}${READER}: ${WHY}` }, 1, /Not compared/],
  ['answered: a line for the table, none for the check it asks otherwise', { now: { [TABLE]: quick({ ask: "text => reader(text.replaceAll('X', 'S '))" }) }, body: `${HEAD}${TABLE}: ${WHY}` }, 1, /- check \(asked something else than on main\): NOT ANSWERED/],
];
// A few at a time: each has a repository of its own, and most of its time goes to Git.
test('the job is still red where it passes, skips or follows something else', { concurrency: 3 }, async t => {
  await Promise.all(STILL_RED.map(([label, given, code, says]) => t.test(label, async () => { const { code: ended, said } = await job(given); assert.match(said, says); assert.equal(ended, code, said); })));
});

// One run answers many: each spelling file changed and has a line of its own kind.
test('a line counts only with a sentence of its own under the heading', async () => {
  const names = ['blank', 'short', 'again', 'own', 'outside', 'second', 'colon', 'longer', 'one', 'two', 'three', 'four', 'good']; const file = name => `repo/scripts/${name}.cjs`; const files = names.map(file);
  const lines = { blank: '<why this is right, in a sentence>', short: 'n/a', again: 'refactor refactor, refactor Refactor refactor', own: `${file('own')} own.cjs is moved`, one: 'It only moves code to another place.', two: 'It only moves code, to another PLACE', three: `${file('three')}: another place: it only moves code to`, four: 'Four.cjs: a word of a note changed there.', good: 'Its new words are read by no caller yet.' };
  const body = `${file('outside')}: ${WHY}\n\n${HEAD}${Object.entries(lines).map(([name, why]) => `- ${file(name)}: ${why}\n`).join('')}- ${file('colon')} ${WHY}\n- ${file('longer')}.bak: ${WHY}\n\n${HEAD}- ${file('second')}: ${WHY}\n`;
  const { code, said } = await job({ before: { ...Object.fromEntries(files.map(one => [one, ''])), [READER]: `${files.map(one => `require('./${path.posix.basename(one)}');\n`).join('')}${plain}`, [TABLE]: quick({ spelled: files }) }, now: Object.fromEntries(files.map(one => [one, '//'])), body });
  const verdicts = Object.fromEntries(names.map(name => [name, new RegExp(`^- repo/scripts/${name}\\.cjs \\([^)]*\\): (.*)$`, 'm').exec(said)?.[1].replace(/^NOT ANSWERED, /, 'NO: ')]));
  const [short, outside, none, twice] = ['NO: its reason is no sentence of at least 5 different words', 'NO: its line does not stand under the first "## Compare with main" heading', 'NO: no line names it', 'NO: its reason is the one of repo/scripts/one.cjs, and each such file needs its own'];
  assert.deepEqual(verdicts, { blank: short, short, again: short, own: short, outside, second: outside, colon: none, longer: none, one: lines.one, two: twice, three: twice, four: lines.four, good: lines.good }); assert.equal(code, 1);
});

// [the input, main's files, this checkout's, the exit code, what is said], of the command itself.
const spelled = { texts: 'cases', spelled: [READER] }; const NAMED = /changed with no new case: 1 \(repo\/scripts\/reader\.cjs\)/;
const THREE = [{ check: 'cases alone', kind: 'b', file: READER, texts: 'cases' }, { check: 'last', kind: 'c', file: SECOND, texts: 60 }];
const COMMAND = [
  // A new case answers for a changed spelling file.
  ['new case: one that moved to another list', { [TABLE]: table({ ...spelled, cases: { [CASES]: ['FORMS', 'MORE'] } }), [CASES]: `${forms()}const MORE = [['r', 'more; X']];\n` }, { [TABLE]: table({ ...spelled, cases: { [CASES]: ['FORMS', 'MORE'] } }), [CASES]: `${forms([...FORMS, 'more; X'])}const MORE = [['r', 'ls; X']];\n` }, 3, NAMED],
  ['new case: one with another note', { [TABLE]: table(spelled) }, { [CASES]: forms().replace('"r"', '"stopped"') }, 3, NAMED],
  ['new case: one without a command to stop', { [TABLE]: table(spelled) }, { [CASES]: forms([...FORMS, 'raw ls']) }, 3, NAMED],
  ['new case: one of another table', { [TABLE]: table(spelled), [SECOND]: plain, 'repo/tests/more.test.cjs': forms(), [OTHER]: table({ name: 'other', check: 'other', file: SECOND, texts: 'cases', cases: { 'repo/tests/more.test.cjs': ['FORMS'] } }) }, { 'repo/tests/more.test.cjs': forms([...FORMS, 'more; X']) }, 3, NAMED],
  ['new case: the file left the list in the same change', { [TABLE]: table(spelled) }, { [TABLE]: table({ texts: 'cases' }) }, 3, NAMED],
  // Two sides with the same files and questions are not compared.
  ['same sides: only a case is new', {}, { ...same, [CASES]: forms([...FORMS, 'more; X']) }, 2, /the same as in main/],
  ['same sides: only a note beside them', {}, { ...same, 'repo/docs/note.md': 'x' }, 2, /the same as in main/],
  ['same sides: nothing at all', {}, same, 2, /the same as in main/],
  ['same sides: the table alone is changed', {}, { ...same, [TABLE]: table({ texts: 20 }) }, 3, /asked something else than on main: 1 \(check\)/],
  // Each kind gets the texts drawn for it, also behind one that is asked its cases alone.
  ['shares: a loss that joined texts show, in the kind behind one of cases alone', { [SECOND]: plain, [TABLE]: table({ texts: 40, more: THREE }) }, { [SECOND]: reader("/^ls; .*wrap/.test(text)") }, 1, /c \(shell\): (?:7\d|8\d) texts read[^]*LOST \d+ with [^\n]*\(last: shell\)/],
];
test('the command names a changed spelling file, and compares, where something only looks new or the same', async t => {
  for (const [label, before, now, code, says] of COMMAND) await t.test(label, async () => { const { code: ended, said } = await compare({ before: { [READER]: plain, ...before }, now }); assert.match(said, says); assert.equal(ended, code, said); });
});
