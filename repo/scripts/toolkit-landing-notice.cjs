'use strict';

// The notice a controller posts once a pull request landed: what landed, what it changes and how to undo it. Read by the
// Needs you list (toolkit-needs-you-list.cjs), beside the general reader of a controller's own words
// (toolkit-own-words.cjs), which makes every decision here.
//
// The rule: a notice only loses a hit that is known to be harmless; everything else keeps the general reader's answer. So
// what is harmless by what it is gets taken out of the line (withoutHarmless), and the general reader judges the rest as it
// judges any line behind a landing. What is harmless is a short closed list: how to undo the landing, the other ways
// out that Toolkit's own notice prints, the number of a pull request, of its commit or of a Toolkit version, that older
// copies of Toolkit update and every computer runs it, that they will see no change, a few sentences that are harmless as a
// whole (WHOLE), and "no longer" and "instead" in a sentence whose every part is a statement with no duty, day or wait in it.
// The known gap is that last one: "The bill is no longer paid by the shop." is told as the change it is, though the owner may
// have to act on it.
//
// A line beside the notice that comes to another pull request is judged by one more rule (asksBeside): what became of that one
// passes, and an ask, a day, a wait for something that is no work, or news of something else is named. What it changed ("PR 9
// merged: the hall is dark.") stays its own. So does a day something is held until, in any line of the notice.
//
// The failures this prevents: Toolkit asks for this notice after each landing, and 81 of 178 real ones were taken for words
// the owner had to act on, so the turn went back for nothing (#1808 rows 331 and 347). A line on another pull request passed
// whatever it said ("PR 9 is merged after your tap.", row 364). A reader of its own that looked for what asks let every order
// through that was on no list of it ("Call the bank now about the old card.", row 350). Here a wording that is on no list is
// named: one more reply, never a lost step.

const { headingKind, isLeft, isOwnWords, instructs, mayAsk, minds, opens, orders, staysOnWork, unmarked } = require('./toolkit-own-words.cjs');

// ---- the shape ----

// A landing at the start of a line, its links cut to their words, under a mark, a bullet or an emoji.
const LANDED = /^\W*(?:also )?(?:(?:task )?auto-merge\b[^.]{0,40}\blanded\b|(?:(?:merge )?trains?|PRs?|pull requests?)\b(?:[^.]|\.(?=\S)){0,160}\b(?:landed|merged)\b|(?:landed|merged)\b)/i;
// Every word a way back needs; with any other word in it the words are about something else ("Undo the setting first"). What was
// merged or released is a thing only behind "the", "that" and their like, or as a commit by its own number, else it is a second
// act ("Revert it and merge PR 10."): a landing notice all the same (ANY_BACK), with its line named (actsToo).
// No copy of UNDO_WORDS (toolkit-own-words.cjs): that one asks whether any line needs nothing of the owner, this one what a landing says.
const BACK = /^\W*(?:(?:to|you can|you['\u2019]d|it can be|and|can be)\s+)*(?:undo(?:ne)?|revert(?:ing|ed)?)\b/i;
const THINGS = '(?:(?:merge )?(?:commits?|trains?)|merges?|landing|version|release|patch)';
const backWords = things => new RegExp(String.raw`\b(?:to|you(?:['\u2019]d)?|can|be|undo(?:es|ne)?|revert(?:s|ing|ed)?|the|that|this|it|its|them|both|each|either|all|by|with|an?|new|one|${things}|PRs?(?! ?#?\d)|pull requests?|on|in|through|via|main|or|of|and|back|own)\b|https?://\S+|(?:#|\bPRs? #?)\d+\b|\b[0-9a-f]{7,40}\b`, 'gi');
const [BACK_WORDS, ANY_BACK] = [String.raw`(?<=\b(?:undo|revert(?:ing)?|the|that|this|its|both|each|either|all|an?|new|one) )${THINGS}|(?:merge )?commit(?= [0-9a-f]{7,40}\b)`, `${THINGS}|set`].map(backWords);
// A way back told through the controller is one only as a whole sentence: "Tell me to revert it; your tap is next." asks for more.
const TOLD = /^[^\p{L}\p{N}]*(?:to (?:undo|revert) (?:it|this|that), )?tell me to (?:undo|revert) (?:it|this|that|PR #?\d+)[^\p{L}\p{N}]*$/iu;
const isBack = (words, known = BACK_WORDS) => (BACK.test(words) || /^\W*(?:and\s+)?reverting\b.*\bundoes\b/i.test(words)) && !/[\p{L}\p{N}]/u.test(words.replace(known, ' '));
const linkless = text => unmarked(text).replace(/\s+/g, ' ').replace(/\]\([^()\s]*\)/g, ']').replace(/\[([^[\]]*)\]/g, '$1');
const sentencesOf = text => text.split(/(?<=[.!?][)\]]?)\s+/);
// A sentence with its ways back taken out, each with the mark in front of it.
const JOINTS = /(;\s+|:\s+|,\s+(?=(?:and|but|so|which|to)\b)|\s*\(|\)|\s+[-\u2013\u2014]\s+)/;
function withoutBack(sentence) {
  if (TOLD.test(sentence) || isBack(sentence)) return '';
  const [first, ...rest] = sentence.split(JOINTS);
  let left = isBack(first) ? '' : first;
  for (let at = 0; at < rest.length; at += 2) if (!isBack(rest[at + 1])) left += rest[at] + rest[at + 1];
  return left;
}
const backsIn = sentence => [sentence, ...sentence.split(JOINTS)].filter(piece => isBack(piece, ANY_BACK));
const hasBack = sentence => TOLD.test(sentence) || backsIn(sentence).length > 0;
// Whether a way back holds a second act: the line is named, whatever the general reader makes of it, for that one is looser.
const actsToo = line => sentencesOf(plainOf(line)).some(sentence => backsIn(sentence).some(piece => !isBack(piece)));

// ---- what is harmless ----

const HASH = '`?[0-9a-f]{7,40}`?(?![\\w-])';
// What a number or a name stands for, and the ways out that Toolkit prints. Whatever stands beside it stays and is read.
const NAMES = [
  // The other ways out that Toolkit's own notice names (toolkit-cloud-workflows-land.cjs), word for word.
  [/;? to hold this repository on one Toolkit commit, set its TOOLKIT_REF variable; to stop automatic landings, merge an Off switch \(refresh governance\)/g, ''],
  [new RegExp(String.raw`^Auto-merge notice: (?=PR #?\d+ landed(?: \(merge ${HASH}\))?\W*$)`), ''],
  // The number of a pull request, of the commit it landed as and of a Toolkit version, which look like a value.
  [/\bPRs #?\d+(?:(?:,| and|, and) #?\d+)*(?![\w.]\d)|\bPR #?\d+\b/g, 'PRs'],
  [/\bToolkit(?: version)? \d+\.\d+\.\d+/g, 'Toolkit'],
  [new RegExp(String.raw`(\bPRs (?:\(#\d+\) )?(?:(?:merged|landed)\b[^.,;:()]{0,80}? )?(?:as|at)(?: merge)?(?: commit)?) ${HASH}`, 'g'), '$1 X'],
  [new RegExp(String.raw`\(merge(?: commit)? ${HASH}\)`, 'g'), ''],
  // An older copy of Toolkit updates by itself, so its duty is no one's.
  [/\b(?:older (?:Toolkit )?copies|(?:an?|any|every) computer (?:on|with) an older (?:Toolkit|copy)) (?:must|ha(?:s|ve) to|needs? to|(?:is|are) (?:asked|told) to) (?:update|refresh)(?=\W*$|[;)]|,\s+(?:and|but|so|then|which)\b| first\b| before (?:it|they)\b)/gi, 'older copies update'],
];
// All computers run the version asked for, and the owner sees nothing of it. Either may stand beside an ask, so it goes only
// where the rest holds none (holds). Add no phrase here: what is harmless only as a whole sentence stands below.
const LOOSE = [
  [/\bevery(?: governed)? computer (runs at least|reads the programme records|to run Toolkit)\b/g, 'every copy $1'],
  [/\bToolkit(?: or newer)? on every computer\b/g, 'Toolkit'],
  [/\byou won['\u2019]t (?:see|notice) any (?:change|difference)(?=\W*$)/i, 'nothing changes'],
];
// Whole sentences with nothing for the owner, each the shape of a real notice that went back for nothing. The failure this
// prevents: "It awaits your tap on a phone." went silent for "on a phone", and no list of asks could hold it (#1808 row 331).
const WHOLE = [
  // The notice of a programme file that raises the oldest version: it says so of every computer.
  [/(?<=^(?:PRs (?:is )?(?:landed|merged): )?)the \p{L}+ file now asks every computer for Toolkit(?: or newer)?(?: \(it was \d+\.\d+\.\d+\))?(?:, and older copies update themselves)?(?=[^\p{L}\p{N}]*$)/iu, 'nothing changes'],
  // One that landed by itself, though a check had said that it waits for them: it names the card that never came.
  [/^(?:Toolkit's |the )?(?:\p{L}+ )?check had said (?:this PR|it) would wait for your typed merge, but the merge hold let it through without a card(?=[^\p{L}\p{N}]*$)/iu, 'nothing changes'],
  // One on a build's checks, which waits for a job. A name in words counts only said twice: nobody can tell "order bulbs" from one.
  [/^its (?:two|three) required checks \((\p{L}+(?: \p{L}+)?) and `[\w-]+`\) now run once per commit, and the \1 fails when a job it waits for didn['\u2019]t pass(?=[^\p{L}\p{N}]*$)/iu, 'nothing changes'],
  // One of a list that staff use: what they do there reads as orders ("copy or reset").
  [/^an? \p{L}+ that staff (?:\p{L}+(?: back)?, )*\p{L}+ or \p{L}+ keeps its place(?: and gets its (?:\p{L}+ )?price again)?(?:, so there are fewer \p{L}+ to [a-z]+)?(?=[^\p{L}\p{N}]*$)/iu, 'nothing changes'],
  // Two that say only that live stays as it was.
  [/^live (?:is unchanged|hasn['\u2019]t changed)(?=[^\p{L}\p{N}]*$)/iu, 'nothing changes'],
];
// The change itself: what is no longer so, and what came instead.
const CHANGE = [[/\bno longer\b(?! than\b)/gi, 'now'], [/\s*\binstead\b(?: of\b)?/gi, '']];

const piecesOf = sentence => sentence.split(/[,;:()]\s*|\s+(?:and|or|but|then|so)\s+/).filter(piece => /[\p{L}\p{N}]/u.test(piece));
// Whether a part of a sentence is a statement of its own or goes on with one ("instead of the area").
const GOES_ON = /^\W*(?:(?:after|before|with|without|through|under|for|in|on|at|from|by|when|where|which|who|until|once|if|while|not|instead of|than|even|X)\b|PRs\b|Toolkit\b)/iu;
const isPart = piece => !instructs(piece) && !orders(piece) && (opens(piece) || GOES_ON.test(piece));

const WAITS = /\b(?:until|till|if|when|once|before|after|unless|as soon as|as long as|while|without|assuming|provided|providing|pending(?=,| an? | the )|on condition|in case|barring|due(?! to))\b/i;
// A wait that holds all of its sentence, and a day or a time (with those of `minds`).
const HOLDS = /\b(?:until|till|unless|as soon as|as long as|pending(?=,| an? | the )|on condition|in case)\b/i;
const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
// The time something took before ("instead of after 2 days") and a date that is only shown ("as 2027-01-15") are none.
const COUNT = '(?:an?|one|two|three|four|five|six|seven|eight|nine|ten|twelve|a few|a couple of|\\d+)';
const DAY = new RegExp(String.raw`\b(?:\d{1,2}(?:st|nd|rd|th)? ${MONTH}|${MONTH} \d{1,2}|(?:in|from|by|since|of|after|before|during)(?: (?:early|mid|late|the (?:start|middle|end) of))?[ -]${MONTH}|(?<!\b(?:as|like) )\d{4}-\d\d-\d\d|\d{1,2}/\d{1,2}/\d{2,4}|\d{1,2}\.\d{1,2}\.\d{4}|\d{1,2}:\d\d|to(?:day|night)|tomorrow|noon|midnight|\d{1,2} ?[ap]m|(?:next|this|the end of the) (?:week|month|year)|this (?:morning|afternoon|evening)|weekends?|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|(?:on|by|from|after|before|next|this|every) (?:mon|tues?|wed|thu(?:rs?)?|fri|sat|sun)|christmas|easter|new year|(?:on|by|from|after|before) the \d{1,2}(?:st|nd|rd|th)|(?<!\binstead of )(?:in|within|after) ${COUNT} (?:hours?|days?|weeks?|fortnights?|months?|years?))\b`, 'i');

// Whether words hold something for the owner: a word on them, a duty, a thing still to do, a day or a wait.
const holds = words => WITH_THEM.test(words) || minds(words) || isLeft(words) || DAY.test(words) || WAITS.test(words);
const without = (text, [span, word]) => (holds(text.replace(span, ' ')) ? text : text.replace(span, word));
const plainOf = text => NAMES.reduce((left, [span, word]) => left.replace(span, word), text);

// A sentence of a notice with what is harmless in it taken out. One with a part that is no statement stays as it is, and so
// does a change with a duty or a day in it, and one that something is waited for in. The failures this prevents: "The lamp no
// longer works, order bulbs.", "The old link no longer works after Friday." and "Until the app is restarted, you won't see any
// change." were named for "no longer" and "you won't see" alone, and went silent with them (#1808 row 353).
function withoutHarmless(sentence) {
  const left = withoutBack(sentence);
  const plain = LOOSE.reduce(without, WHOLE.reduce((text, [shape, word]) => text.replace(shape, word), plainOf(left)));
  let told = plain;
  for (const [span, word] of CHANGE) told = told.replace(span, word);
  if (HOLDS.test(told) || (told !== plain && (minds(told) || DAY.test(plain)))) return left;
  return piecesOf(told).every(isPart) ? told : left;
}

// Pull requests by their numbers, and a line that starts with them.
const NUMBERED = String.raw`\bPRs? (#?\d+(?:(?:,? and|,| &| \+) #?\d+)*)`;
const OF_ONE = new RegExp(String.raw`^\W*${NUMBERED}(?: \([^()]*\))?(.*)`, 'i');
const numbersIn = text => [...text.matchAll(new RegExp(NUMBERED, 'gi'))].flatMap(([, list]) => list.match(/\d+/g));
const numbersOf = sentence => OTHER.exec(sentence)[0].match(/\d+/g);
// Words by which a pull request says that it landed, and what it changed.
const DID_LAND = /^ (?:(?:has|have|is|are|was|were|also) )?(?:landed|merged)\b/i;
const DID = /^:|^ (?:raised|lowered|added|removed|fixed|changed|moved|made|kept|brought|turned|replaced|renamed|stopped)\b/i;
// Whether such a line tells of a landing, as the first line of a notice does: it says so itself, or it gives its change where
// the first line names it, or names none and stands over a list. The failure this prevents: "PR 9 is open: the last tap is
// yours." was read as what the landing of PR 8 changed (#1808 row 353).
function ofLanding(line, first) {
  const [found, numbers, rest] = OF_ONE.exec(line) || [];
  if (!found || DID_LAND.test(rest)) return Boolean(found);
  const named = numbersIn(first);
  return DID.test(rest) && (!named.length || numbers.match(/\d+/g).every(number => named.includes(number)));
}
// Another pull request than those the first line names, at the start of a sentence, and anywhere in one.
const OTHER = /^\W*(?:(?:and|but|also|then|next|now|meanwhile|so|still)\b\W*)*(?:(?:PRs?|pull requests?|(?:merge )?trains?|tasks?|issues?) ?#?|#)\d+/i;
const WITH_THEM = /\b(?:you(?:r|rs)?|the owner(?:'s)?)\b/i;
const HELD_FOR = new RegExp(String.raw`${WAITS.source}|\b(?:on hold|held|blocked|stuck) (?:for|on|by)\b`, 'i');
const THEY_LANDED = /\b(?:(?:landed|merged) (?:on|with|by) your (?:\p{L}+ )?(?:tap|yes|ok|card|approval|answer|go)|you (?:already )?(?:approved|merged|tapped|said|chose))\b/giu;
// Whether what a line says from there on ("PR 9 is open, and the invoice is due on 3 January.") asks the owner, gives a day, waits for
// something that is no work, or goes on with something that is none. What PR 9 changed, behind "PR 9 merged:", is its own.
function speaksOfMore(text, landed) {
  const plain = plainOf(text).replace(THEY_LANDED, '');
  if (DAY.test(plain) || WITH_THEM.test(plain)) return true;
  const parts = piecesOf(sentencesOf(plain)[0]);
  if (parts.some(part => part.split(HELD_FOR).slice(1).some(wait => !staysOnWork(wait)))) return true;
  return !(landed && /^[^,;]*:\s/.test(plain)) && parts.slice(1).some(part => !staysOnWork(part));
}
// Whether a line of a notice, its first one too, holds something until a day, or comes to another pull request than those its first
// sentence names and says more there than what became of it.
function asksBeside(line, first) {
  const sentences = sentencesOf(line), lead = sentencesOf(first)[0], named = numbersIn(lead);
  if (sentences.some(sentence => HOLDS.test(sentence) && DAY.test(sentence))) return true;
  const at = sentences.findIndex((sentence, index) => OTHER.test(sentence) && (line !== first || index > 0) && !(named.length ? numbersOf(sentence).every(number => named.includes(number)) : ofLanding(sentence, lead)));
  return at >= 0 && speaksOfMore(sentences.slice(at).join(' '), ofLanding(sentences[at], lead));
}
// Whether the first line is a heading of its own that says only what landed ("Merged PR 8 (#4) as 0123abc4:"). A line under it
// may be left off as under any other heading over a report (mayAsk, #1808 row 354), but none with a duty, a day or a wait,
// and none on another pull request.
const ONLY_LANDED = /\b(?:task|auto-merge|merge|trains?|landed|merged|PRs|as|at|by|on|into|in|to|main|commit|itself|its|own|X)\b/g;
const isHeading = first => /:\W*$/.test(first) && /\bPRs? #?\d/i.test(first) && !/[\p{L}\p{N}]/u.test(withoutHarmless(first).replace(/\(#\d+\)/g, '').replace(/^\W*(?:Landed|Merged|Train|Merge)\b/, '').replace(ONLY_LANDED, ''));
const underHeading = line => !OF_ONE.test(line) && !mayAsk(line, 'report') && !minds(line) && !DAY.test(line) && !HOLDS.test(line);
const startsAsLanded = line => LANDED.test(linkless(line));
const startsAsWayBack = line => hasBack(sentencesOf(linkless(line))[0] ?? '');

// For each line of a landing notice with its way back, whether nobody need be told of it; null when they are no such notice.
// A first line that is a heading is also read as one ("Merged PR 8, one tap left:").
function quietLines(lines) {
  if (!lines.length || !startsAsLanded(lines[0]) || !lines.some(line => sentencesOf(linkless(line)).some(hasBack))) return null;
  const [first, ...rest] = lines.map(linkless), heading = isHeading(first);
  let after = true;
  const quiet = (line, landed) => (after = !actsToo(line) && !asksBeside(line, first) && (isOwnWords(sentencesOf(line).map(withoutHarmless).join(' '), { after, landed }) || (heading && !landed && underHeading(line))));
  const asks = /:\W*$/.test(first) && headingKind(withoutHarmless(first)) === 'plain';
  return [quiet(first, true) && !asks, ...rest.map(line => quiet(line, ofLanding(line, first)))];
}

module.exports = Object.freeze({ quietLines, startsAsLanded, startsAsWayBack, WHOLE_ONLY: [TOLD, ...WHOLE.map(([shape]) => shape)] });
