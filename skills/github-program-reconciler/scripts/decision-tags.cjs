'use strict';

// Comment tags for decision traces. A comment carries a tag when its first line is the tag and its
// second line is exactly `---`, for example:
//
//   Codex host support
//   ---
//   <the comment>
//
// The tag is the topic: the task's name as the Programme Graph shows it, or a short subject for a
// programme-wide comment. It is 1-80 letters, digits, spaces, dots, underscores, hyphens, commas,
// apostrophes, ampersands, slashes or brackets, starting with a letter or digit, and is compared in
// upper case with runs of spaces as one, so `codex host support` and `Codex Host Support` are one
// tag. Leading blank lines and CRLF line endings are accepted. A comment without a tag belongs to
// "Other comments".
// Each tag is its own list: tags are never combined, and within one tag the latest comment wins.
//
// Pure functions only: no reads, no writes.

// Archive contents are quotations, even when they contain old records or index markers.
function isArchiveComment(body) { return /^<!-- programme-page-archive key=graph-(?:retired|completed|queued|now|optional|later)-[1-9][0-9]* -->\r?\n# Programme graph: (?:RETIRED|COMPLETED|QUEUED|NOW|OPTIONAL|LATER)\r?\n/.test(String(body || ''))
    || /^<!-- programme-page-archive key=note-[0-9a-f]{12}-[1-9][0-9]* -->\r?\n# Archived notes: part [1-9][0-9]* of [1-9][0-9]*\r?\n/.test(String(body || ''))
    || /^<!-- programme-page-archive key=rows-[0-9a-f]{12} -->\r?\n# Finished rows: [0-9]/.test(String(body || '')); }

const OTHER_COMMENTS = 'Other comments';
const TAG = /^[A-Za-z0-9][A-Za-z0-9 ._,'&/()-]{0,79}$/;

// The first line (spaces collapsed) and the text under the `---` that follows it, or null when no such line
// follows. The first line may be no valid tag: a topic with a colon or `#` still stands above its comment.
const TOPIC = /^\s*(\S[^\r\n]*)(?:\r\n?|\n)[^\S\r\n]*---[^\S\r\n]*(?:\r\n?|\n|$)/;
// The same with blank lines before the `---`. For a reader that knows what it looks for below (ownerRecords): as a tag, any
// first line above a rule would count, a record's own line too. A `---` further in than three spaces is code.
const SPACED_TOPIC = /^\s*(\S[^\r\n]*)[\r\n]\s*(?<=[\r\n] {0,3})---[^\S\r\n]*(?:\r\n?|\n|$)/;
function underTopic(body, { spaced = false } = {}) {
  const text = String(body || '');
  const match = (spaced ? SPACED_TOPIC : TOPIC).exec(text);
  return match && { topic: match[1].trim().replace(/\s+/g, ' '), text: text.slice(match[0].length).replace(/\r\n?/g, '\n') };
}

const isTag = topic => TAG.test(topic);

// The tag as written (spaces collapsed), or null when the comment has none.
function commentTagLabel(body) {
  const topic = underTopic(body)?.topic;
  return topic !== undefined && isTag(topic) ? topic : null;
}

// The comment's tag in upper case, or null when it has none.
function commentTag(body) {
  const label = commentTagLabel(body);
  return label ? label.toUpperCase() : null;
}

// The tag and the comment text after the `---` line; untagged comments keep their whole text.
function splitTag(body) {
  const tag = commentTag(body);
  if (!tag) return { tag: null, text: String(body || '') };
  return { tag, text: underTopic(body).text };
}

// Entries ({ id, created_at, ... }) in trace order: oldest first, ties broken by comment ID.
function byTime(left, right) {
  const at = String(left.created_at || '').localeCompare(String(right.created_at || ''));
  if (at) return at;
  const a = BigInt(String(left.id || 0).replace(/\D/g, '') || 0);
  const b = BigInt(String(right.id || 0).replace(/\D/g, '') || 0);
  return a < b ? -1 : a > b ? 1 : 0;
}

// Entries grouped by tag (entry.tag, null for untagged), each list oldest first. Returns
// { tags: Map<tag, entries[]>, other: entries[] }, with tags in first-seen order.
function groupByTag(entries) {
  const tags = new Map();
  const other = [];
  for (const entry of [...entries].sort(byTime)) {
    if (!entry.tag) { other.push(entry); continue; }
    if (!tags.has(entry.tag)) tags.set(entry.tag, []);
    tags.get(entry.tag).push(entry);
  }
  return { tags, other };
}

module.exports = Object.freeze({ OTHER_COMMENTS, isArchiveComment, isTag, commentTag, commentTagLabel, underTopic, splitTag, byTime, groupByTag });
