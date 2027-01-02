'use strict';

// ROWS_UNTICKED (work queue, INT-TK421-1427), raised on the first pass that sees the merge, for a pull request that
// names a task (programme-rows.cjs namedTasks) and merged on or after `since`:
//   - with no rows line for it. A record comment on the task (a record ID of the binding's prefix, from an account that
//     can write here) that names the pull request and holds a readable rows line for the task settles it, as does an
//     edited body;
//   - (#1808 S2, INT-TK421-1631) whose rows line settles a DONE WHEN row whole, with no later merged pull request taking
//     it back `(undo)`, that the page still shows unticked. An id is the number of a DONE WHEN checkbox row
//     (doneWhenChecks); one no row has claims nothing here (ROWS_CLAIM and the body check own bad claims), and one that
//     two rows share is named. Ticking the rows resolves it.
// A record comment that names a pull request alone, made at or after its merge (RowRecords.claim), stands in for its body's
// line on both counts, the newest such record winning. On a page with no row numbers yet an id is the row's place when
// the pull request merged, so once a row is added above it the controller records the rows as the page numbers them now
// (G2 M1 on PR 1888). A comment with a rows line that was found and not counted is named beside it with its link and the
// one reason (#1808 row 286), never quoted. `rows` is programme-rows.cjs, passed in, not required: it reads back through
// programme-state.cjs, which requires this file.

const { doneWhenChecks } = require('./programme-child-rows.cjs');
const { entriesFromComments } = require('./decision-history.cjs');
const { commentTagLabel, isArchiveComment, splitTag } = require('./decision-tags.cjs');
const { INDEX_COMMENT_MARKER, isBot, recordId } = require('./decision-trace-audit.cjs');
const facts = require('./programme-finding-facts.cjs');
const { standing, writes } = require('./writer-standing.cjs');

const time = value => Date.parse(value ?? '');
// Whether `text` holds a record ID of another series than `prefix`: the same words with another number in them
// (`INT-TK1808-16` where `INT-TK421-` counts). One a `SUPERSEDES=` names is the record replaced, not its own.
const otherSeries = (text, prefix) => {
  const shape = value => value.replace(/\d+/g, '0');
  return text.replace(/SUPERSEDES=[A-Za-z0-9._-]+/g, ' ').split(/[^A-Za-z0-9._-]+/).filter(word => word.length <= 60).map(word => /^(.*?)(?<!\d)\d+[._-]*$/.exec(word)?.[1])
    .some(series => series && series !== prefix && shape(series) === shape(prefix));
};
const oldestFirst = (a, b) => (time(a.created_at) || 0) - (time(b.created_at) || 0) || Number(a.id) - Number(b.id);

// The rows records among the comments of task `issue`, as read. Who wrote a comment is asked for last, once it holds a
// record that would count (writer-standing.cjs): `claim` throws WriterUnread when that could not be read.
class RowRecords {
  constructor(issue, comments, { rows, repository, prefix }) {
    Object.assign(this, { issue, rows, repository, prefix, comments: [...comments].sort(oldestFirst), read: new Map() });
    this.byId = new Map(this.comments.map(comment => [String(comment.id), comment]));
    this.records = entriesFromComments(issue, this.comments, { repo: repository, prefix }).entries.filter(entry => entry.record);
    this.recorded = new Set(this.records.map(entry => entry.id));
  }

  // The rows lines of a comment for this task, each { parsed }: the plain ones, else one that does not read (`marked`) where
  // a person sees such a line behind marks that keep it from being read as one (#1808 row 303).
  lines(comment) {
    if (!this.read.has(comment)) {
      const { text } = splitTag(comment.body);
      const plain = this.rows.countedLines(text, { record: true }).map(({ line, parsed }) => ({ parsed, task: /^Rows(?:\s*#?(\d+))?\s*:/.exec(line) }))
        .filter(({ parsed, task }) => (parsed ? [null, this.issue].includes(parsed.task) : task && [undefined, String(this.issue)].includes(task[1])));
      this.read.set(comment, plain.length || !this.rows.drawsRowsLine(text, this.issue) ? plain : [{ parsed: null, marked: true }]);
    }
    return this.read.get(comment);
  }

  // The newest record that counts for a merged pull request ({ number, merged_at }): { entry, claim }, or null. A record
  // made before the merge (a plan, say) speaks for no merged pull request (PR 1888 G2 L3).
  newest(pr) {
    return this.records.filter(entry => time(entry.created_at) >= time(pr.merged_at))
      .map(entry => ({ entry, claim: this.rows.recordClaim(entry.text, { task: this.issue, pr: pr.number }) }))
      .findLast(found => found.claim && writes(this.byId.get(found.entry.id))) || null;
  }

  claim(pr) { return this.newest(pr)?.claim || null; }

  // The newest comment with a rows line for this task and that pull request that is not counted, and the one reason:
  // { pr, why, url, series? }, or null with none, or with a counted record after it. One that names the pull request comes before one
  // that names none, one from an account that can write here before any other's, and a plain line before a marked one, so
  // none is hidden.
  passedOver(pr) {
    const { entry: counted, claim } = this.newest(pr) || {};
    const found = this.comments.filter(comment => !counted || claim.unsure || oldestFirst(comment, counted) > 0)
      .map(comment => ({ comment, why: this.reason(comment, pr) })).filter(entry => entry.why);
    const own = found.filter(entry => entry.why !== 'author');
    const newest = list => list.filter(entry => !this.lines(entry.comment)[0].marked).at(-1) || list.at(-1);
    const last = newest(own.filter(entry => this.about(entry.comment, pr) === 'this')) || newest(own) || newest(found);
    return last ? { pr: pr.number, why: last.why, url: `https://github.com/${this.repository}/issues/${this.issue}#issuecomment-${last.comment.id}`, ...(facts.ID_REASONS.includes(last.why) ? { series: this.prefix } : {}) } : null;
  }

  // What a comment is about by the numbers in it: 'this' pull request in any form (`PR #60`, `PR 60`, `#60`, its link),
  // 'other' for another number alone, or 'none' when it holds none but the task's own.
  about(comment, pr) {
    const text = String(comment.body ?? ''), here = this.repository.toLowerCase();
    const said = [...text.matchAll(/(?<![\w/&])#(\d+)|\b(?:PR|pull request)s? ?#?(\d+)|github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/gi)]
      .filter(([, , , repository]) => !repository || repository.toLowerCase() === here).map(([, hash, word, , link]) => Number(hash ?? word ?? link));
    if (said.includes(pr.number)) return 'this';
    const elsewhere = [...text.matchAll(/#(\d+)|\/pull\/(\d+)/g)].map(([, hash, link]) => Number(hash ?? link));
    return [...said, ...elsewhere].some(number => number !== this.issue) ? 'other' : 'none';
  }

  // Why one comment is not counted for the pull request; null when it is, or is about something else: no rows line for
  // this task, or another number alone. What a new comment alone puts right comes first. One that names no pull request
  // at all is said only when it reads as a claim made since the merge: a row dropped or moved needs none named. An author
  // whose right to write here could not be read is never given as the reason.
  reason(comment, pr) {
    if (isArchiveComment(comment.body) || String(comment.body ?? '').includes(INDEX_COMMENT_MARKER)) return null;
    const { text } = splitTag(comment.body), tag = commentTagLabel(comment.body), lines = this.lines(comment);
    if (!lines.length) return null;
    const named = new Set([...text.matchAll(/\bPR #(\d+)\b/g)].map(match => Number(match[1])));
    const about = this.about(comment, pr);
    if (about === 'other') return null;
    const who = () => (isBot(comment) ? 'other' : standing(comment)), early = time(comment.created_at) < time(pr.merged_at);
    if (about === 'none') return !early && lines.some(({ parsed }) => parsed && (parsed.none || parsed.items.some(item => ['done', 'part', 'undo'].includes(item.kind)))) && who() === 'writer' ? 'unnamed' : null;
    if (who() === 'other') return 'author';
    if (early) return 'early';
    if (!this.recorded.has(String(comment.id))) return recordId(tag, this.prefix) ? 'above' : otherSeries(`${tag ?? ''}\n${text}`, this.prefix) ? 'other_series' : 'untagged';
    if (named.size > (named.has(pr.number) ? 1 : 0)) return 'several';
    if (!named.has(pr.number)) return 'unnamed';
    return lines.some(line => line.parsed && !line.parsed.unsure) ? null : 'unreadable';
  }
}

// One task's finding as a list (none or one), its detail naming each pull request. `seen` is its merged pull requests as
// the pass read them, `comments` its comments (undefined when not read), `page` its body, null for a task with rows set,
// which tick themselves, and `open` its open finding. `fact_at` is the newest merge named, so a dispose answers the merges
// it saw and a later one opens it again. Train carriers are left out (their members answer). A pass that did not read
// the pull requests or the comments decides nothing: the open finding is carried as it stands (unreadComments). A record
// whose author could not be read ticks nothing and clears nothing: the finding says it is not known (`comments`).
function rowsUnticked({ issue, seen, comments, page, open, since, prBody, binding, rows: reader }) {
  const carry = () => (open ? [Array.isArray(comments) ? { code: open.code, issue, detail: facts.factsText(open) } : unreadComments(open)] : []);
  if (!seen?.complete || !Array.isArray(seen.merged)) return carry();
  const due = seen.merged.filter(pr => time(pr.merged_at) >= since).map(pr => ({ ...pr, body: prBody(pr) }));
  if (due.some(pr => pr.body === null)) return carry();
  const read = due.map(pr => ({ pr, ...reader.prClaims(pr.body, { parent: binding.parent_issue, repository: binding.repository }) })).filter(entry => entry.tasks.includes(issue));
  const settles = claim => Boolean(claim) && !claim.unsure;
  const unlined = read.filter(entry => !settles(entry.claims.get(issue)));
  if (!unlined.length && (page === null || !read.length)) return [];
  if (!Array.isArray(comments)) return carry();
  const records = new RowRecords(issue, comments, { rows: reader, repository: binding.repository, prefix: binding.record_prefix });
  // The pull requests whose newest record is by an account whose right to write here could not be read.
  const unread = new Set();
  const claim = pr => {
    try { return records.claim(pr); } catch (error) { if (error.code !== 'WRITER_UNREAD') throw error; unread.add(pr.number); return null; }
  };
  const list = read.filter(entry => !settles(claim(entry.pr) || entry.claims.get(issue))).map(entry => ({ pr: entry.pr.number, why: 'unlined' }));
  if (page !== null) {
    const checks = doneWhenChecks(page), unticked = new Set(checks.filter(row => !row.ticked).map(row => row.id));
    const shared = new Set(checks.filter(row => row.id === null).map(row => row.number));
    const items = entry => (claim(entry.pr) || entry.claims.get(issue))?.items || [];
    const undone = (id, at) => read.some(entry => time(entry.pr.merged_at) > at && items(entry).some(item => item.id === id && item.kind === 'undo'));
    for (const entry of [...read].sort((a, b) => time(a.pr.merged_at) - time(b.pr.merged_at) || a.pr.number - b.pr.number)) {
      const settled = items(entry).filter(item => item.kind === 'done' && !undone(item.id, time(entry.pr.merged_at))).map(item => item.id);
      for (const [why, rows] of [['unticked', settled.filter(id => unticked.has(id))], ['shared', settled.filter(id => shared.has(id))]]) if (rows.length) list.push({ pr: entry.pr.number, why, rows });
    }
  }
  if (!list.length) return unread.size && open ? [unreadComments(open)] : [];
  const byNumber = new Map(read.map(entry => [entry.pr.number, entry.pr]));
  const newest = list.map(fact => byNumber.get(fact.pr)).reduce((a, b) => (time(b.merged_at) > time(a.merged_at) ? b : a));
  const diagnostics = facts.bounded(list);
  const notes = [...new Set(diagnostics.list.map(fact => fact.pr))].filter(number => !unread.has(number)).map(number => records.passedOver(byNumber.get(number))).filter(Boolean);
  if (notes.length) diagnostics.notes = notes;
  if (unread.size) diagnostics.comments = 'unread';
  return [{ code: 'ROWS_UNTICKED', issue, detail: facts.factsText({ code: 'ROWS_UNTICKED', diagnostics }), diagnostics, fact_at: new Date(newest.merged_at).toISOString(), fact_pr: newest.number }];
}

// The open finding `open` of a task whose comments, or a record's author, a pass could not read: carried, and saying so, since a record made
// meanwhile, or one it does not name, would not show.
function unreadComments(open) {
  const diagnostics = open.diagnostics && { ...open.diagnostics, comments: 'unread' };
  return { code: open.code, issue: open.issue, detail: diagnostics ? facts.factsText({ ...open, diagnostics }) : facts.UNREAD_COMMENTS, ...(diagnostics ? { diagnostics } : {}) };
}

module.exports = Object.freeze({ RowRecords, rowsUnticked, unreadComments });
