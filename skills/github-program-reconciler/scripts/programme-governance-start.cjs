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
//   a version nobody can parse is passed over: it neither turns governance on nor off;
//   pushed with no pull request, on top of other commits: GitHub names no landing time, so it counts from the
//                             moment a pass first reads it, the side that reopens nothing.
// The answer is kept in the parent document (private.governance_on), so an older close needs no read again. A close
// after the kept time is checked against the history once a pass before anything reopens, since governance may have
// been off in between. A history that cannot be read decides nothing: the caller reopens nothing and says so.

const { ProgrammeError } = require('./resolve-executable.cjs');

const PAGE = 50;
// The most pages one read takes: 5,000 versions of one small file.
const MAX_PAGES = 100;
const MINUTE = 60 * 1000;
const QUERY = `query programmeFileHistory($owner:String!,$name:String!,$path:String!,$after:String){repository(owner:$owner,name:$name){createdAt defaultBranchRef{name target{... on Commit{history(first:${PAGE},after:$after,path:$path){pageInfo{hasNextPage endCursor} nodes{oid committedDate parents{totalCount} file(path:$path){object{... on Blob{text}}} associatedPullRequests(first:10){totalCount nodes{number mergedAt baseRefName mergeCommit{oid file(path:$path){object{... on Blob{text}}}}}}}}}}}}}`;

const isTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const minuteOf = value => Math.floor(Date.parse(value) / MINUTE);
const unread = why => new ProgrammeError('GOVERNANCE_START_UNREAD', why);
const CLOSED_BEFORE = 'closed before governance was turned on here, so it is not reopened: tick its rows, or settle it with dispose and a reason';
// The next step on the finding of a task closed before governance, with the command that settles it.
const settleStep = id => `Controller: this task ${CLOSED_BEFORE.replace('dispose and a reason', `dispose --finding ${id} --reason <text>`)}`;

class GovernanceStart {
  // `enabled(binding)` is the one rule for a programme file that turns governance on (programme-state.cjs
  // bindingEnabled); `kept` the parent document's own record of an earlier answer.
  constructor({ transport, repository, file, enabled, now, kept = null }) {
    Object.assign(this, { transport, repository, file, enabled, now });
    this.kept = kept && isTime(kept.at) && /^[0-9a-f]{40}$/.test(kept.commit || '') ? { at: kept.at, commit: kept.commit } : null;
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

  // The same question for an answer that settles a finding for good. When a direct push turned governance on and no pass
  // has kept a time for it, only a close before its commit is surely older.
  settles(closedAt) {
    if (this.known(closedAt) || this.current().proven) return this.covers(closedAt);
    if (isTime(closedAt) && minuteOf(closedAt) <= minuteOf(this.current().made)) return true;
    throw unread('a push with no pull request turned governance on, so GitHub names no time to compare this close with; tick its rows instead');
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

  // { at, made (the commit's date), commit, proven }, read once. `proven` is false for a direct push first read just now.
  current() {
    if (this.failure) throw this.failure;
    try { return this.answer ||= this.latest(this.versions()); }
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

  // Every version of the file, the last to land first. GitHub lists them by commit, and an old branch can land late.
  versions() {
    const [owner, name] = this.repository.split('/');
    const found = [];
    for (let page = 0, after = null; page < MAX_PAGES; page++) {
      const { repository } = this.transport.graphql(QUERY, { owner, name, path: this.file, after }) || {};
      const branch = repository?.defaultBranchRef;
      const history = branch?.target?.history;
      if (!Array.isArray(history?.nodes) || !isTime(repository.createdAt)) throw unread('GitHub gave no history for the programme file');
      found.push(...history.nodes.map(node => this.landing(node, branch.name, repository.createdAt)));
      if (!history.pageInfo?.hasNextPage) return found.sort((a, b) => Date.parse(b.at || b.made) - Date.parse(a.at || a.made));
      after = history.pageInfo.endCursor;
      if (!after) break;
    }
    throw unread(`the programme file has more than ${PAGE * MAX_PAGES} versions to read`);
  }

  // One version as it landed: { at (null when GitHub names no time), made (its commit's date), commit, on (null when
  // nobody can parse it) }.
  landing(node, branch, createdAt) {
    const pulls = node.associatedPullRequests;
    if (!Array.isArray(pulls?.nodes) || !isTime(node.committedDate) || !node.parents || node.file === undefined) throw unread('GitHub gave an incomplete history for the programme file');
    const merge = pulls.nodes.filter(pr => isTime(pr?.mergedAt) && pr.baseRefName === branch).sort((a, b) => Date.parse(a.mergedAt) - Date.parse(b.mergedAt))[0];
    const at = merge ? merge.mergedAt : node.parents.totalCount === 0 ? [node.committedDate, createdAt].sort((a, b) => Date.parse(b) - Date.parse(a))[0] : null;
    return { at, made: node.committedDate, commit: node.oid, on: this.reads(merge?.mergeCommit ? merge.mergeCommit.file : node.file) };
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

  latest(versions) {
    const readable = versions.filter(version => version.on !== null);
    if (!readable[0]?.on) throw unread('the programme file on the default branch does not have governance on');
    const off = readable.findIndex(version => !version.on);
    const first = readable[(off < 0 ? readable.length : off) - 1];
    if (this.kept?.commit === first.commit) return { ...this.kept, made: first.made, proven: true };
    return { at: first.at || this.now(), made: first.made, commit: first.commit, proven: Boolean(first.at) };
  }
}

module.exports = { GovernanceStart, settleStep };
