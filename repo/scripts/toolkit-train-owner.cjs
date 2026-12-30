'use strict';

// Whether a merge train waits for the owner: one that carries a RISKY pull request, or RISKY work no member's
// review covers, does, with task auto-merge on too (gate rules). The merge hold asks this before a merge on
// the standing answer goes through, the train tool's land before it names the route, and the sweep's owner
// waits use the same tier rule (memberTier), so a note that says the owner's card is coming is true for
// trains. The failure it prevents: a train landing RISKY work with no card.
//
// Nothing here trusts the train's own description, because whoever opens the train can edit it:
//   - A train is known by its boarding commits (toolkit-merge-train.cjs, "Merge train: board #N at <sha>"
//     merges on the head's first-parent line) or by the member table in its body, either one.
//   - A branch with neither, whose own line merges work that is not on the default branch (pull requests merged
//     by hand, a train wrapped in one more merge), is read as a train too. Its own commits and the edits in its
//     own merges are what its own review covers, as for any lone pull request, so only what it merged counts here
//     (under an always-ask list that review must stand: see the end).
//   - Its members are every boarded pull request, every row of that table and every other open pull request
//     whose head the train holds (a carried one has no boarding commit of its own). A member ejected after
//     boarding still counts: its commits and their revert both land.
//   - A member's tier is the highest of: what the repository's risk-tier list, on the default branch or at
//     the train's head, gives the files the member changes (git, at the head it boarded, from every commit
//     where it and the default branch parted); its review
//     verdict's tier (its comments on GitHub); and the table's tier, which can only raise it.
//   - What the train holds outside its members is read from every commit of its first-parent line: a commit of
//     its own that changes a RISKY path by more than a version number, a merge edited on a RISKY path (it
//     differs there from git's own merge of its two parents) by more than a version number bumped again over
//     a newer default branch, and a merge of anything that is no member, no open pull request and not on the
//     default branch.
// All of it is counted from the default branch as GitHub has it now. A folder whose copy is behind would count
// the default branch's own changes as a member's, and could miss a member that undoes one, so where that commit
// is not here the hold says to fetch first. The merge names the head commit and GitHub refuses any other, so
// the commits read here are what lands.
//
// Its own failure: a member, tier or commit that cannot be read in full (git, GitHub, a broken risk-tier list,
// a table that names another head, no verdict, comments past the first page read, no time left) is `unread`,
// and the hold asks the owner, naming what it did read. Accepted gaps: work put into a branch with no merge commit
// (built on top of it, rebased, squashed or picked) is that branch's own, for its own review; a commit of the train's own
// on paths that are not RISKY passes (land refuses it); and a member's verdict is as good as its comment, so
// where its files are not RISKY, a RISKY verdict someone deleted or rewrote no longer counts.
//
// In a repository with an always-ask list (owner-ask.cjs) no tier asks. The pull request that lands always gives what the
// list's rule needs of it instead (toolkit-owner-ask.cjs PullAsk), and so does each member it carries: the words in its
// own description and reviews, and its own review at the head that lands. A branch with work merged into it by hand is
// reviewed as a whole, as any pull request is. A train needs no review for what its members' reviews cover, so its own
// has to stand only for what it holds beside them, but one that failed asks. What the train holds outside its members is
// read for listed paths too. The failure it prevents: a branch whose own work nobody reviewed, or whose review failed,
// landing unseen because the pull request merged into it was reviewed.

const { spawnSync } = require('node:child_process');

const riskTier = require('./toolkit-risk-tier.cjs');
const { GitFacts, PullAsk, Unread, timeLeft } = require('./toolkit-owner-ask.cjs');
const { OwnerAsk, shown } = require('../../skills/github-program-reconciler/scripts/owner-ask.cjs');
const { BOARDED, mergeTrainRows } = require('../../skills/github-program-reconciler/scripts/issue-closure.cjs');
const { VERDICT } = require('../../skills/github-program-reconciler/scripts/g2-verdict.cjs');
const { WriterStanding, WriterUnread, lastCounted, userOf, writes } = require('../../skills/github-program-reconciler/scripts/writer-standing.cjs');

const ORDER = Object.freeze(['LIGHT', 'NORMAL', 'RISKY']);
const BOARDING = /^Merge train: board #/;
const RISKY_ROW = /^\| #([1-9]\d{0,8}) \| `[0-9a-f]{40}` \| RISKY \|/gm;
const SHA = /^[0-9a-f]{40}$/;
// One commit of a log in the form %x01%H %P%x01: its id and its parents.
const ENTRY = /^\x01([0-9a-f]{40})((?: [0-9a-f]{40})*) ?\x01$/;
// Open pull requests are read a hundred at a time; a repository with more than this is not read in full.
const MAX_OPEN_PAGES = 5;
// Files named for one commit, and commits named in one refusal.
const MOST_NAMED = 5;

// How a refusal names each of the two.
const TRAIN = 'a merge train';
const BUNDLE = 'a branch with other work merged into it by hand';

const highest = tiers => tiers.reduce((top, tier) => (ORDER.indexOf(tier) > ORDER.indexOf(top) ? tier : top), 'LIGHT');

// The pull requests a train body's table calls RISKY, which can only raise a tier.
const riskyRows = body => new Set([...String(body || '').matchAll(RISKY_ROW)].map(match => Number(match[1])));

// The tiers writers' verdict comments give a pull request at `head`, else at the head its newest verdict
// names (a review carried over a main merge or a version bump). Empty when no verdict names a tier.
function verdictTiers(comments, head) {
  const verdicts = (Array.isArray(comments) ? comments : []).filter(Boolean)
    .map(comment => ({ comment, at: Date.parse(comment.updated_at || comment.created_at), match: VERDICT.exec(String(comment.body || '').split(/\r?\n/)[0]) }))
    .filter(entry => entry.match).sort((a, b) => a.at - b.at);
  // Whose verdicts they are is asked for the head they name alone.
  const tiersAt = at => verdicts.filter(({ comment, match }) => match[2] === at && writes(comment)).map(({ match }) => match[3]);
  const here = tiersAt(head);
  if (here.length) return here;
  const newest = lastCounted(verdicts);
  return newest ? tiersAt(newest.match[2]) : [];
}

// A train member's tier, or null when no verdict names one and its files are not RISKY (a generated change
// that boarded with no review too, so its train asks). `lists` are the risk-tier lists that apply, `stated`
// the tier the train's table gives it (or null).
function memberTier({ files, comments, head, lists, stated = null }) {
  const known = highest([riskTier.classify(files.map(path => ({ path })), lists).tier, ...(stated ? [stated] : [])]);
  if (known === 'RISKY') return known;
  const verdicts = verdictTiers(comments, head);
  if (!verdicts.length) return null;
  return highest([known, ...verdicts]);
}

// GitHub answered the GraphQL read with no answer to it: where it refuses that API (a cloud session, a spent
// limit), the same facts are read through REST.
class Refused extends Unread {}

// What GitHub knows of a train's members, through the hook call's transport. `left` gives the milliseconds one
// more read may take, or throws Unread. With `described`, each pull request whose comments it reads is kept too
// (`pull`): an always-ask list is asked by its description. The train tool's land gives its own reader of the same
// methods.
// The failure the REST route prevents: where GitHub refuses GraphQL, every train and every branch with work
// merged into it by hand waited for the owner, and running the merge again did not help.
class GitHubTrainFacts {
  #repository; #transport; #left; #described; #rest = false;
  // The pull requests read so far, as REST gives them, by number.
  #pulls = new Map();
  // Who can write here (writer-standing.cjs): a read this call has no time left for ends it, as every other one does.
  #writers = new WriterStanding({ stops: error => error instanceof Unread, ask: login => {
    const timeoutMs = this.#left();
    return this.#transport().request('GET', `repos/${this.#repository}/collaborators/${login}/permission`, undefined, { timeoutMs });
  } });

  constructor({ repository, transport, left, described = false }) {
    this.#repository = repository;
    this.#transport = transport;
    this.#left = left;
    this.#described = described;
  }

  // A pull request whose comments were read, as REST gives it, or null.
  pull(number) { return this.#pulls.get(number) ?? null; }

  // { main: the default branch's commit, open: [{ number, head }], comments: Map<number, its comments> }, the
  // comments being those of `numbers`: one GraphQL read, and one more per further page of open pull requests.
  // Where GitHub refuses GraphQL: one REST read for the default branch, one a page of open pull requests, one for
  // each member's comments and one for each member that is not among the open ones.
  read(numbers) {
    return this.#either(() => this.#readGraphql(numbers), () => ({ main: this.#mainRest(), open: this.#openRest(), comments: this.#commentsRest(numbers) }));
  }

  comments(numbers) { return this.#either(() => this.#commentsIn(this.#graphql(this.#selection(numbers)), numbers), () => this.#commentsRest(numbers)); }

  // GraphQL until GitHub refuses it once, then REST. A read that did not finish is not asked again another way.
  #either(graphql, rest) {
    if (!this.#rest) {
      try { return graphql(); } catch (error) { if (!(error instanceof Refused)) throw error; }
      this.#rest = true;
    }
    return rest();
  }

  #readGraphql(numbers) {
    const open = [];
    let first = null;
    for (let page = 1, after = null; ; page += 1) {
      const repo = this.#graphql(`defaultBranchRef { target { oid } } pullRequests(states:OPEN, first:100, after:$after, orderBy:{field:CREATED_AT, direction:ASC}) { pageInfo { hasNextPage endCursor } nodes { number headRefOid } }\n${page === 1 ? this.#selection(numbers) : ''}`, after);
      const pulls = repo.pullRequests;
      if (!Array.isArray(pulls?.nodes) || pulls.nodes.some(node => !Number.isSafeInteger(node?.number) || !SHA.test(node.headRefOid || '')) || typeof pulls.pageInfo?.hasNextPage !== 'boolean') throw new Unread('the open pull requests could not be read');
      first ??= repo;
      open.push(...pulls.nodes.map(({ number, headRefOid }) => ({ number, head: headRefOid })));
      if (!pulls.pageInfo.hasNextPage) break;
      if (page === MAX_OPEN_PAGES) throw new Unread('this repository has more open pull requests than Toolkit reads');
      after = pulls.pageInfo.endCursor;
    }
    const main = first.defaultBranchRef?.target?.oid;
    if (!SHA.test(main || '')) throw new Unread('GitHub did not say where the default branch is');
    return { main, open, comments: this.#commentsIn(first, numbers) };
  }

  #selection(numbers) { return numbers.map(number => `p${number}: pullRequest(number:${number}) { number${this.#described ? ' title body headRefName baseRefName headRepository { nameWithOwner } author { login __typename }' : ''} comments(last:100) { pageInfo { hasPreviousPage } nodes { body url author { login __typename } authorAssociation createdAt updatedAt } } }`).join('\n'); }

  #commentsIn(repo, numbers) {
    return new Map(numbers.map(number => {
      const found = repo[`p${number}`];
      if (found?.number !== number || !Array.isArray(found.comments?.nodes) || found.comments.pageInfo?.hasPreviousPage !== false) throw new Unread(`the review comments of #${number} could not be read in full`);
      if (this.#described) this.#pulls.set(number, this.#asRest(found));
      return [number, this.#writers.bind(found.comments.nodes.map(node => ({ body: node?.body, html_url: node?.url, user: userOf(node?.author), author_association: node?.authorAssociation, created_at: node?.createdAt, updated_at: node?.updatedAt })))];
    }));
  }

  #asRest({ number, title, body, headRefName, baseRefName, headRepository, author }) {
    if (typeof title !== 'string' || typeof body !== 'string') throw new Unread(`the description of #${number} could not be read`);
    return { number, title, body, user: userOf(author), head: { ref: headRefName, repo: { full_name: headRepository?.nameWithOwner ?? null } }, base: { ref: baseRefName, repo: { full_name: this.#repository } } };
  }

  #graphql(selection, after = null) {
    const [owner, name] = this.#repository.split('/');
    const unread = new Unread('GitHub did not answer the read of its members');
    const timeoutMs = this.#left();
    let response;
    try {
      response = this.#transport().request('POST', 'graphql', { query: `query trainMembers($owner:String!,$name:String!${/\$after/.test(selection) ? ',$after:String' : ''}){repository(owner:$owner,name:$name){${selection}}}`,
        variables: { owner, name, ...(/\$after/.test(selection) ? { after } : {}) } }, { timeoutMs });
    } catch { this.#left(); throw unread; }
    const repo = response?.json?.data?.repository;
    if (response?.status !== 200 || response.json?.errors?.length || !repo) throw new Refused(unread.message);
    return repo;
  }

  // With no branch named, GitHub lists the default branch's commits, the newest first.
  #mainRest() {
    const main = this.#get(`repos/${this.#repository}/commits?per_page=1`)[0]?.sha;
    if (!SHA.test(main || '')) throw new Unread('GitHub did not say where the default branch is');
    return main;
  }

  // A pull request that closes between two pages can move another one page back, unseen: a merge of its head is
  // then of nobody's, which asks.
  #openRest() {
    const open = [];
    for (let page = 1; ; page += 1) {
      const pulls = this.#get(`repos/${this.#repository}/pulls?state=open&sort=created&direction=asc&per_page=100&page=${page}`);
      if (pulls.some(pull => !Number.isSafeInteger(pull?.number) || !SHA.test(pull.head?.sha || ''))) throw new Unread('the open pull requests could not be read');
      for (const pull of pulls) { this.#pulls.set(pull.number, pull); open.push({ number: pull.number, head: pull.head.sha }); }
      if (pulls.length < 100) return open;
      if (page === MAX_OPEN_PAGES) throw new Unread('this repository has more open pull requests than Toolkit reads');
    }
  }

  // Each pull request's comments, oldest first: more than a hundred is not read in full, as through GraphQL. GitHub
  // keeps an issue's comments at the same address, so each number is first shown to be a pull request: a comment on
  // an issue would else count as the review of a member nobody reviewed.
  #commentsRest(numbers) {
    return new Map(numbers.map(number => {
      if (!this.#pulls.has(number)) this.#pulls.set(number, this.#get(`repos/${this.#repository}/pulls/${number}`, { holds: pull => pull?.number === number, unread: `#${number} could not be read as a pull request` }));
      const page = at => this.#get(`repos/${this.#repository}/issues/${number}/comments?per_page=100&page=${at}`);
      const comments = page(1);
      if (comments.length >= 100 && page(2).length) throw new Unread(`the review comments of #${number} could not be read in full`);
      return [number, this.#writers.bind(comments.map(comment => ({ body: comment?.body, html_url: comment?.html_url, user: comment?.user, author_association: comment?.author_association, created_at: comment?.created_at, updated_at: comment?.updated_at })))];
    }));
  }

  // What GitHub answers at `endpoint`, refused as `message` unless it `holds` what is read.
  #get(endpoint, { holds = Array.isArray, unread: message = 'GitHub did not answer the read of its members' } = {}) {
    const unread = new Unread(message);
    const timeoutMs = this.#left();
    let response;
    try { response = this.#transport().request('GET', endpoint, undefined, { timeoutMs }); } catch { this.#left(); throw unread; }
    if (response?.status !== 200 || !holds(response.json)) throw unread;
    return response.json;
  }
}

// Which files a train's own commits only put back, so that nothing of theirs lands there. A file is put back once this
// commit, or a later one of the train, has it as the default branch has it now, or with a text a member or the default
// branch gave it earlier in the train, while the default branch did not change it in between; and either way only where
// each member that changed it is there whole or taken off whole. The failures it prevents: a catch-up that took out what
// the default branch had just got, or an older text of it, passed as put back since an earlier commit of the train had it
// so; so did half of a member, taken off or brought back; and so did the train's own work, put back once and then made
// again. `line` and `held` are TrainOwner's own, the newest commit first, and `light` says whether a file is LIGHT, which
// the train's own bump may take off a member (its changelog note).
class OwnWork {
  #git; #base; #line; #held; #light; #changed = new Map(); #parted = new Map(); #gave = new Map(); #brings = new Map();
  constructor({ git, base, line, held, light }) { this.#git = git; this.#base = base; this.#line = line; this.#held = held; this.#light = light; }

  putBack(at, file) {
    for (let later = at; later >= 0; later -= 1) {
      for (const from of this.#givers(later, at + 1, file)) if (this.#membersOff(this.#line[later].id, this.#line.slice(later, from), file) && this.#membersWhole(later, from, file)) return true;
    }
    return false;
  }

  // The places in the line, from `after` on and the newest first, of the commits that have `file` as commit `at` has it, with
  // a text no commit of the train's own made: only the one past the line's end where that is the default branch's text now.
  * #givers(at, after, file) {
    const { id } = this.#line[at], now = this.#state(id, file), end = this.#line.length;
    if (now === null) { yield end + 1; return; }
    for (let from = after; from <= end; from += 1) {
      const commit = this.#line[from]?.id ?? this.#line.at(-1).parents[0];
      if (this.#state(commit, file) === now && this.#sameMain(commit, id, file) && this.#given(from, file)) yield from;
    }
  }

  // Whether the text `file` has at place `from` came with a member or the default branch: the last commit of the train's
  // own that changed it, if any, only put back such a text.
  #given(from, file) {
    const own = this.#line.findIndex(({ files }, at) => at >= from && files.includes(file));
    if (own < 0) return true;
    const key = `${own} ${file}`;
    if (!this.#gave.has(key)) this.#gave.set(key, !this.#givers(own, own + 1, file).next().done);
    return this.#gave.get(key);
  }

  // The files a commit has otherwise than the default branch has them now: Map<path, its mode and blob>.
  #changes(commit) {
    if (!this.#changed.has(commit)) {
      const parts = this.#git.git(['diff-tree', '-r', '-z', '--raw', '--no-abbrev', '--no-renames', this.#base, commit]).split('\0');
      const files = new Map();
      for (let i = 0; i + 1 < parts.length; i += 2) { const [, mode, , blob] = parts[i].split(' '); files.set(parts[i + 1], `${mode} ${blob}`); }
      this.#changed.set(commit, files);
    }
    return this.#changed.get(commit);
  }

  // Null where the commit has the file as the default branch has it now.
  #state(commit, file) { return this.#changes(commit).get(file) ?? null; }

  // Whether the default branch had the file alike when each of the two last took it in. Where that is not one commit,
  // nobody can say.
  #sameMain(one, other, file) {
    const [first, second] = [one, other].map(commit => {
      if (!this.#parted.has(commit)) this.#parted.set(commit, this.#git.mergeBases(this.#base, commit));
      const bases = this.#parted.get(commit);
      return bases.length === 1 ? { state: this.#state(bases[0], file) } : null;
    });
    return Boolean(first && second) && first.state === second.state;
  }

  // Whether at `commit` nothing is left of each member that changed `file` among `between`, that commit itself included: a
  // boarding edited by hand may leave out one of its member's files.
  #membersOff(commit, between, file) { return between.every(merged => this.#brought(merged, file).every(name => this.#off(commit, merged, name))); }

  // Whether at place `later` each member that changed `file`, from place `from` on, is there whole or taken off whole, LIGHT
  // files apart. Whole is a merge that was not edited in one of its files, where each has the text that merge gave it.
  // Either also counts as it was at place `from`, by the last commit of the train's own that changed the file up to there,
  // where the file has been put back to that: a later member may have built on it.
  #membersWhole(later, from, file) {
    const now = this.#line[later], last = (start, end, name) => this.#line.slice(start, end).find(({ files }) => files.includes(name));
    const same = (one, other, name) => this.#state(one.id, name) === this.#state(other.id, name);
    return this.#line.slice(from).every((merged, past) => {
      const names = this.#brought(merged, file).filter(name => !this.#light(name));
      const kept = name => same(now, this.#line[from], name) || !last(later, from, name), own = name => last(from, from + past, name);
      return names.every(name => !merged.files.includes(name) && (same(now, merged, name) || (kept(name) && (!own(name) || same(own(name), merged, name)))))
        || names.every(name => this.#off(now.id, merged, name) || (kept(name) && own(name) && this.#off(own(name).id, merged, name)));
    });
  }

  #off(commit, { parents: [before] }, name) { return [null, this.#state(before, name)].includes(this.#state(commit, name)); }

  // Every file a member changed, or its merge did or was edited in, where `file` is one of them; none for any other commit.
  // The member's own changes count too: the merge shows none in a file the train already had the same way.
  #brought({ id, parents, files }, file) {
    const [before, member] = parents;
    if (parents.length !== 2 || !this.#held.has(member)) return [];
    if (!this.#brings.has(id)) {
      const changed = (one, other) => [...this.#changes(one).keys(), ...this.#changes(other).keys()].filter(name => this.#state(one, name) !== this.#state(other, name));
      this.#brings.set(id, new Set([...files, ...changed(before, id), ...this.#git.mergeBases(before, member).flatMap(base => changed(base, member))]));
    }
    const names = this.#brings.get(id);
    return names.has(file) ? [...names] : [];
  }
}

// Reads one pull request as a train. `base` is this folder's copy of the default branch's commit,
// `transport` a function giving the hook call's GitHub transport (or `facts` a reader like
// GitHubTrainFacts), and `deadline` the call's performance.now() end. `listed` is given where the repository has an
// always-ask list that reads: { list, account, always, reviews } as PullAsk takes them, and
// `listedAt` as GitFacts takes it.
class TrainOwner {
  #cwd; #base; #repository; #facts; #git; #ask;

  constructor({ cwd, base, repository, transport, facts = null, listed = null, deadline = Infinity, run = spawnSync }) {
    this.#cwd = cwd;
    this.#base = base;
    this.#repository = repository;
    this.#git = new GitFacts({ cwd, deadline, run, listedAt: listed?.listedAt });
    this.#facts = facts || new GitHubTrainFacts({ repository, transport, left: timeLeft(deadline), described: Boolean(listed) });
    this.#ask = listed && new PullAsk({ repository, git: this.#git, transport, facts, deadline, memberTier, ...listed });
  }

  // null when `pull` (GitHub's REST pull request) at `head` is no train, or a train that lands no RISKY work;
  // else { what: TRAIN or BUNDLE, risky: the members known to be RISKY, outside: what it holds outside its members, as phrases,
  // unread: why the rest is not known (or null), behind: whether fetching the default branch comes first }.
  waits(pull, head) {
    const found = this.#read(pull, head);
    return found && (found.risky.length || found.outside.length || found.unread) ? found : null;
  }

  // The same read under the list's rule, as an OwnerAsk. What the landing itself touches on the list or on the
  // always-ask paths is the merge scope's to say (toolkit-auto-merge-eligible.cjs), so it is not named again here;
  // `raised` is that scope's approved min_toolkit raise, which needs no review.
  asks(pull, head, { raised = false } = {}) {
    const found = this.#read(pull, head, { raised });
    const what = found.what ? `it is ${found.what}` : 'the merge check';
    const unread = [...(found.outside.length ? [{ kind: 'outside', why: `${what} and ${outsideText(found.outside)}` }] : []),
      ...(found.unread ? [{ why: `${what}${found.what ? ', but Toolkit' : ''} could not tell all of what it asks for (${found.unread})`, first: found.behind ? 'run git fetch origin, then run this merge again' : 'run this merge again' }] : [])];
    return OwnerAsk.judge({ list: this.#ask.list, pulls: found.pulls, unread });
  }

  // What the two answer from; null for no train where the repository has no list. Under one, `pulls` holds what the
  // rule needs of each member, or of the pull request itself, and `what` is null for no train.
  #read(pull, head, { raised = false } = {}) {
    const found = { what: TRAIN, risky: [], outside: [], unread: null, behind: false, ...(this.#ask ? { pulls: [] } : {}) };
    const attempt = read => {
      try { return read(); } catch (error) { found.unread ??= error instanceof Unread || error instanceof WriterUnread ? error.message : 'its members could not be read'; return undefined; }
    };
    const alone = base => {
      if (!this.#ask) return null;
      found.what = null;
      attempt(() => {
        const changes = this.#git.changes(base, head), lists = [base, head].map(commit => this.#git.tierList(commit));
        const { open, comments } = this.#facts.read([pull.number]);
        found.pulls.push(this.#ask.of({ pull, head, base, changes, comments: comments.get(pull.number), lists, raised }));
        found.pulls.push(...this.#below(base, head, open.filter(({ number }) => number !== pull.number)));
      });
      return found;
    };
    let train = attempt(() => this.#train(pull, head, this.#base));
    if (train === null) return alone(this.#base);
    if (!train) return found;
    found.what = train.what;
    const facts = attempt(() => this.#facts.read([...new Set([...train.members.keys(), ...(this.#ask ? [pull.number] : [])])]));
    if (facts && facts.main !== this.#base) {
      const here = attempt(() => this.#git.isHere(facts.main));
      if (here === undefined) return found;
      if (!here) return { ...found, unread: 'this folder\'s copy of the default branch is behind GitHub\'s', behind: true };
      train = attempt(() => this.#train(pull, head, facts.main));
      if (train === null) return alone(facts.main);
      if (!train) return found;
    }
    const { base, members, held } = train;
    const comments = new Map(facts?.comments);
    const others = (facts?.open || []).filter(({ number, head: at }) => number !== pull?.number && !members.has(number) && held.has(at));
    for (const { number, head: at } of others) members.set(number, at);
    if (others.length) for (const [number, list] of attempt(() => this.#facts.comments(others.map(({ number }) => number))) || []) comments.set(number, list);
    const lists = attempt(() => [base, head].map(commit => this.#git.tierList(commit)));
    if (!lists) return found;
    const stated = riskyRows(pull?.body);
    const untiered = [];
    for (const [number, at] of [...members].sort(([a], [b]) => a - b)) {
      if (this.#ask) {
        const own = attempt(() => this.#member({ number, head: at, base, comments: comments.get(number), lists, stated: stated.has(number) ? 'RISKY' : null }));
        if (own) found.pulls.push(own);
        continue;
      }
      const tier = attempt(() => memberTier({ files: this.#git.changes(base, at).files, comments: comments.get(number), head: at, lists, stated: stated.has(number) ? 'RISKY' : null }));
      if (tier === 'RISKY') found.risky.push(number);
      if (tier === null) untiered.push(`#${number}`);
    }
    if (untiered.length) found.unread ??= `no review verdict names the tier of ${untiered.join(', ')}`;
    const own = attempt(() => this.#outside(train, head, lists, Boolean(facts), found.outside));
    if (!this.#ask || !facts) return found;
    attempt(() => found.pulls.push(...this.#below(base, head, facts.open.filter(({ number }) => number !== pull.number && !members.has(number)), [...members.values()])));
    if (!own) return found;
    attempt(() => {
      const whole = found.what === BUNDLE;
      found.pulls.unshift(this.#ask.of({ pull, head, base, changes: whole ? this.#git.changes(base, head) : { from: base, files: own }, comments: comments.get(pull.number), lists, train: !whole }));
    });
    return found;
  }

  // A pull request whose `comments` were read, as GitHub gives it.
  #pull(number, comments) {
    const pull = comments && this.#facts.pull(number);
    if (!pull) throw new Unread(`#${number} could not be read`);
    return pull;
  }

  // Every commit `heads` hold that `base` does not; one this folder does not have gives none.
  #held(base, ...heads) { return new Set(this.#git.git(['rev-list', '--ignore-missing', ...heads, `^${base}`]).split('\n').filter(Boolean)); }

  // What the open pull requests `head` was built on ask for, as the rule takes it (PullAsk.under): their work lands with it,
  // though no commit merges them in. `boarded` are the heads of a train's members. All that git and GitHub are asked is one
  // read each, and the changes of both for one that may hold the landing back and only changes a file this one changes too.
  #below(base, head, others, boarded = []) {
    const under = this.#under(base, head, others, boarded);
    const said = under.length ? this.#facts.comments(under.map(({ number }) => number)) : null;
    let landing;
    const alike = (at, without) => { landing ??= this.#parts(base, head); return [...this.#parts(base, at, without)].some(part => landing.has(part)); };
    return under.map(({ number, head: at, how, without }) => ({ at, how, without, asks: this.#ask.under({ member: number, pull: this.#pull(number, said.get(number)), head: at, comments: said.get(number), here: how !== 'unread' }) }))
      .filter(({ at, how, without, asks }) => asks && (how !== 'maybe' || alike(at, without))).map(({ asks }) => asks);
  }

  // Those of the open pull requests `others` whose work `head` holds or may hold, as { number, head, how }:
  //   held     in full, or as it was before they moved on: they share a commit the default branch lacks and no member of
  //            `boarded` they were built on holds, and are not built on `head` themselves;
  //   maybe    they share none, and change a file that lands: rebased or squashed since, where the change is the same (#parts),
  //            the members they were built on (`without`) left out;
  //   unread   this folder lacks their newest commit, so nobody can say.
  #under(base, head, others, boarded) {
    if (!others.length) return [];
    const heads = others.map(other => other.head), commits = this.#commits(base, [head, ...heads]);
    const here = new Set(heads.every(at => commits.has(at)) ? [] : this.#git.git(['rev-list', '--ignore-missing', '--no-walk', ...heads]).split('\n'));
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
    return others.flatMap(({ number, head: at }) => {
      const without = [], found = how => [{ number, head: at, how, without }];
      if (!commits.has(at)) return here.has(at) ? [] : found('unread');
      const whole = line(at);
      if (whole.has(head)) return [];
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
    for (const part of this.#git.git(['log', '--ignore-missing', '--no-renames', '--no-relative', '--no-show-signature', '--name-only', '-z', '--format=%x01%H %P%x01', ...heads, `^${base}`]).split('\0')) {
      const entry = ENTRY.exec(part);
      if (entry) commits.set(entry[1], last = { parents: entry[2].split(' ').filter(Boolean), files: [] });
      else if (part) last.files.push(part.replace(/^\n/, ''));
    }
    return commits;
  }

  // What `head` does to each file, as a whole and in each of its commits: the file and the lines taken out and put in, wherever
  // they stand, so two that share one of these change a file in the very same way. A file git shows no lines of (one that is not
  // text) counts where both change it. What the commits `without` hold is left out, and then only commits are read.
  #parts(base, head, without = []) {
    const shown = ['-p', '-U0', '--no-renames', '--no-relative', '--no-color', '--no-ext-diff', '--no-textconv'];
    const each = this.#git.git(['log', '--no-show-signature', '--format=', ...shown, ...[base, ...without].map(id => `^${id}`), head]);
    const whole = without.length ? '' : this.#git.git(['diff-tree', '-r', ...shown, this.#git.changes(base, head).from, head]);
    return new Set([each, whole].flatMap(text => text.split(/^diff --git /m).slice(1)).map(file => `${file.split('\n', 1)[0]}\n${file.split(/^@@.*$/m).slice(1).join('').trimEnd()}`));
  }

  #member({ number, head, base, comments, lists, stated }) {
    return this.#ask.of({ member: number, pull: this.#pull(number, comments), head, base, changes: this.#git.changes(base, head), comments, lists, stated });
  }

  // Why the merge of `pull` at `head` waits for the user's own approval, as { why, first }, `first` being the
  // step that comes before asking them (or null); null when it does not wait.
  reason(pull, head) {
    const found = this.waits(pull, head);
    if (!found) return null;
    const name = `${this.#repository}#${pull.number} is ${found.what}`;
    const needs = 'so this merge needs the user\'s typed approval.';
    if (found.behind) {
      return { why: `${name}, but Toolkit could not tell whether it lands a RISKY pull request (${found.unread}; git fetch origin brings it up to date), ${needs}`,
        first: `${name} and ${found.unread}: run git fetch origin, then run this merge again. Only if it is refused again:` };
    }
    const lands = [...(found.risky.length ? [`lands RISKY ${found.risky.map(number => `#${number}`).join(', ')}`] : []), ...(found.outside.length ? [outsideText(found.outside)] : [])];
    if (!lands.length) return { why: `${name}, but Toolkit could not tell whether it lands a RISKY pull request (${found.unread}), ${needs}`, first: null };
    const summary = [...(found.risky.length ? ['its RISKY pull requests'] : []), ...(found.outside.length ? ['those changes'] : [])].join(' and ');
    return { why: `${name} that ${lands.join(' and ')}, and ${found.outside.length ? 'work like that' : 'a RISKY pull request'} waits for the owner, ${needs} Name ${summary} in the merge summary${found.unread ? `, and say there may be more: Toolkit could not read all of it (${found.unread})` : ''}.`, first: null };
  }

  // The train `pull` is at `head`, counted from the default branch at `base`: { what, base, members: Map<number,
  // the head it boarded at>, held: every commit it holds that `base` does not }, or null when it is no train.
  #train(pull, head, base) {
    const line = this.#git.git(['log', '--first-parent', '--no-show-signature', '--format=%P%x09%s', `${base}..${head}`]).split('\n').filter(Boolean).map(entry => {
      const tab = entry.indexOf('\t');
      return { parents: entry.slice(0, tab).split(' ').filter(Boolean), subject: entry.slice(tab + 1) };
    });
    const rows = mergeTrainRows(pull?.body) || [];
    const boardings = line.filter(commit => commit.parents.length > 1 && BOARDING.test(commit.subject));
    const train = boardings.length || rows.length;
    if (!train && line.every(commit => commit.parents.length < 2)) return null;
    const held = this.#held(base, head);
    if (!train && !line.some(commit => commit.parents.slice(1).some(parent => held.has(parent)))) return null;
    return { what: train ? TRAIN : BUNDLE, base, held, members: this.#boarded(boardings, rows, held) };
  }

  // Every boarded or listed member: Map<number, the head it boarded at>.
  #boarded(boardings, rows, held) {
    const members = new Map();
    const add = (number, head) => {
      if (members.has(number) && members.get(number) !== head) throw new Unread(`it names two heads for #${number}`);
      members.set(number, head);
    };
    for (const { parents, subject } of boardings) {
      const match = BOARDED.exec(subject);
      if (!match || parents.length !== 2 || !parents[1].startsWith(match[2])) throw new Unread('one of its boarding commits is not as the train tool writes it');
      add(Number(match[1]), parents[1]);
    }
    for (const row of rows) {
      if (!held.has(row.head)) throw new Unread(`its table lists #${row.pr} at a head the train does not hold`);
      add(row.pr, row.head);
    }
    return members;
  }

  // Adds to `found` a phrase for each commit of the train's own line that lands RISKY work no member's review
  // covers, or work nobody can tier. With the open pull requests not read (`listed` false), which already asks,
  // a merged part is not called one of nobody's. Gives the files a train changes itself in any other way under a list, which
  // a review of the train has to cover, all of them: LIGHT ones, version bumps and files put back (OwnWork) need none.
  #outside({ what, base, members, held }, head, lists, listed, found) {
    const boarded = new Set(members.values()), unreviewed = new Set();
    const tier = file => riskTier.classify([{ path: file }], lists).tier;
    const line = this.#line(base, head), work = this.#ask && new OwnWork({ git: this.#git, base, line, held, light: file => tier(file) === 'LIGHT' });
    for (const [at, { id, parents, files }] of line.entries()) {
      const name = `commit ${id.slice(0, 7)}`;
      if (parents.length !== 1 && parents.length !== 2) { found.push(`${name} has ${parents.length} parents`); continue; }
      if (listed && parents.length === 2 && held.has(parents[1]) && !boarded.has(parents[1])) found.push(`${name} merges ${parents[1].slice(0, 7)}, which is no member, no open pull request and not on the default branch`);
      if (what === BUNDLE) continue;
      const bumped = (file, onlyVersion) => (parents.length === 1 ? onlyVersion(parents[0], id, file) : this.#bumpedAgain(parents, id, file, held, onlyVersion));
      const named = (kind, counts, onlyVersion) => {
        const own = [];
        for (const file of files) {
          if (counts(file) && !bumped(file, onlyVersion)) own.push(file);
          if (own.length > MOST_NAMED) break;
        }
        if (own.length) found.push(`${name} ${parents.length === 2 ? 'is a merge edited in' : 'changes'} ${kind} ${own.slice(0, MOST_NAMED).map(shown).join(', ')}${own.length > MOST_NAMED ? ' and more' : ''}`);
      };
      const risky = file => tier(file) === 'RISKY', entry = file => this.#ask.list.covering(file).length > 0;
      named('RISKY', risky, (from, to, file) => this.#onlyVersion(from, to, file, lists));
      if (!this.#ask) continue;
      named('always-ask', file => !risky(file) && entry(file), (from, to, file) => !this.#git.listed(this.#ask.list, { from, files: [file] }, to).length);
      // Past the ones named, a version bump is not told apart: the train needs its review by then.
      const bump = (from, to, name) => unreviewed.size <= MOST_NAMED && this.#onlyVersion(from, to, name, lists, ['LIGHT']);
      for (const file of files) {
        if (tier(file) === 'NORMAL' && !entry(file) && !work.putBack(at, file) && !bumped(file, bump)) unreviewed.add(file);
      }
    }
    return [...unreviewed];
  }

  // The train's first-parent commits, newest first: { id, parents, files }, the files being what the commit
  // changes or, for a merge, where it differs from git's own merge of its parents. A path that reads like an
  // entry breaks the chain from head to parent, which refuses.
  #line(base, head) {
    const line = [];
    let next = head;
    for (const part of this.#git.git(['log', '--first-parent', '--remerge-diff', '--no-renames', '--no-relative', '--ignore-submodules=none', '--no-show-signature', '--name-only', '-z', '--format=%x01%H %P%x01', `${base}..${head}`]).split('\0')) {
      const entry = ENTRY.exec(part);
      if (entry) {
        if (entry[1] !== next) throw new Unread('its commits could not be read in order');
        line.push({ id: entry[1], parents: entry[2].split(' ').filter(Boolean), files: [] });
        next = line.at(-1).parents[0];
      } else {
        const file = part.replace(/^\n/, '');
        if (file) { if (!line.length) throw new Unread('its commits could not be read in order'); line.at(-1).files.push(file); }
      }
    }
    return line;
  }

  // Whether a commit changes a file only in its version numbers, as the train's bump does (the tier tool's rule): the
  // change is then of one of the tiers in `leaves`.
  #onlyVersion(parent, id, file, lists, leaves = ['LIGHT', 'NORMAL']) {
    const changes = new riskTier.GitChange(this.#cwd, (command, args) => this.#git.spawn(args)).changes(`${parent}..${id}`, file);
    return changes !== null && leaves.includes(riskTier.classify([{ path: file, ...changes }], lists).tier);
  }

  // Whether a merge of the default branch into the train edits a file only to number the version again. The
  // file must be the default branch's own but for its version number, and the train must not have changed more
  // of it than that since the two parted: else the merge could put back an older text of the default branch's.
  #bumpedAgain([train, other], id, file, held, onlyVersion) {
    if (held.has(other)) return false;
    const bases = this.#git.mergeBases(train, other);
    return bases.length === 1 && [[bases[0], train], [other, id]].every(([from, to]) => !this.#differs(from, to, file) || onlyVersion(from, to, file));
  }

  #differs(from, to, file) { return this.#git.git(['diff-tree', '-r', '--no-renames', '--name-only', from, to, '--', `:(top,literal)${file}`]).trim() !== ''; }
}

// The same facts from a reader that has the open pull requests already (the merge train finder's, live or from a file):
// `main` is the default branch's commit and `pulls` those pull requests as REST gives them.
function factsFrom(reader, { main, pulls }) {
  const comments = numbers => new Map(numbers.map(number => [number, reader.comments(number)]));
  return { comments, pull: number => pulls.find(pull => pull.number === number) || null, carries: (from, to) => reader.carries(from, to), resolution: (from, to) => reader.resolution(from, to), issueBody: number => reader.issueBody(number),
    read: numbers => ({ main, open: pulls.map(pull => ({ number: pull.number, head: pull.head?.sha })), comments: comments(numbers) }) };
}

// What a train holds outside its members, as part of a sentence about the train.
const outsideText = outside => `holds changes no member's review covers (${outside.slice(0, MOST_NAMED).join('; ')}${outside.length > MOST_NAMED ? `; and ${outside.length - MOST_NAMED} more` : ''})`;

module.exports = Object.freeze({ TrainOwner, factsFrom, memberTier, riskyRows });
