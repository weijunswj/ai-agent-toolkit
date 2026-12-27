'use strict';

// A typed merge line with a list number in front of it ("1. merge 2391"), and the item that number stands for on the
// newest Needs you list the chat showed. The merge hold records such a line (toolkit-merge-hold.cjs recordPromptNote).
//
// The failure this prevents: the owner answered a numbered Needs you list in one message, "1. merge 2391" first, and the
// merge was not recorded, with nobody told (26 December 2026).
//
// The number adds a condition and takes none away: the line counts as the bare one does, and only where that item is the
// merge of that very pull request. A number that stands for anything else, one the message uses twice, a copy of the list
// and a list that cannot be read record nothing, and the chat is told which.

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
  copy: () => 'the message holds a copy of the list',
  twice: number => `the message uses the number ${number} more than once`,
  nowhere: () => 'this folder has no GitHub repository, so the bare number names none',
  other: (number, name) => `item ${number} of the newest Needs you list of this chat is not the merge of ${name}`,
});

const sameName = (one, other) => String(one).toLowerCase() === String(other).toLowerCase();
const words = text => text.replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();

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

// { items } of the newest reply with a Needs you list, by number, or { why }. `shown` is how the host keeps its chat:
// { file, wanted, textOf }, `wanted` a pattern its rows of replies match and textOf(row) a reply's text or null. Only
// replies from before `before` (ms) count.
function newestItems({ file, wanted, textOf, before = Infinity }) {
  try {
    const rows = entriesBack(file, { wanted, limit: LOOK_BYTES, until: performance.now() + LOOK_MS });
    for (let next = rows.next(); ; next = rows.next()) {
      if (next.done) return { why: next.value === null ? 'late' : next.value ? 'none' : 'unread' };
      const text = textOf(next.value);
      if (typeof text !== 'string' || (before !== Infinity && !(Date.parse(next.value.timestamp) < before))) continue;
      if (unreadHeadings(text).length) return { why: 'unread' };
      const lists = needsYouLists(text);
      if (!lists.length) continue;
      const items = itemsByNumber(lists);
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

// Whether a message is a copy of the list, not an answer to it: it has the list's heading, or says an item again as the
// list does. The few letters of an answer ("2. A") are no copy, whatever the item starts with.
const saysItem = (said, item) => said === item || (said.length > 12 && item.startsWith(said));
const isCopy = ({ message, numbered }, items) => needsYouLists(message.text).length > 0
  || numbered.some(({ number, text, approval }) => !approval && items.has(number) && saysItem(words(text), words(items.get(number)[0].text)));

// { found, note }: the approvals one message gives, its bare lines' first and one for a merge it approves both ways, and what
// the chat is told of the numbered lines that give none.
// `read` is the message as toolkit-typed-approval.cjs mergeLines read it, `here` the repository of a bare number.
function answered(read, { shown, here }) {
  const lines = read.numbered;
  const { items, why } = shown?.file ? newestItems(shown) : { why: 'none' };
  const copied = Boolean(items) && isCopy(read, items);
  const found = [...read.found];
  const isFound = ({ pr, repository }) => found.some(one => one.pr === pr && sameName(one.repository ?? here, repository));
  const missed = [];
  for (const { number, approval } of lines.filter(line => line.approval)) {
    const wanted = { pr: approval.pr, repository: approval.repository ?? here };
    const twice = lines.filter(line => line.number === number).length > 1;
    const isThat = () => items.has(number) && isMergeOf(items.get(number), wanted, here);
    const reason = typeof wanted.repository !== 'string' ? 'nowhere' : why ?? (copied ? 'copy' : twice ? 'twice' : isThat() ? null : 'other');
    if (reason === null && !isFound(wanted)) found.push(approval);
    if (reason !== null) missed.push(`"${number}. merge ${approval.repository ? `${approval.repository}#` : ''}${approval.pr}" (${WHY[reason](number, `pull request ${approval.pr}`)})`);
  }
  return { found, note: missed.length ? `Toolkit did not record ${missed.join(', ')}. A merge line with a list number counts only where that item is that merge; on a line of its own without the number it counts as it stands. Tell the user in one line that it did not count and how to approve it.` : '' };
}

module.exports = Object.freeze({ answered });
