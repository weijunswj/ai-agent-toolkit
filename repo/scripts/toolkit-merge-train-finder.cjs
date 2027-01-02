'use strict';

// Merge train finder: picks the open pull requests that are ready to board a train, so no agent has
// to count them by hand. It only reads: it never pushes, merges, comments or writes to GitHub, and
// writes one manifest file that `toolkit-merge-train.cjs build` takes as it is.
//
//   node repo/scripts/toolkit-merge-train.cjs find --out <manifest> [--pr <n,n,...>] [--next-train] [--live <file>] [--json]
//
// --pr names the pull requests to consider (the owner-approved members): only those are judged,
// with every check below, and the ready ones are written up to the cap; a named one
// that is not ready, or not open here, is listed with its reason and left out. One that would land alone
// is checked against the rest: with another ready, it gets a train of its own, so a pull request the owner
// holds back never keeps another from landing. Without --pr, every open pull request is judged and the
// ready ones board. With more ready than fit, those of the lowest queue number go first, then the lowest pull request
// number (programme-queue-numbers.cjs landingOrder, the board's order too).
//
// Ready means, at the pull request's current head:
//   - it is open, not a draft, not a dependency update (its own workflow or the owner's merge card
//     lands one), and based on the default branch;
//   - the signed-in GitHub account opened it (one controller per account, own-account.cjs): another
//     account's pull request is skipped with that reason, named with --pr or not, and with the login
//     unread nothing boards;
//   - the newest review verdict comment for that head says PASS. A verdict is a pull request comment
//     whose first line is exactly `Toolkit-G2: PASS <40-hex head> tier=LIGHT|NORMAL|RISKY` (or FAIL),
//     written by the signed-in account, which can write to the repository (author association OWNER,
//     MEMBER or COLLABORATOR); every other comment is ignored;
//   - the round cap lets that verdict land (review-cap.cjs landingReview, the rule the sweep's boarding read
//     applies too): it has `Lows:` and `Mediums:` lines; above 0 in round 1 the builder owes a fix; from
//     round 2 each finding of its block is a `**PR <n> G2 <id>` DONE WHEN row on a task the body names
//     (then it lands; else the controller adds the rows, never a fix round). A carried PASS is judged alike;
//   - its route stamps hold (toolkit-gate-route.cjs): the verdict's second line and the body's one
//     `Route:` stamp line (the G1 builder's) are on their stack-registry pin, or carry an owner
//     override; an off-pin stamp never boards, and a RISKY pull request also needs both stamps
//     host-verified or launcher-attested, never missing or UNVERIFIED;
//   - or, with no verdict for the head, a PASS at an earlier head when it is the newest verdict and the
//     programme's carry reader (programme-owner-steps.cjs carryReader) answers exactly true: every commit
//     since is a merge of the default branch git makes with no conflict, unchanged after, a merge whose
//     only conflicts are in generated text CI checks (sync outputs, the rest of each file as git would
//     merge it) or are fixed to exactly both sides' changes, each at its own place, a commit that
//     changes only version stamps and changelog notes, or one that only rewords the pull request's own
//     changelog note. False or 'unknown' (a read that failed or came back
//     cut short) never carries; that pull request needs a delta review, a short one (only the lines
//     toolkit-merge-resolution.cjs lists) when the conflict fixes alone hold lines to check. A PASS whose
//     `Review class: merge-resolution from=<sha>` line marks a short review stands only while that still
//     holds from <sha>, which has a PASS of its own;
//   - or, with no PASS for the head, a scripted review carry (toolkit-review-carry.cjs) stands in: a
//     FAIL whose `Carry: body-only uat=<state>` line says only the body failed, with the fixed body's
//     UAT kept or made stricter; the shard-timing bot's manifest-only refresh; or a change to sync
//     outputs only. A carried pull request's title and body must pass the personal-data guard, and a
//     G2 stamp at the wording effort counts only when every changed file is a LIGHT `.md` file;
//   - every required check the merged binding lists reads passed at that head (required-checks.cjs:
//     only a GitHub Actions run from its own workflow file on the default branch can pass it, every
//     workflow and event that runs it must pass on its newest run, and another app or a commit status
//     can only fail or hold it); a binding that lists none
//     boards nothing, as train `land` refuses it;
//   - its body has a `UAT:` line the auto-merge check accepts (uatVerdict, which reads only
//     visible lines, so a commented, fenced or quoted UAT line is never the member's line);
//   - with `UAT: OWNER_TEST_NEEDED`, its body also has its own one visible `Agent UAT: PASSED (<evidence>)`
//     line (agentUatVerdict, as the pull request body check reads it), which the manifest carries as the
//     member's `agent_uat`: the train body says an agent UAT passed only from these lines;
//   - it carries no version bump of its own and no open train pull request holds it;
//   - no open train of ours ejected it at this head (ejectedAt): it would fail there again, so it waits
//     for its next commit.
// The manifest takes at most the train's cap (landing-route.cjs TRAIN_CAP), oldest pull request first, with the head from
// the verdict and the higher of the verdict's tier and the tier the repository's risk-tier list
// (toolkit-risk-tier.cjs) gives the changed files, so a verdict can never lower a tier; then the
// UAT line, closing lines and any `Pack changes` lines from the body, and, where the repository has an always-ask
// list, whether each member asks the owner (`asks`, with `asks_for` saying why). It never fills
// `owner_ok`, so a member that asks keeps the owner's merge card (with no list, a RISKY one).
// Trains form a queue under the owner's landing rule, decided in one place
// (skills/github-program-reconciler/scripts/landing-route.cjs): a pull request that becomes ready while
// anything is landing (main's required checks still running after a merge, or an open train pull
// request) never waits alone. The last train in the queue is the newest open train at the end of a
// chain (one no other open train is stacked on). It takes joiners while it waits behind another train,
// and, at the front of the queue (based on the default branch), for as long as main's required checks
// are running; the moment they finish it closes to joiners and lands. A train whose body records a
// failed boarding (an `Ejected:` line, or a conflict row under `### Ejected`) takes no more joiners
// either, nor does a front train that is green at its head: its listed checks passed there and GitHub does not
// hold its merge back (it is next to merge, and a join would restart its CI and move the owner's merge card back;
// INT-TK1030-4 and -5: a stacked train still takes joiners, green or not). A front train that needs a new head
// before it can merge counts as stacked: one that still owes its catch-up with main, or one GitHub blocks though
// its listed checks passed. So the ready pull requests join that train (the manifest gets `join: { pr, branch, head }`
// and `toolkit-merge-train.cjs join` adds them to it, its CI then runs again), or, when it is closed,
// start the next train stacked behind it (`onto`, as build reads it). With no open train while main's
// checks run, even one ready pull request starts a train on main. With no open train while a pull
// request carrying its own version bump has a required check running (a lone landing in flight),
// nothing is written: the ready ones start the next train once it merges (or closes, or its checks end), so none is built on the
// old main. With no open train and main free, two or more ready go as one train and one ready writes
// nothing: merge it alone. `--next-train` starts the next train behind the last one instead of joining
// it, for ready pull requests a full train has no room for. A joiner dropped for conflicting with a
// train boards no train until that train has landed and its conflict is resolved on top of main and
// reviewed (join says so). Only the signed-in account's open trains are joined or stacked onto; another
// account's open train is judged as any account's lone landing is (it carries its own version bump): in
// flight while a required check runs at its head, so the ready ones wait for it, and otherwise holding
// nothing (#1934, the owner's D2 and D3: main is shared, a train never carries another account's work).
// Where the repository has an always-ask list, all of that is worked out once for the pull requests that ask nobody and
// once for those that ask the owner (landing-route.cjs landingPlans, toolkit-landing-kinds.cjs). With both ready, `plans`
// holds each, `next` says why they are apart, and the ones that ask get a manifest of their own beside --out (<name>.asks.json).
//
// --live reads every GitHub fact from a JSON file instead of `gh api` (REST); "viewer" is the signed-in
// login `gh api user` gives (none: unread, so nothing boards) and "default_branch" is required (none refuses):
//   { "default_branch": "main", "viewer": "<login>",
//     "pulls": [ { "number": 12, "draft": false, "user": { "login": "<login>" }, "base": { "ref": "main" }, "head": { "sha": "<sha>" }, "body": "..." } ],
//     "comments": { "12": [ { "body": "...", "user": { "login": "<login>" }, "author_association": "OWNER", "created_at": "<ISO>", "html_url": "..." } ] },
//     "permissions": { "<login>": "write" }, an account's repository permission, for a comment whose author association settles nothing
//     "checks": { "<sha>": [ <check run, as commits/<sha>/check-runs lists it> ] },
//     "workflow_runs": { "<sha>": [ <workflow run, as actions/runs?head_sha=<sha> lists it> ] },
//     "statuses": { "<sha>": [ <status, as commits/<sha>/status lists it> ] },
//     "files": { "12": ["path/a.txt"] },
//     "merge_bases": { "main...<sha>": "<sha>" }, "contents": { "<sha>:<path>": "<text>" },
//     "main_checks": [ <check run> ], "main_workflow_runs": [ <workflow run> ], "main_statuses": [ <status> ],
//     "branches": ["<branch on GitHub>"], "merge_states": { "12": "<GitHub's mergeable_state for that pull request>" }, "main_head": "<sha>",
//     "queue": { "<task>": <its queue number> }, none: unread,
//     "main_committed_at": "<ISO>", "issues": { "<n>": <issue, as issues/<n> answers it: a pull request carries pull_request> },
//     "api": { "repos/<owner>/<repo>/compare/<a>...<b>": { ... } } }
// ("api" holds GitHub's own REST answers by path, for the carry reader; a path not listed reads as
// unreadable, so the carry is unknown and the pull request is skipped.)
// ("merge_states" is what find and land read of a train's own merge; one not listed is unread, which is never
// green. "main_head" is the default branch's head, which "merge_bases" compares a train with.)
// ("main_checks", "main_workflow_runs" and "main_statuses" are those at the default branch's head and
// "main_committed_at" when that head was committed: a required check with no GitHub Actions run listed
// counts as running for ten minutes after it and while a run of its own workflow is open, and with no time given the head is old, so none listed
// means none running).

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const governance = require('./toolkit-governance-state.cjs');
const { agentUatVerdict, uatVerdict } = require('./toolkit-auto-merge-eligible.cjs');
const riskTier = require('./toolkit-risk-tier.cjs');
const gateRoute = require('./toolkit-gate-route.cjs');
const carry = require('./toolkit-review-carry.cjs');
const { mergeTrainMembers, mainCheckMayStart } = require('../../skills/github-program-reconciler/scripts/issue-closure.cjs');
const { dependencyUpdate, openStore } = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const requiredChecks = require('../../skills/github-program-reconciler/scripts/required-checks.cjs');
const protection = require('./toolkit-governance-protection.cjs');
const { ejectedAt, ejectedWhy, failedBoardings, landingPlans, landingRoute, mergeHold, stackTip, theirLandings, trainsOfKind } = require('../../skills/github-program-reconciler/scripts/landing-route.cjs');
const g2 = require('../../skills/github-program-reconciler/scripts/g2-verdict.cjs');
const { namedTasks, prClaims } = require('../../skills/github-program-reconciler/scripts/programme-rows.cjs');
const { landingOrder, numberOf } = require('../../skills/github-program-reconciler/scripts/programme-queue-numbers.cjs');
const { nextBranch, rebuildLine, rebuildOf } = require('./toolkit-merge-train-steps.cjs');
const quotedWord = at => { try { return require('./toolkit-printed-path.cjs').quotedWord(at); } catch { return `"${at}"`; } };
const reviewCap = require('../../skills/github-program-reconciler/scripts/review-cap.cjs');
const { claims, shownLines, takesBack } = require('../../skills/github-program-reconciler/scripts/github-page.cjs');
const { carryReader } = require('../../skills/github-program-reconciler/scripts/programme-owner-steps.cjs');
const resolutionCheck = require('./toolkit-merge-resolution.cjs');
const { KeptQuestions, KeptReads, OpenPullsRead } = require('./toolkit-landing-reads.cjs');
const { levelAt } = require('./toolkit-version-at-merge.cjs');
const { failedByOther } = require('../../skills/github-program-reconciler/scripts/owner-ask.cjs');
const { OwnAccount, aboardProblems, readSignedIn } = require('../../skills/github-program-reconciler/scripts/own-account.cjs');

const { WriterStanding } = require('../../skills/github-program-reconciler/scripts/writer-standing.cjs');
const { LandingKinds, inTurn, named } = require('./toolkit-landing-kinds.cjs');
const { GitFacts, OutOfTime } = require('./toolkit-owner-ask.cjs');

const { VERDICT } = g2;
// The commands its next steps name, by the managed checkout's absolute path (toolkit-landing-commands.cjs).
const landing = new (require('./toolkit-landing-commands.cjs').LandingCommands)();
const LINK = /^(?:Closes|Fixes|Resolves|Refs) #\d+$/;
// A pull request that changes this file carries its own release bump; it lands alone.
const VERSION_FILE = 'repo/contracts/toolkit-local-bridge/version.json';
const TIERS = Object.freeze(['LIGHT', 'NORMAL', 'RISKY']);

// `spawn` starts gh: the merge hold passes one that names gh's full path and stops at its call's deadline.
// `batch` reads what judging the open pull requests takes in a few calls (toolkit-landing-reads.cjs OpenPullsRead),
// and what those do not hold through REST; without it each fact is a read of its own. `keepIn` (the
// registry options naming Toolkit's user-state) keeps the answers about exact commits for a retry (KeptReads).
// With `landing` too, the { pr, head } one check is about, its retry asks for all it needed in one call (KeptQuestions).
// With `own`, a list of heads, it makes the small read of that landing in place of the whole one, their checks with it.
class GitHubFacts {
  #spawn;
  #batch = null;
  #questions = null;
  #opened;
  // The first read GitHub did not answer (unanswered), in words, or null. Some facts read as unknown rather
  // than throw; LandingSurvey.unread tells such a skip from one GitHub's answers decided.
  failedRead = null;
  // Whether a read was stopped at its time limit: this computer was too slow, and GitHub refused nothing.
  outOfTime = false;
  constructor(repository, { spawn = spawnSync, batch = false, keepIn = null, landing = null, own = null } = {}) {
    this.repository = repository;
    const run = keepIn ? new KeptReads(keepIn).spawn(spawn) : spawn;
    this.#spawn = (file, args, options) => this.#noted(args, run(file, args, options));
    // A batched read GitHub refused is read again through REST, so only one that did not finish is a failed read.
    if (batch && keepIn && !own && SHA40.test(landing?.head || '')) this.#questions = new KeptQuestions(keepIn, { repository, pr: landing.pr, head: landing.head });
    if (batch) this.#batch = new OpenPullsRead({ repository, pageText: reviewCap.taskPageText, ...(own ? { own: landing.pr, asked: { heads: own, tasks: [] } } : { asked: this.#questions?.last(), tooMuch: () => this.#questions.tooMuch() }), run: args => {
      const result = run('gh', args, { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
      return result.error ? this.#noted(args, result) : result;
    } });
  }
  // The batched read of the open pull requests, or null. Once it answers, what the rest of this check needs is
  // kept for its retry: the checks at each head whose newest verdict is a PASS or that carries its own version
  // bump, and the task pages the verdicts name. A head judged for another reason is added when it is asked.
  #open() {
    if (this.#opened === undefined) {
      this.#opened = this.#batch?.open() ?? null;
      if (this.#opened && this.#questions) {
        const asks = pull => this.#batch.files(pull.number)?.includes(VERSION_FILE) || g2.newestVerdict(this.#mine(pull.number))?.verdict === 'PASS';
        this.#questions.ask({ heads: this.#opened.pulls.filter(asks).map(pull => pull.head.sha), tasks: [...new Set(this.#tasksNamed())] });
      }
    }
    return this.#opened;
  }
  #noted(args, result) {
    const why = unanswered(result);
    if (result.error?.code === 'ETIMEDOUT') this.outOfTime = true;
    if (why) this.failedRead ??= `GitHub did not answer ${args.find(arg => arg === 'user' || String(arg).startsWith('repos/')) || 'a read'}: ${why}`;
    return result;
  }
  #api(endpoint) { return ghPages(endpoint, '.[]?', this.#spawn); }
  defaultBranch() {
    const open = this.#open();
    if (open) return open.defaultBranch;
    const result = this.#spawn('gh', ['api', `repos/${this.repository}`, '--jq', '.default_branch'], { encoding: 'utf8', windowsHide: true });
    if (result.error || result.status !== 0) throw new Error(`could not read ${this.repository}: ${result.error ? result.error.message : String(result.stderr || '').trim()}`);
    return result.stdout.trim();
  }
  pulls() { return this.#once('pulls', () => this.#open()?.pulls ?? this.#api(`repos/${this.repository}/pulls?state=open&per_page=100`)); }
  comments(number) { return this.#once(`comments:${number}`, () => this.#batched(number) ?? this.#writers.bind(this.#api(`repos/${this.repository}/issues/${number}/comments?per_page=100`))); }
  // The comments a batched read holds, or null.
  #batched(number) { return this.#writers.bind(this.#batch?.comments(number) ?? null); }
  // Those of our own account, the only ones a pull request is judged by.
  #mine(number) { return OwnAccount.of(this.#opened?.viewer).ownComments(this.#batched(number)); }
  // Who can write here (writer-standing.cjs), asked once per account a run.
  #writers = new WriterStanding({ ask: login => {
    const result = this.#spawn('gh', ['api', `repos/${this.repository}/collaborators/${login}/permission`], { encoding: 'utf8', windowsHide: true });
    if (result.error) return { why: result.error.code === 'ETIMEDOUT' ? 'Toolkit ran out of time before GitHub answered' : 'gh did not run' };
    let json = null;
    try { json = JSON.parse(result.stdout); } catch { /* no JSON: the status says what GitHub answered */ }
    return { status: result.status === 0 ? 200 : Number(/HTTP (\d{3})/.exec(result.stderr || '')?.[1]) || null, json };
  } });
  // The branches here whose names start with `prefix`.
  branches(prefix) { return this.#api(`repos/${this.repository}/git/matching-refs/heads/${prefix.split('/').map(encodeURIComponent).join('/')}?per_page=100`).map(entry => entry.ref.slice('refs/heads/'.length)); }
  // The signed-in account (own-account.cjs), read once; unknown when `gh api user` does not answer.
  viewer() {
    return this.#once('viewer', () => {
      const batched = OwnAccount.of(this.#open()?.viewer);
      return batched.known ? batched : readSignedIn({ run: this.#spawn });
    });
  }
  // Each head's check contexts and each pull request's files are read once a run (judging and the
  // lone-landing test both need them).
  #once(key, read) {
    if (!this.#seen.has(key)) this.#seen.set(key, read());
    return this.#seen.get(key);
  }
  #seen = new Map();
  // The check contexts at a full commit SHA (required-checks.cjs fromRest): every page of its check runs,
  // the workflow runs at that head and its combined status. A read that fails throws.
  checks(sha) {
    return this.#once(`checks:${sha}`, () => {
      if (this.#questions && sha !== this.#open()?.main.head) this.#questions.askHead(sha);
      return this.#batch?.checks(sha) ?? readCommitChecks(this.repository, sha, this.#spawn);
    });
  }
  // The default branch's head: { head, checks, committedAt }, its contexts and when it was committed.
  mainChecks(branch) {
    const open = this.#open();
    if (open?.defaultBranch === branch) return { head: open.main.head, checks: this.checks(open.main.head), committedAt: open.main.committedAt };
    const result = this.#spawn('gh', ['api', `repos/${this.repository}/commits/${encodeURIComponent(branch)}`, '--jq', '[.sha, .commit.committer.date] | @tsv'], { encoding: 'utf8', windowsHide: true });
    const [head, at] = String(result.stdout || '').trim().split('\t');
    if (result.error || result.status !== 0 || !SHA40.test(head || '') || !Number.isFinite(Date.parse(at))) throw new Error(`could not read ${branch}'s head and when it was committed`);
    return { head, checks: this.checks(head), committedAt: at };
  }
  mergeState(number) { return readMergeState(this.repository, number, { spawn: this.#spawn }); }
  files(number) { return this.#once(`files:${number}`, () => this.#batch?.files(number) ?? this.#api(`repos/${this.repository}/pulls/${number}/files?per_page=100`).map(file => file.filename)); }
  mergeBase(branch, head) {
    const open = this.#open();
    const base = open?.defaultBranch === branch ? open.main.head : branch;
    const result = this.#spawn('gh', ['api', `repos/${this.repository}/compare/${encodeURIComponent(base)}...${head}`, '--jq', '.merge_base_commit.sha'], { encoding: 'utf8', windowsHide: true });
    if (result.error || result.status !== 0) throw new Error(`could not compare ${base}...${head}`);
    return result.stdout.trim();
  }
  // Whether a PASS at `from` still holds at `to` (programme-owner-steps.cjs carryReader): true,
  // false or 'unknown'. A read that fails is 'unknown'. `resolution` gives the same answer as a class, and `older` says
  // whether `one` is an older commit of `other`'s line.
  carries(from, to) { return this.#reader()(from, to); }
  resolution(from, to) { return this.#reader().resolution(from, to); }
  older(one, other) { return this.#reader().older(one, other); }
  #reader() { return (this.#carries ??= carryReader({ repository: this.repository, transport: this.#transport() })); }
  // The carry reader's GitHub, with the default branch's name answered from the batched read and what a commit
  // holds against that branch asked of its head there, the exact commit read just now, so a retry keeps that too.
  #transport() {
    const gh = resolutionCheck.ghTransport(this.#spawn);
    const open = this.#open();
    if (!open) return gh;
    const name = encodeURIComponent(open.defaultBranch), compare = `repos/${this.repository}/compare/`;
    const atHead = endpoint => {
      if (endpoint.endsWith(`...${name}?per_page=1`)) return `${endpoint.slice(0, -`${name}?per_page=1`.length)}${open.main.head}?per_page=1`;
      return endpoint.startsWith(`${compare}${name}...`) ? `${compare}${open.main.head}${endpoint.slice(compare.length + name.length)}` : endpoint;
    };
    return { request: (method, endpoint) => (endpoint === `repos/${this.repository}` ? { status: 200, json: { default_branch: open.defaultBranch } }
      : gh.request(method, atHead(endpoint))) };
  }
  #carries = null;
  // A task page's text (review-cap.cjs taskPageText: an issue body, a pull request's empty), or null when it
  // could not be read: the round cap reads the rows a verdict's findings need when they land as rows. Batched,
  // one call reads every task the open pull requests' verdicts need; else one REST read per task, once a run.
  issueBody(number) {
    return this.#once(`issue:${number}`, () => {
      const batched = this.#batch?.task(number, () => this.#tasksNamed());
      if (batched !== undefined) return batched;
      const result = this.#spawn('gh', ['api', `repos/${this.repository}/issues/${number}`], { encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
      if (result.error || result.status !== 0) return null;
      try { return reviewCap.taskPageText(JSON.parse(result.stdout)); } catch { return null; }
    });
  }
  // The queue number of a task, or null for none, as the programme's parent document holds them: issue => number. Null where it
  // could not be read.
  queueNumbers(binding) {
    try {
      const { doc } = openStore({ transport: resolutionCheck.ghTransport(this.#spawn), binding }).read('parent', binding.parent_issue);
      return doc ? issue => numberOf(doc, issue) : null;
    } catch { return null; }
  }
  // The tasks each open pull request's newest verdict needs read (review-cap.cjs tasksToRead).
  #tasksNamed() {
    return this.pulls().flatMap(pull => {
      const comments = this.#mine(pull.number);
      const newest = g2.newestVerdict(comments);
      return newest ? reviewCap.tasksToRead({ comments, verdict: verdictFor(comments, newest.head), body: pull.body, repository: this.repository }) : [];
    });
  }
  // A file's text on the default branch, or null when it is not there, read once a run.
  mainText(file) { return this.#once(`main:${file}`, () => this.text(this.defaultBranch(), file)); }
  // A file's text at a commit, or null when it is not there.
  text(ref, file) {
    const result = this.#spawn('gh', ['api', '-H', 'Accept: application/vnd.github.raw+json', `repos/${this.repository}/contents/${file.split('/').map(encodeURIComponent).join('/')}?ref=${ref}`], { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    if (result.error) throw new Error(`could not read ${file} at ${ref}: ${result.error.message}`);
    if (result.status !== 0) {
      if (/HTTP 404/.test(result.stderr || '') && !/No commit found/i.test(result.stderr)) return null;
      throw new Error(`could not read ${file} at ${ref}: ${(result.stderr || '').trim()}`);
    }
    return result.stdout;
  }
}

// What `read` gives, or `skipped(why)` when a verdict's author could not be read (writer-standing.cjs): that pull request
// is not judged, and the others still are.
function unreadAsSkip(read, skipped) {
  try { return read(); } catch (error) { if (error.code !== 'WRITER_UNREAD') throw error; return skipped(error.message); }
}

// Why one `gh api` read went unanswered, so a retry may answer it, or null: gh did not run or ran out of
// time, the network or GitHub's server failed, the sign-in lapsed, or GitHub limited the rate. Any other
// refusal (404, a deleted page's 410, a token GitHub gives no login) is GitHub's answer and stays the same on
// every try, so it never holds a landing back.
function unanswered(result) {
  if (result.error) return result.error.message;
  if (result.status === 0) return null;
  const said = String(result.stderr || '').trim();
  const code = Number(/HTTP (\d{3})/.exec(said)?.[1]) || null;
  const answered = code >= 400 && code < 500 && ![401, 408, 429].includes(code) && !/rate limit|abuse/i.test(said);
  return answered ? null : said || `gh ended with ${result.status}`;
}

class LiveFacts {
  constructor(file, repository = null) { this.facts = JSON.parse(fs.readFileSync(file, 'utf8')); this.repository = repository; }
  // As GitHub's answer has one, the file names it: a file with none is unread, never taken as main.
  defaultBranch() {
    if (this.facts.default_branch === undefined) throw new Error('the --live file names no default_branch');
    return this.facts.default_branch;
  }
  pulls() { return this.facts.pulls || []; }
  comments(number) { return this.#writers.bind((this.facts.comments || {})[String(number)] || []); }
  #writers = new WriterStanding({ ask: login => {
    const permission = (this.facts.permissions || {})[login];
    return permission ? { status: 200, json: { permission, user: { login } } } : { why: 'the --live file names no permission for that account' };
  } });
  branches(prefix) { return (this.facts.branches || []).filter(name => name.startsWith(prefix)); }
  viewer() { return typeof this.facts.viewer === 'string' ? OwnAccount.of(this.facts.viewer, 'the --live file\'s viewer') : OwnAccount.unread('the --live file names no viewer'); }
  checks(sha) { return liveChecks(this.facts, sha); }
  mainChecks() { return { head: this.facts.main_head || null, checks: liveChecks(this.facts, null), committedAt: this.facts.main_committed_at || null }; }
  mergeState(number) { return (this.facts.merge_states || {})[String(number)] || null; }
  files(number) { return (this.facts.files || {})[String(number)] || []; }
  mergeBase(base, head) { return (this.facts.merge_bases || {})[`${base}...${head}`] || base; }
  text(ref, file) { const value = (this.facts.contents || {})[`${ref}:${file}`]; return typeof value === 'string' ? value : null; }
  mainText(file) { return this.text(this.defaultBranch(), file); }
  issueBody(number) { return reviewCap.taskPageText((this.facts.issues || {})[String(number)]); }
  queueNumbers() { const { queue } = this.facts; return queue ? issue => queue[issue] ?? null : null; }
  carries(from, to) { return this.#reader()(from, to); }
  resolution(from, to) { return this.#reader().resolution(from, to); }
  older(one, other) { return this.#reader().older(one, other); }
  #reader() {
    const api = this.facts.api || {};
    return (this.reader ??= carryReader({ repository: this.repository, transport: {
      request: (method, endpoint) => (method === 'GET' && Object.hasOwn(api, endpoint) ? { status: 200, json: api[endpoint] } : { status: 404, json: null }),
    } }));
  }
}

// What GitHub says about merging open pull request `number` now (REST `mergeable_state`: clean, unstable,
// blocked, behind, dirty, draft, ...), or null when it could not be read. GitHub works it out only once asked, so
// an `unknown` is asked again twice, `wait(ms)` apart, and then returned as it is.
function readMergeState(repository, number, { spawn = spawnSync, wait = pause } = {}) {
  for (let tries = 1; ; tries += 1) {
    const result = spawn('gh', ['api', `repos/${repository}/pulls/${number}`, '--jq', '.mergeable_state'], { encoding: 'utf8', windowsHide: true });
    if (result.error || result.status !== 0) return null;
    const state = String(result.stdout || '').trim();
    if (state && state !== 'unknown') return state;
    if (tries === 3) return 'unknown';
    wait(2000);
  }
}
const pause = ms => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
// The states GitHub merges in: every check it requires passed (`unstable`: one it does not require did not;
// `has_hooks`: a server hook runs first). Any other, one GitHub adds later included, is no green train.
const MERGES = Object.freeze(['clean', 'unstable', 'has_hooks']);

// The newest verdict comment for `head` from an account that can write here, or null (g2-verdict.cjs),
// with a body-only carry floor read from the lines after the route stamp.
function verdictFor(comments, head) {
  return g2.verdictFor(comments, head, { carryFloor: carry.carryFloor });
}

// Every gh api page of `endpoint` with `--jq <jq>`, one JSON value a line. A failed read throws, keeping
// GitHub's status and message from gh's stderr on `error.answer` (required-checks.cjs runsReadFailure).
function ghPages(endpoint, jq, spawn = spawnSync) {
  const result = spawn('gh', ['api', '--paginate', '--jq', jq, endpoint], { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  if (result.error || result.status !== 0) {
    const stderr = String(result.stderr || '').trim();
    const error = new Error(`could not read ${endpoint}: ${result.error ? result.error.message : stderr}`);
    throw Object.defineProperty(error, 'answer', { value: { status: Number(/HTTP (\d{3})/.exec(stderr)?.[1]) || null, message: stderr } });
  }
  return result.stdout.split('\n').filter(Boolean).map(line => JSON.parse(line));
}

// The check contexts at one commit of `repository`, read through `gh api` (REST): its check runs, the
// workflow runs at that head (each Actions check run's workflow file and event) and its statuses. A
// refused workflow-runs read, or one that hid the runs, stops naming the Actions (read) permission
// (required-checks.cjs).
function readCommitChecks(repository, sha, spawn = spawnSync) {
  if (!SHA40.test(String(sha || ''))) throw new Error(`could not read the checks of ${sha}: not a full commit SHA`);
  const checkRuns = ghPages(`repos/${repository}/commits/${sha}/check-runs?per_page=100`, '.check_runs[]', spawn);
  let workflowRuns;
  try { workflowRuns = ghPages(`repos/${repository}/actions/runs?head_sha=${sha}&per_page=100`, '.workflow_runs[]', spawn); } catch (error) { throw requiredChecks.runsReadError(error); }
  const statuses = ghPages(`repos/${repository}/commits/${sha}/status?per_page=100`, '.statuses[]', spawn);
  return requiredChecks.stopIfRunsHidden(requiredChecks.fromRest({ checkRuns, workflowRuns, statuses }), workflowRuns);
}

// The check contexts a --live file gives for `sha` (null: the default branch's head), read as GitHub's
// own answer would be (a file that hid the workflow runs stops the same way).
function liveChecks(facts, sha) {
  const pick = (key, mainKey) => (sha === null ? facts[mainKey] : (facts[key] || {})[sha]) || [];
  const workflowRuns = pick('workflow_runs', 'main_workflow_runs');
  return requiredChecks.stopIfRunsHidden(requiredChecks.fromRest({ checkRuns: pick('checks', 'main_checks'), workflowRuns, statuses: pick('statuses', 'main_statuses') }), workflowRuns);
}

// The required checks that do not read passed at a head (required-checks.cjs), by name. `producers` is
// each name's own workflow file on the default branch (protection mergedProducers); without it none passes.
function missingChecks(contexts, required, producers) {
  if (!required.length) return [];
  return [...requiredChecks.checkResults(contexts, required, producers)].filter(([, check]) => check.result !== 'passed').map(([name]) => name);
}

// Whether main's CI is still running: a required check (every check when none is required) with a
// deciding run or status not finished at the default branch's head, whose own workflow has a run there
// that is not finished (required-checks.cjs checkResults), or with no GitHub Actions run there
// yet while main's head is new (mainCheckMayStart, issue-closure.cjs). With none required and no run at
// all yet, a new head counts as running too. `producers` is each required check's own workflow file
// (missingChecks): only a run from it is the check's run, so a look-alike pass from another workflow
// file leaves a new head running; without the map a pass reads unknown, which is not running.
function mainRunning(contexts, required, { committedAt = null, now = Date.now(), producers = null } = {}) {
  const mayStart = mainCheckMayStart(committedAt, now);
  const checks = [...requiredChecks.checkResults(contexts, required.length ? required : null, producers).values()];
  if (!checks.length) return mayStart;
  return checks.some(check => check.running || (check.result === 'missing' && mayStart));
}

// The body lines that end a Pack changes section even with no heading between: member bodies put
// their UAT, closing and route lines and the programme-state block straight after it. Nothing reads a
// `Bump:` line any more, but bodies opened before that still hold one there, so it ends the section until
// none is open.
const PACK_END = /^(?:UAT:|Agent UAT:|Bump:|Route:|Tier:|(?:Refs|Closes|Fixes|Resolves) )/;
const BLOCK = /^AI-AGENT-TOOLKIT:/;
// A line of the rows that the member settles, which the closing check reads for the train (rowsOf).
const ROWS = /^Rows\b/;
// A line that names a row or a file, as one under that heading does.
const PACK_LINE = /^(?:[-*+] )?[*`]*[\w./-]+[*`]*:/;

// What a train takes from a member's description, each line only where its page shows it (github-page.cjs shownLines): its closing and task
// lines, and the `Pack changes` lines under that heading, up to the next one or a line that ends it. `unseen` are the lines
// that would count if the page showed them, as { line, text }, less those it takes from another place.
function memberLines(body) {
  const links = [], pack = [], hidden = [], taken = new Set();
  let inside = false, over = false;
  for (const [at, entry] of shownLines(body).entries()) {
    const { line, head, opens } = entry, seen = claims(entry);
    const names = seen ? head === 'pack changes' : /^#{2,3} Pack changes$/.test(line);
    if (inside && (seen ? head || PACK_END.test(line) : opens && BLOCK.test(line))) { inside = false; over = true; }
    else if (inside && seen) { pack.push(line); taken.add(line); }
    else if (seen && names) inside = !over;
    if (seen && LINK.test(line)) links.push(line);
    if (seen && (LINK.test(line) || ROWS.test(line))) taken.add(line);
    if (!seen && (LINK.test(line) || ROWS.test(line) || names || (inside && PACK_LINE.test(line)))) hidden.push({ line: at + 1, text: line, names, undoes: takesBack(entry) });
  }
  // A `Refs` beside a closing line for the same task takes that back.
  for (const { text, undoes } of hidden) if (undoes && ['Closes', 'Fixes', 'Resolves'].some(word => taken.has(text.replace(/^Refs(?= #)/, word))) && !taken.has(text)) { links.push(text); taken.add(text); }
  return { links, pack, unseen: hidden.filter(({ text, names }) => (names ? !inside && !over : !taken.has(text))).map(({ line, text }) => ({ line, text })) };
}

// Why `pull`, else ready, is not: { skip } where another account's review failed it and nothing answered that (owner-ask.cjs failedByOther), with
// `unread` where nobody could tell; null for neither.
function failedReview(pull, facts, account) {
  const { sha } = pull.head, short = sha.slice(0, 7);
  let unread = null;
  const older = (one, other) => { const answer = facts.older(one, other); if (answer === 'unknown') unread = `Whether a later review answers the failed one of ${short} could not be read (which of ${one.slice(0, 7)} and ${other.slice(0, 7)} is older). Run it again.`; return answer; };
  const why = unreadAsSkip(() => failedByOther(facts.comments(pull.number), sha, account, older), message => (unread = message));
  if (!why) return null;
  return unread ? { unread: true, skip: `${unread} A PASS of ${short} by ${account.login}, written after the failed review, answers it as well` } : { skip: `${why}, so get that answered first` };
}

// Why the pull request cannot board (`skip`; `alone` when it never will, because it lands by itself whatever
// else is ready; `unread` when this computer could not read what decides it), or a manifest member.
function judge(pull, facts, { required, producers, branch, held, tiers, registry, account }) {
  const head = pull.head && pull.head.sha;
  if (pull.draft) return { skip: 'a draft' };
  // A dependency update lands only by its own workflow (Dependabot patch and minor, where the programme
  // file allows it) or by the owner's merge card: never by a train, a carry or task auto-merge.
  if (dependencyUpdate({ author: pull.user && pull.user.login })) return { skip: 'a dependency update: its own workflow lands it, else the owner\'s merge card', alone: true };
  // One controller per GitHub account: another account's pull request is only named, and with the
  // signed-in login unread nothing boards.
  const alone = account.leftAlone(pull);
  if (alone) return { skip: alone, alone: account.known };
  if (!pull.base || pull.base.ref !== branch) return { skip: `based on ${pull.base && pull.base.ref}, not ${branch}` };
  if (held.has(pull.number)) return { skip: 'already on an open train' };
  // Only the signed-in account's comments: a teammate's verdict never readies our pull request.
  const comments = account.ownComments(facts.comments(pull.number));
  const verdict = verdictFor(comments, head);
  if (verdict && verdict.verdict !== 'PASS' && !verdict.carry) return { skip: `its newest verdict for ${head.slice(0, 12)} is FAIL` };
  // The round cap (review-cap.cjs): the verdict's counts and findings block decide a fix owed, rows owed
  // or a landing, the same rule the sweep's boarding read applies.
  const cap = verdict && capProblem(pull, facts, comments, verdict, head);
  if (cap) return { skip: cap };
  // With no PASS in its comments only a generated change could board, which its files show before its checks
  // cost three more reads: the merge hold asks this of every open pull request inside one call's time.
  if (!verdict && g2.newestVerdict(comments)?.verdict !== 'PASS') {
    const files = facts.files(pull.number);
    if (!generated(pull, files) && !files.includes(VERSION_FILE) && riskTier.classify(files.map(file => ({ path: file })), tiers).tier !== 'LIGHT') return { skip: unreviewed(head) };
  }
  // With no required check listed, nothing shows the pull request passes CI (train land refuses alike).
  if (!required.length) return { skip: 'the merged binding lists no required check, so nothing shows it passes CI: set the required checks (refresh governance)' };
  if (!(producers instanceof Map)) return { unread: true, skip: 'the default branch\'s workflow files could not be read here (git at the commit the merged binding was read from), so no required check reads passed: run refresh governance, then find again' };
  const missing = missingChecks(facts.checks(head), required, producers);
  if (missing.length) return { skip: `required checks not green: ${missing.join(', ')}`, checks: true };
  const body = String(pull.body || '');
  const uatState = uatVerdict(body);
  if (!uatState.mergeable) {
    const why = uatState.state === 'absent' ? 'missing' : `invalid${uatState.problem ? `: ${uatState.problem}` : ''}`;
    return { skip: `no UAT: line the auto-merge check accepts (${why})` };
  }
  const files = facts.files(pull.number);
  if (files.includes(VERSION_FILE)) return { skip: 'carries its own version bump: it lands alone', alone: true };
  const byFiles = riskTier.classify(files.map(file => ({ path: file })), tiers).tier;
  const review = reviewFor(pull, facts, verdict, files, uatState.state, byFiles, tiers, comments);
  // A LIGHT change needs no review, so with no verdict it boards no train and lands alone.
  if (review.skip) return { skip: review.skip, alone: byFiles === 'LIGHT' && !verdict };
  const route = gateRoute.routeProblem(review.verdict, body, review.tier, registry, review.route);
  if (route) return { skip: route };
  const { links, pack } = memberLines(body);
  const rows = rowsOf(body, links, facts.repository || null);
  return { member: { pr: pull.number, head, g2: review.g2, tier: review.tier, uat: `UAT: ${uatState.state} (${uatState.detail})`, links, ...(rows.length ? { rows } : {}), ...(pack.length ? { pack_changes: pack } : {}) } };
}

// A member's Rows lines for the tasks its link lines name, each written `Rows #<task>: ...` as the closing
// check reads the body (programme-rows.cjs prClaims), so the train body carries them and the closing check
// reads the train as it reads the member (PR 1935 G2 M2). A line the closing check would not read gives none.
function rowsOf(body, links, repository) {
  const { claims } = prClaims(body, { repository });
  const tasks = [...new Set(links.map(line => Number(/#(\d+)/.exec(line)[1])))].filter(task => claims.has(task));
  return tasks.map(task => {
    const claim = claims.get(task);
    return `Rows #${task}: ${claim.none ? 'none' : claim.items.map(item => (item.kind === 'done' ? `${item.id}` : `${item.id} (${item.kind})`)).join(', ')}`;
  });
}

// Why the round cap keeps `verdict` (at `head`) from landing, or null (review-cap.cjs landingReview): a fix
// owed in round 1, rows owed (round-1 Lows marked row or text, any finding from round 2), a verdict whose
// count lines or findings block does not read, or a named task page that could not be read. Task pages are
// read only for a verdict whose findings land as rows.
function capProblem(pull, facts, comments, verdict, head) {
  const review = reviewCap.landingReview({ comments, verdict, number: pull.number, body: String(pull.body || ''), repository: facts.repository, issueBody: number => facts.issueBody(number), limited: () => reviewCap.setsLimit(file => facts.mainText(file)) });
  return review.state === 'ready' ? null : reviewCap.skipText(review, { number: pull.number, head, verdict: verdict.verdict });
}

// An owner-test member boards only with its own Agent UAT: PASSED (<evidence>) line (gate rules: an
// OWNER_TEST_NEEDED pull request needs it before merge), carried as `agent_uat`; trains 1775 and 1765
// once said PASSED for members that had none. Other members board as they are.
function withAgentUat(member, body) {
  if (!/^UAT: OWNER_TEST_NEEDED\b/.test(member.uat)) return { member };
  const agent = agentUatVerdict(body);
  if (agent.passed) return { member: { ...member, agent_uat: agent.line } };
  return { skip: `an owner-test pull request needs its own Agent UAT: PASSED (<evidence>) line before it boards: run each UAT step a tool reaches first, then add that line (has ${agent.has})` };
}

const higher = (a, b) => (TIERS.indexOf(a) > TIERS.indexOf(b) ? a : b);

// Why a PASS at `head` that is a short resolution review (its `Review class: merge-resolution from=<sha>`
// line, g2-verdict.cjs resolutionFrom) does not stand, or null (none, or it holds). It holds only while the
// carry reader still calls every commit from `from` to `head` a main merge whose fixes alone hold lines to
// check (SHORT) or none (CARRY), and `from` has a PASS of its own, which may itself be a short review
// (followed back a few steps). Anything else needs a full delta review: a short review never covers a head
// with more on it than its brief listed (INT-TK421-1647).
const MAX_SHORT_CHAIN = 4;
function resolutionProblem(comments, head, from, facts, depth = 0) {
  if (from === null || from === undefined) return null;
  const at = String(head).slice(0, 12);
  const full = `it needs a full delta review from its last full PASS`;
  if (from === 'invalid') return `its PASS at ${at} has a merge-resolution class line that does not read (it takes one \`Review class: merge-resolution from=<full PASS head>\` in its header, and no other line that names that class): ${full}`;
  const read = facts.resolution(from, head);
  const answer = read.verdict;
  if (answer !== 'CARRY' && answer !== 'SHORT') return `its PASS at ${at} is a short resolution review from ${from.slice(0, 12)}, but the commits since ${from.slice(0, 12)} ${answer === 'UNKNOWN' ? `could not be read in full${resolutionCheck.unjudged(read)}` : 'are more than main merges whose conflict fixes alone hold lines to check'}: ${full}`;
  const before = verdictFor(comments, from);
  if (!before || before.verdict !== 'PASS') return `its PASS at ${at} is a short resolution review from ${from.slice(0, 12)}, which has no PASS: ${full}`;
  if (before.resolution !== null && depth + 1 >= MAX_SHORT_CHAIN) return `its PASS at ${at} follows ${MAX_SHORT_CHAIN} short resolution reviews in a row: ${full}`;
  return resolutionProblem(comments, from, before.resolution, facts, depth + 1);
}

const unreviewed = head => `no review verdict comment for its head ${String(head).slice(0, 12)}`;
// The two generated changes a scripted carry may board with no review, or null.
function generated(pull, files) {
  const isShard = String(pull.head && pull.head.ref).startsWith(carry.SHARD_BRANCH);
  const isSync = files.length > 0 && files.every(file => carry.OUTPUTS.has(file));
  return isShard || isSync ? { isShard, isSync } : null;
}

// What stands for the review at the head: a G2 PASS, a body-only FAIL carried forward, or a scripted
// carry (toolkit-review-carry.cjs) when no verdict names the head. { verdict, tier, g2, route } or
// { skip }. A carried pull request also needs a title and body the personal-data guard passes. `comments`
// are the pull request's comments the signed-in account wrote (judge's), read for a moved head.
function reviewFor(pull, facts, verdict, files, uatState, byFiles, tiers, comments) {
  const head = pull.head.sha;
  const wording = carry.wordingOnly(files, tiers);
  const text = carry.textProblem(pull.title, pull.body);
  const { isShard, isSync } = generated(pull, files) || {};
  const base = () => facts.mergeBase(pull.base.ref, head);
  const read = (ref, file) => facts.text(ref, file);
  const carryProblem = () => (isShard ? carry.shardRefreshProblem(pull, files, read, base()) : carry.generatedSyncProblem(pull, files, read, base()));
  if (verdict && verdict.verdict === 'PASS') {
    const short = resolutionProblem(comments, head, verdict.resolution, facts);
    if (short) return { skip: short };
    // A pull request that would board as a scripted carry with no review at all keeps that route when it
    // also got a G2 PASS (a bot's shard refresh has no G1 stamp, so the reviewed route's RISKY stamp rule
    // would skip it, as PR 1611 was): only an off-pin G1 stamp counts against it. The PASS stands on its
    // own, so a carry read that fails (merge base, file text) only leaves it on the reviewed route.
    let scripted = false;
    if ((isShard || isSync) && !text) {
      try { scripted = !carryProblem(); } catch { scripted = false; }
    }
    return { verdict, tier: higher(byFiles, verdict.tier), g2: verdict.link, route: scripted ? { scripted: true } : { wording } };
  }
  if (verdict) {
    // A FAIL whose Carry line says only the description failed, at the head it reviewed.
    if (!carry.uatKept(verdict.carry, uatState)) return { skip: `its body-only FAIL named UAT ${verdict.carry}; the body now says ${uatState}, which needs a fresh G2` };
    if (text) return { skip: text };
    return { verdict, tier: higher(byFiles, verdict.tier), g2: `body-only FAIL carried forward: ${verdict.link}`, route: {} };
  }
  let none = unreviewed(head);
  // The newest verdict is a PASS at an earlier head (#1430 row 11, g2-verdict.cjs movedPast, the judge the
  // turn-end owed check shares): it stands for this head only when the carry reader says every commit since
  // is a version-only bump or a merge of main that is clean, generated-only or fixed in place. 'unknown' and
  // false are not carried; that pull request needs a delta review, a short one when only conflict fixes
  // hold lines to check (SHORT).
  if (!Array.isArray(comments)) throw new TypeError('reviewFor needs the signed-in account\'s comments to judge a moved head');
  const moved = g2.movedPast(comments, head, (from, to) => facts.carries(from, to));
  if (moved) {
    const { carried } = moved;
    const from = moved.from.slice(0, 12);
    if (carried === true) {
      const passed = verdictFor(comments, moved.from);
      // A carried PASS is judged by the round cap like one at the head: its Lows still count.
      const cap = capProblem(pull, facts, comments, passed, moved.from);
      if (cap) return { skip: cap };
      // The PASS carried over may itself be a short resolution review: its own start must still hold.
      const short = resolutionProblem(comments, moved.from, passed.resolution, facts);
      if (short) return { skip: short };
      return { verdict: passed, tier: higher(byFiles, passed.tier), g2: `${passed.link} (PASS at ${from}, carried over main merges that are clean, generated-only or fixed in place, version bumps and new words in its own changelog note)`, route: { wording } };
    }
    const shortReview = carried === false && facts.resolution(moved.from, head);
    if (shortReview && shortReview.verdict === 'SHORT') return { skip: `${none}; its PASS at ${from} does not carry to it: a main merge since fixed a conflict in ${[...new Set(shortReview.files.map(entry => entry.file))].join(', ')} with lines to check, so it needs a short resolution review of only those lines (brief and verdict: ${resolutionCheck.classLine(moved.from)}), listed by ${landing.node('toolkit-merge-resolution.cjs', `--from ${moved.from} --to ${head}${facts.repository ? ` --repo ${facts.repository}` : ''}`)}` };
    none += `; its PASS at ${from} does not carry to it (${carried === false ? 'a commit since is more than a version bump or a main merge whose conflict fixes alone hold lines to check' : `the commits since could not be read in full${resolutionCheck.unjudged(facts.resolution(moved.from, head))}`}): it needs a delta review`;
  }
  if (!isShard && !isSync) return { skip: none };
  const problem = carryProblem();
  if (problem) return { skip: `${none}, and no scripted carry: ${problem}` };
  if (text) return { skip: text };
  return { verdict: null, tier: byFiles, g2: `scripted carry (${isShard ? 'shard-timings' : 'generated-sync'}), no G2`, route: { scripted: true } };
}

// Why no review stands at the head of `pull`, or null: the review part of judge, whichever train holds it. `comments` are
// the ones the signed-in account wrote. The always-ask list's rule asks it too (toolkit-owner-ask.cjs PullAsk).
function standingProblem(pull, facts, comments, files, tiers) {
  const { head: { sha: head } } = pull;
  const verdict = verdictFor(comments, head);
  if (verdict && verdict.verdict !== 'PASS' && !verdict.carry) return `its newest verdict for ${head.slice(0, 12)} is FAIL`;
  const tier = riskTier.classify(files.map(file => ({ path: file })), tiers).tier;
  return (verdict && capProblem(pull, facts, comments, verdict, head))
    || reviewFor(pull, facts, verdict, files, uatVerdict(String(pull.body || '')).state, tier, tiers, comments).skip || null;
}

// The open train pull requests: { pr, branch, base, head, aboard, failed, closed }, oldest first, with
// `aboard` the members its table holds, `failed` the failed boardings in its body or a writer's comment
// on it, and `closed` whether there is one (landing-route.cjs failedBoardings; `commentsOf(number)` reads a train's comments, none when not
// given). A train is a pull request from this repository (its head repository is `repository`) whose
// body holds the merge-train member table; a fork's pull request with such a body is not a train here.
// With `account` (own-account.cjs), only the trains that account (or a bot) opened, and only its `Ejected:`
// comments close one; without it, every account's (a stowaway or beside check that only needs to know a
// pull request is some train).
function openTrains(pulls, repository, commentsOf = null, account = null) {
  const here = String(repository || '').toLowerCase();
  return pulls.filter(pull => here && String(pull.head && pull.head.repo && pull.head.repo.full_name || '').toLowerCase() === here && mergeTrainMembers(pull.body)
    && (!account || account.actsOn(pull)))
    .map(pull => {
      const failed = failedBoardings(pull.body, commentsOf ? commentsOf(pull.number) : [], account);
      return { pr: pull.number, branch: pull.head && pull.head.ref, base: pull.base && pull.base.ref, head: pull.head && pull.head.sha,
        aboard: mergeTrainMembers(pull.body).length, failed, closed: failed.length > 0 };
    })
    .sort((a, b) => a.pr - b.pr);
}

// The failed boardings this computer saw, so `find` closes that train to joiners and stops offering the
// pull request that left it the moment it happens
// (the owner's rule: a train whose boarding conflicted or went red takes no more joiners), before the
// train body records it: `join` writes one when it drops a conflicting joiner, `eject` when it takes a
// member off. Kept in Toolkit's user-state (merge-train/boarding-failures.json), one entry per
// repository and train branch, { repository, branch, pr, head, reason, at }; `find` drops the entries for
// branches no open train holds, so a later train on a reused branch name starts open. Another computer
// sees the failure once the train body carries it (`Ejected:` line or `### Ejected` row). A record that
// cannot be read is none (find then reads the body only); one that cannot be saved is said in the step.
class BoardingFailures {
  constructor(registryOptions = {}) {
    const { userStateDirectory } = require('./toolkit-user-state.cjs');
    this.file = path.join(userStateDirectory(registryOptions), 'merge-train', 'boarding-failures.json');
  }
  #read() {
    try {
      const value = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return (Array.isArray(value?.entries) ? value.entries : []).filter(entry => entry && typeof entry.repository === 'string' && plainRef(entry.branch)
        && Number.isInteger(entry.pr) && entry.pr > 0);
    } catch { return []; }
  }
  #write(entries) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify({ entries }, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(temp, this.file);
  }
  // Records that pull request `pr` at `head` failed to board `branch`; false when it could not be saved.
  record(repository, branch, { pr, head, reason }, now = new Date()) {
    try {
      const repo = String(repository || '').toLowerCase();
      if (!repo || !plainRef(branch)) return false;
      this.#write([...this.#read().filter(entry => !(entry.repository === repo && entry.branch === branch && entry.pr === pr)), { repository: repo, branch, pr, head, reason: String(reason).slice(0, 200), at: now.toISOString() }].slice(-200));
      return true;
    } catch { return false; }
  }
  // The failed boardings seen here on the open train branches of `repository`, as [{ branch, pr, head, reason }];
  // entries for branches no open train holds are dropped.
  seen(repository, openBranches) {
    const repo = String(repository || '').toLowerCase();
    const entries = this.#read();
    const kept = entries.filter(entry => entry.repository !== repo || openBranches.includes(entry.branch));
    if (kept.length !== entries.length) { try { this.#write(kept); } catch { /* pruned on a later run */ } }
    return kept.filter(entry => entry.repository === repo).map(({ branch, pr, head, reason }) => ({ branch, pr, head: SHA40.test(head || '') ? head : null, reason }));
  }
}

// Whether a required check (every check when none is required) has a deciding run or status not
// finished at a pull request's head. A check with no run there yet does not count, so a landing whose
// CI never started holds nothing.
function checksRunning(contexts, required) {
  return [...requiredChecks.checkResults(contexts, required.length ? required : null).values()].some(check => check.running);
}

// What `read` gives for pull request `number`; when it throws, the error's `pull` names that pull request, so a
// refusal can say whose read GitHub keeps refusing.
function readFor(number, read) {
  try { return read(); } catch (error) { throw Object.assign(error, { pull: number }); }
}

// Whether one of the `required` checks failed at `head`; one that could not be read did not. listedFailed reads the merged
// binding's own list for the folder `cwd`.
function failedAt(facts, head, required, producers) {
  try { return [...requiredChecks.checkResults(facts.checks(head), required, producers).values()].some(check => check.result === 'failed'); } catch { return false; }
}
function listedFailed(cwd, facts, head, registryOptions = {}) {
  const required = governance.mergedBinding(cwd, registryOptions)?.required_checks || [];
  return required.length > 0 && failedAt(facts, head, required, protection.mergedProducers(cwd, required, registryOptions));
}

// The pull requests landing alone right now: open, not a draft, based on the default branch, not a
// train and on no train, carrying its own version bump, with a required check still running at its
// head. While one is in flight and no train is open, a train built on main now would fight it over
// one version (landing-route.cjs WAIT_FOR). Any account's: main is shared. Another account's landing in
// flight (`foreign`, its train numbers from landing-route.cjs theirLandings: not a draft, on any base) is
// waited for whatever its checks say, since it is never ours to join or stack onto (one controller per
// GitHub account, owner decision D2 A): ours starts once it lands or closes.
function loneLandings(pulls, facts, { branch, required, held, trains, foreign = new Set() }) {
  const alone = pulls.filter(pull => !pull.draft && pull.base && pull.base.ref === branch && !held.has(pull.number)
    && !trains.some(entry => entry.pr === pull.number) && !mergeTrainMembers(pull.body) && !foreign.has(pull.number))
    .filter(pull => readFor(pull.number, () => facts.files(pull.number).includes(VERSION_FILE) && checksRunning(facts.checks(pull.head && pull.head.sha), required)))
    .map(pull => pull.number);
  return [...foreign, ...alone];
}

// Another account's trains in flight (landing-route.cjs theirLandings), from the open pull requests and the
// trains `ours` lists (openTrains with the account): every other open train that is not a draft, on any base.
function foreignLandings(pulls, repository, ours) {
  const pullOf = entry => pulls.find(pull => pull.number === entry.pr) || {};
  return new Set(theirLandings(openTrains(pulls, repository).map(entry => ({ pr: entry.pr, draft: pullOf(entry).draft === true, ours: ours.some(own => own.pr === entry.pr) }))));
}

// The trains reached by stacking on `branch`, directly or through other stacked trains.
function stackedOn(trains, branch) {
  const reached = new Set([branch]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const entry of trains) {
      if (entry.branch && !reached.has(entry.branch) && reached.has(entry.base)) { reached.add(entry.branch); grew = true; }
    }
  }
  reached.delete(branch);
  return trains.filter(entry => reached.has(entry.branch));
}

// The open pull requests of `repository` (this folder's when none is given), read from GitHub (REST) or
// a --live file in find's format: { repository, pulls, viewer }, each pull as GitHub lists it, and
// `viewer()` the signed-in account (own-account.cjs), read only when called. build, join and land read
// them for open trains and for open pull requests a train holds but does not list, and build and join for
// who opened each one that boards. `defaultBranch` is the repository's default branch as GitHub (or the
// --live file) names it, never --main (which may be a SHA): only a pull request based on it is marked
// merged when a train lands there. `branches(prefix)` names the branches on GitHub that start with `prefix`,
// read only when called: build asks whether its new branch is free. A read that fails throws.
function readOpenPulls(cwd, repository, liveFile) {
  const slug = repository || governance.remoteSlug(governance.readIdentity(cwd).remote);
  const facts = liveFile ? new LiveFacts(liveFile, slug) : new GitHubFacts(slug);
  return { facts, repository: slug, defaultBranch: defaultBranchOf(facts, slug), pulls: facts.pulls(), viewer: () => facts.viewer(), branches: prefix => facts.branches(prefix) };
}

// The default branch `facts` name for `repository`, for every train command and `find` alike: a name that is
// not one a branch can have, or that Toolkit does not support (refProblem), throws, never read as a branch
// that nothing is based on.
function defaultBranchOf(facts, repository) {
  const name = facts.defaultBranch();
  const problem = refProblem(name);
  if (problem) throw new Error(`the default branch of ${repository} read as ${JSON.stringify(name)}, which ${problem}`);
  return name;
}

// The open pull requests (readOpenPulls) for build and join, and `problem` when one about to board
// (`boarding`: [prs, what] pairs, what 'train' or '' for members) was opened by another GitHub account or
// the signed-in login is unread (own-account.cjs aboardProblems): a train carries, joins and stacks onto
// only our own work. A stacked build's `onto` (the commit it stacks on) must be the current head of an
// open train of ours: `ontoPr`, the train a manifest's onto names, and any open train at that head are
// checked as boarding, and a commit that is no open train's head now (an earlier head of any train, or a
// stale manifest's) is refused, so a build never stacks onto another account's train at an older commit.
// `replaces` (build --replaces: the open train this build rebuilds) changes the step the refusal names.
function openForBoarding(cwd, repository, liveFile, boarding = [], onto = null, ontoPr = null, replaces = null) {
  const open = readOpenPulls(cwd, repository, liveFile);
  const trains = onto ? openTrains(open.pulls, open.repository) : [];
  const at = trains.filter(entry => entry.head === onto).map(entry => entry.pr);
  const below = [...new Set([...at, ...(onto && ontoPr ? [ontoPr] : [])])];
  const theirs = [...boarding, [below, 'train']].flatMap(([prs, what]) => aboardProblems(open.pulls, prs, open.viewer, what));
  if (onto && !at.length) {
    const named = ontoPr ? trains.find(entry => entry.pr === ontoPr) || null : null;
    const ours = Boolean(named) && !aboardProblems(open.pulls, [named.pr], open.viewer, 'train').length;
    theirs.push(staleOnto(onto, replaces, { below: ours ? named : null, gone: ontoPr && !named ? ontoPr : null }));
  }
  return theirs.length ? { open, problem: theirs.join('; ') } : { open };
}

// Why a build's new branch `branch` cannot be used, or null: it is on GitHub already (a landed, closed or
// unopened train's), where the push would be refused as no fast-forward. It names the next free one.
function branchTaken({ branches }, branch) {
  const on = new Set(branches(branch.replace(/-r\d+$/, '')));
  if (!on.has(branch)) return null;
  let free = nextBranch(branch);
  while (on.has(free)) free = nextBranch(free);
  return `${branch} is already a branch on GitHub, and a pushed train branch only moves forward (this build is no fast-forward of it, and a force push is refused): build again with --branch ${free}, which is free`;
}

// Why a build of pull requests `members` may not replace open train `replaced`, or null: another account
// opened it, so it is not ours to close, or our own login is unread, or its body lists none of them (`listed`), so it is another train.
function replaceProblem({ pulls, viewer }, replaced, listed, members) {
  const [theirs] = aboardProblems(pulls, [replaced.pr], viewer, 'train');
  if (theirs) return viewer().known ? `${theirs}, so it is not ours to replace either: drop --replaces` : theirs;
  return members.some(pr => (listed || []).includes(pr)) ? null
    : `train #${replaced.pr}'s body lists none of this manifest's pull requests, so this build would close a train it does not rebuild: name the train these pull requests are on with --replaces, or drop it`;
}

// Why a stacked build's `onto` is refused when it is no open train's current head, and the step that works.
// A fresh build is told to run find again (it writes the onto to stack on). A rebuild of an open train
// (`replaces`) is not: find writes nothing for that train's members while it is open, and a build on main
// is refused while a train is open. It is told to point the manifest's onto at the train below's head now
// only when the manifest's onto names that train and it is ours (`below`), or to drop the onto when the
// train the manifest names is no longer open (`gone`); an onto from --onto, or one naming another
// account's train, gets neither. Every rebuild is told it can close the train it replaces and run find
// again, or build beside on purpose.
function staleOnto(onto, replaces, { below = null, gone = null } = {}) {
  const stale = `${onto.slice(0, 12)} is not the current head of an open train of ours: the train it was taken from moved, landed or closed, or another account opened it`;
  if (!replaces) return `${stale}, so run find again (it writes the onto to stack on), or build on main`;
  const fix = below ? `set the manifest's onto head to train #${below.pr}'s head now, ${below.head} (git fetch origin ${below.branch} first), and build again; or `
    : gone ? `train #${gone} is no longer open, so remove the manifest's onto and build again (it then builds on main); or ` : '';
  return `${stale}, so this rebuild of #${replaces} cannot stack on it: ${fix}close #${replaces} and run find again (find writes nothing for #${replaces}'s members while it is open); or pass --separate "<reason>" to build on main beside the open trains on purpose`;
}

// Why a build on main would run beside an open train, or none, from the open pull requests (openPulls).
// The train this build replaces (--replaces: rebuilding it on main after main moved is how it catches up),
// this branch's own train and the trains stacked on either do not count. Only our own train is offered to
// stack onto; another account's landing in flight (landing-route.cjs theirLandings: its train that is not a
// draft, on any base; any train while the login is unread) is waited for until it lands or closes, by the
// rule find (loneLandings) and the sweep read, so the train find writes beside another account's draft
// train builds, and find never writes one beside a train of theirs that build would refuse.
function trainsBeside({ repository, pulls, viewer }, branch, replaced = null, seen = null) {
  const trains = openTrains(pulls, repository);
  const roots = replaced ? [branch, replaced.branch] : [branch];
  const own = new Set(roots.flatMap(root => [root, ...stackedOn(trains, root).map(entry => entry.branch)]));
  const open = trains.filter(entry => !own.has(entry.branch) && (!seen || seen.has(entry.pr)));
  if (!open.length) return [];
  const account = viewer();
  const pullOf = entry => pulls.find(pull => pull.number === entry.pr) || {};
  const isOurs = entry => account.known && account.actsOn(pullOf(entry));
  const theirs = new Set(theirLandings(open.map(entry => ({ pr: entry.pr, draft: pullOf(entry).draft === true, ours: isOurs(entry) }))));
  const beside = open.filter(entry => isOurs(entry) || theirs.has(entry.pr));
  if (!beside.length) return [];
  const ours = beside.filter(isOurs);
  const named = beside.map(entry => `#${entry.pr}`).join(', ');
  const separate = 'or pass --separate "<reason>" to build beside it on purpose';
  if (!ours.length) return [`train ${named} ${beside.length > 1 ? 'are' : 'is'} open and ${account.known ? 'another account opened it' : `your GitHub login could not be read (${account.reason})`}, so it is never ours to stack onto (one controller per GitHub account): wait until it lands or closes, then run find again, ${separate}`];
  const { tip } = stackTip(ours);
  return [`train ${named} ${beside.length > 1 ? 'are' : 'is'} open, so this train would run beside it and take a bump, a CI run and an owner ask of its own: stack onto #${tip.pr} instead (run find again, which writes onto, or git fetch origin ${tip.branch} and build with --onto ${tip.head}), ${separate}`];
}

// Why `ref` is not a branch or ref name a train may use, or null (build, join and land check theirs with it
// too). It takes the names `git check-ref-format --branch` takes (`_main`, `release+1`, `dev@x`, `feat#1`,
// letters of any script), and nothing with an option, path or range in it. A name Git allows with a character
// a shell acts on (`;`, `$`, a quote) is not supported: the names go into the commands a train prints.
function refProblem(ref) {
  const parts = typeof ref === 'string' ? ref.split('/') : [];
  if (!ref || typeof ref !== 'string' || ref === '@' || ref.startsWith('-') || ref.endsWith('.') || ref.includes('..') || ref.includes('@{')
    || /[\x00-\x20\x7f~^:?*[\\]/.test(ref) || parts.some(part => !part || part.startsWith('.') || part.endsWith('.lock'))) return 'is no branch name';
  return /^[\p{L}\p{N}_][\p{L}\p{N}\p{M}_./+@#=-]*$/u.test(ref) ? null : 'has a character Toolkit\'s merge trains do not support (letters, digits and _ . / + @ # = - are, starting with a letter, digit or _)';
}
const plainRef = ref => refProblem(ref) === null;
const SHA40 = /^[0-9a-f]{40}$/;

// One read of what is open and landing in the repository at `cwd`: its open pull requests, our open trains,
// whether main's checks run, the lone landings, and whether each pull request is ready. `find` builds its
// manifest from it and the lone landing check (toolkit-lone-landing.cjs) asks it how one pull request lands,
// so the two never answer differently. Each pull request is judged once, and only when asked for.
class LandingSurvey {
  #judged = new Map();
  #ready = new Map();
  // The pull request whose judging first met a read GitHub did not answer (facts.failedRead), or null.
  #failedAt = null;
  #main = null;
  #running = null;
  #lone = null;

  // `deadline` ends a hook call's reads (performance.now()).
  constructor(cwd, { facts, maxMembers, registryOptions = {}, deadline }) {
    const { repository } = facts;
    this.noBump = head => !fs.existsSync(path.join(cwd, 'repo', 'scripts', 'bump-version.cjs')) || levelAt(cwd, head) === 'none';
    this.began = Date.now();
    const binding = this.binding = governance.mergedBinding(cwd, registryOptions);
    this.required = binding ? [...binding.required_checks] : [];
    // Each required check passes only from its own workflow file on the default branch (required-checks.cjs).
    this.producers = this.required.length ? protection.mergedProducers(cwd, this.required, registryOptions) : null;
    this.facts = facts;
    this.registryOptions = registryOptions;
    this.git = new GitFacts({ cwd, deadline });
    this.maxMembers = maxMembers;
    this.branch = defaultBranchOf(facts, repository);
    this.pulls = facts.pulls().slice().sort((a, b) => a.number - b.number);
    // One controller per GitHub account (own-account.cjs): only the signed-in account's pull requests and
    // trains are ours; with the login unread nothing boards.
    this.account = facts.viewer();
    // A failed boarding this computer saw closes its train at once, whatever the body says yet; on every
    // other computer the `Ejected:` comment posted on the train pull request does.
    const open = openTrains(this.pulls, repository, number => facts.comments(number), this.account);
    this.foreign = foreignLandings(this.pulls, repository, open);
    const seen = new BoardingFailures(registryOptions).seen(repository, open.map(entry => entry.branch));
    this.trains = open.map(entry => {
      const failed = [...seen.filter(row => row.branch === entry.branch), ...entry.failed];
      return { ...entry, failed, closed: failed.length > 0 };
    });
    this.held = new Set(this.pulls.filter(pull => this.trains.some(entry => entry.pr === pull.number)).flatMap(pull => mergeTrainMembers(pull.body)));
    const { tip, others } = stackTip(this.trains);
    if (tip && (!plainRef(tip.branch) || !SHA40.test(tip.head || ''))) {
      throw new Error(`open train #${tip.pr} has no readable head branch and SHA, so nothing can stack onto it; read it again`);
    }
    Object.assign(this, { tip, others });
    this.tiers = riskTier.loadConfig(governance.findGitRoot(cwd)).config;
    this.registry = gateRoute.loadRegistry();
    // Under an always-ask list, which of them ask the owner and whose landing turn runs (toolkit-landing-kinds.cjs).
    this.kinds = new LandingKinds({ cwd, facts, pulls: this.pulls, account: this.account, branch: this.branch, registryOptions, deadline, finder: module.exports,
      main: () => (this.#main ??= facts.mainChecks(this.branch)), failed: head => this.#listedFailed(head) });
  }

  // { member } for a pull request ready to land, else { skip, alone } (judge). It says nothing of another account's review: of the landing
  // itself the merge hold asks for that, where the repository has an always-ask list.
  judged(pull) {
    return this.#once(this.#judged, pull, () => {
      const judged = unreadAsSkip(() => judge(pull, this.facts, this), why => ({ unread: true, skip: why }));
      return judged.member ? withAgentUat(judged.member, String(pull.body || '')) : judged;
    });
  }

  // The same for one that boards a train or that a landing waits for: one another account failed is not ready (failedReview), unless its work
  // may land with another one, where only its being ready brings the owner's ask. It is asked last, so what cannot be read of one that is not
  // ready anyway holds nobody.
  ready(pull) {
    return this.#once(this.#ready, pull, () => {
      const judged = this.judged(pull), failed = judged.member && failedReview(pull, this.facts, this.account);
      if (!failed) return judged;
      const along = this.#mayComeAlong(pull);
      if (this.facts.outOfTime) throw new OutOfTime();
      return along ? judged : failed;
    });
  }

  // Whether work of `pull` may land with another open one that is a train, ready or not readable: false only where git here shows for each
  // that it holds none (it stands beside `pull`, or `pull` is built further on it). A shallow folder shows no commit whole.
  // Where the time ended first nobody knows, and that is said as that (OutOfTime), never as ready.
  #mayComeAlong({ number, head }) {
    const { git } = this, lands = other => mergeTrainMembers(other.body) || this.judged(other).member || this.unread(this.judged(other));
    try {
      const main = (this.#main ??= this.facts.mainChecks(this.branch)).head;
      return git.git(['rev-parse', '--is-shallow-repository']).trim() !== 'false' || this.pulls.some(other => other.number !== number && lands(other)
        && (!git.isHere(other.head.sha) || git.under(main, other.head.sha, [{ number, head: head.sha }]).length > 0));
    } catch (error) { if (error instanceof OutOfTime) throw error; return true; }
  }

  #once(answers, pull, read) {
    if (!answers.has(pull.number)) {
      const before = this.facts.failedRead, answer = read();
      if (!before && this.facts.failedRead) this.#failedAt ??= pull.number;
      answers.set(pull.number, answer);
    }
    return answers.get(pull.number);
  }

  // Why no review stands at the head of `pull`, or null (standingProblem).
  reviewProblem(pull) {
    const { facts, tiers, account } = this;
    return unreadAsSkip(() => standingProblem(pull, facts, account.ownComments(facts.comments(pull.number)), facts.files(pull.number), tiers), why => why);
  }

  // Why a skip (judged) may not be what GitHub holds, or null: a read went unanswered, so the pull request
  // may well be ready. The failure it prevents: a lone landing let through because a ready pull request read
  // as "not ready" when GitHub was down or slow. Failures are kept for the whole survey, since an unanswered
  // read two pull requests share is asked only once.
  unread(outcome) { return outcome.skip ? (outcome.unread ? outcome.skip : this.facts.failedRead || null) : null; }

  // The open train that carries pull request `number`, or null. With the login unknown every train counts.
  carrier(number) {
    const trains = this.account.known ? this.trains : openTrains(this.pulls, this.facts.repository);
    return trains.find(entry => mergeTrainMembers(this.pulls.find(pull => pull.number === entry.pr).body).includes(number)) || null;
  }

  // Why `pull` boards no train at its head, or null: an open train of ours ejected it there (ejectedAt).
  // judged does not say so, since it is ready all the same, and that train still keeps it from landing alone.
  ejection(pull) {
    for (const entry of this.trains) {
      const left = ejectedAt(entry.failed, pull.number, pull.head.sha);
      if (left) return ejectedWhy(entry.pr, pull.head.sha, left.reason);
    }
    return null;
  }

  get mainRunning() {
    this.#main ??= this.facts.mainChecks(this.branch);
    return (this.#running ??= mainRunning(this.#main.checks, this.required, { committedAt: this.#main.committedAt, producers: this.producers }));
  }

  // Keeps the answer that `member` lands alone for its merge (KeptReads), as this survey read it.
  keepAlone({ pr, head }) {
    const others = this.pulls.filter(pull => pull.number !== pr).map(pull => ({ number: pull.number, head: pull.head.sha, updated: pull.updated_at, checks: this.judged(pull).checks === true }));
    new KeptReads(this.registryOptions).keepAlone({ repository: this.facts.repository.toLowerCase(), pr, head }, { began: this.began, main: this.#mainHead, others });
  }
  get #mainHead() { return (this.#main ??= this.facts.mainChecks(this.branch)).head; }

  // What changed since the finder's answer `said` (KeptReads) that #`number` lands alone: null for nothing. An edited
  // or deleted comment on another pull request may leave the time GitHub gives for it as it was, and so does a changed
  // task page: that can only change the route.
  changedSince(said, number) {
    if (this.#mainHead !== said.main) return 'main';
    const line = entry => [entry.number, entry.head, entry.updated].join();
    const now = this.pulls.filter(pull => pull.number !== number).map(pull => line({ number: pull.number, head: pull.head.sha, updated: pull.updated_at }));
    return now.join('\n') === said.others.map(line).join('\n') && said.others.every(({ head, checks }) => !checks || missingChecks(this.facts.checks(head), this.required, this.producers).length) ? null : 'others';
  }

  // How near the last train is to its merge, for a front train (one based on the default branch): { green, new_head }.
  //   green     its listed checks passed at its head and GitHub does not hold its merge back, so it takes no
  //             joiners (INT-TK1030-4 and -5). GitHub may require a check the merged binding does not list (train
  //             PR 2271 read ready on 22 Dec 2026 while GitHub blocked it), so both must say so. An answer that
  //             is unknown or could not be read is not green, and with no check listed nothing is.
  //   new_head  why it cannot merge at its head whatever main's checks do, so it takes joiners as a stacked train
  //             does: it still owes its catch-up with main, which reruns its checks anyway (one GitHub moved
  //             onto the default branch when the train below landed), or GitHub blocks it with its listed checks passed.
  // find reads it only for a front train with a ready pull request, and the train's checks only where they can
  // change the route; the lone landing check never does, since any open train keeps a pull request from landing alone.
  tipLanding(tip = this.tip) {
    const { facts, branch } = this;
    const state = facts.mergeState(tip.pr);
    if (['behind', 'conflict'].includes(mergeHold(state)) || this.#behind(tip.head)) return { green: false, new_head: `it still owes its catch-up with ${branch}, which reruns its checks anyway` };
    const passed = (this.mainRunning || state === 'blocked') && this.#listedPassed(tip.head);
    return { green: passed && MERGES.includes(state), new_head: passed && state === 'blocked' ? `GitHub blocks it at its head ${tip.head.slice(0, 12)} though its listed checks passed, and a join brings a new head` : null };
  }

  // Whether every listed check passed at `head`; one that could not be read did not.
  #listedPassed(head) {
    try { return this.required.length > 0 && !missingChecks(this.facts.checks(head), this.required, this.producers).length; } catch { return false; }
  }

  // Whether a listed check failed at `head`; one that could not be read did not.
  #listedFailed(head) { return failedAt(this.facts, head, this.required, this.producers); }

  // Whether #`number` can merge as it is (landing-route.cjs): it holds the default branch's newest commit, and needs no
  // version bump by the train's own rule (toolkit-merge-train.cjs trainBump). One that another account failed, or that brings
  // the work of another ready one, does not: nobody would be told. Where that cannot be read, it is no.
  asItIs(number) {
    const pull = this.#pull(number), at = pull.head.sha, main = this.#mainHead, { git } = this;
    try {
      return git.mergeBases(main, at).includes(main) && this.noBump(at) && git.git(['rev-parse', '--is-shallow-repository']).trim() === 'false' && !failedReview(pull, this.facts, this.account) && !git.under(main, at, this.#othersReady(number)).length;
    } catch (error) { if (error instanceof OutOfTime) throw error; return false; }
  }

  // What to do where another ready pull request is at the very same commit as #`number`, or null: no train boards both.
  sameCommit(number) {
    const [same] = this.#othersReady(number, ({ head }) => head.sha === this.#pull(number).head.sha);
    return same ? `${named([number, same.number].sort((a, b) => a - b))} are at the very same commit, so merging one lands both: get any failed review of either answered, then close one of them or make it a draft` : null;
  }
  // The others that are ready, or may be: one whose readiness could not be read counts.
  #othersReady(number, which = () => true) { return this.pulls.filter(pull => pull.number !== number && which(pull) && (this.ready(pull).member || this.unread(this.ready(pull)))).map(pull => ({ number: pull.number, head: pull.head.sha })); }
  #pull(number) { return this.pulls.find(pull => pull.number === number); }

  // Whether `head` is known not to hold the default branch's head (a read that fails says nothing).
  #behind(head) {
    try {
      const main = (this.#main ??= this.facts.mainChecks(this.branch)).head;
      return Boolean(main) && this.facts.mergeBase(main, head) !== main;
    } catch { return false; }
  }

  // The owner's landing rule (landing-route.cjs) for these ready pull requests: merge alone, start or join a
  // train, stack the next train behind a closed one, or wait for a lone landing in flight. Lone landings are
  // looked for only when one could hold a ready pull request back (G2 round 1 L3).
  route(ready, { nextTrain = false } = {}) {
    return landingRoute({ ...this.#state, lone: this.tip || !ready.length ? [] : this.#loneNow(), ready, nextTrain });
  }

  get #state() { return { branch: this.branch, mainRunning: this.mainRunning, trains: this.trains, maxMembers: this.maxMembers, asItIs: number => this.asItIs(number) }; }
  #loneNow() { return (this.#lone ??= loneLandings(this.pulls, this.facts, this)); }
  #rows(numbers) { return numbers.map(number => ({ pr: number, head: this.pulls.find(pull => pull.number === number).head.sha, ...this.trains.find(train => train.pr === number) })); }

  // The same for each kind of ready pull request (landing-route.cjs landingPlans): with no always-ask list, route's one
  // answer. `tips`: how near the train each kind goes with is to its merge is read too (tipLanding), as find does.
  plans(ready, { nextTrain = false, tips = false } = {}) {
    const near = open => {
      const { tip } = stackTip(open);
      if (tips && !nextTrain && tip && !tip.closed && tip.base === this.branch) Object.assign(tip, this.tipLanding(tip));
    };
    if (!this.kinds.listed) {
      if (ready.length) near(this.trains);
      return [this.route(ready, { nextTrain })];
    }
    const known = this.kinds.asking(this.#rows([...ready, ...this.trains.map(train => train.pr)]));
    const kinds = [false, true].filter(asks => ready.some(pr => known.has(pr) === asks)).map(asks => trainsOfKind(this.trains, known, asks));
    kinds.forEach(near);
    const lone = kinds.some(open => !open.length) ? this.#loneNow() : [];
    // A landing another account has in flight holds both kinds back, whatever our list says of it.
    const ours = lone.filter(pr => this.account.actsOn(this.pulls.find(pull => pull.number === pr)));
    const asking = new Set([...known, ...this.kinds.asking(this.#rows(ours))]);
    return landingPlans({ ...this.#state, lone, ready, nextTrain, asking, turn: this.kinds.turn(this.trains) });
  }

  // The pull request numbers `ready` in the order they board where more are ready than fit (landingOrder, by the tasks its
  // body names); or null where the queue numbers could not be read.
  inQueueOrder(ready) {
    const numbers = this.facts.queueNumbers(this.binding);
    return numbers && landingOrder(ready, pr => namedTasks(this.pulls.find(pull => pull.number === pr).body, { repository: this.facts.repository }), numbers);
  }

  // The step for each open train of ours that holds members of both kinds (boarded before the list, or before a member
  // changed): the ones that ask nobody wait for the owner there until the train is rebuilt without the ones that ask.
  mixedTrains() {
    if (!this.kinds.listed) return [];
    return this.trains.flatMap(train => {
      const { members, whole, asks } = this.kinds.of(train), aboard = mergeTrainMembers(this.pulls.find(pull => pull.number === train.pr).body);
      const rest = aboard.filter(pr => !members.includes(pr));
      // One that asks and is no member (a member was built on it) cannot be taken off.
      if (!asks || whole || !members.length || !rest.length || !members.every(pr => aboard.includes(pr))) return [];
      const off = named(members);
      return [`train #${train.pr} holds ${off}, which ask${members.length === 1 ? 's' : ''} the owner, beside ${named(rest)}, which ask${rest.length === 1 ? 's' : ''} nobody. So that ${named(rest)} need not wait, take ${off} out of the members in <train #${train.pr}'s manifest>, rebuild it (${rebuildLine(`<train #${train.pr}'s manifest>`, rebuildOf(train))}) and follow its steps, then run find again for ${off}`];
    });
  }

  // The first other pull request ready to land beside `number`, or null. Throws when none reads ready but
  // whether one is could not be read (its caller says to retry); the error's `pull` is the other pull request whose read failed. With `asks` given,
  // only one of that kind counts (landing-route.cjs landingPlans).
  otherReady(number, asks = null) {
    let unread = null;
    for (const pull of this.pulls) {
      if (pull.number === number || mergeTrainMembers(pull.body)) continue;
      const outcome = readFor(pull.number, () => this.ready(pull));
      if (outcome.member) { if (asks === null || this.kinds.asking([outcome.member]).has(pull.number) === asks) return pull.number; continue; }
      const why = this.unread(outcome);
      if (why) unread ??= Object.assign(new Error(`whether #${pull.number} is ready too is not known: ${why.replace(' Run it again.', '')}`), outcome.unread ? {} : { pull: this.#failedAt });
    }
    if (unread) throw unread;
    return null;
  }
}

// `maxMembers` is the train's own cap (toolkit-merge-train.cjs). Under an always-ask list the answer also says which
// ready pull requests ask the owner and why (`asks`), and which entries cover no file any more (`list_notes`).
function find(cwd, options, maxMembers) {
  const repository = governance.remoteSlug(governance.readIdentity(cwd).remote);
  if (!repository) throw new Error('this folder has no github.com repository');
  const survey = new LandingSurvey(cwd, { facts: options.live ? new LiveFacts(options.live, repository) : new GitHubFacts(repository, { batch: true }), maxMembers, registryOptions: options.registryOptions });
  const ready = [], same = new Set();
  const answer = planned(cwd, options, { repository, survey, ready, same });
  answer.next = [...answer.next, ...[...same].map(line => `${line}, then run find again`)];
  const asks = ready.filter(member => member.asks).map(member => `#${member.pr} asks the owner: ${member.asks_for.join('; ')}`);
  const empty = survey.kinds.emptyEntries();
  const notes = empty === null ? ['whether each always-ask entry still covers a file could not be read here: run git fetch origin, then find again'] : empty.map(words => `"${words}" on the always-ask list covers no file on the default branch any more, so only its words still ask: propose the list again with its paths corrected`);
  for (const { number, body } of survey.pulls.filter(pull => ready.some(member => member.pr === pull.number))) {
    const { unseen } = memberLines(body); if (unseen.length) answer.next = [...answer.next, `#${number}'s page does not show ${unseen.slice(0, 5).map(({ line, text }) => `line ${line} of its description (${JSON.stringify(text.slice(0, 60))})`).join(', ')}${unseen.length > 5 ? ` and ${unseen.length - 5} more` : ''} as text, so the train takes nothing from there. If it should count, write it on a line of its own, outside comments, code, quotes and links, then run find again`]; }
  const mixed = survey.mixedTrains();
  if (mixed.length) answer.next = [...answer.next, ...mixed];
  return { ...answer, ...(asks.length ? { asks } : {}), ...(notes.length ? { list_notes: notes } : {}) };
}
function planned(cwd, options, { repository, survey, ready, same }) {
  const { pulls } = survey;
  const skipped = [];
  const named = options.prs ? new Set(options.prs) : null;
  for (const pull of pulls) {
    if (named && !named.has(pull.number)) continue; // only the named pull requests are judged
    if (mergeTrainMembers(pull.body)) { if (named) skipped.push(`#${pull.number}: a train pull request, not a member`); continue; }
    const ejected = survey.ejection(pull);
    const outcome = ejected ? { skip: ejected } : survey.ready(pull);
    const twin = outcome.member && survey.sameCommit(pull.number);
    if (twin) same.add(twin);
    if (outcome.member && !twin) ready.push(outcome.member);
    else skipped.push(`#${pull.number}: ${twin || outcome.skip}`);
  }
  for (const number of named ? [...named].sort((a, b) => a - b) : []) {
    if (!pulls.some(pull => pull.number === number)) skipped.push(`#${number}: not an open pull request here`);
  }
  // Under an always-ask list each ready member says whether it asks the owner, and why.
  for (const [at, member] of ready.entries()) {
    const ask = survey.kinds.of(member);
    if (ask) ready[at] = { ...member, asks: ask.asks, ...(ask.asks ? { asks_for: ask.reasons } : {}) };
  }
  const all = ready.map(member => `#${member.pr}`);
  const plan = numbers => survey.plans(numbers, { nextTrain: Boolean(options.nextTrain), tips: true });
  let plans = plan(ready.map(member => member.pr));
  // More are ready than fit, so which go first counts.
  const more = plans.find(({ board, later }) => board.length && later.length), order = more && survey.inQueueOrder(ready.map(member => member.pr));
  if (order) plans = plan(order);
  const step = (plan, out) => {
    const answer = landingStep(plan, { ...options, out }, { survey, repository, ready, skipped });
    return more && !order && plan.later.length ? { ...answer, next: [...answer.next, `the queue numbers could not be read, so ${plan.board.length === 1 ? 'of those that can go first, the one with the lowest pull request number does' : `the ${plan.board.length} lowest pull request numbers go first`}`] } : answer;
  };
  if (plans.length === 1) return step(plans[0], options.out);
  // Both kinds are ready: a plan and a manifest each, the work that asks nobody first.
  if (!options.out) throw new Error('--out is required');
  const { ext, dir, name } = path.parse(options.out);
  const each = plans.map(plan => ({ plan, ...step(plan, plan.asks ? path.join(dir, `${name}.asks${ext}`) : options.out) }));
  const [silent, asking] = plans.map(plan => ready.filter(member => [...plan.board, ...plan.later].includes(member.pr)));
  return { ok: true, written: each.some(entry => entry.written), ready: all, skipped, main_ci: each[0].main_ci,
    plans: each.map(({ plan, ok, skipped: _, main_ci, next, ...rest }) => ({ kind: KIND(plan.asks), ...rest })),
    next: [`two plans: ${survey.kinds.apart(asking, silent)}`, ...each.flatMap(({ plan, next }) => next.map(line => `(${KIND(plan.asks)}) ${line}`))] };
}
const KIND = asks => (asks ? 'asks the owner' : 'asks nobody');

// What `plan` (LandingSurvey.plans) means for its ready pull requests: the manifest it writes at `options.out`, if
// any, and the next steps.
function landingStep(plan, options, { survey, repository, ready, skipped }) {
  const { branch, foreign } = survey;
  const { tip, others } = plan;
  const running = survey.mainRunning;
  const members = ready.filter(member => plan.board.includes(member.pr));
  const later = plan.later.map(pr => `#${pr}`);
  const state = running ? 'main\'s required checks are running' : 'main\'s required checks are done';
  const mainCi = running ? 'running' : 'done';
  if (plan.route === 'WAIT_FOR') {
    return { ok: true, written: false, ready: later, skipped, main_ci: mainCi, landing: `#${plan.wait_for}`,
      next: [plan.turn ? `${inTurn(plan.turn)}: ${later.join(', ')} wait${later.length === 1 ? 's' : ''} until then; run find again then`
        : foreign.has(plan.wait_for) ? `#${plan.wait_for} is another account's open train, never ours to join or stack onto: ${later.join(', ')} start${later.length === 1 ? 's' : ''} the next train once it lands or closes; run find again then`
        : `#${plan.wait_for} is landing alone (it carries its own version bump and its CI is running): ${later.join(', ')} start${later.length === 1 ? 's' : ''} the next train once it merges, closes or its checks finish; run find again then`] };
  }
  // One that would land alone is checked against the rest: the lone landing check refuses the merge and the
  // bump alike while another is ready, or while whether one is could not be read.
  let beside = plan.route === 'LAND_ALONE' ? survey.otherReady(members[0].pr, plan.asks ?? null) : null;
  const first = beside && survey.asItIs(members[0].pr);
  if (first) beside = null;
  if (!members.length || (plan.route === 'LAND_ALONE' && !beside)) {
    if (members.length && !options.live) survey.keepAlone(members[0]);
    return { ok: true, written: false, ready: members.map(member => `#${member.pr}`), skipped, main_ci: mainCi,
      next: members.length ? [`${landing.alone({ pr: members[0].pr, head: members[0].head, base: `origin/${branch}` })}: ${first ? `it holds the newest ${branch} and needs no version bump, so it goes first${later.length ? `; run find again for ${later.join(', ')} once it landed` : ''}` : 'one ready pull request makes no train while nothing is landing'}`]
        : later.length ? [`train #${tip.pr} is full: ${later.join(', ')} start${later.length === 1 ? 's' : ''} the next train behind it (find --next-train)`] : [] };
  }
  if (!options.out) throw new Error('--out is required');
  if (plan.route === 'JOIN') {
    const join = { pr: tip.pr, branch: tip.branch, head: tip.head };
    fs.writeFileSync(options.out, `${JSON.stringify({ repository, join, members }, null, 2)}\n`);
    const next = [`join ${members.map(member => `#${member.pr}`).join(', ')} to train #${tip.pr} (${tip.branch} at ${tip.head.slice(0, 12)}; ${tip.base !== branch ? 'it waits behind another train' : tip.new_head ? `${tip.new_head}, so it takes joiners` : `${state}, so it still takes joiners`}): fetch it, then ${landing.train('join', `--manifest <train #${tip.pr}'s manifest> --add ${quotedWord(options.out)}`)}; push it (no force) and its CI runs again`];
    if (others.length) next.push(`${others.map(entry => `#${entry.pr}`).join(', ')} ${others.length > 1 ? 'are' : 'is'} also open on a chain of its own: this joins the newest, #${tip.pr}`);
    if (later.length) next.push(`train #${tip.pr} is full: ${later.join(', ')} start${later.length === 1 ? 's' : ''} the next train behind it (find --next-train)`);
    return { ok: true, written: true, out: options.out, ready: members.map(member => `#${member.pr}`), skipped, main_ci: running ? 'running' : 'done', join, next };
  }
  const onto = tip ? { pr: tip.pr, branch: tip.branch, head: tip.head } : undefined;
  fs.writeFileSync(options.out, `${JSON.stringify({ repository, ...(onto ? { onto } : {}), members }, null, 2)}\n`);
  const next = [];
  if (beside) next.push(`#${beside} is ready too, so #${members[0].pr} does not land alone. To land both, run ${landing.train('find')}, alone, and follow its next step; if #${beside} is being held back, build this train, which holds only #${members[0].pr}`);
  else if (!onto && members.length === 1) next.push(`#${members[0].pr} starts a train on main: ${state}, so it does not land alone; later ready pull requests join it until they finish`);
  if (onto) {
    if (plan.turn) next.push(`${inTurn(plan.turn)}, so it takes no joiners: this starts the next train behind it`);
    else if (plan.behind) next.push(`train #${onto.pr} asks nobody and ${members.map(member => `#${member.pr}`).join(', ')} ask${members.length === 1 ? 's' : ''} the owner, so this never joins it: it starts the next train behind it`);
    else if (tip.closed && !options.nextTrain) next.push(`train #${onto.pr} had a failed boarding (its body, or a comment on it, records an ejected or conflicting member), so it takes no more joiners and lands with the rest: this starts the next train behind it`);
    else if (tip.green && !options.nextTrain) next.push(`train #${onto.pr}'s required checks are green at its head ${onto.head.slice(0, 12)} and it is next to merge, so it takes no more joiners (each join would restart its CI): this starts the next train behind it`);
    else if (!options.nextTrain) next.push(`train #${onto.pr} closed to joiners (${state}) and lands next: this starts the next train behind it`);
    next.push(`stack ${members.map(member => `#${member.pr}`).join(', ')} onto train #${onto.pr} (${onto.branch} at ${onto.head.slice(0, 12)}): fetch it, then build takes onto from this manifest`);
    if (others.length) next.push(`${others.map(entry => `#${entry.pr}`).join(', ')} ${others.length > 1 ? 'are' : 'is'} also open on a chain of its own: this train stacks onto the newest, #${onto.pr}`);
  }
  if (later.length) next.push(`board the next train with ${later.join(', ')}`);
  return { ok: true, written: true, out: options.out, ready: members.map(member => `#${member.pr}`), skipped, main_ci: running ? 'running' : 'done',
    ...(onto ? { onto } : {}), next };
}

module.exports = { VERDICT, BoardingFailures, branchTaken, carryReader, GitHubFacts, LandingSurvey, LiveFacts, find, listedFailed, liveChecks, mainRunning, missingChecks, MERGES, openForBoarding, openTrains, memberLines, plainRef, refProblem, readCommitChecks, readMergeState, readOpenPulls, replaceProblem, trainsBeside, reviewFor, stackTip, stackedOn, standingProblem, taskPageText: reviewCap.taskPageText, verdictFor };
