'use strict';

// The hook pack's `fixture.repo.own_train` (toolkit-hook-pack.cjs): the fixture pull request #5 is the
// signed-in account's own merge train of #21 and #22, boarded on the fixture's branch by the commits the
// train tool writes. `risky` is whether #22 changes a RISKY path, `rows` the tiers the body's table gives
// the members in order (fewer rows leave a member out), `silent` GitHub not answering the read of them, and
// `after` what the branch gets by hand once both have boarded: `commit` the files of one commit, or `merge` the
// files of a pull request merged there and then closed, so GitHub no longer lists it as open.
const KINDS = Object.freeze({
  normal: { risky: false, rows: ['NORMAL', 'NORMAL'] },
  unread: { risky: false, rows: ['NORMAL', 'NORMAL'], silent: true },
  risky: { risky: true, rows: ['NORMAL', 'RISKY'] },
  'row-lowered': { risky: true, rows: ['NORMAL', 'NORMAL'] },
  'row-dropped': { risky: true, rows: ['NORMAL'] },
  'table-dropped': { risky: true, rows: [] },
  bumped: { risky: false, rows: ['NORMAL', 'NORMAL'], after: { commit: { 'scripts/setup-fixture.json': '{\n  "version": "1.0.1"\n}\n' } } },
  'hand-commit': { risky: false, rows: ['NORMAL', 'NORMAL'], after: { commit: { 'scripts/setup-fixture.cjs': 'by hand\n' } } },
  'merged-then-closed': { risky: false, rows: ['NORMAL', 'NORMAL'], after: { merge: { 'scripts/setup-fixture.cjs': 'member 23\n' } } },
});
const LOGIN = 'fixture-owner';

// Boards the members and gives GitHub's answers about the train. `git(args)` runs git in the fixture's
// folder, `write(files)` writes files there and `branch` is the fixture's branch.
function boardOwnTrain(kind, { repository, branch, git, write }) {
  const { risky, rows, silent, after = {} } = KINDS[kind];
  const commit = (files, message) => { write(files); git(['add', '-A']); git(['commit', '--quiet', '-m', message]); };
  const heads = [21, 22].map(number => {
    git(['checkout', '--quiet', '-b', `member-${number}`, 'refs/remotes/origin/main']);
    commit({ [number === 22 && risky ? 'scripts/setup-fixture.cjs' : `member-${number}.txt`]: `member ${number}\n` }, `member ${number}`);
    const head = git(['rev-parse', 'HEAD']).trim();
    git(['checkout', '--quiet', branch]);
    git(['merge', '--quiet', '--no-ff', '-m', `Merge train: board #${number} at ${head.slice(0, 12)}`, head]);
    return head;
  });
  if (after.commit) commit(after.commit, 'by hand');
  if (after.merge) {
    git(['checkout', '--quiet', '-b', 'member-23', 'refs/remotes/origin/main']);
    commit(after.merge, 'member 23');
    git(['checkout', '--quiet', branch]);
    git(['merge', '--quiet', '--no-ff', '-m', 'Merge member-23', 'member-23']);
  }
  const main = git(['rev-parse', 'refs/remotes/origin/main']).trim();
  const table = rows.length ? ['| Member | Reviewed head | Tier | Review |', '|---|---|---|---|', ...rows.map((tier, at) => `| #${21 + at} | \`${heads[at]}\` | ${tier} | G2 PASS |`)] : [];
  const pull = { number: 5, title: 'Merge train', body: ['## Merge train', '', ...table, '', 'Tier: NORMAL', 'UAT: NOT_REQUIRED (fixture)'].join('\n'), commits: 0,
    head: { sha: git(['rev-parse', 'HEAD']).trim() }, user: { login: LOGIN, type: 'User' } };
  const at = '2026-12-16T10:00:00Z';
  const member = index => ({ number: 21 + index, comments: { pageInfo: { hasPreviousPage: false },
    nodes: [{ body: `Toolkit-G2: PASS ${heads[index]} tier=NORMAL`, authorAssociation: 'OWNER', createdAt: at, updatedAt: at }] } });
  const open = [{ number: 5, headRefOid: pull.head.sha }, { number: 21, headRefOid: heads[0] }, { number: 22, headRefOid: heads[1] }];
  return { [`repos/${repository}/pulls/5`]: pull,
    ...(silent ? {} : { graphql: { data: { repository: { defaultBranchRef: { target: { oid: main } }, pullRequests: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: open }, p21: member(0), p22: member(1) } } } }) };
}

module.exports = Object.freeze({ KINDS: Object.freeze(Object.keys(KINDS)), boardOwnTrain });
