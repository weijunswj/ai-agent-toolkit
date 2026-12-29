'use strict';

// What a takeover inherits, read live from the evidence store: the gate chats the old controller left open
// (with the ones it assigned and never started), the build slots that are free, and the open tasks with no queue
// number or a shared one, read from the live task list so a sweep that did not run hides none. programme-takeover.cjs
// reports all three in its dry run and, read again after the claim, beside its claim line. They feed three of the nine
// steps (programme-takeover-steps.cjs); the takeover is done once every step is settled. Failures this prevents
// (seen 10 and 13 December 2026): gate chats left reporting to a chat nobody reads, launches nobody made,
// and free slots nobody filled.
//
// For each build it also says what GitHub holds (its pull request, its branch), what its last saved state shows was
// never pushed, and the one command that carries it on (LeftWork), so a takeover on another computer or account goes on
// from GitHub alone. A folder or chat still on this computer is an extra on top, never a second route. Failure this
// prevents: a new controller told only "cannot reach this chat", with a restart command its own store refused.
//
// The cost is fixed however many tasks there are: the state folder in one snapshot, the live gates' checkpoints in one
// batched read, the open pull requests, the signed-in account, the branches in one read, the comments of the pull requests
// under review in one read, and the open issues (one request per hundred). It writes nothing.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const state = require('./programme-state.cjs');
const attentionCache = require('./programme-attention-cache.cjs');
const { GATE_COMPUTER_READERS_SINCE, readersReady } = require('./programme-readers.cjs');
const { MAIN, builtByOthers } = require('./programme-jobs.cjs');
const { QueueNumberReader } = require('./programme-number.cjs');
const { NEW_WORK, dueText, problemText, startPicks } = require('./programme-queue-numbers.cjs');

const HOSTS = Object.freeze(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'repo', 'contracts', 'controller-kernel', 'gate-hosts.json'), 'utf8')).hosts);
const hostOf = host => (host && Object.hasOwn(HOSTS, host) ? HOSTS[host] : null);
const newest = times => times.filter(time => Number.isFinite(Date.parse(time || ''))).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) || null;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const refs = issues => issues.map(issue => `#${issue}`).join(', ');
const short = sha => sha.slice(0, 7);
const day = time => String(time || '').slice(0, 10) || 'date not read';
// A branch name as text: one of other than plain characters is quoted, so nothing in it reads as Toolkit's own words.
const branchText = name => (/^[\w./-]+$/.test(name) ? name : JSON.stringify(name));

// This computer, for a command that records or reads where a gate runs: { id, home, environment }. A cloud
// run, or one that brings its own GitHub (a test), has none unless it names one (`deps.here`).
function hereOf(context, deps = {}) {
  if (deps.here !== undefined) return deps.here;
  if (context.cloud || deps.originUrl) return { id: null, home: null, environment: {} };
  return { id: require('../../../repo/scripts/toolkit-computer-id.cjs').computerId(), home: os.homedir(), environment: process.env };
}

// The computer to record with a launch on `host`: { id, name? }, the name being the device name the owner
// gave this computer's controller settings. Null for a host that runs in the account, where the computer
// is not known, and until every Toolkit copy here reads the key.
function launchComputer(context, host, deps = {}) {
  if (hostOf(host)?.runs_on !== 'computer' || !readersReady(context.binding, GATE_COMPUTER_READERS_SINCE)) return null;
  const { id } = hereOf(context, deps);
  if (!id) return null;
  const name = context.settingsHome ? require('../../../repo/scripts/toolkit-controller-settings.cjs').deviceName({ ...context.settingsHome, repository: context.repository }) : null;
  return { id, ...(name ? { name } : {}) };
}

// Where the free lanes go, in pick order (state.freeLanePick, INT-TK1808-9, -10): [{ issue, pr, more, group, landing, owed }], pr
// the task's own open pull request or null, `group` its place in the pick order (programme-queue-numbers.cjs PICK_ORDER, left
// out for new work), `landing` for a finished one to land with all that can land beside it, `more` true for a task with live work, whose lane is for another
// conflict-free slice beside its running one. `owed` marks a task a start skipped with no chat to open, which goes
// first in its group; the queue number orders the rest, and no lane goes back to a home. One
// per build slot (landing-route.cjs OPEN_PR_CAP), within the size the turn-end check's cache keeps
// (programme-attention-cache.cjs LANE_PICKS; programme.cjs laneFacts). `unreadable` tasks are never picked: nothing
// says whether one is at work.
function lanePicks(parent, docs, board, unreadable = []) {
  const { OPEN_PR_CAP: slots } = require('./landing-route.cjs');
  const picks = [];
  const skip = new Set(unreadable);
  for (let row = state.lanePickRow(parent, docs, board, { skip }); row && picks.length < slots; row = state.lanePickRow(parent, docs, board, { skip })) {
    const next = row.outcome.issue;
    skip.add(next);
    const pr = docs.get(next)?.pr;
    picks.push({ issue: next, pr: row.landing?.prs[0].pr ?? (pr?.state === 'OPEN' && Number.isSafeInteger(pr.number) ? pr.number : null), more: row.more && !row.landing, ...(row.group < NEW_WORK ? { group: row.group } : {}), ...(row.landing ? { landing: row.landing } : {}), ...(row.owed ? { owed: true } : {}) });
  }
  return picks;
}

// One gate chat the old controller left, and what the new one does about it (`route`):
//   answer    its return is in, or it waits on the owner: the records say so, so nothing is asked
//   record    a review whose verdict is on the pull request and in no record: record it
//   launch    no chat is on it (no launch recorded, or its chat recorded closed): start it now
//   lost      nobody can go on in its chat (another account's on this computer, or parked where this session cannot
//             reach it): nothing is asked, it is carried on from GitHub
//   message   reachable here (this computer, or a host in the account): message it, take it over
//   ask       on another computer, or nothing says where: carried on from GitHub, unless the owner says it still runs
//   archive   finished, and reachable here: archive it and record the close
//   leave     finished, and not reachable here: archive it where it runs
//   close     finished, in a chat of another account: only its record is left to close
const ANSWERED = new Map([['SUBMITTED', 'its return is in'], ['WAITING_OWNER', 'waits on the owner']]);
class OpenGate {
  // `slice` is the task's named job the gate is on, or null for a task with none (programme-jobs.cjs).
  // `fresh` marks a plan or build that goes on with no open pull request of its job. `since` is when it was assigned.
  // `parked`: it was told to wait for its go-ahead and has saved no work since. `chat` is what the app here says of its
  // chat, { open, kept, folder }, null where nothing can say. The rest is LeftWork's: `next` the unused id that carries it on,
  // `pr` its open pull request, `first` what that needs before the command takes it, `branch` its branch on GitHub, `ended` the
  // merged or closed pull request of that branch, `left` what GitHub holds and what was cut off in words, `gives` what the
  // owner gives up by carrying it on here, `verdict` the one posted for this review, and `blocked` why no command
  // can be named: its pull request or verdict was not read, or another account opened that pull request.
  constructor({ issue, slice = null, role, assignment, kind, state: gateState, host, session = null, place, computer, seen, fresh = false, since = null, parked = false, chat = null, next = null, pr = null, first = null, branch = null, ended = null, left = null, gives = null, verdict = null, blocked = null }) {
    Object.assign(this, { issue, slice, role, assignment, kind, state: gateState, host, session, place, computer, seen, fresh, since, parked, chat, next, pr, first, branch, ended, left, gives, verdict, blocked });
    const foreign = chat?.open === false;
    this.reachable = !foreign && (place === 'here' || place === 'account');
    this.route = ANSWERED.has(gateState) ? 'answer' : kind === 'finished' ? (foreign ? 'close' : this.reachable ? 'archive' : 'leave') : verdict?.current ? 'record' : place === null || place === 'closed' ? 'launch'
      : foreign || (parked && !this.reachable) ? 'lost' : this.reachable ? 'message' : 'ask';
    // A new plan or build assigned and never started: it starts last, after every step of the takeover.
    this.last = this.route === 'launch' && place === null && fresh;
    Object.freeze(this);
  }

  // Where it runs, in words. The computer's name or id is for the controller, never for a public line.
  where() {
    const on = { here: 'this computer', account: 'your account', elsewhere: `the computer ${this.computer}`, unknown: this.computer ? `the computer ${this.computer}` : 'a computer no record names' }[this.place];
    return this.host ? `${this.host} on ${on}` : on || null;
  }

  // A few words for the public done line: no computer, no session.
  brief() {
    const words = { answer: ANSWERED.get(this.state), record: 'its verdict is posted, record it', launch: this.place === 'closed' ? 'its chat is closed' : 'never started', lost: this.parked ? 'parked, start it again' : 'its chat is lost', message: 'message it', ask: 'not reachable here', archive: 'finished, archive it', leave: 'finished, not reachable here', close: 'finished, close its record' }[this.route];
    return `#${this.issue} ${this.assignment} (${words})`;
  }

  line() {
    const status = this.kind === 'live' ? `${this.state}${this.parked ? ', parked (told to wait)' : ''}` : this.kind === 'kept' ? 'kept for fix rounds' : 'finished';
    return `#${this.issue} ${this.role} ${this.assignment}: ${status}, ${this.route === 'answer' ? ANSWERED.get(this.state) : this.route !== 'launch' ? this.where() : this.place === 'closed' ? 'its chat is recorded closed' : 'assigned, never started'}${this.seen ? `, last seen ${this.seen}` : ''}${this.left ? `; ${this.left}` : ''}`;
  }

  // What to do about it, once the claim stands: private, like the session it names. `commands` is
  // takeoverCommands' answer; `seen` whether every Toolkit copy here reads a gate marked seen.
  step(controller, commands, seen) {
    const chat = this.session ? ` (session ${this.session})` : '';
    const record = flag => commands.write(`gate-session --issue ${this.issue} --assignment ${this.assignment} ${flag}`);
    const message = `message it${chat} that ${controller} is now its controller and that it detaches itself from the old controller's chat`;
    return { answer: () => `act on it: run ${commands.read(`show --issue ${this.issue} --include-private`)}${this.reachable ? `; then ${message}` : this.answered(commands)}`,
      record: () => `its verdict is posted on PR #${this.pr} and not recorded (${this.verdict.verdict} at ${short(this.verdict.head)}, ${this.verdict.at}): run ${commands.write(`return --record ${this.verdict.id} --issue ${this.issue} --assignment ${this.assignment} --at-head ${this.verdict.head}`)}, then act on it as on any review`,
      launch: () => (this.place === 'closed' ? this.carryOn(commands, 'its chat was closed before the takeover')
        : `start it now with this same assignment, then run ${record('--host <host> --host-session <id>')}`),
      lost: () => (this.chat?.open === false ? `${this.gone()}, so it is lost: ${this.carryOn(commands)}`
        : `it was told to wait and never got its go-ahead, so it starts again: ${this.carryOn(commands, 'parked at the takeover')}`),
      message: () => `${message}${this.kind === 'live' && seen ? `; once it answers, run ${record('--seen')}` : ''}; if it cannot be opened or does not answer, it is lost: ${this.carryOn(commands)}`,
      ask: () => `unless the owner said it still runs, ${this.carryOn(commands)}`,
      archive: () => `archive its chat${chat}, then run ${record('--closed')}`,
      leave: () => `archive its chat${chat} where it runs, then run ${record('--closed')}`,
      close: () => `nothing is left to do in it, and ${this.gone()}: run ${record('--closed')}` }[this.route]();
  }

  // Why its chat cannot be opened here: the app keeps it for another account, or has no chat of that id at all.
  gone() { return this.chat.kept ? 'its chat belongs to another account of this app, which this session cannot open' : 'the app on this computer has no such chat for any account'; }

  // The one way a gate whose chat is gone goes on, for every place that prints it: a new assignment on the pull request it
  // had, the old record closed (which frees its branch on this computer), and where the new chat starts. A builder only kept
  // for fix rounds has nothing at work, so only its record is closed. Where its pull request was not read no command is
  // guessed: one without --for-pr would start a second build beside an open one.
  carryOn(commands, reason = 'its chat was lost at the takeover') {
    const close = this.host ? `run ${commands.write(`gate-session --issue ${this.issue} --assignment ${this.assignment} --closed`)}` : null;
    if (this.kind === 'kept') return `${close}; its next fix round starts a new builder`;
    if (this.blocked) return `no command yet, because ${this.blocked}`;
    const assign = `assign --issue ${this.issue}${this.slice === null ? '' : ` --slice ${this.slice}`} --role ${this.role} --assignment ${this.next}${this.role === 'G1' && this.pr !== null ? ` --for-pr ${this.pr}` : ''} --supersede --reason "${reason}"`;
    const merged = this.ended?.state === 'MERGED' && !this.ended.moved;
    const from = this.role !== 'G1' ? '' : this.pr !== null ? `, going on in PR #${this.pr}` : merged ? `, on a new branch from the default branch, which holds PR #${this.ended.number} already` : this.branch ? `, going on from branch ${branchText(this.branch)}` : '';
    const folder = this.chat?.folder ? ` in its own folder ${JSON.stringify(this.chat.folder)}, where nothing was deleted` : '';
    return [...(this.first ? [this.first] : []), `run ${commands.write(assign)}`, ...(close ? [`${close}, which ${this.role === 'G1' ? 'frees its branch' : 'closes the old record'}`] : []), `start the new chat${folder}${from}`].join('; then ');
  }

  // A gate waiting on the owner in a chat nobody here can reach: the answer goes to a new chat.
  answered(commands) {
    if (this.state !== 'WAITING_OWNER') return '';
    return `; with the owner's answer, run ${commands.write(`reopen --issue ${this.issue}${this.slice === null ? '' : ` --slice ${this.slice}`} --reason "the owner answered"`)}, then ${this.carryOn(commands)}`;
  }

  // The same gate with more known of it.
  with(more) { return new OpenGate({ ...this, ...more }); }

  // The report: every field but the session and the folder, which only the owed lines after the claim name.
  toJSON() { return { issue: this.issue, ...(this.slice === null ? {} : { slice: this.slice }), role: this.role, assignment: this.assignment, kind: this.kind, state: this.state, host: this.host, place: this.place, computer: this.computer, seen: this.seen, route: this.route, ...(this.left ? { left: this.left } : {}), ...(this.pr === null ? {} : { pr: this.pr }), ...(this.branch ? { branch: this.branch } : {}) }; }
}

// What GitHub holds of the work an old side left, in one read however many gates there are: the branches and commits the
// saved states name, and the newest branches no pull request was ever opened from, which is all that shows of a builder whose
// first turn never ended. Bounded: GitHub lists LISTED branches a read, and `loose` says when there were more.
const LISTED = 100;
const NO_PULL = Object.freeze({ pr: null, gone: false, first: null, maybe: [], others: [], taken: [], alien: null });
const AFRESH = ': run this takeover\'s dry run line again, which reads it afresh';
const SHOWN = 10;
class HeldBranches {
  #refs; #commits; #skip; #heads;
  constructor({ refs, commits, heads, skip }) { this.#refs = refs; this.#commits = commits; this.#heads = heads; this.#skip = skip; Object.freeze(this); }

  static read({ transport, repository, binding, branches, commits }) {
    const [owner, name] = repository.split('/');
    const asked = [...new Set(branches)];
    const shas = [...new Set(commits)];
    const variables = { owner, name };
    asked.forEach((branch, at) => { variables[`b${at}`] = `refs/heads/${branch}`; });
    shas.forEach((sha, at) => { variables[`c${at}`] = sha; });
    const target = 'target{oid ... on Commit{committedDate}}';
    const newestPull = 'associatedPullRequests(first:1,orderBy:{field:CREATED_AT,direction:DESC}){nodes{number state headRefOid}}';
    const wanted = [...asked.map((_, at) => `r${at}:ref(qualifiedName:$b${at}){${target} ${newestPull}}`), ...shas.map((_, at) => `k${at}:object(oid:$c${at}){oid}`)].join(' ');
    const given = [...asked.map((_, at) => `,$b${at}:String!`), ...shas.map((_, at) => `,$c${at}:GitObjectID!`)].join('');
    const response = transport.request('POST', 'graphql', { variables, query: `query takeoverBranches($owner:String!,$name:String!${given}){repository(owner:$owner,name:$name){defaultBranchRef{name} heads:refs(refPrefix:"refs/heads/",first:${LISTED}){totalCount nodes{name ${target} associatedPullRequests(first:1){totalCount}}} ${wanted}}}` });
    const repo = response.json?.data?.repository;
    if (response.status !== 200 || response.json?.errors?.length || !Array.isArray(repo?.heads?.nodes) || !repo.defaultBranchRef?.name) throw new state.ProgrammeError('BRANCHES_UNREAD', `Reading the branches of ${repository} failed (HTTP ${response.status}).`);
    const tip = ref => (ref?.target?.oid ? { head: ref.target.oid, at: ref.target.committedDate || null, pull: ref.associatedPullRequests?.nodes?.[0] ?? null } : null);
    return new HeldBranches({ refs: new Map(asked.map((branch, at) => [branch, tip(repo[`r${at}`])])), commits: new Set(shas.filter((_, at) => repo[`k${at}`]?.oid)),
      heads: { total: repo.heads.totalCount, nodes: repo.heads.nodes.map(node => ({ branch: node.name, ...tip(node), prs: node.associatedPullRequests?.totalCount ?? null })) },
      skip: new Set([repo.defaultBranchRef.name, state.STATE_BRANCH, binding.state?.branch].filter(Boolean)) });
  }

  // The branch as GitHub holds it: { head, at, pull }, `pull` the newest pull request opened from it ({ number, state,
  // headRefOid }) or null; null when it has none of that name.
  at(branch) { return this.#refs.get(branch) ?? null; }
  has(commit) { return this.#commits.has(commit); }
  isBase(branch) { return this.#skip.has(branch); }

  // The branches no pull request was ever opened from, less those in `named`, newest first.
  loose(named) {
    const found = this.#heads.nodes.filter(node => !node.prs && !this.#skip.has(node.branch) && !named.has(node.branch)).sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0));
    return { branches: found.slice(0, SHOWN).map(({ branch, head, at }) => ({ branch, head, at })), older: Math.max(0, found.length - SHOWN), listed: this.#heads.nodes.length, total: this.#heads.total };
  }
}

// What each live gate left and how it goes on. `pulls` is { open, account } or null with `unread.pulls`; `held` is
// HeldBranches or null with `unread.branches`; `saved` the checkpoint each newest journal holds; `epoch` the one the new
// controller holds, which its ids carry.
class LeftWork {
  // The ids given out, as <issue>:<id>: two jobs of a task never share one.
  #given = new Set();
  #at;
  #claims;
  constructor({ docs, repository, pulls, held, saved, times, unread, epoch }) {
    // `naming`: every open pull request that names a task, whoever opened it.
    this.#at = { docs, repository, pulls, held, saved, times, unread, epoch, open: new Map((pulls?.open || []).map(pr => [pr.number, pr])), naming: state.referencedIssues(pulls?.open || [], { repository }),
      madeByOthers: builtByOthers(new Map([...docs].filter(([, doc]) => doc).map(([issue, doc]) => [issue, state.jobsOf(doc)]))) };
    this.#claims = this.#claimed();
    Object.freeze(this);
  }

  #journal(gate) {
    const key = `${gate.issue}:${gate.assignment}`;
    const point = this.#at.saved.get(key);
    return point && this.#at.times.get(key) ? { ...point, at: this.#at.times.get(key) } : null;
  }
  // The branch its saved state names, never the default branch: a chat's folder may sit on that before its work starts.
  #branchOf(gate) { const name = this.#journal(gate)?.branch; return name && !this.#at.held?.isBase(name) ? name : null; }

  #here(number) { return String(this.#at.open.get(number)?.head_repo || '').toLowerCase() === this.#at.repository.toLowerCase(); }

  // What the records say of job `name`'s build and its pull requests (landing-route.cjs buildOf, the build count's reader).
  #buildOf(issue, name) {
    const jobs = state.jobsOf(this.#at.docs.get(issue));
    return require('./landing-route.cjs').buildOf(issue, jobs.view(name), this.#at.madeByOthers(issue, name), jobs.worked(name).build);
  }

  // The open pull requests on the branch a builder's saved state names. A saved head counts only where no branch was saved:
  // two builds that have not committed yet share one.
  #onBranch(gate) {
    const saved = this.#journal(gate);
    if (gate.role !== 'G1' || !saved) return [];
    const branch = this.#branchOf(gate);
    return [...this.#at.open.values()].filter(pr => this.#here(pr.number) && (branch === null ? Boolean(saved.head) && pr.head_sha === saved.head : pr.branch === branch)).map(pr => pr.number);
  }

  // What each live gate holds of the open pull requests: [{ issue, name, works, tracks }], `works` those its records or its
  // saved branch say it builds, `tracks` the one its task tracks.
  #claimed() {
    return [...this.#at.docs].filter(([, doc]) => doc).flatMap(([issue, doc]) => state.jobsOf(doc).live().map(({ name, doc: { gate } }) => {
      const { fix, pr } = this.#buildOf(issue, name);
      const { id: assignment, role } = gate.assignment || {};
      return { issue, name, works: new Set([...(role === 'G1' && fix ? [fix] : []), ...this.#onBranch({ issue, assignment, role })]), tracks: pr };
    }));
  }
  #worksOn(number, { issue, name }) { return this.#claims.find(claim => (claim.issue !== issue || claim.name !== name) && claim.works.has(number)) ?? null; }
  #tracks(number, { issue }) { return this.#claims.find(claim => claim.issue !== issue && claim.tracks === number) ?? null; }

  // The gate's open pull request, only where the records or its saved branch say it is this gate's: one that merely names the
  // task may be another task's build. From the build count's rule (landing-route.cjs ownPrs), narrowed, the surest first:
  // the one its records say it works on, the one on its branch, then the one its task tracks, where no other job of the task
  // runs and no branch of its own is on GitHub. One that another live gate works on or saved the branch of is never
  // offered, nor one only tracked here that another live gate tracks too. A review takes only the one its task's build
  // returned on, else the one its task tracks, open or not (`gone`: no longer open).
  //   first   what `assign --for-pr` needs before (the pull request must name the task)
  //   maybe   those open for the task that nothing shows are this gate's
  //   taken   [{ number, by }] those that name the task and are another build's
  //   others  those this account may not act on, and `alien` the one of them that is this build's
  pullOf(gate) {
    const { docs, pulls, open } = this.#at;
    const jobs = state.jobsOf(docs.get(gate.issue));
    const self = { issue: gate.issue, name: gate.slice ?? MAIN };
    const build = this.#buildOf(self.issue, self.name);
    const free = number => this.#here(number) && jobs.holderOf(number, self.name) === null;
    const usable = number => pulls.account.leftAlone(open.get(number)) === null;
    const listed = [...new Set([build.pr, ...(this.#at.naming.get(gate.issue) || [])])].filter(free);
    const reviewed = gate.role === 'G2' ? this.#reviewed(self, build, jobs) : null;
    const pick = gate.role !== 'G2' ? this.#ownOf(gate, self, build, jobs, free) : reviewed !== null && this.#worksOn(reviewed, self) ? null : reviewed;
    if (pick !== null && !open.has(pick)) return { ...NO_PULL, pr: pick, gone: true };
    const taken = listed.filter(number => number !== pick).map(number => ({ number, by: this.#worksOn(number, self) ?? this.#tracks(number, self) ?? ((build.others || []).includes(number) ? {} : null) })).filter(entry => entry.by);
    const rest = listed.filter(number => number !== pick && !taken.some(entry => entry.number === number));
    const others = rest.filter(number => !usable(number));
    if (pick === null) return { ...NO_PULL, maybe: rest.filter(usable), others, taken };
    if (!usable(pick)) return gate.role === 'G2' ? { ...NO_PULL, others: [pick, ...others], taken } : { ...NO_PULL, maybe: rest.filter(usable), others, taken, alien: pick };
    return { ...NO_PULL, pr: pick, first: gate.role === 'G2' || listed.includes(pick) ? null : `add "Refs #${gate.issue}" to the text of PR #${pick}, which does not name its task` };
  }

  #ownOf(gate, self, build, jobs, free) {
    const { open, held } = this.#at;
    // Another builder's pull request (one it returned on) is not this one's because a folder still sat on its branch.
    const at = this.#onBranch(gate).filter(number => free(number) && !(build.others || []).includes(number));
    const sure = build.fix !== null && free(build.fix) ? build.fix : at.length === 1 ? at[0] : null;
    const branch = this.#branchOf(gate);
    const tracked = jobs.live().length < 2 && (branch === null || (held && !held.at(branch))) && !this.#tracks(build.pr, self) ? build.pr : null;
    const own = require('./landing-route.cjs').ownPrs({ ...build, fix: sure }, [...new Set([sure, tracked])].filter(number => number !== null && free(number)).map(number => open.get(number)));
    return [sure, tracked].find(number => own.includes(number) && !this.#worksOn(number, self)) ?? null;
  }

  #reviewed(self, build, jobs) {
    if (build.fix !== null) return build.fix;
    const { built, build: last } = jobs.worked(self.name);
    const { open } = this.#at;
    // A return at a head no pull request is on record for: the open one at that head.
    if (last?.head) { const at = [...open.values()].filter(pr => this.#here(pr.number) && pr.head_sha === last.head); if (at.length === 1) return at[0].number; }
    if (built.size && !last?.head) return built.has(build.pr) ? build.pr : [...built].at(-1);
    return build.pr === null || this.#tracks(build.pr, self) || (build.others || []).includes(build.pr) ? null : build.pr;
  }

  // An assignment id its task never used, from the old one and the epoch, so the card before the claim and the owed line
  // after it name the same.
  #nextId(gate) {
    const jobs = state.jobsOf(this.#at.docs.get(gate.issue));
    const base = gate.assignment.replace(/-e\d+(?:-\d+)?$/, '');
    for (let turn = 1; ; turn += 1) {
      const end = `-e${this.#at.epoch}${turn === 1 ? '' : `-${turn}`}`;
      const id = `${base.slice(0, 60 - end.length)}${end}`;
      if (jobs.ofAssignment(id) === null && !this.#given.has(`${gate.issue}:${id}`)) { this.#given.add(`${gate.issue}:${id}`); return id; }
    }
  }

  // The gate with all of it. `verdicts` maps a pull request under review to { comments, head }, or is null with
  // `unread.verdicts`.
  onto(gate, verdicts) {
    if (gate.kind !== 'live') return gate;
    // Only a branch GitHub holds is one to go on from.
    const own = gate.role === 'G1' ? this.#branchOf(gate) : null;
    const tip = own === null ? null : this.#at.held?.at(own) ?? null;
    const branch = tip ? own : null;
    const ended = ['MERGED', 'CLOSED'].includes(tip?.pull?.state) ? { number: tip.pull.number, state: tip.pull.state, moved: tip.pull.headRefOid !== tip.head } : null;
    if (!this.#at.pulls && gate.role !== 'G0') return gate.with({ next: this.#nextId(gate), branch, ended, ...this.#words(gate, null), blocked: `the open pull requests were not read (${this.#at.unread.pulls})${AFRESH}` });
    const found = gate.role === 'G0' ? NO_PULL : this.pullOf(gate);
    const review = gate.role !== 'G2' || found.pr === null ? {} : this.#verdictOf(gate, found.pr, verdicts);
    const alien = found.alien === null ? null : `PR #${found.alien} is its pull request and this session may not act on it: ${this.#leftAlone(found.alien)}`;
    return gate.with({ next: this.#nextId(gate), branch, ended, pr: found.pr, first: found.first, ...this.#words(gate, found, review), blocked: alien ?? review.unread ?? null, verdict: review.verdict ?? null });
  }

  // Why this session may not act on pull request `number`, in the shared words for it.
  #leftAlone(number) { return this.#at.pulls.account.leftAlone(this.#at.open.get(number)); }

  // The verdict posted for this review: first written since it was assigned, by an account whose verdicts count. An earlier
  // review's stays that review's however late it was edited. `current` when it is for the head the pull request has now; an
  // older one is said, and the review starts again.
  #verdictOf(gate, number, verdicts) {
    if (!verdicts) return { unread: `whether its verdict is posted on PR #${number} was not read (${this.#at.unread.verdicts})${AFRESH}` };
    const { verdictFor, newestVerdict } = require('./g2-verdict.cjs');
    const { comments, head } = verdicts.get(number);
    const since = comments.filter(comment => Date.parse(comment.created_at) >= Date.parse(gate.since));
    const now = verdictFor(since, head);
    if (now) {
      const returns = new Set(state.jobsOf(this.#at.docs.get(gate.issue)).views().flatMap(({ doc }) => doc.gate?.returns || []).map(entry => entry.return_id));
      let turn = 1;
      while (returns.has(`${gate.assignment}-r${turn}`)) turn += 1;
      return { verdict: { verdict: now.verdict, head, at: now.at, current: true, id: `${gate.assignment}-r${turn}` } };
    }
    const older = newestVerdict(since);
    return older ? { verdict: { ...older, current: false } } : {};
  }

  // What GitHub holds and what was cut off, in words. GitHub's own head comes first, and the saved state always with its
  // time, since it is only as new as that. A read that failed is said, and nothing here ever says that all is well.
  // Returns { left, gives }, the second what a yes to carrying it on here gives up.
  #words(gate, found, { verdict = null } = {}) {
    const others = [...(found?.taken || []).map(({ number, by }) => `PR #${number} names this task too and is not offered: ${by.issue ? `#${by.issue}${by.name === MAIN ? '' : ` (${by.name})`} is at work with it` : 'another build made it'}`),
      ...(found?.others || []).map(number => `PR #${number} names this task too and may be its: ${this.#leftAlone(number)}`)];
    if (gate.role === 'G2') {
      if (found === null) return { left: null, gives: null };
      const said = !verdict ? [] : [verdict.current ? `verdict posted (${verdict.verdict})` : `its verdict (${verdict.verdict}) is for ${short(verdict.head)}, and the pull request has moved on since`];
      const unsure = found.maybe.length ? [`${found.maybe.map(number => `PR #${number}`).join(', ')} ${found.maybe.length === 1 ? 'names' : 'name'} this task, and nothing shows it is the one`] : [];
      return { left: [found.pr === null ? 'no pull request is on record as the one it reviews' : `it reviews PR #${found.pr}${found.gone ? ', which is no longer open' : ''}`, ...unsure, ...others, ...said].join('; '), gives: null };
    }
    const { said: cut, gives } = this.#cutOff(gate, found);
    if (gate.role === 'G0') return { left: cut, gives };
    const some = [...(found?.maybe.length ? [`${found.maybe.map(number => `PR #${number}`).join(', ')} ${found.maybe.length === 1 ? 'is open for this task, and nothing shows it is' : 'are open for this task, and nothing shows which is'} this build's: if one is, add --for-pr <its number> to the command`] : []), ...others];
    return { left: [this.#onGitHub(gate, found), ...some, cut].join('; '), gives };
  }

  #onGitHub(gate, found) {
    const { held, open, unread } = this.#at;
    if (found === null) return 'its pull request was not read';
    if ((found.pr ?? found.alien) !== null) { const pr = open.get(found.pr ?? found.alien); return `GitHub holds PR #${pr.number} (branch ${branchText(pr.branch)} at ${short(pr.head_sha)})`; }
    const branch = this.#branchOf(gate);
    if (!branch) return 'no branch of its own is on record: look for it among the branches with no pull request';
    if (!held) return `whether GitHub holds branch ${branchText(branch)} was not read (${unread.branches})`;
    const tip = held.at(branch);
    const { number, state: now } = tip?.pull ?? {};
    const own = !number ? 'with no pull request of its own' : now === 'MERGED' ? `whose PR #${number} was merged${tip.pull.headRefOid === tip.head ? '' : ', with commits after it'}` : now === 'CLOSED' ? `whose PR #${number} was closed without merging` : `whose PR #${number} is open`;
    return tip ? `GitHub holds branch ${branchText(branch)} at ${short(tip.head)} (${day(tip.at)}), ${own}` : `GitHub holds no branch ${branchText(branch)}: work pushed under another name is among the branches with no pull request`;
  }

  // { said, gives }: what was cut off, in words for the report and, for the owner's question, what a yes gives up.
  #cutOff(gate, found) {
    const { held, open, unread } = this.#at;
    const saved = this.#journal(gate);
    const build = gate.role === 'G1';
    const both = (said, gives) => ({ said, gives });
    if (!saved) return build ? both('no saved state is on record, so what was cut off is not known', 'what it had not pushed, which no record shows') : both(null, null);
    if (!saved.head) return build ? both(`its last saved state (${saved.at}) names no commit, so what was cut off is not known`, 'what it had not pushed, which no record shows') : both(null, null);
    if (!held) return both(`its last saved state (${saved.at}) is at ${short(saved.head)}; whether GitHub holds that was not read (${unread.branches})`, `what it had not pushed: whether GitHub holds ${short(saved.head)} was not read`);
    const lost = what => (gate.place === 'here' ? `Not on GitHub: ${what} only on this computer at ${saved.at}` : `Cut off: ${what} only on ${gate.where() || 'the old side'} at ${saved.at}`);
    // null: the read of its folder failed there, which is never "no changed files".
    const files = typeof saved.dirty === 'boolean' ? null : `whether it had changed files at ${saved.at} was not read`;
    if (!held.has(saved.head)) {
      const commits = Number.isInteger(saved.ahead) && saved.ahead > 0 ? `up to ${plural(saved.ahead, 'commit')}` : 'its newest commits';
      const what = `${commits} (${short(saved.head)})${saved.dirty ? ' and changed files' : ''}`;
      return both([lost(`${what} ${saved.ahead === 1 && !saved.dirty ? 'was' : 'were'}`), ...(files ? [files] : [])].join('; '), `${what}${files ? ' and any changed files' : ''}`);
    }
    const tip = open.get(found?.pr ?? found?.alien)?.head_sha ?? held.at(saved.branch)?.head;
    if (saved.dirty) return both(`${lost('changed files were')}${tip && tip !== saved.head ? ', unless pushed since: its branch has moved on' : ''}`, 'changed files');
    if (files) return both(files, 'any changed files');
    return build ? both(`its last saved state (${saved.at}) is on GitHub; what it did after that is not on record`, `what it did after ${saved.at}`) : both(null, null);
  }
}

class TakeoverWork {
  // `here` is hereOf's answer; `records` this computer's own gate session records (readGateSessions), which
  // say what was launched from here when a document names no computer. `lanes` is the live-lane setting. `chats` says
  // whether this session's app can open a chat kept here (programme-chat-signs.cjs reach), null where nothing can.
  constructor({ store, transport, repository, binding, now, here = { id: null }, records = [], chats = null }) {
    Object.assign(this, { store, transport, repository, binding, now, here, records: records || [], chats });
  }

  // { gates, slots, unreadable } as the records stand now; `unread` holds the reason for each of the two
  // that could not be read, else null, and `unreadable` the tasks whose document could not. A read that
  // fails never stops a takeover, and never reads as "none" or "free": it is said, and the controller reads it again.
  // `epoch` is the one the new controller holds, or is about to.
  read(parent, { lanes = null, epoch = parent.fence.epoch } = {}) {
    // `numbers`: the live open tasks with no queue number or a shared one (numberProblems), null when there are none.
    // `merges`: the tasks whose merge is due ({ issue, pr }), which no build slot names; null when they were not read.
    // `loose`: the branches on GitHub with no pull request and no gate's record (HeldBranches), null when not read.
    // `rows`: the open rows with no check on record, as lines, from the parent document alone (programme-row-checks.cjs).
    const work = { unread: { gates: null, slots: null, numbers: null, branches: null }, unreadable: [], gates: [], slots: null, numbers: null, merges: null, loose: null,
      rows: require('./programme-row-checks.cjs').takeoverLines(parent, this.binding, require('../../../repo/scripts/toolkit-user-state.cjs').programmeCommand('row-write')) };
    try { work.numbers = new QueueNumberReader(this).read(parent).problems; }
    catch (error) { if (!error.code) throw error; work.unread.numbers = error.code; }
    const reader = new state.BoardFactsReader({ store: this.store, now: this.now });
    let docs;
    let board;
    try {
      const snapshot = this.store.readSnapshot();
      const children = require('./programme-handover.cjs').readChildren(parent.outcomes, issue => this.store.snapshotDoc(snapshot, 'child', issue).doc);
      docs = children.docs;
      work.unreadable = children.unreadable.map(entry => entry.issue);
      board = reader.facts(parent, docs);
    } catch (error) {
      if (!error.code) throw error;
      return { ...work, unread: { ...work.unread, gates: error.code, slots: error.code, branches: error.code } };
    }
    let pulls = null;
    try { pulls = this.pulls(); }
    catch (error) { if (!error.code) throw error; work.unread.slots = error.code; }
    Object.assign(work, this.left(this.openGates(parent, docs, reader.times), { docs, pulls, reader, epoch, unread: work.unread }));
    work.merges = state.laneChores(parent, docs, board, { limit: Infinity }).items.filter(chore => chore.kind === 'merge').map(({ issue }) => ({ issue, pr: docs.get(issue)?.pr?.number ?? null }));
    if (pulls) work.slots = this.slots(parent, docs, board, lanes, work.unreadable, pulls);
    return work;
  }

  // The open pull requests and the account this runs as, for the build slots and for each gate's own.
  pulls() {
    const graph = new state.ProgrammeGraphReader({ transport: this.transport, repository: this.repository });
    return { graph, open: graph.graphPullRequests('open', () => {}).filter(pr => pr.state === 'OPEN'), account: graph.ownAccount() };
  }

  // { gates, loose }: the gates with what each left (LeftWork), and the branches no record names.
  left(gates, { docs, pulls, reader, epoch, unread }) {
    const points = [...reader.saved.values()].filter(Boolean);
    let held = null;
    try { held = HeldBranches.read({ transport: this.transport, repository: this.repository, binding: this.binding, branches: points.map(point => point.branch).filter(Boolean), commits: points.map(point => point.head).filter(Boolean) }); }
    catch (error) { if (!error.code) throw error; unread.branches = error.code; }
    const why = { pulls: unread.slots, branches: unread.branches, verdicts: null };
    const work = new LeftWork({ docs, repository: this.repository, pulls, held, saved: reader.saved, times: reader.times, unread: why, epoch });
    const reviewed = pulls ? gates.filter(gate => gate.role === 'G2' && gate.kind === 'live').map(gate => work.pullOf(gate).pr).filter(Boolean) : [];
    let verdicts = new Map();
    if (reviewed.length) {
      try { verdicts = new Map([...pulls.graph.boardingFacts(reviewed, { whole: false }).pulls].map(([number, { comments, head }]) => [number, { comments: pulls.account.ownComments(comments), head }])); }
      catch (error) { if (!error.code) throw error; verdicts = null; why.verdicts = error.code; }
    }
    const all = gates.map(gate => work.onto(gate, verdicts));
    // Only a branch a build's own line names is left out: one a reviewer's folder sat on may be nobody's.
    return { gates: all, loose: held && held.loose(new Set(all.map(gate => gate.branch).filter(Boolean))) };
  }

  // ---- the gate chats ------------------------------------------------------------------------

  // `times` holds the newest checkpoint of each live assignment (BoardFactsReader).
  openGates(parent, docs, times) {
    const sessions = doc => (Array.isArray(doc?.private?.gate_sessions) ? doc.private.gate_sessions : []);
    const names = new Map([...docs.values()].flatMap(sessions).filter(entry => entry.computer?.name).map(entry => [entry.computer.id, entry.computer.name]));
    const rows = [];
    for (const [outcome, task, name, doc] of parent.outcomes.flatMap(outcome => state.jobsOf(docs.get(outcome.issue)).views().map(job => [outcome, docs.get(outcome.issue), job.name, job.doc]))) {
      if (!doc) continue;
      const slice = state.jobsOf(task).named ? name : null;
      const isNew = (role, assignment) => role === 'G0' || (role === 'G1' && !state.jobsOf(task).goesOnWith(assignment));
      const gate = doc.gate || {};
      const live = !state.isFinished(outcome, doc) && state.LIVE_GATE_STATES.includes(gate.state) ? gate.assignment?.id || null : null;
      // A chat with one assignment due has no live work, so its every other one is finished too, not kept.
      const due = new Set(state.closeDueOf(task).map(item => item.entry.session || item.entry));
      const open = sessions(doc).filter(entry => !entry.closed_at);
      const add = (entry, kind, journal = null) => rows.push(new OpenGate({ issue: outcome.issue, slice, role: entry.role, assignment: entry.assignment, kind, state: kind === 'live' ? gate.state : null,
        host: entry.host || null, session: entry.session || null, ...this.place(outcome.issue, entry, names, Boolean(journal) || gate.state !== 'ASSIGNED'), seen: newest([entry.seen_at, journal, ...(entry.host ? [entry.at] : [])]), fresh: isNew(entry.role, entry.assignment), since: entry.at || null,
        parked: kind === 'live' && entry.stopped?.why === 'parked' && !(Date.parse(journal) > Date.parse(entry.stopped.at)), chat: this.chatOf(outcome.issue, entry, names) }));
      for (const entry of open) {
        if (entry.assignment === live) add(entry, 'live', times.get(`${outcome.issue}:${live}`));
        // A run that ended with its process, or an old assignment no launch was recorded for, has no chat.
        else if (entry.host && !hostOf(entry.host)?.ends_with_run) add(entry, due.has(entry.session || entry) ? 'finished' : 'kept');
      }
      // A live gate with no open entry: one an older Toolkit issued, or whose chat was closed while it ran.
      // Nothing says whether the first was ever started, so it is never called unstarted.
      if (live && ['ASSIGNED', 'ACTIVE'].includes(gate.state) && !open.some(entry => entry.assignment === live)) {
        const journal = times.get(`${outcome.issue}:${live}`) || null;
        const place = sessions(doc).some(entry => entry.assignment === live) ? 'closed' : 'unknown';
        rows.push(new OpenGate({ issue: outcome.issue, slice, role: gate.role, assignment: live, kind: 'live', state: gate.state, host: null, place, computer: null, seen: journal, since: sessions(doc).find(entry => entry.assignment === live)?.at || null }));
      }
    }
    return rows.sort((a, b) => a.issue - b.issue);
  }

  // What this session's app says of a chat kept on this computer: { open, folder }, or null where nothing can say.
  chatOf(issue, entry, names) {
    return this.chats && entry.session && this.place(issue, entry, names, true).place === 'here' ? this.chats.reach(entry) : null;
  }

  // { place, computer }: 'here', 'account', 'elsewhere', 'unknown', or null for a gate never started.
  place(issue, entry, names, started) {
    if (!entry.host) return { place: started ? 'unknown' : null, computer: null };
    if (hostOf(entry.host)?.runs_on === 'account') return { place: 'account', computer: null };
    const named = entry.computer ? names.get(entry.computer.id) || entry.computer.id : null;
    if (named && this.here.id) return entry.computer.id === this.here.id ? { place: 'here', computer: null } : { place: 'elsewhere', computer: named };
    const own = this.records.some(record => record.issue === issue && record.assignment === entry.assignment && record.host === entry.host && !record.closed);
    return own ? { place: 'here', computer: null } : { place: 'unknown', computer: named };
  }

  // ---- the build slots -----------------------------------------------------------------------

  // The open task work against the cap, as `assign` counts it (buildLoad), and what to start in the free
  // slots. A task whose own open pull request is not a draft is named to land, never to start. A task whose
  // document could not be read may be building, so it counts as in use, in slots and lanes alike.
  slots(parent, docs, board, lanes, unreadable, { open, account }) {
    const { OPEN_PR_CAP: cap } = require('./landing-route.cjs');
    const { recordedOn } = require('./own-account.cjs');
    const { builds } = state.buildTasks(docs);
    const load = state.buildLoad({ open, builds, blocked: state.blockedTasks(parent, docs), repository: this.repository, account });
    const inUse = load.count + unreadable.length;
    const free = Math.max(0, cap - inUse);
    const lanesUsed = state.lanesInUse(parent, docs, board) + unreadable.length;
    const lanesFree = Number.isInteger(lanes) ? Math.max(0, lanes - lanesUsed) : null;
    // A task's own pull request: the one its record tracks, or one that claims the task and no pass has
    // recorded yet. Another account's pull request claims none (own-account.cjs).
    const ready = new Set(open.filter(pr => !pr.draft).map(pr => pr.number));
    const claims = state.referencedIssues(open, { repository: this.repository, account, recorded: recordedOn(issue => docs.get(issue)) });
    // A task with live work keeps its place for another conflict-free slice; its own pull request is its running cycle, never one to land first.
    const picks = lanePicks(parent, docs, board, unreadable).map(({ issue, pr, more, landing }) => ({ issue, more, landing, pr: landing ? pr : more ? null : [pr, ...(claims.get(issue) || [])].find(number => ready.has(number)) || null }));
    const chosen = startPicks(picks.filter(pick => !pick.pr), { lanesFree: lanesFree ?? Infinity, limit: free });
    return { cap, in_use: inUse, waits: load.waits, unreadable, account_unread: !account.known, free, lanes_free: lanesFree, start: chosen.map(pick => pick.issue), more: chosen.filter(pick => pick.more).map(pick => pick.issue),
      land: picks.filter(pick => pick.pr).flatMap(({ issue, pr, landing }) => landing?.prs ?? [{ issue, pr }]).slice(0, cap) };
  }
}

// The slots in one line for the report and the done line. `lanes` false leaves the count of free lanes out: with nothing
// at work it is the owner's own lane number.
function slotsLine({ slots, unread }, { lanes = true } = {}) {
  if (!slots) return `build slots: not read (${unread.slots})`;
  const notes = [...(slots.unreadable.length ? [`${refs(slots.unreadable)} not read, counted as in use`] : []), ...(slots.account_unread ? ['your GitHub login was not read, so every open pull request counts'] : [])];
  const used = `build slots: ${slots.in_use} of ${slots.cap} in use${notes.length ? ` (${notes.join('; ')})` : ''}${require('./landing-route.cjs').waitsNote(slots)}`;
  if (!slots.free) return used;
  const short = slots.lanes_free !== null && slots.lanes_free < slots.free ? (lanes ? ` (${plural(slots.lanes_free, 'live lane')} free)` : ' (fewer live lanes are free)') : '';
  return `${used}, ${slots.free} free${short}: ${slots.start.length ? `${fillText(slots)} can start once every step of the takeover is settled` : 'no task with a queue number can start'}`;
}

// The starts in queue order, each run of tasks with live work marked once as lanes for another conflict-free slice
// beside their running ones (INT-TK1808-9): "#a, #b (each at work: another conflict-free slice beside its running one,
// as many as it has), then #c, #d". With no task at work it is the plain list "#c, #d".
function fillText({ start, more = [] }) {
  const runs = [];
  for (const issue of start) {
    const atWork = more.includes(issue);
    if (runs.at(-1)?.atWork === atWork) runs.at(-1).issues.push(issue);
    else runs.push({ atWork, issues: [issue] });
  }
  return runs.map(({ atWork, issues }) => `${refs(issues)}${atWork ? ` (${issues.length === 1 ? 'at work' : 'each at work'}: another conflict-free slice beside its running one, as many as it has)` : ''}`).join(', then ');
}

// The open gate chats in one line for the done line: "none" only when every document was read.
function gatesLine({ gates, unread, unreadable }) {
  if (unread.gates) return `open gate chats: not read (${unread.gates})`;
  return `open gate chats: ${[...unreadable.map(issue => `#${issue} (not read)`), ...gates.map(gate => gate.brief())].join(', ') || 'none'}`;
}

// The branches no pull request and no gate's record is on, for the report and the owed lines: [] when GitHub showed none.
function looseLines({ loose, unread }) {
  if (!loose) return [`Branches on GitHub with no pull request: not read (${unread.branches}): run this takeover's dry run line again, which reads them afresh`];
  const { branches, older, listed, total } = loose;
  const more = [...(older ? [`${older} older not listed`] : []), ...(listed < total ? [`GitHub listed ${listed} of ${total} branches, so one may be missing here`] : [])];
  if (!branches.length && !more.length) return [];
  const said = branches.map(({ branch, head, at }) => `${branchText(branch)} at ${short(head)} (${day(at)})`).join(', ') || 'none among those read';
  return [`Branches on GitHub with no pull request and in no gate's record, newest first (one may be a build whose first turn never ended): ${[said, ...more].join('; ')}`];
}
const MERGE_OKS = 'A merge OK the owner gave in the old controller\'s chat does not carry over: ask again at each merge';

// The queue numbers in one line for the report and the done line.
function numbersLine({ numbers, unread }) {
  if (unread.numbers) return `queue numbers: not read (${unread.numbers})`;
  return `queue numbers: ${numbers ? problemText(numbers) : 'every open task has its own'}`;
}

// The pull requests ready to merge: every task whose merge is due, then those a free slot found open and ready.
function readyMerges({ merges, slots }) {
  const due = (merges || []).map(entry => ({ ...entry, due: true }));
  return [...due, ...(slots?.land || []).filter(pick => !due.some(entry => entry.issue === pick.issue)).map(pick => ({ ...pick, due: false }))];
}
const mergeLine = ({ issue, pr, due }) => `#${issue}: ${due ? `its merge${pr ? ` of PR #${pr}` : ''} is due: give it its landing step or its named wait.` : `its PR #${pr} is open: land it or give it its next gate before a new build.`}`;

// The new plans and builds, which start only after the takeover's last step: those assigned and never started, then the
// free slots' next tasks.
function lastLine(gates, slots, commands) {
  const parts = [...gates.map(gate => `#${gate.issue} ${gate.role} ${gate.assignment}, assigned and never started: start it with this same assignment, then run ${commands.write(`gate-session --issue ${gate.issue} --assignment ${gate.assignment} --host <host> --host-session <id>`)}`),
    ...(slots?.start.length ? [`start ${fillText(slots)}: ${plural(slots.free, 'build slot')} free`] : [])];
  return parts.length ? [`Last, once every step is settled: ${parts.join('; ')}.`] : [];
}

// The steps of a takeover (programme-takeover-steps.cjs) whose work this read shows to be none: never one it could not read.
function emptySteps(work) {
  const read = !work.unread.gates && !work.unreadable.length;
  return [...(read && !work.gates.some(gate => !gate.last) ? ['gates'] : []), ...(read && !work.unread.slots && work.merges && !readyMerges(work).length ? ['land'] : [])];
}

// What the records say is owed as soon as the claim stands, one line each, in the order of the takeover's steps; `table`
// holds the governance table's rows for the controller. A takeover's dry run lists nothing once the claim stands, so what
// was not read names the commands that still show it.
function owedLines(work, { controller, commands, seen, table = [] }) {
  const last = work.gates.filter(gate => gate.last);
  return [...(work.unread.numbers ? [`The live task list was not read (${work.unread.numbers}), so the queue numbers stay open until it shows every open task with its own: run ${commands.read('number --check')}`] : []),
    ...(work.numbers ? [`Every open task needs its own queue number: ${dueText(work.numbers, commands.write)}`] : []),
    ...(work.unread.gates ? [`The old controller's open gates were not read (${work.unread.gates}): before any new start, run ${commands.read('status --open')}, and for each task with a gate ${commands.read('show --issue <n> --include-private')}`] : []),
    ...work.unreadable.map(issue => `#${issue}: its task document could not be read, so its gate is not listed and nothing is started on it: run ${commands.read(`show --issue ${issue} --include-private`)}`),
    ...work.gates.filter(gate => !gate.last).map(gate => `${gate.line()}: ${gate.step(controller, commands, seen)}`),
    ...(work.unread.gates ? [] : looseLines(work)),
    MERGE_OKS,
    ...table.map(line => `Governance table, ${line}`),
    ...(work.merges ? [] : [`The ready merges were not read: run ${commands.read('show --parent --queue')}`]),
    ...readyMerges(work).map(mergeLine),
    ...(work.unread.slots ? [`The free build slots were not read (${work.unread.slots}): take the next tasks from ${commands.read('show --parent --queue')} once every step is settled (assign refuses a build past the cap)`] : []),
    ...lastLine(last, work.slots, commands)];
}

// The builder chats at work on this computer that no gate record names (toolkit-gate-chats.cjs unrecorded),
// such as a second builder on one task started without a slice of its own (assign --slice). The lane count cannot see them, so it is
// said beside the count and never added to it. [] where this run reads no user-state folder.
function unseenChats(context, docs, { deps, now }) {
  if (context.cloud || deps.rehearsal || (deps.originUrl && !deps.userStateDir)) return [];
  const recorded = new Set([...docs.values()].flatMap(doc => (doc?.private?.gate_sessions || []).filter(entry => entry.session).map(entry => attentionCache.gateSessionHash(entry.session))));
  try {
    const { GateChats } = require('../../../repo/scripts/toolkit-gate-chats.cjs');
    return new GateChats({ directory: deps.userStateDir || require('../../../repo/scripts/toolkit-user-state.cjs').userStateDirectory(), now: () => Date.parse(now) })
      .unrecorded({ repository: context.repository, recorded }).map(record => record.tie.branch);
  } catch { return null; }
}
function unseenNote(context, docs, options) {
  const branches = unseenChats(context, docs, options);
  if (branches === null) return ' This computer\'s gate chat records could not be read, so a chat with no gate record may be working uncounted.';
  return branches.length ? ` Not counted, because no gate record names ${branches.length === 1 ? 'it' : 'them'}: ${branches.length} builder ${branches.length === 1 ? 'chat' : 'chats'} on this computer (${branches.join(', ')}).` : '';
}

module.exports = Object.freeze({ HOSTS, MERGE_OKS, OpenGate, TakeoverWork, gatesLine, looseLines, hereOf, lanePicks, launchComputer, emptySteps, numbersLine, owedLines, slotsLine, unseenNote });
