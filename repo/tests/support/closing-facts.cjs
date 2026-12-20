'use strict';

// GitHub's answers to the closing check's reads (toolkit-closing-read.cjs and the issue closure guard), from
// one set of facts in REST's shapes, so the one GraphQL call and the single reads can never disagree here:
//   { pull: { number, title, body, head, user? }, commits: [message], issues: { '<owner/name>#<n>': { state, body?, children?, pull? } } }
// `children` are keys of `issues`. The GraphQL shapes are GitHub's own, read live on 18 December 2026: states
// in capitals, an issue's web address, a missing issue as null beside a NOT_FOUND error with HTTP 200.
const PAGE = 100;

// The REST answer for `apiPath`, or undefined for one GitHub has nothing at.
function rest(repository, facts, apiPath) {
  const { pull, commits = [], issues = {} } = facts;
  const own = `repos/${repository}/pulls/${pull.number}`;
  if (apiPath === own) return { number: pull.number, title: pull.title || 'A change', body: pull.body || null, commits: commits.length, head: { sha: pull.head }, user: pull.user || { login: 'fixture-owner', type: 'User' } };
  const list = /^(.+)\?per_page=100&page=(\d+)$/.exec(apiPath);
  const page = rows => rows.slice((list[2] - 1) * PAGE, list[2] * PAGE);
  if (list?.[1] === `${own}/commits`) return page(commits.map((message, index) => ({ sha: index.toString(16).padStart(40, 'c'), commit: { message } })));
  const at = /^repos\/([^/]+\/[^/]+)\/issues\/(\d+)(\/sub_issues)?$/.exec(list ? list[1] : apiPath);
  const key = at && `${at[1]}#${at[2]}`;
  const row = name => {
    const issue = issues[name];
    const [where, number] = name.split('#');
    return { number: Number(number), state: issue.state, body: issue.body || null, url: `https://api.github.com/repos/${where}/issues/${number}`, ...(issue.pull ? { pull_request: {} } : {}), sub_issues_summary: { total: (issue.children || []).length } };
  };
  if (!key || !issues[key]) return undefined;
  return at[3] ? page((issues[key].children || []).map(row)) : row(key);
}

// The GraphQL answer for the closing query.
function graphql(repository, facts, query) {
  const errors = [];
  const { pull, commits = [], issues = {} } = facts;
  const data = {};
  for (const part of query.split(/(?=\br\d+: repository\()/).slice(1)) {
    const [, alias, owner, name] = /^(r\d+): repository\(owner:"([^"]+)",name:"([^"]+)"\)/.exec(part);
    const where = `${owner}/${name}`;
    const answer = data[alias] = {};
    if (part.includes(`pullRequest(number:${pull.number})`)) {
      const own = rest(repository, facts, `repos/${repository}/pulls/${pull.number}`);
      answer.pullRequest = where !== repository ? null : { number: own.number, title: own.title, body: own.body || '', headRefOid: own.head.sha, author: { __typename: own.user.type, login: own.user.login },
        commits: { totalCount: commits.length, nodes: commits.slice(0, PAGE).map((message, index) => ({ commit: { oid: index.toString(16).padStart(40, 'c'), message } })) } };
    }
    for (const [, key, number] of part.matchAll(/(i\d+): issueOrPullRequest\(number:(\d+)\)/g)) {
      const issue = issues[`${where}#${number}`];
      if (!issue) { answer[key] = null; errors.push({ type: 'NOT_FOUND', path: [alias, key], message: 'Could not resolve to an issue or pull request.' }); continue; }
      const total = other => ({ total: (other.children || []).length });
      answer[key] = issue.pull ? { __typename: 'PullRequest', number: Number(number), state: issue.state.toUpperCase() } : { __typename: 'Issue', number: Number(number), state: issue.state.toUpperCase(), body: issue.body || '', subIssuesSummary: total(issue),
        subIssues: { pageInfo: { hasNextPage: (issue.children || []).length > PAGE }, nodes: (issue.children || []).slice(0, PAGE).map(child => {
          const [at, childNumber] = child.split('#');
          return { number: Number(childNumber), state: issues[child].state.toUpperCase(), url: `https://github.com/${at}/issues/${childNumber}`, subIssuesSummary: total(issues[child]) };
        }) } };
    }
  }
  return { data, ...(errors.length ? { errors } : {}) };
}

// A GitHubTransport stand-in over `facts()` for `repository`: each call in `calls`, taking `ms` on `clock`
// ({ at }) and timing out when its own limit is shorter. `refuse` names the calls GitHub answers 502.
function transport(repository, facts, { clock = { at: 0 }, ms = 0, calls = [], refuse = () => false } = {}) {
  return { request(method, apiPath, body, { timeoutMs = Infinity } = {}) {
    calls.push(apiPath === 'graphql' ? 'graphql' : apiPath.replace(`repos/${repository}/`, ''));
    clock.at += Math.min(ms, timeoutMs);
    if (ms > timeoutMs) throw Object.assign(new Error('gh could not run: spawnSync gh ETIMEDOUT'), { code: 'GH_FAILED' });
    if (refuse(apiPath, body?.query)) return { status: 502, json: { message: 'Bad gateway' } };
    const json = apiPath === 'graphql' ? graphql(repository, facts(), body.query) : rest(repository, facts(), apiPath);
    return json === undefined ? { status: 404, json: { message: 'Not Found' } } : { status: 200, json };
  } };
}

module.exports = Object.freeze({ graphql, rest, transport });
