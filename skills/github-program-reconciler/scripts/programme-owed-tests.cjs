'use strict';

// Whether a finished task may be closed: the owner tests its merged pull requests still owe (#1808 rows 14, 336, 340, 357 to 360).
//
// A task is ready to close only when every merged pull request of it was read and none owes the owner's test. So there
// are three answers: the pull request whose test is owed, NOT_KNOWN (one of them, or a result, was not read), and none
// owed. Only the last is a close, and only a line that was read makes a test owed. The page, the lists and the commands
// all ask here, and whoever opened a pull request, its line counts: that needs no GitHub login.
//
// A test is owed until something read says it is settled: the newest result that counts among the task's comments saying
// PASSED, or that a named pull request took the change back, or, with no such result, a UAT recorded on the task at the pull
// request's head (issue-closure.cjs ownerTestSettled, the closure guard's own rule). A result that would settle it, by an author who could
// not be read, is NOT_KNOWN, unless the page names that test already.

const { IssueClosureGuard, ownerTestResult, ownerTestSettled, uatSettles } = require('./issue-closure.cjs');
const { unlessUnread } = require('./writer-standing.cjs');
const { PullReads } = require('./programme-job-heads.cjs');
const { ghFailure } = require('./programme-reads.cjs');

const NOT_KNOWN = null;
// The sign-off cell's words for a task that `of` answers for: `undefined` where it owes no test.
const UNREAD = 'its merged pull requests are not read yet, the next refresh does';
const owedText = pr => `UAT on PR #${pr} (its UAT line)`;
const dueText = pr => (pr === undefined ? 'Controller: close it' : pr === NOT_KNOWN ? UNREAD : `Owner: ${owedText(pr)}`);
// The findings that call a task ready to close, and `entries` without those on a task `owed` (what `of` gave) has an answer for.
const CLOSE_CODES = Object.freeze(['READY_TO_CLOSE', 'OWNER_OK_CLOSE']);
const withoutOwed = (entries, owed) => entries.filter(entry => !CLOSE_CODES.includes(entry.code) || !owed?.has(entry.issue));
// The same words read back, a close handed to the owner too; a note may follow them (`; quiet since <time>`).
const CELL = new RegExp(`(?:^|, |: )(?:Owner: UAT on PR #([1-9][0-9]*) \\(its UAT line\\)|(Controller: close it|Owner: OK to close)|(${UNREAD}))(?=; |$)`);
// What a sign-off cell says: { owed: the pull request whose test it names, close: whether it asks to close the task, unread:
// whether it says the merged pull requests are not read }, or null for any other cell.
function cellOf(text) {
  const match = CELL.exec(text || '');
  return match && { owed: match[1] ? Number(match[1]) : null, close: Boolean(match[2]), unread: Boolean(match[3]) };
}
const listOf = value => (Array.isArray(value) ? value : []);
// The merged pull requests a task's document lists, newest first. The list a refresh keeps has the newest merge first
// (programme-state.cjs prHistory); the task's own is newer than that list when it is not on it as merged.
function mergedOn(doc) {
  const merged = listOf(doc?.prs).filter(pr => pr.state === 'MERGED').map(pr => pr.number), own = doc?.pr?.state === 'MERGED' ? doc.pr.number : null;
  return own !== null && !merged.includes(own) ? [own, ...merged] : merged;
}
// Tasks whose linked pull requests one GitHub request reads.
const LINKS_AT_ONCE = 20;

class OwedTests {
  // `uatState(body)`: a pull request body's UAT verdict. `prBody(pr)`: its body, null when it could not be read.
  // `comments(issue)`: a task's comments. `links(issues)`: the pull requests GitHub links to each task, as
  // programme-state.cjs issuePullRequestLinks. `extra(read)`: a read the pass can do without: null when it has none to
  // spare, or it failed. `stored(issue)`: the task's document as it stood when the pass began, or null. `page`: how the
  // parent page is read back (programme-state.cjs findStateBlock, shownRevisions; programme-page-archive.cjs graphRowIssue, graphRowCells).
  // `takenBack`: takenBackBy's answer.
  constructor({ uatState, prBody, comments, links, extra, stored, page, takenBack }) { Object.assign(this, { uatState, prBody, comments, links, extra, stored, page, takenBack }); }

  // The closure guard's own reading of a pull request that took another back, null when it could not be read.
  static takenBackBy(transport, repository) {
    return (pr, by, at) => {
      const guard = new IssueClosureGuard({ transport, repository, deadlineMs: 120000, trainBump: require('../../../repo/scripts/toolkit-train-bump.cjs').trainBumpFiles });
      try { return guard.takenBack(pr, by, at); } catch { return null; }
    };
  }

  // The answers a command gives (`of`), read from GitHub now: a command has no pass behind it. Nothing is asked when no
  // task is finished, and what cannot be read is NOT_KNOWN, so running it again reads it.
  static now({ state, reader, parent, docs }) {
    const uatState = state.uatLineReader();
    if (!uatState) return null;
    const pulls = new PullReads({ transport: reader.transport, repository: reader.repository, failure: ghFailure });
    const prBody = pr => { const page = pulls.page(pr.number); return page && (page.body || ''); };
    const tests = new OwedTests({ uatState, prBody, takenBack: OwedTests.takenBackBy(reader.transport, reader.repository), comments: issue => reader.comments(issue), links: issues => reader.issuePullRequestLinks(issues, () => {}),
      extra: ask => { try { return ask(); } catch (error) { if (!error.code) throw error; return null; } } });
    return tests.of(state.closeCandidates(parent, docs), { comments: new Map() });
  }

  // What the parent page's own PROGRAMME GRAPH says now, read back from its STATE block: Map(task -> cellOf's answer
  // and `revision`, of the task's document it was drawn from). A block edited by hand (its hash no longer matches) says nothing.
  drawn(body) {
    const cells = new Map();
    if (!body) return cells;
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

  // The pull requests GitHub links to each of `issues`: Map(task -> list), without a task whose list came back short.
  linked(issues) {
    const found = new Map();
    for (let at = 0; at < issues.length; at += LINKS_AT_ONCE) {
      for (const [issue, link] of this.extra(() => this.links(issues.slice(at, at + LINKS_AT_ONCE))) || []) if (link.complete) found.set(issue, link.history);
    }
    return found;
  }

  // Whether the page's close still stands for a task this pass did not read: its document has not changed since, and no
  // result in hand says otherwise.
  stands(issue, doc, cell, comments) {
    return Boolean(cell?.close) && this.stored(issue)?.revision === cell.revision
      && !(comments && mergedOn(doc).some(number => unlessUnread(() => ownerTestResult(comments, number) === 'FAILED', true)));
  }

  // The answer for one task: `merged` are its merged pull requests, all of them when `whole`, and `known` the one the
  // page names now, which stays owed while a read fails. `undefined` is none owed.
  judge(issue, doc, { merged, whole, known, comments }) {
    let sure = whole, said = comments;
    for (const pr of merged) {
      const body = pr.body || this.extra(() => this.prBody(pr)), line = body === null ? null : this.uatState(body);
      if (line !== null && line !== 'OWNER_TEST_NEEDED') continue;
      const head = pr.head || (doc.pr?.number === pr.number ? doc.pr.head : null);
      // A settled UAT is recorded and this one's head was not read: it may be this one's. A test the page already names stays owed.
      if (!head && pr.number !== known && uatSettles(doc.uat, doc.uat?.at_head)) { sure = false; continue; }
      said ??= this.extra(() => this.comments(issue));
      const done = said ? ownerTestSettled(said, pr.number, { since: Date.parse(pr.merged_at) || -Infinity, recorded: uatSettles(doc.uat, head), takenBack: (...ask) => this.extra(() => this.takenBack(...ask)) }) : null;
      if (done) continue;
      if (pr.number === known || (line && done === false)) return pr.number;
      sure = false;
    }
    return sure ? undefined : NOT_KNOWN;
  }

  // Map(task -> the pull request whose owner test it still owes, or NOT_KNOWN) for the tasks `candidates` ([issue, document]).
  // `observed` is what a pass read, and `parentBody` the parent page as it stands; a command has neither.
  of(candidates, observed, parentBody = null) {
    const owed = new Map(), cells = this.drawn(parentBody);
    const seen = issue => observed.prGraph?.discovery?.get(issue);
    // A list that could not be read leaves only an owed test as known, now and for each drawing until one is read.
    const failed = issue => !seen(issue)?.landed && (seen(issue)?.complete === false || Boolean(cells.get(issue)?.unread));
    const left = candidates.filter(([issue, doc]) => seen(issue)?.landed || failed(issue) || !this.stands(issue, doc, cells.get(issue), observed.comments.get(issue)));
    const links = this.linked(left.map(([issue]) => issue).filter(issue => !seen(issue)?.landed && !failed(issue)));
    for (const [issue, doc] of left) {
      const list = seen(issue)?.landed ?? links.get(issue), known = cells.get(issue)?.owed ?? null, kept = mergedOn(doc);
      const landed = new Map(listOf(list).filter(pr => pr.state === 'MERGED').sort((a, b) => Date.parse(b.merged_at) - Date.parse(a.merged_at) || b.number - a.number).map(pr => [pr.number, pr]));
      for (const number of list ? kept : [known, kept[0]]) if (number && !landed.has(number)) landed.set(number, { number });
      const answer = this.judge(issue, doc, { merged: [...landed.values()], whole: Boolean(list), known, comments: observed.comments.get(issue) });
      if (answer !== undefined) owed.set(issue, answer);
    }
    return owed;
  }
}

module.exports = Object.freeze({ CLOSE_CODES, OwedTests, cellOf, dueText, owedText, withoutOwed });
