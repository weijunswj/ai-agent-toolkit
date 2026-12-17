'use strict';

// Whether a merge train waits for the owner: one that carries a RISKY pull request does, with task
// auto-merge on too (gate rules). The merge hold asks this before a merge on the standing answer goes
// through, and the sweep's owner waits use the same tier rule (memberTier), so a note that says the owner's
// card is coming is true for trains. The failure it prevents: a train landing a RISKY member with no card.
//
// Nothing here trusts the train's own description, because whoever opens the train can edit it:
//   - A train is known by its boarding commits (toolkit-merge-train.cjs, "Merge train: board #N at <sha>"
//     merges on the head's first-parent line) or by the member table in its body, either one.
//   - Its members are every boarded pull request, every row of that table and every other open pull request
//     whose head the train holds (a carried one has no boarding commit of its own). A member ejected after
//     boarding still counts: its commits and their revert both land.
//   - A member's tier is the highest of: what the repository's risk-tier list, on the default branch or at
//     the train's head, gives the files the member changes (git, at the head it boarded); its review
//     verdict's tier (its comments on GitHub); and the table's tier, which can only raise it.
// The merge names the head commit and GitHub refuses any other, so the commits read here are what lands.
//
// Its own failure: a member or a tier that cannot be read in full (git, GitHub, a broken risk-tier list, a
// table that names another head, no verdict, comments past the first page read, no time left) is `unread`,
// and the hold asks the owner. Accepted gaps: several pull requests merged by hand into one branch with
// neither boarding commits nor the table is not known as a train; and a member's verdict is as good as its
// comment, so where its files are not RISKY, a RISKY verdict someone deleted or rewrote no longer counts.

const { spawnSync } = require('node:child_process');

const riskTier = require('./toolkit-risk-tier.cjs');
const { mergeTrainRows } = require('../../skills/github-program-reconciler/scripts/issue-closure.cjs');
const { VERDICT, WRITERS } = require('../../skills/github-program-reconciler/scripts/g2-verdict.cjs');

const ORDER = Object.freeze(['LIGHT', 'NORMAL', 'RISKY']);
const TIERS_FILE = '.github/toolkit-risk-tiers.json';
const BOARDING = /^Merge train: board #/;
const BOARDED = /^Merge train: board #([1-9]\d{0,8}) at ([0-9a-f]{12})$/;
const RISKY_ROW = /^\| #([1-9]\d{0,8}) \| `[0-9a-f]{40}` \| RISKY \|/gm;
const SHA = /^[0-9a-f]{40}$/;
// A read with less than this left of the hook call does not start (the merge hold's own floor).
const READ_FLOOR_MS = 1000;
// Open pull requests are read a hundred at a time; a repository with more than this is not read in full.
const MAX_OPEN_PAGES = 5;

// A member or tier that could not be read; the message is said to the agent as it is.
class Unread extends Error {}

const highest = tiers => tiers.reduce((top, tier) => (ORDER.indexOf(tier) > ORDER.indexOf(top) ? tier : top), 'LIGHT');

// The pull requests a train body's table calls RISKY, which can only raise a tier.
const riskyRows = body => new Set([...String(body || '').matchAll(RISKY_ROW)].map(match => Number(match[1])));

// The tiers writers' verdict comments give a pull request at `head`, else at the head its newest verdict
// names (a review carried over a main merge or a version bump). Empty when no verdict names a tier.
function verdictTiers(comments, head) {
  const verdicts = (comments || []).filter(comment => comment && WRITERS.includes(comment.author_association))
    .map(comment => ({ at: Date.parse(comment.updated_at || comment.created_at), match: VERDICT.exec(String(comment.body || '').split(/\r?\n/)[0]) }))
    .filter(entry => entry.match).map(({ at, match }) => ({ at, head: match[2], tier: match[3] }));
  const here = verdicts.filter(entry => entry.head === head);
  if (here.length) return here.map(entry => entry.tier);
  const newest = verdicts.sort((a, b) => a.at - b.at).at(-1);
  return newest ? verdicts.filter(entry => entry.head === newest.head).map(entry => entry.tier) : [];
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

// Reads one pull request as a train. `base` is this folder's copy of the default branch's commit,
// `transport` a function giving the hook call's GitHub transport, and `deadline` the call's
// performance.now() end.
class TrainOwner {
  #cwd; #base; #repository; #transport; #deadline; #run;

  constructor({ cwd, base, repository, transport, deadline = Infinity, run = spawnSync }) {
    this.#cwd = cwd;
    this.#base = base;
    this.#repository = repository;
    this.#transport = transport;
    this.#deadline = deadline;
    this.#run = run;
  }

  // null when `pull` (GitHub's REST pull request) at `head` is no train or a train with no RISKY member;
  // { risky: [numbers], unread: null } for the members known to be RISKY, or { risky: [], unread: why }.
  waits(pull, head) {
    try {
      const commits = this.#firstParents(head);
      const rows = mergeTrainRows(pull?.body) || [];
      const boardings = commits.filter(commit => commit.parents.length > 1 && BOARDING.test(commit.subject));
      if (!boardings.length && !rows.length) return null;
      const held = new Set(this.#git(['rev-list', `${this.#base}..${head}`]).split('\n').filter(Boolean));
      const members = this.#boarded(boardings, rows, held);
      const stated = riskyRows(pull?.body);
      const lists = [this.#base, head].map(commit => this.#tierList(commit));
      const files = new Map();
      const tierOf = (number, comments) => {
        if (!files.has(number)) files.set(number, this.#files(members.get(number)));
        return memberTier({ files: files.get(number), comments, head: members.get(number), lists, stated: stated.has(number) ? 'RISKY' : null });
      };
      const riskyOf = comments => [...members.keys()].filter(number => tierOf(number, comments.get(number)) === 'RISKY').sort((a, b) => a - b);
      // What git and the table already settle needs no GitHub read.
      const known = riskyOf(new Map());
      if (known.length) return { risky: known, unread: null };
      const comments = this.#githubFacts(members, held, pull?.number);
      const risky = riskyOf(comments);
      if (risky.length) return { risky, unread: null };
      const untiered = [...members.keys()].filter(number => tierOf(number, comments.get(number)) === null);
      if (untiered.length) throw new Unread(`no review verdict names the tier of ${untiered.map(number => `#${number}`).join(', ')}`);
      return null;
    } catch (error) {
      return { risky: [], unread: error instanceof Unread ? error.message : 'its members could not be read' };
    }
  }

  // Why the merge of `pull` at `head` waits for the user's own approval, or null when it does not.
  reason(pull, head) {
    const found = this.waits(pull, head);
    if (!found) return null;
    const name = `${this.#repository}#${pull.number}`;
    if (found.unread) return `${name} is a merge train, but Toolkit could not tell whether it lands a RISKY pull request (${found.unread}), so this merge needs the user's typed approval.`;
    return `${name} is a merge train that lands RISKY ${found.risky.map(number => `#${number}`).join(', ')}, and a RISKY pull request waits for the owner, so this merge needs the user's typed approval. Name its RISKY pull requests in the merge summary.`;
  }

  #left() {
    const left = this.#deadline - globalThis.performance.now();
    if (left < READ_FLOOR_MS) throw new Unread('Toolkit ran out of its own time before reading all of it');
    return left === Infinity ? undefined : Math.ceil(left);
  }

  #git(args) {
    const run = this.#run('git', ['--no-replace-objects', ...args], { cwd: this.#cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: this.#left() });
    if (run.error || run.status !== 0) throw new Unread(`git could not read its commits here (${args[0]})`);
    return run.stdout;
  }

  #firstParents(head) {
    return this.#git(['log', '--first-parent', '--no-show-signature', '--format=%P%x09%s', `${this.#base}..${head}`]).split('\n').filter(Boolean).map(line => {
      const tab = line.indexOf('\t');
      return { parents: line.slice(0, tab).split(' ').filter(Boolean), subject: line.slice(tab + 1) };
    });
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

  // Paths the member changes since it left the default branch, a rename as both of its names.
  #files(head) {
    return this.#git(['diff-tree', '-r', '-z', '--no-renames', '--name-only', '--merge-base', this.#base, head]).split('\0').filter(Boolean);
  }

  // The repository's risk-tier list at a commit, or the built-in one where that commit has none.
  #tierList(commit) {
    if (!this.#git(['ls-tree', '--full-tree', '--name-only', commit, '--', TIERS_FILE]).trim()) return riskTier.DEFAULT_CONFIG;
    const text = this.#git(['cat-file', 'blob', `${commit}:${TIERS_FILE}`]);
    try { return riskTier.parseConfig(text, TIERS_FILE); } catch { throw new Unread(`the repository's risk-tier list (${TIERS_FILE}) is not readable`); }
  }

  // Adds every other open pull request whose head the train holds to `members`, and gives each member's
  // comments: one GraphQL read, one more where such a pull request was found, and one per further page of
  // open pull requests.
  #githubFacts(members, held, own) {
    const comments = new Map();
    const selection = numbers => numbers.map(number => `p${number}: pullRequest(number:${number}) { number comments(last:100) { pageInfo { hasPreviousPage } nodes { body authorAssociation createdAt updatedAt } } }`).join('\n');
    const keep = (repo, numbers) => {
      for (const number of numbers) {
        const found = repo[`p${number}`];
        if (found?.number !== number || !Array.isArray(found.comments?.nodes) || found.comments.pageInfo?.hasPreviousPage !== false) throw new Unread(`the review comments of #${number} could not be read in full`);
        comments.set(number, found.comments.nodes.map(node => ({ body: node?.body, author_association: node?.authorAssociation, created_at: node?.createdAt, updated_at: node?.updatedAt })));
      }
    };
    const others = new Map();
    let after = null;
    for (let page = 1; ; page += 1) {
      const numbers = page === 1 ? [...members.keys()] : [];
      const repo = this.#graphql(`pullRequests(states:OPEN, first:100, after:$after, orderBy:{field:CREATED_AT, direction:ASC}) { pageInfo { hasNextPage endCursor } nodes { number headRefOid } }\n${selection(numbers)}`, after);
      keep(repo, numbers);
      const open = repo.pullRequests;
      if (!Array.isArray(open?.nodes) || open.nodes.some(node => !Number.isSafeInteger(node?.number) || !SHA.test(node.headRefOid || '')) || typeof open.pageInfo?.hasNextPage !== 'boolean') throw new Unread('the open pull requests could not be read');
      for (const { number, headRefOid } of open.nodes) if (number !== own && !members.has(number) && held.has(headRefOid)) others.set(number, headRefOid);
      if (!open.pageInfo.hasNextPage) break;
      if (page === MAX_OPEN_PAGES) throw new Unread('this repository has more open pull requests than Toolkit reads');
      after = open.pageInfo.endCursor;
    }
    if (others.size) keep(this.#graphql(selection([...others.keys()])), [...others.keys()]);
    for (const [number, head] of others) members.set(number, head);
    return comments;
  }

  #graphql(selection, after = null) {
    const [owner, name] = this.#repository.split('/');
    const unread = new Unread('GitHub did not answer the read of its members');
    const timeoutMs = this.#left();
    let response;
    try {
      response = this.#transport().request('POST', 'graphql', { query: `query trainMembers($owner:String!,$name:String!${/\$after/.test(selection) ? ',$after:String' : ''}){repository(owner:$owner,name:$name){${selection}}}`,
        variables: { owner, name, ...(/\$after/.test(selection) ? { after } : {}) } }, { timeoutMs });
    } catch { throw unread; }
    const repo = response?.json?.data?.repository;
    if (response?.status !== 200 || response.json.errors?.length || !repo) throw unread;
    return repo;
  }
}

// The merge hold's refusal for a merge ({ pr, sha }) of `pull` on its standing answer ({ root, base,
// repository }, base a function), or null where that merge does not wait for the owner. `deny` words it.
function riskyTrain(merge, pull, { root, base, repository }, { transport, deadline, deny }) {
  const why = new TrainOwner({ cwd: root, base: base(), repository, transport, deadline }).reason({ number: merge.pr, body: pull?.body }, merge.sha.toLowerCase());
  return why ? deny(`task auto-merge is on for ${repository}, but ${why}`) : null;
}

module.exports = Object.freeze({ TrainOwner, memberTier, riskyRows, riskyTrain });
