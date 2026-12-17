'use strict';

// What the lookup (toolkit-lookup.cjs) searches, made from GitHub's own answers: one plain record for each
// task, row, comment and pull request, worked out again at every run and never saved. Pure: no files,
// network or clock.
//
// A record: { key, node, kind, number, title, text, at, path } and, where they apply, `whole` (a comment's
// text as read, which is all of it only when it came from GitHub in this run), `tag` (the name it opens with), `receipt` (Toolkit wrote it about its own steps), `replaces` (the tags it says it replaces), `row` (its number on the task), `open` and
// `state`. `path` is its link after https://github.com/<owner>/<name>/. `node` is GitHub's id of the page
// or comment it stands on, for checking it again before it is shown.

const { VERDICT, WRITERS } = require('../../skills/github-program-reconciler/scripts/g2-verdict.cjs');
const { doneWhenChecks } = require('../../skills/github-program-reconciler/scripts/programme-child-rows.cjs');
const { isArchiveComment } = require('../../skills/github-program-reconciler/scripts/decision-tags.cjs');
const { INDEX_COMMENT_MARKER, DIRECTORY_COMMENT_MARKER } = require('../../skills/github-program-reconciler/scripts/decision-trace-audit.cjs');

// The kinds that state what was asked for or decided; where tags are in use they are listed first.
const DECIDING = Object.freeze(['row', 'record']);
// How much of a comment or pull request is searched and kept: what it is about stands at its start, and a
// shorter copy is read faster. A task's page is kept whole, since its rows stand anywhere on it.
const SEARCHED_TEXT = 1200;
const CHECKBOX = /^[ \t]*[-*+] \[([ xX])\] (.+)$/gm;
// The record a takeover writes about itself (programme-takeover.cjs recordLine).
const TAKEOVER = /^[\s#*_[`\]:]*TAKEOVER\b/;

const time = value => { const at = Date.parse(value || ''); return Number.isFinite(at) ? at : null; };
const firstLine = text => /\S.*/.exec(String(text || ''))?.[0].trimEnd() || '';
const isWriter = item => WRITERS.includes(item.association);

const searched = body => body.slice(0, SEARCHED_TEXT);
// An item as the copy keeps it.
const keptItem = item => (item.number !== undefined && !item.pull ? item : { ...item, body: searched(item.body) });

// Comments Toolkit's own scripts write about its pages and steps, not about what was decided.
function isReceipt(body, tag) {
  if (isArchiveComment(body) || VERDICT.test(firstLine(body))) return true;
  if (body.includes(INDEX_COMMENT_MARKER) || body.includes(DIRECTORY_COMMENT_MARKER)) return true;
  return Boolean(tag) && TAKEOVER.test(body.slice(body.indexOf(tag) + tag.length));
}

// A task's rows: its DONE WHEN list where it has one, else every checkbox on the page.
function rowsOf(body) {
  // Half of a large repository's pages hold no checkbox, and reading a page for its rows takes the time.
  if (!/\[[\sxX]\]/.test(body)) return [];
  const listed = doneWhenChecks(body);
  if (Array.isArray(listed) && listed.length) return listed.map(({ ticked, text }) => ({ ticked, text }));
  return [...String(body || '').matchAll(CHECKBOX)].map(([, mark, text]) => ({ ticked: mark !== ' ', text }));
}

// The records of one task or pull request. A pull request counts when a writer opened it or it was merged;
// a task's rows count only where a writer wrote the page.
function recordsOfIssue(issue) {
  const base = { node: issue.node, number: issue.number, at: time(issue.created_at), state: issue.state, open: issue.state === 'open' };
  if (issue.pull) {
    if (!isWriter(issue) && !issue.merged) return [];
    return [{ ...base, key: `pull ${issue.number}`, kind: 'pull', title: issue.title, text: searched(issue.body), path: `pull/${issue.number}` }];
  }
  const path = `issues/${issue.number}`;
  const rows = isWriter(issue) ? rowsOf(issue.body) : [];
  return [{ ...base, key: `task ${issue.number}`, kind: 'task', title: issue.title, text: issue.body, path },
    // The task's title is part of a row's text, not its title: else every row of a task whose title fits ranks alike.
    ...rows.map(({ ticked, text }, index) => ({ ...base, key: `row ${issue.number}.${index + 1}`, kind: 'row', row: index + 1, open: base.open && !ticked,
      title: '', line: text, text: `${text} ${issue.title}`, path }))];
}

// The record of one comment, or none: only people who can write to the repository are read.
function recordsOfComment(comment, names) {
  if (!isWriter(comment)) return [];
  const body = searched(comment.body);
  const tag = names.opening(body, comment.issue);
  const line = firstLine(body);
  const base = { key: `comment ${comment.id}`, node: comment.node, number: comment.issue, at: time(comment.created_at), path: `issues/${comment.issue}#issuecomment-${comment.id}`,
    // Only where Toolkit keeps the records: elsewhere a comment shaped like one is somebody's own.
    receipt: names.inUse && isReceipt(body, tag),
    text: body.slice(body.indexOf(line) + line.length), whole: comment.body };
  return [tag ? { ...base, kind: 'record', tag, title: line.slice(line.indexOf(tag) + tag.length), replaces: names.replaced(body) } : { ...base, kind: 'comment', title: line }];
}

// The records of `copy` ({ issues, comments }, toolkit-lookup-sources.cjs), kept by the page or comment
// they stand on, so one changed or deleted since is put right without reading the rest again.
class RecordSet {
  #names; #byNode = new Map();

  constructor({ issues = [], comments = [] }, names) {
    this.#names = names;
    this.lay({ issues, comments });
  }

  lay({ issues = [], comments = [], gone = [] }) {
    for (const issue of issues) this.#byNode.set(issue.node, recordsOfIssue(issue));
    for (const comment of comments) this.#byNode.set(comment.node, recordsOfComment(comment, this.#names));
    for (const node of gone) this.#byNode.delete(node);
    this.all = [...this.#byNode.values()].flat();
  }
}

module.exports = Object.freeze({ DECIDING, RecordSet, firstLine, isReceipt, keptItem, rowsOf });
