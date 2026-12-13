'use strict';

// The hook pack's `ready_their_stacked_train` landing (toolkit-hook-pack.cjs #landingFixture): #3, another
// account's merge train that is not a draft, stacked on that account's own train branch rather than main. It
// is a landing in flight (landing-route.cjs theirLandings), so the fixture's #2 waits for it and nothing is
// due.

const HEAD = 'd'.repeat(40);
const BODY = `## Merge train\n\n| Member | Reviewed head | Tier | Bump | Review |\n|---|---|---|---|---|\n| #4 | \`${'c'.repeat(40)}\` | NORMAL | patch | x |\n`;

// `answers`: the landing fixture's fake GitHub answers for `repository`. When `on`, #3 joins the open pull
// request list (opened and updated when #2 was) and the GraphQL repository as `p3`, its checks `green`;
// otherwise the answers come back unchanged.
function withTheirStackedTrain(on, repository, green, answers) {
  if (!on) return answers;
  const list = `repos/${repository}/pulls?state=open&per_page=100&sort=updated&direction=desc&page=1`;
  const [ours] = answers[list];
  const pull = { number: 3, title: 'Merge train', body: BODY, draft: false, state: 'open', created_at: ours.created_at, updated_at: ours.updated_at,
    head: { ref: 'toolkit-train/3', sha: HEAD, repo: { full_name: repository } }, base: { ref: 'toolkit-train/1', repo: { full_name: repository } },
    user: { login: 'fixture-teammate' }, merged_at: null, merge_commit_sha: null };
  const p3 = { number: 3, isDraft: false, headRefOid: HEAD, headRefName: 'toolkit-train/3', baseRefName: 'toolkit-train/1', body: BODY,
    files: { pageInfo: { hasNextPage: false }, nodes: [{ path: 'src/change.js' }] }, comments: { nodes: [] },
    commits: { nodes: [{ commit: { oid: HEAD, statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: green } } } }] } };
  return { ...answers, [list]: [...answers[list], pull], graphql: { data: { repository: { ...answers.graphql.data.repository, p3 } } } };
}

module.exports = { withTheirStackedTrain };
