'use strict';

// The owner and the controller are asked once, for what is still theirs (#1808 row 368, December 2026): a merge on the
// Needs you list shows only what the owner reads, and one that cannot land yet goes to the controller. Through the real
// turn-end check, prompt hook and printer, with made-up replies in the shape of real ones.
//
// `right` is the answer, written before the run; `main` is what main gave before this change (0d65b0e), where it differs.
// To run the file on another checkout: OWNER_STEPS_ROOT=<its folder>.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = process.env.OWNER_STEPS_ROOT || path.join(__dirname, '..', '..');
const HERE = !process.env.OWNER_STEPS_ROOT;
const { controller } = require(path.join(ROOT, 'repo/tests/support/owner-lists-fixture.cjs'));
const print = require(path.join(ROOT, 'repo/scripts/toolkit-needs-you-merge-print.cjs'));

const needs = (...items) => `**Needs you:**\n${items.map((text, index) => `${index + 1}. ${text}`).join('\n')}`;
const listed = fx => fx.step(['list']).text.trim().split('\n');
const outcomeOf = result => (/^STEP_/.test(result.outcome) ? result.outcome : 'passes');
const own = (...items) => t => { const fx = controller(t); fx.end(needs(...items)); return fx; };

// ---- row 368: the merge item ----

const SHA = '0123456789abcdef0123456789abcdef01234567', NEXT = 'fedcba9876543210fedcba9876543210fedcba98';
const run = (name, end, { required = false, event = 'pull_request', workflow = 1 } = {}) => ({ __typename: 'CheckRun', name, status: end ? 'COMPLETED' : 'IN_PROGRESS', conclusion: end, startedAt: '2026-12-28T01:00:00Z', isRequired: required, checkSuite: { workflowRun: { databaseId: 10, event, workflow: { databaseId: workflow, name: 'ci' } } } });
const programme = value => ({ object: { text: typeof value === 'string' ? value : JSON.stringify(value) } });
const LISTS = programme({ governance: 'enabled', required_checks: ['validate'] });
// What the printer says of a merge with these checks: 'off the list: <why>', or its Known gaps up to the blank for the rest.
function printed(nodes, { file = null, head = SHA, message = 'Work', total = nodes?.length, fails = false, environment = {} } = {}) {
  let out = '', err = '';
  const repository = { pullRequest: { title: 'Keep steps whole', body: 'UAT: NOT_REQUIRED (x)', headRefOid: head, baseRef: { target: { programme: file } } }, object: { message, statusCheckRollup: nodes && { contexts: { totalCount: total, nodes } } } };
  const code = print.main(['43', '--repo', 'owner/a', '--head', SHA], { cwd: path.parse(ROOT).root, environment, stdout: { write: text => { out += text; } }, stderr: { write: text => { err += text; } },
    transport: () => ({ request: () => { if (fails) throw new Error('away'); return { status: 200, json: { data: { repository } } }; } }) });
  if (code) return `off the list: ${/yet: (.*)\. Put that right/.exec(err)?.[1]}`;
  return /\*\*Known gaps:\*\* (.*)/.exec(out)[1].replace(/ ?\[fill in: each (?:other )?gap [^\]]*\]$/, '') || 'none';
}
const UNREAD = '[fill in: each failed check that is not a required one, and that every required one is green; the checks could not be read]';

test('red-first (row 368): a failed check that is not required stands under the gaps, and a merge that cannot land yet is the controller\'s', () => {
  assert.equal(printed([run('validate', 'SUCCESS', { required: true }), run('lint', 'FAILURE')]), 'Failed, but not required: "lint".');
  assert.equal(printed([run('validate', 'FAILURE', { required: true })]), 'off the list: its required check "validate" is not green');
  assert.equal(printed([run('validate', 'SUCCESS')], { head: NEXT }), `off the list: the head on GitHub is ${NEXT} now`);
});

const SHORT = (gaps = 'The list on the phone still wraps, tracked on #8.', testing = 'Open the list on the phone.', pr = 43) => `**PR ${pr}: Steps stay whole:** Type \`merge owner/a#${pr}\` on its own line, or send anything and I'll put the card up.\n   - **What it does:** Before, a long step was cut. After, it is not. The plugin updates itself.\n   - **Known gaps:** ${gaps}\n   - **Your testing:** ${testing}`;
const LONG = SHORT().replace('   - **Known', `   - **What lands:** this pull request alone (RISKY). The plugin updates itself on the next start of the app, and every open chat goes on as it was.\n   - **Checks:** All 58 passed on ${SHA}.\n   - **Known`).replace('   - **Your', '   - **Undo:** Revert the merge commit of PR 43.\n   - **Your');
const labelled = text => text.replace('**PR', '**N1: PR');

test('red-first (row 368): the short item takes the place of an older long one, with no turn sent back and none shown twice', t => {
  for (const now of [labelled(SHORT()), SHORT()]) {
    const fx = own(LONG)(t);
    assert.equal(outcomeOf(fx.end(needs(now))), 'passes');
    assert.deepEqual(listed(fx), [`N1: ${SHORT().replace(/\*\*/g, '').replace(/\s+/g, ' ')}`]);
  }
  const kept = own(LONG)(t);
  assert.equal(outcomeOf(kept.end(needs(labelled(LONG)))), 'passes', 'the long one stays right too');
});

// Each place in this change that lets something through, leaves it out, or takes two things as the same, with new inputs
// that meet its condition as written and must still be stopped, asked or shown: plain, a second ask behind it, a second one
// open, its read failed. The right answer came first: [what, run, right, main where it differs].
const HELD = { issue: 7, kind: 'decision', merge: true, pr: 43, at_head: null, needs: null };
const OURS = 'toolkit-test-fixture/owed';
const laid = (...given) => SHORT(...given).replace('owner/a', OURS);
const heldMerge = (t, item, held = HELD) => { const fx = controller(t); fx.net([], [held]); fx.end(); return [fx, fx.end(needs(item))]; };
const said = ([, stop], words) => (stop.output?.reason ?? '').includes(words);
const swap = (before, after, words) => t => { const fx = own(before)(t); const stop = fx.end(needs(after)); return words ? (stop.output?.reason ?? '').includes(words) : outcomeOf(stop); };
const BREAKS = {
  'toolkit-needs-you-merge.cjs notReady: a merge that cannot land gets no item': [
    ['plain: an optional check failed', () => printed([run('validate', 'SUCCESS'), run('scan', 'TIMED_OUT')], { file: LISTS }), 'Failed, but not required: "scan" (timed out).', 'none'],
    ['a second one behind a green required one, still running', () => printed([run('validate', 'SUCCESS'), run('scan', null), run('docs', 'FAILURE')], { file: LISTS }), 'Failed, but not required: "docs". Not finished, and not required: "scan".', 'none'],
    ['a required one GitHub counts as passed when skipped', () => printed([run('deploy', 'SKIPPED', { required: true }), run('lint', 'SUCCESS')]), 'none'],
    ['its read failed: the item stands, and says so', () => printed(null, { fails: true }), UNREAD, 'none'],
  ],
  'toolkit-needs-you-merge.cjs checksOf: a check is left out of the owner\'s gaps when it is required': [
    ['plain: only the programme file requires it', () => printed([run('validate', 'FAILURE')], { file: LISTS }), 'off the list: its required check "validate" is not green', 'none'],
    ['a second run of its name, for another event, failed', () => printed([run('validate', 'SUCCESS', { required: true }), run('validate', 'FAILURE', { event: 'push', workflow: 2 })]), 'off the list: its required check "validate" is not green', 'none'],
    ['a second one never ran', () => printed([run('lint', 'SUCCESS')], { file: LISTS }), 'off the list: its required check "validate" has not run', 'none'],
    ['it was skipped, and the programme file asks for a pass', () => printed([run('validate', 'SKIPPED')], { file: LISTS }), 'off the list: its required check "validate" (skipped) is not green', 'none'],
    ['not all of them were read', () => printed([run('validate', 'SUCCESS')], { file: LISTS, total: 2 }), UNREAD, 'none'],
  ],
  'toolkit-needs-you-merge.cjs requiredIn: a repository with no programme file requires what GitHub does': [
    ['plain: governance is off there', () => printed([run('validate', 'FAILURE')], { file: programme({ governance: 'disabled', required_checks: ['validate'] }) }), 'Failed, but not required: "validate".', 'none'],
    ['GitHub requires another one beside it', () => printed([run('validate', 'SUCCESS'), run('sign', 'FAILURE', { required: true })], { file: LISTS }), 'off the list: its required check "sign" is not green', 'none'],
    ['the file is no JSON', () => printed([run('validate', 'FAILURE')], { file: programme('{') }), UNREAD, 'none'],
    ['the file came without its text', () => printed([run('validate', 'FAILURE')], { file: { object: { text: null } } }), UNREAD, 'none'],
  ],
  'toolkit-needs-you-merge.cjs isMerge: two sections and the approval are a merge\'s item': [
    ['plain: a test held for the owner is none', t => { const fx = own('**Test PR 9:** open the page. Known gaps: the lamp is dark. Your testing: order a second lamp.')(t); fx.net([], [{ ...HELD, kind: 'uat', merge: false, pr: 9 }]); return fx.end().output.reason.includes('order a second lamp'); }, true],
    ['its approval left out as well: named', t => { const [fx] = heldMerge(t, laid()); return said([fx, fx.end(needs('**Merge OK #7:** say yes. Known gaps: none.'))], 'shows less of a merge'); }, true, false],
    ['a second merge open that programme state does not hold', t => { const [fx] = heldMerge(t, `${laid()}\n2. ${laid('None.', 'None.', 44)}`); return listed(fx).filter(line => !line.endsWith('(programme state holds it)')).map(line => line.slice(0, 9)).join(); }, 'N2: PR 44'],
    ['an ask in its testing: named once before it can close', t => said(heldMerge(t, laid('None.', 'Order a second phone now.')), 'Order a second phone now.'), true],
  ],
  'toolkit-needs-you-merge.cjs isShorter, owedIn: the sections that went are not missed': [
    ['plain: its gaps go with them', swap(LONG, labelled(SHORT().replace(/\n {3}- \*\*Known.*/, '')), 'N1 took its new words in place of'), true],
    ['a gap goes, behind more words elsewhere', swap(SHORT(), labelled(SHORT('None.').replace('it is not.', 'it is not, however long it is, on every page and in every list of this app.'))), 'STEP_UNCLEAR', 'passes'],
    ['the testing goes, behind more words elsewhere', swap(LONG, labelled(SHORT(undefined, 'None.').replace('it is not.', `it is not. ${'It stays whole on every page. '.repeat(12).trim()}`))), 'STEP_UNCLEAR', 'STEP_UNCLEAR'],
    ['a second gap goes, from a long one', swap(LONG.replace('tracked on #8.', 'tracked on #8. The tablet shows no list yet, tracked on #9.'), labelled(SHORT())), 'STEP_UNCLEAR', 'STEP_UNCLEAR'],
    ['a merge programme state holds loses its testing', t => { const [fx] = heldMerge(t, laid()); return said([fx, fx.end(needs(laid().split('\n').slice(0, 3).join('\n')))], 'shows less of a merge'); }, true, false],
  ],
  'toolkit-needs-you-merge.cjs written: a check that still ran is no word of the step': [
    ['plain: one that failed since is a gap that went', swap(SHORT('Failed, but not required: "lint". None.'), labelled(SHORT('None.'))), 'STEP_UNCLEAR', 'STEP_UNCLEAR'],
    ['a gap behind it goes with it', swap(SHORT('Not finished, and not required: "scan". The phone wraps lines.'), labelled(SHORT('None.'))), 'STEP_UNCLEAR', 'STEP_UNCLEAR'],
    ['the controller\'s own words in its shape', swap(SHORT('Not finished, and not required: the page on the phone.'), labelled(SHORT('None.'))), 'STEP_UNCLEAR', 'STEP_UNCLEAR'],
    ['right: it ended and is gone', swap(SHORT('Not finished, and not required: "scan". None.'), labelled(SHORT('None.'))), 'passes', 'STEP_UNCLEAR'],
  ],
  'toolkit-owner-steps.cjs keptAs: an item with no label is the kept merge of its pull request': [
    ['plain: the same title in another repository', t => { const fx = own(SHORT())(t); fx.end(needs(SHORT().replace('owner/a', 'owner/b'))); return listed(fx).length; }, 2],
    ['an ask in its title that went: both are kept', t => { const fx = own(SHORT().replace('stay whole', 'stay whole, pay the invoice first'))(t); fx.end(needs(SHORT())); return listed(fx).length; }, 2],
    ['a second one open: each keeps its own', t => { const fx = own(LONG, SHORT('None.', 'None.', 44))(t); fx.end(needs(SHORT('None.', 'None.', 44), SHORT())); return listed(fx).map(line => line.slice(0, 9)).join(); }, 'N1: PR 43,N2: PR 44', 'N1: PR 43,N2: PR 44,N3: PR 43'],
    ['with less of its gaps: named', swap(SHORT(), SHORT('None.')), 'STEP_UNCLEAR', 'STEP_DROPPED'],
    ['its file cannot be read: that is said', t => { const fx = own(LONG)(t); fs.writeFileSync(path.join(path.dirname(fx.folder), path.basename(fx.folder).replace(/questions$/, 'steps'), 'N1.json'), '{'); fx.end(needs(SHORT())); return fx.step(['list']).text.includes('N1'); }, true],
  ],
};
for (const [place, inputs] of Object.entries(BREAKS)) {
  test(`break list, ${place}`, async t => {
    for (const [name, judge, right, main = right] of inputs) await t.test(name, inner => assert.deepEqual(judge(inner), HERE ? right : main));
  });
}
