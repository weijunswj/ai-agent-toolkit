'use strict';

// How the lookup (toolkit-lookup.cjs) writes a record: one plain line each, within a size limit. Text from
// records is data: control and hidden characters, markup and tags are removed, so a record can neither
// break out of its line nor pass for a message from the host. Pure.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// Text lengths tried in turn until every line fits; a shorter text no longer says what a record is about,
// so below the last whole lines are left out instead.
const TEXT_STEPS = Object.freeze([220, 160, 120, 90, 70]);

const two = value => String(value).padStart(2, '0');
const dayOf = at => { const day = new Date(at); return `${day.getUTCDate()} ${MONTHS[day.getUTCMonth()]} ${day.getUTCFullYear()}`; };
const minuteOf = at => { const day = new Date(at); return `${dayOf(at)}, ${two(day.getUTCHours())}:${two(day.getUTCMinutes())} UTC`; };

// Far more than any line shows; a page of one endless row is not cleaned whole.
const CLEANED_TEXT = 4000;

// `text` as one plain line of at most `length` characters.
function plainLine(text, length = Infinity) {
  const line = String(text ?? '').slice(0, CLEANED_TEXT).replace(/<!--[\s\S]*?(?:-->|$)/g, ' ').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<\/?[a-zA-Z][^>]*>/g, ' ')
    .replace(/[\p{C}\p{Z}]+/gu, ' ').replace(/[<>`*]|~~|^[\s#:|-]+/g, '').replace(/ {2,}/g, ' ').trim();
  const letters = [...line];
  return letters.length > length ? `${letters.slice(0, length - 3).join('').trimEnd()}...` : line;
}

// What a record is, before its text.
function headOf(record) {
  const day = record.at === null ? '' : `, ${dayOf(record.at)}`;
  switch (record.kind) {
    case 'record': return `${record.tag}, comment on #${record.number}${day}`;
    case 'row': return `#${record.number} row ${record.row}, ${record.open ? 'open' : 'closed'}`;
    case 'task': return `#${record.number}, ${record.open ? 'open' : 'closed'} task`;
    case 'pull': return `PR #${record.number}, ${record.open ? 'open' : 'closed'}${day}`;
    case 'comment': return `Comment on #${record.number}${day}`;
    case 'commit': return `Commit${day}`;
    default: return 'Document section';
  }
}
// A comment's first line may be only its name, so a short one is followed by what comes after it.
const SHORT_TITLE = 40;
const textOf = record => {
  if (record.kind === 'row') return record.line;
  return ['record', 'comment'].includes(record.kind) && record.title.trim().length < SHORT_TITLE ? `${record.title} ${record.text.replace(/^[\s-]+/, '')}` : record.title;
};

// One hit (toolkit-lookup-finder.cjs): a record with what it names, what names or replaces it and the
// decisions beside it, its text cut to `length`.
function lineOf({ record, replacedBy = [], names = [], missing = [], rows = [], mentions = [], before = null, after = null }, length) {
  const near = (label, neighbour) => (neighbour ? `; ${label}: ${neighbour.tag}, ${plainLine(textOf(neighbour), Math.min(length, 90))} ${neighbour.path}` : '');
  return `- ${headOf(record)}${replacedBy.length ? `, REPLACED by ${replacedBy.map(newer => newer.tag).join(', ')}` : ''}: ${plainLine(textOf(record), length) || '(no text)'} ${record.path}`
    + `${names.length ? `; names ${names.slice(0, 3).map(tag => (missing.includes(tag) ? `${tag} (no record found)` : tag)).join(', ')}` : ''}`
    + `${rows.length ? `; named by ${rows.slice(0, 2).map(row => `#${row.number} row ${row.row}`).join(', ')}` : ''}${mentions.length ? `; mentions ${mentions.slice(0, 3).map(number => `#${number}`).join(', ')}` : ''}`
    + near('just before it there', before) + near('just after it', after);
}

// The lines of `hits` in at most `bytes` bytes, line ends included: texts are cut first, then whole lines from the end.
function linesWithin(hits, bytes) {
  const size = lines => lines.reduce((sum, line) => sum + Buffer.byteLength(line) + 1, 0);
  let lines = [];
  for (const length of TEXT_STEPS) {
    lines = hits.map(hit => lineOf(hit, length));
    if (size(lines) <= bytes) return lines;
  }
  while (lines.length && size(lines) > bytes) lines.pop();
  return lines;
}

module.exports = Object.freeze({ dayOf, lineOf, linesWithin, minuteOf, plainLine });
