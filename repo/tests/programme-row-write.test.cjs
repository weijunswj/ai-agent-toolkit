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
function programme({ min = null } = {}) {
  const github = pages();
  github.addIssue(421, { body: '## CURRENT\n' });
  github.addIssue(32, { parent: 421, body: PAGE, state: 'closed' });
  github.addIssue(40, { body: PAGE });
  const binding = state.validateBinding({ schema: state.SCHEMA.bindingV2, repository, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'], ...(min ? { min_toolkit: min } : {}) });
  const toolkitVersion = min || '3.9.0';
  const now = () => new Date(github.clock).toISOString();
  const store = new state.StateStore({ transport: github, store: binding.store, now, toolkitVersion });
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
        repoRoot: tmp(), toolkitVersion, lockFile: path.join(tmp(), 'pass.lock'), attentionDir: tmp(), environment: {}, now, nowMs: () => github.clock, pause: () => {},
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
    const pause = () => { ask('pause', () => null); };
    try { writer.result = work(new PageWriter({ transport, repository, pause }), { transport, pause }); writer.done = true; }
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

test('three writers at once all keep their rows, and one that cannot tell which page an edit was made from says so', () => {
  const works = [writer => writer.write(30, change('add')(['Row from A'])), writer => writer.write(30, change('tick')(['second row'])), writer => writer.write(30, change('tick')(['third row']))];
  let unsure = 0;
  for (let seed = 0; seed < 250; seed += 1) {
    const github = pages(), roll = dice(seed * 104729 + 1), all = works.map(work => stepped(github, work));
    for (let at = 0; at < 400 && all.some(writer => !writer.done); at += 1) { const open = all.filter(writer => !writer.done); open[seed ? Math.floor(roll() * open.length) % open.length : at % open.length].step(); }
    // One writer's stale page may take another's row off while a third writes: whether that was on purpose cannot be told.
    const failed = works.filter((work, at) => all[at].error);
    for (const { error } of all) if (error) { assert.match(error.message, /not proved/, `order ${seed}`); unsure += 1; }
    assert.deepEqual(ticks(bodyOf(github)), ['x The first row holds', 'x The second row holds', 'x **PR 7 G2 L1 (real):** the third row', '  Row from A'], `order ${seed}`);
    // The same command again writes nothing more.
    const { PageWriter } = require(path.join(SCRIPTS, 'programme-row-write.cjs')), sent = writes(github).length;
    for (const work of failed) {
      try { assert.equal(work(new PageWriter({ transport: github, repository, pause: () => {} })).outcome, 'NOOP', `order ${seed}`); } catch (error) { assert.match(error.message, /older page/, `order ${seed}`); }
    }
    assert.equal(writes(github).length, sent, `order ${seed}`);
  }
  assert.ok(unsure < 100, `${unsure} of 750 writes were not proved`);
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
  assert.ok(both.error?.code === 'BODY_MOVED' && /not proved.*older page/.test(both.error.message), both.error?.message);
  assert.deepEqual(ticks(bodyOf(both.github)).slice(3).sort(), ['  First by hand', '  Row from A', '  Second by hand']);
  const words = run([PAGE.replace('Rows get lost.', 'Rows get lost, said by hand.'), byHand('Second by hand')]);
  assert.ok(words.error?.code === 'BODY_MOVED' && /not proved.*older page/.test(words.error.message), words.error?.message);
  assert.ok(bodyOf(words.github).includes('Rows get lost, said by hand.'));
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

// ---- Another edit at the moment of the write: kept for certain, or the command says it is not certain ----

const RACE = '# TASK\n\n## WHY\n\nRows get lost.\n\n## DONE WHEN\n\n- [x] Alpha row\n- [ ] Bravo row\n- [ ] Charlie row\n\n## LATER\n\n- [ ] Delta row\n';
const swap = (from, to) => page => { assert.ok(page.includes(from), from); return page.replace(from, to); };
// Page 30 takes the `before` edits one by one, then the `during` edits at the moment of this write's first PATCH. Each is
// the whole page its writer made, worked out from the page as it was at the start unless `on` the newest page.
function race({ page = RACE, before = [], during = [], on = 'start', refuse = null, change: work }) {
  const { PageWriter } = require(path.join(SCRIPTS, 'programme-row-write.cjs'));
  const github = pages({ 30: page });
  const put = body => github.request('PATCH', `repos/${repository}/issues/30`, { body });
  for (const edit of before) put(edit(bodyOf(github)));
  let sends = 0, theirs = false;
  github.intercept((call, hub) => {
    if (call.method !== 'PATCH' || theirs) return null;
    sends += 1;
    theirs = true;
    if (sends === 1) for (const edit of during) hub.request('PATCH', call.path, { body: edit(on === 'start' ? page : bodyOf(hub)) });
    theirs = false;
    return refuse?.(sends, call) || null;
  });
  let done = null, error = null;
  try { done = new PageWriter({ transport: github, repository, pause: () => {} }).write(30, work); } catch (thrown) { error = thrown; }
  assert.ok(!error || error instanceof state.ProgrammeError, error?.stack);
  return { rows: ticks(bodyOf(github)), body: bodyOf(github), done, error, said: error?.message || `${done.outcome}, ${done.kept} kept` };
}
const handLast = swap('- [ ] Charlie row\n', '- [ ] Charlie row\n- [ ] Hand row\n');
const middle = swap('- [ ] Bravo row', '- [ ] Middle row\n- [ ] Bravo row');
const tickCharlie = swap('- [ ] Charlie row', '- [x] Charlie row');

test('putting an edit back never ticks a row nobody ticked', () => {
  for (const [name, options] of [
    ['a tick of Charlie, with a row added above it', { during: [handLast, middle], change: change('tick')(['Charlie row']) }],
    ['a tick of Bravo, with a row added above it', { during: [handLast, middle], change: change('tick')(['Bravo row']) }],
    ['one stale edit that adds a row above', { before: [tickCharlie], during: [middle], change: change('add')(['Command row']) }],
    ['a row taken out and another put in', { before: [tickCharlie], during: [swap('- [ ] Bravo row\n- [ ] Charlie row', '- [ ] Charlie row\n- [ ] New row')], change: change('add')(['Command row']) }],
  ]) {
    const { rows: now, said } = race(options);
    const ticked = now.filter(row => row[0] === 'x').map(row => row.slice(2)), may = ['Alpha row', 'Charlie row', ...(name.includes('of Bravo') ? ['Bravo row'] : [])];
    assert.deepEqual(ticked.filter(row => !may.includes(row)), [], `${name}: ${said}`);
    assert.ok(name === 'a row taken out and another put in' || now.includes('  Middle row'), `${name}: the row added above is on the page; ${JSON.stringify(now)}`);
    assert.match(said, /not proved/, name);
  }
});

test('an edit that only moves rows is kept', () => {
  const intoDone = page => swap('- [ ] Charlie row\n', '- [ ] Charlie row\n- [ ] Delta row\n')(swap('- [ ] Delta row\n', '')(page));
  const outOf = page => swap('- [ ] Delta row\n', '- [ ] Delta row\n- [ ] Charlie row\n')(swap('- [ ] Charlie row\n', '')(page));
  const order = swap('- [ ] Bravo row\n- [ ] Charlie row', '- [ ] Charlie row\n- [ ] Bravo row');
  for (const [name, edit, work, want] of [
    ['into DONE WHEN', intoDone, change('reword')('Alpha row', 'Alpha row, reworded'), ['x Alpha row, reworded', '  Bravo row', '  Charlie row', '  Delta row']],
    ['out of DONE WHEN', outOf, change('tick')(['Bravo row']), ['x Alpha row', 'x Bravo row']],
    ['two rows swapped', order, change('add')(['Command row']), ['x Alpha row', '  Charlie row', '  Bravo row', '  Command row']],
    ['words moved above the rows', swap('# TASK\n\n## WHY\n\nRows get lost.\n', '# TASK\n\nRows get lost.\n\n## WHY\n'), change('tick')(['Bravo row']), ['x Alpha row', 'x Bravo row', '  Charlie row']],
  ]) {
    const { rows: now, body, done, said } = race({ during: [edit], change: work });
    assert.deepEqual([done?.outcome, done?.kept, now], ['DONE', 1, want], `${name}: ${said}`);
    assert.equal(body, work(edit(RACE)), `${name}: the page is the other edit with this change on it, byte for byte`);
  }
  // With a second edit on top of the moved rows, the move is still there or the command says so.
  const two = race({ during: [order, page => swap('Rows get lost.', 'Rows get lost, by hand.')(page)], on: 'newest', change: change('add')(['Command row']) });
  assert.deepEqual([two.done?.outcome, two.rows], ['DONE', ['x Alpha row', '  Charlie row', '  Bravo row', '  Command row']], two.said);
});

test('an edit that may have been made from an older page is never called kept', () => {
  // A finished tick, then a stale edit of the same row: from which page it was made cannot be told.
  const reworded = race({ before: [tickCharlie], during: [swap('- [ ] Charlie row', '- [ ] Charlie row, said better')], change: change('add')(['Command row']) });
  assert.match(reworded.said, /not proved.*the edit of \S+ may no longer be on it/, 'a tick followed by a reword of the same row with the tick gone');
  assert.ok(reworded.rows.includes('x Charlie row'), 'the finished tick stays, and the edit that is off the page is named');
  // The same without the race over one row: both stay on the page, and the command still says which edit to check.
  const apart = race({ before: [tickCharlie], during: [swap('Rows get lost.', 'Rows get lost, by hand.')], change: change('add')(['Command row']) });
  assert.match(apart.said, /not proved.*older page/);
  assert.ok(apart.rows.includes('x Charlie row') && apart.rows.includes('  Command row') && apart.body.includes('by hand'), JSON.stringify(apart.rows));
  // A tick taken off on purpose at that moment is not passed over.
  const off = race({ before: [tickCharlie], during: [swap('- [x] Charlie row', '- [ ] Charlie row')], on: 'newest', change: change('add')(['Command row']) });
  assert.ok(off.rows.includes('  Charlie row'), off.said);
  // A swap from the page before the tick: the swap is put back and the tick stays.
  const swapped = race({ before: [tickCharlie], during: [swap('- [ ] Bravo row\n- [ ] Charlie row', '- [ ] Charlie row\n- [ ] Bravo row')], change: change('add')(['Command row']) });
  assert.match(swapped.said, /not proved/);
  assert.ok(swapped.rows.includes('x Charlie row'), JSON.stringify(swapped.rows));
  // An edit made from the newest page is plainly that.
  const fresh = race({ before: [tickCharlie], during: [swap('Rows get lost.', 'Rows get lost, by hand.')], on: 'newest', change: change('add')(['Command row']) });
  assert.deepEqual([fresh.done?.outcome, fresh.done?.kept], ['DONE', 1], fresh.said);
});

test('an edit of the very row this command changes is not called kept when the command wrote over it', () => {
  const over = race({ during: [swap('- [ ] Bravo row', '- [ ] Bravo row, by hand')], change: change('reword')('Bravo row', 'Bravo row, by command') });
  assert.match(over.said, /not proved.*same row/);
  const undone = race({ during: [tickCharlie], change: page => change('tick')(['Charlie row'], false)(change('tick')(['Bravo row'])(page)) });
  assert.match(undone.said, /not proved.*same row/);
  // A tick and a reword of one row fit together.
  const both = race({ during: [swap('- [ ] Bravo row', '- [x] Bravo row')], change: change('reword')('Bravo row', 'Bravo row, by command') });
  assert.deepEqual([both.done?.kept, both.rows[1]], [1, 'x Bravo row, by command'], both.said);
});

test('an edit that came back and was then taken off again is named, not written over the newer page', () => {
  const { PageWriter } = require(path.join(SCRIPTS, 'programme-row-write.cjs'));
  const github = pages({ 30: RACE });
  let sends = 0, waits = 0;
  github.intercept((call, hub) => { if (call.method === 'PATCH') { sends += 1; if (sends === 1) hub.request('PATCH', call.path, { body: handLast(RACE) }); } return null; });
  const writer = new PageWriter({ transport: github, repository, pause: () => { waits += 1; if (waits === 1) github.request('PATCH', `repos/${repository}/issues/30`, { body: bodyOf(github).replace('- [ ] Hand row\n', '') }); } });
  assert.throws(() => writer.write(30, change('add')(['Command row'])), error => error.code === 'BODY_MOVED' && /may no longer be on it/.test(error.message));
  assert.deepEqual(ticks(bodyOf(github)), ['x Alpha row', '  Bravo row', '  Charlie row', '  Command row']);
});

test('the same when the newer edit lands before the put-back was read', () => {
  const { PageWriter } = require(path.join(SCRIPTS, 'programme-row-write.cjs'));
  const github = pages({ 30: RACE }), put = body => github.request('PATCH', `repos/${repository}/issues/30`, { body });
  const dropCharlie = swap('- [ ] Charlie row\n', '');
  let sends = 0, newer = false;
  const transport = {
    request: (method, endpoint, body) => { sends += 1; if (sends === 1) put(dropCharlie(RACE)); const answer = github.request(method, endpoint, body); if (sends === 2) { newer = true; put(swap('- [ ] Bravo row\n', '- [ ] Bravo row\n- [x] Charlie row\n')(bodyOf(github))); } return answer; },
    graphql: (query, variables) => github.graphql(query, variables),
  };
  assert.throws(() => new PageWriter({ transport, repository, pause: () => {} }).write(30, change('add')(['Command row'])), error => error.code === 'BODY_MOVED' && /may no longer be on it/.test(error.message));
  assert.ok(newer);
  assert.deepEqual(ticks(bodyOf(github)), ['x Alpha row', '  Bravo row', 'x Charlie row', '  Command row'], 'the newer tick is not written over');
});

test('when GitHub refuses to take a replaced edit back, the error names it or the page is left as that edit had it', () => {
  const answer = (status, message) => (sends => (sends === 2 ? { status, json: { message } } : null));
  const denied = race({ during: [handLast], change: change('add')(['Command row']), refuse: sends => (sends >= 2 ? { status: 403, json: { message: 'Resource not accessible' } } : null) });
  assert.match(denied.said, /The edit of \S+ is off the page/);
  assert.ok(!denied.rows.includes('  Hand row'));
  // Both changes do not fit on the page: the other edit goes back as it was, and this change is refused.
  const full = race({ during: [handLast], change: change('add')(['Command row']), refuse: answer(422, 'body is too long (maximum is 65536 characters)') });
  assert.equal(full.body, handLast(RACE));
  assert.match(full.said, /^#30 does not hold this change: .*too long/);
});

test('a whole-page write that cannot put a replaced edit back names it', () => {
  const { PageWriter } = require(path.join(SCRIPTS, 'programme-row-write.cjs'));
  const github = pages({ 30: RACE });
  let sends = 0, theirs = false;
  github.intercept((call, hub) => {
    if (call.method !== 'PATCH' || theirs) return null;
    sends += 1;
    theirs = true;
    if (sends === 1) hub.request('PATCH', call.path, { body: handLast(RACE) });
    theirs = false;
    return sends === 2 ? { status: 403, json: { message: 'Resource not accessible' } } : null;
  });
  assert.throws(() => new PageWriter({ transport: github, repository, pause: () => {} }).replace(30, RACE, RACE.replace('Rows get lost.', 'Reworded.')), error => error.code === 'BODY_MOVED' && /the edit of \S+ may no longer be on it/.test(error.message));
});

test('an edit this command wrote over and did not put back is never said to be put back', () => {
  // The command's row is reworded, with a new row under it, at the moment of the write, so its tick no longer fits. A second
  // edit lands just before that page would go back.
  const { PageWriter } = require(path.join(SCRIPTS, 'programme-row-write.cjs'));
  const first = swap('- [ ] Charlie row\n', '- [ ] Charles row\n- [ ] Hand row\n');
  for (const second of [null, swap('Rows get lost.', 'Rows get lost, by hand.'), change('reword')('Alpha row', 'Alpha row, better')]) {
    const github = pages({ 30: RACE }), put = body => github.request('PATCH', `repos/${repository}/issues/30`, { body });
    let sends = 0, reads = 0, error = null;
    const transport = {
      request: (method, endpoint, body) => { sends += 1; if (sends === 1) put(first(RACE)); return github.request(method, endpoint, body); },
      graphql: (query, variables) => { if (sends === 1 && (reads += 1) === 2 && second) put(second(bodyOf(github))); return github.graphql(query, variables); },
    };
    try { new PageWriter({ transport, repository, pause: () => {} }).write(30, change('tick')(['Charlie row'])); } catch (thrown) { error = thrown; }
    const back = ticks(bodyOf(github)).includes('  Hand row');
    assert.equal(back, !second);
    assert.equal(/was put back/.test(error.message), back, error.message);
    if (!back) assert.match(error.message, /The edit of \S+ is off the page/);
  }
});

// The command waits before its last read; another writer edits the new page in that time.
function settling(page, edit, work) {
  const { PageWriter } = require(path.join(SCRIPTS, 'programme-row-write.cjs'));
  const github = pages({ 30: page });
  let late = edit, done = null, error = null;
  settling.put = body => github.request('PATCH', `repos/${repository}/issues/30`, { body });
  const pause = () => { if (late) { github.request('PATCH', `repos/${repository}/issues/30`, { body: late(bodyOf(github)) }); late = null; } };
  try { done = new PageWriter({ transport: github, repository, pause }).write(30, work); } catch (thrown) { error = thrown; }
  return { rows: ticks(bodyOf(github)), done, said: error?.message || done.outcome };
}

test('a newer reword of the row this command wrote keeps its words, and the command says so', () => {
  for (const [name, edit, work, want] of [
    ['reword, then more words', swap('Bravo row, by command', 'Bravo row, by command, and tested'), change('reword')('Bravo row', 'Bravo row, by command'), '  Bravo row, by command, and tested'],
    ['reword, then other words', swap('Bravo row, by command', 'Second thing entirely'), change('reword')('Bravo row', 'Bravo row, by command'), '  Second thing entirely'],
  ]) {
    const { rows: now, said } = settling(RACE, edit, work);
    assert.ok(now.includes(want), `${name}: ${JSON.stringify(now)}`);
    assert.equal(now.length, 3, `${name}: no row twice; ${JSON.stringify(now)}`);
    assert.match(said, /another edit then changed the row this command wrote.*newer text was kept/, name);
  }
  // A new row another edit changed reads the same as one it added to an older page: both stay, and the command never says DONE.
  for (const [name, edit, row, theirs] of [
    ['more words', swap('Command row', 'Command row, said better'), 'Command row', 'Command row, said better'],
    ['fewer words', swap('Command row that says much', 'Command row'), 'Command row that says much', 'Command row'],
    ['a row of its own, from an older page', () => change('add')(['Add tests for the Linux setup'])(RACE), 'Add tests for the Windows setup', 'Add tests for the Linux setup'],
  ]) {
    const { rows: now, said } = settling(RACE, edit, change('add')([row]));
    assert.deepEqual(now.slice(3).sort(), [`  ${row}`, `  ${theirs}`].sort(), `${name}: ${said}`);
    assert.match(said, /another edit took this command's row off and put ".*" on the page, and both are on it now/, name);
  }
  // A page that only lost the change, as one drawn from an older page does, takes it again.
  const stale = settling(RACE, () => handLast(RACE), change('add')(['Command row']));
  assert.deepEqual([stale.said, stale.rows.slice(3)], ['DONE', ['  Hand row', '  Command row']]);
});

test('a row another edit adds is never taken for a new wording of a row that reads like it', () => {
  const mine = 'PR 9 G2 L1: the reader misses a tick in a table. Done when it counts, with a test.', theirs = mine.replace('L1', 'L2').replace('a table', 'a quote');
  // Another command, from the page before this one, puts both rows on the page a moment later.
  const { PageWriter } = require(path.join(SCRIPTS, 'programme-row-write.cjs'));
  for (const late of [1, 2, 4]) {
    const github = pages({ 30: RACE }), put = body => github.request('PATCH', `repos/${repository}/issues/30`, { body });
    let waits = 0;
    const pause = () => { waits += 1; if (waits === 1) put(change('add')([theirs])(RACE)); if (waits === 1 + late) put(change('add')([mine])(change('add')([theirs])(RACE))); };
    assert.equal(new PageWriter({ transport: github, repository, pause }).write(30, change('add')([mine])).outcome, 'DONE', `${late} waits`);
    assert.deepEqual(ticks(bodyOf(github)).slice(3), [`  ${theirs}`, `  ${mine}`]);
  }
  // It stood beside this row, and a later edit took this one off; and a row added while the row to reword stands as it was.
  for (const [work, edits] of [
    [change('add')([mine]), [change('add')([theirs]), swap(`- [ ] ${mine}\n`, '')]],
    [change('reword')('Bravo row', mine), [() => change('add')([theirs])(RACE)]],
  ]) {
    const { rows: now, said } = settling(RACE, page => { const [last, ...rest] = [...edits].reverse(); rest.reverse().forEach(edit => { page = edit(page); settling.put(page); }); return last(page); }, work);
    assert.equal(said, 'DONE'); assert.ok(now.includes(`  ${mine}`) && now.includes(`  ${theirs}`), JSON.stringify(now));
  }
});

test('a blank line another edit adds or takes away at the moment of the write is kept', () => {
  const html = '# TASK\n\n## DONE WHEN\n\n- [x] Alpha row\n- [ ] Bravo row\n\n<p>words</p>\n- [ ] Hidden row\n';
  for (const [name, page, edit, work] of [
    ['a blank line that makes GitHub draw a row', html, swap('</p>\n', '</p>\n\n'), change('tick')(['Bravo row'])],
    ['one taken away above a heading', RACE, swap('- [ ] Charlie row\n\n## LATER', '- [ ] Charlie row\n## LATER'), change('add')(['Command row'])],
    ['one at the end of the page', RACE, page => `${page}\n`, change('tick')(['Bravo row'])],
  ]) {
    const { body, done, said } = race({ page, during: [edit], change: work });
    assert.deepEqual([done?.outcome, done?.kept], ['DONE', 1], `${name}: ${said}`);
    assert.equal(body, work(edit(page)), name);
  }
});

test('a row or heading that one edit moves and the next takes out stays out', () => {
  const past = swap('## LATER\n\n- [ ] Delta row\n', '## LATER\n- [ ] Delta row\n\n');
  for (const [name, during, gone] of [
    ['a row moved past a blank line', [past, swap('- [ ] Delta row\n', '')], 'Delta row'],
    ['a heading moved past a blank line', [swap('\n## LATER\n', '## LATER\n\n'), swap('## LATER\n', '')], '## LATER'],
    ['a row moved to another heading', [page => swap('## LATER\n', '## LATER\n- [ ] Charlie row\n')(swap('- [ ] Charlie row\n', '')(page)), swap('- [ ] Charlie row\n', '')], 'Charlie row'],
  ]) {
    const { body, said } = race({ during, on: 'newest', change: change('add')(['Command row']) });
    assert.ok(!body.includes(gone), `${name} is back: ${said}`);
    assert.ok(body.includes('Command row'));
  }
});

test('any two edits at the moment of a write are on the page as they were made, or the command says it is not certain', () => {
  const { PageEdit } = require(path.join(SCRIPTS, 'programme-page-write.cjs'));
  const roll = dice(20261217), pick = count => Math.floor(roll() * count) % count;
  const blanks = lines => lines.flatMap((line, at) => (line === '' && at > 1 ? [at] : []));
  const edits = [
    lines => lines.splice(3 + pick(lines.length - 3), 0, ''),
    lines => lines.splice(blanks(lines)[pick(blanks(lines).length)], 1),
    (lines, at, id) => lines.splice(at, 0, `- [ ] New ${id}`),
    (lines, at) => lines.splice(at, 1),
    (lines, at, id) => { lines[at] += `, said ${id}`; },
    (lines, at) => lines.splice(Math.max(3, at - 2 + pick(5)), 0, ...lines.splice(at, 1)),
  ];
  const edited = (page, id) => {
    const lines = page.split('\n').slice(0, -1), words = lines.flatMap((line, at) => (/^- \[/.test(line) ? [at] : []));
    edits[pick(edits.length)](lines, words[pick(words.length)], id);
    return `${lines.join('\n')}\n`;
  };
  let sure = 0;
  for (let at = 0; at < 1200; at += 1) {
    const stale = at % 2 === 1, one = edited(RACE, at), two = edited(stale ? RACE : one, `${at} again`), work = change('add')(['Command row']);
    if (new Set([RACE, one, two]).size < 3) continue;
    const { body, error } = race({ during: [() => one, () => two], change: work });
    if (error) { assert.match(error.message, /not proved|does not hold/, error.message); continue; }
    sure += 1;
    const held = new Set(body.split('\n'));
    // Every line the edit put in is there and every one it took out is gone (or is where the other edit moved it); one that changed
    // blank lines only is on the page as made.
    const put = (from, to) => new PageEdit(from, to).came.map(line => line.slice(1));
    const on = (from, to, other) => {
      const ways = [new PageEdit(from, to), new PageEdit(work(from), work(to))], { came, gone } = ways[0];
      const names = [came, gone].map(lines => lines.map(line => line.slice(1)));
      return came.length + gone.length ? names[0].every(line => held.has(line)) && names[1].every(line => [...names[0], ...put(from, other)].includes(line) || !held.has(line)) : ways.some(edit => edit.onto(body) === body);
    };
    const sorted = text => text.split('\n').sort();
    if (stale) assert.ok(on(RACE, one, two) && on(RACE, two, one), JSON.stringify([one, two, body]));
    else assert.deepEqual(sorted(body), sorted(work(two)), JSON.stringify([one, two, body]));
  }
  assert.ok(sure > 400, `${sure} of 1200 writes were sure`);
});

test('a reword or a move that finds its text taken by another row does not say it is done', () => {
  const twice = `${RACE.replace('- [ ] Charlie row', '- [ ] Charlie row\n- [ ] Bravo row, better')}`;
  assert.throws(() => change('reword')('Bravo row', 'Bravo row, better')(twice), /Another row already has that text/);
  const fx = programme();
  fx.github.issues.get(31).body = PAGE.replace('- [ ] The second row holds', '- [x] The second row holds');
  const moved = fx.run(['row-write', '--issue', '30', '--move', 'second row', '--to', '31']);
  assert.match(moved.error?.message || JSON.stringify(moved.result), /#31 already has this row, ticked/);
  assert.equal(moved.sent, 0);
});

// ---- Fixed row numbers (INT-TK421-1755) ----

// A page whose rows have numbers: row 3 left it, so 3 is never given again.
const NUMBERED = '# TASK\n\n## WHY\n\nRows get lost.\n\n## DONE WHEN\n<!-- programme-rows last=5 -->\n\n- [x] **1.** Alpha row\n- [ ] **2.** Bravo row\n- [ ] **4.** Charlie row\n- [ ] **5.** Delta row\n\n## LATER\n\n- [ ] a note\n';
const SINCE = require(path.join(SCRIPTS, 'programme-readers.cjs')).ROW_NUMBERS_READERS_SINCE;
const numbers = body => rows.doneWhenChecks(body).map(row => `${row.id} ${row.ticked ? 'x' : ' '} ${row.text}`);
const lastOf = body => Number(/<!-- programme-rows last=(\d+) -->/.exec(body)?.[1]);

test('the first row command gives every row its place as its number for good, once every Toolkit here reads numbers', () => {
  const older = programme();
  assert.equal(older.run(['row-write', '--issue', '30', '--tick', 'second row']).error, null);
  assert.equal(lastOf(bodyOf(older.github)) || null, null, 'an older Toolkit may still read this page by its places');
  assert.match(older.run(['row-write', '--issue', '30', '--number']).error?.message || '', /raise min_toolkit first/);
  const fx = programme({ min: SINCE });
  // A command the page refuses gives no numbers either.
  const refused = fx.run(['row-write', '--issue', '30', '--tick', 'no such row']);
  assert.match(refused.error?.message || '', /No DONE WHEN row holds/); assert.equal(refused.sent, 0);
  const dry = fx.run(['row-write', '--issue', '30', '--add', '--dry-run'], { text: 'A fourth row' });
  assert.deepEqual([dry.sent, dry.result?.numbered, dry.result?.rows], [0, true, [{ row: 4, from: null, to: '[ ] A fourth row' }]]);
  const added = fx.run(['row-write', '--issue', '30', '--add'], { text: 'A fourth row\nA fifth row' });
  assert.deepEqual([added.error, added.result?.numbers], [null, [4, 5]]);
  assert.deepEqual(numbers(bodyOf(fx.github)), ['1 x The first row holds', '2   The second row holds', '3   **PR 7 G2 L1 (real):** the third row', '4   A fourth row', '5   A fifth row']);
  assert.match(bodyOf(fx.github), /## DONE WHEN\n<!-- programme-rows last=5 -->\n\n- \[x\] \*\*1\.\*\* The first row holds\n/);
  // A row is named by its number, and keeps it through every change.
  assert.equal(fx.run(['row-write', '--issue', '30', '--tick', '4']).error, null);
  assert.equal(fx.run(['row-write', '--issue', '30', '--reword', '2'], { text: 'The second row, said better' }).error, null);
  const moved = fx.run(['row-write', '--issue', '30', '--move', '5', '--to', '31']);
  assert.deepEqual([moved.error, moved.result?.row], [null, 'A fifth row']);
  assert.deepEqual(numbers(bodyOf(fx.github)).slice(1), ['2   The second row, said better', '3   **PR 7 G2 L1 (real):** the third row', '4 x A fourth row', '5 x A fifth row: moved to #31, which owns it']);
  assert.equal(numbers(bodyOf(fx.github, 31)).at(-1), '4   A fifth row', 'the other page gives it a number of its own');
  assert.match(fx.run(['row-write', '--issue', '30', '--tick', '9']).error?.message || '', /No DONE WHEN row has the number 9/);
  assert.match(fx.run(['row-write', '--issue', '30', '--add'], { text: '**9.** A row that names its number' }).error?.message || '', /gets its number by itself/);
  // --number alone, through a holder order, and again with nothing to do.
  const epoch = fx.store.read('parent', 421).doc.fence.epoch, file = path.join(tmp(), 'order.json');
  const make = op => ({ schema: order.SCHEMA, order_id: 'order-number', parent_issue: 421, holder_session: controller.session, epoch, expires_at: new Date(Date.now() + 3600000).toISOString(), record: 'INT-TK421-1', ops: [{ command: 'row-write', issue: 30, ...op }] });
  assert.throws(() => order.validateOrder(make({ number: false })), error => error.code === 'ORDER_INVALID');
  Object.assign(fx.github.issues.get(30), { body: PAGE, edits: null }); // a page no edit has numbered
  fs.writeFileSync(file, JSON.stringify(make({ number: true })));
  const run = fx.run(['run-order', '--order', file], { session: 'runner-1' });
  assert.deepEqual([run.error, run.result?.outcome], [null, 'DONE'], JSON.stringify(run.result));
  assert.equal(lastOf(bodyOf(fx.github)), 3);
  const again = fx.run(['row-write', '--issue', '30', '--number']);
  assert.deepEqual([again.error, again.result?.outcome, again.sent], [null, 'NOOP', 0]);
});

test('a row number is never given twice, and a row added by hand or sharing a number gets its own from the next row command', () => {
  const add = text => change('add')([text]);
  // The last row leaves the page: the next one does not take its number, and the rows below a removed one keep theirs.
  const fewer = NUMBERED.replace('- [ ] **5.** Delta row\n', '');
  assert.deepEqual(numbers(add('Echo row')(fewer)).slice(2), ['4   Charlie row', '6   Echo row']);
  assert.equal(lastOf(add('Echo row')(fewer)), 6);
  // Even with every row gone, the line remembers.
  const none = NUMBERED.replace(/- \[.\] \*\*.*\n/g, '');
  assert.deepEqual(numbers(add('Echo row')(none)), ['6   Echo row']);
  // Added by hand, above the others: no id until a row command, and then one of its own.
  const hand = NUMBERED.replace('- [x] **1.**', '- [ ] Hand row\n- [x] **1.**');
  assert.deepEqual(rows.doneWhenChecks(hand).map(row => row.id), [null, 1, 2, 4, 5]);
  assert.deepEqual(numbers(change('tick')(['Bravo'])(hand)), ['6   Hand row', '1 x Alpha row', '2 x Bravo row', '4   Charlie row', '5   Delta row']);
  // Copied by hand with its number: neither row has an id, and nothing is ticked by that number.
  const copied = NUMBERED.replace('- [ ] **5.** Delta row', '- [ ] **5.** Delta row\n- [ ] **5.** Another row');
  assert.deepEqual(rows.doneWhenChecks(copied).map(row => row.id), [1, 2, 4, null, null]);
  assert.throws(() => change('tick')(['5'])(copied), /More than one DONE WHEN row has the number 5/);
  // CRLF pages keep their line endings, and a page laid out again keeps its numbers.
  const crlf = add('Echo row')(NUMBERED.replace(/\n/g, '\r\n'));
  assert.equal(crlf.replace(/\r\n/g, ''), crlf.replace(/[\r\n]/g, '')); assert.equal(lastOf(crlf), 6);
  const layout = require(path.join(SCRIPTS, 'programme-page-layout.cjs'));
  const laid = layout.buildPage(layout.splitPage(NUMBERED.split('## LATER')[0]), [], null);
  assert.deepEqual([numbers(laid), rows.doneWhenNumbers(laid).last], [numbers(NUMBERED), 5]);
  // All of a page's rows get a first number, or none does: here GitHub draws no plain task box for one, or the page is full.
  const { firstNumbers } = require(path.join(SCRIPTS, 'programme-row-write.cjs'));
  const room = 60000 - PAGE.length;
  for (const full of [PAGE.replace('Rows get lost.', 'x'.repeat(room)), '# TASK\n\nNo rows.\n']) assert.equal(firstNumbers(full, { min_toolkit: SINCE }), full);
  assert.equal(lastOf(firstNumbers(PAGE, { min_toolkit: SINCE })), 3);
  assert.equal(lastOf(firstNumbers(PAGE.replace(/\n/g, '\r\n'), { min_toolkit: SINCE })), 3);
});

test('two row commands at once never leave two rows with one number, and every number a command gave stays', () => {
  const { runRowWrite } = require(path.join(SCRIPTS, 'programme-row-write.cjs'));
  const command = args => writer => runRowWrite({ args: { issue: 30, ...args }, tasks: [30], writer, binding: { min_toolkit: SINCE } });
  const jobs = [['add and add', { add: ['Row from A', 'Second from A'] }, { add: ['Row from B'] }], ['add and tick', { add: ['Row from A'] }, { tick: ['2'] }], ['reword and tick', { reword: '4', text: 'Charlie row, better' }, { tick: ['4'] }]];
  // The same commands on a page that has no numbers yet, where each may be the one that gives them.
  const first = [['add and add, first numbers', { add: ['Row from A', 'Second from A'] }, { add: ['Row from B'] }], ['add and tick, first numbers', { add: ['Row from A'] }, { tick: ['Bravo'] }]];
  let unsure = 0, ran = 0;
  for (const [page, list] of [[NUMBERED, jobs], [RACE, first]]) for (const [name, ...works] of list) for (let seed = 0; seed < 40; seed += 1) {
    const github = pages({ 30: page }), roll = dice(seed * 7919 + 1), both = works.map(args => stepped(github, command(args)));
    for (let at = 0; at < 400 && both.some(writer => !writer.done); at += 1) { const pick = seed ? (roll() < 0.5 ? 0 : 1) : at % 2; both[both[pick].done ? 1 - pick : pick].step(); }
    const label = `${name}, order ${seed}`, now = rows.doneWhenChecks(bodyOf(github)), ids = now.map(row => row.id);
    ran += 1;
    for (const { error } of both) if (error) { unsure += 1; assert.match(error.message, /not proved/, label); }
    assert.ok(!ids.includes(null) && new Set(ids).size === ids.length, `${label}: ${JSON.stringify(numbers(bodyOf(github)))}`);
    const was = page === RACE ? ['1', '2', '3'] : ['1', '2', '4', '5'];
    assert.deepEqual(now.slice(0, was.length).map(row => String(row.id)), was, `${label}: a number moved`);
    works.forEach((args, at) => (args.add || []).forEach((text, place) => {
      const found = now.filter(row => row.text === text);
      assert.equal(found.length, 1, `${label}: "${text}"`);
      if (both[at].result) assert.equal(both[at].result.numbers[place], found[0].id, `${label}: the number the command gave`);
    }));
    for (const row of now) assert.equal(row.ticked, row.text.startsWith('Alpha') || works.some(args => args.tick && (String(row.id) === args.tick[0] || row.text.startsWith(args.tick[0]))), `${label}: ${row.text}`);
  }
  assert.ok(unsure < ran / 50, `${unsure} writes of ${ran} runs were not proved`);
});

// PR 2177 G2 M2: a sweep draws from the page it read before the command's first write, then puts what it replaced back over the
// command's later one. Red on 7308961: the numbers went first, so the numbered page without the change came back, after DONE.
test('a sweep that puts an older page of a first row command back can undo its numbers, never its change', () => {
  const { runRowWrite } = require(path.join(SCRIPTS, 'programme-row-write.cjs'));
  const jobs = [[{ add: ['Row from A'] }, '  Row from A'], [{ tick: ['Bravo'] }, 'x Bravo row'], [{ reword: 'Bravo', text: 'Bravo row, better' }, '  Bravo row, better']];
  for (const [args, want] of jobs) {
    const github = pages({ 30: RACE });
    const command = stepped(github, writer => runRowWrite({ args: { issue: 30, ...args }, tasks: [30], writer, binding: { min_toolkit: SINCE } }));
    const sweep = stepped(github, writer => { const { body } = writer.read(30); return writer.replace(30, body, `${body}\nStatus drawn\n`); });
    const until = (writer, met) => { for (let at = 0; at < 400 && !writer.done && !met(); at += 1) writer.step(); };
    sweep.step();
    sweep.step();
    until(command, () => writes(github).length === 1);
    command.step();
    until(sweep, () => bodyOf(github).includes('Status drawn'));
    sweep.step();
    until(command, () => false);
    assert.equal(command.error, null);
    assert.equal(command.result.outcome, 'DONE');
    assert.ok(!sweep.done, 'the sweep puts back what it replaced only now');
    until(sweep, () => false);
    assert.ok(ticks(bodyOf(github)).includes(want), `${want}: ${bodyOf(github)}`);
  }
});

// PR 2177 G2 L2 (row 188): an add command's row lost its first number to another add, a reword gave the newer wording that
// number, and the add put the newer wording back beside its own row. The other add's next write carried both rows on, and
// that page was read as proof the two were rows of their own, though the newer wording holds a number the add's row had. The
// order is seed 1540 of the review's probe. Red on ae5e126: the add said DONE.
test('PR 2177 G2 L2: an add that put a newer wording of its own row back beside it does not say DONE', () => {
  const { runRowWrite } = require(path.join(SCRIPTS, 'programme-row-write.cjs'));
  const mine = 'Quick A item red fox', newer = `${mine} with tests`, other = 'Seven C item blue sheep';
  const block = '<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN STATE v2 toolkit=3.0.0 sha256=000000000000 -->\nstamp 1\n<!-- AI-AGENT-TOOLKIT:programme-state:END STATE -->\n';
  const github = pages({ 30: `${NUMBERED}\n${block}` });
  const command = args => stepped(github, writer => runRowWrite({ args: { issue: 30, ...args }, tasks: [30], writer, binding: { min_toolkit: SINCE } }));
  const run = { A: command({ add: [mine] }), C: command({ add: [other] }), B: null };
  for (const who of 'CCAACACACCBBABBBBBAAAACCCACCCCACAA') {
    if (who === 'B' && !run.B) run.B = command({ reword: mine, text: newer });
    if (!run[who].done) run[who].step();
  }
  // The order still reaches the case: the reword is done and both wordings end on the page.
  assert.ok(Object.values(run).every(writer => writer.done));
  assert.equal(run.B.result?.outcome, 'DONE');
  const now = rows.doneWhenChecks(bodyOf(github)).map(row => row.text);
  assert.ok(now.includes(mine) && now.includes(newer), JSON.stringify(now));
  assert.equal(run.A.result, null, 'the add does not say DONE');
  assert.match(run.A.error.message, new RegExp(`put "${newer}" on the page, and both are on it now`));
});

// PR 2167 G2 L5: what a command says about a row that reads like its own is checked against the page it ends on.
test('PR 2167 G2 L5: a like row that left the page is not named, and a newer wording the command brought its row back beside is', () => {
  const { PageWriter } = require(path.join(SCRIPTS, 'programme-row-write.cjs'));
  const mine = 'The reader misses a tick in a table', other = 'The reader misses a tick in a quote';
  const run = edits => {
    const github = pages({ 30: RACE });
    const put = edit => github.request('PATCH', `repos/${repository}/issues/30`, { body: edit(bodyOf(github)) });
    const during = new Map(edits.filter(edit => edit.at).map(edit => [edit.at, edit.edit])), waits = edits.filter(edit => !edit.at).map(edit => edit.edit);
    let said = null, busy = false, sends = 0;
    github.intercept(call => {
      if (call.method !== 'PATCH' || busy) return null;
      sends += 1;
      if (during.has(sends)) { busy = true; put(during.get(sends)); busy = false; }
      return null;
    });
    const pause = () => { const edit = waits.shift(); if (edit) { busy = true; put(edit); busy = false; } };
    try { said = new PageWriter({ transport: github, repository, pause }).write(30, change('add')([mine])).outcome; } catch (error) { said = error.message; }
    return { said, now: ticks(bodyOf(github)).slice(3) };
  };
  // Another edit, from the page before this command, put a like row in its place; a later one took that like row off again.
  const still = page => page;
  const gone = run([{ edit: () => change('add')([other])(RACE) }, ...Array(5).fill({ edit: still }), { edit: swap(`- [ ] ${other}\n`, '') }]);
  assert.deepEqual(gone, { said: 'DONE', now: [`  ${mine}`] });
  // The command puts another edit back, and that write lands on a person's new wording of its row.
  const twice = run([{ at: 1, edit: swap('- [ ] Charlie row', '- [ ] Zulu row\n- [ ] Charlie row') }, { at: 2, edit: swap(mine, `${mine}, said better`) }]);
  assert.deepEqual(twice.now.slice(-2).map(row => row.slice(2)).sort(), [mine, `${mine}, said better`].sort());
  assert.match(twice.said, /took this command's row off and put "The reader misses a tick in a table, said better" on the page, and both are on it now/);
});

// ---- PR 2177 G2 rows: row numbers when row commands and a sweep run at once (#1467) ----

// Replays one order of the review's probes: each letter steps that writer, made on its first turn, then every writer runs to its end.
function replay(github, order, make) {
  const run = {};
  for (const who of order) { run[who] ??= make[who](); if (!run[who].done) run[who].step(); }
  for (let at = 0; at < 4000 && Object.values(run).some(writer => !writer.done); at += 1) for (const writer of Object.values(run)) if (!writer.done) writer.step();
  assert.ok(Object.values(run).every(writer => writer.done), `${order}: a writer never ended`);
  return run;
}
const STAMP = '<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN STATE v2 toolkit=3.0.0 sha256=000000000000 -->\nstamp 1\n<!-- AI-AGENT-TOOLKIT:programme-state:END STATE -->\n';
const rowCommand = (github, args) => () => stepped(github, writer => require(path.join(SCRIPTS, 'programme-row-write.cjs')).runRowWrite({ args: { issue: 30, ...args }, tasks: [30], writer, binding: { min_toolkit: SINCE } }));

// ---- A page with drawn blocks ----

// The blocks a pass draws hold headings of their own. An edit was read from the page without them and put back on the page with them,
// so a line whose nearest heading stood in a block had two places: a line at the end of a page, or a word in its first text, that landed
// between row-write's last read and its edit stayed off the page, and the same command again left it off too.
const drawnBlock = (name, text) => `<!-- AI-AGENT-TOOLKIT:programme-state:BEGIN ${name} v2 toolkit=3.0.0 sha256=000000000000 -->\n${text}\n<!-- AI-AGENT-TOOLKIT:programme-state:END ${name} -->`;
const BLOCKS = [drawnBlock('NAV', '# PATH\n\nParent task'), drawnBlock('STATE', '# STATUS\n\n- [ ] Same words\n\nSame text\n\n## Notes'), drawnBlock('TRACE', '# AGENT CONTEXT\n\nSame text')];
const DRAWN_PAGE = `${BLOCKS[0]}\n\nThe first text.\n\n## WHY\n\nRows get lost.\n\n## DONE WHEN\n\n- [ ] Alpha row\n- [ ] Bravo row\n\n## Notes\n\nA note.\n\n${BLOCKS[1]}\n\n${BLOCKS[2]}\n`;
const ADDED = 'A line another writer added.';
// What another writer does to the page: [name, edit, the lines the page must hold after it, the lines it must not hold].
const OTHER_EDITS = [
  ['a line at the end', body => `${body}\n${ADDED}\n`, [ADDED]],
  ['a line at the end, no blank line before it', body => `${body}${ADDED}\n`, [ADDED]],
  ['a line at the end, no line break after it', body => `${body}\n${ADDED}`, [ADDED]],
  ['two lines at the end', body => `${body}\n${ADDED}\n\nAnd one more.\n`, [ADDED, 'And one more.']],
  ['a section at the end', body => `${body}\n## Later\n\n${ADDED}\n`, ['## Later', ADDED]],
  ['a line at the top', body => `${ADDED}\n\n${body}`, [ADDED]],
  ['a line between two blocks', body => body.replace(`${BLOCKS[1]}\n`, () => `${BLOCKS[1]}\n\n${ADDED}\n`), [ADDED]],
  ['a line right before a block', body => body.replace(`\n${BLOCKS[1]}`, () => `\n${ADDED}\n${BLOCKS[1]}`), [ADDED]],
  ['a word in the first text', body => body.replace('The first text.', 'The first text, said better.'), ['The first text, said better.'], ['The first text.']],
  ['the first text taken out', body => body.replace('The first text.\n\n', ''), [], ['The first text.']],
  ['a line that a block holds too', body => `${body}\nSame text\n`, ['Same text', 'Same text', 'Same text']],
  ['a row that a block holds too', body => body.replace('- [ ] Bravo row', '- [ ] Bravo row\n- [ ] Same words'), ['- [ ] Same words', '- [ ] Same words']],
  ['a note under a heading a block holds too', body => body.replace('A note.', `A note.\n\n${ADDED}`), ['A note.', ADDED]],
  ['the other row ticked', body => body.replace('- [ ] Bravo row', '- [x] Bravo row'), ['- [x] Bravo row'], ['- [ ] Bravo row']],
  ['a block drawn anew and a line at the end', body => `${body.replace('Parent task', 'Parent task, newer')}\n${ADDED}\n`, [ADDED]],
];
// The command gives the rows their numbers, which are no part of what another writer wrote.
const linesIn = body => body.replace(/\*\*\d+\.\*\* /g, '').split(/\r?\n/);
const often = (body, line) => linesIn(body).filter(text => text === line).length;
// Runs the command while `other` lands right before its edit. With `stop` the command is cut off right after that edit, so only the
// same command again can put the line back.
function landing({ page = DRAWN_PAGE, before = false, other, stop = false, failed = [], argv = { tick: ['Alpha row'] } }) {
  const github = pages({ 30: page });
  const hand = edit => { const issue = github.issues.get(30); github.pageEdits(issue); issue.body = edit(issue.body); github.pageEdits(issue); };
  if (before) hand(body => body.replace('A note.', 'A note, older.').replace('A note, older.', 'A note.').replace('Rows get lost.', 'Rows get lost, once.'));
  let landed = false;
  let reads = 0;
  github.intercept(call => {
    if (landed && failed.includes(reads += call.method === 'POST' ? 1 : 0) && call.method === 'POST') return { status: 502, json: { message: 'bad' } };
    if (landed || call.method !== 'PATCH') return null;
    landed = true;
    for (const one of [other].flat()) hand(one);
    return null;
  });
  const work = rowCommand(github, argv);
  const first = work();
  while (!first.done && !(stop && first.steps.includes('PATCH'))) first.step();
  assert.ok(landed, 'the other edit landed');
  const left = bodyOf(github), again = work();
  while (!again.done) again.step();
  return { first, again, left, body: bodyOf(github) };
}
for (const stop of [false, true]) for (const before of [false, true]) for (const crlf of [false, true]) {
  test(`red-first: an edit row-write replaced is on the page after ${stop ? 'the same command again, the first run cut off right after its edit' : 'the command'}, on a page with drawn blocks, ${before ? 'edited' : 'only drawn'} before${crlf ? ', CRLF' : ''}`, () => {
    const wrong = [];
    for (const [name, edit, there, gone = []] of OTHER_EDITS) {
      const ends = text => (crlf ? text.replace(/\r?\n/g, '\r\n') : text), other = body => ends(edit(body.replace(/\r\n/g, '\n')));
      const run = landing({ page: ends(DRAWN_PAGE), before, other, stop });
      const missing = there.filter(line => often(run.body, line) !== there.filter(same => same === line).length);
      const blocks = BLOCKS.filter(block => !run.body.replace(/\r\n/g, '\n').replace('Parent task, newer', 'Parent task').includes(block));
      const said = [run.first, run.again].map(({ done, result, error }) => (done ? result?.outcome ?? error.message.slice(0, 260) : 'cut off'));
      if (missing.length || gone.some(line => often(run.body, line)) || blocks.length || !often(run.body, '- [x] Alpha row') || (stop && often(run.left, there[0]) === there.length && there.length)) wrong.push([name, said, missing, blocks.length, run.body]);
    }
    assert.deepEqual(wrong.map(([name, said, missing]) => [name, said, missing]), []);
  });
}


// Break list: what an edit changed is found again on a page with drawn blocks as on the same page without them, where every answer
// was right before: the same outcome, and the same lines in the same order outside the blocks. That holds for what must not be called
// done too: the command's own row changed, a line that stands twice, an edit from an older page, a read that failed.
const PLAIN_PAGE = BLOCKS.reduce((page, block) => page.replace(`${block}\n`, ''), DRAWN_PAGE);
const swapped = (from, to) => body => body.replace(from, () => to);
const stalePage = make => { let kept = null; return [body => { kept = body; return body.replace('A note.', 'A note, newer.'); }, () => make(kept)]; };
const BREAK_EDITS = [
  ...OTHER_EDITS.filter(([name]) => !/block/.test(name)).map(([name, change]) => [name, change]),
  ['its own row reworded', swapped('Alpha row', 'Alpha row, said better')],
  ['its own row taken out', swapped('- [ ] Alpha row\n', '')],
  ['its own row ticked, and a line at the end', body => `${body.replace('- [ ] Alpha row', '- [x] Alpha row')}\n${ADDED}\n`],
  ['its own row moved under another heading', body => `${body.replace('- [ ] Alpha row\n', '')}\n- [ ] Alpha row\n`],
  ['the other row moved to the end', body => `${body.replace('- [ ] Bravo row\n', '')}\n- [ ] Bravo row\n`],
  ['the other row taken out', swapped('- [ ] Bravo row\n', '')],
  ['the last text taken out', swapped('A note.\n', '')],
  ['a heading reworded', swapped('## Notes', '## Remarks')],
  ['a heading reworded and a line under it', swapped('## Notes\n', `## Remarks\n\n${ADDED}\n`)],
  ['a text that stands twice, the first one reworded', swapped('Rows get lost.', 'A note.')],
  ['a second copy of a line, under another heading', swapped('Rows get lost.', 'Rows get lost.\n\nA note.')],
  ['a second copy of a line, under the same heading', swapped('A note.', 'A note.\n\nA note.')],
  ['two sections in the other order', body => { const [at, to] = [body.indexOf('## WHY'), body.indexOf('## DONE WHEN')]; const why = body.slice(at, to); return body.replace(why, '').replace('## Notes', () => `${why}## Notes`); }],
  ['blank lines alone', swapped('A note.\n', 'A note.\n\n\n')],
  ['a first text and a last line at once', body => `${body.replace('The first text.', 'The first text, said better.')}\n${ADDED}\n`],
  ['two edits, one on the other', [body => `${body}\n${ADDED}\n`, body => `${body}\nAnd one more.\n`]],
  ['two edits, the second takes the first out', [body => `${body}\n${ADDED}\n`, swapped(`\n${ADDED}\n`, '')]],
  ['two edits, the second rewords the first', [body => `${body}\n${ADDED}\n`, swapped(ADDED, 'Said better.')]],
  ['a second edit from an older page, a line at the end', stalePage(body => `${body}\n${ADDED}\n`)],
  ['a second edit from an older page, a word in the first text', stalePage(swapped('The first text.', 'The first text, said better.'))],
];
const outside = body => linesIn(require(path.join(SCRIPTS, 'programme-page-layout.cjs')).withoutBlocks(body)).filter(line => line.trim());
for (const [mode, options] of [['read back at once', {}], ['cut off right after its edit', { stop: true }], ['its first read back failed', { failed: [1] }], ['every read back failed', { failed: [1, 2, 3, 4, 5] }], ['a row added, not ticked', { argv: { add: ['Echo row'] } }], ['a row added, cut off right after its edit', { argv: { add: ['Echo row'] }, stop: true }]]) {
  test(`break list: a drawn block changes nothing about what the command keeps and says | ${mode}`, () => {
    const wrong = [];
    for (const [name, other] of BREAK_EDITS) {
      const [drawn, plain] = [DRAWN_PAGE, PLAIN_PAGE].map(page => {
        const run = landing({ page, other, ...options });
        return { said: [run.first, run.again].map(({ done, result, error }) => (done ? result?.outcome ?? `${error.code}` : 'cut off')), lines: outside(run.body), blocks: BLOCKS.filter(block => run.body.includes(block)).length };
      });
      if (drawn.blocks !== BLOCKS.length || JSON.stringify([drawn.said, drawn.lines]) !== JSON.stringify([plain.said, plain.lines])) wrong.push([name, drawn, plain]);
    }
    assert.deepEqual(wrong, []);
  });
}

// Which text counts as a drawn block: [page, what stands outside its blocks]. A block that cannot be read for certain is text like any other.
for (const [name, page, right] of [
  ['one block', `a\n${BLOCKS[0]}\nb\n`, 'a\n\nb\n'],
  ['blocks in another order than their names are looked for', `${BLOCKS[2]}\na\n${BLOCKS[0]}\n${BLOCKS[1]}\nb`, '\na\n\n\nb'],
  ['a block at the very end, no line break', `a\n${BLOCKS[1]}`, 'a\n'],
  ['nothing but a block', BLOCKS[0], ''],
  ['line breaks as Windows writes them', `a\r\n${BLOCKS[0].replace(/\n/g, '\r\n')}\r\nb\r\n`, 'a\r\n\r\nb\r\n'],
  ['a block that never ends', `a\n${BLOCKS[0].split('\n').slice(0, 3).join('\n')}\nb\n`, null],
  ['the same block twice', `${BLOCKS[0]}\na\n${BLOCKS[0]}\n`, null],
  ['a block begun inside another', `${BLOCKS[1].replace('Same text', BLOCKS[0].split('\n')[0])}\na\n`, null],
  ['a block of a name nobody draws', `a\n${drawnBlock('OTHER', '# X')}\nb\n`, null],
  ['no text', '', ''],
]) test(`break list: what is a drawn block | ${name}`, () => {
  const { outsideBlocks, withoutBlocks } = require(path.join(SCRIPTS, 'programme-page-layout.cjs'));
  assert.equal(withoutBlocks(page), right ?? page);
  assert.equal(outsideBlocks(page).map(([start, end]) => page.slice(start, end)).join(''), right ?? page);
});

// A pass drawing the page again, as the sweep does (programme-page-write.cjs replacePage).
const drawing = (github, stamp) => () => stepped(github, (writer, { transport, pause }) => {
  const { body } = writer.read(30);
  return require(path.join(SCRIPTS, 'programme-page-write.cjs')).replacePage({ transport, repository, issue: 30, before: body, next: body.replace(/stamp \d+/, `stamp ${stamp}`), pause, stops: new Set() });
});
// The number each row of the page holds, by its words.
const numberOf = (github, text) => rows.doneWhenChecks(bodyOf(github)).filter(row => row.text === text).map(row => row.id);

// PR 2177 G2 M3 (row 203): two adds on a page getting its first numbers. A's write puts B's rows before its own; B's numbers edit,
// sent from B's older page, lands over it and A answers 5; B then puts A's write back, and that page, which has no numbers, was
// numbered again in its own order, so A's row became 7. Seed 1748 of the review's fuzz3 probe. Red on 12d024d: A's row ends as 7.
test('PR 2177 G2 M3: a write that puts an older page back keeps the numbers the page gave, so an answered number stays on its row', () => {
  const page = '# TASK\n\n## WHY\n\nRows get lost.\n\n## DONE WHEN\n\n- [x] Alpha row\n- [ ] Bravo row\n- [ ] Charlie row\n- [ ] Delta row\n\n## LATER\n\n- [ ] a note\n';
  const github = pages({ 30: page });
  const mine = 'Quick A item red fox', theirs = ['Lazy B item red dog', 'Lazy B item blue dog'];
  const run = replay(github, 'BBAAABAABBBBBBBABAAAABBBBBBB', { A: rowCommand(github, { add: [mine] }), B: rowCommand(github, { add: theirs }) });
  for (const [writer, texts] of [[run.A, [mine]], [run.B, theirs]]) {
    if (writer.error) { assert.match(writer.error.message, /not proved/); continue; }
    assert.deepEqual(writer.result.numbers, texts.map(text => numberOf(github, text)[0]), `${texts[0]}: ${JSON.stringify(numbers(bodyOf(github)))}`);
  }
  assert.ok(run.A.result || run.B.result, 'the order still reaches an answer');
  assert.deepEqual(numbers(bodyOf(github)).slice(0, 4), ['1 x Alpha row', '2   Bravo row', '3   Charlie row', '4   Delta row']);
});

// PR 2177 G2 L3 (rows 194 and 198): C's add, from a page without A's row, gave its own row A's number 6. When A put its row back,
// the error said C's row was a newer wording of A's, because it held a number A's row had: a number given twice is no proof.
// Seed 706 of the review's fuzz188t probe. Red on 12d024d: A's error named "Seven C item blue sheep".
test('PR 2177 G2 L3: the "both are on it now" error never names another command\'s row that took the same number', () => {
  const github = pages({ 30: `${NUMBERED}\n${STAMP}` });
  const mine = 'Quick A item red fox';
  const run = replay(github, 'SACSAABABBSBCCCCSCACBCAASAAAAAAAAAAAAAAA', {
    A: rowCommand(github, { add: [mine] }), B: rowCommand(github, { reword: mine, text: `${mine} with tests` }),
    C: rowCommand(github, { add: ['Seven C item blue sheep'] }), S: drawing(github, 708),
  });
  assert.doesNotMatch(run.A.error?.message || '', /Seven C item blue sheep/);
  assert.equal(numberOf(github, 'Seven C item blue sheep').length, 1, 'the other row stays');
  if (run.A.result) assert.deepEqual(run.A.result.numbers, [numberOf(github, mine)[0] ?? numberOf(github, `${mine} with tests`)[0]]);
});

// B said A's row anew on the number two adds had both given it, C's write then gave that newer wording another number, and A, finding no
// row with its number, put its old wording back beside it and said DONE. Seed 32 of the review's real188 probe. Passes on c50af41.
test('PR 2202 G2 M2: a row said anew is known by every number it had, so its old wording does not come back beside it as DONE', () => {
  const github = pages({ 30: `${NUMBERED}\n${STAMP}` }), newer = `${fox} with tests`;
  const run = replay(github, 'CSACACCABSSCBACBABCCBACABBCCACCCAAACACCACAACAAAAACCAC', {
    A: rowCommand(github, { add: [fox] }), B: rowCommand(github, { reword: fox, text: newer }), C: rowCommand(github, { add: ['Seven C item blue sheep'] }), S: drawing(github, 34),
  });
  assert.equal(run.B.result?.outcome, 'DONE', 'the order still reaches the case');
  const now = rows.doneWhenChecks(bodyOf(github)).map(row => row.text);
  assert.ok(now.includes(newer), JSON.stringify(now));
  if (now.includes(fox)) assert.match(run.A.error?.message || 'DONE', /both are on it now|newer text was kept/);
});

// PR 2177 G2 L8 (row 204): the sweep's write replaced B's new row, A then added its row on the sweep's page and said DONE, and the
// sweep put B's page back with a plain write, so A's row was gone. Seed 537 of the review's fuzz-sweep probe. Red on 12d024d: A's
// row is lost while A said DONE.
test('PR 2177 G2 L8: the sweep puts back what its write replaced without losing an edit made on top of that write', () => {
  const github = pages({ 30: `${NUMBERED}\n${STAMP}` });
  const mine = 'Quick A item red fox', theirs = 'Lazy B item red dog';
  const run = replay(github, 'BSASBBBBABBSAASAAAASASS', { A: rowCommand(github, { add: [mine] }), B: rowCommand(github, { add: [theirs] }), S: drawing(github, 5372) });
  const now = ticks(bodyOf(github));
  for (const [writer, text] of [[run.A, mine], [run.B, theirs]]) {
    if (writer.result) assert.ok(now.includes(`  ${text}`), `${text} said DONE and is not on the page: ${JSON.stringify(now)}`);
  }
  assert.deepEqual(numbers(bodyOf(github)).slice(0, 4), ['1 x Alpha row', '2   Bravo row', '4   Charlie row', '5   Delta row']);
  // PR 2177 G2 L1 (rows 193 and 197): B was given 6, which the sweep's write took off the page for a moment; A must not be given 6 too.
  assert.deepEqual([run.A.result?.numbers, run.B.result?.numbers], [[7], [6]]);
  assert.deepEqual([numberOf(github, mine), numberOf(github, theirs)], [[7], [6]]);
});

// PR 2177 G2 L1: the same command again still finds the write it made on a raised page, and what that write replaced.
test('PR 2177 G2 L1: a number an older page of the edit list gave is never given again, also after a stopped run', () => {
  const { NumberLedger } = require(path.join(SCRIPTS, 'programme-row-numbers.cjs')), settledNumbers = (text, edits) => new NumberLedger(edits).settled(text);
  const given = NUMBERED.replace('last=5', 'last=9');
  assert.equal(settledNumbers(NUMBERED, [NUMBERED, given]), given);
  assert.equal(settledNumbers(given, [NUMBERED]), given, 'never lowered');
  assert.equal(settledNumbers(PAGE, [PAGE, RACE]), PAGE, 'a page whose edits gave no number is left to its first numbers');
  assert.equal(settledNumbers(NUMBERED, [PAGE, `\`\`\`\n<!-- programme-rows last=9 -->\n\`\`\`\n`]), NUMBERED, 'a line shown as code gives no number');
  // The page gave 9, then went back to 5. The add's write lands on another edit, and the run stops before it can look.
  const { PageWriter } = require(path.join(SCRIPTS, 'programme-row-write.cjs'));
  const github = pages({ 30: given.replace('- [ ] a note', '- [ ] an old note') });
  github.request('PATCH', `repos/${repository}/issues/30`, { body: NUMBERED });
  const note = NUMBERED.replace('Rows get lost.', 'Rows get lost, says a person.');
  let stop = false;
  github.intercept(call => {
    if (call.method === 'PATCH' && call.body.body.includes('A new row') && !stop) { stop = true; github.request('PATCH', `repos/${repository}/issues/30`, { body: note }); }
    else if (stop === true && call.method !== 'PATCH') { stop = 'done'; throw new Error('the run stopped'); }
    return null;
  });
  const write = () => new PageWriter({ transport: github, repository, pause: () => {} }).write(30, change('add')(['A new row']));
  assert.throws(write, /the run stopped/);
  assert.deepEqual(numberOf(github, 'A new row'), [10]);
  write();
  assert.match(bodyOf(github), /Rows get lost, says a person\./, 'the edit the stopped run replaced is put back');
  assert.deepEqual(numberOf(github, 'A new row'), [10]);
});

// A command putting its own row back counts the number that row had among the given ones: the row comes back with it, not one higher.
test('PR 2177 G2 L1: a row an older page took off comes back with its own number, unless another row holds it by then', () => {
  const { PageWriter } = require(path.join(SCRIPTS, 'programme-row-write.cjs'));
  const mine = 'Quick A item red fox', theirs = 'Lazy B item red dog';
  const withRow = text => NUMBERED.replace('last=5', 'last=6').replace('**5.** Delta row', `**5.** Delta row\n- [ ] **6.** ${text}`);
  for (const [now, want, other] of [[NUMBERED, 6, []], [withRow(theirs), 7, [6]]]) {
    const github = pages({ 30: withRow(mine) });
    github.request('PATCH', `repos/${repository}/issues/30`, { body: now });
    new PageWriter({ transport: github, repository, pause: () => {} }).write(30, change('add')([mine]));
    assert.deepEqual([numberOf(github, mine), numberOf(github, theirs)], [[want], other]);
    assert.equal(lastOf(bodyOf(github)), want);
  }
});

// The sweep's put-back brings back a page whose rows got their first numbers, with A's tick, made since, on Charlie's line: that line
// comes without its number, which the put-back takes from the page it puts back. Seed 2654 of the review's fuzz-sweep probe, first
// numbers. Guards the put-back's numbers: Charlie ended as 6 while the put-back took numbers from the page now alone.
test('PR 2177 G2 L8: a row an edit changed while the sweep put a page back keeps the number that page gave it', () => {
  const page = '# TASK\n\n## WHY\n\nRows get lost.\n\n## DONE WHEN\n\n- [x] Alpha row\n- [ ] Bravo row\n- [ ] Charlie row\n- [ ] Delta row\n\n## LATER\n\n- [ ] a note\n';
  const github = pages({ 30: `${page}\n${STAMP}` });
  const run = replay(github, 'BBBBBBSSBBBBBSAAASBAASSASSA', { A: rowCommand(github, { tick: ['Charlie row'] }), B: rowCommand(github, { add: ['Lazy B item red dog'] }), S: drawing(github, 26542) });
  assert.ok(run.A.result && run.B.result, 'both commands end DONE');
  assert.deepEqual(numbers(bodyOf(github)), ['1 x Alpha row', '2   Bravo row', '3 x Charlie row', '4   Delta row', '5   Lazy B item red dog']);
});

// Who has a number by the page's edit list (programme-row-numbers.cjs NumberLedger), one rule at a time.
test('PR 2177 G2 M3: a page put together again keeps each row\'s number by its words or its first place, and never gives one twice', () => {
  const { NumberLedger } = require(path.join(SCRIPTS, 'programme-row-numbers.cjs')), settledNumbers = (text, edits) => new NumberLedger(edits).settled(text);
  const head = '# TASK\n\n## WHY\n\nRows get lost.\n\n## DONE WHEN\n', last5 = '<!-- programme-rows last=5 -->';
  const at = (said, mark = '') => `${head}${mark}\n${said.map(line => `- [ ] ${line}`).join('\n')}\n`;
  const page = at(['**1.** Alpha', '**2.** Bravo holds', '**4.** Charlie', '**5.** Delta'], last5);
  const kept = (text, edits = [page]) => numbers(settledNumbers(text, edits));
  // By words, with the highest number given, on a text with no numbers yet.
  assert.deepEqual(kept(at(['Alpha', 'Charlie', 'Bravo holds'])), ['1   Alpha', '4   Charlie', '2   Bravo holds']);
  assert.match(settledNumbers(at(['Alpha', 'Charlie']), [page]), /programme-rows last=5/);
  // A row said anew: the number of the one gone row it reads like, and none when it reads like no row gone, or two rows could have it.
  const beside = (...said) => kept(at(['**1.** Alpha', ...said, '**4.** Charlie', '**5.** Delta'], last5)).slice(1, -2);
  assert.deepEqual(beside('Bravo holds, said again'), ['2   Bravo holds, said again']);
  assert.deepEqual(beside('Zebra crossing painted'), ['null   Zebra crossing painted']);
  assert.deepEqual(beside('Bravo holds, said again', 'Bravo holds, said twice'), ['null   Bravo holds, said again', 'null   Bravo holds, said twice']);
  // On a page from before the first numbers a row that stood there then has its place, whatever it says now; a row added since has not.
  const before = at(['Alpha', 'Bravo holds']), first = at(['**1.** Alpha', '**2.** Bravo holds', '**3.** Echo'], '<!-- programme-rows last=3 -->');
  assert.deepEqual(kept(at(['Alpha', 'Wholly other words', 'Foxtrot']), [first, before]), ['1   Alpha', '2   Wholly other words', 'null   Foxtrot']);
  // Two rows on one number: the one the oldest edit shows on it keeps it, whatever the page now says, and the other has none.
  const both = at(['**1.** Alpha', '**2.** Echo', '**2.** Bravo holds'], last5), stale = at(['**1.** Alpha', '**2.** Echo'], last5);
  for (const edits of [[stale, page], [page, stale, page]]) assert.deepEqual(kept(both, edits), ['1   Alpha', 'null   Echo', '2   Bravo holds']);
  // A text whose edits gave no numbers, or that has them all, stays as it is.
  assert.equal(settledNumbers(at(['Alpha']), [at(['Alpha', 'Bravo'])]), at(['Alpha']));
  assert.equal(settledNumbers(page, [page]), page);
});

// A sweep's put-back with an edit made on top of its write: the edit stays, and what the sweep replaced comes back. One that
// lands at the moment of the put-back is put on it again. Red on 12d024d: the put-back wrote over the later edit.
test('PR 2177 G2 L8: an edit made between the sweep\'s write and its put-back, or during the put-back, stays on the page', () => {
  const { replacePage } = require(path.join(SCRIPTS, 'programme-page-write.cjs'));
  // `when` is the sweep's own request A's edit comes in before: its first read after its write (the read back), or its put-back.
  for (const when of ['read back', 'put-back']) {
    const github = pages({ 30: `${PAGE}\n${STAMP}` });
    const put = edit => github.request('PATCH', `repos/${repository}/issues/30`, { body: edit(bodyOf(github)) });
    let patches = 0, readsAfter = 0, busy = false;
    github.intercept(call => {
      if (busy || !call.path.includes('issues/30') && call.path !== 'graphql') return null;
      busy = true;
      try {
        if (call.method === 'PATCH') patches += 1; else if (patches === 1) readsAfter += 1;
        // B adds its row after the sweep read the page and before its write lands; A adds its row on top of the sweep's write.
        if (call.method === 'PATCH' && patches === 1) put(change('add')(['Row from B']));
        if (when === 'read back' ? call.method !== 'PATCH' && patches === 1 && readsAfter === 1 : call.method === 'PATCH' && patches === 2) put(change('add')(['Row from A']));
      } finally { busy = false; }
      return null;
    });
    const body = bodyOf(github);
    const drawn = replacePage({ transport: github, repository, issue: 30, before: body, next: body.replace('stamp 1', 'stamp 2'), pause: () => {}, stops: new Set() });
    assert.deepEqual([drawn.outcome, drawn.code], ['NOT_DONE', 'BODY_MOVED'], `${when}: ${drawn.detail}`);
    assert.match(drawn.detail, /That edit was put back; run the write again/, when);
    const now = ticks(bodyOf(github));
    assert.ok(now.includes('  Row from A') && now.includes('  Row from B'), `${when}: ${JSON.stringify(now)}`);
    assert.match(bodyOf(github), /stamp 1/, `${when}: the drawing is undone`);
  }
});

// ---- PR 2202 G2 rows: what a stale page may not decide (#1467) ----

const SMALL = `# TASK\n\n## WHY\n\nRows get lost.\n\n## DONE WHEN\n<!-- programme-rows last=2 -->\n\n- [x] **1.** Alpha\n- [ ] **2.** Bravo\n\n## LATER\n\n- [ ] a note\n\n${STAMP}`;
const fox = 'Quick fox', dog = 'Lazy dog';
const twoAdds = (github, order) => replay(github, order, { A: rowCommand(github, { add: [fox] }), B: rowCommand(github, { add: [dog] }), S: drawing(github, 2) });

// The sweep wrote over B's first page, which B had made without A's row. B then put both rows on the page and both adds said DONE; the
// sweep read "no A row" as B's change and took the row off a page that was right. Red on c50af41: "Quick fox" is gone.
test('PR 2202 G2 M1: the sweep\'s put-back never takes off a row the page it replaced was too old to hold', () => {
  const github = pages({ 30: SMALL });
  const run = twoAdds(github, 'BBAAASSBSBBBBBBBBBBBBBAAAAAAAAASSSSSSSS');
  assert.deepEqual([run.A.result?.outcome, run.B.result?.outcome], ['DONE', 'DONE'], 'the order still reaches two answers');
  assert.deepEqual(numbers(bodyOf(github)), ['1 x Alpha', '2   Bravo', '3   Quick fox', '4   Lazy dog']);
  assert.equal(run.S.result.outcome, 'UNKNOWN', run.S.result.detail);
});

// The same rule where the sweep's write replaced more edits than it reads of a page, and where a command's write landed under the
// put-back. `at` gives the edits that come in just before the sweep's first and second write. Red on c50af41: the rows went missing.
test('PR 2202 G2 M1: the sweep puts back every edit it replaced, also more than five, and one that lands under its put-back', () => {
  const { replacePage } = require(path.join(SCRIPTS, 'programme-page-write.cjs'));
  const add = text => body => change('add')([text])(body), tick = words => body => change('tick')([words])(body);
  const ticked = tick('Delta')(`${NUMBERED}\n${STAMP}`);
  const six = ['one', 'two', 'three', 'four', 'five', 'six'].map(name => `Row ${name}`);
  for (const [name, start, at, want] of [
    ['six edits at once', [ticked], [six.map(text => body => add(text)(body))], six],
    // B's page is from before the tick; B then puts the tick and its row on the sweep's page, under the sweep's put-back.
    ['an edit under the put-back', [`${NUMBERED}\n${STAMP}`, ticked], [[() => add('Row from B')(`${NUMBERED}\n${STAMP}`)], [body => add('Row from B')(body)]], ['Row from B']],
  ]) {
    const github = pages({ 30: start[0] });
    const put = body => github.request('PATCH', `repos/${repository}/issues/30`, { body });
    for (const body of start.slice(1)) put(body);
    let writesSeen = 0, busy = false;
    github.intercept(call => {
      if (busy || call.method !== 'PATCH') return null;
      busy = true;
      for (const edit of at[writesSeen] || []) { put(edit(bodyOf(github))); github.pageEdits(github.issues.get(30)); }
      writesSeen += 1; busy = false;
      return null;
    });
    replacePage({ transport: github, repository, issue: 30, before: ticked, next: ticked.replace('stamp 1', 'stamp 2'), pause: () => {}, stops: new Set() });
    const now = ticks(bodyOf(github));
    assert.ok(now.includes('x Delta row'), `${name}: the tick is kept: ${JSON.stringify(now)}`);
    assert.deepEqual(now.slice(4), want.map(text => `  ${text}`), name);
  }
});

// A change a command had said DONE for, then a page from before it with another row, then that writer putting the change back: the sweep,
// drawn from the page in between, replaced the last one. What came back there first stood on the page after what it took the place of, so
// it was put back on purpose, as is a row that only came back (seeds 4128, 2876 and 46677 of the review's race probe). Passes on c50af41; a least-removing reading alone loses it.
test('PR 2202 G2 M1: a tick, new wording or row another writer had just put back is not taken off by the sweep', () => {
  const { replacePage } = require(path.join(SCRIPTS, 'programme-page-write.cjs'));
  const start = `${NUMBERED}\n${STAMP}`, add = change('add')(['Row from B', 'Second from B']);
  for (const [name, edit, want] of [['tick', change('tick')(['Delta']), 'x Delta row'], ['wording', change('reword')('Delta', 'Delta row, said anew'), '  Delta row, said anew'], ['row', change('add')(['Row from A']), '  Row from A']]) {
    const github = pages({ 30: start });
    const put = body => { github.request('PATCH', `repos/${repository}/issues/30`, { body }); github.pageEdits(github.issues.get(30)); };
    put(edit(start));
    const between = add(start);
    put(between);
    let busy = false, seen = 0;
    github.intercept(call => {
      if (busy || call.method !== 'PATCH' || (seen += 1) > 1) return null;
      busy = true; put(edit(between)); busy = false;
      return null;
    });
    replacePage({ transport: github, repository, issue: 30, before: between, next: between.replace('stamp 1', 'stamp 2'), pause: () => {}, stops: new Set() });
    const now = ticks(bodyOf(github));
    assert.ok(now.includes(want) && now.includes('  Row from B'), `${name}: ${JSON.stringify(now)}`);
  }
});

// An older page that came back at the moment of the sweep's write takes no row off: not where two rows stood in one place in turn, and
// not where it lacks a row beside a wording it brings back.
test('PR 2202 G2 M1: an older page that comes back under the sweep takes no row off the page the sweep read', () => {
  const { replacePage } = require(path.join(SCRIPTS, 'programme-page-write.cjs'));
  const start = `${NUMBERED}\n${STAMP}`, [A, B] = [fox, dog].map(text => change('add')([text])(start)), anew = change('reword')('Delta', 'Delta row, said anew')(start);
  for (const [name, edits, again, want] of [['two rows in turn', [A, B, A], B, [fox, dog]], ['a wording beside a row', [anew, A], anew, ['Delta row, said anew', fox]]]) {
    const github = pages({ 30: start }), before = edits.at(-1);
    const put = body => { github.request('PATCH', `repos/${repository}/issues/30`, { body }); github.pageEdits(github.issues.get(30)); };
    for (const body of edits) put(body);
    let busy = false, seen = 0;
    github.intercept(call => {
      if (busy || call.method !== 'PATCH' || (seen += 1) > 1) return null;
      busy = true; put(again); busy = false;
      return null;
    });
    replacePage({ transport: github, repository, issue: 30, before, next: before.replace('stamp 1', 'stamp 2'), pause: () => {}, stops: new Set() });
    const now = ticks(bodyOf(github));
    for (const text of want) assert.ok(now.includes(`  ${text}`), `${name}: ${JSON.stringify(now)}`);
  }
});

// A's row, replaced by the sweep, came back by A itself, and B then said it anew: the sweep put A's old wording back beside B's. Seed 1309
// of the review's real188 probe. Red on c50af41.
test('PR 2202 G2 M1: the sweep leaves an edit that was back after its write and went again', () => {
  const { replacePage } = require(path.join(SCRIPTS, 'programme-page-write.cjs'));
  const start = `${NUMBERED}\n${STAMP}`, github = pages({ 30: start }), add = change('add')([fox]);
  const put = body => { github.request('PATCH', `repos/${repository}/issues/30`, { body }); github.pageEdits(github.issues.get(30)); };
  let busy = false, seen = 0;
  github.intercept(call => {
    if (busy) return null;
    busy = true;
    if (call.method === 'PATCH' && (seen += 1) === 1) put(add(start));
    else if (call.method !== 'PATCH' && seen === 1) { seen = 2; put(add(bodyOf(github))); put(change('reword')(fox, `${fox}, said anew`)(bodyOf(github))); }
    busy = false;
    return null;
  });
  replacePage({ transport: github, repository, issue: 30, before: start, next: start.replace('stamp 1', 'stamp 2'), pause: () => {}, stops: new Set() });
  assert.deepEqual(ticks(bodyOf(github)).slice(4), [`  ${fox}, said anew`]);
});

// A pass reads only the newest edits of a page, and the page the stale edit was made from stood before those: read that short, the stale
// edit was B's own removal of the tick. Seeds 58977 and 806 of the review's race probe. Passes on c50af41 too.
test('PR 2202 G2 M1: what the sweep replaced is read against the whole edit list, not only its newest edits', () => {
  const { replacePage } = require(path.join(SCRIPTS, 'programme-page-write.cjs'));
  const start = `${NUMBERED}\n${STAMP}`, ticked = change('tick')(['Delta'])(start), stale = change('add')(['Row from B'])(start);
  for (const onTop of [false, true]) {
    const github = pages({ 30: start });
    const put = body => { github.request('PATCH', `repos/${repository}/issues/30`, { body }); github.pageEdits(github.issues.get(30)); };
    put(ticked);
    let busy = false, seen = 0;
    github.intercept(call => {
      if (busy) return null;
      busy = true;
      // B's page from before the tick, then B putting the tick back, both at the moment of the sweep's write; then B's last edit on top.
      if (call.method === 'PATCH' && (seen += 1) === 1) { put(stale); put(change('tick')(['Delta'])(stale)); }
      else if (onTop && call.method !== 'PATCH' && seen === 1) { seen = 2; put(change('add')(['Row from B'])(bodyOf(github))); }
      busy = false;
      return null;
    });
    replacePage({ transport: github, repository, issue: 30, before: ticked, next: ticked.replace('stamp 1', 'stamp 2'), pause: () => {}, stops: new Set() });
    const now = ticks(bodyOf(github));
    assert.ok(now.includes('x Delta row') && now.includes('  Row from B'), `${onTop}: ${JSON.stringify(now)}`);
  }
});

// The page the sweep replaced was made by hand from one older than a tick a command had said DONE for, and nobody writes after the sweep:
// put back as it was, it took that tick off and the sweep answered that all was well. Red on c50af41.
test('PR 2202 G2 M1: a replaced page from before a finished change does not go back as it was', () => {
  const { replacePage } = require(path.join(SCRIPTS, 'programme-page-write.cjs'));
  const start = `${NUMBERED}\n${STAMP}`, github = pages({ 30: start });
  const put = body => github.request('PATCH', `repos/${repository}/issues/30`, { body });
  const ticked = change('tick')(['Delta'])(start);
  put(ticked);
  let busy = false;
  github.intercept(call => {
    if (busy || call.method !== 'PATCH' || bodyOf(github) !== ticked) return null;
    busy = true; put(change('add')(['Row by hand'])(start)); github.pageEdits(github.issues.get(30)); busy = false;
    return null;
  });
  const said = replacePage({ transport: github, repository, issue: 30, before: ticked, next: ticked.replace('stamp 1', 'stamp 2'), pause: () => {}, stops: new Set() });
  const now = ticks(bodyOf(github));
  assert.ok(now.includes('x Delta row'), `the tick is kept: ${JSON.stringify(now)}`);
  assert.ok(now.includes('  Row by hand'), JSON.stringify(now));
  assert.equal(said.outcome, 'UNKNOWN', 'it says that it is not certain');
});

// A said DONE 3. B, from the page before that, gave its own row 3 and then put A's row back. Red on c50af41: the page now, B's own
// stale one, decided, so A's 3 named B's row.
test('PR 2202 G2 M2: of two rows on one number, the one the edit list shows on it first keeps it', () => {
  const github = pages({ 30: SMALL });
  const run = twoAdds(github, 'BBAAAAAAAABBSSSSBBBBBBBBB');
  assert.deepEqual(run.A.result?.numbers, [3]);
  assert.deepEqual(numberOf(github, fox), [3]);
  assert.deepEqual(run.B.result?.numbers, numberOf(github, dog));
});

// Two duplicate rows made into one by hand and a reword, nobody else writing. Red on c50af41: row 2 became row 4, and the command
// said no row has the number 2.
test('PR 2202 G2 M3: a reworded row keeps its own number, also when a removed row had the same words', () => {
  const github = pages({ 30: NUMBERED });
  github.request('PATCH', `repos/${repository}/issues/30`, { body: NUMBERED.replace('- [ ] **5.** Delta row\n', '') });
  for (const words of ['2', 'Bravo']) {
    const run = replay(github, 'A', { A: rowCommand(github, { reword: words, text: 'Delta row' }) });
    assert.equal(run.A.error, null, words);
    assert.deepEqual(numbers(bodyOf(github)), ['1 x Alpha row', '2   Delta row', '4   Charlie row'], words);
    if (words === '2') replay(github, 'A', { A: rowCommand(github, { reword: '2', text: 'Bravo row' }) });
  }
  // Its first words added again as a new row take a new number: the edit list shows them on 2 first, and 2 is still this row's.
  const again = replay(github, 'A', { A: rowCommand(github, { add: ['Bravo row'] }) });
  assert.deepEqual(again.A.result?.numbers, [6]);
  assert.deepEqual(numbers(bodyOf(github)), ['1 x Alpha row', '2   Delta row', '4   Charlie row', '6   Bravo row']);
});

// The page and the pass of the review's race probe: a pass reads the page again just before it draws, through its own writer.
const FIVE = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'].map(name => `${name} item holds`);
const racePage = ids => `# TASK\n\n## WHY\n\nRows get lost.\n\n## DONE WHEN\n${ids ? '<!-- programme-rows last=8 -->\n' : ''}\n${FIVE.map((name, at) => `- [${at ? ' ' : 'x'}] ${ids ? `**${ids[at]}.** ` : ''}${name}`).join('\n')}\n\n## LATER\n\n- [ ] a note\n\n${STAMP}`;
const pass = github => () => stepped(github, (writer, { transport, pause }) => {
  const mutator = Object.assign(new state.GitHubMutator({ transport, repository }), { pause }), read = () => transport.request('GET', `repos/${repository}/issues/30`).json.body;
  const before = read();
  return read() === before ? mutator.replaceBody(30, before, before.replace('stamp 1', 'stamp 2')) : { outcome: 'NOT_DONE' };
});

// A's first numbers landed at the moment of the sweep's put-back, which put A's row on again without them: rows 1 to 5 had no number and
// the next add numbered them 7 to 11. Seed 2122 of the review's race probe. Red on c50af41.
test('PR 2202 G2 L1: first numbers that land at the moment of the sweep\'s put-back are never given anew', () => {
  const github = pages({ 30: racePage(null) });
  const run = replay(github, 'ABSBSSBSBBBBBBSSBBBBBBAAAAAAASSSSSS', { A: rowCommand(github, { add: ['Quick fox ruby thing'] }), B: rowCommand(github, { tick: ['Echo item'] }), S: pass(github) });
  assert.deepEqual([run.A.result?.numbers, run.B.result?.outcome], [[6], 'DONE'], 'the order still reaches two answers');
  replay(github, 'N', { N: rowCommand(github, { add: ['Next row'] }) });
  assert.deepEqual(numbers(bodyOf(github)), ['1 x Alpha item holds', '2   Bravo item holds', '3   Charlie item holds', '4   Delta item holds', '5 x Echo item holds', '6   Quick fox ruby thing', '7   Next row']);
});

// Orders of the review's race probe where a number went to another row while one rule of the numbers was missing: an edit made before
// the first numbers is of the row in its place (seed 1315), a run takes back the number it gave (seed 15649), and a reworded row that
// comes back without its number has it again (seed 251).
test('PR 2202 G2 M2: every row and every answer keeps its number when a reword meets the first numbers or two adds meet', () => {
  const anew = name => ({ reword: `${name} item`, text: `${name} said in a whole new way` });
  for (const [seed, ids, order, A, B] of [
    [1315, null, 'SSSBBBBSBBBAAAAAAABBBBASSSSAAABASBBBBSS', anew('Bravo'), anew('Charlie')],
    [251, null, 'BBAAAAAAABBBAAAAAAAABBBBBBBBBB', { add: [fox] }, anew('Echo')],
    [15649, [1, 2, 4, 5, 7], 'BBAAAABBBAAAAAAAAAAAAAAAAABBBABB', { add: [fox] }, { add: [dog] }],
  ]) {
    const github = pages({ 30: racePage(ids) }), run = replay(github, order, { A: rowCommand(github, A), B: rowCommand(github, B), S: pass(github) });
    const now = rows.doneWhenChecks(bodyOf(github));
    assert.deepEqual(now.slice(0, 5).map(row => row.id), ids ?? [1, 2, 3, 4, 5], `seed ${seed}: ${JSON.stringify(numbers(bodyOf(github)))}`);
    for (const [writer, job] of [[run.A, A], [run.B, B]]) {
      // One that cannot prove its write may say so; the numbers are right all the same.
      if (writer.error) { assert.match(writer.error.message, /not proved/); continue; }
      if (job.add) assert.deepEqual(writer.result.numbers, numberOf(github, job.add[0]), `seed ${seed}: ${job.add[0]}`);
    }
    assert.ok(run.A.result || run.B.result, `seed ${seed}: the order still reaches an answer`);
  }
});

// Nobody else writes after the sweep: what it replaced goes back byte for byte, whatever a person did to the numbers. Red on c50af41:
// the unrelated row came back as row 4.
test('PR 2202 G2 L2: a put-back with nothing on top of it is exact, and a row unlike a removed one never takes its number', () => {
  const { replacePage } = require(path.join(SCRIPTS, 'programme-page-write.cjs'));
  const page = `${NUMBERED}\n${STAMP}`;
  for (const edit of [swap('- [ ] **4.** Charlie row', '- [ ] Zebra crossing painted'), swap('- [ ] **4.** Charlie row', '- [ ] Charlie row, said better'), swap('**5.** Delta', '**50.** Delta')]) {
    const github = pages({ 30: page });
    let landed = false;
    github.intercept(call => { if (call.method === 'PATCH' && !landed) { landed = true; github.request('PATCH', `repos/${repository}/issues/30`, { body: edit(page) }); } return null; });
    const drawn = replacePage({ transport: github, repository, issue: 30, before: page, next: page.replace('stamp 1', 'stamp 2'), pause: () => {}, stops: new Set() });
    assert.match(drawn.detail, /That edit was put back/);
    assert.equal(bodyOf(github), edit(page));
  }
  // A row command on that page gives the unrelated row a number of its own, and a row that reads like the one it replaced its number.
  for (const [said, want] of [['Zebra crossing painted', 6], ['Charlie row, said better', 4]]) {
    const github = pages({ 30: NUMBERED });
    github.request('PATCH', `repos/${repository}/issues/30`, { body: NUMBERED.replace('**4.** Charlie row', said) });
    replay(github, 'A', { A: rowCommand(github, { tick: ['Alpha'] }) });
    replay(github, 'A', { A: rowCommand(github, { tick: ['Bravo'] }) });
    assert.deepEqual(numberOf(github, said), [want]);
  }
});

// PR 2177 G2 L5 (rows 195 and 199): GitHub draws `DONE WHEN` over a line of dashes as a heading too. Red on 12d024d: the numbers
// line went between the words and their dashes, so every row command was refused.
test('PR 2177 G2 L5: row commands work under a DONE WHEN heading underlined with dashes or equals signs', () => {
  const { firstNumbers } = require(path.join(SCRIPTS, 'programme-row-write.cjs'));
  for (const line of ['---------', '=========']) {
    const page = `# TASK\n\nWhy.\n\nDONE WHEN\n${line}\n\n- [x] The first row holds\n- [ ] The second row holds\n\nNotes\n-----\n\nA note.\n`;
    const first = firstNumbers(page, { min_toolkit: SINCE });
    assert.ok(first.startsWith(`# TASK\n\nWhy.\n\nDONE WHEN\n${line}\n<!-- programme-rows last=2 -->\n`), first);
    const added = change('add')(['A third row'])(first);
    assert.deepEqual(numbers(change('reword')('2', 'The second row, said better')(change('tick')(['3'])(added))), ['1 x The first row holds', '2   The second row, said better', '3 x A third row']);
    // A page with no row yet takes its first one under the heading's dashes.
    const empty = `# TASK\n\nDONE WHEN\n${line}\n\nNotes\n-----\n\nA note.\n`;
    assert.deepEqual(ticks(change('add')(['The only row'])(empty)), ['  The only row']);
    assert.match(change('add')(['The only row'])(empty), new RegExp(`DONE WHEN\\n${line}\\n\\n- \\[ \\] The only row\\n`));
  }
});

// ---- PR 2202 G2 M4: what somebody took off stays off (#1467) ----

const bare = NUMBERED.replace('<!-- programme-rows last=5 -->\n', '').replace(/\*\*\d\.\*\* /g, '');
const GOING = 'Row to go', edited = (github, edit) => { github.request('PATCH', `repos/${repository}/issues/30`, { body: edit(bodyOf(github)) }); github.pageEdits(github.issues.get(30)); };
const opened = body => body.replace(/- \[x\] ((?:\*\*\d\.\*\* )?Delta row)/, '- [ ] $1');
const without = body => body.replace(/- \[ \] (?:\*\*\d\.\*\* )?Row to go\n/, ''), ticking = body => body.replace(/- \[ \] ((?:\*\*\d\.\*\* )?Row to go)/, '- [x] $1');

// A person's edit lands between a pass's read and its write. An older page of the edit list had the tick, or the row, off too, so the pass
// read the edit as made from that one, as no change, and put the tick or the row back. But the edit holds words, or a drawn block, that
// only newer pages had. The page has a drawing since, only the row added since, or no drawing at all. Red on 60bf69c.
test('PR 2202 G2 M4: an untick or a removed row that lands under the sweep\'s write stays, and a row ticked there is on the page once', () => {
  const { replacePage } = require(path.join(SCRIPTS, 'programme-page-write.cjs'));
  for (const [kind, start] of [['numbered', NUMBERED], ['first numbers', bare]]) for (const since of ['drawn', 'not drawn', 'no drawing']) {
    for (const [name, hand] of [['untick', opened], ['removed row', without], ['ticked row', ticking]]) {
      const at = `${kind}, ${since}, ${name}`, github = pages({ 30: since === 'no drawing' ? start : `${start}\n${STAMP}` });
      for (const args of [{ tick: ['Delta'] }, { add: [GOING] }]) assert.equal(replay(github, 'A', { A: rowCommand(github, args) }).A.error, null, at);
      if (since === 'drawn') assert.equal(replay(github, 'S', { S: drawing(github, 2) }).S.result.outcome, 'DONE', at);
      const before = bodyOf(github), next = since === 'no drawing' ? `${before}\n${STAMP}` : before.replace(/stamp \d/, 'stamp 3');
      let left = null, busy = false;
      github.intercept(call => {
        if (busy || left || call.method !== 'PATCH') return null;
        busy = true; edited(github, hand); left = bodyOf(github); busy = false;
        return null;
      });
      replacePage({ transport: github, repository, issue: 30, before, next, pause: () => {}, stops: new Set() });
      assert.notEqual(left, before, `${at}: the edit changes the page`);
      assert.deepEqual(numbers(bodyOf(github)), numbers(left), at);
    }
  }
});

// An untick and a new row in one edit, with nothing drawn since the tick, reads the same as a new row on a page from before the tick: the
// tick is kept, since a row too many or still ticked never hides a finished change, and the pass names the row. Red on 60bf69c: no name.
test('PR 2202 G2 M4: a pass that cannot tell an untick from a stale page names the row it kept', () => {
  const { replacePage } = require(path.join(SCRIPTS, 'programme-page-write.cjs')), github = pages({ 30: `${NUMBERED}\n${STAMP}` });
  assert.equal(replay(github, 'A', { A: rowCommand(github, { tick: ['Delta'] }) }).A.error, null);
  const before = bodyOf(github);
  let busy = false;
  github.intercept(call => {
    if (busy || call.method !== 'PATCH' || bodyOf(github) !== before) return null;
    busy = true; edited(github, body => change('add')([GOING])(opened(body))); busy = false;
    return null;
  });
  const said = replacePage({ transport: github, repository, issue: 30, before, next: before.replace('stamp 1', 'stamp 2'), pause: () => {}, stops: new Set() });
  assert.deepEqual(ticks(bodyOf(github)).slice(3), ['x Delta row', `  ${GOING}`]);
  assert.equal(said.outcome, 'UNKNOWN');
  assert.match(said.detail, /Kept, though that edit may have taken it off: "- \[x\] Delta row"\./);
});

// One `--untick` command and one pass, the command whole between the pass's last read and its write: it said DONE and the row was ticked.
// Red on 60bf69c.
test('PR 2202 G2 M4: an untick command that said DONE under a sweep leaves the row open', () => {
  for (const [kind, start] of [['numbered', NUMBERED], ['first numbers', bare]]) {
    const github = pages({ 30: `${start}\n${STAMP}` });
    edited(github, body => body.replace(/- \[ \] ((?:\*\*\d\.\*\* )?Delta row)/, '- [x] $1'));
    edited(github, body => body.replace('stamp 1', 'stamp 2'));
    const run = replay(github, 'SSAAAAAAAAAAAAAAAASSSSSSS', { A: rowCommand(github, { untick: ['Delta'] }), S: drawing(github, 3) });
    assert.equal(run.A.result?.outcome, 'DONE', kind);
    assert.ok(ticks(bodyOf(github)).includes('  Delta row'), `${kind}: ${JSON.stringify(ticks(bodyOf(github)))}`);
  }
});

// The same from the other side: a pass draws a page from before an untick or a removed row, and a row command writes over that drawing. The
// command read the drawing as somebody ticking the row, or putting it back, and did that again. A pass changes no row. Red on main, 60bf69c
// and d1dc01d.
test('PR 2202 G2 M4: a row command that writes over a stale drawing does not tick an unticked row or bring a removed one back', () => {
  for (const [kind, start] of [['numbered', NUMBERED], ['first numbers', bare]]) for (const [name, hand, stamp, off] of [
    ['untick', opened, 2, true],
    ['untick of a row ticked from the first', body => body.replace(/- \[x\] ((?:\*\*\d\.\*\* )?Alpha row)/, '- [ ] $1'), 2, true],
    ['removed row', without, 2, true],
    ['older page put back by hand', opened, 1, false],
    ['both taken off by another drawing', () => `${start}\n${STAMP}`.replace('stamp 1', 'stamp 3'), 2, false],
  ]) {
    const at = `${kind}, ${name}`, github = pages({ 30: `${start}\n${STAMP}` });
    edited(github, body => change('add')([GOING])(body).replace(/- \[ \] ((?:\*\*\d\.\*\* )?Delta row)/, '- [x] $1'));
    // A page put back by hand has an older drawing and does what it says, and what only another drawing took off goes on again.
    const stale = bodyOf(github).replace('stamp 1', `stamp ${stamp}`);
    edited(github, hand);
    const under = bodyOf(github), want = [...ticks(off ? under : stale), '  A new row'].sort();
    let busy = false, landed = false;
    github.intercept(call => {
      if (busy || call.method !== 'PATCH' || bodyOf(github) !== under) return null;
      busy = landed = true; edited(github, () => stale); busy = false;
      return null;
    });
    replay(github, 'B', { B: rowCommand(github, { add: ['A new row'] }) });
    assert.ok(landed, `${at}: the command wrote over the drawing`);
    assert.deepEqual(ticks(bodyOf(github)).sort(), want, at);
  }
});

// Words an older page had too prove nothing: B puts its own row back from a page it read before A's rows were there again, and that page
// had no row of A's to take off. Seed 651 of the review's race probe. Guards the rule of M4.
test('PR 2202 G2 M4: a command putting its own row back from a stale page takes no finished row off', () => {
  const github = pages({ 30: racePage([1, 2, 4, 5, 7]) }), [one, two] = ['Quick fox ruby thing 00', 'Quick fox azure thing 01'];
  const run = replay(github, 'SSABSBABAASBBAAAAASSAAASSBASASBBASSSBBSBBBB', { A: rowCommand(github, { add: [one, two] }), B: rowCommand(github, { add: ['Lazy dog ruby thing 10'] }), S: pass(github) });
  assert.equal(run.A.result?.outcome, 'DONE', 'the order still reaches the case');
  assert.deepEqual([one, two].map(text => numberOf(github, text)[0]), run.A.result.numbers);
});
