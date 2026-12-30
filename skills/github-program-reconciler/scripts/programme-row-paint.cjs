'use strict';

// Draw on write. After a controller command saves a task's state, the row painter draws that task's
// STATE block and its PROGRAMME GRAPH row on the programme page from the stored documents alone, so
// the board shows the write within a minute without a full pass. After ack and dispose it draws the
// programme page's attention line in CURRENT. It reads no GitHub facts (no pull requests, comments or
// sub-issue lists): only the pages it draws, in one request, and the task's newest checkpoint time from
// the store when the status rule needs it. The full pass still redraws every page, and the nightly
// audit corrects any drift from facts the store does not hold.
//
// The rule every page writer follows (programme-state.cjs pageWriteDecision): only the parent's holder
// draws; a frozen or closed task page is never drawn here; a page that shows a newer store revision
// than the writer's snapshot is skipped, but where only the programme page's parent revision is newer (another
// task's write drew it first) the painter reads the parent record again and draws from that (parentFor); a broken
// block is left to the pass, which reports it. Every other
// open row keeps its text but its Queue #, which is drawn from the same parent document, and the rows are
// put back in order, so the numbers and the places on the page always come from one read. The number
// command draws the whole column the same way (paintNumbers). A page whose text would not change gets no
// edit, so an ordinary write makes at most two edits. GitHub has no compare-and-swap on an issue
// edit, so each written page is read back with its two newest edits, in the same request. A page another
// writer changed after this edit, or before it (the edit under this one is not the page the painter read,
// so this edit dropped that writer's change), is drawn once more from that writer's text, and if it still
// does not read back, a redraw-due mark goes into the task's (or, for CURRENT, the parent's) pending
// effects, which makes the next pass read and redraw it. GitHub may list an edit a little after the page shows
// it: a read-back whose edit list does not show this edit yet is read again after a wait (LIST_WAITS), and one
// that still does not show it proves nothing about what the edit replaced, so the page is marked too, never
// reported done. The painter never fails the command: the state write already stands.
//
// GitHub's limits: its REST and GraphQL rate-limit docs allow about 80 content-generating requests a
// minute and 500 an hour, web actions included, and do not say which requests are content-generating.
// The painter takes every request but a read as one, so on a busy hour (162 controller writes in one, each
// with its store writes and up to two edits) the hour can pass 500. So the programme commands on this
// computer count each content write they send (ContentWrites), and from HOLD_AT in the last hour on the
// painter sends no edit and marks its pages, leaving the rest of the hour to the store writes every command
// must make. Past that, GitHub refuses with a 403 or 429: from the first refused edit or page read under a
// rate limit the command sends no more edits or page reads and marks the pages for the next pass, which the
// cloud sweep runs with the governance App's tokens, not this computer's sign-in; a store write GitHub refuses
// stops its own command with GitHub's answer, so nothing is lost, and the same command run again later goes through.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const state = require('./programme-state.cjs');
const { byNumber } = require('./programme-queue-numbers.cjs');
const { rateLimited } = require('./required-checks.cjs');
const { readAhead, readLatest, readsOnly } = require('./programme-joined-reads.cjs');

// A graph row: Task, Child #, Status, Waiting on, Last Updated and Queue #. A row of an older layout
// (no Queue #) does not read, so the painter leaves that page to the pass, which draws the new layout.
const ROW = /^\|((?:\\\||[^|])*)\|#([1-9][0-9]*)\|((?:\\\||[^|])*)\|((?:\\\||[^|])*)\|((?:\\\||[^|])*)\|((?:\\\||[^|])*)\|$/;
const REVISION_LINE = /^<!-- programme-state parent=(\d+)@(\d+) children=((?:\d+:\d+)?(?:,\d+:\d+)*) -->$/;
const ATTENTION_LINE = /^\*\*.*\*\* · (Holds: \d+ · Full list: `programme\.cjs attention`)$/;
const GENERATED_LINE = /^_Generated from the programme state \(revision \d+\)\./;
// The finished rows' statuses, in the order the graph lists them after the open rows (graphOrder). Any other
// status is an open task's, a word of another Toolkit release included, so a page that release drew keeps its
// numbers and its order.
const FINISHED = Object.freeze(['COMPLETED', 'RETIRED']);
// The answers GitHub gives an edit it refuses: under its content and secondary rate limits, or for want of
// permission; either way no further edit would land.
const REFUSED_EDIT = new Set([403, 429]);
// The newest edits a page's read-back reads: this painter's own edit and the one under it.
const READ_BACK_EDITS = 2;
// How often, and how far apart, a read-back whose edit list does not show the painter's edit yet is read again.
const LIST_WAITS = 3;
const LIST_WAIT_MS = 1500;
const waitMs = ms => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
// GitHub's content limit is 500 writes an hour (see the header); from this many in the last hour the painter
// holds its pages, a fifth of the hour left for the store writes every command must make and for writes no
// programme command counts (comments, pull requests).
const HOUR_MS = 3600 * 1000;
const HOLD_AT = 400;
const sameText = (a, b) => String(a ?? '').replace(/\r\n/g, '\n') === String(b ?? '').replace(/\r\n/g, '\n');

// The graph block's lines with each table row parsed: { at, issue, status, text } by line index.
function graphRows(lines) {
  return lines.map((line, at) => {
    const match = ROW.exec(line);
    return match ? { at, issue: Number(match[2]), status: match[3], text: line } : null;
  }).filter(Boolean);
}

// The graph block body drawn from `parentDoc`: every open row's Queue # (programme-state.cjs queueCell), and
// the open rows by queue number, whatever their status (graphOrder); finished rows keep their order, after the
// open ones. With `task` ({ issue, row: { status, text }, revision }) that task's row and revision are replaced too, a
// task just finished going last among the rows of its status. The revision line names the parent revision drawn, so a writer
// holding an older one leaves the page alone (pageAhead). Null when the block has no row for the task.
function redrawRows(blockBody, parentDoc, task = null) {
  const lines = String(blockBody).split('\n');
  const rows = graphRows(lines);
  if (task && !rows.some(entry => entry.issue === task.issue)) return null;
  const catalogued = new Map((parentDoc.outcomes || []).map(outcome => [outcome.issue, outcome]));
  const rank = entry => FINISHED.indexOf(entry.status);
  const open = entry => rank(entry) === -1;
  const drawn = rows.map(entry => {
    if (entry.issue === task?.issue) return { ...entry, ...task.row, last: entry.status !== task.row.status };
    const outcome = catalogued.get(entry.issue);
    // A row the catalogue does not list stays as drawn, after the rows it does.
    return outcome ? { ...entry, text: `${entry.text.slice(0, entry.text.lastIndexOf('|', entry.text.length - 2) + 1)}${state.queueCell(outcome, !open(entry))}|` } : entry;
  });
  const order = (a, b) => rank(a) - rank(b)
    || (open(a) ? Number(!catalogued.has(a.issue)) - Number(!catalogued.has(b.issue)) || (catalogued.has(a.issue) ? byNumber(catalogued.get(a.issue), catalogued.get(b.issue)) : 0) : Number(Boolean(a.last)) - Number(Boolean(b.last)))
    || a.at - b.at;
  const sorted = [...drawn].sort(order);
  rows.forEach((entry, index) => { lines[entry.at] = sorted[index].text; });
  return lines.map(line => {
    const match = REVISION_LINE.exec(line);
    if (!match) return line;
    const children = new Map(match[3].split(',').filter(Boolean).map(pair => pair.split(':').map(Number)));
    if (task) children.set(task.issue, task.revision);
    const listed = [...children].sort((a, b) => a[0] - b[0]).map(([number, at]) => `${number}:${at}`).join(',');
    return `<!-- programme-state parent=${match[1]}@${parentDoc.revision} children=${listed} -->`;
  }).join('\n');
}

// The CURRENT block body with its attention line, the open PASS_STOPPED lines under it and its
// revision redrawn from `parentDoc`; the In progress list and the holds count stay as drawn. Null when
// the block does not have the lines this needs.
function currentWithAttention(blockBody, parentDoc, now) {
  const lines = String(blockBody).split('\n');
  const at = lines.findIndex(line => ATTENTION_LINE.test(line));
  const generated = lines.findIndex(line => GENERATED_LINE.test(line));
  if (at === -1 || generated === -1) return null;
  const tail = ATTENTION_LINE.exec(lines[at])[1];
  const stopped = state.openFindings(parentDoc.attention).filter(entry => entry.code === 'PASS_STOPPED')
    .map(entry => `- ${entry.state === 'acknowledged' ? '(acknowledged) ' : ''}${state.findingText(entry)}`);
  const head = lines.slice(0, at).map((line, index) => (index === generated ? line.replace(/\(revision \d+\)/, `(revision ${parentDoc.revision})`) : line));
  return [...head, `**${state.attentionLine(parentDoc.attention, now)}** · ${tail}`, ...stopped].join('\n');
}

// The body with one managed block replaced in place, in the body's own line ending; null when it
// would not read back where the next pass looks.
function withBlock(body, block, name, blockBody, version) {
  const eol = /\r\n/.test(body) ? '\r\n' : '\n';
  const next = `${body.slice(0, block.start)}${state.renderBlock(blockBody, version, name).split('\n').join(eol)}${body.slice(block.end)}`;
  try { return state.assertBlocksReadBack(next, [[name, blockBody]], 'the page'); } catch (error) { if (error.code === 'MANAGED_BLOCK_BROKEN') return null; throw error; }
}

// This computer's count of the content writes its programme commands sent to GitHub in the last hour (see the
// header): one line per write, its time in milliseconds, appended as the write is sent, so commands running at once
// each add their own line. Once the file holds PRUNE_AT lines the ones older than an hour are dropped; a line another
// command appends during that rewrite can be lost, which only makes the count a little low. A count that cannot be
// read or written counts nothing more: the painter then draws as it did before it counted, and GitHub's own refusal
// still stops it.
const PRUNE_AT = 2000;
class ContentWrites {
  // `file` holds the count; `now` the clock, in milliseconds.
  constructor({ file, now = () => Date.now() }) {
    this.file = file;
    this.now = now;
  }

  // This computer's count for a programme command, one for every repository, since GitHub's limit is the signed-in
  // account's. None in the cloud sweep (`cloud`), which writes with the governance App's tokens under their own
  // limit, nor in a test that supplies the origin and no count file (`deps.contentWritesFile`).
  static onThisComputer(cloud, deps = {}) {
    if (cloud || (deps.originUrl && !deps.contentWritesFile)) return null;
    const file = deps.contentWritesFile || path.join(deps.home || os.homedir(), '.ai-agent-toolkit', 'user-state', 'programme-content-writes.log');
    return new ContentWrites({ file, now: () => (deps.now ? Date.parse(deps.now()) : Date.now()) });
  }

  // Whether a request is a content write: any request but a read, a GraphQL query being a read and a mutation not.
  static counts(method, endpoint, body) { return !readsOnly(method, endpoint, body); }

  record() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.appendFileSync(this.file, `${this.now()}\n`);
    } catch { /* not counted: see above */ }
  }

  // The content writes in the hour up to now.
  spent() {
    let lines;
    try { lines = fs.readFileSync(this.file, 'utf8').split('\n').filter(Boolean); } catch { return 0; }
    const since = this.now() - HOUR_MS;
    const recent = lines.filter(line => Number(line) > since);
    if (lines.length >= PRUNE_AT) {
      try { fs.writeFileSync(this.file, recent.map(line => `${line}\n`).join('')); } catch { /* pruned next time */ }
    }
    return recent.length;
  }

  // `transport` with each content write counted as it is sent.
  counting(transport) {
    return Object.assign(Object.create(transport), { request: (method, endpoint, body, options) => {
      if (ContentWrites.counts(method, endpoint, body)) this.record();
      return transport.request(method, endpoint, body, options);
    } });
  }
}

// The plan for a page once another session holds the parent.
const holderChanged = () => ({ decision: 'refuse', detail: 'the parent changed holder after the write; the next pass draws the pages' });

class RowPainter {
  // `transport` and `repository` reach the governed repository; `store` holds the documents (and the
  // checkpoint journals); `writer` is the session that made the write; `version` the Toolkit version
  // that draws the blocks; `now` the command's clock (ISO text); `pause` waits a number of milliseconds;
  // `contentWrites` is this computer's count of content writes (ContentWrites), null where none is kept.
  // `tail` is what the command does after its save (programme-save-tail.cjs), null for one with nothing more to do.
  constructor({ transport, repository, store, writer, version, now, pause = waitMs, contentWrites = null, tail = null }) {
    this.tail = tail;
    this.transport = transport;
    this.repository = repository;
    this.store = store;
    this.writer = writer;
    this.version = version;
    this.now = now;
    this.pause = pause;
    this.contentWrites = contentWrites;
    this.reader = new state.ProgrammeGraphReader({ transport, repository });
    this.mutator = new state.GitHubMutator({ transport, repository });
    // Why GitHub stopped this command's drawing, once it refused an edit or refused a page read under a
    // rate limit: no further edit or page read is sent, rather than retrying into the limit.
    this.stopped = null;
  }

  // What paintTask reads, for a caller to make ahead (programme-joined-reads.cjs): the newest checkpoint times where its
  // row needs them, and what its first edit stands on. None for a writer who draws nothing.
  static reads({ store, repository, issue, child, parentDoc, writer }) {
    const outcome = (parentDoc.outcomes || []).find(entry => entry.issue === issue);
    if (!outcome || !writer || !state.isHolder(parentDoc, writer)) return [];
    return [...(state.journalsNeeded(outcome, child).length ? store.early.toReadJournals([issue]) : []), ...RowPainter.beforeEdit({ store, repository, issue, parentDoc })];
  }

  // The two pages, and the parent document that says who holds it now.
  static beforeEdit({ store, repository, issue, parentDoc }) {
    return [RowPainter.pagesRead(repository, [issue, parentDoc.parent_issue]), ...store.early.toRead('parent', parentDoc.parent_issue)];
  }

  // After a write to task `issue`: its STATE block and its row, from `child` (the document just
  // written) and `parentDoc` (the parent document the write was authorised against).
  paintTask({ issue, child, parentDoc }) {
    const refused = this.refusal(parentDoc);
    if (refused) return refused;
    const outcome = (parentDoc.outcomes || []).find(entry => entry.issue === issue);
    if (!outcome || !child) return { task: { outcome: 'SKIPPED', detail: 'no catalogued task or document' }, parent: { outcome: 'SKIPPED', detail: 'no catalogued task or document' } };
    const parentNumber = parentDoc.parent_issue;
    // The status rule reads each live gate's newest checkpoint time (BoardFactsReader).
    const wanted = state.journalsNeeded(outcome, child).map(assignment => ({ issue, assignment }));
    const times = wanted.length ? this.store.journalTimes(wanted) : new Map();
    const journals = new Map([[issue, new Map(wanted.map(({ assignment }) => [assignment, times.get(`${issue}:${assignment}`) ?? null]))]]);
    // The handover file is drawn first, so that the pages and the parent's fence are the last thing read before an edit:
    // the ones that came with the save's read-back, unless anything had to be asked for since.
    this.tail?.drawFile();
    readLatest(this.transport, RowPainter.beforeEdit({ store: this.store, repository: this.repository, issue, parentDoc }));
    const pages = this.readPages([issue, parentNumber]);
    const taskPage = pages.get(issue) || null;
    const plans = [
      { number: issue, mark: { kind: 'child', number: issue }, plan: page => this.taskPlan(page, issue, child, outcome) },
      { number: parentNumber, mark: { kind: 'child', number: issue }, plan: page => this.rowPlan(page, issue, child, parentDoc, taskPage, journals) },
    ];
    const [task, parent] = this.draw(plans, pages, parentDoc);
    return { task, parent: ['DONE', 'UNCHANGED'].includes(parent.outcome) ? parent : { ...parent, detail: `the graph row of #${issue} was not drawn: ${parent.detail}` } };
  }

  // After ack or dispose: the attention line of the programme page's CURRENT block, from `parentDoc`
  // (the parent document just written). The answer to a ready close also says whose close it is, so that task's
  // row is drawn too.
  paintAttention({ parentDoc, finding = null }) {
    const refused = this.refusal(parentDoc);
    if (refused) return { current: refused.task };
    const parentNumber = parentDoc.parent_issue;
    const pages = this.readPages([parentNumber]);
    const [current] = this.draw([{ number: parentNumber, mark: { kind: 'parent', number: parentNumber }, plan: page => this.currentPlan(page, parentDoc) }], pages, parentDoc);
    const child = finding?.code === 'READY_TO_CLOSE' ? this.store.read('child', finding.issue).doc : null;
    return { current, ...(child ? this.paintTask({ issue: finding.issue, child, parentDoc }) : {}) };
  }

  // After the number command: the programme page's Queue # column and row order, from `parentDoc` (the parent
  // document just written).
  paintNumbers({ parentDoc }) {
    const refused = this.refusal(parentDoc);
    if (refused) return { graph: refused.task };
    const parentNumber = parentDoc.parent_issue;
    const pages = this.readPages([parentNumber]);
    const [graph] = this.draw([{ number: parentNumber, mark: { kind: 'parent', number: parentNumber }, plan: page => this.numbersPlan(page, parentDoc) }], pages, parentDoc);
    return { graph };
  }

  // Only the parent's holder draws (pageWriteDecision), with a known Toolkit version.
  refusal(parentDoc) {
    const holder = Boolean(this.writer && this.writer.by_hash !== true && state.isHolder(parentDoc, this.writer));
    if (state.pageWriteDecision({ writer: 'painter', holder }) === 'refuse') {
      const skipped = { outcome: 'NOT_DRAWN', detail: 'this session does not hold the parent; the next pass draws the pages' };
      return { task: skipped, parent: skipped };
    }
    if (!this.version) {
      const skipped = { outcome: 'SKIPPED', detail: 'the Toolkit version could not be read; the next pass draws the pages' };
      return { task: skipped, parent: skipped };
    }
    return null;
  }

  // The parent document to draw `page` from: `parentDoc`, or, where the page shows a newer parent revision and an older
  // one of task `issue` (any page, with none), the stored one, read again. The failure it prevents: with two writes
  // close together the later one drew first, so this task's row stayed old until a pass. Null when this session no
  // longer holds the parent.
  parentFor(page, parentDoc, issue = null, revision = null) {
    const { parent, current } = state.shownRevisions(page.body);
    if (Math.max(parent?.revision ?? 0, current ?? 0) <= parentDoc.revision || (issue !== null && parent?.children.get(issue) >= revision)) return parentDoc;
    const { doc } = this.store.read('parent', parentDoc.parent_issue);
    if (!doc || !state.isHolder(doc, this.writer)) return null;
    return doc.revision > parentDoc.revision ? doc : parentDoc;
  }

  // The task page: its STATE block from the document. A closed page is the freeze's or the pass's.
  taskPlan(page, issue, child, outcome) {
    if (!page) return { decision: 'skip', detail: 'the page could not be read' };
    const found = state.findStateBlock(page.body);
    const block = found.block;
    const decision = state.pageWriteDecision({ writer: 'painter', holder: true,
      frozen: page.state !== 'open' || state.frozenTask(page, child) || state.frozenPage(page, block),
      broken: Boolean(found.error) || !block || block.tampered || this.newerToolkit(page.body),
      ahead: Boolean(state.pageAhead(state.shownRevisions(page.body), { parent: null, children: new Map([[issue, child.revision]]) })) });
    if (decision !== 'write') return { decision, detail: page.state !== 'open' ? 'the task is closed' : 'the page shows a newer revision or its block cannot be drawn here' };
    const body = state.renderChildBlockBody(child, outcome, state.pageTitles(page.body));
    const next = withBlock(page.body, block, state.BLOCK_NAME, body, this.version);
    if (next === null) return { decision: 'skip', detail: 'the block would not read back' };
    return { decision, next, digest: state.blockDigest(body) };
  }

  // The programme page: the Queue # column and the order of the rows, every other cell as drawn.
  numbersPlan(page, given) {
    if (!page) return { decision: 'skip', detail: 'the page could not be read', mark: true };
    const parentDoc = this.parentFor(page, given);
    if (!parentDoc) return holderChanged();
    const found = state.findStateBlock(page.body);
    const block = found.block;
    const ahead = state.pageAhead(state.shownRevisions(page.body), { parent: parentDoc.revision, children: new Map() });
    const decision = state.pageWriteDecision({ writer: 'painter', holder: true, broken: Boolean(found.error) || !block || block.tampered || this.newerToolkit(page.body), ahead: Boolean(ahead) });
    if (decision !== 'write') return { decision, detail: ahead ? `the page shows ${ahead}` : 'the block cannot be drawn here', mark: Boolean(ahead) };
    const body = redrawRows(block.body, parentDoc);
    const next = withBlock(page.body, block, state.BLOCK_NAME, body, this.version);
    if (next === null) return { decision: 'skip', detail: 'the block would not read back', mark: true };
    return { decision, next, digest: state.blockDigest(body) };
  }

  // The programme page: the task's PROGRAMME GRAPH row and its revision, every other row as drawn but for its
  // Queue # and place (redrawRows).
  rowPlan(page, issue, child, given, taskPage, journals) {
    if (!page || !taskPage) return { decision: 'skip', detail: 'a page could not be read', mark: true };
    const parentDoc = this.parentFor(page, given, issue, child.revision);
    if (!parentDoc) return holderChanged();
    const outcome = (parentDoc.outcomes || []).find(entry => entry.issue === issue);
    if (!outcome) return { decision: 'skip', detail: 'the task has left the catalogue', mark: true };
    const found = state.findStateBlock(page.body);
    const block = found.block;
    const ahead = state.pageAhead(state.shownRevisions(page.body), { parent: parentDoc.revision, children: new Map([[issue, child.revision]]) });
    const decision = state.pageWriteDecision({ writer: 'painter', holder: true, broken: Boolean(found.error) || !block || block.tampered || this.newerToolkit(page.body), ahead: Boolean(ahead) });
    // A newer revision on the page may not include this write: the next pass reads the task and draws it.
    if (decision !== 'write') return { decision, detail: ahead ? `the page shows ${ahead}` : 'the block cannot be drawn here', mark: Boolean(ahead) };
    const lines = block.body.split('\n');
    const rowsHere = graphRows(lines), drawn = rowsHere.find(entry => entry.issue === issue);
    if (!drawn) return { decision: 'skip', detail: 'the page has no row for the task yet', mark: true };
    const docs = new Map([[issue, child]]);
    // A task's `after` waits: finished in the catalogue, or shown finished (or archived off) on the page.
    const shown = new Map(rowsHere.map(entry => [entry.issue, entry.status]));
    const finished = new Set((parentDoc.outcomes || []).filter(entry => state.isFinished(entry, entry.issue === issue ? child : null)
      || FINISHED.includes(shown.get(entry.issue)) || !shown.has(entry.issue)).map(entry => entry.issue));
    // Whether a merged pull request owes an owner test is a pass's to find: while the task's document is the one the page was
    // drawn from, the row's own cell says what the last one found.
    const said = state.shownRevisions(page.body).parent?.children?.get(issue) === child.revision ? require('./programme-owed-tests.cjs').cellOf(drawn.text.slice(drawn.text.indexOf(`|#${issue}|`)).split('|')[3]) : null;
    const owedMerged = said && new Map(said.close ? [] : [[issue, said.owed]]);
    const read = { ...state.boardFacts(parentDoc, docs, { now: this.now(), journals, owedMerged }), finished };
    const taskIssue = { number: issue, title: taskPage.title, closed_at: taskPage.closed_at };
    // The row's update time, from the document alone, as the full pass draws it (lastUpdatedAt).
    const at = state.lastUpdatedAt(outcome, child, taskIssue);
    // A row the other tasks' documents could change (which task tracks a PR the page lists)
    // is a pass's to draw: it reads every document. Any other row draws the same whatever they hold.
    const [facts, ...others] = state.rowVariants(outcome, child, read);
    // So is one of a task never started in an `after` loop: whether the others in it started, so that it waits for them, is in their documents.
    if (read.loops.has(issue)) return { decision: 'skip', detail: 'the task waits in a loop, and only a pass reads which of the others started', mark: true };
    // So is one for a lane on a pull request another open row counts one for: only a pass can say which of the two holds it. A row
    // that counts no lane, or names the pull request only in the words of a wait, cannot hold it.
    const counted = rowsHere.filter(entry => entry.issue !== issue && !FINISHED.includes(entry.status)).map(entry => { const [, , , status, words] = entry.text.split('|'); return { words, prs: require('./programme-lane-cycles.cjs').lanesDrawn(status, words) }; });
    const names = number => counted.some(({ prs, words }) => (prs ? prs.includes(number) : new RegExp(`PR #${number}\\b`).test(words)));
    // So is a merge train's one lane, which any of its members may hold.
    if (read.lanesOn(issue).some(({ pr, train }) => train !== null || (pr !== null && names(pr)))) return { decision: 'skip', detail: 'another task\'s row names the same pull request, and only a pass reads which holds its lane', mark: true };
    const draw = variant => state.graphRow(outcome, child, taskIssue, variant, at);
    const row = draw(facts);
    if (others.some(variant => draw(variant).text !== row.text)) return { decision: 'skip', detail: 'the row rests on other tasks\' PRs, which only a pass reads', mark: true };
    // A cell that rests on what only a pass reads (merged-PR UAT lines, G2 verdicts) stays as drawn;
    // the mark makes the next pass read the task and draw it.
    const probe = { ...facts, owedMerged: owedMerged ?? new Map([[issue, 0]]), fixOwed: new Set([`${child.pr?.number}:${child.pr?.head}`]), verdictsUnread: 'probe' };
    if (draw(probe).text !== row.text) return { decision: 'skip', detail: 'the row rests on facts only a pass reads', mark: true };
    const body = redrawRows(block.body, parentDoc, { issue, row, revision: child.revision });
    const next = withBlock(page.body, block, state.BLOCK_NAME, body, this.version);
    if (next === null) return { decision: 'skip', detail: 'the block would not read back', mark: true };
    return { decision, next, digest: state.blockDigest(body) };
  }

  // The programme page's CURRENT block: its attention line and revision.
  currentPlan(page, given) {
    if (!page) return { decision: 'skip', detail: 'the page could not be read', mark: true };
    const parentDoc = this.parentFor(page, given);
    if (!parentDoc) return holderChanged();
    const found = state.findStateBlock(page.body, state.CURRENT_BLOCK_NAME);
    const block = found.block;
    const ahead = state.pageAhead(state.shownRevisions(page.body), { parent: parentDoc.revision, children: new Map() });
    const decision = state.pageWriteDecision({ writer: 'painter', holder: true, broken: Boolean(found.error) || !block || block.tampered || this.newerToolkit(page.body), ahead: Boolean(ahead) });
    if (decision !== 'write') return { decision, detail: ahead ? `the page shows ${ahead}` : 'the block cannot be drawn here', mark: Boolean(ahead) };
    const body = currentWithAttention(block.body, parentDoc, this.now());
    if (body === null) return { decision: 'skip', detail: 'the block has no attention line yet', mark: true };
    const next = withBlock(page.body, block, state.CURRENT_BLOCK_NAME, body, this.version);
    if (next === null) return { decision: 'skip', detail: 'the block would not read back', mark: true };
    return { decision, next, digest: state.blockDigest(body) };
  }

  newerToolkit(body) {
    const newest = state.newestBlockVersion(body);
    return Boolean(newest && state.versionNewer(newest, this.version));
  }

  // Writes each page whose text changes, then reads them back together. A page another writer changed
  // in between is drawn once more from what it holds now; one that still does not read back, or that
  // could not be drawn, gets a redraw-due mark.
  draw(entries, pages, parentDoc) {
    const results = entries.map(entry => {
      const page = pages.get(entry.number) || null;
      try { return { entry, page, plan: entry.plan(page) }; }
      catch (error) { if (error.code === 'STALE_WRITER') throw error; return { entry, page, plan: { decision: 'skip', detail: `${error.code || 'error'}: the next pass draws it`, mark: true } }; }
    });
    const written = [];
    // The parent's fence, read again just before the first edit: a takeover since the command's own
    // write leaves the pages to the new holder.
    let fenced = null;
    // GitHub refused an edit (403 or 429), or this computer's content writes reached the hold point: the
    // command sends no more edits or page reads and leaves the pages marked for the next pass, rather than
    // going on into the limit.
    const send = (number, body) => {
      const spent = this.contentWrites ? this.contentWrites.spent() : 0;
      if (spent >= HOLD_AT) {
        this.stopped = `${spent} content writes went to GitHub from this computer in the last hour, near its limit of 500; the next pass draws the page`;
        return false;
      }
      const status = this.mutator.writeBody(number, body)?.status;
      if (REFUSED_EDIT.has(status)) this.stopped = `GitHub refused the edit (${status}); the next pass draws the page`;
      return !this.stopped;
    };
    for (const result of results) {
      const { plan, page } = result;
      // GitHub refused the page read under a rate limit (readPages): nothing is drawn, and both pages are marked.
      if (this.stopped && !page) { result.outcome = { outcome: 'NOT_DONE', detail: this.stopped }; result.plan = { ...plan, mark: true }; continue; }
      if (plan.decision !== 'write') { result.outcome = { outcome: plan.decision === 'refuse' ? 'NOT_DRAWN' : 'SKIPPED', detail: plan.detail }; continue; }
      if (sameText(plan.next, page.body)) { result.outcome = { outcome: 'UNCHANGED' }; continue; }
      if (fenced === null) fenced = state.isHolder(this.store.read('parent', parentDoc.parent_issue).doc, this.writer);
      if (!fenced) { result.outcome = { outcome: 'NOT_DRAWN', detail: holderChanged().detail }; continue; }
      if (this.stopped || !send(result.entry.number, plan.next)) { result.outcome = { outcome: 'NOT_DONE', detail: this.stopped }; plan.mark = true; continue; }
      written.push(result);
    }
    if (written.length) {
      const numbers = written.map(result => result.entry.number);
      // The file's own check of its store rides with every read-back, a late one's too: it is good only while that is the
      // newest call, so the file never goes out on an answer from before the last read.
      const readBack = wanted => {
        const beside = this.tail?.besideReadBack() || [];
        readAhead(this.transport, [RowPainter.pagesRead(this.repository, wanted, READ_BACK_EDITS), ...beside]);
        readLatest(this.transport, beside);
        return this.readPages(wanted, READ_BACK_EDITS);
      };
      const back = readBack(numbers);
      // A page that shows this edit while its edit list does not yet: read again after a wait. A page read over REST
      // (readPages) carries no edit list, so nothing about it can be checked or waited for.
      const listLate = result => {
        const page = back.get(result.entry.number);
        return Boolean(page && Array.isArray(page.edits) && sameText(page.body, result.plan.next) && !sameText(page.edits[0], page.body));
      };
      for (let wait = 0; wait < LIST_WAITS && !this.stopped; wait += 1) {
        const late = written.filter(listLate).map(result => result.entry.number);
        if (!late.length) break;
        this.pause(LIST_WAIT_MS);
        // A re-read GraphQL did not answer comes over REST with no edit list, which proves nothing: the late page stands.
        for (const [number, page] of readBack(late)) if (Array.isArray(page.edits)) back.set(number, page);
      }
      for (const result of written) {
        let page = back.get(result.entry.number) || null;
        let base = page;
        if (page && sameText(page.body, result.plan.next)) {
          // GitHub keeps each edit's whole text, newest first: the edit under this one holds the page it
          // replaced. When that is not the page the plan was drawn from, another writer edited the page
          // between the read and this edit, and this edit dropped that change: drawn once more from it.
          // An edit list that still does not show this edit says nothing of what it replaced: marked.
          const [own, replaced] = page.edits || [];
          if (Array.isArray(page.edits) && !sameText(own, page.body)) {
            result.outcome = { outcome: 'NOT_DONE', detail: this.stopped || 'GitHub\'s edit list did not show this edit in time, so a change it may have replaced is unchecked; the next pass draws the page' };
            result.plan.mark = true;
            continue;
          }
          if (typeof replaced !== 'string' || sameText(replaced, result.page.body)) { result.outcome = { outcome: 'DONE' }; continue; }
          base = { ...page, body: replaced };
        }
        // Another writer changed the page between the read and the write: draw once more from what it wrote.
        let retry;
        try { retry = base ? result.entry.plan(base) : { decision: 'skip', detail: this.stopped || 'the page could not be read back', mark: true }; }
        catch (error) { if (error.code === 'STALE_WRITER') throw error; retry = { decision: 'skip', detail: error.code || 'error', mark: true }; }
        if (retry.decision === 'refuse') { result.plan = retry; result.outcome = { outcome: 'NOT_DRAWN', detail: retry.detail }; continue; }
        if (retry.decision === 'write' && sameText(retry.next, page.body)) { result.outcome = { outcome: 'DONE', detail: 'drawn by another writer' }; continue; }
        if (retry.decision === 'write' && (this.stopped || !send(result.entry.number, retry.next))) retry = { ...retry, decision: 'skip', detail: this.stopped };
        if (retry.decision === 'write') {
          page = this.readPages([result.entry.number]).get(result.entry.number) || null;
          if (page && sameText(page.body, retry.next)) { result.outcome = { outcome: 'DONE', detail: 'drawn again after another writer changed the page' }; continue; }
          result.plan = { ...retry, mark: true };
        } else result.plan = retry;
        result.outcome = { outcome: 'NOT_DONE', detail: this.stopped || retry.detail || 'the page did not read back as written' };
        result.plan.mark = true;
      }
    }
    for (const result of results) {
      if (!result.plan.mark || (result.outcome.outcome !== 'NOT_DONE' && result.outcome.outcome !== 'SKIPPED')) continue;
      result.outcome = { ...result.outcome, marked: this.markRedrawDue(result.entry, result.plan, parentDoc) };
    }
    return results.map(result => result.outcome);
  }

  // The redraw-due mark: a replace_block intent on the page, in the pending effects of the document
  // named. The next pass reads every task with a pending effect, checks the page and draws it.
  markRedrawDue(entry, plan, parentDoc) {
    const target = { issue: entry.number, digest: plan.digest || state.blockDigest('') };
    const effect = { intent_id: state.intentId('replace_block', target), kind: 'replace_block', target, state: 'IN_FLIGHT' };
    try {
      this.store.mutate(entry.mark.kind, entry.mark.number, { writer: this.writer, ...(entry.mark.kind === 'child' ? { parentDoc } : {}),
        change: doc => (doc.pending_effects.some(item => item.intent_id === effect.intent_id) ? null : { ...doc, pending_effects: [...doc.pending_effects, effect] }) });
      return true;
    } catch (error) {
      if (error.code === 'STALE_WRITER') throw error;
      return false;
    }
  }

  static pagesRead(repository, numbers, edits = 0) {
    const [owner, name] = repository.split('/');
    const history = edits ? ` userContentEdits(first:${edits}) { nodes { diff } }` : '';
    const fields = numbers.map(number => `i${number}: issueOrPullRequest(number:${number}) { __typename ... on Issue { number title body state closedAt${history} } }`).join(' ');
    return ['POST', 'graphql', { query: `query paintPages($owner:String!,$name:String!){repository(owner:$owner,name:$name){${fields}}}`, variables: { owner, name } }];
  }

  // The pages, in one GraphQL request: Map(number -> { number, title, body, state, closed_at }), a
  // number that is not an issue left out; with `edits`, each page also carries the texts of its newest
  // edits, newest first (`edits`, null for an edit GitHub keeps no text of). A request GitHub refuses under
  // a rate limit (required-checks.cjs rateLimited) stops this command's drawing and reads nothing more; one
  // refused otherwise (a permission 403, a failed request) reads each page over REST instead.
  readPages(numbers, edits = 0) {
    const pages = new Map();
    if (this.stopped) return pages;
    const unique = [...new Set(numbers)];
    const response = this.transport.request(...RowPainter.pagesRead(this.repository, unique, edits));
    if (response.status === 401) throw new state.ProgrammeError('GH_AUTH', 'GitHub rejected the sign-in.');
    if (rateLimited({ status: response.status, message: response.json?.message, headers: response.headers, errors: response.json?.errors })) {
      this.stopped = `GitHub refused the page read (${response.status}) under its rate limit; the next pass draws the page`;
      return pages;
    }
    const repo = response.json?.data?.repository;
    if (response.status === 200 && repo && !(response.json.errors || []).some(error => error?.type !== 'NOT_FOUND')) {
      for (const number of unique) {
        const node = repo[`i${number}`];
        if (node?.__typename === 'Issue' && node.number === number && typeof node.body === 'string') {
          pages.set(number, { number, title: node.title, body: node.body, state: String(node.state).toLowerCase(), closed_at: node.closedAt || null, is_pull_request: false,
            ...(edits ? { edits: Array.isArray(node.userContentEdits?.nodes) ? node.userContentEdits.nodes.map(edit => (typeof edit?.diff === 'string' ? edit.diff : null)) : [] } : {}) });
        }
      }
      return pages;
    }
    for (const number of unique) {
      const page = this.reader.issue(number);
      if (page && !page.is_pull_request && typeof page.body === 'string') pages.set(number, page);
    }
    return pages;
  }
}

module.exports = Object.freeze({ ContentWrites, RowPainter, redrawRows, currentWithAttention, graphRows });
