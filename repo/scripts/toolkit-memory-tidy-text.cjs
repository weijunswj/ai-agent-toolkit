'use strict';

// What memory tidy shows the owner, as pure text: the list (verify) and the preview.
//
// - ownerList: one table of only the notes and MEMORY.md lines proposed for removal or a rewrite,
//   with one line that counts the rest. The failure it prevents: the few notes to decide on are lost
//   among the many that stay.
// - previewText: what the picks would change, as diffs. A removed note is shown whole, once, as removed
//   lines. A rewritten note and MEMORY.md are their changed lines, with the lines above that may give them
//   their meaning (changeLines) and the number of the others. Under a note, the notes removed earlier that
//   lean on it. The failures it prevents: the owner has to compare two full texts to see what a yes would
//   do, or a yes takes words the owner never saw, or saw without the "Never" above them.
// - lineDiff: the lines that change between two texts, from a real line comparison, so a moved or
//   repeated line shows too. Every change a write would make is shown: the lines, a character that
//   does not show on screen (written as its code), and a change of line ends.

const INDEX = 'MEMORY.md';
const { INVISIBLE } = require('./toolkit-memory-tidy-facts.cjs');
const { describedAs, descriptionLines, frontLines, linesAbove } = require('./toolkit-memory-tidy-words.cjs');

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

// A change of a file as diff lines: each hunk's lines and, once each and as written, the lines above them
// that may give them their meaning (linesAbove). Of the others, those below a change are counted. When a line
// below the frontmatter changes, the first line names the note's description, which may be such a line too; a
// description that changes as well is shown whole.
function changeLines(file, hunks, before, after) {
  const entries = [];
  const kept = linesOf(before);
  const need = { old: new Set(), next: new Set() };
  const above = { old: linesAbove(before), next: linesAbove(after) };
  let old = 1;
  let next = 1;
  const change = (mark, text) => {
    const [side, line] = mark === '-' ? ['old', old] : ['next', next];
    above[side](line).forEach(number => need[side].add(number));
    entries.push({ mark, text, [side]: line });
    if (mark === '-') old += 1; else next += 1;
  };
  const stay = until => { for (; old < until; old += 1, next += 1) entries.push({ mark: ' ', text: kept[old - 1], old, next }); };
  for (const hunk of hunks) {
    stay(hunk.adds ? hunk.line + 1 : hunk.line);
    hunk.minus.forEach(text => change('-', text));
    hunk.plus.forEach(text => change('+', text));
  }
  stay(kept.length + 1);
  const out = [];
  const description = describedAs(before);
  const body = entries.some(({ mark, old: was, next: now }) => mark !== ' ' && (mark === '-' ? was > frontLines(before) : now > frontLines(after)));
  if (body && description && description === describedAs(after)) out.push(`@@ ${file}, described as "${shown(description)}" @@`);
  else if (body) { descriptionLines(before).forEach(line => need.old.add(line)); descriptionLines(after).forEach(line => need.next.add(line)); }
  let apart = true;
  let changed = false;
  let hidden = 0;
  for (const { mark, text, old: was, next: now } of entries) {
    if (mark === ' ' && !need.old.has(was) && !need.next.has(now)) {
      if (text.trim()) { apart = true; hidden += 1; }
      continue;
    }
    if (apart) out.push(`@@ ${file} ${was ? 'line' : 'new line'} ${was || now}${changed && hidden ? `, after ${plural(hidden, 'line')} that ${hidden === 1 ? 'stays' : 'stay'}` : ''} @@`);
    apart = false;
    hidden = 0;
    changed = changed || mark !== ' ';
    out.push(`${mark}${shown(text)}`);
  }
  if (changed && hidden) out.push(`@@ ${plural(hidden, 'line')} below ${hidden === 1 ? 'stays' : 'stay'} @@`);
  return out;
}

// A diff block whose fence is longer than any that a line in it could close.
function diffBlock(lines) {
  const longest = Math.max(0, ...lines.map(line => (/^ {1,3}(`{3,})/.exec(line) || ['', ''])[1].length));
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return [`${fence}diff`, ...lines, fence];
}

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

// Why a note row is proposed or goes, in one line. `below` is what its quote stands below where it is.
function noteReason(row, programme, below = []) {
  const out = [];
  const evidence = row.evidence || {};
  const where = below.length ? `, below ${below.map(text => `"${text}"`).join(', ')}` : '';
  if (evidence.file) out.push(`${evidence.file.startsWith('repo/scripts/') ? 'a Toolkit script says' : 'Toolkit already says'}${where}: "${fold(evidence.quote)}" (\`${evidence.file}\`)`);
  if (evidence.note) out.push(`\`${evidence.note}\` already says${where}: "${fold(evidence.quote)}"`);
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

// How much of a removed note its preview shows, in words: all of it, and for a repeat how many of its
// lines the note that stays lacks word for word.
function goesCount({ lines, apart }, row) {
  if (apart === null) return `${plural(lines, 'line')} ${lines === 1 ? 'goes' : 'go'}`;
  return `${apart} of its ${plural(lines, 'line')} ${apart === 1 ? 'is' : 'are'} not in \`${row.evidence.note}\``;
}

// The owner's list. `about` holds, by row number, each proposed note's { lines, apart, below } (countLines
// and quoteBelow). `where` names a row's folder ('' with one folder) and `lines` holds each MEMORY.md row's
// own line, by row number.
function ownerList({ sheet, about, repository, where, lines, plan }) {
  const out = [`**Memory notes of ${repository}** (Toolkit ${sheet.release.version}; ${plural(sheet.notes.length, 'note')} in ${plural(sheet.folders.length, 'folder')})`, ''];
  const rows = [];
  for (const row of [...sheet.notes, ...sheet.index].filter(proposed)) {
    const action = actionOf(row);
    if (action === 'fix') rows.push([row.n, `${INDEX} line ${row.line}${where(row)}: ${lines.get(row.n)}`, 'The line goes', indexReason(row)]);
    else {
      const index = row.indexed ? `, with its ${INDEX} line` : '';
      const counted = action === 'rewrite' ? '' : `; ${goesCount(about.get(row.n), row)}`;
      const what = { remove: `Removed${index}`, rewrite: `Rewritten${row.index_line ? `, with its ${INDEX} line` : ''}`, move: `Removed${index}, once ${row.move ? `\`${row.move.file}\` on the default branch holds "${row.move.line}"` : ''}` }[action];
      rows.push([row.n, `${row.file}${where(row)}: ${row.gist}`, what + counted, noteReason(row, sheet.programme, about.get(row.n).below)]);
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

// What the picks would change: a removed note whole, a rewritten one and MEMORY.md as their changed lines.
// `backupDir` gives a folder's backup path.
function previewText({ sheet, changes, picks, preview, backupDir }) {
  const out = [`**What would change** (picks ${[...picks].sort((a, b) => a - b).join(', ')}; nothing has changed yet)`];
  const many = changes.length > 1;
  for (const change of changes) {
    if (many) out.push('', `**In \`${change.folder.path}\`**`);
    const block = (title, state, why, lines, also = [], file = null) => {
      out.push('', `**${title}, ${state}:** ${inline(why)}${also.length ? `; ${also.join('; ')}` : ''}`);
      if (lines.length) out.push('', ...diffBlock(lines));
      const leaning = change.leaning.filter(item => item.on.includes(file));
      if (leaning.length) out.push('', `**Removed earlier because this note said the same:** ${leaning.map(item => `${item.file} (${item.stays ? 'another note or a Toolkit file still says it' : 'after this no note and no Toolkit file says it'})`).join('; ')}`);
    };
    for (const { row, text, about, moved } of change.removes) {
      const drops = change.drops.filter(drop => drop.files.includes(row.file)).map(drop => drop.line);
      const also = [goesCount(about, row), drops.length ? `${INDEX} ${drops.length === 1 ? 'line' : 'lines'} ${drops.join(', ')} ${drops.length === 1 ? 'goes' : 'go'} too, shown below` : `it has no ${INDEX} line`];
      block(`${row.n}. ${row.file}`, 'removed', noteReason(row, sheet.programme, about.below) + (moved ? `, now held by ${moved.label}: "${moved.line}"` : ''), [`@@ ${row.file}, the whole note @@`, ...linesOf(text).map(line => `-${shown(line)}`)], also, row.file);
    }
    for (const { row, before, after, about } of change.rewrites) {
      const hunks = lineDiff(before, after);
      const swap = change.swaps.find(item => item.file === row.file);
      const also = [...lineEndChanges(before, after, hunks), ...(swap ? [`${INDEX} line ${swap.line} changes too, shown below`] : [])];
      block(`${row.n}. ${row.file}`, 'rewritten', noteReason(row, sheet.programme, about.below), changeLines(row.file, hunks, before, after), hunks.length || also.length ? also : ['its new text is the same as now, so nothing changes'], row.file);
    }
    for (const entry of change.held) {
      out.push('', `**${entry.row.n}. ${entry.row.file}, held, nothing changes:** its new home (${entry.holds.label}) does not hold "${inline(entry.holds.line)}" yet${entry.holds.why ? `, and ${entry.holds.why}` : ''}; once a reviewed change puts that line there, fetch and preview again`);
    }
    for (const row of change.fixes) block(`${row.n}. ${INDEX} line ${row.line}`, 'removed', indexReason(row), [], ['shown below']);
    // Every change to MEMORY.md, whichever pick it belongs to, is one diff: each line above is shown once.
    const edits = [...change.drops.map(({ line, text }) => ({ line, minus: [text], plus: [] })), ...change.swaps.map(({ line, text, next }) => ({ line, minus: [text], plus: [next] }))].sort((a, b) => a.line - b.line);
    if (edits.length) {
      const edited = new Map(edits.map(({ line, plus }) => [line, plus]));
      const after = linesOf(change.index_text).flatMap((text, step) => edited.get(step + 1) || [text]).join('\n');
      out.push('', `**${INDEX}, ${plural(edits.length, 'line')} ${edits.length === 1 ? 'changes' : 'change'}:**`, '', ...diffBlock(changeLines(INDEX, edits, change.index_text, after)));
    }
    for (const { dir, why } of change.unread) out.push('', `**Not checked:** the backup \`${dir}\`: ${why}, so a note removed earlier that leans on these may be missing here`);
    if (change.links.length) out.push('', `**Left pointing at a removed note** (not edited): ${change.links.map(link => `${link.file} (${link.to.join(', ')})`).join('; ')}`);
    if (change.removes.length || change.rewrites.length || change.drops.length) {
      out.push('', `**Before anything changes:** the whole folder is copied to \`${backupDir(change.folder, preview)}\`, with a checksum list, and read back; the agent puts it back from there on your OK.`);
    }
  }
  out.push('', '**Your answer**', '- **Keep everything:** nothing changes and no backup is made.', '- **Yes:** make exactly these changes and nothing else.', '', `Preview code (for the agent): ${preview}`);
  return out.join('\n');
}

module.exports = Object.freeze({ VERDICTS, actionOf, cell, changeLines, inline, lineDiff, lineEndChanges, ownerList, previewText, problemWords });
