'use strict';

// The merge train finder's GitHub reads, kept few (toolkit-merge-train-finder.cjs GitHubFacts uses both):
//   - OpenPullsRead: one GraphQL call for what judging the open pull requests takes (the signed-in login, the
//     default branch's head and checks, and every open pull request with its comments and files), one more
//     for the checks at the open heads once one is asked for, and one for the task pages a verdict names;
//   - KeptReads: the answers about exact commits a read that ran out of time had finished, for its retry;
//   - KeptQuestions: which heads and task pages the last check had to ask about, so its retry asks for them
//     with the open pull requests, in one call.
// The failures they prevent: the lone landing check runs inside a hook's time, and one `gh` process a fact
// (about 28 with nine pull requests open) used that time up on a busy computer, on every retry alike, so no
// merge got through; then, at 100% CPU, even three calls one after another did. None decides anything: an
// answer they do not hold is read on its own as before, and no answer that can change is ever kept.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const requiredChecks = require('../../skills/github-program-reconciler/scripts/required-checks.cjs');
const reviewCap = require('../../skills/github-program-reconciler/scripts/review-cap.cjs');

const SHA = /^[0-9a-f]{40}$/;
// GitHub stops a query that reads too much (RESOURCE_LIMITS_EXCEEDED): twenty busy pull requests and their
// checks are past that in one call, and well inside it in two.
const PULLS_A_PAGE = 20;
const HEADS_A_CALL = 20;
const TASKS_A_CALL = 50;
// The heads whose checks fit beside a full page of pull requests in one call: eight did and twelve were past
// GitHub's limit, read live on 19 December 2026.
const HEADS_BESIDE_PULLS = 6;
// A commit's checks: the runs in its check suites and its commit statuses. Its statusCheckRollup is a shorter
// list: GitHub leaves out of it the runs started by hand, on a schedule, or by an issue, a comment or another
// workflow, so a failed or running required check could go unseen. LATEST is what REST lists: a rerun job's
// earlier attempts are left out.
const checkSuites = (first, after = '') => `checkSuites(first:${first}${after}) { pageInfo { hasNextPage endCursor } nodes {
  app { databaseId } workflowRun { event file { path repositoryName } workflow { resourcePath } }
  checkRuns(first:100,filterBy:{checkType:LATEST}) { pageInfo { hasNextPage } nodes { databaseId name status conclusion } } } }`;
const commitChecks = suites => `status { contexts { context state } } ${checkSuites(suites)}`;
const headPart = (sha, index, selection) => `c${index}: object(oid:"${sha}") { ... on Commit { ${selection} } }`;
const taskPart = number => `t${number}: issueOrPullRequest(number:${number}) { __typename ... on Issue { body } }`;
const pullsQuery = (after, { heads = [], tasks = [] } = {}) => `query($owner:String!,$name:String!) { viewer { login } repository(owner:$owner,name:$name) { nameWithOwner
  defaultBranchRef { name target { ... on Commit { oid committedDate ${commitChecks(100)} } } }
  pullRequests(states:OPEN,first:${PULLS_A_PAGE}${after ? `,after:${JSON.stringify(after)}` : ''},orderBy:{field:CREATED_AT,direction:DESC}) { pageInfo { hasNextPage endCursor } nodes {
    number title body isDraft author { __typename login } baseRefName headRefName headRefOid headRepository { nameWithOwner }
    files(first:100) { pageInfo { hasNextPage } nodes { path } }
    comments(last:100) { pageInfo { hasPreviousPage } nodes { body url author { __typename login } authorAssociation createdAt updatedAt } }
  } } ${[...heads.map((sha, index) => headPart(sha, index, commitChecks(50))), ...tasks.map(taskPart)].join(' ')} } }`;

// Who wrote something, as REST names them: an App's login ends in `[bot]` there.
const userOf = author => (author ? { login: author.__typename === 'Bot' ? `${author.login.replace(/\[bot\]$/, '')}[bot]` : author.login, type: author.__typename } : null);

// The workflow file REST names for a check suite's workflow run: a file in `repository`, or the `dynamic/...`
// name of a workflow GitHub manages itself, which has no file here. Null when the answer names neither, as for
// an organisation's required workflow, whose file is another repository's.
function workflowPath(run, repository) {
  if (run.file) return run.file.repositoryName === repository && !requiredChecks.REQUIRED_WORKFLOW.test(run.workflow?.resourcePath || '') ? run.file.path : null;
  const managed = run.event === 'dynamic' && /^\/[^/]+\/[^/]+\/actions\/workflows\/([\w.-]+(?:\/[\w.-]+)+)$/.exec(run.workflow?.resourcePath || '');
  return managed ? `dynamic/${managed[1]}` : null;
}

// One check suite's runs as contexts (required-checks.cjs fromRollup), or null when this answer does not hold
// what REST does: over a hundred runs, or a GitHub Actions run whose workflow file it does not name.
function suiteContexts(suite, repository) {
  const { app, workflowRun: run, checkRuns } = suite || {};
  if (!checkRuns || checkRuns.pageInfo.hasNextPage || !checkRuns.nodes.every(Boolean)) return null;
  if (!checkRuns.nodes.length) return [];
  const file = run ? workflowPath(run, repository) : null;
  if (!app || (!file && (run || app.databaseId === requiredChecks.ACTIONS_APP))) return null;
  const checkSuite = { app, workflowRun: run ? { event: run.event, file: { path: file } } : null };
  return checkRuns.nodes.map(node => requiredChecks.fromRollup({ __typename: 'CheckRun', ...node, checkSuite }));
}

// What a few calls read about `repository`'s open pull requests, in REST's shapes. `run(args)` runs gh and
// gives its result; one that did not finish (result.error) throws, since asking again in more calls takes
// longer still. One GitHub refused (a spent GraphQL limit, a server error, a missing permission) reads null,
// and so does any list these calls cut short, so the caller reads that one through REST.
class OpenPullsRead {
  #repository;
  #run;
  #open;
  #commits = new Map();
  #tasks = new Map();
  #tasksRefused = false;
  #asked;

  // `asked` is what the last check had to ask (KeptQuestions), or null: { heads, tasks }, read with the open
  // pull requests. `tooMuch()` is told when GitHub would not read that much in one call.
  #tooMuch;
  constructor({ repository, run, asked = null, tooMuch = () => {} }) {
    this.#repository = repository;
    this.#run = run;
    this.#asked = asked;
    this.#tooMuch = tooMuch;
  }

  // { repo, errors } of one query, or null when GitHub refused it. gh prints the answer even when GitHub
  // adds errors to it, and ends with 1.
  #ask(query) {
    const [owner, name] = this.#repository.split('/');
    const result = this.#run(['api', 'graphql', '-f', `owner=${owner}`, '-f', `name=${name}`, '-f', `query=${query}`]);
    if (result.error) throw new Error(`could not read the open pull requests of ${this.#repository}: ${result.error.message}`);
    this.#errors = [];
    try {
      const { data, errors = [] } = JSON.parse(result.stdout);
      this.#errors = errors;
      return data?.repository ? { viewer: data.viewer, repo: data.repository, errors } : null;
    } catch { return null; }
  }

  #errors = [];

  // { defaultBranch, main: { head, committedAt }, viewer, pulls }, or null when GitHub refused the read.
  open() {
    if (this.#open === undefined) this.#open = this.#read();
    return this.#open;
  }

  #read() {
    const nodes = new Map();
    let first = null;
    const together = this.#asked && this.#together();
    for (let after = null, more = true; more;) {
      const answer = first ? this.#ask(pullsQuery(after)) : together || this.#ask(pullsQuery(null));
      const page = answer?.repo.pullRequests;
      if (!page || (answer !== together && answer.errors.length)) return null;
      first ??= answer;
      for (const node of page.nodes) nodes.set(node.number, node);
      more = page.pageInfo.hasNextPage;
      after = page.pageInfo.endCursor;
    }
    const { defaultBranchRef: branch, nameWithOwner } = first.repo;
    const main = branch?.target;
    if (!SHA.test(main?.oid || '') || !Number.isFinite(Date.parse(main.committedDate)) || ![...nodes.values()].every(node => SHA.test(node.headRefOid))) return null;
    this.#name = nameWithOwner;
    this.#commits.set(main.oid, main);
    const pulls = [...nodes.values()].map(node => ({ number: node.number, title: node.title, body: node.body, draft: node.isDraft, user: userOf(node.author),
      base: { ref: node.baseRefName, repo: { full_name: nameWithOwner } },
      head: { ref: node.headRefName, sha: node.headRefOid, repo: node.headRepository ? { full_name: node.headRepository.nameWithOwner } : null } }));
    this.#nodes = nodes;
    if (together) {
      // A commit GitHub no longer has is left to be asked for as before.
      for (const [index, sha] of this.#asked.heads.entries()) if (together.repo[`c${index}`]) this.#commits.set(sha, together.repo[`c${index}`]);
      for (const task of this.#asked.tasks) this.#tasks.set(task, reviewCap.taskPageText(together.repo[`t${task}`]));
    }
    return { defaultBranch: branch.name, main: { head: main.oid, committedAt: main.committedDate }, viewer: first.viewer?.login ?? null, pulls };
  }
  #nodes = new Map();
  #name = null;

  // The first page of open pull requests with everything the last check asked about, all read now, or null when
  // GitHub refused it. A task page it does not have is its answer (task below), not a refusal.
  #together() {
    const answer = this.#ask(pullsQuery(null, this.#asked));
    if (answer?.repo.pullRequests && answer.errors.every(error => error.type === 'NOT_FOUND' && /^t\d+$/.test(error.path?.at(-1) || ''))) return answer;
    if (this.#errors.length) this.#tooMuch();
    return null;
  }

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

  // `selection` of each commit of `shas`, read in one call: null for each when GitHub refused any of it.
  #commitsAt(shas, selection) {
    const answer = this.#ask(`query($owner:String!,$name:String!) { repository(owner:$owner,name:$name) { ${shas.map((sha, index) => headPart(sha, index, selection)).join(' ')} } }`);
    return shas.map((sha, index) => (answer && !answer.errors.length ? answer.repo[`c${index}`] : null));
  }

  // The checks read at `sha`: main's with the open pull requests, an open head's in one call with the others'.
  #commit(sha) {
    const open = this.open();
    const heads = open ? [...new Set(open.pulls.map(pull => pull.head.sha))].filter(head => !this.#commits.has(head)) : [];
    if (heads.includes(sha)) {
      const batch = [sha, ...heads.filter(head => head !== sha)].slice(0, HEADS_A_CALL);
      for (const [index, commit] of this.#commitsAt(batch, commitChecks(50)).entries()) this.#commits.set(batch[index], commit);
    }
    return this.#commits.get(sha);
  }

  // The check contexts at `sha`, its check suites read on to the last, or null when the read does not hold that
  // commit or every check at it, so a check it cannot see is never taken for none.
  checks(sha) {
    const commit = this.#commit(sha);
    if (!commit) return null;
    const contexts = (commit.status?.contexts || []).map(status => requiredChecks.fromRollup({ __typename: 'StatusContext', ...status }));
    for (let page = commit.checkSuites; ;) {
      const suites = page?.nodes.map(suite => suiteContexts(suite, this.#name));
      if (!suites || suites.includes(null)) return null;
      contexts.push(...suites.flat());
      if (!page.pageInfo.hasNextPage) return contexts;
      page = this.#commitsAt([sha], checkSuites(100, `,after:${JSON.stringify(page.pageInfo.endCursor)}`))[0]?.checkSuites;
    }
  }

  // Task `number`'s page text (review-cap.cjs taskPageText; null when GitHub has no such page), read in one
  // call with the other tasks `wanted()` names, or undefined when GitHub refused the read.
  task(number, wanted) {
    if (!this.#tasks.has(number)) {
      if (this.#tasksRefused || !this.open()) return undefined;
      const batch = [...new Set([number, ...wanted()])].filter(task => !this.#tasks.has(task)).slice(0, TASKS_A_CALL);
      const answer = this.#ask(`query($owner:String!,$name:String!) { repository(owner:$owner,name:$name) { ${batch.map(taskPart).join(' ')} } }`);
      if (!answer || answer.errors.some(error => error.type !== 'NOT_FOUND')) { this.#tasksRefused = true; return undefined; }
      for (const task of batch) this.#tasks.set(task, reviewCap.taskPageText(answer.repo[`t${task}`]));
    }
    return this.#tasks.get(number);
  }
}

// A read whose answer can never change: what two exact commits hold between them, one exact commit, a file at
// one, or the commits behind one that changed a file. A branch name, a pull request, its comments, its checks and
// which pull requests hold a commit can change, so they are never kept.
const PINNED = /^repos\/[^/]+\/[^/]+\/(?:compare\/[0-9a-f]{40}\.\.\.[0-9a-f]{40}(?:\?per_page=1)?|commits\/[0-9a-f]{40}|contents\/[^?]+\?ref=[0-9a-f]{40}|commits\?sha=[0-9a-f]{40}&path=[^&]+&per_page=100)$/;
const DAY_MS = 24 * 60 * 60 * 1000;
// How long a check's questions are kept for its retry.
const QUESTIONS_MINUTES = 30;

// Small values kept on this computer, in Toolkit's user-state (merge-train/<folder>/, one file a key): never used
// once older than `maxAgeMs`, and removed then or past the newest `most` when the next one is kept. A file that
// cannot be read or written only costs what it held.
class KeptFiles {
  #folder;
  #maxAgeMs;
  #most;
  #pruned = false;

  constructor(registryOptions, folder, { maxAgeMs, most = 100 }) {
    this.#folder = path.join(require('./toolkit-user-state.cjs').userStateDirectory(registryOptions), 'merge-train', folder);
    this.#maxAgeMs = maxAgeMs;
    this.#most = most;
  }

  #file(key) { return path.join(this.#folder, `${crypto.createHash('sha256').update(JSON.stringify(key)).digest('hex')}.json`); }

  // The value kept under `key`, or null.
  get(key) {
    try {
      const file = this.#file(key);
      if (Date.now() - fs.statSync(file).mtimeMs > this.#maxAgeMs) return null;
      const entry = JSON.parse(fs.readFileSync(file, 'utf8'));
      return JSON.stringify(entry.key) === JSON.stringify(key) ? entry.value ?? null : null;
    } catch { return null; }
  }

  // Whether `value` was kept.
  put(key, value) {
    try {
      const file = this.#file(key);
      fs.mkdirSync(this.#folder, { recursive: true });
      this.#prune();
      const temp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(temp, JSON.stringify({ key, value }), { mode: 0o600 });
      // Dated by this process's clock, which judges its age; a file server's clock may differ.
      const now = new Date();
      fs.utimesSync(temp, now, now);
      fs.renameSync(temp, file);
      return true;
    } catch { return false; }
  }

  #prune() {
    if (this.#pruned) return;
    this.#pruned = true;
    const files = fs.readdirSync(this.#folder).map(name => path.join(this.#folder, name)).map(file => ({ file, at: fs.statSync(file).mtimeMs })).sort((a, b) => b.at - a.at);
    for (const [index, { file, at }] of files.entries()) if (index >= this.#most || Date.now() - at > this.#maxAgeMs) fs.rmSync(file, { force: true });
  }
}

// The pinned answers this computer already read, kept a day, so a landing check that ran out of time goes on
// from there when it is retried.
class KeptReads {
  #files;

  constructor(registryOptions = {}) { this.#files = new KeptFiles(registryOptions, 'landing-reads', { maxAgeMs: DAY_MS }); }

  // `spawn` with each pinned `gh api` read answered from here when it can be, and kept when it was not.
  spawn(spawn) {
    return (file, args, options) => {
      if (!args.some(arg => PINNED.test(arg))) return spawn(file, args, options);
      const stdout = this.#files.get(args);
      if (typeof stdout === 'string') return { status: 0, stdout, stderr: '' };
      const result = spawn(file, args, options);
      if (!result.error && result.status === 0) this.#files.put(args, result.stdout);
      return result;
    };
  }
}

// What the last check of one landing (pull request `pr` of `repository` at `head`) had to ask GitHub: the heads
// whose checks and the tasks whose pages it needed. Never what GitHub answered: the retry asks again for all of
// it, in one call, so nothing that may have changed is trusted.
class KeptQuestions {
  #files;
  #key;
  #now;

  constructor(registryOptions, { repository, pr, head }) {
    this.#files = new KeptFiles(registryOptions, 'landing-questions', { maxAgeMs: QUESTIONS_MINUTES * 60 * 1000 });
    this.#key = { repository: repository.toLowerCase(), pr, head };
    const { heads = [], tasks = [], beside = HEADS_BESIDE_PULLS } = this.#files.get(this.#key) || {};
    this.#now = { heads: heads.filter(sha => SHA.test(sha)), tasks: tasks.filter(Number.isSafeInteger), beside };
  }

  // { heads, tasks } to read with the open pull requests, or null when nothing is kept or none fits beside them.
  last() {
    const { heads, tasks, beside } = this.#now;
    return beside && heads.length ? { heads: heads.slice(0, beside), tasks: tasks.slice(0, TASKS_A_CALL) } : null;
  }

  // GitHub would not read that many heads in one call, so the next retry asks for half as many there.
  tooMuch() { this.#keep({ ...this.#now, beside: Math.floor(Math.min(this.#now.beside, this.#now.heads.length) / 2) }); }

  // What this check needs, in place of what the last one did; false when it could not be kept.
  ask({ heads, tasks }) { return this.#keep({ ...this.#now, heads, tasks }); }

  // One more head it turned out to need.
  askHead(sha) { if (!this.#now.heads.includes(sha)) this.#keep({ ...this.#now, heads: [sha, ...this.#now.heads] }); }

  #keep(questions) {
    this.#now = questions;
    return this.#files.put(this.#key, questions);
  }
}

module.exports = Object.freeze({ KeptFiles, KeptQuestions, KeptReads, OpenPullsRead, QUESTIONS_MINUTES, userOf });
