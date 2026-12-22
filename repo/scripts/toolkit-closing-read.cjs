'use strict';

// The closing check's GitHub reads for one merge, kept few (toolkit-merge-hold.cjs passes a ClosingRead to the
// issue closure guard as its transport):
//   - ClosingRead: one GraphQL call for the pull request, its commit messages and the issues they close, each
//     with its sub-issues, answered to the guard in REST's shapes;
//   - KeptIssues: which issues the last check of this landing had to ask about, so its retry asks for them with
//     the pull request, in one call.
// The failure they prevent: the guard read one thing at a time (the pull request, its commits, two reads an
// issue, the pull request again), and every retry started again, so on a busy computer a merge the owner had
// approved was refused alike on every try. Neither decides anything: the guard judges what it is given as before, an
// answer the call does not hold is read on its own as before, and no answer is ever kept.

const { KeptFiles, QUESTIONS_MINUTES, userOf } = require('./toolkit-landing-reads.cjs');

const SHA = /^[0-9a-f]{40}$/;
const ISSUE = /^([a-z0-9_.-]+\/[a-z0-9_.-]+)#([1-9][0-9]{0,9})$/;
const PAGE = 100;
// The issues read in one call, each with up to a hundred sub-issues. Any more are read in the next call.
const ISSUES_A_CALL = 20;

const keyOf = (repository, number) => `${repository.toLowerCase()}#${number}`;
const issuePart = (number, index) => `i${index}: issueOrPullRequest(number:${number}) { __typename
  ... on PullRequest { number state }
  ... on Issue { number state body subIssuesSummary { total } subIssues(first:${PAGE}) { pageInfo { hasNextPage } nodes { number state url subIssuesSummary { total } } } } }`;
const PULL_FIELDS = `number title body author { __typename login } headRefOid
  commits(first:${PAGE}) { totalCount nodes { commit { oid message } } }`;

// One issue in REST's shape, and its sub-issues or null when the call does not hold them all.
function issueOf(node) {
  const state = node.state.toLowerCase();
  if (node.__typename === 'PullRequest') return { issue: { number: node.number, state, pull_request: {} }, children: null };
  const children = node.subIssues.pageInfo.hasNextPage ? null : node.subIssues.nodes.map(child => {
    const at = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/issues\/(\d+)$/.exec(child?.url || '');
    return at && Number(at[2]) === child.number ? { number: child.number, state: child.state.toLowerCase(), url: `https://api.github.com/repos/${at[1]}/issues/${at[2]}`, sub_issues_summary: { total: child.subIssuesSummary.total } } : null;
  });
  return { issue: { number: node.number, state, body: node.body || null, sub_issues_summary: { total: node.subIssuesSummary.total } }, children: children?.every(Boolean) ? children : null };
}

// Which issues the last closing check of one landing (pull request `pr` of `repository` at `head`) had to ask
// about, as `owner/name#n`. Never what GitHub answered: the retry asks again for all of it.
class KeptIssues {
  #files;
  #key;

  constructor(registryOptions, { repository, pr, head }) {
    this.#files = new KeptFiles(registryOptions, 'closing-questions', { maxAgeMs: QUESTIONS_MINUTES * 60 * 1000 });
    this.#key = { repository: repository.toLowerCase(), pr, head };
  }

  last() {
    const issues = this.#files.get(this.#key)?.issues;
    return Array.isArray(issues) ? issues.filter(issue => ISSUE.test(issue)) : [];
  }

  ask(issues) { this.#files.put(this.#key, { issues }); }
}

// The closure guard's transport for the merge of pull request `pr` of `repository`: `request` answers the reads
// one call can hold from that call, and passes the rest to `transport` (programme-state.cjs GitHubTransport).
// `kept` is a KeptIssues, or null. A call that did not finish throws, as the transport does, since asking again
// in more calls takes longer still; one GitHub refused (no GraphQL in a cloud session, a spent limit) leaves
// every read to REST, and answers { again: true }: the guard starts that read afresh, in the time left after it.
class ClosingRead {
  #transport;
  #repository;
  #pr;
  #kept;
  #wanted;
  #pull = null;
  #commits = null;
  #issues = new Map();
  #refused = false;
  // Whether a read came after the pull request was last read, so what is held of it may be old.
  #later = false;

  constructor({ transport, repository, pr, kept = null }) {
    this.#transport = transport;
    this.#repository = repository.toLowerCase();
    this.#pr = pr;
    this.#kept = kept;
    this.#wanted = kept?.last() || [];
  }

  // The guard names the issues its texts close before it reads the first one ({ repository, number } each).
  closes(targets) { this.#want([...new Set([...targets.map(({ repository, number }) => keyOf(repository, number)), ...this.#wanted])]); }

  request(method, apiPath, body, options) {
    const before = this.#refused;
    const held = method === 'GET' && !before ? this.#answer(apiPath, options) : null;
    if (held) return { status: 200, json: held };
    if (this.#refused !== before) return { again: true };
    this.#later = true;
    return this.#transport.request(method, apiPath, body, options);
  }

  #want(issues) {
    this.#wanted = issues;
    this.#kept?.ask(issues);
  }

  #answer(apiPath, options) {
    const own = `repos/${this.#repository}/pulls/${this.#pr}`;
    // The pull request as the newest call gave it. The guard reads it first and last, to see a change between: once
    // anything was read after that call it is asked again, and each later call reads it with the issues.
    if (apiPath === own) {
      if (!this.#pull || this.#later) this.#read(this.#missing(), options);
      return this.#refused ? null : this.#pull;
    }
    const list = /^(.+)\?per_page=100&page=([1-9]\d*)$/.exec(apiPath);
    const page = rows => rows && rows.slice((list[2] - 1) * PAGE, list[2] * PAGE);
    if (list?.[1] === `${own}/commits`) return page(this.#commits);
    const issue = /^repos\/([^/]+\/[^/]+)\/issues\/(\d+)(\/sub_issues)?$/.exec(list ? list[1] : apiPath);
    if (!issue || Boolean(issue[3]) !== Boolean(list)) return null;
    const key = keyOf(issue[1], issue[2]);
    if (!this.#issues.has(key)) {
      // With it, every other issue the check will ask about: the rest it names and the sub-issues with their own.
      if (!this.#wanted.includes(key)) this.#want([...new Set([...this.#wanted, key, ...this.#nested()])]);
      this.#read([key, ...this.#missing().filter(other => other !== key)], options);
    }
    const found = this.#refused ? null : this.#issues.get(key);
    return found ? list ? page(found.children) : found.issue : null;
  }

  #missing() { return this.#wanted.filter(key => !this.#issues.has(key)); }

  #nested() {
    return [...this.#issues.values()].flatMap(found => found?.children || []).filter(child => child.sub_issues_summary.total !== 0)
      .map(child => keyOf(/repos\/([^/]+\/[^/]+)\//.exec(child.url)[1], child.number));
  }

  // Reads the pull request and `issues` in one call. Nothing it holds is used when GitHub refused any of it but
  // an issue it does not have, which is left to REST.
  #read(issues, options) {
    const asked = issues.slice(0, ISSUES_A_CALL).map(key => ISSUE.exec(key)).filter(Boolean).map(([key, repository, number]) => ({ key, repository, number }));
    const repositories = [...new Set([this.#repository, ...asked.map(entry => entry.repository)])];
    const query = `query { ${repositories.map((repository, at) => {
      const [owner, name] = repository.split('/');
      const parts = asked.map((entry, index) => (entry.repository === repository ? issuePart(entry.number, index) : '')).filter(Boolean);
      return `r${at}: repository(owner:${JSON.stringify(owner)},name:${JSON.stringify(name)}) { ${at ? '' : `pullRequest(number:${this.#pr}) { ${PULL_FIELDS} }`} ${parts.join(' ')} }`;
    }).join(' ')} }`;
    const response = this.#transport.request('POST', 'graphql', { query }, options);
    this.#later = false;
    const { data, errors = [] } = response?.status === 200 && response.json ? response.json : {};
    const pull = data?.r0?.pullRequest;
    if (!pull || pull.number !== this.#pr || !errors.every(error => error.type === 'NOT_FOUND' && /^(?:i\d+|r[1-9]\d*)$/.test(error.path?.at(-1) || ''))) {
      this.#refused = true;
      // In case it was the issues GitHub would not read, they are forgotten, and the next try asks for the pull
      // request alone first. A check that names its issues only after this (`closes`) keeps them again, so its
      // next try asks for them with the pull request once more.
      if (issues.length) this.#kept?.ask([]);
      return;
    }
    this.#pull = { number: pull.number, title: pull.title, body: pull.body || null, user: userOf(pull.author), commits: pull.commits.totalCount, head: { sha: pull.headRefOid } };
    const commits = pull.commits.nodes;
    this.#commits = commits.length === pull.commits.totalCount ? commits.map(({ commit }) => ({ sha: commit.oid, commit: { message: commit.message } })) : null;
    for (const [index, { key, repository }] of asked.entries()) {
      const node = data[`r${repositories.indexOf(repository)}`]?.[`i${index}`];
      this.#issues.set(key, node ? issueOf(node) : null);
    }
  }
}

// The ClosingRead for one merge ({ repository, pr, sha }): its retry goes on from what this try asked only when
// the merge names its full head.
function closingRead(merge, { transport, registryOptions = {} }) {
  const head = String(merge.sha || '').toLowerCase();
  return new ClosingRead({ transport, repository: merge.repository, pr: merge.pr, kept: SHA.test(head) ? new KeptIssues(registryOptions, { repository: merge.repository, pr: merge.pr, head }) : null });
}

module.exports = Object.freeze({ ClosingRead, closingRead });
