'use strict';

// A broken Toolkit block on a closed task page holds that page alone, never the whole refresh pass.
// The finding is raised and kept in the programme's attention on every pass, while the pass completes,
// so the closed-PR watermark and the sweep's last complete time move on. A broken block on an open task
// page still holds the pass, as before. Every case runs the scheduled `refresh` command end to end.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const cli = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');

const NOW = '2026-11-27T10:00:00.000Z';
const HOUR = 60 * 60 * 1000;
const SHA = 'a'.repeat(40);
const controller = { session: 'fixture-controller', prefix: 'TEST-' };
const TASKS = [500, 501, 502];
const BROKEN = 501;
// Owner text as a real task page carries it, above the drawn blocks.
const ownerText = number => [
  '# TASK', '', '## WHY', '', '### PROBLEM', '', `Task ${number} fixes the shard list.`, '',
  '## DONE WHEN', '', '- [x] Discovery reads tracked files only · PR 1564', '- [x] The check-up flags slow test jobs · PR 1564', '',
].join('\n');

// Ways a page's STATE markers break, each with what the pass report names. The first is what a script
// edit left on two live pages: the BEGIN STATE line and the hidden lines under it gone, the PR GRAPH
// table and END STATE kept. The last is a hand copy of the whole block pasted lower on the page.
const BREAKS = {
  'END without BEGIN': { detail: /^STATE END line with no BEGIN at line \d+$/,
    change: body => body.split('\n').filter(line => !/:BEGIN STATE /.test(line) && !/^<!-- (?:programme-state child=|State revision |Task status: )/.test(line)).join('\n') },
  // With END STATE gone, the next block's BEGIN line falls inside the open STATE block.
  'BEGIN without END': { detail: /^a block marker inside the STATE block at line \d+$/, change: body => body.split('\n').filter(line => !/:END STATE -->/.test(line)).join('\n') },
  'a second copy of the block': { detail: /^duplicate STATE block at line \d+$/,
    change: body => `${body}\n\n${/<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN STATE [\s\S]*?:END STATE -->/.exec(body)[0]}\n` },
};

function fixture(t) {
  const github = new FakeGitHub({ repository: 'example.test/app', store: 'example.test/store' });
  const binding = { schema: state.SCHEMA.binding, repository: github.repository, parent_issue: 421, record_prefix: 'TEST-', writer_prefix: 'TEST-',
    store: { kind: 'github', repository: github.storeRepository, branch: 'main', path: 'state/' }, required_checks: [] };
  github.addIssue(421, { body: '# Programme\n' });
  const outcomes = TASKS.map((issue, index) => ({ issue, class: 'COMMITTED', parent: 421, order: index + 1 }));
  for (const outcome of outcomes) github.addIssue(outcome.issue, { parent: 421, body: ownerText(outcome.issue) });
  let clock = Date.parse(NOW);
  const now = () => new Date(clock).toISOString();
  const store = new state.StateStore({ transport: github, store: binding.store, now, toolkitVersion: '3.68.0' });
  store.write('parent', 421, state.claimDocument(state.newParent({ repository: github.repository, parentIssue: 421, outcomes }), controller), { sha: null, previous: null });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'programme-broken-block-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let prNumber = 900;
  // One scheduled pass, an hour after the last. A PR merged just before it gives the pass a closed
  // PR past the watermark, so a complete pass moves the watermark and an incomplete one keeps it.
  const run = ({ code: expected = 0 } = {}) => {
    clock += HOUR; github.clock += HOUR;
    github.addPr(prNumber += 1, { head: SHA, state: 'MERGED', merged: true, mergedAt: new Date(clock - 60 * 1000).toISOString(), body: 'Refs #500' });
    let output = '';
    const code = cli.main(['refresh', '--scheduled', '--json'], { transport: github, binding, originUrl: 'https://github.com/example.test/app.git', repoRoot: '.', toolkitVersion: '3.68.0',
      now, passClock: () => clock, lockFile: path.join(dir, 'pass.lock'), environment: {}, stdout: { write: text => { output += text; } } });
    assert.equal(code, expected, output);
    return JSON.parse(output.slice(output.lastIndexOf('\n{') + 1));
  };
  const page = number => github.issues.get(number);
  const edit = (number, change) => Object.assign(page(number), { body: change(page(number).body), updated_at: new Date(github.clock + 1000).toISOString() });
  const close = number => Object.assign(page(number), { state: 'closed', state_reason: 'completed', closed_at: new Date(github.clock).toISOString(), updated_at: new Date(github.clock).toISOString() });
  const parent = () => store.read('parent', 421).doc;
  // The list with every kept answer as its entry, as the controller reads it.
  const broken = () => state.attentionEntries(parent()).filter(entry => entry.code === 'MANAGED_BLOCK_BROKEN');
  const lease = () => github.readFile('state/sweep-lease.json');
  const dispose = (id, reason) => {
    let output = '';
    const code = cli.main(['dispose', '--finding', id, '--reason', reason, '--session', controller.session, '--controller', '--json'], { transport: github, binding,
      originUrl: 'https://github.com/example.test/app.git', repoRoot: '.', toolkitVersion: '3.68.0', now, lockFile: path.join(dir, 'pass.lock'), attentionDir: dir, environment: {},
      stdout: { write: text => { output += text; } }, stderr: { write: () => {} } });
    assert.equal(code, 0, output);
  };
  return { github, run, page, edit, close, parent, broken, lease, dispose, now, store };
}

// Two clean passes draw every page, so the pages carry real blocks before one is broken.
function drawn(t) {
  const f = fixture(t);
  for (let pass = 0; pass < 2; pass += 1) assert.equal(f.run().sweep.complete, true, 'the clean board completes');
  assert.match(f.page(BROKEN).body, /:BEGIN STATE v2 [\s\S]*# PR GRAPH[\s\S]*:END STATE -->/, 'the page shows its STATE block');
  return f;
}

for (const [name, { detail, change: breakBlock }] of Object.entries(BREAKS)) {
  test(`a closed task page with ${name} completes every pass, and its finding stays open`, t => {
    const f = drawn(t);
    f.close(BROKEN);
    assert.equal(f.run().sweep.complete, true, 'closing the task alone completes');
    f.edit(BROKEN, breakBlock);
    const brokenBody = f.page(BROKEN).body;
    const watermarkBefore = f.parent().private.graph_pr_watermark;
    for (let pass = 1; pass <= 2; pass += 1) {
      const report = f.run();
      // A pass that reads the page reports it; a later queued pass that has no reason to read the page
      // again keeps the finding open (below) without re-reporting it.
      if (pass === 1) {
        const found = report.findings.find(entry => entry.code === 'MANAGED_BLOCK_BROKEN' && entry.issue === BROKEN);
        assert.ok(found, 'the pass that reads the broken page reports it');
        assert.match(found.detail, detail, 'the report names the shape and its line');
      }
      assert.equal(report.sweep.complete, true, `pass ${pass}: the broken closed page no longer holds the pass (${report.sweep.reason})`);
      assert.equal(report.sweep.reason, null);
      assert.ok(f.parent().private.graph_pr_watermark > watermarkBefore, `pass ${pass} moves the closed-PR watermark`);
      assert.equal(f.lease().last_complete_at, f.now(), `pass ${pass} is the sweep's last complete pass`);
      const open = f.broken();
      assert.equal(open.length, 1, 'one finding, raised once');
      assert.equal(open[0].issue, BROKEN);
      assert.equal(open[0].state, 'new', `pass ${pass} keeps the finding open while the page stays broken`);
      assert.equal(f.page(BROKEN).body, brokenBody, 'the broken page is left as it is');
    }
    assert.match(state.findingText(f.broken()[0]), /^MANAGED_BLOCK_BROKEN #501: Controller: repair the page's Toolkit markers so each block has one BEGIN line and one END line/,
      'the attention entry names a plain next step');
  });

  test(`an open task page with ${name} still holds the pass, and the finding stays open`, t => {
    const f = drawn(t);
    f.edit(BROKEN, breakBlock);
    const watermarkBefore = f.parent().private.graph_pr_watermark;
    const completeBefore = f.lease().last_complete_at;
    for (let pass = 1; pass <= 2; pass += 1) {
      const report = f.run();
      assert.equal(report.sweep.complete, false, `pass ${pass}: a broken open page holds the pass`);
      assert.equal(report.sweep.reason, 'an incomplete read');
      assert.equal(f.parent().private.graph_pr_watermark, watermarkBefore, 'the watermark stays');
      assert.equal(f.lease().last_complete_at, completeBefore, 'the last complete pass stays');
      assert.deepEqual(f.broken().map(entry => [entry.issue, entry.state]), [[BROKEN, 'new']]);
    }
  });
}

test('the live order: a page broken while open holds the pass; once its task closes the pass completes; a repair settles the finding', t => {
  const f = drawn(t);
  const good = f.page(BROKEN).body;
  f.edit(BROKEN, BREAKS['END without BEGIN'].change);
  assert.equal(f.run().sweep.complete, false, 'broken while open: held');
  f.close(BROKEN);
  const closed = f.run();
  assert.equal(closed.sweep.complete, true, `closed: the pass completes (${closed.sweep.reason})`);
  assert.deepEqual(f.broken().map(entry => [entry.issue, entry.state]), [[BROKEN, 'new']]);
  // The repair: the page's markers are whole again (here the page as it was drawn).
  f.edit(BROKEN, () => good);
  const repaired = f.run();
  assert.equal(repaired.sweep.complete, true);
  assert.equal(repaired.findings.some(entry => entry.code === 'MANAGED_BLOCK_BROKEN'), false, 'the repaired page reads');
  assert.deepEqual(f.broken().map(entry => [entry.issue, entry.state]), [[BROKEN, 'resolved']], 'a complete pass settles the finding');
});

test('a closed page\'s finding the controller disposed stays disposed, and the passes stay complete', t => {
  // As on the live board: the controller disposed of both closed pages' findings ("frozen history"),
  // which kept them off the list, yet every pass stayed incomplete.
  const f = drawn(t);
  f.close(BROKEN);
  f.run();
  f.edit(BROKEN, BREAKS['END without BEGIN'].change);
  f.run();
  const [entry] = f.broken();
  f.dispose(entry.id, 'The task is closed; its page is finished history');
  for (let pass = 1; pass <= 2; pass += 1) {
    const report = f.run();
    assert.equal(report.sweep.complete, true, `pass ${pass}: complete (${report.sweep.reason})`);
    assert.deepEqual(f.broken().map(item => [item.issue, item.state]), [[BROKEN, 'disposed']], `pass ${pass} keeps the disposal`);
  }
});

test('a broken block on the programme page still holds the pass', t => {
  const f = drawn(t);
  f.edit(421, BREAKS['BEGIN without END'].change);
  const report = f.run({ code: 1 });
  assert.ok(report.findings.some(entry => entry.code === 'MANAGED_BLOCK_BROKEN' && entry.issue === 421));
  assert.equal(report.sweep.complete, false);
});

test('the next step names every shape of broken marker the finding covers', () => {
  const next = state.FINDING_CODES.MANAGED_BLOCK_BROKEN.next_action;
  for (const shape of [/missing BEGIN or END line/, /stray or malformed marker line/, /marker inside another block/, /second copy of a block/]) assert.match(next, shape);
});

test('a closed broken page with an open size finding completes every pass', t => {
  // The complete pass rechecks every page with an open size finding by drawing it again. A broken page
  // is never drawn, so that recheck held the write and kept every pass incomplete.
  const f = drawn(t);
  f.close(BROKEN);
  f.run();
  f.edit(BROKEN, BREAKS['END without BEGIN'].change);
  f.store.mutate('parent', 421, { writer: controller, change: doc => {
    doc.attention = state.foldAttention(doc.attention, { source: 'reconcile', complete: false, now: f.now(),
      seen: [{ code: 'BODY_TOO_LARGE', issue: BROKEN, diagnostics: state.bodySizeDiagnostics('x'.repeat(60000), 60000) }] });
    return doc;
  } });
  const watermarkBefore = f.parent().private.graph_pr_watermark;
  for (let pass = 1; pass <= 3; pass += 1) {
    // The third pass reads the page again, as a queued pass does once the page changes.
    if (pass === 3) f.edit(BROKEN, body => `${body}\n`);
    const report = f.run();
    assert.deepEqual((report.holds || []).map(hold => `${hold.code} ${hold.target}`), [], `pass ${pass} holds no write`);
    assert.equal(report.sweep.complete, true, `pass ${pass}: complete (${report.sweep.reason})`);
    assert.equal(f.lease().last_complete_at, f.now(), `pass ${pass} is the sweep's last complete pass`);
  }
  assert.ok(f.parent().private.graph_pr_watermark > watermarkBefore, 'the watermark moves');
  assert.deepEqual(f.broken().map(entry => [entry.issue, entry.state]), [[BROKEN, 'new']], 'the broken page is still listed');
});

// #1467 row 50 (PR 1831 G2 L6): the report names the broken shape and the line its next step needs:
// an END line with no BEGIN names that END line, and a BEGIN with no END names its BEGIN line.
test('row 50: a lone END and an unclosed BEGIN each name their own line', () => {
  const [begin, body, end] = state.renderBlock('Body.', '1.0.0').split('\n');
  assert.deepEqual(state.findStateBlock(['Intro.', '', body, end, 'After.'].join('\n')), { error: 'STATE END line with no BEGIN at line 4' });
  assert.deepEqual(state.findStateBlock(['Intro.', begin, body, 'After.'].join('\n')), { error: 'STATE block BEGIN without END (BEGIN at line 2)' });
  assert.equal(state.findStateBlock(['Intro.', begin, body, end].join('\n')).block.body, 'Body.', 'a whole block still reads');
});
