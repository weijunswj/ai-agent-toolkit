'use strict';

// What memory tidy shows the owner, as pure text: the list (verify) and the preview.
//
// - ownerList: one table of only the notes and MEMORY.md lines proposed for removal or a rewrite,
//   with one line that counts the rest. The failure it prevents: the few notes to decide on are lost
//   among the many that stay.
// - previewText: what the picks would change, as diffs. A removed note is one line (its name and why)
//   with, as removed lines, each of its own lines that the note it repeats does not hold, what those stand
//   under, and its MEMORY.md lines; a rewritten note is its changed lines only. Where the lines above stay
//   (a rewrite, MEMORY.md), the @@ line names them. Under either, the notes removed earlier that lean on
//   it. The failures it prevents: the owner has to compare two full texts to see what a yes would do, or a
//   yes takes words the owner never saw, or saw without the "Never" above them.
// - lineDiff: the lines that change between two texts, from a real line comparison, so a moved or
//   repeated line shows too. Every change a write would make is shown: the lines, a character that
//   does not show on screen (written as its code), and a change of line ends.

const INDEX = 'MEMORY.md';
const { INVISIBLE } = require('./toolkit-memory-tidy-facts.cjs');
const { standing, underWords } = require('./toolkit-memory-tidy-words.cjs');

const VERDICTS = Object.freeze({
  default: 'Already a Toolkit default',
  outdated: 'Out of date or against Toolkit',
  repeat: 'Repeats another note',
  'repo-fact': "This repository's own fact",
  'owner-preference': "The owner's own preference",
  gap: 'Toolkit gap',
  keep: 'Kept as memory, with why',
});
const STAYS = Object.freeze({ 'owner-preference': 'your own preferences', 'repo-fact': "this repository's own facts", gap: 'Toolkit gaps', keep: 'kept as memory' });
const FLAG_COUNTS = Object.freeze({ 'issue-closed': 'fix task closed', 'controller-superseded': 'names an earlier controller', 'lane-count': 'names another lane count', 'missing-path': 'names a Toolkit path this release lacks', repeats: 'close to another note' });
// Largest line comparison done exactly (lines times lines); past it the changed stretch is shown as
// all its old lines, then all its new ones, which is still every change.
const DIFF_CELLS = 4000000;

const fold = text => String(text).replace(/\s+/g, ' ').trim();
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

// What a row's verdict would do if the owner picked it.
function actionOf(row) {
  if (!Object.hasOwn(row, 'file')) return row.verdict === 'fix' ? 'fix' : 'keep';
  if (['default', 'repeat', 'owner-preference'].includes(row.verdict)) return 'remove';
  if (row.verdict === 'outdated') return row.rewrite ? 'rewrite' : 'remove';
  if (row.verdict === 'repo-fact' && row.move) return 'move';
  return 'keep';
}

// Whether the agent proposes this row to the owner. An owner's own preference is never proposed: it
// goes only when the owner names it.
const proposed = row => actionOf(row) !== 'keep' && row.verdict !== 'owner-preference';

// Text shown inside a line of markdown: folded, with `<` outside code escaped so no part of it is
// read as a tag or comment and hidden.
const inline = text => fold(text).split(/(`+[^`]*`+)/).map((part, at) => (at % 2 ? part : part.replace(/\\*</g, found => `${found.slice(0, -1)}${found.slice(0, -1)}\\<`))).join('');
// The same inside a table cell, where a pipe would end the cell.
const cell = text => inline(text).replace(/(\\*)\|/g, (_, slashes) => `${slashes}${slashes}\\|`);
// A line inside a diff block, whole, with each character that does not show written as its code.
const shown = text => text.replace(new RegExp(INVISIBLE.source, 'gu'), found => (found === '\t' ? found : `\\u{${found.codePointAt(0).toString(16)}}`));

// ---- Diffs ----

const linesOf = text => { const lines = text.split('\n').map(line => line.replace(/\r$/, '')); if (lines[lines.length - 1] === '') lines.pop(); return lines; };

// The lines that change from `before` to `after`, as hunks in order: { line (the first old line that
// goes, or the old line the new ones come after), adds (no old line goes), minus, plus }.
function lineDiff(before, after) {
  const a = linesOf(before);
  const b = linesOf(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1;
  const n = a.length - start - end;
  const m = b.length - start - end;
  if (!n && !m) return [];
  const hunks = [];
  let hunk = null;
  const put = (key, at, text) => {
    if (!hunk) hunks.push(hunk = { line: at, adds: true, minus: [], plus: [] });
    if (key === 'minus' && hunk.adds) { hunk.adds = false; hunk.line = at + 1; }
    hunk[key].push(text);
  };
  if (!n || !m || n * m > DIFF_CELLS) {
    for (let i = 0; i < n; i += 1) put('minus', start + i, a[start + i]);
    for (let j = 0; j < m; j += 1) put('plus', start + n, b[start + j]);
    return hunks;
  }
  const width = m + 1;
  const common = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) common[i * width + j] = a[start + i] === b[start + j] ? common[(i + 1) * width + j + 1] + 1 : Math.max(common[(i + 1) * width + j], common[i * width + j + 1]);
  }
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[start + i] === b[start + j]) { hunk = null; i += 1; j += 1; } else if (i < n && (j >= m || common[(i + 1) * width + j] >= common[i * width + j + 1])) { put('minus', start + i, a[start + i]); i += 1; } else { put('plus', start + i, b[start + j]); j += 1; }
  }
  return hunks;
}

const lineEnds = text => { const crlf = /\r\n/.test(text); const lf = /(?:^|[^\r])\n/.test(text); return crlf && lf ? 'mixed' : crlf ? 'CRLF' : lf ? 'LF' : null; };

// What changes in a text besides its lines, in words (a list, often empty).
function lineEndChanges(before, after, hunks) {
  const out = [];
  const [was, next] = [lineEnds(before), lineEnds(after)];
  if (was === 'mixed' && next === 'mixed' && hunks.length) out.push('its line ends are mixed, and some of them may change');
  if (was && next && was !== next) out.push(`its line ends change from ${was} to ${next}`);
  if (before && after && /\n$/.test(before) !== /\n$/.test(after)) out.push(`its last line ${/\n$/.test(after) ? 'gains' : 'loses'} its line end`);
  if (!out.length && !hunks.length && before !== after) out.push('only its line ends change');
  return out;
}

const at = (place, under) => `@@ ${place}${under ? `, ${shown(under)}` : ''} @@`;

// The hunks from `before` to `after` as diff lines. Each @@ line names what the lines below it stand
// under, but for the ones the hunk itself shows; a new @@ line starts where that changes.
function hunkLines(file, hunks, before, after) {
  const [was, is] = [standing(before), standing(after)];
  const out = [];
  let moved = 0;
  for (const hunk of hunks) {
    const from = hunk.adds ? hunk.line + 1 : hunk.line;
    const side = (mark, texts, first, over) => {
      const rows = texts.map((text, step) => {
        const above = over(first + step);
        return { mark, line: first + step, text, under: above && underWords(above.filter(item => !item.lines.every(line => line >= first && line < first + step))) };
      });
      // A blank line, a rule or a table's dashes go with the line after them, else the one before.
      for (let i = rows.length - 1; i >= 0; i -= 1) if (rows[i].under === null) rows[i].under = i + 1 < rows.length ? rows[i + 1].under : null;
      rows.forEach((row, i) => { if (row.under === null) row.under = i ? rows[i - 1].under : ''; });
      return rows;
    };
    let current = null;
    for (const row of [...side('-', hunk.minus, from, was), ...side('+', hunk.plus, from + moved, is)]) {
      if (row.under !== current) {
        const place = row.mark === '-' ? `line ${row.line}` : `${current === null ? '' : 'new text '}${hunk.adds && !hunk.line ? 'at the top' : hunk.adds ? `after line ${hunk.line}` : `for line ${hunk.line}`}`;
        out.push(at(`${file} ${place}`, row.under));
        current = row.under;
      }
      out.push(`${row.mark}${shown(row.text)}`);
    }
    moved += hunk.plus.length - hunk.minus.length;
  }
  return out;
}

// The lines that stay as they are but stand under other lines after a change, as @@ lines: a heading that
// goes or comes in above them changes what they say. Lines in a row with the same change share one.
function movedUnder(file, hunks, before, after) {
  const [was, is] = [standing(before), standing(after)];
  const old = linesOf(before);
  const groups = [];
  let next = 1;
  let moved = 0;
  const stay = until => {
    for (; next < until; next += 1) {
      const [a, b] = [[...(was(next) || [])], [...(is(next + moved) || [])]];
      while (a.length && b.length && a[a.length - 1].plain === b[b.length - 1].plain) { a.pop(); b.pop(); }
      if (!a.length && !b.length) continue;
      const key = JSON.stringify([a, b].map(list => list.map(item => item.text)));
      const last = groups[groups.length - 1];
      if (last && last.key === key) last.texts.push(old[next - 1]);
      else groups.push({ key, line: next, texts: [old[next - 1]], now: underWords(b), then: underWords(a) });
    }
  };
  for (const hunk of hunks) {
    stay(hunk.adds ? hunk.line + 1 : hunk.line);
    next += hunk.minus.length;
    moved += hunk.plus.length - hunk.minus.length;
  }
  stay(old.length + 1);
  return groups.map(({ line, texts, now, then }) => `@@ ${file} line ${line} stays, now ${shown(now) || 'under nothing'}, before ${shown(then) || 'under nothing'}: ${texts.map(text => shown(text.trim())).join(' / ')} @@`);
}

// Every line in the block starts with @@, - or +, so no text in it can close the block.
const diffBlock = lines => ['```diff', ...lines, '```'];

// ---- Why, in one line ----

// What check found on a note, in words, in flag order. A missing path the note's evidence already
// shows, and a note its evidence already names, are not repeated.
function flagReasons(row, programme) {
  const named = row.named || {};
  const out = [];
  if (named['issue-closed']) {
    const closed = named['issue-closed'];
    out.push(`its fix task${closed.length > 1 ? 's' : ''} ${closed.join(', ')} ${closed.length > 1 ? 'have' : 'has'} closed${row.verdict === 'outdated' ? ' and the agent checked that this release has the fix' : ''}`);
  }
  if (named['controller-superseded']) out.push(`names an earlier controller: ${named['controller-superseded'].join(', ')} (the parent is held by ${programme.holder}${programme.epoch === null ? '' : ` at epoch ${programme.epoch}`})`);
  if (named['lane-count']) out.push(`names a different lane count: ${named['lane-count'].join('; ')} (this computer's controller settings: ${programme.lanes} live lanes)`);
  const paths = (named['missing-path'] || []).filter(item => !(row.evidence && row.evidence.missing_path === item));
  if (paths.length) out.push(`names a Toolkit path this release lacks: ${paths.map(item => `\`${item}\``).join(', ')}`);
  const repeats = (named.repeats || []).filter(item => !(row.evidence && row.evidence.note === item));
  if (repeats.length) out.push(`says much the same as ${repeats.map(item => `\`${item}\``).join(', ')}`);
  return out;
}

// Why a note row is proposed or goes, in one line. `head` is what the quote stands under in the note it
// repeats.
function noteReason(row, programme, head = '') {
  const out = [];
  const evidence = row.evidence || {};
  if (evidence.file) out.push(`${evidence.file.startsWith('repo/scripts/') ? 'a Toolkit script says' : 'Toolkit already says'}: "${fold(evidence.quote)}" (\`${evidence.file}\`)`);
  if (evidence.note) out.push(`\`${evidence.note}\` already says${head ? `, under "${head}"` : ''}: "${fold(evidence.quote)}"`);
  if (evidence.missing_path) out.push(`Toolkit no longer has \`${evidence.missing_path}\`, which this note relies on`);
  if (row.verdict === 'owner-preference') out.push(`${VERDICTS[row.verdict]}, on the owner's own pick`);
  if (row.verdict === 'repo-fact') out.push(VERDICTS[row.verdict]);
  out.push(...flagReasons(row, programme));
  if (row.body_new === false) out.push('its body adds nothing quotable to its description');
  const text = out.join('; ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// Why a MEMORY.md line is proposed or goes, in one line.
function indexReason(row) {
  if (row.kind === 'duplicate') return `A second line for \`${row.target}\``;
  if (row.kind === 'missing') return `Links \`${row.target}\`, which is not there`;
  return row.why;
}

// ---- The list ----

function problemWords(problems) {
  const counts = {};
  for (const row of problems) counts[row.kind] = (counts[row.kind] || 0) + 1;
  const words = { duplicate: 'duplicate line', missing: 'line to a missing note', 'no-note': 'line that points at no note', unindexed: 'note with no index line', 'no-index': 'no index', 'over-limit': 'index past the start-load limit' };
  return Object.entries(counts).map(([kind, count]) => {
    if (kind === 'no-index' || kind === 'over-limit') return words[kind];
    return count === 1 ? `1 ${words[kind]}` : `${count} ${words[kind].replace(/^(duplicate line|line|note)( that points)?/, (_, noun, verb) => `${noun}s${verb ? ' that point' : ''}`)}`;
  }).join(', ');
}

// Everything the table leaves out, as one line of counts: the notes that stay, by kind, how many of
// them check flagged, and the MEMORY.md problems nothing here changes.
function restLine(sheet) {
  const notes = sheet.notes.filter(row => !proposed(row));
  const index = sheet.index.filter(row => !proposed(row));
  const parts = [];
  if (notes.length) {
    const kinds = Object.entries(STAYS).map(([verdict, words]) => [words, notes.filter(row => row.verdict === verdict).length]).filter(([, count]) => count);
    const flags = Object.entries(FLAG_COUNTS).map(([flag, words]) => [words, notes.filter(row => row.flags.includes(flag)).length]).filter(([, count]) => count);
    const list = entries => entries.map(([words, count]) => `${words}: ${count}`).join(', ');
    parts.push(`${plural(notes.length, 'note')} (${list(kinds)})${flags.length ? `, ${notes.filter(row => row.flags.length).length} of them flagged and judged to stay (${list(flags)})` : ''}`);
  }
  if (index.length) parts.push(`in ${INDEX}, ${problemWords(index)}`);
  return `**Everything else stays:** ${parts.join('; ') || 'there is nothing else'}.`;
}

// How many of a removed note's lines the preview shows: its own, and what they stand under.
const ownCount = own => (own.shown.length ? `${plural(own.shown.length, 'line')} of its own ${own.shown.length === 1 ? 'goes' : 'go'} with it` : 'no line of its own goes with it');

// The owner's list. `own` holds each proposed removal's own lines, by row number. `where` names a row's
// folder ('' with one folder) and `lines` holds each
// MEMORY.md row's own line, by row number.
function ownerList({ sheet, own, repository, where, lines, plan }) {
  const out = [`**Memory notes of ${repository}** (Toolkit ${sheet.release.version}; ${plural(sheet.notes.length, 'note')} in ${plural(sheet.folders.length, 'folder')})`, ''];
  const rows = [];
  for (const row of [...sheet.notes, ...sheet.index].filter(proposed)) {
    const action = actionOf(row);
    if (action === 'fix') rows.push([row.n, `${INDEX} line ${row.line}${where(row)}: ${lines.get(row.n)}`, 'The line goes', indexReason(row)]);
    else {
      const index = row.indexed ? `, with its ${INDEX} line` : '';
      const counted = action === 'rewrite' ? '' : `; ${ownCount(own.get(row.n))}`;
      const what = { remove: `Removed${index}`, rewrite: `Rewritten${row.index_line ? `, with its ${INDEX} line` : ''}`, move: `Removed${index}, once ${row.move ? `\`${row.move.file}\` on the default branch holds "${row.move.line}"` : ''}` }[action];
      rows.push([row.n, `${row.file}${where(row)}: ${row.gist}`, what + counted, noteReason(row, sheet.programme, (own.get(row.n) || {}).head || '')]);
    }
  }
  if (rows.length) {
    out.push('| No. | Note | What changes | Why |', '|---|---|---|---|');
    for (const [n, ...texts] of rows) out.push(`| ${n} | ${texts.map(cell).join(' | ')} |`);
  } else out.push('**Nothing to remove or rewrite:** no change is proposed.');
  out.push('', restLine(sheet), '', '**Your answer**', '- **Keep everything:** nothing changes and no backup is made.');
  if (rows.length) out.push(`- **Pick numbers** (for example "${rows.slice(0, 3).map(([n]) => n).join(', ')}"): you then see exactly the lines that would change before anything does.`);
  if (sheet.notes.some(row => row.verdict === 'owner-preference')) out.push('- **Remove one of your own preference notes:** name it; none goes unless you do.');
  out.push('', `Plan code (for the agent): ${plan}`);
  return out.join('\n');
}

// ---- The preview ----

// What the picks would change, note by note, as diffs of only the lines that change. `backupDir`
// gives a folder's backup path.
function previewText({ sheet, changes, picks, preview, backupDir }) {
  const out = [`**What would change** (picks ${[...picks].sort((a, b) => a - b).join(', ')}; nothing has changed yet)`];
  const many = changes.length > 1;
  for (const change of changes) {
    if (many) out.push('', `**In \`${change.folder.path}\`**`);
    // Each MEMORY.md line that goes is shown once, under the first picked row it belongs to.
    const shownAt = new Map();
    const above = standing(change.index_text);
    const dropsOf = (owns, title) => {
      const fresh = [];
      const elsewhere = [];
      for (const drop of change.drops.filter(owns)) {
        if (shownAt.has(drop.line)) elsewhere.push(`${INDEX} line ${drop.line} goes too, shown under ${shownAt.get(drop.line)}`);
        else { shownAt.set(drop.line, title); fresh.push(at(`${INDEX} line ${drop.line}`, underWords(above(drop.line))), `-${shown(drop.text)}`); }
      }
      return { fresh, elsewhere };
    };
    const block = (title, state, why, lines, also = [], file = null) => {
      out.push('', `**${title}, ${state}:** ${inline(why)}${also.length ? `; ${also.join('; ')}` : ''}`);
      if (lines.length) out.push('', ...diffBlock(lines));
      const leaning = change.leaning.filter(item => item.on.includes(file));
      if (leaning.length) out.push('', `**Removed earlier because this note said the same:** ${leaning.map(item => `${item.file} (${item.stays ? 'its words stay in another note or a Toolkit file' : 'after this no note and no Toolkit file says all its words'})`).join('; ')}`);
    };
    for (const entry of change.removes) {
      const title = `${entry.row.n}. ${entry.row.file}`;
      const { fresh, elsewhere } = dropsOf(drop => drop.files.includes(entry.row.file), title);
      const { shown: own, held } = entry.own;
      const lines = own.flatMap(({ line, text }, step) => [...(step && own[step - 1].line === line - 1 ? [] : [`@@ ${entry.row.file} line ${line} @@`]), `-${shown(text)}`]);
      const also = [ownCount(entry.own), ...(entry.row.verdict === 'repeat' && held.length ? [`its other words stay in \`${entry.row.evidence.note}\``] : []), ...(fresh.length || elsewhere.length ? elsewhere : [`it has no ${INDEX} line`])];
      block(title, 'removed', noteReason(entry.row, sheet.programme, entry.own.head || '') + (entry.moved ? `, now held by ${entry.moved.label}: "${entry.moved.line}"` : ''), [...lines, ...fresh], also, entry.row.file);
    }
    for (const entry of change.rewrites) {
      const hunks = lineDiff(entry.before, entry.after);
      const swap = change.swaps.find(item => item.file === entry.row.file);
      const lines = [...hunkLines(entry.row.file, hunks, entry.before, entry.after), ...movedUnder(entry.row.file, hunks, entry.before, entry.after), ...(swap ? [at(`${INDEX} line ${swap.line}`, underWords(above(swap.line))), `-${shown(swap.text)}`, `+${shown(swap.next)}`] : [])];
      const also = lineEndChanges(entry.before, entry.after, hunks);
      block(`${entry.row.n}. ${entry.row.file}`, 'rewritten', noteReason(entry.row, sheet.programme), lines, lines.length || also.length ? also : ['its new text is the same as now, so nothing changes'], entry.row.file);
    }
    for (const entry of change.held) {
      out.push('', `**${entry.row.n}. ${entry.row.file}, held, nothing changes:** its new home (${entry.holds.label}) does not hold "${inline(entry.holds.line)}" yet${entry.holds.why ? `, and ${entry.holds.why}` : ''}; once a reviewed change puts that line there, fetch and preview again`);
    }
    for (const row of change.fixes) {
      const title = `${row.n}. ${INDEX} line ${row.line}`;
      const { fresh, elsewhere } = dropsOf(drop => drop.line === row.line, title);
      block(title, 'removed', indexReason(row), fresh, elsewhere);
    }
    const gone = new Set(change.drops.map(drop => drop.line));
    const swapped = new Map(change.swaps.map(swap => [swap.line, swap.next]));
    const indexAfter = linesOf(change.index_text).flatMap((text, step) => (gone.has(step + 1) ? [] : [swapped.get(step + 1) || text])).join('\n');
    const indexMoved = movedUnder(INDEX, lineDiff(change.index_text, indexAfter), change.index_text, indexAfter);
    if (indexMoved.length) out.push('', `**In ${INDEX}, these lines stay but stand under other lines after this:**`, '', ...diffBlock(indexMoved));
    for (const { dir, why } of change.unread) out.push('', `**Not checked:** the backup \`${dir}\`: ${why}, so a note removed earlier that leans on these may be missing here`);
    if (change.links.length) out.push('', `**Left pointing at a removed note** (not edited): ${change.links.map(link => `${link.file} (${link.to.join(', ')})`).join('; ')}`);
    if (change.removes.length || change.rewrites.length || change.drops.length) {
      out.push('', `**Before anything changes:** the whole folder is copied to \`${backupDir(change.folder, preview)}\`, with a checksum list, and read back; the agent puts it back from there on your OK.`);
    }
  }
  out.push('', '**Your answer**', '- **Keep everything:** nothing changes and no backup is made.', '- **Yes:** make exactly these changes and nothing else.', '', `Preview code (for the agent): ${preview}`);
  return out.join('\n');
}

module.exports = Object.freeze({ VERDICTS, actionOf, cell, hunkLines, inline, lineDiff, lineEndChanges, movedUnder, ownerList, previewText, problemWords });
