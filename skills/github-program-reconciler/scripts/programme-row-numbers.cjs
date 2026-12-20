'use strict';

// How a DONE WHEN row's fixed number is written on a page: on its row (`**12.** `) and in the one hidden line under the heading that
// holds the highest number the page gave (programme-child-rows.cjs doneWhenNumbers reads both). The row commands give numbers
// (programme-row-write.cjs); every writer that puts a page together again from other edits, the sweep's put-back included, settles them by
// the page's edit list (programme-page-write.cjs), so a number a command answered with stays on its row.
// Pure text functions; nothing here reads GitHub or writes anything.

const rows = require('./programme-child-rows.cjs');
const { readPage } = require('./github-page.cjs');

// What any page with row numbers holds; one without it is not read for them.
const NUMBERED = /\*\*[1-9]\d{0,3}\.\*\*|<!-- programme-rows last=/;
// The line that holds a page's highest row number follows from its rows, as a drawn block follows from the records: it is no
// part of what an edit changed.
const NUMBERS = /^<!-- programme-rows last=\d+ -->[ \t]*(?:\r?\n|$)/gm;
// A row line's list marker and plain task box, up to its words.
const ROW_WORDS = /^(\s*(?:[-*+]|\d{1,9}[.)])\s+\[[ xX]\]\s+)(?=\S)/;
const plain = text => String(text).replace(/\s+/g, ' ').trim();

// The last line of the heading on line `at`: GitHub draws words over a line of dashes or equals signs as a heading too, and a line put
// between the two would end it (PR 2177 G2 L5).
const headingEnd = (lines, at) => (!/^ {0,3}#/.test(lines[at].text) && lines[at + 1]?.kind === 'mark' && /^ {0,3}(?:=+|-+)[ \t]*$/.test(lines[at + 1].text) ? at + 1 : at);

// The last line of the row on line `at`, with what it holds (nested rows, more lines), blank lines after it left out.
function rowEnd(lines, at) {
  let end = at;
  for (let next = at + 1; next < lines.length; next += 1) {
    if (lines[next].kind === 'blank') continue;
    if (lines[next].depth < 2 || (lines[next].depth === 2 && lines[next].item?.line === next)) break;
    end = next;
  }
  return end;
}

// The page with the numbers `given` (line: number, or null to take one off) on its rows and `last` as its highest number, under the DONE WHEN heading. `read`
// and `lines` are the page's rows and lines as read.
function putNumbers(body, read, lines, given, last) {
  const held = read.marks[0], under = headingEnd(lines, read.heading);
  const eol = lines.find(line => line.ending)?.ending || '\n', mark = rows.numbersLine(last);
  return body.slice(0, lines[0].start) + lines.map((line, at) => {
    if (held && at === held.line) return mark + line.ending;
    const box = given.has(at) ? ROW_WORDS.exec(line.text)[1] : '', number = given.get(at);
    const said = box ? `${box}${number === null ? '' : `**${number}.** `}${line.text.slice(box.length).replace(rows.ROW_NUMBER, '')}` : line.text;
    return said + (at === under && !held ? `${line.ending || eol}${mark}${line.ending || eol}` : line.ending);
  }).join('');
}

// Null when `body` reads back as the rows `want`, in order, each certainly drawn; else why not.
function misread(body, want) {
  const doubt = rows.unreadable(body);
  if (doubt) return doubt;
  const got = rows.doneWhenNumbers(body).rows;
  return got.length !== want.length || got.some((row, at) => !row.sure || row.ticked !== want[at].ticked || row.text !== want[at].text || row.number !== (want[at].number ?? null)) ? 'the rows read otherwise' : null;
}

const tally = list => list.reduce((counts, item) => counts.set(item, (counts.get(item) || 0) + 1), new Map());

// Whether two row texts are likely one row said in two ways: one holds all the words of the other in order, or nearly all are the same.
function alike(one, two) {
  const words = text => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const [less, more] = [words(one), words(two)].sort((a, b) => a.length - b.length);
  if (less.length < 2) return false;
  let at = 0;
  for (const word of more) if (word === less[at]) at += 1;
  const left = tally(more);
  const shared = less.filter(word => { const times = left.get(word) || 0; left.set(word, times - 1); return times > 0; }).length;
  return at === less.length || shared > more.length * 0.75;
}

// The numbers a page gave, from its edit list `texts` (newest first). A page as it is now may be a stale one, put back by a writer
// that read it long ago, so it never decides who has a number: the row an edit shows on the number first does (PR 2202 G2 M2).
class NumberLedger {
  constructor(texts) {
    this.last = 0;
    this.holders = new Map(); // a number: the words of the rows that had it, the first one first
    this.places = 0; // how many rows stood there before the first numbers, when a row's place was its number
    for (const text of new Set([...texts].reverse())) {
      const read = rows.unreadable(text) ? null : rows.doneWhenNumbers(text);
      if (!read || read.heading === null) continue;
      if (!read.numbered) { if (!this.last) this.places ||= read.rows.length; continue; }
      this.last = Math.max(this.last, read.last);
      for (const row of read.rows) if (row.number !== null) {
        const words = this.holders.get(row.number) ?? [];
        if (!words.includes(plain(row.text))) this.holders.set(row.number, [...words, plain(row.text)]);
      }
    }
  }

  // The numbers these words had, while no row on a page with the words `there` had it before them: those they were the first to have first.
  ownOf(words, there) {
    const had = [...this.holders].filter(([, held]) => held.includes(words) && !held.slice(0, held.indexOf(words)).some(older => there.includes(older)));
    return had.sort((one, two) => (two[1][0] === words) - (one[1][0] === words)).map(([number]) => number);
  }

  // `text` with the numbers its rows have by this edit list, and the highest number any of them gave, so none is given twice. Where rows
  // share a number the first to have it keeps it, and the number of a row that moved off the page is never free. A row with none gets back the one its words had, or, said anew, its place on a page from
  // before the first numbers, or the number of the one row gone from `text` it reads like. A row that then has none gets a new one from
  // the next row command. `text` as it is when nothing is to be taken or the rows would not read the same.
  settled(text) {
    if (!this.last || rows.unreadable(text)) return text;
    const now = rows.doneWhenNumbers(text), { lines } = readPage(text);
    if (now.heading === null) return text;
    const said = now.rows.map(row => plain(row.text)), number = now.rows.map(row => row.number);
    const can = now.rows.map(row => row.sure && ROW_WORDS.test(lines[row.line].text));
    const free = wanted => wanted !== undefined && !number.includes(wanted) && !now.off.some(row => row.number === wanted);
    for (const [shared, times] of tally(number.filter(one => one !== null))) if (times > 1) {
      const first = this.holders.get(shared)?.find(words => said.some((own, at) => own === words && number[at] === shared));
      if (first !== undefined) number.forEach((one, at) => { if (one === shared && said[at] !== first && can[at]) number[at] = null; });
    }
    number.forEach((one, at) => { if (one === null && can[at]) number[at] = this.ownOf(said[at], said).find(free) ?? null; });
    const gone = [...this.holders].filter(([one, held]) => free(one) && !held.some(words => said.includes(words)));
    if (!now.numbered) number.forEach((one, at) => { if (one === null && can[at] && at < this.places && gone.some(([place]) => place === at + 1)) number[at] = at + 1; });
    const like = said.map((words, at) => (number[at] === null && can[at] ? gone.filter(([one, held]) => free(one) && alike(words, held.at(-1))).map(([one]) => one) : []));
    like.forEach((found, at) => { if (found.length === 1 && like.filter(other => other.includes(found[0])).length === 1) number[at] = found[0]; });
    const last = Math.max(this.last, now.numbered ? now.last : 0), given = new Map();
    now.rows.forEach((row, at) => { if (number[at] !== row.number) given.set(row.line, number[at]); });
    if (!given.size && now.marks[0]?.last === last) return text;
    const next = putNumbers(text, now, lines, given, last);
    return misread(next, now.rows.map((row, at) => ({ ...row, number: number[at] }))) ? text : next;
  }

  // `text` with `change` made on it once its numbers are settled. A row new on the page that was the first to have a number, which a write
  // from an older page took off, comes back with it. Where another row has it by now, that may be the same row said anew, so only a run
  // that gave the number itself (`mine`, the pages it wrote) takes it back, and the other row gets another. A reworded row keeps its own.
  changed(change, text, mine = []) {
    if (change(text) === text) return text;
    const base = this.settled(text), next = change(base);
    if (!NUMBERED.test(base) || rows.unreadable(next)) return next;
    const was = rows.doneWhenNumbers(base), now = rows.doneWhenNumbers(next), given = new Map();
    const before = new Set(was.rows.flatMap(row => [row.number, plain(row.text)]));
    const gave = (number, words) => mine.some(page => rows.doneWhenNumbers(page).rows.some(row => row.number === number && plain(row.text) === words));
    for (const row of now.rows) if (row.number !== null && !before.has(row.number) && !before.has(plain(row.text))) {
      const own = [...this.holders].find(([, held]) => held[0] === plain(row.text))?.[0];
      if (own !== undefined && own !== row.number && !now.off.some(moved => moved.number === own) && (!now.rows.some(other => other.number === own) || gave(own, plain(row.text)))) given.set(row.line, own);
    }
    if (!given.size) return next;
    const want = now.rows.map(row => ({ ...row, number: given.get(row.line) ?? row.number }));
    const made = putNumbers(next, now, readPage(next).lines, given, Math.max(was.last, ...want.map(row => row.number ?? 0)));
    return misread(made, want) ? next : change(this.settled(made));
  }
}

module.exports = Object.freeze({ NUMBERED, NUMBERS, ROW_WORDS, plain, headingEnd, rowEnd, putNumbers, misread, tally, alike, NumberLedger });
