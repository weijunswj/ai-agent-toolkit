'use strict';

// Who lands a merge train, for the train tool's land (toolkit-merge-train.cjs): whether the owner is asked, by which
// members, and why. The failure it prevents: land prints a merge with no ask that the merge check then refuses, or
// asks for a member the check would let land. It reads git and GitHub, and changes nothing.

const governance = require('./toolkit-governance-state.cjs');
const autoMerge = require('./toolkit-auto-merge-eligible.cjs');
const finder = require('./toolkit-merge-train-finder.cjs');
const { StandingMerge } = require('./toolkit-standing-merge.cjs');
const { AskList, OwnerAsk } = require('../../skills/github-program-reconciler/scripts/owner-ask.cjs');

// Who lands this train: `auto` on the repository's task auto-merge switch, or `owner` (a merge card), with every
// reason, by the one rule for when auto-merge asks the owner (owner-ask.cjs). With the switch on, the merge hold's own
// check of the pull request (toolkit-standing-merge.cjs) answers on the same facts, so `auto` is never printed where
// the hold will ask. With no always-ask list on the default branch, RISKY members keep the owner gate even with an OK
// recorded; with one, a member asks by the list, and so needs its OK, whatever its tier. `members` are the manifest's
// rows that land, `body` a function giving the train's own body, `main` the default branch's commit and `options` the
// command's.
class LandingOwner {
  #cwd; #members; #body; #main; #options; #answer; #scope; #standing = null; #ask = null;

  constructor({ cwd, members, body, main, options }) {
    this.#cwd = cwd;
    this.#members = members;
    this.#body = body;
    this.#main = main;
    this.#options = options;
    this.#answer = governance.taskAutoMerge(cwd, options.registryOptions || {});
    this.#scope = autoMerge.eligibilityOf(cwd, main, options.head);
  }

  // Whether the default branch has an always-ask list (one that does not read included) and task auto-merge is on.
  get listed() { return this.#answer.auto_merge === 'after-gates' && Boolean(this.#scope?.ask); }

  // The members that ask by themselves, and why each does.
  asking({ open, train }) { return this.#asks({ open, train }).members; }
  why(number) { return this.#ask.reasons.filter(entry => entry.member === number).map(entry => entry.why); }

  route({ open, train }) {
    const scope = this.#scope;
    const uat = autoMerge.uatVerdict(this.#body());
    const risky = this.listed ? [] : this.#members.filter(member => member.tier === 'RISKY').map(member => member.pr);
    const rule = facts => OwnerAsk.judge({ list: AskList.none(), ...facts }).lines;
    // Plus what only a train can lack: a readable scope, a mergeable UAT line.
    const reasons = [...rule({ autoMerge: this.#answer.auto_merge, autoMergeReason: this.#answer.reason, always: scope ? scope.reasons : [] }),
      ...(this.listed ? autoMerge.askOf(scope).lines : []),
      ...(scope ? [] : ['the train scope could not be read']),
      ...(uat.mergeable ? [] : [`the train UAT line is ${uat.state}${uat.problem ? ` (${uat.problem})` : ''}`]),
      ...rule({ risky })];
    if (this.#answer.auto_merge === 'after-gates') reasons.push(...this.#standingMerge(open).reasons(...this.#landing({ open, train })).map(entry => entry.why));
    return { route: reasons.length ? 'owner' : 'auto', route_reasons: reasons };
  }

  // A list that does not read asks for every member (owner-ask.cjs).
  #asks({ open, train }) {
    return (this.#ask ??= this.#standingMerge(open).ask(...this.#landing({ open, train }))
      || OwnerAsk.judge({ list: this.#scope.ask.list, pulls: this.#members.map(member => ({ member: member.pr })) }));
  }

  #landing({ open, train }) {
    const { pr, head } = this.#options;
    return [{ repository: open.repository, pr, sha: head }, { number: pr, user: open.pulls.find(pull => pull?.number === pr)?.user, body: train.body }];
  }

  #standingMerge(open) {
    if (this.#standing) return this.#standing;
    const { GitHubTransport } = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
    const { resolveExecutable } = require('../../skills/github-program-reconciler/scripts/resolve-executable.cjs');
    const [cwd, main, { live }] = [this.#cwd, this.#main, this.#options];
    const transport = () => new GitHubTransport({ ghPath: resolveExecutable('gh', { cwd }) });
    return (this.#standing = new StandingMerge({ standing: { repository: open.repository, root: cwd, base: () => main, scope: () => this.#scope }, account: open.viewer, transport, rules: autoMerge, reviews: () => finder,
      facts: live ? liveTrainFacts(live, main, open.pulls) : null }));
  }
}

// A --live file's answers to what the train check asks GitHub (toolkit-train-owner.cjs GitHubTrainFacts).
function liveTrainFacts(file, main, pulls) {
  const live = new finder.LiveFacts(file);
  const comments = numbers => new Map(numbers.map(number => [number, live.comments(number)]));
  return { comments, pull: number => pulls.find(pull => pull.number === number) || null, carries: (one, other) => live.carries(one, other), resolution: (one, other) => live.resolution(one, other), issueBody: number => live.issueBody(number), read: numbers => ({ main, open: pulls.map(pull => ({ number: pull.number, head: pull.head?.sha })), comments: comments(numbers) }) };
}

module.exports = Object.freeze({ LandingOwner });
