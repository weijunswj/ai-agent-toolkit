'use strict';

// What the lookup (toolkit-lookup.cjs) searches, made from GitHub's own answers: one plain record for each
// task, row, comment and pull request, worked out again at every run and never saved. Pure: no files,
// network or clock.
//
// A record: { key, node, kind, number, title, text, at, path } and, where they apply, `whole` (a comment's
// text as read, which is all of it only when it came from GitHub in this run), `held` (a finished row's copy in a comment), `tag` (its own name, ownName), `outsider` (written by somebody who cannot write here), `receipt` (Toolkit wrote it about its own steps), `replaces` (the tags it says it replaces), `row` (its number on the task), `open` and
// `state`. `path` is its link after https://github.com/<owner>/<name>/. `node` is GitHub's id of the page
// or comment it stands on, for checking it again before it is shown.

const { VERDICT } = require('../../skills/github-program-reconciler/scripts/g2-verdict.cjs');
const { WRITERS } = require('../../skills/github-program-reconciler/scripts/writer-standing.cjs');
const { doneWhenChecks } = require('../../skills/github-program-reconciler/scripts/programme-child-rows.cjs');
const { isArchiveComment, underTopic } = require('../../skills/github-program-reconciler/scripts/decision-tags.cjs');
const { ownerRecords } = require('../../skills/github-program-reconciler/scripts/decision-history.cjs');
const { INDEX_COMMENT_MARKER, DIRECTORY_COMMENT_MARKER } = require('../../skills/github-program-reconciler/scripts/decision-trace-audit.cjs');

// The kinds that state what was asked for or decided; where tags are in use they are listed first.
const DECIDING = Object.freeze(['row', 'record']);
// How much of a comment or pull request is searched and kept: what it is about stands at its start, and a
// shorter copy is read faster. A task's page is kept whole, since its rows stand anywhere on it, and so is a comment
// that holds the finished rows moved off one (programme-moved-rows.cjs).
const SEARCHED_TEXT = 1200;
const holdsRows = body => /^<!-- programme-page-archive key=rows-/.test(body);
const CHECKBOX = /^[ \t]*[-*+] \[([ xX])\] (.+)$/gm;
// The record a takeover writes about itself (programme-takeover.cjs recordLine).
const TAKEOVER = /^[\s#*_[`\]:]*TAKEOVER\b/;

const time = value => { const at = Date.parse(value || ''); return Number.isFinite(at) ? at : null; };
const firstLine = text => /\S.*/.exec(String(text || ''))?.[0].trimEnd() || '';
const isWriter = item => WRITERS.includes(item.association);

// The start of a text, never ending inside a word (half a tag is another tag), and what it says further
// down that it replaces: without that a replaced decision would show as current.
const LONGEST_WORD = 100;
function searched(body) {
  if (body.length <= SEARCHED_TEXT) return body;
  const start = body.slice(0, SEARCHED_TEXT);
  const cut = /\s/.test(body[SEARCHED_TEXT]) ? 0 : /\S*$/.exec(start.slice(-LONGEST_WORD - 1))[0].length;
  const kept = cut && cut <= LONGEST_WORD ? start.slice(0, -cut).trimEnd() : start;
  const replaces = isArchiveComment(body) ? [] : body.slice(kept.length).match(/SUPERSEDES=[^\s,;]+/g) || [];
  return [kept, ...replaces].join('\n');
}
// True for a text that may be only the start `searched` kept.
const mayBeCut = body => body.length >= SEARCHED_TEXT - LONGEST_WORD - 1;
// An item as the copy keeps it.
const keptItem = item => ((item.number !== undefined && !item.pull) || holdsRows(item.body) ? item : { ...item, body: searched(item.body) });

// A comment's own name, in each form the decision-trace playbook allows: first, under a topic and its `---`, and
// after a SUPERSEDES= written before it; an owner's decision wherever a wait for the owner hears it (ownerRecords).
// { tag, topic, start }, `start` being the text the name opens, or null.
const REPLACES_FIRST = /^\s*(?:SUPERSEDES=\S+\s+)+/;
function ownName(body, names, issue) {
  if (!names.inUse) return null;
  const [owner] = names.prefixes.flatMap(prefix => ownerRecords(issue, [{ body }], { prefix }));
  if (owner) {
    const { record: tag, text } = owner.entry, above = underTopic(body, { spaced: true });
    return { tag, topic: above?.text === text ? above.topic : '', start: text.replace(REPLACES_FIRST, '') };
  }
  const read = (text, topic) => {
    const start = text.replace(REPLACES_FIRST, '');
    const tag = names.opening(start, issue);
    return tag && { tag, topic, start };
  };
  const first = read(body, '');
  if (first) return first;
  const under = underTopic(body);
  return under && read(under.text, under.topic);
}

// Comments Toolkit's own scripts write about its pages and steps, not about what was decided. `after`: what
// follows the comment's own name, or null.
function isReceipt(body, after) {
  if (isArchiveComment(body) || VERDICT.test(firstLine(body))) return true;
  if (body.includes(INDEX_COMMENT_MARKER) || body.includes(DIRECTORY_COMMENT_MARKER)) return true;
  return after !== null && TAKEOVER.test(after);
}

// A task's rows: its DONE WHEN list where it has one, else every checkbox on the page.
function rowsOf(body) {
  // Half of a large repository's pages hold no checkbox, and reading a page for its rows takes the time.
  if (!/\[[\sxX]\]/.test(body)) return [];
  const listed = doneWhenChecks(body);
  // A row that moved off the page is found by its words in the comment that holds it.
  if (Array.isArray(listed) && listed.length) return listed.filter(row => !row.copy).map(({ ticked, text, id }) => ({ ticked, text, row: id }));
  return [...String(body || '').matchAll(CHECKBOX)].map(([, mark, text], index) => ({ ticked: mark !== ' ', text, row: index + 1 }));
}

// Anybody can open a task or a pull request. One by somebody who cannot write here counts only when a pull
// request was merged, or for a task where no tags are in use: there most tasks come from outside, while
// beside tagged decisions its title could pass for one.
const isLeftOut = (issue, names) => !isWriter(issue) && (issue.pull ? !issue.merged : names.inUse);

// The records of one task or pull request; a task's rows count only where a writer wrote the page.
function recordsOfIssue(issue, names) {
  if (isLeftOut(issue, names)) return [];
  const base = { node: issue.node, number: issue.number, at: time(issue.created_at), state: issue.state, open: issue.state === 'open', outsider: !isWriter(issue) };
  if (issue.pull) {
    return [{ ...base, key: `pull ${issue.number}`, kind: 'pull', title: issue.title, text: searched(issue.body), path: `pull/${issue.number}` }];
  }
  const path = `issues/${issue.number}`;
  const rows = isWriter(issue) ? rowsOf(issue.body) : [];
  return [{ ...base, key: `task ${issue.number}`, kind: 'task', title: issue.title, text: issue.body, path },
    // The task's title is part of a row's text, not its title: else every row of a task whose title fits ranks alike.
    ...rows.map(({ ticked, text, row }, index) => ({ ...base, key: `row ${issue.number}.${index + 1}`, kind: 'row', row, open: base.open && !ticked,
      title: '', line: text, text: `${text} ${issue.title}`, path }))];
}

// Where a task's page says each row that moved off it stands now (row number: the path of its comment), as far as a writer wrote the page.
const movedLinks = issue => new Map((isWriter(issue) ? doneWhenChecks(issue.body) || [] : []).filter(row => row.copy).map(row => [row.id, row.copy.split('/').slice(-2).join('/')]));

// The rows in a comment that holds those moved off a task's page, each a finished row of that task. `held` marks one as a copy: it counts
// only while the page links this comment for it (RecordSet), so a row opened again, or copied twice, is found once.
function movedRows(comment) {
  const held = require('../../skills/github-program-reconciler/scripts/programme-moved-rows.cjs').readCopy(comment.body) || new Map();
  return [...held].map(([row, text]) => {
    const line = doneWhenChecks(`## DONE WHEN\n\n${text}`)[0].text;
    return { held: true, key: `row ${comment.issue}.moved ${row}`, node: comment.node, kind: 'row', row, number: comment.issue, at: time(comment.created_at), state: 'closed', open: false, outsider: false,
      title: '', line, text: line, path: `issues/${comment.issue}#issuecomment-${comment.id}` };
  });
}

// The records of one comment, or none: only what people who can write to the repository, or its own apps for moved rows, posted is read.
function recordsOfComment(comment, names) {
  if (holdsRows(comment.body) && (isWriter(comment) || comment.bot === true)) return movedRows(comment);
  if (!isWriter(comment)) return [];
  const body = searched(comment.body);
  const own = ownName(body, names, comment.issue);
  // What follows the comment's own name: the rest of that line is its title.
  const after = own && own.start.slice(own.start.indexOf(own.tag) + own.tag.length);
  const line = own ? /^.*/.exec(after)[0] : firstLine(body);
  const base = { key: `comment ${comment.id}`, node: comment.node, number: comment.issue, at: time(comment.created_at), path: `issues/${comment.issue}#issuecomment-${comment.id}`,
    // Only where Toolkit keeps the records: elsewhere a comment shaped like one is somebody's own.
    receipt: names.inUse && isReceipt(body, after),
    text: own ? after.slice(line.length) : body.slice(body.indexOf(line) + line.length), whole: comment.body };
  return [own ? { ...base, kind: 'record', tag: own.tag, title: own.topic ? `${own.topic}: ${line.trim()}` : line, replaces: names.replaced(body) } : { ...base, kind: 'comment', title: line }];
}

// The records of `copy` ({ issues, comments }, toolkit-lookup-sources.cjs), kept by the page or comment
// they stand on, so one changed or deleted since is put right without reading the rest again.
class RecordSet {
  // `#moved`: for each task read, by its number, what its page says of rows that moved off it (movedLinks).
  #names; #byNode = new Map(); #leftOut = new Map(); #moved = new Map();

  constructor({ issues = [], comments = [] }, names) {
    this.#names = names;
    this.lay({ issues, comments });
  }

  lay({ issues = [], comments = [], gone = [] }) {
    for (const issue of issues) {
      if (!issue.pull) this.#moved.set(issue.number, movedLinks(issue));
      this.#byNode.set(issue.node, recordsOfIssue(issue, this.#names));
      if (isLeftOut(issue, this.#names)) this.#leftOut.set(issue.node, { node: issue.node, number: issue.number, kind: issue.pull ? 'pull' : 'task', path: `${issue.pull ? 'pull' : 'issues'}/${issue.number}` });
      else this.#leftOut.delete(issue.node);
    }
    for (const comment of comments) this.#byNode.set(comment.node, recordsOfComment(comment, this.#names));
    for (const node of gone) { this.#byNode.delete(node); this.#leftOut.delete(node); }
    this.all = [...this.#byNode.values()].flat().filter(({ held, number, row, path }) => !held || !this.#moved.has(number) || this.#moved.get(number).get(row) === path);
  }

  // The outsider's page of this number that no search shows, as { node, number, kind, path }, or null.
  leftOut(number) { return [...this.#leftOut.values()].find(page => page.number === number) || null; }
}

module.exports = Object.freeze({ DECIDING, RecordSet, firstLine, holdsRows, keptItem, mayBeCut, ownName, rowsOf });
