'use strict';

// How the merge train (toolkit-merge-train.cjs join and verify) tells a stacked train, and the commit it judges
// one from. A stacked train is built with --onto on an open train and takes no bump until catchup; until the
// train below lands, its commits are not the stacked train's own.

const SHA = /^[0-9a-f]{40}$/;

class TrainStack {
  // git(cwd, args, { allowFail }), isAncestor(cwd, older, newer), openTrains(pulls, repository, base, viewer),
  // fail(message): throws the train's refusal, and the step texts (toolkit-merge-train-steps.cjs).
  constructor({ git, isAncestor, openTrains, fail, steps }) {
    Object.assign(this, { git, isAncestor, openTrains, fail, steps });
  }

  // `manifest`, marked "stacked" when the train at `head` is stacked and not caught up yet. build writes
  // "stacked" only to --out, so the manifest a stacked build leaves without one is find's: it records the
  // train below ("onto") and nothing more. A recorded onto the train holds is the train below while that
  // train is open (its head is not on main) or until this one catches up on the main it landed on. An onto
  // the train does not hold (built beside it with --separate) or one it caught up past is no train below.
  judged(cwd, manifest, main, head) {
    const onto = manifest.onto;
    if (manifest.stacked || !onto || !SHA.test(onto.head || '')) return manifest;
    // An onto head not here (git cannot read it) is not inside the train either.
    if (!this.isAncestor(cwd, onto.head, head)) return manifest;
    const caughtUp = this.isAncestor(cwd, onto.head, main) && this.isAncestor(cwd, main, head);
    return caughtUp ? manifest : { ...manifest, stacked: true };
  }

  // The commit join and verify judge a train from: main, or for a stacked train (built with --onto, not caught up
  // yet) the head of the train it stacks on, which its manifest's "onto" records (find and build write it), never
  // the train being joined (`joined`: { pr, branch }, for join).
  base(cwd, manifest, main, joined = null) {
    if (!manifest.stacked) return main;
    const onto = manifest.onto;
    if (!onto) this.fail(this.steps.STACK_NO_ONTO);
    if (joined && (onto.pr === joined.pr || onto.branch === joined.branch)) this.fail(this.steps.stackSelf(onto, joined));
    if (this.git(cwd, ['rev-parse', '--verify', '--quiet', `${onto.head}^{commit}`], { allowFail: true }).status !== 0) this.fail(this.steps.stackAbsent(onto));
    return onto.head;
  }

  // Why a stacked train's "onto" is no base to judge it from, or null: that head must be on main (the train
  // under it landed) or inside the head of that open train of ours (it may have taken joiners since), whose
  // branch the train being joined (`joined`) is based on, else the manifest could pass off a commit of the
  // train's own as the train below.
  belowProblem(cwd, { onto }, open, main, joined) {
    if (this.isAncestor(cwd, onto.head, main)) return null;
    const base = open.pulls.find(pull => pull.number === joined.pr)?.base?.ref;
    if (base !== onto.branch) return this.steps.stackNotBelow(onto, joined, base);
    const under = this.openTrains(open.pulls, open.repository, null, open.viewer()).find(entry => entry.pr === onto.pr);
    return under && SHA.test(under.head || '') && this.isAncestor(cwd, onto.head, under.head) ? null : this.steps.stackGone(onto, under);
  }
}

module.exports = { TrainStack };
