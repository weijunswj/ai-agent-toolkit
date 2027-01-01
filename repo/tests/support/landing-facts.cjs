'use strict';

// GitHub's answers for the landing route tests: ready pull requests (G2 PASS at their head, green), lone
// landings (open, carrying version.json, their checks as given) and open train pull requests (an extra body
// tail for ejections). `facts` writes them in find's --live format; `pagedGh` gives the same answers as gh's
// own output, and `ghPreload` puts them behind gh in a child process, so a command or a hook is tested
// through its own GitHub reads.
const fs = require('node:fs');
const path = require('node:path');
const checkFacts = require('./check-facts.cjs');
const closingFacts = require('./closing-facts.cjs');
const notesAnswers = require('./controller-notes-answers.cjs');

const { LIMIT_FILE } = require('../../../skills/github-program-reconciler/scripts/review-cap.cjs');
const VERSION_FILE = 'repo/contracts/toolkit-local-bridge/version.json';
const OWNER = require('../../contracts/controller-kernel/stack-registry-v3.json').profiles['owner-claude'];
const stamp = ({ model, reasoning }, member) => `Route: host-verified ${model}/${reasoning} pin=owner-claude/${member}`;
const G2_STAMP = stamp(OWNER.reviewers[0], OWNER.reviewers[0].reviewer_id);
const G1_STAMP = stamp(OWNER.routes.BUILDER, 'BUILDER');
const green = [{ id: 1, name: 'validate', status: 'completed', conclusion: 'success' }];
const running = [{ id: 9, name: 'validate', status: 'in_progress', conclusion: null }];
const sha = n => n.toString(16).padStart(40, 'a');
let files = 0;

// A real commit for each of `numbers`, side by side on commit `main` of the repository at `cwd`: { number: commit }. Git can say how they stand to each other.
function besides(cwd, main, numbers) {
  const when = '2026-11-30T00:00:00Z', env = { ...process.env, GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when };
  const git = (args, input) => require('node:child_process').execFileSync('git', ['-C', cwd, '-c', 'user.name=Landing test', '-c', 'user.email=landing@example.com', ...args], { input, env, encoding: 'utf8', windowsHide: true }).trim();
  const tree = git(['ls-tree', main]);
  return Object.fromEntries(numbers.map(number => {
    const blob = git(['hash-object', '-w', '--stdin'], `change ${number}\n`);
    return [number, git(['commit-tree', git(['mktree'], `${tree}\n100644 blob ${blob}\tf${number}.txt\n`), '-p', main, '-m', `change ${number}`])];
  }));
}

// The commit main moved on to from `main`, so what stands beside that one is behind it and lands with a train where two are ready.
const movedOn = (cwd, main) => require('node:child_process').execFileSync('git', ['-C', cwd, '-c', 'user.name=Landing test', '-c', 'user.email=landing@example.com', 'commit-tree', `${main}^{tree}`, '-p', main, '-m', 'newer'], { encoding: 'utf8', windowsHide: true }).trim();

// `heads` gives a pull request a real commit as its head, `main_head` is main's, `waiting` names ready ones with no verdict yet,
// `changed` the files a pull request changes where the default one will not do, and `below` the text under
// a ready one's verdict header and `says` a bullet of its description, `failed` those a teammate failed since, and `contract` the census contract on main.
function facts(f, { repository = 'example/repo', ready = [], lone = [], trains = [], main = green, heads = {}, waiting = [], changed = {}, below = {}, says = {}, failed = [], contract = null, main_head: mainHead }) {
  const headOf = number => heads[number] || sha(number);
  const pull = (number, body, base = 'main', branch = `pr-${number}`) => ({ number, draft: false, user: { login: 'example-builder' }, base: { ref: base },
    head: { ref: branch, sha: headOf(number), repo: { full_name: repository } }, body });
  const pulls = [
    ...[...ready, ...waiting].map(number => pull(number, `Change ${number}.\n\n${says[number] ? `- ${says[number]}\n\n` : ''}${G1_STAMP}\nUAT: NOT_REQUIRED (internal)\n\nRefs #${number + 100}`)),
    ...lone.map(([number]) => pull(number, `Landing ${number} alone.\n\nUAT: NOT_REQUIRED (internal)`)),
    ...trains.map(entry => pull(entry.pr, `## Merge train\n\n| Member | Reviewed head | Tier | Review |\n|---|---|---|---|\n${entry.members.map(pr => `| #${pr} | \`${headOf(pr)}\` | NORMAL | x |`).join('\n')}\n\n${entry.tail || ''}\n`, entry.base, entry.branch)),
  ];
  const file = path.join(f.root, `facts-${files += 1}.json`);
  fs.writeFileSync(file, JSON.stringify({
    default_branch: 'main', main_head: mainHead, viewer: 'example-builder', pulls, contents: { [`main:${LIMIT_FILE}`]: contract }, ...checkFacts.live(null, main),
    comments: Object.fromEntries(ready.map(number => [number, [{ body: `Toolkit-G2: PASS ${headOf(number)} tier=NORMAL\n${G2_STAMP}\nLows: 0\nMediums: 0${below[number] ? `\n\n${below[number]}` : ''}`, user: { login: 'example-builder' }, author_association: 'OWNER', created_at: '2026-11-30T00:01:00Z' },
      ...(failed.includes(number) ? [{ body: `Toolkit-G2: FAIL ${headOf(number)} tier=NORMAL\nLows: 0\nMediums: 1`, user: { login: 'teammate' }, author_association: 'COLLABORATOR', created_at: '2026-11-30T00:02:00Z' }] : [])]])),
    ...checkFacts.liveAll([...[...ready, ...waiting].map(number => [headOf(number), green]), ...lone.map(([number, checks]) => [headOf(number), checks])]),
    files: { ...Object.fromEntries([...[...ready, ...waiting].map(number => [number, [`f${number}.txt`]]), ...lone.map(([number]) => [number, [VERSION_FILE, `f${number}.txt`]])]), ...changed },
  }));
  return file;
}

// GitHub's GraphQL answer for the landing check's queries (toolkit-landing-reads.cjs) from the same facts, in
// GitHub's own shapes, read live on 17 December 2026: an App's login has no `[bot]`, a list is cut at the size
// asked for with its cursor, and a run GitHub manages itself (event `dynamic`) has no workflow file, only its
// workflow's page. A commit's check suites hold every run. Its statusCheckRollup does not: it leaves out the
// runs of the events UNROLLED names, and is null when nothing else is there. Both are answered, so a reader
// that takes the rollup for the whole list fails here as it would live.
const { UNROLLED } = checkFacts;
function graphqlAnswer(given, repository, query, at) {
  const author = user => (user ? { __typename: user.type === 'Bot' || /\[bot\]$/.test(user.login) ? 'Bot' : 'User', login: user.login.replace(/\[bot\]$/, '') } : null);
  const upper = value => (value ? value.toUpperCase() : null);
  const cut = (all, size, after = 0) => ({ pageInfo: { hasNextPage: all.length > after + size, endCursor: String(after + size) }, nodes: all.slice(after, after + size) });
  // Only its workflow's address says a run is an organisation's required workflow, from another repository's file.
  const workflowRun = run => {
    const rules = /\/required_workflows\//.test(run.workflow_url) ? 'example/rules' : null;
    const managed = run.event === 'dynamic';
    return { event: run.event, file: managed ? null : { path: run.path, repositoryName: rules || repository },
      workflow: { resourcePath: `/${repository}/actions/workflows/${managed ? run.path.replace(/^dynamic\//, '') : rules ? `required/${rules}/${run.path}` : path.posix.basename(run.path)}` } };
  };
  const checks = (commit, size, after) => {
    const made = new Map(at('workflow_runs', commit).map(run => [run.check_suite_id, workflowRun(run)]));
    const nodes = at('checks', commit).map(run => ({ suite: run.check_suite?.id, app: run.app ? { databaseId: run.app.id } : null,
      run: { databaseId: run.id, name: run.name, status: upper(run.status), conclusion: upper(run.conclusion) } }));
    const statuses = at('statuses', commit).map(entry => ({ context: entry.context, state: upper(entry.state) }));
    const suites = [...new Set(nodes.map(node => node.suite))].map(suite => ({ app: nodes.find(node => node.suite === suite).app, workflowRun: made.get(suite) || null,
      checkRuns: cut(nodes.filter(node => node.suite === suite).map(node => node.run), 100) }));
    const rolled = [...nodes.filter(node => !UNROLLED.has(made.get(node.suite)?.event)).map(node => ({ __typename: 'CheckRun', ...node.run, checkSuite: { app: node.app, workflowRun: made.get(node.suite) || null } })),
      ...statuses.map(status => ({ __typename: 'StatusContext', ...status }))];
    return { status: statuses.length ? { contexts: statuses } : null, checkSuites: cut(suites, size, after), statusCheckRollup: rolled.length ? { contexts: cut(rolled, 100, after) } : null };
  };
  const size = Number(/checkSuites\(first:(\d+)/.exec(query)?.[1] || 100);
  const start = Number(/after:"(\d+)"/.exec(query)?.[1] || 0);
  // One query may ask for commits, task pages and the open pull requests together.
  const apart = !query.includes('pullRequests(');
  const commits = [...query.matchAll(/(c\d+): object\(oid:"([0-9a-f]{40})"\)/g)];
  const tasks = [...query.matchAll(/(t(\d+)): issueOrPullRequest/g)];
  const issue = number => (given.issues || {})[number];
  const missing = tasks.filter(([, , number]) => !issue(number)).map(([, key]) => ({ type: 'NOT_FOUND', path: ['repository', key], message: 'Could not resolve to an issue or pull request.' }));
  const errors = missing.length ? { errors: missing } : {};
  const asked = Object.fromEntries([...commits.map(([, key, commit]) => [key, checks(commit, apart ? size : 50, apart ? start : 0)]),
    ...tasks.map(([, key, number]) => [key, issue(number) ? { __typename: issue(number).pull_request ? 'PullRequest' : 'Issue', body: issue(number).body } : null])]);
  if (apart) return { data: { repository: asked }, ...errors };
  const main = given.main_head || sha(0);
  const pulls = given.pulls || [];
  const pageSize = Number(/pullRequests\(states:OPEN,first:(\d+)/.exec(query)[1]);
  // The small read gives the comments of one pull request, and of the others none.
  const commentsOf = number => {
    const comments = (given.comments || {})[number] || [];
    return { pageInfo: { hasPreviousPage: comments.length > 100 }, nodes: comments.slice(-100).map(comment => ({ body: comment.body, url: comment.html_url || `https://example.test/${number}`, author: author(comment.user),
      authorAssociation: comment.author_association, createdAt: comment.created_at, updatedAt: comment.updated_at || comment.created_at })) };
  };
  const own = Number(/own: pullRequest\(number:(\d+)\)/.exec(query)?.[1]);
  return { ...errors, data: { viewer: given.viewer ? { login: given.viewer } : null, repository: { ...asked, ...(own ? { own: { comments: commentsOf(own) } } : {}), nameWithOwner: repository,
    defaultBranchRef: { name: given.default_branch, target: { oid: main, committedDate: given.main_committed_at || '2026-11-30T00:00:00Z', ...checks(main, size) } },
    pullRequests: cut(pulls.map(pull => {
      const paths = (given.files || {})[pull.number] || [];
      return { number: pull.number, title: pull.title || `Change ${pull.number}`, body: pull.body, isDraft: pull.draft === true, updatedAt: pull.updated_at || '2026-11-30T00:00:00Z', author: author(pull.user), baseRefName: pull.base.ref,
        headRefName: pull.head.ref, headRefOid: pull.head.sha, headRepository: pull.head.repo ? { nameWithOwner: pull.head.repo.full_name } : null,
        files: cut(paths.map(file => ({ path: file })), 100),
        ...(own ? {} : { comments: commentsOf(pull.number) }),
        commits: { nodes: [{ commit: { oid: pull.head.sha, ...checks(pull.head.sha, size) } }] } };
    }), pageSize, start) } } };
}

// What `gh api` prints for a read of `repository`, from the facts file `live`: a function from gh's arguments
// to its output, or null for a read the facts do not hold.
function pagedGh(live, repository = 'example/repo') {
  const given = JSON.parse(fs.readFileSync(live, 'utf8'));
  const main = given.main_head || sha(0);
  const at = (key, commit) => (commit === main ? given[`main_${key}`] : (given[key] || {})[commit]) || [];
  const answers = [
    [/^pulls\?/, () => given.pulls],
    [/^issues\/(\d+)\/comments/, number => (given.comments || {})[number] || []],
    [/^issues\/(\d+)$/, number => ((given.issues || {})[number] ? [given.issues[number]] : null)],
    [/^pulls\/(\d+)\/files/, number => ((given.files || {})[number] || []).map(filename => ({ filename }))],
    [/^contents\/(.+)\?ref=main$/, file => (typeof given.contents?.[`main:${file}`] === 'string' ? [given.contents[`main:${file}`]] : null)],
    [/^commits\/main$/, () => [`${main}\t2026-11-30T00:00:00Z`]],
    [/^commits\/([0-9a-f]{40})\/check-runs/, commit => at('checks', commit)],
    [/^actions\/runs\?head_sha=([0-9a-f]{40})/, commit => at('workflow_runs', commit)],
    [/^commits\/([0-9a-f]{40})\/status/, commit => at('statuses', commit)],
  ];
  const read = arg => {
    if (arg === 'user') return [given.viewer];
    if (arg === `repos/${repository}`) return [given.default_branch];
    if (!arg.startsWith(`repos/${repository}/`)) return null;
    for (const [shape, items] of answers) {
      const match = shape.exec(arg.slice(repository.length + 7));
      if (match) return items(match[1]);
    }
    return null;
  };
  return args => {
    if (args[1] === 'graphql') return JSON.stringify(graphqlAnswer(given, repository, String(args.find(arg => String(arg).startsWith('query='))), at));
    // GitHub answers alike for a branch and for the exact commit at its head.
    if (args[1] === '--method') {
      const endpoint = [args[3], args[3].replace(`...${main}?`, `...${given.default_branch}?`), args[3].replace(`/compare/${main}...`, `/compare/${given.default_branch}...`)].find(name => Object.hasOwn(given.api || {}, name));
      return endpoint ? JSON.stringify(given.api[endpoint]) : null;
    }
    const items = args.slice(1).map(read).find(Boolean);
    return items ? items.map(item => (typeof item === 'string' ? item : JSON.stringify(item))).join('\n') : null;
  };
}

// gh's result for a file main does not have, or null for a call that asks for none.
const noFile = args => (args.some(arg => /\/contents\/.+\?ref=main$/.test(arg)) ? { status: 1, stdout: '', stderr: 'gh: Not Found (HTTP 404)' } : null);

// Stops this process's own clock (performance.now, which the hooks' deadlines read), so only slowRead moves it: the
// time the test computer itself takes is never added, and a row's reads fit or not alike on a full computer.
let spent = null;
function holdClock() {
  if (spent !== null) return;
  spent = 0;
  performance.now = () => spent;
}

// Makes one gh call take `ms` on that clock: its timed-out result when the timeout it was given is shorter, else
// null. So a slow computer is tested without waiting or a short limit. A preload holds the clock before the hook starts.
function slowRead(ms, options) {
  if (!ms) return null;
  holdClock();
  const limit = options?.timeout || Infinity;
  spent += Math.min(limit, ms);
  return limit < ms ? { status: null, stdout: '', stderr: '', error: Object.assign(new Error('spawnSync gh ETIMEDOUT'), { code: 'ETIMEDOUT' }) } : null;
}

// NODE_OPTIONS for a child process in which `gh api` answers from the facts file `live` as GitHub would,
// and every other gh call fails as a signed-out one does, a file main does not have as GitHub's 404. Nothing reaches the network. With `slowMs`, each
// call takes that long (slowRead), and the small read of one pull request `smallMs`; `log` gets each call's arguments, one line a call.
function ghPreload(f, live, { slowMs = 0, smallMs = slowMs, log = null } = {}) {
  const file = path.join(f.root, `gh-${files += 1}.cjs`);
  fs.writeFileSync(file, `'use strict';
const cp = require('node:child_process');
const support = require(${JSON.stringify(__filename)});
const gh = support.pagedGh(${JSON.stringify(live)});
if (${slowMs}) support.holdClock();
const real = cp.spawnSync;
cp.spawnSync = (file, args, options) => {
  if (!/^gh(?:\\.exe)?$/i.test(require('node:path').basename(String(file)))) return real(file, args, options);
  if (${JSON.stringify(log)}) require('node:fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + '\\n');
  const late = support.slowRead(String(args.at(-1)).includes('own: pullRequest') ? ${smallMs} : ${slowMs}, options);
  if (late) return late;
  const stdout = gh(args);
  // gh prints an answer GitHub added errors to, and ends with 1.
  return stdout === null ? support.noFile(args) || { status: 4, stdout: '', stderr: 'gh is signed out in this test' } : { status: stdout.includes('"errors":[') ? 1 : 0, stdout, stderr: '' };
};
`);
  // Added to what this process runs with: a test run whose clock is moved ahead gives its children that clock too.
  return [process.env.NODE_OPTIONS, `--require "${file.replace(/\\/g, '/')}"`].filter(Boolean).join(' ');
}

// What is wrong with a pack row's landing keys: `landing` (one of `landings`, what the live landing read
// finds), `ready_pulls` (the open, ready pull requests packGh answers with), `misplaced_class` (those of them
// whose PASS has its merge-resolution class line below the header), `over_size` (those whose description gives a reason
// for more code than one may add, which their PASS does not confirm; the row's repository sets the limit in its census contract), `teammate_failed`
// (those another account that can write here failed after their PASS), `landing_read_ms`, `main_org_workflow` and `closing_reads` (packGh).
function packErrors(fixture, landings) {
  const enabled = fixture.repo?.governance === 'enabled';
  const errors = [];
  if (fixture.landing !== undefined && (!landings.includes(fixture.landing) || !enabled || fixture.evidence_merge !== undefined)) errors.push(`fixture.landing is one of ${landings.join(', ')}, in an enabled repository: what the live landing read finds on GitHub`);
  const ready = fixture.ready_pulls;
  if (ready !== undefined && (!enabled || !Array.isArray(ready) || !ready.length || !ready.every(number => Number.isInteger(number) && number > 0))) errors.push('fixture.ready_pulls is a list of open pull request numbers, in an enabled repository');
  for (const key of ['misplaced_class', 'over_size', 'teammate_failed']) {
    const some = fixture[key];
    if (some !== undefined && (!Array.isArray(ready) || !Array.isArray(some) || !some.length || !some.every(number => ready.includes(number)))) errors.push(`fixture.${key} is a list of pull request numbers from fixture.ready_pulls`);
  }
  const slow = fixture.landing_read_ms;
  if (slow !== undefined && (!ready || !Number.isInteger(slow) || slow <= 0)) errors.push('fixture.landing_read_ms is a whole number of milliseconds, beside ready_pulls');
  const workflow = fixture.main_org_workflow;
  if (workflow !== undefined && (!ready || workflow !== true)) errors.push('fixture.main_org_workflow is true, beside ready_pulls');
  const closing = fixture.closing_reads;
  if (closing !== undefined && (!ready || Object.keys(closing).sort().join() !== 'child,ms' || !['open', 'closed'].includes(closing.child) || !Number.isInteger(closing.ms) || closing.ms <= 0)) errors.push('fixture.closing_reads is { ms, child: open or closed }, beside ready_pulls');
  return errors;
}

// The hook pack's landing reads (toolkit-hook-pack.cjs #githubFixture), as the data packAnswer reads: with `ready_pulls` those pull requests are open and ready, the first at the working folder's
// `head`, and the merged binding is read, at `now` (the real clock, which the real hooks read), at the folder's first commit, which holds the required check's
// workflow file, and with `landing_read_ms` each of these reads takes that long (slowRead); with
// `main_org_workflow` main's own `validate` still runs while an organisation's required workflow at the same
// path has passed there; with `closing_reads` the first ready pull request closes task 1, whose one sub-issue is as
// `child` says, and each read the merge check makes itself takes `ms`; without `ready_pulls` no pull request is open
// and only that list is answered.
function packGh(root, { repo, ready_pulls: ready, misplaced_class: misplaced = [], over_size: over = [], teammate_failed: failed = [], landing_read_ms: slowMs = 0, main_org_workflow: orgWorkflow = false, closing_reads: closing = null, controller_notes: given }, { work, home, head, now }) {
  const repository = `toolkit-test-fixture/hook-pack-${repo?.name || 'fixture'}`;
  let first = null;
  if (ready) {
    first = require('node:child_process').execFileSync('git', ['-C', work, 'rev-list', '--max-parents=0', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim();
    require('../toolkit-governed-fixture-support.cjs').recordMerged(work, { home, commit: first, now });
  }
  const contract = ready ? require('node:child_process').spawnSync('git', ['-C', work, 'show', `HEAD:${LIMIT_FILE}`], { encoding: 'utf8', windowsHide: true }) : null;
  const live = facts({ root }, { repository, ready, contract: contract?.status === 0 ? contract.stdout : null, main: orgWorkflow ? [...running, { id: 10, rules: 'example/rules' }] : green, heads: ready ? { ...(failed.length ? besides(work, first, ready) : {}), [ready[0]]: head } : {},
    failed, ...(failed.length ? { main_head: first } : {}), says: Object.fromEntries(over.map(number => [number, '**Over the size limit:** the finder and its index only work together'])),
    below: Object.fromEntries(misplaced.map(number => [number, `Review class: merge-resolution from=${sha(1)}`])) });
  return { support: __filename, notes: notesAnswers.packNotes(given, now.getTime()), live, repository, ready: Boolean(ready), slowMs, closing: closing && { ms: closing.ms, facts: { pull: { number: ready[0], body: 'UAT: NOT_REQUIRED (internal)\n\nCloses #1', head }, commits: ['task change'],
    issues: { [`${repository}#1`]: { state: 'open', children: [`${repository}#2`] }, [`${repository}#2`]: { state: closing.child } } } } };
}

// gh's result for one call under packGh's `landing`, or null for a call those reads do not make. `whole`: every check
// at each commit the live landing read finds ({ sha: rollup nodes }), or nothing where GitHub gives no whole list.
function packAnswer({ live, repository, ready, slowMs, closing, whole, notes }, args, options) {
  const kept = args[1] === '-i' && args[4] === 'graphql' && notesAnswers.answer(JSON.parse(options.input).query, notes);
  if (kept) return { status: 0, stdout: `HTTP/2.0 200 OK\n\n${JSON.stringify(kept)}`, stderr: '' };
  if (whole && args[1] === '-i') {
    const nodesAt = commit => whole[commit] || null;
    const json = args[4] === 'graphql' ? checkFacts.wholeAnswer(JSON.parse(options.input).query, nodesAt, repository) : checkFacts.namedAnswer(args[4], nodesAt);
    if (json) return { status: 0, stdout: `HTTP/2.0 200 OK\n\n${JSON.stringify(json)}`, stderr: '' };
  }
  if (closing && args[1] === '-i') {
    const late = slowRead(closing.ms, options);
    const json = late ? null : args[4] === 'graphql' ? closingFacts.graphql(repository, closing.facts, JSON.parse(options.input).query) : closingFacts.rest(repository, closing.facts, args[4]);
    return late || (json === undefined ? null : { status: json.errors ? 1 : 0, stdout: `HTTP/2.0 200 OK\n\n${JSON.stringify(json)}`, stderr: '' });
  }
  if (ready ? args[1] === '-i' : !['--paginate', 'graphql'].includes(args[1])) return null;
  const stdout = pagedGh(live, repository)(args);
  return stdout === null ? noFile(args) : slowRead(slowMs, options) || { status: 0, stdout, stderr: '' };
}

module.exports = Object.freeze({ besides, movedOn, G1_STAMP, G2_STAMP, facts, pagedGh, packAnswer, packErrors, packGh, ghPreload, holdClock, noFile, slowRead, green, running, sha, VERSION_FILE });
