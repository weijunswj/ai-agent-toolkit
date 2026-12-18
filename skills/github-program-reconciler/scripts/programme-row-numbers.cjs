'use strict';

// How a DONE WHEN row's fixed number is written on a page: on its row (`**12.** `) and in the one hidden line under the heading that
// holds the highest number the page gave (programme-child-rows.cjs doneWhenNumbers reads both). The row commands give numbers
// (programme-row-write.cjs); every writer that puts a page together again from other edits keeps them (keptNumbers), the sweep's
// put-back included (programme-page-write.cjs), so a number a command answered with stays on its row.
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
  const got = rows.doneWhenChecks(body);
  return got.length !== want.length || got.some((row, at) => !row.sure || row.ticked !== want[at].ticked || row.text !== want[at].text || row.number !== (want[at].number ?? null)) ? 'the rows read otherwise' : null;
}

// PR 2177 G2 M3: a writer that puts another edit back writes from a page that may have no numbers yet while the page now has them, or
// rows with none. A row of `text` with no number takes the one `page` gives the same words, or, reworded, the one of the row it
// replaced (below). Where two rows of `text` hold one number, as a put-back that brings two writers' rows together can leave them,
// the one `page` gives it keeps it and the other loses it, to get a new one from the next row command. A number is never given twice,
// and a `text` with no numbers yet takes `page`'s highest number, so no row is numbered anew. `text` as it is when nothing is to be
// taken or the rows would not read the same.
function keptNumbers(text, page) {
  if (text === page || !NUMBERED.test(page) || rows.unreadable(text) || rows.unreadable(page)) return text;
  const had = rows.doneWhenNumbers(page), now = rows.doneWhenNumbers(text);
  if (!had.numbered || now.heading === null) return text;
  const byWords = new Map(), byNumber = new Map();
  for (const row of had.rows) if (row.id !== null) { byWords.set(plain(row.text), byWords.has(plain(row.text)) ? null : row.id); byNumber.set(row.id, plain(row.text)); }
  const { lines } = readPage(text), words = new Set(now.rows.map(row => plain(row.text)));
  const taken = new Set(now.rows.map(row => row.number).filter(number => number !== null)), given = new Map();
  const open = now.rows.filter(row => row.number === null && row.sure && ROW_WORDS.test(lines[row.line].text));
  const give = (row, number) => { if (number && !taken.has(number)) { given.set(row.line, number); taken.add(number); } };
  for (const row of open) give(row, byWords.get(plain(row.text)));
  // A row reworded in `text` takes the number of the `page` row it replaced, gone from `text`: on a `text` with no numbers yet the one
  // at its place, as first numbers give; else the one row between the same unchanged neighbours, when it is the only such row there
  // on both sides.
  if (!now.numbered) for (const [at, row] of now.rows.entries()) if (open.includes(row) && !given.has(row.line) && !byWords.has(plain(row.text)) && byNumber.has(at + 1) && !words.has(byNumber.get(at + 1))) give(row, at + 1);
  const placeOf = new Map(had.rows.map((row, at) => [plain(row.text), at]).filter(([said]) => byWords.get(said) !== null));
  const gap = at => {
    const near = step => { for (let k = at + step; k >= 0 && k < now.rows.length; k += step) if (placeOf.has(plain(now.rows[k].text))) return placeOf.get(plain(now.rows[k].text)); return step < 0 ? -1 : had.rows.length; };
    return `${near(-1)}:${near(1)}`;
  };
  const reworded = open.filter(row => !given.has(row.line) && !byWords.has(plain(row.text))).map(row => ({ row, gap: gap(now.rows.indexOf(row)) }));
  for (const { row, gap: between } of reworded) {
    const [lo, hi] = between.split(':').map(Number);
    const gone = had.rows.slice(lo + 1, hi).filter(old => old.id !== null && !words.has(plain(old.text)) && !taken.has(old.id));
    if (gone.length === 1 && reworded.filter(other => other.gap === between).length === 1) give(row, gone[0].id);
  }
  for (const row of now.rows) {
    const both = row.number === null ? [] : now.rows.filter(other => other.number === row.number);
    if (both.length > 1 && byNumber.get(row.number) !== plain(row.text) && both.some(other => byNumber.get(row.number) === plain(other.text)) && ROW_WORDS.test(lines[row.line].text)) given.set(row.line, null);
  }
  // A page with numbers keeps its own highest one: the page now may count a row of the writer's own change, which comes back with
  // the change and would otherwise take a number one higher.
  const last = Math.max(now.numbered ? now.last : had.last, ...taken);
  if (!given.size && now.marks[0]?.last === last) return text;
  const next = putNumbers(text, now, lines, given, last);
  return misread(next, now.rows.map(row => ({ ...row, number: given.has(row.line) ? given.get(row.line) : row.number }))) ? text : next;
}

// PR 2177 G2 L1: `text`, a page with numbers, with the highest number any of `olders`, the page's texts in its edit list, gave. A write
// from an older page takes a row and its number off for a moment; a command that then gave that number again would answer with it
// for its own row while the first command's row comes back holding it.
function raisedLast(text, olders) {
  if (!NUMBERED.test(text) || rows.unreadable(text)) return text;
  const read = rows.doneWhenNumbers(text);
  if (!read.numbered || read.heading === null) return text;
  const said = older => Math.max(0, ...[...String(older).matchAll(NUMBERS)].map(([line]) => Number(/\d+/.exec(line)[0])));
  const last = Math.max(read.last, ...olders.filter(older => said(older) > read.last && !rows.unreadable(older)).map(older => rows.doneWhenNumbers(older).marks[0]?.last ?? 0));
  return last === read.last ? text : putNumbers(text, read, readPage(text).lines, new Map(), last);
}

// `text` with `change` made on it, numbered as the page's edit list `olders` (newest first) says: a new row takes a number none of them
// gave, and one they had, which a write from an older page took off, comes back with its own while no other row holds it.
function changedSince(change, text, olders) {
  if (change(text) === text) return text;
  const base = raisedLast(text, olders), next = change(base);
  if (!NUMBERED.test(base) || rows.unreadable(next)) return next;
  const was = rows.doneWhenNumbers(base), now = rows.doneWhenNumbers(next);
  if (!was.numbered || now.heading === null) return next;
  const there = new Set(was.rows.map(row => plain(row.text))), taken = new Set(now.rows.map(row => row.number)), given = new Map();
  const { lines } = readPage(next), back = now.rows.filter(row => row.number !== null && !there.has(plain(row.text)) && row.sure && ROW_WORDS.test(lines[row.line].text));
  for (const row of back) for (const older of olders) {
    if (!NUMBERED.test(older) || rows.unreadable(older)) continue;
    const number = rows.doneWhenNumbers(older).rows.find(entry => plain(entry.text) === plain(row.text))?.id;
    if (!number || (taken.has(number) && number !== row.number)) continue;
    if (number !== row.number) { given.set(row.line, number); taken.add(number); }
    break;
  }
  if (!given.size) return next;
  const want = now.rows.map(row => ({ ...row, number: given.get(row.line) ?? row.number }));
  const made = putNumbers(next, now, lines, given, Math.max(was.last, ...want.map(row => row.number ?? 0)));
  return misread(made, want) ? next : made;
}

module.exports = Object.freeze({ NUMBERED, NUMBERS, ROW_WORDS, plain, headingEnd, putNumbers, misread, keptNumbers, raisedLast, changedSince });
