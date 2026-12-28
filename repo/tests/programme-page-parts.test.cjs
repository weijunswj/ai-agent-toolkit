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
const { PageWriter, rowChange, numbering } = require(path.join(SCRIPTS, 'programme-row-write.cjs'));
const { doneWhenChecks } = require(path.join(SCRIPTS, 'programme-child-rows.cjs'));
const { PageEdit, PageWriter: WholePageWriter } = require(path.join(SCRIPTS, 'programme-page-write.cjs'));
const { outsideBlocks } = require(path.join(SCRIPTS, 'programme-page-layout.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');
const { BLOCKS, drawnBlock } = require('./support/programme-page-fixture.cjs');

const repository = 'acme/app';
const [NAV, STATE, TRACE] = BLOCKS, [CURRENT, CONTEXT] = [drawnBlock('CURRENT', 'No heading here.'), drawnBlock('CONTEXT', '# MORE')];
const ROWS = '## DONE WHEN\n\n- [ ] Alpha row\n- [ ] Bravo row\n';
const TASK = `# TASK\n\n## WHY\n\nRows get lost.\n\n${ROWS}`;
const PAGES = {
  'as a pass lays it out': `${NAV}\n\n${TASK}\n${STATE}\n\n${TRACE}\n`,
  'no blank line beside a block': `${NAV}\n${TASK}${STATE}\n${TRACE}\n`,
  'text in every part': `Top words.\n\n${NAV}\n\n${TASK}\n${STATE}\n\nMiddle words.\n\n${TRACE}\n\nLast words.\n\n- [ ] Loose row\n`,
  'words right beside every block': `Top words.\n${NAV}\n${TASK}${STATE}\nMiddle words.\n${TRACE}\nLast words.\n- [ ] Loose row\n`,
  'one block': `${TASK}\n${STATE}\n\nLast words.\n`,
  'no block': `${TASK}\n## Notes\n\nLast words.\n`,
  'no pass yet': `Task words.\n\n${ROWS}`,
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
  ['a pass that draws a first block at the top, and a row', [page => `${CURRENT}\n\n${page}`, above(STATE, () => `\n${NEW}`)]],
  ['a pass that draws one more block below the rows, and a row', [below(STATE, `\n${CONTEXT}\n`), above(STATE, () => `\n${NEW}`)]],
  ['a section at the top of the page, then one right before the block', [page => `## First\n\nA new note.\n\n${page}`, above(STATE, gap => `${gap}## Later\n\nNewer note.\n`)]],
  ['two writers, the last row reworded, then a row right before the block', [swap('Bravo row', 'Bravo row, said better'), above(STATE, () => `\n${NEW}`)]],
  ['two writers, the second from the older page: the last row reworded, and a row right before the block', stale(swap('Bravo row', 'Bravo row, said better'), above(STATE, () => `\n${NEW}`))],
  ['two writers, the second from the older page: the first words below the block reworded, and a line before them', stale(all(swap('Middle words.', 'Middle words, said better.'), swap('Last words.', 'Last words, said better.')), below(STATE, 'A new note.\n'))],
  ['the last block moved right below the first one, and a row', [all(swap(`${TRACE}\n`, ''), below(NAV, `${TRACE}\n`)), above(STATE, () => `\n${NEW}`)]],
  ['a pass that draws a new block right below the rows, and a row above it', [above(STATE, gap => `${gap}${CONTEXT}\n\n`), above(CONTEXT, () => `\n${NEW}`)]],
  ['a pass that draws a new block right below the rows, and a line under it', [above(STATE, gap => `${gap}${CONTEXT}\n\n`), below(CONTEXT, 'A new note.\n')]],
  ['a block that is there twice, and a row above the first one', [below(STATE, `\n${STATE}\n`), above(STATE, () => `\n${NEW}`)]],
  ['a block that is there twice, and a line at the end', [below(STATE, `\n${STATE}\n`), page => `${page}\nA new note.\n`]],
];

// ---- The run ----

const COMMANDS = { 'ticks the first row': ['tick', ['Alpha row']], 'ticks the last row': ['tick', ['Bravo row']], 'adds a row': ['add', ['Echo row']] };
const IN_BETWEEN = swap('## WHY\n', '## WHY\n\nWords in between.\n');
const RUNS = {
  'whole': {}, 'cut off after its edit, then again': { cut: 1 }, 'its first read back failed': { failed: true }, 'CRLF': { crlf: true },
  'an edit in between': { between: IN_BETWEEN }, 'a line at the end in between': { between: page => `${page}\nWords in between.\n`, atEnd: true },
  // `turns`: one command for each edit, another one on the next page. `guessed`: that a write replaced the other writer's edit can only be
  // guessed from the edit list, so the next run may say that it is not certain, with the page right.
  'an edit in between, cut off right after its second edit, then again': { between: IN_BETWEEN, cut: 2, turns: true, guessed: true },
  'another writer makes the very same change first, cut off after its edit, then again': { twin: true, cut: 1, turns: true, guessed: true },
  'the first drawing in between': { between: page => `${NAV}\n\n# TASK\n\n${page.replace('Task words.\n\n', '')}\n${STATE}\n\n${TRACE}\n\nTask words.\n`, only: 'no pass yet' },
  'cut off after its edit, a block drawn at the end, then again': { cut: 1, after: page => (page.includes(CURRENT) ? page : `${page}\n${CURRENT}\n`), turns: true },
};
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

function land({ page, edits, command: [kind, words], cut = 0, failed = false, between = null, after = null, twin = false, crlf = false }) {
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
    if (sends === 1) { if (twin) hand(change.plain); edits.forEach(hand); right(); }
    // An edit made on the page the command had just written, before it puts back what that write replaced.
    if (sends === 2 && between) { hand(between); wanted = between(wanted); }
    return null;
  });
  const run = () => { try { return new PageWriter({ transport: github, repository, pause: () => {} }).write(30, change).outcome; } catch (error) { return error.code || error.message; } };
  const answered = github.request.bind(github);
  if (cut) github.request = (method, ...rest) => { const answer = answered(method, ...rest); if (method === 'PATCH') stopped = sends === cut; return answer; };
  const said = [run()];
  stopped = false; github.request = answered;
  if (after && after(wanted) !== wanted) { hand(after); wanted = after(wanted); }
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
// And in one kind of run: where a line at the end came in between, after an edit that changed what stands above that line; where a block
// was drawn at the end since, after one that put a line there, for nobody can tell on which side of that block it goes; and where a block is
// there twice. Where another writer had made the very same change, it may say so after any edit, but the page has to be right.
// A first drawing moves the words at the top below the blocks, and what another writer had put above them can go either way.
const TWICE = ['a block that is there twice, and a row above the first one', 'a block that is there twice, and a line at the end'];
const MAY_STOP_IN = {
  'the first drawing in between': new Set(['a line at the very top', 'a line in every part', 'a section at the top of the page, then one right before the block']),
  'a line at the end in between': new Set(['a row from the end of the page moved under DONE WHEN', 'the words below the block moved above it', 'a section below the rows\' block', 'a heading right below the block',
    'the words beside a block taken out', ...TWICE]),
  'another writer makes the very same change first, cut off after its edit, then again': new Set(TWICE),
  'cut off after its edit, a block drawn at the end, then again': new Set(['a line right below the last block', 'a line at the very end, no line break', 'a line in every part', ...TWICE]),
};
// A run cut off cannot say what it was in doubt about. Where it had put an edit back already, the next run finds the doubt settled: the
// row that may have been taken out, or the newer wording that may have been taken back, stays on the page, and nothing is off it.
const KEPT_IN_DOUBT = new Set(['two writers, the second takes the first one\'s row out', 'two writers, the second from the older page: the last row reworded, and a row right before the block',
  'two writers, the second from the older page: the first words below the block reworded, and a line before them']);
for (const name of [...MAY_STOP, ...KEPT_IN_DOUBT, ...Object.values(MAY_STOP_IN).flatMap(names => [...names])]) assert.ok(EDITS.some(([edit]) => edit === name), name);
for (const mode of Object.keys(MAY_STOP_IN)) assert.ok(RUNS[mode], mode);
const unsure = said => said.includes('BODY_MOVED') || !(said.includes('DONE') || said.includes('NOOP'));
// Words that stood in two sections and were taken out of one never come back there, whatever the command says.
const STAYS_OUT = 'a note of the same words taken out on one side';
for (const [nth, [layout, page]] of Object.entries(PAGES).entries()) for (const [mode, options] of Object.entries(RUNS)) {
  if (options.only && options.only !== layout) continue;
  test(`what another writer put into one part of the page stays in that part | ${layout} | ${mode}`, () => {
    const wrong = [];
    for (const [at, [name, edits]] of EDITS.entries()) for (const [turn, [does, command]] of Object.entries(COMMANDS).entries()) {
      if (options.turns && (at + nth) % 3 !== turn) continue;
      const run = land({ page, edits: [edits].flat(), command, ...options });
      const [is, right] = [parts(run.body, run.wanted), parts(run.wanted, run.body)], stops = unsure(run.said);
      if (stops && (MAY_STOP.has(name) || MAY_STOP_IN[mode]?.has(name)) && !(name === STAYS_OUT && is.lines.some(line => !right.lines.includes(line)))) continue;
      if (!stops && options.cut && (options.between || options.after) && KEPT_IN_DOUBT.has(name) && is.rows.length >= right.rows.length && is.lines.length >= right.lines.length) continue;
      if ((stops && !options.guessed) || JSON.stringify(is) !== JSON.stringify(right)) wrong.push({ name, does, said: run.said, is, right });
    }
    assert.deepEqual(wrong, []);
  });
}

// One edit put on a page that was changed since: [what, the page the edit was made from, the page it left, the page now, the right page
// (null: it cannot be told)]. The words round the blocks stand below no heading, so only the blocks tell their places apart.
const FROM = `Top words.\n\n${NAV}\n\nMiddle words.\n\n${STATE}\n\nLast words.\n`;
// Two sections in one part of the page.
const TWO = '## One\n\nFirst words.\n\n## Two\n\nSecond words.\n', [one, two] = ['First', 'Second'].map(word => swap(`${word} words.\n`, `${word} words.\n\nA new note.\n`));
const middle = swap('Middle words.\n', 'Middle words.\n\nA new note.\n'), last = swap('Last words.\n', 'Last words.\n\nA new note.\n');
for (const [what, from, to, now, right] of [
  ['the same words in another part are not the words it added', FROM, middle(FROM), last(FROM), null],
  ['the same words in another part are not the words it took out', middle(FROM), FROM, last(FROM), last(FROM)],
  ['the same words in another section are not the words it added', TWO, one(TWO), two(TWO), null],
  ['the same words in another section are not the words it took out', one(TWO), TWO, two(TWO), two(TWO)],
  ['a line below two blocks that changed places since', `${NAV}\n${STATE}\n`, `${NAV}\n${STATE}\nA new note.\n`, `${STATE}\n${NAV}\n`, null],
  ['a line whose neighbour is gone, beside a block that is new since', 'Last words.\n', 'Last words.\nA new note.\n', `${NAV}\n`, null],
  ['a second heading of the same words, beside a block that is new since', '## One\nFirst words.\n', '## One\nFirst words.\n## One\n', `## One\nFirst words.\n${NAV}\n`, null],
  ['a section it added goes below one that came in after it', ...['', '## New\n', '## Later\n', '## Later\n## New\n'].map(text => `Last words.\n${text}`)],
  ['words it added stay above a heading that came in after them', ...['More', 'A new note.\nMore', '## Later\nLater words.\nMore', 'A new note.\n## Later\nLater words.\nMore'].map(text => swap('Middle words.\n', `Middle words.\n${text} words.\n`)(FROM))],
  ['words it took out right beside a block, gone already', swap('Middle words.\n\n', 'Middle words.\n')(FROM), swap('Middle words.\n\n', '')(FROM), swap('Middle words.\n\n', '')(FROM), swap('Middle words.\n\n', '')(FROM)],
]) test(`an edit is put on a page part by part | ${what}`, () => {
  assert.equal(new PageEdit(from, to, outsideBlocks).onto(now), right);
});

test('a writer of whole pages puts a block back as lines like any other, and a row command never does', () => {
  const drawn = below(STATE, `\n${TRACE}\n`), twice = below(STATE, `\n${STATE}\n`), now = middle(FROM);
  assert.equal(new PageEdit(FROM, drawn(FROM)).onto(now), drawn(now));
  // A note beside a block that is new since is for no writer to place, and never goes inside that block.
  assert.equal(new PageEdit('Last words.\n', 'Last words.\nA new note.\n').onto(`Last words.\n${NAV}\n`), null);
  assert.equal(new PageEdit(FROM, drawn(FROM), outsideBlocks).onto(now), now);
  // A block that is there twice reads as text: which of the two this page draws cannot be told.
  assert.equal(new PageEdit(FROM, twice(FROM), outsideBlocks).onto(now), null);
});

// ---- A command run again later ----

// Commands that ended and edits by hand, one after another; a number is the page after that many of them, put back by hand. The last
// command then runs again, and its change is there: it writes nothing, whatever somebody took off the page on purpose since.
const [TICK, UNTICK, ADD] = [['tick', ['Bravo row']], ['tick', ['Bravo row'], false], ['add', ['Echo row']]];
for (const [what, steps, again] of [
  ['a tick taken back with the page before it', [UNTICK, swap('Last words.', 'Last words.\n\nA new note.'), TICK, 1], UNTICK],
  ['two ticks taken back with the page before them', [UNTICK, ['tick', ['Alpha row']], TICK, 1], UNTICK],
  ['a wording taken back', [ADD, ['reword', 'Echo row', 'Echo row, said better'], 1], ADD],
  ['a note taken out', [TICK, swap('Last words.', 'Last words.\n\nA new note.'), 1], TICK],
  ['a row taken out', [ADD, swap('- [ ] Alpha row\n', '')], ADD],
]) test(`a command that runs again later changes nothing | ${what}`, () => {
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  github.addIssue(30, { body: PAGES['no block'] });
  const issue = github.issues.get(30), pages = [issue.body];
  const run = ([kind, ...words]) => new PageWriter({ transport: github, repository, pause: () => {} }).write(30, rowChange[kind](...words)).outcome;
  for (const step of steps) {
    github.clock += 20000;
    if (Array.isArray(step)) run(step); else { github.pageEdits(issue); issue.body = typeof step === 'number' ? pages[step] : step(issue.body); github.pageEdits(issue); }
    pages.push(issue.body);
  }
  github.clock += 20000;
  assert.equal(run(again), 'NOOP');
  assert.equal(issue.body, pages.at(-1));
});
// ---- Break list ----

// Each place where the writer takes two things as the same, leaves something out or says done: the right answer first, then four inputs. The
// plain one, a second command behind it, a second edit at the same moment, and the first read after the command's edit failing.
// A move is an edit by hand, a number (the page after that many moves, put back by hand), 'no text' (the newest edit's text was removed from
// the list), or a run: { does, at: { n: the edits right before its n-th edit }, slow: how long after them it sends its own, cut: stopped right
// after that many, numbers: with the page's first row numbers, whole: a writer of whole pages makes this edit instead }.
const SPLIT = `## WHY\n\nRows get lost.\n\n${ROWS}\n${STATE}\n\nLast words.\n`, UNDRAWN = `Task words.\n\n## WHY\n\nRows get lost.\n\n${ROWS}`;
const [TICKS, ADDS] = [['tick', ['Alpha row']], ['add', ['Echo row']]], echo = '- [ ] Echo row';
const row = swap('- [ ] Bravo row\n', `- [ ] Bravo row\n${NEW}`), noRow = swap(NEW, ''), end = page => `${page}\nA new note.\n`, tick = swap('- [ ] Alpha', '- [x] Alpha');
const twoNotes = all(swap('Rows get lost.\n', 'Rows get lost.\n\nA new note.\n'), end), oneNote = page => page.replace('\nA new note.\n', '');
const drawFirst = page => `${NAV}\n\n# TASK\n\n${page.replace('Task words.\n\n', '')}\n${STATE}\n\nTask words.\n`;
const show = body => plain(body).replace(/^<!-- \S+:BEGIN (\w+)[^]*?:END \1 -->$/gm, '[$1]').split('\n').filter(line => line.trim()).join(' / ');
const RIGHT = '## WHY / Rows get lost. / ## DONE WHEN / - [x] Alpha row / - [ ] Bravo row / - [ ] New row / [STATE] / Last words.', NO_ROW = RIGHT.replace(' / - [ ] New row', '');
const BREAKS = {
  'a heading above a block the other page has not: the row stays in its section': [UNDRAWN, [{ does: TICKS, at: { 1: [row], 2: [drawFirst] } }], ['DONE'], '# TASK / ## WHY / Rows get lost. / ## DONE WHEN / - [x] Alpha row / - [ ] Bravo row / - [ ] New row / Task words.'],
  'a block that changed places tells no side: the row goes by the rest': [`${SPLIT}\n${TRACE}\n`, [{ does: TICKS, at: { 1: [all(swap(`\n${TRACE}\n`, ''), swap(STATE, `${TRACE}\n\n${STATE}`)), row] } }], ['DONE'], RIGHT.replace('[STATE]', '[TRACE] / [STATE]')],
  'a row moved to the other side of a block, the lines in one order as before: it goes there again': [SPLIT.replace(`\n${STATE}`, () => STATE), [{ does: TICKS, at: { 1: [swap(`- [ ] Bravo row\n${STATE}\n`, `${STATE}\n- [ ] Bravo row\n`)] } }], ['DONE'], NO_ROW.replace(' / - [ ] Bravo row / [STATE]', ' / [STATE] / - [ ] Bravo row')],
  'a block that is there twice reads as text: it is not put on another page, and the row beside it is': [SPLIT, [{ does: TICKS, at: { 1: [below(STATE, `\n${STATE}\n`), row] }, cut: 1 }, page => `${page}\n${CURRENT}\n`, { does: TICKS }], ['cut off', 'BODY_MOVED'], `${RIGHT} / [CURRENT]`],
  'a line beside a block that is new since: not put on either side of it': [SPLIT, [{ does: TICKS, at: { 1: [end] }, cut: 1 }, page => `${page}\n${CURRENT}\n`, { does: TICKS }], ['cut off', 'BODY_MOVED'], `${NO_ROW} / [CURRENT]`],
  'a writer of whole pages has the blocks as its own lines: a drawing it replaced comes back': [SPLIT, [{ whole: tick, at: { 1: [below(STATE, `\n${TRACE}\n`), row] } }], ['BODY_MOVED'], RIGHT.replace('[x]', '[ ]').replace('[STATE]', '[STATE] / [TRACE]')],
  'an earlier run\'s second edit, told by the page it puts together': [SPLIT, [{ does: TICKS, at: { 1: [row], 2: [end] }, cut: 2 }, { does: TICKS }], ['cut off', 'BODY_MOVED'], `${RIGHT} / A new note.`],
  'an earlier run\'s second edit, when no other edit is off the page': [SPLIT, [{ does: ['add', ['Own row']], at: { 1: [row] }, cut: 2 }, { does: ['add', ['Own row']] }], ['cut off', 'NOOP'], RIGHT.replace('[x]', '[ ]').replace(NEW.trim(), `${NEW.trim()} / - [ ] Own row`)],
  'an earlier run\'s second edit, told with blank lines aside': [`${SPLIT}\n${TRACE}\n`, [{ does: TICKS, at: { 1: [swap(`\n${TRACE}`, `${NEW}${TRACE}`), swap(`${NEW}${TRACE}`, `\n${TRACE}`), page => `- [ ] Newer row\n${page}`], 2: [swap('Rows get lost.\n', 'Rows get lost.\n\nWords in between.\n')] }, cut: 2 }, { does: TICKS }], ['cut off', 'BODY_MOVED'], `- [ ] Newer row / ${NO_ROW.replace('lost. /', 'lost. / Words in between. /')} / [TRACE]`],
  'an edit that takes off what an older one brought, both to put back': [SPLIT, [{ does: TICKS, at: { 1: [row, swap('- [ ] New row', '- [x] New row')], 2: [end] }, cut: 2 }, { does: TICKS }], ['cut off', 'BODY_MOVED'], `${RIGHT.replace('[ ] New', '[x] New')} / A new note.`],
  'the first row numbers, an edit of their own that wrote over a row': [SPLIT, [{ does: TICKS, numbers: true, at: { 2: [row] }, cut: 2 }, { does: TICKS, numbers: true }], ['cut off', 'BODY_MOVED'], RIGHT],
  'the page a command left, put back by hand: what came after it stays off': [SPLIT, [{ does: TICKS }, row, 1, { does: TICKS }], ['DONE', 'NOOP'], NO_ROW],
  'the very same change by another writer, all in one moment: put back, and said': [SPLIT, [{ does: TICKS, at: { 1: [tick, row] }, cut: 1 }, { does: TICKS }], ['cut off', 'BODY_MOVED'], RIGHT],
  'an edit that was back on the page and went again: it stays off': [SPLIT, [{ does: TICKS, at: { 1: [row] }, cut: 1 }, { does: TICKS }, noRow, { does: TICKS }], ['cut off', 'DONE', 'NOOP'], NO_ROW],
  'the change made by hand long before this command made it, with a note taken off: the note is back, and that is said': [SPLIT, [end, all(tick, page => page.replace('\nA new note.\n', '')), swap('- [x] Alpha', '- [ ] Alpha'), { does: TICKS }, { does: TICKS }], ['DONE', 'BODY_MOVED'], `${NO_ROW} / A new note.`],
  'a row the earlier run\'s second edit put back, then taken off by hand: only what that edit replaced comes back': [SPLIT, [{ does: TICKS, at: { 1: [row], 2: [end] }, cut: 2 }, noRow, { does: TICKS }], ['cut off', 'BODY_MOVED'], `${NO_ROW} / A new note.`],
  'of two lost edits, one put back by hand and taken off again: only the other comes back': [SPLIT, [{ does: TICKS, at: { 1: [end, row] }, cut: 1 }, row, noRow, { does: TICKS }], ['cut off', 'DONE'], `${NO_ROW} / A new note.`],
  'a note taken off by hand, a blank line left, and put on again: nothing was lost': [SPLIT, [{ does: TICKS, at: { 1: [row, end] }, cut: 2 }, page => page.replace('A new note.\n', ''), end, { does: TICKS }], ['cut off', 'NOOP'], `${RIGHT} / A new note.`],
  'a row taken off right before the second write, which brought it back: it is off again': [SPLIT, [row, { does: TICKS, at: { 1: [swap('Rows get lost.\n', 'Rows get lost.\n\nMore words.\n')], 2: [noRow] }, cut: 2 }, { does: TICKS }], ['cut off', 'BODY_MOVED'], NO_ROW.replace('lost. /', 'lost. / More words. /')],
  'an edit whose text was removed from the list since: a lost one still comes back': [SPLIT, [{ does: TICKS, at: { 1: [row] }, cut: 1 }, swap('Last words.', 'Last words!'), 'no text', swap('Last words!', 'Last words.'), { does: TICKS }], ['cut off', 'DONE'], RIGHT],
  'an edit long before the write that replaced it, as on a computer at full load: put back': [SPLIT, [{ does: TICKS, at: { 1: [row] }, slow: 20000, cut: 1 }, { does: TICKS }], ['cut off', 'DONE'], RIGHT],
  'an edit long before the second write, which replaced it: put back, and said': [SPLIT, [{ does: TICKS, at: { 1: [row], 2: [end] }, slow: 20000, cut: 2 }, { does: TICKS }], ['cut off', 'BODY_MOVED'], `${RIGHT} / A new note.`],
  'a row taken off before the first write, one put on before the second: only what is off is made again': [SPLIT, [{ does: TICKS, at: { 1: [swap('- [ ] Bravo row\n', '')], 2: [swap('Alpha row\n', `Alpha row\n${NEW}`)] }, cut: 2 }, { does: TICKS }], ['cut off', 'BODY_MOVED'], RIGHT.replace(' / - [ ] Bravo row', '')],
  'a note put on and taken off again beside a lost one: that one alone comes back': [SPLIT, [{ does: TICKS, at: { 1: [row, end, page => page.replace('A new note.\n', '')] }, cut: 1 }, end, { does: TICKS }], ['cut off', 'DONE'], `${RIGHT} / A new note.`],
  'a row moved, then a page from before the move: the row stays where it was moved to': [SPLIT, [{ does: TICKS, at: { 1: stale(all(swap('- [ ] Bravo row\n', ''), swap('- [ ] Alpha', '- [ ] Bravo row\n- [ ] Alpha')), end) }, cut: 1 }, { does: TICKS }], ['cut off', 'BODY_MOVED'], '## WHY / Rows get lost. / ## DONE WHEN / - [ ] Bravo row / - [x] Alpha row / [STATE] / Last words. / A new note.'],
  'words in two sections, taken out of one: they stay out of that one': [SPLIT, [{ does: TICKS, at: { 1: [twoNotes, oneNote] }, cut: 1 }, { does: TICKS }], ['cut off', 'BODY_MOVED'], `${NO_ROW} / A new note.`],
};
function play(page, moves, { behind = false, second = false, failed = false }) {
  const github = new FakeGitHub({ repository, store: 'acme/state-store' }), said = [], pages = [page];
  github.addIssue(30, { body: page });
  const issue = github.issues.get(30), hand = next => { github.pageEdits(issue); issue.body = next; github.pageEdits(issue); };
  const answered = github.request.bind(github), first = moves.find(move => move.at) ?? moves.find(move => move.does);
  const run = ({ does, whole, numbers = false, at = {}, cut = 0, slow = 0 }, extra) => {
    let sends = 0, reads = 0, stopped = false;
    github.request = (method, ...rest) => {
      if (stopped) throw new Error('cut off');
      if (method === 'PATCH') { sends += 1; for (const edit of [...(at[sends] ?? []), ...(sends === 1 && extra && second ? [swap('Rows get lost.', 'Rows get lost, says a person.')] : [])]) hand(edit(issue.body)); github.clock += slow; }
      if (method === 'POST' && sends === 1 && extra && failed && (reads += 1) === 1) return { status: 502, json: { message: 'bad' } };
      const answer = answered(method, ...rest);
      stopped = method === 'PATCH' && sends === cut;
      return answer;
    };
    const writer = new (whole ? WholePageWriter : PageWriter)({ transport: github, repository, pause: () => {} });
    const change = does && rowChange[does[0]](...does.slice(1));
    try { said.push(whole ? writer.replace(30, issue.body, whole(issue.body)).outcome : writer.write(30, change, () => {}, numbers ? numbering(change, { first: true }) : null).outcome); } catch (error) { said.push(error.code || error.message); }
    github.request = answered;
  };
  for (const move of [...moves, ...(behind ? [{ does: ADDS }] : [])]) {
    github.clock += 20000;
    if (move === 'no text') issue.edits[0].diff = null; else if (typeof move === 'object') run(move, move === first); else hand(typeof move === 'number' ? pages[move] : move(issue.body));
    pages.push(issue.body);
  }
  return { said, page: show(issue.body) };
}

// What a person put on the page after a command had ended, and how that was taken off again: it stays off when the command runs once more,
// after a run that put back what a cut-off one had replaced, and after a whole one with a page that differs in its blank lines or line ends.
const LATER = {
  'a note': [swap('Last words.\n', 'Last words.\n\nLater words.\n'), swap('\nLater words.\n', '')],
  'a tick': [swap('- [ ] Bravo', '- [x] Bravo'), swap('- [x] Bravo', '- [ ] Bravo')],
  'a new row': [swap('- [ ] Bravo row\n', '- [ ] Bravo row\n- [ ] Later row\n'), swap('- [ ] Later row\n', '')],
  'new words of a row': [swap('Bravo row', 'Bravo row, said better'), swap('Bravo row, said better', 'Bravo row')],
  'a row taken off': [swap('- [ ] Bravo row\n', ''), swap('- [x] Alpha row\n', '- [x] Alpha row\n- [ ] Bravo row\n')],
};
const SAVED = { 'as it was': page => page, 'a blank line more': swap('## DONE WHEN\n', '\n## DONE WHEN\n'), 'a line end more': page => `${page}\n`, 'Windows line ends': page => page.replace(/\n/g, '\r\n') };
const RUN = { 'cut off, then run again': [{ does: TICKS, at: { 1: [row] }, cut: 1 }, { does: TICKS }], 'one whole run': [{ does: TICKS, at: { 1: [row] } }] };
for (const [what, [on, off]] of Object.entries(LATER)) for (const [how, saved] of Object.entries(SAVED)) for (const [runs, [first, ...more]] of Object.entries(RUN)) test(`taken off by hand after a command, it stays off when that runs once more | ${what} | ${how} | ${runs}`, () => {
  const { said, page } = play(SPLIT, [first, on, ...more, all(off, saved), { does: TICKS }], {});
  assert.deepEqual({ said: said.slice(1), page }, { said: more.length ? ['DONE', 'NOOP'] : ['NOOP'], page: RIGHT });
});
// One edit by hand that puts lost words back and takes newer ones off reads just like the cut-off run's next edit, so what
// such an edit took off is put back and never called certain.
for (const [what, lost, on, off, numbers, page] of [
  ['a note', row, end, swap('\nA new note.\n', ''), false, `${RIGHT} / A new note.`],
  ['a row that has no number yet', end, page => page.replace(/.*Bravo row\n/, line => line + NEW), noRow, true, `${RIGHT.replace('New row', 'New row / - [ ] Echo row')} / A new note.`],
]) test(`taken off by hand in the edit that puts lost words back, a while later: both are on the page, and that is said | ${what}`, () => {
  const again = { does: TICKS, numbers }, others = numbers ? [{ does: ADDS, numbers }] : [];
  const told = play(SPLIT, [{ ...again, at: { 1: [lost] }, cut: 1 }, ...others, on, all(lost, off), again], {});
  assert.deepEqual({ said: told.said.at(-1), page: told.page }, { said: 'BODY_MOVED', page });
});
const INPUTS = { 'plain': {}, 'a second command behind it': { behind: true }, 'a second edit at the same moment': { second: true }, 'the first read after its edit fails': { failed: true } };
for (const [place, [page, moves, says, right]] of Object.entries(BREAKS)) for (const [input, how] of Object.entries(INPUTS)) test(`break list | ${place} | ${input}`, () => {
  const rows = right.split(' / '), last = rows.slice(0, rows.findIndex(line => line[0] === '[') + 1 || rows.length).findLastIndex(line => /^- \[/.test(line));
  const wanted = how.behind ? [...rows.slice(0, last + 1), echo, ...rows.slice(last + 1)].join(' / ') : how.second ? right.replace('Rows get lost.', 'Rows get lost, says a person.') : right;
  assert.deepEqual(play(page, moves, how), { said: [...says, ...(how.behind ? ['DONE'] : [])], page: wanted });
});
