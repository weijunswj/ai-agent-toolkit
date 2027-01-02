'use strict';

// The facts behind "does this landing ask the owner?" in a repository with an always-ask list. The rule itself is
// skills/github-program-reconciler/scripts/owner-ask.cjs and nothing here decides anything: GitFacts reads a pull
// request's own changes from the local commits, and PullAsk gathers what the rule needs of one pull request, alone
// or boarded on a train: the listed files it changes, the always-ask paths among them, the `Always ask:` words in
// its description and its review verdicts, and whether a review stands at the head that lands.
//
// The review is read by the merge train finder's own reader (toolkit-merge-train-finder.cjs standingProblem), so a
// pull request `find` calls ready is one the merge hold finds reviewed. Each caller gives it (`reviews`), since the
// finder reaches the merge check itself; with none given the review counts as not read. The failure it prevents:
// under a list no tier asks by itself, so RISKY work with no review, a failed one, or commits added after it would
// land unseen.
//
// Whatever cannot be read throws Unread with the reason in words, and the merge then asks. A read is never started
// without time to finish, and one that ran out of time says so and never blames GitHub.

const { spawnSync } = require('node:child_process');

const riskTier = require('./toolkit-risk-tier.cjs');
const { failedByOther, failedLast, several, shown, verdictWords } = require('../../skills/github-program-reconciler/scripts/owner-ask.cjs');
const { verdictFor } = require('../../skills/github-program-reconciler/scripts/g2-verdict.cjs');

const SHA = /^[0-9a-f]{40}$/;
const TIERS_FILE = '.github/toolkit-risk-tiers.json';
// A read with less than this left of the hook call does not start (the merge hold's own floor).
const READ_FLOOR_MS = 1000;
const FAILED = 'its newest review failed';
// One commit of a `git log --name-only -z` that prints it as \x01<commit> <parents>\x01.
const ENTRY = /^\x01([0-9a-f]{40})((?: [0-9a-f]{40})*) ?\x01$/;
const OUT_OF_TIME = 'Toolkit ran out of its own time before reading all of it';

// What could not be read; the message is said to the agent as it is.
class Unread extends Error {}
// The same where the time ended first.
class OutOfTime extends Unread { constructor(message = OUT_OF_TIME) { super(message); } }

// Gives the milliseconds one more read may take before `deadline` (performance.now), undefined for no limit, or
// throws OutOfTime where less than `floorMs` is left.
const timeLeft = (deadline, floorMs = READ_FLOOR_MS) => () => {
  const left = deadline - globalThis.performance.now();
  if (left < floorMs) throw new OutOfTime();
  return left === Infinity ? undefined : Math.ceil(left);
};

// One GitHub read through `transport`, in the time `left` (timeLeft) gives it. One stopped at a time limit, the read's own
// (programme-state.cjs GitHubTransport) or this call's, throws OutOfTime; any other failure is thrown as it came.
const readWithin = (transport, left) => (method, endpoint, body) => {
  const timeoutMs = left();
  try { return transport().request(method, endpoint, body, { timeoutMs }); } catch (error) {
    if (error?.details?.timed_out) throw new OutOfTime();
    left();
    throw error;
  }
};

// What git here says of the commits that land: the train check's own reader, kept here so the check of a lone pull request
// uses the same one. Both need merge bases, logs and the merge of two commits read inside the time the hook call has left,
// and what could not be read said as that (Unread). `deadline` is the call's performance.now() end; `run` starts git, and
// `listedAt` is the eligibility check's reader of the listed files between two commits (toolkit-auto-merge-eligible.cjs).
class GitFacts {
  #cwd; #left; #run; #deadline; #listedAt;

  constructor({ cwd, deadline = Infinity, run = spawnSync, listedAt = null }) {
    this.#cwd = cwd;
    this.#listedAt = listedAt;
    this.#deadline = deadline;
    this.#left = timeLeft(deadline);
    this.#run = run;
  }

  spawn(args) {
    return this.#run('git', ['--no-replace-objects', ...args], { cwd: this.#cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: this.#left() });
  }

  git(args) {
    const run = this.spawn(args);
    if (run.error?.code === 'ETIMEDOUT') throw new OutOfTime();
    if (run.error || run.status !== 0) throw new Unread(`git could not read its commits here (${args[0]})`);
    return run.stdout;
  }

  // Whether this folder has the commit; git gives no line for one it lacks.
  isHere(commit) { return this.git(['rev-list', '--ignore-missing', '--max-count=1', commit]).trim() === commit; }

  // Whether `one` is an older commit of `other`'s line; `wayOut` is what settles it where this folder lacks one of them.
  isOlder(one, other, wayOut) {
    const gone = [one, other].find(commit => !this.isHere(commit));
    if (gone) throw new Unread(`commit ${gone.slice(0, 7)} is not in this folder, so which of two reviews is of the newer commit is not known: ${wayOut}`);
    return this.mergeBases(one, other).includes(one);
  }

  mergeBases(one, other) { return this.git(['merge-base', '--all', one, other]).split('\n').filter(Boolean); }

  // Those of the open pull requests `others` whose work `head` holds or may hold, each with `how` (one built further on `head` is none):
  //   held     in full, or as it was before they moved on: they share a commit the default branch lacks and no member of
  //            `boarded` they were built on (`without`) holds; one at `head` itself too;
  //   maybe    they share none, and change a file that lands too: it may have been rebased or squashed since;
  //   unread   this folder lacks their newest commit, so nobody can say.
  under(base, head, others, boarded = []) {
    if (!others.length) return [];
    const heads = others.map(other => other.head), commits = this.#commits(base, [head, ...heads]);
    const here = new Set(heads.every(at => commits.has(at)) ? [] : this.git(['rev-list', '--ignore-missing', '--no-walk', ...heads]).split('\n'));
    const line = (...from) => {
      const seen = new Set();
      while (from.length) {
        const id = from.pop();
        if (commits.has(id) && !seen.has(id)) { seen.add(id); from.push(...commits.get(id).parents); }
      }
      return seen;
    };
    const files = ids => new Set([...ids].flatMap(id => commits.get(id).files));
    const held = line(head), landing = files(held);
    return others.flatMap(other => {
      const at = other.head, without = [], found = how => [{ ...other, how, without }];
      if (!commits.has(at)) return here.has(at) ? [] : found('unread');
      const whole = line(at);
      if (at !== head && whole.has(head)) return [];
      without.push(...boarded.filter(id => whole.has(id)));
      const aboard = line(...without), own = [...whole].filter(id => !aboard.has(id));
      if (own.some(id => held.has(id))) return found('held');
      return [...files(own)].some(file => landing.has(file)) ? found('maybe') : [];
    });
  }

  // Every commit `heads` hold that `base` does not: Map<id, { parents, files }>, a merge with no files.
  #commits(base, heads) {
    const commits = new Map();
    let last = null;
    for (const part of this.git(['log', '--ignore-missing', '--no-renames', '--no-relative', '--no-show-signature', '--name-only', '-z', '--format=%x01%H %P%x01', ...heads, `^${base}`]).split('\0')) {
      const entry = ENTRY.exec(part);
      if (entry) commits.set(entry[1], last = { parents: entry[2].split(' ').filter(Boolean), files: [] });
      else if (part) last.files.push(part.replace(/^\n/, ''));
    }
    return commits;
  }

  // The paths a pull request changes since it left the default branch, a rename as both of its names, and the commit
  // (or tree) they are counted from: { from, files }. Where the two parted at two commits (each merged the other's
  // work), its own change is counted from git's merge of those two, as git itself counts it when it lands, and a path
  // they conflict on is its own.
  changes(base, head) {
    const bases = this.mergeBases(base, head);
    if (bases.length > 2) throw new Unread(`commit ${head.slice(0, 7)} and the default branch parted at ${bases.length} commits`);
    const [from, ...conflicts] = bases.length === 1 ? bases : this.#mergedTree(bases);
    return { from, files: [...new Set([...this.git(['diff-tree', '-r', '-z', '--no-renames', '--name-only', from, head]).split('\0').filter(Boolean), ...conflicts])] };
  }

  // Git's own merge of two commits, touching no work tree: [its tree, each path they conflict on]. Git ends
  // with 1 on a conflict, the tree then holding the marked text.
  #mergedTree(commits) {
    const run = this.spawn(['merge-tree', '--write-tree', '-z', '--name-only', '--no-messages', ...commits]);
    if (run.error?.code === 'ETIMEDOUT') throw new OutOfTime();
    const found = String(run.stdout || '').split('\0').filter(Boolean);
    if (run.error || (run.status !== 0 && run.status !== 1) || !SHA.test(found[0] || '')) throw new Unread('git could not read its commits here (merge-tree)');
    return found;
  }

  // A file's text at a commit, or null where the commit has no such file.
  text(commit, file) {
    if (!this.git(['ls-tree', '--full-tree', '--name-only', '-z', commit, '--', file])) return null;
    return this.git(['cat-file', 'blob', `${commit}:${file}`]);
  }

  // The repository's risk-tier list at a commit, or the built-in one where that commit has none.
  tierList(commit) {
    const text = this.text(commit, TIERS_FILE);
    if (text === null) return riskTier.DEFAULT_CONFIG;
    try { return riskTier.parseConfig(text, TIERS_FILE); } catch { throw new Unread(`the repository's risk-tier list (${TIERS_FILE}) is not readable`); }
  }

  // The listed files among `files`, as [{ entry, path }], one where only version stamps changed left out as the
  // eligibility check leaves it out (its listedAt).
  listed(list, { from, files }, head) {
    const covered = files.filter(file => list.covering(file).length);
    if (!covered.length) return [];
    this.#left();
    try { return this.#listedAt(this.#cwd, { from, head, files: covered, list, deadline: this.#deadline }); } catch {
      this.#left();
      throw new Unread('git could not read its commits here (cat-file)');
    }
  }
}

// Gathers what the rule needs of one pull request. `list` is the repository's AskList, `account` a function giving
// the signed-in account (own-account.cjs): as in `find`, only its own verdicts stand as a review, while a word in any
// writer's counts, and so does a failed review nothing answered (owner-ask.cjs failedByOther). `git` is a GitFacts,
// `transport` a function giving the call's GitHub transport and `always` the always-ask paths the whole landing changes
// ([{ path, why }], the eligibility check's reasons). `facts`, where given, answers what a moved head needs in place of
// GitHub (the train tool's --live file: carries, resolution, issueBody).
// `reviews` is a function giving the merge train finder's readers of a review (standingProblem, carryReader,
// taskPageText), and `memberTier` the train check's tier rule.
class PullAsk {
  #repository; #list; #account; #git; #request; #always; #facts; #reviews; #memberTier;

  constructor({ repository, list, account, git, transport, facts = null, deadline = Infinity, always = [], reviews = null, memberTier }) {
    this.#repository = repository;
    this.#list = list;
    this.#account = account;
    this.#git = git;
    this.#request = readWithin(transport, timeLeft(deadline));
    this.#always = always;
    this.#facts = facts;
    this.#reviews = reviews;
    this.#memberTier = memberTier;
  }

  get list() { return this.#list; }

  // One entry of OwnerAsk.judge's `pulls`. `pull` is GitHub's REST pull request, `head` the commit that lands (where a
  // member boarded), `changes` its own (GitFacts.changes), `comments` those on it, `lists` the risk-tier lists that
  // apply and `stated` the tier a train's table gives it (or null). A member's always-ask paths are named under it;
  // a lone pull request's are the landing's own. `raised` is an approved min_toolkit raise, which needs no review, though a
  // failed one holds it. `train` is given for a train's own pull request, `changes` then being only what it holds outside
  // its members.
  of({ member = null, pull, head, base, changes, comments, lists, stated = null, raised = false, train = false }) {
    const paths = new Set(changes.files);
    const review = this.#reviewProblem({ pull, head, base, files: changes.files, comments, lists, stated, raised, train });
    return {
      member,
      hits: member === null ? [] : this.#git.listed(this.#list, changes, head),
      always: member === null ? [] : this.#always.filter(({ path }) => paths.has(path)),
      ...this.#said(pull, comments, review),
    };
  }

  // The same for an open pull request that `pull` was built on, whose work lands with it: the review of the whole covers
  // its files, so only its words and a failed review of it are left to say: null for neither. With `here` false
  // nobody could tell whether its work is in it, which is then said.
  under({ member, pull, head, comments, here = true }) {
    const account = this.#signedIn();
    const own = account.ownComments(comments);
    const said = this.#said(pull, comments, this.#failedByOther(comments, head, account) || (failedLast(own, verdictFor(own, head)) ? FAILED : null));
    if (!said.words.length && !said.review) return null;
    if (here) return { member, ...said };
    return { member, unread: `${said.review ? `no review stands at its head: ${said.review.why}` : 'its description or a review has an "Always ask:" line'}, and whether its work lands here could not be read: its newest commit ${head.slice(0, 7)} is not in this folder`,
      first: `run git fetch origin pull/${member}/head, then run this merge again` };
  }

  #said(pull, comments, review) {
    return { words: [...this.#list.said(pull.body), ...verdictWords(this.#list, comments)], review: review && { why: review, first: 'get the review it needs, then run this merge again' } };
  }

  #failedByOther(comments, head, account) {
    return failedByOther(comments, head, account, (one, other) => this.#git.isOlder(one, other, `a later PASS of ${head.slice(0, 7)} itself by this account settles it`));
  }

  // Only the signed-in account's reviews stand, so with no account read nobody can say that none does.
  #signedIn() {
    const account = this.#account();
    if (!account.known) throw new (account.late ? OutOfTime : Unread)(`Toolkit could not read which GitHub account is signed in here: ${account.reason}`);
    return account;
  }

  // Why no review stands at `head`, or null: a PASS there, one carried to it, or a scripted carry stands. A LIGHT
  // change that no verdict or train table calls more needs none, though a failed one there still counts. Nor does a
  // train that holds nothing of its own beside its members, or a raise, unless the newest review of it failed. A review
  // another writer failed counts for each of them.
  #reviewProblem({ pull, head, base, files, comments, lists, stated, raised, train }) {
    if (!this.#reviews) throw new Unread('Toolkit was not given its reader of reviews here');
    const { standingProblem } = this.#reviews();
    const account = this.#signedIn();
    const own = account.ownComments(comments);
    const verdict = verdictFor(own, head);
    const other = this.#failedByOther(comments, head, account);
    if (other || raised) return other || (failedLast(own, verdict) ? FAILED : null);
    const light = riskTier.classify(files.map(path => ({ path })), lists).tier === 'LIGHT';
    if (light && (train ? !failedLast(own, verdict) : !verdict && ['LIGHT', null].includes(this.#memberTier({ files, comments, head, lists, stated })))) return null;
    const reads = this.#reads(base);
    const problem = standingProblem({ ...pull, head: { ...pull.head, sha: head } }, reads, own, files, lists);
    if (problem) reads.finished();
    return problem && train && !light ? `${problem}, and it changes ${several(files.map(shown))} outside its members` : problem;
  }

  // The finder's reader of what a moved head or a scripted carry needs, over this call's git and GitHub. `finished`
  // throws where a read behind the answer failed, so the merge is told that and not that the review does not count.
  #reads(base) {
    const git = {
      repository: this.#repository,
      mergeBase: (branch, head) => {
        const bases = this.#git.mergeBases(base, head);
        if (bases.length !== 1) throw new Unread(`commit ${head.slice(0, 7)} and the default branch parted at ${bases.length} commits`);
        return bases[0];
      },
      text: (commit, file) => this.#git.text(commit, file),
      mainText: file => this.#git.text(base, file),
    };
    if (this.#facts) return { ...git, carries: (from, to) => this.#facts.carries(from, to), resolution: (from, to) => this.#facts.resolution(from, to), issueBody: number => this.#facts.issueBody(number), finished: () => {} };
    let failed = null;
    const request = (_method, endpoint) => {
      const unanswered = new Unread('GitHub did not answer the read of what changed since its last review');
      try {
        const response = this.#request('GET', endpoint);
        if (response?.status !== 200 && response?.status !== 404) failed ??= unanswered;
        return response;
      } catch (error) {
        const why = error instanceof Unread ? error : unanswered;
        failed ??= why;
        throw why;
      }
    };
    const { carryReader, taskPageText } = this.#reviews();
    const carries = carryReader({ repository: this.#repository, transport: { request } });
    return {
      ...git,
      carries, resolution: (from, to) => carries.resolution(from, to),
      issueBody: number => {
        try { const response = request('GET', `repos/${this.#repository}/issues/${number}`); return response.status === 200 ? taskPageText(response.json) : null; } catch { return null; }
      },
      finished: () => { if (failed) throw failed; },
    };
  }
}

module.exports = Object.freeze({ ENTRY, GitFacts, OUT_OF_TIME, OutOfTime, PullAsk, READ_FLOOR_MS, Unread, readWithin, timeLeft });
