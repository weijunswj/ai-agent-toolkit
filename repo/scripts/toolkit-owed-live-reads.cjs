'use strict';

// The live GitHub reads of the turn-end owed check (toolkit-owed-check-hook.cjs): the landing read, the
// transports every live read of one turn end uses (a deadline each, never a write), and why a read failed.
// Each returns its findings or why it failed ({ what, cause, why }, for toolkit-owed-unread.cjs); none throws.

const fs = require('node:fs');
const path = require('node:path');
const { oneLine, stillStands } = require('./toolkit-owed-landing-items.cjs');
const { heldWhy } = require('./toolkit-owed-unread.cjs');
const { LocalMainMerges } = require('./toolkit-local-main-merges.cjs');

const SCRIPTS = path.join(__dirname, '..', '..', 'skills', 'github-program-reconciler', 'scripts');
const BINDING_FILE = path.join('.github', 'toolkit-programme.json');
// The one deadline the unblock read and the parent re-check share.
const PARENT_DEADLINE_MS = 8000;
// The most prerequisites the turn-end prerequisite read asks GitHub for in its one request.
const PREREQUISITE_LIMIT = 100;
// No live read starts once the check has run this long.
const LATEST_START_MS = 15000;

// Whether a live read may start at one turn end. A computer at full CPU and memory (INT-TK421-1735) gets its list from local
// files and the last good answer rather than from a wait the host then cuts off with the whole check: no read
// starts late (LATEST_START_MS), nor after another ran out of time, nor while the turn end says so (`closed`:
// { after: true } for the pass after a stop, which reads local files only, or { why } for a rest).
class LiveGate {
  #clock;
  #startedAt;
  #closed;
  #slow = false;
  #worked = new Set();
  constructor({ clock = Date.now, startedAt = clock(), closed = null } = {}) {
    this.#clock = clock;
    this.#startedAt = startedAt;
    this.#closed = closed;
  }
  // Null when a read may start; else { after: true }, or why not, as a failed read says it.
  get shut() {
    if (this.#closed) return this.#closed.after ? this.#closed : { cause: 'slow', why: this.#closed.why };
    if (this.#slow) return { cause: 'slow', why: 'the read before it ran out of time, so it was not started' };
    return this.#clock() - this.#startedAt > LATEST_START_MS ? { cause: 'slow', why: `the local checks alone took over ${LATEST_START_MS / 1000} seconds, so it was not started` } : null;
  }
  // Notes a read's failure and hands it back.
  failed(failure) {
    if (failure.cause === 'slow') this.#slow = true;
    return failure;
  }
  // Whether a read ran out of time here.
  get slow() { return this.#slow; }
  // The names of the live reads that gave their whole answer here, as each notes itself.
  get read() { return this.#worked; }
  worked(name) { this.#worked.add(name); }
  // How long the check has run, for the reads of this computer's own folders after the live ones.
  get runningMs() { return this.#clock() - this.#startedAt; }
}

// The live landing read at a controller's turn end (#1430): a ready pull request left waiting against
// the landing rule (programme-state.cjs landingDue: LAND_DUE with main free, TRAIN_BOARD_DUE while a
// landing is in flight) is listed at this same turn end, not when the attention cache next refreshes
// (up to an hour later). It reads GitHub with gh: the open list, then one batched boarding read that also
// names our own login, all within LANDING_DEADLINE_MS (about 1 to 5 seconds as a rule). Any failure
// is `failed`, with its cause, and an unreadable programme file one of `notes`; none throws. Where governance reads are
// switched off (a test run) it reads nothing unless a transport is given. A ready pull request held on purpose (its LAND_DUE or
// TRAIN_BOARD_DUE disposed with the reason, at that head) is left out: the attention cache lists those
// (`held_landings`), so the dispose quiets it here too until the head moves. It also hands back each
// open pull request's verdict at its head (FIX_DUE).
const LANDING_DEADLINE_MS = 8000;
// The time git on this computer gets to judge moved heads at the round cap, the G2 rounds a pull request gets.
const MERGES_DEADLINE_MS = 3000;
const ROUND_CAP = 2;
// The merged programme file, validated (throws when it cannot be read or is not valid).
function validBinding(root, state) {
  return state.validateBinding(JSON.parse(fs.readFileSync(path.join(root, BINDING_FILE), 'utf8').replace(/^\uFEFF/, '')));
}
// How a live read's last gh call ended, so its note can say why the read failed: the failures it prevents
// telling apart are a timeout and a GitHub error, both `GH_FAILED` before (#1808: 6 such notes in one
// repository in 3 days, with nothing to say which). A thrown error follows the last call, so that call is
// its cause: ran out of time, GitHub's limit on requests reached (which it also answers with 403), an HTTP status
// that is no success, gh not signed in, no answer at all, else an answer without what was asked. Always in words:
// the error's code and message are never shown.
class LiveRead {
  #last = null;
  #limitMs;
  constructor(limitMs) { this.#limitMs = limitMs; }
  // `transport` with each request's outcome kept.
  watch(transport) {
    const keep = (method, apiPath, body, options) => {
      this.#last = null;
      try {
        const response = transport.request(method, apiPath, body, options);
        this.#last = { status: response?.status, limited: LiveRead.#limited(response) };
        return response;
      } catch (error) { this.#last = { error }; throw error; }
    };
    return new Proxy(transport, { get: (target, key) => (key === 'request' ? keep : target[key]) });
  }
  // Whether GitHub answered that its limit on requests is reached: the one reader of a REST answer
  // (required-checks.cjs), or the error a GraphQL answer carries with status 200.
  static #limited(response) {
    const { runsReadFailure } = require(path.join(SCRIPTS, 'required-checks.cjs'));
    const errors = Array.isArray(response?.json?.errors) ? response.json.errors : [];
    return runsReadFailure({ status: response?.status, message: response?.json?.message, headers: response?.headers }) === 'rate-limited'
      || errors.some(error => error?.type === 'RATE_LIMITED' || /rate limit/i.test(String(error?.message || '')));
  }
  // { cause, why } of a read that failed: 'slow' ran out of our own time, 'limit' GitHub's limit on requests is
  // reached, 'http' GitHub refused or failed, 'auth' gh is not signed in or may not read this, 'other' anything else.
  failure(error) {
    const { status, limited, error: thrown } = this.#last || {};
    const refused = Number.isInteger(status) && (status < 200 || status > 299);
    const cause = thrown?.details?.timed_out ? 'slow' : limited ? 'limit' : error?.code === 'GH_AUTH' || status === 401 || status === 403 ? 'auth' : refused ? 'http' : 'other';
    return { cause, why: this.why(error) };
  }
  why(error) {
    const { status, limited, error: thrown } = this.#last || {};
    const refused = Number.isInteger(status) && (status < 200 || status > 299);
    if (thrown?.details?.timed_out) return `timed out: its gh calls share ${this.#limitMs / 1000} seconds`;
    if (limited) return `GitHub's limit on requests from this login is reached${refused ? `, HTTP ${status}` : ''}`;
    if (refused) return `GitHub answered HTTP ${status}`;
    if (error?.code === 'GH_AUTH') return 'gh is not signed in';
    if (error?.code === 'EXECUTABLE_NOT_FOUND') return 'gh was not found on this computer';
    if (thrown) return 'gh gave no answer';
    return this.#last ? 'GitHub answered without what was asked' : 'it failed before GitHub was asked';
  }
}

function landingRead({ root, repository, env, deps, gate = new LiveGate() }) {
  const nothing = { read: false, items: [], verdicts: null, ownerWait: null, moved: null, open: null, notes: [] };
  const unread = failure => ({ ...nothing, failed: { name: 'landing', what: 'the open pull requests (ready ones left waiting, moved heads, findings with no row, free lanes)', ...failure } });
  if (!deps.landingTransport && env.TOOLKIT_GOVERNANCE_OFFLINE === '1') return nothing;
  if (gate.shut?.after) return nothing;
  const state = require(path.join(SCRIPTS, 'programme-state.cjs'));
  let binding;
  try { binding = validBinding(root, state); }
  catch { return { ...nothing, notes: [{ kind: 'programme-file', text: 'the programme file could not be read, so the open pull requests were not checked' }] }; }
  if (gate.shut) return unread(gate.shut);
  const live = new LiveRead(LANDING_DEADLINE_MS);
  try {
    const transport = live.watch(deps.landingTransport || deadlineTransport(state, LANDING_DEADLINE_MS));
    // The train finder's carry reader on the same deadline: a moved head whose commits GitHub cuts short needs a review.
    const reading = require(path.join(SCRIPTS, 'programme-owner-steps.cjs')).carryReader({ transport, repository });
    // Why a moved head's check got no answer, kept as it fails, since the reads after it may succeed: such a head
    // is said as unread, never as owing a review (movedHeads).
    const unchecked = new Map();
    // At the round cap a head moved only by clean merges of main asks for no review: git here proves that without
    // GitHub, and anything it does not prove is read as below. When git ran out of time and GitHub gave no whole
    // answer either (cut short), nothing is known: the head is said as unread, never as owing a review.
    const merges = deps.localMerges || new LocalMainMerges({ root, budgetMs: MERGES_DEADLINE_MS });
    const carries = (from, to, { rounds, branch }) => {
      if (rounds >= ROUND_CAP && merges.only(from, to, branch)) return true;
      const answer = reading(from, to);
      const { unread: unanswered, verdict } = reading.resolution(from, to);
      if (unanswered && !unchecked.has(to)) unchecked.set(to, gate.failed(live.failure()));
      else if (verdict === 'UNKNOWN' && rounds >= ROUND_CAP && merges.late) unchecked.set(to, { cause: 'slow', why: `git here ran out of its ${MERGES_DEADLINE_MS / 1000} seconds and GitHub cut its comparison short` });
      return answer;
    };
    // The open list once, for the landing rule and the free lanes to fill (slotsHere) alike.
    const reader = new state.ProgrammeGraphReader({ transport, repository, judges: require(path.join(SCRIPTS, 'programme-owner-steps.cjs')).landingJudges({ transport, repository }) });
    const open = reader.graphPullRequests('open', () => {}).filter(pr => pr.state === 'OPEN');
    // First, so its boarding read also names our login: ownAccount then needs no call of its own.
    const due = state.landingDue({ reader, binding, now: new Date(deps.nowMs ?? Date.now()).toISOString(), open, carries });
    // The ready items say what was not read; a read that ran out of time also starts no later one.
    if (due.late) gate.failed(live.failure());
    // Only our own account's pull requests are judged (own-account.cjs). With our login unread this is a
    // failed read, as the sweep's ACCOUNT_UNREAD is: the cache's landing findings still stop the turn.
    const account = reader.ownAccount();
    if (!account.known) {
      const { cause, why } = gate.failed(live.failure());
      return unread({ cause, why: cause === 'other' ? `this computer's GitHub login could not be read (${oneLine(account.reason, 80)})` : cause === 'slow' ? why : `${why} when asked for your login` });
    }
    // Main red at its head (the same read MAIN_RED comes from): the landing step says to fix main first.
    const red = due.main_red && !due.main_red.unread && typeof due.main_red.head === 'string' ? due.main_red.head.slice(0, 7) : null;
    // One left unchecked is listed as failed, which stands over this (TurnEnd #readsAfter).
    for (const name of ['landing', ...open.map(pr => stillStands(pr.number))]) gate.worked(name);
    return { read: true, notes: [], open, pulls: due.pulls, account, verdicts: Array.isArray(due.verdicts) ? due.verdicts : [], posted: due.posted || [], ejected: due.ejected || [], saves: due.saves || [], carried: due.carried || [], ownerWait: Array.isArray(due.owner_wait) ? due.owner_wait.filter(entry => !entry.stuck).map(entry => entry.number) : [],
      moved: (Array.isArray(due.moved) ? due.moved : []).map(entry => (unchecked.has(entry.head) ? { ...entry, unread: unchecked.get(entry.head) } : entry)), items: due.ready.map(entry => ({ key: `landing:${entry.code}:${entry.number}:${entry.head}`, section: 'landing', live: true, fact: `${entry.code}:${entry.number}`,
        restates: `${entry.code}:${entry.number}`, pr: entry.number, head: entry.head, ...(red ? { red } : {}), ...(entry.apart ? { apart: true } : {}), text: `${entry.code} on PR #${entry.number}: ${oneLine(entry.detail, 200)}` })) };
  } catch (error) {
    return unread(gate.failed(live.failure(error)));
  }
}

// A gh transport whose calls all end by one deadline from now.
function deadlineTransport(state, budgetMs) {
  const { spawnSync } = require('node:child_process');
  const deadline = Date.now() + budgetMs;
  const run = (command, args, options) => {
    const left = deadline - Date.now();
    if (left <= 0) return { error: Object.assign(new Error('the read deadline passed'), { code: 'ETIMEDOUT' }) };
    return spawnSync(command, args, { ...options, timeout: Math.max(1, Math.min(options.timeout || left, left)) });
  };
  return new state.GitHubTransport({ ghPath: state.resolveExecutable('gh'), timeoutMs: budgetMs, run });
}

// Unblocks seen at the next turn (INT-TK421-1529, #1467 S6): the cache's tasks that wait only on a close or
// a merge (programme-state.cjs prerequisiteWaits), every prerequisite read live in one GraphQL request
// within the deadline it shares with the parent re-check (recheckTransport). A task whose every prerequisite cleared (its issue closed, its pull request
// merged) is listed, to start when a free lane comes to it. Returns { items, notes, info, failed? } (`failed` as landingRead's); where
// governance reads are off (a test run) it reads nothing unless a transport is given, nor while `gate` is shut.
function unblockRead({ root, cache, env, deps, cover, gate = new LiveGate() }) {
  const nothing = { items: [], notes: [], info: [] };
  if (!cache || !Array.isArray(cache.net)) return nothing;
  if (!Array.isArray(cache.waits)) {
    return { ...nothing, notes: [{ kind: 'cache:waits', text: `tasks waiting on a close or a merge were not checked: the attention cache does not hold them (${heldWhy(cache.waits_unknown || 'MALFORMED')})` }] };
  }
  if (!cache.waits.length || (!deps.landingTransport && env.TOOLKIT_GOVERNANCE_OFFLINE === '1')) return nothing;
  const state = require(path.join(SCRIPTS, 'programme-state.cjs'));
  const unread = failure => ({ ...nothing, failed: { name: 'prerequisiteStates', what: 'the prerequisites tasks wait on', ...failure } });
  if (gate.shut) return gate.shut.after ? nothing : unread(gate.shut);
  let binding;
  try { binding = validBinding(root, state); }
  catch { return { ...nothing, notes: [{ kind: 'programme-file', text: 'the programme file could not be read, so the prerequisites tasks wait on were not checked' }] }; }
  // At most PREREQUISITE_LIMIT prerequisites in the one request, in the cache's task order; a prerequisite
  // left unread reads as not met, with a note.
  const wanted = [...new Map(cache.waits.flatMap(entry => entry.on).map(wait => [`${wait.kind}${wait.number}`, wait])).values()];
  const read = wanted.slice(0, PREREQUISITE_LIMIT);
  const info = wanted.length > read.length ? [`only ${PREREQUISITE_LIMIT} of the ${wanted.length} prerequisites tasks wait on were read live, so a task waiting on the rest waits for the next sweep`] : [];
  const tasks = read.filter(wait => wait.kind === 'task').map(wait => wait.number).sort((a, b) => a - b);
  const prs = read.filter(wait => wait.kind === 'pr').map(wait => wait.number).sort((a, b) => a - b);
  const { found, failure } = askStates({ state, deps, gate, binding, operation: 'prerequisiteStates', tasks, prs });
  if (!found) return unread(failure);
  // Met: the issue is closed (completed or not planned), the pull request merged. Anything unread is unmet.
  const met = wait => (wait.kind === 'task' ? found[`t${wait.number}`]?.state === 'CLOSED' : found[`p${wait.number}`]?.merged === true);
  const items = cache.waits.filter(entry => entry.on.every(met) && !cover?.task(entry.issue)).map(entry => {
    const what = entry.on.map(wait => (wait.kind === 'task' ? `#${wait.number} closed` : `PR #${wait.number} merged`)).join(', ');
    return { key: `unblocked:${entry.issue}:${entry.on.map(wait => `${wait.kind}${wait.number}`).join(',')}`, section: 'unblocked', live: true, fact: `UNBLOCKED:${entry.issue}`,
      text: `#${entry.issue}: ${what}` };
  });
  return { ...nothing, items, info };
}

// Rows that wait on a person, a reply or a live step, with an owner record or the result of the owner's test posted on their
// task since they were last checked (#1808 row 392), as the attention cache holds the checks (`row_waits`): each task's page
// and its comments since that check, read in one request within the deadline the reads above share. Returns as unblockRead does.
const RECORD_TASKS = 20, RECORD_COMMENTS = 50;
function recordedRead({ root, cache, env, deps, gate = new LiveGate(), nowMs }) {
  const nothing = { items: [], notes: [], info: [] };
  if (!cache || !Array.isArray(cache.net)) return nothing;
  // The next refresh writes them and reads the records itself, so this stops no turn on its own.
  if (!cache.row_waits) return { ...nothing, info: [`rows waiting on somebody were not checked for a new record: the attention cache does not hold them (${heldWhy('NOT_RECORDED')})`] };
  const waiting = Object.keys(cache.row_waits).map(Number).sort((a, b) => a - b), tasks = waiting.slice(0, RECORD_TASKS);
  if (!tasks.length || (!deps.landingTransport && env.TOOLKIT_GOVERNANCE_OFFLINE === '1')) return nothing;
  const what = 'whether a record was posted for the rows that wait on somebody';
  const unread = failure => ({ ...nothing, failed: { name: 'rowRecords', what, ...failure } });
  if (gate.shut) return gate.shut.after ? nothing : unread(gate.shut);
  const state = require(path.join(SCRIPTS, 'programme-state.cjs')), { rowsHeard, rowsKnownTo } = require(path.join(SCRIPTS, 'programme-row-checks.cjs')), { userOf } = require(path.join(SCRIPTS, 'writer-standing.cjs'));
  let binding;
  try { binding = validBinding(root, state); } catch { return unread({ cause: 'other', why: 'the programme file could not be read' }); }
  const { found, failure } = askRepository({ state, deps, gate, repository: binding.repository, operation: 'rowRecords',
    fields: tasks.map(number => `t${number}: issue(number:${number}) { state body createdAt timelineItems(last:${RECORD_COMMENTS}, itemTypes:[ISSUE_COMMENT], since:${JSON.stringify(rowsKnownTo(cache.row_waits[number]))}) { nodes { ... on IssueComment { databaseId url body createdAt updatedAt authorAssociation author { __typename login } } } } }`) });
  if (!found) return unread(failure);
  const items = [], info = waiting.length > tasks.length ? [`only ${RECORD_TASKS} of the ${waiting.length} tasks with rows waiting on somebody were read live for a new record, so the rest wait for the next sweep`] : [];
  const missed = [];
  for (const issue of tasks) {
    const page = found[`t${issue}`], nodes = page?.timelineItems?.nodes;
    if (page?.state === 'CLOSED') continue;
    if (typeof page?.body !== 'string' || !Array.isArray(nodes)) { missed.push(`#${issue}`); continue; }
    const comments = nodes.filter(Boolean).map(node => ({ id: node.databaseId, html_url: node.url, body: node.body, created_at: node.createdAt, updated_at: node.updatedAt, author_association: node.authorAssociation, user: userOf(node.author) }));
    let heard;
    try { heard = rowsHeard({ issue, stored: cache.row_waits[issue], page: { body: page.body, created_at: page.createdAt }, comments, whole: nodes.length < RECORD_COMMENTS, binding, now: new Date(nowMs).toISOString(), pageRows: require(path.join(SCRIPTS, 'programme-rows.cjs')) }); }
    catch (error) { if (error.code !== 'WRITER_UNREAD') throw error; heard = { unread: true }; }
    if (heard?.unread) { missed.push(`#${issue}`); continue; }
    if (!heard) continue;
    const rows = heard.rows.filter(Boolean), loose = heard.rows.length - rows.length;
    const named = [...(rows.length ? [`row${rows.length === 1 ? '' : 's'} ${rows.join(', ')}`] : []), ...(loose ? [`${loose} open row${loose === 1 ? '' : 's'} with no number`] : [])].join(' and ');
    items.push({ key: `recorded:${issue}:${heard.at}`, section: 'recorded', live: true, text: `#${issue}: ${named} (a record was posted at ${heard.at.slice(0, 16)}Z)` });
  }
  return { items, notes: [], info, ...(missed.length ? { failed: { name: 'rowRecords', what: `${what} (${missed.join(', ')})`, cause: 'other', why: 'its page, all comments since the last check or who wrote them could not be read' } } : {}) };
}

// The states of issues (`t<n>`) and pull requests (`p<n>`) by number, in one GraphQL request within the deadline
// the parent re-check shares (recheckTransport): { found } or { failure }.
function askStates({ state, deps, gate, binding, operation, tasks, prs = [] }) {
  return askRepository({ state, deps, gate, repository: binding.repository, operation,
    fields: [...tasks.map(number => `t${number}: issue(number:${number}) { state }`), ...prs.map(number => `p${number}: pullRequest(number:${number}) { merged closed }`)] });
}

// One read of `fields` (GraphQL fields of the repository, each with its own alias) within that same deadline, which has worked by the name
// of its `operation` once GitHub gave it all:
// { found, partial } (`partial`: GitHub named an error beside it, so a null in it may be no answer) or { failure }.
function askRepository({ state, deps, gate, repository, operation, fields }) {
  const live = new LiveRead(PARENT_DEADLINE_MS);
  const [owner, name] = repository.split('/');
  try {
    const transport = readOnlyTransport(live.watch(recheckTransport(state, deps)));
    const response = transport.request('POST', 'graphql', { query: `query ${operation}($owner:String!,$name:String!){repository(owner:$owner,name:$name){${fields.join('\n')}}}`, variables: { owner, name } });
    const found = response?.status === 200 ? response.json?.data?.repository : null;
    if (!found) return { failure: gate.failed(live.failure()) };
    const partial = Boolean(response.json.errors?.length);
    if (!partial) gate.worked(operation);
    return { found, partial };
  } catch (error) {
    return { failure: gate.failed(live.failure(error)) };
  }
}

// Which of `issues` (the tasks governance waits on) are closed on GitHub now, which waiting session starts are for work
// that is over (`starts`: { id, task, prs }, toolkit-claude-waiting-launches.cjs workOf), which of those a turn end found
// over before are open again (`over`, the same shape; #1808 row 247), and which of `parked`
// ({ tasks, prs }: the work of parked chats and ready lines the open list does not settle) are closed, in one request
// (askStates): { closed: [number], ended: [start id], reopened: [start id], done: { tasks, prs }, failed? }. The record naming the tasks is the last governance
// table's, so a task closed since stayed named first (PR 2186 G2 L6). A start's work is over once its task is closed,
// or every pull request it names is merged or closed (#1808 row 232). What could not be read is not closed, so it
// stays named, and the note says so. Where governance reads are off (a test run) it reads nothing unless a transport is
// given, nor while `gate` is shut.
function closedRead({ root, env, deps, issues, starts = [], over = [], parked = { tasks: [], prs: [] }, gate = new LiveGate() }) {
  const nothing = { closed: [], ended: [], reopened: [], done: { tasks: [], prs: [] } };
  if (!(issues.length + starts.length + over.length + parked.tasks.length + parked.prs.length) || (!deps.landingTransport && env.TOOLKIT_GOVERNANCE_OFFLINE === '1')) return nothing;
  const what = [...(issues.length ? ['whether the tasks governance waits on are closed'] : []), ...(starts.length ? ['whether the work the waiting session starts are for is still open'] : []), ...(parked.tasks.length + parked.prs.length ? ['whether the work of parked chats and ready builds is still open'] : [])].join('; ');
  // Work found over stays so while it cannot be read, which needs no word.
  const unread = failure => (what ? { ...nothing, failed: { name: 'governedTaskStates', what, ...failure } } : nothing);
  if (gate.shut) return gate.shut.after ? nothing : unread(gate.shut);
  const state = require(path.join(SCRIPTS, 'programme-state.cjs'));
  let binding;
  try { binding = validBinding(root, state); } catch { return unread({ cause: 'other', why: 'the programme file could not be read' }); }
  const some = numbers => [...new Set(numbers)].slice(0, PREREQUISITE_LIMIT);
  const { found, failure } = askStates({ state, deps, gate, binding, operation: 'governedTaskStates',
    tasks: some([...issues, ...[...starts, ...over].map(start => start.task).filter(Boolean), ...parked.tasks]), prs: some([...[...starts, ...over].flatMap(start => start.prs), ...parked.prs]) });
  if (!found) return unread(failure);
  const closed = number => found[`t${number}`]?.state === 'CLOSED';
  const ended = number => found[`p${number}`]?.closed === true;
  const finished = start => closed(start.task) || (start.prs.length > 0 && start.prs.every(ended));
  // Open again only where every part was read.
  const open = start => !finished(start) && (!start.task || found[`t${start.task}`]?.state === 'OPEN') && start.prs.every(number => typeof found[`p${number}`]?.closed === 'boolean');
  return { closed: issues.filter(closed), ended: starts.filter(finished).map(start => start.id), reopened: over.filter(open).map(start => start.id), done: { tasks: parked.tasks.filter(closed), prs: parked.prs.filter(ended) } };
}

// The controller's notes as the store holds them, and when the first pull request after that save landed (#1546 row 257):
// { notes: { saved, saved_at, landed } } or { failed } (as landingRead's), within the deadline the reads above share; null where
// reads are off or this pass starts none. Of the 50 pull requests changed last, since more in a day still leaves the day's own limit.
function notesRead({ root, env, deps, gate = new LiveGate() }) {
  if (!deps.landingTransport && env.TOOLKIT_GOVERNANCE_OFFLINE === '1') return null;
  const unread = failure => ({ failed: { name: 'controllerNotes', what: `how old the controller's saved notes are (${require('./toolkit-user-state.cjs').scriptCommand('toolkit-controller-notes.cjs', 'status', deps.home ? { userHome: deps.home } : {})} shows it)`, ...failure } });
  if (gate.shut) return gate.shut.after ? null : unread(gate.shut);
  const state = require(path.join(SCRIPTS, 'programme-state.cjs'));
  const { ControllerNotes } = require('./toolkit-controller-notes-file.cjs');
  const silent = { cause: 'other', why: 'GitHub answered without what was asked' };
  let binding;
  try { binding = validBinding(root, state); } catch { return unread({ cause: 'other', why: 'the programme file could not be read' }); }
  const { store } = binding;
  const file = askRepository({ state, deps, gate, repository: store.repository, operation: 'controllerNotes', fields: [`notes: object(expression:${JSON.stringify(`${store.branch}:${new ControllerNotes(store).path}`)}) { ... on Blob { text } }`] });
  if (!file.found || file.partial || file.found.notes === undefined) return unread(file.failure || silent);
  const kept = ControllerNotes.read(file.found.notes && (file.found.notes.text ?? ''));
  if (!kept.saved || kept.saved_at === null) return { notes: { saved: kept.saved, saved_at: null, landed: null } };
  const merged = askRepository({ state, deps, gate, repository: binding.repository, operation: 'landedPulls', fields: ['defaultBranchRef { name }', 'pullRequests(states:MERGED, first:50, orderBy:{field:UPDATED_AT,direction:DESC}) { nodes { mergedAt baseRefName } }'] });
  const [main, pulls] = [merged.found?.defaultBranchRef?.name, merged.found?.pullRequests?.nodes];
  if (!main || !Array.isArray(pulls) || merged.partial) return unread(merged.failure || silent);
  const after = pulls.filter(pull => pull?.baseRefName === main).map(pull => Date.parse(pull.mergedAt)).filter(at => at > kept.saved_at);
  return { notes: { saved: true, saved_at: kept.saved_at, landed: after.length ? Math.min(...after) : null } };
}

// The one live re-check before a stop (#1467 S5): the attention cache can hold a finding or close already
// answered since it was written (1-2 stops on 2-3 Dec 2026 re-raised one). Before a stop that shows
// cached findings or closes, the parent document is read once from the state store within the gh
// deadline it shares with the unblock read (recheckTransport): a cached entry the parent shows answered drops, and one the parent does
// not hold at all (a read behind the cache) stays. Returns { net, held, takeover } (`takeover` as readTakeover gives it) or { failed } (as landingRead's); where governance reads are off (a test run) it
// reads nothing unless a transport is given, and returns null.
function parentRecheck({ root, env, deps, gate = new LiveGate() }) {
  if (!deps.landingTransport && env.TOOLKIT_GOVERNANCE_OFFLINE === '1') return null;
  const state = require(path.join(SCRIPTS, 'programme-state.cjs'));
  const unread = failure => ({ failed: { name: 'parent', what: 'whether the findings and closes here are still open on the parent', ...failure } });
  if (gate.shut) return gate.shut.after ? null : unread(gate.shut);
  let binding;
  try { binding = validBinding(root, state); }
  catch { return unread({ cause: 'other', why: 'the programme file could not be read' }); }
  const live = new LiveRead(PARENT_DEADLINE_MS);
  try {
    const transport = readOnlyTransport(live.watch(recheckTransport(state, deps)));
    const { doc } = state.openStore({ transport, binding }).read('parent', binding.parent_issue);
    if (!doc) return unread({ cause: 'other', why: 'the programme store holds no parent document' });
    gate.worked('parent');
    return { takeover: require(path.join(SCRIPTS, 'programme-attention-cache.cjs')).takeoverRecord(doc, require(path.join(SCRIPTS, 'programme-takeover-steps.cjs')).takeoverOf(doc), new Date(deps.nowMs ?? Date.now()).toISOString()),
      net: state.openFindings(doc.attention).filter(entry => state.NET_CODES.has(entry.code))
      .map(entry => ({ id: entry.id, code: entry.code, issue: entry.issue ?? null, kind: state.KIND_CODES.has(entry.code) ? entry.kind ?? null : null, state: entry.state, changed_at: entry.changed_at, due: entry.due ?? null })),
      // Every finding the parent holds, answered or open: a cached one it does not hold at all was raised
      // after the read's copy (a lagging read), so it stays (G2 L1 on PR 1729).
      held: new Set((Array.isArray(doc.attention) ? doc.attention : []).map(entry => entry?.id).filter(Boolean)) };
  } catch (error) {
    return unread(error.readOnly ? { cause: 'other', why: 'the programme store asked to write first, and nothing was sent' } : gate.failed(live.failure(error)));
  }
}

// The gh deadlines one turn end spends on live reads, each started once: the landing read's, and the one
// the unblock read and the parent re-check share (G2 L3 on PR 1733: each had its own, so a turn end could
// spend 24 seconds of the hook's 30 on live reads). A test pins their total under the hook's timeout.
// `merges` is git on this computer, inside the landing read.
const LIVE_READ_DEADLINES_MS = Object.freeze({ landing: LANDING_DEADLINE_MS, merges: MERGES_DEADLINE_MS, recheck: PARENT_DEADLINE_MS });
const recheckTransports = new WeakMap();
// The gh transport the unblock read and the parent re-check share for this turn end (`deps` is one per
// run): one deadline for both. A given transport (a test) is used as it is.
function recheckTransport(state, deps) {
  if (deps.landingTransport) return deps.landingTransport;
  if (!recheckTransports.has(deps)) recheckTransports.set(deps, deadlineTransport(state, PARENT_DEADLINE_MS));
  return recheckTransports.get(deps);
}

// The re-check's transport refuses every call that could write before it is sent: a store whose read
// heals itself (a branch-store binding recomputing its checkpoint or restoring its branch) gives the note
// instead of writing from a turn-end hook (G2 L2 on PR 1729). GraphQL queries pass; mutations do not.
function readOnlyTransport(transport) {
  const refuse = what => Object.assign(new Error(`the turn-end re-check never writes (${what})`), { readOnly: true });
  const mutation = query => /^\s*mutation\b/.test(String(query || ''));
  return new Proxy(transport, {
    get(target, key) {
      if (key === 'request') {
        return (method, apiPath, body, options) => {
          const read = method === 'GET' || (method === 'POST' && apiPath === 'graphql' && !mutation(body?.query));
          if (!read) throw refuse(`${method} ${apiPath}`);
          return target.request(method, apiPath, body, options);
        };
      }
      if (key === 'graphql') {
        return (query, variables) => {
          if (mutation(query)) throw refuse('a GraphQL mutation');
          return target.graphql(query, variables);
        };
      }
      const value = target[key];
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

// The tasks the passes freed lately (the cache's `freed`, #1808 row 392), each told once per chat, as one list whatever their number.
const freedItems = cache => (cache?.freed || []).map(({ issue, at, took }) => ({ key: `freed:${issue}:${at}`, section: 'freed', fact: `UNBLOCKED:${issue}`, text: `#${issue} (${took.map(text => `"${text.length > 80 ? `${text.slice(0, 77)}...` : text}"`).join(', ')})` }));
const FREED_STEP = 'Nothing to take out or save for these. Work in progress on one goes on; any other holds no lane, and is picked by the pick order when a lane opens.';

// The step of the tasks whose prerequisites cleared: each holds no lane, so it waits for a free one (INT-TK1808-31).
const unblockedStep = command => `Each can start again when a free lane comes to it, after a finished pull request to land and before new work, by its own queue number (${command('show --queue')}): the next pass takes out a met blocker that is a wait alone or has only a \`note:\`; remove any other (${command('update --issue <n> --patch <file>')}), then start or resume its gate. A task that only waited on its \`after\` list is new work and starts as it stands.`;

module.exports = Object.freeze({ FREED_STEP, freedItems, LATEST_START_MS, LIVE_READ_DEADLINES_MS, LiveGate, askRepository, closedRead, landingRead, notesRead, parentRecheck, recheckTransport, recordedRead, unblockRead, unblockedStep });
