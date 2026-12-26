'use strict';

// The notice a controller posts once a pull request landed: what landed, what it changes and how to undo it. Read by the
// Needs you list (toolkit-needs-you-list.cjs), beside the general reader of a controller's own words
// (toolkit-own-words.cjs), which makes every decision here.
//
// The rule: a notice only loses a hit that is known to be harmless; everything else keeps the general reader's answer. So
// what is harmless by what it is gets taken out of the line (withoutHarmless), and the general reader judges the rest as it
// judges any line behind a landing. What is harmless is a short closed list: how to undo the landing, the other ways
// out that Toolkit's own notice prints, the number of a pull request, of its commit or of a Toolkit version, that older
// copies of Toolkit update and every computer runs it, that they will see no change, and "no longer" and "instead" in a
// sentence whose every part is a statement. The known gap is that last one: "The bill is no longer paid by the shop." is
// told as the change it is, though the owner may have to act on it.
//
// The failures this prevents: Toolkit asks for this notice after each landing, and 81 of 178 real ones were taken for words
// the owner had to act on, so the turn went back for nothing (#1808 rows 331 and 347). A reader of its own that looked for
// what asks let every order through that was on no list of it ("Call the bank now about the old card.", row 350). Here a
// wording that is on no list is named: one more reply, never a lost step.

const { isOwnWords, instructs, opens, orders, unmarked } = require('./toolkit-own-words.cjs');

// ---- the shape ----

// A landing at the start of a line, its links cut to their words, under a mark, a bullet or an emoji.
const LANDED = /^\W*(?:also )?(?:(?:task )?auto-merge\b[^.]{0,40}\blanded\b|(?:(?:merge )?trains?|PRs?|pull requests?)\b(?:[^.]|\.(?=\S)){0,160}\b(?:landed|merged)\b|(?:landed|merged)\b)/i;
// Every word a way back needs; with any other word in it the words are about something else ("Undo the setting first").
const BACK = /^\W*(?:(?:to|you can|you['\u2019]d|it can be|and|can be)\s+)*(?:undo(?:ne)?|revert(?:ing|ed)?)\b/i;
const BACK_WORDS = /\b(?:to|you(?:['\u2019]d)?|can|be|undo(?:es|ne)?|revert(?:s|ing|ed)?|the|that|this|it|its|them|both|each|either|all|by|with|an?|new|one|merges?|commits?|landing|trains?|PRs?(?! ?#?\d)|pull requests?|on|in|through|via|main|or|of|and|set|back|version|release|patch|own)\b|https?:\/\/\S+|(?:#|\bPRs? #?)\d+\b|\b[0-9a-f]{7,40}\b/gi;
const isBack = words => (BACK.test(words) || /^\W*(?:and\s+)?reverting\b.*\bundoes\b/i.test(words)) && !/[\p{L}\p{N}]/u.test(words.replace(BACK_WORDS, ' '));
const linkless = text => unmarked(text).replace(/\s+/g, ' ').replace(/\]\([^()\s]*\)/g, ']').replace(/\[([^[\]]*)\]/g, '$1');
const sentencesOf = text => text.split(/(?<=[.!?][)\]]?)\s+/);
// A sentence with its ways back taken out, each with the mark in front of it.
const JOINTS = /(;\s+|:\s+|,\s+(?=(?:and|but|so|which|to)\b)|\s*\(|\)|\s+[-\u2013\u2014]\s+)/;
function withoutBack(sentence) {
  if (isBack(sentence)) return '';
  const [first, ...rest] = sentence.split(JOINTS);
  let left = isBack(first) ? '' : first;
  for (let at = 0; at < rest.length; at += 2) if (!isBack(rest[at + 1])) left += rest[at] + rest[at + 1];
  return left;
}
const hasBack = sentence => withoutBack(sentence) !== sentence;

// ---- what is harmless ----

const HASH = '`?[0-9a-f]{7,40}`?(?![\\w-])';
const HARMLESS = [
  // The other ways out that Toolkit's own notice names (toolkit-cloud-workflows-land.cjs), word for word.
  [/;? to hold this repository on one Toolkit commit, set its TOOLKIT_REF variable; to stop automatic landings, merge an Off switch \(refresh governance\)/g, ''],
  [new RegExp(String.raw`^Auto-merge notice: (?=PR #?\d+ landed(?: \(merge ${HASH}\))?\W*$)`), ''],
  // The number of a pull request, of the commit it landed as and of a Toolkit version, which look like a value.
  [/\bPRs #?\d+(?:(?:,| and|, and) #?\d+)*(?![\w.]\d)|\bPR #?\d+\b/g, 'PRs'],
  [/\bToolkit(?: version)? \d+\.\d+\.\d+/g, 'Toolkit'],
  [new RegExp(String.raw`(\bPRs (?:\(#\d+\) )?(?:(?:merged|landed)\b[^.,;:()]{0,80}? )?(?:as|at)(?: merge)?(?: commit)?) ${HASH}`, 'g'), '$1 X'],
  [new RegExp(String.raw`\(merge(?: commit)? ${HASH}\)`, 'g'), ''],
  // What Toolkit does by itself on every computer: an older copy updates, and all run the version asked for.
  [/\b(?:older (?:Toolkit )?copies|(?:an?|any|every) computer (?:on|with) an older (?:Toolkit|copy)) (?:must|ha(?:s|ve) to|needs? to|(?:is|are) (?:asked|told) to) (?:update|refresh)(?=\W*$|[;)]|,\s+(?:and|but|so|then|which)\b| first\b| before (?:it|they)\b)/gi, 'older copies update'],
  [/\bevery(?: governed)? computer(?= (?:runs at least|reads the programme records|to run Toolkit)\b)/g, 'every copy'],
  [/\bToolkit(?: or newer)? on every computer\b/g, 'Toolkit'],
  [/\byou won['\u2019]t (?:see|notice) any (?:change|difference)(?=\W*$)/gi, 'nothing changes'],
];
// The change itself: what is no longer so, and what came instead.
const CHANGE = [[/\bno longer\b(?! than\b)/gi, 'now'], [/\s*\binstead\b(?: of\b)?/gi, '']];

const piecesOf = sentence => sentence.split(/[,;:()]\s*|\s+(?:and|or|but|then|so)\s+/).filter(piece => /[\p{L}\p{N}]/u.test(piece));
// Whether a part of a sentence is a statement of its own or goes on with one ("instead of the area").
const GOES_ON = /^\W*(?:(?:after|before|with|without|through|under|for|in|on|at|from|by|when|where|which|who|until|once|if|while|not|instead of|than|even|X)\b|PRs\b|Toolkit\b)/iu;
const isPart = piece => !instructs(piece) && !orders(piece) && (opens(piece) || GOES_ON.test(piece));

// A sentence of a notice with what is harmless in it taken out. One with a part that is no statement stays as it is: the
// failure this prevents is "The lamp no longer works, order bulbs.", which was named for its "no longer" alone.
function withoutHarmless(sentence) {
  const left = withoutBack(sentence);
  let plain = left;
  for (const [span, word] of [...HARMLESS, ...CHANGE]) plain = plain.replace(span, word);
  return piecesOf(plain).every(isPart) ? plain : left;
}

// A line of the notice that names its own pull request, as a list of them does.
const OF_IT = /^\W*PRs? #?\d/;
const startsAsLanded = line => LANDED.test(linkless(line));
const startsAsWayBack = line => hasBack(sentencesOf(linkless(line))[0] ?? '');

// For each line of a landing notice with its way back, whether nobody need be told of it; null when they are no such notice.
function quietLines(lines) {
  if (!lines.length || !startsAsLanded(lines[0]) || !lines.some(line => sentencesOf(linkless(line)).some(hasBack))) return null;
  let after = true;
  return lines.map((line, at) => (after = isOwnWords(sentencesOf(linkless(line)).map(withoutHarmless).join(' '), { after, landed: at === 0 || OF_IT.test(linkless(line)) })));
}

module.exports = Object.freeze({ quietLines, startsAsLanded, startsAsWayBack });
