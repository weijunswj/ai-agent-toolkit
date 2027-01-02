'use strict';

// One shape for every task page (the #1540 plan, section 5.4): under `# TASK`, `## WHY` with `###
// PROBLEM`, `### FIX` and `### IF WE SKIP`, then `## DONE WHEN` with at least one list row, and a
// top-level `Nearest child:` line naming the closest open task and why it does not fit. A page has no
// PLAN part: a plan lives in the evidence store and its link goes in one line under DONE WHEN once rows
// are set; until then that line reads `Not planned yet.`. A part nobody has written says `Not written
// yet.`, which the page check reports until it is written.
//
// Pure text functions over programme-page-layout.cjs's reader: `shapeProblems` names what a page lacks
// (the sweep's PAGE_SHAPE finding), and `taskPage` turns a task spec into the page `programme.cjs file`
// files, refusing a spec that lacks a part, holds a PLAN part, a secret, personal data or closing words.

const layout = require('./programme-page-layout.cjs');
const { doneWhenNumbers, rowTicks } = require('./programme-child-rows.cjs');

const REQUIRED = Object.freeze(['PROBLEM', 'FIX', 'IF WE SKIP', 'DONE WHEN']);
const NOT_WRITTEN = 'Not written yet.';
const NOT_PLANNED = 'Not planned yet.';
// The Nearest child line on a page brought to the shape whose task never named one.
const NEAREST_NOT_WRITTEN = `Nearest child: ${NOT_WRITTEN}`;
const NEAREST = /^Nearest child:[ \t]*\S/;
const LIST_ROW = /^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]+\S/m;
// GitHub's closing words before an issue reference. A task page closes nothing; only a PR does.
const CLOSING = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)[ \t]*:?[ \t]+(?:[\w.-]+\/[\w.-]+)?#\d+/i;

// What a task page lacks, one plain line each (empty when it has the shape), a hand-written heading with
// nothing under it included. `body` is the whole page; generated blocks are read past. A page that cannot
// be split names why.
function shapeProblems(body) {
  let split;
  try { split = layout.splitPage(String(body || '')); } catch (error) {
    if (error.code === 'PAGE_LAYOUT_HELD') return [`the page cannot be read in parts: ${error.reason}`];
    throw error;
  }
  const { specs } = split;
  const problems = [];
  // A ROWS block (the task's rows, set by the rows command) is its DONE WHEN rows.
  for (const part of REQUIRED) {
    if (part === 'DONE WHEN' && split.rows) continue;
    const text = specs.get(part)?.text || '';
    if (!text.trim()) problems.push(`no ${part} part`);
    else if (text.replace(NEAREST_NOT_WRITTEN, '').includes(NOT_WRITTEN)) problems.push(`${part} is not written yet`);
  }
  const doneWhen = specs.get('DONE WHEN')?.text || '';
  if (!split.rows && doneWhen.trim() && !doneWhen.replace(NEAREST_NOT_WRITTEN, '').includes(NOT_WRITTEN) && !LIST_ROW.test(doneWhen) && !rowTicks(body).done_when.total) problems.push('DONE WHEN has no rows');
  if (!hasNearest(body)) problems.push('no `Nearest child:` line');
  for (const heading of ownHeadings(layout.withoutBlocks(body))) if (!heading.under.trim()) problems.push(`no text under the heading "${heading.name.slice(0, 80)}"`);
  return problems;
}

// True when the page has a top-level `Nearest child:` line with words after it.
function hasNearest(body) {
  return layout.markdownLines(String(body || '')).lines.some(line => line.top && NEAREST.test(line.text.replace(/\r$/, '')));
}

// The page `programme.cjs file` files for a task spec (Markdown with the parts as headings or bold
// labels, as people write them), or { refused: [reasons] }. The page is the spec laid out in the
// fixed order with `Not planned yet.` closing DONE WHEN; laying it out again gives the same bytes.
// `screen(text)` returns the secret and personal-data problems of a text (state.screenSecrets and the
// personal-data guard, supplied by the caller).
function taskPage(spec, { screen = () => [] } = {}) {
  const source = String(spec || '').replace(/\r\n?/g, '\n');
  const refused = [];
  let split;
  try { split = layout.splitPage(source); } catch (error) {
    if (error.code === 'PAGE_LAYOUT_HELD') return { refused: [`the spec cannot be read in parts: ${error.reason}`] };
    throw error;
  }
  if (split.specs.has('PLAN')) refused.push('the spec has a PLAN part: a task page has none; put the plan in the evidence store');
  if (split.specs.has('WHAT')) refused.push('the spec has a WHAT part: the problem and the fix say what the task is');
  if (CLOSING.test(source)) refused.push('the spec uses closing words on an issue (closes, fixes or resolves #n): only a pull request closes an issue');
  refused.push(...screen(source));
  const doneWhen = split.specs.get('DONE WHEN');
  // The plan line goes right under the rows: before a `Nearest child:` line written in DONE WHEN, else last.
  if (doneWhen && !doneWhen.text.includes(NOT_PLANNED)) {
    const text = layout.dropBlankLines(doneWhen.text);
    const at = text.search(/^Nearest child:/m);
    split.specs.set('DONE WHEN', { text: at < 0 ? `${text}\n\n${NOT_PLANNED}\n` : `${layout.dropBlankLines(text.slice(0, at))}\n\n${NOT_PLANNED}\n\n${text.slice(at)}\n` });
  }
  const body = layout.buildPage(split, [], null);
  refused.push(...shapeProblems(body));
  if (refused.length) return { refused };
  const again = layout.buildPage(layout.splitPage(body), [], null);
  if (again !== body) return { refused: ['the page did not lay out to the same text twice'] };
  return { body };
}

// The clean-up pass's proof (the #1540 plan 5.7): a page's hand-written text brought to the fixed shape
// keeps every word and adds none, but for a heading left with nothing under it (goneHeadings). Words are compared as a multiset: the words of each line, without its
// list, checkbox, heading or quote marks and without bold marks, so an unticked checkbox list may become
// bullets and a bold label a heading; a ticked line stays ticked and no line becomes ticked (`unticked`, `ticked`, below). Heading lines and label-only lines may differ (they are the fixed parts),
// and the new text may add only `Not written yet.` lines (`Nearest child: Not written yet.` for that line). `before` and `after` are hand-written text
// (the page with its generated blocks cut out). Returns { added, dropped, gone, unticked, ticked }: the words
// added and dropped, and the headings that went.
// The names of the shape's parts, as a heading or a bold label writes them: the fixed parts, not words
// of the task. Any other heading or label keeps its words.
const PART_NAME = '(?:TASK|WHAT|WHY|(?:THE )?PROBLEM|(?:THE )?FIX|IF WE SKIP(?: IT)?|DONE WHEN|NOT IN SCOPE|ACCEPTED KNOWN LIMITS|PLAN|MORE)';
const PART_HEADING = new RegExp(`^ {0,3}#{1,6}[ \\t]+${PART_NAME}[:.]?[ \\t]*#*[ \\t]*$`, 'i');
const PART_LABEL = new RegExp(`^\\*\\*${PART_NAME}:?\\*\\*:?[ \\t]*`, 'i');
function words(text) {
  const out = [];
  for (const raw of String(text ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    if (PART_HEADING.test(raw) || raw.trim() === NOT_WRITTEN || raw.trim() === NEAREST_NOT_WRITTEN) continue;
    const line = raw.replace(/^ {0,3}#{1,6}[ \t]+/, '').replace(/^[ \t]*(?:>[ \t]?)*/, '').replace(/^(?:[-*+]|\d{1,9}[.)])[ \t]+/, '').replace(/^\[[ xX]\][ \t]*/, '')
      .replace(PART_LABEL, '').replace(/\*\*/g, '');
    out.push(...line.split(/\s+/).filter(Boolean));
  }
  return out;
}
// Ticks stay as they are: `unticked` lists the words of each ticked line in `before` that `after` no
// longer has as a ticked line (unticked, or turned into a bullet), and `ticked` each ticked line in
// `after` that `before` did not have ticked (a shape never ticks a row nobody delivered), since a planned task's
// ticks are what started it (INT-TK421-1421).
const TICKED = /^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]+\[[xX]\][ \t]*(.*)$/;
function tickedLines(text) {
  return String(text ?? '').replace(/\r\n?/g, '\n').split('\n').map(line => TICKED.exec(line)?.[1]).filter(line => line !== undefined)
    .map(line => line.replace(/\*\*/g, '').split(/\s+/).filter(Boolean).join(' '));
}
const count = list => list.reduce((map, word) => map.set(word, (map.get(word) || 0) + 1), new Map());
const diff = (a, b) => [...a].flatMap(([word, n]) => Array(Math.max(0, n - (b.get(word) || 0))).fill(word));

// The headings people wrote in a page's text, the fixed parts' own names left out: { start, end, name, words,
// text, under }, `text` the lines up to the next heading and `under` every line of its section but the headings in it.
const HEADING = /^ {0,3}(#{1,6})(?![^ \t])(.*)$/;
function ownHeadings(source) {
  const { lines } = layout.markdownLines(source);
  const heads = lines.flatMap((line, at) => { const found = line.top && HEADING.exec(line.text); return found ? [{ ...line, at, level: found[1].length, name: found[2].trim().replace(/(?:^|[ \t])#+$/, '').trim() }] : []; });
  // The lines up to the next heading, cut once; a section runs on to the next heading of its level or a higher one, looked up
  // from the end back, so a page of headings is not walked again for each.
  const own = heads.map((head, n) => lines.slice(head.at + 1, heads[n + 1]?.at).map(line => line.text));
  const next = Array(7).fill(heads.length), ends = heads.map(() => 0);
  for (let n = heads.length - 1; n >= 0; n -= 1) { ends[n] = Math.min(...next.slice(1, heads[n].level + 1)); next[heads[n].level] = n; }
  return heads.flatMap((head, n) => (PART_HEADING.test(head.text) ? [] : [{ start: head.start, end: head.end, name: head.name, words: words(head.text), text: own[n].join('\n'), under: own.slice(n, ends[n]).flat().join('\n') }]));
}

// The words each fixed part of `after` has beyond the same part of `before`, in one list, those under someone's own
// heading in the part left out; none when either text cannot be split into parts.
function movedIntoParts(before, after) {
  try {
    const [was, now] = [before, after].map(text => layout.splitPage(text).specs);
    return [...now].flatMap(([name, { text }]) => diff(count(words(text.slice(0, ownHeadings(text)[0]?.start))), count(words(was.get(name)?.text))));
  } catch (error) { if (error.code === 'PAGE_LAYOUT_HELD') return []; throw error; }
}

// The headings a shape may take away: gone from `after`, with nothing under them in `before` or with every word
// under them moved into a fixed part. A heading says what its text is, so one whose text only falls into the part
// above when the heading goes, or goes under someone's own heading, stays. `dropped` are the words `after` lacks.
// Returns { gone, dropped }: those headings, and the dropped words that are in none of them.
function goneHeadings(before, after, dropped) {
  const key = head => head.words.join(' ');
  const kept = count(ownHeadings(after).map(key));
  const missing = ownHeadings(before).filter(head => { const left = kept.get(key(head)) || 0; kept.set(key(head), left - 1); return left <= 0; });
  const without = missing.map((head, n) => before.slice(missing[n - 1]?.end ?? 0, head.start)).join('') + before.slice(missing.at(-1)?.end ?? 0);
  const moved = count(movedIntoParts(without, after)), left = count(dropped), free = new Map(moved), gone = [];
  // Each heading takes its own words out of the counts, which are never counted again.
  const holds = (counts, list) => !diff(count(list), counts).length, take = (counts, list) => { for (const word of list) counts.set(word, counts.get(word) - 1); };
  for (const head of missing) {
    const text = words(head.text);
    if (!head.words.length || !holds(left, head.words) || !holds(moved, words(head.under)) || !holds(free, text)) continue;
    take(left, head.words);
    take(free, text);
    gone.push(head.name);
  }
  return { gone, dropped: diff(left, new Map()) };
}

function wordProof(before, after) {
  const [old, now] = [count(words(before)), count(words(after))];
  const [wasTicked, isTicked] = [count(tickedLines(before)), count(tickedLines(after))];
  return { added: diff(now, old), ...goneHeadings(String(before ?? ''), String(after ?? ''), diff(old, now)), unticked: diff(wasTicked, isTicked), ticked: diff(isTicked, wasTicked), renumbered: movedNumbers(before, after) };
}

// A row number (`**n.**`) is the id pull requests and verdicts name, so it stays on its row: the numbers `after` puts on other words than
// `before` had them on. Swapping two rows' numbers keeps every word, so the words alone never show it.
function movedNumbers(before, after) {
  const held = text => new Map(doneWhenNumbers(String(text ?? '')).rows.filter(row => row.number !== null && row.id !== null).map(row => [row.id, row.text.replace(/\*\*/g, '').split(/\s+/).filter(Boolean).join(' ')]));
  const [was, now] = [held(before), held(after)];
  return [...now].filter(([number, text]) => was.has(number) && was.get(number) !== text).map(([number]) => number).sort((a, b) => a - b);
}

// Why `shape` refuses a text, from its wordProof, in plain words; '' when nothing does.
function proofRefusal(proof) {
  const listed = list => `${list.slice(0, 10).join(' ')}${list.length > 10 ? ` and ${list.length - 10} more` : ''}`;
  const quoted = list => `${list.slice(0, 5).map(line => `"${line}"`).join(', ')}${list.length > 5 ? ` and ${list.length - 5} more` : ''}`;
  return [proof.added.length ? `words added: ${listed(proof.added)}` : '', proof.dropped.length ? `words dropped: ${listed(proof.dropped)}` : '',
    proof.unticked.length ? `ticked rows no longer ticked (keep each as \`- [x]\`): ${quoted(proof.unticked)}` : '',
    proof.ticked.length ? `rows ticked that were not (a shape never ticks a row): ${quoted(proof.ticked)}` : '',
    proof.renumbered.length ? `row numbers moved: ${proof.renumbered.join(', ')} (a row keeps its number: leave each \`**n.**\` on its own row)` : ''].filter(Boolean).join('; ');
}

module.exports = Object.freeze({ REQUIRED, NOT_WRITTEN, NOT_PLANNED, NEAREST_NOT_WRITTEN, shapeProblems, hasNearest, taskPage, wordProof, proofRefusal });
