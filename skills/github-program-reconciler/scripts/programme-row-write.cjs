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
// `rowChange` gives the row changes the `row-write` command makes (add, tick or untick, reword, move).

const fs = require('node:fs');
const rows = require('./programme-child-rows.cjs');
const { readPage } = require('./github-page.cjs');
const { ProgrammeError, screenSecrets } = require('./programme-state.cjs');

const HISTORY = 20;
const TRIES = 12;
const SHOW_READS = 5;
const SHOW_WAIT_MS = 1500;
// Another writer's read and write stand about a second apart: one that read the page before this change and
// writes after it shows within this wait.
const SETTLE_MS = 3000;
const OWN_WAITS = 2;
const ROW_LIMIT = 4000;
const QUERY = `query pageHistory($owner:String!,$name:String!,$number:Int!){ repository(owner:$owner,name:$name){ issue(number:$number){ state body userContentEdits(first:${HISTORY}){ nodes{ id editedAt diff } } } } }`;
const COMPARE = 'This change is on the page: compare the page with its edit list, and write again what is missing.';
const AGAIN = 'Run the same command again: a change already on the page is not made twice.';

const waitMs = ms => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

// ---- What another writer's edit changed ----

// The line pairs a comparison may look at before it gives up (two pages of 2,000 changed lines each).
const DIFF_WORK = 4e6;
const HEADING = /^ {0,3}#{1,6}(?:[ \t]|$)/;

// A page's lines: { text, ending, under }, `under` the heading line they stand below.
function linesOf(body) {
  const lines = [];
  let under = '';
  for (const [, text, ending] of String(body).matchAll(/([^\n]*?)(\r?\n|$)/g)) if (text || ending) {
    if (HEADING.test(text)) under = text.trim();
    lines.push({ text, ending, under });
  }
  return lines;
}

// Which line of `now` each line of `was` is (-1: none), by the longest run of lines the two share in order. Null when
// there is too much to compare.
function pairsOf(was, now) {
  const pairs = new Array(was.length).fill(-1);
  let start = 0, end = 0;
  while (start < was.length && start < now.length && was[start].text === now[start].text) { pairs[start] = start; start += 1; }
  while (end < was.length - start && end < now.length - start && was.at(-1 - end).text === now.at(-1 - end).text) { pairs[was.length - 1 - end] = now.length - 1 - end; end += 1; }
  const high = was.length - start - end, wide = now.length - start - end + 1;
  if (high * wide > DIFF_WORK) return null;
  const best = new Int32Array((high + 1) * wide);
  const same = (row, at) => was[start + row].text === now[start + at].text;
  for (let row = high - 1; row >= 0; row -= 1) for (let at = wide - 2; at >= 0; at -= 1) {
    best[row * wide + at] = same(row, at) ? best[(row + 1) * wide + at + 1] + 1 : Math.max(best[(row + 1) * wide + at], best[row * wide + at + 1]);
  }
  for (let row = 0, at = 0; row < high && at < wide - 1;) {
    if (same(row, at)) { pairs[start + row] = start + at; row += 1; at += 1; } else if (best[(row + 1) * wide + at] >= best[row * wide + at + 1]) row += 1; else at += 1;
  }
  return pairs;
}

const boxless = text => text.replace(/^\s*[-*+] \[[ xX]\] +/, '');
const tally = list => list.reduce((counts, item) => counts.set(item, (counts.get(item) || 0) + 1), new Map());
// Whether `more` holds every item of `some`, as often.
const within = (some, more) => { const counts = tally(more); return [...tally(some)].every(([item, times]) => (counts.get(item) || 0) >= times); };

// One edit of a page, from the page it was made from to the page it left. The blocks the sweep draws are redrawn by it,
// so they are no part of an edit.
class PageEdit {
  constructor(from, to) {
    const { withoutBlocks } = require('./programme-page-layout.cjs');
    [this.from, this.to] = [from, to].map(text => linesOf(withoutBlocks(text)));
    this.pairs = pairsOf(this.from, this.to);
    // Its pieces: the lines `start` up to `end` of the older page became `lines`. A row whose box alone or place in a longer piece
    // changed is a piece of its own.
    this.pieces = [];
    if (!this.pairs) return;
    for (let at = 0, next = 0; at <= this.from.length; at += 1, next += 1) {
      let end = at;
      while (end < this.from.length && this.pairs[end] === -1) end += 1;
      const stop = end < this.from.length ? this.pairs[end] : this.to.length;
      for (; at < end && next < stop && this.from[at].text.trim() && boxless(this.from[at].text) === boxless(this.to[next].text); at += 1, next += 1) this.pieces.push({ start: at, end: at + 1, lines: [this.to[next]] });
      if (at < end || next < stop) this.pieces.push({ start: at, end, lines: this.to.slice(next, stop) });
      [at, next] = [end, stop];
    }
    const named = (mark, lines) => lines.filter(line => line.text.trim()).map(line => `${mark}${line.text}`);
    this.gone = this.pieces.flatMap(piece => named('-', this.from.slice(piece.start, piece.end)));
    this.came = this.pieces.flatMap(piece => named('+', piece.lines));
    this.changed = [...this.gone, ...this.came];
  }

  // The page with this edit on it: the same text when it is there already, null when that cannot be told.
  onto(body) {
    const page = linesOf(body), at = pairsOf(this.from, page);
    if (!this.pairs || !at) return null;
    const eol = page.find(line => line.ending)?.ending || '\n';
    const own = new Set(page.keys());
    for (const place of at) own.delete(place);
    const out = new Set(), put = new Map();
    for (const { start, end, lines } of this.pieces) {
      const olds = [];
      for (let line = start; line < end; line += 1) if (this.from[line].text.trim()) olds.push(line);
      const news = lines.filter(line => line.text.trim());
      if (!olds.length && !news.length) continue;
      // A line the page has of its own under the same heading is there already, whatever its place among new ones.
      const missing = [];
      for (const line of news) {
        const there = [...own].filter(place => page[place].text === line.text);
        const same = there.find(place => page[place].under === line.under);
        if (same !== undefined) own.delete(same); else if (there.length) return null; else missing.push(line);
      }
      const stand = olds.filter(line => at[line] !== -1);
      const before = start ? at[start - 1] : -1, after = end < at.length ? at[end] : page.length;
      const known = { before: !start || before !== -1, after: end === at.length || after !== -1 };
      if (!stand.length) {
        if (olds.length && missing.length) return null;
        if (olds.length && !news.length && !(known.before && known.after && !page.slice(before + 1, after).some(line => line.text.trim()))) return null;
        if (!missing.length) continue;
      } else if (stand.length < olds.length) return null;
      let place;
      if (stand.length) {
        place = at[stand[0]];
        for (let line = place; line <= at[stand.at(-1)]; line += 1) if (page[line].text.trim() && !stand.some(old => at[old] === line)) return null;
        for (let line = start; line < end; line += 1) if (at[line] !== -1) out.add(at[line]);
      } else if (known.before && known.after) {
        // After what the page itself added there, but never under a heading that came in.
        const heading = page.findIndex((line, index) => index > before && index < after && HEADING.test(line.text));
        place = heading === -1 || HEADING.test(missing[0].text) ? after : heading;
      } else if (known.before || known.after) place = known.after ? after : before + 1;
      else return null;
      put.set(place, [...(put.get(place) || []), ...(missing.length === news.length ? lines : missing)]);
    }
    if (!out.size && !put.size) return body;
    const made = [];
    for (let place = 0; place <= page.length; place += 1) {
      for (const line of put.get(place) || []) made.push({ text: line.text, ending: eol, want: line.text.trim() ? line.under : null });
      if (place < page.length && !out.has(place)) made.push(page[place]);
    }
    made.forEach((line, index) => { if (!line.ending && index < made.length - 1) made[index] = { ...line, ending: eol }; });
    const text = made.map(line => line.text + line.ending).join('');
    return linesOf(text).some((line, index) => typeof made[index]?.want === 'string' && made[index].want !== line.under) ? null : text;
  }
}

// An edit this writer's own edit replaced. `olders` are the page's texts before it, newest first, `through` puts this writer's
// change on a page, `first` is the page as this run found it and `mine` the pages this run wrote.
class ReplacedEdit {
  constructor({ at, over, text, olders }, through, first, mine = []) {
    Object.assign(this, { at, over, text, seen: false, doubt: null });
    const after = through(text), raw = new PageEdit(olders[0], text);
    // This writer's own change stands on both sides, so it is no part of the edit; where it touches nothing the edit changed, the
    // edit is read from the pages as they are, which keeps its place among newer rows.
    const from = older => {
      const [plainly, beside] = [older === olders[0] ? raw : new PageEdit(older, text), new PageEdit(through(older), after)];
      return plainly.pairs && beside.pairs && within(plainly.changed, beside.changed) && within(beside.changed, plainly.changed) ? [plainly, beside] : [beside];
    };
    this.ways = from(olders[0]);
    const [newest] = this.ways;
    // The edit may have been made from any older page. When it took a line of the page under it off, or brought back one that page had
    // lost, and another page explains it with something less, it may be a stale page that undid a newer edit.
    const older = [...new Set(olders.slice(1))];
    const back = !mine.includes(olders[0]) && newest.pairs && newest.came.some(line => !newest.gone.includes(`-${line.slice(1)}`) && older.some(page => linesOf(page).some(({ text: held }) => held === line.slice(1))));
    // A line new since this run began that only changed places was put in by two writers in two orders: nothing is off.
    const began = new Set(linesOf(first).map(line => `-${line.text}`));
    const off = (newest.gone || []).some(line => began.has(line) || !newest.came.includes(`+${line.slice(1)}`));
    if (newest.pairs && (off || back)) for (const page of older) {
      const ways = from(page), [other] = ways;
      if (other.pairs && within(newest.changed, other.changed)) continue;
      this.doubt = 'may have been made from an older page than the one it stands on, so it or an edit just before it may be off the page';
      // In doubt, the reading that takes the fewest lines, then ticks, off the page is put back: a row too many never makes a
      // task read as done. A page that is an older one again was put back on purpose, so for that one it is never 'nothing changed'.
      const ticked = lines => lines.filter(line => /^.\s*[-*+] \[[xX]\]/.test(line)).length;
      const less = (one, two) => (one.gone.length - one.came.length) - (two.gone.length - two.came.length)
        || (ticked(one.gone) - ticked(one.came)) - (ticked(two.gone) - ticked(two.came)) || one.changed.length - two.changed.length;
      if (other.pairs && page !== text && less(other, this.ways[0]) < 0) this.ways = ways;
    }
    if (!newest.pairs || !raw.pairs) this.doubt = 'changed too much to compare';
    else if (this.#writtenOver(raw, newest, linesOf(after), linesOf(first))) this.doubt = 'changed the same row as this command, which wrote over it';
  }

  // Whether this writer's own change leaves nothing of a line the edit changed. A line as this run found it is no change:
  // an edit that shows it is one made before this run's own.
  #writtenOver(raw, edit, after, first) {
    const [now, then, text] = [after, first, linesOf(this.text)].map(lines => tally(lines.map(line => line.text)));
    const lost = raw.came.filter(line => !now.has(line.slice(1)) && !then.has(line.slice(1)));
    const instead = edit.came.filter(line => !raw.came.includes(line));
    return lost.length > instead.length || raw.gone.some(line => then.has(line.slice(1)) && (now.get(line.slice(1)) || 0) > (text.get(line.slice(1)) || 0));
  }

  on(body) { return this.ways.some(edit => edit.onto(body) === body); }

  // The page with this edit made on it again, or the page as it is when that cannot be told.
  onto(body) { return this.ways.map(edit => edit.onto(body)).find(text => text !== null) ?? body; }
}

class PageWriter {
  constructor({ transport, repository, pause = waitMs }) {
    Object.assign(this, { transport, repository, pause });
  }

  // The page now: { state, body, edits: [{ id, at, text }] }, newest edit first (none on a page never edited).
  read(issue) {
    const [owner, name] = this.repository.split('/');
    const found = this.transport.graphql(QUERY, { owner, name, number: issue })?.repository?.issue;
    if (!found || typeof found.body !== 'string' || !Array.isArray(found.userContentEdits?.nodes)) throw new ProgrammeError('ISSUE_MISSING', `#${issue} and its edits could not be read.`);
    return { state: String(found.state).toLowerCase(), body: found.body, edits: found.userContentEdits.nodes.map(edit => ({ id: edit?.id, at: edit?.editedAt, text: edit?.diff })) };
  }

  // Sends `next` as the page and waits until GitHub shows that edit. Returns { page, replaced }: the page then, and the
  // edits between `before` (the page as read) and this one, as `between` gives them.
  send(issue, before, next) {
    let refused = '', definite = false;
    try {
      const response = this.transport.request('PATCH', `repos/${this.repository}/issues/${issue}`, { body: next });
      if (!(response.status >= 200 && response.status < 300)) [refused, definite] = [`GitHub answered ${response.status}: ${response.json?.message || 'no message'}`, response.status >= 400 && response.status < 500];
    } catch (error) {
      if (!(error instanceof ProgrammeError)) throw error;
      refused = error.details?.timed_out ? 'GitHub did not answer in time' : error.message;
    }
    const known = new Set(before.edits.map(edit => edit.id));
    for (let read = 0; read < SHOW_READS; read += 1) {
      if (read) this.pause(SHOW_WAIT_MS);
      const page = this.read(issue);
      const mine = page.edits.findIndex(edit => edit.text === next && !known.has(edit.id));
      if (mine === -1 && definite) throw new ProgrammeError('BODY_NOT_WRITTEN', `#${issue} was not written: ${refused}.`);
      if (mine === -1) continue;
      // GitHub lists a page's first text as an edit only once the page was edited.
      const base = page.edits.findIndex((edit, at) => at > mine && (known.has(edit.id) || (!known.size && at === page.edits.length - 1 && edit.text === before.body)));
      if (base === -1) break;
      return { page, replaced: this.between(page.edits, mine, base) };
    }
    throw new ProgrammeError('BODY_READBACK_MISMATCH', `#${issue}: ${refused || 'the edit did not read back as written'}. It is not certain that the page holds the change, or that no newer page was replaced. ${AGAIN}`);
  }

  // The edits between `base` and `mine`, newest first: { at, over, text, olders }, `over` the id of `mine` and `olders`
  // the page's texts before that edit, newest first.
  between(edits, mine, base) {
    const replaced = [];
    for (let at = mine + 1; at < base; at += 1) {
      if (typeof edits[at].text !== 'string' || typeof edits[at + 1].text !== 'string') throw new ProgrammeError('BODY_READBACK_MISMATCH', 'An edit this write replaced has no text on GitHub. Read the page\'s edit list.');
      replaced.push({ at: edits[at].at, over: edits[mine].id, text: edits[at].text, olders: edits.slice(at + 1).map(edit => edit.text).filter(text => typeof text === 'string') });
    }
    return replaced;
  }

  // A change already on the page when a run starts may come from an earlier run that stopped before it could check
  // what it replaced: the edit that made it is this change on an older page, with other edits in between.
  unproved(page, change, through) {
    const holds = text => { try { return change(text) === text; } catch { return false; } };
    const first = page.edits.findIndex((edit, at) => typeof edit.text === 'string' && holds(edit.text) && page.edits[at + 1] && !holds(page.edits[at + 1].text));
    if (first === -1) return [];
    const made = at => { try { return change(page.edits[at].text) === page.edits[first].text; } catch { return false; } };
    for (let base = first + 1; base < page.edits.length; base += 1) if (made(base)) {
      // One this change's own page held was never off it, and one that came back later and went again was taken off on purpose.
      return this.between(page.edits, first, base).map(edit => new ReplacedEdit(edit, through, page.edits[base].text))
        .filter(edit => (edit.doubt || !edit.on(page.edits[first].text)) && !page.edits.slice(0, first).some(later => typeof later.text === 'string' && edit.on(later.text)));
    }
    return [];
  }

  // Makes one change on the page, keeping every other writer's. `change(body)` gives the page with the change on
  // it, the same text when it is there already, or throws when it cannot be made. Returns { outcome, kept, page }:
  // DONE or NOOP, and how many other edits it put back. One it cannot show it kept is named in an error.
  write(issue, change, check = () => {}) {
    let page = this.read(issue);
    check(page);
    const first = page.body;
    let from = page.body, sent = 0, waits = 0, settled = false, failed = null;
    const replaced = [], mine = []; // oldest first
    const through = text => { try { return change(text); } catch { return text; } };
    const lost = () => replaced.filter(edit => !edit.on(page.body));
    const times = list => [...new Set(list.map(edit => edit.at))].join(', ');
    // The page to write from while ours is the newest: the page under ours when that holds every
    // other edit and none is in doubt, else ours with each edit that is off it made on it again. One that was back
    // and went again is left: a newer edit took it off.
    const mend = (latest = []) => {
      const off = lost();
      if (!off.length) return page.body;
      const under = latest.at(-1)?.text;
      if (latest.length && replaced.every(edit => !edit.doubt && edit.on(through(under)))) return under;
      return off.reduce((body, edit) => (edit.seen ? body : edit.onto(body)), page.body);
    };
    const look = next => {
      page = next;
      for (const edit of replaced) if (!edit.seen) {
        const over = page.edits.findIndex(({ id }) => id === edit.over);
        edit.seen = page.edits.slice(0, over === -1 ? page.edits.length : over).some(({ text }) => typeof text === 'string' && edit.on(text));
      }
    };
    try {
      if (change(page.body) === page.body) { replaced.push(...this.unproved(page, change, through).reverse()); from = mend(); }
      for (let tries = 0; tries < TRIES; tries += 1) {
        let next = from;
        // A replaced page this change no longer fits goes back as it was, and the change is refused.
        if (!failed) try { next = change(from); } catch (error) { if (from === page.body) throw error; failed = error; }
        if (next === page.body) {
          if (failed) throw failed;
          // A dropped edit's own writer may be putting it back: wait for it, then put it back here.
          if (lost().length && waits < OWN_WAITS) { waits += 1; this.pause(SETTLE_MS); look(this.read(issue)); from = page.body; tries -= 1; continue; }
          if (lost().length && mend() !== page.body) { from = mend(); continue; }
          if (lost().length) throw new ProgrammeError('BODY_MOVED', `#${issue} took another edit while this one ran, and the edit of ${times(lost())} may no longer be on it. Read the page's edit list and write that edit again`);
          if (!sent && !replaced.length) return { outcome: 'NOOP', kept: 0, page };
          if (settled || !sent) {
            const doubts = replaced.filter(edit => edit.doubt);
            if (doubts.length) throw new ProgrammeError('BODY_MOVED', `#${issue} took another edit while this one ran: ${doubts.map(edit => `the edit of ${edit.at} ${edit.doubt}`).join('; ')}. ${COMPARE}`);
            return sent ? { outcome: 'DONE', kept: replaced.length, page } : { outcome: 'NOOP', kept: 0, page };
          }
          this.pause(SETTLE_MS);
          look(this.read(issue));
          from = page.body;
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
        const latest = done.replaced.map(edit => new ReplacedEdit(edit, through, first, mine)).reverse();
        replaced.push(...latest);
        mine.push(next);
        look(done.page);
        from = page.body === next ? mend(latest) : page.body;
      }
      throw new ProgrammeError('BODY_MOVED', `#${issue} kept changing`);
    } catch (error) {
      if (!sent || !(error instanceof ProgrammeError)) throw error;
      const why = error.message.replace(/\.?$/, '.');
      if (failed && page.body === from) throw new ProgrammeError(error.code, `#${issue} does not hold this change: another edit came in at the moment of the write, and was put back without it. ${why}`);
      const off = /may no longer be on it/.test(why) ? [] : lost();
      throw new ProgrammeError(error.code, `#${issue} was written, but the write is not proved: ${why}${off.length ? ` The edit of ${times(off)} is off the page: if it stays off after another run, write it again from the page's edit list.` : ''}${why.includes(AGAIN) || why.includes(COMPARE) ? '' : ` ${AGAIN}`}`);
    }
  }

  // Replaces the whole page `before` with `next`, for a write worked out from that exact page. One that moved
  // is left as it is; one that moved in the moment of the write is put back.
  replace(issue, before, next) {
    const page = this.read(issue);
    if (page.body !== before) throw new ProgrammeError('BODY_MOVED', `#${issue} changed after it was read. Nothing was written; run the write again.`);
    const { page: after, replaced } = this.send(issue, page, next);
    if (replaced.length) {
      // The newest of them is the page this write replaced: that text goes back, byte for byte.
      let late = replaced, why = '';
      try { late = after.body === next ? this.send(issue, after, replaced[0].text).replaced : replaced; } catch (error) { if (!(error instanceof ProgrammeError)) throw error; why = ` (${error.message.replace(/\.$/, '')})`; }
      const back = !late.length && !why;
      throw new ProgrammeError('BODY_MOVED', `#${issue} took another edit at the moment of this write. ${back ? 'That edit was put back; run the write again.' : `Read the page's edit list: the edit of ${[...new Set([...replaced, ...late])].map(edit => edit.at).join(', ')} may no longer be on it${why}.`}`);
    }
    if (after.body !== next) throw new ProgrammeError('BODY_READBACK_MISMATCH', `#${issue} did not read back as written.`);
    return after;
  }
}

// Every write a controller command makes to a page's own text goes through this writer.
function pageWriter(context, deps) {
  return new PageWriter({ transport: context.transport, repository: context.repository, ...(deps.pause ? { pause: deps.pause } : {}) });
}

// ---- The row changes ----

const refuse = why => new ProgrammeError('ROW_REFUSED', `${why}. Nothing was written.`);
const plain = text => String(text).replace(/\s+/g, ' ').trim();
const ROWS_BEGIN = /^<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN ROWS /;

// The DONE WHEN rows of a page this command may write, with the page they stand on.
function rowsOf(body) {
  const doubt = rows.unreadable(body);
  if (doubt) throw refuse(`The page cannot be read for certain (${doubt}); mend that line first`);
  const page = readPage(body);
  if (page.lines.some(line => line.opens && ROWS_BEGIN.test(line.text))) throw refuse('This task\'s rows are kept in its document; change them with the rows command');
  return { page, list: rows.doneWhenChecks(body) };
}

// The one row `words` names: its whole text, else words only it holds.
function findRow(list, words) {
  const wanted = plain(words);
  const whole = list.filter(row => plain(row.text) === wanted);
  const found = whole.length ? whole : list.filter(row => plain(row.text).includes(wanted));
  if (!found.length) throw refuse(`No DONE WHEN row holds "${wanted.slice(0, 120)}"`);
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
    const errors = screen(row);
    if (errors.length) throw refuse(`The row was not taken: ${errors[0]}`);
  }
  if (new Set(list.map(plain)).size !== list.length) throw refuse('The file holds the same row twice');
  return list;
}

// The change is made on the source text, then read back through the same reader: every other row must read as before.
function proved(body, want) {
  const doubt = rows.unreadable(body);
  const got = rows.doneWhenChecks(body);
  if (doubt || got.length !== want.length || got.some((row, at) => !row.sure || row.ticked !== want[at].ticked || row.text !== want[at].text)) {
    throw refuse(`The page would not show the rows as asked${doubt ? ` (${doubt})` : ''}; use plain words in the row`);
  }
  return body;
}

const ROW_LINE = /^(\s*(?:[-*+]|\d{1,9}[.)])\s+\[)[ xX](\]\s+)(.*)$/;

// Writes one row's line again, its place kept, so the row ids pull requests name stay right.
function rewrite(body, { page, list }, row, { ticked = row.ticked, text = null }) {
  const line = page.lines[row.line], next = page.lines[row.line + 1];
  const parts = ROW_LINE.exec(line.text);
  if (!parts || !row.sure) throw refuse(`GitHub draws no plain task box for the row "${row.text.slice(0, 80)}"`);
  if (text !== null && next && next.kind !== 'blank' && next.depth >= 2 && next.item?.line !== row.line + 1) throw refuse(`The row "${row.text.slice(0, 80)}" runs over more than one line; join its lines first`);
  const written = `${parts[1]}${ticked ? 'x' : ' '}${parts[2]}${text ?? parts[3]}`;
  return proved(body.slice(0, line.start) + written + body.slice(line.start + line.text.length),
    list.map(entry => (entry === row ? { ticked, text: text ?? row.text } : entry)));
}

const MOVED = /^(.*): moved to #(\d+), which owns it$/;
const movedText = (text, to) => `${text.replace(/[.\s]+$/, '')}: moved to #${to}, which owns it`;

const rowChange = Object.freeze({
  // New rows go after the last one, so no row's place changes. A row already there, ticked or not, is left.
  add: texts => body => {
    const read = rowsOf(body);
    const missing = texts.filter(text => !read.list.some(row => plain(row.text) === plain(text)));
    if (!missing.length) return body;
    const { lines } = read.page;
    const last = read.list.at(-1);
    let at = last ? last.line : lines.findIndex(line => line.kind === 'heading' && !line.hidden && /^(?:#{1,6}\s+)?DONE WHEN\b/i.test(line.text.trim()));
    if (at === -1) throw refuse('The page has no DONE WHEN heading to put a row under');
    // What the last row holds (nested rows, more lines) stays with it: the new rows start after that.
    if (last) for (let next = at + 1; next < lines.length; next += 1) {
      if (lines[next].kind === 'blank') continue;
      if (lines[next].depth < 2 || (lines[next].depth === 2 && lines[next].item?.line === next)) break;
      at = next;
    }
    const eol = lines.find(line => line.ending)?.ending || '\n';
    const marker = last?.top ? /^(\s*)([-*+])\s/.exec(lines[last.line].text) : null;
    const lead = marker ? `${marker[1]}${marker[2]}` : '-';
    const end = lines[at].start + lines[at].text.length + lines[at].ending.length;
    const block = missing.map(text => `${lead} [ ] ${text}${eol}`).join('');
    const before = `${body.slice(0, end)}${lines[at].ending ? '' : eol}${last ? '' : eol}`;
    return proved(before + block + (last || !body.slice(end).trim() ? '' : eol) + body.slice(end), [...read.list, ...missing.map(text => ({ ticked: false, text }))]);
  },
  tick: (words, ticked = true) => body => {
    const read = rowsOf(body);
    return words.reduce((text, wanted) => {
      const now = text === body ? read : rowsOf(text);
      const row = findRow(now.list, wanted);
      return row.ticked === ticked ? text : rewrite(text, now, row, { ticked });
    }, body);
  },
  reword: (words, text) => body => {
    const read = rowsOf(body);
    const there = read.list.find(row => plain(row.text) === plain(text));
    if (there) {
      const named = read.list.filter(row => plain(row.text).includes(plain(words)));
      if ((named.length && !named.includes(there)) || named.some(row => row !== there && plain(row.text) === plain(words))) throw refuse('Another row already has that text');
      return body;
    }
    return rewrite(body, read, findRow(read.list, words), { text });
  },
  // The row a move leaves behind: ticked in its old place, naming the task that owns it now.
  movedAway: (text, to) => body => {
    const read = rowsOf(body);
    if (read.list.some(row => row.ticked && row.text === movedText(text, to))) return body;
    const row = findRow(read.list, text);
    if (plain(row.text) !== plain(text)) throw refuse(`The row "${text.slice(0, 80)}" changed while it was moved`);
    if (row.ticked) throw refuse(`The row "${text.slice(0, 80)}" was ticked while it was moved`);
    return rewrite(body, read, row, { ticked: true, text: movedText(text, to) });
  },
});

// Moves one unticked row to another page: written there first, then ticked here as moved. A run that stops in between
// leaves the row on both pages, never on none, and the same command again finishes it.
function moveRow(writer, { issue, to, words, check }) {
  const source = writer.read(issue);
  check(issue)(source);
  const row = findRow(rowsOf(source.body).list, words);
  if (row.ticked && Number(MOVED.exec(row.text)?.[2]) === to) return { outcome: 'NOOP', kept: 0, row: row.text };
  if (row.ticked) throw refuse(`The row "${row.text.slice(0, 80)}" is ticked; only an open row moves`);
  rowChange.movedAway(row.text, to)(source.body);
  const target = writer.read(to);
  check(to)(target);
  // A ticked copy there would close this row with its work open.
  if (rowsOf(target.body).list.some(entry => entry.ticked && plain(entry.text) === plain(row.text))) throw refuse(`#${to} already has this row, ticked: "${row.text.slice(0, 80)}". Check which of the two is right`);
  const there = writer.write(to, rowChange.add([row.text]), check(to));
  try {
    const here = writer.write(issue, rowChange.movedAway(row.text, to), check(issue));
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

const ROW_CHANGES = ['add', 'tick', 'untick', 'reword', 'move'];

// Whether the command's options fit together; `needs(ok, why)` refuses. Any other command takes none of them.
function checkArgs(command, args, needs) {
  if (command === 'row-write') {
    const extra = Object.keys(args).filter(key => !['command', 'issue', ...ROW_CHANGES, 'to', 'file', 'dry-run', 'controller', 'session', 'prefix', 'json', 'repo-root'].includes(key));
    needs(!extra.length, `row-write takes only --issue, --add, --tick, --untick, --reword, --move, --to, --file, --dry-run, --controller, --session, --json and --repo-root (got --${extra[0]}).`);
    needs(args.issue !== undefined && ROW_CHANGES.filter(key => args[key] !== undefined).length === 1, `row-write needs --issue <n> and exactly one of ${ROW_CHANGES.map(key => `--${key}`).join(', ')}.`);
    needs(Boolean(args.file) === Boolean(args.add || args.reword), 'row-write takes --file <text> with --add and --reword, and only there.');
    needs((args.to !== undefined) === (args.move !== undefined) && (args.to === undefined || (/^[1-9][0-9]*$/.test(args.to) && Number(args.to) !== args.issue)), 'row-write --move needs --to <another task\'s issue number>.');
  } else needs(!args.add && ROW_CHANGES.every(key => args[key] === undefined) && args.to === undefined, '--add, --tick, --untick, --reword, --move and --to go with row-write.');
}

// Runs one command for the parent holder: `tasks` are the programme's issue numbers. The same command again changes
// nothing already there. --dry-run shows the rows as they would read, and neither it nor a rehearsal writes anything.
function runRowWrite({ args, tasks, writer, rehearsal }) {
  const to = args.move === undefined ? null : Number(args.to);
  for (const issue of [args.issue, ...(to ? [to] : [])]) if (!tasks.includes(issue)) throw refuse(`#${issue} is not a task of this programme`);
  const check = issue => page => { if (page.state !== 'open') throw refuse(`#${issue} is closed, and a closed task page keeps its text`); };
  const given = () => newRows(args.text !== undefined ? args.text : Array.isArray(args.add) ? args.add.join('\n') : fs.readFileSync(args.file, 'utf8'), text => screenText(text, 'the row'));
  let change = null;
  if (args.add) change = rowChange.add(given());
  else if (args.reword !== undefined) {
    const texts = given();
    if (texts.length !== 1) throw refuse('A reword takes one row');
    change = rowChange.reword(args.reword, texts[0]);
  } else if (!to) change = rowChange.tick([].concat(args.tick || args.untick), Boolean(args.tick));
  if (args['dry-run'] || rehearsal) {
    const page = writer.read(args.issue);
    check(args.issue)(page);
    if (to) {
      const row = findRow(rowsOf(page.body).list, args.move), there = writer.read(to);
      check(to)(there);
      if (!row.ticked) rowChange.add([row.text])(there.body);
      change = row.ticked ? body => body : rowChange.movedAway(row.text, to);
    }
    const was = rowsOf(page.body).list, now = rowsOf(change(page.body)).list;
    if (rehearsal && !args['dry-run']) return { outcome: 'WOULD_RUN', issue: args.issue };
    const shown = row => `[${row.ticked ? 'x' : ' '}] ${row.text}`;
    return { outcome: 'DRY_RUN', issue: args.issue, rows: now.flatMap((row, at) => (was[at] && shown(was[at]) === shown(row) ? [] : [{ row: at + 1, from: was[at] ? shown(was[at]) : null, to: shown(row) }])) };
  }
  const done = to ? moveRow(writer, { issue: args.issue, to, words: args.move, check }) : writer.write(args.issue, change, check(args.issue));
  const ticks = done.page ? rows.rowTicks(done.page.body).done_when : null;
  return { outcome: done.outcome, issue: args.issue, ...(to ? { to, row: done.row } : {}), ...(ticks ? { done_when: ticks } : {}), other_edits_kept: done.kept };
}

module.exports = Object.freeze({ PageEdit, PageWriter, checkArgs, findRow, moveRow, newRows, pageWriter, rowChange, rowsOf, runRowWrite, screenText });
