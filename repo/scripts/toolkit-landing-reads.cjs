'use strict';

// The merge train finder's GitHub reads, kept few (toolkit-merge-train-finder.cjs GitHubFacts uses both):
//   - OpenPullsRead: one GraphQL call for what judging the open pull requests takes (the signed-in login, the
//     default branch's head and checks, and every open pull request with its comments, files and checks), and
//     one more for the task pages a verdict names;
//   - KeptReads: the answers about exact commits a read that ran out of time had finished, for its retry.
// The failure they prevent: the lone landing check runs inside a hook's time, and one `gh` process a fact
// (about 28 with nine pull requests open) used that time up on a busy computer, on every retry alike, so no
// merge got through. Neither decides anything: an answer they do not hold is read on its own as before.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const requiredChecks = require('../../skills/github-program-reconciler/scripts/required-checks.cjs');
const reviewCap = require('../../skills/github-program-reconciler/scripts/review-cap.cjs');

const SHA = /^[0-9a-f]{40}$/;
const PULLS_A_PAGE = 20;
const TASKS_A_CALL = 50;
const contexts = (after = '') => `contexts(first:100${after}) { pageInfo { hasNextPage endCursor } nodes { __typename ... on CheckRun { ${requiredChecks.ROLLUP_CHECK_RUN} } ... on StatusContext { context state } } }`;
const pullsQuery = after => `query($owner:String!,$name:String!) { viewer { login } repository(owner:$owner,name:$name) { nameWithOwner
  defaultBranchRef { name target { ... on Commit { oid committedDate statusCheckRollup { ${contexts()} } } } }
  pullRequests(states:OPEN,first:${PULLS_A_PAGE}${after ? `,after:${JSON.stringify(after)}` : ''},orderBy:{field:CREATED_AT,direction:DESC}) { pageInfo { hasNextPage endCursor } nodes {
    number title body isDraft author { __typename login } baseRefName headRefName headRefOid headRepository { nameWithOwner }
    files(first:100) { pageInfo { hasNextPage } nodes { path } }
    comments(last:100) { pageInfo { hasPreviousPage } nodes { body url author { __typename login } authorAssociation createdAt updatedAt } }
    commits(last:1) { nodes { commit { oid statusCheckRollup { ${contexts()} } } } } } } } }`;

// Who wrote something, as REST names them: an App's login ends in `[bot]` there.
const userOf = author => (author ? { login: author.__typename === 'Bot' ? `${author.login.replace(/\[bot\]$/, '')}[bot]` : author.login, type: author.__typename } : null);

// What one call reads about `repository`'s open pull requests, in REST's shapes. `run(args)` runs gh and
// gives its result; one that did not finish (result.error) throws, since asking again in more calls takes
// longer still. One GitHub refused (a spent GraphQL limit, a server error, a missing permission) reads null,
// and so does any list this call cut short, so the caller reads that one through REST.
class OpenPullsRead {
  #repository;
  #run;
  #open;
  #checks = new Map();
  #tasks = new Map();
  #tasksRefused = false;

  constructor({ repository, run }) {
    this.#repository = repository;
    this.#run = run;
  }

  // { repo, errors } of one query, or null when GitHub refused it. gh prints the answer even when GitHub
  // adds errors to it, and ends with 1.
  #ask(query) {
    const [owner, name] = this.#repository.split('/');
    const result = this.#run(['api', 'graphql', '-f', `owner=${owner}`, '-f', `name=${name}`, '-f', `query=${query}`]);
    if (result.error) throw new Error(`could not read the open pull requests of ${this.#repository}: ${result.error.message}`);
    try {
      const { data, errors = [] } = JSON.parse(result.stdout);
      return data?.repository ? { viewer: data.viewer, repo: data.repository, errors } : null;
    } catch { return null; }
  }

  // { defaultBranch, main: { head, committedAt }, viewer, pulls }, or null when GitHub refused the read.
  open() {
    if (this.#open === undefined) this.#open = this.#read();
    return this.#open;
  }

  #read() {
    const nodes = new Map();
    let first = null;
    for (let after = null, more = true; more;) {
      const answer = this.#ask(pullsQuery(after));
      const page = answer?.repo.pullRequests;
      if (!page || answer.errors.length) return null;
      first ??= answer;
      for (const node of page.nodes) nodes.set(node.number, node);
      more = page.pageInfo.hasNextPage;
      after = page.pageInfo.endCursor;
    }
    const { defaultBranchRef: branch, nameWithOwner } = first.repo;
    const main = branch?.target;
    if (!SHA.test(main?.oid || '') || !Number.isFinite(Date.parse(main.committedDate)) || ![...nodes.values()].every(node => SHA.test(node.headRefOid))) return null;
    this.#checks.set(main.oid, main.statusCheckRollup);
    const pulls = [...nodes.values()].map(node => {
      const commit = node.commits.nodes[0]?.commit;
      // A pull request pushed to a moment ago may still list its last commit's checks.
      if (commit?.oid === node.headRefOid) this.#checks.set(commit.oid, commit.statusCheckRollup);
      return { number: node.number, title: node.title, body: node.body, draft: node.isDraft, user: userOf(node.author),
        base: { ref: node.baseRefName, repo: { full_name: nameWithOwner } },
        head: { ref: node.headRefName, sha: node.headRefOid, repo: node.headRepository ? { full_name: node.headRepository.nameWithOwner } : null } };
    });
    this.#nodes = nodes;
    return { defaultBranch: branch.name, main: { head: main.oid, committedAt: main.committedDate }, viewer: first.viewer?.login ?? null, pulls };
  }
  #nodes = new Map();

  // A pull request's comments and changed files, or null when the read does not hold them all.
  comments(number) {
    const list = this.open() && this.#nodes.get(number)?.comments;
    if (!list || list.pageInfo.hasPreviousPage) return null;
    return list.nodes.map(node => ({ body: node.body, html_url: node.url, user: userOf(node.author), author_association: node.authorAssociation, created_at: node.createdAt, updated_at: node.updatedAt }));
  }
  files(number) {
    const list = this.open() && this.#nodes.get(number)?.files;
    return !list || list.pageInfo.hasNextPage ? null : list.nodes.map(node => node.path);
  }

  // The check contexts at `sha` (required-checks.cjs fromRollup), a list of over a hundred read on to its
  // end, or null when the read holds none for that commit.
  checks(sha) {
    if (!this.open() || !this.#checks.has(sha)) return null;
    let page = this.#checks.get(sha)?.contexts;
    const nodes = [...(page?.nodes || [])];
    while (page?.pageInfo.hasNextPage) {
      const answer = this.#ask(`query($owner:String!,$name:String!) { repository(owner:$owner,name:$name) { c0: object(oid:"${sha}") { ... on Commit { statusCheckRollup { ${contexts(`, after:${JSON.stringify(page.pageInfo.endCursor)}`)} } } } } }`);
      page = answer && !answer.errors.length ? answer.repo.c0?.statusCheckRollup?.contexts : null;
      if (!page) return null;
      nodes.push(...page.nodes);
    }
    return requiredChecks.stopIfRunsHidden(nodes.map(requiredChecks.fromRollup));
  }

  // Task `number`'s page text (review-cap.cjs taskPageText; null when GitHub has no such page), read in one
  // call with the other tasks `wanted()` names, or undefined when GitHub refused the read.
  task(number, wanted) {
    if (!this.#tasks.has(number)) {
      if (this.#tasksRefused || !this.open()) return undefined;
      const batch = [...new Set([number, ...wanted()])].filter(task => !this.#tasks.has(task)).slice(0, TASKS_A_CALL);
      const answer = this.#ask(`query($owner:String!,$name:String!) { repository(owner:$owner,name:$name) { ${batch.map(task => `t${task}: issueOrPullRequest(number:${task}) { __typename ... on Issue { body } }`).join(' ')} } }`);
      if (!answer || answer.errors.some(error => error.type !== 'NOT_FOUND')) { this.#tasksRefused = true; return undefined; }
      for (const task of batch) this.#tasks.set(task, reviewCap.taskPageText(answer.repo[`t${task}`]));
    }
    return this.#tasks.get(number);
  }
}

// A read whose answer can never change: what two exact commits hold between them, one exact commit, or a file
// at one. A branch name, a pull request, its comments and its checks can change, so they are never kept.
const PINNED = /^repos\/[^/]+\/[^/]+\/(?:compare\/[0-9a-f]{40}\.\.\.[0-9a-f]{40}|commits\/[0-9a-f]{40}|contents\/[^?]+\?ref=[0-9a-f]{40})$/;
const MAX_KEPT = 100;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

// The pinned answers this computer already read, in Toolkit's user-state (merge-train/landing-reads/, one file
// an answer, never used once a day old, and removed then or past the newest MAX_KEPT when the next one is
// kept), so a landing check that ran out of time goes on from there when it is retried. A file that cannot be
// read or written only costs its read again.
class KeptReads {
  #folder;
  #pruned = false;

  constructor(registryOptions = {}) {
    this.#folder = path.join(require('./toolkit-user-state.cjs').userStateDirectory(registryOptions), 'merge-train', 'landing-reads');
  }

  // `spawn` with each pinned `gh api` read answered from here when it can be, and kept when it was not.
  spawn(spawn) {
    return (file, args, options) => {
      if (!args.some(arg => PINNED.test(arg))) return spawn(file, args, options);
      const kept = path.join(this.#folder, `${crypto.createHash('sha256').update(JSON.stringify(args)).digest('hex')}.json`);
      const stdout = this.#get(kept, args);
      if (stdout !== null) return { status: 0, stdout, stderr: '' };
      const result = spawn(file, args, options);
      if (!result.error && result.status === 0) this.#put(kept, args, result.stdout);
      return result;
    };
  }

  #get(file, args) {
    try {
      if (Date.now() - fs.statSync(file).mtimeMs > MAX_AGE_MS) return null;
      const entry = JSON.parse(fs.readFileSync(file, 'utf8'));
      return JSON.stringify(entry.args) === JSON.stringify(args) && typeof entry.stdout === 'string' ? entry.stdout : null;
    } catch { return null; }
  }

  #put(file, args, stdout) {
    try {
      fs.mkdirSync(this.#folder, { recursive: true });
      this.#prune();
      const temp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(temp, JSON.stringify({ args, stdout }), { mode: 0o600 });
      // Dated by this process's clock, which judges its age; a file server's clock may differ.
      const now = new Date();
      fs.utimesSync(temp, now, now);
      fs.renameSync(temp, file);
    } catch { /* read again next time */ }
  }

  #prune() {
    if (this.#pruned) return;
    this.#pruned = true;
    const files = fs.readdirSync(this.#folder).map(name => path.join(this.#folder, name)).map(file => ({ file, at: fs.statSync(file).mtimeMs })).sort((a, b) => b.at - a.at);
    for (const [index, { file, at }] of files.entries()) if (index >= MAX_KEPT || Date.now() - at > MAX_AGE_MS) fs.rmSync(file, { force: true });
  }
}

module.exports = Object.freeze({ KeptReads, OpenPullsRead });
