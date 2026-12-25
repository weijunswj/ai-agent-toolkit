'use strict';

// The owner tests that merged pull requests still owe, for the sign-off cell of the parent page (#1808 rows 14, 336 and 340).
//
// A test is owed until something read says it is settled: a UAT recorded on the task at the pull request's head, or the
// newest result that counts among the task's comments saying PASSED (issue-closure.cjs ownerTestResult, the closure
// guard's own rule). A result whose author could not be read settles nothing, whatever the page says already.

const { ownerTestResult } = require('./issue-closure.cjs');
const { unlessUnread } = require('./writer-standing.cjs');

const CELL = /(?:^|, |: )(?:Owner: UAT on PR #([1-9][0-9]*) \(its UAT line\)|(Controller: close it))$/;
const listOf = value => (Array.isArray(value) ? value : []);
// The pull requests a task's document lists as merged, and the one it finished with: its own, else the highest number.
const mergedIn = doc => [doc?.pr, ...listOf(doc?.prs)].filter(pr => pr?.state === 'MERGED').map(pr => pr.number);
const newestMerged = doc => (doc?.pr?.state === 'MERGED' ? doc.pr.number : Math.max(0, ...mergedIn(doc)));

class OwedTests {
  // `uatState(body)`: a pull request body's UAT verdict. `prBody(pr)`: its body, null when it could not be read.
  // `comments(issue)`: a task's comments. `extra(read)`: a read the pass can do without: null when it has none to spare,
  // or it failed. `stored(issue)`: the task's document as it stood when the pass began, or null. `page`: how the parent
  // page is read back (programme-state.cjs findStateBlock, graphRowIssue, graphRowCells, shownRevisions).
  constructor({ uatState, prBody, comments, extra, stored, page }) { Object.assign(this, { uatState, prBody, comments, extra, stored, page }); }

  // What the parent page's own PROGRAMME GRAPH says now, read back from its STATE block: Map(task -> { owed: the pull
  // request whose test it names, close: whether it asks to close the task, revision: of the task's document it was drawn
  // from }). A block edited by hand (its hash no longer matches) says nothing.
  drawn(body) {
    const cells = new Map();
    const { block } = this.page.findStateBlock(String(body || ''));
    if (!block || block.tampered) return cells;
    const revisions = this.page.shownRevisions(body).parent?.children;
    for (const line of block.body.split('\n')) {
      const issue = this.page.graphRowIssue(line);
      const match = issue ? CELL.exec(this.page.graphRowCells(line)[3] || '') : null;
      if (match) cells.set(issue, { owed: match[1] ? Number(match[1]) : null, close: Boolean(match[2]), revision: revisions?.get(issue) ?? null });
    }
    return cells;
  }

  // Whether the test of merged pull request `number` is settled.
  settled(doc, number, head, comments) {
    if (doc.uat?.state && head && doc.uat.at_head === head) return true;
    return unlessUnread(() => ownerTestResult(comments, number) === 'PASSED', false);
  }

  // The newest merged pull request this pass read for a task, with its body: null when it has none, undefined when the
  // pass did not read them all.
  read(result) {
    const merged = result?.complete && Array.isArray(result.merged) ? result.merged.map(pr => ({ ...pr, body: this.prBody(pr) })) : null;
    if (!merged || merged.some(pr => pr.body === null)) return undefined;
    const newest = merged.filter(pr => typeof pr.body === 'string').sort((a, b) => Date.parse(b.merged_at) - Date.parse(a.merged_at) || b.number - a.number)[0];
    return newest ? { ...newest, head: listOf(result.prs).find(pr => pr.number === newest.number)?.head } : null;
  }

  // The same for a task this pass did not read (a single-task or holder's reconcile reads no other task's discovery, and
  // a sweep may run out before it). The page keeps what it says: the test it names, while the task's document still lists
  // that pull request as merged, or that the task may close, while its document has not changed since and no result in hand
  // says otherwise. Any other task is new to the page, so its merged pull request and comments are looked at now, and what
  // cannot be read is owed.
  unread(issue, doc, cell, comments) {
    const number = cell?.owed ?? newestMerged(doc);
    if (cell?.close && this.stored(issue)?.revision === cell.revision && !(comments && unlessUnread(() => ownerTestResult(comments, number) === 'FAILED', true))) return null;
    if (!mergedIn(doc).includes(number)) return null;
    const body = cell?.owed ? null : this.extra(() => this.prBody({ number }));
    return { number, body, head: doc.pr?.number === number ? doc.pr.head : null, comments: comments ?? (cell?.owed ? null : this.extra(() => this.comments(issue))) };
  }

  // Map(task -> the pull request whose owner test it still owes) for the tasks `candidates` ([issue, document]).
  of(candidates, observed, parentBody) {
    const owed = new Map(), cells = this.drawn(parentBody);
    for (const [issue, doc] of candidates) {
      const comments = observed.comments.get(issue);
      let merged = this.read(observed.prGraph?.discovery?.get(issue));
      if (merged === undefined) merged = this.unread(issue, doc, cells.get(issue), comments);
      if (!merged || (merged.body !== null && this.uatState(merged.body) !== 'OWNER_TEST_NEEDED')) continue;
      if (!this.settled(doc, merged.number, merged.head || null, merged.comments ?? comments)) owed.set(issue, merged.number);
    }
    return owed;
  }
}

module.exports = Object.freeze({ OwedTests });
