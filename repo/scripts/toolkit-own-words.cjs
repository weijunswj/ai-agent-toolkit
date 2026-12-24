'use strict';

// Whether a controller's words around a **Needs you:** list are clearly its own, so that they may be left off the
// owner's steps with nobody told. Read by the list (toolkit-needs-you-list.cjs) and the steps kept from it
// (toolkit-owner-steps.cjs).
//
// The rule: words go silent only when they clearly are a report, a question, the notice of a landing or the sum-up.
// Everything else is the owner's until the controller says otherwise, so it is kept or named. The failure this
// prevents: the check looked for verbs that ask, and "Order a second SIM card", "The code is 4471." and "Not before
// Friday" were on no list of verbs, so they vanished (PR 2360 review, December 2026). What may ask has no end; how a
// report reads does.
//
// A report is judged by the sentence: it opens with what the controller works on or with the controller, says what became
// of it, and holds no order, no condition for the owner and no value they may need. Unsure, it is no report.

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
const NEEDS_THEM = /\b(?:I|we)\b[^.;:]{0,20}\b(?:need|want|ask|expect|can['\u2019]?t|cannot|rely)\b[^.;:]*\byou(?:r|rs)?\b|\bfor you to\b|\bfrom you\b|\bby you\b|\byou['\u2019]?(?:ll)? (?:must|need|have to|should|still)\b|\bneeds? you(?:r|rs)?\b(?!\s+(?:next|answers?|test))|\bwait(?:s|ing)? (?:for|on) your\b(?!\s+(?:next|answers?|reply|replies|messages?|decisions?|pick|tap|ok|yes|tests?|batched|release|merge)\b)|\bup to you\b|\b(?:once|until|till|when|unless|before) you\b(?!\s+(?:next|reply|answer|send|say|come|open)\b)|\b(?:on|by|from|for|needs?|until|once) the owner\b/i;
// What the owner must know or mind: a duty, a time, a warning, or a value.
const DUTY = /\b(?:must|needs? to|has to|have to|should|never|not before|careful|be sure|make sure|remember|mind|by hand|yourself|personally|expires?|tomorrow|always|(?:mon|tues|wednes|thurs|fri|satur|sun)day|\d{1,2}(?::\d\d)? ?[ap]m)\b/i;
const VALUE = /\b(?:password|passcode|pin|usernames?|user name|accounts?|licen[cs]es?|address|phone|computer|(?<!merge[ -])card|e-?mail)\b|[\w.+-]{1,64}@[\w-]{1,63}\.\w|(?<![#\w./-]|PRs? |train |task |and |, )\d{4,}(?![\w/-])|\b\d{1,3}(?:\.\d{1,3}){3}\b|(?<![\w./@-])(?!github\.com|(?:[\w-]{1,63}\.){0,6}(?:cjs|js|md|json|yml|py))(?:[\w-]{1,63}\.){1,6}(?:com|net|org|io|dev|app|test|sg|co|me)\b/i;
const WARNS = /^\W*(?:note|careful|important|warning|tip|heads[ -]up|reminder|remember|optional|caution|attention)\b/i;
// How a statement opens, and never an order: with a subject, or with what became of one.
const OPENS = new RegExp(String.raw`^\W*(?:(?:meanwhile|so far|for now|right now|now|still|also|and|but|so|then|since then|after that|either|again)\b[\s,:]*)*(?:(?:in|on|at|after|since|for|with|under|during|from) [^,]{1,60},\s+)?(?:(?:the|a|an|this|that|these|those|its?|it['\u2019]s|they|their|there|my|our|your\s+(?:#\d+\s+)?(?:answers?|decisions?|yes|picks?|tap|messages?)|all|both|each|every|everything|some|one|two|three|four|five|six|seven|eight|nine|ten|no|none|nothing|other|another|any|old(?:er)?|newer|(?:new|free|further|more)\s+(?!the\b|a\b|your\b|it\b)\p{L}+|staff|I|we|PR['\u2019]?s?|CI|[A-Z]\d{1,2}[a-z]?|gate work|merge trains?|build slots?|toolkit|main|reviews|builds|tests|checks|slots|lanes?|rows|runs|trains?|chats?|sessions?|tasks?|findings|builders?|reviewers?)(?!\p{L})|(?:I|we|they|it|you)['\u2019]|\p{L}+(?:ed|ing)\b(?!\s+(?:the\b|your\b))|(?!always|perhaps|besides|unless|press|discuss|cross|pass|address|process|access|express)\p{L}+s\b|wait (?:for|on) (?:#|PR|your (?:next|answers))|(?:held|built|done|green|ready|ran|unfinished|on hold|under review|in review|${REF})(?!\p{L}))`, 'iu');
// A noun, though it may start as an order does ("Run 3 of the tests is green.", "Review of PR 9", "Open pull requests").
const NOUN = /^\W*(?:run|check|test|build|review|close|update|change|release|merge|plan)s?\s+#?\d+(?:\s+(?:of|on|for)\s+[^,.;:]{1,40}?)?\s+(?:is|are|was|were|has|have|passed|failed|landed|finished|started)\b|^\W*(?!dispose|think|beware|remind|hear)\p{L}+ of\b|^\W*open (?:questions|pull requests|PRs|issues|items|findings|tasks|rows|work|builds|reviews)\b|^\W*test runs?\b/iu;
// A label in front of a report ("Update: PR 9 passed", "Change since yesterday: two rows closed").
const LABEL = /^\W*(?:updates?|changes?|status|news|progress|results?|report|fyi|background|next|meanwhile|so far)(?:\s+(?:since|from|for|of|in)\b[^:]{0,40})?\W*$/i;
const UNDO = /^\W*(?:to undo\b|undo\b|revert(?:ing)?\b)/i;
const WHEN = /(?:^\W*|\s+)(?:once|when|until|till|before|after|if|unless|as soon as|so that)\b[^,;:]*?(?=$|[,;:]|\s(?:I|we)(?!\p{L}))/giu;
const main = clause => clause.replace(WHEN, ' ').trim();

const CAN_ASK = new RegExp(CAN_YOU, 'i');
const isQuestion = sentence => QUESTION_END.test(sentence) && !CAN_ASK.test(sentence) && !/,\s*(?:ok|okay|right|yes|please)\W*$/i.test(sentence);
// How to answer a question ('Reply "1A".').
const TO_ANSWER = /^(?!.*["\u201d]\s+(?:to|when|at|on|in)\s+(?!question))\W*(?:reply|answer|say)\b[^.;:]{0,40}(?:["\u201c\`']|\b\d{0,2}[A-H]\b)/i;
const CHOICE = /^\s*(?:[-*+][ \t]+)?(?:\*\*)?[(]?[A-H][.):][ \t*]/;
const SUM_UP = /^\W*eli5\W{0,4}[:\u2013\u2014-]/i;
// The one-line notice of a pull request that landed.
const NOTICE = /^\W*(?:(?:task )?auto-merge\b[^.]{0,40}\blanded\b|(?:(?:merge )?trains?|PRs?|pull requests?)\b[^.]{0,80}\b(?:landed|merged)\b|landed\b|merged\b)/i;
const isAfterList = line => SUM_UP.test(line) || NOTICE.test(line);

// Whether a clause is a statement that holds nothing for the owner to do, mind or know.
function states(clause) {
  const said = main(clause);
  if (/^\W*(?:do not|don['\u2019]t)\b/i.test(said)) return false;
  if (!/[\p{L}\p{N}]/u.test(said)) return !/[\p{L}\p{N}]/u.test(clause);
  if (WARNS.test(said) || VALUE.test(clause) || NEEDS_THEM.test(clause)) return false;
  if (OWN.test(said) || THEY_DID.test(said)) return true;
  if (NOUN.test(said)) return !DUTY.test(said);
  return OPENS.test(said) && !instructs(said) && (!DUTY.test(said) || WORK.test(said.split(DUTY)[0]));
}
// A sentence as its clauses, each of which may be an order of its own ("..., so order the card").
const clausesOf = sentence => sentence.split(/:\s+|;\s+|,\s+(?:(?:and|but)\s+)?(?:so|then|now)\s+|\s+and\s+(?:then|now)\s+|\s+[-\u2013\u2014]\s+/);
// What the notice says of what landed, which may be a name alone; "order the card" is none.
const ORDERS = /^\W*(?:(?:and|but|so|then|now|please|also|just)\s+)*(?!(?:its?|an?|all|both|and|but|so|or|then|now|please|also|just|because|since|while|which|that|this|who|where|when|if|with|without|for|from|to|in|into|on|at|by|of|as|than|only|once|until|till|after|before|under|over|about|like|per|plus|not|no|I|we|they|you|one|two|is|are|was|were|has|have|had|will|can|may|would|could|made|took|gave|put|kept|held|built|sent|left|read|than|though|although|unless|whether|how|what|why|did|does|do|let|lets|give|gives|get)\b)\p{L}+(?<!s|ed|ing) (?:the|an?|your|all|both|this|that|these|those|any|it|them|one|two|\d+)\b/iu;
const names = clause => !ORDERS.test(clause) && !instructs(clause) && !WARNS.test(clause) && !VALUE.test(clause) && !NEEDS_THEM.test(clause) && !DUTY.test(clause);
// Whether a clause that stands behind a comma or in brackets is an order ("I merged it, sign in again").
const ordersToo = sentence => sentence.split(/,\s+(?:(?:and|but|or)\s+)?|\s*[()]\s*/).slice(1).some(clause => (instructs(clause) && !NOUN.test(clause)) || ORDERS.test(clause) || (/^\W*you\b/i.test(clause) && !THEY_DID.test(clause)));
const isLabel = lead => LABEL.test(lead) || ((NOUN.test(lead) || !instructs(lead)) && !WARNS.test(lead) && !VALUE.test(lead) && (NOUN.test(lead) || OPENS.test(lead) || NOTICE.test(lead) || BECAME.test(lead)));
function isStatement(sentence) {
  if (ordersToo(sentence)) return false;
  const clauses = clausesOf(sentence);
  const labelled = /^[^:]*:\s/.test(sentence);
  if (NOTICE.test(clauses[0])) return clauses.slice(1).every(clause => UNDO.test(clause) || states(clause) || names(clause));
  return clauses.every((clause, at) => (at === 0 && labelled ? isLabel(clause) || states(clause) : UNDO.test(clause) || states(clause)));
}
// All of the work at once ("Nothing else is running.").
const THE_REST = /^\W*(?:nothing|everything|both|all|they|the (?:rest|others?))\b.*\b(?:running|landed|merged|queued|green|in review|parked)\b/i;
const isClear = sentence => { const said = main(sentence); return OWN.test(said) || THEY_DID.test(said) || THE_REST.test(said) || (WORK_ITSELF.test(said) && BECAME.test(said)); };

// Whether a line may be left off with nobody told: every sentence of it is a question, how to answer one, a notice or a
// plain statement, and one of them clearly is a report. `asked`: a question stands before it, so lettered lines are its
// choices; `after`: a line that may be left off stands right over it, so a plain statement goes on with that.
function isOwnWords(line, { asked = false, after = false } = {}) {
  if (!/[\p{L}\p{N}]/u.test(line) || /^\W*(?:done|thanks|thank you)\W*$/i.test(line) || SUM_UP.test(line) || (asked && CHOICE.test(line))) return true;
  const said = unmarked(line.replace(/^\s*>\s?/, '').replace(BULLET, '')).replace(/\]\([^()\s]*\)/g, ']').trim();
  let clear = after;
  for (const sentence of said.split(/(?<=[.!?]["'\u201d)\]]{0,2})\s+/)) {
    const words = sentence.replace(/[.!]\W*$/, '');
    if (isQuestion(sentence) || (!CAN_ASK.test(sentence) && TO_ANSWER.test(sentence))) clear = true;
    else if (UNDO.test(words)) continue;
    else if (!isStatement(words)) return false;
    else clear ||= isClear(words) || NOTICE.test(words);
  }
  return clear;
}

// ---- headings ----

const FOR_THEM = /\b(?:by|for|from|on|to) you\b|\byours?\b|\byou (?:can|must|need|have|should|do)\b|\bto (?:be|do|read|sign|pay|check|finish|fix|test|review|merge|run|close)\b|\bnot (?:yet )?(?:done|finished|closed)\b|\byou\W*$|\b(?:undone|left|owed|need(?:ed|s)?|asks?)\b/i;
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
// Whether a line that is not clearly the controller's own may be for the owner under a heading of that kind.
function mayAsk(line, kind) {
  if (kind === 'mine') return NEEDS_THEM.test(line) || /^\W*you\b/i.test(line.replace(BULLET, '')) || (/\byou(?:r|rs)?\b/i.test(line) && instructs(line, BY_HAND));
  if (kind === 'report') return NEEDS_THEM.test(line) || WARNS.test(line.replace(BULLET, '')) || /^\W*you\b/i.test(line.replace(BULLET, '')) || ORDERS.test(line.replace(BULLET, '')) || instructs(line, BY_HAND);
  if (kind === 'nothing') return instructs(line);
  return true;
}

module.exports = Object.freeze({ headingKind, instructs, isAfterList, isOwnWords, mayAsk, unmarked });
