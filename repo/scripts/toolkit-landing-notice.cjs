'use strict';

// The notice a controller posts once a pull request landed: what landed, what it changes and how to undo it. Read by the
// Needs you list (toolkit-needs-you-list.cjs), beside the general reader of a controller's own words
// (toolkit-own-words.cjs).
//
// The rule: a notice that says how to undo the landing goes silent unless something in it is for the owner to do. It is known
// by its shape, the landing at its start and the way back in it. What stands between tells what the landing changed, and
// that may be anything: a rule for every computer, something that is "no longer" so, a time a job runs. So it is read the
// other way round from a report: only what asks is looked for, and a sentence that does not start as a statement counts as
// asking. The failure this prevents: Toolkit asks for this notice after each landing, and 81 of 178 real ones were taken
// for words the owner had to act on, so the turn went back for nothing (#1808 rows 331 and 347).
//
// What asks: an order; what "you" or the owner must do or are waited for; a thing that must be done or is needed; a day or
// an hour; a code. A notice with no way back in it, and any other line, is judged by the general reader alone.
//
// Accepted gaps: a thing of the owner's told as what the landing changed ("The contract now needs a signature."), and, as
// everywhere, an order with no small word in it behind a comma ("Lamps now flicker, order bulbs.").

const { instructs, orders, parts, unmarked } = require('./toolkit-own-words.cjs');

// ---- the shape ----

// A landing at the start of a line, its links cut to their words, under a mark, a bullet or an emoji.
const LANDED = /^\W*(?:also )?(?:(?:task )?auto-merge\b[^.]{0,40}\blanded\b|(?:(?:merge )?trains?|PRs?|pull requests?)\b(?:[^.]|\.(?=\S)){0,160}\b(?:landed|merged)\b|(?:landed|merged)\b)/i;
// Every word a way back needs; with any other word in it the words are about something else ("Undo the setting first").
const BACK = /^\W*(?:(?:to|you can|you['\u2019]d|it can be|and|can be)\s+)*(?:undo(?:ne)?|revert(?:ing|ed)?)\b/i;
const BACK_WORDS = /\b(?:to|you(?:['\u2019]d)?|can|be|undo(?:es|ne)?|revert(?:s|ing|ed)?|the|that|this|it|its|them|both|each|either|all|by|with|an?|new|one|merges?|commits?|landing|trains?|PRs?|pull requests?|on|in|through|via|main|or|of|and|set|back|version|release|patch|own|X1)\b|https?:\/\/\S+|#?\b\d+\b|\b[0-9a-f]{7,40}\b/gi;
const isBack = words => (BACK.test(words) || /^\W*(?:and\s+)?reverting\b.*\bundoes\b/i.test(words)) && !/[\p{L}\p{N}]/u.test(words.replace(BACK_WORDS, ' '));
// Another way out, behind the way back in the same sentence ("to stop automatic landings, merge an Off switch").
const WAY_OUT = /^\W*to (?:stop|hold|keep|pause)\b[^,]{1,80},\s/i;

// What stands in quotes or backticks is what something shows or is called, not what the notice says, and "PR 9" and
// "Toolkit 3.1.0" are names: one word in their place.
const NAME = /\b(?:PRs?|pull requests?|Toolkit|tasks?|rows?|merge trains?|trains?|runbook|version)\s+#?\d[\d.]*(?:(?:,| and|, and)\s+#?\d[\d.]*)*(?!\w)/gi;
const shown = text => text.replace(/`[^`\n]{1,200}`|"[^"\n]{1,200}"|\u201c[^\u201d\n]{1,200}\u201d|\bNeeds you\b(?=\s+(?:heading|list|line|item))/g, 'X1').replace(NAME, name => (name.endsWith('.') ? 'X1.' : 'X1'));
const linkless = text => unmarked(text).replace(/\s+/g, ' ').replace(/\]\([^()\s]*\)/g, ']').replace(/\[([^[\]]*)\]/g, '$1');
const sentencesOf = text => text.split(/(?<=[.!?][)\]]?)\s+/).filter(sentence => /[\p{L}\p{N}]/u.test(sentence));
// A sentence as its clauses, { text, remark }: what stands in brackets is one of its own, a `remark`.
const clausesOf = sentence => [{ text: sentence.replace(/\s*\([^()]*\)/g, ''), remark: false }, ...[...sentence.matchAll(/\(([^()]*)\)/g)].map(([, inside]) => ({ text: inside, remark: true }))]
  .flatMap(({ text, remark }) => text.split(/:\s+|;\s+|,\s+(?:and\s+|but\s+)?(?:so|then|now)\s+|\s+and\s+(?:then|now)\s+|\s+[-\u2013\u2014]\s+/).map(part => ({ text: part, remark })));
// A clause without its way back, which may stand behind something else ("and you can undo it by reverting that merge").
const withoutBack = clause => (isBack(clause) ? '' : clause.split(/,\s+(?=(?:and|but|so|which|to)\b)/).filter(piece => !isBack(piece)).join(', '));
const hasBack = text => sentencesOf(text).some(sentence => clausesOf(sentence).some(clause => withoutBack(clause.text) !== clause.text));

// ---- what asks ----

const NOT = String.raw`(?:no longer|not|never|don['\u2019]?t|won['\u2019]?t|didn['\u2019]?t|needn['\u2019]?t|nothing)`;
const YOU_MUST = new RegExp(String.raw`\b(?:you(?:['\u2019](?:ll|re|ve))?|the owner)\b(?:(?!\b${NOT}\b)[^,.;:]){0,24}\b(?:must|needs?|has to|have to|should|ought to|are to|owes?)\b`, 'i');
// What waits on them. "When you save" is how it works from now on, and so is "asks before you leave"; "nothing changes
// before you restart it" waits, as does what they get only once they did something ("you see it after you restart it").
const WAITS_ON = new RegExp(String.raw`\b(?:once|until|till|unless) you\b(?!\s+(?:next|reply|answer|send|say|come|open|approve|merge|test)\b)|\b(?:only|nothing|${NOT})\b[^,.;:]{0,60}\b(?:before|after|when|if) you\b|\byou\b[^,.;:]{1,60}\b(?:after|when|if) you\b|\b(?:after|when|if) you (?:restart|reload|reopen|reinstall|reboot|reconnect|update)\b|\bup to you\b|\bfor you to\b(?!\s+(?:test|see)\b)|\b(?:waits? (?:on|for)|needs?|until|once|up to) the owner\b(?!['\u2019])`, 'i');
// What must be done, or be somewhere: the owner's unless it is what a copy, an app or a piece of work does by itself.
const MODAL = /\b(?:must|needs? to|has to|have to|should|(?:is|are) to)\b/i;
const DONE_TO = /^\W*(?:now |first |also |then |only |still )?be (?:\p{L}+ed|sent|done|kept|put|shut|set|paid|read|held|brought|bought|left|given|taken|made|written|signed|shown|told|seen|cut|sold|lent|hung|thrown|rung)\b/iu;
const NOT_NOW = new RegExp(String.raw`\b${NOT}\s*$`, 'i');
const BY_ITSELF = /\b(?:cop(?:y|ies)|versions?|toolkit|tooling|apps?|plugins?|pages?|scripts?|jobs?|PRs?|pull requests?|builds?|reviews?|tests?|checks?|CI|merges?|merge OK|branch(?:es)?|trains?|releases?|runs?|X1)\b/i;
function mustBeDone(clause) {
  const modal = MODAL.exec(clause);
  if (!modal || NOT_NOW.test(clause.slice(0, modal.index))) return false;
  return DONE_TO.test(clause.slice(modal.index + modal[0].length)) || !BY_ITSELF.test(clause.slice(0, modal.index));
}
const DEADLINE = /\b(?:not before|expires?|tomorrow|tonight|noon|midnight|(?:mon|tues|wednes|thurs|fri|satur|sun)day|\d{1,2}(?::\d\d)? ?[ap]m)\b/i;
// What is needed, but for what now is, or no longer is (that is the change), and "a job it waits for did not pass".
const CHANGED_NEED = /\b(?:now|no longer|not|never|also|only|n['\u2019]t)\s+(?:needs?|requires?|wants?|expects?|wait(?:s|ing)?)\b|\bwaits? (?:for|on)\s+(?:is|was|did|does|has|had|can|will)(?:n['\u2019]t)?\b/i;
// What is needed of them from now on ("The plumber now needs a key from you").
function needsYouNow(clause) {
  const now = /\b(?:now|also|only)\s+(?:needs?|requires?|wants?|expects?|wait(?:s|ing)?)\b/i.exec(clause);
  return now !== null && /\byou(?:rs?)?\b/i.test(clause.slice(now.index));
}
// A code, a room, an address. A commit is none, and what moved "from 3 to 5" is the change.
const FROM_TO = /\b(?:from\b[^,;:]*\bto|\d to)\s+\S+\W*$/i;
const CODE = /\b(?:password|passcode|pin|code)\s+(?:(?:is|was)\s+(?:now\s+)?(?!(?:asked|needed|checked|shown|hidden|kept|not|no|only|the|an?)\b)|changed to\s+)["'`]?\w|\b(?:is|are|was|to)\s+(?:now\s+)?\+?\d(?: ?\d){3,}\W*$/i;
const givesValue = clause => { const text = clause.replace(/\b(?=\d*[a-f])[0-9a-f]{7,40}\b/gi, ' '); return CODE.test(text) || (parts.gives(text) && !FROM_TO.test(text)); };
// What the owner is told of themselves without being asked: what they see now, or need not do.
const YOU_START = /^\W*(?:and\s+|but\s+)?you\b/i;
const YOU_SEE = new RegExp(String.raw`^\W*(?:and\s+|but\s+)?you(?:['\u2019](?:ll|ve))?\s+(?:can |will )?(?:now|also|still|again|${NOT}|see|get|keep|have|\p{L}+ed)\b`, 'iu');

// ---- whether a clause starts as a statement ----

// Its condition or place in front of a comma ("On a phone, ...") and a lone "only" aside.
const FRONT = /^\W*(?:(?:and|but|so|also|meanwhile)\s+)?(?:(?:when(?:ever)?|if|once|while|where|after|before|until|as soon as|in|on|at|since|for|with|without|under|during|from|by)\b[^,]{0,160},\s+(?:and\s+)?)?(?:only\s+)?/i;
// A verb with a subject in front of it: "now asks", "is", "will". What is "no longer used" or "now needed" only names a thing.
const FINITE = String.raw`(?:(?:now|no longer|also|still|never|always)\s+(?!(?:as|this|is|its|us|yours|less)\b)\p{Ll}+s\b|(?:is|was|has|will|won['\u2019]t|can(?:not|['\u2019]t)?|works?)\b)`;
const SMALL = 'so|and|or|if|that|because|until|when|before|after|to|once|as|from|at|in|on|for|with|by|please|too|via|through|while|instead|who|which|of|into|onto|off|out|over|under|near|behind|beside|up|down|back|along|around';
const NAMED = [
  // What the owner need not do any more.
  String.raw`[Yy]ou\s+(?:no longer|(?:do|will) not|(?:don|won)['\u2019]?t)\s+(?:need|have)\s+to\b`,
  // One name ("Logout now asks", "Save works"), or several ("Save, Print and Share work").
  String.raw`\p{L}[\p{L}\p{N}'\u2019-]*(?:\s+\p{Lu}\p{L}*){0,3}\s+${FINITE}`,
  String.raw`(?:\p{Lu}\p{L}*,\s+){1,6}(?:\p{Lu}\p{L}*,?\s+)?and\s+\p{Lu}\p{L}*\s+(?!(?:the|an?|your|it|them|all|both|this|that|these|those)\b)\p{Ll}`,
  // A few words with no joint between them, then what they do now ("Floor lines now state", "Browser checks can now fail").
  String.raw`(?:(?!(?:${SMALL})\b)[\p{L}\p{N}'\u2019-]+\s+(?:of\s+|(?:for|on|in|with)\s+(?=(?:X1|every|each|all|any)\b))?){1,8}(?:must|(?:can\s+)?(?:now|no longer))\s+(?!(?:${SMALL})\b|\p{L}+(?:ed|en)\b)\p{Ll}+`,
  // Two words, the second in the plural, and what they do ("Plugin users get", "Database tests check the schema").
  String.raw`\p{L}[\p{L}-]*\s+\p{L}+s\s+(?:(?:get|see|have|can|will|work|stay|keep)\b|(?!(?:${SMALL})\b)\p{Ll}+\s+(?:the|an?|its|their|no|every|each)\b)`,
].map(source => new RegExp(String.raw`^\W*(?:${source})`, 'u'));
const FRONT_THEN = new RegExp(String.raw`^\W*(?:in|on|at|for|with|under|during)\b[^,]{1,80}?\b(?:(?:it|they)\s+(?:can|is|are|will|has|have|no longer)|the\s+\p{L}+(?:\s+\p{L}+)?\s+${FINITE})`, 'iu');
const NAME_BEHIND = /^\p{Lu}[\p{L}\p{N}]*(?:\s+\p{Ll}+s\b|,?\s+and\s)/u;
// The rest of a clause behind its front, and whether a subject stands there that is no order: a name in capitals behind a
// comma ("On a phone, Save works"), or one of the forms above.
function readStart(clause) {
  const front = FRONT.exec(clause)[0];
  const rest = clause.slice(front.length);
  return { rest, named: (/,\s+(?:and\s+)?$/.test(front) && NAME_BEHIND.test(rest)) || FRONT_THEN.test(clause) || NAMED.some(form => form.test(rest)) };
}
const opens = rest => parts.opens(rest) || /^\W*(?:your|which|who|where|X1)\b/i.test(rest);
// The notice's own label for what changes ("Effect: floor lines read better").
const EFFECT = /^\W*(?:effects?|what changes|what it does|changes?|result)\W*$/i;
// What others do, told behind what it changes ("Rows move when staff copy a line"), and more of that list ("move a line or
// change it"). A condition that opens its piece ("if it stays off") or tells how a thing is waits for what to do.
// "A line that staff put back" is no whole sentence yet, so what follows it is none either.
const NO_ACT = String.raw`(?:are|were|have|had|can|will|must|do)\b|\p{L}*(?:s|ed)\b`;
const OTHERS_DO = new RegExp(String.raw`(?<!^\W*(?:(?:and|but|or|so|then|even)\s+)?)\b(?:when(?:ever)?|if)\s+(?!you\b)\p{L}+\s+(?!${NO_ACT})\p{L}+\s+\p{L}|^\W*(?:an?|any|each|every)\s+\p{L}+\s+that\s+(?!you\b)\p{L}+(?:\s+(?!${NO_ACT})\p{L}+){1,2}\W*$`, 'iu');
const LISTED = /^\W*(?:\p{L}+\s+){1,4}or\s+\p{Ll}/u;

// Whether a clause asks the owner for something, or gives them what they may need. `named`: it stands where the landing or
// its effect is named, so it may be a name alone.
function asks(clause, named) {
  if (!/[\p{L}\p{N}]/u.test(clause)) return false;
  const start = readStart(clause);
  const [first, ...more] = start.rest.split(/,\s+(?:(?:and|but|or)\s+)?/);
  const pieces = start.named ? [] : [first];
  let listing = OTHERS_DO.test(first);
  for (const piece of more) {
    if (!listing || !LISTED.test(piece)) pieces.push(piece);
    listing ||= OTHERS_DO.test(piece);
  }
  if (pieces.some(piece => !/^\W*(?:the|these|those|your|through)\b/i.test(piece) && !readStart(piece).named && (instructs(piece) || orders(piece)))) return true;
  if (clause.split(/,\s+/).some(piece => YOU_START.test(piece) && !YOU_SEE.test(piece))) return true;
  if (parts.warns(clause) || givesValue(clause) || parts.needsYours(clause) || YOU_MUST.test(clause) || WAITS_ON.test(clause) || mustBeDone(clause)) return true;
  if (DEADLINE.test(clause) && !BY_ITSELF.test(clause)) return true;
  if (needsYouNow(clause) || (parts.lacks(clause) && !CHANGED_NEED.test(clause))) return true;
  return !(named || start.named || opens(start.rest));
}

// Whether a line of a notice holds something for the owner. `first`: the landing is named in its first sentence.
function holdsAsk(line, first) {
  const said = shown(linkless(line.replace(/^\s*(?:[-*+]|>)\s+/, '')));
  return sentencesOf(said).some((sentence, at) => {
    let back = false, effect = false;
    const clauses = clausesOf(sentence);
    return clauses.some(({ text, remark }, index) => {
      const left = withoutBack(text);
      if (left !== text) back = true;
      else if (back && WAY_OUT.test(text)) return false;
      const label = index === 0 && clauses.length > 1 && sentence.includes(`${text}:`) && text.split(/\s+/).length <= 6;
      const named = remark || label || (first && at === 0) || effect;
      effect = index === 0 && EFFECT.test(text);
      return !effect && asks(left.replace(/[.!]\W*$/, ''), named);
    });
  });
}

const startsAsLanded = line => LANDED.test(linkless(line));
const startsAsWayBack = line => hasBack(sentencesOf(shown(linkless(line)))[0] ?? '');

// The lines of a landing notice with its way back that hold something for the owner; null when they are no such notice.
function noticeAsks(lines) {
  if (!lines.length || !startsAsLanded(lines[0]) || !lines.some(line => hasBack(shown(linkless(line))))) return null;
  return lines.filter((line, at) => holdsAsk(line, at === 0));
}

module.exports = Object.freeze({ noticeAsks, startsAsLanded, startsAsWayBack });
