'use strict';

// A task's status in one read (`programme.cjs status`), for the controller to answer the owner from:
// per task, its board status and what it waits on, its DONE WHEN rows ticked out of all (rows moved
// to another task counted apart) and the accepted known limits that do not hold, the next step, the latest owner record and the newest close-out or
// progress comment, each with its link. It reads the stored state, each task's page and comments, and
// the parent's comments once per run, and writes nothing: no state, no GitHub, no journal.
// TaskStatusReader owns those reads; the line formats are pure functions below it.

const { recheck, BlockerFacts } = require('./programme-blockers.cjs');

const { MOVED } = require('./programme-child-rows.cjs');
const { lastCounted, userOf } = require('./writer-standing.cjs');
// The open findings the controller's turn-end read lists until each is answered.
const TURN_END_CODES = Object.freeze(['UNBLOCKED', 'BLOCKED_RECHECK', 'ROWS_UNTICKED', 'BOARD_ROW_STALE', 'NEXT_ACTION_STALE']);
const GENERATED = ['programme-trace intent=', 'programme-page-archive key=', '<!-- AI-AGENT-TOOLKIT:'];

// DONE WHEN rows of a task page: { ticked, total, moved }, where a moved row is one whose text says
// `moved to #<n>`, counted apart from the rest (ticked or not). Rows are read by the same walk as the
// graph's Progress count (programme-child-rows.cjs), so the two never disagree on the total: a page that cannot be read
// for certain counts one open row more in both.
// A task with rows set (private.rows) counts them as the sweep last saved their states: done over rows
// not dropped or moved, moved counted apart.
function taskProgress(rows, body, set = null) {
  if (set) {
    const states = require('./programme-rows.cjs').storedStates(set);
    const { done, counted } = require('./programme-rows.cjs').rowsCount(set, states);
    return { ticked: done, total: counted, moved: set.items.filter(item => states.get(item.id)?.state === 'moved').length };
  }
  const list = rows.doneWhenChecks(body);
  const moved = list.filter(row => MOVED.test(row.text)).length;
  const counted = list.filter(row => !MOVED.test(row.text));
  return { ticked: counted.filter(row => row.ticked).length, total: counted.length + (rows.unreadable(body) ? 1 : 0), moved };
}

function progressLine(progress) {
  if (!progress) return 'Rows: page not read';
  if (!progress.total && !progress.moved) return 'Rows: none on the page';
  return `Rows: ${progress.ticked}/${progress.total} ticked${progress.moved ? ` (${progress.moved} moved)` : ''}`;
}

// The newest owner record by an account that can write here among `said` (decision-history ownerRecords), or null.
function latestOwnerRecord(said) {
  const owner = [...said].sort((a, b) => String(a.entry.created_at).localeCompare(String(b.entry.created_at)));
  return lastCounted(owner)?.entry ?? null;
}

// A comment's first visible line, as written but with no comment or angle bracket, cut to limit.
function firstLine(text, limit = 200) {
  const visible = String(text || '').replace(/<!--[\s\S]*?(?:--!?>|$)/g, '');
  const line = visible.replace(/\r\n?/g, '\n').split('\n').map(part => part.replace(/[<>]/g, '').trim()).find(part => part && part !== '---') || '(no text)';
  return line.length > limit ? `${line.slice(0, limit - 1)}…` : line;
}

// The newest comment a person wrote on the task that is not a generated one, or null.
function latestComment(comments, isBot) {
  return comments.filter(comment => !isBot(comment) && !GENERATED.some(marker => String(comment.body || '').includes(marker)))
    .reduce((latest, comment) => (!latest || String(comment.created_at) >= String(latest.created_at) ? comment : latest), null);
}

// Task pages read per GraphQL request, and the newest comments each read takes with it. A task with
// more comments than that has them read whole over REST, so no owner record is missed.
const PAGE_BATCH = 20;
const PAGE_COMMENTS = 100;

class TaskStatusReader {
  // `state` is programme-state.cjs, `store` the state store, `reader` a ProgrammeGraphReader (its
  // transport and REST reads), `history` decision-history.cjs, `rows` programme-child-rows.cjs, `isBot`
  // the trace audit's bot test, `binding` the merged binding and `now` the clock (an ISO time).
  constructor({ state, store, reader, history, rows, isBot, binding, now }) {
    Object.assign(this, { state, store, reader, history, rows, isBot, binding, now });
    this.parentEntries = null;
  }

  // { parent, revision, tasks } for `issues` (a list of numbers), or every unfinished task under the
  // parent in the board's order (by queue number) when `issues` is null. A task with no stored document or no
  // page says so and invents nothing.
  read({ issues = null } = {}) {
    const { state, store, binding } = this;
    const parentDoc = store.read('parent', binding.parent_issue).doc;
    if (!parentDoc) throw new state.ProgrammeError('STATE_MISSING', `The programme parent #${binding.parent_issue} has no stored state.`);
    const snapshot = store.readSnapshot();
    const docOf = issue => store.snapshotDoc(snapshot, 'child', issue).doc || null;
    const docs = new Map(parentDoc.outcomes.map(outcome => [outcome.issue, docOf(outcome.issue)]));
    const facts = this.boardFacts(parentDoc, docs, { owedMerged: require('./programme-owed-tests.cjs').OwedTests.now({ state, reader: this.reader, parent: parentDoc, docs }) });
    const wanted = issues || state.graphOrder(parentDoc, docs, new Map()).filter(outcome => !state.isFinished(outcome, docs.get(outcome.issue))).map(outcome => outcome.issue);
    const pages = this.pages(wanted);
    const tasks = wanted.map(issue => this.task(issue, parentDoc, docs.has(issue) ? docs.get(issue) : docOf(issue), pages.get(issue) || null, facts));
    return { parent: binding.parent_issue, revision: parentDoc.revision, tasks };
  }

  // The board facts (state.boardFacts) for the documents read: the clock and the journal times the
  // status rule needs, read once through the store, and the open PRs' G2 verdicts, read once as the
  // board and show --queue read them, so a cell here is the board's (Fix due, not a plain Merge due).
  // `owedMerged` is what finished tasks' merged pull requests owe (programme-owed-tests.cjs), for a read that shows the cell.
  boardFacts(parentDoc, docs, { owedMerged = null } = {}) {
    const { state } = this;
    if (!this.verdictRead) this.verdictRead = state.readBoardVerdicts({ reader: this.reader, binding: this.binding, now: this.now() });
    return new state.BoardFactsReader({ store: this.store, now: this.now(), verdicts: this.verdictRead.verdicts, verdictsUnread: this.verdictRead.unread, owedMerged }).facts(parentDoc, docs);
  }

  // The controller's turn-end read (INT-TK421-1425): every started task that lists blockers
  // (state.blockerRecheckDue), each entry checked live (met, unmet, dead, lane, unreadable or unknown), with `toolkit x.y.z` checked against
  // `installedVersion`, the copy the app loads for a new chat ('' when it cannot be read: unknown); then
  // the open findings it must answer. Every BLOCKED task comes first, before any other started one
  // (INT-TK421-1675: blocked work is looked at first and cleared every time), then the rest in board order.
  // A blocker that is the lane's own wait (laneWait: naming the task itself or the parent, or a wait for a
  // build slot, a free lane or the pick order) reads `lane`, cleared like a met
  // one. Read-only, like read().
  turnEnd({ installedVersion = '' } = {}) {
    const { state, store, binding } = this;
    const { compareVersions } = require('../../../repo/scripts/toolkit-version.cjs');
    const parentDoc = store.read('parent', binding.parent_issue).doc;
    if (!parentDoc) throw new state.ProgrammeError('STATE_MISSING', `The programme parent #${binding.parent_issue} has no stored state.`);
    const snapshot = store.readSnapshot();
    const docs = new Map(parentDoc.outcomes.map(outcome => [outcome.issue, store.snapshotDoc(snapshot, 'child', outcome.issue).doc || null]));
    const request = (...args) => this.reader.transport.request(...args);
    const facts = new BlockerFacts({ request, repository: binding.repository, prefix: binding.record_prefix,
      history: this.history, readComments: n => this.reader.comments(n), version: () => (installedVersion || null), pageRows: require('./programme-moved-rows.cjs').rowReader({ request, repository: binding.repository }) });
    const board = this.boardFacts(parentDoc, docs);
    const blocked = state.graphOrder(parentDoc, docs, new Map())
      .filter(outcome => state.blockerRecheckDue(outcome, docs.get(outcome.issue)))
      .map(outcome => ({ issue: outcome.issue, status: state.statusCell(outcome, docs.get(outcome.issue), board),
        ...recheck(docs.get(outcome.issue).blockers, facts, compareVersions, { issue: outcome.issue, parent: binding.parent_issue }) }))
      .sort((a, b) => Number(b.status === state.NOW_BLOCKED) - Number(a.status === state.NOW_BLOCKED));
    const findings = state.openFindings(parentDoc.attention || []).filter(entry => TURN_END_CODES.includes(entry.code))
      .map(entry => ({ code: entry.code, issue: entry.issue, state: entry.state, raised_for: require('./programme-finding-facts.cjs').raisedFor(entry) }));
    return { parent: binding.parent_issue, revision: parentDoc.revision, installed: installedVersion || null, blocked, findings };
  }

  // Each issue's page and comments: Map<issue, { title, body, comments } | null> (null: no such issue).
  // One GraphQL request per PAGE_BATCH issues; a refused GraphQL request reads that batch over REST.
  pages(issues) {
    const found = new Map();
    for (let at = 0; at < issues.length; at += PAGE_BATCH) {
      const batch = issues.slice(at, at + PAGE_BATCH);
      const graph = this.graphPages(batch);
      for (const issue of batch) found.set(issue, graph ? graph.get(issue) : this.restPage(issue));
    }
    return found;
  }

  graphPages(batch) {
    const [owner, name] = this.binding.repository.split('/');
    const fields = batch.map(issue => `t${issue}: issue(number:${issue}) { title body comments(last:${PAGE_COMMENTS}) { pageInfo { hasPreviousPage } nodes { databaseId body createdAt url authorAssociation author { login __typename } } } }`).join('\n');
    const response = this.reader.transport.request('POST', 'graphql', { query: `query taskStatusPages($owner:String!,$name:String!){repository(owner:$owner,name:$name){${fields}}}`, variables: { owner, name } });
    const repository = response.json?.data?.repository;
    if (response.status !== 200 || !repository) return null;
    return new Map(batch.map(issue => {
      const node = repository[`t${issue}`];
      if (!node) return [issue, null];
      if (node.comments.pageInfo.hasPreviousPage) return [issue, { title: node.title, body: node.body || '', comments: this.reader.comments(issue) }];
      const comments = node.comments.nodes.map(comment => ({ id: comment.databaseId, body: comment.body, created_at: comment.createdAt, html_url: comment.url, author_association: comment.authorAssociation,
        user: userOf(comment.author) }));
      return [issue, { title: node.title, body: node.body || '', comments: this.reader.writers.bind(comments) }];
    }));
  }

  restPage(issue) {
    const facts = this.reader.issue(issue);
    return facts ? { title: facts.title, body: facts.body, comments: this.reader.comments(issue) } : null;
  }

  // The parent's comments, read once per run and only when a task has no owner record of its own or its page has a known limit.
  parentComments() { return this.parentRead ||= this.reader.comments(this.binding.parent_issue); }

  parentTrace() {
    const { binding } = this;
    if (!this.parentEntries) this.parentEntries = this.history.ownerRecords(binding.parent_issue, this.parentComments(), { repo: binding.repository, prefix: binding.record_prefix });
    return this.parentEntries;
  }

  task(issue, parentDoc, doc, page, facts) {
    const { state, binding } = this;
    const outcome = parentDoc.outcomes.find(entry => entry.issue === issue) || null;
    const comments = page?.comments || [];
    let record = null, unread = null;
    try {
      const own = this.history.ownerRecords(issue, comments, { repo: binding.repository, prefix: binding.record_prefix });
      record = latestOwnerRecord(own) || (issue === binding.parent_issue ? null : latestOwnerRecord(this.parentTrace().filter(({ entry }) => entry.mentions.includes(issue))));
    } catch (error) { if (error.code !== 'WRITER_UNREAD') throw error; unread = error.message; }
    const latest = latestComment(comments, this.isBot);
    return {
      issue,
      title: page?.title || null,
      page: Boolean(page),
      catalogued: Boolean(outcome),
      stored: Boolean(doc),
      status: outcome && doc ? state.statusCell(outcome, doc, facts) : null,
      waiting: outcome && doc ? state.waitingCell(outcome, doc, facts) : null,
      gate_from_state_only: Boolean(doc && !state.gateSessionRecorded(doc)),
      progress: doc?.private?.rows ? taskProgress(this.rows, '', doc.private.rows) : page ? taskProgress(this.rows, page.body) : null,
      // The accepted known limits that do not hold, each an open row the count above does not show.
      limits: page ? this.rows.openLimits(page.body, { issue, repository: binding.repository, prefix: binding.record_prefix, comments, seen: this.rows.knownLimits(page.body).length ? [[binding.parent_issue, this.parentComments()]] : [] }).map(({ line, problem }) => ({ line, problem })) : [],
      next: doc?.next_action || null,
      owner_record: record ? { record: record.record, date: record.date, summary: record.summary, url: record.url, on: record.issue } : null,
      ...(unread ? { owner_record_unread: unread } : {}),
      latest: latest ? { date: String(latest.created_at || '').slice(0, 10), line: firstLine(latest.body), url: latest.html_url || `https://github.com/${binding.repository}/issues/${issue}#issuecomment-${latest.id}` } : null,
    };
  }
}

// The turn-end read as text: each blocked task with every entry's result, then the open findings.
function formatTurnEnd(result) {
  const lines = [`Turn-end check of #${result.parent} (state revision ${result.revision}); installed Toolkit: ${result.installed || 'unknown'}.`];
  if (!result.blocked.length) lines.push('No started task lists a blocker.');
  for (const task of result.blocked) {
    const lane = task.entries.some(entry => entry.result === 'lane');
    const verdict = task.unblocked ? `UNBLOCKED: remove its blockers${lane ? ' (a blocker naming the task itself or the parent, or waiting for a free lane or the pick order, is no prerequisite: put that wait in next_action)' : ''} and resume it when a free lane comes to it: after a finished pull request to land and before new work, by its own queue number` : task.dead ? `a blocker can never be met (${[...new Set(task.entries.map(entry => entry.result === 'dead' && entry.why).filter(Boolean))].join('; ')}): rewrite it`
      : task.unreadable ? 'recheck its free-text blocker by hand' : 'still blocked';
    lines.push('', `#${task.issue} ${task.status}: ${verdict}`);
    for (const entry of task.entries) lines.push(`- ${entry.result}: ${entry.text}${entry.why ? ` (${entry.why})` : ''}`);
  }
  lines.push('', result.findings.length ? `Open findings to answer: ${result.findings.map(entry => `${entry.code} #${entry.issue}${entry.state === 'acknowledged' ? ' (acknowledged)' : ''}`).join(', ')}` : 'Open findings to answer: none.',
    ...result.findings.filter(entry => entry.raised_for).map(entry => `- ${entry.code} #${entry.issue}: ${entry.raised_for}`));
  return `${lines.join('\n')}\n`;
}

// After `trace` printed its decision history (exit code `code`): the task's open findings, each with what it was raised
// for. One that could not be read is said, never none. With --json the output stays the decision history alone;
// `attention --json` holds the findings.
function traced(code, { issue, out, json, read }) {
  if (json) return code;
  const state = require('./programme-state.cjs');
  let lines;
  try {
    const open = state.openFindings(read()).filter(entry => entry.issue === issue);
    lines = [`Open findings on #${issue}: ${open.length || 'none'}.`, ...open.map(entry => `- ${entry.state === 'acknowledged' ? '(acknowledged) ' : ''}${state.findingText(entry)}`)];
  } catch (error) {
    if (!error.code) throw error;
    lines = [`Open findings on #${issue}: not read (${error.code}).`];
  }
  out.write(`\n${lines.join('\n')}\n`);
  return code;
}

// The text the command prints: one block per task.
function formatStatus(result) {
  const lines = [`Status of ${result.tasks.length} task${result.tasks.length === 1 ? '' : 's'} under #${result.parent} (state revision ${result.revision}). Answer the owner from these lines, not from row counts alone.`];
  for (const task of result.tasks) {
    lines.push('', `#${task.issue}${task.title ? ` ${task.title}` : ''}`);
    if (!task.page) lines.push('- No such issue could be read.');
    if (!task.catalogued) lines.push('- Not in the programme catalogue.');
    if (!task.stored) lines.push('- No stored state.');
    if (task.status) lines.push(`- ${task.status} · Waiting on: ${task.waiting}${task.gate_from_state_only ? ' (gate read from its state alone: no session entry)' : ''}`);
    const limits = task.limits || [];
    lines.push(`- ${progressLine(task.progress)}${limits.length ? `; ${limits.length} accepted known limit${limits.length === 1 ? '' : 's'} not holding (${limits.map(entry => `line ${entry.line}: ${entry.problem}`).join('; ')})` : ''}`);
    lines.push(`- Next: ${task.next || 'none recorded'}`);
    const record = task.owner_record;
    lines.push(`- Owner record: ${record ? `${record.record} ${record.date}${record.on === task.issue ? '' : ` on #${record.on}`}: ${record.summary} ${record.url}` : task.owner_record_unread ? `not read. ${task.owner_record_unread}` : 'none'}`);
    lines.push(`- Latest: ${task.latest ? `${task.latest.date}: ${task.latest.line} ${task.latest.url}` : 'no comment yet'}`);
  }
  return `${lines.join('\n')}\n`;
}

module.exports = { TaskStatusReader, formatStatus, formatTurnEnd, traced, TURN_END_CODES, taskProgress, latestOwnerRecord, latestComment, progressLine, firstLine };
