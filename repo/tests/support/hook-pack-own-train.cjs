'use strict';

// The hook pack's `fixture.repo.own_train` (toolkit-hook-pack.cjs): the fixture pull request #5 is the
// signed-in account's own merge train of #21 and #22, boarded on the fixture's branch by the commits the
// train tool writes. `risky` is whether #22 changes a RISKY path, `rows` the tiers the body's table gives
// the members in order (fewer rows leave a member out), `silent` GitHub not answering the read of them, and
// `after` what the branch gets by hand once both have boarded: `commit` the files of one commit, `merge` the
// files of a pull request merged there and then closed, so GitHub no longer lists it as open, `wrap` the whole
// train merged by hand into a plain branch that takes its place, or `catchUp` the default branch, which has
// moved with the files of `main`, merged in with the files of `own` edited into that merge. With `byHand` the
// members are merged by hand, so no boarding commit says what the branch is. With `alone` there are no members:
// the pull request is one plain commit, and GitHub's default branch is at a commit this folder does not have.
// With `rest` GitHub refuses GraphQL, as in a cloud session, and answers the same reads through REST. With
// `issue` member #21 is an issue, not a pull request: GraphQL finds no pull request of that number, the open
// ones do not list it, and REST gives its comments, as it does any issue's. `verdict` is what #22's review says at its
// head (PASS unless given), `later` a verdict a teammate who can write here gave #22 there after it, and `marked` a line in
// #21's own description. With `onTop` the pull request is one commit on top of #21, reviewed whole, and no train; with
// `redone` #21 was written anew since, its change and one more in one commit. With `olderPass` #22 has three commits: after
// our PASS of its head a teammate failed the second and then passed the first.
const VERSIONED = 'scripts/setup-fixture.json';
const version = number => `{\n  "version": "${number}"\n}\n`;
const KINDS = Object.freeze({
  normal: { risky: false, rows: ['NORMAL', 'NORMAL'] },
  unread: { risky: false, rows: ['NORMAL', 'NORMAL'], silent: true },
  risky: { risky: true, rows: ['NORMAL', 'RISKY'] },
  marked: { risky: false, rows: ['NORMAL', 'NORMAL'], marked: 'Always ask: Who can sign in' },
  failed: { risky: false, rows: ['NORMAL', 'NORMAL'], verdict: 'FAIL' },
  'failed-by-teammate': { risky: false, rows: ['NORMAL', 'NORMAL'], later: 'FAIL' },
  'near-marked': { risky: false, rows: ['NORMAL', 'NORMAL'], marked: 'Always ask - who can sign in' },
  'please-marked': { risky: false, rows: ['NORMAL', 'NORMAL'], marked: 'Always please ask: who can sign in' },
  'passed-before-failed': { risky: false, rows: ['NORMAL', 'NORMAL'], olderPass: true },
  'on-top-redone': { risky: false, rows: [], onTop: true, redone: true },
  'on-top-redone-marked': { risky: false, rows: [], onTop: true, redone: true, marked: 'Always ask: Who can sign in' },
  'on-top': { risky: false, rows: [], onTop: true },
  'on-top-marked': { risky: false, rows: [], onTop: true, marked: 'Always ask: Who can sign in' },
  'row-lowered': { risky: true, rows: ['NORMAL', 'NORMAL'] },
  'row-dropped': { risky: true, rows: ['NORMAL'] },
  'table-dropped': { risky: true, rows: [] },
  bumped: { risky: false, rows: ['NORMAL', 'NORMAL'], after: { commit: { [VERSIONED]: version('1.0.1') } } },
  'hand-commit': { risky: false, rows: ['NORMAL', 'NORMAL'], after: { commit: { 'scripts/setup-fixture.cjs': 'by hand\n' } } },
  'by-hand': { risky: true, rows: [], byHand: true },
  'by-hand-normal': { risky: false, rows: [], byHand: true },
  'by-hand-rest': { risky: true, rows: [], byHand: true, rest: true },
  'by-hand-normal-rest': { risky: false, rows: [], byHand: true, rest: true },
  'issue-member': { risky: false, rows: ['NORMAL', 'NORMAL'], issue: true },
  wrapped: { risky: true, rows: [], after: { wrap: true } },
  'main-ahead': { rows: [], alone: true },
  'bumped-again': { risky: false, rows: ['NORMAL', 'NORMAL'], after: { commit: { [VERSIONED]: version('1.0.1') }, catchUp: { main: { [VERSIONED]: version('1.0.1'), 'main.txt': 'moved\n' }, own: { [VERSIONED]: version('1.0.2') } } } },
  'merged-then-closed': { risky: false, rows: ['NORMAL', 'NORMAL'], after: { merge: { 'scripts/setup-fixture.cjs': 'member 23\n' } } },
});
const LOGIN = 'fixture-owner';

// Boards the members and gives GitHub's answers about the train. `git(args)` runs git in the fixture's
// folder, `write(files)` writes files there and `branch` is the fixture's branch.
function boardOwnTrain(kind, { repository, branch, git, write }) {
  const { risky, rows, silent, byHand, alone, rest, issue, onTop, redone, olderPass, verdict = 'PASS', later = null, marked = '', after = {} } = KINDS[kind];
  const commit = (files, message) => { write(files); git(['add', '-A']); git(['commit', '--quiet', '-m', message]); };
  const heads = (alone ? [] : [21, 22]).map(number => {
    git(['checkout', '--quiet', '-b', `member-${number}`, 'refs/remotes/origin/main']);
    commit({ [number === 22 && risky ? 'scripts/setup-fixture.cjs' : `member-${number}.txt`]: `member ${number}\n` }, `member ${number}`);
    if (olderPass && number === 22) for (const file of ['second.txt', 'third.txt']) commit({ [file]: 'x\n' }, file);
    const head = git(['rev-parse', 'HEAD']).trim();
    git(['checkout', '--quiet', branch]);
    if (!onTop) git(['merge', '--quiet', '--no-ff', '-m', byHand ? `Merge member-${number}` : `Merge train: board #${number} at ${head.slice(0, 12)}`, head]);
    return head;
  });
  if (onTop) git(['checkout', '--quiet', '-B', branch, heads[0]]);
  if (alone || onTop) commit({ 'notes.txt': 'a change\n' }, 'a change');
  if (redone) {
    git(['checkout', '--quiet', '-B', 'member-21', 'refs/remotes/origin/main']);
    commit({ 'member-21.txt': 'member 21\n', 'later.txt': 'x\n' }, 'member 21 anew');
    heads[0] = git(['rev-parse', 'HEAD']).trim();
    git(['checkout', '--quiet', branch]);
  }
  if (after.commit) commit(after.commit, 'by hand');
  if (after.merge) {
    git(['checkout', '--quiet', '-b', 'member-23', 'refs/remotes/origin/main']);
    commit(after.merge, 'member 23');
    git(['checkout', '--quiet', branch]);
    git(['merge', '--quiet', '--no-ff', '-m', 'Merge member-23', 'member-23']);
  }
  if (after.wrap) {
    const train = git(['rev-parse', 'HEAD']).trim();
    git(['checkout', '--quiet', '-B', branch, 'refs/remotes/origin/main']);
    git(['merge', '--quiet', '--no-ff', '-m', 'Merge the work', train]);
  }
  if (after.catchUp) {
    git(['checkout', '--quiet', '-b', 'moved-main', 'refs/remotes/origin/main']);
    commit(after.catchUp.main, 'main moved');
    git(['update-ref', 'refs/remotes/origin/main', 'HEAD']);
    git(['checkout', '--quiet', branch]);
    git(['merge', '--quiet', '--no-ff', '--no-commit', 'moved-main']);
    commit(after.catchUp.own, 'Merge main');
  }
  const main = alone ? 'f'.repeat(40) : git(['rev-parse', 'refs/remotes/origin/main']).trim();
  const table = rows.length ? ['| Member | Reviewed head | Tier | Review |', '|---|---|---|---|', ...rows.map((tier, at) => `| #${21 + at} | \`${heads[at]}\` | ${tier} | G2 PASS |`)] : [];
  const pull = { number: 5, title: alone || onTop ? 'A change' : 'Merge train', body: [alone || onTop ? 'Refs only' : '## Merge train', '', ...table, '', 'Tier: NORMAL', 'UAT: NOT_REQUIRED (fixture)'].join('\n'), commits: 0,
    head: { sha: git(['rev-parse', 'HEAD']).trim() }, user: { login: LOGIN, type: 'User' } };
  const at = '2026-12-16T10:00:00Z';
  const said = (state, head, login, on) => ({ body: `Toolkit-G2: ${state} ${head} tier=NORMAL\nMediums: 0\nLows: 0`, author: { login, __typename: 'User' }, authorAssociation: login === LOGIN ? 'OWNER' : 'COLLABORATOR', createdAt: on, updatedAt: on });
  const older = olderPass ? [['FAIL', 1, 17], ['PASS', 2, 18]].map(([state, back, day]) => said(state, git(['rev-parse', `member-22~${back}`]).trim(), 'teammate', `2026-12-${day}T10:00:00Z`)) : [];
  const member = index => ({ number: 21 + index, title: `Change ${21 + index}`, body: `A change.\n\n${index === 0 ? marked : ''}\n\nUAT: NOT_REQUIRED (fixture)\n`, headRefName: `member-${21 + index}`, baseRefName: 'main',
    headRepository: { nameWithOwner: repository }, author: { login: LOGIN, __typename: 'User' }, comments: { pageInfo: { hasPreviousPage: false },
    nodes: [said(index === 1 ? verdict : 'PASS', heads[index], LOGIN, at), ...(index === 1 && later ? [said(later, heads[index], 'teammate', '2026-12-17T10:00:00Z')] : []), ...(index === 1 ? older : [])] } });
  // The train itself, which nobody reviewed: an always-ask list is asked of it too.
  const itself = { number: 5, title: pull.title, body: pull.body, headRefName: branch, baseRefName: 'main', headRepository: { nameWithOwner: repository }, author: { login: LOGIN, __typename: 'User' }, comments: { pageInfo: { hasPreviousPage: false }, nodes: onTop ? [said('PASS', pull.head.sha, LOGIN, at)] : [] } };
  const open = [{ number: 5, headRefOid: pull.head.sha }, ...heads.map((headRefOid, index) => ({ number: 21 + index, headRefOid })).filter(({ number }) => !(issue && number === 21))];
  const answers = { [`repos/${repository}/pulls/5`]: pull, [`repos/${repository}/commits?per_page=1`]: [{ sha: main }] };
  if (rest || issue) {
    const missing = { data: { repository: { p21: null } }, errors: [{ type: 'NOT_FOUND', path: ['repository', 'p21'], message: 'Could not resolve to a PullRequest with the number of 21.' }] };
    return { ...answers, ...(issue ? { graphql: missing, [`repos/${repository}/pulls/21`]: { fixtureStatus: 404 } } : { graphql: { fixtureStatus: 403 } }),
      [`repos/${repository}/pulls?state=open&sort=created&direction=asc&per_page=100&page=1`]: open.map(({ number, headRefOid }) => ({ number, head: { sha: headRefOid } })),
      ...Object.fromEntries(heads.map((head, index) => [`repos/${repository}/issues/${21 + index}/comments?per_page=100&page=1`, member(index).comments.nodes.map(node => ({ body: node.body, author_association: node.authorAssociation, created_at: node.createdAt, updated_at: node.updatedAt }))])) };
  }
  return { ...answers,
    ...(silent ? {} : { graphql: { data: { repository: { defaultBranchRef: { target: { oid: main } }, pullRequests: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: open }, ...(alone ? {} : { p5: itself, p21: member(0), p22: member(1) }) } } } }) };
}

// GitHub's answers about the account and the default branch, which the merge hold asks before any merge on the
// standing answer: the branch is where the fixture's folder has it.
function accountAnswers({ signed_in: signedIn }, git) {
  let branch = {};
  try {
    const repository = /([^/:]+\/[^/]+?)(?:\.git)?$/.exec(git(['remote', 'get-url', 'origin']).trim())[1];
    branch = { [`repos/${repository}/commits?per_page=1`]: [{ sha: git(['rev-parse', 'refs/remotes/origin/main']).trim() }] };
  } catch { /* a fixture with no default branch here */ }
  return { user: signedIn === 'unread' ? { fixtureStatus: 502 } : { login: LOGIN }, ...branch };
}

module.exports = Object.freeze({ KINDS: Object.freeze(Object.keys(KINDS)), accountAnswers, boardOwnTrain });
