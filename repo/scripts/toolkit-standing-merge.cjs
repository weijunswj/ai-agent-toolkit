'use strict';

// Why a merge on the owner's standing answer (task auto-merge) still waits for the owner. LiveMain says where
// the default branch is on GitHub now, which the merge hold's merge-rule check and the train check count a pull
// request's changes from. StandingMerge answers once the hold (toolkit-merge-hold.cjs) has judged the call, the
// session and the merge scope, so every answer of it is about the pull request itself:
//   - whose it is: task auto-merge lands only this account's own work (and a bot's), so a teammate's eligible
//     pull request never lands with no card, nor any while the signed-in login is unread;
//   - its UAT: line, the half of the eligibility check (toolkit-auto-merge-eligible.cjs) the scope does not
//     cover: without a valid one that check does not say yes, so the merge does not go through on it either;
//   - whether it is a merge train that lands RISKY work, or one not read in full (toolkit-train-owner.cjs). Where the
//     repository has an always-ask list, its rule asks instead (owner-ask.cjs): a listed path or word in a member, a
//     word on the pull request itself, or no review standing at a head that lands.
// Every reason that holds is named together, beside a change to the merge rules too: the owner's one approval
// lands all of it, so none may be left out.
// Where the time ended before any of it was read, the same merge is run again first, and the owner is asked only once
// that happened twice in a row (toolkit-landing-reads.cjs LateTries). The failure it prevents: on a busy computer a train
// with nothing to ask for showed the merge card, as no try was given a second chance.

const { TrainOwner } = require('./toolkit-train-owner.cjs');
const { KeptGit, LateTries } = require('./toolkit-landing-reads.cjs');
const { openerOf } = require('../../skills/github-program-reconciler/scripts/own-account.cjs');

const SHA = /^[0-9a-f]{40}$/;
const outOfTime = what => `Toolkit ran out of its own time before reading ${what}`;

// The milliseconds one GitHub read may take before `deadline` (performance.now), as the transport's options, or
// null where less than `floorMs` is left, so none starts that would be stopped part way as if GitHub had failed.
function readOptions(deadline, floorMs) {
  const left = deadline - globalThis.performance.now();
  if (left < floorMs) return null;
  return left === Infinity ? {} : { timeoutMs: Math.max(1, Math.ceil(left)) };
}

// The late tries of `merge` at the question `question`, at one commit `main` of the default branch where that was read.
const lateTries = (merge, question, { registryOptions, main = null }) => new LateTries(registryOptions, { repository: merge.repository.toLowerCase(), pr: merge.pr, head: merge.sha.toLowerCase(), main, question });

// The default branch's commit as GitHub has it now, read once for a hook call. The failure it prevents: a
// folder whose copy of that branch is old read a pull request that puts back a newer change to the merge rules
// as one that changes none, so it landed with no card, and one that merged the newer branch as changing them.
// It is read through REST, which GitHub gives where it refuses GraphQL (a cloud session, a spent limit): a pull
// request that is no train needs no GraphQL at all. `has` says whether this folder has a commit, and `transport`
// is a function giving the call's GitHub transport.
class LiveMain {
  #repository; #has; #transport; #deadline; #floorMs; #answer = null;

  constructor({ repository, has, transport, deadline = Infinity, floorMs = 0 }) {
    this.#repository = repository;
    this.#has = has;
    this.#transport = transport;
    this.#deadline = deadline;
    this.#floorMs = floorMs;
  }

  // { commit }, or { commit: null, problem: why it is not known, step: what to do before asking the owner }, with `late`
  // true where the time ended first.
  read() { return (this.#answer ??= this.#ask()); }

  #ask() {
    const unknown = (problem, step = 'run this merge again') => ({ commit: null, problem, step });
    const late = () => ({ ...unknown(outOfTime('where GitHub\'s default branch is')), late: true });
    const options = readOptions(this.#deadline, this.#floorMs);
    if (!options) return late();
    let response = null;
    try {
      // With no branch named, GitHub lists the default branch's commits, the newest first.
      response = this.#transport().request('GET', `repos/${this.#repository}/commits?per_page=1`, undefined, options);
    } catch { if (!readOptions(this.#deadline, this.#floorMs)) return late(); }
    const commit = response?.status === 200 ? response.json?.[0]?.sha : null;
    if (!SHA.test(commit || '')) return unknown('GitHub did not say where the default branch is');
    return this.#has(commit) ? { commit } : unknown('this folder\'s copy of the default branch is behind GitHub\'s', 'run git fetch origin, then run this merge again');
  }
}

// `standing` is the hold's standing answer (its repository, its folder, the default branch's commit and the merge scope,
// toolkit-auto-merge-eligible.cjs, which holds the always-ask list and what the landing itself touches), `account`
// a function giving the signed-in account (own-account.cjs), `transport` one giving the hook call's GitHub
// transport (or `facts` a reader in its place, toolkit-train-owner.cjs GitHubTrainFacts), `rules` the
// eligibility check's readers of a UAT: line and of listed files (uatVerdict, listedAt), `reviews` a function giving
// the merge train finder's readers of a review (toolkit-owner-ask.cjs PullAsk), `deadline` the call's
// performance.now() end, `floorMs` the least time a read starts with and `registryOptions` where its late tries are
// noted. The merge train's land asks the same thing for its route.
class StandingMerge {
  #standing; #account; #transport; #facts; #rules; #reviews; #deadline; #floorMs; #registryOptions; #git = new KeptGit();

  constructor({ standing, account, transport, facts = null, rules, reviews = null, deadline = Infinity, floorMs = 0, registryOptions = {} }) {
    this.#registryOptions = registryOptions;
    this.#standing = standing;
    this.#account = account;
    this.#transport = transport;
    this.#facts = facts;
    this.#rules = rules;
    this.#reviews = reviews;
    this.#deadline = deadline;
    this.#floorMs = floorMs;
  }

  // Every reason `merge` of `pull` (GitHub's REST pull request) waits, as { why, first, unread }, `first` being a
  // step that comes before asking the owner and `unread` true where it says only that something could not be read; [] when
  // nothing here makes it wait.
  reasons(merge, pull) {
    const name = `${merge.repository}#${merge.pr}`;
    const ask = this.ask(merge, pull);
    return [this.#otherAccount(name, pull), this.#uat(name, pull), ask ? this.#listed(name, ask) : this.#train(merge, pull)].filter(Boolean);
  }

  // What the always-ask list's rule says of `pull` beyond the paths the merge scope names itself, as an OwnerAsk. Null
  // where no list reads: with none a train's RISKY members wait, and one that does not read already asks by the scope.
  ask(merge, pull) {
    const scope = this.#standing.scope(merge.sha);
    if (scope?.ask?.list.rule !== 'list') return null;
    return this.#owner({ list: scope.ask.list, account: this.#account, always: scope.reasons, reviews: this.#reviews, listedAt: this.#rules.listedAt }).asks(pull, merge.sha.toLowerCase(), { raised: Boolean(scope.min_toolkit_raised) });
  }

  // The same as one refusal, made by `deny` (a sentence to the refusal that asks), or { again } where the time ended with
  // nothing read that asks: why to run the merge again, with no question to the owner; null when it does not wait.
  refusal(merge, pull, deny) {
    const tries = lateTries(merge, 'owner', { registryOptions: this.#registryOptions, main: this.#standing.base() });
    this.#git = new KeptGit(tries.answers);
    const found = this.reasons(merge, pull);
    const late = found.length && found.every(entry => entry.unread) && !readOptions(this.#deadline, this.#floorMs) ? tries.late(this.#git.answers) : null;
    if (!late) tries.over();
    if (!found.length) return null;
    const name = `${merge.repository}#${merge.pr}`;
    if (late && !late.twice) return { again: `whether ${name} waits for the user could not be read (${outOfTime('all of it')}), so this merge is refused. ${late.again}` };
    const first = late ? `${name}: ${LateTries.AGAIN}. Only if it is refused again:` : found.map(entry => entry.first).find(Boolean);
    return { ...deny(`task auto-merge is on for ${this.#standing.repository}, but ${found.map(entry => entry.why).join(' Also, ')}${late ? ` Before you ask, ${LateTries.AGAIN}.` : ''}`), ...(first ? { first } : {}) };
  }

  // The same beside a reason the hold found before the closure check read the pull request, so it is read here:
  // { text: sentences to add to that refusal, first }. One it cannot read says there may be more.
  others(merge) {
    const { pull, unread } = this.#read(merge);
    if (!pull) return { text: ` Say in the merge summary that there may be more: ${unread}.`, first: null };
    const found = this.reasons(merge, pull);
    return { text: found.map(entry => ` Also, ${entry.why}`).join(''), first: found.map(entry => entry.first).find(Boolean) || null };
  }

  #read(merge) {
    const late = { unread: outOfTime('the pull request') };
    const options = readOptions(this.#deadline, this.#floorMs);
    if (!options) return late;
    let response = null;
    try { response = this.#transport().request('GET', `repos/${merge.repository}/pulls/${merge.pr}`, undefined, options); } catch { if (!readOptions(this.#deadline, this.#floorMs)) return late; }
    return response?.status === 200 && response.json?.number === merge.pr ? { pull: response.json } : { unread: 'GitHub did not answer the read of the pull request' };
  }

  #otherAccount(name, pull) {
    const account = this.#account();
    if (!account.known) return { unread: true, why: `Toolkit could not read which GitHub account is signed in here (${account.reason}), so it cannot tell whether ${name} is this account's own pull request. Task auto-merge lands only pull requests this account opened, so this merge needs the user's typed approval.` };
    if (account.actsOn(pull)) return null;
    const opener = openerOf(pull) || 'an account GitHub did not name';
    return { why: `${name} was opened by ${opener}, not ${account.login}. Task auto-merge lands only pull requests this account opened (one controller per GitHub account), so this merge of another account's pull request needs the user's typed approval. Say in the merge summary that ${opener} opened it.` };
  }

  #uat(name, pull) {
    const uat = this.#rules.uatVerdict(pull?.body);
    if (uat.mergeable) return null;
    return { why: `the eligibility check does not pass ${name}: its description has ${uat.state === 'absent' ? 'no UAT: line' : 'a UAT: line that does not count'}${uat.problem ? ` (${uat.problem})` : ''}, so this merge needs the user's typed approval. Once the gate that owns the pull request puts one valid line there, it can land with no approval.` };
  }

  #listed(name, ask) {
    if (!ask.asks) return null;
    const first = ask.reasons.map(entry => entry.first).find(Boolean);
    return { unread: ask.reasons.every(entry => entry.kind === 'unread'), why: `${name} needs the user's typed approval under this repository's always-ask list: ${ask.lines.join('; ')}. Name each of these in the merge summary.`,
      first: first ? `${name}: ${first}. Only if it is refused again:` : null };
  }

  // A head typed in capitals is the same commit, which git writes in small letters.
  #train(merge, pull) { return this.#owner().reason(pull, merge.sha.toLowerCase()); }

  #owner(listed = null) {
    const { root, repository, base } = this.#standing;
    return new TrainOwner({ cwd: root, base: base(), repository, transport: this.#transport, facts: this.#facts, listed, deadline: this.#deadline, run: this.#git.run });
  }
}

module.exports = Object.freeze({ LiveMain, StandingMerge, lateTries });
