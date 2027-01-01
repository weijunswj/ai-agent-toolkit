'use strict';

// Which open pull requests and trains ask the owner before they land, and which ask nobody, in a repository with an
// always-ask list, and whose landing turn runs (landing-route.cjs landingPlans keeps the two kinds apart). `find`, `build`,
// `join`, `land` and the lone landing check all ask here, so no two of them can take one pull request for different
// kinds. The failure it prevents: work the owner did not list waiting for a card because it shared a train, or a train's
// base, with work they did.
//
// Every answer is worked out live from GitHub and git by the merge check's own reader (toolkit-standing-merge.cjs), never
// read from what a body, a manifest or a train says of itself, and what cannot be read asks. It writes nothing. With no
// list, or with task auto-merge off, `listed` is false and every caller answers as it does without one.

const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const governance = require('./toolkit-governance-state.cjs');
const { StandingMerge } = require('./toolkit-standing-merge.cjs');
const { factsFrom } = require('./toolkit-train-owner.cjs');
const { AskList, LIST_FILE, OwnerAsk } = require('../../skills/github-program-reconciler/scripts/owner-ask.cjs');
const { TURN_MINUTES, landingTurn, landingTurns, trainsOfKind, turnComment } = require('../../skills/github-program-reconciler/scripts/landing-route.cjs');

const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
// The programme file's text at `ref` in this folder: null only where git reads that commit and it holds no such file, and
// undefined for every read that failed, since one git run that did not start is no repository without a list.
const programmeAt = (cwd, ref) => {
  const shown = git(cwd, 'show', `${ref}:${LIST_FILE}`);
  if (shown.status === 0) return shown.stdout;
  const held = git(cwd, 'ls-tree', '--full-tree', '--name-only', `${ref}^{commit}`, '--', LIST_FILE);
  return held.status === 0 && !held.stdout.trim() ? null : undefined;
};
const named = prs => prs.map(pr => `#${pr}`).join(', ');
const verb = (prs, one, many) => (prs.length === 1 ? one : many);
// A time as the owner and an agent both read it, to the minute.
const clock = until => `${new Date(until).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
// What tells one answer of the owner from another: the link a recorded OK gives, else its words.
const answerMark = ok => createHash('sha256').update(/https?:\/\/[^\s<>()[\]"'`]+/.exec(ok)?.[0].replace(/[.,;:!?]+$/, '') ?? ok.trim().replace(/\s+/g, ' ').toLowerCase()).digest('hex').slice(0, 12);
// Why everything else waits for a train in its landing turn, as part of a sentence.
const inTurn = ({ pr, until }) => `train #${pr} has its landing turn (the owner said yes and the default branch moved, so it catches up and asks once more), until it lands, a required check of it fails or ${clock(until)}`;

// `facts` is the finder's reader (GitHubFacts or LiveFacts), `pulls` the open pull requests it gave, `account` the
// signed-in account, `main` a function giving the default branch's head as `facts.mainChecks` does, `branch` its name,
// `failed` a function saying whether a required check of a commit failed, `finder` the finder's own module, which says
// whose reviews count (it loads this one, so it is handed in), and `deadline` a hook call's performance.now() end.
class LandingKinds {
  #cwd; #facts; #pulls; #account; #branch; #main; #failed; #finder; #text; #registryOptions; #deadline;
  #list = null;
  #asks = new Map();

  constructor({ cwd, facts, pulls, account, branch, main, failed, finder, text = ref => facts.text(ref, LIST_FILE), registryOptions = {}, deadline = Infinity }) {
    this.#cwd = cwd;
    this.#facts = facts;
    this.#pulls = pulls;
    this.#account = account;
    this.#branch = branch;
    this.#main = main;
    this.#failed = failed;
    this.#finder = finder;
    this.#text = text;
    this.#registryOptions = registryOptions;
    this.#deadline = deadline;
  }

  // For a train command, over the open pull requests it read (toolkit-merge-train-finder.cjs openForBoarding), with the
  // default branch's commit `main` as this folder has it, the one it builds and lands on.
  static over(cwd, open, main, options, finder) {
    return new LandingKinds({ cwd, facts: open.facts, pulls: open.pulls, account: open.viewer(), branch: open.defaultBranch, registryOptions: options.registryOptions, finder,
      main: () => ({ head: main }), text: ref => programmeAt(cwd, ref), failed: head => finder.listedFailed(cwd, open.facts, head, options.registryOptions) });
  }

  // Whether an always-ask list applies here, one that does not read included.
  get listed() { return this.#read().list.rule !== 'none'; }

  // What pull request `pr` (a train too) at `head` asks the owner for, as { asks, reasons, members, whole }, `members` being
  // those of a train that ask by themselves; null with no list. The merge check answers on this read's facts, so what a
  // branch carries by hand is asked about too, and a head this folder lacks asks.
  of({ pr, head }) {
    if (!this.listed) return null;
    const key = `${pr}:${head}`;
    if (!this.#asks.has(key)) this.#asks.set(key, this.#ask(pr, head));
    return this.#asks.get(key);
  }

  #ask(pr, head) {
    const { list, base } = this.#read();
    const rules = require('./toolkit-auto-merge-eligible.cjs');
    const scope = base ? rules.eligibilityOf(this.#cwd, base, head, { deadline: this.#deadline }) : null;
    if (!scope?.ask) return { asks: true, reasons: [`its changes at ${String(head).slice(0, 12)} could not be read here: run git fetch origin, then find again`], members: [], whole: true };
    const paths = OwnerAsk.judge({ list, always: scope.reasons, pulls: [{ hits: scope.ask.hits }] });
    const { repository } = this.#facts;
    const itself = new StandingMerge({ standing: { repository, root: this.#cwd, base: () => base, scope: () => scope }, account: () => this.#account, rules, reviews: () => this.#finder,
      facts: factsFrom(this.#facts, { main: base, pulls: this.#pulls }), deadline: this.#deadline }).ask({ repository, pr, sha: head }, this.#pulls.find(entry => entry.number === pr));
    const reasons = [...new Set([...paths.lines, ...(itself?.lines || [])])];
    // Of a train, `whole` says whether it asks for more than single members: taking those off would not end its asking.
    return { asks: reasons.length > 0, reasons, members: itself?.members || [], whole: itself ? itself.reasons.some(entry => entry.member === null) : paths.asks };
  }

  // The Set of the `rows` ({ pr, head }, a train's with its { branch, base }) that ask, or null with no list. One whose
  // commits hold another that asks, or that is stacked on one, cannot land without it, so it asks with it.
  asking(rows) {
    if (!this.listed) return null;
    const asks = rows.filter(row => this.of(row).asks);
    const holds = (row, other) => (row.base && row.base === other.branch) || git(this.#cwd, 'merge-base', '--is-ancestor', other.head, row.head).status === 0;
    for (let at = 0; at < asks.length; at += 1) asks.push(...rows.filter(row => !asks.includes(row) && holds(row, asks[at])));
    return new Set(asks.map(row => row.pr));
  }

  // Why `members` cannot board together, or null: some ask the owner and some ask nobody, or `train`, the open train they
  // join or (`onto`) stack on, is of the other kind. One that asks may start behind one that asks nobody, never join it.
  boardingProblem(members, train = null, { onto = false } = {}) {
    const rows = [...members, ...(train ? [train] : [])];
    const asking = this.asking(rows);
    if (!asking) return null;
    const [asks, silent] = [rows.filter(row => asking.has(row.pr)), rows.filter(row => !asking.has(row.pr))];
    if (!asks.length || !silent.length || (onto && silent.length === 1 && silent[0] === train)) return null;
    return `${this.apart(asks, silent)}. Run find again: it writes a manifest for each kind. Where one is built on the other, land the one that asks nobody first`;
  }

  // The same for `joiners` of open train `train` ({ pr, branch, head }), which takes none in its landing turn.
  joinProblem(joiners, train) {
    const turn = this.turn([train]);
    return turn ? `${inTurn(turn)}, so it takes no joiners: run find again` : this.boardingProblem(joiners, train);
  }

  // The numbers of the open `trains` a new train of `members` must not run beside (landing-route.cjs trainsOfKind), or null
  // with no list, where it must not run beside any. Another account's train counts for both kinds.
  seen(members, trains) {
    if (!this.listed) return null;
    const ours = trains.filter(train => this.#account.actsOn(this.#pulls.find(pull => pull.number === train.pr)));
    const asking = this.asking([...members, ...ours]);
    return new Set([...trainsOfKind(ours, asking, members.some(member => asking.has(member.pr))), ...trains.filter(train => !ours.includes(train))].map(train => train.pr));
  }

  // The sentence that says why the two are apart.
  apart(asks, silent) {
    const why = asks.map(row => `#${row.pr} asks the owner (${this.of(row).reasons.join('; ') || 'it is built on one that does'})`);
    return `${why.join(', ')} and ${named(silent.map(row => row.pr))} ${verb(silent, 'asks', 'ask')} nobody, so they land apart: work the owner did not list never waits for their card`;
  }

  // The landing turn that runs among open trains `trains` ({ pr, head }), as { pr, until, yes }, or null. Only a train that
  // asks can have one, and a required check that failed at its head ends it.
  turn(trains) {
    if (!this.listed) return null;
    const running = trains.map(train => ({ train, turn: landingTurn(this.#facts.comments(train.pr), this.#account, train.pr, Date.now()) }))
      .filter(({ train, turn }) => turn && !this.#failed(train.head) && this.of(train).asks);
    return running.length ? { pr: running[0].train.pr, ...running[0].turn } : null;
  }

  // The turn an owner's yes gives open train `train` ({ pr, head }) once the default branch moved, as { comment, yes }: the
  // comment to post on it. `oks` are the recorded OKs of the members that ask. Each answer of the owner gives one turn,
  // whichever members it stands on: where every one had its turn, here or on one of `replaced`, the trains this one
  // was rebuilt from, there is no other, and { until } says when the last ends or ended. One still running there goes on here.
  grant(train, oks, replaced = []) {
    const yes = [...new Set(oks.map(answerMark))].sort();
    const [here, ...there] = [train.pr, ...replaced].map(pr => landingTurns(this.#facts.comments(pr), this.#account, pr));
    const turns = yes.map(mark => [here, ...there].find(given => given.has(mark))?.get(mark));
    const now = Date.now();
    if (!turns.every(Boolean)) return { comment: turnComment({ pr: train.pr, until: now + TURN_MINUTES * 60000, yes }) };
    const until = Math.max(...turns.map(turn => turn.until));
    const runs = until > now && !this.#failed(train.head);
    return runs && !yes.some(mark => here.get(mark)?.until === until) ? { comment: turnComment({ pr: train.pr, until, yes }) } : { until, runs };
  }

  // The words of each entry that covers no file on the default branch, or null where this folder cannot say.
  emptyEntries() {
    const { list, base } = this.#read();
    if (list.rule !== 'list') return [];
    if (!base) return null;
    const run = git(this.#cwd, 'ls-tree', '-r', '-z', '--full-tree', '--name-only', base);
    return run.error || run.status !== 0 ? null : list.empty(run.stdout.split('\0').filter(Boolean));
  }

  // The list on the default branch as GitHub has it now, and that branch's commit. Where GitHub does not answer, this
  // folder's copy of that branch says whether there is one to wait for: with none, find answers as it does without a list.
  // A folder with no copy of that branch cannot say.
  #read() { return (this.#list ??= this.#readList()); }
  #readList() {
    if (governance.taskAutoMerge(governance.findGitRoot(this.#cwd), this.#registryOptions).auto_merge !== 'after-gates') return { list: AskList.none() };
    const base = this.#main().head;
    try { return { list: AskList.read(this.#text(base || this.#branch)), base }; } catch {
      const here = AskList.read(programmeAt(this.#cwd, `refs/remotes/origin/${this.#branch}`));
      return { list: here.rule === 'none' ? here : AskList.unread('GitHub did not answer the read of it'), base };
    }
  }
}

module.exports = Object.freeze({ LandingKinds, clock, inTurn, named });
