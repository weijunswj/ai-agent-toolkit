'use strict';

// Whether a controller's words around a **Needs you:** list are clearly its own, so that they may be left off the
// owner's steps with nobody told. Read by the list (toolkit-needs-you-list.cjs) and the steps kept from it
// (toolkit-owner-steps.cjs). It also tells Toolkit's own printed blank from words the owner gave (isBlank), for every
// command that takes those.
//
// The rule: words go silent only when they clearly are a report, a question, the notice of a landing or the sum-up.
// Everything else is the owner's until the controller says otherwise, so it is kept or named. The failure this
// prevents: the check looked for verbs that ask, and "Order a second SIM card", "The code is 4471." and "Not before
// Friday" were on no list of verbs, so they vanished (PR 2360 review, December 2026). What may ask has no end; how a
// report reads does.
//
// A report is judged by the sentence: it opens with what the controller works on or with the controller, says what became
// of it, and holds no order, no condition for the owner and no value they may need. Unsure, it is no report. Each sentence
// stands for itself: one behind a report is left off only when it is about the work too, or goes on with it and names
// nothing new. The failure this prevents: "The build is running. The code is 471." and "I need a photo of the meter." had
// the form of a report, and what the owner needed went with it (#1808 row 330).

const unmarked = text => text.replace(/\*{1,3}|__/g, '');
const QUESTION_END = /\?\W{0,9}$/;
const BULLET = /^\s*(?:[-*+]|\d{1,3}[.)])[ \t]+/;

// ---- what asks ----

// What the owner does with their hands, and what may also be a word of a report ("Set the flag").
const HANDS = 'tap|click|press|type|paste|scan|sign|log ?in|plug|unlock|pay|buy|trust|allow|restart|open(?!\\s+(?:now|questions?|pull|prs?|issues?|items?|findings?|tasks?|rows?|work|builds?|reviews?)\\b)|(?:tell|send|give|show|forward) me|(?:reply|answer) with(?!\\W*["\u201c`])';
const VERBS = `${HANDS}|run|go to|use|pick|choose|copy|enter|select|set|turn|switch|install|update|upgrade|add|visit|do|don['\u2019]t|never|follow|enable|disable|close|create|make|bring|share|give|get|put|call|check|download|upload|delete|remove|change|confirm|approve|accept|raise|lower|lift|move|rename|connect|verify|invite|fill|register|renew|rotate|grant|revoke|reset|save|write|keep`;
const LEAD = String.raw`^\W*(?:(?:and|or|then|next|now|also|first|second|finally|last|please|optional|you|must|need to|have to|should|can)\b[\s:,]*)*(?:(?:once|when|after|if|before|on|in|as soon as|to)\b[^,.;:]{1,80}[,:]\s*(?:then\s+)?)?(?:please\s+)?`;
const CAN_YOU = String.raw`^\W*(?:can|could|would|will) you\b`;
const [BY_HAND, INSTRUCTS] = [HANDS, VERBS].map(verbs => new RegExp(`${LEAD}(?:${verbs})\\b|${CAN_YOU}`, 'i'));
const sentences = line => unmarked(line.replace(BULLET, '')).split(/(?<=[.!?;:])\s+/);
// Whether a sentence of a line, or what stands behind its title, tells the owner to do something. Another question does
// not, and nor does how to answer ('Reply "1A"').
function instructs(line, pattern = INSTRUCTS) {
  return sentences(line).some(sentence => pattern.test(sentence) && (!QUESTION_END.test(sentence) || new RegExp(CAN_YOU, 'i').test(sentence)));
}

// ---- what is clearly the controller's ----

// The words of a heading over a report.
const HEADS = /\b(?:running|landed|done|did|merged|built|shipped|finished|completed|progress|in review|status|queued?|fixed|changed|tested|reviewed|ran|so far|on hold|held|holding|happened|since|background|in flight|under way)\b/i;
// What a controller works on. A word that is also an order ("Merge the two accounts") counts as work at the start of a
// sentence only in the plural or with what makes it a noun ("Merge train 8", "Run 3 of the tests is green").
const NOUNS = String.raw`PRs?|pull requests?|builds?|builders?|reviews?|reviewers?|tests?|checks?|CI|rows?|lanes?|slots?|trains?|merges?|releases?|deploys?|fix(?:es)?|plans?|gates?|G[012]|rounds?|sessions?|chats?|controllers?|runs?|tasks?|branch(?:es)?|findings?|slices?|issues?|rebases?|audits?|sweeps?|main|Toolkit`;
const REF = String.raw`\[?(?:PRs?|pull requests?|G[012]|tasks?|issues?|release|gate|train|row|round|lane)?\s?#?\d+`;
const WORK = new RegExp(String.raw`\b(?:${NOUNS})\b|(?<!\w)#\d+`, 'i');
const BECAME = /\b(?:running|reruns?|rerunning|ran|landed|lands|merged|merges|done|built|building|shipped|finished|finishes|complete[ds]?|in progress|wait|under review|in review|queued?|fixed|fixing|tested|reviewed|pass(?:ed|es|ing)?|fail(?:ed|s|ing)?|green|red|held|holds|holding|waits|waiting|started|starts|starting|closed|closes|moved|moves|updated|updates|recorded|stored|parked|blocked|open(?:ed)?|ready|stopped|on hold|in flight|under way|stays?|left|raises|raised|changes|changed|refused|launch(?:es|ed)?|archiv(?:e|es|ed|ing))\b/i;
// That work as what a sentence is about, not a word in front of another thing ("The gate code", "The test kit").
const WORK_ITSELF = new RegExp(String.raw`\b(?:${NOUNS})(?![\w-])(?:['\u2019]s)?(?=\W*$|\s*[^\w\s]|\s+(?:#?\d|(?:is|are|was|were|has|have|had|will|can|could|would|may|did|does|of|on|in|for|to|at|by|and|or|but|so|that|which|with|from|as|than|now|still|also|only|both|all|each|already|just|then|once|came|went|took|needs?|under|against|behind|between|before|after|while)\b)|\s+${BECAME.source})|(?<!\w)#\d+`, 'i');
// The controller's own doings, and what it says the owner did. What it needs of the owner is neither, but for an answer, a
// test or a merge, which the questions and programme state hold.
const OWN = /^\W*(?:(?:meanwhile|so far|for now|right now|now|still|also|next|and|but|so|then|after that|until then|here['\u2019]s)\b[\s,:]*)*(?:I(?:['\u2019](?:m|ve|ll|d))?|we(?:['\u2019](?:re|ve|ll))?|my)\b/i;
const THEY_DID = /^\W*you\s+(?:already\s+|just\s+)?(?!need|feed)(?:\p{L}+ed|said|chose|gave|told|made|set|took)\b/iu;
// Read clause by clause, each once: a pattern that looks for "you" from every "need" to the end of the line took 43 s on one
// line of 60,000 characters, and one that stops looking after some words would miss what stands behind them.
const WE_NEED = /\b(?:I|we)\b[^.;:]{0,20}?\b(?:need|want|ask|expect|can['\u2019]?t|cannot|rely)\b/i;
const weNeedThem = text => text.split(/[.;:]/).some(part => { const found = WE_NEED.exec(part); return found !== null && /\byou(?:r|rs)?\b/i.test(part.slice(found.index + found[0].length)); });
const NEEDS_YOURS = /\bneeds? you(?:r|rs)?\b(?!\s+(?:next|answers?|test))|\bwait(?:s|ing)? (?:for|on) your\b(?!\s+(?:typed\s+)?(?:next|answers?|reply|replies|messages?|decisions?|pick|tap|ok|yes|tests?|batched|release|merge)\b)/i;
const WAITS_ON_THEM = /\bfor you to\b|\bfrom you\b|\bby you\b|\byou['\u2019]?(?:ll)? (?:must|need|have to|should|still)\b|\bup to you\b|\b(?:is|are) yours\b|\b(?:once|until|till|when|unless|before) you\b(?!\s+(?:next|reply|answer|send|say|come|open)\b)|\b(?:on|by|from|for|needs?|until|once) the owner\b/i;
const needsThem = text => weNeedThem(text) || NEEDS_YOURS.test(text) || WAITS_ON_THEM.test(text);
// What the owner must know or mind: a duty, a time, a warning, or a value.
const DUTY = /\b(?:must|needs? to|has to|have to|should|never|not before|careful|be sure|make sure|remember|mind|by hand|yourself|personally|expires?|tomorrow|always|(?:mon|tues|wednes|thurs|fri|satur|sun)day|\d{1,2}(?::\d\d)? ?[ap]m)\b/i;
const VALUE = /\b(?:password|passcode|pin|usernames?|user name|accounts?|licen[cs]es?|address|phone|computer|(?<!merge[ -])card|e-?mail)\b|[\w.+-]{1,64}@[\w-]{1,63}\.\w|(?<![#\w./-]|PRs? |train |task |and |, )\d{4,}(?![\w/-])|\b\d{1,3}(?:\.\d{1,3}){3}\b|(?<![\w./@-])(?!github\.com|(?:[\w-]{1,63}\.){0,6}(?:cjs|js|md|json|yml|py))(?:[\w-]{1,63}\.){1,6}(?:com|net|org|io|dev|app|test|sg|co|me)\b/i;
const WARNS = /^\W*(?:note|careful|important|warning|tip|heads[ -]up|reminder|remember|optional|caution|attention)\b/i;
// A first word in ss, and focus, bus and gas, that tells the owner to do something ("Dismiss the alert", #1808 row 353). It is a
// name where it is no verb ("Across", "CSS"), or where a verb follows it ("Focus stays on the box") or its noun ("Stress tests
// passed"). A verb that may also be a name of things ("Assess the roof loads") is no sign of that, so it stays an order.
const THING = String.raw`(?:the|an?|your|it|them|this|that|these|those)\b`;
const SAYS = 'is|are|was|were|has|have|had|will|can|did|does';
const ORDER_IN_SS = String.raw`(?!(?:across|less|s?css|rss|sass)\b|(?:(?!witness)\p{L}+[nl]ess|class|glass|brass|grass|loss|boss|mess|success|progress|compass)\b(?!\s+${THING})|(?:re)?focus\s+(?:(?:now|still|also)\s+)?(?:stays?|goes|go|moves?|returns?|jumps?|shifts?|lands?|(?:stayed|went|moved|returned|jumped|shifted|landed)(?=\W*$|\s+(?:to|on|in|at|from|back|into|out|off|with)\b))\b|(?!dismiss)\p{L}+\s+(?:${SAYS})\b|(?!dismiss)\p{L}+\s+(?!${THING}|wh|how|if)(?:\p{L}+\s+(?:(?:now|still|also)\s+)?(?:${SAYS}|(?:passed|failed|ran|finished)(?!\s+by\b))|\p{L}+s\s+(?:(?:(?:now|still|also)\s+)?(?:load|run|pass|fail|work|take|show|stay|need|go|come)|now\s+(?!please|and|or|so|then|if|when|before|for|on|at|in|by|as|that|to|with|from|of)\p{L}+))\b)(?:\p{L}*ss|(?:re)?focus|(?:bus|gas)(?=\s+${THING}))\b`;
// How a statement opens, and never an order: with a subject, or with what became of one. A first word in s is a name or what
// something does ("Shows the title"), but for the few verbs that end so themselves (ORDER_IN_SS). A word
// in ed or ing is read from its first vowel alone, and a word from its first letter, though \W takes an accented one for a
// mark: tried from each letter, one word of 60,000 took 19 s (row 355).
const OPENS = new RegExp(String.raw`^\W*(?<!\p{L})(?:(?:meanwhile|so far|for now|right now|now|still|also|and|but|so|then|since then|after that|either|again)\b[\s,:]*)*(?:(?:in|on|at|after|since|for|with|under|during|from) [^,]{1,60},\s+)?(?:(?:the|a|an|this|that|these|those|its?|it['\u2019]s|they|their|there|my|our|your\s+(?:#\d+\s+)?(?:answers?|decisions?|yes|picks?|tap|messages?)|all|both|each|every|everything|some|one|two|three|four|five|six|seven|eight|nine|ten|no|none|nothing|other|another|any|old(?:er)?|newer|(?:new|free|further|more)\s+(?!the\b|a\b|your\b|it\b)\p{L}+|staff|I|we|PR['\u2019]?s?|CI|[A-Z]\d{1,2}[a-z]?|gate work|merge trains?|build slots?|toolkit|main|reviews|builds|tests|checks|slots|lanes?|rows|runs|trains?|chats?|sessions?|tasks?|findings|builders?|reviewers?)(?!\p{L})|(?:I|we|they|it|you)['\u2019]|(?!(?:[bfhnsw]|bl|br|sp)eed\b|(?:emb|sh|shr)ed\b)(?:(?![aeiouy])\p{L})*[aeiouy]\p{L}*(?:ed|ing)\b(?!\s+(?:the\b|your\b))|(?!always|perhaps|besides|unless|press|discuss|cross|pass|address|process|access|express|${ORDER_IN_SS})\p{L}+s\b|(?:held|built|done|green|ready|ran|unfinished|on hold|under review|in review|${REF})(?!\p{L}))`, 'iu');
// A noun, though it may start as an order does ("Run 3 of the tests is green.", "Review of PR 9", "Open pull requests").
const NOUN = /^\W*(?:run|check|test|build|review|close|update|change|release|merge|plan)s?\s+#?\d+(?:\s+(?:of|on|for)\s+[^,.;:]{1,40}?)?\s+(?:is|are|was|were|has|have|passed|failed|landed|finished|started)\b|^\W*(?<!\p{L})(?!dispose|think|beware|remind|hear)\p{L}+ of\b|^\W*open (?:questions|pull requests|PRs|issues|items|findings|tasks|rows|work|builds|reviews)\b|^\W*test runs?\b/iu;
// A label in front of a report ("Update: PR 9 passed", "Change since yesterday: two rows closed").
const LABEL = /^\W*(?:updates?|changes?|status|news|progress|results?|report|fyi|background|next|meanwhile|so far)(?:\s+(?:since|from|for|of|in)\b[^:]{0,40})?\W*$/i;
const UNDO = /^\W*(?:to undo\b|undo\b|revert(?:ing)?\b)/i;
// Every word that how to undo a landing needs; any other is about something else ("Undo the setting on the phone first."). What
// was merged is a thing only behind "the", "that" and their like, else it is a second act ("Revert it and merge PR 10.").
const UNDONE = String.raw`(?<=\b(?:undo|revert(?:ing)?|the|that|this|its|both|each|either|all|an?|new|one) )(?:(?:merge )?(?:commits?|trains?)|merges?|landing|version|release|patch)`;
const UNDO_WORDS = new RegExp(String.raw`\b(?:to|undo(?:es)?|undone|revert(?:s|ing)?|the|that|this|it|its|them|both|each|all|by|with|an?|new|one|${UNDONE}|PRs?|pull requests?|on|in|through|via|main|or|of)\b|https?://\S+|#?\b\d+\b|\b[0-9a-f]{7,40}\b`, 'gi');
const undoes = words => UNDO.test(words) && !/[\p{L}\p{N}]/u.test(words.replace(UNDO_WORDS, ' '));
const WHEN = /(?:^\W*|\s+)(?:once|when|until|till|before|after|if|unless|as soon as|so that)\b[^,;:]*?(?=$|[,;:]|\s(?:I|we)(?!\p{L}))/giu;
const main = clause => clause.replace(WHEN, ' ').trim();

const CAN_ASK = new RegExp(CAN_YOU, 'i');
const isQuestion = sentence => QUESTION_END.test(sentence) && !CAN_ASK.test(sentence) && !/,\s*(?:ok|okay|right|yes|please)\W*$/i.test(sentence);
// How to answer the controller's question ('Reply "1A".'): the letters of choices, or, with a question asked, words in
// quotes, and behind them nothing but another answer or the question it is for. What else stands there tells the owner
// when or whom to answer ('Answer "No" if Windows wants to reset the app.').
const TO_ANSWER = /^\W*(?:reply|answer|say)\b(?:\s+(?:with|like|just|only|either))*\s+/i;
const ANSWER = /^(?:["\u201c`']([^"\u201d`']{1,60})["\u201d`']|(\d{0,2}[A-H]{1,8})(?![\p{L}\p{N}]))[\s.,!]*/u;
const LETTERS = /^(?:\d{0,2}[A-H]{1,8}|\d{1,2} ?(?:ok|yes|no))(?:[\s,]+(?:\d{0,2}[A-H]{1,8}|\d{1,2} ?(?:ok|yes|no)))*$/;
const FOR_QUESTION = /^(?:to|for|plus|and|with|or)\b[^;:]*\b(?:questions?|answers?|each one)\b[^;:]*$/i;
function answersUs(sentence, asked) {
  const lead = TO_ANSWER.exec(sentence);
  if (!lead || CAN_ASK.test(sentence)) return false;
  let rest = sentence.slice(lead[0].length), sure = asked;
  for (let found = ANSWER.exec(rest); found; found = ANSWER.exec(rest)) {
    sure ||= LETTERS.test((found[1] ?? found[2]).trim());
    rest = rest.slice(found[0].length);
    if (!/[\p{L}\p{N}]/u.test(rest)) return sure;
    if (FOR_QUESTION.test(rest) && !/\b(?:if|when|until|once|unless)\b/i.test(rest)) return true;
    rest = rest.replace(/^or\s+/i, '');
  }
  return false;
}
// The questions a line asks, each without its marks: none in a line of choices, in the sum-up or in a quoted line.
const questionsOf = line => (/^\s*>/.test(line) || SUM_UP.test(line) || CHOICE.test(line) ? [] : unmarked(line.replace(BULLET, '')).split(/(?<=[.!?]["'\u201d)\]]{0,2})\s+/).filter(sentence => isQuestion(sentence)).map(sentence => sentence.trim()));
const CHOICE = /^\s*(?:[-*+][ \t]+)?(?:\*\*)?[(]?[A-H][.):][ \t*]/;
const SUM_UP = /^\W*eli5\W{0,4}[:\u2013\u2014-]/i;
// The one-line notice of a pull request that landed, never one that did not ("PR 9 is not merged: ...").
const NOTICE = /^\W*(?:(?:task )?auto-merge\b[^.]{0,40}\blanded\b|(?:(?:merge )?trains?|PRs?|pull requests?)\b[^.]{0,80}\b(?<!\b(?:(?:not|never)(?: yet)?(?: been)?|be|gets?) )(?:landed|merged)\b|landed\b|merged\b)/i;
const isAfterList = line => SUM_UP.test(line) || NOTICE.test(line);

// What a clause says is needed or waited for, up to the next small word: "a photo of the meter". It is the controller's own
// matter only when it is work ("I need the review of #8"), when nothing is needed, or when it is the owner's answer or next
// message, which needsThem judges.
const LACKS = /\b(?:needs?|(?:is|are) (?:still )?(?:needed|missing)|requires?|wants?|lacks?|misses|expects?|wait(?:s|ing)? (?:for|on)|can only [^,.;:]{1,40}? (?:with|after|once))\b(?!-)\s*/gi;
const LACKED = /^(?:(?!\b(?:before|so|and|or|but|because|which|that|then|until|once|if|for|from|to|by|on|in|at|with|as|while)\b)[^,.;:]){0,80}/i;
const NO_NEED = /^\W*(?:no|nothing|none|no one|your|you)\b/i;
const WORK_DONE = new RegExp(String.raw`\b(?:${NOUNS})\s+(?:\p{L}+ed|rewritten|done)\b`, 'iu');
// Another thing named behind it ("the review of #8, and a photo of the label").
const AND_ALSO = /^[^,.;:]{0,60}?(?:,\s*(?:and|or|plus)?|\b(?:and|plus))\s+((?:an?|the|some|one|two|three)\s[^,.;:]*)/i;
function lacks(clause) {
  return [...clause.matchAll(LACKS)].some(({ 0: verb, index }) => {
    const rest = clause.slice(index + verb.length);
    const thing = LACKED.exec(rest)[0];
    if (!/[\p{L}\p{N}]/u.test(thing)) return !WORK.test(clause);
    const more = AND_ALSO.exec(rest.slice(thing.length))?.[1];
    if (more && !WORK.test(more)) return true;
    return !NO_NEED.test(rest) && !WORK_ITSELF.test(thing) && !WORK_DONE.test(thing) && !/^\W*(?:about |only |just )?(?:\d+|an?|a few|some|more)\s+(?:more\s+)?(?:seconds?|minutes?|hours?|time|moment|while)\b/i.test(thing);
  });
}
// A value at the end of what something is: a code, a room, a port. A version and a commit are the controller's.
const GIVES = /\b(?:is|are|was|now|to|at|code|number)\s+(?:now\s+|at\s+)?["\u201c`']?(?!\d+\.\d+\.\d|[0-9a-f]{7,40}\b|#|PR\b|CI\b)(?=[\w-]*(?:\d|[A-Z]{2}))[\w-]+(?:\s\d+)*["\u201d`']?\W*$/;
// The same, as the number of a thing that is no work ("counter 3").
const NUMBERED_THING = new RegExp(String.raw`\b(?:is|to|at|in|on|by) (?:the )?(?!(?:${NOUNS}|about|only|just|all|step|version|phase|stage|page|the|and|or)\b)\p{L}{3,} \d{1,4}\W*$`, 'iu');
const gives = text => GIVES.test(text) || NUMBERED_THING.test(text);
const LIMITS = /(?<!-)\b(?:only|tonight|noon|midnight|no longer|instead|not the)\b/i;
const REFERS = /^\W*(?:(?:and|but|so|also|then|still|now)\b[\s,]*)*(?:it|its|they|their|these|those|this|that|both|each|all|none|nothing|neither|no|(?:one|two)(?=\s+(?:of|is|are|was|were|has|have)\b))(?:['\u2019]s)?\b/i;
// Whether a clause names a thing, and not only what stood before it ("I'm on it").
const NAMES_THING = /\b(?:the|an?|your|my|our|his|her|this|that|these|those|two|three|\d+)\s+(?!(?:is|are|was|will|to|and|or)\b)[\p{L}\p{N}]/iu;
// Whether a statement that is no clear report by itself goes on with one: it is about the work, or points back and gives
// no value and no limit.
const goesOn = clause => { const said = main(clause); return !gives(said) && (WORK.test(said) || ((REFERS.test(said) || OWN.test(said)) && !NAMES_THING.test(said) && !LIMITS.test(said))); };

// Whether a clause is a statement that holds nothing for the owner to do, mind or know.
function states(clause) {
  const said = main(clause);
  if (/^\W*(?:do not|don['\u2019]t)\b/i.test(said)) return false;
  if (!/[\p{L}\p{N}]/u.test(said)) return !/[\p{L}\p{N}]/u.test(clause);
  if (WARNS.test(said) || VALUE.test(clause) || needsThem(clause) || lacks(clause)) return false;
  if (OWN.test(said) || THEY_DID.test(said)) return true;
  if (NOUN.test(said)) return !DUTY.test(said);
  return OPENS.test(said) && !instructs(said) && (!DUTY.test(said) || WORK.test(said.split(DUTY)[0]));
}
// A sentence as its clauses, each of which may be an order of its own ("..., so order the card").
const clausesOf = sentence => sentence.split(/:\s+|;\s+|,\s+(?:(?:and|but)\s+)?(?:so|then|now)\s+|\s+and\s+(?:then|now)\s+|\s+[-\u2013\u2014]\s+/);
// What the notice says of what landed, which may be a name alone; "order the card" is none.
const ORDERS = /^\W*(?<!\p{L})(?:(?:and|but|so|then|now|please|also|just)\s+)*(?!(?:its?|an?|all|both|and|but|so|or|then|now|please|also|just|because|since|while|which|that|this|who|where|when|if|with|without|for|from|to|in|into|on|at|by|of|as|than|only|once|until|till|after|before|under|over|about|like|per|plus|not|no|I|we|they|you|one|two|is|are|was|were|has|have|had|will|can|may|would|could|made|took|gave|put|kept|held|built|sent|left|read|than|though|although|unless|whether|how|what|why|did|does|do|let|lets|give|gives|get)\b)\p{L}+(?<!s|ed|ing) (?:the|an?|your|all|both|this|that|these|those|any|it|them|one|two|\d+)\b/iu;
const names = clause => !gives(clause) && !ORDERS.test(clause) && !instructs(clause) && !WARNS.test(clause) && !VALUE.test(clause) && !needsThem(clause) && !DUTY.test(clause);
// Whether a clause that stands behind a comma or in brackets is an order ("I merged it, sign in again").
const ordersToo = sentence => sentence.split(/,\s+(?:(?:and|but|or)\s+)?|\s*[()]\s*/).slice(1).some(clause => (instructs(clause) && !NOUN.test(clause)) || ORDERS.test(clause) || (/^\W*you\b/i.test(clause) && !THEY_DID.test(clause)));
const isLabel = lead => LABEL.test(lead) || ((NOUN.test(lead) || !instructs(lead)) && !WARNS.test(lead) && !VALUE.test(lead) && (NOUN.test(lead) || OPENS.test(lead) || NOTICE.test(lead) || BECAME.test(lead)));
function isStatement(sentence, landed = false) {
  if (ordersToo(sentence)) return false;
  const clauses = clausesOf(sentence);
  const labelled = /^[^:]*:\s/.test(sentence);
  if (NOTICE.test(clauses[0])) return clauses.slice(1).every(clause => undoes(clause) || states(clause) || names(clause));
  return clauses.every((clause, at) => (at === 0 && labelled ? isLabel(clause) || states(clause)
    : undoes(clause) || (labelled && WORK.test(clauses[0]) && WAITS_FOR.test(clause)) || (states(clause) && (at === 0 || landed || isClear(clause) || goesOn(clause) || (labelled && WORK.test(clauses[0]) && OUTCOME.test(clause))))));
}
// What became of a piece of work, behind its number or name ("PR 8: passed.", "Open pull requests: 3").
const OUTCOME = new RegExp(String.raw`^\W*(?:(?:all|both|still|now|already|not yet)\s+)*(?:${BECAME.source}|\d+\W*$)`, 'i');
// What a piece of work waits for, behind its number ("#198: Wait for PR 504").
const WAITS_FOR = new RegExp(String.raw`^\W*wait (?:for|on) ${REF}(?:(?:,| and| or) ${REF})*\W*$`, 'i');
// All of the work at once ("Nothing else is running.").
const THE_REST = /^\W*(?:nothing|everything|both|all|they|the (?:rest|others?))\b.*\b(?:running|landed|merged|queued|green|in review|parked)\b/i;
const isClear = sentence => { const said = main(sentence); return !gives(said) && (((OWN.test(said) || THEY_DID.test(said)) && WORK.test(said)) || THE_REST.test(said) || (WORK_ITSELF.test(said) && BECAME.test(said))); };

// Whether a line may be left off with nobody told: every sentence of it is a question, how to answer one, a notice or a
// plain statement, and one of them clearly is a report. `asked`: a question stands before it, so lettered lines are its
// choices; `after`: a line that may be left off stands right over it, so a plain statement goes on with that; `landed`: it
// stands in the notice of a landing.
function isOwnWords(line, { asked = false, after = false, landed = false } = {}) {
  if (!/[\p{L}\p{N}]/u.test(line) || /^\W*(?:done|thanks|thank you)\W*$/i.test(line) || SUM_UP.test(line) || (asked && CHOICE.test(line))) return true;
  const said = unmarked(line.replace(/^\s*>\s?/, '').replace(BULLET, '')).replace(BULLET, '').replace(/\]\([^()\s]*\)/g, ']').trim();
  let clear = after, question = asked;
  for (const sentence of said.split(/(?<=[.!?]["'\u201d)\]]{0,2})\s+/)) {
    const words = sentence.replace(/[.!]\W*$/, '');
    if (isQuestion(sentence)) clear = question = true;
    else if (answersUs(sentence, question)) clear = true;
    else if (undoes(words)) clear ||= /^\W*(?:to undo|undo by revert)/i.test(words);
    else if (!isStatement(words, landed)) return false;
    else if (NOTICE.test(words)) clear = landed = true;
    else if (isClear(words)) clear = true;
    // What a landing changes may be told of anything; behind any other report a line goes on with it.
    else if (!clear || !(goesOn(words) || (landed && !gives(words) && !LIMITS.test(words)))) return false;
  }
  return clear;
}

// ---- headings ----

// What is still to be done, whoever does it.
const LEFT = /\bto (?:be|do|read|sign|pay|check|finish|fix|test|review|merge|run|close)\b|\bnot (?:yet )?(?:done|finished|closed)\b|\b(?:undone|left|owed)\b/i;
const FOR_THEM = new RegExp(String.raw`\b(?:by|for|from|on|to) you\b|\byours?\b|\byou (?:can|must|need|have|should|do)\b|\byou\W*$|\b(?:need(?:ed|s)?|asks?)\b|${LEFT.source}`, 'i');
// Work that a heading alone says is the controller's; "Tasks:" and "Checks:" may be anybody's.
const OVER_WORK = /\b(?:PRs?|pull requests|builds|builders?|reviews|reviewers?|lanes|slots|sessions|chats|trains?|CI)\b|(?<!\w)#\d+/i;
// What another heading stands over: 'question', 'mine' (the controller's own doings, "My next steps:"), 'report' ("Running
// now:"), or 'plain' for any other, whose lines may be the owner's ("On the phone:", "Still to be done by you:").
function headingKind(line) {
  const words = unmarked(line).replace(/[\s:]+$/, '');
  if (QUESTION_END.test(words) || /\bquestions?\b/i.test(words)) return 'question';
  if (WARNS.test(words) || VALUE.test(words) || FOR_THEM.test(words) || instructs(words) || /^\W*(?:after|once|when|as soon as|if|before|until)\b/i.test(words)) return 'plain';
  if (/\b(?:I|my|we|our|(?:next|new|other) controller)\b/i.test(words)) return 'mine';
  return HEADS.test(words) || OVER_WORK.test(words) ? 'report' : 'plain';
}
// A heading over what waits on the owner, in other words than "Needs you" ("Waiting on you", "Your steps", "What I need from
// you"). One of these is all it says, but for a few words in front, a time behind, and what stands in brackets or behind a
// mark; "My next steps", "What you get" and "Done for you" are none.
const COUNTED = String.raw`(?:(?:still|now|next|also|one|two|three|four|five|six|a|few|more|other|open|own|owner|first|last|final|(?:PR )?#?\d+) )*`;
const THINGS = '(?:steps?|turn|move|tasks?|actions?|action items?|to[- ]?dos?|part|jobs?|tests?|checks?|things?|items?|calls?|decisions?)';
// A few words in front that do not take it back, what stands still, and who it stands still for.
const WHAT = '(?:(?!(?:nothing|nobody|none|no|never|not|when|if|until|why|how)\\b)[\\p{L}\\d]+ ){0,5}?';
const [STILL, HELD] = ['(?:waits?|waiting|pending|blocked|stuck|on hold|awaiting)', '(?:held|paused|parked|stopped)'];
const OWNER = '(?:you|the owner|your \\p{L}+)';
const FOR_OWNER = [
  String.raw`${WHAT}(?:${STILL}(?: (?:on|for))?|${HELD} for) ${OWNER}`, String.raw`(?:${WHAT}(?:${STILL}|${HELD})|nothing \p{L}+) (?:until|till|unless) ${OWNER}(?: \S+){0,4}`,
  String.raw`${WHAT}only (?:you|the owner) can(?! see\b)(?: \p{L}+){1,4}`, String.raw`(?:your )?action (?:needed|required)`,
  String.raw`${COUNTED}your ${COUNTED}(?!decisions?\b)${THINGS}`, String.raw`(?:the )?owner(?:'s)? ${COUNTED}${THINGS}`,
  String.raw`(?:what(?: is|'s) )?${COUNTED}(?:${THINGS} )?(?:still |left |needed |owed |open |to be \p{L}+ )*(?:for|from|on|by|to) (?:you|the owner|your (?:side|plate|desk|end))(?: to (?!(?:know|see|read)\b)\p{L}+)?`,
  String.raw`${WHAT}needs? ${OWNER}`, String.raw`(?:what |${THINGS} )?(?:I|we) ${COUNTED}need (?:from you|of you|you to(?: do)?)`,
  String.raw`(?:what |${THINGS} )?you ${COUNTED}(?:need to|have to|must|should|can|do)(?: do)?`, String.raw`where (?:you are|your \p{L}+ is) (?:still )?needed`,
  '(?:please )?do (?:this|these)(?: please)?', 'over to you', 'up to you', '(?:still )?yours',
].map(shape => new RegExp(`^${shape}(?: (?:now|today|tonight|later|first|next|right now|from before|please|when you(?:'re| are) back))*$`, 'iu'));
const HEADING_MAX = 120;
function isForOwner(line) {
  const said = unmarked(line).slice(0, HEADING_MAX).replace(/[\u2018\u2019]/g, '\'').replace(/^[^\p{L}\p{N}]+/u, '').split(/[:([,;]|\s[-\u2013\u2014]\s/)[0].replace(/[^\p{L}\p{N}]+$/u, '').replace(/\s+/g, ' ');
  return FOR_OWNER.some(shape => shape.test(said));
}
// Whether a line that is not clearly the controller's own may be for the owner under a heading of that kind. A heading of
// the controller's own covers a line about its work; one that gives a value, needs something or is about anything else may
// still be the owner's ("**On hold:** the signature on the contract").
function mayAsk(line, kind) {
  const said = unmarked(line.replace(BULLET, ''));
  if (kind === 'nothing') return instructs(line);
  if (kind !== 'mine' && kind !== 'report') return true;
  if (!WORK.test(said) || gives(said) || VALUE.test(said) || needsThem(said) || lacks(said) || WARNS.test(said) || /^\W*you\b/i.test(said)) return true;
  return kind === 'mine' ? /\byou(?:r|rs)?\b/i.test(said) && instructs(said, BY_HAND) : sentences(line).some(sentence => ORDERS.test(sentence)) || instructs(said, BY_HAND);
}

// ---- what is Toolkit's own blank ----

// Whether words given as the owner's (or as why something of theirs is closed) are a blank Toolkit printed for them, such as
// "<the owner's words>": all of the text is blanks, one that asks for words or an answer is still in it, or it is that
// blank's text without its brackets, once or more with no other word. The failure this prevents: a printed command run as
// it stood saved Toolkit's own number as the owner's, with the blank as what they said (PR 2402 review, December 2026).
const BLANKS = /<[^<>]*>/g;
const ASKS_FOR_WORDS = /\b(?:words?|answers?|reply|said)\b/i;
// The blank's last words, or as much of them as a cut left ("the owner's answer, in their wo").
const LAST_WORDS = `(?:,? i${[...'n their words'].reduceRight((rest, letter) => `(?:${letter}${rest})?`, '')})?`;
const BLANK_TEXT = new RegExp(String.raw`\b(?:(?:the owner'?s|their|your)(?: own)? (?:words|answer|reply)${LAST_WORDS}(?: about (?:th\w+ )?\w+)?|(?:the )?(?:words|answer)|what (?:they|the owner) said(?: about th\w+(?: \w+)?)?${LAST_WORDS}|in their words)\b`, 'gi');
function isBlank(words) {
  const text = String(words ?? '').replace(/[\u2018\u2019\u02bc\u0060\u00b4\u2032]/g, '\'').normalize('NFKC').replace(/\s+/g, ' ').trim();
  const blanks = text.match(BLANKS) || [];
  if (blanks.length && !/[\p{L}\p{N}]/u.test(text.replace(BLANKS, ' '))) return true;
  return blanks.some(blank => ASKS_FOR_WORDS.test(blank)) || (/[\p{L}\p{N}]/u.test(text) && !/[\p{L}\p{N}]/u.test(text.replace(BLANK_TEXT, ' ')));
}

// Whether a part of a sentence on a piece of work stays with that work: it says what became of it, or names work, or points
// back. "and the invoice is due", "but the hall is dark" and "but James is ill" name something else.
const staysOnWork = text => goesOn(text) || (OUTCOME.test(text) && !NAMES_THING.test(text));
const orders = text => ORDERS.test(text);
const opens = text => OPENS.test(text);
const minds = text => DUTY.test(text);
const isLeft = text => LEFT.test(text);
// Whether a sentence is a plain statement, with nothing in it for the owner to do, answer or know by heart.
const tellsOnly = sentence => !sentence.includes('?') && isStatement(sentence.replace(/[.!]\W*$/, ''));

module.exports = Object.freeze({ headingKind, instructs, isAfterList, isBlank, isForOwner, isLeft, isOwnWords, mayAsk, minds, opens, orders, questionsOf, staysOnWork, tellsOnly, UNDONE, unmarked });
