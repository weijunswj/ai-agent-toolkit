'use strict';

// The merge trains the train-owner tests share (toolkit-train-owner*.test.cjs): each built once per test file
// by the train tool itself in a scratch repository, with GitHub answering as the hold reads it, and the merge
// judged by the hold's own final pass on both hosts. A file that uses `scene` removes them with
// `test.after(clean)`.

const assert = require('node:assert/strict');
const fs = require('node:fs');

const hold = require('../../scripts/toolkit-merge-hold.cjs');
const gate = require('../../scripts/toolkit-governance-gate.cjs');
const train = require('../../scripts/toolkit-merge-train.cjs');
const finder = require('../../scripts/toolkit-merge-train-finder.cjs');
const { LateTries } = require('../../scripts/toolkit-landing-reads.cjs');
const { fixture, built } = require('./merge-train-fixture.cjs');
const { LOGIN, NEWEST, signedIn } = require('./own-account-github.cjs');
const { DEFAULT_CONFIG } = require('../../scripts/toolkit-risk-tier.cjs');

const HOSTS = ['codex', 'claude'];
const SESSION = 'owner-session';
const TIERS = '.github/toolkit-risk-tiers.json';
const list = risky => JSON.stringify({ schema: 'toolkit-risk-tiers/v1', risky, normal: [], light: [] });
// The default list, with the files the fixture's own bump writes called LIGHT, as a repository with version files of its own does.
const BUMPED_LIGHT = JSON.stringify({ ...DEFAULT_CONFIG, schema: 'toolkit-risk-tiers/v1', light: [...DEFAULT_CONFIG.light, 'VERSION', 'BUMP-BASE'] });
const found = extra => ({ what: 'a merge train', risky: [], outside: [], unread: null, behind: false, ...extra });
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));

// The trains the tests share, each built once: `paths` the file each member changes, `tiers` the tier
// GitHub's verdict comments give it, `carried` whether #1 boards inside a third member's head.
const KINDS = {
  normal: { paths: { 1: 'b.txt', 2: 'c.txt' }, tiers: { 1: 'NORMAL', 2: 'NORMAL' } },
  risky: { paths: { 1: 'b.txt', 2: 'setup-tool.txt' }, tiers: { 1: 'NORMAL', 2: 'RISKY' } },
  code: { paths: { 1: 'b.js', 2: 'c.txt' }, tiers: { 1: 'NORMAL', 2: 'NORMAL' } },
  workflow: { paths: { 1: 'b.txt', 2: '.github/workflows/ci.yml' }, tiers: { 1: 'NORMAL', 2: 'RISKY' } },
  // On a default branch whose programme file already holds this always-ask list.
  asking: { paths: { 1: 'b.js', 2: 'setup-tool.txt' }, tiers: { 1: 'NORMAL', 2: 'RISKY' }, asks: [{ words: 'Who can sign in', paths: ['auth/**'] }] },
  // The same with NORMAL members, #1 built on a commit (`lower`) of another pull request, which no scene lists as open.
  stacked: { paths: { 1: 'b.js', 2: 'c.js' }, tiers: { 1: 'NORMAL', 2: 'NORMAL' }, asks: [{ words: 'Who can sign in', paths: ['auth/**'] }], stacked: true },
  // The same, its bump's files on no list.
  unlisted: { paths: { 1: 'b.txt', 2: 'c.txt' }, tiers: { 1: 'NORMAL', 2: 'NORMAL' }, asks: [{ words: 'Who can sign in', paths: ['auth/**'] }], tierList: null },
  carried: { paths: { 1: 'b.txt', 2: 'c.txt' }, tiers: { 1: 'RISKY', 2: 'NORMAL', 3: 'NORMAL' }, carried: true },
};
const cleanups = [];
const scenes = new Map();
function scene(kind) {
  if (!scenes.has(kind)) scenes.set(kind, make(KINDS[kind]));
  const s = scenes.get(kind);
  return Object.assign(s, { body: s.written, head: s.built, main: s.base, user: LOGIN, tiers: { ...KINDS[kind].tiers }, reads: 0, open: null, comments: {}, mainAfter: null, github: 200, rest: false, issues: [], cut: 0, more: false, bodies: {}, refs: {}, opener: {}, reviewer: 'example-builder' });
}

const STAMPED = 'setup.json';
const stamped = (version, rest = 'on') => `{\n  "version": "${version}",\n  "install": "${rest}"\n}\n`;

// A commit of `files` on `from`, on no branch.
function commit(f, from, files, message = 'work') {
  f.git('switch', '--quiet', '--detach', from);
  for (const [file, text] of Object.entries(files)) f.write(file, text);
  f.git('add', '--all');
  f.git('commit', '--quiet', '--allow-empty', '-m', message);
  const made = f.git('rev-parse', 'HEAD');
  f.git('switch', '--quiet', 'main');
  return made;
}

// A merge of `other` into `from`, a conflict kept as `from` has it, with `files` edited into the merge itself.
function merge(f, from, other, files = {}, message = 'Merge by hand') {
  f.git('switch', '--quiet', '--detach', from);
  f.git('merge', '--quiet', '--no-ff', '--no-commit', '-X', 'ours', other);
  for (const [file, text] of Object.entries(files)) f.write(file, text);
  f.git('add', '--all');
  f.git('commit', '--quiet', '-m', message);
  const made = f.git('rev-parse', 'HEAD');
  f.git('switch', '--quiet', 'main');
  return made;
}

// A train of #1 and #2, open as #50, built by the train tool.
function make({ paths, tiers, asks = undefined, carried = false, stacked = false, tierList = BUMPED_LIGHT }) {
  const f = fixture({ after: clean => cleanups.push(clean) });
  f.governed({ auto_merge: 'after-gates' });
  // A RISKY file on the default branch from the start, with a version number a bump may move.
  const start = commit(f, f.main, { [STAMPED]: stamped('1.0.0'), ...(asks ? { [PROGRAMME]: programme(asks) } : {}), ...(tierList ? { [TIERS]: tierList } : {}) });
  f.git('merge', '--quiet', '--ff-only', start);
  f.git('update-ref', 'refs/remotes/origin/main', start);
  f.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  const heads = {}, lower = stacked ? commit(f, start, { 'low.js': 'low\n' }) : null;
  for (const [pr, file] of Object.entries(paths)) heads[pr] = commit(f, pr === '1' && lower ? lower : start, { [file]: `change ${pr}\n`, [`repo/docs/changelog.d/pr-${pr}.md`]: '### Fixed\n\n- A change.\n' });
  if (carried) {
    // #3 builds on #1's branch, so #1 boards inside #3's head with no boarding commit of its own.
    heads[3] = commit(f, heads[1], { 'd.txt': 'change 3\n' });
  }
  const boards = Object.keys(heads).map(Number).filter(pr => !(carried && pr === 1));
  const member = pr => f.member(pr, heads[pr], { tier: tiers[pr] || 'NORMAL' });
  const made = built(f, boards.map(member), carried ? { carried: [{ ...member(1), by: 3 }] } : {});
  assert.equal(made.result.ok, true, JSON.stringify(made.result.problems));
  // `base` is the scratch repository's own default branch, which nothing here moves again.
  const s = { f, heads, lower, base: start, out: made.out, built: made.result.head, written: train.body(train.checkManifest(read(made.out))) };
  s.verdict = (pr, tier, at = heads[pr]) => ({ body: `Toolkit-G2: PASS ${at} tier=${tier}\nRoute: x\nMediums: 0\nLows: 0`, author: { login: s.reviewer, __typename: 'User' }, authorAssociation: 'OWNER', createdAt: '2026-12-16T00:00:00Z', updatedAt: '2026-12-16T00:00:00Z' });
  // GitHub as the hold reads it: the train pull request (its body as `s.body` says now), the signed-in
  // account, the open pull requests and each member's comments, through GraphQL, and through REST too with
  // `s.rest`. A number in `s.issues` is an issue, not a pull request.
  const comments = number => s.comments[number] || (heads[number] ? [s.verdict(number, s.tiers[number] || 'NORMAL')] : []);
  const open = () => s.open || [...Object.entries(heads).map(([pr, headRefOid]) => ({ number: Number(pr), headRefOid })).filter(({ number }) => !s.issues.includes(number)), { number: 50, headRefOid: s.head }];
  // A member's own pull request: its description (`s.bodies`), branch (`s.refs`) and who opened it (`s.opener`).
  const REPO = { full_name: 'example/repo' };
  const described = (number, sha) => ({ number, title: `Change ${number}`, body: s.bodies[number] ?? 'Change.\n\nUAT: NOT_REQUIRED (internal)\n', user: { login: LOGIN, type: 'User', ...s.opener[number] },
    head: { sha, ref: s.refs[number] ?? `work-${number}`, repo: REPO }, base: { ref: 'main', repo: REPO } });
  const asGraphql = number => { const { title, body, user, head, base } = described(number, null); return { title, body, headRefName: head.ref, baseRefName: base.ref, headRepository: { nameWithOwner: 'example/repo' }, author: { login: user.login, __typename: user.type } }; };
  s.transport = signedIn(LOGIN, (method, endpoint, body) => {
    if (/\/pulls\/50$/.test(endpoint)) return { status: 200, json: { number: 50, title: 'Merge train', body: s.body, commits: 0, head: { sha: s.head.toLowerCase() }, user: { login: s.user, type: 'User' } } };
    if (/\/pulls\/50\/commits\?/.test(endpoint)) return { status: 200, json: [] };
    if (NEWEST.test(endpoint)) return s.main ? { status: 200, json: [{ sha: s.main }] } : { status: 502 };
    if (s.rest && /\/pulls\?state=open&/.test(endpoint)) return { status: 200, json: open().map(({ number, headRefOid }) => described(number, headRefOid)) };
    const pull = s.rest && /\/pulls\/(\d+)$/.exec(endpoint);
    if (pull) return heads[pull[1]] && !s.issues.includes(Number(pull[1])) ? { status: 200, json: { ...described(Number(pull[1]), heads[pull[1]]), state: 'closed' } } : { status: 404, json: { message: 'Not Found' } };
    const issue = s.rest && /\/issues\/(\d+)\/comments\?per_page=100&page=(\d+)$/.exec(endpoint);
    if (issue) {
      return { status: 200, json: comments(Number(issue[1])).slice((issue[2] - 1) * 100, issue[2] * 100).map(node => ({ body: node.body, user: { login: node.author.login, type: 'User' }, author_association: node.authorAssociation, created_at: node.createdAt, updated_at: node.updatedAt })) };
    }
    // Who can write here: `s.permission`, else nobody asked about can.
    if (/\/collaborators\//.test(endpoint)) return s.permission || { status: 200, json: { permission: 'read', user: { login: endpoint.split('/')[4] } } };
    if (endpoint !== 'graphql') return { status: 404 };
    s.reads += 1;
    if (s.github !== 200) return { status: s.github, json: null };
    const repository = {};
    for (const [, number] of body.query.matchAll(/p(\d+): pullRequest\(/g)) {
      repository[`p${number}`] = { number: Number(number), ...(/ title body /.test(body.query) ? asGraphql(Number(number)) : {}), comments: { pageInfo: { hasPreviousPage: s.cut === Number(number) }, nodes: comments(number) } };
    }
    if (/defaultBranchRef/.test(body.query)) repository.defaultBranchRef = { target: { oid: s.mainAfter || s.main } };
    if (/pullRequests\(/.test(body.query)) {
      repository.pullRequests = { pageInfo: { hasNextPage: s.more === true, endCursor: 'next' }, nodes: open() };
    }
    const missing = s.issues.filter(number => `p${number}` in repository);
    for (const number of missing) repository[`p${number}`] = null;
    return { status: 200, json: { data: { repository }, ...(missing.length ? { errors: missing.map(number => ({ type: 'NOT_FOUND', path: ['repository', `p${number}`], message: `Could not resolve to a PullRequest with the number of ${number}.` })) } : {}) } };
  });
  return s;
}

// The merge of the train at its head, as the hold's final pass judges it on each host: its refusal text, or
// null when it goes through. The finder's readers are passed in as each hook entry does.
function judged(s, { host = 'claude', session = SESSION, options = {} } = {}) {
  gate.startSession({ session_id: session, source: 'startup', cwd: s.f.repo }, { registryOptions: s.f.opts.registryOptions, environment: {}, host });
  const input = { cwd: s.f.repo, session_id: session, tool_name: 'Bash', tool_input: { command: `gh pr merge 50 --merge --match-head-commit ${s.head}` } };
  return hold.decide(input, { registryOptions: s.f.opts.registryOptions, environment: {}, host, transport: s.transport, reviews: () => finder, lateTries: LateTries.of, ...options })?.deny || null;
}
const waits = (s, expected, message) => { for (const host of HOSTS) { const text = judged(s, { host, session: `${SESSION}-${host}` }); assert.ok(text, `${host}: ${message || 'the merge went through'}`); assert.match(text, expected); } };
const lands = (s, message) => { for (const host of HOSTS) assert.equal(judged(s, { host, session: `${SESSION}-${host}` }), null, `${host}: ${message || 'refused'}`); };
const without = (body, pr) => body.split('\n').filter(line => !line.startsWith(`| #${pr} |`)).join('\n');

// Puts an always-ask list on the default branch GitHub names now: `value` as `task_prs.ask_owner`, or a whole file's
// text, or null for the scene's own default branch, which has no such file. The reviews are then the signed-in
// account's own, the only ones that stand.
const PROGRAMME = '.github/toolkit-programme.json';
const programme = (value, extra = {}) => `${JSON.stringify({ ...extra, task_prs: { auto_merge: 'after-gates', ...(value === undefined ? {} : { ask_owner: value }) } }, null, 2)}\n`;
function listed(s, value) {
  s.reviewer = LOGIN;
  s.main = value === null ? s.base : commit(s.f, s.base, { [PROGRAMME]: typeof value === 'string' ? value : programme(value) }, 'list');
  return s;
}

// A pull request's own body, with no member table, so only its commits say what it lands.
const PLAIN = 'Small tidy.\n\nUAT: NOT_REQUIRED (internal)\n';
const BUNDLE = 'is a branch with other work merged into it by hand';
// Puts #50 at `head` with that body, and GitHub listing `open` beside it.
const at = (s, head, open, body = PLAIN) => Object.assign(s, { head, body, open: [...open.map(number => ({ number, headRefOid: s.heads[number] })), { number: 50, headRefOid: head }] });

// One pull request alone, as #50, in a repository whose programme file holds an always-ask list with this entry.
const ENTRY = [{ words: 'Who can sign in', paths: ['auth/**', STAMPED] }];
// The pull request alone on the scene's default branch, whose programme file holds `value`: `edit(git, write)` makes
// its files, and `said` the verdicts and other comments on it.
function lone({ value = ENTRY, base = {}, extra = {}, edit = () => {}, files = {}, body = PLAIN, tier = 'NORMAL', said = null } = {}) {
  const s = scene('normal');
  listed(s, value === null ? null : typeof value === 'string' ? value : programme(value, extra));
  const { f } = s;
  if (Object.keys(base).length) s.main = commit(f, s.main, base, 'base files');
  f.git('switch', '--quiet', '--detach', s.main);
  for (const [file, text] of Object.entries(files)) f.write(file, text);
  f.git('add', '--all');
  edit(f.git);
  f.git('commit', '--quiet', '--allow-empty', '-m', 'work');
  const head = f.git('rev-parse', 'HEAD');
  f.git('switch', '--quiet', '--force', 'main');
  at(s, head, [1, 2], body);
  s.comments[50] = said ? said(s) : [s.verdict(50, tier, head)];
  return s;
}
// It waits, with `expected` among the reasons.
const asks = (s, expected, name) => { const text = judged(s); assert.ok(text, `${name}: the merge went through`); assert.match(text, expected, name); };

const clean = () => { for (const done of cleanups.splice(0)) done(); };

module.exports = { HOSTS, SESSION, TIERS, list, found, read, scene, STAMPED, stamped, commit, merge, judged, waits, lands, listed, programme, PROGRAMME, without, PLAIN, BUNDLE, ENTRY, lone, asks, at, clean };
