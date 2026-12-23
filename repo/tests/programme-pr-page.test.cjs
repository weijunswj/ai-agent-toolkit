'use strict';

// The pull request pages of a programme: PATH stands above the author's description, and a gate, review or
// release change never edits the page, since every edit starts the pull request's checks again.

const assert = require('node:assert/strict');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { setup, VERSION, SHA_A, writer } = require('./support/programme-task-page-fixture.cjs');

test('every open PR that names a task gets PATH on top of its description, which stays as written', () => {
  const f = setup({ outcomes: [{ issue: 806, class: 'COMMITTED', order: 1 }, { issue: 807, class: 'COMMITTED', order: 2 }] });
  f.reconciler().run({ apply: true });
  f.github.addPr(900, { head: SHA_A, branch: 'feature', body: 'Layout work.\n\nRefs #806\nRefs #807' });
  f.github.addPr(901, { head: SHA_A, state: 'MERGED', merged: true, branch: 'old', body: 'Closes #806' });
  f.github.addPr(902, { head: SHA_A, branch: 'elsewhere', body: 'Names no task.' });
  const report = f.reconciler().run({ apply: true });
  assert.deepEqual(report.holds, []);
  const body = f.github.prs.get(900).body;
  assert.match(body, /^<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN NAV [^\n]*\n# PATH\n<!-- programme-nav -->\n/);
  assert.match(body, /#421 > #806 > PR #900/);
  assert.match(body, /#421 > #807 > PR #900/);
  assert.ok(body.endsWith(':END NAV -->\n\nLayout work.\n\nRefs #806\nRefs #807'), 'the description is byte for byte what was written, and nothing follows it');
  assert.equal(f.github.prs.get(901).body, 'Closes #806', 'a merged PR is never edited');
  assert.equal(f.github.prs.get(902).body, 'Names no task.', 'a PR that names no task is left alone');
  assert.equal(f.reconciler().run().effects.filter(effect => effect.kind === 'replace_pr_nav').length, 0, 'the PR page settles');
});

// #2249 row 11: each edit of a pull request's body starts its checks again (validate.yml, toolkit-tests.yml and
// personal-data-guard.yml listen to `edited`), and the board drew the gate, review and release into it.
test('red-first: a gate, review, UAT, release, head or Toolkit version change never edits a pull request', () => {
  const f = setup();
  f.reconciler().run({ apply: true });
  f.github.addPr(900, { head: SHA_A, branch: 'feature', body: 'The change.\n\nRefs #806' });
  assert.deepEqual(f.reconciler().run({ apply: true }).holds, []);
  const drawn = f.github.prs.get(900).body;
  assert.match(drawn, /#421 > #806 > PR #900/);
  assert.equal(f.bodyWrites(900).length, 1);
  const step = (name, change, version = VERSION) => {
    const task = f.bodyWrites(806).length;
    if (change) f.store.mutate('child', 806, { writer, parentDoc: f.store.read('parent', 421).doc, change });
    assert.deepEqual(f.reconciler(version).run({ apply: true }).holds, [], name);
    assert.equal(f.bodyWrites(900).length, 1, name);
    assert.equal(f.github.prs.get(900).body, drawn, name);
    return f.bodyWrites(806).length - task;
  };
  assert.ok(step('G1 assigned', doc => state.assignGate(doc, { assignment: 'g1-a', role: 'G1' })) > 0, 'the task page shows the gate');
  step('G1 returned', doc => state.recordReturn(doc, { returnId: 'r1', assignment: 'g1-a', atHead: SHA_A }));
  step('G2 assigned', doc => state.assignGate(state.interruptGate(doc, { reason: 'reviewed next' }), { assignment: 'g2-a', role: 'G2' }));
  step('G2 returned', doc => state.recordReturn(doc, { returnId: 'r2', assignment: 'g2-a', atHead: SHA_A }));
  step('PASS recorded', doc => ({ ...doc, review: { state: 'PASSED', verdicts: [{ reviewer: 'g2-a', head: SHA_A, verdict: 'PASSED' }] } }));
  step('UAT and release', doc => ({ ...doc, uat: { ...doc.uat, state: 'NOT_REQUIRED' }, release: '3.67.0' }));
  f.github.prs.get(900).head = 'b'.repeat(40);
  step('a push', null);
  step('a new Toolkit version', null, '9.0.0');
});

// What a pass still owes a pull request page, and what it must leave: each case runs whole passes. On main
// (41c147e) every case but the two left for a person fails: main drew its status on each page again, and so
// dropped a task page block an author had pasted and words typed into the status block.
const PR_LINKS = state.renderBlock(state.renderPrNavBlockBody([[421, 806]], 900), '3.0.0', state.NAV_BLOCK_NAME);
const PR_STATUS = (text = '#806: Gate G1 ACTIVE · Review none yet · UAT - · Release -', pr = 900) => state.renderBlock(`<!-- programme-pr-status pr=${pr} -->\n# STATUS\n\n${text}\n\n# AGENT CONTEXT\n\nDecisions and handover live on the task: \`programme.cjs trace 806\``, '3.0.0');
const PR_TEXT = '**WHY**\n\nThe change.\n\nRefs #806';
const PR_FRESH = PR_LINKS.replace('toolkit=3.0.0', `toolkit=${VERSION}`);
const PASTED = state.renderBlock('<!-- programme-state child=806@1 -->\n# PR GRAPH\n\nNone yet.', VERSION);
for (const [name, before, after, writes = 1] of [
  // The page is settled only when its own PATH is right and no old status is left.
  ['a settled page is left alone', `${PR_LINKS}\n\n${PR_TEXT}`, `${PR_LINKS}\n\n${PR_TEXT}`, 0],
  ['a PATH edited by hand is drawn again', `${PR_LINKS.replace('#421 > #806', '#421 > #999')}\n\n${PR_TEXT}`, `${PR_FRESH}\n\n${PR_TEXT}`],
  ['a PATH that names another task is drawn again', `${state.renderBlock(state.renderPrNavBlockBody([[421, 807]], 900), '3.0.0', 'NAV')}\n\n${PR_TEXT}`, `${PR_FRESH}\n\n${PR_TEXT}`],
  ['a PATH copied from another pull request is drawn again', `${state.renderBlock(state.renderPrNavBlockBody([[421, 806]], 901), '3.0.0', 'NAV')}\n\n${PR_TEXT}`, `${PR_FRESH}\n\n${PR_TEXT}`],
  ['a page that lost its PATH gets it back, and loses the old status', `${PR_TEXT}\n\n${PR_STATUS()}\n`, `${PR_FRESH}\n\n${PR_TEXT}\n`],
  ['a second task the description names joins PATH', `${PR_LINKS}\n\n${PR_TEXT}\nRefs #807`, `${state.renderBlock(state.renderPrNavBlockBody([[421, 806], [421, 807]], 900), VERSION, 'NAV')}\n\n${PR_TEXT}\nRefs #807`],
  // The old status goes once, whatever stands around it.
  ['an old status under the description goes', `${PR_LINKS}\n\n${PR_TEXT}\n\n${PR_STATUS()}\n`, `${PR_FRESH}\n\n${PR_TEXT}\n`],
  ['text added under an old status stays', `${PR_LINKS}\n\n${PR_TEXT}\n\n${PR_STATUS()}\n\nUAT: NOT_REQUIRED`, `${PR_FRESH}\n\n${PR_TEXT}\n\nUAT: NOT_REQUIRED`],
  ['an old status above an unclosed section goes', `${PR_LINKS}\n\n${PR_STATUS()}\n\n${PR_TEXT}\n\n<details>\nnever closed`, `${PR_FRESH}\n\n${PR_TEXT}\n\n<details>\nnever closed`],
  ['an old status copied from another pull request goes', `${PR_LINKS}\n\n${PR_TEXT}\n\n${PR_STATUS(undefined, 901)}\n`, `${PR_FRESH}\n\n${PR_TEXT}\n`],
  ['a page with Windows line endings keeps them', `${PR_LINKS}\n\n${PR_TEXT}\n\n${PR_STATUS()}\n`.replace(/\n/g, '\r\n'), `${PR_FRESH}\n\n${PR_TEXT}\n`.replace(/\n/g, '\r\n')],
  // Only the block the board drew is taken out.
  ['a task page block an author pasted stays', `${PR_LINKS}\n\n${PASTED}\n\n${PR_TEXT}`, `${PR_LINKS}\n\n${PASTED}\n\n${PR_TEXT}`, 0],
  ['words typed into an old status stay', `${PR_LINKS}\n\n${PR_TEXT}\n\n${PR_STATUS().replace('# AGENT CONTEXT', 'UAT: PASSED (owner)\n\n# AGENT CONTEXT')}\n`, `${PR_LINKS}\n\n${PR_TEXT}\n\n${PR_STATUS().replace('# AGENT CONTEXT', 'UAT: PASSED (owner)\n\n# AGENT CONTEXT')}\n`, 0],
  ['an old status shown as an example stays', `${PR_LINKS}\n\n\`\`\`\n${PR_STATUS()}\n\`\`\`\n\n${PR_TEXT}`, `${PR_LINKS}\n\n\`\`\`\n${PR_STATUS()}\n\`\`\`\n\n${PR_TEXT}`, 0],
  ['of an example and a real old status only the real one goes', `${PR_LINKS}\n\n\`\`\`\n${PR_STATUS()}\n\`\`\`\n\n${PR_TEXT}\n\n${PR_STATUS()}\n`, `${PR_FRESH}\n\n\`\`\`\n${PR_STATUS()}\n\`\`\`\n\n${PR_TEXT}\n`],
  ['a page with two status blocks is left for a person', `${PR_LINKS}\n\n${PR_STATUS()}\n\n${PR_TEXT}\n\n${PR_STATUS()}\n`, `${PR_LINKS}\n\n${PR_STATUS()}\n\n${PR_TEXT}\n\n${PR_STATUS()}\n`, 0],
  ['a page whose status block has no end is left for a person', `${PR_LINKS}\n\n${PR_TEXT}\n\n${PR_STATUS().split('\n').slice(0, -1).join('\n')}`, `${PR_LINKS}\n\n${PR_TEXT}\n\n${PR_STATUS().split('\n').slice(0, -1).join('\n')}`, 0],
]) test(`pull request page: ${name}`, () => {
  const f = setup({ outcomes: [{ issue: 806, class: 'COMMITTED', order: 1 }, { issue: 807, class: 'COMMITTED', order: 2 }] });
  f.reconciler().run({ apply: true });
  f.github.addPr(900, { head: SHA_A, branch: 'feature', body: before });
  assert.deepEqual(f.reconciler().run({ apply: true }).holds, []);
  assert.equal(f.github.prs.get(900).body, after);
  assert.equal(f.bodyWrites(900).length, writes);
  assert.deepEqual(f.reconciler().run({ apply: true }).effects.filter(effect => effect.kind === 'replace_pr_nav'), [], 'and the page settles');
});

test('a settled pull request page says nothing for another one, and a page that cannot be read is written on a later pass', () => {
  const f = setup();
  f.reconciler().run({ apply: true });
  f.github.addPr(900, { head: SHA_A, branch: 'feature', body: `${PR_LINKS}\n\n${PR_TEXT}` });
  f.github.addPr(901, { head: 'b'.repeat(40), branch: 'other', body: `Refs #806\n\n${PR_STATUS(undefined, 901)}` });
  let down = true;
  f.github.intercept(call => (down && call.method === 'GET' && /\/issues\/901(?:\?|$)/.test(call.path) ? { status: 502, json: { message: 'Bad gateway' } } : undefined));
  assert.throws(() => f.reconciler().run({ apply: true }), error => error.code === 'GH_FAILED');
  assert.deepEqual([f.bodyWrites(900).length, f.bodyWrites(901).length], [0, 0]);
  down = false;
  assert.deepEqual(f.reconciler().run({ apply: true }).holds, []);
  assert.deepEqual([f.bodyWrites(900).length, f.bodyWrites(901).length], [0, 1]);
  assert.match(f.github.prs.get(901).body, /#421 > #806 > PR #901\n[^\n]*END NAV -->\n\nRefs #806\n$/);
});

test('a write whose readback failed counts as done only once PATH is right and the old status is gone', () => {
  for (const [left, outcome] of [[`${PR_FRESH}\n\n${PR_TEXT}\n`, 'DONE'], [`${PR_LINKS}\n\n${PR_TEXT}\n\n${PR_STATUS()}\n`, 'NOT_DONE'], [`${PR_TEXT}\n`, 'NOT_DONE'],
    [`${PR_FRESH.replace('#421 > #806', '#421 > #999')}\n\n${PR_TEXT}\n`, 'NOT_DONE'], [null, 'unreadable']]) {
    const f = setup();
    f.reconciler().run({ apply: true });
    f.github.addPr(900, { head: SHA_A, branch: 'feature', body: `${PR_LINKS}\n\n${PR_TEXT}\n\n${PR_STATUS()}\n` });
    let fail = 5; // every read of one write
    f.github.intercept(call => (fail && call.body?.query?.includes('pageHistory') && call.body.variables.number === 900 && f.bodyWrites(900).length ? (fail -= 1, { status: 502, json: { message: 'Bad gateway' } }) : undefined));
    assert.ok(f.reconciler().run({ apply: true }).holds.some(hold => hold.code === 'EFFECT_UNKNOWN'));
    if (left === null) {
      // The page cannot be read: the pass stops with the write still open, never counted as done.
      let down = true;
      f.github.intercept(call => (down && call.method === 'GET' && /\/issues\/900(?:\?|$)/.test(call.path) ? { status: 502, json: { message: 'Bad gateway' } } : undefined));
      assert.throws(() => f.reconciler().run({ apply: true }), error => error.code === 'GH_FAILED');
      assert.equal(f.store.read('parent', 421).doc.pending_effects.filter(effect => effect.kind === 'replace_pr_nav' && effect.state !== 'DONE').length, 1);
      down = false;
    } else {
      f.github.prs.get(900).body = left;
      assert.deepEqual(f.reconciler().plan().resolutions.map(entry => entry.outcome), [outcome]);
    }
    assert.deepEqual(f.reconciler().run({ apply: true }).holds, []);
    assert.equal(f.github.prs.get(900).body, `${PR_FRESH}\n\n${PR_TEXT}\n`);
  }
});

test('a PR that closed between planning and writing is not edited', () => {
  const f = setup();
  f.reconciler().run({ apply: true });
  f.github.addPr(900, { head: SHA_A, branch: 'feature', body: 'Refs #806' });
  const pass = f.reconciler();
  const plan = pass.plan();
  assert.ok(plan.effects.some(effect => effect.kind === 'replace_pr_nav' && effect.target.pr === 900));
  Object.assign(f.github.prs.get(900), { state: 'CLOSED' });
  pass.apply(plan);
  assert.equal(f.github.prs.get(900).body, 'Refs #806');
});

test('a PR page written by a newer Toolkit is held, so two computers never flip it', () => {
  const f = setup();
  f.reconciler().run({ apply: true });
  f.github.addPr(900, { head: SHA_A, branch: 'feature', body: 'Refs #806' });
  f.reconciler('9.0.0').run({ apply: true });
  const newer = f.github.prs.get(900).body;
  assert.match(newer, /toolkit=9\.0\.0/);
  f.github.addComment(806, { body: 'Scope\n---\nA new decision' });
  f.reconciler(VERSION).run({ apply: true });
  assert.equal(f.github.prs.get(900).body, newer);
});
