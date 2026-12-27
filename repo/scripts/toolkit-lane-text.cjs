'use strict';

// What a text says of the number of lanes. That number is kept on each computer only: the memory tidy (toolkit-memory-tidy.cjs) finds
// notes that name another one than this computer's, and the controller's notes (toolkit-controller-notes-file.cjs) may name none.

const fold = text => String(text).replace(/\s+/g, ' ').trim();
const unique = list => [...new Set(list)];

// Lane phrases and the value each names: "2 lanes", "5 live lanes", "5-lane cap", "live_lanes ... 9",
// "lanes ... uncapped". Bounded gaps, one sentence and one line at most.
const LANE_PHRASES = Object.freeze([
  [/\b([0-9]{1,3})(?: live)? lanes?\b/gi, match => Number(match[1])],
  [/\b([0-9]{1,3})-lane cap\b/gi, match => Number(match[1])],
  [/\blive_lanes\b[^.\n]{0,40}?\b([0-9]{1,3}|uncapped)\b/gi, match => (match[1].toLowerCase() === 'uncapped' ? 'uncapped' : Number(match[1]))],
  [/\blanes?\b[^.\n]{0,40}?\buncapped\b/gi, () => 'uncapped'],
]);

// The lane phrases a text names whose value differs from `lanes` (a count; a note naming the retired 'uncapped'
// always differs), in text order.
function lanesNamed(text, lanes) {
  const value = String(text);
  const found = [];
  for (const [pattern, valueOf] of LANE_PHRASES) {
    for (const match of value.matchAll(pattern)) if (valueOf(match) !== lanes) found.push({ at: match.index, text: fold(match[0].replace(/`/g, '')) });
  }
  return unique(found.sort((a, b) => a.at - b.at).map(item => item.text));
}

// A text's lines as a reader takes them, without their list marks: { line, text, above } for each line on its own, again with each
// heading or label it stands under, again with its table column's heading, and, for a sentence over several lines, all of it at its
// last line. `above` is what stands before the line itself. So a rule on what a line says also holds where the words that matter stand elsewhere.
const ENDS_LABEL = /[:=({[][\s*_`]*$/;
const LIST_MARK = /^[\s>]*(?:[-*+]|\d{1,2}[.)])\s/;
function readings(text) {
  const out = [];
  let heads = [];
  let labels = [];
  let [columns, sentence] = [null, null];
  String(text).split(/\r?\n/).forEach((row, index) => {
    const own = row.replace(/^[\s>]*(?:[-*+]\s+)?(?:\d{1,2}[.)]\s+)?/, '').trimEnd();
    const say = (above, joint = ' is ', words = own) => out.push({ line: index + 1, text: above ? `${above}${joint}${words}` : words, above });
    if (!/[\p{L}\p{N}]/u.test(own)) {
      if (!own) { [columns, sentence] = [null, null]; labels = labels.filter(label => label.item || !label.used); }
      return;
    }
    say(null);
    const level = /^#{1,6}(?=\s)/.exec(own)?.[0].length;
    const [indent, item] = [/^[\s>]*/.exec(row)[0].length, LIST_MARK.test(row)];
    if (level) heads = heads.filter(head => head.level < level);
    for (const head of heads) say(head.text);
    labels = level ? [] : labels.filter(label => !label.used || !label.item || indent > label.indent);
    for (const label of labels) { say(label.text); label.used = true; }
    const cells = own.includes('|') ? own.replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.trim()) : null;
    if (cells && columns) cells.forEach((cell, at) => { if (columns[at]) say(columns[at], ' is ', cell); });
    columns = cells && (columns || cells);
    if (level || cells || item) sentence = null;
    if (sentence) { say(sentence, ' '); sentence = `${sentence} ${own}`; }
    sentence = level || cells || /[.!?;]$/.test(own) ? null : (sentence || own).split(/(?<=[.!?;])\s/).at(-1);
    // Under a heading comes all until the next one of its level; under the title or a label, the block after it.
    const words = own.replace(/^#+\s+(?:\d{1,2}[.)]\s+)?/, '');
    const short = !cells && own.split(/\s+/).length < 4 && !/[.!?;,]$/.test(own);
    if (level > 1) heads.push({ level, text: words });
    else if (level || ENDS_LABEL.test(own) || short) labels.push({ text: words, indent, item, used: item && !ENDS_LABEL.test(own) });
  });
  return out;
}

// The lines of a text that say how many lanes there are, in figures or in words. What speaks of lanes holds no small number at all
// once what is plainly another number is taken out (a link, a folder or branch, the number of a record, a date, a version, an amount
// of time or work): any other wording of the number would only move the gap, and a line wrongly named is written as two.
const COUNT = '(?:\\d{1,2}(?!\\d)|(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|twenty|dozen|couple|pair|both|trio|handful|single)\\b)';
const MONTH = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)';
const PLACES = /https?:\S+|\b[a-z][\w.-]*\/[\w./-]*[a-z_][\w./-]*/gi;
const OTHER_NUMBERS = new RegExp([String.raw`\bg\d[\w-]*`, String.raw`\bINT-[\w-]+`, String.raw`\bv?\d+(?:\.\d+)+`, String.raw`\b\d{4}-\d\d-\d\d\S*`, String.raw`\b\d{1,2}(?::\d\d){1,2}Z?\b`,
  String.raw`(?:#|\b(?:PRs?|pull requests?|rows?|tasks?|issues?|steps?|epochs?|slices?|rounds?|queue numbers?)\s*#?)\d+(?:\s*(?:,|and|to|-)\s*#?\d+(?!\d|\s*(?:[a-z-]+\s+){0,3}lanes?\b))*`,
  String.raw`\b\d{1,2} ${MONTH}[a-z]*`, String.raw`\b${COUNT}\s?(?:h|hours?|min|minutes?|days?|weeks?|commits?|files?|reviews?|KB|%)(?!\w)`].join('|'), 'gi');
const SPEAKS_OF_LANES = /\blanes?\b|\b(?:builds?|builders?|tasks?|chats?)\b.*\b(?:at once|at the same time|at a time|in parallel|side by side)\b|\bparallel (?:work|builds?|tasks?)\b/i;
const HOW_MANY = new RegExp(String.raw`(?<![\w#])x?${COUNT}|\b(?:cap|limit|most|only|just|number)\b.*\bone\b|\bone[ -]lane (?:cap|limit)\b|\blanes?\b.{0,20}(?:[:=|]|\b(?:is|are)\b)\W*one\W*$`, 'i');
// The number right beside the word, whatever it looks like otherwise ("lanes: 5 reviews", "row 4 lanes").
const BESIDE_LANES = new RegExp(String.raw`(?<!\d)\d{1,3}[\s*_~-]{1,4}(?:(?:live|open|busy|free|working|running|parallel)[\s*_~-]+)?lanes\b|\blanes?\s*(?:[:=(|/]|\b(?:is|are)\b)\W{0,3}${COUNT}(?![:.-]?\d|\s${MONTH})`, 'i');
// live_lanes, laneCap and 3lanes as the words they hold.
const wordsOf = text => text.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/(\d)(?=lanes?\b)/gi, '$1 ').replace(/\b(lanes?)(?=\d)/gi, '$1 ');
function laneNumberLines(text) {
  const holds = said => {
    const own = wordsOf(said.replace(PLACES, place => (/\blanes?\/\d/i.test(place) ? place : ' ')));
    return SPEAKS_OF_LANES.test(own) && (HOW_MANY.test(own.replace(OTHER_NUMBERS, ' ')) || BESIDE_LANES.test(own) || lanesNamed(said, null).length > 0);
  };
  return new Set(readings(text).filter(({ text: said, above }) => holds(said) && !(above && holds(above))).map(({ line }) => line));
}

module.exports = Object.freeze({ laneNumberLines, lanesNamed, readings });
