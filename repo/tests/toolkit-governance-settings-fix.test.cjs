'use strict';

// The governance summary's GitHub settings (INT-TK421-1386): what an already-governed repository's branch
// protection and security settings show, the one question that fixes what Toolkit can fix, what waits on the
// controller, and the session-start note that brings the owner to that question. The rest of the summary is in
// toolkit-governance-summary.test.cjs.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const hostile = require('./support/hostile-inputs.cjs');

const scripts = path.join(__dirname, '..', 'scripts');
const governance = require(path.join(scripts, 'toolkit-governance-state.cjs'));
const gate = require(path.join(scripts, 'toolkit-governance-gate.cjs'));
const summary = require(path.join(scripts, 'toolkit-governance-summary.cjs'));
const journey = require(path.join(scripts, 'toolkit-governance-journey.cjs'));
const { CI_SKIPPABLE, CI_LINE, RULESET_CHECK, protectedBy, agentsLast, tableOf, cellsOf, rowOf, SESSION, SLUG, fixture, QUIET, run, COPIES_MERGED, PLAIN_TEXT, NO_FORCE_PUSH, DEPENDABOT, SETTINGS_ON, OWN_SQAG_RULES, reply, fakeGitHub, governedSince } = require('./support/governance-summary-fixture.cjs');

// ---- the GitHub settings in an already-governed repository ------------------------------------------
// The SQAG shape of 28 Nov: governed long before this Toolkit (no finish record), an active ruleset
// requiring the check, and the repository allowing squash and rebase merges. Red on main: both rows said
// "Not checked here yet" and nothing offered the fix.
const { protectionRulesetBody } = require(path.join(scripts, 'toolkit-governance-protection.cjs'));

test('an already-governed repository with squash and rebase allowed beside an active ruleset shows the drift and offers one yes; a no writes nothing, a yes fixes it the way a turn-on does', async t => {
  const ctx = governedSince(t);
  const github = fakeGitHub(ctx);
  const shown = await run(ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  assert.equal(rowOf(shown.out, 'Branch protection and rulesets'), '| 1.5 | Branch protection and rulesets | Set up with governance, as the visibility allows | OUT OF DATE - On: 1 item; Drift: 1 item, listed below | A. UPDATE | - |');
  assert.ok(shown.out.includes('\n**Branch protection and rulesets:**\n- On: the no-force-push ruleset\n- Drift: main allows merge, squash, rebase (repository settings); only merge commits are allowed\n'), shown.out);
  assert.equal(rowOf(shown.out, 'Security settings'), '| 1.6 | Security settings | Set up with governance, as the plan allows | ON | A. CURRENT | - |');
  assert.doesNotMatch(shown.out, /\*\*Security settings:\*\*/, 'nothing to list for a part that is all on');
  assert.equal(shown.out.split('\n')[0], '**Governance: on, not ready: 1 step left.**');
  assert.ok(shown.out.split('\n').includes('- **GitHub settings:** They have drifted from what governance needs, as the table shows, and one yes fixes them the way a turn-on sets them up. Answer question 1 below.'));
  assert.match(shown.out, /^1\. \*\*Question: Fix the drifted GitHub settings\?\*\*\n {3}- \*\*A\. Yes \(recommended\):\*\* Toolkit adds the "Toolkit: protected default branch" ruleset on the default branch \(pull requests only, the programme file's required checks pinned to GitHub Actions, branches up to date before merging, merge commits only, nobody can bypass it\), then reads each one back\. Nothing else changes\.\n {3}- \*\*B\. No:\*\* nothing is written, and Toolkit asks again next time\.$/m);
  agentsLast(shown.out);
  assert.deepEqual(github.writes, [], 'nothing is written before the owner\'s yes');
  const no = await reply(ctx, '1B');
  assert.equal(no.code, 0, no.err);
  assert.match(no.out, /^GitHub settings: not changed\. Nothing was written; Toolkit asks again next time\.$/m);
  assert.deepEqual(github.writes, [], 'a no writes nothing');
  const yes = await reply(ctx, '1A');
  assert.equal(yes.code, 0, yes.err);
  assert.deepEqual(github.writes, [['protection ruleset', SLUG, ['plain-text'], null]], 'only Toolkit\'s own ruleset is written, as the finish writes it');
  assert.ok(yes.out.startsWith('**Changed and read back:**\n- The "Toolkit: protected default branch" ruleset on the default branch, added\n\n'), yes.out);
  // The settings read again after the write, in one line: the table is shown once, in the summary.
  assert.match(yes.out, /^Status now: Branch protection and rulesets ON; Security settings ON\.$/m);
  assert.doesNotMatch(yes.out, /^\| What \|/m, 'no second table after the fix');
  assert.doesNotMatch(yes.out, /Left to do/, 'nothing is left');
  const after = await run(ctx, ['setup']);
  assert.equal(rowOf(after.out, 'Branch protection and rulesets'), '| 1.5 | Branch protection and rulesets | Set up with governance, as the visibility allows | ON | A. CURRENT | - |');
  assert.equal(after.out.split('\n')[0], '**Governance: on and ready.**');
  assert.doesNotMatch(after.out, /Question:/);
});

test('a fully conformant governed repository shows On for protection and security, and asks nothing', async t => {
  const ctx = governedSince(t);
  const github = fakeGitHub(ctx, { squash: false });
  const shown = await run(ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  assert.equal(rowOf(shown.out, 'Branch protection and rulesets'), '| 1.5 | Branch protection and rulesets | Set up with governance, as the visibility allows | ON | A. CURRENT | - |');
  assert.equal(rowOf(shown.out, 'Security settings'), '| 1.6 | Security settings | Set up with governance, as the plan allows | ON | A. CURRENT | - |');
  assert.equal(shown.out.split('\n')[0], '**Governance: on and ready.**');
  assert.doesNotMatch(shown.out, /Question:|GitHub settings/);
  // The full read is saved for the session-start line, so drift saved earlier ends.
  const parts = require(path.join(scripts, 'toolkit-governance-parts.cjs'));
  assert.deepEqual(parts.saved(ctx.registryOptions, governance.governanceState(ctx.repo, ctx.registryOptions).repository_id).settings, { drift: [], unread: false });
  assert.deepEqual(github.writes, []);
});

test('GitHub that cannot be read shows what the records hold with the reason, offers nothing and clears no saved drift', async t => {
  const ctx = governedSince(t);
  const parts = require(path.join(scripts, 'toolkit-governance-parts.cjs'));
  const id = governance.governanceState(ctx.repo, ctx.registryOptions).repository_id;
  parts.record(ctx.registryOptions, id, { settings: [{ id: 'PROTECTION_MERGE_METHODS', severity: 'drift' }] });
  const github = fakeGitHub(ctx, { unreadable: 'gh-unavailable' });
  const shown = await run(ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  assert.equal(rowOf(shown.out, 'Branch protection and rulesets'), '| 1.5 | Branch protection and rulesets | Set up with governance, as the visibility allows | NOT READ - nothing on record here yet | A. CHECK AGAIN | - |');
  assert.equal(rowOf(shown.out, 'Security settings'), '| 1.6 | Security settings | Set up with governance, as the plan allows | NOT READ - nothing on record here yet | A. CHECK AGAIN | - |');
  assert.doesNotMatch(shown.out, /Question: Fix/);
  assert.deepEqual(parts.saved(ctx.registryOptions, id).settings.drift, ['PROTECTION_MERGE_METHODS'], 'an unread read never clears saved drift');
  assert.deepEqual(github.writes, []);
  // Raised, never dropped (INT-TK421-1527): the run tells its agent in the Agents line, and saves the
  // rows so each session start here and the controller's turn end name them until a read.
  const agents = shown.out.trim().split(/\n\s*\n/).at(-1);
  assert.match(agents, /^Agents: [^\n]* Also: Toolkit could not read [^\n]*Branch protection and rulesets[^\n]*Security settings[^\n]* just now \([^\n]*the GitHub CLI could not run[^\n]*\)[^\n]*Find out why and fix it yourself/);
  const kept = parts.unreadOf(ctx.registryOptions, governance.governanceState(ctx.repo, ctx.registryOptions).repository);
  assert.deepEqual(kept.unread.filter(item => ['protection', 'security'].includes(item.key)), [{ key: 'protection', why: 'the GitHub CLI could not run' }, { key: 'security', why: 'the GitHub CLI could not run' }]);
  // Once GitHub answers, the next run reads them, and they leave the list.
  fakeGitHub(ctx);
  assert.equal((await run(ctx, ['setup'])).code, 0);
  const after = parts.unreadOf(ctx.registryOptions, governance.governanceState(ctx.repo, ctx.registryOptions).repository);
  assert.deepEqual((after?.unread || []).filter(item => ['protection', 'security'].includes(item.key)), []);
});

test('security drift Toolkit turns on is offered with protection drift in one yes; with the programme file update too, each answer names its question', async t => {
  const ctx = governedSince(t);
  fakeGitHub(ctx, { alerts: 'disabled' });
  const shown = await run(ctx, ['setup']);
  assert.equal(rowOf(shown.out, 'Security settings'), '| 1.6 | Security settings | Set up with governance, as the plan allows | OUT OF DATE - Drift: 1 item, listed below | A. UPDATE | - |');
  assert.ok(shown.out.includes('\n**Security settings:**\n- Drift: Dependabot alerts is off\n'), shown.out);
  assert.match(shown.out, /^ {3}- \*\*A\. Yes \(recommended\):\*\* Toolkit adds the "Toolkit: protected default branch" ruleset [^\n]+ and turns on Dependabot alerts, then reads each one back\. Nothing else changes\.$/m);
  // Both questions open: a bare answer is refused, a numbered one picks its question.
  assert.deepEqual(summary.parseChange('2A', { update: true, fix: true }), { fix: 'yes' });
  assert.deepEqual(summary.parseChange('1 b', { update: true, fix: true }), { update: 'no' });
  assert.deepEqual(summary.parseChange('fix the settings', { fix: true }), { fix: 'yes' });
  assert.deepEqual(summary.parseChange('yes', { fix: true }), { fix: 'yes' });
  assert.throws(() => summary.parseChange('yes', { update: true, fix: true }), /say question 1 or 2 with A or B, one at a time \(for example 2A\)\./);
  assert.throws(() => summary.parseChange('2A', { update: true }), /say 1A or 1B\./);
  assert.equal(summary.questionNumbers({ update: { offer: {} }, settings: { fix: { changes: ['x'] } } }).fix, 2);
});

// G2 round 1 L2 (#1592 row 14): the summary's questions are printed numbered, so a letter after the
// question's own number as printed (1A, 1 A, 1. A) answers it, as the setup step cards read it; anything
// else, and every hostile shape, is refused.
test('the summary questions take what they show: 1. A, 2. b and 2.A pick their question; other numbers, doubled answers and hostile shapes are refused', () => {
  const both = { update: true, fix: true };
  for (const [said, expected] of [['1. A', { update: 'yes' }], ['2. b', { fix: 'no' }], ['2.A', { fix: 'yes' }], ['1 a', { update: 'yes' }], ['2A.', { fix: 'yes' }], ['1. B, no', { update: 'no' }]]) {
    assert.deepEqual(summary.parseChange(said, both), expected, said);
  }
  assert.deepEqual(summary.parseChange('1. A', { fix: true }), { fix: 'yes' });
  const accepts = options => text => { try { summary.parseChange(text, options); return true; } catch (error) { if (error instanceof journey.AnswerError) return false; throw error; } };
  const cp = (...points) => String.fromCodePoint(...points);
  assert.throws(() => summary.parseChange('2. A', { update: true }), journey.AnswerError, 'with one question open, 2 names no question');
  const near = ['3. A', '0A', '1. C', '1..A', '1.:A', '11. A', '1. A 2. B', '1A 1A', '1A, actually 2A', 'A A', 'a'.repeat(201)];
  const shaped = ['1. A', '2A', 'A', 'turn off governance', 'task auto-merge on'].flatMap(word => [
    ...hostile.variants(`${word}\nno`).map(item => ({ id: `${word}|${item.id}`, text: item.text })),
    { id: `${word}|zwsp`, text: `${word}${cp(0x200b)}` }, { id: `${word}|zwsp-inside`, text: word.replace(' ', cp(0x200b)) }, { id: `${word}|nbsp-x`, text: `${word}${cp(0xa0)}x` },
    { id: `${word}|tab`, text: word.replace(' ', '\t') }, { id: `${word}|cyrillic`, text: word.replace(/[Aa]/, cp(0x410)) },
  ]).filter(item => item.text !== item.id.split('|')[0]);
  for (const options of [both, { fix: true }, { update: true }]) {
    hostile.expectDefaultDeny(assert, accepts(options), [...hostile.cases(hostile.FAMILIES, ['text', 'shell']), ...shaped, ...near.map(text => ({ id: text.slice(0, 20), text }))]);
  }
});

// SQAG as GitHub showed it on 28 Nov: a programme file from an older Toolkit with no required checks,
// no all-branch force-push ruleset, and squash and rebase allowed. Red on main: neither row was read.
test('with no required checks in the programme file, the merge-method drift still shows and waits for the programme file update; the missing ruleset is question 2', async t => {
  const ctx = fixture(t, { quiet: true, minToolkit: '3.137.0', requiredChecks: [], commitFiles: { '.github/workflows/plain-text.yml': PLAIN_TEXT, '.github/dependabot.yml': DEPENDABOT } });
  const github = fakeGitHub(ctx, { noForcePush: false });
  ctx.cli = { ...ctx.cli, switchTransport: { openProgrammeUpdate: () => null } };
  const shown = await run(ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  assert.equal(rowOf(shown.out, 'Branch protection and rulesets'), '| 1.5 | Branch protection and rulesets | Set up with governance, as the visibility allows | OUT OF DATE - Drift: 1 item; Waiting for the programme file: 1 item, listed below | A. UPDATE | - |');
  assert.ok(shown.out.includes('\n**Branch protection and rulesets:**\n- Drift: no ruleset blocks force pushes\n- Waiting for the programme file: default-branch protection: main allows merge, squash, rebase (repository settings); only merge commits are allowed. Toolkit\'s ruleset fixes this once the programme file lists required checks (the programme file update adds them); then refresh governance offers it\n'), shown.out);
  assert.match(shown.out, /^1\. \*\*Question: Bring the programme file up to date\?\*\*$/m);
  assert.match(shown.out, /^2\. \*\*Question: Fix the drifted GitHub settings\?\*\*\n {3}- \*\*A\. Yes \(recommended\):\*\* Toolkit adds the "Toolkit: no force pushes" ruleset \(every branch but Dependabot's own, no bypass\), then reads each one back\. Nothing else changes\.$/m);
  assert.ok(shown.out.split('\n').includes('- **GitHub settings:** They have drifted from what governance needs, as the table shows, and one yes fixes them the way a turn-on sets them up. Answer question 2 below.'));
  assert.deepEqual(github.writes, []);
});

// Owner UAT, 4 December: question 1 added the protected default-branch ruleset while the Security
// settings row listed the same protection as change by hand. A step Toolkit can make is named once, as
// its question: what waits only on that protection is drift the same yes fixes (the finish writes the
// ruleset, then reads the security settings again and turns on allow auto-merge), and the yes names
// that effect. Where the ruleset is not in the yes, the protection stays the owner's step. Red before:
// "Waiting for you: change by hand: the default branch is not protected ...", ruleset offered or not.
test('the Security settings row never lists by hand what the same yes fixes by adding Toolkit\'s ruleset', () => {
  const security = require(path.join(scripts, 'toolkit-governance-security.cjs'));
  const noAutoMerge = 'the repository does not allow auto-merge';
  const unprotected = 'the default branch is not protected the way auto-merge needs';
  const ok = { status: 'ok', details: [] };
  const offered = { status: 'drift', reason: null, toolkit_ruleset: null, checks: {
    P1: { status: 'drift', details: ['"validate" is in the binding but not required'], missing: ['validate'], extra: [] },
    P2: ok, P3: { ...ok, missing: [] }, P4: ok, P5: ok, P6: ok,
  } };
  const notOffered = { ...offered, checks: { ...offered.checks, P1: { status: 'drift', details: ['"lint" is required but not in the binding'], missing: [], extra: ['lint'] } } };
  const securityResult = { status: 'drift', fixes: { alerts: false, security_updates: false, secret_scanning: false, code_scanning: false, private_reporting: false, allow_auto_merge: false, delete_branch_on_merge: false },
    files: { dependabot: false, workflow: false }, checks: { S7: { status: 'drift', details: [noAutoMerge, unprotected], findings: [] } } };
  // Allow auto-merge is Toolkit's to turn on once protection reads back, never a note by hand (owner
  // decision INT-TK421-1574).
  assert.deepEqual(security.byHandNotes(securityResult), [unprotected], 'the words dependencySecurity writes');
  for (const [name, protectionResult, details, effect] of [
    ['the yes adds Toolkit\'s ruleset', offered, [`Drift: ${noAutoMerge}`, `Drift: ${unprotected}`], true],
    // Where protection is the owner's step by hand, auto-merge waits on that one step and Toolkit then
    // turns allow auto-merge on: never two more by-hand lines (INT-TK421-1574).
    ['the ruleset is not offered', notOffered, ['Waiting for you: dependency auto-merge waits until default-branch protection is set (its step is above), then Toolkit turns on allow auto-merge'], false],
  ]) {
    const rows = summary.settingsRows({ rulesetResult: { status: 'present' }, keepState: null, protectionResult, securityResult });
    assert.deepEqual(rows.details.security, details, name);
    const changes = rows.fix?.changes || [];
    assert.equal(changes.some(change => change.startsWith('turns on allow auto-merge once the default-branch protection reads back')), effect, `${name}: the yes names allow auto-merge only when it turns it on`);
  }
});

// G2 round 1 (g2-1546-s4) L1, kept as a test: dependency auto-merge waiting on protection names the
// real cause. Red before (b12c3cd): "Waiting for you: ... until default-branch protection is in place"
// on GitHub Free (where it never can be), with protection unread (nothing is the owner's) and with
// protection on but checked against required checks that changed since.
test('dependency auto-merge waiting on protection names why: GitHub Free, protection unread, or required checks that changed', () => {
  const security = require(path.join(scripts, 'toolkit-governance-security.cjs'));
  const [noAutoMerge, unprotected] = security.PROTECTION_WAITS;
  const fixesOff = { alerts: false, security_updates: false, secret_scanning: false, code_scanning: false, private_reporting: false, allow_auto_merge: false, delete_branch_on_merge: false };
  const sec = details => ({ status: 'drift', fixes: fixesOff, files: { dependabot: false, workflow: false }, checks: { S7: { status: 'drift', details, findings: [] } } });
  const unread = { status: 'drift', reason: null, toolkit_ruleset: null, checks: { P1: { status: 'unverified', details: ['forbidden'] } } };
  for (const [name, reads, expected] of [
    ['GitHub Free', { rulesetResult: { status: 'not-enforceable' }, protectionResult: { status: 'not-enforceable' }, securityResult: sec([noAutoMerge, unprotected]) },
      ['On: the free dependency and security settings', 'Not available on GitHub Free: dependency auto-merge, which needs default-branch protection']],
    ['protection unread', { rulesetResult: { status: 'present' }, protectionResult: unread, securityResult: sec([noAutoMerge]) },
      ['Not checked here yet: dependency auto-merge, which waits on default-branch protection']],
    ['required checks changed', { rulesetResult: { status: 'present' }, protectionResult: { status: 'conformant', checks: {} }, securityResult: sec([noAutoMerge]) },
      [`Not checked here yet: dependency auto-merge (${security.CHECKS_CHANGED})`]],
  ]) {
    const rows = summary.settingsRows({ keepState: null, ...reads });
    assert.deepEqual(rows.details.security, expected, name);
    assert.doesNotMatch(rows.security, /Waiting for you/, `${name}: nothing here is the owner's`);
    assert.equal(rows.fix, null, `${name}: nothing to ask`);
  }
});

// G2 round 1 (g2-1546-s4) L2's family: where GitHub was not read, the security row names the same one
// route as the session note and the governance check. Red before (b12c3cd): "the agent runs toolkit
// governance security", a second route that fixes nothing held for the controller's fix.
test('security drift from the background check names refresh governance, never a second route', () => {
  const rows = summary.finishRows(null, ['SECURITY_AUTO_MERGE']);
  assert.equal(rows.security, 'Drift found (1); refresh governance shows it once it can read GitHub');
  assert.doesNotMatch(rows.security, /governance security/);
});

// PR 1889 G2 round 2 L3: protection drift from the background check, with GitHub not read, promised a
// fix refresh governance does not offer where protection waits on the owner or the controller. Red
// before: "refresh governance offers the fix once it can read GitHub". Now it says what the security
// row says: refresh governance shows it.
test('protection drift from the background check promises no fix, only that refresh governance shows it', () => {
  const rows = summary.finishRows(null, ['PROTECTION_REQUIRED_CHECKS', 'RULESET_NO_FORCE_PUSH']);
  assert.equal(rows.protection, 'Drift found (2); refresh governance shows it once it can read GitHub');
  assert.doesNotMatch(rows.protection, /offers/);
});

// Owner UAT, 4 December: after the owner answered question 1, the reply said only "Prepared <url>"
// and the agent stopped, so the settings question and the merge went unsaid. The reply restates every
// step still left (a question still open is asked by the summary, with its own ticket), and the
// prepared update goes to its merge summary and Toolkit's merge card in the same chat once its checks
// pass. Red before: no "Still left" and an Agents line that stops.
test('the reply after an answer restates every step still left, and the update it prepared goes to its merge card', async t => {
  const ctx = fixture(t, { quiet: true, minToolkit: '3.137.0', requiredChecks: [], commitFiles: { '.github/workflows/plain-text.yml': PLAIN_TEXT, '.github/dependabot.yml': DEPENDABOT } });
  const github = fakeGitHub(ctx, { noForcePush: false });
  const url = `https://github.com/${SLUG}/pull/31`;
  ctx.cli = { ...ctx.cli, switchTransport: { openProgrammeUpdate: () => null, publishProgrammeUpdate: () => ({ number: 31, url, head: 'b'.repeat(40) }) } };
  const shown = await run(ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  assert.match(shown.out, /^2\. \*\*Question: Fix the drifted GitHub settings\?\*\*$/m, 'two questions open');
  const yes = await reply(ctx, '1A');
  assert.equal(yes.code, 0, yes.err);
  const lines = yes.out.split('\n');
  const left = lines.indexOf('**Still left:**');
  assert.ok(left > 0 && lines[0].startsWith(`Prepared ${url}: `), yes.out);
  assert.ok(lines.slice(left).includes(`- **Programme file:** An update waits in ${url}: its checks run first, then Toolkit's merge card asks you here.`), yes.out);
  assert.ok(lines.slice(left).includes('- **GitHub settings:** They have drifted from what governance needs, as the table shows, and one yes fixes them the way a turn-on sets them up. Say toolkit governance, and the summary asks it.'), yes.out);
  assert.doesNotMatch(yes.out, /Answer question \d below|Question:/, 'no question here: the summary asks it, with its own ticket');
  agentsLast(yes.out);
  assert.match(yes.out.trim().split(/\n\s*\n/).at(-1), /gh pr checks 31 --watch --interval 30\)[^\n]* post its merge summary, merge it with gh pr merge 31 --merge [^\n]*If their next own message comes back with a Toolkit ticket, send it as that ticket says\.$/);
  assert.deepEqual(github.writes, [], 'question 1 writes nothing on GitHub settings');
  // A no restates what is left too, without the question it declined.
  const again = fixture(t, { quiet: true, minToolkit: '3.137.0', requiredChecks: [], commitFiles: { '.github/workflows/plain-text.yml': PLAIN_TEXT, '.github/dependabot.yml': DEPENDABOT } });
  fakeGitHub(again, { noForcePush: false });
  again.cli = { ...again.cli, switchTransport: { openProgrammeUpdate: () => null } };
  assert.equal((await run(again, ['setup'])).code, 0);
  const no = await reply(again, '1B');
  assert.equal(no.code, 0, no.err);
  assert.ok(no.out.split('\n').includes('**Still left:**'), no.out);
  assert.doesNotMatch(no.out, /\*\*Programme file:\*\*/, 'the declined question is not restated');
  assert.ok(no.out.includes('- **GitHub settings:** '), no.out);
  assert.match(no.out.trim().split(/\n\s*\n/).at(-1), /^Agents: [^\n]*then stop\./, 'nothing to merge: the agent stops');
});

test('drift Toolkit\'s ruleset cannot fix waits for the owner by hand, and is never offered', () => {
  const branch = { status: 'drift', reason: null, toolkit_ruleset: null, checks: {
    P1: { status: 'drift', details: ['"lint" is required but not in the binding'], missing: [], extra: ['lint'] },
    P2: { status: 'ok', details: [] }, P3: { status: 'ok', details: [], missing: [] }, P4: { status: 'ok', details: [] }, P5: { status: 'ok', details: [] }, P6: { status: 'ok', details: [] },
  } };
  const rows = summary.settingsRows({ rulesetResult: { status: 'present' }, keepState: null, protectionResult: branch, securityResult: { status: 'conformant', fixes: {}, checks: {} } });
  assert.equal(rows.protection, 'On: 1 item; Waiting for you: 1 item, listed below');
  // What only the owner can change says where on GitHub, never a command.
  assert.deepEqual(rows.details.protection, ['On: the no-force-push ruleset', 'Waiting for you: default-branch protection, change by hand: "lint" is required but not in the binding', summary.WHERE.protection]);
  assert.match(summary.WHERE.protection, /^Where on GitHub: the repository's Settings, then Rules, then Rulesets/);
  assert.equal(rows.fix, null);
  // Settings in step, but a workflow the check cannot confirm: checked by hand, never offered.
  const unsure = { status: 'unverified', reason: null, toolkit_ruleset: null, checks: { ...branch.checks, P1: { status: 'ok', details: [], missing: [], extra: [] }, P4: { status: 'unverified', details: ['"plain-text" job has a needs list'], findings: [{ kind: 'job-unclear', check: 'plain-text', file: '.github/workflows/ci.yml', unverified: true, detail: '"plain-text" job has a needs list' }] } } };
  const checked = summary.settingsRows({ rulesetResult: { status: 'present' }, keepState: null, protectionResult: unsure, securityResult: { status: 'conformant', fixes: {}, checks: {} } });
  assert.deepEqual([checked.protection, checked.details.protection, checked.fix], ['On: 1 item; For your controller: 1 item, listed below', ['On: the no-force-push ruleset', 'Your controller fixes this in a pull request: "plain-text" job has a needs list.'], null]);
  // What the controller is handed is what the summary files as its task, and only the text names the task.
  assert.deepEqual(checked.controller, unsure.checks.P4.findings);
  const named = summary.withTasks(checked, [{ note: '"plain-text" job has a needs list', task: { state: 'open', number: 7, parent: 1 } }]);
  assert.deepEqual(named.details.protection, ['On: the no-force-push ruleset', 'Your controller fixes this in a pull request: "plain-text" job has a needs list. Already filed as #7, still open.']);
  assert.deepEqual([named.protection, checked.details.protection[1]], [checked.protection, 'Your controller fixes this in a pull request: "plain-text" job has a needs list.'], 'the rows themselves are left as they were');
  // GitHub Free (private): every part not enforceable.
  const free = summary.settingsRows({ rulesetResult: { status: 'not-enforceable' }, keepState: null, protectionResult: { status: 'not-enforceable', checks: {} }, securityResult: { status: 'conformant', fixes: {}, checks: {} } });
  assert.deepEqual([free.protection, free.free], ['Not available on GitHub Free (private)', true]);
});

// SQAG's protection cell held about 12 clauses (owner UAT, 28 Nov): each cell is a state with its
// count, and the clauses are a short list under the table, with where on GitHub to change them.
test('a part with many findings keeps a short cell, and lists each finding under the table with where to change it, never a command', () => {
  const branch = { status: 'drift', reason: null, toolkit_ruleset: null, checks: {
    P1: { status: 'drift', details: ['"Quote Basis click budget" is in the binding but not required'], missing: ['Quote Basis click budget'], extra: [] },
    P2: { status: 'ok', details: [] },
    P3: { status: 'unverified', details: ['no readable workflow job is named "Quote Basis click budget"', '.github/workflows/ci.yml: it is outside the YAML subset this check follows'], missing: ['Quote Basis click budget'], findings: [
      { kind: 'no-producer', check: 'Quote Basis click budget', file: null, unverified: true, detail: 'no readable workflow job is named "Quote Basis click budget"' },
      { kind: 'workflow-unreadable', check: null, file: '.github/workflows/ci.yml', unverified: true, detail: '.github/workflows/ci.yml: it is outside the YAML subset this check follows' }] },
    P4: { status: 'unverified', details: ['.github/workflows/ci.yml: it is outside the YAML subset this check follows'], findings: [
      { kind: 'workflow-unreadable', check: null, file: '.github/workflows/ci.yml', unverified: true, detail: '.github/workflows/ci.yml: it is outside the YAML subset this check follows' }] },
    P5: { status: 'drift', details: ['main allows merge, squash, rebase (rulesets); only merge commits are allowed'] },
    P6: { status: 'drift', details: ['main does not require branches to be up to date before merging'] },
  } };
  const security = { status: 'drift', fixes: {}, checks: { S4: { status: 'drift', details: ['secret scanning is off'] } } };
  const settings = summary.settingsRows({ rulesetResult: { status: 'missing' }, keepState: null, protectionResult: branch, securityResult: security });
  // The workflow file the checks could not read is the controller's, said once (P3 and P4 both name it);
  // "Quote Basis click budget" waits for that fix, never a by-hand step (G2 round 1, L1).
  // Why Toolkit's ruleset waits is a note, not counted as the owner's (G2 of PR 1582 round 2, L2).
  assert.equal(settings.protection, 'Drift: 1 item; Waiting for you: 2 items; For your controller: 2 items, listed below');
  assert.equal(settings.security, 'Waiting for you: 1 item, listed below');
  assert.deepEqual(settings.controller.map(finding => finding.kind), ['no-producer', 'workflow-unreadable'], 'each weakness to file once, as it is listed');
  const text = summary.renderSummary({ repository: SLUG, defaultBranch: 'main', store: null, parents: [], task: {}, requiredChecks: ['Quote Basis click budget'], settings, files: null, permissions: {}, app: null, copies: null, stale: null });
  // Every cell stays short; a settings cell, which can hold three counts, is only counts: each part a
  // label and its count, never a clause.
  for (const line of tableOf(text)) {
    const state = cellsOf(line)[2];
    if (/\| (?:Branch protection|Security settings)/.test(line)) assert.match(state, /^OUT OF DATE - (?:(?:On|Drift|Waiting for you|For your controller|Not available on GitHub Free|Not checked here yet): \d+ items?(?:; |, listed below$))+$/, `a short cell: ${line}`);
    else assert.ok(state.length <= 60, `a short cell: ${line}`);
  }
  // What is the owner's to change comes last, with where; the rest stays right under the table.
  const notes = text.slice(text.indexOf('**Branch protection and rulesets:**'), text.indexOf('**Still outdated'));
  const theirs = text.slice(text.lastIndexOf('**Branch protection and rulesets:**'), text.indexOf('**Next:'));
  assert.doesNotMatch(notes, /Waiting for you|Where on GitHub/);
  assert.doesNotMatch(theirs, /Your controller fixes/);
  const listed = `${notes}${theirs}`;
  assert.equal(listed.split('\n').filter(line => line.startsWith('- ')).length, (1 + 3 + 2 + 1) + (1 + 1), 'every finding and each where line, one per line');
  assert.doesNotMatch(listed, /change by hand: "Quote Basis click budget"/, 'an unproduced check is never a by-hand step');
  assert.equal(listed.split('it is outside the YAML subset').length - 1, 1, 'the unread workflow file is named once');
  assert.match(listed, /^- Your controller fixes this in a pull request: no readable workflow job is named "Quote Basis click budget"\.$/m);
  assert.ok(listed.includes(`- ${summary.WHERE.protection}\n`) && listed.includes(`- ${summary.WHERE.security}\n`), listed);
  assert.match(listed, /^- Waiting for you: default-branch protection, change by hand: main does not require branches to be up to date before merging$/m);
  assert.doesNotMatch(text, /migrate|own terminal|```|node /, 'no command for the owner to run');
});

// SQAG, 28 Nov: the programme file update merged (min_toolkit and checks), then a second one came for
// personal-data once Toolkit's refresh pull request landed its guard. One refresh offers one.
const PERSONAL_DATA = 'name: personal-data\non: [pull_request]\njobs:\n  personal-data:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok\n';
test('while Toolkit\'s refresh pull request adds a check of its own, the programme file update waits for it, then one pull request covers that check too', async t => {
  const refreshUrl = `https://github.com/${SLUG}/pull/40`;
  const pending = fixture(t, { quiet: true, minToolkit: '3.137.0', requiredChecks: [], commitFiles: { '.github/workflows/plain-text.yml': PLAIN_TEXT } });
  const published = [];
  pending.cli = { ...QUIET, protectionReader: protectedBy(RULESET_CHECK), switchTransport: {
    openProgrammeUpdate: () => null,
    openRefresh: () => ({ number: 40, url: refreshUrl, checks: ['personal-data', 'plain-text'] }),
    publishProgrammeUpdate: (...args) => { published.push(args); return { number: 41, url: `https://github.com/${SLUG}/pull/41`, head: 'b'.repeat(40) }; },
  } };
  const waiting = await run(pending, ['setup']);
  assert.equal(waiting.code, 0, waiting.err);
  assert.ok(waiting.out.split('\n').includes(`- **Programme file:** It is behind this Toolkit, and Toolkit's refresh pull request ${refreshUrl} adds the personal-data check: its checks run first, then Toolkit's merge card asks you here. Once it has merged, one pull request brings the programme file up to date, with that check included.`), waiting.out);
  assert.match(waiting.out.trim().split(/\n\s*\n/).at(-1), /merge it with gh pr merge 40 --merge /, 'the refresh pull request it named goes to its merge card');
  assert.doesNotMatch(waiting.out, /Question: Bring the programme file/, 'no binding pull request is offered while the refresh is pending');
  assert.deepEqual(published, []);
  // After the refresh lands: its guard is on the default branch, so the one update lists its check.
  const landed = fixture(t, { quiet: true, minToolkit: '3.137.0', requiredChecks: [], commitFiles: { '.github/workflows/plain-text.yml': PLAIN_TEXT, '.github/workflows/personal-data-guard.yml': PERSONAL_DATA } });
  landed.cli = { ...pending.cli, switchTransport: { ...pending.cli.switchTransport, openRefresh: () => null } };
  const offered = await run(landed, ['setup']);
  assert.match(offered.out, /^1\. \*\*Question: Bring the programme file up to date\?\*\*$/m);
  assert.ok(offered.out.includes(`adds "${RULESET_CHECK}", "personal-data" and "plain-text" to the required checks`), offered.out);
  // A refresh that adds only a check the update already lists holds nothing.
  const same = fixture(t, { quiet: true, minToolkit: '3.137.0', requiredChecks: [], commitFiles: { '.github/workflows/plain-text.yml': PLAIN_TEXT } });
  same.cli = { ...pending.cli, switchTransport: { ...pending.cli.switchTransport, openRefresh: () => ({ number: 40, url: refreshUrl, checks: ['plain-text'] }) } };
  assert.match((await run(same, ['setup'])).out, /^1\. \*\*Question: Bring the programme file up to date\?\*\*$/m);
});

// Owner decision INT-TK421-1398, the SQAG shape: the repository's own ruleset allows merge, squash and
// rebase, does not require up-to-date branches and does not require plain-text. One yes covers
// Toolkit's ruleset and the exact change to the own ruleset; a no writes nothing.
const CI = 'name: CI\non: [pull_request]\njobs:\n  validate:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok\n';
// One GitHub repository with the repository's own ruleset "protect-main" (on the default branch), read
// and written through Toolkit's own ruleset writer, and Toolkit's ruleset once written.
// `ci` is the repository's own workflow file; `noForcePush` false starts with no no-force-push
// ruleset, which the yes then adds.
function ownRulesetGitHub(t, { requiredChecks, ci = CI, noForcePush = true, dependencyUpdates = null, files = {}, ownRules = OWN_SQAG_RULES() }) {
  const commitFiles = Object.fromEntries(Object.entries({ ...COPIES_MERGED, '.github/workflows/plain-text.yml': PLAIN_TEXT, '.github/workflows/ci.yml': ci, '.github/dependabot.yml': DEPENDABOT, ...files }).filter(([, text]) => text !== null));
  const ctx = fixture(t, { quiet: true, requiredChecks, dependencyUpdates, commitFiles });
  const binding = { status: 'ok', text: fs.readFileSync(path.join(ctx.repo, '.github', 'toolkit-programme.json'), 'utf8') };
  const own = { id: 7, name: 'protect-main', target: 'branch', source_type: 'Repository', enforcement: 'active', bypass_actors: [], conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } }, rules: ownRules };
  const github = { toolkit: null, writes: [], noForcePush };
  const spawn = (command, args, options) => {
    if (args.includes('PUT')) { github.writes.push(['own ruleset', args[3], JSON.parse(options.input)]); own.rules = JSON.parse(options.input).rules; }
    return { status: 0, stdout: JSON.stringify(own) };
  };
  const { ghOwnRulesetWriter } = require(path.join(scripts, 'toolkit-governance-protection.cjs'));
  ctx.cli = {
    ...QUIET,
    rulesetReader: () => ({ ok: true, rulesets: github.noForcePush ? [NO_FORCE_PUSH] : [] }),
    protectionReader: () => ({ ok: true, default_branch: 'main', repository: { allow_merge_commit: true, allow_squash_merge: true, allow_rebase_merge: true },
      rules: [...own.rules.map(rule => ({ ...rule, ruleset_id: 7 })), ...(github.toolkit ? github.toolkit.rules.map(rule => ({ ...rule, ruleset_id: 99 })) : [])],
      classic: null, toolkit_ruleset: github.toolkit ? { id: 99 } : null,
      rulesets: [...(github.noForcePush ? [{ id: 5, name: NO_FORCE_PUSH.name, source_type: 'Repository' }] : []), { id: 7, name: 'protect-main', source_type: 'Repository', branches: { include: ['~DEFAULT_BRANCH'], exclude: [] } }, ...(github.toolkit ? [{ id: 99, name: protectionRulesetBody([]).name, source_type: 'Repository' }] : [])] }),
    securityReader: () => ({ ok: true, ...SETTINGS_ON, binding }),
    rulesetCreator: () => { if (github.noForcePush) throw new Error('not expected'); github.writes.push(['no-force-push ruleset']); github.noForcePush = true; return { ok: true }; },
    protectionWriter: (slug, checks, existing) => { github.writes.push(['toolkit ruleset', checks, existing]); github.toolkit = protectionRulesetBody(checks); return { ok: true, id: 99 }; },
    ownRulesetWriter: (slug, entry) => ghOwnRulesetWriter(slug, entry, { spawn }),
    securityWriter: () => { throw new Error('not expected'); },
    securityFileWriter: () => [],
  };
  return { ctx, own, github };
}
const OWN_WORDS = 'changes the repository\'s own ruleset "protect-main" (it covers the default branch): merge methods from merge, squash, rebase to merge commits only; branches up to date before merging from not required to required';

test('a repository\'s own ruleset that allows squash and rebase gets its exact change in the one offer; a no writes nothing, a yes writes it and reads it back', async t => {
  const { ctx, own, github } = ownRulesetGitHub(t, { requiredChecks: ['plain-text', 'validate'] });
  const shown = await run(ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  assert.equal(shown.out.split('\n')[0], '**Governance: on, not ready: 1 step left.**', 'one offer');
  // Toolkit's ruleset is written only where the own change leaves it needed (G2 of PR 1580 round 2, L8).
  assert.ok(shown.out.includes(`   - **A. Yes (recommended):** Toolkit ${OWN_WORDS} and adds the "Toolkit: protected default branch" ruleset on the default branch where still needed after the change to the repository's own ruleset (`), shown.out);
  assert.deepEqual(github.writes, [], 'nothing before the yes');
  const no = await reply(ctx, '1B');
  assert.equal(no.code, 0, no.err);
  assert.deepEqual(github.writes, [], 'a no writes nothing');
  const yes = await reply(ctx, '1A');
  assert.equal(yes.code, 0, yes.err);
  assert.deepEqual(github.writes.map(entry => entry[0]), ['own ruleset', 'toolkit ruleset'], 'the own ruleset change, then Toolkit\'s ruleset, nothing else');
  assert.deepEqual(own.rules[0].parameters.allowed_merge_methods, ['merge']);
  assert.equal(own.rules[1].parameters.strict_required_status_checks_policy, true);
  assert.deepEqual(own.rules[1].parameters.required_status_checks, [{ context: 'validate', integration_id: 15368 }], 'its required checks stay as they were');
  assert.match(yes.out, /^\*\*Changed and read back:\*\*\n- The repository's own ruleset "protect-main", changed\n- The "Toolkit: protected default branch" ruleset on the default branch, added\n\nStatus now: /m);
  assert.doesNotMatch(yes.out, /^- toolkit-test-fixture\/card:/m, 'no step log');
  assert.doesNotMatch(yes.out, /by hand/, 'nothing the yes changed is left to change by hand');
  const after = await run(ctx, ['setup']);
  assert.equal(rowOf(after.out, 'Branch protection and rulesets'), '| 1.5 | Branch protection and rulesets | Set up with governance, as the visibility allows | ON | A. CURRENT | - |');
  assert.equal(after.out.split('\n')[0], '**Governance: on and ready.**');
});

// G2 round 1 (probe A): where Toolkit's ruleset is not offered (a programme file check no job produces),
// the yes changes only the own ruleset. Red at 9f75922: its result first said "change by hand (Toolkit
// edits only its own ruleset)" for the merge methods and up-to-date branches the same yes then changed.
test('where Toolkit\'s ruleset is not offered, the yes to the own ruleset change never lists what it changes as by hand', async t => {
  const { ctx, own, github } = ownRulesetGitHub(t, { requiredChecks: ['ghost-check', 'plain-text', 'validate'] });
  const shown = await run(ctx, ['setup']);
  assert.ok(shown.out.includes(`   - **A. Yes (recommended):** Toolkit ${OWN_WORDS} and ${summary.FILES_TASKS}, then reads each one back. Nothing else changes.`), shown.out);
  const listed = shown.out.slice(shown.out.indexOf('**Branch protection and rulesets:**'));
  assert.match(listed, /^- Drift: main allows merge, squash, rebase \(rulesets\); only merge commits are allowed$/m, 'what the yes fixes is drift, not by hand');
  // Why Toolkit's ruleset waits is a note, not a step counted as the owner's (G2 of PR 1582 round 2, L2).
  assert.match(listed, /^- Held for your controller's fix: default-branch protection: Toolkit's ruleset is not offered while no workflow job produces "ghost-check", since requiring it would block every merge$/m);
  assert.doesNotMatch(listed, /Waiting for you: default-branch protection: waits/);
  assert.match(rowOf(shown.out, 'Branch protection and rulesets'), /; Waiting for you: 1 item;/, "only the by-hand setting counts as the owner's");
  assert.doesNotMatch(listed, /change by hand: main|workflow \(drift, fix by hand\)|by hand: Toolkit's ruleset/, 'one plain thing per line');
  const yes = await reply(ctx, '1A');
  assert.equal(yes.code, 0, yes.err);
  assert.deepEqual(github.writes.map(entry => entry[0]), ['own ruleset'], 'only the own ruleset');
  assert.deepEqual([own.rules[0].parameters.allowed_merge_methods, own.rules[1].parameters.strict_required_status_checks_policy], [['merge'], true]);
  assert.doesNotMatch(yes.out, /Toolkit edits only its own ruleset|change by hand:?\s*(?:\n\s*- )?main (?:allows|does not require)/, 'never told to change by hand what the yes changed');
  assert.doesNotMatch(yes.out, /main allows merge, squash, rebase|main does not require branches/, 'the changed settings are not listed as left');
  assert.match(yes.out, /ghost-check/, 'what is truly left is still named');
});

// PR 1584 G2 L5 and L8: protection waits only for the controller's workflow fix (a programme file check
// no job produces), and dependency auto-merge (S7) has the real "is not Toolkit's file" line for a
// workflow at Toolkit's path beside the unprotected branch. Before the yes and after it, through the real
// finish, both waits are the controller's, never "Waiting for you" or "change by hand". Red before: the
// summary listed the protection line to change by hand, and the finish counted the controller's
// protection wait as the owner's, so it handed S7's line to the owner by hand too.
test('with protection waiting only for the controller\'s fix, dependency auto-merge waits for the controller before and after the yes', async t => {
  const { WORKFLOW_REL } = require(path.join(scripts, 'toolkit-governance-security.cjs'));
  const { ctx, github } = ownRulesetGitHub(t, { requiredChecks: ['ghost-check', 'plain-text', 'validate'], dependencyUpdates: { auto_merge: 'patch-minor', github_actions: 'owner' }, ownRules: OWN_SQAG_RULES().map(rule => (rule.type === 'required_status_checks' ? { ...rule, parameters: { ...rule.parameters, required_status_checks: ['plain-text', 'validate'].map(context => ({ context, integration_id: 15368 })) } } : rule)),
    files: { [WORKFLOW_REL]: 'name: Our own auto-merge\non: pull_request\njobs:\n  merge:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ours\n' } });
  const foreign = `${WORKFLOW_REL} is not Toolkit's file`;
  const shown = await run(ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  const listed = shown.out.slice(shown.out.indexOf('**Branch protection and rulesets:**'), shown.out.indexOf('\nAgents:'));
  assert.ok(listed.includes(`\n- Your controller fixes this in a pull request: ${foreign}.`), listed);
  assert.match(listed, /^- Held for your controller's fix: dependency auto-merge: the default branch is not protected the way auto-merge needs; it waits until your controller's workflow fix above has landed$/m);
  assert.doesNotMatch(listed, /Waiting for you: change by hand: the default branch is not protected/);
  assert.doesNotMatch(rowOf(shown.out, 'Security settings') || '', /Waiting for you/);
  const yes = await reply(ctx, '1A');
  assert.equal(yes.code, 0, yes.err);
  assert.deepEqual(github.writes.map(entry => entry[0]), ['own ruleset'], 'Toolkit\'s ruleset is not offered while no job produces ghost-check');
  const out = yes.out.slice(0, yes.out.indexOf('\nAgents:'));
  assert.match(out, /^- Held for your controller's fix, default-branch protection: it waits until your controller's workflow fix above has landed, since requiring "ghost-check"/m, out);
  assert.match(out, /^- Held for your controller's fix, some dependency and security settings: dependency auto-merge waits until your controller's workflow fix above has landed\.$/m, out);
  assert.doesNotMatch(out, /Waiting for you|change by hand/, 'nothing here is the owner\'s by hand');
});

// G-4f and G-4g, the SQAG final run (28 November 2026): the yes changed SQAG's own ruleset and added
// Toolkit's two rulesets, and its required job "Quote Basis click budget" waits for other jobs without
// `if: always()`. The result was about 20 raw lines with that CI line three times, told to the owner as
// "change by hand". Now: what changed, each once and read back; the CI line once, for the controller;
// then the table; no step log. Red on main: the raw log lines and the by-hand CI line.
test('the summary hands a skippable required CI job to the repository\'s controller, never to the owner by hand', async t => {
  const { ctx } = ownRulesetGitHub(t, { requiredChecks: ['plain-text', 'validate'], ci: CI_SKIPPABLE, noForcePush: false });
  const shown = await run(ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  const listed = shown.out.slice(shown.out.indexOf('**Branch protection and rulesets:**'));
  assert.ok(listed.includes(`\n- Your controller fixes this in a pull request: ${CI_LINE}. Not filed as a task (this run does not write to GitHub); your controller files it.\n`), listed);
  assert.equal(rowOf(shown.out, 'Branch protection and rulesets'), '| 1.5 | Branch protection and rulesets | Set up with governance, as the visibility allows | OUT OF DATE - Drift: 4 items; For your controller: 1 item, listed below | A. UPDATE | - |');
  assert.doesNotMatch(shown.out, /check the workflow by hand/, 'a workflow file is the controller\'s, not the owner\'s');
});

test('after the yes, the SQAG shape shows each change once, hands the CI job to the controller once, then the settings in one line, with no step log', async t => {
  const { ctx, github } = ownRulesetGitHub(t, { requiredChecks: ['plain-text', 'validate'], ci: CI_SKIPPABLE, noForcePush: false });
  // The CI weakness is filed as the controller's child task under the programme parent (#1), once
  // (owner decision INT-TK421-1399).
  const issues = [];
  const { WeaknessTasks } = require(path.join(scripts, 'toolkit-governance-weakness.cjs'));
  ctx.cli = { ...ctx.cli, weaknessTasks: new WeaknessTasks({ request: (method, endpoint, input) => {
    if (method === 'GET') return { ok: true, value: issues.filter(issue => issue.state === 'open') };
    if (endpoint === `repos/${SLUG}/issues`) { issues.push({ number: 41, id: 4100, state: 'open', ...input }); return { ok: true, value: { number: 41, id: 4100 } }; }
    if (endpoint === `repos/${SLUG}/issues/1/sub_issues`) { issues.find(issue => issue.id === input.sub_issue_id).parent = 1; return { ok: true, value: {} }; }
    return { ok: false, reason: 'gh-request-failed' };
  } }) };
  const shown = await run(ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  assert.ok(shown.out.includes(`\n- Your controller fixes this in a pull request: ${CI_LINE}. Filed as #41 under #1.\n`), shown.out);
  const yes = await reply(ctx, '1A');
  assert.deepEqual(issues.map(issue => [issue.number, issue.parent, issue.title]), [[41, 1, 'CI: Required check "validate" can be skipped and still count as passed (.github/workflows/ci.yml)']]);
  assert.equal(yes.code, 0, yes.err);
  assert.deepEqual(github.writes.map(entry => entry[0]), ['no-force-push ruleset', 'own ruleset', 'toolkit ruleset']);
  const out = yes.out.slice(0, yes.out.indexOf('\nAgents:'));
  const lines = out.split('\n');
  const at = text => lines.indexOf(text);
  // What changed, each once, read back.
  assert.deepEqual(lines.slice(at('**Changed and read back:**'), at('**Changed and read back:**') + 4), [
    '**Changed and read back:**',
    '- The "Toolkit: no force pushes" ruleset, added',
    '- The repository\'s own ruleset "protect-main", changed',
    '- The "Toolkit: protected default branch" ruleset on the default branch, added',
  ], out);
  // What is left, with who acts: the CI job once, for the controller, naming its file and job.
  assert.deepEqual(lines.slice(at('**Left to do:**'), at('**Left to do:**') + 2), ['**Left to do:**', `- Your controller fixes this in a pull request: ${CI_LINE}. Already filed as #41, still open.`], out);
  assert.equal(out.split('secret-scan without').length - 1, 1, 'the CI line is said once');
  assert.doesNotMatch(out, /by hand|Waiting for you/, 'nothing is left to the owner by hand');
  // Then the settings read again after the writes, in one line (the table is shown once, in the summary).
  const status = lines.findIndex(line => line.startsWith('Status now: '));
  assert.ok(at('**Changed and read back:**') < at('**Left to do:**') && at('**Left to do:**') < status, out);
  assert.match(lines[status], /^Status now: Branch protection and rulesets OUT OF DATE; Security settings (?:ON|OUT OF DATE)\.$/);
  assert.doesNotMatch(out, /^\| What \|/m, 'no second table after the fix');
  assert.doesNotMatch(out, /listed below/);
  // No step log, and no line said twice.
  assert.doesNotMatch(out, /^- toolkit-test-fixture\/card:|These governed GitHub repositories|ruleset covers the default branch|change by hand:/m, 'the raw log stays out');
  const said = lines.filter(line => line.trim() && !/^\|---/.test(line));
  assert.deepEqual(said, [...new Set(said)], 'no line repeats');
});

// Owner decision INT-TK421-1574, the SQAG refresh of 5 December 2026: the default branch was protected
// by the repository's own ruleset except that its required job "validate" waits for another job without
// `if: always()` (P4, the controller's workflow fix), Dependabot auto-merge was on in the programme file,
// Toolkit's auto-merge workflow was current and the repository did not allow auto-merge. Red on main:
// Security settings said "Waiting for you: change by hand" for allow auto-merge and for the protection,
// pointing to "the default-branch protection findings" it never printed, and nothing was asked, so the
// owner's yes was refused. Now both wait for the controller's fix, and once that fix has landed the one
// question turns allow auto-merge on and a plain yes runs it.
const SQAG_OWN_RULES = () => [
  { type: 'pull_request', parameters: { required_approving_review_count: 0, allowed_merge_methods: ['merge'] } },
  { type: 'required_status_checks', parameters: { strict_required_status_checks_policy: true, required_status_checks: ['plain-text', 'validate'].map(context => ({ context, integration_id: 15368 })) } },
];
// `merged` gives the auto-merge workflow the merged commit holds (null for none).
function sqagAutoMergeGitHub(t, { ci, merged = text => text }) {
  const security = require(path.join(scripts, 'toolkit-governance-security.cjs'));
  const workflow = merged(fs.readFileSync(path.join(scripts, '..', '..', security.WORKFLOW_TEMPLATE_REL), 'utf8'));
  const made = ownRulesetGitHub(t, { requiredChecks: ['plain-text', 'validate'], ci, dependencyUpdates: { auto_merge: 'patch-minor', github_actions: 'owner' }, ownRules: SQAG_OWN_RULES(), files: { [security.WORKFLOW_REL]: workflow } });
  const settings = { allow_auto_merge: false };
  const read = made.ctx.cli.securityReader;
  made.ctx.cli = { ...made.ctx.cli,
    securityReader: slug => ({ ...read(slug), ...settings }),
    securityWriter: (slug, plan) => Object.keys(plan).filter(key => plan[key]).map(setting => {
      made.github.writes.push(['security', setting]);
      if (setting === 'allow_auto_merge') settings.allow_auto_merge = true;
      return { setting, ok: setting === 'allow_auto_merge', reason: setting === 'allow_auto_merge' ? null : 'not-expected' };
    }) };
  return { ...made, settings };
}
test('INT-TK421-1574: protection waiting only on the controller\'s CI fix holds allow auto-merge for that fix, never the owner by hand; once it lands a plain yes turns it on', async t => {
  const waiting = sqagAutoMergeGitHub(t, { ci: CI_SKIPPABLE });
  const shown = await run(waiting.ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  const listed = shown.out.slice(shown.out.indexOf('**Security settings:**'), shown.out.indexOf('\nAgents:'));
  assert.ok(listed.includes('\n- Held for your controller\'s fix: dependency auto-merge: the default branch is not protected the way auto-merge needs; it waits until your controller\'s workflow fix above has landed, then Toolkit turns on allow auto-merge\n'), listed);
  assert.doesNotMatch(shown.out, /change by hand|protection findings/, 'nothing here is the owner\'s by hand, and no pointer to findings that are not shown');
  assert.doesNotMatch(rowOf(shown.out, 'Security settings') || '', /Waiting for you/);
  assert.doesNotMatch(shown.out.split('\n')[1] || '', /Security settings/, 'the top lines name no owner step for it');
  assert.doesNotMatch(shown.out, /Question: Fix the drifted GitHub settings/, 'nothing Toolkit can change now, so nothing is asked');
  const refused = await reply(waiting.ctx, 'yes');
  assert.match(refused.out, /^This was not read as a change: "yes"\./m);
  assert.deepEqual(waiting.github.writes, [], 'a yes with nothing asked writes nothing');

  // The controller's fix has landed: protection is conformant, so the one yes turns on allow auto-merge.
  const fixed = sqagAutoMergeGitHub(t, { ci: CI });
  const asked = await run(fixed.ctx, ['setup']);
  assert.equal(asked.code, 0, asked.err);
  assert.equal(rowOf(asked.out, 'Branch protection and rulesets'), '| 1.5 | Branch protection and rulesets | Set up with governance, as the visibility allows | ON | A. CURRENT | - |');
  assert.ok(asked.out.includes('\n**Security settings:**\n- Drift: the repository does not allow auto-merge\n'), asked.out);
  assert.doesNotMatch(asked.out, /change by hand|Where on GitHub/, 'what the yes turns on is never a step by hand');
  assert.match(asked.out, /^1\. \*\*Question: Fix the drifted GitHub settings\?\*\*\n {3}- \*\*A\. Yes \(recommended\):\*\* Toolkit turns on allow auto-merge, then reads each one back\. Nothing else changes\.$/m);
  const yes = await reply(fixed.ctx, 'yes');
  assert.equal(yes.code, 0, yes.err);
  assert.deepEqual(fixed.github.writes, [['security', 'allow_auto_merge']], 'the plain yes ran the one fix it was asked');
  assert.equal(fixed.settings.allow_auto_merge, true);
  assert.doesNotMatch(yes.out, /not read as a change|Not confirmed yet|by hand/, yes.out);
});

// INT-TK421-1738 point 9 (automation, 16 December 2026): right after the setup pull request merged, the
// checkout setup ran in did not hold the merged programme file yet, so its required checks were compared as
// "not merged": protection was on and read back, yet step 5 left allow auto-merge off and said done. The
// file on GitHub is the one that counts. Red on 8901718: allow auto-merge was never written.
test('red-first: allow auto-merge is turned on while this working tree does not hold the merged required checks yet', async t => {
  const behind = sqagAutoMergeGitHub(t, { ci: CI });
  const file = path.join(behind.ctx.repo, '.github', 'toolkit-programme.json');
  const merged = fs.readFileSync(file, 'utf8');
  const binding = { status: 'ok', text: merged };
  const read = behind.ctx.cli.securityReader;
  behind.ctx.cli = { ...behind.ctx.cli, securityReader: slug => ({ ...read(slug), binding }) };
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(merged), required_checks: ['plain-text'] }));
  const shown = await run(behind.ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err || shown.out);
  assert.match(shown.out, /Toolkit turns on allow auto-merge, then reads each one back/, shown.out);
  const yes = await reply(behind.ctx, 'yes');
  assert.equal(yes.code, 0, yes.err || yes.out);
  assert.deepEqual(behind.github.writes, [['security', 'allow_auto_merge']]);
});

// The other way round: the programme file on GitHub names other required checks than the ones protection
// was checked against, so it changed since this computer read it. Nothing is turned on, and it is said as
// not checked, never as the owner's step or done.
test('allow auto-merge is not turned on over required checks that changed on GitHub since they were read', async t => {
  const changed = sqagAutoMergeGitHub(t, { ci: CI });
  const merged = JSON.parse(fs.readFileSync(path.join(changed.ctx.repo, '.github', 'toolkit-programme.json'), 'utf8'));
  const binding = { status: 'ok', text: JSON.stringify({ ...merged, required_checks: ['plain-text'] }) };
  const settings = { ...changed.settings, alerts: 'disabled' };
  const read = changed.ctx.cli.securityReader;
  changed.ctx.cli = { ...changed.ctx.cli,
    securityReader: slug => ({ ...read(slug), ...settings, binding }),
    securityWriter: (slug, plan) => Object.keys(plan).filter(key => plan[key]).map(setting => {
      changed.github.writes.push(['security', setting]);
      if (setting === 'alerts') settings.alerts = 'enabled';
      return { setting, ok: setting === 'alerts', reason: setting === 'alerts' ? null : 'not-expected' };
    }) };
  const shown = await run(changed.ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err || shown.out);
  assert.match(shown.out, /Not checked here yet: dependency auto-merge \(the programme file's required checks changed on GitHub since this computer read them/, shown.out);
  const yes = await reply(changed.ctx, 'yes');
  assert.deepEqual(changed.github.writes, [['security', 'alerts']], 'only what was asked is written');
  assert.match(yes.out, /Not confirmed yet: allow auto-merge is still off: the programme file's required checks changed/, yes.out);
  assert.doesNotMatch(yes.out, /Waiting for you|by hand/, 'nothing here is the owner\'s');
});

// A private repository on GitHub Free: no rulesets, no branch protection, the paid security features off.
const onGitHubFree = free => {
  const read = free.ctx.cli.securityReader;
  const notPublic = { visibility: 'private', secret_scanning: 'not-on-plan', push_protection: 'not-on-plan', code_scanning: 'not-on-plan', private_reporting: 'not-on-plan' };
  free.ctx.cli = { ...free.ctx.cli,
    rulesetReader: () => ({ ok: false, reason: 'plan-has-no-rulesets' }),
    protectionReader: () => ({ ok: false, reason: 'plan-has-no-protection' }),
    securityReader: slug => ({ ...read(slug), ...notPublic }) };
  return free;
};

// PR 1889 G2 round 2 L5: GitHub Free does not enforce default-branch protection on a private repository,
// so Dependabot auto-merge can never be set up there. Red before: S7 read it as drift, SECURITY_AUTO_MERGE
// was saved and every session start said the settings had drifted. Now S7 is not on the plan: no drift
// saved, no session note, and the summary still names it as not available.
test('on GitHub Free (private), dependency auto-merge is not on the plan: no drift saved and no session note every session', async t => {
  const parts = require(path.join(scripts, 'toolkit-governance-parts.cjs'));
  const conformance = require(path.join(scripts, 'toolkit-governance-conformance.cjs'));
  const free = onGitHubFree(sqagAutoMergeGitHub(t, { ci: CI }));
  const shown = await run(free.ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err || shown.out);
  assert.ok(shown.out.includes('Not available on GitHub Free: dependency auto-merge, which needs default-branch protection'), shown.out);
  assert.doesNotMatch(shown.out, /change by hand|Waiting for you: dependency auto-merge/, 'nothing here is the owner\'s');
  const state = governance.governanceState(free.ctx.repo, free.ctx.registryOptions);
  const note = parts.sessionLines(state, free.ctx.registryOptions, { store: null }).find(line => /settings have drifted/.test(line)) || '';
  assert.equal(note, '', 'no drift note at session start');
  const { rulesetReader, protectionReader, securityReader } = free.ctx.cli;
  const findings = conformance.settingsReads(state, { ...free.ctx.registryOptions, rulesetReader, protectionReader, securityReader }).findings;
  assert.equal(findings.find(item => item.id === 'SECURITY_AUTO_MERGE'), undefined, 'the background check saves no auto-merge drift');
  const info = findings.find(item => item.id === 'SECURITY_AUTO_MERGE_NOT_ON_PLAN');
  assert.ok(info, 'the check names why it is not required');
  assert.equal(info.severity, 'info');
  assert.match(info.message, /GitHub Free does not enforce default-branch protection on a private repository/);
});

// PR 1966 G2 round 1 L1: the same repository with Toolkit's auto-merge workflow missing or an older copy still
// names dependency auto-merge as not available. Red before: S7 had no protection line to name GitHub Free from.
test('on GitHub Free (private), dependency auto-merge is named as not available even while its workflow is missing or older', async t => {
  const security = require(path.join(scripts, 'toolkit-governance-security.cjs'));
  for (const [name, merged] of [
    ['missing', () => null],
    ['an older copy', text => `${text}# an older Toolkit copy\n`],
  ]) {
    const free = onGitHubFree(sqagAutoMergeGitHub(t, { ci: CI, merged }));
    const shown = await run(free.ctx, ['setup']);
    assert.equal(shown.code, 0, shown.err || shown.out);
    assert.ok(shown.out.includes(`${security.WORKFLOW_REL} ${name === 'missing' ? 'is missing' : 'is an older Toolkit copy'}`), `${name}: the workflow drift is still shown\n${shown.out}`);
    assert.ok(shown.out.includes('Not available on GitHub Free: dependency auto-merge, which needs default-branch protection'), `${name}\n${shown.out}`);
    assert.equal(shown.out.split('dependency auto-merge, which needs default-branch protection').length - 1, 1, `${name}: said once`);
  }
});

// G2 round 1 (g2-1546-s4) M1, kept as a test: the session-start note the same summary read saves
// promises the owner a yes only where that summary asks the settings question. Red before (b12c3cd):
// in the held SQAG shape the note told the agent to promise a yes, and the summary refused it.
test('INT-TK421-1574: the session note promises the owner a yes only where refresh governance asks for it', async t => {
  const parts = require(path.join(scripts, 'toolkit-governance-parts.cjs'));
  const noteOf = ctx => {
    const state = governance.governanceState(ctx.repo, ctx.registryOptions);
    return parts.sessionLines(state, ctx.registryOptions, { store: null }).find(line => /settings have drifted/.test(line)) || '';
  };
  const waiting = sqagAutoMergeGitHub(t, { ci: CI_SKIPPABLE });
  const shown = await run(waiting.ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  assert.doesNotMatch(shown.out, /Question: Fix the drifted GitHub settings/);
  const held = noteOf(waiting.ctx);
  assert.match(held, /Dependabot auto-merge is not fully set up/, 'the drift is still named');
  assert.doesNotMatch(held, /yes|nothing waits on it/, 'no yes is promised while refresh governance asks nothing, and it does wait');
  assert.match(held, /ask them nothing about it/);
  // G2 round 1 (g2-1546-s4) L2: the governance check names the same one route. Red before (b12c3cd):
  // "`toolkit governance security` fixes the settings and the workflow", which fixes neither here.
  const conformance = require(path.join(scripts, 'toolkit-governance-conformance.cjs'));
  const state = governance.governanceState(waiting.ctx.repo, waiting.ctx.registryOptions);
  const { rulesetReader, protectionReader, securityReader } = waiting.ctx.cli;
  const s7 = conformance.settingsReads(state, { ...waiting.ctx.registryOptions, rulesetReader, protectionReader, securityReader }).findings.find(item => item.id === 'SECURITY_AUTO_MERGE');
  assert.ok(s7, 'the check names the auto-merge drift');
  assert.doesNotMatch(s7.message, /governance security/);
  assert.match(s7.message, /Refresh governance shows who it waits on and asks one question for what Toolkit can fix now; a binding change goes through a pull request\.$/);

  const fixed = sqagAutoMergeGitHub(t, { ci: CI });
  const asked = await run(fixed.ctx, ['setup']);
  assert.equal(asked.code, 0, asked.err);
  assert.match(asked.out, /Question: Fix the drifted GitHub settings/);
  assert.match(noteOf(fixed.ctx), /their yes to that question fixes it \(they run no command\)/, 'the question it asks keeps the promise');
});

// Red before (3.327.0): the note had the agent ask in its own words, a yes to that got no ticket, and the owner
// had to say it again once the table was shown (automation, 17 December 2026).
test('one yes fixes drifted settings: the session note has the agent show the question that takes it, and the owner\'s one reply is recorded', async t => {
  const parts = require(path.join(scripts, 'toolkit-governance-parts.cjs'));
  const { ctx, github } = sqagAutoMergeGitHub(t, { ci: CI });
  assert.equal((await run(ctx, ['setup'])).code, 0);
  // A new session: what an earlier one was shown can take no answer here, and only the saved drift is left.
  const state = governance.governanceState(ctx.repo, ctx.registryOptions);
  new gate.SessionEpochs({ registryOptions: ctx.registryOptions }).start(SESSION, 'startup', state.repository_id);
  const note = parts.sessionLines(state, ctx.registryOptions, { store: null }).find(line => /settings have drifted/.test(line));
  const [, script, command] = /run node "([^"]+)" (\S+) in this repository and end your first reply with its output/.exec(note) || [];
  assert.match(String(script), /toolkit-governance\.cjs$/, note);
  assert.match(note, /Never ask about this in your own words first/);
  const shown = await run(ctx, [command]);
  assert.match(shown.out, /Question: Fix the drifted GitHub settings\?/);
  assert.deepEqual(github.writes, [], 'showing it changes nothing');
  // The owner's one reply, through the prompt check.
  const given = new gate.PromptHold({ registryOptions: ctx.registryOptions, environment: {} }).decide({ cwd: ctx.repo, prompt: 'yes', sessionId: SESSION });
  const [, reference, ticket] = /setup --answers "([^":]+): ANSWER" --ticket ([0-9a-f]{32})/.exec(given.context || '') || [];
  assert.ok(ticket, 'the first yes gets the ticket');
  const done = await run(ctx, ['setup', '--answers', `${reference}: yes`, '--ticket', ticket]);
  assert.equal(done.code, 0, done.err);
  assert.deepEqual(github.writes, [['security', 'allow_auto_merge']]);
});

// G-4e edge (G2 round 1, L5): an update opened before the refresh added a check says so, and how to
// end with one binding pull request.
test('an update already open while Toolkit\'s refresh pull request adds a check it lacks says to merge the refresh first', async t => {
  const ctx = fixture(t, { quiet: true, minToolkit: '3.137.0', requiredChecks: [], commitFiles: { '.github/workflows/plain-text.yml': PLAIN_TEXT } });
  ctx.cli = { ...QUIET, protectionReader: protectedBy(RULESET_CHECK), switchTransport: {
    openProgrammeUpdate: () => ({ number: 30, url: `https://github.com/${SLUG}/pull/30` }),
    openRefresh: () => ({ number: 40, url: `https://github.com/${SLUG}/pull/40`, checks: ['personal-data', 'plain-text'] }),
  } };
  const shown = await run(ctx, ['setup']);
  assert.ok(shown.out.split('\n').includes(`- **Programme file:** An update waits in https://github.com/${SLUG}/pull/30, but Toolkit's refresh pull request https://github.com/${SLUG}/pull/40 adds the personal-data check, which that update does not list. The refresh pull request comes first (its checks run first, then Toolkit's merge card asks you here); then tell your agent to close the update and say toolkit governance, so one update covers it too.`), shown.out);
  assert.match(shown.out.trim().split(/\n\s*\n/).at(-1), /merge it with gh pr merge 40 --merge /, 'the refresh pull request comes first, never the update it supersedes');
  assert.doesNotMatch(shown.out, /Question: Bring the programme file/);
});
