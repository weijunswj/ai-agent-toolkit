'use strict';

// Whether an item of a controller's Needs you list asks for a step programme state holds already (a test, a decision, a
// merge OK or an OK to close; programme-owner-steps.cjs). Such a step lives in programme state alone, so its item is not
// kept as a step of the list's own (toolkit-owner-steps.cjs). The failure this prevents: a merge shown to the owner twice,
// and its copy still there after the merge landed (PR 2353 review, December 2026).
//
// An item is that step by its exact title (heldTitle), or in plain words that name the same pull request or task and ask
// for the same thing and nothing else. Every other item is a step of its own: one that names another number or another
// repository, asks for more, or only mentions the pull request ("Sign in so that PR 9 can deploy", "Merge conflict on
// PR 9", "Test account for #7"). Unsure, it is its own: shown twice is closed by hand, not kept is lost.

const TITLES = Object.freeze({ uat: 'Test', decision: 'Decide', merge: 'Merge OK', close_ok: 'Close' });
const kindOf = held => (held.merge ? 'merge' : held.kind);
const heldTitle = held => `${TITLES[kindOf(held)]} #${held.issue}`;

// How each kind is asked for, read from the first word that is not a small one. A word pair that means another thing
// ("test account", "merge conflict", "call the bank") is none.
const ASKS = Object.freeze({
  uat: /^(?:test|testing|try|trying|uat)\b(?! again\b)(?! (?:accounts?|keys?|cards?|users?|data|phone|device|server|environment|tokens?|passwords?|machine|e?mail|numbers?|store)(?:$| (?:for|on|of|in|to|from|about|needed)\b))/i,
  decision: /^(?:decide|decision|choose|choice)\b(?!.*\b(?:password|account)\b)|^pick (?:an?|the|one|between|which|from|how|what)\b(?!.*\b(?:password|account)\b)|^(?:call|answer)(?: (?:on|for|to|needed|owed))*$/i,
  merge: /^(?:merge|merging|land|landing)\b(?! (?:conflicts?|queue|rights?|settings?|access|method|rules?|page)\b)/i,
  close_ok: /^(?:close|closing)(?:$| ?\(| (?:it|this|that|out|now|as|on)\b|(?: [\w-]{1,40}){0,6} (?:task|issue|ticket|item|one|child)\b)/i,
});
// A short name for it ("The installer test"), and what is asked of a thing the title only names ("The installer: try it").
const NAMES = Object.freeze({ uat: /\b(?:test|uat)$/i, decision: /\b(?:decision|choice)$/i, merge: /\bmerge$/i, close_ok: /\bclose$/i });
const OF_IT = /^\w+(?:$| (?:it|this|that|one|them|on|now|in|when|or|between|which)\b)/i;
const NAMED_THING = /^\W*(?:the|an?|your|its?)\b/i;
// Another thing the owner is asked to do, at the start of a clause, or anywhere.
const OTHER_ASK = /^(?:sign (?:in|up)|log ?in|install|update|upgrade|pay|rotate|add|create|turn (?:on|off)|enable|disable|buy|renew|grant|allow|trust|restart|unlock|send|upload|download|delete|remove|set|change|run|paste)\b/i;
const SIGN_IN = /\b(?:sign|log) (?:in|into|up)\b/i;
const ELSEWHERE = /\b(?:PRs|pull requests|tasks|issues|repo|repos|repository|repositories)\b/i;

// The numbers a text names: a link or owner/name#9, "PR 9", "task 7", "#7".
const NUMBERS = /(?:https?:\/\/(?:www\.)?github\.com\/)?\b([\w.-]{1,100}\/[\w.-]{1,100})(?:#|\/(pull|issues)\/)(\d{1,7})\b|(?:\b(PR|pull request|task|issue)[ \t]*#?|#)(\d{1,7})\b/gi;
const numbersIn = text => [...text.matchAll(NUMBERS)].map(([, repository, path, there, word, here]) => ({ repository, number: Number(there ?? here), of: /^p/i.test(path ?? word ?? '') ? 'pr' : path || word ? 'issue' : null }));
const bare = text => text.replace(NUMBERS, ' ').replace(/\(\s*\)/g, ' ').replace(/[ \t]+/g, ' ');

const LEAD_IN = /^(?:please|your|the|a|an|new|is|needs?|waits?|ready|owed|to|for|on|of|give|say|tap|type|click|press|reply|it|with|also|now|first)\b[\s:,-]*/i;
const APPROVES = /^(?:ok(?:ay)?|yes|approv(?:e|al)|go[ -]ahead|confirm)\b[\s:,-]*/i;
// What a clause asks, its small words at the start taken off: { words, approves }.
function askOf(text) {
  let words = text.replace(/[\s"'`*()[\].:;,!-]+$/, '').replace(/^[\s"'`*()[\].:;,!-]+/, '');
  let approves = false;
  for (;;) {
    const shorter = words.replace(LEAD_IN, '').replace(APPROVES, () => { approves = true; return ''; });
    if (shorter === words) return { words, approves };
    words = shorter;
  }
}
const clausesOf = text => text.split(/[.;:,]\s|\b(?:and|then|after|before|once|until|first)\b|&|\+/i);

// Whether a title asks for the kind: true, false, or null when it only names the thing, and what follows it asks.
function titleAsks(title, kind) {
  const { words, approves } = askOf(title);
  if (ASKS[kind].test(words)) return true;
  if (!words) return approves && kind !== 'uat' ? true : null;
  if (!NAMED_THING.test(title)) return false;
  return (NAMES[kind].test(words) && words.split(' ').length <= 5 && !/\b(?:for|so|to|in|from|of|not|no)\b/i.test(words)) || null;
}

function isHeld({ title, step }, held, repository) {
  if (new RegExp(`^${heldTitle(held)}(?: \\(PR #\\d+\\))?$`, 'i').test(title)) return true;
  const kind = kindOf(held);
  const body = step.startsWith(title) ? step.slice(title.length) : '';
  const inTitle = numbersIn(title);
  const named = inTitle.length ? inTitle : numbersIn(body).slice(0, 1);
  const theirs = ({ repository: other, number, of }) => (!other || other.toLowerCase() === repository.toLowerCase())
    && ((of !== 'issue' && number === held.pr) || (of !== 'pr' && number === held.issue));
  const [ask, rest] = [bare(title).trim(), bare(body)];
  if (!named.length || !named.every(theirs) || ELSEWHERE.test(ask)) return false;
  // A test may ask for anything as part of it; the others are one tap or one answer.
  if (kind !== 'uat' && SIGN_IN.test(`${ask} ${rest}`)) return false;
  const clauses = [...clausesOf(ask), ...(kind === 'uat' ? [] : clausesOf(rest))];
  const more = clauses.some((clause, at) => {
    const { words } = askOf(clause);
    if (!words || NAMED_THING.test(clause)) return false;
    return OTHER_ASK.test(words) || (at > 0 && (kind === 'uat' || (kind !== 'decision' && Object.keys(ASKS).some(other => other !== kind && ASKS[other].test(words)))));
  });
  if (more) return false;
  const asks = titleAsks(ask, kind);
  if (asks !== null) return asks;
  const { words } = askOf(clausesOf(rest).find(clause => askOf(clause).words) ?? '');
  // "PR 9: tap Merge" asks for it however it goes on; behind a thing's name it must ask it of that thing.
  return ASKS[kind].test(words) && (!askOf(ask).words || OF_IT.test(words));
}

// Whether an item, or a step kept before ({ title, step }), is one of `held`, the steps programme state holds for
// `repository` ("owner/name").
const heldAs = (item, held, repository = '') => (Array.isArray(held) ? held : []).some(entry => isHeld(item, entry, repository));

module.exports = Object.freeze({ heldAs, heldTitle });
