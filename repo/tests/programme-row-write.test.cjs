'use strict';

// The one command that changes a task page's DONE WHEN rows (programme.cjs row-write) and the page writer under it
// (programme-row-write.cjs). On 13 Dec 2026 two page edits one second apart both succeeded and the second dropped
// the two rows the first had added, so the task read as all done: GitHub's issue edit replaces the whole page and
// takes no version to compare. Here two writers run against an in-memory GitHub in every order their requests can
// take, and both changes must be on the page at the end.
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
const order = require(path.join(SCRIPTS, 'programme-holder-order.cjs'));
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');

const repository = 'acme/app';
const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const temps = [];
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'row-write-')); temps.push(dir); return dir; };
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });

const PAGE = '# TASK\n\n## WHY\n\nRows get lost.\n\n## DONE WHEN\n\n- [x] The first row holds\n- [ ] The second row holds\n- [ ] **PR 7 G2 L1 (real):** the third row\n\n## Notes\n\n- [ ] a note, not a row\n';
const ticks = body => rows.doneWhenChecks(body).map(row => `${row.ticked ? 'x' : ' '} ${row.text}`);
const START = ticks(PAGE);

function pages(bodies = { 30: PAGE, 31: PAGE.replace(/row/g, 'line') }) {
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  for (const [issue, body] of Object.entries(bodies)) github.addIssue(Number(issue), { body });
  return github;
}
const bodyOf = (github, issue = 30) => github.issues.get(issue).body;
const writes = github => github.calls.filter(call => call.method === 'PATCH');

// The command end to end, as the controller runs it.
function programme() {
  const github = pages();
  github.addIssue(421, { body: '## CURRENT\n' });
  github.addIssue(32, { parent: 421, body: PAGE, state: 'closed' });
  github.addIssue(40, { body: PAGE });
  const binding = state.validateBinding({ schema: state.SCHEMA.bindingV2, repository, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'] });
  const now = () => new Date(github.clock).toISOString();
  const store = new state.StateStore({ transport: github, store: binding.store, now, toolkitVersion: '3.9.0' });
  const outcomes = [30, 31, 32].map((issue, at) => ({ issue, class: 'COMMITTED', parent: 421, order: at + 1 }));
  store.write('parent', 421, state.claimDocument(state.newParent({ repository, parentIssue: 421, outcomes }), controller, {}), { sha: null, previous: null });
  for (const outcome of outcomes) store.write('child', outcome.issue, state.newChild({ repository, outcome }), { sha: null, previous: null });
  const fx = { github, store };
  fx.run = (argv, { text = null, session = controller.session } = {}) => {
    let output = '';
    const file = path.join(tmp(), 'text.md');
    if (text !== null) fs.writeFileSync(file, text);
    const before = writes(github).length;
    try {
      cli.main([...argv, ...(text === null ? [] : ['--file', file]), ...(argv[0] === 'row-write' ? ['--controller'] : []), '--session', session, '--json'], { transport: github, binding, originUrl: 'https://github.com/acme/app.git',
        repoRoot: tmp(), toolkitVersion: '3.9.0', lockFile: path.join(tmp(), 'pass.lock'), attentionDir: tmp(), environment: {}, now, nowMs: () => github.clock, pause: () => {},
        stdout: { write: chunk => { output += chunk; } }, stderr: { write: () => {} } });
      return { result: JSON.parse(output.split(/\n(?=\{)/).at(-1)), error: null, sent: writes(github).length - before };
    } catch (error) { return { result: null, error, sent: writes(github).length - before }; }
  };
  return fx;
}

test('row-write adds, ticks, rewords and moves a row, and the same command again changes nothing', () => {
  const fx = programme();
  const added = fx.run(['row-write', '--issue', '30', '--add'], { text: '- [ ] A fourth row\nA fifth row with `code`\n' });
  assert.equal(added.error, null);
  assert.deepEqual(added.result, { outcome: 'DONE', issue: 30, done_when: { ticked: 1, total: 5 }, other_edits_kept: 0 });
  assert.deepEqual(ticks(bodyOf(fx.github)), [...START, '  A fourth row', '  A fifth row with `code`'], 'new rows go last, so no row id moves');
  assert.equal(fx.run(['row-write', '--issue', '30', '--tick', 'second row', '--tick', 'PR 7 G2 L1']).result.done_when.ticked, 3);
  assert.equal(fx.run(['row-write', '--issue', '30', '--untick', 'second row']).result.done_when.ticked, 2);
  assert.equal(fx.run(['row-write', '--issue', '30', '--reword', 'second row'], { text: 'The second row holds, said better' }).error, null);
  const moved = fx.run(['row-write', '--issue', '30', '--move', 'fourth row', '--to', '31']);
  assert.deepEqual([moved.error, moved.result?.row, moved.result?.to], [null, 'A fourth row', 31]);
  const want = ['x The first row holds', '  The second row holds, said better', 'x **PR 7 G2 L1 (real):** the third row', 'x A fourth row: moved to #31, which owns it', '  A fifth row with `code`'];
  assert.deepEqual(ticks(bodyOf(fx.github)), want, 'a moved row leaves a ticked line in its place');
  assert.equal(ticks(bodyOf(fx.github, 31)).at(-1), '  A fourth row');
  // Everything outside the rows is as it was.
  assert.equal(bodyOf(fx.github).split('## DONE WHEN')[0], PAGE.split('## DONE WHEN')[0]);
  assert.ok(bodyOf(fx.github).endsWith('\n\n## Notes\n\n- [ ] a note, not a row\n'));
  for (const [argv, text] of [[['--add'], 'A fifth row with `code`'], [['--tick', 'PR 7 G2 L1'], null], [['--untick', 'said better'], null], [['--reword', 'second row'], 'The second row holds, said better'], [['--move', 'A fourth row', '--to', '31'], null]]) {
    const again = fx.run(['row-write', '--issue', '30', ...argv], { text });
    assert.deepEqual([again.error, again.result?.outcome, again.sent], [null, 'NOOP', 0], argv.join(' '));
  }
  assert.deepEqual(ticks(bodyOf(fx.github)), want);
});

test('a page ending without a line break, in CRLF, with no row yet, or with nested rows takes a new row last', () => {
  const { rowChange } = require(path.join(SCRIPTS, 'programme-row-write.cjs'));
  const add = rowChange.add(['New row']);
  for (const [name, page, want] of [
    ['no last line break', '## DONE WHEN\n\n- [ ] one', '## DONE WHEN\n\n- [ ] one\n- [ ] New row\n'],
    ['CRLF', '## DONE WHEN\r\n\r\n* [ ] one\r\n\r\n## Notes\r\n', '## DONE WHEN\r\n\r\n* [ ] one\r\n* [ ] New row\r\n\r\n## Notes\r\n'],
    ['no row yet', '## DONE WHEN\n\n## Notes\n', '## DONE WHEN\n\n- [ ] New row\n\n\n## Notes\n'],
    ['nested', '## DONE WHEN\n\n- [ ] one\n  - [ ] under it\n\n  more of it\n\n## Notes\n', '## DONE WHEN\n\n- [ ] one\n  - [ ] under it\n\n  more of it\n- [ ] New row\n\n## Notes\n'],
  ]) assert.equal(add(page), want, name);
});

test('what row-write cannot place for certain is refused and nothing is written', () => {
  const fx = programme();
  const refused = (argv, why, options) => {
    const run = fx.run(['row-write', ...argv], options);
    assert.match(run.error?.message || 'ran', why, argv.join(' '));
    assert.equal(run.sent, 0, argv.join(' '));
  };
  refused(['--issue', '30', '--tick', 'row holds'], /2 DONE WHEN rows hold "row holds"/);
  refused(['--issue', '30', '--tick', 'a note, not a row'], /No DONE WHEN row holds/);
  refused(['--issue', '30', '--add'], /starts unticked/, { text: '- [x] done already' });
  refused(['--issue', '30', '--add'], /cannot be read for certain|would not show/, { text: 'a row <video> that hides the rest' });
  refused(['--issue', '30', '--add'], /The row was not taken/, { text: `token ghp_${'a'.repeat(36)}` });
  refused(['--issue', '30', '--reword', 'second row'], /Another row already has that text/, { text: 'The first row holds' });
  refused(['--issue', '30', '--move', 'first row', '--to', '31'], /is ticked; only an open row moves/);
  refused(['--issue', '30', '--move', 'second row', '--to', '40'], /#40 is not a task of this programme/);
  refused(['--issue', '30', '--move', 'second row', '--to', '32'], /#32 is closed/);
  refused(['--issue', '32', '--tick', 'second row'], /#32 is closed/);
  refused(['--issue', '30', '--tick', 'second row'], /./, { session: 'someone-else' });
  fx.github.issues.get(30).body = PAGE.replace('Rows get lost.', 'Rows <!-- get lost.\n\n<!--');
  refused(['--issue', '30', '--tick', 'second row'], /cannot be read for certain|No DONE WHEN row/);
  fx.github.issues.get(30).body = PAGE.replace('- [x] The first', '<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN ROWS v2 toolkit=1.0.0 sha256=000000000000 -->\n- [x] The first');
  refused(['--issue', '30', '--tick', 'second row'], /change them with the rows command/);
  for (const argv of [['--add'], ['--tick', 'a', '--untick', 'b'], ['--move', 'a'], ['--move', 'a', '--to', '30'], ['--reword', 'a'], ['--tick', 'a', '--to', '31'], []]) {
    assert.throws(() => cli.parseArgs(['row-write', '--issue', '30', ...argv, '--controller', '--session', 's']), error => error.code === 'USAGE', argv.join(' '));
  }
  assert.throws(() => cli.parseArgs(['row-write', '--issue', '30', '--tick', 'a']), /Only the appointed controller/);
});

test('a dry run shows the rows as they would read, and a holder order carries the same change', () => {
  const fx = programme();
  const dry = fx.run(['row-write', '--issue', '30', '--move', 'second row', '--to', '31', '--dry-run']);
  assert.deepEqual([dry.error, dry.sent, dry.result?.rows], [null, 0, [{ row: 2, from: '[ ] The second row holds', to: '[x] The second row holds: moved to #31, which owns it' }]]);
  const epoch = fx.store.read('parent', 421).doc.fence.epoch;
  const make = ops => ({ schema: order.SCHEMA, order_id: 'order-rows', parent_issue: 421, holder_session: controller.session, epoch, expires_at: new Date(Date.now() + 3600000).toISOString(), record: 'INT-TK421-1', ops });
  const file = path.join(tmp(), 'order.json');
  fs.writeFileSync(file, JSON.stringify(make([{ command: 'row-write', issue: 30, add: ['From an order'] }, { command: 'row-write', issue: 30, tick: ['second row'] }, { command: 'row-write', issue: 30, reword: 'third row', text: 'A third row, reworded' }, { command: 'row-write', issue: 30, move: 'third row, reworded', to: 31 }])));
  const run = fx.run(['run-order', '--order', file], { session: 'runner-1' });
  assert.deepEqual([run.error, run.result?.outcome], [null, 'DONE'], JSON.stringify(run.result));
  assert.deepEqual(ticks(bodyOf(fx.github)), ['x The first row holds', 'x The second row holds', 'x A third row, reworded: moved to #31, which owns it', '  From an order']);
  for (const op of [{ tick: 'second row' }, { add: [] }, { add: ['a'], tick: ['b'] }, { reword: 'a' }, { text: 'a', tick: ['b'] }, { move: 'a', to: 30 }, { add: ['a\nb'] }, {}]) {
    assert.throws(() => order.validateOrder(make([{ command: 'row-write', issue: 30, ...op }])), error => error.code === 'ORDER_INVALID', JSON.stringify(op));
  }
});

// ---- Two writers at once ----

// One writer, one request at a time: it runs again from its start with the answers it already had, and stops at the
// first request it has no answer for. So a test can put any other request between two of its own.
const STOP = Symbol('next request');
function stepped(github, work) {
  const { PageWriter } = require(path.join(SCRIPTS, 'programme-row-write.cjs'));
  const answers = [];
  const writer = { done: false, result: null, error: null, steps: [] };
  writer.step = () => {
    let at = 0, wanted = null;
    const ask = (kind, call) => {
      if (at < answers.length) return structuredClone(answers[at++]);
      wanted = { kind, call };
      throw STOP;
    };
    const transport = { request: (method, endpoint, body) => ask(method, () => github.request(method, endpoint, body)), graphql: (query, variables) => ask('read', () => github.graphql(query, variables)) };
    try { writer.result = work(new PageWriter({ transport, repository, pause: () => { ask('pause', () => null); } })); writer.done = true; }
    catch (error) {
      if (wanted) { writer.steps.push(wanted.kind); answers.push(structuredClone(wanted.call())); return; }
      writer.error = error;
      writer.done = true;
    }
  };
  return writer;
}
const change = name => require(path.join(SCRIPTS, 'programme-row-write.cjs')).rowChange[name];
// A small fixed generator, so a failing order can be run again.
const dice = seed => () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff; };

test('two writes to one page at once are both kept, whatever order their requests take', () => {
  // The failure itself: two plain edits made from the same page leave only the later one's row.
  const plain = pages(), page = bodyOf(plain);
  for (const row of ['Row from A', 'Row from B']) plain.request('PATCH', `repos/${repository}/issues/30`, { body: change('add')([row])(page) });
  assert.deepEqual(ticks(bodyOf(plain)), [...START, '  Row from B']);
  const pairs = [
    ['add and add (13 Dec)', writer => writer.write(30, change('add')(['Row from A', 'Second from A'])), writer => writer.write(30, change('add')(['Row from B'])), ['  Row from A', '  Second from A', '  Row from B']],
    ['add and tick', writer => writer.write(30, change('add')(['Row from A'])), writer => writer.write(30, change('tick')(['second row'])), ['  Row from A', 'x The second row holds']],
    ['tick and tick', writer => writer.write(30, change('tick')(['second row'])), writer => writer.write(30, change('tick')(['third row'])), ['x The second row holds', 'x **PR 7 G2 L1 (real):** the third row']],
    ['reword and tick of one row', writer => writer.write(30, change('reword')('second row', 'The second row, reworded')), writer => writer.write(30, change('tick')(['second row'])), ['x The second row, reworded']],
    ['move away and add', writer => writer.write(30, change('movedAway')('The second row holds', 31)), writer => writer.write(30, change('add')(['Row from B'])), ['x The second row holds: moved to #31, which owns it', '  Row from B']],
  ];
  for (const [name, a, b, want] of pairs) {
    const seen = new Set();
    for (let seed = 0; seed < 250; seed += 1) {
      const github = pages();
      const roll = dice(seed * 7919 + 1), both = [stepped(github, a), stepped(github, b)];
      const steps = [];
      while (both.some(writer => !writer.done) && steps.length < 200) {
        // Runs of one writer's requests as well as single ones; the first orders are the plain turn about.
        const pick = seed === 0 ? steps.length % 2 : roll() < 0.5 ? 0 : 1;
        const at = both[pick].done ? 1 - pick : pick;
        steps.push(at);
        both[at].step();
      }
      const label = `${name}, order ${seed}: ${steps.join('')}`;
      seen.add(steps.join(''));
      for (const writer of both) assert.equal(writer.error, null, `${label}: ${writer.error?.message}`);
      const now = ticks(bodyOf(github));
      for (const row of want) assert.ok(now.includes(row), `${label}: "${row}" is lost; the page shows ${JSON.stringify(now)}`);
      assert.equal(now.length, START.length + want.filter(row => /from [AB]$/.test(row)).length, `${label}: a row twice`);
    }
    assert.ok(seen.size > 100, `${name}: too few different orders (${seen.size})`);
  }
});

test('three writers at once all keep their rows', () => {
  const works = [writer => writer.write(30, change('add')(['Row from A'])), writer => writer.write(30, change('tick')(['second row'])), writer => writer.write(30, change('tick')(['third row']))];
  let unsure = 0;
  for (let seed = 0; seed < 250; seed += 1) {
    const github = pages(), roll = dice(seed * 104729 + 1), all = works.map(work => stepped(github, work));
    for (let at = 0; at < 400 && all.some(writer => !writer.done); at += 1) { const open = all.filter(writer => !writer.done); open[seed ? Math.floor(roll() * open.length) % open.length : at % open.length].step(); }
    // Taking turns, every writer proves its write; one that is held up long enough may have another name its edit.
    for (const writer of all) if (writer.error) { assert.ok(seed > 0, writer.error.message); assert.match(writer.error.message, /not proved/, `order ${seed}`); unsure += 1; }
    assert.deepEqual(ticks(bodyOf(github)), ['x The first row holds', 'x The second row holds', 'x **PR 7 G2 L1 (real):** the third row', '  Row from A'], `order ${seed}`);
  }
  assert.ok(unsure < 25, `${unsure} of 750 writes were not proved`);
});

test('running a finished command again later never brings an old page back', () => {
  const { PageWriter } = require(path.join(SCRIPTS, 'programme-row-write.cjs'));
  const github = pages(), writer = new PageWriter({ transport: github, repository, pause: () => {} });
  let once = true;
  // The first run is cut off after its edit replaced a row written by hand; other rows follow.
  github.intercept((call, hub) => { if (call.method === 'PATCH' && once) { once = false; hub.request('PATCH', call.path, { body: PAGE.replace('## Notes', '- [ ] Row by hand\n\n## Notes') }); } return null; });
  github.request('PATCH', `repos/${repository}/issues/30`, { body: change('add')(['Row from A'])(PAGE) });
  writer.write(30, change('add')(['A later row']));
  writer.write(30, change('add')(['Row from A']));
  const now = ['  Row from A', '  A later row', '  Row by hand'];
  assert.deepEqual(ticks(bodyOf(github)).slice(3), now, 'the dropped row comes back and the later one stays');
  github.request('PATCH', `repos/${repository}/issues/30`, { body: bodyOf(github).replace('- [ ] Row by hand\n', '') });
  assert.equal(writer.write(30, change('add')(['Row from A'])).outcome, 'NOOP');
  assert.deepEqual(ticks(bodyOf(github)).slice(3), now.slice(0, 2), 'a row taken off on purpose since then stays off');
});

test('an edit made by hand at any moment of the write is kept, or the write says it is not certain', () => {
  // The other writer reads the page at one moment and replaces it at a later one, as `gh issue edit` or the sweep does.
  const hand = 'Row by hand';
  let kept = 0;
  for (let read = 0; read < 14; read += 1) for (let write = read; write < 14; write += 1) {
    const github = pages();
    const ours = stepped(github, writer => writer.write(30, change('add')(['Row from A', 'Second from A'])));
    let page = null, sent = false;
    for (let at = 0; !ours.done || !sent; at += 1) {
      if (at === read) page = bodyOf(github);
      if (at === write) { github.request('PATCH', `repos/${repository}/issues/30`, { body: page.replace('third row\n', `third row\n- [ ] ${hand}\n`) }); sent = true; if (ours.done) break; }
      ours.step();
    }
    if (ours.error) { assert.match(ours.error.message, /not proved|kept changing/); continue; }
    // A stale page sent after our last check is beyond any check of ours: GitHub has no version to compare.
    if (ours.steps.length <= write) continue;
    const now = ticks(bodyOf(github));
    for (const row of ['  Row from A', '  Second from A', `  ${hand}`]) assert.ok(now.includes(row), `read ${read}, write ${write}: "${row}" is lost; ${JSON.stringify(now)}`);
    kept += 1;
  }
  assert.ok(kept > 20, `${kept} moments checked`);
});

test('edits dropped at the moment of the write come back, and one that cannot is named, never passed over', () => {
  const { PageWriter } = require(path.join(SCRIPTS, 'programme-row-write.cjs'));
  // Two edits by hand, each made from the page as it was, land at the moment of the write.
  const run = edits => {
    const github = pages();
    let once = true;
    github.intercept((call, hub) => { if (call.method === 'PATCH' && once) { once = false; for (const body of edits) hub.request('PATCH', call.path, { body }); } return null; });
    try { return { github, done: new PageWriter({ transport: github, repository, pause: () => {} }).write(30, change('add')(['Row from A'])) }; } catch (error) { return { github, error }; }
  };
  const byHand = row => PAGE.replace('## Notes', `- [ ] ${row}\n\n## Notes`);
  const both = run([byHand('First by hand'), byHand('Second by hand')]);
  assert.deepEqual([both.error, both.done?.kept], [undefined, 2]);
  assert.deepEqual(ticks(bodyOf(both.github)).slice(3).sort(), ['  First by hand', '  Row from A', '  Second by hand']);
  const words = run([PAGE.replace('Rows get lost.', 'Rows get lost, said by hand.'), byHand('Second by hand')]);
  assert.ok(words.error?.code === 'BODY_MOVED' && /may no longer be on it/.test(words.error.message), words.error?.message);
  assert.deepEqual(ticks(bodyOf(words.github)).slice(3).sort(), ['  Row from A', '  Second by hand']);
});

test('a write cut off anywhere is never called done, and the same command again finishes it', () => {
  const work = writer => writer.write(30, change('add')(['Row from A']));
  for (const cut of ['read', 'PATCH unsent', 'PATCH sent', 'after']) for (const stale of [false, true]) {
    const github = pages();
    let patched = false;
    const timeout = () => Object.assign(new state.ProgrammeError('GH_FAILED', 'gh could not run: ETIMEDOUT', { timed_out: true }));
    const transport = {
      graphql: (query, variables) => { if (cut === 'read' || (patched && cut !== 'PATCH unsent')) throw timeout(); return github.graphql(query, variables); },
      request: (method, endpoint, body) => {
        patched = true;
        if (cut === 'PATCH unsent') throw timeout();
        // Another page edit lands first, unseen, and ours replaces it.
        if (stale) github.request('PATCH', endpoint, { body: PAGE.replace('## Notes', '- [ ] Row by hand\n\n## Notes') });
        const answer = github.request(method, endpoint, body);
        if (cut === 'PATCH sent') throw timeout();
        return answer;
      },
    };
    const { PageWriter } = require(path.join(SCRIPTS, 'programme-row-write.cjs'));
    assert.throws(() => work(new PageWriter({ transport, repository, pause: () => {} })), error => error.code && (cut === 'read' || /Run the same command again/.test(error.message)), `${cut}`);
    const again = work(new PageWriter({ transport: github, repository, pause: () => {} }));
    assert.ok(['DONE', 'NOOP'].includes(again.outcome));
    const now = ticks(bodyOf(github));
    assert.equal(now.filter(row => row === '  Row from A').length, 1, `${cut}: ${JSON.stringify(now)}`);
    if (stale && patched && cut !== 'PATCH unsent') assert.ok(now.includes('  Row by hand'), `${cut}: the replaced edit came back`);
  }
});

test('a write GitHub refuses outright says so at once, and says nothing was written', () => {
  const github = pages();
  github.intercept(call => (call.method === 'PATCH' ? { status: 403, json: { message: 'Resource not accessible' } } : null));
  const { PageWriter } = require(path.join(SCRIPTS, 'programme-row-write.cjs'));
  let waits = 0;
  assert.throws(() => new PageWriter({ transport: github, repository, pause: () => { waits += 1; } }).write(30, change('add')(['Row from A'])),
    error => error.code === 'BODY_NOT_WRITTEN' && error.message === '#30 was not written: GitHub answered 403: Resource not accessible.');
  assert.equal(waits, 0);
  assert.equal(bodyOf(github), PAGE);
});

test('a move cut off between its two pages leaves the row on both, and the same command again finishes it', () => {
  const fx = programme();
  fx.github.intercept(call => (call.method === 'PATCH' && call.path.endsWith('/issues/30') ? { status: 502, json: { message: 'Bad gateway' } } : null));
  const cut = fx.run(['row-write', '--issue', '30', '--move', 'second row', '--to', '31']);
  assert.match(cut.error.message, /The row is on #31, and #30 still has it too.*run the same command again/);
  assert.ok(ticks(bodyOf(fx.github)).includes('  The second row holds') && ticks(bodyOf(fx.github, 31)).includes('  The second row holds'));
  fx.github.hooks = [];
  assert.equal(fx.run(['row-write', '--issue', '30', '--move', 'second row', '--to', '31']).result.outcome, 'DONE');
  assert.ok(ticks(bodyOf(fx.github)).includes('x The second row holds: moved to #31, which owns it'));
  assert.equal(ticks(bodyOf(fx.github, 31)).filter(row => row.includes('The second row holds')).length, 1);
});

test('a whole-page write (shape, mark-archive, the backfill) that replaces an edit made at that moment puts it back', () => {
  const { PageWriter } = require(path.join(SCRIPTS, 'programme-row-write.cjs'));
  const github = pages();
  const late = PAGE.replace('## Notes', '- [ ] Row by hand\n\n## Notes');
  let once = true;
  github.intercept((call, hub) => { if (call.method === 'PATCH' && once) { once = false; hub.request('PATCH', call.path, { body: late }); } return null; });
  assert.throws(() => new PageWriter({ transport: github, repository, pause: () => {} }).replace(30, PAGE, PAGE.replace('Rows get lost.', 'Reworded.')), error => error.code === 'BODY_MOVED' && /put back/.test(error.message));
  assert.equal(bodyOf(github), late);
});
