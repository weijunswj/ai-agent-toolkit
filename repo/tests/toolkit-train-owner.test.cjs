'use strict';

// A merge train with a RISKY member waits for the owner, with task auto-merge on too (seen live on
// 16 December 2026: a train carrying a RISKY pull request merged with no card, because the merge hold never
// looked at trains). Every train here is built by the train tool itself in a scratch repository, and the
// merge is judged by the hold's own final pass on both hosts. Red before: each of these merges went through.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const hold = require('../scripts/toolkit-merge-hold.cjs');
const gate = require('../scripts/toolkit-governance-gate.cjs');
const train = require('../scripts/toolkit-merge-train.cjs');
const { TrainOwner, memberTier } = require('../scripts/toolkit-train-owner.cjs');
const { fixture, built } = require('./support/merge-train-fixture.cjs');
const { LOGIN, signedIn } = require('./support/own-account-github.cjs');

const HOSTS = ['codex', 'claude'];
const SESSION = 'owner-session';
const TIERS = '.github/toolkit-risk-tiers.json';
const list = risky => JSON.stringify({ schema: 'toolkit-risk-tiers/v1', risky, normal: [], light: [] });
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));

// The trains the tests share, each built once: `paths` the file each member changes, `tiers` the tier
// GitHub's verdict comments give it, `carried` whether #1 boards inside a third member's head.
const KINDS = {
  normal: { paths: { 1: 'b.txt', 2: 'c.txt' }, tiers: { 1: 'NORMAL', 2: 'NORMAL' } },
  risky: { paths: { 1: 'b.txt', 2: 'setup-tool.txt' }, tiers: { 1: 'NORMAL', 2: 'RISKY' } },
  carried: { paths: { 1: 'b.txt', 2: 'c.txt' }, tiers: { 1: 'RISKY', 2: 'NORMAL', 3: 'NORMAL' }, carried: true },
};
const cleanups = [];
test.after(() => { for (const clean of cleanups) clean(); });
const scenes = new Map();
function scene(kind) {
  if (!scenes.has(kind)) scenes.set(kind, make(KINDS[kind]));
  const s = scenes.get(kind);
  return Object.assign(s, { body: s.written, tiers: { ...KINDS[kind].tiers }, reads: 0, open: null, comments: {}, github: 200, cut: 0, more: false });
}

// A train of #1 and #2, open as #50, built by the train tool.
function make({ paths, tiers, carried = false }) {
  const f = fixture({ after: clean => cleanups.push(clean) });
  f.governed({ auto_merge: 'after-gates' });
  f.git('update-ref', 'refs/remotes/origin/main', f.main);
  f.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  const heads = {};
  for (const [pr, file] of Object.entries(paths)) heads[pr] = f.branch(`pr-${pr}`, { [file]: `change ${pr}\n` });
  if (carried) {
    // #3 builds on #1's branch, so #1 boards inside #3's head with no boarding commit of its own.
    f.git('switch', '--quiet', '-c', 'pr-3', heads[1]);
    f.write('d.txt', 'change 3\n');
    f.git('add', '--all');
    f.git('commit', '--quiet', '-m', 'work on pr-3');
    heads[3] = f.git('rev-parse', 'HEAD');
    f.git('switch', '--quiet', 'main');
  }
  const boards = Object.keys(heads).map(Number).filter(pr => !(carried && pr === 1));
  const member = pr => f.member(pr, heads[pr], { tier: tiers[pr] || 'NORMAL' });
  const made = built(f, boards.map(member), carried ? { carried: [{ ...member(1), by: 3 }] } : {});
  assert.equal(made.result.ok, true, JSON.stringify(made.result.problems));
  const s = { f, heads, head: made.result.head, written: train.body(train.checkManifest(read(made.out))) };
  s.verdict = (pr, tier, at = heads[pr]) => ({ body: `Toolkit-G2: PASS ${at} tier=${tier}\nRoute: x`, authorAssociation: 'OWNER', createdAt: '2026-12-16T00:00:00Z', updatedAt: '2026-12-16T00:00:00Z' });
  // GitHub as the hold reads it: the train pull request (its body as `s.body` says now), the signed-in
  // account, the open pull requests and each member's comments.
  s.transport = signedIn(LOGIN, (method, endpoint, body) => {
    if (/\/pulls\/50$/.test(endpoint)) return { status: 200, json: { number: 50, title: 'Merge train', body: s.body, commits: 0, head: { sha: s.head }, user: { login: LOGIN, type: 'User' } } };
    if (/\/pulls\/50\/commits\?/.test(endpoint)) return { status: 200, json: [] };
    if (endpoint !== 'graphql') return { status: 404 };
    s.reads += 1;
    if (s.github !== 200) return { status: s.github, json: null };
    const repository = {};
    for (const [, number] of body.query.matchAll(/p(\d+): pullRequest\(/g)) {
      repository[`p${number}`] = { number: Number(number), comments: { pageInfo: { hasPreviousPage: s.cut === Number(number) }, nodes: s.comments[number] || (heads[number] ? [s.verdict(number, s.tiers[number] || 'NORMAL')] : []) } };
    }
    if (/pullRequests\(/.test(body.query)) {
      const nodes = s.open || [...Object.entries(heads).map(([pr, headRefOid]) => ({ number: Number(pr), headRefOid })), { number: 50, headRefOid: s.head }];
      repository.pullRequests = { pageInfo: { hasNextPage: s.more === true, endCursor: 'next' }, nodes };
    }
    return { status: 200, json: { data: { repository } } };
  });
  return s;
}

// The merge of the train at its head, as the hold's final pass judges it on each host: its refusal text, or
// null when it goes through.
function judged(s, { host = 'claude', session = SESSION, options = {} } = {}) {
  gate.startSession({ session_id: session, source: 'startup', cwd: s.f.repo }, { registryOptions: s.f.opts.registryOptions, environment: {}, host });
  const input = { cwd: s.f.repo, session_id: session, tool_name: 'Bash', tool_input: { command: `gh pr merge 50 --merge --match-head-commit ${s.head}` } };
  return hold.decide(input, { registryOptions: s.f.opts.registryOptions, environment: {}, host, transport: s.transport, ...options })?.deny || null;
}
const waits = (s, expected, message) => { for (const host of HOSTS) { const text = judged(s, { host, session: `${SESSION}-${host}` }); assert.ok(text, `${host}: ${message || 'the merge went through'}`); assert.match(text, expected); } };
const lands = (s, message) => { for (const host of HOSTS) assert.equal(judged(s, { host, session: `${SESSION}-${host}` }), null, `${host}: ${message || 'refused'}`); };
const without = (body, pr) => body.split('\n').filter(line => !line.startsWith(`| #${pr} |`)).join('\n');

test('a train with a RISKY member asks on both hosts with task auto-merge on, and the owner\'s approval of the train lands it', () => {
  const s = scene('risky');
  waits(s, /example\/repo#50 is a merge train that lands RISKY #2, and a RISKY pull request waits for the owner, so this merge needs the user's typed approval/);
  // Where the app has the card, the refusal leads with it, for this train at this head.
  assert.match(judged(s), new RegExp(`Merge example/repo#50 at ${s.head.slice(0, 7)}\\?`));
  assert.equal(s.reads, 0, 'git alone settles it, so GitHub is not read');
  // The owner's own typed line is the recorded OK.
  hold.recordPrompt({ cwd: s.f.repo, prompt: 'merge 50', session_id: SESSION }, { environment: {}, registryOptions: s.f.opts.registryOptions });
  assert.equal(judged(s), null, 'approved');
  assert.match(judged(s), /RISKY #2/, 'one approval is one merge');
});

test('an all-NORMAL train still lands with no card, in one GitHub read', () => {
  const s = scene('normal');
  lands(s);
  assert.equal(s.reads, 2, 'one read a host');
});

test('an edited body hides no RISKY member: the table gone, the row gone, or the row saying NORMAL', () => {
  const s = scene('risky');
  const whole = s.body;
  for (const [what, body] of [['no table', 'Small tidy.\n\nUAT: NOT_REQUIRED (internal)\n'], ['no row', without(whole, 2)], ['NORMAL', whole.replaceAll('RISKY', 'NORMAL')], ['empty', '']]) {
    assert.notEqual(body, whole, what);
    s.body = body;
    waits(s, /lands RISKY #2/, what);
  }
});

test('a tier only the review raised still counts, whatever the body says', () => {
  const s = scene('normal');
  s.tiers[2] = 'RISKY';
  waits(s, /lands RISKY #2/);
  // A later NORMAL verdict at the same head does not lower it, and neither does one from a passer-by.
  s.comments[2] = [s.verdict(2, 'RISKY'), { ...s.verdict(2, 'NORMAL'), updatedAt: '2026-12-16T09:00:00Z' }];
  waits(s, /lands RISKY #2/);
  // The table alone raises a tier too.
  s.comments = {};
  s.tiers[2] = 'NORMAL';
  lands(s, 'NORMAL everywhere');
  s.body = s.body.replace(/^(\| #2 \| `[0-9a-f]{40}` \|) NORMAL/m, '$1 RISKY');
  waits(s, /lands RISKY #2/);
});

test('a carried RISKY member with no boarding commit is found when the body leaves it out', () => {
  const s = scene('carried');
  waits(s, /lands RISKY #1/);
  s.body = without(s.body, 1);
  waits(s, /lands RISKY #1/);
});

test('members or tiers that cannot be read ask, naming what was not read', () => {
  const s = scene('normal');
  const whole = s.body;
  const asks = (change, expected) => {
    const before = { body: s.body, github: s.github, comments: s.comments, cut: s.cut, open: s.open, more: s.more };
    Object.assign(s, change);
    waits(s, new RegExp(`example/repo#50 is a merge train, but Toolkit could not tell whether it lands a RISKY pull request \\(${expected}\\)`));
    Object.assign(s, before);
    lands(s, `after: ${expected}`);
  };
  asks({ github: 502 }, 'GitHub did not answer the read of its members');
  asks({ comments: { 2: [] } }, 'no review verdict names the tier of #2');
  asks({ comments: { 2: [{ ...s.verdict(2, 'NORMAL'), authorAssociation: 'NONE' }] } }, 'no review verdict names the tier of #2');
  asks({ cut: 2 }, 'the review comments of #2 could not be read in full');
  asks({ more: true }, 'this repository has more open pull requests than Toolkit reads');
  asks({ open: [{ number: 'x' }] }, 'the open pull requests could not be read');
  asks({ body: whole.replace(s.heads[2], 'e'.repeat(40)) }, 'its table lists #2 at a head the train does not hold');
  asks({ body: whole.replace(s.heads[2], s.heads[1]) }, 'it names two heads for #2');
});

test('a broken or loosened risk-tier list does not lower a tier', () => {
  const s = scene('normal');
  const held = tiers => {
    // The default branch's own list, as this folder last fetched it.
    s.f.git('switch', '--quiet', '-c', `list-${held.count = (held.count || 0) + 1}`, s.f.main);
    s.f.write(TIERS, tiers);
    s.f.git('add', '--all');
    s.f.git('commit', '--quiet', '-m', 'list');
    const base = s.f.git('rev-parse', 'HEAD');
    s.f.git('switch', '--quiet', 'main');
    return new TrainOwner({ cwd: s.f.repo, base, repository: 'example/repo', transport: () => s.transport }).waits({ number: 50, body: s.body }, s.head);
  };
  assert.equal(held(list(['none/**'])), null);
  assert.deepEqual(held(list(['c.txt'])), { risky: [2], unread: null });
  assert.deepEqual(held('{ not json'), { risky: [], unread: `the repository's risk-tier list (${TIERS}) is not readable` });
});

test('no time left, or git that cannot answer, asks', () => {
  const s = scene('normal');
  const owner = extra => new TrainOwner({ cwd: s.f.repo, base: s.f.main, repository: 'example/repo', transport: () => s.transport, ...extra }).waits({ number: 50, body: s.body }, s.head);
  assert.equal(owner({}), null);
  assert.deepEqual(owner({ deadline: globalThis.performance.now() + 500 }), { risky: [], unread: 'Toolkit ran out of its own time before reading all of it' });
  assert.deepEqual(owner({ cwd: s.f.root }), { risky: [], unread: 'git could not read its commits here (log)' });
  assert.deepEqual(owner({ transport: () => { throw new Error('gh is missing'); } }), { risky: [], unread: 'GitHub did not answer the read of its members' });
});

test('a pull request that is no train is never asked about its tier here', () => {
  const s = scene('risky');
  const owner = (head, body) => new TrainOwner({ cwd: s.f.repo, base: s.f.main, repository: 'example/repo', transport: () => assert.fail('read GitHub') }).waits({ number: 2, body }, head);
  assert.equal(owner(s.heads[2], 'Change.'), null, 'a lone RISKY pull request keeps its own rule');
  // A branch whose own commit is titled like the train tool's is no train either.
  s.f.git('switch', '--quiet', '-c', 'titled', s.f.main);
  s.f.git('commit', '--quiet', '--allow-empty', '-m', 'Merge train: board #9 at the right time');
  assert.equal(owner(s.f.git('rev-parse', 'HEAD'), 'Change.'), null);
  // Nor is one that merged a default branch on which a train landed.
  s.f.git('switch', '--quiet', '-C', 'landed', s.f.main);
  s.f.git('merge', '--quiet', '--no-ff', '-m', 'Merge pull request #50', s.head);
  const landed = s.f.git('rev-parse', 'HEAD');
  s.f.git('switch', '--quiet', '-C', 'behind', s.heads[1]);
  s.f.git('merge', '--quiet', '--no-ff', '-m', 'Merge main', landed);
  const behind = s.f.git('rev-parse', 'HEAD');
  s.f.git('switch', '--quiet', 'main');
  assert.equal(owner(behind, 'Change.'), null);
});

test('a member tier is the highest its files, its verdict and the table give, and a carried verdict counts', () => {
  const DEFAULT = [require('../scripts/toolkit-risk-tier.cjs').DEFAULT_CONFIG];
  const head = 'a'.repeat(40);
  const old = 'b'.repeat(40);
  const says = (tier, at = head, extra = {}) => ({ body: `Toolkit-G2: PASS ${at} tier=${tier}`, author_association: 'OWNER', created_at: '2026-12-16T00:00:00Z', ...extra });
  const tier = (files, comments, stated) => memberTier({ files, comments, head, lists: DEFAULT, stated });
  assert.equal(tier(['a.js'], [says('NORMAL')]), 'NORMAL');
  assert.equal(tier(['README.md'], [says('LIGHT')]), 'LIGHT');
  assert.equal(tier(['setup.cjs'], []), 'RISKY');
  assert.equal(tier(['a.js'], [says('RISKY')]), 'RISKY');
  assert.equal(tier(['a.js'], [says('NORMAL')], 'RISKY'), 'RISKY');
  assert.equal(tier(['a.js'], [says('NORMAL', old), says('RISKY', old)]), 'RISKY', 'a carried review');
  assert.equal(tier(['a.js'], [says('RISKY', old), says('NORMAL')]), 'NORMAL', 'a review at this head replaces an older one');
  assert.equal(tier(['a.js'], []), null);
  assert.equal(tier(['a.js'], null), null);
  assert.equal(path.posix.normalize(TIERS), TIERS);
});
