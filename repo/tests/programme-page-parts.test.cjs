'use strict';

// A task page is cut into parts by the blocks a pass draws on it. What another writer put into one part while a row command
// (programme-row-write.cjs) wrote the page must not end in another part when the command says DONE: a DONE WHEN row below a block is on
// the page and no row reader counts it, so the task reads as finished. The right page is known without the code under test: it is the
// page the other writers left, with the command's own change on it.
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const SCRIPTS = path.join(ROOT, 'skills/github-program-reconciler/scripts');
const { PageWriter, rowChange } = require(path.join(SCRIPTS, 'programme-row-write.cjs'));
const { doneWhenChecks } = require(path.join(SCRIPTS, 'programme-child-rows.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');
const { BLOCKS, drawnBlock } = require('./support/programme-page-fixture.cjs');

const repository = 'acme/app';
const [NAV, STATE, TRACE] = BLOCKS;
const ROWS = '## DONE WHEN\n\n- [ ] Alpha row\n- [ ] Bravo row\n';
const TASK = `# TASK\n\n## WHY\n\nRows get lost.\n\n${ROWS}`;
const PAGES = {
  'as a pass lays it out': `${NAV}\n\n${TASK}\n${STATE}\n\n${TRACE}\n`,
  'no blank line beside a block': `${NAV}\n${TASK}${STATE}\n${TRACE}\n`,
  'text in every part': `Top words.\n\n${NAV}\n\n${TASK}\n${STATE}\n\nMiddle words.\n\n${TRACE}\n\nLast words.\n\n- [ ] Loose row\n`,
  'words right beside every block': `Top words.\n${NAV}\n${TASK}${STATE}\nMiddle words.\n${TRACE}\nLast words.\n- [ ] Loose row\n`,
  'one block': `${TASK}\n${STATE}\n\nLast words.\n`,
  'no block': `${TASK}\n## Notes\n\nLast words.\n`,
};

// ---- What another writer does ----

// The page's text right before and right after a block, blank lines beside it included.
const above = (block, text) => page => page.replace(new RegExp(`\\n*${block.slice(0, 60).replace(/[^\w\s]/g, '\\$&')}`), found => `${text(/^\n*/.exec(found)[0])}${found.replace(/^\n*/, '')}`);
const below = (block, text) => page => page.replace(`${block}\n`, () => `${block}\n${text}`);
const swap = (from, to) => page => page.replace(from, () => to);
const all = (...edits) => page => edits.reduce((text, edit) => edit(text), page);
const NEW = '- [ ] New row\n';
// Two edits, the second made on the page the first one was made on, so it replaced that one.
const stale = (one, two) => { let kept = null; return [page => { kept = page; return one(page); }, () => two(kept)]; };
// [name, the edits, each on the page the one before it left].
const EDITS = [
  ['a row right before the block, on the blank line', above(STATE, () => `\n${NEW}`)],
  ['a row after the blank line, right before the block', above(STATE, gap => `${gap}${NEW}`)],
  ['two rows right before the block', above(STATE, () => `\n${NEW}- [ ] Newer row\n`)],
  ['a row after the last one, the blank line kept', swap('- [ ] Bravo row\n', `- [ ] Bravo row\n${NEW}`)],
  ['a row between the two', swap('- [ ] Bravo row\n', `${NEW}- [ ] Bravo row\n`)],
  ['a row right before the block, the last one reworded', all(above(STATE, () => `\n${NEW}`), swap('Bravo row', 'Bravo row, said better'))],
  ['a row right before the block, the last one taken out', all(above(STATE, () => `\n${NEW}`), swap('- [ ] Bravo row\n', ''))],
  ['a row right before the block with the words of a line below it', all(above(STATE, () => '\n- [ ] Loose row\n'))],
  ['a row right before the block and the same one below it', all(above(STATE, () => `\n${NEW}`), below(STATE, `\n${NEW}`))],
  ['a list under a heading of its own right before the block', above(STATE, gap => `${gap}## Later\n\n${NEW}`)],
  ['a note right before the block', above(STATE, () => '\nA new note.\n')],
  ['the last row moved below the block', all(swap('- [ ] Bravo row\n', ''), below(STATE, '\n- [ ] Bravo row\n'))],
  ['the last row moved to the end of the page', page => `${page.replace('- [ ] Bravo row\n', '')}\n- [ ] Bravo row\n`],
  ['a row from the end of the page moved under DONE WHEN', all(swap('\n- [ ] Loose row\n', ''), swap('- [ ] Bravo row\n', '- [ ] Bravo row\n- [ ] Loose row\n'))],
  ['the words below the block moved above it', all(swap('Last words.\n', ''), above(STATE, gap => `${gap}Last words.\n`))],
  ['a line at the very top', page => `A new note.\n\n${page}`],
  ['a line right below the first block', below(NAV, 'A new note.\n')],
  ['a line right before the first block', above(NAV, gap => `${gap}A new note.\n`)],
  ['a line right below the rows\' block', below(STATE, '\nA new note.\n')],
  ['a row right below the rows\' block', below(STATE, NEW)],
  ['a line right before the last block', above(TRACE, gap => `${gap}A new note.\n`)],
  ['a line right below the last block', below(TRACE, 'A new note.\n')],
  ['a line at the very end, no line break', page => `${page}\nA new note.`],
  ['a section below the rows\' block', below(STATE, `\n## Later\n\n${NEW}`)],
  ['a line on each side of the block', all(above(STATE, () => `\n${NEW}`), below(STATE, '\nA new note.\n'))],
  ['a line in every part', all(page => `First note.\n\n${page}`, below(NAV, '\nSecond note.\n'), above(STATE, () => `\n${NEW}`), below(STATE, '\nThird note.\n'), page => `${page}\nFourth note.\n`)],
  ['the last row and the first words below the block reworded', all(swap('Bravo row', 'Bravo row, said better'), swap('Middle words.', 'Middle words, said better.'), swap('Last words.', 'Last words, said better.'))],
  ['the heading of the rows moved below them', all(swap('## DONE WHEN\n\n', ''), above(STATE, gap => `${gap}## DONE WHEN\n`))],
  ['a heading right before the block', above(STATE, gap => `${gap}## Later\n`)],
  ['a heading right below the block', below(STATE, '\n## Later\n')],
  ['the last row taken out', swap('- [ ] Bravo row\n', '')],
  ['the words beside a block taken out', all(swap('Top words.\n\n', ''), swap('Middle words.\n\n', ''), swap('Last words.\n', ''))],
  ['a note of the same words taken out on one side', [all(above(STATE, () => '\nA new note.\n'), below(STATE, '\nA new note.\n')), swap('\nA new note.\n', '\n')]],
  ['two writers, a row each, right before the block', [above(STATE, () => `\n${NEW}`), above(STATE, () => '\n- [ ] Newer row\n')]],
  ['two writers, one on each side of the block', [above(STATE, () => `\n${NEW}`), below(STATE, '\nA new note.\n')]],
  ['two writers, the second takes the first one\'s row to the other side', [above(STATE, () => `\n${NEW}`), all(swap(NEW, ''), below(STATE, `\n${NEW}`))]],
  ['two writers, the second takes the first one\'s row out', [above(STATE, () => `\n${NEW}`), swap(NEW, '')]],
  ['a pass that draws the block anew, and a row right before it', [swap('# STATUS', '# STATUS, newer'), above(STATE, () => `\n${NEW}`)]],
  ['a pass that draws a first block at the top, and a row', [page => `${drawnBlock('BAND', 'Band')}\n\n${page}`, above(STATE, () => `\n${NEW}`)]],
  ['a pass that draws one more block below the rows, and a row', [below(STATE, `\n${drawnBlock('CONTEXT', '# MORE')}\n`), above(STATE, () => `\n${NEW}`)]],
  ['a section at the top of the page, then one right before the block', [page => `## First\n\nA new note.\n\n${page}`, above(STATE, gap => `${gap}## Later\n\nNewer note.\n`)]],
  ['two writers, the last row reworded, then a row right before the block', [swap('Bravo row', 'Bravo row, said better'), above(STATE, () => `\n${NEW}`)]],
  ['two writers, the second from the older page: the last row reworded, and a row right before the block', stale(swap('Bravo row', 'Bravo row, said better'), above(STATE, () => `\n${NEW}`))],
  ['two writers, the second from the older page: the first words below the block reworded, and a line before them', stale(all(swap('Middle words.', 'Middle words, said better.'), swap('Last words.', 'Last words, said better.')), below(STATE, 'A new note.\n'))],
  ['the last block moved right below the first one, and a row', [all(swap(`${TRACE}\n`, ''), below(NAV, `${TRACE}\n`)), above(STATE, () => `\n${NEW}`)]],
];

// ---- The run ----

const COMMANDS = { 'ticks the first row': ['tick', ['Alpha row']], 'ticks the last row': ['tick', ['Bravo row']], 'adds a row': ['add', ['Echo row']] };
const RUNS = { 'whole': {}, 'cut off after its edit, then again': { cut: true }, 'its first read back failed': { failed: true }, 'an edit in between': { between: swap('## WHY\n', '## WHY\n\nWords in between.\n') }, 'a line at the end in between': { between: page => `${page}\nWords in between.\n`, atEnd: true }, 'CRLF': { crlf: true } };
const MARKER = /^<!-- AI-AGENT-TOOLKIT:programme-state:(BEGIN|END) (\w+)/;
const plain = body => body.replace(/\r\n/g, '\n').replace(/^<!-- programme-rows last=\d+ -->\n?/gm, '').replace(/\*\*\d+\.\*\* /g, '');
const blocksOf = body => plain(body).split('\n').flatMap(line => MARKER.exec(line)?.[1] === 'END' ? [MARKER.exec(line)[2]] : []);
// Every line another writer has outside the blocks, with the blocks above it that `other` holds too, in no order, and the rows a row
// reader counts. A row command draws no block: one it replaced comes back with the next pass. Its own row standing twice moves no one's.
function parts(body, other) {
  const over = [], out = [], shared = blocksOf(other);
  let inside = false;
  for (const line of plain(body).split('\n')) {
    const mark = MARKER.exec(line);
    if (mark) { inside = mark[1] === 'BEGIN'; if (!inside && shared.includes(mark[2])) over.push(mark[2]); } else if (!inside && line.trim() && !line.includes('Echo row')) out.push(`${[...over].sort().join('+')} | ${line}`);
  }
  return { lines: out.sort(), rows: doneWhenChecks(body).map(row => `${row.ticked ? 'x' : '-'} ${row.text.replace(/^\*\*\d+\.\*\* /, '')}`).sort() };
}

function land({ page, edits, command: [kind, words], cut = false, failed = false, between = null, crlf = false }) {
  const github = new FakeGitHub({ repository, store: 'acme/state-store' }), ends = text => (crlf ? text.replace(/\r?\n/g, '\r\n') : text);
  github.addIssue(30, { body: ends(page) });
  const issue = github.issues.get(30), change = rowChange[kind](words);
  const hand = edit => { github.pageEdits(issue); issue.body = ends(edit(issue.body.replace(/\r\n/g, '\n'))); github.pageEdits(issue); };
  let sends = 0, stopped = false, reads = 0, wanted = null;
  // The page as it has to be: with the command's change on it, once.
  const right = () => { try { wanted = change.plain(issue.body); } catch { wanted = issue.body; } };
  github.intercept(call => {
    if (stopped) throw new Error('cut off');
    if (call.method === 'POST' && sends === 1 && failed && (reads += 1) === 1) return { status: 502, json: { message: 'bad' } };
    if (call.method !== 'PATCH') return null;
    sends += 1;
    if (sends === 1) { edits.forEach(hand); right(); }
    // An edit made on the page the command had just written, before it puts back what that write replaced.
    if (sends === 2 && between) { hand(between); wanted = between(wanted); }
    return null;
  });
  const run = () => { try { return new PageWriter({ transport: github, repository, pause: () => {} }).write(30, change).outcome; } catch (error) { return error.code || error.message; } };
  const answered = github.request.bind(github);
  if (cut) github.request = (method, ...rest) => { const answer = answered(method, ...rest); if (method === 'PATCH') stopped = true; return answer; };
  const said = [run()];
  stopped = false; github.request = answered;
  if (said[0] !== 'DONE') said.push(run());
  return { said, body: issue.body, wanted };
}

// ---- The rule ----

// Only here may a command stop, or say that it is not certain: the row it ticks is gone or moved, the heading went away from its rows, an
// edit took back, moved or wrote over what another had just made, or a block changed places. After any other edit it has to end in DONE.
const MAY_STOP = new Set(['a row right before the block, the last one taken out', 'the last row moved below the block', 'the last row moved to the end of the page', 'the last row taken out',
  'the heading of the rows moved below them', 'a note of the same words taken out on one side', 'two writers, the second takes the first one\'s row out',
  'two writers, the second takes the first one\'s row to the other side', 'the last block moved right below the first one, and a row',
  'two writers, the second from the older page: the last row reworded, and a row right before the block',
  'two writers, the second from the older page: the first words below the block reworded, and a line before them']);
// And in the run with a line at the end in between, after an edit that changed what stands above that line.
const MAY_STOP_AT_END = new Set(['a row from the end of the page moved under DONE WHEN', 'the words below the block moved above it', 'a section below the rows\' block', 'a heading right below the block',
  'the words beside a block taken out']);
for (const name of [...MAY_STOP, ...MAY_STOP_AT_END]) assert.ok(EDITS.some(([edit]) => edit === name), name);
const unsure = said => said.includes('BODY_MOVED') || !(said.includes('DONE') || said.includes('NOOP'));
// Words that stood in two sections and were taken out of one can come back there after a cut-off run, on a page without blocks too.
const COMES_BACK = 'a note of the same words taken out on one side';
for (const [layout, page] of Object.entries(PAGES)) for (const [mode, options] of Object.entries(RUNS)) {
  test(`what another writer put into one part of the page stays in that part | ${layout} | ${mode}`, () => {
    const wrong = [];
    for (const [name, edits] of EDITS) for (const [does, command] of Object.entries(COMMANDS)) {
      const run = land({ page, edits: [edits].flat(), command, ...options });
      if (unsure(run.said) && (MAY_STOP.has(name) || (options.atEnd && MAY_STOP_AT_END.has(name)))) continue;
      const [is, right] = [parts(run.body, run.wanted), parts(run.wanted, run.body)];
      if (name === COMES_BACK && options.cut) is.lines = is.lines.filter(line => right.lines.includes(line));
      if (unsure(run.said) || JSON.stringify(is) !== JSON.stringify(right)) wrong.push({ name, does, said: run.said, is, right });
    }
    assert.deepEqual(wrong, []);
  });
}

// One edit put on a page that was changed since: [what, the page the edit was made from, the page it left, the page now, the right page
// (null: it cannot be told)]. The words of all three stand below no heading, so only the blocks tell their places apart.
const FROM = `Top words.\n\n${NAV}\n\nMiddle words.\n\n${STATE}\n\nLast words.\n`;
const middle = swap('Middle words.\n', 'Middle words.\n\nA new note.\n'), last = swap('Last words.\n', 'Last words.\n\nA new note.\n');
for (const [what, from, to, now, right] of [
  ['the same words in another part are not the words it added', FROM, middle(FROM), last(FROM), null],
  ['the same words in another part are not the words it took out', middle(FROM), FROM, last(FROM), last(FROM)],
  ['words it added stay above a heading that came in after them', ...['More', 'A new note.\nMore', '## Later\nLater words.\nMore', 'A new note.\n## Later\nLater words.\nMore'].map(text => swap('Middle words.\n', `Middle words.\n${text} words.\n`)(FROM))],
  ['words it took out right beside a block, gone already', swap('Middle words.\n\n', 'Middle words.\n')(FROM), swap('Middle words.\n\n', '')(FROM), swap('Middle words.\n\n', '')(FROM), swap('Middle words.\n\n', '')(FROM)],
]) test(`an edit is put on a page part by part | ${what}`, () => {
  const { PageEdit } = require(path.join(SCRIPTS, 'programme-page-write.cjs'));
  const { outsideBlocks } = require(path.join(SCRIPTS, 'programme-page-layout.cjs'));
  assert.equal(new PageEdit(from, to, outsideBlocks).onto(now), right);
});
