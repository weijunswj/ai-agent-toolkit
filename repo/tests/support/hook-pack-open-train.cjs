'use strict';

// The hook pack's landings with an open merge train #3 that is not a draft (toolkit-hook-pack.cjs
// #landingFixture), beside the fixture's ready #2:
//   ready_their_stacked_train  another account's, stacked on that account's own train branch rather than main. It is
//                              a landing in flight (landing-route.cjs theirLandings), so #2 waits for it;
//   ready_ejected              our own, on main, which ejected #2 at its head after red CI, so #2 boards no train
//                              there (landing-route.cjs ejectedAt).
// Nothing is due in either.
const TRAINS = Object.freeze({
  ready_their_stacked_train: { login: 'fixture-teammate', base: 'toolkit-train/1', ejected: false },
  ready_ejected: { login: 'fixture-owner', base: 'main', ejected: true },
});

const HEAD = 'd'.repeat(40);
const BODY = `## Merge train\n\n| Member | Reviewed head | Tier | Bump | Review |\n|---|---|---|---|---|\n| #4 | \`${'c'.repeat(40)}\` | NORMAL | patch | x |\n`;

// `answers`: the landing fixture's fake GitHub answers for `repository`. For a `landing` named above, #3 joins the open pull
// request list (opened and updated when #2 was) and the GraphQL repository as `p3`, its checks `green`;
// otherwise the answers come back unchanged.
function withOpenTrain(landing, repository, green, answers) {
  const train = TRAINS[landing];
  if (!train) return answers;
  const list = `repos/${repository}/pulls?state=open&per_page=100&sort=updated&direction=desc&page=1`;
  const [ours] = answers[list];
  const pull = { number: 3, title: 'Merge train', body: BODY, draft: false, state: 'open', created_at: ours.created_at, updated_at: ours.updated_at,
    head: { ref: 'toolkit-train/3', sha: HEAD, repo: { full_name: repository } }, base: { ref: train.base, repo: { full_name: repository } },
    user: { login: train.login }, merged_at: null, merge_commit_sha: null };
  const left = { body: `Ejected: #2 at ${ours.head.sha.slice(0, 12)} (red CI); this train takes no more joiners.`, author: { login: train.login }, authorAssociation: 'OWNER', createdAt: ours.updated_at, updatedAt: ours.updated_at };
  const p3 = { number: 3, isDraft: false, headRefOid: HEAD, headRefName: 'toolkit-train/3', baseRefName: train.base, body: BODY,
    files: { pageInfo: { hasNextPage: false }, nodes: [{ path: 'src/change.js' }] }, comments: { nodes: train.ejected ? [left] : [] },
    commits: { nodes: [{ commit: { oid: HEAD, statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: green } } } }] } };
  return { ...answers, whole: { ...answers.whole, [HEAD]: green }, [list]: [...answers[list], pull], graphql: { data: { repository: { ...answers.graphql.data.repository, p3 } } } };
}

module.exports = { withOpenTrain };
