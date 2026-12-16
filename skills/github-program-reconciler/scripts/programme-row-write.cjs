'use strict';

// Writes to an issue page's text that never lose a newer page.
//
// The failure it prevents: GitHub's issue edit replaces the whole page and takes no version to compare, so two
// writers that read the same page both succeed and the later one drops the earlier one's rows (two edits one
// second apart dropped two DONE WHEN rows, and the task read as all done).
//
// GitHub does keep the whole text of each page edit, newest first, so a writer can tell afterwards what its edit
// replaced. PageWriter reads the page and its edits just before it writes, writes, then finds its own edit and
// what stood under it. When that is not the page it read, it writes again with both changes on the page.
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
const AGAIN = 'Run the same command again: a change already on the page is not made twice.';

const waitMs = ms => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

// The page's own lines with how often each stands there; the blocks the sweep draws are redrawn by it, so they are left out.
const tally = text => {
  const counts = new Map();
  for (const line of require('./programme-page-layout.cjs').withoutBlocks(text).split(/\r\n|\n/)) if (line.trim()) counts.set(line, (counts.get(line) || 0) + 1);
  return counts;
};
const count = (map, line) => map.get(line) || 0;
const apart = (one, other) => [...new Set([...one.keys(), ...other.keys()])].reduce((sum, line) => sum + Math.abs(count(one, line) - count(other, line)), 0);
// Whether `page` still holds what the edit from `before` to `after` did: every line it added, and none it took out.
function carries(before, after, page) {
  const [was, now, is] = [before, after, page].map(tally);
  return [...now].every(([line, times]) => times <= count(was, line) || count(is, line) >= times)
    && [...was].every(([line, times]) => times <= count(now, line) || count(is, line) <= count(now, line));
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

  // Sends `next` as the page and waits until GitHub shows that edit. Returns { page, replaced }: the page then,
  // and the edits between `before` (the page as read) and this one, newest first, each as { at, from, text }: `from` is
  // the page that edit was made from.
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

  between(edits, mine, base) {
    const replaced = [];
    for (let at = mine + 1; at < base; at += 1) {
      const older = edits.slice(at + 1).filter(edit => typeof edit.text === 'string');
      if (typeof edits[at].text !== 'string' || !older.length) throw new ProgrammeError('BODY_READBACK_MISMATCH', 'An edit this write replaced has no text on GitHub. Read the page\'s edit list.');
      // An edit that itself replaced a newer page shows that page's rows as taken out. It was made from the older page
      // it differs from least, and only what it changed there is its own.
      const now = tally(edits[at].text);
      const [from] = older.map(edit => ({ edit, by: apart(tally(edit.text), now) })).reduce((best, next) => (next.by < best[0].by ? [next] : best), [{ by: Infinity }]);
      replaced.push({ at: edits[at].at, from: from.edit.text, text: edits[at].text });
    }
    return replaced;
  }

  // A change already on the page when a run starts may come from an earlier run that stopped before it could check
  // what it replaced: the edit that made it is this change on an older page, with other edits in between.
  unproved(page, change) {
    const holds = text => { try { return change(text) === text; } catch { return false; } };
    const first = page.edits.findIndex((edit, at) => typeof edit.text === 'string' && holds(edit.text) && page.edits[at + 1] && !holds(page.edits[at + 1].text));
    if (first === -1) return [];
    const made = at => { try { return change(page.edits[at].text) === page.edits[first].text; } catch { return false; } };
    for (let base = first + 1; base < page.edits.length; base += 1) if (made(base)) {
      // One that came back later and went again was taken off on purpose.
      return this.between(page.edits, first, base).filter(edit => !page.edits.slice(0, first).some(later => typeof later.text === 'string' && carries(edit.from, edit.text, later.text)));
    }
    return [];
  }

  // Makes one change on the page, keeping every other writer's. `change(body)` gives the page with the change on
  // it, the same text when it is there already, or throws when it cannot be made. Returns { outcome, kept, page }:
  // DONE or NOOP, and how many other edits it put back.
  write(issue, change, check = () => {}) {
    let page = this.read(issue);
    check(page);
    let from = page.body, sent = 0, waits = 0, settled = false, failed = null;
    const replaced = [];
    const take = list => {
      for (const edit of list) {
        const through = text => { try { return change(text); } catch { return text; } };
        replaced.push({ ...edit, from: through(edit.from), text: through(edit.text), raw: edit });
      }
    };
    const lost = () => replaced.filter(edit => !carries(edit.from, edit.text, page.body));
    // The page to write from while ours is the newest: the edit right under it when that was made from the page we
    // read, else ours with each dropped edit's row changes made on it again.
    const mend = base => {
      const dropped = lost();
      if (!dropped.length) return page.body;
      if (dropped.length === 1 && replaced.at(-1) === dropped[0] && dropped[0].raw.from === base) return dropped[0].raw.text;
      return dropped.reduceRight((body, { raw }) => putBack(raw, body) ?? body, page.body);
    };
    try {
      if (change(page.body) === page.body) { take(this.unproved(page, change)); from = mend(null); }
      for (let tries = 0; tries < TRIES; tries += 1) {
        let next;
        // A replaced page this change no longer fits goes back as it was, and the change is refused.
        try { next = change(from); } catch (error) { if (from === page.body) throw error; next = from; failed = error; }
        if (next === page.body) {
          if (failed) throw failed;
          // A dropped edit's own writer may be putting it back: wait for it, then put it back here.
          if (lost().length && waits < OWN_WAITS) { waits += 1; this.pause(SETTLE_MS); page = this.read(issue); from = page.body; tries -= 1; continue; }
          if (lost().length && mend(null) !== page.body) { from = mend(null); continue; }
          if (lost().length) throw new ProgrammeError('BODY_MOVED', `#${issue} took another edit while this one ran, and the edit of ${lost().map(edit => edit.at).join(', ')} may no longer be on it. Read the page's edit list and write that edit again`);
          if (!sent) return { outcome: 'NOOP', kept: 0, page };
          if (settled) return { outcome: 'DONE', kept: replaced.length, page };
          this.pause(SETTLE_MS);
          page = this.read(issue);
          from = page.body;
          settled = true;
          continue;
        }
        const latest = this.read(issue);
        if (latest.body !== page.body) { page = latest; from = latest.body; continue; }
        sent += 1;
        settled = false;
        const done = this.send(issue, latest, next);
        page = done.page;
        take(done.replaced);
        from = page.body === next ? mend(latest.body) : page.body;
      }
      throw new ProgrammeError('BODY_MOVED', `#${issue} kept changing`);
    } catch (error) {
      if (error.code === 'BODY_NOT_WRITTEN') sent -= 1;
      if (!sent || !(error instanceof ProgrammeError)) throw error;
      throw new ProgrammeError(error.code, `#${issue} was written, but the write is not proved: ${error.message.replace(/\.?$/, '.')}${error.message.includes(AGAIN) ? '' : ` ${AGAIN}`}`);
    }
  }

  // Replaces the whole page `before` with `next`, for a write worked out from that exact page. One that moved
  // is left as it is; one that moved in the moment of the write is put back.
  replace(issue, before, next) {
    const page = this.read(issue);
    if (page.body !== before) throw new ProgrammeError('BODY_MOVED', `#${issue} changed after it was read. Nothing was written; run the write again.`);
    const { page: after, replaced } = this.send(issue, page, next);
    if (replaced.length) {
      const back = after.body === next && !this.send(issue, after, replaced[0].text).replaced.length;
      throw new ProgrammeError('BODY_MOVED', `#${issue} took another edit at the moment of this write. ${back ? 'That edit was put back; run the write again.' : `Read the page's edit list: the edit of ${replaced[0].at} may no longer be on it.`}`);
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

// The page with another writer's row changes on it again: the rows `from` to `text` ticked, reworded or added. Null when
// that edit changed anything but rows, or its row is no longer there.
function putBack({ from, text }, page) {
  try {
    const was = rowsOf(from), now = rowsOf(text);
    const rest = ({ page: { lines }, list }) => { const own = new Set(list.map(row => row.line)); return JSON.stringify(lines.filter((line, at) => !own.has(at) && line.text.trim()).map(line => line.text)); };
    if (rest(was) !== rest(now) || now.list.length < was.list.length) return null;
    for (const [at, row] of now.list.entries()) {
      const old = was.list[at];
      if (old && old.ticked === row.ticked && old.text === row.text) continue;
      if (!old) { page = rowChange.add([row.text])(page); if (row.ticked) page = rowChange.tick([row.text])(page); continue; }
      const read = rowsOf(page), found = read.list.filter(entry => [old.text, row.text].includes(entry.text));
      if (found.length !== 1) return null;
      const ticked = old.ticked === row.ticked ? found[0].ticked : row.ticked;
      if (found[0].ticked !== ticked || found[0].text !== row.text) page = rewrite(page, read, found[0], { ticked, text: found[0].text === row.text ? null : row.text });
    }
    return page;
  } catch (error) { if (error instanceof ProgrammeError) return null; throw error; }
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
      if (named.length && !named.includes(there)) throw refuse('Another row already has that text');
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

module.exports = Object.freeze({ PageWriter, carries, checkArgs, findRow, moveRow, newRows, pageWriter, rowChange, rowsOf, runRowWrite, screenText });
