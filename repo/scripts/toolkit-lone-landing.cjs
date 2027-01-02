'use strict';

// The lone landing check: whether one pull request may land by itself now. It asks the landing route
// (landing-route.cjs, through the merge train finder's own read, so it answers exactly as `find` does) and
// gives the refusal, naming the train command, when that pull request would train (TRAIN_NEW, JOIN,
// STACK_ONTO or WAIT_FOR) or is already aboard an open train. Two steps ask it:
//   - the merge (toolkit-merge-hold.cjs), before a merge card is offered or an approval is used, so a
//     repository with no version to bump is covered too;
//   - the merge-time bump (bump-version.cjs --next), since a pull request that carries its own version
//     bump lands alone from then on.
// The failure it prevents: a ready pull request bumped and merged by itself while another one was ready or
// a train was open, so the rest paid for a bump, a CI run and an owner ask of their own.
// It acts only where governance is on here with merge trains on, and only on pull requests that could
// board: a merge train, one that already carries its own bump, a dependency update, another account's and
// a LIGHT change with no review land by their own routes as before.
// Where the repository has an always-ask list, only landings of the same kind count: work that asks the owner never
// holds back work that asks nobody (landing-route.cjs landingPlans). The one exception is a train's landing turn, in
// which every other merge waits, a train's too.
// It changes nothing on GitHub. A read that fails or comes late refuses, with the reason and a retry,
// and never reads as "not ready" (LandingSurvey.unread). One call reads what judging every open pull request
// takes (toolkit-landing-reads.cjs), the answers about exact commits are kept for a retry, and in the merge
// hold so is what the check had to ask, so its retry asks for all of it again in one call and fits the hook's
// time on a busy computer; a read stopped at its time limit is said to be that.
// After a try in the merge hold that ran out of time, `find`'s answer for this very head stands in for the read of every
// other pull request (KeptReads), and one small read asks again for its verdict, checks and head, an open train, main, and
// any other one touched since. The failure it prevents: every try on a slow computer was refused, until the owner merged by hand.
// A merge train's own description ends this check, so for a branch whose commits board members that small read comes
// first. The failure it prevents: the whole read left the check whether it waits for the owner no time.

const { spawnSync } = require('node:child_process');
const governance = require('./toolkit-governance-state.cjs');
const { mergeTrainMembers } = require('../../skills/github-program-reconciler/scripts/issue-closure.cjs');
const { resolveExecutable } = require('../../skills/github-program-reconciler/scripts/resolve-executable.cjs');
const { TRAIN_CAP } = require('../../skills/github-program-reconciler/scripts/landing-route.cjs');

const { inTurn } = require('./toolkit-landing-kinds.cjs');
const { ALONE_MINUTES, KeptReads, LateTries } = require('./toolkit-landing-reads.cjs');
const { GitFacts, OutOfTime } = require('./toolkit-owner-ask.cjs');
const { BOARDING } = require('./toolkit-train-owner.cjs');

const OUT_OF_TIME = 'Toolkit ran out of its own time for reading GitHub';

// Starts gh by its full path, each read stopped at what is left of `timeLeft()` milliseconds, so a hook's
// check ends inside its own call.
function boundedGh({ ghPath, timeLeft, run = spawnSync }) {
  return (file, args, options = {}) => {
    const left = Math.floor(timeLeft());
    if (left <= 0) return { status: null, stdout: '', stderr: '', error: Object.assign(new Error(OUT_OF_TIME), { code: 'ETIMEDOUT' }) };
    return run(ghPath, args, { ...options, timeout: Math.min(options.timeout || left, left) });
  };
}

class LoneLanding {
  #cwd;
  #registryOptions;
  #readFacts;
  #deadline;
  #lane;
  #landed;
  #tries;
  // Whether the one that lands is a train: null until read.
  #train = null;
  #said = null;
  #facts = null;
  #survey = null;

  // `facts` (tests, or the merge hold's bounded reader) is a function from the repository's name to the
  // finder's GitHub facts; without it they are read through gh. `deadline` is a hook call's end (performance.now()).
  // `lane(pull requests)` says whether their landing may take a step that needs a lane; only `bump` asks it, so only it needs one.
  // In the merge hold `landing` is the { repository, pr, head } asked about, and `facts` takes the heads of a small read too.
  constructor({ cwd, registryOptions = {}, facts = null, deadline, lane, landing = null }) {
    this.#cwd = cwd;
    this.#landed = landing;
    this.#tries = landing && new LateTries(registryOptions, { ...landing, question: 'alone' });
    this.#lane = lane;
    this.#registryOptions = registryOptions;
    this.#deadline = deadline;
    this.#readFacts = facts || (repository => new (this.#finder().GitHubFacts)(repository, { batch: true, keepIn: this.#registryOptions }));
  }

  // Loaded when a landing is checked, not for every call a hook sees.
  #finder() { return require('./toolkit-merge-train-finder.cjs'); }

  // The repository this folder's merged binding governs with merge trains on ("owner/name"), or null.
  #governed() {
    const binding = governance.mergedBinding(this.#cwd, this.#registryOptions);
    return binding && governance.mergedSwitches(binding).train === 'on' ? binding.repository : null;
  }

  #open(repository) { return (this.#facts ??= this.#readFacts(repository)).pulls(); }

  #landing() { return (this.#survey ??= new (this.#finder().LandingSurvey)(this.#cwd, { facts: this.#facts, maxMembers: TRAIN_CAP, registryOptions: this.#registryOptions, deadline: this.#deadline })); }

  // The find step for `number` alone: a plain find would also board a ready pull request held back on purpose.
  #find(number) { return new (require('./toolkit-landing-commands.cjs').LandingCommands)().train('find', `--pr ${number}`); }

  // Why a merge of `number` waits for another train's landing turn, or null. It is read only where the merged binding
  // holds an always-ask list and another train is open, so no other merge pays for it.
  #turn(repository, number) {
    const { auto_merge: auto, ask_owner: list } = governance.mergedBinding(this.#cwd, this.#registryOptions).task_prs || {};
    if (auto !== 'after-gates' || list === undefined || !this.#finder().openTrains(this.#open(repository), repository).some(train => train.pr !== number)) return null;
    const turn = this.#landing().kinds.turn(this.#landing().trains);
    return turn && turn.pr !== number ? `${inTurn(turn)}, so #${number} waits. Retry it after that.` : null;
  }

  // Why the check could not be made and what to do about it, from `error`: a read stopped at its time limit is
  // this computer's, so it names no GitHub fault and no sign-in check. A read about another open pull request
  // (`error.pull`) that GitHub refuses every time would hold every landing back, so the way past it is named. `find` keeps
  // no answer for a train, so that way is named only where git said it is none.
  #unread(number, error, end) {
    const late = this.#facts?.outOfTime || error instanceof OutOfTime;
    const subject = number ? `#${number}` : 'this pull request';
    const other = !late && error.pull && error.pull !== number ? ` If GitHub refuses that read of #${error.pull} every time, make #${error.pull} a draft or close it, then retry; or the owner can merge ${subject} with GitHub's own Merge button.` : '';
    const out = late && this.#tries?.late().twice ? ` It ran out of time twice in a row, so if the next try does too: stop other work on this computer${this.#train === false ? `, then run ${this.#find(number)}, alone; where it says to merge ${subject} alone, this merge needs only one small read for ${ALONE_MINUTES} minutes` : ', then run this merge again'}; or the owner can merge ${subject} with GitHub's own Merge button.` : '';
    return `whether ${subject} may land alone could not be read (${late ? OUT_OF_TIME : error.message})${end} ${late ? `Retry it; ${LateTries.AGAIN}.${out}` : `Retry it; if this repeats, run gh auth status.${other}`}`;
  }

  // Why pull request `number` does not land alone while an open train carries it, with the way out, or null.
  // Merged by itself, it would leave that train to be rebuilt.
  #aboard(number) {
    const train = this.#landing().carrier(number);
    if (!train) return null;
    const eject = new (require('./toolkit-landing-commands.cjs').LandingCommands)().train('eject', `--manifest <train #${train.pr}'s manifest> --branch ${train.branch} --pr ${number} --reason <why>`);
    return `#${number} is aboard open train #${train.pr}, so it lands with that train, not alone. Land the train, or take #${number} off it first: run ${eject}, alone, and follow its next step.`;
  }

  // Whether `pull` is ready (LandingSurvey.judged). Throws when that could not be read.
  #judged(pull) {
    const judged = this.#landing().judged(pull);
    const unread = this.#landing().unread(judged);
    if (unread) throw new Error(unread);
    return judged;
  }

  // Why ready pull request `number` does not land alone now, with the step that lands it, or null.
  #trains(number) {
    const survey = this.#landing();
    const ejected = survey.ejection(this.#facts.pulls().find(pull => pull.number === number));
    if (ejected) return `#${number} does not land alone while that train is open: ${ejected}.`;
    const alone = plan => plan.route === 'LAND_ALONE' && plan.board[0] === number;
    const routed = byKind => {
      const at = ready => (byKind ? survey.plans(ready) : [survey.route(ready)])[0];
      const plan = at([number]);
      const other = plan.route === 'LAND_ALONE' && !this.#said ? survey.otherReady(number, byKind ? plan.asks : null) : null;
      return { plan: other ? at([number, other]) : plan, other };
    };
    let { plan, other } = routed(false);
    if (alone(plan)) return null;
    // Which kind each is matters only where something is in the way.
    if (survey.kinds.listed) ({ plan, other } = routed(true));
    if (alone(plan)) return null;
    if (plan.turn && plan.route === 'WAIT_FOR') return `${inTurn(plan.turn)}, so #${number} waits for it (WAIT_FOR).`;
    // Another account's train is waited for whatever its checks say (landing-route.cjs theirLandings).
    if (plan.route === 'WAIT_FOR') return `#${plan.wait_for} is landing now, so #${number} waits for it (WAIT_FOR). Once #${plan.wait_for} lands or closes${survey.foreign.has(plan.wait_for) ? '' : ', or its checks finish'}, run ${this.#find(number)}, alone, and follow its next step.`;
    const why = plan.tip ? `train #${plan.tip.pr} is open` : other ? `#${other} is ready too` : 'main\'s required checks are still running after a merge';
    const step = other ? `Run ${new (require('./toolkit-landing-commands.cjs').LandingCommands)().train('find')}, alone, and follow its next step. If #${other} is being held back, run ${this.#find(number)} instead: it writes a train of only the pull requests it names.`
      : `Run ${this.#find(number)}, alone, and follow its next step. It boards only the pull requests it names, so for each other ready one that lands now add its number (--pr ${number},<n>).`;
    const asks = plan.asks ? ` It asks the owner: ${survey.kinds.of({ pr: number, head: this.#facts.pulls().find(pull => pull.number === number).head.sha }).reasons.join('; ')}.` : '', same = survey.sameCommit(number);
    if (same) return `${same}.${asks} Then run ${this.#find(number)}, alone, and follow its next step.`;
    if (plan.route === 'LAND_ALONE') return `#${other} is ready too, holds the newest ${survey.branch} and needs no version bump, so it goes first, alone, and #${number} after it.${asks} ${step}`;
    return `${why}, so #${number} lands with a merge train, not alone (${plan.route}).${asks} ${step}`;
  }

  // The merge step: the refusal for merging pull request `number` of `repository` by itself, or null. One
  // that is not ready to board keeps the merge hold's own approval flow.
  merge(repository, number) {
    const here = this.#governed();
    if (!here || String(repository).toLowerCase() !== here.toLowerCase()) return null;
    try {
      let answer = this.#small(here, number);
      if (answer === undefined) answer = this.#decided(here, number);
      this.#tries?.over();
      return answer;
    } catch (error) {
      return this.#unread(number, error, ', so this merge is refused.');
    }
  }

  // Whether its newest commits board members, as a merge train's do. It only says which read comes first: one this
  // folder cannot tell, or a train made by hand, is read whole.
  #boards() {
    try {
      return new GitFacts({ cwd: this.#cwd, deadline: this.#deadline }).git(['log', '--first-parent', '--no-show-signature', '-n', '50', '--format=%s', this.#landed.head]).split('\n').some(subject => BOARDING.test(subject));
    } catch { return null; }
  }

  // The same answer from the small read, with the finder's in place of the read of every other pull request, or undefined
  // where that does not do: no train, and no late try before, no fresh answer for this head, or another pull request
  // touched since.
  #small(here, number) {
    const reads = new KeptReads(this.#registryOptions), said = this.#tries?.before ? reads.alone(this.#landed) : null;
    if (this.#landed) this.#train = said ? false : this.#boards();
    if (!said && !this.#train) return undefined;
    this.#said = said;
    this.#facts = this.#readFacts(here, [this.#landed.head, ...(said?.others || []).filter(other => other.checks).map(other => other.head)]);
    const answer = this.#decided(here, number, true);
    if (said && answer !== null) reads.keepAlone(this.#landed, null);
    if (answer === undefined) this.#said = this.#facts = this.#survey = null;
    return answer;
  }

  // Why #`number` may not land alone, or null; undefined where the finder's answer does not hold any more.
  #decided(here, number, small = false) {
    const pull = this.#open(here).find(entry => entry.number === number);
    const members = pull && mergeTrainMembers(pull.body);
    if (members) this.#train = true;
    const turn = this.#turn(here, number);
    if (turn) return `${turn} An approval does not change this, and none is used up. If the owner wants #${number} in now, they merge it with GitHub's own Merge button.`;
    if (!pull || members) return null;
    if (small && !this.#said) return undefined;
    const aboard = this.#aboard(number);
    if (aboard) return `${aboard} An approval does not change this, and none is used up.`;
    const changed = why => `${why}, so this merge is refused. Run ${this.#find(number)}, alone, and follow its next step.`;
    if (this.#said) {
      if (pull.head.sha !== this.#landed.head) return changed(`#${number} has a newer head than find read`);
      const moved = this.#landing().changedSince(this.#said, number);
      if (moved === 'others') return undefined;
      if (moved) return changed('the default branch moved since find read it');
    }
    const judged = this.#judged(pull);
    if (!judged.member) return this.#said ? changed(`#${number} is not as find read it (${judged.skip})`) : null;
    const trains = this.#trains(number);
    return trains && `${trains} An approval does not change this, and none is used up. If the owner wants #${number} alone anyway, they merge it with GitHub's own Merge button.`;
  }

  // The merge-time bump on the branch at HEAD, which holds `base`: { refuse }, { note } when it may go ahead
  // for a reason worth saying, or null. The pull request is the open one whose head this branch holds; a
  // branch behind its pull request is refused, since what it would bump is not what was checked.
  bump(base) {
    const here = this.#governed();
    if (!here) return null;
    let number = null;
    try {
      const { pull, behind } = this.#pullAtHead(this.#open(here), base, here);
      if (behind) return { refuse: `this branch is behind pull request #${behind.number}: it does not hold its head ${behind.head.sha.slice(0, 12)} on GitHub, so what lands was not checked. Pull that branch (${behind.head.ref}), then run this again.` };
      if (!pull) return { note: 'No open pull request holds this branch\'s commits, so the landing route was not asked.' };
      if (mergeTrainMembers(pull.body)) return null;
      number = pull.number;
      const aboard = this.#aboard(number);
      if (aboard) return { refuse: aboard };
      const judged = this.#judged(pull);
      // A version has the checks run again, so a landing that holds no lane waits for a free one (#1808 row 443).
      const lane = () => this.#lane([number]);
      if (judged.alone) {
        const asked = lane(), note = [`#${number} boards no merge train: ${judged.skip}.`, asked?.note].filter(Boolean).join(' ');
        return asked?.refuse ? asked : { ...asked, note };
      }
      if (judged.skip) return { refuse: `#${number} is not ready to land (${judged.skip}), and a version bump would keep it off every merge train. Bump it only once ${this.#find(number)} says to merge it alone.` };
      const trains = this.#trains(number);
      return trains ? { refuse: `${trains} The train makes the one version bump.` } : lane();
    } catch (error) {
      return { refuse: this.#unread(number, error, '.') };
    }
  }

  // { pull }: the open pull request whose head HEAD holds and `base` does not; of a stack, the one built on
  // the rest. { behind }: this branch's own pull request whose head HEAD lacks, matched by branch name: the
  // branch checked out, the one it pulls from or pushes to, or, while HEAD holds no pull request's head, the
  // last fetched branch HEAD is built on (a checkout on no branch); else one whose newer head is fetched here and
  // shares a commit with HEAD that `base` lacks, whatever the branch at HEAD is called. {} when there is none.
  #pullAtHead(pulls, base, repository) {
    const git = (...args) => spawnSync('git', ['-C', this.#cwd, ...args], { encoding: 'utf8', windowsHide: true });
    const names = (...args) => git('for-each-ref', ...args).stdout.split('\n').filter(Boolean);
    const within = (commit, ref) => git('merge-base', '--is-ancestor', commit, ref).status === 0;
    const lacked = pulls.filter(pull => String(pull.head.repo?.full_name || '').toLowerCase() === repository.toLowerCase() && !within(pull.head.sha, 'HEAD'));
    const ahead = branches => lacked.find(pull => branches.includes(pull.head.ref));
    const branch = git('symbolic-ref', '--quiet', 'HEAD').stdout.trim();
    const behind = branch && ahead(names('--format=%(refname:lstrip=2)%0a%(upstream:lstrip=3)%0a%(push:lstrip=3)', branch));
    if (behind) return { behind };
    const held = pulls.filter(pull => within(pull.head.sha, 'HEAD') && !within(pull.head.sha, base));
    if (held.length) return { pull: held.find(pull => !held.some(other => other !== pull && within(pull.head.sha, other.head.sha))) };
    const builtOn = ahead(names('--format=%(refname:lstrip=3)', '--merged=HEAD', `--no-merged=${base}`, 'refs/remotes'));
    // A head not fetched here has no merge base to read, so it matches nothing.
    const shares = pull => git('merge-base', '--all', pull.head.sha, 'HEAD').stdout.split('\n').filter(Boolean).some(commit => !within(commit, base));
    return { behind: builtOn || lacked.find(shares) };
  }
}

// The merge hold's question, passed in by each harness's hook entry: the refusal for one merge it read, or
// null. Its GitHub reads use gh's full path (never a program in the folder) and stop at `deadline`, which
// leaves the call time for the closure check after it.
function hookCheck(merge, { cwd, registryOptions = {}, environment = process.env, deadline }) {
  const landing = { repository: String(merge.repository || '').toLowerCase(), pr: merge.pr, head: String(merge.sha || '').toLowerCase() };
  const facts = (repository, own) => new (require('./toolkit-merge-train-finder.cjs').GitHubFacts)(repository, { batch: true, keepIn: registryOptions, landing, own,
    spawn: boundedGh({ ghPath: resolveExecutable('gh', { cwd, environment }), timeLeft: () => deadline - globalThis.performance.now() }) });
  return new LoneLanding({ cwd, registryOptions, facts, deadline, landing }).merge(merge.repository, merge.pr);
}

module.exports = Object.freeze({ LoneLanding, boundedGh, hookCheck });
