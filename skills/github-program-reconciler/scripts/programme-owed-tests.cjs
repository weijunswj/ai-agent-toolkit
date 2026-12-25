'use strict';

// The owner tests that merged pull requests still owe, for the sign-off cell of the parent page (#1808 rows 14 and 336).
//
// A test is owed until something read says it is settled: a UAT recorded on the task at the pull request's head, or the
// newest result that counts among the task's comments saying PASSED (issue-closure.cjs ownerTestResult, the closure
// guard's own rule). A result whose author could not be read settles nothing.

const { ownerTestResult } = require('./issue-closure.cjs');
const { unlessUnread } = require('./writer-standing.cjs');

const CELL = /(?:^|, |: )(?:Owner: UAT on PR #([1-9][0-9]*) \(its UAT line\)|(Controller: close it))$/;
const listOf = value => (Array.isArray(value) ? value : []);
// The pull requests a task's document lists as merged.
const mergedIn = doc => [doc?.pr, ...listOf(doc?.prs)].filter(pr => pr?.state === 'MERGED').map(pr => pr.number);

class OwedTests {
  // `uatState(body)`: a pull request body's UAT verdict. `prBody(pr)`: its body, null when it could not be read.
  // `stored(issue)`: the task's document as it stood when the pass began, or null. `page`: how the parent page is read
  // back (programme-state.cjs findStateBlock, graphRowIssue, graphRowCells, shownRevisions).
  constructor({ uatState, prBody, stored, page }) { Object.assign(this, { uatState, prBody, stored, page }); }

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

  // Whether the test of merged pull request `number` is settled. With a result that decides it unread, only a page that
  // already asked to close the task stays: one drawn from the document as it stands, with that pull request merged in it.
  // A page that asked it for an earlier pull request says nothing of this one.
  settled(issue, doc, number, head, comments, cell) {
    if (doc.uat?.state && head && doc.uat.at_head === head) return true;
    return unlessUnread(() => ({ is: ownerTestResult(comments, number) === 'PASSED' }))?.is ?? this.#stands(issue, number, cell);
  }

  #stands(issue, number, cell) {
    if (!cell?.close) return false;
    const stored = this.stored(issue);
    return Boolean(stored) && stored.revision === cell.revision && mergedIn(stored).includes(number);
  }

  // Map(task -> the pull request whose owner test it still owes) for the tasks `candidates` ([issue, document]): the
  // newest merged one, as this pass read it (its discovery, the body, the task's comments). A pass that did not read it
  // (a single-task or holder's reconcile reads no other task's discovery) keeps the test the parent page last named,
  // while the task's document still lists that pull request as merged and nothing this pass read settles it, so the cell
  // never turns to `Controller: close it` for want of a read (PR 1737 G2 M1, round 2).
  of(candidates, observed, parentBody) {
    const owed = new Map(), cells = this.drawn(parentBody);
    for (const [issue, doc] of candidates) {
      const cell = cells.get(issue), comments = observed.comments.get(issue);
      const result = observed.prGraph?.discovery?.get(issue);
      const merged = result?.complete && Array.isArray(result.merged) ? result.merged.map(pr => ({ ...pr, body: this.prBody(pr) })) : null;
      const read = merged && merged.every(pr => pr.body !== null);
      const newest = read ? merged.filter(pr => typeof pr.body === 'string').sort((a, b) => Date.parse(b.merged_at) - Date.parse(a.merged_at) || b.number - a.number)[0] : null;
      if (read && (!newest || this.uatState(newest.body) !== 'OWNER_TEST_NEEDED')) continue;
      const number = read ? newest.number : cell?.owed;
      if (!number || !read && !mergedIn(doc).includes(number)) continue;
      const head = read ? listOf(result.prs).find(pr => pr.number === number)?.head : doc.pr?.number === number ? doc.pr.head : null;
      if (!this.settled(issue, doc, number, head || null, comments, cell)) owed.set(issue, number);
    }
    return owed;
  }
}

module.exports = Object.freeze({ OwedTests });
