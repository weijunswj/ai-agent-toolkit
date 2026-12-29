'use strict';

// The open rows with no check on record (#1808 row 299): listed once per task, answered by a tick, a reword or a confirm,
// back each day, on its date or once reworded, and named at a takeover (row 361). Real refresh passes and commands over a fake GitHub; A2A_SOURCE_ROOT runs an
// older source.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { CODE, DAY, HOUR, MINUTE, TASK, THREE, controller, load, page, row, world } = require('./support/row-checks-fixture.cjs');

test('red-first: open rows nothing covers and nobody checked are one entry for the task, however many there are', () => {
  const fx = world();
  assert.equal(fx.look(), '|1-3');
  assert.equal(fx.parent().attention.filter(entry => entry.code === CODE && entry.issue === TASK).length, 1);
  assert.match(fx.said(), /^3 open rows with no check on record in the last day: 1-3$/);
  assert.match(fx.prints('attention'), /ROWS_UNCHECKED #30.*tick it, reword it, or confirm it/);
  assert.equal(fx.look(), '|1-3', 'and a pass that changes nothing leaves it as it is');
});

test('red-first: rows settled by an email or an owner decision stay listed until the controller answers them', () => {
  const fx = world({ rows: [row(1, 'The member confirms the new price by email.'), row(2, 'Owner decision: which plan we take.'), row(3, 'Build the page.')] });
  assert.equal(fx.look(), '1-2|3', 'rows that wait on a person come first');
  // The way the two rows of x-boundaries/automation#355 stood: answered outside GitHub, with other work on the task.
  for (let week = 0; week < 4; week += 1) { fx.github.addComment(TASK, { body: 'Other work went on.', createdAt: fx.now() }); assert.equal(fx.look(7 * DAY), '1-2|3'); }
});

const WAYS = {
  'ticked': fx => fx.ok(`row-write --issue ${TASK} --tick 2`),
  'dropped by the owner': fx => fx.body(row(1), row(2, '~~Thing 2~~ Dropped (owner, 1 Dec).', 'x'), row(3)),
  'moved to another task': fx => fx.ok(`row-write --issue ${TASK} --move 2 --to 31`),
  'taken off the page': fx => fx.body(row(1), row(3)),
  'confirmed as waiting on a person': fx => fx.confirm('2', 'person'),
  'confirmed as waiting on a reply': fx => fx.confirm('2', 'reply'),
  'confirmed as waiting on a date': fx => fx.confirm('2', 'date', 'the shop opens', TASK, '2027-01-15'),
  'confirmed as waiting on a live step': fx => fx.confirm('2', 'live'),
  'confirmed as waiting to be built': fx => fx.confirm('2', 'build'),
  'reworded': fx => fx.body(row(1), row(2, 'Thing 2, which waits for the vendor'), row(3)),
};
for (const [way, settle] of Object.entries(WAYS)) test(`a listed row that is ${way} leaves the list, and only that row`, () => {
  const fx = world();
  assert.equal(fx.look(), '|1-3');
  settle(fx);
  assert.equal(fx.look(), '|1,3');
});

test('red-first (row 361): a row checked 23 hours ago is not listed and one checked a day ago is, with its earlier answer', () => {
  const fx = world();
  fx.look();
  fx.confirm('1-3', 'reply', 'asked the vendor on Monday');
  assert.equal(fx.open(CODE), null, 'the command ends the finding itself');
  assert.equal(fx.look(23 * HOUR), null);
  assert.equal(fx.look(HOUR), '1-3|', 'and what waits on a reply comes first');
  const [entry] = JSON.parse(fx.prints('attention', '--json')).findings.filter(finding => finding.code === CODE);
  assert.deepEqual(entry.confirmed_before.map(({ waits, rows, reason }) => [waits, rows, reason]), [['on a reply', [1, 2, 3], 'asked the vendor on Monday']]);
});

test('a row an open pull request names is left out while it is open, and back once it closes unmerged', () => {
  const fx = world();
  fx.openPr(60, `Refs #${TASK}\n\nRows #${TASK}: 1, 2 (part)`);
  assert.equal(fx.look(), '|3');
  Object.assign(fx.github.prs.get(60), { state: 'CLOSED', closedAt: fx.now(), updated_at: fx.now() });
  assert.equal(fx.look(), '|1-3');
});

test('a pull request that takes a row back, names no rows or is a stranger\'s covers nothing', () => {
  for (const [body, extra] of [[`Refs #${TASK}\n\nRows #${TASK}: 1 (undo)`], [`Refs #${TASK}\n\nRows #${TASK}: none`], [`Refs #${TASK}\n\nRow 1 and row 2`], [`Refs #${TASK}\n\nRows #${TASK}: 1-3`, { author: 'passer' }], [`Refs #${TASK}\n\nRows #${TASK}: 1, 2, 3`, { author: 'passer' }]]) {
    const fx = world();
    fx.openPr(60, body, extra);
    assert.equal(fx.look(), '|1-3', body);
  }
});

test('a gate at work covers the rows its next step names, and one that names none is said', () => {
  const fx = world();
  fx.gate('g1-a', 'G1');
  assert.equal(fx.look(), '|1-3');
  assert.match(fx.said(), /a gate at work here names no rows, so one it builds may be among these$/);
  fx.step('Builder: build them. Rows: 1, 3.');
  assert.equal(fx.look(), '|2');
  assert.doesNotMatch(fx.said(), /gate at work/);
  fx.ok(`interrupt --issue ${TASK}`, '--reason', 'stopped');
  assert.equal(fx.look(), '|1-3', 'a gate that stopped covers nothing');
});

test('a row confirmed as waiting to be built is left out until it is reworded', () => {
  const fx = world();
  fx.look();
  fx.confirm('1-3', 'build', 'next build');
  assert.equal(fx.look(40 * DAY), null, 'never asked again');
  fx.body(row(1), row(2, 'Thing 2 as the owner now wants it'), row(3));
  assert.equal(fx.look(), '|2');
  fx.confirm('2', 'build', 'next build');
  assert.equal(fx.look(40 * DAY), null);
  // A row that only moved on the page, or got its number, is the same row.
  fx.body(row(3), row(1), row(2, 'Thing 2 as the owner now wants it'));
  assert.equal(fx.look(), null);
});

test('a page with no row numbers knows its rows by their words', () => {
  const fx = world({ rows: ['- [ ] One', '- [ ] Two', '- [ ] Three'] });
  assert.equal(fx.look(), '|1-3');
  fx.confirm('2', 'build');
  fx.body('- [ ] New first', '- [ ] One', '- [ ] Two', '- [ ] Three');
  assert.equal(fx.look(), '|2,4', 'the confirmed row is found at its new place, and the new one is new');
  fx.body(...['New first', 'One', 'Two', 'Three'].map((text, at) => row(at + 1, text)));
  assert.equal(fx.look(), '|2,4');
});

test('red-first (row 361): a new row and a new task have a day before they are listed', () => {
  const fx = world();
  fx.look();
  fx.confirm('1-3', 'build');
  fx.body(row(1), row(2), row(3), row(4));
  assert.equal(fx.look(), null);
  assert.equal(fx.look(23 * HOUR), null);
  assert.equal(fx.look(HOUR), '|4');
  const young = world();
  young.github.issues.get(TASK).created_at = young.now();
  assert.equal(young.look(), null);
  assert.equal(young.look(DAY), '|1-3');
});

test('a row with no number of its own is counted and confirmed by its words', () => {
  const fx = world({ rows: [row(1), row(2), row(2, 'Twice numbered'), '- [ ] Added by hand', '  - [ ] Inside it'] });
  assert.equal(fx.look(), '|1');
  assert.match(fx.said(), /^5 open rows .*: 1; 4 with no number of their own$/);
  fx.refuses('ROW_REFUSED', /No open row has the number 2 \(a number two rows share/, `row-write --issue ${TASK} --confirm 2 --waits build`, '--reason', 'x');
  fx.ok(`row-write --issue ${TASK} --waits build`, '--confirm', 'twice numbered', '--reason', 'next build');
  assert.match(fx.said(), /^4 open rows .*: 1; 3 with no number of their own$/);
  fx.look();
  assert.match(fx.said(), /3 with no number of their own$/);
});

test('one command confirms several rows with one reason, and a dry run writes nothing', () => {
  const fx = world({ rows: [row(1), row(2), row(3), row(4), row(5)] });
  fx.look();
  const before = JSON.stringify(fx.parent());
  const dry = fx.ok(`row-write --issue ${TASK} --confirm 1,3-4 --waits date --due 2027-01-15 --dry-run`, '--reason', 'due in March');
  assert.deepEqual([dry.outcome, dry.confirmed.map(entry => entry.row)], ['DRY_RUN', [1, 3, 4]]);
  assert.equal(JSON.stringify(fx.parent()), before);
  const calls = fx.github.calls.length;
  assert.deepEqual(fx.confirm('1,3-4', 'date', 'due in March', TASK, '2027-01-15').confirmed.map(entry => entry.row), [1, 3, 4]);
  assert.ok(!fx.github.calls.slice(calls).some(call => call.method === 'PATCH' && /\/issues\/30$/.test(call.path)), 'the task page is not written');
  assert.deepEqual(fx.open(CODE).diagnostics, { rest: [[2, 2], [5, 5]] });
  const kept = fx.parent().private.row_checks[TASK];
  assert.deepEqual(kept.filter(group => group.waits === 'date').map(group => [group.note, group.rows.map(([id]) => id)]), [['until 2027-01-15: due in March', [1, 3, 4]]]);
  assert.doesNotMatch(JSON.stringify(kept), /Thing/, 'no row text is kept');
});

test('a row confirmed as waiting to be built that reads like it waits on somebody is said', () => {
  const fx = world({ rows: [row(1, 'The member replies by email.'), row(2)] });
  fx.look();
  assert.match(fx.confirm('1,2', 'build').look_again, /^Row 1 reads like waiting on a person/);
  assert.equal(fx.confirm('2', 'build').look_again, undefined);
});

test('a confirm that cannot stand writes nothing and says why', () => {
  const fx = world({ rows: [row(1), row(2, 'Done', 'x'), row(3, 'Same words here'), row(4, 'Same words there')] });
  fx.look();
  const run = `row-write --issue ${TASK}`, why = ['--reason', 'x'];
  fx.refuses('ROW_REFUSED', /No open row has the number 9/, `${run} --confirm 1,9 --waits build`, ...why);
  fx.refuses('ROW_REFUSED', /No open row has the number 2/, `${run} --confirm 2 --waits build`, ...why);
  fx.refuses('ROW_REFUSED', /2 open rows hold those words/, `${run} --waits build`, '--confirm', 'same words', ...why);
  fx.refuses('ROW_REFUSED', /No open row holds those words/, `${run} --waits build`, '--confirm', 'nowhere', ...why);
  fx.refuses('USAGE', /--waits <build\|person\|reply\|date\|live>/, `${run} --confirm 1 --waits later`, ...why);
  fx.refuses('USAGE', /--reason <why>/, `${run} --confirm 1 --waits build`);
  fx.refuses('USAGE', /at most 200 characters/, `${run} --confirm 1 --waits build`, '--reason', 'x'.repeat(201));
  fx.refuses('USAGE', /exactly one of/, `${run} --confirm 1 --tick 1 --waits build`, ...why);
  fx.refuses('USAGE', /go with row-write --confirm/, `${run} --tick 1`, ...why);
  fx.refuses('ROW_REFUSED', /reason was not taken/, `${run} --confirm 1 --waits build`, '--reason', `token ghp_${'a1B2'.repeat(9)}`);
  fx.refuses('ROW_REFUSED', /is not a task/, 'row-write --issue 99 --confirm 1 --waits build', ...why);
  fx.github.issues.get(TASK).state = 'closed';
  fx.refuses('ROW_REFUSED', /is closed/, `${run} --confirm 1 --waits build`, ...why);
});

test('only the holder confirms a row', () => {
  const fx = world();
  fx.look();
  assert.throws(() => fx.prints(`row-write --issue ${TASK} --confirm 1 --waits build --session somebody-else --controller`, '--reason', 'x'), error => error.code === 'STALE_WRITER' || assert.fail(`${error.code}: ${error.message}`));
});

test('a page that could not be read is said as unread, never as no open rows, and what was known stands', () => {
  const fx = world();
  assert.equal(fx.look(), '|1-3');
  fx.confirm('1', 'build');
  const whole = fx.github.issues.get(TASK).body;
  fx.github.issues.get(TASK).body = whole.replace('F.\n', 'F.\rG.\n');
  assert.equal(fx.look(), '|2-3');
  assert.match(fx.said(), /its page could not be read for certain this time, so there may be others$/);
  fx.github.issues.get(TASK).body = whole;
  assert.equal(fx.look(), '|2-3', 'and the confirmed row is still known');
  assert.doesNotMatch(fx.said(), /could not/);
  // With nothing known before, the unread page alone is an entry.
  const blind = world();
  blind.github.issues.get(TASK).body = whole.replace('F.\n', 'F.\rG.\n');
  assert.equal(blind.look(), '|');
  assert.match(blind.said(), /^its page could not be read/);
  blind.refuses('ROW_REFUSED', /are not known: its page cannot be read for certain/, `row-write --issue ${TASK} --confirm 1 --waits build`, '--reason', 'x');
});

test('the pass judges what was not read as unread: the pull requests, and an account that is not known', () => {
  const { RowCheckPass } = load('programme-row-checks.cjs');
  const judge = (graph, account = { known: true }) => RowCheckPass.judge({ parent: { parent_issue: 421, outcomes: [{ issue: TASK }], attention: [] }, docs: new Map(), now: '2026-12-20T00:00:00Z', binding: { min_toolkit: '9.9.9', repository: 'acme/app' }, account, pageRows: load('programme-rows.cjs'),
    observed: { issues: new Map([[TASK, { state: 'open', body: THREE, created_at: '2026-11-01T00:00:00Z' }]]), prGraph: graph } }).findings.map(finding => finding.detail);
  const read = { openListed: [], openComplete: true, openReferences: new Map() };
  assert.deepEqual(judge(read), ['3 open rows with no check on record in the last day: 1-3']);
  for (const args of [[{ ...read, openComplete: false }], [read, { known: false }]]) assert.match(judge(...args)[0], /1-3; the open pull requests could not all be read this time, so a row one of them covers may be among these$/);
  assert.deepEqual(judge(undefined), [], 'a pass that reads no pull requests lists nothing of its own');
});

test('a confirm that lands while a pass runs is not undone by it', () => {
  const fx = world();
  fx.look();
  const { RowCheckPass } = load('programme-row-checks.cjs');
  const before = fx.parent();
  const pass = RowCheckPass.judge({ parent: before, docs: new Map(), now: fx.now(), binding: fx.binding, account: { known: true }, pageRows: load('programme-rows.cjs'),
    observed: { issues: new Map([[TASK, { state: 'open', body: page(row(1), row(2), row(3), row(4)), created_at: '2026-11-01T00:00:00Z' }], [31, { state: 'closed' }]]), prGraph: { openListed: [], openComplete: true, openReferences: new Map() } } });
  assert.ok(pass.changed);
  fx.confirm('1-3', 'build');
  const doc = fx.parent(), kept = JSON.stringify(doc.private.row_checks);
  assert.equal(pass.put(doc), false);
  assert.equal(JSON.stringify(doc.private.row_checks), kept);
  const [fold] = pass.folds([{ source: 'reconcile', seen: [...pass.findings, { code: 'OTHER' }], hold: ['x'] }], doc);
  assert.deepEqual(fold.seen, [{ code: 'OTHER' }]);
  assert.ok(fold.hold.length > 1 && fold.hold[0] === 'x', 'its findings stay as the confirm left them');
  assert.equal(pass.put(before), true, 'and on the document it read it writes');
});

test('stored checks that do not read as written count as never checked, and older copies keep the document', () => {
  for (const broken of [5, 'x', null, [{}], [{ at: 'soon', waits: 'build', rows: [[1, 'a']] }], [{ at: '2026-12-19T00:00:00.000Z', waits: 'whenever', rows: [] }], [{ at: '2026-12-19T00:00:00.000Z', waits: 'build', rows: [[1, 'not a digest']] }]]) {
    const fx = world();
    fx.look();
    fx.confirm('1-3', 'build');
    fx.store.mutate('parent', 421, { writer: controller, change: doc => { doc.private.row_checks[TASK] = broken; return doc; } });
    assert.equal(fx.look(), '|1-3', JSON.stringify(broken));
  }
  const fx = world();
  fx.look();
  fx.store.mutate('parent', 421, { writer: controller, change: doc => { doc.private.row_checks[TASK] = [{ at: '2031-01-01T00:00:00.000Z', waits: 'reply', rows: doc.private.row_checks[TASK][0].rows }]; return doc; } });
  assert.equal(fx.look(), '1-3|', 'a check dated years ahead holds nothing back');
});

test('a closed task drops out, and its rows are due again, as old as they were, once it is open', () => {
  const fx = world();
  fx.look();
  fx.confirm('1-3', 'build');
  fx.github.issues.get(TASK).state = 'closed';
  fx.github.issues.get(TASK).state_reason = 'not_planned';
  fx.look();
  assert.deepEqual(fx.parent().private.row_checks[TASK].map(group => [group.waits, group.note, group.rows.length]), [['seen', undefined, 3]], 'no answer outlives the task');
  assert.equal(fx.open(CODE), null);
  assert.doesNotMatch(load('programme-row-checks.cjs').takeoverLines(fx.parent(), fx.binding, 'x').join('\n'), /#30/);
  fx.github.issues.get(TASK).state = 'open';
  fx.body(row(1), row(2), row(3), row(4));
  assert.equal(fx.look(22 * HOUR), null, 'not one of them is a day old');
  assert.equal(fx.look(2 * HOUR), '|1-3', 'the new one has its own day');
  assert.equal(fx.look(DAY), '|1-4');
});

test('below the readers gate nothing is stored or listed, the command refuses and a takeover says so', () => {
  const { ROW_CHECKS_READERS_SINCE } = load('programme-readers.cjs');
  const [major, minor] = ROW_CHECKS_READERS_SINCE.split('.').map(Number);
  const fx = world({ minToolkit: `${major}.${minor - 1}.99` });
  assert.equal(fx.look(), null);
  assert.equal(fx.parent().private.row_checks, undefined);
  fx.refuses('READERS_NOT_READY', /min_toolkit must be \d+\.\d+\.\d+ or later/, `row-write --issue ${TASK} --confirm 1 --waits build`, '--reason', 'x');
  assert.throws(() => fx.confirm('1', 'build'), error => error.message.includes(`must be ${ROW_CHECKS_READERS_SINCE} or later`));
  assert.match(load('programme-row-checks.cjs').takeoverLines(fx.parent(), fx.binding, 'row-write').join('\n'), /not looked for/);
  assert.equal(world({ minToolkit: ROW_CHECKS_READERS_SINCE }).look(), '|1-3');
});

test('a takeover names every task with rows to check once, and the ones waiting to be built as a count', () => {
  const fx = world();
  const lines = () => { fx.later(MINUTE); return fx.prints('takeover --session controller-2 --prefix INT-TK421- --surface desk --next look').split('\n').filter(line => /open rows|Open rows|Rows confirmed|^- #3/.test(line)); };
  assert.match(lines().join('\n'), /^Open rows with no check on record: not looked for yet: the next complete refresh does$/);
  fx.look();
  fx.confirm('1-2', 'build');
  assert.deepEqual(lines().map(line => line.replace(/\(`?.*row-write.*$/, '(...)')), ['Open rows with no check on record in the last day, as of the last refresh: on 2 tasks; tick, reword or confirm each (...)',
    '- #30: 1 open row with no check on record in the last day: 3', '- #31: 3 open rows with no check on record in the last day: 1-3', 'Rows confirmed as waiting to be built, not listed: 2 (#30: 2)']);
  fx.confirm('3', 'person');
  fx.confirm('1-3', 'build', 'later', 31);
  assert.deepEqual(lines(), ['Open rows with no check on record in the last day, as of the last refresh: none', 'Rows confirmed as waiting to be built, not listed: 5 (#30: 2, #31: 3)']);
});

test('the claim of a takeover prints the same list as its dry run', () => {
  const { fixture } = require('./programme-takeover-fixture.cjs');
  const fx = fixture(), args = ['takeover', '--session', 'desk-controller-2', '--prefix', 'INT-TK421-', '--surface', 'test harness', '--next', 'read the repository map'];
  for (const run of [fx.run(args), fx.run([...args, '--apply', '--controller'])]) {
    assert.equal(run.error, null);
    assert.equal(String(run.result).match(/^Open rows with no check on record: .*$/gm)?.length, 1, String(run.result));
  }
});

test('the finding is answered by the work: never disposed, and an ack is a promise that runs out', () => {
  const fx = world();
  fx.look();
  const { id } = fx.open(CODE);
  assert.throws(() => fx.ok(`dispose --finding ${id}`, '--reason', 'later'), error => error.code === 'FINDING_NO_DISPOSE');
  fx.ok(`ack --finding ${id}`, '--next', 'ask the vendor');
  assert.equal(fx.open(CODE).state, 'acknowledged');
  fx.look(2 * DAY);
  assert.equal(fx.open(CODE).state, 'new');
});

test('a holder order confirms rows, and one that is not whole is refused before anything runs', () => {
  const fx = world(), order = load('programme-holder-order.cjs');
  fx.look();
  const make = op => ({ schema: order.SCHEMA, order_id: 'order-confirm', parent_issue: 421, holder_session: controller.session, epoch: fx.parent().fence.epoch, expires_at: new Date(Date.parse(fx.now()) + HOUR).toISOString(), record: 'INT-TK421-1', ops: [{ command: 'row-write', issue: TASK, ...op }] });
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'row-checks-')), 'order.json');
  try {
    fs.writeFileSync(file, JSON.stringify(make({ confirm: '1-2', waits: 'reply', reason: 'asked the vendor' })));
    fx.prints('run-order --session runner-1 --json', '--order', file);
    assert.deepEqual(fx.open(CODE).diagnostics, { rest: [[3, 3]] });
  } finally { fs.rmSync(path.dirname(file), { recursive: true, force: true }); }
  for (const op of [{ confirm: '1' }, { confirm: '1', waits: 'build' }, { confirm: '1', waits: 'later', reason: 'x' }, { confirm: 1, waits: 'build', reason: 'x' }, { confirm: '1', waits: 'build', reason: 'x', number: true }, { number: true, waits: 'build' }, { tick: ['1'], reason: 'x' }]) {
    assert.throws(() => order.validateOrder(make(op), { nowMs: () => Date.parse(fx.now()) }), error => error.code === 'ORDER_INVALID', JSON.stringify(op));
  }
});

// ---- round 2: a list or page not read never reads as none, and an age is the row's own ----

const FAR = 30 * DAY;
// Task #30 with every row ticked and looked at, a month before `act` adds to it.
const ticked = act => { const fx = world({ rows: [row(1, 'One', 'x'), row(2, 'Two', 'x')] }); assert.equal(fx.look(), null); fx.later(FAR); act(fx); return fx; };

test('red-first: a row added to a task whose other rows are all ticked has its own day', () => {
  for (const [how, act, id] of [['by hand', fx => fx.body(row(1, 'One', 'x'), row(2, 'Two', 'x'), row(3)), 3], ['with row-write --add', fx => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'row-add-')), file = path.join(dir, 'rows.md'); try { fs.writeFileSync(file, 'A third thing\n'); fx.ok(`row-write --issue ${TASK} --add --file`, file); } finally { fs.rmSync(dir, { recursive: true, force: true }); } }, 3],
    ['by unticking one', fx => fx.body(row(1, 'One', 'x'), row(2, 'Two')), 2]]) {
    const fx = ticked(act);
    assert.equal(fx.look(), null, `${how}: a minute old`);
    assert.equal(fx.look(23 * HOUR), null, `${how}: 23 hours old`);
    assert.equal(fx.look(HOUR), `|${id}`, `${how}: a day old`);
  }
});

test('red-first: a programme where nothing happens settles, with rows listed and with none', () => {
  for (const act of [() => {}, fx => fx.openPr(60, `Refs #${TASK}\n\nRows #${TASK}: 1`), fx => { fx.confirm('1-3', 'build'); fx.confirm('1-3', 'person', 'the owner knows', 31); }]) {
    const fx = world();
    fx.look(); act(fx); fx.look(); fx.look();
    // The first hour can change a row once: checks that never started stop reading as running.
    fx.later(HOUR); fx.look();
    fx.later(HOUR);
    const text = fx.prints('reconcile', '--json'), preview = JSON.parse(text.slice(text.indexOf('{')));
    assert.deepEqual([preview.summary, (preview.effects || []).map(effect => effect.kind)], ['No changes', []]);
    fx.later(HOUR);
    assert.equal(fx.pass().summary, 'No changes');
  }
});

test('red-first: a takeover says none only of tasks a complete refresh looked at', () => {
  const lines = fx => load('programme-row-checks.cjs').takeoverLines(fx.parent(), fx.binding, 'x');
  const early = world();
  early.confirm('1', 'build');
  assert.deepEqual(lines(early), ['Open rows with no check on record: not looked for yet: the next complete refresh does'], 'a confirm looks at no other row');
  early.confirm('2-3', 'build');
  assert.deepEqual(lines(early).slice(0, 2), ['Open rows with no check on record in the last day, as of the last refresh: none on the tasks it looked at', 'Not looked at yet: 1 task (#31); the next complete refresh does'], 'every row of #30 is answered');
  const clean = world({ rows: [row(1, 'One', 'x')] });
  clean.github.issues.get(31).body = clean.github.issues.get(31).body.replace(/\[ \]/g, '[x]');
  clean.look();
  assert.deepEqual(lines(clean), ['Open rows with no check on record in the last day, as of the last refresh: none']);
});

test('red-first: a reconcile, which reads no pull requests, leaves what the last refresh listed as it is', () => {
  const fx = world();
  fx.openPr(60, `Refs #${TASK}\n\nRows #${TASK}: 1`);
  assert.equal(fx.look(), '|2-3');
  const before = [fx.open(CODE), fx.parent().private.row_checks];
  fx.ok('reconcile --apply');
  assert.deepEqual([fx.open(CODE), fx.parent().private.row_checks], before);
  fx.body(row(1), row(2, 'Thing 2', 'x'), row(3));
  fx.ok('reconcile --apply');
  assert.deepEqual(fx.open(CODE), before[0], 'the next refresh clears it');
  assert.equal(fx.look(), '|3');
});

// ---- row 361: every day, on its date, and one wait named once ----

test('red-first (row 361): a row that waits on a person, a reply or a live step comes back every day, answered or not', () => {
  for (const waits of ['person', 'reply', 'live']) {
    const fx = world();
    fx.look();
    for (let day = 0; day < 3; day += 1) { fx.confirm('1-3', waits); assert.equal(fx.look(12 * HOUR), null, waits); assert.equal(fx.look(12 * HOUR), '1-3|', `${waits}, day ${day + 1}`); }
    assert.equal(fx.look(DAY), '1-3|', 'and one nobody answers stays');
  }
});

test('red-first (row 361): a row that waits on a date is confirmed with it, and comes back that day', () => {
  const fx = world(), run = `row-write --issue ${TASK} --confirm 1-3`, why = ['--reason', 'the shop opens'];
  fx.look();
  fx.refuses('USAGE', /--waits date takes the day it waits for as --due 2027-01-15/, `${run} --waits date`, ...why);
  for (const due of ['soon', '2027-02-30', '2027-1-5', '2027-01-15T00:00:00Z']) fx.refuses('USAGE', /--due 2027-01-15/, `${run} --waits date --due ${due}`, ...why);
  for (const waits of ['build', 'person', 'reply', 'live']) fx.refuses('USAGE', /no other --waits takes one/, `${run} --waits ${waits} --due 2027-01-15`, ...why);
  fx.refuses('ROW_REFUSED', /2026-12-20 is here already/, `${run} --waits date --due 2026-12-20`, ...why);
  fx.refuses('ROW_REFUSED', /2028-01-15 is over a year away/, `${run} --waits date --due 2028-01-15`, ...why);
  fx.refuses('USAGE', /go with row-write --confirm/, `row-write --issue ${TASK} --tick 1 --due 2027-01-15`);
  assert.equal(fx.confirm('1-3', 'date', 'the shop opens', TASK, '2027-01-15').back, '2027-01-15, if it is still open');
  assert.equal(fx.look(Date.parse('2027-01-14T23:00:00Z') - Date.parse(fx.now())), null, 'the evening before');
  assert.equal(fx.look(HOUR), '1-3|');
  const [entry] = JSON.parse(fx.prints('attention', '--json')).findings.filter(finding => finding.code === CODE);
  assert.deepEqual(entry.confirmed_before.map(({ waits, reason }) => [waits, reason]), [['on a date', 'until 2027-01-15: the shop opens']]);
  // An answer from before dates were kept names none: it comes back like any other.
  fx.store.mutate('parent', 421, { writer: controller, change: doc => { doc.private.row_checks[TASK] = doc.private.row_checks[TASK].map(group => ({ ...group, at: fx.now(), note: 'due in March' })); return doc; } });
  assert.equal(fx.look(23 * HOUR), null);
  assert.equal(fx.look(HOUR), '1-3|');
});

const OWNER = 'Owner test: the page on the phone.', ASKED = 'The vendor confirms the price by email.';

test('red-first (row 361): a wait its rows say in full is named once a day, with its rows', () => {
  for (const uat of [false, true]) {
    const fx = world({ rows: [row(1, OWNER), row(2, ASKED)] }).leave({ uat });
    assert.equal(fx.named(), CODE, uat ? 'the owner owes a test' : 'on hold');
    assert.match(fx.said(), /look first at 1-2/);
    fx.confirm('1-2', 'person');
    assert.equal(fx.names(), '', 'and answered today it is not named again under the other name');
    assert.equal(fx.names(DAY), CODE, 'the next day once more');
    fx.confirm('2', 'date', 'they are back then', TASK, '2027-01-15');
    assert.equal(fx.names(), CODE, 'one row stands until its date, the other is listed');
  }
});

test('row 361: a wait the rows do not say in full is still named by itself', () => {
  for (const [what, rows, act = () => {}, uat = false] of [
    ['a row that waits to be built', [row(1, OWNER), row(2)]],
    ['one confirmed as waiting to be built', [row(1, OWNER), row(2, ASKED)], fx => fx.confirm('2', 'build')],
    ['only a row with a date to come', [row(1, OWNER)], fx => fx.confirm('1', 'date', 'back then', TASK, '2027-01-15')],
    ['the owner\'s test, with a row that waits on somebody else', [row(1, ASKED)], () => {}, true],
    ['a page not read for certain', [row(1, OWNER)], fx => { const issue = fx.github.issues.get(TASK); issue.body = issue.body.replace('F.\n', 'F.\rG.\n'); }],
  ]) {
    const fx = world({ rows });
    fx.look();
    fx.leave({ uat });
    act(fx);
    assert.match(fx.names(), /^WAIT_AGED/, what);
  }
});

// ---- when the turn end first tells a wait, and how often after ----

// The turn end tells what netCallout gives (toolkit-owed-check-hook.cjs netItems), from the few fields its cache keeps. The
// controller answers each time it is told, and only then. A wait told by WAIT_AGED alone came back there each day.
for (const [wait, options] of Object.entries({
  'on a person': {}, 'on a reply': { text: 'The vendor confirms the price by email.' }, 'on a live step': { text: 'The page is live on the shop.' }, "on the owner's test": { uat: true },
})) test(`red-first (row 361): a task that waits ${wait} is told at the turn end at once and every day`, () => {
  const state = load('programme-state.cjs');
  const { text = 'Owner test: the page on the phone.', uat = false } = options;
  const fx = world({ rows: [row(1, text)] }).leave({ uat }), start = Date.parse(fx.now()), told = [];
  for (let step = 0; step < 27; step += 1) {
    const open = fx.parent().attention.filter(entry => entry.issue === TASK && ['WAIT_AGED', CODE].includes(entry.code))
      .map(({ id, code, issue, kind, state: at, changed_at, due }) => ({ id, code, issue, kind: kind ?? null, state: at, changed_at, due: due ?? null }));
    const called = state.netCallout(open, fx.now()).entries;
    if (called.length) told.push(Math.round((Date.parse(fx.now()) - start) / HOUR));
    for (const { code, id } of called) { if (code === CODE) fx.confirm('1', 'person'); else fx.ok(`dispose --finding ${id}`, '--reason', 'known'); }
    fx.look(2 * HOUR);
  }
  assert.equal(told[0], 0);
  assert.equal(told.length, 3, told.join(', '));
  assert.ok(told.every((at, nth) => nth === 0 || at - told[nth - 1] <= 26), `told after ${told.join(', ')} hours`);
});
