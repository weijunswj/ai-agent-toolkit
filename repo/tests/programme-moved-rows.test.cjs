'use strict';

// Finished DONE WHEN rows move off a full task page by themselves (programme-moved-rows.cjs), through the one page writer. A task page only
// ever grew: #1467 reached 59,000 characters in December 2026, and the controller cut text off it by hand. Every test runs the real
// commands and passes against an in-memory GitHub.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const SCRIPTS = path.join(ROOT, 'skills/github-program-reconciler/scripts');
const state = require(path.join(SCRIPTS, 'programme-state.cjs'));
const cli = require(path.join(SCRIPTS, 'programme.cjs'));
const rows = require(path.join(SCRIPTS, 'programme-child-rows.cjs'));
const rowWrite = require(path.join(SCRIPTS, 'programme-row-write.cjs'));
const { replacePage } = require(path.join(SCRIPTS, 'programme-page-write.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');

const repository = 'acme/app';
const READY = '99.0.0';
const temps = [];
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moved-rows-')); temps.push(dir); return dir; };
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });

const FILL = 'word '.repeat(80).trim();
// A numbered page of `count` rows of about 400 characters each, the numbers in `open` unticked; `notes` characters of text stand below.
const pageOf = ({ count = 8, open = [], notes = 52000, extra = {}, eol = '\n' } = {}) => ['# TASK', '', '## WHY', '', 'Rows fill the page.', '', '## DONE WHEN', '', rows.numbersLine(count), '',
  ...Array.from({ length: count }, (_, at) => extra[at + 1] ?? `- [${open.includes(at + 1) ? ' ' : 'x'}] **${at + 1}.** Row ${at + 1} holds: ${FILL}`), '', '## Notes', '', 'n'.repeat(notes), ''].join(eol);
const github = page => { const fake = new FakeGitHub({ repository, store: 'acme/state-store' }); fake.addIssue(30, { body: page }); return fake; };
const bodyOf = (fake, issue = 30) => fake.issues.get(issue).body;
const binding = { repository, min_toolkit: READY, parent_issue: 421 };
const quiet = fake => new rowWrite.PageWriter({ transport: fake, repository, pause: () => {} });
const mover = (writer, bound = binding) => rowWrite.rowMover(writer, bound);
const command = (fake, args, writer = quiet(fake)) => rowWrite.runRowWrite({ args: { issue: 30, ...args }, tasks: [30, 31], writer, binding });
const onPage = body => rows.doneWhenNumbers(body).rows.map(row => row.number);
const offPage = body => rows.doneWhenNumbers(body).off.map(row => row.number);
const movedLine = body => body.split('\n').filter(line => line.startsWith('Finished rows moved off this page'));
const done = body => rows.rowTicks(body).done_when;
const posts = fake => fake.calls.filter(call => call.method === 'POST' && /\/issues\/\d+\/comments$/.test(call.path));
// The text of a row as it stands on a page, for a comparison with its copy.
const lineOf = (body, number) => body.split('\n').find(line => line.includes(`**${number}.**`));

test('#1467 row 180: ticked rows leave a full page in full for a comment, and the page keeps one line that counts and links them', () => {
  const page = pageOf({ open: [3, 8] }), fake = github(page);
  const moved = mover(quiet(fake)).move(30);
  const now = bodyOf(fake), [comment] = fake.commentsOf(30);
  assert.deepEqual([moved.rows, moved.comments], [[1, 2, 4, 5, 6, 7], [`https://github.com/acme/app/issues/30#issuecomment-${comment.id}`]]);
  assert.deepEqual([onPage(now), offPage(now)], [[3, 8], [1, 2, 4, 5, 6, 7]], 'open rows stay');
  assert.deepEqual(movedLine(now), [`Finished rows moved off this page (6): [1-2, 4-7](${moved.comments[0]}).`]);
  assert.deepEqual(done(now), { ticked: 6, total: 8 }, 'the count is the one from before');
  assert.deepEqual(done(page), { ticked: 6, total: 8 });
  for (const number of moved.rows) assert.ok(comment.body.includes(`${lineOf(page, number)}`), `row ${number} is in the comment word for word`);
  assert.equal(now.slice(now.indexOf('## Notes')), page.slice(page.indexOf('## Notes')), 'the rest of the page is untouched');
  // Again: nothing is full, so nothing is read or written twice.
  assert.equal(mover(quiet(fake)).move(30), null);
  assert.equal(fake.commentsOf(30).length, 1);
});

test('#1467 row 180: a page that is not full, or whose readers may be older, keeps its rows', () => {
  const small = github(pageOf({ notes: 100 }));
  assert.equal(mover(quiet(small)).move(30), null);
  const old = github(pageOf());
  assert.equal(mover(quiet(old), { ...binding, min_toolkit: '3.330.0' }).move(30), null);
  for (const fake of [small, old]) assert.deepEqual([posts(fake).length, onPage(bodyOf(fake)).length], [0, 8]);
});

test('#1467 row 180: nothing leaves the page when the copy does not read back as sent, and the next run takes the comment that is there', () => {
  for (const [name, answer] of [
    ['refused', call => (call.method === 'POST' && /\/comments$/.test(call.path) ? { status: 403, json: { message: 'no' } } : undefined)],
    ['changed', call => (call.method === 'GET' && /\/issues\/comments\/\d+$/.test(call.path) ? { status: 200, json: { id: 1, body: 'cut short' } } : undefined)],
    ['unread', call => (call.method === 'GET' && /\/issues\/comments\/\d+$/.test(call.path) ? { status: 502, json: {} } : undefined)],
  ]) {
    const page = pageOf(), fake = github(page);
    let on = true;
    fake.intercept(call => (on ? answer(call) : undefined));
    assert.throws(() => mover(quiet(fake)).move(30), /No row.*left the page/, name);
    assert.equal(bodyOf(fake), page, name);
    on = false;
    const there = fake.commentsOf(30).length;
    assert.deepEqual(mover(quiet(fake)).move(30).rows, [1, 2, 3, 4, 5, 6, 7, 8], name);
    assert.equal(fake.commentsOf(30).length, 1, `${name}: a comment left by the first run (${there}) is used, never posted twice`);
  }
});

test('#1467 row 180: a comment GitHub does not keep as sent stops the move with its link, and no pass posts it again', () => {
  const page = pageOf(), fake = github(page);
  let alters = true;
  const change = () => { for (const comment of fake.commentsOf(30)) fake.comments.get(comment.id).body = comment.body.replace('Row 5 holds', 'Row 5 held'); };
  fake.intercept(call => { if (alters && call.method === 'GET') change(); return undefined; });
  assert.throws(() => mover(quiet(fake)).move(30), /does not read back as the finished rows sent/);
  for (let pass = 0; pass < 2; pass += 1) assert.throws(() => mover(quiet(fake)).move(30), /issuecomment-\d+ was posted for these finished rows and does not hold them as sent. No row left the page/);
  assert.equal(fake.commentsOf(30).length, 1);
  assert.equal(bodyOf(fake), page);
  // Deleted, as the message says, and kept as sent this time.
  fake.comments.clear();
  alters = false;
  assert.equal(mover(quiet(fake)).move(30).rows.length, 8);
});

test('#1467 row 180: rows too long for one comment go to the next one, and the line links every part', () => {
  const long = number => `- [x] **${number}.** Row ${number}: ${'long words '.repeat(1100)}`;
  const page = pageOf({ count: 5, notes: 100, extra: Object.fromEntries([1, 2, 3, 4, 5].map(number => [number, long(number)])) });
  // A real page holds at most 65,536 characters; two moves fill more than one comment here in one go.
  const fake = github(page.replace('n'.repeat(100), 'n'));
  const copies = new (require(path.join(SCRIPTS, 'programme-moved-rows.cjs')).RowCopies)({ transport: fake, repository, issue: 30 });
  const kept = copies.keep(Array.from({ length: 7 }, (_, at) => ({ number: at + 1, text: long(at + 1).trimEnd() })));
  assert.equal(new Set([...kept.values()].map(copy => copy.url)).size, 2);
  for (const comment of fake.commentsOf(30)) assert.ok(comment.body.length < 60000, String(comment.body.length));
  const moved = mover(quiet(fake)).move(30);
  assert.deepEqual(moved.rows, [1, 2, 3, 4, 5]);
  assert.equal(fake.commentsOf(30).length, 2, 'rows a comment holds already are not posted again');
  // A later move has its own comment, linked on the same one line.
  const again = github(pageOf({ open: [7, 8] }));
  mover(quiet(again)).move(30);
  again.issues.get(30).body = bodyOf(again).replace('- [ ] **7.**', '- [x] **7.**').replace('## Notes\n', `## Notes\n\n${'m'.repeat(5000)}\n`);
  assert.deepEqual(mover(quiet(again)).move(30).rows, [7]);
  const [one, two] = again.commentsOf(30).map(comment => `https://github.com/acme/app/issues/30#issuecomment-${comment.id}`);
  assert.deepEqual(movedLine(bodyOf(again)), [`Finished rows moved off this page (7): [1-6](${one}), [7](${two}).`]);
});

test('#1467 row 180: a row stays while an open pull request works on it, an open box stands in it, it moved to another task, or a comment would tell somebody', () => {
  const extra = { 2: `- [x] **2.** **PR 9 G2 L1 (real):** ${FILL}`, 4: `- [x] **4.** ${FILL}\n  - [ ] a part still open`, 5: `- [x] **5.** ${FILL}: moved to #31, which owns it`, 6: `- [x] **6.** Ask @somebody: ${FILL}`, 7: `- [x] **7.** **PR 8 G2 L1 (real):** ${FILL}\n  with a second line` };
  const fake = github(pageOf({ count: 20, extra }));
  fake.addPr(9, { head: 'a'.repeat(40), body: 'Refs #30\n\nRows: 3' });
  fake.addPr(8, { head: 'b'.repeat(40), body: 'Refs #30\n\nRows: 1', state: 'CLOSED', merged: true });
  const moved = mover(quiet(fake)).move(30), now = bodyOf(fake);
  assert.deepEqual(onPage(now), [2, 3, 4, null, 5, 6]);
  assert.ok(fake.commentsOf(30)[0].body.includes(`${extra[7]}\n`), 'a row takes every line of its own with it');
  assert.ok(!now.includes('with a second line'));
  assert.equal(moved.rows.length, 15);
  // The list of open pull requests that cannot be read moves nothing.
  const unread = github(pageOf());
  unread.intercept(call => (call.path.includes('/pulls?') ? { status: 502, json: {} } : undefined));
  assert.throws(() => mover(quiet(unread)).move(30), /open pull requests could not be read/);
  assert.equal(onPage(bodyOf(unread)).length, 8);
});

test('#1467 row 180: --untick opens a moved row again in its place, with its number, from its copy', () => {
  for (const [eol, open] of [['\n', [3, 8]], ['\r\n', [8]], ['\n', []]]) {
    const page = pageOf({ open, eol }), fake = github(page);
    mover(quiet(fake)).move(30);
    assert.equal(command(fake, { untick: ['5'] }).outcome, 'DONE');
    const now = bodyOf(fake);
    assert.deepEqual(onPage(now), [...open, 5].sort((a, b) => a - b));
    assert.ok(now.replace(/\r/g, '').includes(lineOf(page, 5).replace(/\r/g, '').replace('[x]', '[ ]')));
    assert.ok(!offPage(now).includes(5));
    assert.deepEqual(done(now), { ticked: 8 - open.length - 1, total: 8 });
    assert.equal(command(fake, { untick: ['5'] }).outcome, 'NOOP');
    // By its words too, and the last one takes the line with it.
    assert.equal(command(fake, { untick: ['Row 6 holds'] }).outcome, 'DONE');
    for (const number of offPage(bodyOf(fake))) command(fake, { untick: [String(number)] });
    assert.deepEqual([movedLine(bodyOf(fake)), onPage(bodyOf(fake))], [[], [1, 2, 3, 4, 5, 6, 7, 8]]);
    assert.deepEqual(done(bodyOf(fake)), { ticked: 0, total: 8 });
  }
});

test('#1467 row 180: every other row command knows a moved row: ticking it changes nothing, and it is never added, reworded or moved twice', () => {
  const page = pageOf({ open: [3] }), fake = github(page);
  fake.addIssue(31, { body: pageOf({ notes: 10 }) });
  mover(quiet(fake)).move(30);
  const body = bodyOf(fake);
  assert.equal(command(fake, { tick: ['5'] }).outcome, 'NOOP');
  assert.equal(command(fake, { tick: ['Row 5 holds'] }).outcome, 'NOOP');
  assert.throws(() => command(fake, { add: [lineOf(page, 5).slice('- [x] **5.** '.length)] }), /has this row already: row 5, finished and moved off it/);
  assert.throws(() => command(fake, { reword: '5', text: 'Said anew' }), /Row 5 is finished and moved off the page/);
  assert.throws(() => command(fake, { move: '5', to: 31 }), /Row 5 is finished and moved off the page/);
  assert.throws(() => command(fake, { untick: ['77'] }), /No DONE WHEN row has the number 77/);
  assert.equal(bodyOf(fake), body);
  // A new row never takes the number of one that moved, the highest one included.
  assert.deepEqual(command(fake, { add: ['A new row'] }).numbers, [9]);
  command(fake, { tick: ['3'] });
  // A page with no row left takes a new one under its line.
  const bare = github(pageOf());
  mover(quiet(bare)).move(30);
  assert.deepEqual([onPage(bodyOf(bare)), command(bare, { add: ['The next row'] }).numbers, done(bodyOf(bare))], [[], [9], { ticked: 8, total: 9 }]);
  // An edited copy brings nothing back, and the refusal names it.
  fake.comments.get(fake.commentsOf(30)[0].id).body += ' more';
  assert.throws(() => command(fake, { untick: ['5'] }), /its copy at https:\/\/github\.com\/acme\/app\/issues\/30#issuecomment-\d+ is gone or was edited/);
});

test('#1467 row 180: a row command that leaves the page full moves its finished rows at once, and a move that fails never fails the command', () => {
  const fake = github(pageOf({ open: [3, 8] }));
  const said = command(fake, { tick: ['3'] });
  assert.deepEqual([said.outcome, said.finished_rows_moved[0].rows, said.done_when], ['DONE', [1, 2, 3, 4, 5, 6, 7], { ticked: 7, total: 8 }]);
  assert.deepEqual([onPage(bodyOf(fake)), done(bodyOf(fake))], [[8], { ticked: 7, total: 8 }]);
  const refused = github(pageOf({ open: [3, 8] }));
  refused.intercept(call => (call.method === 'POST' && /\/comments$/.test(call.path) ? { status: 403, json: {} } : undefined));
  const kept = command(refused, { tick: ['3'] });
  assert.equal(kept.outcome, 'DONE');
  assert.match(kept.finished_rows_not_moved[0].why, /No row left the page/);
  assert.equal(onPage(bodyOf(refused)).length, 8);
});

test('#1467 row 180: a page with no numbers yet gets them before its rows move', () => {
  const page = pageOf({ open: [3] }).replace(/\*\*\d+\.\*\* /g, '').replace(/<!-- programme-rows.*-->\n\n/, '');
  const fake = github(page);
  assert.deepEqual(mover(quiet(fake)).move(30).rows, [1, 2, 4, 5, 6, 7, 8]);
  assert.deepEqual([onPage(bodyOf(fake)), done(bodyOf(fake))], [[3], { ticked: 7, total: 8 }]);
});

test('#1467 row 180: a line of moved rows that does not read as written never lets a task read as all done', () => {
  const link = 'https://github.com/acme/app/issues/30#issuecomment-7';
  const page = line => `## DONE WHEN\n\n${rows.numbersLine(9)}\n\n${line}\n\n- [x] **9.** The last one\n`;
  const good = `Finished rows moved off this page (3): [1-2, 4](${link}).`;
  assert.deepEqual([done(page(good)), rows.unreadable(page(good)), rows.uncheckedRows(page(good))], [{ ticked: 4, total: 4 }, null, 0]);
  for (const bad of [good.replace('(3)', '(4)'), good.replace('1-2', '2-1'), good.replace('1-2, 4', '1-4, 4'), good.replace('.com', '.org'), good.replace(/\.$/, ''), `${good} And more.`, good.replace('1-2', '1, 2')]) {
    const read = done(page(bad));
    assert.ok(read.ticked < read.total, bad);
    assert.equal(rows.uncheckedRows(page(bad)), 1, bad);
    assert.match(rows.unreadable(page(bad)), /line 5: its line of finished rows/, bad);
    const fake = github(page(bad));
    assert.throws(() => command(fake, { add: ['Another'] }), /cannot be read for certain/, bad);
  }
  // Hidden, in code or outside the section it is no such line.
  for (const body of [page(`<!-- ${good} -->`), page(`\`\`\`\n${good}\n\`\`\``), `${good}\n\n${page('')}`]) assert.deepEqual(done(body), { ticked: 1, total: 1 });
  // Two writers may each have put one there: both count, each row once, and a row on the page is the one that stands.
  const two = page(`${good}\n\nFinished rows moved off this page (3): [4-5, 9](${link}0).`);
  assert.deepEqual([offPage(two), done(two)], [[1, 2, 4, 5], { ticked: 5, total: 5 }]);
});

// ---- Two writers at once ----

// One writer, one request at a time (as repo/tests/programme-row-write.test.cjs steps them). A change may read a comment itself, where
// the writer takes a failure as "no such row", so a request not answered yet stops the run whatever was made of it.
const STOP = Symbol('next request');
function stepped(fake, work) {
  const answers = [], writer = { done: false, result: null, error: null };
  writer.step = () => {
    let at = 0, wanted = null;
    const ask = call => { if (wanted) throw STOP; if (at < answers.length) return structuredClone(answers[at++]); wanted = call; throw STOP; };
    const transport = { request: (...args) => ask(() => fake.request(...args)), graphql: (...args) => ask(() => fake.graphql(...args)) };
    const pause = () => { ask(() => null); };
    let result = null, error = null;
    try { result = work(new rowWrite.PageWriter({ transport, repository, pause }), { transport, pause }); } catch (caught) { error = caught; }
    if (wanted) answers.push(structuredClone(wanted())); else Object.assign(writer, { done: true, result, error });
  };
  return writer;
}
const ORDERS = Number(process.env.MOVED_ROWS_ORDERS || 8);
const dice = seed => () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const STAMP = '<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN STATE v2 toolkit=3.0.0 sha256=000000000000 -->\nstamp 1\n<!-- AI-AGENT-TOOLKIT:programme-state:END STATE -->\n';
const drawing = (writer, { transport, pause }) => {
  const { body } = writer.read(30);
  return replacePage({ transport, repository, issue: 30, before: body, next: body.replace(/stamp \d+/, 'stamp 2'), pause, stops: new Set() });
};

test('#1467 row 180: a move beside another writer loses no row, whatever order their requests take', () => {
  const move = writer => mover(writer).move(30);
  const run = args => writer => command(null, args, writer);
  const seven = [1, 2, 4, 5, 6, 7];
  const others = {
    'another move': [move, {}],
    add: [run({ add: ['Quick A item red fox'] }), { added: 'Quick A item red fox' }],
    tick: [run({ tick: ['3'] }), { ticked: 3 }],
    'untick of a row that moves': [run({ untick: ['5'] }), { open: 5 }],
    reword: [run({ reword: '3', text: 'Row three, said better' }), { added: 'Row three, said better' }],
    'the sweep drawing the page': [drawing, {}],
  };
  for (const [name, [other, want]] of Object.entries(others)) {
    let unsure = 0;
    for (let seed = 0; seed < ORDERS; seed += 1) {
      const fake = github(`${STAMP}${pageOf({ open: [3, 8] })}`), roll = dice(seed * 7919 + 1);
      const both = [stepped(fake, move), stepped(fake, other)];
      for (let at = 0; at < 600 && both.some(writer => !writer.done); at += 1) { const pick = seed === 0 ? at % 2 : roll() < 0.5 ? 0 : 1; both[both[pick].done ? 1 - pick : pick].step(); }
      const now = bodyOf(fake), label = `${name}, order ${seed}`, read = rows.doneWhenNumbers(now);
      for (const { error } of both) if (error) { assert.match(error.message, /not proved/, label); unsure += 1; }
      assert.equal(rows.unreadable(now), null, label);
      const copies = new (require(path.join(SCRIPTS, 'programme-moved-rows.cjs')).RowCopies)({ transport: fake, repository, issue: 30 });
      // Every row is on the page or in a comment the page links, once.
      for (let number = 1; number <= 8; number += 1) {
        const here = read.rows.filter(row => row.number === number).length, off = read.off.some(row => row.number === number);
        assert.equal(here + (off ? 1 : 0), 1, `${label}: row ${number}`);
        if (off) assert.match(copies.find(read.off, String(number)).text, new RegExp(`^- \\[x\\] \\*\\*${number}\\.\\*\\* `), `${label}: row ${number} in its comment`);
      }
      assert.ok([3, 8].every(number => read.rows.some(row => row.number === number) || (number === 3 && want.ticked === 3)), `${label}: open rows stay`);
      if (want.added && !both[1].error) assert.equal(read.rows.filter(row => row.text === want.added).length, 1, label);
      if (want.open && !both[1].error) assert.equal(read.rows.find(row => row.number === want.open)?.ticked, false, `${label}: the row opened stays open`);
      if (want.ticked && !both[1].error) assert.notEqual(read.rows.find(row => row.number === want.ticked)?.ticked, false, `${label}: the tick stays`);
      if (!both[0].error && !want.open) assert.ok(seven.every(number => read.off.some(row => row.number === number)), `${label}: the move held`);
      assert.equal(movedLine(now).length, 1, label);
    }
    assert.ok(unsure <= ORDERS / 5, `${name}: ${unsure} of ${2 * ORDERS} writes were not proved`);
  }
});

// ---- The sweep and every other reader ----

// A programme of open tasks with these pages, and a full pass over it as the refresh runs it.
function programme(pages, { min = READY } = {}) {
  const fake = new FakeGitHub({ repository, store: 'acme/state-store' });
  const bound = state.validateBinding({ schema: state.SCHEMA.bindingV2, repository, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'], min_toolkit: min });
  fake.addIssue(421, { body: '## CURRENT\n' });
  const now = () => new Date(fake.clock).toISOString(), toolkitVersion = READY;
  const store = new state.StateStore({ transport: fake, store: bound.store, now, toolkitVersion });
  const outcomes = Object.keys(pages).map((issue, at) => ({ issue: Number(issue), class: 'COMMITTED', parent: 421, order: at + 1 }));
  for (const { issue } of outcomes) fake.addIssue(issue, { parent: 421, body: pages[issue] });
  store.write('parent', 421, state.claimDocument(state.newParent({ repository, parentIssue: 421, outcomes }), { session: 'controller-1', prefix: 'INT-TK421-' }, {}), { sha: null, previous: null });
  for (const outcome of outcomes) store.write('child', outcome.issue, state.newChild({ repository, outcome }), { sha: null, previous: null });
  const fx = { fake, store };
  fx.parent = () => store.read('parent', 421).doc;
  fx.child = issue => store.read('child', issue).doc;
  fx.pass = ({ apply = true } = {}) => new state.Reconciler({ store, reader: new state.ProgrammeGraphReader({ transport: fake, repository }), mutator: new state.GitHubMutator({ transport: fake, repository }), rowMoves: rowWrite.sweepMoves({ transport: fake, repository, binding: bound, pause: () => {} }),
    binding: bound, writer: state.refreshWriter(fx.parent()), toolkitVersion, refreshFacts: true, now }).run({ apply });
  fx.command = argv => {
    let output = '';
    cli.main([...argv, ...(['status', 'refresh'].includes(argv[0]) ? [] : ['--controller', '--session', 'controller-1']), '--json'], { transport: fake, binding: bound, originUrl: 'https://github.com/acme/app.git', repoRoot: tmp(), toolkitVersion, lockFile: path.join(tmp(), 'pass.lock'), attentionDir: tmp(),
      environment: {}, now, pause: () => {}, leasePause: () => {}, stdout: { write: chunk => { output += chunk; } }, stderr: { write: () => {} } });
    return JSON.parse(output.split(/\n(?=\{)/).at(-1));
  };
  return fx;
}
const moves = result => (result.results || []).filter(entry => entry.kind === 'move_rows');

test('#1467 row 180: the sweep moves the finished rows off a full page by itself, and every reader still counts them by their numbers', () => {
  const fx = programme({ 30: pageOf({ open: [3, 8] }), 31: pageOf({ notes: 100 }) });
  // Row 5 was settled by a pull request merged long ago, and row 4 by one still open.
  fx.fake.addPr(7, { head: 'c'.repeat(40), body: 'Refs #30\n\nRows: 5, 6', merged: true, state: 'MERGED', mergedAt: '2026-12-02T00:00:00Z' });
  fx.fake.addPr(9, { head: 'a'.repeat(40), body: 'Refs #30\n\nRows: 4' });
  const planned = fx.pass({ apply: false });
  assert.equal(posts(fx.fake).filter(call => call.path.includes('/issues/30/')).length, 0, 'a dry run writes nothing');
  assert.ok((planned.effects || []).some(effect => effect.kind === 'move_rows' && effect.target.issue === 30), JSON.stringify(planned.effects?.map(effect => effect.kind)));
  const ran = fx.pass();
  assert.deepEqual(moves(ran).map(entry => [entry.target.issue, entry.outcome]), [[30, 'DONE']], JSON.stringify(moves(ran)));
  const now = bodyOf(fx.fake);
  assert.deepEqual([onPage(now), offPage(now)], [[3, 4, 8], [1, 2, 5, 6, 7]]);
  assert.match(now, /BEGIN STATE /, 'the same pass still draws the page');
  assert.deepEqual(onPage(bodyOf(fx.fake, 31)).length, 8, 'a page with room keeps its rows');
  const unticked = result => result.findings.filter(entry => entry.code === 'ROWS_UNTICKED' && entry.issue === 30).map(entry => entry.detail);
  assert.deepEqual(unticked(fx.pass()), [], 'the rows a merged pull request settled read as ticked');
  assert.equal(posts(fx.fake).filter(call => call.path.includes('/issues/30/')).length, 1, 'the next pass moves nothing again');
  // The readers: the board's count, the status answer, the closing check and the page's shape.
  assert.deepEqual([fx.child(30).private.done_when.ticked, fx.child(30).private.done_when.total], [6, 8]);
  assert.deepEqual(fx.command(['status', '--issue', '30']).tasks[0].progress, { ticked: 6, total: 8, moved: 0 });
  assert.deepEqual(state.closureRows.open(now).ids, [3, 8]);
  assert.deepEqual(require(path.join(SCRIPTS, 'programme-task-shape.cjs')).shapeProblems(now).filter(problem => problem.includes('DONE WHEN')), []);
  fx.command(['row-write', '--issue', '30', '--untick', '5']);
  assert.deepEqual(unticked(fx.pass()), ['merged PR #7 settled row 5 still unticked on the page'], 'opened again, row 5 is asked for by its number');
});

test('#1467 row 180: the refresh command, which every sweep runs, moves the rows itself', () => {
  const fx = programme({ 30: pageOf({ open: [3] }) });
  fx.command(['refresh']);
  assert.deepEqual([onPage(bodyOf(fx.fake)), offPage(bodyOf(fx.fake))], [[3], [1, 2, 4, 5, 6, 7, 8]]);
});

// A full page that has given every row number, with a row typed by hand after that: no move can number it.
const noNumberLeft = () => pageOf({ open: [3] }).replace(rows.numbersLine(8), rows.numbersLine(rows.ROW_NUMBER_MAX)).replace('\n\n## Notes', '\n- [ ] A row typed by hand\n\n## Notes');

test('#1467 row 180: a full page whose rows cannot be read for a move is held by its number, and the same refresh moves and draws every other page', () => {
  const full = () => pageOf({ open: [3] });
  const fx = programme({ 30: noNumberLeft(), 31: noNumberLeft(), 32: noNumberLeft(), 33: full(), 34: pageOf({ notes: 100 }) });
  const planned = fx.pass({ apply: false });
  assert.match(planned.effects.filter(effect => effect.kind === 'move_rows').map(effect => effect.text).join('\n'), /^Leave #30's full page as it is: The page has given all 9999 row numbers/);
  const before = bodyOf(fx.fake);
  const ran = fx.command(['refresh']);
  const said = moves(ran);
  assert.deepEqual(said.map(entry => [entry.target.issue, entry.outcome]), [[30, 'HELD'], [31, 'HELD'], [32, 'HELD'], [33, 'DONE']], JSON.stringify(ran).slice(0, 2000));
  assert.match(said[0].detail, /^#30: The page has given all 9999 row numbers/);
  const said30 = body => rows.doneWhenNumbers(body).rows.map(row => [row.number, row.ticked, row.text]);
  assert.deepEqual(said30(bodyOf(fx.fake)), said30(before), 'the held page keeps its rows');
  assert.deepEqual(offPage(bodyOf(fx.fake, 33)), [1, 2, 4, 5, 6, 7, 8], 'pages that cannot move take no place of one that can');
  for (const issue of [30, 33, 34]) assert.match(bodyOf(fx.fake, issue), /BEGIN STATE /, `#${issue} is drawn`);
});

test('#1467 row 180: a pass leaves a closed page alone, moves at most three pages, and moves none when it did not read every open pull request', () => {
  const page = () => pageOf({ open: [3] }), issues = [30, 31, 32, 33, 34];
  const planOf = ({ complete = true, closed = null } = {}) => rowWrite.sweepMoves({ transport: github(page()), repository, binding, pause: () => {} }).plan({ parent: { outcomes: issues.map(issue => ({ issue })) }, docs: new Map(issues.map(issue => [issue, {}])),
    observed: { prGraph: { openComplete: complete, openListed: [] }, issues: new Map(issues.map(issue => [issue, { state: issue === closed ? 'closed' : 'open', body: page() }])) }, takes: () => true }).map(effect => effect.target.issue);
  assert.deepEqual(planOf(), [30, 31, 32]);
  assert.deepEqual(planOf({ closed: 31 }), [30, 32, 33]);
  assert.deepEqual(planOf({ complete: false }), []);
});

test('#1467 row 180: a stranger\'s copy is never used, a row that no longer reads as its copy stays, few finished rows wait, and a moved row\'s number is not given again', () => {
  const { copyText, takeOff } = require(path.join(SCRIPTS, 'programme-moved-rows.cjs'));
  const page = pageOf({ open: [3] }), fake = github(page);
  const text = lineOf(page, 5), url = 'https://github.com/acme/app/issues/30#issuecomment-7';
  fake.request('POST', 'repos/acme/app/issues/30/comments', { body: copyText([{ number: 5, text }]) });
  const theirs = fake.commentsOf(30)[0].id, real = fake.request.bind(fake), mark = comment => (comment?.id === theirs ? { ...comment, author_association: 'NONE', user: { login: 'stranger', type: 'User' } } : comment);
  fake.request = (...call) => { const got = real(...call); return call[0] === 'GET' && /\/comments\b/.test(call[1]) ? { ...got, json: Array.isArray(got.json) ? got.json.map(mark) : mark(got.json) } : got; };
  mover(quiet(fake)).move(30);
  const ours = fake.commentsOf(30)[1].id;
  assert.ok(movedLine(bodyOf(fake))[0].includes(`issuecomment-${ours}`) && !movedLine(bodyOf(fake))[0].includes(`issuecomment-${theirs}`));
  assert.equal(takeOff(new Map([[5, { text: `${text} and more`, url }]]))(page), page);
  const few = github(pageOf({ open: [1, 2, 3, 4, 5, 6], notes: 52500 }));
  assert.equal(mover(quiet(few)).move(30), null, `${bodyOf(few).length} characters, two finished rows`);
  // The page's numbers line is taken off by hand; row 8, the highest, moved off before.
  fake.issues.get(30).body = bodyOf(fake).replace(`${rows.numbersLine(8)}\n`, '');
  command(fake, { add: ['A new row'] });
  assert.deepEqual([onPage(bodyOf(fake)), offPage(bodyOf(fake))], [[3, 9], [1, 2, 4, 5, 6, 7, 8]]);
});

test('#1467 row 179: with a row above it removed, every reader still finds a row by the number it was given', () => {
  // Four numbered rows; the second was taken off the page by hand after pull request #7 settled row 4.
  const page = pageOf({ count: 4, open: [1, 4], notes: 100 });
  const fx = programme({ 30: page.replace(`${lineOf(page, 2)}\n`, '') });
  fx.fake.addPr(7, { head: 'c'.repeat(40), body: 'Refs #30\n\nRows: 4', merged: true, state: 'MERGED', mergedAt: '2026-12-02T00:00:00Z' });
  const found = fx.pass().findings.filter(entry => entry.code === 'ROWS_UNTICKED' && entry.issue === 30).map(entry => entry.detail);
  assert.deepEqual(found, ['merged PR #7 settled row 4 still unticked on the page']);
  assert.deepEqual(state.closureRows.open(bodyOf(fx.fake)).ids, [1, 4], 'the closing check');
  assert.deepEqual(require(path.join(ROOT, 'repo/scripts/toolkit-lookup-records.cjs')).rowsOf(bodyOf(fx.fake)).map(row => row.row), [1, 3, 4], 'the lookup');
  fx.command(['row-write', '--issue', '30', '--tick', '4']);
  assert.match(lineOf(bodyOf(fx.fake), 4), /^- \[x\] \*\*4\.\*\* Row 4 holds/);
  assert.deepEqual(fx.command(['status', '--issue', '30']).tasks[0].progress, { ticked: 2, total: 3, moved: 0 });
  fs.writeFileSync(path.join(tmp(), 'row.md'), 'A new row');
  fx.command(['row-write', '--issue', '30', '--add', '--file', path.join(temps.at(-1), 'row.md')]);
  assert.deepEqual(onPage(bodyOf(fx.fake)), [1, 3, 4, 5], 'a removed row\'s number is not given again');
});

test('#1467 row 180: a pass whose move GitHub refuses keeps every row and still draws the page', () => {
  const fx = programme({ 30: pageOf({ open: [3] }) });
  fx.fake.intercept(call => (call.method === 'POST' && /\/issues\/30\/comments$/.test(call.path) ? { status: 403, json: {} } : undefined));
  const ran = fx.pass();
  assert.deepEqual(moves(ran).map(entry => entry.outcome), ['HELD']);
  assert.match(moves(ran)[0].detail, /No row left the page/);
  assert.equal(onPage(bodyOf(fx.fake)).length, 8);
  assert.match(bodyOf(fx.fake), /BEGIN STATE /);
});

test('#1467 row 180: a blocker on a row reads met, and goes with the next pass, once the row is ticked and moved off its full page, by number and by label, and a dropped row stays there to read dead', () => {
  const audit = `- [ ] **1.** **Audit rows:** ${FILL}`, docs = `- [ ] **2.** **Docs:** ${FILL}`, small = pageOf({ notes: 100, open: [1] });
  const fx = programme({ 30: pageOf({ open: [3], extra: { 1: audit, 2: docs } }), 31: small, 32: small, 33: small, 34: small });
  const holder = { session: 'controller-1', prefix: 'INT-TK421-' };
  const block = (issue, blocker) => { const file = path.join(tmp(), 'patch.json'); fs.writeFileSync(file, JSON.stringify({ blockers: [blocker] })); return fx.command(['update', '--issue', String(issue), '--patch', file]); };
  const waits = { 31: 'task #30 row 1: the audit', 32: 'task #30 row Audit rows: the audit', 33: 'task #30 row 2: the docs', 34: 'task #30 row Docs: the docs' };
  for (const [issue, blocker] of Object.entries(waits)) {
    // Started and stopped, so the sweep and the turn end both check its blockers.
    fx.store.mutate('child', Number(issue), { writer: holder, parentDoc: fx.parent(), change: doc => state.interruptGate(state.assignGate({ ...doc, lifecycle: 'ACTIVE' }, { assignment: `g1-${issue}-a`, role: 'G1' }), { reason: 'stopped' }) });
    block(issue, blocker);
  }
  const results = () => Object.fromEntries(fx.command(['status', '--turn-end']).blocked.map(task => [task.issue, task.entries.map(entry => entry.result).join()]));
  assert.deepEqual(results(), { 31: 'unmet', 32: 'unmet', 33: 'unmet', 34: 'unmet' });
  // Row 2 is dropped by hand; ticking row 1 then moves it at once.
  fx.fake.issues.get(30).body = bodyOf(fx.fake).replace(docs, `- [x] **2.** ~~**Docs:** ${FILL}~~ **Dropped (owner):** not built.`);
  fx.command(['row-write', '--issue', '30', '--tick', '1']);
  assert.deepEqual([onPage(bodyOf(fx.fake)), offPage(bodyOf(fx.fake))], [[2, 3], [1, 4, 5, 6, 7, 8]]);
  assert.deepEqual(results(), { 31: 'met', 32: 'met', 33: 'dead', 34: 'dead' });
  // A copy that is gone leaves its label unread: that is never met and never dead.
  const copies = new Map(fx.fake.comments);
  fx.fake.comments.clear();
  assert.deepEqual(results(), { 31: 'met', 32: 'unreadable', 33: 'dead', 34: 'dead' });
  for (const [id, comment] of copies) fx.fake.comments.set(id, comment);
  const ran = fx.command(['refresh']), found = code => state.openFindings(fx.parent().attention).filter(entry => entry.code === code).map(entry => entry.issue).sort();
  assert.deepEqual([found('UNBLOCKED'), found('BLOCKER_DEAD'), found('BLOCKED_RECHECK')], [[], [33, 34], []], JSON.stringify(ran.findings));
  assert.deepEqual([31, 32].map(issue => fx.store.read('child', issue).doc.blockers), [[], []], 'the pass took both out');
  // update knows a moved row too, by its label as well as its number.
  const settled = [['task #30 row 1: again', /row 1 of #30 is ticked already/], ['task #30 row Audit rows: again', /row Audit rows of #30 is ticked already/], ['task #30: its audit rows land first', /row 1 of #30 is settled already/], ['task #30 row 99: none', /#30 has no row 99/]];
  for (const [blocker, why] of settled) assert.throws(() => block(31, blocker), error => error.code === 'PATCH_REFUSED' && why.test(error.message), blocker);
});

test('#1467 row 180: an older copy that may still read the page keeps the sweep from moving rows', () => {
  const fx = programme({ 30: pageOf() }, { min: '3.330.0' });
  assert.deepEqual(moves(fx.pass()), []);
  assert.equal(onPage(bodyOf(fx.fake)).length, 8);
});

test('#1467 row 180: a comment of moved rows is a quotation, never a record of the decisions and rows lines in it', () => {
  const extra = { 2: `- [x] **2.** INT-TK421-9 OWNER-DECISION: ${FILL}\n  Rows #30: 8` };
  const fake = github(pageOf({ open: [8], extra }));
  mover(quiet(fake)).move(30);
  const history = require(path.join(SCRIPTS, 'decision-history.cjs'));
  const { entries } = history.entriesFromComments(30, fake.commentsOf(30), { repo: repository, prefix: 'INT-TK421-' });
  assert.deepEqual(entries.map(entry => [entry.tag, entry.record]), [[null, null]]);
  assert.deepEqual(history.records(30, fake.commentsOf(30), { repo: repository, prefix: 'INT-TK421-' }), []);
  assert.ok(fake.commentsOf(30)[0].body.includes('Rows #30: 8'));
});

// PR 2211 G2 L8 (#1808 row 154): on a page with no row numbers yet, a whole-task blocker naming a row with no bold label
// was refused as `row  of #12 is settled already`, though the row is open. It says the row has no number yet.
test('#1808 row 154: a whole-task blocker naming an open row with no number and no label says the row has no number yet', () => {
  const plain = '## DONE WHEN\n\n- [ ] The audit rows land.\n- [ ] **Docs:** the docs land.\n- [x] The old fix.\n';
  const fx = programme({ 12: plain, 13: plain });
  const block = blocker => { const file = path.join(tmp(), 'patch.json'); fs.writeFileSync(file, JSON.stringify({ blockers: [blocker] })); return fx.command(['update', '--issue', '13', '--patch', file]); };
  const refused = (blocker, why) => assert.throws(() => block(blocker), error => error.code === 'PATCH_REFUSED' && why.test(error.message) && !/row {2}of|settled already/.test(error.message), blocker);
  refused('task #12: row 1 lands first', /its words name a row of it that has no number yet, so no blocker can name it: the next row-write on its page gives one/);
  // The labelled row is named by its label, and that form is offered; a ticked row with no label has no number either.
  refused('task #12: row 2 lands first', /Write `task #12 row Docs: \.\.\.`/);
  refused('task #12: row 3 lands first', /a row of it that has no number yet/);
});
