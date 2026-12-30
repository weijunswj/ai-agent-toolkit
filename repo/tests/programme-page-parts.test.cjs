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
  // `turns`: one command for each edit, another one on the next page. `named`: that a write replaced the other writer's edit can only be
  // guessed from the edit list, so the next run writes nothing and names every line that may be lost.
  'an edit in between, cut off right after its second edit, then again': { between: IN_BETWEEN, cut: 2, turns: true, named: true },
  'another writer makes the very same change first, cut off after its edit, then again': { twin: true, cut: 1, turns: true, named: true },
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
  let sends = 0, stopped = false, reads = 0, wanted = null, told = '', before = null;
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
  const run = () => { try { return new PageWriter({ transport: github, repository, pause: () => {} }).write(30, change).outcome; } catch (error) { told = error.message; return error.code || error.message; } };
  const answered = github.request.bind(github);
  if (cut) github.request = (method, ...rest) => { const answer = answered(method, ...rest); if (method === 'PATCH') stopped = sends === cut; return answer; };
  const said = [run()];
  stopped = false; github.request = answered;
  if (after && after(wanted) !== wanted) { hand(after); wanted = after(wanted); }
  if (said[0] !== 'DONE') { before = issue.body; said.push(run()); }
  return { said, told, before, body: issue.body, wanted };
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
// there twice. Where another writer had made the very same change, it may say so after any edit, but it has to name what is off the page.
// A first drawing moves the words at the top below the blocks, and what another writer had put above them can go either way.
const TWICE = ['a block that is there twice, and a row above the first one', 'a block that is there twice, and a line at the end'];
const MAY_STOP_IN = {
  // The second copy of the block goes on no page again, so it is named.
  'cut off after its edit, then again': new Set(TWICE),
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
// Whether a run that left the page as it was names each line that is off its place, and each that should not be on the page unless one of
// the others belongs there instead.
const names = (run, is, right) => {
  const [off, over] = [[right, is], [is, right]].map(([one, other]) => one.lines.filter(line => !other.lines.includes(line)));
  const silent = lines => lines.filter(line => !run.told.includes(`"${line.split(' | ')[1]}"`));
  return run.body === run.before && !silent(off).length && silent(over).length <= off.length;
};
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
      if (stops ? !(options.named && names(run, is, right)) : JSON.stringify(is) !== JSON.stringify(right)) wrong.push({ name, does, said: run.said, told: run.told, is, right });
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
  // A line whose neighbours are gone stands between the nearest lines above and below that are left: a block higher up has no say, and
  // with one between those two it cannot be told on which side.
  assert.equal(new PageEdit(`## One\n${TRACE}\nFirst.\nLast.\n`, `## One\n${TRACE}\nFirst.\nA new note.\nLast.\n`).onto(`${STATE}\n## One\n${TRACE}\nLast.\n`), `${STATE}\n## One\n${TRACE}\nA new note.\nLast.\n`);
  assert.equal(new PageEdit('## One\nFirst.\nLast.\n', '## One\nA new note.\nFirst.\nLast.\n').onto(`## One\n${STATE}\nLast.\n`), null);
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
// the list; { textless: n } that of the n-th before it), or a run: { does, at: { n: the edits right before its n-th edit }, slow: how long after
// them it sends its own, waits: the edits while it waits after its first one, cut: stopped right after that many, numbers: with the page's
// first row numbers, whole: a writer of whole pages makes this edit instead }. Last, the lines a command names, which it does
// not write, and whether the second edit at the same moment is one of them.
const SPLIT = `## WHY\n\nRows get lost.\n\n${ROWS}\n${STATE}\n\nLast words.\n`, UNDRAWN = `Task words.\n\n## WHY\n\nRows get lost.\n\n${ROWS}`;
const [TICKS, ADDS] = [['tick', ['Alpha row']], ['add', ['Echo row']]], echo = '- [ ] Echo row';
const row = swap('- [ ] Bravo row\n', `- [ ] Bravo row\n${NEW}`), noRow = page => page.replace(/^- \[ \] (\*\*\d+\.\*\* )?New row\n/m, ''), end = page => `${page}\nA new note.\n`, tick = swap('- [ ] Alpha', '- [x] Alpha');
const mark = (word, from, to) => page => page.replace(new RegExp(`^- \\[${from}\\] (?=(\\*\\*\\d+\\.\\*\\* )?${word})`, 'm'), `- [${to}] `);
const twoNotes = all(swap('Rows get lost.\n', 'Rows get lost.\n\nA new note.\n'), end), oneNote = page => page.replace('\nA new note.\n', '');
const drawFirst = page => `${NAV}\n\n# TASK\n\n${page.replace('Task words.\n\n', '')}\n${STATE}\n\nTask words.\n`;
const show = body => plain(body).replace(/^<!-- \S+:BEGIN (\w+)[^]*?:END \1 -->$/gm, '[$1]').split('\n').filter(line => line.trim()).join(' / ');
const RIGHT = '## WHY / Rows get lost. / ## DONE WHEN / - [x] Alpha row / - [ ] Bravo row / - [ ] New row / [STATE] / Last words.', NO_ROW = RIGHT.replace(' / - [ ] New row', '');
// A row put on between a tick and its taking off: a page without that row reads as made by hand, or as a page from before it.
const TWO_WAYS = [swap('- [ ] Bravo', '- [x] Bravo'), swap('Bravo row\n', `Bravo row\n${NEW}`), swap('- [x] Bravo', '- [ ] Bravo')];
const more = swap('Rows get lost.\n', 'Rows get lost.\n\nMore words.\n');
// The command's own change by hand, and taken back, long before the command runs. Then a page from before the note, with Bravo ticked.
const [BY_HAND, OLDER] = [[tick, swap('- [x] Alpha', '- [ ] Alpha')], () => stale(end, mark('Bravo', ' ', 'x'))], BRAVO = '"- [x] Bravo row"', PUT_BACK = '"A new note."';
const BREAKS = {
  'a heading above a block the other page has not: the row stays in its section': [UNDRAWN, [{ does: TICKS, at: { 1: [row], 2: [drawFirst] } }], ['DONE'], '# TASK / ## WHY / Rows get lost. / ## DONE WHEN / - [x] Alpha row / - [ ] Bravo row / - [ ] New row / Task words.'],
  'a block that changed places tells no side: the row goes by the rest': [`${SPLIT}\n${TRACE}\n`, [{ does: TICKS, at: { 1: [all(swap(`\n${TRACE}\n`, ''), swap(STATE, `${TRACE}\n\n${STATE}`)), row] } }], ['DONE'], RIGHT.replace('[STATE]', '[TRACE] / [STATE]')],
  'a row moved to the other side of a block, the lines in one order as before: it goes there again': [SPLIT.replace(`\n${STATE}`, () => STATE), [{ does: TICKS, at: { 1: [swap(`- [ ] Bravo row\n${STATE}\n`, `${STATE}\n- [ ] Bravo row\n`)] } }], ['DONE'], NO_ROW.replace(' / - [ ] Bravo row / [STATE]', ' / [STATE] / - [ ] Bravo row')],
  'a block that is there twice reads as text: it is not put on another page, and the row beside it is': [SPLIT, [{ does: TICKS, at: { 1: [below(STATE, `\n${STATE}\n`), row] }, cut: 1 }, page => `${page}\n${CURRENT}\n`, { does: TICKS }], ['cut off', 'BODY_MOVED'], `${RIGHT} / [CURRENT]`, STATE.split('\n').filter(line => line.trim()).map(line => `"${line}"`)],
  'a block that is there twice, right after the run was cut off: named, and the row beside it is put back': [SPLIT, [{ does: TICKS, at: { 1: [row, below(STATE, `\n${STATE}\n`)] }, cut: 1 }, { does: TICKS }], ['cut off', 'BODY_MOVED'], RIGHT, STATE.split('\n').filter(line => line.trim()).map(line => `"${line}"`)],
  'a line beside a block that is new since: not put on either side of it': [SPLIT, [{ does: TICKS, at: { 1: [end] }, cut: 1 }, page => `${page}\n${CURRENT}\n`, { does: TICKS }], ['cut off', 'BODY_MOVED'], `${NO_ROW} / [CURRENT]`, ['"A new note."']],
  'a writer of whole pages has the blocks as its own lines: a drawing it replaced comes back': [SPLIT, [{ whole: tick, at: { 1: [below(STATE, `\n${TRACE}\n`), row] } }], ['BODY_MOVED'], RIGHT.replace('[x]', '[ ]').replace('[STATE]', '[STATE] / [TRACE]')],
  'an earlier run\'s second edit, told by the page it puts together: what it replaced is named': [SPLIT, [{ does: TICKS, at: { 1: [row], 2: [end] }, cut: 2 }, { does: TICKS }], ['cut off', 'BODY_MOVED'], RIGHT, ['"A new note."']],
  'an earlier run\'s second edit, when no other edit is off the page': [SPLIT, [{ does: ['add', ['Own row']], at: { 1: [row] }, cut: 2 }, { does: ['add', ['Own row']] }], ['cut off', 'NOOP'], RIGHT.replace('[x]', '[ ]').replace(NEW.trim(), `${NEW.trim()} / - [ ] Own row`)],
  'a row added at the moment of the command\'s own: it comes back above that one, where it was': [SPLIT, [{ does: ['add', ['Own row']], at: { 1: [row] }, cut: 1 }, { does: ['add', ['Own row']] }], ['cut off', 'DONE'], RIGHT.replace('[x]', '[ ]').replace(NEW.trim(), `${NEW.trim()} / - [ ] Own row`)],
  'a row put on and taken off again, which the run\'s second edit put back: named': [SPLIT, [{ does: TICKS, at: { 1: [above(STATE, () => `\n${NEW}`), swap(NEW, '')] }, cut: 2 }, { does: TICKS }], ['cut off', 'BODY_MOVED'], RIGHT, ['"- [ ] New row"']],
  'an earlier run\'s second edit, told with blank lines aside': [`${SPLIT}\n${TRACE}\n`, [{ does: TICKS, at: { 1: [swap(`\n${TRACE}`, `${NEW}${TRACE}`), swap(`${NEW}${TRACE}`, `\n${TRACE}`), page => `- [ ] Newer row\n${page}`], 2: [swap('Rows get lost.\n', 'Rows get lost.\n\nWords in between.\n')] }, cut: 2 }, { does: TICKS }], ['cut off', 'BODY_MOVED'], `- [ ] Newer row / ${NO_ROW} / [TRACE]`, ['"Words in between."']],
  'an edit that takes off what an older one brought, both to put back': [SPLIT, [{ does: TICKS, at: { 1: [row, swap('- [ ] New row', '- [x] New row')], 2: [end] }, cut: 2 }, { does: TICKS }], ['cut off', 'BODY_MOVED'], RIGHT.replace('[ ] New', '[x] New'), ['"A new note."']],
  'the first row numbers, an edit of their own that wrote over a row': [SPLIT, [{ does: TICKS, numbers: true, at: { 2: [row] }, cut: 2 }, { does: TICKS, numbers: true }], ['cut off', 'BODY_MOVED'], NO_ROW, ['"- [ ] New row"']],
  'the first row numbers, written over a row and a tick that this command takes off: only the row is named': [SPLIT, [{ does: ['tick', ['Bravo row'], false], numbers: true, at: { 1: [row, swap('- [ ] Bravo', '- [x] Bravo')] }, cut: 1 }, { does: ['tick', ['Bravo row'], false], numbers: true }], ['cut off', 'BODY_MOVED'], NO_ROW.replace('[x]', '[ ]'), ['"- [ ] New row"'], true],
  'the first row numbers, written over a row when the change was there before: named': [SPLIT, [{ does: ['tick', ['Bravo row'], false], numbers: true, at: { 1: [row] }, cut: 1 }, { does: ['tick', ['Bravo row'], false], numbers: true }], ['cut off', 'BODY_MOVED'], NO_ROW.replace('[x]', '[ ]'), ['"- [ ] New row"'], true],
  'a drawing and a blank line that one whole run wrote over: both are back': [SPLIT, [{ does: TICKS, at: { 1: [swap('get lost.\n', 'get lost.\n\n'), below(STATE, `\n${TRACE}\n`)] } }], ['DONE'], `${NO_ROW.replace(' / Last words.', '')} / [TRACE] / Last words.`],
  'the page a command left, put back by hand: what came after it stays off': [SPLIT, [{ does: TICKS }, row, 1, { does: TICKS }], ['DONE', 'NOOP'], NO_ROW],
  'the very same change by another writer, all in one moment: the row is named': [SPLIT, [{ does: TICKS, at: { 1: [tick, row] }, cut: 1 }, { does: TICKS }], ['cut off', 'BODY_MOVED'], NO_ROW, ['"- [ ] New row"'], true],
  'an edit that was back on the page and went again: it stays off': [SPLIT, [{ does: TICKS, at: { 1: [row] }, cut: 1 }, { does: TICKS }, noRow, { does: TICKS }], ['cut off', 'DONE', 'NOOP'], NO_ROW],
  'the change made by hand long before this command made it, with a note taken off: the page stays': [SPLIT, [end, all(tick, page => page.replace('\nA new note.\n', '')), swap('- [x] Alpha', '- [ ] Alpha'), { does: TICKS }, { does: TICKS }], ['DONE', 'BODY_MOVED'], NO_ROW, ['"A new note."']],
  'a row the earlier run\'s second edit put back, then taken off by hand: only what that edit replaced is named': [SPLIT, [{ does: TICKS, at: { 1: [row], 2: [end] }, cut: 2 }, noRow, { does: TICKS }], ['cut off', 'BODY_MOVED'], NO_ROW, ['"A new note."']],
  'of two lost edits, one put back by hand and taken off again: only the other comes back': [SPLIT, [{ does: TICKS, at: { 1: [end, row] }, cut: 1 }, row, noRow, { does: TICKS }], ['cut off', 'DONE'], `${NO_ROW} / A new note.`],
  'a note taken off by hand, a blank line left, and put on again: nothing was lost': [SPLIT, [{ does: TICKS, at: { 1: [row, end] }, cut: 2 }, page => page.replace('A new note.\n', ''), end, { does: TICKS }], ['cut off', 'NOOP'], `${RIGHT} / A new note.`],
  'a row taken off right before the second write, which brought it back: read as a page from before that row, so the row stays': [SPLIT, [row, { does: TICKS, at: { 1: [swap('Rows get lost.\n', 'Rows get lost.\n\nMore words.\n')], 2: [noRow] }, cut: 2 }, { does: TICKS }], ['cut off', 'NOOP'], RIGHT.replace('lost. /', 'lost. / More words. /')],
  'an edit whose text was removed from the list since, which may have held the lost one: that one is named': [SPLIT, [{ does: TICKS, at: { 1: [row] }, cut: 1 }, swap('Last words.', 'Last words!'), 'no text', swap('Last words!', 'Last words.'), { does: TICKS }], ['cut off', 'BODY_MOVED'], NO_ROW, ['"- [ ] New row"'], true],
  'the text of an earlier run\'s second edit removed since: what that one replaced is named': [SPLIT, [{ does: TICKS, at: { 1: [row], 2: [end] }, cut: 2 }, swap('Last words.', 'Last words!'), { textless: 1 }, { does: TICKS }], ['cut off', 'BODY_MOVED'], RIGHT.replace('words.', 'words!'), ['"A new note."']],
  'a note taken off by hand after a whole run, in an edit whose text was removed since: nothing to name': [SPLIT, [{ does: TICKS, at: { 1: [row] } }, end, oneNote, swap('Last words.', 'Last words!'), { textless: 1 }, { does: TICKS }], ['DONE', 'NOOP'], RIGHT.replace('words.', 'words!')],
  'a note taken off by hand before the command came, in an edit whose text was removed since: nothing to name': [SPLIT, [end, oneNote, swap('Last words.', 'Last words!'), { textless: 1 }, { does: TICKS }, { does: TICKS }], ['DONE', 'NOOP'], NO_ROW.replace('words.', 'words!')],
  'of two lost lines, one put on again and taken off by hand: only the other is named': [SPLIT, [{ does: TICKS, at: { 1: [swap('Rows get lost.\n', 'Rows get lost.\n\nMore words.\n')], 2: [all(row, end)] }, cut: 2 }, end, swap('Last words.', 'Last words!'), oneNote, { does: TICKS }], ['cut off', 'BODY_MOVED'], NO_ROW.replace('lost. /', 'lost. / More words. /').replace('Last words.', 'Last words!'), ['"- [ ] New row"']],
  'a row taken off by hand, which may as well be a page from before that row: it is back with the command\'s write, and named': [SPLIT, [...TWO_WAYS, { does: TICKS, at: { 1: [noRow] }, cut: 1 }, { does: TICKS }], ['cut off', 'BODY_MOVED'], RIGHT, ['"- [ ] New row"']],
  'the same, and somebody edits the page before the command runs again: still named': [SPLIT, [...TWO_WAYS, { does: TICKS, at: { 1: [noRow] }, cut: 1 }, swap('Last words.', 'Last words!'), { does: TICKS }], ['cut off', 'BODY_MOVED'], RIGHT.replace('words.', 'words!'), ['"- [ ] New row"']],
  'an edit that takes a tick off and puts an older note back, right under the newest edit: named': [SPLIT, [more, all(swap('\nMore words.\n', ''), end), all(oneNote, swap('- [ ] Bravo', '- [x] Bravo')), more, { does: TICKS, at: { 1: [all(swap('- [x] Bravo', '- [ ] Bravo'), end)] }, cut: 1 }, { does: TICKS }], ['cut off', 'BODY_MOVED'], NO_ROW.replace('lost. /', 'lost. / More words. /').replace('[ ] Bravo', '[x] Bravo'), ['"- [ ] Bravo row"', '"A new note."']],
  'a tick taken off by hand, which a second run that only numbers a new row put back: named': [SPLIT, [{ does: TICKS, numbers: true }, swap('Bravo row\n', `Bravo row\n${NEW}`), page => page.replace(/\[ \] (\S+ Bravo)/, '[x] $1').replace('## DONE', '\n## DONE'), { does: TICKS, numbers: true, at: { 1: [page => page.replace(/\[x\] (\S+ Bravo)/, '[ ] $1')] }, cut: 1 }, { does: TICKS, numbers: true }], ['DONE', 'cut off', 'BODY_MOVED'], RIGHT.replace('[ ] Bravo', '[x] Bravo'), ['"- [ ] **2.** Bravo row"'], true],
  'a row, then another command\'s older page without it, both put back by a whole run: nothing to name once somebody has edited the page since': [SPLIT, [{ does: TICKS, at: { 1: [row, all(noRow, end)] } }, swap('Last words.', 'Last words!'), { does: TICKS }], ['BODY_MOVED', 'NOOP'], `${RIGHT.replace('words.', 'words!')} / A new note.`],
  'one note lost in two places: named once, with how often': [SPLIT, [{ does: TICKS, at: { 1: [row], 2: [twoNotes] }, cut: 2 }, { does: TICKS }], ['cut off', 'BODY_MOVED'], RIGHT, ['"A new note." (2 times)']],
  'blank lines that the second write took off: no words are lost, so nothing is named': [SPLIT, [{ does: TICKS, at: { 1: [below(STATE, `\n${STATE}\n`)], 2: [swap('get lost.\n', 'get lost.\n\n')] }, cut: 2 }, swap('Last words', 'Final words'), { does: TICKS }], ['cut off', 'NOOP'], NO_ROW.replace('[STATE] / Last', '[STATE] / [STATE] / Final')],
  'an edit long before the write that replaced it, as on a computer at full load: put back': [SPLIT, [{ does: TICKS, at: { 1: [row] }, slow: 20000, cut: 1 }, { does: TICKS }], ['cut off', 'DONE'], RIGHT],
  'an edit long before the second write, which replaced it: named': [SPLIT, [{ does: TICKS, at: { 1: [row], 2: [end] }, slow: 20000, cut: 2 }, { does: TICKS }], ['cut off', 'BODY_MOVED'], RIGHT, ['"A new note."']],
  'a row taken off before the first write, one put on before the second: only what is off is named': [SPLIT, [{ does: TICKS, at: { 1: [swap('- [ ] Bravo row\n', '')], 2: [swap('Alpha row\n', `Alpha row\n${NEW}`)] }, cut: 2 }, { does: TICKS }], ['cut off', 'BODY_MOVED'], NO_ROW.replace(' / - [ ] Bravo row', ''), ['"- [ ] New row"']],
  'a note put on and taken off again beside a lost one: that one alone comes back': [SPLIT, [{ does: TICKS, at: { 1: [row, end, page => page.replace('A new note.\n', '')] }, cut: 1 }, end, { does: TICKS }], ['cut off', 'DONE'], `${RIGHT} / A new note.`],
  'a row moved, then a page from before the move: what is off is named, and not this command\'s own row': [SPLIT, [{ does: TICKS, at: { 1: stale(all(swap('- [ ] Bravo row\n', ''), swap('- [ ] Alpha', '- [ ] Bravo row\n- [ ] Alpha')), end) }, cut: 1 }, { does: TICKS }], ['cut off', 'BODY_MOVED'], NO_ROW, ['"A new note."']],
  'the change made and taken back by hand before, then a cut-off run that wrote over a note and an older page: both are named (#2366 row 98)': [SPLIT, [...BY_HAND, { does: TICKS, at: { 1: OLDER() }, cut: 1 }, { does: TICKS }], ['cut off', 'BODY_MOVED'], NO_ROW, [PUT_BACK, BRAVO], true],
  'the same after a whole run of the command itself, whose tick a person took back': [SPLIT, [{ does: TICKS }, BY_HAND[1], { does: TICKS, at: { 1: OLDER() }, cut: 1 }, { does: TICKS }], ['DONE', 'cut off', 'BODY_MOVED'], NO_ROW, [PUT_BACK, BRAVO], true],
  'the same, and the run was cut off after its second write, which put both back and wrote over a row': [SPLIT, [...BY_HAND, { does: TICKS, at: { 1: OLDER(), 2: [row] }, cut: 2 }, { does: TICKS }], ['cut off', 'BODY_MOVED'], `${NO_ROW.replace('[ ] Bravo', '[x] Bravo')} / A new note.`, ['"- [ ] New row"']],
  'the same, where the command\'s own row was not on the page at first': [SPLIT, [swap('- [ ] Alpha row\n', ''), swap('- [ ] Bravo row\n', '- [ ] Alpha row\n- [ ] Bravo row\n'), ...BY_HAND, { does: TICKS, at: { 1: OLDER() }, cut: 1 }, { does: TICKS }], ['cut off', 'BODY_MOVED'], NO_ROW, [PUT_BACK, BRAVO], true],
  'a cut-off run wrote over a note, and a row put on since only waits for its number: the note is named (#2366 row 100)': [SPLIT, [{ does: ['add', ['Old row']], numbers: true }, { does: TICKS, numbers: true, at: { 1: [end] }, cut: 1 }, page => page.replace(/.*Bravo row\n/, line => line + NEW), { does: TICKS, numbers: true }], ['DONE', 'cut off', 'BODY_MOVED'], RIGHT.replace(' / [STATE]', ' / - [ ] Old row / [STATE]'), [PUT_BACK], true],
  'the same, and it wrote over an older page as well: both are named, and the row has its number': [SPLIT, [{ does: ['add', ['Old row']], numbers: true }, { does: TICKS, numbers: true, at: { 1: OLDER() }, cut: 1 }, page => page.replace(/.*Bravo row\n/, line => line + NEW), { does: TICKS, numbers: true }], ['DONE', 'cut off', 'BODY_MOVED'], RIGHT.replace(' / [STATE]', ' / - [ ] Old row / [STATE]'), [PUT_BACK, BRAVO.replace('Bravo', '**2.** Bravo')], true],
  'the same, where that row was taken off and a page from before that has it ticked: the row is there once': [SPLIT, [{ does: ['add', ['Old row']], numbers: true }, { does: TICKS, numbers: true, at: { 1: stale(page => page.replace(/.*Bravo row\n/, ''), mark('Bravo', ' ', 'x')) }, cut: 1 }, page => page.replace(/.*Bravo row\n/, line => line + NEW), { does: TICKS, numbers: true }], ['DONE', 'cut off', 'BODY_MOVED'], RIGHT.replace(' / [STATE]', ' / - [ ] Old row / [STATE]'), [BRAVO.replace('[x] Bravo', '[ ] **2.** Bravo'), BRAVO.replace('Bravo', '**2.** Bravo')], true],
  'two older pages between the writes of a cut-off run, the newer one with a tick on it that is then taken off by hand: the tick is not named': [SPLIT, [mark('Bravo', ' ', 'x'), { does: TICKS, at: { 1: [() => end(SPLIT), () => more(mark('Bravo', ' ', 'x')(SPLIT)), mark('Bravo', 'x', ' ')] }, cut: 2 }, { does: TICKS }], ['cut off', 'NOOP'], `${NO_ROW.replace('lost. /', 'lost. / More words. /')} / A new note.`],
  'words in two sections, taken out of one: named': [SPLIT, [{ does: TICKS, at: { 1: [twoNotes, oneNote] }, cut: 1 }, { does: TICKS }], ['cut off', 'BODY_MOVED'], NO_ROW, ['"A new note."']],
};
// What the commands name as perhaps lost, or as perhaps back that somebody had taken off, each with its times.
const namedIn = told => told.filter(text => text.startsWith('#30 holds this change, but it is not certain')).flatMap(text => text.split(/\. (?=Last |Changed )/).slice(1)).flatMap(part => part.slice(part.indexOf(': ') + 2, part.search(/\. (?:(?:Add it again if nobody took it off|Take it off again if nobody put it back|Make that change again if nobody undid it) on purpose|The page now has ")/)).split(/(?<="(?: \(\d+ times\))?), (?=")/));
function play(page, moves, { behind = false, second = false, failed = false } = {}) {
  const github = new FakeGitHub({ repository, store: 'acme/state-store' }), said = [], told = [], pages = [page];
  let listed = []; // the edit list right before the last move, newest first
  github.addIssue(30, { body: page });
  const issue = github.issues.get(30), hand = next => { github.pageEdits(issue); issue.body = next; github.pageEdits(issue); };
  const answered = github.request.bind(github), first = moves.find(move => move.at) ?? moves.find(move => move.does);
  const run = ({ does, whole, numbers = false, at = {}, cut = 0, slow = 0, waits = [] }, extra) => {
    let sends = 0, reads = 0, stopped = false;
    const waiting = [...waits];
    github.request = (method, ...rest) => {
      if (stopped) throw new Error('cut off');
      if (method === 'PATCH') { sends += 1; for (const edit of [...(at[sends] ?? []), ...(sends === 1 && extra && second ? [swap('Rows get lost.', 'Rows get lost, says a person.')] : [])]) hand(edit(issue.body)); github.clock += slow; }
      if (method === 'POST' && sends === 1 && extra && failed && (reads += 1) === 1) return { status: 502, json: { message: 'bad' } };
      const answer = answered(method, ...rest);
      stopped = method === 'PATCH' && sends === cut;
      return answer;
    };
    const writer = new (whole ? WholePageWriter : PageWriter)({ transport: github, repository, pause: () => { github.clock += 1000; if (sends) for (const edit of waiting.splice(0)) hand(edit(issue.body)); } });
    const change = does && rowChange[does[0]](...does.slice(1));
    try { said.push(whole ? writer.replace(30, issue.body, whole(issue.body)).outcome : writer.write(30, change, () => {}, numbers ? numbering(change, { first: true }) : null).outcome); } catch (error) { said.push(error.code || error.message); told.push(error.message); }
    github.request = answered;
  };
  for (const move of [...moves, ...(behind ? [{ does: ADDS }] : [])]) {
    github.clock += 20000;
    github.pageEdits(issue);
    listed = issue.edits.map(({ diff }) => diff);
    if (move === 'no text') issue.edits[0].diff = null; else if (move.textless) issue.edits[move.textless].diff = null; else if (typeof move === 'object') run(move, move === first); else hand(typeof move === 'number' ? pages[move] : move(issue.body));
    pages.push(issue.body);
  }
  return { said, page: show(issue.body), named: namedIn(told), told, pages: pages.map(show), listed };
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
// such an edit took off stays off, and is named.
for (const [what, lost, on, off, numbers, page, named] of [
  ['a note', row, end, swap('\nA new note.\n', ''), false, RIGHT, '"A new note."'],
  ['a row that has no number yet', end, page => page.replace(/.*Bravo row\n/, line => line + NEW), noRow, true, `${RIGHT.replace('New row', 'Echo row')} / A new note.`, '"- [ ] New row"'],
]) test(`taken off by hand in the edit that puts lost words back, a while later: it stays off, and is named | ${what}`, () => {
  const again = { does: TICKS, numbers }, others = numbers ? [{ does: ADDS, numbers }] : [];
  const told = play(SPLIT, [{ ...again, at: { 1: [lost] }, cut: 1 }, ...others, on, all(lost, off), again], {});
  assert.deepEqual({ said: told.said.at(-1), page: told.page, named: told.named }, { said: 'BODY_MOVED', page, named: [named] });
});
const INPUTS = { 'plain': {}, 'a second command behind it': { behind: true }, 'a second edit at the same moment': { second: true }, 'the first read after its edit fails': { failed: true } };
for (const [place, [page, moves, says, right, named = [], both = false]] of Object.entries(BREAKS)) for (const [input, how] of Object.entries(INPUTS)) test(`break list | ${place} | ${input}`, () => {
  const rows = right.split(' / '), last = rows.slice(0, rows.findIndex(line => line[0] === '[') + 1 || rows.length).findLastIndex(line => /^- \[/.test(line));
  const wanted = how.behind ? [...rows.slice(0, last + 1), echo, ...rows.slice(last + 1)].join(' / ') : how.second ? right.replace('Rows get lost.', 'Rows get lost, says a person.') : right;
  const played = play(page, moves, how), told = how.second && both;
  assert.deepEqual({ said: played.said, page: played.page, named: played.named }, { said: [...says, ...(how.behind ? ['DONE'] : [])], page: told ? right : wanted, named: told ? [...named, '"Rows get lost, says a person."'] : named });
});
// Seen in three commands at once: what a later write of a run replaced is often another command's older page, which nobody has to look at.
test('a row taken off while a run waits, which its later write put back: nothing to name once somebody has edited the page since', () => {
  const other = swap('Alpha row\n', 'Alpha row\n- [ ] Other row\n'), noOther = swap('- [ ] Other row\n', '');
  const { said, page, named } = play(SPLIT, [all(row, swap('- [ ] Bravo', '- [x] Bravo')), all(noRow, swap('- [x] Bravo', '- [ ] Bravo')), { does: TICKS, at: { 1: [end], 2: [row, noOther] }, waits: [other] }, swap('Last words.', 'Last words!'), { does: TICKS }], { failed: true });
  assert.deepEqual({ said, page, named }, { said: ['BODY_MOVED', 'NOOP'], page: `${RIGHT.replace('words.', 'words!').replace('Alpha row /', 'Alpha row / - [ ] Other row /')} / A new note.`, named: [] });
});

// ---- A line that an older page took along ----

// Every way in which somebody's edit leaves the page before a command's last run, as its edit list: `from` is the page all of them read,
// `by` the edit. Then the commands that run again. What main puts back there has to be on the page, or named in full.
const [BRAVOS, OTHERS] = [['tick', ['Bravo row']], ['add', ['Other row']]], plainly = does => rowChange[does[0]](...does.slice(1)).plain;
const [ticksAlpha, ticksBravo, addsOther] = [TICKS, BRAVOS, OTHERS].map(plainly), saved = swap('Rows get lost.', 'Rows get lost, says a person.');
const WAYS = {
  'two commands cut off together, both run again': [(from, by) => [from, by(from), ticksBravo(from), ticksAlpha(from)], [BRAVOS, TICKS]],
  'two commands cut off together, run again in the other order': [(from, by) => [from, by(from), ticksBravo(from), ticksAlpha(from)], [TICKS, BRAVOS]],
  'two commands cut off together, only the second run again': [(from, by) => [from, by(from), ticksBravo(from), ticksAlpha(from)], [TICKS]],
  'three commands cut off together, all run again': [(from, by) => [from, by(from), addsOther(from), ticksBravo(from), ticksAlpha(from)], [OTHERS, BRAVOS, TICKS]],
  'three commands cut off together, the edit between them': [(from, by) => [from, addsOther(from), by(addsOther(from)), ticksBravo(from), ticksAlpha(from)], [BRAVOS, TICKS]],
  'a drawing in place of the first command': [(from, by) => [from, by(from), below(STATE, `\n${TRACE}\n`)(from), ticksAlpha(from)], [TICKS]],
  'an older page saved by hand in place of the first command': [(from, by) => [from, by(from), saved(from), ticksAlpha(from)], [TICKS]],
  'taken off by hand while the command ran': [(from, by) => [from, by(from), saved(by(from)), saved(from), ticksAlpha(from)], [TICKS]],
};
const EDITS_BY_HAND = { 'a note': end, 'two notes with the same words': twoNotes, 'a row': page => page.replace(/^- \[ \] (\*\*\d+\.\*\* )?Bravo row\n/m, line => line + NEW), 'a tick': mark('Charlie', ' ', 'x'), 'a wording': swap('Last words.', 'Final words.'), 'a row taken off': page => page.replace(/^- \[ \] (\*\*\d+\.\*\* )?Charlie row\n/m, '') };
// The commands `runs` once more, on a page whose edit list has the pages `texts`, oldest first and a second apart.
function again(texts, runs, numbers = false) {
  const github = new FakeGitHub({ repository, store: 'acme/state-store' }), told = [];
  github.addIssue(30, { body: texts.at(-1) });
  const issue = github.issues.get(30);
  issue.edits = texts.map((diff, nth) => ({ id: `edit-${nth}`, editedAt: new Date(Date.UTC(2026, 9, 23, 12) + nth * 1000).toISOString(), diff })).reverse();
  github.clock = Date.UTC(2026, 9, 25, 12);
  for (const does of runs) {
    const change = rowChange[does[0]](...does.slice(1));
    try { new PageWriter({ transport: github, repository, pause: () => {} }).write(30, change, () => {}, numbers ? numbering(change, { first: true }) : null); } catch (error) { told.push(error.message); }
  }
  return { body: issue.body, told, named: namedIn(told) };
}
const CHARLIE = SPLIT.replace('- [ ] Bravo row\n', '- [ ] Bravo row\n- [ ] Charlie row\n'), tally = text => { const counts = new Map(); for (const line of plain(text).split('\n')) if (line.trim()) counts.set(line, (counts.get(line) || 0) + 1); return counts; };
for (const [way, [pages, runs]] of Object.entries(WAYS)) for (const numbers of [false, true]) test(`a line an older page took along is on the page or named | ${way} | ${numbers ? 'numbered rows' : 'no numbers'}`, () => {
  const from = numbers ? numbering(text => text, { first: true })(CHARLIE) : CHARLIE, wrong = [];
  for (const [what, by] of Object.entries(EDITS_BY_HAND)) {
    const [had, has] = [from, by(from)].map(tally), list = pages(from, by), { body, told } = again(list, runs, numbers), is = tally(body), lines = [...new Set([...had.keys(), ...has.keys()])];
    assert.notEqual(by(from), from, what);
    const [came, went] = [1, -1].map(side => lines.filter(line => side * ((has.get(line) || 0) - (had.get(line) || 0)) > 0));
    const lost = came.length ? came.filter(line => (is.get(line) || 0) < has.get(line)) : went.filter(line => (is.get(line) || 0) > (has.get(line) || 0));
    for (const line of lost) if (!namedIn(told).some(one => plain(one.slice(1, one.lastIndexOf('"'))) === line)) wrong.push(`${what}: ${line}`);
  }
  assert.deepEqual(wrong, []);
});
test('a note that an older page took along, put on again and then taken off by hand: it is not named', () => {
  const lost = ticksAlpha(CHARLIE), { body, named } = again([CHARLIE, end(CHARLIE), ticksBravo(CHARLIE), lost, end(lost), lost], [TICKS]);
  assert.deepEqual({ page: show(body), named }, { page: show(lost), named: ['"- [x] Bravo row"'] });
});
// A whole run saw what its later write replaced, so an older page of others there is theirs to look at.
test('a note taken off by hand, which an older page brought back while a whole run waited: a second run names nothing', () => {
  const off = swap('Last words.', 'Final words.')(CHARLIE), on = end(off), older = below(STATE, `\n${TRACE}\n`)(on), { body, named } = again([CHARLIE, off, on, CHARLIE, on, off, ticksAlpha(off), older, ticksAlpha(on), ticksAlpha(older)], [TICKS]);
  assert.deepEqual({ page: body, named }, { page: ticksAlpha(older), named: [] });
});
// What to do with a named line. One that is on the page in another state would be there twice if it was added again. Another line in its place
// is only said to be there: nothing on the page tells whether the two are one (#2366 row 99).
const COMPARED = now => `The page now has "${now}" in its place: compare the two and keep the one that is right, not both.`, BOTH = now => `The page now has "${now}" in its place, which may be another line: keep each of the two that is wanted.`, ADD_AGAIN = 'Add it again if nobody took it off on purpose.', AS_IT_IS = 'If the page is right as it is, nothing is left to do, and the same command says this again', TWO_ROWS = '- [ ] Bravo row\n- [ ] Charlie row\n';
for (const [input, how] of Object.entries(INPUTS)) for (const [what, by, line, act, since = page => page] of [
  ['a row ticked by hand', swap('[ ] Bravo', '[x] Bravo'), '- [x] Bravo row', COMPARED('- [ ] Bravo row')],
  ['a row ticked in the edit that takes the one above it off', swap(TWO_ROWS, '- [x] Charlie row\n'), '- [x] Charlie row', COMPARED('- [ ] Charlie row')],
  ['two new rows in the place of another', swap('- [ ] Bravo row\n', '- [ ] Delta row\n- [ ] Echo row\n'), '- [ ] Delta row', ADD_AGAIN],
  ['a row taken off by hand', swap(TWO_ROWS, '- [ ] Bravo row\n'), '- [ ] Charlie row', 'Take it off again if nobody put it back on purpose.'],
  ['a row reworded by hand', swap('Bravo row', 'Bravo row, said better'), '- [ ] Bravo row, said better', BOTH('- [ ] Bravo row')],
  ['a row reworded by hand, and ticked since', swap('Bravo row', 'Bravo row, said better'), '- [ ] Bravo row, said better', BOTH('- [x] Bravo row'), swap('[ ] Bravo', '[x] Bravo')],
  ['words said anew', swap('Last words.', 'Final words.'), 'Final words.', BOTH('Last words.')],
  ['two rows right below each other, both reworded: each is told of beside its own old words', swap(TWO_ROWS, '- [ ] Bravo row, anew\n- [ ] Charlie row, anew\n'), '- [ ] Charlie row, anew', BOTH('- [ ] Charlie row')],
  ['a row taken off by hand that is back, and stands there ticked too', swap(TWO_ROWS, '- [ ] Bravo row\n'), '- [ ] Charlie row', COMPARED('- [x] Charlie row'), swap('- [ ] Charlie row\n', '- [ ] Charlie row\n- [x] Charlie row\n')],
  ['a new row', row, '- [ ] New row', ADD_AGAIN],
  ['a new row with the words of a ticked one that was there all along', swap('- [ ] Bravo row\n', '- [ ] Bravo row\n- [ ] Alpha row\n'), '- [ ] Alpha row', ADD_AGAIN],
  ['a new row, whose words a block that is new since holds ticked', row, '- [ ] New row', ADD_AGAIN, below(STATE, `\n${TRACE.replace(' -->\n', ' -->\n- [x] New row\n')}\n`)],
]) test(`a named line says what to do with it | ${what} | ${input}`, () => {
  const { told } = play(CHARLIE, [{ does: TICKS, at: { 1: [swap('get lost.', 'get lost, says one.')], 2: [by] }, cut: 2 }, since, { does: TICKS }], how);
  assert.ok(told.at(-1).includes(AS_IT_IS), told.at(-1));
  assert.ok(told.at(-1).split(/ (?=Last )/).some(part => part.includes(`"${line}"`) && part.includes(`". ${act}`)), told.at(-1));
});
test('a named line says what to do with it | a numbered row reworded in the edit that adds one, and a new row whose number another row has since', () => {
  const from = numbering(text => text, { first: true })(CHARLIE), number = nth => `**${nth}.** `, taken = ticksAlpha(from).replace('last=3', 'last=4').replace(/^(- \[ \] \*\*3\.\*\* Charlie row\n)/m, `$1- [ ] ${number(4)}Later row\n`);
  const by = page => page.replace(`${number(2)}Bravo row\n`, `${number(2)}Bravo row, said better\n- [ ] ${number(4)}New row\n`), { told } = again([from, by(from), ticksBravo(from), ticksAlpha(from), taken], [TICKS], true);
  assert.equal(told.length, 1);
  assert.ok(told[0].includes(`: "- [ ] ${number(2)}Bravo row, said better". ${COMPARED(`- [ ] ${number(2)}Bravo row`)}`), told[0]);
  assert.ok(told[0].includes(`: "- [ ] ${number(4)}New row". ${ADD_AGAIN}`), told[0]);
});

// ---- A page nobody may write on ----

// A command that finds its change on the page may put back only what the edit that brought that change in replaced, and only where no page
// from that very edit on has held it. On every other page it writes nothing: a line somebody took off on purpose never comes back.
const [FIRST_NOTE, SECOND_NOTE] = ['Note one.', 'Note two.'], under = (line, note) => page => page.replace(`${line}\n`, () => `${line}\n${note}\n`), without = note => page => page.replace(`${note}\n`, '');
// Each step a move of the break list, then what the last command may name. A run cut off before its rows got their numbers still has those
// to write, so that case has no numbered page.
const LEFT_ALONE = {
  'two notes right below each other, the second put back by its own writer in the same moment': [[{ does: TICKS, at: { 1: [under('Rows get lost.', FIRST_NOTE), under(FIRST_NOTE, SECOND_NOTE)], 2: [under('Rows get lost.', SECOND_NOTE)] } }, without(SECOND_NOTE), { does: TICKS }], []],
  'a row taken off and put on again from an older page while the command waits, taken off a day later': [[{ does: TICKS, at: { 1: [row] }, waits: [noRow, row] }, noRow, { does: TICKS }], []],
  'the text of the put-back edit removed, after the row was taken off by hand': [[{ does: TICKS, at: { 1: [row] } }, noRow, 'no text of the edit that put it back', { does: TICKS }], ['"- [ ] New row"']],
  'a wording taken back and a note taken off by hand after a whole run, which leaves the page as that run\'s first edit would have': [[end, { does: ['add', ['Own row']], at: { 1: [swap('Last words', 'Final words')] } }, swap('Final words', 'Last words'), oneNote, { does: ['add', ['Own row']] }], []],
  'a blank line and a drawing that a cut-off run wrote over: no words are off': [[{ does: TICKS, at: { 1: [swap('get lost.\n', 'get lost.\n\n'), below(STATE, `\n${TRACE}\n`)] }, cut: 1 }, { does: TICKS }], [], [false]],
  'a wording that a whole run had written over and put back itself': [[{ does: TICKS, at: { 1: [swap('get lost.\n', 'get lost.\n\n'), swap('Last words', 'Final words')], 2: [swap('get lost.\n', 'get lost.\n\n')] } }, { does: TICKS }], []],
  'a note taken off by hand in the edit that made the change by hand, before the command made it': [[end, all(tick, oneNote), swap('- [x] Alpha', '- [ ] Alpha'), { does: TICKS }, { does: TICKS }], ['"A new note."']],
};
for (const [what, [moves, named, kinds = [false, true]]] of Object.entries(LEFT_ALONE)) for (const numbers of kinds) test(`a page main leaves alone stays as it is | ${what} | ${numbers ? 'numbered rows' : 'no numbers'}`, () => {
  // On a numbered page the edit without text lies right under one of the command's own, so what that one replaced cannot be read at all.
  const unread = numbers && moves.some(move => typeof move === 'string'), played = play(SPLIT, moves.map(move => (move.does ? { ...move, numbers } : typeof move === 'string' ? { textless: numbers ? 2 : 1 } : move)));
  assert.deepEqual({ page: played.page, said: played.said.at(-1), named: played.named }, { page: played.pages.at(-2), said: unread ? 'BODY_READBACK_MISMATCH' : named.length ? 'BODY_MOVED' : 'NOOP', named: unread ? [] : named });
});
// The edit list three row commands left that ran within the same seconds, each putting its own row back, and then one row taken off by hand.
test('a page main leaves alone stays as it is | three commands at once, one row taken off a day later', () => {
  const [alpha, ticked, X, Y] = ['- [ ] **1.** Alpha row', '- [x] **1.** Alpha row', '- [ ] **5.** Xray row', '- [ ] **4.** Yankee row'];
  const pageOf = (...rows) => `## DONE WHEN\n<!-- programme-rows last=5 -->\n\n${rows.join('\n')}\n`, [first, ...others] = [alpha, '- [ ] **2.** Bravo row'];
  const texts = [pageOf(first, ...others), pageOf(first, ...others, Y), pageOf(ticked, ...others), pageOf(ticked, ...others, X), pageOf(ticked, ...others, Y), pageOf(ticked, ...others, Y, X), pageOf(ticked, ...others, X, Y)];
  for (const off of [X, Y]) {
    const github = new FakeGitHub({ repository, store: 'acme/state-store' }), body = texts.at(-1).replace(`${off}\n`, '');
    github.addIssue(30, { body });
    const issue = github.issues.get(30), at = [-90000, 2, 2, 3, 4, 6, 6, 86400];
    issue.edits = [...texts, body].map((diff, nth) => ({ id: `edit-${nth}`, editedAt: new Date(Date.UTC(2026, 9, 23, 12) + at[nth] * 1000).toISOString(), diff })).reverse();
    github.clock = Date.UTC(2026, 9, 25, 12);
    const change = rowChange.tick(['Alpha row']);
    assert.equal(new PageWriter({ transport: github, repository, pause: () => {} }).write(30, change, () => {}, numbering(change, { first: true })).outcome, 'NOOP', off);
    assert.equal(issue.body, body, off);
  }
});
// Pages made by chance: commands and edits by hand, some of them at the moment of a command's write or while it waits, some from an older page,
// and at last one command more. It may bring no line back that a page has held since its change came in, and take none off that all of those
// had. Where no run was cut off, the page stays as it is, and what the command names is a line that somebody took off.
const chance = seed => { let state = seed; return below => { state = (Math.imul(state ^ (state >>> 15), 2246822519) + 0x9e3779b9) | 0; return ((state ^ (state >>> 13)) >>> 0) % below; }; };
const THINGS = [[end, oneNote], [row, noRow], [under('Rows get lost.', FIRST_NOTE), without(FIRST_NOTE)], [under('Rows get lost.', SECOND_NOTE), without(SECOND_NOTE)], [mark('Bravo', ' ', 'x'), mark('Bravo', 'x', ' ')], [swap('Last words', 'Final words'), swap('Final words', 'Last words')], [mark('Alpha', ' ', 'x'), mark('Alpha', 'x', ' ')]];
const turn = nth => page => { const [on, off] = THINGS[nth]; return on(page) === page || off(page) !== page ? off(page) : on(page); };
function story(seed) {
  const roll = chance(seed), by = () => { const [one, two] = [turn(roll(THINGS.length)), turn(roll(THINGS.length))]; return roll(4) ? one : all(one, two); }, some = most => Array.from({ length: roll(most + 1) }, by);
  const numbers = !roll(2), cut = roll(3) ? 0 : 1 + roll(2), moves = [], does = [TICKS, ['add', ['Own row']]][roll(2)];
  for (let left = 2 + roll(4); left; left -= 1) moves.push(roll(3) ? by() : roll(4) ? { does: roll(4) ? does : ADDS, numbers, at: { 1: some(2), 2: some(1) }, waits: some(1) } : moves.length);
  moves.push({ does, numbers, at: { 1: roll(3) ? some(2) : stale(by(), by()), 2: some(1) }, waits: some(2), cut }, ...some(3), { does, numbers });
  return { does, cut, moves };
}
for (const [part, of] of [[0, 4], [1, 4], [2, 4], [3, 4]]) test(`a page main leaves alone stays as it is | pages made by chance, ${part + 1} of ${of}`, () => {
  const wrong = [];
  let left = 0;
  for (let seed = part; seed < 1200; seed += of) {
    const { does, cut, moves } = story(seed), played = play(SPLIT, moves), change = rowChange[does[0]](...does.slice(1)).plain, [was, is] = [played.pages.at(-2), played.page];
    const holds = text => { try { return change(plain(text)) === plain(text); } catch { return false; } };
    const came = played.listed.findIndex((text, nth) => holds(text) && nth + 1 < played.listed.length && !holds(played.listed[nth + 1]));
    if (came === -1 || !holds(played.listed[0])) continue;
    left += 1;
    const times = (text, line) => text.split(' / ').filter(one => one === line).length, since = played.listed.slice(0, came + 1).map(show);
    const back = [...new Set(`${was} / ${is}`.split(' / '))].filter(line => (times(is, line) > times(was, line) ? since.some(text => times(text, line) >= times(is, line)) : times(is, line) < times(was, line) && since.some(text => times(text, line) <= times(is, line))));
    if (cut ? back.length : is !== was) wrong.push({ seed, cut, back, was, is, said: played.said });
  }
  assert.ok(left > 100, `${left} pages`);
  assert.deepEqual(wrong, []);
});
