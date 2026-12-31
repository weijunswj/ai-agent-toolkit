'use strict';

// Writes to an issue page's text that never lose a newer page.
//
// The failure it prevents: GitHub's issue edit replaces the whole page and takes no version to compare, so two
// writers that read the same page both succeed and the later one drops the earlier one's rows (two edits one
// second apart dropped two DONE WHEN rows, and the task read as all done).
//
// GitHub does keep the whole text of each page edit, newest first, so a writer can tell afterwards what its edit
// replaced. PageWriter reads the page and its edits just before it writes, writes, then finds its own edit and
// what stood under it. When that is not the page it read, it writes again with both changes on the page. What another
// edit changed is read line by line (PageEdit), by the lines' text and never by their place in the list. GitHub does
// not say which page an edit was made from, so one that can be read in two ways is never called kept.
// A pass draws whole pages through the same writer (replacePage). The row commands are in programme-row-write.cjs.
// It needs nothing of the programme state: `outside`, which gives the parts of a page outside its drawn blocks as [start, end]
// each, is given to it.

const { ProgrammeError } = require('./resolve-executable.cjs');
const { NUMBERS, tally, NumberLedger } = require('./programme-row-numbers.cjs');

const HISTORY = 20;
const TRIES = 12;
const SHOW_READS = 5;
const SHOW_WAIT_MS = 1500;
// Another writer's read and write stand about a second apart: one that read the page before this change and
// writes after it shows within this wait.
const SETTLE_MS = 3000;
const OWN_WAITS = 2;
// How long after the page it was made from a write can land, on a computer at full load too: the read of that page and the write take at most
// two minutes each (GitHubTransport), and starting them some time more.
const CROSS_MS = 5 * 60000;
// How often a change looks again before it takes its row as replaced: another command writing a like row puts this one back.
const LIKE_WAITS = 5;
// The edits a drawn page is checked against: a pass reads many pages, and nearly every write replaces nothing. One that did is read again
// with as many edits as any other write reads, for the page a replaced edit was made from may be an old one.
const DRAWN_HISTORY = 5;
const FIELDS = 'state body userContentEdits(first:$edits){ nodes{ id editedAt diff } }';
const QUERY = `query pageHistory($owner:String!,$name:String!,$number:Int!,$edits:Int!){ repository(owner:$owner,name:$name){ issue: issueOrPullRequest(number:$number){ ... on Issue { ${FIELDS} } ... on PullRequest { ${FIELDS} } } } }`;
const COMPARE = 'This change is on the page. Compare the page with its edit list, and add a line again only if it is missing.';
const UNSEEN = 'an edit made at that moment may be off the page, so read the page\'s edit list';
const AGAIN = 'Run the same command again: a change already on the page is not made twice.';

// The texts of a page's edits: GitHub gives none for an edit whose text was removed.
const textsOf = edits => edits.map(edit => edit.text).filter(text => typeof text === 'string');
const waitMs = ms => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

// ---- What another writer's edit changed ----

// The line pairs a comparison may look at before it gives up (two pages of 2,000 changed lines each).
const DIFF_WORK = 4e6;
const HEADING = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const MARK = /^<!-- AI-AGENT-TOOLKIT:programme-state:((?:BEGIN|END) \S+)/;

// A row's number stands after its box (programme-child-rows.cjs ROW_NUMBER). Two writers that add rows at once may each give
// a new row a number before one of them settles it, so a line is the same line whatever number it has.
const NUMBER = /^(\s*[-*+] \[[ xX]\] +)(\*\*[1-9]\d{0,3}\.\*\* +)/;
const ROW = /^(\s*[-*+] \[[ xX]\] +)/;
const numberless = text => (text.includes('**') ? text.replace(NUMBER, '$1') : text);

// The whole page, for a writer whose own edits draw the blocks.
const wholePage = text => [[0, text.length]];
// A page without its highest-number line, which follows from the rows.
const unmarked = body => body.replace(NUMBERS, '');
// A page without its blank lines.
const solid = body => body.split('\n').filter(line => line.trim()).join('\n');

// A page's lines: { text, key, ending, under, head, since, drawn, marks, above }, `key` the text without a row number and `under` the
// heading line they stand below, which a drawn block ends. A line of a drawn block (`drawn`) is no line of any edit: an edit is read
// without those lines, and has to find its place on a page that has them. `marks` are the first and last lines of the page's drawn
// blocks, by name, the first `above` of them above the line, and the first `since` above `head`, the last heading line above it.
function linesOf(body, outside = wholePage) {
  const lines = [], marks = [], parts = outside(String(body));
  let under = '', head = '', since = 0, part = 0;
  for (const { 1: text, 2: ending, index } of String(body).matchAll(/([^\n]*?)(\r?\n|$)/g)) if (text || ending) {
    while (part < parts.length && parts[part][1] <= index) part += 1;
    const drawn = !(part < parts.length && parts[part][0] <= index);
    const mark = drawn && MARK.exec(text)?.[1];
    if (mark) { marks.push(mark); under = ''; } else if (!drawn && HEADING.test(text)) [under, head, since] = [text.trim(), text.trim(), marks.length];
    lines.push({ text, key: numberless(text), ending, under, head, since, drawn, marks, above: marks.length });
  }
  return lines;
}
// Whether two lines, each of its own page, stand in the same part: on the same side of every drawn block both pages hold. A line keeps
// its part wherever an edit is read or put on a page: a DONE WHEN row below a block is one no row reader counts.
const samePart = (one, other, marks = one.marks) => marks.every(mark => { const [here, there] = [one, other].map(line => line.marks.indexOf(mark)); return there === -1 || here < one.above === there < other.above; });
// The marks both pages hold in one order: a block that stands above another on one page and below it on the other tells no line's side.
const firmMarks = (some, more) => some.filter((mark, at) => more.includes(mark) && some.every((other, place) => !more.includes(other) || place < at === more.indexOf(other) < more.indexOf(mark) || place === at));
// Whether a block's line stands between two of these places: a drawn block's, or one of a block that is there twice, which is read as text.
const parted = (page, places) => places.length > 1 && page.slice(places[0], places.at(-1)).some(line => MARK.test(line.text));
// The heading an edit's line stands below on a page with the blocks `marks`: a block that page does not hold ends no section there, so
// a page's first drawing takes no line out of its section.
const headingOn = (marks, line) => (line.marks.slice(line.since, line.above).some(mark => marks.includes(mark)) ? '' : line.head);
const samePlace = (there, line) => there.under === headingOn(there.marks, line) && samePart(there, line);
const sameLine = (one, other) => one.key === other.key && samePart(one, other);
// The lines an edit is read from: all but the highest-number line and the drawn blocks'.
const editable = (body, outside) => linesOf(unmarked(body), outside).filter(line => !line.drawn);

const sameLines = (was, now) => was.length === now.length && was.every((line, at) => sameLine(line, now[at]));

// Which line of `now` each line of `was` is (-1: none), by the longest run of lines the two share in order. Null when
// there is too much to compare.
function pairsOf(was, now) {
  const pairs = new Array(was.length).fill(-1);
  let start = 0, end = 0;
  while (start < was.length && start < now.length && sameLine(was[start], now[start])) { pairs[start] = start; start += 1; }
  while (end < was.length - start && end < now.length - start && sameLine(was.at(-1 - end), now.at(-1 - end))) { pairs[was.length - 1 - end] = now.length - 1 - end; end += 1; }
  const high = was.length - start - end, wide = now.length - start - end + 1;
  if (high * wide > DIFF_WORK) return null;
  const best = new Int32Array((high + 1) * wide);
  const same = (row, at) => sameLine(was[start + row], now[start + at]);
  for (let row = high - 1; row >= 0; row -= 1) for (let at = wide - 2; at >= 0; at -= 1) {
    best[row * wide + at] = same(row, at) ? best[(row + 1) * wide + at + 1] + 1 : Math.max(best[(row + 1) * wide + at], best[row * wide + at + 1]);
  }
  for (let row = 0, at = 0; row < high && at < wide - 1;) {
    if (same(row, at)) { pairs[start + row] = start + at; row += 1; at += 1; } else if (best[(row + 1) * wide + at] >= best[row * wide + at + 1]) row += 1; else at += 1;
  }
  return pairs;
}
// The same for a page with drawn blocks, whose lines are never one of `was`.
function placesOf(was, page) {
  const own = [...page.keys()].filter(at => !page[at].drawn);
  return pairsOf(was, own.map(at => page[at]))?.map(at => (at === -1 ? -1 : own[at])) ?? null;
}

const blank = line => !line.text.trim();
const DRAWN = /^<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN /gm;

// The blank lines round place `at` up to `end`: how many stand between the nearest lines with words, and where those are.
function gapAt(lines, at, end = at) {
  let before = at - 1, after = end;
  while (before >= 0 && blank(lines[before])) before -= 1;
  while (after < lines.length && blank(lines[after])) after += 1;
  return { before, after, count: after - before - 1 };
}

const boxless = text => text.replace(/^\s*[-*+] \[[ xX]\] +/, '');
// The words of a row's line, as a row reader gives them.
const wordsOf = line => boxless(line.key).replace(/\s+/g, ' ').trim();
// Whether `more` holds every item of `some`, as often.
const within = (some, more) => { const counts = tally(more); return [...tally(some)].every(([item, times]) => (counts.get(item) || 0) >= times); };

// One edit of a page, from the page it was made from to the page it left. The blocks the sweep draws are redrawn by it,
// so they are no part of an edit.
class PageEdit {
  constructor(from, to, outside = wholePage) {
    this.outside = outside;
    [this.from, this.to] = [from, to].map(text => editable(text, outside));
    this.pairs = pairsOf(this.from, this.to);
    // Its pieces: the lines `start` up to `end` of the older page became `lines`. A row whose box alone or place in a longer piece
    // changed is a piece of its own.
    this.pieces = [];
    if (!this.pairs) return;
    for (let at = 0, next = 0; at <= this.from.length; at += 1, next += 1) {
      let end = at;
      while (end < this.from.length && this.pairs[end] === -1) end += 1;
      const stop = end < this.from.length ? this.pairs[end] : this.to.length;
      for (; at < end && next < stop && this.from[at].text.trim() && boxless(this.from[at].key) === boxless(this.to[next].key); at += 1, next += 1) this.pieces.push({ start: at, end: at + 1, lines: [this.to[next]] });
      if (at < end || next < stop) this.pieces.push({ start: at, end, lines: this.to.slice(next, stop), next });
      [at, next] = [end, stop];
    }
    const named = (mark, lines) => lines.filter(line => line.text.trim()).map(line => `${mark}${line.key}`);
    this.gone = this.pieces.flatMap(piece => named('-', this.from.slice(piece.start, piece.end)));
    this.came = this.pieces.flatMap(piece => named('+', piece.lines));
    this.changed = [...this.gone, ...this.came];
    // Where it only added or took away blank lines, which can change what GitHub draws: the gap as it left it. A drawing that
    // puts a block in or takes one out moves the blank lines beside it, and those are no one's edit.
    this.gaps = (String(from).match(DRAWN) || []).length !== (String(to).match(DRAWN) || []).length ? [] : this.pieces
      .filter(piece => piece.lines.every(blank) && this.from.slice(piece.start, piece.end).every(blank))
      .map(piece => ({ ...gapAt(this.to, piece.next, piece.next + piece.lines.length), was: gapAt(this.from, piece.start, piece.end).count }))
      .filter(gap => gap.count !== gap.was);
  }

  // The lines this edit took off, each with the one it put in its place, and null for one without.
  get replaces() {
    return this.pieces.flatMap(({ start, end, lines }) => {
      const [olds, news] = [this.from.slice(start, end), lines].map(some => some.filter(line => !blank(line)));
      return olds.map((line, at) => (olds.length === news.length ? [line.key, news[at].key] : null));
    });
  }

  // The words this edit took off the page (a tick or its removal is no such thing), and the words its own changes stand on.
  get takenOff() {
    const left = tally(this.came.map(line => boxless(line.slice(1))));
    return this.gone.map(line => boxless(line.slice(1))).filter(text => { const more = left.get(text) || 0; left.set(text, more - 1); return more < 1; });
  }

  get standsOn() { return [...this.came.map(line => boxless(line.slice(1))), ...this.gaps.flatMap(gap => [gap.before, gap.after]).filter(at => this.to[at]).map(at => boxless(this.to[at].key))]; }

  // `body` with this edit's blank lines as it left them: null when the words they stood between are not there to tell by.
  #spaced(body) {
    if (!this.gaps.length) return body;
    const page = linesOf(body, this.outside), at = placesOf(this.to, page);
    if (!at) return null;
    const eol = page.find(line => line.ending)?.ending || '\n', cuts = [];
    for (const { before, after, count, was } of this.gaps) {
      const [low, high] = [before === -1 ? -1 : at[before], after === this.to.length ? page.length : at[after]];
      const known = [before === -1 || low !== -1, after === this.to.length || high !== -1];
      const inside = known[0] && known[1] ? page.slice(low + 1, high) : null;
      const beside = inside ? [inside.filter(blank).length] : [...(known[0] ? [gapAt(page, low + 1).count] : []), ...(known[1] ? [gapAt(page, high).count] : [])];
      if (inside && high > low && inside.every(blank)) {
        if (inside.length !== count) cuts.push({ low, high, count });
      } else if (!beside.some(found => (count > was ? found >= count : found <= count))) return null;
    }
    for (const { low, high, count } of cuts.sort((one, two) => two.low - one.low)) {
      if (low >= 0 && count && !page[low].ending) page[low] = { ...page[low], ending: eol };
      page.splice(low + 1, high - low - 1, ...Array.from({ length: count }, () => ({ text: '', ending: eol })));
    }
    return page.map(line => line.text + line.ending).join('');
  }

  // The page with this edit on it: the same text when it is there already, null when that cannot be told.
  onto(body) {
    const words = this.#worded(body);
    return words === null ? null : this.#spaced(words);
  }

  #worded(body) {
    const page = linesOf(body, this.outside), at = placesOf(this.from, page);
    if (!this.pairs || !at) return null;
    const eol = page.find(line => line.ending)?.ending || '\n';
    const own = new Set([...page.keys()].filter(place => !page[place].drawn));
    for (const place of at) own.delete(place);
    const out = new Set(), put = new Map();
    // Its new lines first, so a line it took out is never looked for among them.
    const pieces = [...this.pieces].sort((one, two) => two.lines.some(line => !blank(line)) - one.lines.some(line => !blank(line)));
    for (const { start, end, lines } of pieces) {
      const olds = [];
      for (let line = start; line < end; line += 1) if (this.from[line].text.trim()) olds.push(line);
      const news = lines.filter(line => line.text.trim());
      if (!olds.length && !news.length) continue;
      // A line the page has of its own in the same place is there already, wherever it stands among new ones.
      const missing = [];
      for (const line of news) {
        const there = [...own].filter(place => page[place].key === line.key);
        const same = there.find(place => samePlace(page[place], line));
        if (same !== undefined) own.delete(same); else if (there.length) return null; else missing.push(line);
        // A row this edit changed keeps the number the page has for it: the row it had the same number on, or, on a page from before
        // the first numbers, the row in its place among as many.
        const number = NUMBER.exec(line.text)?.[2], beside = number || olds.length !== news.length ? olds : [olds[news.indexOf(line)]];
        const old = (number || beside !== olds) && beside.find(place => at[place] !== -1 && NUMBER.exec(this.from[place].text)?.[2] === number);
        if (Number.isInteger(old) && missing.at(-1) === line) missing[missing.length - 1] = { ...line, text: line.text.replace(number ? NUMBER : ROW, (all, box) => box + (NUMBER.exec(page[at[old]].text)?.[2] ?? '')) };
      }
      const stand = olds.filter(line => at[line] !== -1), taken = out.size;
      // A line it took out may stand elsewhere under its heading, where the page that holds it has it in another place.
      if (!news.length) for (const line of olds) if (at[line] === -1) {
        const moved = [...own].find(place => page[place].key === this.from[line].key && samePlace(page[place], this.from[line]));
        if (moved !== undefined) { own.delete(moved); out.add(moved); }
      }
      // A block that is there twice on the edit's page is read as text there: which of the two this page draws cannot be told.
      if (this.outside !== wholePage && missing.some(line => MARK.test(line.text))) return null;
      const before = start ? at[start - 1] : -1, after = end < at.length ? at[end] : page.length;
      const known = { before: !start || before !== -1, after: end === at.length || after !== -1 };
      if (!stand.length) {
        if (olds.length && missing.length) return null;
        if (olds.length && !news.length && out.size === taken && !(known.before && known.after && !page.slice(before + 1, after).some(line => !line.drawn && line.text.trim()))) return null;
        if (!missing.length) continue;
      } else if (stand.length < olds.length) return null;
      if (stand.length) {
        for (let line = at[stand[0]]; line <= at[stand.at(-1)]; line += 1) if (!page[line].drawn && page[line].text.trim() && !stand.some(old => at[old] === line)) return null;
        for (let line = start; line < end; line += 1) if (at[line] !== -1) out.add(at[line]);
      } else if (!known.before && !known.after) return null;
      // The places between its neighbours.
      const low = known.before ? before + 1 : stand.length ? at[stand[0]] : after, high = known.after ? after : stand.length ? at[stand.at(-1)] + 1 : before + 1;
      const top = { marks: page[0]?.marks ?? [], above: 0 }, places = Array.from({ length: high - low + 1 }, (_, index) => low + index);
      const coming = missing.length === news.length ? lines.map(line => (line.text.trim() ? missing.shift() : line)) : missing;
      // What it brought to one part of the page goes there as one: in the place of what it took out there, else after what the page itself
      // added, but never under a heading that came in.
      while (coming.length) {
        const other = coming.findIndex(line => !samePart(line, coming[0])), some = coming.splice(0, other === -1 ? coming.length : other);
        const lead = some.find(line => !blank(line)), old = stand.find(line => samePart(page[at[line]], some[0]));
        // Where a block that is new to the edit, moved or there twice stands among the places, the line's heading says on which side it
        // goes; where it does not, nobody can tell, and the edit is not called kept.
        const titled = lead && HEADING.test(lead.text), firm = firmMarks(some[0].marks, top.marks);
        let room = places.filter(index => samePart(some[0], page[index - 1] ?? top));
        if (lead && old === undefined) {
          // From the nearest line above it to the nearest below it that the page has too: a neighbour of its own may have changed as well.
          const [from, to] = [at.slice(0, start).findLast(line => line !== -1) ?? -1, at.slice(end).find(line => line !== -1) ?? page.length];
          const under = titled ? null : headingOn(top.marks, lead), beside = Array.from({ length: Math.max(to - from, 0) }, (_, index) => from + 1 + index).filter(index => samePart(some[0], page[index - 1] ?? top, firm));
          const fits = beside.filter(index => under === null || (page[index - 1]?.under ?? '') === under);
          if (parted(page, beside)) { if (parted(page, fits)) return null; room = room.filter(index => fits.includes(index)); }
        }
        const heading = titled ? undefined : room.find(index => page[index] && !page[index].drawn && HEADING.test(page[index].text));
        const place = old === undefined ? heading ?? room.at(-1) : at[old];
        if (place !== undefined) put.set(place, [...(put.get(place) || []), ...some]); else if (lead) return null;
      }
    }
    if (!out.size && !put.size) return body;
    const made = [];
    for (let place = 0; place <= page.length; place += 1) {
      for (const line of put.get(place) || []) made.push({ text: line.text, ending: eol, want: line.text.trim() ? headingOn(page[0]?.marks ?? [], line) : null });
      if (place < page.length && !out.has(place)) made.push(page[place]);
    }
    made.forEach((line, index) => { if (!line.ending && index < made.length - 1) made[index] = { ...line, ending: eol }; });
    const text = made.map(line => line.text + line.ending).join('');
    return linesOf(text, this.outside).some((line, index) => typeof made[index]?.want === 'string' && made[index].want !== line.under) ? null : text;
  }
}

// The oldest of `olders` (newest first) an edit that left `text` may have been made from, by its place. Where it left words, or a line of
// a drawn block, that the page under it had and an older page had not, it was not made from that older page, and what it took off there is
// no 'nothing changed' (PR 2202 G2 M4). Words that stood on a page before that one too show nothing: a command puts its own row back from
// a page it read too early. An edit that brought no words and left an older page again undid what came since, so what stood before that
// page is out of the question.
function oldestBase(text, olders) {
  const words = body => new Set(linesOf(unmarked(body)).flatMap(line => [line.key, boxless(line.key)])), pages = olders.map(words), held = [...words(text)];
  const brought = held.some(line => line === boxless(line) && !pages[0].has(line));
  const again = brought ? -1 : olders.findIndex(page => unmarked(page) === unmarked(text));
  return Math.min(...[again, ...held.filter(line => pages[0].has(line)).map(line => pages.findLastIndex(page => page.has(line)))].filter(at => at !== -1), olders.length - 1);
}

// Whether the edit that left `text` drew a block: it holds a block line that none of `olders` had.
function drew(text, olders, outside) {
  const keys = body => linesOf(unmarked(body)).map(({ key }) => key), had = new Set([...editable(text, outside).map(({ key }) => key), ...olders.flatMap(keys)]);
  return keys(text).some(key => !had.has(key));
}

// An edit this writer's own edit replaced. `olders` are the page's texts before it, newest first, `through` puts this writer's
// change on a page, `first` is the page as this run found it and `mine` the pages this run wrote.
class ReplacedEdit {
  constructor({ at, over, text, olders }, { through, first, outside, mine = [] }) {
    Object.assign(this, { at, over, text, olders, seen: false, stale: false, doubt: null, again: null });
    const after = through(text), edit = (older, newer) => new PageEdit(older, newer, outside), raw = edit(olders[0], text);
    // This writer's own change stands on both sides, so it is no part of the edit; where it touches nothing the edit changed, the
    // edit is read from the pages as they are, which keeps its place among newer rows.
    const from = (older, left = text) => {
      const [plainly, beside] = [older === olders[0] && left === text ? raw : edit(older, left), edit(through(older), left === text ? after : through(left))];
      return plainly.pairs && beside.pairs && within(plainly.changed, beside.changed) && within(beside.changed, plainly.changed) ? [plainly, beside] : [beside];
    };
    this.ways = from(olders[0]);
    // This edit and the newer ones after it, up to the one that left `left`, as one edit.
    this.upTo = left => from(olders[0], left);
    const [newest] = this.ways;
    this.plain = newest;
    // The edit may have been made from any older page. When it took a line of the page under it off, or brought back one that page had
    // lost, and another page explains it with something less, it may be a stale page that undid a newer edit.
    const older = [...new Set(olders.slice(1, oldestBase(text, olders) + 1))];
    const back = !mine.includes(olders[0]) && newest.pairs && newest.came.some(line => !newest.gone.includes(`-${line.slice(1)}`) && older.some(page => linesOf(page).some(({ key }) => key === line.slice(1))));
    // A line new since this run began that only changed places was put in by two writers in two orders: nothing is off.
    const began = new Set(linesOf(first).map(line => `-${line.key}`));
    const off = (newest.gone || []).some(line => began.has(line) || !newest.came.includes(`+${line.slice(1)}`));
    // Where each line an edit took off has another in its place, every older page held one of the two, and the one that came back is the
    // newer, the edit put a tick, a wording or a row back that an older page had undone: that goes on too, whatever page it was made from.
    if (back && newest.replaces.every(pair => {
      const held = pair && olders.map(page => { const keys = linesOf(page).map(({ key }) => key); return pair.map(key => keys.includes(key)); });
      return held && held.every(([was, now]) => was !== now) && held.findLastIndex(([, now]) => now) < held.findLastIndex(([was]) => was);
    })) this.again = this.ways;
    // A pass that drew a block changed no row: where an older page reads the same without its blocks, it ticked nothing and put nothing
    // back. But what another pass's drawing took off in between, nobody took off, and that goes on again.
    const redrawn = drew(text, olders, outside) ? olders.slice(0, olders.findIndex((page, at) => drew(page, olders.slice(at + 1), outside)) + 1 || olders.length) : [];
    if (newest.pairs && (off || back)) for (const page of older) {
      const ways = from(page), [other] = ways;
      if (other.pairs && within(newest.changed, other.changed)) continue;
      [this.stale, this.doubt] = [true, 'may have been made from an older page than the one it stands on, so it or an edit just before it may be off the page'];
      // In doubt, the reading that takes the fewest lines, then ticks, off the page is put back: a row too many never makes a
      // task read as done. A page that is an older one again was put back on purpose, so for that one it is never 'nothing changed'.
      const ticked = lines => lines.filter(line => /^.\s*[-*+] \[[xX]\]/.test(line)).length;
      const less = (one, two) => (one.gone.length - one.came.length) - (two.gone.length - two.came.length)
        || (ticked(one.gone) - ticked(one.came)) - (ticked(two.gone) - ticked(two.came)) || one.changed.length - two.changed.length;
      if (redrawn.includes(page) && other.pairs && !other.changed.length) { [this.ways, this.again] = [ways, null]; break; }
      if (other.pairs && unmarked(page) !== unmarked(text) && less(other, this.ways[0]) < 0) this.ways = ways;
    }
    if (!newest.pairs || !raw.pairs) this.doubt = 'changed too much to compare';
    else if (this.#writtenOver(raw, newest, linesOf(after), linesOf(first))) this.doubt = 'changed the same row as this command, which wrote over it';
  }

  // Whether this writer's own change leaves nothing of a line the edit changed. A line as this run found it is no change:
  // an edit that shows it is one made before this run's own.
  #writtenOver(raw, edit, after, first) {
    const [now, then, text] = [after, first, linesOf(this.text)].map(lines => tally(lines.map(line => line.key)));
    const lost = raw.came.filter(line => !now.has(line.slice(1)) && !then.has(line.slice(1)));
    const instead = edit.came.filter(line => !raw.came.includes(line));
    return lost.length > instead.length || raw.gone.some(line => then.has(line.slice(1)) && (now.get(line.slice(1)) || 0) > (text.get(line.slice(1)) || 0));
  }

  // A newer edit may take off what this one stands on: the two are then read as one, so what came off stays off. It may as well
  // have been made from the page before this one, so this one is never called kept.
  join(later) {
    if (later.doubt || this.on(later.text)) return;
    const off = new Set(later.ways[0].takenOff);
    if (!this.ways.some(edit => edit.standsOn.some(text => text && off.has(text)))) return;
    this.doubt ??= 'moved words, or blank lines beside words, that a newer edit changed, so a part of it may be off the page';
    [this.ways, this.again] = [this.upTo(later.text), null];
  }

  // The rows this edit took off the page under it that the reading chosen in doubt keeps.
  get spared() { return (this.plain.gone || []).filter(line => ROW.test(line.slice(1)) && !this.ways[0].gone.includes(line)).map(line => line.slice(1)); }

  on(body) { return [this.ways, this.again].every(ways => !ways || ways.some(edit => edit.onto(body) === body)); }

  // Notes in `seen` whether a page after the write that replaced this edit held it: one that is off the page after that was taken off by
  // a newer edit, and is not put back.
  look(edits) {
    const over = edits.findIndex(({ id }) => id === this.over);
    this.seen ||= edits.slice(0, over === -1 ? edits.length : over).some(({ text }) => typeof text === 'string' && this.on(text));
  }

  // The page with this edit made on it again, or the page as it is when that cannot be told.
  onto(body) { return [this.ways, this.again].reduce((page, ways) => ways?.map(edit => edit.onto(page)).find(text => text !== null) ?? page, body); }
}

// One run of a change on a page: the edits its writes replaced (`replaced`, oldest first), the pages it wrote (`mine`) and the page as
// it found it (`first`). A run that writes, one that puts a drawn page's edits back, and one that was cut off are read by the same rules.
class PageRun {
  constructor({ change = text => text, first = '', outside }) {
    Object.assign(this, { first, outside, replaced: [], mine: [], keys: new Map(), rows: new Map() });
    const made = new Map();
    // What others changed is read with this change made, but not the numbers it gives rows: another row before it would move them.
    this.through = text => {
      if (!made.has(text)) try { made.set(text, (change.plain ?? change)(text)); } catch { made.set(text, text); }
      return made.get(text);
    };
  }

  // Takes in the edits one write replaced, newest first as `between` gives them. Returns them as read, oldest first.
  took(edits) {
    const read = edits.map(edit => new ReplacedEdit(edit, this)).reverse();
    read.forEach((edit, at) => { for (const later of read.slice(at + 1)) edit.join(later); });
    this.replaced.push(...read);
    return read;
  }

  look(edits) { for (const edit of this.replaced) edit.look(edits); }

  // Whether `body` holds a replaced edit: as it was made, or as the newer replaced ones left it.
  held(edit, body) {
    const newer = this.replaced.slice(this.replaced.indexOf(edit) + 1);
    if (edit.on(body) || !newer.length) return edit.on(body);
    let text = edit.onto(body);
    return text !== body && newer.some(later => { text = later.onto(text); return solid(text) === solid(body); });
  }

  lost(body) { return this.replaced.filter(edit => !edit.on(body)); }

  // `body` with each replaced edit that is off it made on it again, oldest first: an edit may take off what the one before it brings
  // back. One that was back and went again is left: a newer edit took it off.
  again(body, edits = this.replaced) { const left = edits.filter(edit => edit.seen && !edit.on(body)); return edits.reduce((text, edit) => (left.includes(edit) || edit.on(text) ? text : edit.onto(text)), body); }

  // What of `edit`, which no page since the write that replaced it has held, may be lost, for a person who can tell: `told(body, end)` is
  // [the edit it was last on and the one it went with, what to do, the line in full], or nothing when that page has it. A line that
  // went with somebody else's edit, other than one of `beside`, is not told of, and one that is on the page in another order is not lost.
  // With `more`, a line that came back is told of too where the one that had taken its place is on the page again (#2366 row 108). `end` is
  // the page once the command is done, which may have moved finished rows off it (row 114).
  said(edit, edits, beside, more = false) {
    const over = edits.findIndex(({ id }) => id === edit.over), made = edits.findIndex(({ text }, at) => at > over && text === edit.text), { pieces, from } = edit.plain;
    const count = (text, key) => {
      if (!this.keys.has(text)) this.keys.set(text, tally(linesOf(this.through(text)).map(line => line.key)));
      return this.keys.get(text).get(key) || 0;
    };
    // Each line of the page outside its blocks, with its words: read once, however many lines are named.
    const rows = body => { if (!this.rows.has(body)) this.rows.set(body, editable(body, this.outside).map(line => [line, wordsOf(line)])); return this.rows.get(body); };
    const number = line => NUMBER.exec(line.text)?.[2];
    const olds = piece => from.slice(piece.start, piece.end).filter(line => !blank(line)), news = piece => piece.lines.filter(line => !blank(line)), [gone, came] = [olds, news].map(some => pieces.flatMap(some));
    // A line with another in its place (`old`) is not told of beside that one.
    const lines = pieces.flatMap(piece => { const [was, now] = [olds(piece), news(piece)], pairs = was.length === now.length; return [...now.map((line, at) => [line, 1, pairs ? was[at] : null]), ...(pairs && !more ? [] : was.map((line, at) => [line, -1, null, pairs ? now[at] : null]))]; });
    const found = lines.flatMap(([line, side, old, instead]) => {
      const { text, key } = line;
      // How often `page` lacks the line, against the page `had`, and the newest edit that took it off so.
      const off = (had, page) => side * (count(had, key) - count(page, key));
      const step = edits.slice(0, made).findIndex((now, at) => off(edits[at + 1].text, now.text) > 0);
      if (step < 0 || !(step === over || [...this.mine, ...textsOf(beside)].includes(edits[step].text))) return [];
      const [now, then] = edits.slice(step, step + 2), [was, went, back] = side > 0 ? ['on', 'gone', 'Add it again if nobody took it off on purpose'] : ['off', 'back', 'Take it off again if nobody put it back on purpose'];
      // The same line in another state, ticked or not, or as it was before the edit changed it: added again, it would be there twice. It may
      // also be another line, which nothing on the page tells (#2366 row 99).
      const words = [line, from.find(one => number(one) && number(one) === number(line)) ?? old].filter(Boolean).map(wordsOf);
      return [(body, end = body) => {
        const times = instead && !count(body, instead.key) ? 0 : off(then.text, body);
        if (times <= 0) return null;
        const [other] = rows(body).find(([one, its]) => one.key !== key && words.includes(its) && count(body, one.key) > count(then.text, one.key)) || [];
        // A line that came back may stand beside itself in another state, which was there before it.
        const [twin] = (!other && side < 0 && rows(body).find(([one, its]) => one.key !== key && its === words[0])) || [], also = other ?? twin;
        const moved = [also, side < 0 ? line : null].find(one => one && !count(end, one.key));
        const act = moved ? `"${moved.text}" is off the page since, as the finished rows of a full page are: untick it if it is still open`
          : also ? `The page now has "${also.text}" ${twin ? 'beside it' : 'in its place'}: if the two are the same line, keep the one that is right; if both are wanted, keep both` : back;
        return [`Last ${was} the page in the edit of ${then.at} and ${went} with the edit of ${now.at}`, act, `"${text}"${times > 1 ? ` (${times} times)` : ''}`];
      }];
    });
    const moved = came.filter(line => HEADING.test(line.text) || !gone.some(old => old.key === line.key && samePlace(old, line)));
    if (came.length ? !moved.length || !moved.every(line => gone.some(({ key }) => key === line.key)) : pieces.length) return found;
    const what = came.length ? `the place of ${moved.map(({ text }) => `"${text}"`).join(', ')}` : 'more than can be compared';
    return [...found, () => [`Changed by the edit of ${edit.at} and changed back with the edit of ${edits[over].at}`, 'Make that change again if nobody undid it on purpose', what]];
  }

  // The page to write from while this run's is the newest: the page under it (`latest`, what its last write replaced) when that holds
  // every other edit and none is in doubt, else its own with what is off it.
  mend(page, latest = []) {
    if (!this.lost(page.body).length) return page.body;
    const under = latest.at(-1)?.text;
    const made = latest.length && this.replaced.every(edit => !edit.doubt && edit.on(this.through(under))) ? under : this.again(page.body);
    return made === page.body ? made : new NumberLedger([page.body, ...textsOf(page.edits)]).settled(made);
  }

  // Which of `changes` this run, with what it knows, writes `text` with from `page` (`from`: the page as it is, or with edits put back
  // on it), or undefined when none does. A write that changes nothing is never sent.
  // Its numbers follow from the edit list, which takes the longest to read, so they are worked out only where all else is the same.
  // Blank lines in what it puts together are read past: they hang on which of two pages with the same text it read.
  writer(page, changes, latest) {
    const bare = text => solid(unmarked(text)).split('\n').map(numberless).join('\n');
    const froms = [...new Set([page.body, this.mend(page, latest)])].map(from => [from, bare(this.through(from))]);
    const mine = [...this.mine];
    return text => froms.flatMap(([from, same]) => (same === bare(text) ? changes.map(change => ({ from, change })) : [])).find(({ from, change }) => {
      let next = from;
      try { next = new NumberLedger(textsOf(page.edits)).changed(change, from, mine); } catch { /* the page it goes back to as it was */ }
      return next !== page.body && (next === text || (from !== page.body && solid(next) === solid(text)));
    });
  }
}

class PageWriter {
  constructor({ transport, repository, outside = wholePage, pause = waitMs, history = HISTORY }) {
    Object.assign(this, { transport, repository, outside, pause, history });
  }

  // The variables of the read below, and the read as a caller may start it ahead (programme-joined-reads.cjs).
  static wanted(repository, issue, history = HISTORY) { const [owner, name] = repository.split('/'); return { owner, name, number: issue, edits: history }; }
  static pageRead(repository, issue) { return ['POST', 'graphql', { query: QUERY, variables: PageWriter.wanted(repository, issue) }]; }

  // The page now: { state, body, edits: [{ id, at, text }] }, newest edit first (none on a page never edited).
  read(issue) {
    const found = this.transport.graphql(QUERY, PageWriter.wanted(this.repository, issue, this.history))?.repository?.issue;
    if (!found || typeof found.body !== 'string' || !Array.isArray(found.userContentEdits?.nodes)) throw new ProgrammeError('ISSUE_MISSING', `#${issue} and its edits could not be read.`);
    return { state: String(found.state).toLowerCase(), body: found.body, edits: found.userContentEdits.nodes.map(edit => ({ id: edit?.id, at: edit?.editedAt, text: edit?.diff })) };
  }

  // Sends `next` as the page and waits until GitHub shows that edit. Returns { page, replaced }: the page then, and the
  // edits between `before` (the page as read) and this one, as `between` gives them.
  send(issue, before, next) {
    let refused = '', definite = false, status = null;
    try {
      const response = this.transport.request('PATCH', `repos/${this.repository}/issues/${issue}`, { body: next });
      status = response.status;
      if (!(response.status >= 200 && response.status < 300)) [refused, definite] = [`GitHub answered ${response.status}: ${response.json?.message || 'no message'}`, response.status >= 400 && response.status < 500];
    } catch (error) {
      if (!(error instanceof ProgrammeError)) throw error;
      refused = error.details?.timed_out ? 'GitHub did not answer in time' : error.message;
    }
    const known = new Set(before.edits.map(edit => edit.id));
    let unchanged = false, unread = null;
    for (let read = 0; read < SHOW_READS; read += 1) {
      if (read) this.pause(SHOW_WAIT_MS);
      // What this write replaced shows only here: a failed read is tried again, and one that cannot be says so.
      let page;
      unread = null;
      try { page = this.read(issue); } catch (error) {
        if (!(error instanceof ProgrammeError)) throw error;
        if (['GH_FAILED', 'GH_GRAPHQL_FAILED', 'ISSUE_MISSING'].includes(error.code) && !error.details?.refused) { unread = error; continue; }
        error.message = `${error.message.replace(/\.?$/, '.')} #${issue} was sent just before, and ${UNSEEN}.`;
        throw error;
      }
      const mine = page.edits.findIndex(edit => edit.text === next && !known.has(edit.id));
      if (mine === -1 && definite) throw new ProgrammeError('BODY_NOT_WRITTEN', `#${issue} was not written: ${refused}.`, { status });
      unchanged = page.body === before.body && page.edits[0]?.id === before.edits[0]?.id;
      if (mine === -1) continue;
      // GitHub lists a page's first text as an edit only once the page was edited.
      const base = page.edits.findIndex((edit, at) => at > mine && (known.has(edit.id) || (!known.size && at === page.edits.length - 1 && edit.text === before.body)));
      if (base !== mine + 1 && this.history < HISTORY) { this.history = HISTORY; continue; }
      if (base === -1) break;
      return { page, replaced: this.between(page.edits, mine, base) };
    }
    throw new ProgrammeError('BODY_READBACK_MISMATCH', `#${issue}: ${[refused, unread ? `the page could not be read back (${unread.message.replace(/\.$/, '')})` : ''].filter(Boolean).join('; ') || 'the edit did not read back as written'}. It is not certain that the page holds the change, or that no newer page was replaced: ${UNSEEN}. ${AGAIN}`, { status, unchanged });
  }

  // The edits between `base` and `mine`, newest first: { at, over, text, olders }, `over` the id of `mine` and `olders`
  // the page's texts before that edit, newest first.
  between(edits, mine, base) {
    const replaced = [];
    for (let at = mine + 1; at < base; at += 1) {
      if (typeof edits[at].text !== 'string' || typeof edits[at + 1].text !== 'string') throw new ProgrammeError('BODY_READBACK_MISMATCH', 'An edit this write replaced has no text on GitHub. Read the page\'s edit list.');
      replaced.push({ at: edits[at].at, over: edits[mine].id, text: edits[at].text, olders: textsOf(edits.slice(at + 1)) });
    }
    return replaced;
  }

  // A change already on the page when a run starts may come from an earlier run that was cut off before it could check what a write of
  // its own replaced. The edit list tells its writes: each is what that run, with what it knew then, writes from an older page than the
  // one its edit stands on, and the edits in between are what it replaced.
  // A person's edits can leave the very same list. So only what the edit that brought the change in replaced, while no page from that very
  // edit on has held it, goes back on the page (`due`), and only where that page holds the change still, numbers of its rows and all.
  // Whatever else may be lost is not written, only said (`named`): of that, what a write among the edits `known` replaced.
  // Known limits (#2366 row 151), both silent: a loss that later saves pushed out of the HISTORY edits read (about 18 of them), and the old
  // place of a row that a person moved, where a new row waits for its number.
  unproved({ body, edits }, changes, known = edits) {
    const run = new PageRun({ change: changes[0], outside: this.outside }), pages = []; // the pages the next write may be made from, oldest first
    // What the edit that brought the change in replaced: `sure` where it is the first write of a run, `beside` also where it was made from a
    // page newer than every write before it (`wrote`), so those may be another's; `top` while it is the newest edit.
    let latest = [], covered = [], sure = [], top = false, wrote = edits.length;
    // What was replaced by the same write as an edit, where that write is no other's; and what a write replaced that reads as a person's undo,
    // but came so soon that it may be a run's (#2366 row 81).
    const beside = new Map(), crossed = new PageRun({ change: changes[0], outside: this.outside });
    const holds = (text, change = changes[0]) => { try { return change(text) === text; } catch { return false; } };
    // Whether nothing was left to do on this page: an edit made there is a person's.
    const settled = (text, change) => holds(text, change) && run.lost(text).every(edit => edit.seen);
    const find = text => { for (const page of pages.toReversed()) { const write = page.writes(text); if (write) return { ...write, base: page.at }; } return null; };
    // Whether this is the newest edit that brought the change in.
    const brought = at => !holds(edits[at + 1].text) && edits.slice(0, at).every(({ text }) => typeof text === 'string' && holds(text));
    for (let at = edits.length - 1; at >= 0; at -= 1) {
      const { text } = edits[at], under = edits[at + 1]?.text;
      if (typeof text !== 'string') {
        // It may be the run's own write, and what it was made from cannot be told: it may have replaced the edit under it.
        if (at && edits[at + 2] && holds(edits[at - 1].text) && !settled(under)) run.took(this.between(edits, at, at + 2));
        continue;
      }
      const write = find(text);
      if (write) {
        run.first = edits[write.base].text;
        // An edit that leaves the page as one in between had it reads as a person's too, unless it follows a write of the run within the
        // same moment, as a run's own next write does.
        const since = edits.slice(at + 1, write.base), undone = settled(under, write.change) || textsOf(since).some(between => solid(between) === solid(text));
        const after = since.length ? Date.parse(edits[at].at) - Date.parse(since.at(-1).at) : 0;
        if (!undone || (run.mine.length && after <= SETTLE_MS)) {
          latest = run.took(this.between(edits, at, write.base).filter(edit => !run.mine.includes(edit.text)));
          if (write.base < wrote) for (const edit of latest) beside.set(edit, latest);
          if (latest.length && brought(at)) [covered, sure, top] = [latest, run.mine.length || write.change !== changes[0] ? [] : latest, at === 0];
          run.mine.push(text);
          wrote = at;
        } else if (after <= CROSS_MS && textsOf(since).length === since.length) {
          crossed.first = run.first;
          const taken = crossed.took(this.between(edits, at, write.base));
          for (const edit of taken) beside.set(edit, taken);
        }
      }
      const page = { body: text, edits: edits.slice(at) };
      run.look(page.edits);
      if (run.mine.at(-1) !== text) latest = [];
      pages.push({ at, writes: run.writer(page, changes, latest) });
    }
    // One in doubt may be a person's as it reads on the page under it. That is told of what the edit that brought the change in replaced,
    // while that is the newest edit or where the one in doubt only took lines off. Else it reads as another command's older page.
    const person = edit => edit.stale && covered.includes(edit) && (top || !(edit.plain.came || []).length);
    const kept = (edit, text) => run.held(edit, text) && (!person(edit) || edit.plain.onto(text) === text);
    const unheld = (has, some = run) => some.replaced.filter(edit => !textsOf(edits.slice(0, edits.findIndex(({ id }) => id === edit.over) + 1)).some(text => has(edit, text)));
    const off = unheld(kept);
    let due = off.filter(edit => sure.includes(edit) && !edit.doubt && !sure.slice(sure.indexOf(edit)).some(newer => newer.stale && !run.held(edit, newer.text)));
    // While that very edit is the newest, the page under it is taken as a run takes the one under its own last write, but for one with a
    // block there twice: no row command draws a block.
    const twice = sure.some(edit => (edit.plain.came || []).some(line => MARK.test(line.slice(1))));
    const below = () => (top && !twice && sure.every(edit => !edit.doubt && (due.includes(edit) || run.held(edit, body))) ? sure : []);
    // One that finds no place on the page is only said.
    for (let left = [null]; left.length; due = due.filter(edit => !left.includes(edit))) { const back = Object.assign(Object.create(run), { replaced: due }); left = back.lost(run.through(back.mend({ body, edits }, below()))); }
    // One that a newer edit from an older page undid is not on that page: it is told of too, but never put back.
    const told = unheld((edit, text) => kept(edit, text) && (edit.on(text) || !run.replaced.slice(run.replaced.indexOf(edit) + 1).some(newer => newer.stale)));
    const left = told.filter(edit => !due.includes(edit)), others = edit => beside.get(edit) ?? [], early = edit => known.some(({ id }) => id === edit.over);
    const maybe = unheld((edit, text) => crossed.held(edit, text), crossed);
    return { due, latest: below(), certain: left.flatMap(edit => run.said(edit, edits, sure.includes(edit) ? sure : [])),
      named: [...left.filter(early).flatMap(edit => run.said(edit, edits, others(edit), true)), ...maybe.filter(early).flatMap(edit => crossed.said(edit, edits, others(edit), true))] };
  }

  // Makes one change on the page, keeping every other writer's. `change(body)` gives the page with the change on
  // it, the same text when it is there already, or throws when it cannot be made. Returns { outcome, kept, page }:
  // DONE or NOOP, and how many other edits it put back. One it cannot show it kept is named in an error.
  // `last`, when given, is the same change with what only follows from the page (first row numbers) added: an edit of its own,
  // sent once the change is proved, so a writer that puts an older page of this run back can undo `last` but never the change.
  // `warn` takes the error for a page that holds the change where only `beside` tells of an edit it may lack (#2366 row 98); a caller with
  // more to do gives it at its end, in the `words` for the page as it is then. Any other, and that one without `warn`, stops the command at
  // once: said later, it would be lost with a command that fails before that.
  write(issue, change, check = () => {}, last = null, warn = null) {
    let page = this.read(issue);
    check(page);
    const { body: first, edits: before } = page;
    let from = page.body, sent = 0, waits = 0, looks = 0, settled = false, failed = null, like = null;
    const run = new PageRun({ change, first, outside: this.outside }), { replaced, mine, through } = run;
    const asks = last ? [change, last] : [change];
    // What an earlier run may have lost, only to be said. Where GitHub no longer holds the text of an edit there is nothing to read it from (#2366 row 100).
    const earlierLoss = () => { try { return this.unproved(page, asks, before).named; } catch (error) { if (error.code !== 'BODY_READBACK_MISMATCH') throw error; return []; } };
    let untold = [], certain = []; // what an earlier run may have lost, as `said` gives it, and the part of it that stops the command
    const missed = (list = untold, end = page.body, body = page.body) => {
      const groups = new Map();
      for (const [where, act, line] of list.map(one => one(body, end)).filter(Boolean)) groups.set(`${where}\n${act}`, (groups.get(`${where}\n${act}`) ?? new Set()).add(line));
      return [...groups].map(([group, some]) => { const [where, act] = group.split('\n'); return `${where}: ${[...some].join(', ')}. ${act}.`; }).join(' ');
    };
    const lost = () => run.lost(page.body);
    const times = list => [...new Set(list.map(edit => edit.at))].join(', ');
    // The row another edit put in the place of this command's own, which a write of this command then brought back beside it. One
    // that stood beside this command's row on a page another writer made is a row of its own.
    const doubled = () => {
      const texts = textsOf(page.edits);
      const found = replaced.filter(edit => edit.olders.some(text => mine.includes(text))).map(edit => change.changedIn?.([first, ...edit.olders], edit.text, texts, mine, { named: true })?.row);
      return [like, ...found].find(row => row && linesOf(page.body).some(line => wordsOf(line) === row));
    };
    const look = next => { page = next; run.look(page.edits); }, wait = () => { this.pause(SETTLE_MS); look(this.read(issue)); from = page.body; };
    try {
      if (change(page.body) === page.body) { const earlier = this.unproved(page, asks); replaced.push(...earlier.due); ({ named: untold, certain } = earlier); from = run.mend(page, earlier.latest); }
      // Only rows that wait for their number are left to do: what an earlier run lost is said at the end (none of it is `due` on such a page),
      // and the next run puts back what it may.
      else if (through(page.body) === page.body) untold = earlierLoss();
      for (let tries = 0; tries < TRIES; tries += 1) {
        const pages = [[first, ...mine, ...replaced.map(edit => edit.text)], page.body, textsOf(page.edits)];
        const newer = mine.length && page.body !== mine.at(-1) ? change.changedIn?.(...pages) : null;
        // The row an error names as this row's newer wording reads like it too.
        const named = newer?.row ? change.changedIn(...pages, [], { named: true })?.row ?? null : null;
        if (newer?.unsure) {
          if (looks < LIKE_WAITS) { looks += 1; wait(); tries -= 1; continue; }
          like = named;
        } else if (newer) throw new ProgrammeError('BODY_MOVED', `another edit then changed the row this command wrote${named ? `: the page now reads "${named.slice(0, 160)}"` : ''}, and that newer text was kept. Run the command again only if the row still needs it`, { settled: true });
        let next = from;
        // A replaced page this change no longer fits goes back as it was, and the change is refused.
        if (!failed) try { next = new NumberLedger(textsOf(page.edits)).changed(change, from, mine); } catch (error) { if (from === page.body) throw error; failed = error; }
        // A page put together again that differs from the page now in its rows' numbers alone puts nothing back.
        if (next !== page.body && from !== page.body && through(page.body) === page.body && sameLines(...[next, page.body].map(text => editable(text, this.outside)))) next = page.body;
        if (next === page.body) {
          if (failed) throw failed;
          // A dropped edit's own writer may be putting it back: wait for it, then put it back here.
          if (lost().length && waits < OWN_WAITS) { waits += 1; wait(); tries -= 1; continue; }
          if (lost().length && run.mend(page) !== page.body) { from = run.mend(page); continue; }
          if (lost().length) throw new ProgrammeError('BODY_MOVED', `#${issue} took another edit while this one ran, and the edit of ${times(lost())} may no longer be on it. Read the page's edit list and write that edit again`);
          if (last && (settled || !sent)) {
            [change, last] = [last, null];
            if (change(page.body) !== page.body) { from = page.body; settled = false; continue; }
          }
          // A change that was off the page and is made again hides what an earlier run of it lost from the look above, but not from the next run:
          // what that one would say is said now, from the edits at hand (#2366 row 151). What went while this run was at work is no loss of theirs.
          // Only to a caller that takes a warning: any other would take a write that landed for one that failed.
          if (settled && warn) untold.push(...earlierLoss());
          if ((settled || !sent) && missed()) {
            const { body } = page, words = end => `#${issue} holds this change, but it is not certain that no earlier run wrote over somebody's edit. ${missed(untold, end, body)} If the page is right as it is, nothing is left to do, and the same command may say this again`;
            (!warn || missed(certain) ? error => { throw error; } : warn)(new ProgrammeError('BODY_MOVED', words(body), { named: true, issue, words }));
          }
          if (!sent && !replaced.length) return { outcome: 'NOOP', kept: 0, page };
          if (settled || !sent) {
            const doubts = replaced.filter(edit => edit.doubt);
            if (doubts.length) throw new ProgrammeError('BODY_MOVED', `#${issue} took another edit while this one ran: ${doubts.map(edit => `the edit of ${edit.at} ${edit.doubt}`).join('; ')}. ${COMPARE}`);
            const beside = doubled();
            if (beside) throw new ProgrammeError('BODY_MOVED', `another edit took this command's row off and put "${beside.slice(0, 160)}" on the page, and both are on it now. If that is a newer wording of the same row, take this command's row out`, { settled: true });
            return sent ? { outcome: 'DONE', kept: replaced.length, page } : { outcome: 'NOOP', kept: 0, page };
          }
          wait();
          settled = true;
          continue;
        }
        const now = this.read(issue);
        if (now.body !== page.body) { look(now); from = now.body; continue; }
        sent += 1;
        settled = false;
        let done;
        try { done = this.send(issue, now, next); } catch (error) {
          if (error.code !== 'BODY_NOT_WRITTEN') throw error;
          sent -= 1;
          // The other edit's own page was on GitHub already, so it fits where both changes together do not.
          if (failed || next === from || from !== replaced.at(-1)?.text) throw error;
          failed = error;
          continue;
        }
        const latest = run.took(done.replaced);
        mine.push(next);
        look(done.page);
        from = page.body === next ? run.mend(page, latest) : page.body;
      }
      throw new ProgrammeError('BODY_MOVED', `#${issue} kept changing`);
    } catch (error) {
      if (!sent || error.details?.named || !(error instanceof ProgrammeError)) throw error;
      const why = error.message.replace(/ Nothing was written\.$/, '').replace(/\.?$/, '.');
      if (failed && page.body === from && !lost().length) throw new ProgrammeError(error.code, `#${issue} does not hold this change: another edit came in at the moment of the write, and was put back without it. ${why}`);
      const off = /may no longer be on it/.test(why) ? [] : lost();
      throw new ProgrammeError(error.code, `#${issue} was written, but the write is not proved: ${why}${off.length ? ` The edit of ${times(off)} is off the page: if it stays off after another run, write it again from the page's edit list.` : ''}${why.includes(AGAIN) || why.includes(COMPARE) || error.details?.settled ? '' : ` ${AGAIN}`}`);
    }
  }

  // Replaces the whole page `before` with `next`, for a write worked out from that exact page. One that moved
  // is left as it is; one that moved in the moment of the write is put back.
  replace(issue, before, next) {
    const page = this.read(issue);
    if (page.body !== before) throw new ProgrammeError('BODY_MOVED', `#${issue} changed after it was read. Nothing was written; run the write again.`);
    const { page: after, replaced } = this.send(issue, page, next);
    if (replaced.length) {
      const over = [];
      let back = false, why = '';
      try { back = this.putBack(issue, before, next, replaced, over); } catch (error) { if (!(error instanceof ProgrammeError)) throw error; why = ` (${error.message.replace(/\.$/, '')})`; }
      const spared = [...new Set(over.flatMap(edit => edit.spared))].map(row => `"${row.trim().slice(0, 160)}"`).join(', ');
      throw new ProgrammeError('BODY_MOVED', `#${issue} took another edit at the moment of this write. ${back ? 'That edit was put back; run the write again.' : `Read the page's edit list: the edit of ${[...new Set(over.map(edit => edit.at))].join(', ')} may no longer be on it${why}.${spared ? ` Kept, though that edit may have taken it off: ${spared}.` : ''}`}`, { lost: !back });
    }
    if (after.body !== next) throw new ProgrammeError('BODY_READBACK_MISMATCH', `#${issue} did not read back as written.`, { later: true });
    return after;
  }

  // Puts the edits a whole-page write replaced (`replaced`, newest first) back on the page, with every edit made on top of that write
  // since (PR 2177 G2 L8: a plain put-back wrote over a row command that had already said DONE). What the write itself changed is known,
  // from `before` to `next`, and is undone; each replaced edit is read against the pages it may have been made from (ReplacedEdit), as a
  // row command reads it: one made from a page too old to hold a row did not take that row off (PR 2202 G2 M1). Each try starts from the
  // page as it is, and an edit a try wrote over goes on again too. Every edit to put back is added to `over`. True when the page
  // certainly holds them all and nothing of the write.
  putBack(issue, before, next, replaced, over) {
    const undo = new PageEdit(next, before, this.outside), run = new PageRun({ first: before, outside: this.outside });
    const add = edits => { over.push(...run.took(edits)); };
    add(replaced);
    for (let tries = 0; tries < TRIES; tries += 1) {
      const now = this.read(issue), doubt = over.some(edit => edit.doubt);
      run.look(now.edits);
      // With nothing on top of the write, the page it replaced goes back byte for byte, unless that page may be older than one before it.
      const exact = now.body === next && over.length === replaced.length && !doubt;
      const undone = exact ? replaced[0].text : undo.onto(now.body);
      const made = exact ? undone : run.again(undone ?? now.body);
      const put = exact || made === now.body ? made : new NumberLedger([now.body, ...textsOf(now.edits)]).settled(made);
      const sent = put === now.body ? null : this.send(issue, now, put);
      if (!sent?.replaced.length) return exact || (undone !== null && !doubt && over.every(edit => edit.on(put)));
      add(sent.replaced);
    }
    return false;
  }
}

// One page a pass draws again, from the exact page it read (PageWriter.replace). Returns { outcome,
// code, detail, status }: DONE; NOT_DONE when the page does not hold the drawing (BODY_MOVED for an edit that came in
// first, or that came in at the moment of the write and was put back); UNKNOWN when neither is certain.
//
// An account GitHub does not show page edits to can check only that its own text stands. It still draws, as every pass
// did before this check, and says so each time; remove that once the sweep's own log shows no such line.
function replacePage({ transport, repository, issue, before, next, pause, stops }) {
  let sent = false;
  const watched = { graphql: (...args) => transport.graphql(...args), request: (...args) => { sent = true; return transport.request(...args); } };
  const writer = new PageWriter({ transport: watched, repository, history: DRAWN_HISTORY, ...(pause ? { pause } : {}) });
  try {
    writer.replace(issue, before, next);
    return { outcome: 'DONE', detail: null };
  } catch (error) {
    if (!(error instanceof ProgrammeError) || stops.has(error.code) || error.code === 'GH_AUTH') throw error;
    if (!sent && error.details?.refused) return unchecked({ transport, repository, issue, before, next });
    const detail = error.message;
    if (!sent && error.code !== 'BODY_MOVED') return { outcome: 'NOT_DONE', detail };
    // An answer that the write failed, on a page that still reads as it did.
    const failed = error.details?.status >= 300 && error.details.unchanged;
    if (error.code === 'BODY_NOT_WRITTEN' || failed) return { outcome: 'NOT_DONE', detail, status: error.details?.status ?? null };
    if (error.code === 'BODY_MOVED' && !error.details?.lost) return { outcome: 'NOT_DONE', code: 'BODY_MOVED', detail };
    return { outcome: 'UNKNOWN', detail };
  }
}

function unchecked({ transport, repository, issue, before, next }) {
  const path = `repos/${repository}/issues/${issue}`;
  const body = () => transport.request('GET', path).json?.body;
  if (body() !== before) return { outcome: 'NOT_DONE', code: 'BODY_MOVED', detail: `#${issue} changed after it was read. Nothing was written` };
  const { status } = transport.request('PATCH', path, { body: next });
  const after = body();
  const ok = status >= 200 && status < 300;
  if (after === next) return { outcome: 'DONE', detail: 'GitHub does not show this account the page\'s edits, so one made at the moment of this write would not be seen' };
  return ok ? { outcome: 'UNKNOWN', detail: 'the page did not read back as written' } : { outcome: 'NOT_DONE', detail: `GitHub answered ${status}`, status };
}

module.exports = Object.freeze({ PageEdit, PageWriter, replacePage });
