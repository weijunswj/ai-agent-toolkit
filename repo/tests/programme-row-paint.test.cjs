'use strict';

// Draw on write: a controller write shows on the board in the same command, without a full pass. The
// row painter (programme-row-paint.cjs) draws the task's STATE block and its PROGRAMME GRAPH row from
// the stored documents alone; every page writer (the painter, the computer's refresh, the cloud sweep
// and the nightly audit) follows one rule (pageWriteDecision): only a holder draws, a frozen page is
// never drawn by the painter, a broken block is the pass's to report, and no writer draws a page from
// an older store revision than the page shows. Rows follow the invariant model's closure matrix.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');

const PARENT = 421;
const LIVE = 423;
const TASK = 424;
const LANE = 425;
const VERSION = '3.9.0';
const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const lane = { session: 'lane-1', prefix: 'INT-TK422-' };
const { laneSettingsHome } = require('./support/lane-settings.cjs');
const temps = [];
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'row-paint-')); temps.push(dir); return dir; };
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });

// A board drawn once by a full pass: #423 under a live G1 gate, #424 queued, #425 delegated to a lane,
// and `quiet` more queued tasks from #500 on (a larger board).
function fixture({ quiet = 0 } = {}) {
  const repository = 'acme/app';
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  const catalogue = [
    { issue: LIVE, class: 'COMMITTED', parent: PARENT, order: 1 },
    { issue: TASK, class: 'COMMITTED', parent: PARENT, order: 2 },
    { issue: LANE, class: 'COMMITTED', parent: PARENT, order: 3, owner_prefix: lane.prefix },
    ...Array.from({ length: quiet }, (_, at) => ({ issue: 500 + at, class: 'COMMITTED', parent: PARENT, order: 4 + at })),
  ];
  const binding = state.validateBinding({
    schema: state.SCHEMA.bindingV2, repository, governance: 'enabled', parents: [{ issue: PARENT, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'],
  });
  github.addIssue(PARENT, { body: '## CURRENT\n' });
  for (const outcome of catalogue) github.addIssue(outcome.issue, { title: `Task ${outcome.issue}`, parent: PARENT, body: `Task ${outcome.issue}.\n` });
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => new Date(github.clock).toISOString(), toolkitVersion: VERSION });
  store.write('parent', PARENT, state.claimDocument(state.newParent({ repository, parentIssue: PARENT, outcomes: catalogue }), controller, {}), { sha: null, previous: null });
  const live = state.newChild({ repository, outcome: catalogue[0] });
  Object.assign(live, { lifecycle: 'ACTIVE', next_action: 'Executor: build slice one' });
  store.write('child', LIVE, live, { sha: null, previous: null });
  store.write('child', TASK, state.newChild({ repository, outcome: catalogue[1] }), { sha: null, previous: null });
  store.write('child', LANE, state.newChild({ repository, outcome: catalogue[2] }), { sha: null, previous: null });
  for (const outcome of catalogue.slice(3)) store.write('child', outcome.issue, state.newChild({ repository, outcome }), { sha: null, previous: null });
  // Gate starts on several tasks: this computer has 9 lanes, Toolkit's default.
  // `pauses` holds every wait the painter asked for (no test sleeps); `writesFile`, when a test sets it, is this
  // computer's hourly count of content writes (programme-row-paint.cjs ContentWrites).
  const fx = { github, store, binding, output: '', errors: '', lanesHome: laneSettingsHome({ repository, directory: tmp() }), pauses: [], writesFile: null };
  fx.parent = () => store.read('parent', PARENT).doc;
  fx.child = n => store.read('child', n).doc;
  fx.page = n => github.issues.get(n).body;
  fx.patch = value => { const file = path.join(tmp(), 'patch.json'); fs.writeFileSync(file, JSON.stringify(value)); return file; };
  fx.run = (argv, as = controller) => {
    fx.output = '';
    const deps = { transport: github, binding, originUrl: 'https://github.com/acme/app.git', settingsHome: fx.lanesHome, repoRoot: tmp(), toolkitVersion: VERSION, lockFile: path.join(tmp(), 'pass.lock'),
      environment: {}, localAppData: tmp(), now: () => new Date(github.clock).toISOString(), pause: ms => { fx.pauses.push(ms); }, ...(fx.writesFile ? { contentWritesFile: fx.writesFile } : {}), stdout: { write: text => { fx.output += text; } }, stderr: { write: text => { fx.errors += text; } } };
    const session = as ? ['--session', as.session, ...(as.prefix !== controller.prefix ? ['--prefix', as.prefix] : []), '--controller'] : [];
    cli.main([...argv, ...session, '--json'], deps);
    return JSON.parse(fx.output.split(/\n(?=\{)/).at(-1));
  };
  // A full pass, as the parent's holder runs it; `pageWriter` names which pass it stands for.
  fx.pass = (pageWriter = 'refresh') => new state.Reconciler({ store, reader: new state.ProgrammeGraphReader({ transport: github, repository }), mutator: new state.GitHubMutator({ transport: github, repository }),
    binding, writer: controller, toolkitVersion: VERSION, now: () => new Date(github.clock).toISOString(), pageWriter }).run({ apply: true });
  const first = fx.pass();
  assert.equal(first.holds.length, 0, JSON.stringify(first.holds));
  return fx;
}

// The calls a command made after its own state write: every call after the last one to the task's
// stored document (its write's read-back), up to the handover refresh every write already ends with
// (it starts by reading the parent document, then the task's, again; the painter's own read of the
// parent's fence is followed by its edits).
function afterWrite(fx, before, issue) {
  const calls = fx.github.calls.slice(before);
  const write = calls.findIndex(call => call.method === 'PUT' && call.path.endsWith(`issue-${issue}.json`));
  const start = calls.findIndex((call, at) => at > write && call.path.includes(`issue-${issue}.json`)) + 1;
  const end = calls.findIndex((call, at) => at >= start && call.path.includes(`parent-${PARENT}.json`) && calls[at + 1]?.path.includes(`issue-${issue}.json`));
  return calls.slice(start, end === -1 ? calls.length : end);
}
const edits = (calls, issue) => calls.filter(call => call.method === 'PATCH' && call.path === `repos/acme/app/issues/${issue}`);
// The revisions a page shows, read from its own markers (the line each drawing carries).
const shownTask = body => Number(/<!-- programme-state child=\d+@(\d+) -->/.exec(body)?.[1] ?? NaN);
const shownRow = (body, issue) => Number(new RegExp(`<!-- programme-state parent=\\d+@\\d+ children=(?:[\\d:]+,)*${issue}:(\\d+)`).exec(body)?.[1] ?? NaN);
const shownCurrent = body => Number(/_Generated from the programme state \(revision (\d+)\)\./.exec(body)?.[1] ?? NaN);
const rowOf = (body, issue) => body.split('\n').find(line => line.startsWith('|') && line.includes(`|#${issue}|`));
// GitHub fact reads the painter never makes: pull requests, comments, sub-issue lists, timelines, searches.
const FACT_READ = /\/(?:pulls|comments|sub_issues|timeline|events|search)\b|^search\/|closedByPullRequestsReferences|timelineItems/;


test('update draws the task block and its row in the same command, with at most 6 requests and no fact reads', () => {
  const fx = fixture();
  const untouched = rowOf(fx.page(PARENT), LIVE);
  const before = fx.github.calls.length;
  const result = fx.run(['update', '--issue', String(TASK), '--patch', fx.patch({ lifecycle: 'ACTIVE', next_action: 'Controller: assign G0' })]);
  const revision = fx.child(TASK).revision;
  assert.equal(result.paint?.task?.outcome, 'DONE', JSON.stringify(result.paint));
  assert.equal(result.paint.parent.outcome, 'DONE', JSON.stringify(result.paint));
  assert.equal(shownTask(fx.page(TASK)), revision, 'the task page shows the revision just written');
  assert.equal(shownRow(fx.page(PARENT), TASK), revision, 'the programme page names the revision its row was drawn from');
  assert.match(rowOf(fx.page(PARENT), TASK), /\|NEXT UP\|/, 'the row shows the started task');
  assert.equal(rowOf(fx.page(PARENT), LIVE), untouched, 'the other rows stay as drawn');
  const calls = afterWrite(fx, before, TASK);
  assert.ok(calls.length <= 6, `${calls.length} requests: ${calls.map(call => `${call.method} ${call.path}`).join(', ')}`);
  assert.deepEqual(calls.filter(call => FACT_READ.test(call.path) || FACT_READ.test(String(call.body?.query || ''))), [], 'no GitHub fact reads');
  assert.equal(edits(calls, TASK).length + edits(calls, PARENT).length, 2, 'two edits, both counted');
  // The painter draws what a full pass draws: the next pass draws the same block and row (its own
  // revision aside, since a pass records what it read in the task's document).
  const stateText = body => state.findStateBlock(body).block.body.split(/\r?\n/).filter(line => !/programme-state child=|State revision/.test(line));
  const drawn = [stateText(fx.page(TASK)), rowOf(fx.page(PARENT), TASK)];
  fx.pass();
  assert.deepEqual([stateText(fx.page(TASK)), rowOf(fx.page(PARENT), TASK)], drawn);
});

test('a live gate adds one store read for its checkpoint time and stays within 6 requests', () => {
  const fx = fixture();
  fx.run(['assign', '--issue', String(LIVE), '--assignment', 'g1-423-a', '--role', 'G1']);
  const before = fx.github.calls.length;
  const result = fx.run(['update', '--issue', String(LIVE), '--patch', fx.patch({ next_action: 'Executor: build slice two' })]);
  assert.equal(result.paint.task.outcome, 'DONE', JSON.stringify(result.paint));
  const calls = afterWrite(fx, before, LIVE);
  assert.ok(calls.length <= 6, `${calls.length} requests: ${calls.map(call => `${call.method} ${call.path}`).join(', ')}`);
  assert.equal(calls.filter(call => String(call.body?.query || '').includes('journalTimes')).length, 1, 'one journal read');
});

test('a row whose text is unchanged sends no edit', () => {
  const fx = fixture();
  const patch = fx.patch({ lifecycle: 'ACTIVE', next_action: 'Controller: assign G0' });
  fx.run(['update', '--issue', String(TASK), '--patch', patch]);
  const drawn = [fx.page(TASK), fx.page(PARENT)];
  const before = fx.github.calls.length;
  const again = fx.run(['update', '--issue', String(TASK), '--patch', patch]);
  assert.equal(again.outcome, 'NOOP');
  assert.deepEqual([again.paint?.task?.outcome, again.paint?.parent?.outcome], ['UNCHANGED', 'UNCHANGED'], JSON.stringify(again.paint));
  const calls = fx.github.calls.slice(before);
  assert.equal(edits(calls, TASK).length + edits(calls, PARENT).length, 0);
  assert.deepEqual([fx.page(TASK), fx.page(PARENT)], drawn);
});

// #1467 row 232 (owner, 22 Dec 2026, INT-TK1467-5): Last Updated moves only when the task is worked on. The pass
// counted a record comment as work (agents post with the owner's account), and the painter kept any later time
// the page showed, so the two drew different times. Red on 41ad7d4: the pass drew the comment's time, and the
// painter kept a later time an older drawing left on the page.
test('red-first (#1467 row 232): the pass and the painter draw the same Last Updated, the last real work, whatever comments or the page say', () => {
  const fx = fixture();
  const HOUR = 3600 * 1000;
  const cell = () => rowOf(fx.page(PARENT), LIVE).split('|')[5];
  const sgt = at => new Date(Date.parse(at) + 8 * HOUR).toISOString().slice(0, 16).replace('T', ' ');
  fx.run(['assign', '--issue', String(LIVE), '--assignment', 'g1-423-a', '--role', 'G1']);
  const worked = sgt(fx.child(LIVE).private.worked_at);
  assert.equal(cell(), worked, 'the painter draws the gate start');
  fx.github.clock += 3 * HOUR;
  fx.github.addComment(LIVE, { body: 'INT-TK421-9 OWNER-DECISION: a record\n---\nWhat was decided.' });
  fx.pass();
  assert.equal(cell(), worked, 'the pass: a record comment is no work');
  // A row an older Toolkit drew from a comment shows a later time: the next drawing corrects it to the last real work, never keeps it or takes now.
  const page = fx.page(PARENT);
  const { block } = state.findStateBlock(page);
  const later = rowOf(page, LIVE).replace(`|${worked}|`, `|${sgt(new Date(fx.github.clock).toISOString())}|`);
  fx.github.issues.get(PARENT).body = `${page.slice(0, block.start)}${state.renderBlock(block.body.replace(rowOf(page, LIVE), later), VERSION, state.BLOCK_NAME)}${page.slice(block.end)}`;
  assert.notEqual(cell(), worked);
  fx.github.clock += HOUR;
  const result = fx.run(['update', '--issue', String(LIVE), '--patch', fx.patch({ next_action: 'Executor: build slice two' })]);
  assert.equal(result.paint.parent.outcome, 'DONE', JSON.stringify(result.paint));
  assert.equal(cell(), worked, 'the painter: a next action is no work, and the page\'s later time is not kept');
  fx.pass();
  assert.equal(cell(), worked, 'the pass draws the same time');
  assert.match(fx.page(PARENT), /Last Updated is when the task was last worked on: a gate started, returned or was reviewed, a pull request opened, got a push, merged or closed, or a UAT result came in\. Comments, records, row ticks, blockers, releases and next actions never move it\./);
});

for (const writer of ['refresh', 'sweep', 'audit']) {
  test(`a ${writer} pass holding an older snapshot skips the page a later write drew, and the next pass draws it`, () => {
    const fx = fixture();
    // The store moves on without the painter, so the next pass has pages to draw.
    fx.store.mutate('child', TASK, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, lifecycle: 'ACTIVE', next_action: 'Controller: assign G0' }) });
    let armed = false, fired = false, newer = null;
    fx.github.intercept((call, github) => {
      if (fired) return undefined;
      // The pass has drawn the programme page; it reads the task page next.
      if (call.method === 'PATCH' && call.path === `repos/acme/app/issues/${PARENT}`) armed = true;
      if (armed && call.method === 'GET' && call.path === `repos/acme/app/issues/${TASK}`) {
        fired = true;
        // A controller write lands now, and its page shows the newer revision (as the painter draws it).
        const { doc } = fx.store.mutate('child', TASK, { writer: controller, parentDoc: fx.parent(), change: current => ({ ...current, next_action: 'Controller: assign G1' }) });
        newer = doc.revision;
        const issue = github.issues.get(TASK);
        const { block } = state.findStateBlock(issue.body);
        const outcome = fx.parent().outcomes.find(entry => entry.issue === TASK);
        issue.body = `${issue.body.slice(0, block.start)}${state.renderBlock(state.renderChildBlockBody(doc, outcome), VERSION)}${issue.body.slice(block.end)}`;
      }
      return undefined;
    });
    const report = fx.pass(writer);
    assert.ok(fired, 'the write landed mid-pass');
    assert.equal(shownTask(fx.page(TASK)), newer, 'the pass did not draw its older snapshot over the newer page');
    const skipped = report.results.filter(entry => entry.target?.issue === TASK && entry.kind === 'replace_block');
    assert.ok(skipped.some(entry => entry.outcome === 'SKIPPED' && /newer than this pass read/.test(entry.detail || '')), JSON.stringify(skipped));
    assert.equal(report.holds.length, 0, 'a skipped newer page holds nothing');
    fx.pass(writer);
    assert.equal(shownTask(fx.page(TASK)), fx.child(TASK).revision);
  });
}

// A busy board: a controller write lands during every pass. The programme page shows every task's row,
// so each write puts it ahead of the pass's snapshot; the pass draws it from the newer stored documents
// instead of skipping it, so what only a pass reads (here CURRENT's attention line, raised by a broken
// block on #423) reaches the page while the controller is busy. `at` is where in the pass the write
// lands: before the pass reads the page, or while its write intent is recorded, before the re-read.
const ATTENTION_LINE = fx => (state.findStateBlock(fx.page(PARENT), state.CURRENT_BLOCK_NAME).block?.body || '').split('\n').find(line => line.includes(' · Holds: ')) || '';
// The store moves on before each pass (`arm`), so the pass has the programme page to draw; with
// `every`, a write lands on each re-read of the page after `after`, not only the first (with a number, on
// that many re-reads).
function busyBoard(fx, after, every = false) {
  let armed = false, firing = false, writes = 0, arms = 0;
  fx.github.intercept(call => {
    if (firing || !armed) return undefined;
    if (call.method === after.method && call.path.includes(after.path)) { armed = 'due'; return undefined; }
    if (armed === 'due' && call.method === 'GET' && call.path === `repos/acme/app/issues/${PARENT}`) {
      firing = true; armed = typeof every === 'number' ? writes + 1 < every : every;
      fx.run(['update', '--issue', String(TASK), '--patch', fx.patch({ lifecycle: 'ACTIVE', next_action: `Controller: step ${writes += 1}` })]);
      firing = false;
    }
    return undefined;
  });
  const arm = (busy = true) => {
    fx.store.mutate('child', TASK, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, lifecycle: 'ACTIVE', next_action: `Controller: pass step ${arms += 1}` }) });
    armed = busy;
  };
  return { arm, writes: () => writes, firing: () => firing };
}
// The page phase reads the parent's stored fence just before it reads the page, and records its write
// intent in the parent's document just before it reads the page again to write it.
const WRITE_LANDS = { 'before the pass reads the page': { method: 'GET', path: `parent-${PARENT}.json` }, 'while the pass records its write': { method: 'PUT', path: `parent-${PARENT}.json` } };
for (const [at, after] of Object.entries(WRITE_LANDS)) {
  test(`busy board, a write landing ${at}: every pass draws the programme page from the newer stored documents`, () => {
    const fx = fixture();
    breakBlock(fx, LIVE);
    const busy = busyBoard(fx, after);
    for (let pass = 1; pass <= 3; pass += 1) {
      fx.github.clock += 600000;
      busy.arm();
      const report = fx.pass('sweep');
      assert.equal(busy.writes(), pass, 'a controller write landed during the pass');
      const effects = report.results.filter(entry => entry.kind === 'replace_block' && entry.target?.issue === PARENT);
      assert.ok(effects.every(entry => entry.outcome !== 'SKIPPED'), `pass ${pass}: ${JSON.stringify(effects)}`);
      assert.ok(ATTENTION_LINE(fx).includes(state.attentionLine(fx.parent().attention, new Date(fx.github.clock).toISOString())), `pass ${pass}: ${ATTENTION_LINE(fx)}`);
      assert.equal(shownRow(fx.page(PARENT), TASK), fx.child(TASK).revision, `pass ${pass}: the newer row stays`);
    }
  });
}

// The catch-up and the skip check before it read only the stored documents of the rows the page shows
// newer than the pass's snapshot: on a large board (342 tasks on a live one) a write landing mid-pass
// costs one or two store reads, not one per task the page shows.
for (const [at, after] of Object.entries(WRITE_LANDS)) {
  test(`busy board of 40 more tasks, a write landing ${at}: the catch-up reads only the moved rows`, () => {
    const fx = fixture({ quiet: 40 });
    const busy = busyBoard(fx, after);
    let taskReads = 0;
    // The pass's own reads of task documents; the controller command's are not the pass's.
    fx.github.intercept(call => { if (!busy.firing() && call.method === 'GET' && /contents\/state\/acme\/app\/issue-\d+\.json/.test(call.path)) taskReads += 1; return undefined; });
    const pass = busyWrite => {
      fx.github.clock += 600000;
      busy.arm(busyWrite);
      taskReads = 0;
      const report = fx.pass('sweep');
      assert.equal(report.holds.length, 0, JSON.stringify(report.holds));
      return taskReads;
    };
    const quiet = pass(false);
    assert.equal(busy.writes(), 0);
    const caughtUp = pass(true);
    assert.equal(busy.writes(), 1, 'a controller write landed during the pass');
    assert.equal(shownRow(fx.page(PARENT), TASK), fx.child(TASK).revision, 'the page shows the newer row');
    assert.ok(caughtUp - quiet <= 2, `the catch-up read ${caughtUp - quiet} more task documents than a quiet pass (${quiet}), on a board of ${fx.parent().outcomes.length} tasks`);
  });
}

// Writes in both short windows of a pass, under the first drawing's write and under the second's, are each
// caught up: the third drawing draws the page, rather than skipping it until a quiet pass.
test('busy board, writes under the first and the second drawing\'s write: the page is drawn in the same pass', () => {
  const fx = fixture();
  breakBlock(fx, LIVE);
  // Under the first write (caught up), before the second drawing's read (caught up there) and under its write.
  const busy = busyBoard(fx, WRITE_LANDS['while the pass records its write'], 3);
  for (let pass = 1; pass <= 2; pass += 1) {
    busy.arm(pass === 1);
    fx.github.clock += 600000;
    const before = busy.writes();
    const report = fx.pass('sweep');
    assert.equal(busy.writes() - before, pass === 1 ? 3 : 0, 'the writes landed in both windows');
    const effects = report.results.filter(entry => entry.kind === 'replace_block' && entry.target?.issue === PARENT);
    assert.ok(effects.length && effects.every(entry => entry.outcome !== 'SKIPPED'), `pass ${pass}: ${JSON.stringify(effects)}`);
    assert.equal(report.holds.length, 0, JSON.stringify(report.holds));
    assert.ok(ATTENTION_LINE(fx).includes(state.attentionLine(fx.parent().attention, new Date(fx.github.clock).toISOString())), `pass ${pass}: ${ATTENTION_LINE(fx)}`);
    assert.equal(shownRow(fx.page(PARENT), TASK), fx.child(TASK).revision, `pass ${pass}: the newest row is drawn`);
    assert.equal(fx.parent().pending_effects.length, 0, 'no write intent is left open');
  }
});

test('busy board, the page moving again under every drawing is skipped after the last, never drawn over', () => {
  const fx = fixture();
  const busy = busyBoard(fx, WRITE_LANDS['while the pass records its write'], true);
  busy.arm();
  fx.github.clock += 600000;
  const report = fx.pass('sweep');
  // Under the first write, then before each further drawing's read and under its write: three drawings in all.
  assert.equal(busy.writes(), 5);
  const effects = report.results.filter(entry => entry.kind === 'replace_block' && entry.target?.issue === PARENT);
  assert.deepEqual(effects.map(entry => entry.outcome), ['SKIPPED'], JSON.stringify(effects));
  assert.equal(report.holds.length, 0);
  assert.equal(shownRow(fx.page(PARENT), TASK), fx.child(TASK).revision, 'the newest row stays');
  assert.equal(fx.parent().pending_effects.length, 0, 'no write intent is left open');
});

test('a concurrent edit of the programme page is drawn once more, then marked redraw-due for the next pass', () => {
  const fx = fixture();
  // Another writer puts back the programme page as it was (an older drawing plus a note) right after
  // each of the painter's edits, until `reverts` runs out.
  let reverts = 0, pending = null;
  const note = '\nA note the owner added.\n';
  fx.github.intercept((call, github) => {
    const issue = github.issues.get(PARENT);
    if (call.method === 'PATCH' && call.path === `repos/acme/app/issues/${PARENT}` && reverts > 0) { reverts -= 1; pending = issue.body; }
    if (call.path === 'graphql' && String(call.body?.query).includes('paintPages') && pending !== null) {
      issue.body = pending.includes(note) ? pending : `${pending}${note}`;
      pending = null;
    }
    return undefined;
  });
  // Once: the painter reads the page back, draws its row again over the other writer's page and keeps the note.
  reverts = 1;
  let before = fx.github.calls.length;
  const once = fx.run(['update', '--issue', String(TASK), '--patch', fx.patch({ lifecycle: 'ACTIVE', next_action: 'Controller: assign G0' })]);
  assert.equal(once.paint.parent.outcome, 'DONE', JSON.stringify(once.paint));
  assert.equal(edits(fx.github.calls.slice(before), PARENT).length, 2, 'drawn, then drawn once more');
  assert.ok(fx.page(PARENT).includes('A note the owner added.'), 'the other writer\'s text is kept');
  assert.equal(shownRow(fx.page(PARENT), TASK), fx.child(TASK).revision);
  assert.deepEqual(fx.child(TASK).pending_effects, []);
  // Every time: one retry, then the mark.
  reverts = 2;
  before = fx.github.calls.length;
  const twice = fx.run(['update', '--issue', String(TASK), '--patch', fx.patch({ next_action: 'Controller: assign G1' })]);
  assert.equal(twice.paint.parent.outcome, 'NOT_DONE', JSON.stringify(twice.paint));
  assert.equal(twice.paint.parent.marked, true);
  assert.equal(edits(fx.github.calls.slice(before), PARENT).length, 2, 'drawn once, retried once, then left');
  assert.notEqual(shownRow(fx.page(PARENT), TASK), fx.child(TASK).revision, 'the row is behind');
  const marks = fx.child(TASK).pending_effects.filter(effect => effect.kind === 'replace_block' && effect.target.issue === PARENT);
  assert.equal(marks.length, 1, JSON.stringify(fx.child(TASK).pending_effects));
  // The next pass reads the marked task, draws the row and clears the mark.
  const pass = fx.pass('sweep');
  assert.equal(pass.holds.length, 0, JSON.stringify(pass.holds));
  assert.deepEqual(fx.child(TASK).pending_effects, []);
  assert.equal(shownRow(fx.page(PARENT), TASK), fx.child(TASK).revision);
  assert.ok(fx.page(PARENT).includes('A note the owner added.'));
});

test('a takeover between the command write and its edits leaves both pages to the new holder', () => {
  const fx = fixture();
  const other = { session: 'controller-2', prefix: controller.prefix };
  let fired = false;
  // The takeover lands as the painter reads the pages, after the command's own state write.
  fx.github.intercept(call => {
    if (fired || call.path !== 'graphql' || !String(call.body?.query || '').includes('paintPages')) return undefined;
    fired = true;
    const read = fx.store.read('parent', PARENT);
    fx.store.write('parent', PARENT, { ...read.doc, fence: { ...read.doc.fence, epoch: read.doc.fence.epoch + 1, holder_session: other.session } }, { sha: read.sha, previous: read.doc });
    return undefined;
  });
  const drawn = [fx.page(TASK), fx.page(PARENT)];
  const before = fx.github.calls.length;
  const result = fx.run(['update', '--issue', String(TASK), '--patch', fx.patch({ lifecycle: 'ACTIVE', next_action: 'Controller: assign G0' })]);
  assert.ok(fired, 'the takeover landed');
  const calls = fx.github.calls.slice(before);
  assert.equal(edits(calls, TASK).length + edits(calls, PARENT).length, 0, 'no edit from a session that no longer holds the parent');
  assert.deepEqual([result.paint?.task?.outcome, result.paint?.parent?.outcome], ['NOT_DRAWN', 'NOT_DRAWN'], JSON.stringify(result.paint));
  assert.deepEqual([fx.page(TASK), fx.page(PARENT)], drawn);
});

// ---- Two writes close together (#1808 row 309) ----

// Runs `second` once, as the painter of the next command reads its pages: after that command's own state write.
function between(fx, second) {
  let fired = false;
  fx.github.intercept(call => {
    if (fired || call.path !== 'graphql' || !String(call.body?.query || '').includes('paintPages')) return undefined;
    fired = true;
    second();
    return undefined;
  });
  return () => fired;
}
// A write to the parent record itself, as any command that changes it makes.
const parentWrite = (fx, change = doc => ({ ...doc, outcomes: doc.outcomes.map(entry => (entry.issue === TASK ? { ...entry, order: 9 } : entry)) }), writer = controller) =>
  fx.store.mutate('parent', PARENT, { writer, change });

test('red-first (#1808 row 309): of two writes on two tasks the later one drawn first leaves neither row old', () => {
  const fx = fixture();
  let later = null;
  const fired = between(fx, () => { parentWrite(fx); later = fx.run(['update', '--issue', String(LIVE), '--patch', fx.patch({ next_action: 'Executor: build slice two' })]); });
  const before = fx.github.calls.length;
  const first = fx.run(['update', '--issue', String(TASK), '--patch', fx.patch({ lifecycle: 'ACTIVE', next_action: 'Controller: assign G0' })]);
  assert.ok(fired());
  assert.equal(later.paint.parent.outcome, 'DONE', JSON.stringify(later.paint));
  assert.equal(first.paint.parent.outcome, 'DONE', JSON.stringify(first.paint));
  for (const issue of [LIVE, TASK]) assert.equal(shownRow(fx.page(PARENT), issue), fx.child(issue).revision, `#${issue}'s row is the one just written`);
  assert.equal(state.shownRevisions(fx.page(PARENT)).parent.revision, fx.parent().revision, 'and the page never goes back to the older parent record');
  assert.equal(edits(fx.github.calls.slice(before), PARENT).length, 2, 'one edit each');
  assert.deepEqual(fx.child(TASK).pending_effects, [], 'nothing is left for a pass');
});

test('red-first (#1808 row 309): a later write drawn between the page read and the edit is not lost, nor is this row', () => {
  const fx = fixture();
  let armed = true;
  fx.github.intercept(call => {
    if (!armed || call.method !== 'PATCH' || call.path !== `repos/acme/app/issues/${PARENT}`) return undefined;
    armed = false;
    parentWrite(fx);
    fx.run(['update', '--issue', String(LIVE), '--patch', fx.patch({ next_action: 'Executor: build slice two' })]);
    return undefined;
  });
  const first = fx.run(['update', '--issue', String(TASK), '--patch', fx.patch({ lifecycle: 'ACTIVE', next_action: 'Controller: assign G0' })]);
  assert.equal(first.paint.parent.outcome, 'DONE', JSON.stringify(first.paint));
  for (const issue of [LIVE, TASK]) assert.equal(shownRow(fx.page(PARENT), issue), fx.child(issue).revision, `#${issue}`);
});

test('red-first (#1808 row 309): the attention line and the queue numbers are drawn from the newer parent record too', () => {
  const fx = fixture();
  const { RowPainter } = require('../../skills/github-program-reconciler/scripts/programme-row-paint.cjs');
  const painter = () => new RowPainter({ transport: fx.github, repository: 'acme/app', store: fx.store, writer: { ...controller, epoch: fx.parent().fence.epoch }, version: VERSION, now: () => new Date(fx.github.clock).toISOString(), pause: () => {} });
  const older = fx.parent();
  parentWrite(fx);
  fx.run(['update', '--issue', String(LIVE), '--patch', fx.patch({ next_action: 'Executor: build slice two' })]);
  assert.equal(painter().paintAttention({ parentDoc: older }).current.outcome, 'DONE');
  assert.equal(shownCurrent(fx.page(PARENT)), fx.parent().revision);
  assert.match(painter().paintNumbers({ parentDoc: older }).graph.outcome, /^(?:DONE|UNCHANGED)$/);
});

test('#1808 row 309: a page that already shows this task as newly written is left alone, and a row not drawn is named', () => {
  const fx = fixture();
  // Another writer drew this very write, or a newer one, from a newer parent record.
  for (const [ahead, action] of [[0, 'assign G0'], [3, 'assign G1']]) {
    let drawn = null;
    const page = fx.github.issues.get(PARENT);
    between(fx, () => {
      parentWrite(fx, doc => ({ ...doc, outcomes: doc.outcomes.map(entry => (entry.issue === LANE ? { ...entry, order: 20 + ahead } : entry)) }));
      const { block } = state.findStateBlock(page.body);
      const revision = fx.child(TASK).revision + ahead;
      const body = block.body.replace(/parent=(\d+)@\d+/, `parent=$1@${fx.parent().revision}`).replace(new RegExp(`${TASK}:\\d+`), `${TASK}:${revision}`);
      page.body = drawn = `${page.body.slice(0, block.start)}${state.renderBlock(body, VERSION)}${page.body.slice(block.end)}`;
    });
    const result = fx.run(['update', '--issue', String(TASK), '--patch', fx.patch({ lifecycle: 'ACTIVE', next_action: `Controller: ${action}` })]);
    assert.equal(result.paint.parent.outcome, 'SKIPPED', JSON.stringify(result.paint));
    assert.match(result.paint.parent.detail, new RegExp(`^the graph row of #${TASK} was not drawn: the page shows `));
    assert.equal(fx.page(PARENT), drawn);
    fx.pass();
  }
});

test('#1808 row 309: a parent record another session took over in between is never drawn from', () => {
  const fx = fixture();
  between(fx, () => {
    parentWrite(fx);
    fx.run(['update', '--issue', String(LIVE), '--patch', fx.patch({ next_action: 'Executor: build slice two' })]);
    const read = fx.store.read('parent', PARENT);
    fx.store.write('parent', PARENT, { ...read.doc, fence: { ...read.doc.fence, epoch: read.doc.fence.epoch + 1, holder_session: 'controller-2' } }, { sha: read.sha, previous: read.doc });
  });
  const result = fx.run(['update', '--issue', String(TASK), '--patch', fx.patch({ lifecycle: 'ACTIVE', next_action: 'Controller: assign G0' })]);
  assert.deepEqual([result.paint.task.outcome, result.paint.parent.outcome], ['NOT_DRAWN', 'NOT_DRAWN'], JSON.stringify(result.paint));
  assert.match(result.paint.parent.detail, /^the graph row of #424 was not drawn: the parent changed holder/);
  assert.ok(shownRow(fx.page(PARENT), TASK) < fx.child(TASK).revision);
});

for (const status of [403, 429]) {
  test(`an edit GitHub refuses with ${status} is not retried: the command sends no more edits and marks both pages`, () => {
    const fx = fixture();
    const before = fx.github.calls.length;
    fx.github.intercept(call => (call.method === 'PATCH' && call.path === `repos/acme/app/issues/${TASK}` ? { status, json: { message: 'You have exceeded a secondary rate limit.' } } : undefined));
    const result = fx.run(['update', '--issue', String(TASK), '--patch', fx.patch({ lifecycle: 'ACTIVE', next_action: 'Controller: assign G0' })]);
    const calls = fx.github.calls.slice(before);
    assert.equal(edits(calls, TASK).length, 1, 'the refused edit is sent once');
    assert.equal(edits(calls, PARENT).length, 0, 'no edit after a refusal');
    assert.deepEqual([result.paint?.task?.outcome, result.paint?.parent?.outcome], ['NOT_DONE', 'NOT_DONE'], JSON.stringify(result.paint));
    assert.deepEqual([result.paint.task.marked, result.paint.parent.marked], [true, true], 'both pages are marked for the next pass');
    assert.ok(result.paint.task.detail.includes(`refused the edit (${status})`), result.paint.task.detail);
  });
}

// GitHub refuses a request under a rate limit in several shapes (its REST and GraphQL rate-limit docs): a 429,
// a 403 that asks to retry later or shows the limit spent, or a GraphQL 200 whose errors name the limit.
const withHeaders = (answer, headers) => Object.defineProperty(answer, 'headers', { value: headers, enumerable: false });
const LIMITED_READS = {
  '429': () => ({ status: 429, json: { message: 'You have exceeded a secondary rate limit.' } }),
  '403 asking to retry later': () => withHeaders({ status: 403, json: { message: 'Forbidden' } }, { 'retry-after': '60' }),
  '403 with the limit spent': () => withHeaders({ status: 403, json: { message: 'Forbidden' } }, { 'x-ratelimit-remaining': '0' }),
  'GraphQL 200 that names the limit': () => ({ status: 200, json: { data: null, errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded for user ID 1.' }] } }),
  // Each of the two below is read by one branch of rateLimited alone: its error message, or the spent limit.
  'GraphQL 200 whose error message alone names the limit': () => ({ status: 200, json: { data: null, errors: [{ message: 'API rate limit exceeded for user ID 1.' }] } }),
  'GraphQL 200 with errors and the limit spent': () => withHeaders({ status: 200, json: { data: null, errors: [{ type: 'INTERNAL', message: 'Something went wrong.' }] } }, { 'x-ratelimit-remaining': '0' }),
};
const pageReads = (calls, issue) => calls.filter(call => call.method === 'GET' && call.path === `repos/acme/app/issues/${issue}`);
const paintReads = calls => calls.filter(call => call.path === 'graphql' && String(call.body?.query || '').includes('paintPages'));
for (const [shape, answer] of Object.entries(LIMITED_READS)) {
  test(`a page read GitHub refuses under a rate limit (${shape}) stops the drawing: no REST reads, no edits, both pages marked`, () => {
    const fx = fixture();
    fx.github.intercept(call => (call.path === 'graphql' && String(call.body?.query || '').includes('paintPages') ? answer() : undefined));
    const drawn = [fx.page(TASK), fx.page(PARENT)];
    const before = fx.github.calls.length;
    const result = fx.run(['update', '--issue', String(TASK), '--patch', fx.patch({ lifecycle: 'ACTIVE', next_action: 'Controller: assign G0' })]);
    const calls = afterWrite(fx, before, TASK);
    assert.equal(paintReads(calls).length, 1, 'the refused read is sent once');
    assert.deepEqual([...pageReads(calls, TASK), ...pageReads(calls, PARENT)], [], 'no REST page reads into the limit');
    assert.equal(edits(calls, TASK).length + edits(calls, PARENT).length, 0, 'no edits after a refused read');
    assert.deepEqual([result.paint?.task?.outcome, result.paint?.parent?.outcome], ['NOT_DONE', 'NOT_DONE'], JSON.stringify(result.paint));
    assert.deepEqual([result.paint.task.marked, result.paint.parent.marked], [true, true], 'both pages are marked for the next pass');
    assert.match(result.paint.task.detail, /refused the page read \(\d+\) under its rate limit/);
    assert.deepEqual([fx.page(TASK), fx.page(PARENT)], drawn);
    // The next pass draws both pages and clears the marks.
    const pass = fx.pass('sweep');
    assert.equal(pass.holds.length, 0, JSON.stringify(pass.holds));
    assert.equal(shownTask(fx.page(TASK)), fx.child(TASK).revision);
    assert.equal(shownRow(fx.page(PARENT), TASK), fx.child(TASK).revision);
    assert.deepEqual(fx.child(TASK).pending_effects, []);
  });
}

test('a page read GitHub refuses for want of permission (a 403 with no rate-limit sign) is read over REST and drawn', () => {
  const fx = fixture();
  fx.github.intercept(call => (call.path === 'graphql' && String(call.body?.query || '').includes('paintPages') ? { status: 403, json: { message: 'Resource not accessible by integration' } } : undefined));
  const before = fx.github.calls.length;
  const result = fx.run(['update', '--issue', String(TASK), '--patch', fx.patch({ lifecycle: 'ACTIVE', next_action: 'Controller: assign G0' })]);
  const calls = afterWrite(fx, before, TASK);
  assert.ok(pageReads(calls, TASK).length && pageReads(calls, PARENT).length, 'the pages are read over REST');
  assert.deepEqual([result.paint?.task?.outcome, result.paint?.parent?.outcome], ['DONE', 'DONE'], JSON.stringify(result.paint));
  assert.equal(shownRow(fx.page(PARENT), TASK), fx.child(TASK).revision);
});

test('a read-back GitHub refuses under a rate limit reads nothing more and marks the written pages', () => {
  const fx = fixture();
  let reads = 0;
  fx.github.intercept(call => (call.path === 'graphql' && String(call.body?.query || '').includes('paintPages') && (reads += 1) === 2 ? { status: 429, json: { message: 'You have exceeded a secondary rate limit.' } } : undefined));
  const before = fx.github.calls.length;
  const result = fx.run(['update', '--issue', String(TASK), '--patch', fx.patch({ lifecycle: 'ACTIVE', next_action: 'Controller: assign G0' })]);
  const calls = afterWrite(fx, before, TASK);
  assert.equal(edits(calls, TASK).length + edits(calls, PARENT).length, 2, 'both edits were sent before the refusal');
  assert.equal(paintReads(calls).length, 2, 'the page read and the refused read-back');
  assert.deepEqual([...pageReads(calls, TASK), ...pageReads(calls, PARENT)], [], 'no REST page reads into the limit');
  assert.deepEqual([result.paint?.task?.outcome, result.paint?.parent?.outcome], ['NOT_DONE', 'NOT_DONE'], JSON.stringify(result.paint));
  assert.deepEqual([result.paint.task.marked, result.paint.parent.marked], [true, true]);
});

// GitHub has no compare-and-swap on an issue edit: an edit another writer (a pass) makes between the painter's
// page read and its edit is replaced by the painter's whole page. The read-back's edit history shows the edit
// under the painter's own was not the page it read, so the painter draws once more from that writer's text.
test('another writer\'s edit landing between the painter\'s read and its edit is drawn again, not dropped and reported done', () => {
  const fx = fixture();
  const note = '\nA line a pass drew.\n';
  let landed = false;
  fx.github.intercept((call, github) => {
    if (landed || call.method !== 'PATCH' || call.path !== `repos/acme/app/issues/${PARENT}`) return undefined;
    // The other writer's edit lands just before the painter's own.
    landed = true;
    const issue = github.issues.get(PARENT);
    github.pageEdits(issue);
    issue.body = `${issue.body}${note}`;
    github.pageEdits(issue);
    return undefined;
  });
  const before = fx.github.calls.length;
  const result = fx.run(['update', '--issue', String(TASK), '--patch', fx.patch({ lifecycle: 'ACTIVE', next_action: 'Controller: assign G0' })]);
  assert.ok(landed, 'the other writer\'s edit landed');
  const calls = afterWrite(fx, before, TASK);
  assert.ok(calls.length <= 8, `${calls.length} requests: ${calls.map(call => `${call.method} ${call.path}`).join(', ')}`);
  assert.equal(edits(calls, PARENT).length, 2, 'drawn, then drawn once more over the other writer\'s text');
  assert.equal(result.paint.parent.outcome, 'DONE', JSON.stringify(result.paint));
  assert.match(result.paint.parent.detail || '', /another writer/);
  assert.ok(fx.page(PARENT).includes(note.trim()), 'the other writer\'s text is on the page');
  assert.equal(shownRow(fx.page(PARENT), TASK), fx.child(TASK).revision, 'and so is the newer row');
});

// An edit GitHub refuses after another page was written stops every later request of the drawing, the read-back
// included (readPages' stop guard): the page written before the refusal is marked, not read back into the limit.
test('an edit GitHub refuses after another page was written reads nothing back and marks the written page too', () => {
  const fx = fixture();
  fx.github.intercept(call => (call.method === 'PATCH' && call.path === `repos/acme/app/issues/${PARENT}` ? { status: 429, json: { message: 'You have exceeded a secondary rate limit.' } } : undefined));
  const before = fx.github.calls.length;
  const result = fx.run(['update', '--issue', String(TASK), '--patch', fx.patch({ lifecycle: 'ACTIVE', next_action: 'Controller: assign G0' })]);
  const calls = afterWrite(fx, before, TASK);
  assert.deepEqual([edits(calls, TASK).length, edits(calls, PARENT).length], [1, 1], 'the task page was written, then the programme page edit was refused');
  assert.equal(paintReads(calls).length, 1, 'the page read only: no read-back after the refusal');
  assert.deepEqual([...pageReads(calls, TASK), ...pageReads(calls, PARENT)], [], 'no REST page reads into the limit');
  assert.deepEqual([result.paint?.task?.outcome, result.paint?.parent?.outcome], ['NOT_DONE', 'NOT_DONE'], JSON.stringify(result.paint));
  assert.deepEqual([result.paint.task.marked, result.paint.parent.marked], [true, true], 'both pages are marked for the next pass');
  assert.match(result.paint.task.detail, /refused the edit \(429\)/);
});

// GitHub may list a page's edits late: for the next `reads` read-backs, each page's edit list leaves out its newest
// edit (the painter's own), as a list that does not show that edit yet would.
function lateEditList(fx, reads) {
  let left = reads;
  fx.github.intercept((call, github) => {
    if (left <= 0 || call.path !== 'graphql' || !String(call.body?.query || '').includes('paintPages') || !call.body.query.includes('userContentEdits')) return undefined;
    left -= 1;
    const answer = github.route(call.method, call.path, { ...call.body, query: call.body.query.replace(/userContentEdits\(first:(\d+)\)/g, (_, n) => `userContentEdits(first:${Number(n) + 1})`) });
    for (const node of Object.values(answer.json.data.repository)) if (node?.userContentEdits) node.userContentEdits.nodes = node.userContentEdits.nodes.slice(1);
    return answer;
  });
}

test('an edit list GitHub shows late is read again after a wait, so another writer\'s dropped edit is still drawn again', () => {
  const fx = fixture();
  const note = '\nA line a pass drew.\n';
  let landed = false;
  fx.github.intercept((call, github) => {
    if (landed || call.method !== 'PATCH' || call.path !== `repos/acme/app/issues/${PARENT}`) return undefined;
    landed = true;
    const issue = github.issues.get(PARENT);
    github.pageEdits(issue);
    issue.body = `${issue.body}${note}`;
    github.pageEdits(issue);
    return undefined;
  });
  lateEditList(fx, 1);
  const before = fx.github.calls.length;
  const result = fx.run(['update', '--issue', String(TASK), '--patch', fx.patch({ lifecycle: 'ACTIVE', next_action: 'Controller: assign G0' })]);
  assert.ok(landed, 'the other writer\'s edit landed');
  assert.ok(fx.pauses.length >= 1, 'the painter waited for the edit list');
  const calls = afterWrite(fx, before, TASK);
  assert.equal(edits(calls, PARENT).length, 2, 'drawn, then drawn once more over the other writer\'s text');
  assert.equal(result.paint.parent.outcome, 'DONE', JSON.stringify(result.paint));
  assert.match(result.paint.parent.detail || '', /another writer/);
  assert.ok(fx.page(PARENT).includes(note.trim()), 'the other writer\'s text is on the page');
  assert.equal(shownRow(fx.page(PARENT), TASK), fx.child(TASK).revision, 'and so is the newer row');
});

// The own-edit check: a read-back whose edit list never shows the painter's edit proves nothing about what that edit
// replaced, so the page is neither reported done nor drawn again from an older edit; it is marked for the next pass.
test('an edit list that never shows the painter\'s own edit is not reported done: both pages are marked, no edit is sent again', () => {
  const fx = fixture();
  lateEditList(fx, Infinity);
  const before = fx.github.calls.length;
  const result = fx.run(['update', '--issue', String(TASK), '--patch', fx.patch({ lifecycle: 'ACTIVE', next_action: 'Controller: assign G0' })]);
  const calls = afterWrite(fx, before, TASK);
  assert.deepEqual([edits(calls, TASK).length, edits(calls, PARENT).length], [1, 1], 'each page is edited once');
  assert.ok(fx.pauses.length >= 1 && fx.pauses.length <= 5, `a few waits, not a loop: ${fx.pauses.length}`);
  assert.deepEqual([result.paint?.task?.outcome, result.paint?.parent?.outcome], ['NOT_DONE', 'NOT_DONE'], JSON.stringify(result.paint));
  assert.deepEqual([result.paint.task.marked, result.paint.parent.marked], [true, true]);
  assert.match(result.paint.task.detail, /edit list/);
  // The next pass reads the marked pages, finds them drawn and clears the marks.
  const pass = fx.pass('sweep');
  assert.equal(pass.holds.length, 0, JSON.stringify(pass.holds));
  assert.deepEqual(fx.child(TASK).pending_effects, []);
  assert.equal(shownRow(fx.page(PARENT), TASK), fx.child(TASK).revision);
});

// A re-read after the wait that GraphQL does not answer is read over REST, which carries no edit list: that page
// proves nothing, so the late page stands and is marked, never reported done with another writer's change dropped.
test('a late edit list whose re-reads GitHub fails is not replaced by a REST page: the page is marked, not reported done', () => {
  const fx = fixture();
  const note = '\nA line a pass drew.\n';
  let landed = false;
  fx.github.intercept((call, github) => {
    if (landed || call.method !== 'PATCH' || call.path !== `repos/acme/app/issues/${PARENT}`) return undefined;
    landed = true;
    const issue = github.issues.get(PARENT);
    github.pageEdits(issue);
    issue.body = `${issue.body}${note}`;
    github.pageEdits(issue);
    return undefined;
  });
  // The first read-back lists the edits late; every re-read after it fails (a 502), so the pages come over REST.
  let reads = 0;
  fx.github.intercept((call, github) => {
    if (call.path !== 'graphql' || !String(call.body?.query || '').includes('paintPages') || !call.body.query.includes('userContentEdits')) return undefined;
    reads += 1;
    if (reads > 1) return { status: 502, json: { message: 'Bad Gateway' } };
    const answer = github.route(call.method, call.path, { ...call.body, query: call.body.query.replace(/userContentEdits\(first:(\d+)\)/g, (_, n) => `userContentEdits(first:${Number(n) + 1})`) });
    for (const node of Object.values(answer.json.data.repository)) if (node?.userContentEdits) node.userContentEdits.nodes = node.userContentEdits.nodes.slice(1);
    return answer;
  });
  const before = fx.github.calls.length;
  const result = fx.run(['update', '--issue', String(TASK), '--patch', fx.patch({ lifecycle: 'ACTIVE', next_action: 'Controller: assign G0' })]);
  assert.ok(landed && reads > 1, 'the other writer\'s edit landed and the re-read failed');
  const calls = afterWrite(fx, before, TASK);
  assert.ok(pageReads(calls, PARENT).length >= 1, 'the failed re-read went to REST');
  assert.equal(edits(calls, PARENT).length, 1, 'nothing is drawn from a page that proves nothing');
  assert.equal(result.paint.parent.outcome, 'NOT_DONE', JSON.stringify(result.paint));
  assert.equal(result.paint.parent.marked, true, 'the page is marked for the next pass');
  assert.match(result.paint.parent.detail, /edit list/);
});

// GitHub's content limit is 500 writes an hour; the painter holds its pages from 400 (HOLD_AT) on, so the store writes
// every command must make still go through. The count is this computer's: one line per content write, its time in ms.
const HOLD_AT = 400;
const fillWrites = (fx, { fresh, old = 0 }) => {
  fx.writesFile = path.join(tmp(), 'content-writes.log');
  const at = fx.github.clock;
  fs.writeFileSync(fx.writesFile, [...Array.from({ length: old }, () => at - 2 * 3600 * 1000), ...Array.from({ length: fresh }, () => at - 60 * 1000)].map(ms => `${ms}\n`).join(''));
};
const writesIn = file => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).length;
// A content write as GitHub counts it: any request but a read (a GraphQL query is a read, a mutation is not).
const contentWrites = calls => calls.filter(call => call.method !== 'GET' && !(call.path === 'graphql' && !/^\s*mutation\b/.test(String(call.body?.query || '')))).length;

test(`at ${HOLD_AT} content writes from this computer in the last hour the painter sends no edit and marks both pages for the next pass`, () => {
  const fx = fixture();
  fillWrites(fx, { fresh: HOLD_AT });
  const drawn = [fx.page(TASK), fx.page(PARENT)];
  const before = fx.github.calls.length;
  const result = fx.run(['update', '--issue', String(TASK), '--patch', fx.patch({ lifecycle: 'ACTIVE', next_action: 'Controller: assign G0' })]);
  assert.equal(fx.child(TASK).lifecycle, 'ACTIVE', 'the command\'s own write went through');
  const calls = fx.github.calls.slice(before);
  assert.equal(edits(calls, TASK).length + edits(calls, PARENT).length, 0, 'no page edit past the hold point');
  assert.deepEqual([result.paint?.task?.outcome, result.paint?.parent?.outcome], ['NOT_DONE', 'NOT_DONE'], JSON.stringify(result.paint));
  assert.deepEqual([result.paint.task.marked, result.paint.parent.marked], [true, true]);
  assert.match(result.paint.task.detail, /content writes .* in the last hour/);
  assert.deepEqual([fx.page(TASK), fx.page(PARENT)], drawn);
  const pass = fx.pass('sweep');
  assert.equal(pass.holds.length, 0, JSON.stringify(pass.holds));
  assert.equal(shownRow(fx.page(PARENT), TASK), fx.child(TASK).revision);
  assert.deepEqual(fx.child(TASK).pending_effects, []);
});

test('below the hold point the painter draws, every content write the command sends is counted and writes older than an hour are not', () => {
  const fx = fixture();
  fillWrites(fx, { fresh: HOLD_AT - 50, old: 600 });
  const counted = writesIn(fx.writesFile);
  const before = fx.github.calls.length;
  const result = fx.run(['update', '--issue', String(TASK), '--patch', fx.patch({ lifecycle: 'ACTIVE', next_action: 'Controller: assign G0' })]);
  assert.deepEqual([result.paint?.task?.outcome, result.paint?.parent?.outcome], ['DONE', 'DONE'], JSON.stringify(result.paint));
  const sent = contentWrites(fx.github.calls.slice(before));
  assert.ok(sent >= 3, `the store write and both edits: ${sent}`);
  assert.equal(writesIn(fx.writesFile) - counted, sent, 'one line for each content write sent');
});

test('a frozen task page is never drawn by the painter', () => {
  const fx = fixture();
  fx.run(['update', '--issue', String(TASK), '--patch', fx.patch({ lifecycle: 'DONE' })]);
  const issue = fx.github.issues.get(TASK);
  issue.state = 'closed'; issue.closed_at = new Date(fx.github.clock).toISOString();
  fx.pass();
  const frozen = fx.page(TASK);
  const before = fx.github.calls.length;
  const result = fx.run(['update', '--issue', String(TASK), '--patch', fx.patch({ next_action: 'Owner: read the closing story' })]);
  assert.equal(result.paint.task.outcome, 'SKIPPED', JSON.stringify(result.paint));
  assert.equal(edits(fx.github.calls.slice(before), TASK).length, 0);
  assert.equal(fx.page(TASK), frozen);
});

test('a command from a session that does not hold the parent draws nothing', () => {
  const fx = fixture();
  const pages = [fx.page(LANE), fx.page(PARENT)];
  const before = fx.github.calls.length;
  const result = fx.run(['claim', '--issue', String(LANE), '--lane'], lane);
  assert.equal(result.outcome, 'WRITTEN', JSON.stringify(result));
  assert.deepEqual([result.paint?.task?.outcome, result.paint?.parent?.outcome], ['NOT_DRAWN', 'NOT_DRAWN'], JSON.stringify(result.paint));
  const calls = fx.github.calls.slice(before);
  assert.deepEqual(calls.filter(call => call.path === 'graphql' && String(call.body?.query).includes('paintPages')), [], 'not even a page read');
  assert.equal(edits(calls, LANE).length + edits(calls, PARENT).length, 0);
  assert.deepEqual([fx.page(LANE), fx.page(PARENT)], pages);
});

test('ack and dispose draw the attention line of CURRENT only', () => {
  const fx = fixture();
  // A broken block on #423: the pass raises a finding for the controller to answer.
  const issue = fx.github.issues.get(LIVE);
  issue.body = issue.body.replace(/<!-- AI-AGENT-TOOLKIT:programme-state:END STATE -->\n?/, '');
  fx.pass();
  const finding = fx.parent().attention.find(entry => entry.code === 'MANAGED_BLOCK_BROKEN' && !entry.resolved_at);
  assert.ok(finding, JSON.stringify(fx.parent().attention));
  const graph = state.findStateBlock(fx.page(PARENT)).block.body;
  const now = () => new Date(fx.github.clock).toISOString();
  for (const argv of [['ack', '--finding', finding.id, '--next', 'repair the page', '--due', new Date(fx.github.clock + 3600000).toISOString()],
    ['dispose', '--finding', finding.id, '--reason', 'the page is repaired by hand']]) {
    const before = fx.github.calls.length;
    const result = fx.run(argv);
    assert.equal(result.paint?.current?.outcome, 'DONE', `${argv[0]}: ${JSON.stringify(result.paint)}`);
    const current = state.findStateBlock(fx.page(PARENT), state.CURRENT_BLOCK_NAME).block.body;
    assert.ok(current.includes(`**${state.attentionLine(fx.parent().attention, now())}**`), current);
    assert.equal(shownCurrent(fx.page(PARENT)), fx.parent().revision);
    assert.equal(state.findStateBlock(fx.page(PARENT)).block.body, graph, 'the graph stays as drawn');
    assert.equal(edits(fx.github.calls.slice(before), PARENT).length, 1, argv[0]);
    assert.equal(edits(fx.github.calls.slice(before), LIVE).length, 0, argv[0]);
  }
});

// The invariant model's closure matrix: {each writer} x {page older, equal or newer than the writer's
// snapshot; frozen; broken} x {holder, not holder}, each cell write, skip or refuse.
const MATRIX = [];
const WRITERS = ['painter', 'refresh', 'sweep', 'audit'];
for (const writer of WRITERS) {
  for (const page of ['older', 'equal', 'newer', 'frozen', 'broken']) {
    for (const holder of [true, false]) {
      const expected = !holder ? 'refuse' : page === 'frozen' || page === 'newer' ? 'skip' : page === 'broken' ? (writer === 'painter' ? 'skip' : 'refuse') : 'write';
      MATRIX.push({ writer, page, holder, expected });
    }
  }
}

test('the closure matrix: every writer, page state and holding gives its one cell', () => {
  assert.deepEqual(state.PAGE_WRITERS, WRITERS, 'every page writer is in the matrix');
  assert.equal(MATRIX.length, 40);
  for (const cell of MATRIX) {
    const got = state.pageWriteDecision({ writer: cell.writer, holder: cell.holder, frozen: cell.page === 'frozen', broken: cell.page === 'broken', ahead: cell.page === 'newer' });
    assert.equal(got, cell.expected, JSON.stringify(cell));
  }
  assert.throws(() => state.pageWriteDecision({ writer: 'someone', holder: true }), /page writer/);
});

// Draw a task page's STATE block showing `revision`, with a hand-made next action so a writer has text to change.
function drawShown(fx, issue, revision) {
  const page = fx.github.issues.get(issue);
  const { block } = state.findStateBlock(page.body);
  const outcome = fx.parent().outcomes.find(entry => entry.issue === issue);
  page.body = `${page.body.slice(0, block.start)}${state.renderBlock(state.renderChildBlockBody({ ...fx.child(issue), revision, next_action: 'Drawn by hand' }, outcome), VERSION)}${page.body.slice(block.end)}`;
}
const breakBlock = (fx, issue) => { const page = fx.github.issues.get(issue); page.body = page.body.replace(/<!-- AI-AGENT-TOOLKIT:programme-state:END STATE -->\n?/, ''); };

// The painter's cells, run against a real page in each state. The parent's holder writes #424; a lane
// controller, holding only its delegated #425, writes that one. Both run assign, which moves the
// revision on by one, so `equal` is the revision the command writes.
for (const page of ['older', 'equal', 'newer', 'frozen', 'broken']) {
  for (const holder of [true, false]) {
    const cell = MATRIX.find(entry => entry.writer === 'painter' && entry.page === page && entry.holder === holder);
    test(`painter, page ${page}, ${holder ? 'holder' : 'not holder'}: ${cell.expected}`, () => {
      const fx = fixture();
      const issue = holder ? TASK : LANE;
      const as = holder ? controller : lane;
      if (!holder) fx.run(['claim', '--issue', String(LANE), '--lane'], lane);
      if (page === 'frozen') {
        fx.store.mutate('child', issue, { writer: as, parentDoc: fx.parent(), change: doc => ({ ...doc, lifecycle: 'DONE' }) });
        fx.pass();
        Object.assign(fx.github.issues.get(issue), { state: 'closed', closed_at: new Date(fx.github.clock).toISOString() });
        fx.pass();
      }
      const revision = fx.child(issue).revision;
      if (page === 'broken') breakBlock(fx, issue);
      else if (page !== 'frozen') drawShown(fx, issue, { older: revision, equal: revision + 1, newer: revision + 5 }[page]);
      const drawn = fx.page(issue);
      const before = fx.github.calls.length;
      const result = fx.run(['assign', '--issue', String(issue), '--role', 'G0', '--assignment', `g0-${issue}-${page}`], as);
      assert.equal(result.outcome, 'WRITTEN', JSON.stringify(result));
      const wrote = edits(fx.github.calls.slice(before), issue).length > 0;
      if (cell.expected === 'write') {
        assert.equal(wrote, true, JSON.stringify(result.paint));
        assert.equal(result.paint.task.outcome, 'DONE', JSON.stringify(result.paint));
        assert.equal(shownTask(fx.page(issue)), fx.child(issue).revision);
      } else {
        assert.equal(wrote, false, JSON.stringify(result.paint));
        assert.equal(fx.page(issue), drawn);
        assert.equal(result.paint?.task?.outcome, cell.expected === 'refuse' ? 'NOT_DRAWN' : 'SKIPPED', JSON.stringify(result.paint));
      }
    });
  }
}

// A pass's own cells: an older or equal page is drawn; a frozen page is skipped; a broken block is
// refused and reported. A page newer than the pass's snapshot is skipped when the store has caught up
// (the older-snapshot tests above); a page ahead of the store itself is drawn from the store, which is
// the truth (a restored store).
for (const writer of ['refresh', 'sweep', 'audit']) {
  for (const page of ['older', 'equal', 'ahead of the store', 'frozen', 'broken']) {
    test(`${writer} pass, page ${page}, holder`, () => {
      const fx = fixture();
      fx.store.mutate('child', TASK, { writer: controller, parentDoc: fx.parent(), change: current => ({ ...current, lifecycle: page === 'frozen' ? 'DONE' : 'ACTIVE', next_action: 'Controller: assign G0' }) });
      if (page === 'frozen') {
        fx.pass(writer);
        Object.assign(fx.github.issues.get(TASK), { state: 'closed', closed_at: new Date(fx.github.clock).toISOString() });
        fx.pass(writer);
      }
      const revision = fx.child(TASK).revision;
      if (page === 'broken') breakBlock(fx, TASK);
      else if (page !== 'frozen') drawShown(fx, TASK, { older: revision - 1, equal: revision, 'ahead of the store': revision + 5 }[page]);
      const drawn = fx.page(TASK);
      const report = fx.pass(writer);
      const effects = report.results.filter(entry => entry.target?.issue === TASK && entry.kind === 'replace_block');
      if (page === 'frozen' || page === 'broken') {
        assert.equal(fx.page(TASK), drawn, JSON.stringify(effects));
        // Refused and reported: the controller is asked to repair the block.
        if (page === 'broken') assert.ok(fx.parent().attention.some(entry => entry.code === 'MANAGED_BLOCK_BROKEN' && entry.issue === TASK && !entry.resolved_at), JSON.stringify(fx.parent().attention));
      } else {
        assert.equal(shownTask(fx.page(TASK)), fx.child(TASK).revision, JSON.stringify(effects));
        assert.doesNotMatch(fx.page(TASK), /Drawn by hand/);
      }
    });
  }
}

test('a pass that does not hold the parent writes no page', () => {
  const fx = fixture();
  fx.store.mutate('child', TASK, { writer: controller, parentDoc: fx.parent(), change: current => ({ ...current, lifecycle: 'ACTIVE' }) });
  const pages = [fx.page(TASK), fx.page(PARENT)];
  const before = fx.github.calls.length;
  assert.throws(() => new state.Reconciler({ store: fx.store, reader: new state.ProgrammeGraphReader({ transport: fx.github, repository: 'acme/app' }), mutator: new state.GitHubMutator({ transport: fx.github, repository: 'acme/app' }),
    binding: fx.binding, writer: { session: 'not-the-holder', prefix: controller.prefix }, toolkitVersion: VERSION, now: () => new Date(fx.github.clock).toISOString(), pageWriter: 'sweep' }).run({ apply: true }), /STALE_WRITER|held by|holder/);
  assert.equal(edits(fx.github.calls.slice(before), TASK).length + edits(fx.github.calls.slice(before), PARENT).length, 0);
  assert.deepEqual([fx.page(TASK), fx.page(PARENT)], pages);
});

test('the after-turn refresh is not started by a programme.cjs command, so the painter\'s own edits start no refresh', () => {
  const trigger = require('../../skills/github-program-reconciler/scripts/programme-refresh-trigger.cjs');
  const marks = trigger.githubWrite;
  assert.equal(typeof marks, 'function', Object.keys(trigger).join(', '));
  assert.equal(Boolean(marks({ tool_name: 'Bash', tool_input: { command: 'node skills/github-program-reconciler/scripts/programme.cjs update --issue 424 --patch p.json --session s --controller' } })), false);
  assert.equal(Boolean(marks({ tool_name: 'Bash', tool_input: { command: 'gh issue edit 424 --body-file b.md' } })), true);
});

test('the nightly scheduled sweep is the drift audit: refresh --scheduled --full, and only then', () => {
  const action = require('../scripts/toolkit-programme-sweep-action.cjs');
  const argsFor = env => {
    const seen = [];
    action.runRefresh({ root: tmp(), env, spawn: (file, args) => { seen.push(args); return { status: 0, stdout: '{}', stderr: '' }; } });
    return seen[0];
  };
  assert.ok(argsFor({ GITHUB_EVENT_NAME: 'schedule' }).includes('--full'), 'the nightly run reads every task');
  for (const event of ['push', 'workflow_dispatch', undefined]) assert.ok(!argsFor({ GITHUB_EVENT_NAME: event }).includes('--full'), String(event));
  const template = fs.readFileSync(path.join(__dirname, '../../skills/github-program-reconciler/templates/toolkit-programme-sweep.yml'), 'utf8');
  assert.match(template, /^on:\r?\n(?: .*\r?\n)*? {2}schedule:\r?\n {4}- cron: '\d+ \d+ \* \* \*'\r?\n/m, 'once a day');
  // A scheduled run's payload may name no repository, so the default-branch check falls back to the
  // run's own branch for that event only; without it every nightly run would skip as off the default branch.
  assert.match(template, /DEFAULT_BRANCH: \$\{\{ github\.event\.repository\.default_branch \|\| \(github\.event_name == 'schedule' && github\.ref_name\) \|\| '' \}\}/);
  assert.equal(cli.parseArgs(['refresh', '--scheduled', '--full']).full, true);
  assert.throws(() => cli.parseArgs(['refresh', '--full']), /--full goes with refresh --scheduled/);
});

test('the nightly audit pass reads every task, whatever changed', () => {
  const fx = fixture();
  // Scheduled passes an hour apart: once the sweep has a start time, a quiet board reads no task.
  const scheduled = (extra = []) => { fx.github.clock += 3600000; return fx.run(['refresh', '--scheduled', ...extra], null); };
  scheduled();
  const quiet = scheduled();
  assert.equal(quiet.sweep?.complete, true, JSON.stringify(quiet.sweep));
  assert.ok(quiet.sweep.read < 3, `a quiet scheduled pass read ${quiet.sweep.read} tasks`);
  // The audit reads all three again, and leaves the next scheduled pass reading only what changed.
  const audit = scheduled(['--full']);
  assert.equal(audit.sweep?.complete, true, JSON.stringify(audit.sweep));
  assert.equal(audit.sweep.read, 3, JSON.stringify(audit.sweep));
  assert.ok(scheduled().sweep.read < 3);
});

// #1808 row 372: a write on one of two tasks that share a pull request drew a lane on its row, though the other's held it.
// The break list of that place: each other row that names the pull request in a way of its own still leaves the drawing to a pass.
const SHARED = { number: 140, state: 'OPEN', head: 'a'.repeat(40) };
for (const [what, other, passDrew = null] of [
  ['no step known', {}],
  ['its merge due, as a pass drew it', {}, ['WORKING · IN PROGRESS · 1 lane', 'PR #140 - merge due']],
  ['its checks running', { pr: { ...SHARED, checks: { state: 'PENDING', at_head: SHARED.head, required_total: 1, required_passed: 0 } } }],
  ['its second lane, as a pass drew it', {}, ['WORKING · IN PROGRESS · 2 lanes', 'Progress: 1/2, new build - G1 / PR #140 - merge due; then waits on the host']],
  ['a merge due on a blocked task, as a pass drew it', {}, ['BLOCKED · 1 lane', `Merge due: PR #140; waits on task #${TASK}`]],
]) test(`red-first (row 372): a row whose pull request another open row names is left to a pass, so one lane is never drawn twice: ${what}`, () => {
  const fx = fixture();
  for (const [issue, extra] of [[LIVE, other], [TASK, {}]]) fx.store.mutate('child', issue, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, lifecycle: 'ACTIVE', prs: [{ number: 140, state: 'OPEN', merge_sha: null }], ...extra, pr: { ...doc.pr, ...SHARED, ...extra.pr } }) });
  const lanes = issue => Number(/· (\d+) lanes?\|/.exec(fx.page(PARENT).split('\n').find(line => line.includes(`|#${issue}|`)))?.[1] ?? 0);
  const write = issue => fx.run(['update', '--issue', String(issue), '--patch', fx.patch({ next_action: `Executor: go on with #${issue}` })]).paint.parent;
  const first = write(LIVE);
  assert.equal(first.outcome, 'DONE', first.detail);
  // Only a pass draws a merge due: its row is put on the page in its words.
  if (passDrew) {
    const page = fx.page(PARENT), { block } = state.findStateBlock(page), cells = rowOf(page, LIVE).split('|');
    [cells[3], cells[4]] = passDrew;
    fx.github.issues.get(PARENT).body = `${page.slice(0, block.start)}${state.renderBlock(block.body.replace(rowOf(page, LIVE), cells.join('|')), VERSION, state.BLOCK_NAME)}${page.slice(block.end)}`;
  }
  const drawn = lanes(LIVE), second = write(TASK);
  assert.equal(second.outcome, 'SKIPPED');
  assert.match(second.detail, /another task's row names the same pull request/);
  assert.deepEqual([lanes(LIVE), lanes(TASK)], [drawn, 0]);
  assert.equal(fx.child(TASK).pending_effects.length, 1, 'the next pass draws it');
});

// A row that counts no lane for the pull request cannot hold it, whatever its words name.
const LANE_ROW = 'WORKING · IN PROGRESS · 1 lane';
for (const [what, cells] of [
  ['the words of its wait, no lane', ['BLOCKED', `Blocked: task #${TASK}: PR #140 lands the schema first`]],
  ['its own idle pull request, no lane', ['BLOCKED', `Blocked: task #${TASK} holds the owner test: it opens there; PR #140 open: checks or review`]],
  ['a wait beside a lane of its own', [LANE_ROW, 'Progress: 1/2, PR #150 - G1; then waits on the host: PR #140 lands first']],
  ['a wait beside a plan', [LANE_ROW, `new plan - G0; then waits on task #${TASK}: PR #140 lands first`]],
  ['a lane of a longer number', [LANE_ROW, 'PR #1400 - G2']],
  ['a wait whose words look like a lane', [LANE_ROW, 'PR #150 - G1; then waits on the host / PR #140 - the old one']],
]) test(`red-first (PR 2443 review L5): a row that names the pull request but counts no lane for it leaves nothing to a pass: ${what}`, () => {
  const fx = fixture();
  fx.store.mutate('child', TASK, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, lifecycle: 'ACTIVE', prs: [{ number: 140, state: 'OPEN', merge_sha: null }], pr: { ...doc.pr, ...SHARED } }) });
  const page = fx.page(PARENT), { block } = state.findStateBlock(page), drawn = rowOf(page, LIVE).split('|');
  [drawn[3], drawn[4]] = cells;
  fx.github.issues.get(PARENT).body = `${page.slice(0, block.start)}${state.renderBlock(block.body.replace(rowOf(page, LIVE), drawn.join('|')), VERSION, state.BLOCK_NAME)}${page.slice(block.end)}`;
  const { outcome, detail } = fx.run(['update', '--issue', String(TASK), '--patch', fx.patch({ next_action: 'Executor: go on' })]).paint.parent;
  assert.equal(outcome, 'DONE', detail);
  assert.match(rowOf(fx.page(PARENT), TASK), /· 1 lane\|PR #140 - checks or review\|/);
});
