'use strict';

// When GitHub governance was turned on in a repository: the time the programme file that turned it on reached the
// default branch. A task closed as completed no later than that minute was closed under the repository's own older
// habits, so the sweep lists it and never reopens it (programme-state.cjs diffStaleNet, #1808 row 91).
//
// The source is the programme file's own history on the default branch. Each version counts from its landing: the
// merge of the pull request that brought it, never its commit's date, which can be days older. The turn-on is the
// first landing of the newest unbroken run of versions with governance on:
//   turned off and on again   the latest turn-on counts, so tasks closed in between are not reopened;
//   file rewritten later      the first of those versions still counts, so a rewrite moves nothing;
//   file moved from elsewhere the move counts, since no sweep read the file at its old path;
//   on from the first commit  that commit, or the repository's creation if that is later;
//   a version nobody can parse is passed over: it neither turns governance on nor off.
// GitHub names no landing time for a version that was pushed with no pull request, that came through another branch
// (GitHub names only its pull request into that branch) or that was merged before the default branch was renamed. The
// time is then the first landing from which governance is surely on, the side that reopens nothing:
//   a turn-off with no time   counts as landed by the first landing whose commit holds it (GitHub's compare);
//   a turn-on with no time    counts from the next landing with governance on;
//   no such landing           the moment a pass first reads it, kept with the default branch's newest commit;
//   two landings in a second  the turn-on counts only when its commit holds the turn-off.
// The answer is kept in the parent document (private.governance_on: from `at`, with `commit` on the default branch,
// governance is on), so an older close needs no read again. It is no landing: it counts only while that commit
// is on the default branch and holds a turn-on made on top of every listed turn-off (stands). A close after the kept
// time is checked against the history once a pass before anything reopens, since governance may have been off in
// between. A history that cannot be read decides nothing: the caller reopens nothing and says so.

const { ProgrammeError } = require('./resolve-executable.cjs');

const PAGE = 50;
// The most pages one read takes: 5,000 versions of one small file.
const MAX_PAGES = 100;
const MINUTE = 60 * 1000;
const QUERY = `query programmeFileHistory($owner:String!,$name:String!,$path:String!,$after:String){repository(owner:$owner,name:$name){createdAt defaultBranchRef{name target{... on Commit{oid file(path:$path){object{... on Blob{text}}} history(first:${PAGE},after:$after,path:$path){pageInfo{hasNextPage endCursor} nodes{oid committedDate parents{totalCount} file(path:$path){object{... on Blob{text}}} associatedPullRequests(first:10){totalCount nodes{number mergedAt baseRefName mergeCommit{oid file(path:$path){object{... on Blob{text}}}}}}}}}}}}}`;

const isTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const minuteOf = value => Math.floor(Date.parse(value) / MINUTE);
const byTime = (a, b) => Date.parse(a) - Date.parse(b);
const COMMIT = /^[0-9a-f]{40}$/;
const INCOMPLETE = 'GitHub gave an incomplete history for the programme file';
const unread = why => new ProgrammeError('GOVERNANCE_START_UNREAD', why);
const CLOSED_BEFORE = 'closed before the time from which governance is known to be on here, so it is not reopened: tick its rows, or settle it with dispose and a reason';
// The next step on the finding of a task closed before governance, with the command that settles it.
const settleStep = id => `Controller: this task ${CLOSED_BEFORE.replace('dispose and a reason', `dispose --finding ${id} --reason <text>`)}`;

class GovernanceStart {
  // `enabled(binding)` is the one rule for a programme file that turns governance on (programme-state.cjs
  // bindingEnabled); `kept` the parent document's own record of an earlier answer.
  constructor({ transport, repository, file, enabled, now, kept = null }) {
    Object.assign(this, { transport, repository, file, enabled, now });
    this.kept = kept && isTime(kept.at) && COMMIT.test(kept.commit || '') ? { at: kept.at, commit: kept.commit } : null;
    this.answer = null;
    this.failure = null;
  }

  // For a binding's repository, with what its parent document keeps. `rules` is programme-state.cjs's own
  // { BINDING_FILE, bindingEnabled }, passed in so that this file never requires it back.
  static of({ transport, binding, parent, now, rules }) {
    return new GovernanceStart({ transport, repository: binding.repository, file: rules.BINDING_FILE.replace(/\\/g, '/'), enabled: rules.bindingEnabled, now, kept: parent?.private?.governance_on });
  }

  // Whether the kept answer alone says a task closed then is older than governance. No read.
  known(closedAt) { return Boolean(this.kept) && minuteOf(closedAt) <= minuteOf(this.kept.at); }

  // Whether a task closed then is older than governance; one closed in the same minute is. Throws what kept the
  // history from being read, the same for every question of a pass.
  covers(closedAt) {
    if (!isTime(closedAt)) throw unread('the time the task closed could not be read');
    return this.known(closedAt) || minuteOf(closedAt) <= minuteOf(this.current().at);
  }

  // The same question for an answer that settles a finding for good. When the turn-on may be earlier than the time read
  // and no pass has kept that time, only a close before the earliest it can be is surely older.
  settles(closedAt) {
    if (this.known(closedAt) || this.current().proven) return this.covers(closedAt);
    if (isTime(closedAt) && minuteOf(closedAt) <= minuteOf(this.current().earliest)) return true;
    throw unread('GitHub names no time at which a version of the programme file reached the default branch, so this close may be newer than the turn-on; tick its rows instead');
  }

  // The words that say why a task closed then stays closed, or null when it may reopen. A history that cannot be read
  // keeps it closed and adds one hold a pass; a stopped pass (`stops`) goes on up.
  stays(closedAt, { holds, target, stops }) {
    try { return this.covers(closedAt) ? CLOSED_BEFORE : null; }
    catch (error) {
      if (!error.code || stops.has(error.code)) throw error;
      if (!holds.some(entry => entry.code === 'GOVERNANCE_START_UNREAD')) holds.push({ code: 'GOVERNANCE_START_UNREAD', target, scope: 'reopen',
        detail: `when governance was turned on here could not be read (${error.message}), so no closed task was reopened; the next pass tries again` });
      return 'not reopened: when governance was turned on here could not be read';
    }
  }

  // Whether a task is closed, as `reader` reads it from GitHub now, and its finding may be settled for good (settles).
  // Throws what could not be read, so the finding stays as it is.
  settlesTask(number, reader) {
    const issue = reader.issue(number);
    if (!issue) throw new ProgrammeError('ISSUE_MISSING', `#${number} could not be read, so nothing changed; run the command again.`);
    return issue.state === 'closed' && this.settles(issue.closed_at);
  }

  // { at, commit, earliest, proven }, read once. `proven` is false when the turn-on may be older than `at`, no older
  // than `earliest`.
  current() {
    if (this.failure) throw this.failure;
    try { return this.answer ||= this.latest(this.history()); }
    catch (error) { this.failure = error; throw error; }
  }

  // The answer to keep, or null when none was read or the kept one stands.
  toKeep() {
    const { at, commit } = this.answer || {};
    return at && !(this.kept && Date.parse(this.kept.at) >= Date.parse(at)) ? { at, commit } : null;
  }

  // Plans to keep the time this pass read, so later passes know the older closes with no read.
  record(issue, effects) {
    const fact = this.toKeep();
    if (fact) effects.push({ kind: 'record_governance_on', target: { issue }, fact, now: this.now() });
  }

  // { versions, tip, on }: every version of the file as it landed, the default branch's newest commit and the file there.
  history() {
    const [owner, name] = this.repository.split('/');
    const found = [];
    for (let page = 0, after = null; page < MAX_PAGES; page++) {
      const { repository } = this.transport.graphql(QUERY, { owner, name, path: this.file, after }) || {};
      const branch = repository?.defaultBranchRef;
      const history = branch?.target?.history;
      if (!Array.isArray(history?.nodes) || !isTime(repository.createdAt)) throw unread('GitHub gave no history for the programme file');
      if (branch.target.file === undefined || !COMMIT.test(branch.target.oid || '')) throw unread(INCOMPLETE);
      found.push(...history.nodes.map(node => this.landing(node, branch.name, repository.createdAt)));
      if (!history.pageInfo?.hasNextPage) return { versions: found, tip: branch.target.oid, on: this.reads(branch.target.file) };
      after = history.pageInfo.endCursor;
      if (!after) break;
    }
    throw unread(`the programme file has more than ${PAGE * MAX_PAGES} versions to read`);
  }

  // One version as it landed: { at (null when GitHub names no time), made (its commit's date), commit (its merge, else
  // its own), on (null when nobody can parse it) }.
  landing(node, branch, createdAt) {
    const pulls = node.associatedPullRequests;
    if (!Array.isArray(pulls?.nodes) || !isTime(node.committedDate) || !node.parents || node.file === undefined) throw unread(INCOMPLETE);
    const merge = pulls.nodes.filter(pr => isTime(pr?.mergedAt) && pr.baseRefName === branch).sort((a, b) => Date.parse(a.mergedAt) - Date.parse(b.mergedAt))[0];
    const at = merge ? merge.mergedAt : node.parents.totalCount === 0 ? [node.committedDate, createdAt].sort((a, b) => Date.parse(b) - Date.parse(a))[0] : null;
    return { at, made: node.committedDate, commit: merge?.mergeCommit?.oid || node.oid, on: this.reads(merge?.mergeCommit ? merge.mergeCommit.file : node.file) };
  }

  // Whether the file at a version has governance on: false for a deleted file, null for one nobody can parse.
  reads(file) {
    if (file === null) return false;
    const text = file?.object?.text;
    if (typeof text !== 'string') return null;
    let binding;
    try { binding = JSON.parse(text); } catch { return null; }
    return binding && typeof binding === 'object' && !Array.isArray(binding) ? this.enabled(binding) === true : null;
  }

  // The first landing from which governance is surely on, or the kept answer when that is earlier and still stands.
  latest({ versions, tip, on }) {
    if (on !== true) throw unread(on === null ? 'nobody can parse the programme file on the default branch' : 'the programme file on the default branch does not have governance on');
    const readable = versions.filter(version => version.on !== null), untimed = readable.filter(version => !version.at);
    const offs = untimed.filter(version => !version.on), ons = untimed.filter(version => version.on);
    const landed = readable.filter(version => version.at).sort((a, b) => byTime(a.at, b.at) || a.on - b.on);
    const off = landed.findLastIndex(version => !version.on), run = landed.slice(off + 1);
    const landing = this.firstHolding(run, [...offs, ...landed.filter(version => !version.on && version.at === run[0]?.at)]);
    const kept = this.kept && !(landing && byTime(landing.at, this.kept.at) <= 0) && this.stands(tip, ons, readable.filter(version => !version.on));
    const first = kept ? this.kept : landing || { at: this.now(), commit: tip };
    const earliest = [run[0]?.at || first.at, first.at, ...ons.map(version => version.made)].sort(byTime)[0];
    return { at: first.at, commit: first.commit, earliest, proven: kept || byTime(earliest, first.at) >= 0 };
  }

  // Whether the list proves governance on at the kept commit, with no listed turn-off since: the default branch's newest
  // commit holds it, and it holds one of `ons`, the turn-ons with no time, whose own commit holds every one of `offs`,
  // all the listed turn-offs. Two commits that do not hold each other prove no order.
  stands(tip, ons, offs) {
    return this.holds({ commit: tip }, this.kept.commit) && ons.some(on => this.holds(this.kept, on.commit) && offs.every(off => this.holds(on, off.commit)));
  }

  // The first landing of `run` (oldest first) whose commit holds every one of `offs`, turn-offs whose place is not
  // known, or null. A later landing holds what an earlier one does, so a long run takes few reads.
  firstHolding(run, offs) {
    const holds = version => offs.every(entry => this.holds(version, entry.commit));
    if (!run.length || holds(run[0])) return run[0] || null;
    let without = 0, last = run.length - 1;
    if (!last || !holds(run[last])) return null;
    while (last - without > 1) { const middle = (last + without) >> 1; if (holds(run[middle])) last = middle; else without = middle; }
    return run[last];
  }

  // Whether a landing's commit holds another commit, as GitHub compares the two. No commit holds a kept one that is gone.
  holds(version, commit) {
    if (version.commit === commit) return true;
    const { status, json } = this.transport.request('GET', `repos/${this.repository}/compare/${commit}...${version.commit}?per_page=1&page=2`);
    if (status === 404 && commit === this.kept?.commit) return false;
    if (status !== 200 || typeof json?.status !== 'string') throw unread(`GitHub did not say which of two versions of the programme file came first (HTTP ${status})`);
    return ['ahead', 'identical'].includes(json.status);
  }
}

module.exports = { GovernanceStart, settleStep };
