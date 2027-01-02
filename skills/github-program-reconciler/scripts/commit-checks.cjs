'use strict';

// Every check at a commit, the one list that says a check is green: the landing check before a merge
// (repo/scripts/toolkit-landing-reads.cjs) and the programme's pull request reads (programme-state.cjs
// ProgrammeGraphReader) both read it here. A commit's statusCheckRollup is a shorter list: GitHub leaves out of it
// the runs started by hand, on a schedule, or by an issue, a comment or another workflow. The failure this
// prevents: a required check with a failed or running run started by hand, beside a pass, reading green.

const requiredChecks = require('./required-checks.cjs');

const HEADS_A_CALL = 20;
const SUITES_A_HEAD = 50;
// The most pages of check suites read for one commit (as required-checks.cjs readRest): past them the list is
// not whole, and nothing reads as green from it.
const PAGES = 10;

// A commit's checks: the runs in its check suites and its commit statuses. LATEST is what REST lists: a rerun
// job's earlier attempts are left out.
const checkSuites = (first, after = null) => `checkSuites(first:${first}${after ? `,after:${JSON.stringify(after)}` : ''}) { pageInfo { hasNextPage endCursor } nodes {
  status app { databaseId } workflowRun { event file { path repositoryName } workflow { resourcePath } }
  checkRuns(first:100,filterBy:{checkType:LATEST}) { pageInfo { hasNextPage } nodes { databaseId name status conclusion } } } }`;
const commitChecks = suites => `status { contexts { context state } } ${checkSuites(suites)}`;
// The short list, with `required` (GitHub's isRequired flag for one pull request, which check suites do not carry),
// and what one commit's answer to it holds: { complete, contexts }.
const rollup = (required = '') => `statusCheckRollup { contexts(first:100) { pageInfo { hasNextPage } nodes { __typename ... on CheckRun { ${requiredChecks.ROLLUP_CHECK_RUN} ${required} } ... on StatusContext { context state ${required} } } } }`;
const shortList = commit => {
  const list = commit?.statusCheckRollup?.contexts;
  return { complete: !list?.pageInfo?.hasNextPage, contexts: requiredChecks.stopIfRunsHidden((list?.nodes || []).map(requiredChecks.fromRollup)) };
};
const headPart = (sha, index, selection) => `c${index}: object(oid:"${sha}") { ... on Commit { ${selection} } }`;

// The workflow file REST names for a check suite's workflow run: a file in `repository`, or the `dynamic/...`
// name of a workflow GitHub manages itself, which has no file here. Null when the answer names neither, as for
// an organisation's required workflow, whose file is another repository's.
function workflowPath(run, repository) {
  if (run.file) return run.file.repositoryName === repository && !requiredChecks.REQUIRED_WORKFLOW.test(run.workflow?.resourcePath || '') ? run.file.path : null;
  const managed = run.event === 'dynamic' && /^\/[^/]+\/[^/]+\/actions\/workflows\/([\w.-]+(?:\/[\w.-]+)+)$/.exec(run.workflow?.resourcePath || '');
  return managed ? `dynamic/${managed[1]}` : null;
}

// One check suite's runs as contexts (required-checks.cjs fromRollup), or null when this answer does not hold
// what REST does: over a hundred runs, or a GitHub Actions run whose workflow file it does not name. A workflow run that
// is not finished is one more (openRun), also with no job yet.
function suiteContexts(suite, repository) {
  const { app, workflowRun: run, checkRuns, status } = suite || {};
  if (!checkRuns || checkRuns.pageInfo.hasNextPage || !checkRuns.nodes.every(Boolean)) return null;
  const file = run ? workflowPath(run, repository) : null, open = requiredChecks.openRun(file, status);
  if (!checkRuns.nodes.length) return open;
  if (!app || (!file && (run || app.databaseId === requiredChecks.ACTIONS_APP))) return null;
  const checkSuite = { app, workflowRun: run ? { event: run.event, file: { path: file } } : null };
  return [...checkRuns.nodes.map(node => requiredChecks.fromRollup({ __typename: 'CheckRun', ...node, checkSuite })), ...open];
}

const statusContexts = commit => (commit.status?.contexts || []).map(status => requiredChecks.fromRollup({ __typename: 'StatusContext', ...status }));

// Whether a pull request whose checks came from the short list may be green, so its whole list must be read.
// `pr`: { state, head, rollupOid, complete, contexts }; `required`: the check names the caller judges by, or
// null when it has not said. False only when it cannot read green whatever else ran: it is finished, its list is
// cut short or not at its head, or a required check there failed or still runs.
function mayBeGreen(pr, required = null) {
  if (pr.complete !== true || pr.rollupOid !== pr.head || ['MERGED', 'CLOSED'].includes(pr.state)) return false;
  const names = [...new Set([...pr.contexts.filter(context => context.required).map(context => context.name), ...(required || [])])];
  if (!names.length) return required === null;
  return [...requiredChecks.checkResults(pr.contexts, names).values()].every(check => !['failed', 'pending'].includes(check.result));
}

// The whole list of checks at commits of `repository`. `ask(selection)` runs a GraphQL read of the repository's
// fields and gives its `repository`, or null when GitHub refused it; `get(endpoint)` is a REST read, as
// required-checks.cjs readRest takes it.
class CommitChecks {
  #ask;
  #get;
  #repository;
  constructor({ repository, ask, get }) {
    this.#repository = repository;
    this.#ask = ask;
    this.#get = get;
  }

  // Every check at each commit of `shas`: Map<sha, { contexts, complete }>, null for one GitHub did not give.
  // A run whose workflow file the answer does not name reads as its own name's unknown (checkResult), and a
  // list that is not whole is not `complete`, so neither ever reads green.
  at(shas) {
    const found = new Map();
    const unique = [...new Set(shas)];
    for (let start = 0; start < unique.length; start += HEADS_A_CALL) {
      const batch = unique.slice(start, start + HEADS_A_CALL);
      const repo = this.#ask(`nameWithOwner ${batch.map((sha, index) => headPart(sha, index, commitChecks(SUITES_A_HEAD))).join(' ')}`);
      for (const [index, sha] of batch.entries()) found.set(sha, repo?.[`c${index}`] ? this.#whole(sha, repo[`c${index}`], repo.nameWithOwner) : null);
    }
    return found;
  }

  // Gives each of `pulls` (Map<number, facts>) that may be green (mayBeGreen) its whole list, in place of the
  // short one; GitHub's required flags, which only the short list carries, stay on their names.
  // { refused }: the numbers GitHub did not give, whose facts stand as they were.
  confirm(pulls, required = null) {
    const asked = [...pulls].filter(([, pr]) => mayBeGreen(pr, required)).map(([number]) => number);
    const lists = this.at(asked.map(number => pulls.get(number).head));
    const refused = [];
    for (const number of asked) {
      const pr = pulls.get(number);
      const whole = lists.get(pr.head);
      if (!whole) { refused.push(number); continue; }
      const flagged = new Set(pr.contexts.filter(context => context.required).map(context => context.name));
      Object.assign(pr, { complete: whole.complete, contexts: requiredChecks.stopIfRunsHidden(whole.contexts.map(context => ({ ...context, required: flagged.has(context.name) }))) });
    }
    return { refused };
  }

  // `main`, the default branch's { head, complete, contexts } from the short list, with the runs that list leaves
  // out: those of the check names `required` (required-checks.cjs readNamed), or every check where none is named.
  // Null when GitHub refused it.
  main(main, required) {
    const whole = required?.length ? requiredChecks.readNamed(this.#get, this.#repository, main.head, required, main.contexts) : this.at([main.head]).get(main.head);
    return whole && { ...main, complete: main.complete && whole.complete, contexts: requiredChecks.stopIfRunsHidden(whole.contexts) };
  }

  #whole(sha, commit, repository) {
    const contexts = statusContexts(commit);
    let page = commit.checkSuites;
    for (let read = 1; ; read += 1) {
      if (!page) return { contexts, complete: false };
      for (const suite of page.nodes) {
        const runs = suite?.checkRuns;
        if (!runs || runs.pageInfo.hasNextPage || !runs.nodes.every(Boolean)) return { contexts, complete: false };
        contexts.push(...(suiteContexts(suite, repository) || runs.nodes.map(node => requiredChecks.fromRollup({ __typename: 'CheckRun', ...node, checkSuite: suite }))));
      }
      if (!page.pageInfo.hasNextPage) return { contexts, complete: true };
      if (read === PAGES) return { contexts, complete: false };
      page = this.#ask(headPart(sha, 0, checkSuites(100, page.pageInfo.endCursor)))?.c0?.checkSuites;
    }
  }
}

module.exports = Object.freeze({ CommitChecks, HEADS_A_CALL, checkSuites, commitChecks, headPart, mayBeGreen, rollup, shortList, suiteContexts });
