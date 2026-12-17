'use strict';

// Why a merge on the owner's standing answer (task auto-merge) still waits for the owner, once the closure
// check has read its pull request. The merge hold (toolkit-merge-hold.cjs) judges the call, the session and
// the merge scope first and asks this last, so every answer here is about the pull request itself:
//   - whose it is: task auto-merge lands only this account's own work (and a bot's), so a teammate's eligible
//     pull request never lands with no card, nor any while the signed-in login is unread;
//   - its UAT: line, the half of the eligibility check (toolkit-auto-merge-eligible.cjs) the scope does not
//     cover: without a valid one that check does not say yes, so the merge does not go through on it either;
//   - whether it is a merge train that lands RISKY work, or one not read in full (toolkit-train-owner.cjs).
// Every reason that holds is named together: the owner's one approval lands all of it, so none may be left out.

const { TrainOwner } = require('./toolkit-train-owner.cjs');
const { openerOf } = require('../../skills/github-program-reconciler/scripts/own-account.cjs');

// `standing` is the hold's standing answer (its repository, folder and the default branch's commit here),
// `account` a function giving the signed-in account (own-account.cjs), `transport` one giving the hook call's
// GitHub transport (or `facts` a reader in its place, toolkit-train-owner.cjs GitHubTrainFacts), `uatVerdict`
// the eligibility check's reader of a UAT: line, and `deadline` the call's performance.now() end. The merge train's land asks the same thing for its route.
class StandingMerge {
  #standing; #account; #transport; #facts; #uatVerdict; #deadline;

  constructor({ standing, account, transport, facts = null, uatVerdict, deadline = Infinity }) {
    this.#standing = standing;
    this.#account = account;
    this.#transport = transport;
    this.#facts = facts;
    this.#uatVerdict = uatVerdict;
    this.#deadline = deadline;
  }

  // Every reason `merge` of `pull` (GitHub's REST pull request) waits, as { why, first }, `first` being a
  // step that comes before asking the owner; [] when nothing here makes it wait.
  reasons(merge, pull) {
    const name = `${merge.repository}#${merge.pr}`;
    return [this.#otherAccount(name, pull), this.#uat(name, pull), this.#train(merge, pull)].filter(Boolean);
  }

  // The same as one refusal, made by `deny` (a sentence to the refusal that asks); null when it does not wait.
  refusal(merge, pull, deny) {
    const found = this.reasons(merge, pull);
    if (!found.length) return null;
    const first = found.map(entry => entry.first).find(Boolean);
    return { ...deny(`task auto-merge is on for ${this.#standing.repository}, but ${found.map(entry => entry.why).join(' Also, ')}`), ...(first ? { first } : {}) };
  }

  #otherAccount(name, pull) {
    const account = this.#account();
    if (!account.known) return { why: `Toolkit could not read which GitHub account is signed in here (${account.reason}), so it cannot tell whether ${name} is this account's own pull request. Task auto-merge lands only pull requests this account opened, so this merge needs the user's typed approval.` };
    if (account.actsOn(pull)) return null;
    const opener = openerOf(pull) || 'an account GitHub did not name';
    return { why: `${name} was opened by ${opener}, not ${account.login}. Task auto-merge lands only pull requests this account opened (one controller per GitHub account), so this merge of another account's pull request needs the user's typed approval. Say in the merge summary that ${opener} opened it.` };
  }

  #uat(name, pull) {
    const uat = this.#uatVerdict(pull?.body);
    if (uat.mergeable) return null;
    return { why: `the eligibility check does not pass ${name}: its description has ${uat.state === 'absent' ? 'no UAT: line' : 'a UAT: line that does not count'}${uat.problem ? ` (${uat.problem})` : ''}, so this merge needs the user's typed approval. Once the gate that owns the pull request puts one valid line there, it can land with no approval.` };
  }

  #train(merge, pull) {
    const { root, repository, base } = this.#standing;
    return new TrainOwner({ cwd: root, base: base(), repository, transport: this.#transport, facts: this.#facts, deadline: this.#deadline }).reason(pull, merge.sha);
  }
}

module.exports = Object.freeze({ StandingMerge });
