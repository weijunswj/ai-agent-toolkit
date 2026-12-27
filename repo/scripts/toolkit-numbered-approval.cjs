'use strict';

// A typed merge line with a list number in front of it ("1. merge 2391"), and the item that number stands for on the
// newest Needs you list the chat showed. The merge hold records such a line (toolkit-merge-hold.cjs recordPromptNote).
//
// The failure this prevents: the owner answered a numbered Needs you list in one message, "1. merge 2391" first, and the
// merge was not recorded, with nobody told (26 December 2026).
//
// The number adds conditions and takes none away: the line counts as the bare one does, and only where that item is the
// merge of that very pull request and the whole message is short answers to that list, each by its number. Anything else in
// the message, a number that stands for anything else or is used twice, and a newest list that cannot be read record
// nothing, and the chat is told which. The failure that prevents: a plan the owner pasted to ask about it ("Your plan says",
// "1. Merge PR 5", "2. Start the next build") approved the merge. A wrong refusal costs the owner one card.

const { shapedStep } = require('./toolkit-owner-steps.cjs');
const { heldAs } = require('./toolkit-owner-held-steps.cjs');
const { needsYouLists, unreadHeadings } = require('./toolkit-needs-you-list.cjs');
const { headIn } = require('./toolkit-needs-you-merge.cjs');
const { mergesNamed } = require('./toolkit-typed-approval.cjs');
const { entriesBack } = require('./toolkit-transcript-tail.cjs');

const LOOK_BYTES = 64 * 1024 * 1024;
const LOOK_MS = 5000;

const WHY = Object.freeze({
  none: () => 'this chat has shown no Needs you list',
  late: () => 'this computer ran out of time looking for the newest Needs you list of this chat',
  unread: () => 'the newest Needs you list of this chat could not be read',
  mixed: () => 'not every line of the message is a short answer to the newest Needs you list of this chat',
  twice: number => `the message uses the number ${number} more than once`,
  nowhere: () => 'this folder has no GitHub repository, so the bare number names none',
  other: (number, name) => `item ${number} of the newest Needs you list of this chat is not the merge of ${name}`,
});

const sameName = (one, other) => String(one).toLowerCase() === String(other).toLowerCase();
// What may stand behind the other numbers: a word that settles an item, or the letter of a choice.
const SHORT_ANSWER = /^(?:done|yes|no|ok|okay|skip|[a-h])[.!]?$/i;
const isShortAnswer = text => SHORT_ANSWER.test(text.replace(/[*_`]/g, '').trim());

// The items of one reply's lists by number, or null where a number does not tell which item it is: Markdown counts a list
// up from its first number whatever the others say, and two lists may each have an item 1.
function itemsByNumber(lists) {
  const items = new Map();
  for (const list of lists) {
    for (const [at, parts] of list.items.entries()) {
      const { number } = parts[0];
      if (number !== list.items[0][0].number + at || items.has(number)) return null;
      items.set(number, parts);
    }
  }
  return items;
}

// A row that may hold the list, and a reply that has numbered lines under those words where they are no heading that is
// read ("**Needs**  you").
const ROW = /needs[\W_]+you/i;
const BROKEN = Object.freeze({});
function holdsUnread(text) {
  const lines = text.split('\n');
  const at = lines.findIndex(line => /^[\W_]*needs[\W_]+you(?![\p{L}\p{N}])/iu.test(line));
  return at >= 0 && lines.slice(at + 1).some(line => /^ {0,3}\d+[.)]\s/.test(line));
}

// { items } of the newest reply with a Needs you list, by number, or { why }. `shown` is how the host keeps its chat:
// { file, textOf }, textOf(row) being a reply's text, null where the row is none of this chat's replies, or undefined where
// it is one that cannot be read. Only replies from before `before` (ms) count. What cannot be read never gives way to an
// older list: a row cut in half may be the newest one.
function newestItems({ file, textOf, before = Infinity }) {
  try {
    const rows = entriesBack(file, { wanted: ROW, broken: BROKEN, limit: LOOK_BYTES, until: performance.now() + LOOK_MS });
    for (let next = rows.next(); ; next = rows.next()) {
      if (next.done) return { why: next.value === null ? 'late' : next.value ? 'none' : 'unread' };
      const text = next.value === BROKEN ? undefined : textOf(next.value);
      if (text === null) continue;
      if (text === undefined) return { why: 'unread' };
      const at = before === Infinity ? -Infinity : Date.parse(next.value.timestamp);
      if (at >= before) continue;
      if (unreadHeadings(text).length) return { why: 'unread' };
      const lists = needsYouLists(text);
      if (!lists.length && !holdsUnread(text)) continue;
      const items = lists.length && at < before ? itemsByNumber(lists) : null;
      return items ? { items } : { why: 'unread' };
    }
  } catch { return { why: 'unread' }; }
}

// Whether an item is the merge of `pr` in `repository`, a bare number in it being one of `here`: it asks for that merge
// (toolkit-owner-held-steps.cjs) and every merge line it gives to type names that pull request.
function isMergeOf(parts, { pr, repository }, here) {
  const item = shapedStep(parts);
  const typed = mergesNamed(headIn(item.step));
  if (!typed.every(merge => merge.pr === pr && sameName(merge.repository ?? here, repository))) return false;
  // A title by the task's number, and a pull request of another repository, count only by the line itself.
  const task = /^Merge OK #(\d+)/i.exec(item.title)?.[1];
  if (!typed.length && (task || !sameName(repository, here))) return false;
  return heldAs(item, [{ merge: true, pr, issue: task ? Number(task) : null }], repository) !== null;
}

// { found, note }: the approvals one message gives, its bare lines' first and one for a merge it approves both ways, and what
// the chat is told of the numbered lines that give none, and of what `read` itself left out.
// `read` is the message as toolkit-typed-approval.cjs mergeLines read it, `here` the repository of a bare number.
function answered(read, { shown, here }) {
  const lines = read.numbered;
  const { items, why } = shown?.file ? newestItems(shown) : { why: 'none' };
  const targetOf = ({ pr, repository }) => ({ pr, repository: repository ?? here });
  // Why one line is no answer by itself, or null.
  const against = ({ number, text, approval }) => {
    if (approval && typeof targetOf(approval).repository !== 'string') return 'nowhere';
    if (why) return why;
    if (lines.filter(line => line.number === number).length > 1) return 'twice';
    if (!items.has(number)) return 'other';
    if (!approval) return isShortAnswer(text) ? null : 'mixed';
    return isMergeOf(items.get(number), targetOf(approval), here) ? null : 'other';
  };
  const whole = !read.loose && lines.every(line => against(line) === null);
  const found = [...read.found];
  const isFound = ({ pr, repository }) => found.some(one => one.pr === pr && sameName(one.repository ?? here, repository));
  const missed = [];
  for (const line of lines.filter(({ approval }) => approval)) {
    const { number, approval } = line;
    const reason = against(line) ?? (whole ? null : 'mixed');
    if (reason === null && !isFound(targetOf(approval))) found.push(approval);
    if (reason !== null) missed.push(`"${number}. merge ${approval.repository ? `${approval.repository}#` : ''}${approval.pr}" (${WHY[reason](number, `pull request ${approval.pr}`)})`);
  }
  const told = missed.length ? `Toolkit did not record ${missed.join(', ')}. A merge line with a list number counts only where that item is that merge and the message is nothing but short answers to that list, each by its number: done, yes, no, ok, skip, a letter, or such a merge line. Without the number, on a line of its own, it counts as it stands. Tell the user in one line that it did not count and how to approve it; where this app has a merge card, the card asks them when the merge runs.` : '';
  return { found, note: [told, read.note].filter(Boolean).join('\n') };
}

module.exports = Object.freeze({ answered });
