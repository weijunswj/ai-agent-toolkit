'use strict';

// The one reader of what GitHub draws of a page (skills/github-program-reconciler/scripts/github-page.cjs), through
// the readers that count on it: a task page's DONE WHEN rows and accepted limits, and a pull request body's UAT
// lines. Every `want` is what GitHub's own render (its markdown API, gfm) of that text shows; a page whose render the
// reader cannot tell is never read as all done.

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const rows = require(path.join(ROOT, 'skills', 'github-program-reconciler', 'scripts', 'programme-child-rows.cjs'));
const reviewCap = require(path.join(ROOT, 'skills', 'github-program-reconciler', 'scripts', 'review-cap.cjs'));
const { prClaims } = require(path.join(ROOT, 'skills', 'github-program-reconciler', 'scripts', 'programme-rows.cjs'));
const { GitHubPage, readPage } = require(path.join(ROOT, 'skills', 'github-program-reconciler', 'scripts', 'github-page.cjs'));
const uat = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-auto-merge-eligible.cjs'));
const hostile = require('./support/hostile-inputs.cjs');

const FENCE = '`'.repeat(3);
const page = lines => `# TASK\n\n## DONE WHEN\n\n${lines.join('\n')}\n`;
const shapes = text => [['lf', text], ['crlf', text.replace(/\n/g, '\r\n')]];

// [what, the lines under DONE WHEN, the ticked rows GitHub shows, all the rows it shows]
const ROWS = [
  // PR 1987 G2d M2: code that shows a comment opening is no comment.
  ['U1: a fence that shows `<!-- a --> <!-- b` as code, then a row after a comment', ['- [x] one', FENCE, '<!-- a --> <!-- b', FENCE, '<!-- c --> - [ ] shown'], 1, 2],
  ['U2: the same in an html fence, the row on a comment\'s closing line', ['- [x] one', `${FENCE}html`, '<!-- a --> <!-- b', FENCE, '', '<!-- c', '--> - [ ] shown'], 1, 2],
  ['U3 (control): plain code', ['- [x] one', FENCE, 'code', FENCE, '<!-- c --> - [ ] shown'], 1, 2],
  // L4: what opens and ends a fence.
  ['F1: a backtick fence line whose info holds a backtick is text', ['- [x] one', `${FENCE}x\``, '- [ ] visible'], 1, 2],
  ['F1r: the same while a reopened comment is open', ['- [x] one', '<!-- a --> <!-- b', `${FENCE}x\``, 'Note <!-- c --> here', '- [ ] visible'], 1, 2],
  ['F2: a fence in a list item ends with the item', ['- [x] one', '- item', `  ${FENCE}`, '- [ ] visible'], 1, 2],
  ['F2r: the same while a reopened comment is open', ['- [x] one', '<!-- a --> <!-- b', '- item', `  ${FENCE}`, '<!-- c -->', '- [ ] visible'], 1, 2],
  ['F3: a fence in a quote ends with the quote', ['- [x] one', '', `> ${FENCE}`, '- [ ] visible'], 1, 2],
  // L5: an end mark written as page text ends nothing, so the heading after it stays hidden.
  ['H1: a heading a reopened comment hides ends no section', ['- [x] one', '<!-- a --> <!-- b', '-->', '## Notes', '<!-- c -->', '- [ ] visible'], 1, 2],
  // L6: a heading-shaped line in code or a comment ends no section.
  ['S1: `# run the tests` in a bash fence', ['- [x] one', `${FENCE}bash`, '# run the tests', FENCE, '- [ ] two'], 1, 2],
  ['S2: `## old` in a comment', ['- [x] one', '<!--', '## old', '-->', '- [ ] two'], 1, 2],
  ['S3: a heading line in a raw HTML block', ['- [x] one', '', '<pre>', '## old', '</pre>', '', '- [ ] two'], 1, 2],
  // PR 1987 G2 L3: `--!>` ends a comment.
  ['P8: a comment ended by `--!>`', ['- [x] one', '<!-- a --!> - [ ] two', '- [ ] three', '-->'], 1, 3],
  // PR 1987 G2 P2, P3 and P6: the marks code holds.
  ['P2: a comment mark in inline code', ['- [x] one', '<!-- a --> <!-- b', 'Note <!-- c --> uses `<!--` in code.', '', '- [ ] visible'], 1, 2],
  ['P3: an end mark in a fence', ['- [x] one', '<!-- a --> <!-- b', FENCE, '-->', FENCE, 'Note <!-- c --> shown.', '', '- [ ] visible'], 1, 2],
  ['P6: the closing line opens another comment', ['- [x] one', '<!-- a', '--> x <!-- b', 'Note <!-- c --> uses `<!--` in code.', '', '- [ ] visible'], 1, 2],
  // Where a section ends, in the other ways a page draws a heading.
  ['a sub-heading keeps the section', ['- [x] one', '', '### More', '', '- [ ] two'], 1, 2],
  ['an underlined heading ends it', ['- [x] one', '', 'Notes', '---', '', '- [ ] not a row of DONE WHEN'], 1, 1],
  ['a heading indented by one space ends it', ['- [x] one', '', ' ## Notes', '', '- [ ] not a row of DONE WHEN'], 1, 1],
  ['a heading indented into the list item keeps it', ['- [x] one', '', '   ## Notes', '', '- [ ] two'], 1, 2],
  ['a box in inline code is no row', ['- [x] one', '- `- [ ] two`'], 1, 1],
];

test('the rows read are the rows GitHub shows, around code, comments and headings', () => {
  for (const [what, lines, ticked, total] of ROWS) for (const [ending, text] of shapes(page(lines))) {
    assert.deepEqual(rows.rowTicks(text).done_when, { ticked, total }, `${what} (${ending})`);
    assert.equal(rows.doneWhenChecks(text).filter(row => !row.ticked).length, total - ticked, `${what} (${ending}): the open rows listed`);
  }
});

// The crude count reads the whole page's DONE WHEN text, boxes of any shape; here both counts agree.
test('the open rows a close waits for are the ones GitHub shows', () => {
  for (const [what, lines, ticked, total] of ROWS) for (const [ending, text] of shapes(page(lines))) {
    assert.equal(rows.uncheckedRows(text), total - ticked, `${what} (${ending})`);
  }
});

// A ROWS heading inside DONE WHEN holds polish rows: no DONE WHEN rows, though a close still waits for them. The next
// heading of its level ends it, and the rows after that are DONE WHEN rows again.
test('polish rows under a ROWS heading are set apart, and the rows after them are not lost', () => {
  for (const [ending, text] of shapes(page(['- [x] one', '', '### ROWS', '', '- [ ] P1 a polish row', '', '### More', '', '- [ ] two']))) {
    assert.deepEqual(rows.doneWhenChecks(text).map(row => [row.ticked, row.text]), [[true, 'one'], [false, 'two']], ending);
    assert.equal(rows.uncheckedRows(text), 2, ending);
    assert.deepEqual(rows.polishRows(text), { rows: 1, under: 'ROWS' }, ending);
  }
});

const APPROVED = 'a rare shape. Approved: INT-TK421-7 (https://github.com/acme/app/issues/10#issuecomment-900). Doc: repo/docs/FEATURE.md#known-limits';
const limits = lines => `${page(['- [x] one'])}\n## ACCEPTED KNOWN LIMITS\n\nParked.\n\n${lines.join('\n')}\n`;
const openTags = text => rows.openLimits(text).map(entry => (entry.tag ? `PR ${entry.tag.pr} G2 ${entry.tag.ids}` : `${entry.text}: ${entry.problem}`));

test('an accepted limit holds or parks only as GitHub shows it', () => {
  // [what, the lines of the section, the tags that still need an approval, the findings parked]
  const CASES = [
    ['F1l: after text that only looks like a fence', [`- **PR 22 G2 L4 (rare):** ${APPROVED}`, '<!-- a --> <!-- b', `${FENCE}x\``, 'Note <!-- c --> here', '', '- **PR 22 G2 L5 (rare):** not approved by anyone.'], ['PR 22 G2 L5'], ['L4', 'L5']],
    ['F2l: after a fence that ended with its item', [`- **PR 22 G2 L4 (rare):** ${APPROVED}`, '<!-- a --> <!-- b', '- item', `  ${FENCE}`, '<!-- c -->', '', '- **PR 22 G2 L5 (rare):** not approved by anyone.'], ['PR 22 G2 L5'], ['L4', 'L5']],
    ['H1l: after a heading a comment hides', [`- **PR 22 G2 L4 (rare):** ${APPROVED}`, '<!-- a --> <!-- b', '-->', '## Notes', '<!-- c -->', '', '- **PR 22 G2 L5 (rare):** not approved by anyone.'], ['PR 22 G2 L5'], ['L4', 'L5']],
    ['H2l: an approved limit a comment hides parks nothing', ['<!-- a --> <!-- b', '-->', '', `- **PR 22 G2 L6 (rare):** ${APPROVED}`, '', '<!-- c -->'], [], []],
    ['P7: an approved line inside a comment that spans lines', ['- **PR 22 G2 L4 (rare):** parked <!-- a', `**PR 22 G2 L6 (rare):** ${APPROVED}`, '**PR 22 G2 L5 (rare):** -->'], ['PR 22 G2 L4'], ['L4']],
  ];
  // P10: after a comment ended by `--!>` GitHub shows the next lines as raw text: each holds the close, tagged or not.
  const raw = limits([`- **PR 22 G2 L4 (rare):** ${APPROVED}`, '<!-- a note --!>', '- **PR 22 G2 L5 (rare):** not approved by anyone.', '-->']);
  for (const [ending, text] of shapes(raw)) {
    assert.deepEqual(rows.openLimits(text).map(entry => entry.line), [13, 14], `P10 (${ending})`);
    assert.deepEqual([...reviewCap.rowTags(text, 22).keys()], ['L4'], `P10 (${ending}): the findings with a row`);
  }
  for (const [what, lines, open, parked] of CASES) for (const [ending, text] of shapes(limits(lines))) {
    assert.deepEqual(openTags(text), open, `${what} (${ending})`);
    assert.deepEqual([...reviewCap.rowTags(text, 22).keys()].sort(), parked, `${what} (${ending}): the findings with a row`);
  }
});

test('a page the reader cannot be certain of is never all done', () => {
  const unended = page(['- [x] one', '<!-- a --> <!-- b', '- [ ] two']);
  const { done_when: ticks } = rows.rowTicks(unended);
  assert.ok(ticks.ticked < ticks.total, 'a comment that never ends');
  assert.ok(rows.uncheckedRows(unended) > 0, 'the count a close waits for');
});

const LINE = 'Agent UAT: PASSED (12 of 12 on the installed build)';
const FAILED = 'Agent UAT: FAILED (step 3)';

// PR 2026 G2 M3 and its neighbours: GitHub draws the line inside the quote above it, so it is not the body's own.
test('an Agent UAT line GitHub draws inside a quote never passes', () => {
  for (const [what, before] of [
    ['a fence opened in a quoted list item', ['> - ```', '> code']],
    ['a fence opened in a nested quote', ['> > ```', '> code']],
    ['a `>` line four columns in, after a quoted paragraph', ['> x', '    > # h']],
    ['the same after a tab', ['> x', '\t> ---']],
    ['`2.` before a heading mark', ['> x', '> 2. # h']],
    ['an empty `10.`', ['> x', '> 10.']],
    ['a quoted comment four spaces in', ['> x', '>     <!-- c -->']],
    ['a plain comment line four spaces in', ['> x', '    <!-- c -->']],
  ]) for (const [ending, body] of shapes(`Refs #1\n\n${before.join('\n')}\n${LINE}\n`)) {
    const read = uat.agentUatVerdict(body);
    assert.deepEqual([read.passed, read.count], [false, 0], `${what} (${ending})`);
  }
  // Nor is one a footnote takes in: GitHub drops a footnote nothing refers to, and moves one something does.
  for (const refers of ['', '[^1]']) assert.equal(uat.agentUatVerdict(`Refs #1${refers}\n\n[^1]: a note\n${LINE}\n`).passed, false, `a footnote${refers}`);
  // Control: the same line after a blank line is the body's own.
  assert.equal(uat.agentUatVerdict(`> x\n\n${LINE}\n`).passed, true);
  assert.equal(uat.agentUatVerdict(`Refs #1\n\n[^1]: a note\n\n${LINE}\n`).passed, true);
});

// PR 2026 G2 L5: a line the page shows counts, whatever stands around it.
test('a failed Agent UAT line the page shows is always counted', () => {
  for (const [what, lines] of [
    ['after text that only looks like a fence', [`${FENCE}a\`b`, FAILED, FENCE, '', LINE]],
    ['between comment marks in inline code', ['Write `<!--` first.', '', FAILED, '', 'Then `-->`.', '', LINE]],
    ['indented by one space', [` ${FAILED}`, '', LINE]],
    ['indented by three spaces', [`   ${FAILED}`, '', LINE]],
    ['a bullet', [`- ${FAILED}`, '', LINE]],
    ['a bold line', [`**${FAILED}**`, '', LINE]],
    ['a heading', [`### ${FAILED}`, '', LINE]],
    // A line set over a rule is a heading to GitHub, whatever its state word is.
    ['over a rule, linked', ['Agent UAT: [FAILED](https://example.com/run)', '---', '', LINE]],
    ['over a rule, in raw bold', ['Agent UAT: <b>FAILED</b>', '---', '', LINE]],
    ['over a rule, with another word for it', [LINE, '', 'Agent UAT: BROKEN (step 3)', '---']],
    ['over a rule, as a count', [LINE, '', 'Agent UAT: 3/12 (Windows)', '---']],
    ['right under the passed line, over a rule', [LINE, 'Agent UAT: CRASHED (step 3)', '===']],
    ['a table cell', ['| run | result |', '|---|---|', `| 1 | ${FAILED} |`, '', LINE]],
    ['after a comment ended by `--!>`', ['<!-- a note --!>', FAILED, '-->', '', LINE]],
    ['in a list item whose fence ended', ['- item', `  ${FENCE}`, FAILED, '', LINE]],
    // GitHub takes `<!-->` and `<!--->` as whole comments, so the words after them show.
    ['after a comment that is whole at once', ['Agent UAT: <!--> FAILED -->PASSED (the run)']],
    ['after the longer comment that is whole at once', ['Agent UAT: <!---> FAILED -->PASSED (the run)']],
    // Markdown takes these as one comment, and the page drawn from it ends the comment at the first mark.
    ['after a comment the page ends early', ['Agent UAT: <!-- a ---> FAILED -->PASSED (the run)']],
    ['after a comment the page ends early at `--!>`', ['Agent UAT: PASSED <!-- a --!> FAILED -->(the run)']],
  ]) for (const [ending, body] of shapes(`Refs #1\n\n${lines.join('\n')}\n`)) {
    const read = uat.agentUatVerdict(body);
    assert.equal(read.passed, false, `${what} (${ending}): ${read.has}`);
  }
  // Control: a failed line the page shows only as code or hides in a comment does not count.
  for (const lines of [['Agent UAT: <!-- FAILED --><!-- -->PASSED (the run)'], [FENCE, FAILED, FENCE, '', LINE], ['<!--', FAILED, '-->', '', LINE]]) assert.equal(uat.agentUatVerdict(`${lines.join('\n')}\n`).passed, true, lines[0]);
});

// PR 2146 G2 L5: however a failure is dressed, the page shows it.
test('a failed agent test shown beside a passed line never passes, however it is written', () => {
  for (const [what, lines] of [
    ['an emoji before the label', ['\u274c Agent UAT: FAILED (step 3)']],
    ['an emoji name before it', [':x: Agent UAT: FAILED (step 3)']],
    ['a picture before it', ['![red](https://example.com/x.png) Agent UAT: FAILED (step 3)']],
    ['a bullet with a linked state', ['- Agent UAT: [FAILED](https://example.com/run)']],
    ['a bullet with an emoji before the state', ['- Agent UAT: \u274c FAILED']],
    ['a bullet with an emoji name before the state', ['- Agent UAT: :x: FAILED']],
    ['a bullet with no space before a lower-case state', ['- Agent UAT:failed: step 3']],
    ['a bullet with a count', ['- Agent UAT: 3 of 12 FAILED']],
    ['a bullet with a count of runs', ['- Agent UAT: 2/9 runs failed']],
    ['a bullet, ERROR', ['- Agent UAT: ERROR (step 3)']],
    ['a bullet, INCOMPLETE', ['- Agent UAT: INCOMPLETE']],
    ['a heading with another word', ['### Agent UAT: BROKEN']],
    ['the label as a link', ['[Agent UAT](https://example.com/run): FAILED (step 3)']],
    ['the whole line as a link', ['[Agent UAT: FAILED (step 3)](https://example.com/run)']],
    ['the whole line as a reference link', ['[Agent UAT: FAILED][run]', '', '[run]: https://example.com/run']],
    ['a character reference in the label', ['Agent&nbsp;UAT: FAILED (step 3)']],
    ['a letter as a character reference', ['&#65;gent UAT: FAILED (step 3)']],
    ['the colon as a character reference', ['Agent UAT&colon; FAILED (step 3)']],
    ['an escape in the label', ['Agent UAT\\: FAILED (step 3)']],
    ['a hyphen in the label', ['Agent-UAT: FAILED (step 3)']],
    ['a name in brackets', ['Agent UAT (Windows): FAILED (step 3)']],
    ['a name before the colon', ['Agent UAT on Windows: FAILED (step 3)']],
    ['no colon', ['Agent UAT FAILED (step 3)']],
    ['a dash for the colon', ['Agent UAT - FAILED']],
    ['the state in the next table cell', ['| run | result |', '|---|---|', '| Agent UAT | FAILED |']],
  ]) for (const [ending, body] of shapes(`Refs #1\n\n${lines.join('\n')}\n\n${LINE}\n`)) {
    const read = uat.agentUatVerdict(body);
    assert.equal(read.passed, false, `${what} (${ending}): ${read.has}`);
  }
  const OWNER = 'UAT: NOT_REQUIRED (tests prove it)';
  for (const [what, before, after] of [
    ['struck out over several lines', '~~Superseded:', 'by run 2~~'],
    ['struck out by one mark', '~Superseded:', 'by run 2~'],
    ['a link over several lines', '[The run', 'before](https://example.com/run)'],
  ]) for (const [ending, [body, owner]] of [LINE, OWNER].map(line => shapes(`Refs #1\n\n${before}\n${line}\n${after}\n`)).reduce((one, two) => one.map(([name, text], at) => [name, [text, two[at][1]]]))) {
    assert.equal(uat.agentUatVerdict(body).passed, false, `${what} (${ending})`);
    assert.equal(uat.uatVerdict(owner).state, 'invalid', `${what}, the owner line (${ending})`);
  }
});

// Controls: what a body says about its runs beside the one line is no second line.
test('words about the runs beside a passed line do not refuse it', () => {
  for (const lines of [['- Agent UAT: 9/9 runs'], ['- Agent UAT: 12 of 12 on Windows, after 2 failed first'], ['- Agent UAT: 0 failed'], ['Agent UAT covers the installed build.'], ['The agent UAT failed once, then passed.'],
    ['| Agent UAT | Owner UAT |', '|---|---|', '| 9/9 | none |'], ['About ~3 minutes, [run](https://example.com/run):', LINE, 'and ~2 more']]) {
    const body = lines.includes(LINE) ? lines.join('\n') : `${lines.join('\n')}\n\n${LINE}`;
    assert.equal(uat.agentUatVerdict(`${body}\n`).passed, true, lines[0]);
  }
});

// PR 2146 G2 L7: GitHub draws a task box for each of these, so each is an open row: ticked or not, it is no plain row.
test('a task box in a raw list item, or in another spelling, is an open row', () => {
  for (const [what, lines] of [
    ['a raw list item', ['<ul>', '<li>[ ] raw</li>', '</ul>']],
    ['a raw list item with no end tag', ['<ol><li>[ ] raw', '</ol>']],
    ['its box on the next line', ['<ul>', '<li>', '[ ] raw</li>', '</ul>']],
    ['its box in a paragraph of its own', ['<ul>', '<li>', '', '[ ] raw', '', '</li>', '</ul>']],
    ['its box in a raw paragraph', ['<ul><li><p>[ ] raw</p></li></ul>']],
    ['a raw list item in a line of text', ['text <li>[ ] raw</li>']],
    ['a raw list item after a ticked row\'s words', ['- [x] two <li>[ ] raw</li>']],
    ['a raw list item in a table', ['| a |', '|---|', '| <li>[ ] raw</li> |']],
    ['a raw list item with its box ticked', ['<li>[x] raw</li>']],
    ['a character reference for the first bracket', ['- &#91; ] raw']],
    ['a name for it', ['- &lbrack; ] raw']],
    ['one for the last bracket', ['- [ &rsqb; raw']],
    ['one for the space', ['- [&nbsp;] raw']],
    ['one in a raw list item', ['<ul><li>&#x5B; ] raw</li></ul>']],
    ['an escaped bracket', ['- \\[ ] raw']],
    ['a no-break space in a raw list item', ['<ul><li>[\u00a0] raw</li></ul>']],
    ['its brackets on two lines', ['<ul><li>[', '] raw</li></ul>']],
    ['the same with a character reference', ['<ul><li>&#91;', '] raw</li></ul>']],
  ]) for (const [ending, text] of shapes(page(['- [x] one', '', ...lines]))) {
    const { done_when: ticks } = rows.rowTicks(text);
    assert.ok(ticks.ticked < ticks.total, `${what} (${ending}): ${JSON.stringify(ticks)}`);
    assert.ok(rows.uncheckedRows(text) > 0, `${what} (${ending}): the count a close waits for`);
    assert.ok(rows.doneWhenChecks(text).some(row => !row.ticked && /^raw/.test(row.text)), `${what} (${ending}): the open row is listed`);
  }
  // Controls: GitHub draws no box in these.
  for (const line of ['<ul><li>words [ ] raw</li></ul>', '<ul><li><code>[</code> ] raw</li></ul>', '<div>[ ] raw</div>', '<ul><li>[\nx] raw</li></ul>', '<ul><li>words [\n] raw</li></ul>', '- words &#91; ] raw', '- `&#91; ] raw`']) {
    assert.deepEqual(rows.rowTicks(page(['- [x] one', '', line])).done_when, { ticked: 1, total: 1 }, line);
  }
});

test('the owner UAT line is read only where GitHub draws it as the body\'s own text', () => {
  const OWNER = 'UAT: NOT_REQUIRED (tests prove it)';
  assert.equal(uat.uatVerdict(`Refs #1\n\n${OWNER}\n`).state, 'NOT_REQUIRED', 'control');
  for (const [what, body] of [
    ['a line the quote above it takes in', `> a note\n${OWNER}\n`],
    ['a line an unused footnote takes in, which GitHub drops', `Refs #1\n\n[^1]: a note\n${OWNER}\n`],
    ['a line a used footnote takes to the end of the page', `Refs #1[^1]\n\n[^1]: a note\n${OWNER}\n`],
    ['a line a list item\'s fence ended before, beside another', `- item\n  ${FENCE}\nUAT: OWNER_TEST_NEEDED (one step)\n\n${OWNER}\n`],
    ['a line within a link\'s title', `[a](b "c\n${OWNER}\nd")\n`], ['a line within a picture\'s words', `![a\n${OWNER}\nb](c)\n`],
  ]) assert.notEqual(uat.uatVerdict(body).state, 'NOT_REQUIRED', what);
});

test('reading a page takes time in step with its length', () => {
  for (const [what, unit] of [['comment openings', '<!-- a --> <!-- b\n'], ['open tags', '<b> '], ['quotes', '> '], ['backtick runs', '` `` ``` '], ['fences', `- ${FENCE}\n`], ['link openings', '[a]('], ['boxes', '- [ ] a\n'],
    ['raw list items', '<li>[ ] a\n'], ['character references', '&#91;'], ['emoji names', ':x:'], ['agent lines', 'Agent UAT: :x: [a](b) 3 of 12\n\n'], ['wrapped lines', '~a [b\n']]) {
    const build = size => page([unit.repeat(Math.ceil(size / unit.length))]);
    const read = hostile.timing(text => { new GitHubPage(text); rows.rowTicks(text); uat.agentUatVerdict(text); }, build, { maxSize: 1 << 16 });
    assert.ok(read.ok, `${what}: ${read.message}`);
  }
});

// Each of these texts once took four times as long when it was twice as long, but for the one of titles, which guards what reads them now. A page is built anew each time, as the last ones read are kept. A text too quick to measure is made longer until it can be, and no
// time is asked for but the growth: four times the text in no more than 2.5 times 2.5 times the work.
const filled = (unit, size) => unit.repeat(Math.ceil(size / unit.length));
const PAGE_GROWTH = {
  'probe 3, first text': n => `a\n[b](${' '.repeat(n)}x`,
  'probe 3, second text': n => `a\n[b](${' \t'.repeat(n / 4)}x [c](${' \t'.repeat(n / 4)}x`,
  'probe 3, third text': n => `${filled('<b>', n / 2)}\n\n${filled('a <del>b\n\n', n / 2)}`,
  'probe 3, fourth text': n => `${filled('<b>', n / 2)}\n\n| a | b |\n|---|---|\n${filled('| <s>c | d |\n', n / 2)}`,
  'probe 3, fifth text': n => filled('a <s>b <strike>c <code>d <tt>e\n\n', n),
  'probe 3, sixth text': n => `${filled('<b>', n / 2)}\n\n${filled('- a\n\nb\n\n', n / 2)}`,
  'a heading with blanks': n => `# a${' '.repeat(n)}b`,
  'table marks with blanks': n => `a\n|-${' '.repeat(n)}b`,
  'titles that never end': n => `a\n${filled('[b](c "d\\" ', n)}`,
  'end tags that end nothing, behind open ones': n => `<del>${filled('<b>', n / 2)}<div>${filled('</del>', n / 2)}`,
  'tags of a name that only three stay open of': n => `${filled('<s><del>', n / 2)}\n\n${filled('<s>a\n\n', n / 2)}`,
  'a definition of escaped brackets, one too many': n => `[a]: ${filled('(\\)', n)})`,
  'a definition of brackets, one too many': n => `[a]: ${filled('(a)(', n)})`,
  'quotes that end, behind open tags': n => `${filled('<b>', n / 2)}\n\n${filled('> a <i>b\n\n', n / 2)}`,
};
for (const [what, build] of Object.entries(PAGE_GROWTH)) test(`the page reader's work grows in step with the text: ${what}`, () => {
  const read = hostile.timing(text => new GitHubPage(text), build, { maxSize: 1 << 20, maxRatio: 6.25 });
  assert.ok(read.ok, read.message);
});
for (const [what, read, build] of [['a Rows line with blanks', text => prClaims(text), n => `Rows: 1${' '.repeat(n)}x`], ['a line beside wave signs', text => new GitHubPage(text).wrapped(1), n => `x ${'~'.repeat(n)} a\nb\nc~`]]) {
  test(`the work of a reader of one line grows in step with the text: ${what}`, () => { const grown = hostile.timing(text => { read(text); }, build, { maxSize: 1 << 20, maxRatio: 6.25 }); assert.ok(grown.ok, grown.message); });
}

// What a line's reader needs to know of a line that holds no words of its own: a tag's value and a link's title are drawn nowhere.
test('a line that starts within the title of a link is marked, and so is one that holds part of a tag', () => {
  const marks = (...lines) => readPage(lines.join('\n')).lines.map(({ aside, tagged }) => (aside ? 't' : tagged ? 'g' : '-')).join('');
  for (const [lines, said] of [
    [['[a](b "c', 'd', 'e") f', 'g'], '-tt-'], [["![a](<b c> 'd", "e')"], '-t'], [['[a](b (c', 'd))'], '-t'], [['[a](b', '"c', 'd")'], '-tt'], [['[a](b_(c) "d \\"', 'e")'], '-t'], [['[a](b "c") [d](e "f', 'g")'], '-t'],
    // No title: a link that ends before, one that never ends, and quotes of the text.
    [['[a](b "c") "d', 'e"'], '--'], [['[a](b "c', 'd" e'], '--'], [['a (b "c', 'd")'], '--'], [['[a](b)', '"c', 'd")'], '---'], [['- [a](b "c', '- d")'], '--'], [['[a](b "c', '', 'd")'], '---'],
    [['<a title="b', 'c', '">d</a>', 'e'], 'ggg-'], [['<div title="', '# b', '">', 'c'], 'ggg-'], [['a <b>c</b>', 'd'], 'g-'], [['`<b>`', '<!-- a -->'], '--'],
  ]) assert.equal(marks(...lines), said, JSON.stringify(lines));
  for (const body of [`[a](${' '.repeat(60000)}`, '[a](b "'.repeat(8000), '[a](b (\n'.repeat(7000), `[a](b "${'c\n'.repeat(30000)}`]) { const began = Date.now(); readPage(body); assert.ok(Date.now() - began < 20000, body.slice(0, 20)); }
});
