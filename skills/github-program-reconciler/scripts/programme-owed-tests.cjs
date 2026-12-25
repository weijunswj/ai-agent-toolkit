'use strict';

// The owner tests that merged pull requests still owe, for the sign-off cell of the parent page (#1808 rows 14, 336 and 340).
//
// A test is owed until something read says it is settled: a UAT recorded on the task at the pull request's head, or the
// newest result that counts among the task's comments saying PASSED (issue-closure.cjs ownerTestResult, the closure
// guard's own rule). A result whose author could not be read settles nothing, whatever the page says already. A task whose
// merged pull requests could not be read is NOT_KNOWN: that is never a close, since one of them may owe a test.

const { ownerTestResult } = require('./issue-closure.cjs');
const { unlessUnread } = require('./writer-standing.cjs');

const NOT_KNOWN = null;
// The sign-off cell's words for a task that `of` answers for: `undefined` where it owes no test.
const UNREAD = 'its merged pull requests are not read yet, the next refresh does';
const dueText = pr => (pr === undefined ? 'Controller: close it' : pr === NOT_KNOWN ? UNREAD : `Owner: UAT on PR #${pr} (its UAT line)`);
// The words of a command that draws the cell from the documents alone, where no owed test is looked for.
const UNJUDGED = 'Controller: close it, unless the programme page names an owner test';
// The same words read back, a close handed to the owner too; a note may follow them (`; quiet since <time>`).
const CELL = new RegExp(`(?:^|, |: )(?:Owner: UAT on PR #([1-9][0-9]*) \\(its UAT line\\)|(Controller: close it|Owner: OK to close)|(${UNREAD}))(?=; |$)`);
// What a sign-off cell says: { owed: the pull request whose test it names, close: whether it asks to close the task, unread:
// whether it says the merged pull requests are not read }, or null for any other cell.
function cellOf(text) {
  const match = CELL.exec(text || '');
  return match && { owed: match[1] ? Number(match[1]) : null, close: Boolean(match[2]), unread: Boolean(match[3]) };
}
const listOf = value => (Array.isArray(value) ? value : []);
// The newest merged pull request a task's document lists, null with none. The list a refresh keeps has the newest merge first
// (programme-state.cjs prHistory); the task's own is newer than that list when it is not on it as merged.
function newestMerged(doc) {
  const merged = listOf(doc?.prs).filter(pr => pr.state === 'MERGED').map(pr => pr.number), own = doc?.pr?.state === 'MERGED' ? doc.pr.number : null;
  return own !== null && !merged.includes(own) ? own : merged[0] ?? null;
}

class OwedTests {
  // `uatState(body)`: a pull request body's UAT verdict. `prBody(pr)`: its body, null when it could not be read.
  // `comments(issue)`: a task's comments. `extra(read)`: a read the pass can do without: null when it has none to spare,
  // or it failed. `stored(issue)`: the task's document as it stood when the pass began, or null. `page`: how the parent
  // page is read back (programme-state.cjs findStateBlock, graphRowIssue, graphRowCells, shownRevisions).
  constructor({ uatState, prBody, comments, extra, stored, page }) { Object.assign(this, { uatState, prBody, comments, extra, stored, page }); }

  // What the parent page's own PROGRAMME GRAPH says now, read back from its STATE block: Map(task -> cellOf's answer
  // and `revision`, of the task's document it was drawn from). A block edited by hand (its hash no longer matches) says nothing.
  drawn(body) {
    const cells = new Map();
    const { block } = this.page.findStateBlock(String(body || ''));
    if (!block || block.tampered) return cells;
    const revisions = this.page.shownRevisions(body).parent?.children;
    for (const line of block.body.split('\n')) {
      const issue = this.page.graphRowIssue(line);
      const cell = issue ? cellOf(this.page.graphRowCells(line)[3]) : null;
      if (cell) cells.set(issue, { ...cell, revision: revisions?.get(issue) ?? null });
    }
    return cells;
  }

  // Whether the test of merged pull request `number` is settled.
  settled(doc, number, head, comments) {
    if (doc.uat?.state && head && doc.uat.at_head === head) return true;
    return unlessUnread(() => ownerTestResult(comments, number) === 'PASSED', false);
  }

  // The newest merged pull request this pass read for a task, with its body (null when that could not be read): null when it
  // has none, undefined when the pass did not read its list.
  read(result) {
    if (!result?.complete || !Array.isArray(result.merged)) return undefined;
    const [newest] = [...result.merged].sort((a, b) => Date.parse(b.merged_at) - Date.parse(a.merged_at) || b.number - a.number);
    return newest ? { number: newest.number, body: this.prBody(newest), head: listOf(result.prs).find(pr => pr.number === newest.number)?.head } : null;
  }

  // The same for a task whose list this pass did not read, from its document, or undefined when nothing there or on the page
  // says that it has none. The page keeps what it says: the test it names, or that the task may close, while the document
  // has not changed since and no result in hand says otherwise. Any other task is new to the page, so its merged pull
  // request and comments are looked at now, and what cannot be read is owed.
  unread(issue, doc, cell, comments) {
    const number = newestMerged(doc), kept = cell?.owed === number;
    if (number === null) return cell?.close ? null : undefined;
    if (cell?.close && this.stored(issue)?.revision === cell.revision && !(comments && unlessUnread(() => ownerTestResult(comments, number) === 'FAILED', true))) return null;
    return { number, body: kept ? null : this.extra(() => this.prBody({ number })), head: doc.pr?.number === number ? doc.pr.head : null, comments: comments ?? (kept ? null : this.extra(() => this.comments(issue))) };
  }

  // Whether the merged pull request `merged` still owes its owner test.
  owes(doc, merged, comments) {
    return (merged.body === null || this.uatState(merged.body) === 'OWNER_TEST_NEEDED') && !this.settled(doc, merged.number, merged.head || null, merged.comments ?? comments);
  }

  // Map(task -> the pull request whose owner test it still owes, or NOT_KNOWN) for the tasks `candidates` ([issue, document]).
  of(candidates, observed, parentBody) {
    const owed = new Map(), cells = this.drawn(parentBody);
    for (const [issue, doc] of candidates) {
      const comments = observed.comments.get(issue), seen = observed.prGraph?.discovery?.get(issue), cell = cells.get(issue);
      const read = this.read(seen);
      // A list that could not be read leaves only an owed test as known, now and for each drawing until one is read.
      const failed = read === undefined && (seen?.complete === false || Boolean(cell?.unread));
      const merged = read === undefined ? this.unread(issue, doc, failed ? null : cell, comments) : read;
      if (merged && this.owes(doc, merged, comments)) owed.set(issue, merged.number);
      else if (failed || merged === undefined) owed.set(issue, NOT_KNOWN);
    }
    return owed;
  }
}

module.exports = Object.freeze({ OwedTests, UNJUDGED, cellOf, dueText });
