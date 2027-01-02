'use strict';

// Finished rows move off a full task page by themselves.
//
// The failure it prevents: a task page only ever grew, so a long task's finished rows filled it up to the size where the sweep stops
// drawing it, and the controller moved text off it by hand.
//
// Once a page holds MOVE_AT characters, its ticked rows go in full, with their numbers, to a comment on the same task, and the page keeps
// the one line programme-child-rows.cjs movedOffLine writes, so every reader still counts them. A copy is never edited: the next move
// posts its own, for GitHub's comment edit takes no version and two movers at once would lose one. A row leaves the page only
// when a comment read back from GitHub holds exactly that row, and the page is written by the one writer that keeps every other edit
// (programme-page-write.cjs), so a run that stops half way leaves the row on the page and a comment the next run takes.
// The functions are pure; RowCopies, RowMover and SweepMoves hold the reads and writes.

const rows = require('./programme-child-rows.cjs');
const { readPage } = require('./github-page.cjs');
const { ROW_WORDS, plain, headingEnd, rowEnd, misread } = require('./programme-row-numbers.cjs');
const { COMMENT_LIMIT, digest, marker } = require('./programme-page-archive.cjs');
const { ProgrammeError } = require('./resolve-executable.cjs');
const { WriterStanding, writes } = require('./writer-standing.cjs');
const { prClaims, pageRows, DROPPED_ROW } = require('./programme-rows.cjs');

const MOVE_AT = 55000; // the size from which the sweep calls a page near its limit (programme-state.cjs SAFE_LIMIT)
// A page full of open rows would else get one more comment for each row ticked; from MOVE_ANY on every row counts.
const MOVE_LEAST = 2000;
const MOVE_ANY = 58000;

const refuse = why => new ProgrammeError('ROW_REFUSED', `${why}. Nothing was written.`);

// ---- Rows as they stand on a page ----

// The rows of a page that can move, with their numbers: [{ number, ticked, text, from, to }], `text` the row's lines as written, what it
// holds (nested rows, more lines) included. A row GitHub draws in any other way stays where it is.
function blocksOf(read, lines) {
  return read.rows.filter(row => row.id !== null && row.number !== null && row.sure && row.top && ROW_WORDS.test(lines[row.line].text)).map(row => {
    const to = rowEnd(lines, row.line), own = lines.slice(row.line, to + 1);
    return { number: row.number, ticked: row.ticked, words: row.text, from: row.line, to, sure: own.every(line => line.sure), text: own.map(line => line.text).join('\n').trimEnd() };
  });
}

// A row of its own under it, open or counted apart.
const MORE_BOXES = /\n[^\n]*\[[ xX]\]/;
// A comment tells everybody it names, and the row named them once already.
const NAMES_SOMEBODY = /(?:^|[^\w`/.@-])@[A-Za-z\d]/;
const PR_TAG = /\*\*PR ([1-9][0-9]{0,8}) G2/g;

// The rows that leave a page now, [] while it is not full: ticked whole, in no open pull request (`open`: [{ number, body }]) by its
// rows line or a review tag, and with nothing `screen` keeps off a public comment. A row that moved to another task or was dropped stays:
// readers tell it by its words.
function dueRows(body, { issue, open, repository, parent = null, screen = () => [] }) {
  if (body.length < MOVE_AT || rows.unreadable(body)) return [];
  const read = rows.doneWhenNumbers(body), { lines } = readPage(body);
  const working = new Set(open.map(pr => pr.number));
  const claimed = new Set(open.flatMap(pr => prClaims(pr.body, { parent, repository }).claims.get(issue)?.items?.map(item => item.id) ?? []));
  const due = blocksOf(read, lines).filter(row => row.ticked && row.sure && !claimed.has(row.number) && !MORE_BOXES.test(row.text) && !rows.MOVED.test(row.words) && !DROPPED_ROW.test(row.words) && !NAMES_SOMEBODY.test(row.text)
    && ![...row.text.matchAll(PR_TAG)].some(([, pr]) => working.has(Number(pr))) && !screen(row.text).length && readCopy(copyText([row]))?.get(row.number) === row.text);
  return body.length >= MOVE_ANY || due.reduce((size, row) => size + row.text.length, 0) >= MOVE_LEAST ? due : [];
}

// `lines` written again without those `drop` names, and with `before` (line: the lines to put there; lines.length for the end). The
// blank lines round a line that went do not add up.
function rewritten(body, lines, { drop, before }) {
  const eol = lines.find(line => line.ending)?.ending || '\n';
  const out = [];
  let cut = false;
  const put = (text, ending) => { if (out.length && !out.at(-1).ending) out.at(-1).ending = eol; out.push({ text, ending }); };
  for (let at = 0; at <= lines.length; at += 1) {
    for (const text of before.get(at) || []) if (text || out.at(-1)?.text.trim()) { put(text, eol); cut = !text; }
    if (at === lines.length) break;
    const blank = !lines[at].text.trim();
    if (drop.has(at)) { cut = true; continue; }
    if (blank && cut && !(out.at(-1)?.text ?? '').trim()) continue;
    cut = cut && blank;
    put(lines[at].text, lines[at].ending);
  }
  return body.slice(0, lines[0].start) + out.map(line => line.text + line.ending).join('');
}

// The page read back as it should be: the rows `want` and the moved rows `off`, and nothing in doubt.
function proved(body, want, off) {
  const said = list => list.map(({ number, url }) => `${number} ${url}`).join('\n');
  if (misread(body, want) || said(rows.doneWhenNumbers(body).off) !== said(off)) throw refuse('The page would not show its rows as asked once finished rows move');
  return body;
}

// Where the page's line of moved rows goes: in the place of the first one there, else under the heading and its numbers line.
function lineAt(read, lines) {
  if (read.offLines.length) return read.offLines[0];
  return (read.marks.length ? read.marks[0].line : headingEnd(lines, read.heading)) + 1;
}

// The page without the rows in `kept` (number: { text, url }) that stand on it ticked and word for word as their copy has them, and with
// its line naming them. A row that reads otherwise by now stays.
const takeOff = kept => body => {
  if (rows.unreadable(body)) return body;
  const read = rows.doneWhenNumbers(body), { lines } = readPage(body);
  const gone = blocksOf(read, lines).filter(row => row.ticked && kept.get(row.number)?.text === row.text);
  if (!gone.length) return body;
  const off = [...read.off, ...gone.map(({ number }) => ({ number, url: kept.get(number).url }))].sort((a, b) => a.number - b.number);
  const drop = new Set([...read.offLines, ...gone.flatMap(row => Array.from({ length: row.to - row.from + 1 }, (_, at) => row.from + at))]);
  const numbers = new Set(gone.map(row => row.number));
  return proved(rewritten(body, lines, { drop, before: new Map([[lineAt(read, lines), ['', rows.movedOffLine(off), '']]]) }), read.rows.filter(row => !numbers.has(row.number)), off);
};

// The page with one moved row (`{ number, text }`, its copy) on it again, unticked, in the order of its number, and off the line.
function bringBack(body, { number, text }) {
  const read = rows.doneWhenNumbers(body), { lines } = readPage(body);
  const off = read.off.filter(row => row.number !== number);
  const after = read.rows.findIndex(row => row.number > number), last = read.rows.at(-1);
  const at = after !== -1 ? read.rows[after].line : last ? rowEnd(lines, last.line) + 1 : lineAt(read, lines) + read.offLines.length;
  const back = text.replace(/^(\s*(?:[-*+]|\d{1,9}[.)])\s+\[)[xX]\]/, '$1 ]').split('\n');
  const before = new Map([[lineAt(read, lines), ['', rows.movedOffLine(off), '']]]);
  if (!off.length) before.clear();
  before.set(at, [...(before.get(at) || []), ...(last ? back : ['', ...back, ''])]);
  const row = { number, ticked: false, text: rows.doneWhenNumbers(`## DONE WHEN\n\n${back.join('\n')}`).rows[0]?.text };
  return proved(rewritten(body, lines, { drop: new Set(read.offLines), before }), after === -1 ? [...read.rows, row] : [...read.rows.slice(0, after), row, ...read.rows.slice(after)], off);
}

// ---- The comment that holds them ----

const HELP = 'These rows are finished. They moved here from the task page in full, to keep that page short, and still count as done. Never edit this comment: to open a row again, the controller runs `row-write --untick <number>`.';
const COPY = /^<!-- programme-page-archive key=rows-([0-9a-f]{12}) -->\n# Finished rows: [^\n]*\n\n[^\n]*\n\n([\s\S]+)$/;
const MARKED = /^<!-- programme-page-archive key=(rows-[0-9a-f]{12}) -->/;
const key = text => `rows-${digest(text).slice(0, 12)}`;

function copyText(blocks) {
  const text = blocks.map(block => block.text).join('\n'), numbers = blocks.map(block => ({ number: block.number, url: '' }));
  return `${marker(key(text))}\n# Finished rows: ${/^[^[]*\[(.*)\]/.exec(rows.movedOffLine(numbers))[1]}\n\n${HELP}\n\n${text}`;
}

const asRead = body => String(body ?? '').replace(/\r\n?/g, '\n').trimEnd();
// The rows a comment holds (number: text), or null when it is no such comment or was edited since.
function readCopy(body) {
  const text = COPY.exec(asRead(body));
  if (!text || key(text[2]) !== `rows-${text[1]}`) return null;
  const page = `## DONE WHEN\n\n${text[2]}`;
  return new Map(blocksOf(rows.doneWhenNumbers(page), readPage(page).lines).map(row => [row.number, row.text]));
}

// The rows as the comments to post, each within GitHub's limit.
function parts(blocks) {
  const out = [];
  for (const block of blocks) {
    if (out.length && copyText([...out.at(-1), block]).length < COMMENT_LIMIT) out.at(-1).push(block); else out.push([block]);
  }
  return out;
}

// The comments of one task that hold its moved rows. Only one that an account that can write here, or an app installed here, posted counts:
// asked last, of the copies a caller looks for, so any other comment that calls itself a copy never stands in the way.
class RowCopies {
  // `writers`: the pass's reader of who can write here (writer-standing.cjs), one of its own without it.
  constructor({ transport, repository, issue, writers = null }) { Object.assign(this, { transport, repository, issue, held: null, writers: writers || WriterStanding.through(transport, repository, error => error.code !== undefined) }); }

  link(id) { return `https://github.com/${this.repository}/issues/${this.issue}#issuecomment-${id}`; }

  // The copies on the task that `wanted` picks, oldest first: [{ url, rows }].
  list(wanted = () => true) { return this.#read().filter(copy => copy.rows && wanted(copy) && this.#counts(copy)); }

  // The link to a comment posted as copy `name` (key) that does not hold it as sent, or null.
  changed(name) { return this.#read().findLast(copy => !copy.rows && copy.name === name && this.#counts(copy))?.url ?? null; }

  #counts({ comment }) { return !comment || comment.user?.type === 'Bot' || writes(comment); }

  // Every comment marked as a copy, whoever wrote it: { url, name, rows (null when it was changed), comment }.
  #read() {
    if (this.held) return this.held;
    const held = [];
    for (let page = 1, more = true; more; page += 1) {
      const response = this.transport.request('GET', `repos/${this.repository}/issues/${this.issue}/comments?per_page=100&page=${page}`);
      if (response.status !== 200 || !Array.isArray(response.json) || page > 50) throw new ProgrammeError('GH_FAILED', `The comments of #${this.issue} that hold its finished rows could not be read (GitHub answered ${response.status}). Nothing was written.`);
      for (const comment of this.writers.bind(response.json, this.issue)) {
        const rows = readCopy(comment?.body), name = MARKED.exec(comment?.body || '')?.[1] ?? null;
        if (rows || name) held.push({ url: this.link(comment.id), name, rows, comment });
      }
      more = response.json.length === 100;
    }
    this.held = held;
    return held;
  }

  // The moved row that `words` (its number, its whole text, else words only it holds) name among `off` (the page's own list): { number, text, words, url }, or null.
  find(off, words) {
    if (!off.length) return null;
    const wanted = plain(words), byNumber = /^[1-9][0-9]{0,3}$/.test(wanted);
    const named = byNumber ? off.filter(row => row.number === Number(wanted)) : off;
    if (!named.length) return null;
    // A move that ran since this list was read posted a comment it does not have.
    if (!named.every(({ url }) => this.#read().some(copy => copy.url === url))) this.held = null;
    const copies = new Map(this.list(({ url }) => named.some(row => row.url === url)).map(copy => [copy.url, copy.rows]));
    const found = named.map(({ number, url }) => {
      const text = copies.get(url)?.get(number);
      return text === undefined ? null : { number, url, text, words: rows.doneWhenNumbers(`## DONE WHEN\n\n${text}`).rows[0].text };
    });
    if (byNumber) {
      if (!found[0]) throw refuse(`Row ${wanted} is finished and moved off the page, and its copy at ${named[0].url} is gone or was edited: take its text from the page's edit list`);
      return found[0];
    }
    const held = found.filter(Boolean), whole = held.filter(row => plain(row.words) === wanted), some = whole.length ? whole : held.filter(row => plain(row.words).includes(wanted));
    if (some.length > 1) throw refuse(`${some.length} finished rows moved off the page hold "${wanted.slice(0, 120)}" (${some.slice(0, 8).map(row => row.number).join(', ')}): give the number of one`);
    return some[0] ?? null;
  }

  // A copy of each row in a comment read back from GitHub (number: { text, url }): one a comment holds word for word is not posted again.
  keep(blocks) {
    const kept = new Map();
    for (const { number, text } of blocks) {
      const copy = this.list(({ rows: held }) => held.get(number) === text)[0];
      if (copy) kept.set(number, { text, url: copy.url });
    }
    for (const part of parts(blocks.filter(({ number }) => !kept.has(number)))) {
      // Posted before and not as sent: the same text again would leave one more such comment at every pass.
      const altered = this.changed(key(part.map(({ text }) => text).join('\n')));
      if (altered) throw new ProgrammeError('COMMENT_READBACK_MISMATCH', `${altered} was posted for these finished rows and does not hold them as sent. No row left the page: delete that comment, and they move again.`);
      const body = copyText(part), path = `repos/${this.repository}/issues`;
      const posted = this.transport.request('POST', `${path}/${this.issue}/comments`, { body });
      if (!(posted.status >= 200 && posted.status < 300) || !Number.isSafeInteger(posted.json?.id)) throw new ProgrammeError('COMMENT_NOT_WRITTEN', `GitHub did not take the comment for #${this.issue}'s finished rows (it answered ${posted.status}). No row left the page.`);
      const back = this.transport.request('GET', `${path}/comments/${posted.json.id}`);
      if (back.status !== 200 || asRead(back.json?.body) !== body.trimEnd()) throw new ProgrammeError('COMMENT_READBACK_MISMATCH', `${this.link(posted.json.id)} does not read back as the finished rows sent. No row of it left the page.`);
      const copy = { url: this.link(posted.json.id), rows: new Map(part.map(({ number, text }) => [number, text])) };
      this.#read().push(copy);
      for (const { number, text } of part) kept.set(number, { text, url: copy.url });
    }
    return kept;
  }
}

// programme-rows.cjs `pageRows` for a caller that asks for rows by their labels: with the page's task named, a finished row that moved off it is
// read from its copy, and one whose copy is gone stays as the page gives it, with `copy`.
const rowReader = ({ request, repository, writers }) => (body, issue = null) => {
  const read = pageRows(body);
  if (issue === null || !read.rows?.some(row => row.copy)) return read;
  const named = new Set(read.rows.map(row => row.copy).filter(Boolean));
  const copies = new Map(new RowCopies({ transport: { request }, repository, issue, writers }).list(({ url }) => named.has(url)).map(copy => [copy.url, copy.rows]));
  return { ...read, rows: read.rows.map(row => {
    const text = row.copy && copies.get(row.copy)?.get(row.id);
    return text ? { ...pageRows(`## DONE WHEN\n\n${text}`).rows[0], id: row.id } : row;
  }) };
};

// ---- The move ----

// Moves the finished rows off one full page. `writer` is the page writer (programme-row-write.cjs), `ready` whether every Toolkit copy that
// may read the page knows its line of moved rows, `number` gives a page its first row numbers and `screen` says what keeps a text off a comment.
class RowMover {
  constructor({ writer, ready, parent, number, screen, writers }) { Object.assign(this, { writer, ready, parent, number, screen, writers }); }

  // The numbers of the rows that would move off `body` now, with `open` the open pull requests.
  due(issue, body, open) { return this.ready ? this.#rows(issue, body, open).map(row => row.number) : []; }

  #rows(issue, body, open) { return body.length < MOVE_AT ? [] : dueRows(this.number(body), { issue, open, repository: this.writer.repository, parent: this.parent, screen: this.screen }); }

  // Every open pull request: a list that cannot be read whole moves nothing, for a row one of them works on must stay.
  #open() {
    const { transport, repository } = this.writer, open = [];
    for (let page = 1; page < 50; page += 1) {
      const response = transport.request('GET', `repos/${repository}/pulls?state=open&per_page=100&page=${page}`);
      if (response.status !== 200 || !Array.isArray(response.json)) break;
      open.push(...response.json.map(pr => ({ number: pr.number, body: pr.body || '' })));
      if (response.json.length < 100) return open;
    }
    throw new ProgrammeError('GH_FAILED', 'The open pull requests could not be read, so no finished row moved.');
  }

  // Null when there is nothing to move, else { rows, comments }: the numbers of the rows that left the page and the links to the comments.
  move(issue) {
    if (!this.ready) return null;
    const check = page => { if (page.state !== 'open') throw refuse(`#${issue} is closed, and a closed task page keeps its text`); };
    const { state, body } = this.writer.read(issue);
    if (state !== 'open' || !this.#rows(issue, body, []).length) return null;
    const blocks = this.#rows(issue, body, this.#open());
    if (!blocks.length) return null;
    const same = page => page;
    if (!rows.doneWhenNumbers(body).numbered) this.writer.write(issue, same, check, Object.assign(page => this.number(page), { plain: same }));
    const kept = new RowCopies({ transport: this.writer.transport, repository: this.writer.repository, issue, writers: this.writers }).keep(blocks);
    const { page } = this.writer.write(issue, takeOff(kept), check);
    const off = rows.doneWhenNumbers(page.body).off.filter(row => kept.get(row.number)?.url === row.url);
    return !off.length ? null : { rows: off.map(row => row.number), comments: [...new Set(off.map(row => row.url))] };
  }
}

// ---- The sweep ----

// Full pages one pass takes: each takes some fifteen seconds of reads and writes.
const MOVES_PER_PASS = 3;

// The moves of one pass. `mover(transport)` gives its RowMover. A move reads the page and the open pull requests again and is safe to run
// twice, so it keeps no intent: one a crash cut short is planned again from the page. `pageRows` is the pass's reader of rows (rowReader).
class SweepMoves {
  constructor({ transport, mover, repository, writers }) { Object.assign(this, { transport, mover, pageRows: rowReader({ request: (...args) => transport.request(...args), repository, writers }) }); }

  // The effects for the open tasks that `takes` lets this pass act on. A pass that did not read every open pull request moves nothing. A page
  // that refuses to be read for a move (`refused`: why) is named and left as it is, and takes no other page's place in the pass.
  plan({ parent, docs, observed, takes }) {
    if (observed.prGraph?.openComplete !== true) return [];
    const open = observed.prGraph.openListed.map(pr => ({ number: pr.number, body: pr.body || '' })), mover = this.mover(this.transport), effects = [];
    let moves = 0;
    for (const { issue: number } of parent.outcomes) {
      if (moves === MOVES_PER_PASS) break;
      const issue = observed.issues.get(number);
      if (!takes(number) || !docs.get(number) || issue?.state !== 'open' || issue.is_pull_request || typeof issue.body !== 'string') continue;
      try {
        const due = mover.due(number, issue.body, open);
        if (!due.length) continue;
        effects.push({ kind: 'move_rows', target: { issue: number }, rows: due.length });
        moves += 1;
      } catch (error) {
        if (!(error instanceof ProgrammeError)) throw error;
        effects.push({ kind: 'move_rows', target: { issue: number }, rows: 0, refused: error.message });
      }
    }
    return effects;
  }

  // Runs those planned. One that fails leaves every row on the page and holds nothing: the next pass plans it again, and a page that reaches
  // the size it is drawn no more at has its own finding. `stops` are the errors that end the pass; `wrote` hears each write.
  run(effects, { guard, record, stopped, stops, wrote }) {
    const mover = this.mover({ graphql: (...args) => this.transport.graphql(...args),
      request: (method, ...args) => { if (method !== 'GET') wrote(); return this.transport.request(method, ...args); } });
    for (const effect of effects.filter(entry => entry.kind === 'move_rows')) {
      if (effect.refused) { record(effect, 'HELD', `#${effect.target.issue}: ${effect.refused}`); continue; }
      if (stopped()) return;
      guard();
      try {
        const moved = mover.move(effect.target.issue);
        record(effect, moved ? 'DONE' : 'SKIPPED', moved ? `rows ${moved.rows.join(', ')} are in ${moved.comments.join(', ')}` : 'no row was left to move');
      } catch (error) {
        if (!(error instanceof ProgrammeError) || error.code === 'GH_AUTH' || stops.has(error.code)) throw error;
        record(effect, 'HELD', `#${effect.target.issue}: ${error.message}`);
      }
    }
  }
}

module.exports = Object.freeze({ MOVE_AT, RowCopies, RowMover, SweepMoves, bringBack, copyText, dueRows, readCopy, rowReader, takeOff });
