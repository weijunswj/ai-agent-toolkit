'use strict';

// The `row-write` command: one change to a task page's DONE WHEN rows (add, tick or untick, reword, move), made so that no
// other writer's edit is lost (programme-page-write.cjs). `rowChange` gives the changes.

const fs = require('node:fs');
const rows = require('./programme-child-rows.cjs');
const { readPage } = require('./github-page.cjs');
const pages = require('./programme-page-write.cjs');
const { ProgrammeError, screenSecrets } = require('./programme-state.cjs');
const { outsideBlocks } = require('./programme-page-layout.cjs');
const { DEFAULT_THRESHOLD } = require('./decision-trace-audit.cjs');
const { ROW_NUMBERS_READERS_SINCE, MOVED_ROWS_READERS_SINCE, readersReady } = require('./programme-readers.cjs');
const { NUMBERED, NUMBERS, ROW_WORDS, plain, headingEnd, rowEnd, putNumbers, misread, alike } = require('./programme-row-numbers.cjs');
const { MOVE_AT, RowCopies, RowMover, SweepMoves, bringBack } = require('./programme-moved-rows.cjs');

const ROW_LIMIT = 4000;
// A page at this size is drawn no more (programme-state.cjs), so first numbers never take one there.
const PAGE_ROOM = DEFAULT_THRESHOLD - 1;
class PageWriter extends pages.PageWriter { constructor(options) { super({ ...options, outside: outsideBlocks }); } }

// Every write a controller command makes to a page's own text goes through this writer.
function pageWriter(context, deps) {
  return new PageWriter({ transport: context.transport, repository: context.repository, ...(deps.pause ? { pause: deps.pause } : {}) });
}

// ---- The row changes ----

const refuse = why => new ProgrammeError('ROW_REFUSED', `${why}. Nothing was written.`);
const ROWS_BEGIN = /^<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN ROWS /;

// The DONE WHEN rows of a page this command may write (programme-child-rows.cjs doneWhenNumbers), with the page they stand on.
function rowsOf(body) {
  const doubt = rows.unreadable(body);
  if (doubt) throw refuse(`The page cannot be read for certain (${doubt}); mend that line first`);
  const page = readPage(body);
  if (page.lines.some(line => line.opens && ROWS_BEGIN.test(line.text))) throw refuse('This task\'s rows are kept in its document; change them with the rows command');
  const read = rows.doneWhenNumbers(body);
  return { page, read, list: read.rows };
}

// The one row `words` names: its number, its whole text, else words only it holds. `off` are the page's finished rows that moved off it.
const BY_NUMBER = /^[1-9][0-9]{0,3}$/;
const names = (words, row) => (BY_NUMBER.test(plain(words)) ? row.number === Number(words) : plain(row.text).includes(plain(words)));
function findRow(list, words, off = []) {
  const wanted = plain(words);
  if (BY_NUMBER.test(wanted)) {
    const row = list.find(entry => entry.number !== null && entry.id === Number(wanted));
    const moved = off.find(entry => entry.number === Number(wanted));
    if (!row && moved) throw refuse(`Row ${wanted} is finished and moved off the page to ${moved.url}: untick it first to open it again`);
    if (!row) throw refuse(`${list.some(entry => entry.number === Number(wanted)) ? `More than one DONE WHEN row has the number ${wanted}` : `No DONE WHEN row has the number ${wanted}`}${list.some(entry => entry.number !== null) ? '' : ' (this page\'s rows have none yet: row-write --number gives them)'}; give its words`);
    return row;
  }
  const whole = list.filter(row => plain(row.text) === wanted);
  const found = whole.length ? whole : list.filter(row => plain(row.text).includes(wanted));
  if (!found.length) throw refuse(`No DONE WHEN row holds "${wanted.slice(0, 120)}"${off.length ? ` (${off.length} finished rows moved off the page: name one of those by its number)` : ''}`);
  if (found.length > 1) throw refuse(`${found.length} DONE WHEN rows hold "${wanted.slice(0, 120)}": ${found.slice(0, 4).map(row => `"${row.text.slice(0, 60)}"`).join(', ')}. Give words only one of them holds`);
  return found[0];
}

// The rows a file gives: one per line, a leading `- [ ]` read past.
function newRows(text, screen = () => []) {
  const list = String(text).replace(/^\p{Cf}+/u, '').split(/\r\n|\n/).filter(line => line.trim()).map(line => line.trim().replace(/^[-*+] +(?:\[ \] +)?/, ''));
  if (!list.length) throw refuse('The file holds no row');
  for (const row of list) {
    if (row.length > ROW_LIMIT) throw refuse(`A row may hold at most ${ROW_LIMIT} characters`);
    if (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(row)) throw refuse('A row is one line with no control characters');
    if (/^\[[ xX]?\]/.test(row)) throw refuse('A new row starts unticked: give its text with no box');
    if (rows.ROW_NUMBER.test(row)) throw refuse('A row gets its number by itself: give its text without one');
    const errors = screen(row);
    if (errors.length) throw refuse(`The row was not taken: ${errors[0]}`);
  }
  if (new Set(list.map(plain)).size !== list.length) throw refuse('The file holds the same row twice');
  return list;
}

// The change is made on the source text, then read back through the same reader: every other row must read as before.
function proved(body, want) {
  const doubt = rows.unreadable(body);
  if (misread(body, want)) throw refuse(`The page would not show the rows as asked${doubt ? ` (${doubt})` : ''}; use plain words in the row`);
  return body;
}

const ROW_LINE = /^(\s*(?:[-*+]|\d{1,9}[.)])\s+\[)[ xX](\]\s+)(.*)$/;

// Writes one row's line again, its place and number kept, so the row ids pull requests name stay right.
function rewrite(body, { page, list }, row, { ticked = row.ticked, text = null }) {
  const line = page.lines[row.line], next = page.lines[row.line + 1];
  const parts = ROW_LINE.exec(line.text);
  if (!parts || !row.sure) throw refuse(`GitHub draws no plain task box for the row "${row.text.slice(0, 80)}"`);
  if (text !== null && next && next.kind !== 'blank' && next.depth >= 2 && next.item?.line !== row.line + 1) throw refuse(`The row "${row.text.slice(0, 80)}" runs over more than one line; join its lines first`);
  const written = `${parts[1]}${ticked ? 'x' : ' '}${parts[2]}${text === null ? parts[3] : `${rows.ROW_NUMBER.exec(parts[3])?.[0] ?? ''}${text}`}`;
  return proved(body.slice(0, line.start) + written + body.slice(line.start + line.text.length),
    list.map(entry => (entry === row ? { ...row, ticked, text: text ?? row.text } : entry)));
}

// The page with a number on each row that can take one and has none, which is given once and never to another row. A page whose rows have
// no numbers yet gets them only with `first`: each row's place, the id it had until then, on all of its rows or on none, and never
// past `room` characters. Two rows with one number stay as they are.
function withNumbers(body, { first = false, room = Infinity } = {}) {
  if ((!first && !NUMBERED.test(body)) || rows.unreadable(body)) return body;
  const read = rows.doneWhenNumbers(body), { lines } = readPage(body);
  if (!read.rows.length || read.heading === null || (!read.numbered && !first)) return body;
  const plainBox = row => row.sure && ROW_WORDS.test(lines[row.line].text);
  if (!read.numbered && !read.rows.every(plainBox)) return body;
  let last = read.numbered ? read.last : 0;
  const given = new Map();
  for (const row of read.rows) {
    if (!plainBox(row) || row.number !== null) continue;
    last += 1;
    given.set(row.line, last);
  }
  if (!given.size && read.marks[0]?.last === last) return body;
  if (last > rows.ROW_NUMBER_MAX) throw refuse(`The page has given all ${rows.ROW_NUMBER_MAX} row numbers`);
  const next = putNumbers(body, read, lines, given, last);
  if (!read.numbered && next.length > room) return body;
  return proved(next, read.rows.map(row => ({ ...row, number: given.get(row.line) ?? row.number })));
}

// A change made on a page with its numbers, and the numbers of what it put there; `plain` is the change alone.
const numbering = (change, options = {}) => Object.assign(body => withNumbers(change(withNumbers(body, options)), options), change, { plain: change.plain ?? change });

// Whether every Toolkit copy the binding lets run here knows a row by its fixed number.
const numbersKnown = binding => readersReady(binding, ROW_NUMBERS_READERS_SINCE);
// A page with its rows' first numbers, or the page as it is when an older copy may read it or it has no room for them.
const firstNumbers = (body, binding) => (numbersKnown(binding) ? withNumbers(body, { first: true, room: PAGE_ROOM }) : body);

// The change `change` with the page's first numbers (PageWriter.write `last`), or null while an older copy may read the page. They
// are the last edit: given first, they could be put back over the change by a writer whose older page had replaced them.
const thenNumbers = (change, binding) => (numbersKnown(binding) ? numbering(change, { first: true, room: PAGE_ROOM }) : null);

// The row another edit made of one this change wrote, `{ row, unsure }`: the change is off `now`, and a row no page in `known` has
// reads like it or, on a numbered page, has its number (one with another number is another row, however alike the two read). A row
// that stood beside this one on any page in `seen` that this command did not write itself (`ours`) is a row of its own. One that did not may be either a new
// wording or a row added to an older page, which read the same, so an added row is then `unsure`. A reword's own row is changed only
// when neither its old nor its new text is there. Null when the page only lost the change, as one drawn from an older page does.
// `named`: the row is one an error will name as this row's newer wording, so it must read like this row as well (PR 2177 G2 L3: a
// command whose page did not have this row gives its own row the same next number, and that row is another).
function changedRow({ wrote: texts, was }, known, now, seen, ours = [], { named = false } = {}) {
  const list = text => { try { return rowsOf(text).list; } catch { return []; } };
  const read = text => { try { return rowsOf(text).list.map(row => plain(row.text)); } catch { return null; } };
  const here = read(now);
  if (!here) return null;
  const numberOf = new Map(list(now).map(row => [plain(row.text), row.number]));
  const held = new Set(known.flatMap(text => read(text) || []));
  for (const wrote of texts.map(plain)) if (!here.includes(wrote)) {
    if (was !== undefined && list(now).some(row => held.has(plain(row.text)) && names(was, row))) continue;
    const beside = seen.filter(text => !ours.includes(text)).map(read).filter(list => list?.includes(wrote));
    const own = new Set(seen.flatMap(text => list(text).filter(row => row.number !== null && plain(row.text) === wrote).map(row => row.number)));
    const same = text => (own.size && numberOf.get(text) !== null ? own.has(numberOf.get(text)) && (!named || alike(wrote, text)) : alike(wrote, text));
    // A like row that has, or had, a number this row had is this row said anew, even when a page this one was drawn from or a page beside it holds
    // it: a number is never given twice, so where both stand, one writer put the newer wording back beside the older.
    const renamed = text => alike(wrote, text) && [now, ...seen].some(page => list(page).some(row => own.has(row.number) && plain(row.text) === text));
    const row = here.find(text => renamed(text) || (!held.has(text) && same(text) && !beside.some(texts => texts.includes(text))));
    if (row || was !== undefined) return { row: row ?? null, unsure: was === undefined };
  }
  return null;
}

const MOVED = /^(.*): moved to #(\d+), which owns it$/;
const movedText = (text, to) => `${text.replace(/(?<![.\s])[.\s]+$/, '')}: moved to #${to}, which owns it`;

const rowChange = Object.freeze({
  // New rows go after the last one, so no row's place changes. A row already there, ticked or not, is left. One a finished row that
  // moved off the page has (`copies`, its RowCopies) is that row, opened again by its number and never added beside it.
  add: (texts, copies = null) => numbering(Object.assign(body => {
    const read = rowsOf(body);
    const missing = texts.filter(text => !read.list.some(row => plain(row.text) === plain(text)));
    if (!missing.length) return body;
    for (const text of missing) {
      const moved = copies && !BY_NUMBER.test(plain(text)) ? copies.find(read.read.off, text) : null;
      if (moved && plain(moved.words) === plain(text)) throw refuse(`The page has this row already: row ${moved.number}, finished and moved off it to ${moved.url}. Untick ${moved.number} to open it again`);
    }
    const { lines } = read.page;
    const last = read.list.at(-1), under = last ? undefined : read.read.offLines.at(-1);
    let at = last ? last.line : under ?? lines.findIndex(line => line.kind === 'heading' && !line.hidden && /^(?:#{1,6}\s+)?DONE WHEN\b/i.test(line.text.trim()));
    if (at === -1) throw refuse('The page has no DONE WHEN heading to put a row under');
    // What the last row holds stays with it: the new rows start after that.
    if (last) at = rowEnd(lines, at); else if (under === undefined) at = headingEnd(lines, at);
    const eol = lines.find(line => line.ending)?.ending || '\n';
    const marker = last?.top ? /^(\s*)([-*+])\s/.exec(lines[last.line].text) : null;
    const lead = marker ? `${marker[1]}${marker[2]}` : '-';
    const end = lines[at].start + lines[at].text.length + lines[at].ending.length;
    const block = missing.map(text => `${lead} [ ] ${text}${eol}`).join('');
    const before = `${body.slice(0, end)}${lines[at].ending ? '' : eol}${last ? '' : eol}`;
    return proved(before + block + (last || !body.slice(end).trim() ? '' : eol) + body.slice(end), [...read.list, ...missing.map(text => ({ ticked: false, text }))]);
  }, { changedIn: (...pages) => changedRow({ wrote: texts }, ...pages) })),
  // A finished row that moved off the page (`copies`, its RowCopies) is ticked there, and unticking it brings it back.
  tick: (words, ticked = true, copies = null) => numbering(body => {
    const read = rowsOf(body);
    return words.reduce((text, wanted) => {
      const now = text === body ? read : rowsOf(text), { off } = now.read;
      if (ticked && off.some(({ number }) => names(wanted, { number, text: '' }))) return text;
      const moved = !copies || now.list.some(row => names(wanted, row)) ? null : copies.find(off, wanted);
      if (moved) return ticked ? text : bringBack(text, moved);
      const row = findRow(now.list, wanted, off);
      return row.ticked === ticked ? text : rewrite(text, now, row, { ticked });
    }, body);
  }),
  reword: (words, text) => numbering(Object.assign(body => {
    const read = rowsOf(body);
    const there = read.list.find(row => plain(row.text) === plain(text));
    if (there) {
      const named = BY_NUMBER.test(plain(words)) ? [findRow(read.list, words, read.read.off)] : read.list.filter(row => names(words, row));
      if ((named.length && !named.includes(there)) || named.some(row => row !== there && plain(row.text) === plain(words))) throw refuse('Another row already has that text');
      return body;
    }
    return rewrite(body, read, findRow(read.list, words, read.read.off), { text });
  }, { changedIn: (...pages) => changedRow({ wrote: [text], was: words }, ...pages) })),
  // The row a move leaves behind: ticked in its old place, naming the task that owns it now.
  movedAway: (text, to) => numbering(body => {
    const read = rowsOf(body);
    if (read.list.some(row => row.ticked && row.text === movedText(text, to))) return body;
    const row = findRow(read.list, text, read.read.off);
    if (plain(row.text) !== plain(text)) throw refuse(`The row "${text.slice(0, 80)}" changed while it was moved`);
    if (row.ticked) throw refuse(`The row "${text.slice(0, 80)}" was ticked while it was moved`);
    return rewrite(body, read, row, { ticked: true, text: movedText(text, to) });
  }),
  // Only the numbers: each row that has none gets its own.
  number: () => numbering(body => { rowsOf(body); return body; }),
});

// The comments of a task that hold its finished rows, read only when a page names one.
const copiesOf = (writer, issue) => new RowCopies({ transport: writer.transport, repository: writer.repository, issue });

// Moves the finished rows off a full page of one of the programme's tasks (programme-moved-rows.cjs).
function rowMover(writer, binding, writers) {
  return new RowMover({ writer, writers, parent: binding?.parent_issue ?? null, screen: text => screenText(text, 'the row'),
    ready: numbersKnown(binding) && readersReady(binding, MOVED_ROWS_READERS_SINCE), number: body => withNumbers(body, { first: true }) });
}
// The moves a sweep makes (programme-state.cjs Reconciler `rowMoves`).
const sweepMoves = ({ transport, repository, binding, pause, writers }) => new SweepMoves({ transport, repository, writers, mover: through => rowMover(pageWriter({ transport: through, repository }, { pause }), binding, writers) });
// What a command that wrote these pages says of it: a move that fails leaves the rows where they were, so it never fails the command.
function movedOff(writer, binding, issues) {
  const said = {}, mover = rowMover(writer, binding);
  for (const issue of issues) try {
    const moved = mover.move(issue);
    if (moved) (said.finished_rows_moved ??= []).push({ issue, ...moved });
  } catch (error) {
    if (!(error instanceof ProgrammeError) || error.code === 'GH_AUTH') throw error;
    (said.finished_rows_not_moved ??= []).push({ issue, why: error.message });
  }
  return said;
}

// Moves one unticked row to another page: written there first, then ticked here as moved. A run that stops in between
// leaves the row on both pages, never on none, and the same command again finishes it.
function moveRow(writer, { issue, to, words, check, binding, warn }) {
  const source = writer.read(issue);
  check(issue)(source);
  const from = rowsOf(source.body), row = findRow(from.list, words, from.read.off);
  if (row.ticked && Number(MOVED.exec(row.text)?.[2]) === to) return { outcome: 'NOOP', kept: 0, row: row.text };
  if (row.ticked) throw refuse(`The row "${row.text.slice(0, 80)}" is ticked; only an open row moves`);
  rowChange.movedAway(row.text, to)(source.body);
  const target = writer.read(to);
  check(to)(target);
  // A ticked copy there would close this row with its work open.
  if (rowsOf(target.body).list.some(entry => entry.ticked && plain(entry.text) === plain(row.text))) throw refuse(`#${to} already has this row, ticked: "${row.text.slice(0, 80)}". Check which of the two is right`);
  const added = rowChange.add([row.text], copiesOf(writer, to));
  const there = writer.write(to, added, check(to), thenNumbers(added, binding), warn);
  try {
    const here = writer.write(issue, rowChange.movedAway(row.text, to), check(issue), thenNumbers(rowChange.movedAway(row.text, to), binding), warn);
    return { outcome: 'DONE', kept: there.kept + here.kept, row: row.text };
  } catch (error) {
    throw new ProgrammeError(error.code || 'FAIL', `The row is on #${to}, and #${issue} still has it too: ${error.message} Nothing is lost; run the same command again.`);
  }
}

// ---- The `row-write` command ----

// What keeps a text off a public page, in plain words: secrets, personal data and attribution lines.
function screenText(text, what) {
  const { detectPrText } = require('../../secure-ci-cd/scripts/personal-data-guard.cjs');
  const errors = [];
  screenSecrets(errors, text, what);
  for (const finding of detectPrText(text, true)) errors.push(`${what} holds personal data or an attribution line (${finding.rule})`);
  return [...new Set(errors)];
}

const ROW_CHANGES = ['add', 'tick', 'untick', 'reword', 'move', 'number', 'confirm'];

// Whether the command's options fit together; `needs(ok, why)` refuses. Any other command takes none of them.
function checkArgs(command, args, needs) {
  if (command === 'row-write') {
    const extra = Object.keys(args).filter(key => !['command', 'issue', ...ROW_CHANGES, 'to', 'file', 'waits', 'due', 'reason', 'dry-run', 'controller', 'session', 'prefix', 'json', 'repo-root'].includes(key));
    needs(!extra.length, `row-write takes only --issue, --add, --tick, --untick, --reword, --move, --number, --to, --file, --confirm, --waits, --due, --reason, --dry-run, --controller, --session, --json and --repo-root (got --${extra[0]}).`);
    needs(args.issue !== undefined && ROW_CHANGES.filter(key => args[key] !== undefined).length === 1, `row-write needs --issue <n> and exactly one of ${ROW_CHANGES.map(key => `--${key}`).join(', ')}.`);
    needs(Boolean(args.file) === Boolean(args.add || args.reword), 'row-write takes --file <text> with --add and --reword, and only there.');
    needs((args.to !== undefined) === (args.move !== undefined) && (args.to === undefined || (/^[1-9][0-9]*$/.test(args.to) && Number(args.to) !== args.issue)), 'row-write --move needs --to <another task\'s issue number>.');
    const problem = require('./programme-row-checks.cjs').argsProblem(args);
    needs(!problem, problem);
  } else needs(!args.add && ROW_CHANGES.every(key => args[key] === undefined) && args.to === undefined && args.waits === undefined, '--add, --tick, --untick, --reword, --move, --number, --to, --confirm and --waits go with row-write.');
}

// Runs one command for the parent holder: `tasks` are the programme's issue numbers. The same command again changes
// nothing already there. --dry-run shows the rows as they would read, and neither it nor a rehearsal writes anything. The first change on a page
// whose rows have no numbers gives them theirs, once every Toolkit that may read the page knows them (`binding`) and the page has room.
function runRowWrite({ args, tasks, writer, rehearsal, binding }) {
  const to = args.move === undefined ? null : Number(args.to);
  for (const issue of [args.issue, ...(to ? [to] : [])]) if (!tasks.includes(issue)) throw refuse(`#${issue} is not a task of this programme`);
  const check = issue => page => { if (page.state !== 'open') throw refuse(`#${issue} is closed, and a closed task page keeps its text`); };
  const given = () => newRows(args.text !== undefined ? args.text : Array.isArray(args.add) ? args.add.join('\n') : fs.readFileSync(args.file, 'utf8'), text => screenText(text, 'the row'));
  let change = null;
  if (args.number) {
    if (!numbersKnown(binding)) throw refuse('Older Toolkit copies that may still run here cannot read row numbers: raise min_toolkit first (refresh governance)');
    change = rowChange.number();
  } else if (args.add) change = rowChange.add(given(), copiesOf(writer, args.issue));
  else if (args.reword !== undefined) {
    const texts = given();
    if (texts.length !== 1) throw refuse('A reword takes one row');
    change = rowChange.reword(args.reword, texts[0]);
  } else if (!to) change = rowChange.tick([].concat(args.tick || args.untick), Boolean(args.tick), copiesOf(writer, args.issue));
  if (args['dry-run'] || rehearsal) {
    const page = writer.read(args.issue);
    check(args.issue)(page);
    if (to) {
      const row = findRow(rowsOf(page.body).list, args.move, rowsOf(page.body).read.off), there = writer.read(to);
      check(to)(there);
      if (!row.ticked) rowChange.add([row.text], copiesOf(writer, to))(there.body);
      change = row.ticked ? body => body : rowChange.movedAway(row.text, to);
    }
    change = thenNumbers(change, binding) ?? change;
    const was = rowsOf(page.body).list, after = rowsOf(change(page.body)), now = after.list;
    if (rehearsal && !args['dry-run']) return { outcome: 'WOULD_RUN', issue: args.issue };
    const shown = row => `[${row.ticked ? 'x' : ' '}] ${row.text}`;
    return { outcome: 'DRY_RUN', issue: args.issue, numbered: after.read.numbered, rows: now.flatMap((row, at) => {
      const old = row.id === null ? was[at] : was.find(entry => entry.id === row.id);
      return old && shown(old) === shown(row) && !args.number ? [] : [{ row: row.id, from: old ? shown(old) : null, to: shown(row) }];
    }) };
  }
  // What `warn` takes is said once the rest is done too: the other page of a move, the finished rows of a full page.
  const warned = [], warn = error => warned.push(error.details);
  const done = to ? moveRow(writer, { issue: args.issue, to, words: args.move, check, binding, warn }) : writer.write(args.issue, change, check(args.issue), thenNumbers(change, binding), warn);
  const ticks = done.page ? rows.rowTicks(done.page.body).done_when : null;
  const read = done.page ? rows.doneWhenNumbers(done.page.body) : null;
  if (args.number && !read.numbered) throw refuse(read.rows.length ? `The rows of #${args.issue} keep their places as their numbers: the page has no room for numbers, or holds a row GitHub draws no plain task box for` : `#${args.issue} has no DONE WHEN row to number`);
  // The numbers the new rows have, for the Rows line that will name them.
  const added = args.add && read.numbered ? read.rows.filter(row => given().map(plain).includes(plain(row.text))).map(row => row.id) : null;
  const off = movedOff(writer, binding, to ? [args.issue, to] : done.page.body.length < MOVE_AT ? [] : [args.issue]);
  // A full page may stand without its finished rows by now.
  const said = ({ issue, words }) => {
    if (!Object.values(off).flat().some(page => page.issue === issue)) return words();
    try { return words(writer.read(issue).body); } catch (error) {
      if (!(error instanceof ProgrammeError)) throw error;
      return `${words()}. #${issue} could not be read again after that, so a finished row named here may be off it by now`;
    }
  };
  if (warned.length) throw new ProgrammeError('BODY_MOVED', [...warned.map(said), ...(off.finished_rows_not_moved ?? []).map(({ issue, why }) => `The finished rows of #${issue} are still on it: ${why}`)].join('. '), { done: true });
  return { outcome: done.outcome, issue: args.issue, ...(to ? { to, row: done.row } : {}), ...(ticks ? { done_when: ticks } : {}), ...(added ? { numbers: added } : {}), other_edits_kept: done.kept, ...off };
}

module.exports = Object.freeze({ PageWriter, checkArgs, findRow, firstNumbers, moveRow, newRows, numbering, pageWriter, rowChange, rowMover, rowsOf, runRowWrite, screenText, sweepMoves });
