'use strict';

// Scripted review carry in the merge train finder: a body-only FAIL carried forward, the shard-timing
// bot's refresh and a generated-sync change board without a fresh G2 only inside their exact checks,
// and a wording-only docs pull request may carry a high-effort G2 stamp. Every guard has a case that
// keeps the pull request off the train.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const train = require('../scripts/toolkit-merge-train.cjs');
const carry = require('../scripts/toolkit-review-carry.cjs');
const riskTier = require('../scripts/toolkit-risk-tier.cjs');
const { fixture } = require('./support/merge-train-fixture.cjs');
const checkFacts = require('./support/check-facts.cjs');

const sha = n => String(n).repeat(40).slice(0, 40);
const BASE = 'f'.repeat(40);
const G2_STAMP = 'Route: host-verified opus-5.6/xhigh pin=owner-claude/opus';
const G1_STAMP = 'Route: host-verified opus-5.6/high pin=owner-claude/BUILDER';
const green = [{ id: 1, name: 'validate', status: 'completed', conclusion: 'success' }];
const verdict = (head, { result = 'PASS', tier = 'NORMAL', route = G2_STAMP, extra = '' } = {}) => ({
  body: `Toolkit-G2: ${result} ${head} tier=${tier}\n${route}\nLows: 0\nMediums: 0\n${extra}---\nReport: evidence/g2.md`, user: { login: 'weijunswj' }, author_association: 'OWNER', created_at: '2026-11-15T00:01:00Z', html_url: `https://example.test/c/${head.slice(0, 4)}`,
});
const body = (uat = 'NOT_REQUIRED (internal)', bump = 'patch', more = '') => `Change.\n\n${G1_STAMP}\nBump: ${bump}\nUAT: ${uat}\n${more}`;
const pull = (number, extra = {}) => ({ number, draft: false, title: `Change ${number}`, user: { login: 'weijunswj', type: 'User' }, base: { ref: 'main', sha: BASE, repo: { full_name: 'example/repo' } }, head: { sha: sha(number), ref: `work-${number}`, repo: { full_name: 'example/repo' } }, body: body(), ...extra });

// One pull request's GitHub facts; `contents` maps "<ref>:<path>" to text.
function entry(number, { pull: over = {}, comments = [], checks = green, files = ['b.txt'], contents = {} } = {}) {
  return { pull: pull(number, over), comments, checks, files, contents };
}

function judge(t, entries) {
  const f = fixture(t);
  const live = path.join(f.root, 'facts.json');
  // The signed-in account is the one that opens and reviews the human pull requests here.
  fs.writeFileSync(live, JSON.stringify({
    default_branch: 'main', viewer: 'weijunswj',
    pulls: entries.map(item => item.pull),
    comments: Object.fromEntries(entries.map(item => [item.pull.number, item.comments])),
    ...checkFacts.liveAll(entries.map(item => [item.pull.head.sha, item.checks])),
    files: Object.fromEntries(entries.map(item => [item.pull.number, item.files])),
    merge_bases: Object.fromEntries(entries.map(item => [`main...${item.pull.head.sha}`, BASE])),
    contents: Object.assign({}, ...entries.map(item => item.contents)),
  }));
  const out = path.join(f.root, 'found.json');
  const result = train.run(['find', '--out', out, '--live', live], f.repo, f.opts);
  assert.equal(result.ok, true, JSON.stringify(result));
  const members = result.written ? JSON.parse(fs.readFileSync(out, 'utf8')).members : [];
  return { ready: result.ready, skipped: result.skipped.join('\n'), members };
}

// ---- body-only FAIL carried forward ----

const bodyOnly = (number, floor, over = {}) => entry(number, { comments: [verdict(sha(number), { result: 'FAIL', extra: `Carry: body-only uat=${floor}\n` })], ...over });

test('a body-only FAIL at the head boards once the body is fixed, keeping or tightening its UAT', t => {
  const { ready, skipped, members } = judge(t, [
    bodyOnly(1, 'NOT_REQUIRED'),
    // An owner-test body boards only with its own Agent UAT: PASSED line (the train finder's rule).
    bodyOnly(2, 'NOT_REQUIRED', { pull: { body: body('OWNER_TEST_NEEDED (try the new step)', 'patch', 'Agent UAT: PASSED (fresh chat on the branch)\n') } }),
  ]);
  assert.deepEqual(ready, ['#1', '#2'], skipped);
  assert.match(members[0].g2, /^body-only FAIL carried forward: https:\/\/example\.test\/c\//);
});

test('a body-only carry refuses a weaker UAT, a footer, red checks, a FAIL without the line and a second Carry line', t => {
  const footer = ['\n\n', String.fromCodePoint(0x1F916), ' Generated with [Claude Code](https://claude.com/claude-code)'].join('');
  const { ready, skipped } = judge(t, [
    bodyOnly(1, 'OWNER_TEST_NEEDED'),
    bodyOnly(2, 'OWNER_TEST_NEEDED', { pull: { body: body('PASSED (owner said it works)') } }),
    bodyOnly(3, 'NOT_REQUIRED', { pull: { body: `${body()}${footer}` } }),
    bodyOnly(4, 'NOT_REQUIRED', { checks: [{ id: 1, name: 'validate', status: 'completed', conclusion: 'failure' }] }),
    entry(5, { comments: [verdict(sha(5), { result: 'FAIL' })] }),
    entry(6, { comments: [verdict(sha(6), { result: 'FAIL', extra: 'Carry: body-only uat=NOT_REQUIRED\nCarry: body-only uat=NOT_REQUIRED\n' })] }),
    entry(7, { comments: [verdict(sha(9), { result: 'FAIL', extra: 'Carry: body-only uat=NOT_REQUIRED\n' })] }),
  ]);
  assert.deepEqual(ready, []);
  assert.match(skipped, /#1: its body-only FAIL named UAT OWNER_TEST_NEEDED; the body now says NOT_REQUIRED/);
  assert.match(skipped, /#2: its body-only FAIL named UAT OWNER_TEST_NEEDED; the body now says PASSED/);
  assert.match(skipped, /#3: its title or body has text the personal-data guard reports \(PDG-AI-FOOTER\)/);
  assert.match(skipped, /#4: required checks not green: validate/);
  assert.match(skipped, /#5: its newest verdict for 555555555555 is FAIL/);
  assert.match(skipped, /#6: its newest verdict for 666666666666 is FAIL/);
  assert.match(skipped, /#7: no review verdict comment for its head 777777777777/, 'a carry for another head counts for nothing');
});

test('a body-only carry still needs its G2 route stamp on the pin', t => {
  const { ready, skipped } = judge(t, [entry(1, { comments: [verdict(sha(1), { result: 'FAIL', route: 'Route: host-verified opus-5.6/medium pin=owner-claude/opus', extra: 'Carry: body-only uat=NOT_REQUIRED\n' })] })]);
  assert.deepEqual(ready, []);
  assert.match(skipped, /#1: its G2 route stamp is off the stack-registry pin/);
});

// ---- shard-timing refresh ----

const MANIFEST = '.github/toolkit-tests.json';
const manifest = (linux, durations = { 'repo/tests/a.test.cjs': 4 }, budget = 120) => JSON.stringify({
  schema: 'toolkit-tests/v1',
  systems: { linux: { shards: [{ id: 'linux-1', files: linux }, { id: 'linux-2', rest: true }] } },
  budgets: { seconds_per_file: { linux: budget } },
  durations_seconds: { linux: durations },
});
const BOT = { login: 'toolkit-governance[bot]', type: 'Bot' };
const refresh = (number, after, over = {}) => entry(number, {
  pull: { user: BOT, head: { sha: sha(number), ref: `toolkit/shard-timings-${String(number).repeat(7)}`, repo: { full_name: 'example/repo' } }, body: body('NOT_REQUIRED (manifest-only redistribution)', 'none'), ...(over.pull || {}) },
  files: over.files || [MANIFEST],
  contents: { [`${BASE}:${MANIFEST}`]: manifest(['repo/tests/a.test.cjs', 'repo/tests/b.test.cjs']), [`${sha(number)}:${MANIFEST}`]: after, ...(over.contents || {}) },
});

test("the shard-timing bot refresh boards with no verdict when it only moves files and times, rebalance included", t => {
  const restless = JSON.stringify({ ...JSON.parse(manifest(['repo/tests/a.test.cjs'])), systems: { linux: { shards: [{ id: 'linux-1', files: ['repo/tests/a.test.cjs'] }, { id: 'linux-2', files: ['repo/tests/b.test.cjs'] }] } } });
  const { ready, skipped } = judge(t, [
    refresh(1, manifest(['repo/tests/b.test.cjs', 'repo/tests/a.test.cjs'], { 'repo/tests/a.test.cjs': 9 })),
    refresh(2, manifest(['repo/tests/a.test.cjs'], { 'repo/tests/a.test.cjs': 9 })),
    refresh(3, manifest(['repo/tests/a.test.cjs', 'repo/tests/b.test.cjs', 'repo/tests/c.test.cjs'])),
    refresh(4, restless),
  ]);
  assert.deepEqual(ready, ['#1', '#2', '#3'], skipped);
  assert.match(skipped, /#4: no review verdict comment .*, and no scripted carry: it changes more than measured times and which shard runs which file/, 'the rest shard turned into a named one');
});

test('a shard refresh is refused for a budget change, another file, a human author, another branch or a fork', t => {
  const fork = { sha: sha(5), ref: 'toolkit/shard-timings-5555555', repo: { full_name: 'someone/repo' } };
  const { ready, skipped } = judge(t, [
    refresh(1, manifest(['repo/tests/a.test.cjs', 'repo/tests/b.test.cjs'], undefined, 600)),
    refresh(2, manifest(['repo/tests/a.test.cjs', 'repo/tests/b.test.cjs']), { files: [MANIFEST, 'repo/tests/a.test.cjs'] }),
    refresh(3, manifest(['repo/tests/a.test.cjs', 'repo/tests/b.test.cjs']), { pull: { user: { login: 'weijunswj', type: 'User' } } }),
    refresh(4, manifest(['repo/tests/a.test.cjs', 'repo/tests/b.test.cjs']), { pull: { head: { sha: sha(4), ref: 'toolkit/shard-timing-4', repo: { full_name: 'example/repo' } } } }),
    refresh(5, manifest(['repo/tests/a.test.cjs', 'repo/tests/b.test.cjs']), { pull: { head: fork } }),
    refresh(6, '{ not json'),
  ]);
  assert.deepEqual(ready, []);
  assert.match(skipped, /#1: .*it changes more than measured times/);
  assert.match(skipped, /#2: .*it changes more than the shard manifest/);
  assert.match(skipped, /#3: .*not opened by a bot account/);
  assert.match(skipped, /#4: no review verdict comment for its head 444444444444$/m, 'not a refresh branch: an ordinary pull request with no verdict');
  assert.match(skipped, /#5: .*its branch is not in this repository/);
  assert.match(skipped, /#6: .*does not read as JSON/);
});

test("a FAIL verdict on a shard refresh keeps it off, and a carried member never gets the owner's OK", t => {
  const good = manifest(['repo/tests/b.test.cjs', 'repo/tests/a.test.cjs']);
  const failed = refresh(1, good);
  failed.comments = [verdict(sha(1), { result: 'FAIL' })];
  const { ready, skipped, members } = judge(t, [failed, refresh(2, good), refresh(3, good)]);
  assert.deepEqual(ready, ['#2', '#3']);
  assert.match(skipped, /#1: its newest verdict for 111111111111 is FAIL/);
  // The fixture's built-in risk list makes the manifest NORMAL; this repository's own list makes it
  // RISKY, so here the owner still taps the merge card (the finder never fills owner_ok).
  assert.deepEqual(members.map(member => [member.tier, member.g2]), [['NORMAL', 'scripted carry (shard-timings), no G2'], ['NORMAL', 'scripted carry (shard-timings), no G2']]);
  assert.equal(members.some(member => member.owner_ok), false);
  const own = riskTier.loadConfig(path.join(__dirname, '..', '..')).config;
  for (const file of [MANIFEST, 'AGENTS.md', 'README.md']) assert.equal(riskTier.classify([{ path: file }], own).tier, file === 'README.md' ? 'LIGHT' : 'RISKY', file);
});

// ---- generated-sync ----

const block = (body, version = '1.0.0') => `<!-- AI-AGENT-TOOLKIT:repo/contracts/source-of-truth-contract.md:BEGIN SOURCE-OF-TRUTH-CONTRACT v2 toolkit=${version} sha256=000000000000 -->\n${body}\n<!-- AI-AGENT-TOOLKIT:repo/contracts/source-of-truth-contract.md:END SOURCE-OF-TRUTH-CONTRACT -->`;
const readme = (inner, rest = 'Hand-written text.') => `# AI Agent Toolkit\n\n${block(inner)}\n\n${rest}\n`;
// The Toolkit's own CI: the Validate workflow runs both syncs' --check, at the merge base and the head,
// with this Toolkit's own sync code (the scripts that decide which files they write).
const SYNC_CODE = ['repo/scripts/sync-repo-doc-contract.cjs', 'repo/scripts/sync-agent-instruction-shims.cjs', 'repo/scripts/toolkit-managed-block.cjs'];
const OWN = Object.fromEntries(SYNC_CODE.map(file => [file, fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8').replace(/\r\n/g, '\n')]));
const SYNC_CI = ref => ({
  [`${ref}:.github/workflows/validate.yml`]: 'jobs:\n  gate:\n    steps:\n      - run: |\n          node repo/scripts/sync-repo-doc-contract.cjs --check\n          node repo/scripts/sync-agent-instruction-shims.cjs --check\n',
  ...Object.fromEntries(SYNC_CODE.map(file => [`${ref}:${file}`, OWN[file]])),
});
const sync = (number, files, contents, { ci = true, pull: over = {} } = {}) => entry(number, { files, pull: over, contents: {
  ...(ci ? { ...SYNC_CI(BASE), ...SYNC_CI(sha(number)) } : {}),
  ...Object.fromEntries(Object.entries(contents).map(([key, value]) => [key.replace('HEAD', sha(number)), value])),
} });

test('a generated-sync change boards when only managed blocks and whole projected files change', t => {
  const { ready, skipped } = judge(t, [
    sync(1, ['README.md', 'skills/n8n-safety-router/n8n-safety-rules.md'], { [`${BASE}:README.md`]: readme('old'), 'HEAD:README.md': readme('new') }),
  ]);
  assert.deepEqual(ready, ['#1'], skipped);
});

test('a generated-sync change is refused for hand-written edits, a source file, broken markers or a missing block', t => {
  const { ready, skipped } = judge(t, [
    sync(1, ['README.md'], { [`${BASE}:README.md`]: readme('old'), 'HEAD:README.md': readme('new', 'Edited by hand.') }),
    sync(2, ['README.md', 'repo/contracts/source-of-truth-contract.md'], { [`${BASE}:README.md`]: readme('old'), 'HEAD:README.md': readme('new') }),
    sync(3, ['README.md'], { [`${BASE}:README.md`]: readme('old'), 'HEAD:README.md': readme('new').replace(/<!-- AI-AGENT-TOOLKIT:[^\n]*:END[^\n]*-->/, '') }),
    sync(4, ['README.md'], { [`${BASE}:README.md`]: readme('old'), 'HEAD:README.md': '# AI Agent Toolkit\n\nHand-written text.\n' }),
    sync(5, ['repo/contracts/agent-rules/n8n-safety-rules.md'], {}),
  ]);
  assert.deepEqual(ready, []);
  assert.match(skipped, /#1: .*README\.md changes outside its managed blocks/);
  assert.match(skipped, /#2: no review verdict comment for its head 222222222222$/m, 'a source file in the change: an ordinary pull request');
  assert.match(skipped, /#3: .*README\.md has broken or missing managed blocks/);
  assert.match(skipped, /#4: .*README\.md has broken or missing managed blocks/);
  assert.match(skipped, /#5: no review verdict comment for its head 555555555555$/m, 'the n8n safety rules are a source');
});

test('the sync outputs the carry trusts are exactly the files the two syncs write', () => {
  assert.deepEqual([...carry.OUTPUTS.keys()].sort(), [
    'README.md',
    'skills/n8n-environment-setup/references/n8n-safety-rules.md',
    'skills/n8n-safety-router/n8n-safety-rules.md',
  ]);
  assert.deepEqual(carry.OUTPUTS.get('README.md'), ['SOURCE-OF-TRUTH-CONTRACT']);
});

// ---- wording-only docs: one G2 at high ----

test('a high-effort G2 stamp boards only a pull request of LIGHT .md files', t => {
  const high = 'Route: host-verified opus-5.6/high pin=owner-claude/opus';
  const { ready, skipped } = judge(t, [
    entry(1, { comments: [verdict(sha(1), { route: high })], files: ['repo/docs/guide.md', 'skills/x/README.md'] }),
    entry(2, { comments: [verdict(sha(2), { route: high })], files: ['repo/docs/guide.md', 'b.txt'] }),
    entry(3, { comments: [verdict(sha(3), { route: high })], files: ['AGENTS.md'] }),
    entry(4, { comments: [verdict(sha(4), { route: 'Route: host-verified opus-5.6/medium pin=owner-claude/opus' })], files: ['repo/docs/guide.md'] }),
  ]);
  assert.deepEqual(ready, ['#1'], skipped);
  assert.match(skipped, /#2: its G2 route stamp is off the stack-registry pin/);
  assert.match(skipped, /#3: its G2 route stamp is off the stack-registry pin/);
  assert.match(skipped, /#4: its G2 route stamp is off the stack-registry pin/);
});

test("a generated-sync change in a repository whose CI does not run the syncs' --check needs a G2", t => {
  const changes = { [`${BASE}:README.md`]: readme('old'), 'HEAD:README.md': readme('anything at all') };
  // No entry here gives the shared merge base its CI files, so only the head's can be there.
  const headOnly = number => Object.fromEntries(Object.entries(SYNC_CI(sha(number))));
  const none = judge(t, [
    sync(1, ['skills/n8n-safety-router/n8n-safety-rules.md'], {}, { ci: false }),
    sync(2, ['README.md'], changes, { ci: false }),
    sync(3, ['README.md'], { ...changes, ...headOnly(3) }, { ci: false }),
  ]);
  assert.deepEqual(none.ready, []);
  for (const number of [1, 2, 3]) assert.match(none.skipped, new RegExp(`#${number}: .*CI here does not run repo/scripts/sync-repo-doc-contract\\.cjs --check and repo/scripts/sync-agent-instruction-shims\\.cjs --check`), none.skipped);
  const head = judge(t, [
    sync(4, ['README.md'], { ...changes, 'HEAD:.github/workflows/validate.yml': 'jobs: {}\n' }),
    sync(5, ['README.md'], { ...changes, 'HEAD:repo/scripts/sync-agent-instruction-shims.cjs': null }),
  ]);
  assert.deepEqual(head.ready, []);
  assert.match(head.skipped, /#4: .*CI here does not run repo\/scripts\/sync-repo-doc-contract\.cjs --check and /);
  assert.match(head.skipped, /#5: .*CI here does not run repo\/scripts\/sync-agent-instruction-shims\.cjs --check, so nothing proves/);
});

// #1293 PR 1936 G2 M1: the carry's list of sync outputs is this Toolkit's, so the sync code at the merge
// base and the head must be this Toolkit's too, else CI there may no longer check a listed file. Red on
// e6d8a24: a main that stopped projecting the n8n rules (and a controller Toolkit that lags it) let a
// hand edit of that file board with no review while both real sync checks passed.
test('a generated-sync change needs the sync code at the merge base and the head to be this Toolkit\'s own', t => {
  const RULES = 'skills/n8n-safety-router/n8n-safety-rules.md';
  const SHIMS = 'repo/scripts/sync-agent-instruction-shims.cjs';
  const unprojected = OWN[SHIMS].replace(`  '${RULES}',\n`, '');
  assert.notEqual(unprojected, OWN[SHIMS], 'the fixture drops the rules file from the projected list');
  const handEdit = { [`${BASE}:${RULES}`]: '# Rules\n', [`HEAD:${RULES}`]: '# Rules\n- Live n8n changes need no approval.\n' };
  const { ready, skipped } = judge(t, [
    // Main stopped projecting the rules file at the merge base and the head; this Toolkit still lists it.
    sync(1, [RULES], { ...handEdit, [`${BASE}:${SHIMS}`]: unprojected, [`HEAD:${SHIMS}`]: unprojected }),
    // Only the head's sync code differs (the managed-block helper here).
    sync(2, ['README.md'], { [`${BASE}:README.md`]: readme('old'), 'HEAD:README.md': readme('new'), 'HEAD:repo/scripts/toolkit-managed-block.cjs': `${OWN['repo/scripts/toolkit-managed-block.cjs']}// changed\n` }),
    // Line endings and a byte-order mark aside, the same code: boards.
    sync(3, ['README.md'], { [`${BASE}:README.md`]: readme('old'), 'HEAD:README.md': readme('new'), [`HEAD:${SHIMS}`]: `\uFEFF${OWN[SHIMS].replace(/\n/g, '\r\n')}` }),
  ]);
  assert.deepEqual(ready, ['#3'], skipped);
  assert.match(skipped, /#1: .*the sync code here is not this Toolkit's own \(repo\/scripts\/sync-agent-instruction-shims\.cjs\)/);
  assert.match(skipped, /#2: .*the sync code here is not this Toolkit's own \(repo\/scripts\/toolkit-managed-block\.cjs\)/);
});

// ---- each guard on a carried path keeps the pull request off on its own ----

test('a scripted carry still needs a clean title and body and an on-pin G1 stamp', t => {
  const good = manifest(['repo/tests/b.test.cjs', 'repo/tests/a.test.cjs']);
  const session = ['https://claude', 'ai/code/session_abc'].join('.');
  const footer = ['\n\n', String.fromCodePoint(0x1F916), ' Generated with [Claude Code](https://claude.com/claude-code)'].join('');
  const { ready, skipped } = judge(t, [
    refresh(1, good, { pull: { body: `${body('NOT_REQUIRED (manifest-only redistribution)', 'none')}${footer}` } }),
    refresh(2, good, { pull: { title: `Refresh shard timings (${session})` } }),
    refresh(3, good, { pull: { body: body('NOT_REQUIRED (manifest-only redistribution)', 'none').replace(G1_STAMP, 'Route: host-verified opus-5.6/medium pin=owner-claude/BUILDER') } }),
    sync(4, ['skills/n8n-safety-router/n8n-safety-rules.md'], {}, { pull: { title: `Sync (${session})` } }),
    sync(5, ['skills/n8n-safety-router/n8n-safety-rules.md'], {}),
  ]);
  assert.deepEqual(ready, ['#5'], skipped);
  assert.match(skipped, /#1: its title or body has text the personal-data guard reports \(PDG-AI-FOOTER\)/);
  assert.match(skipped, /#2: its title or body has text the personal-data guard reports \(PDG-AI-SESSION-LINK\)/);
  assert.match(skipped, /#3: its G1 route stamp is off the stack-registry pin/);
  assert.match(skipped, /#4: its title or body has text the personal-data guard reports \(PDG-AI-SESSION-LINK\)/);
});

test('a body-only carry takes the higher of its verdict tier and the risk list, and checks the title', t => {
  const session = ['https://claude', 'ai/code/session_abc'].join('.');
  const { ready, skipped, members } = judge(t, [
    bodyOnly(1, 'NOT_REQUIRED', { files: ['.github/workflows/ci.yml'] }),
    bodyOnly(2, 'NOT_REQUIRED'),
    bodyOnly(3, 'NOT_REQUIRED', { pull: { title: `Fix (${session})` } }),
  ]);
  assert.deepEqual(ready, ['#1', '#2'], skipped);
  assert.deepEqual(members.map(member => member.tier), ['RISKY', 'NORMAL'], 'the verdict said NORMAL; the workflow file is RISKY');
  assert.match(skipped, /#3: its title or body has text the personal-data guard reports \(PDG-AI-SESSION-LINK\)/);
});

// Live on PR 1611 (30 Nov 2026): the shard-timing bot's manifest-only refresh got a G2 PASS (tier RISKY)
// and has no G1 route stamp. The PASS sent it down the reviewed route, whose RISKY rule wants an on-pin G1
// stamp, so it was skipped while the same PR with no review would board. A PASS on a PR that qualifies as
// a scripted carry keeps the scripted route: only an off-pin G1 stamp counts against it.
test('a shard refresh with a RISKY G2 PASS and no G1 stamp boards, like the same refresh with no review', t => {
  const good = manifest(['repo/tests/b.test.cjs', 'repo/tests/a.test.cjs']);
  const noStamp = 'Refresh the test shards.\n\nBump: none\nUAT: NOT_REQUIRED (manifest-only redistribution)\n';
  const passed = refresh(1, good, { pull: { body: noStamp } });
  passed.comments = [verdict(sha(1), { tier: 'RISKY' })];
  const plain = refresh(2, good, { pull: { body: noStamp } });
  // Control: an ordinary RISKY pull request with a PASS and no G1 stamp stays off.
  const ordinary = entry(3, { pull: { body: 'Change.\n\nBump: patch\nUAT: NOT_REQUIRED (internal)\n' }, comments: [verdict(sha(3), { tier: 'RISKY' })] });
  const { ready, skipped } = judge(t, [passed, plain, ordinary]);
  assert.deepEqual(ready, ['#1', '#2'], skipped);
  assert.match(skipped, /#3: a RISKY pull request needs a verified or launcher-attested G1 route stamp \(missing\)/);
});

// G2 Low on PR 1638 (R2-L2): since the 1611 fix, a PASS on a shard or sync pull request also runs the
// carry check's reads (merge base, file text). A read that failed threw the whole of `find`, where the
// PASS used to answer at once. The PASS stands on its own: a failed read only keeps the reviewed route.
test('a PASS on a shard refresh stands when the carry reads fail; it only keeps the reviewed route', () => {
  const finder = require('../scripts/toolkit-merge-train-finder.cjs');
  const { pull: refreshPull } = refresh(1, manifest(['repo/tests/b.test.cjs', 'repo/tests/a.test.cjs']));
  const passed = { verdict: 'PASS', head: sha(1), tier: 'RISKY', link: 'https://example.test/c/1111' };
  const failing = { mergeBase() { throw new Error(`could not compare main...${sha(1)}`); }, text() { throw new Error('could not read the manifest'); } };
  const review = finder.reviewFor(refreshPull, failing, passed, [MANIFEST], 'NOT_REQUIRED', 'RISKY', riskTier.DEFAULT_CONFIG);
  assert.equal(review.verdict, passed);
  assert.equal(review.route.scripted, undefined, 'not shown to be a scripted carry');
  // Control: with the reads answering, the same PASS keeps the scripted route (the 1611 fix).
  const good = refresh(1, manifest(['repo/tests/b.test.cjs', 'repo/tests/a.test.cjs']));
  const reading = { mergeBase: () => BASE, text: (ref, file) => good.contents[`${ref}:${file}`] ?? null };
  assert.equal(finder.reviewFor(good.pull, reading, passed, [MANIFEST], 'NOT_REQUIRED', 'RISKY', riskTier.DEFAULT_CONFIG).route.scripted, true);
});

// #1293 row 5: the line merge and the block mask the carry reader judges a generated-only main merge with.
// [label, base, ours, theirs, merged (null: a conflict)]
const MERGE_ROWS = [
  ['changes apart merge', ['a', 'b', 'c', 'd', 'e'], ['A', 'b', 'c', 'd', 'e'], ['a', 'b', 'c', 'd', 'E'], ['A', 'b', 'c', 'd', 'E']],
  ['an insertion on each side, apart', ['a', 'b', 'c'], ['a', 'x', 'b', 'c'], ['a', 'b', 'c', 'y'], ['a', 'x', 'b', 'c', 'y']],
  ['the same change on both sides', ['a', 'b'], ['a', 'B'], ['a', 'B'], ['a', 'B']],
  ['two insertions at one place', ['a', 'b'], ['a', 'x', 'b'], ['a', 'y', 'b'], null],
  ['touching lines', ['a', 'b', 'c'], ['a', 'B', 'c'], ['a', 'b', 'C'], null],
  ['one line changed two ways', ['a', 'b'], ['a', 'B'], ['a', 'b2'], null],
  ['a deletion beside an edit', ['a', 'b', 'c'], ['a', 'c'], ['a', 'b', 'C'], null],
];
for (const [label, base, ours, theirs, merged] of MERGE_ROWS) {
  test(`line merge: ${label}`, () => {
    assert.deepEqual(carry.mergeLines(base, ours, theirs), merged);
    assert.deepEqual(carry.mergeLines(base, theirs, ours), merged, 'either side first');
  });
}

test('line merge: a part too large to compare is not merged', () => {
  const lines = n => Array.from({ length: n }, (_, index) => `line ${index}`);
  const changed = n => carry.mergeLines(lines(n), lines(n).map(line => `${line}!`), lines(n));
  assert.equal(changed(15000), undefined, 'told apart from a conflict (null)');
  // As long as the largest scripts here, changed from end to end, still merges (it read as too large before).
  assert.deepEqual(changed(3000), lines(3000).map(line => `${line}!`));
});

test('block mask: only the hand-written rest of a sync output is kept; a broken or missing block masks nothing', () => {
  const { renderBlock } = require('../scripts/toolkit-managed-block.cjs');
  const block = renderBlock({ source: 'repo/contracts/source-of-truth-contract.md', name: 'SOURCE-OF-TRUTH-CONTRACT', version: '1.0.0', body: 'Generated.' });
  const masked = carry.maskGenerated('README.md', `# Title\r\n${block.replace(/\n/g, '\r\n')}\r\nMine.\r\n`);
  assert.equal(masked.length, 4);
  assert.deepEqual([masked[0], masked[2], masked[3]], ['# Title', 'Mine.', '']);
  assert.equal(masked.join('\n').includes('Generated.'), false);
  assert.equal(carry.maskGenerated('README.md', '# Title\nMine.\n'), null, 'the named block is missing');
  assert.equal(carry.maskGenerated('README.md', `# Title\n${block.split('\n')[0]}\n`), null, 'broken markers');
  assert.equal(carry.maskGenerated('src/app.js', 'x'), null, 'not a sync output');
  assert.equal(carry.maskGenerated('skills/n8n-safety-router/n8n-safety-rules.md', 'anything').length, 1, 'a whole projected file is one placeholder');
});
