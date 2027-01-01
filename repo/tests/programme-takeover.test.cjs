'use strict';

// One controller takeover through the command line, against the in-memory GitHub: the stop proof, the
// record, the claim and every refusal. The table at the end drives each state of the parent as each
// role. Every refusal before the record is checked to write nothing anywhere.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { formatTakeover } = require('../../skills/github-program-reconciler/scripts/programme-takeover.cjs');
const { state, FakeGitHub, fixture, wroteNothing, REPO, STORE_PATH, PARENT_FILE, PREFIX, MINUTE, controller, NEW, WORDS, PAGE, POSTS, READS_RECORD, CLAIMS } = require('./programme-takeover-fixture.cjs');

test('1 an unheld parent does not move without a record; a takeover appoints with one', () => {
  const fx = fixture({ held: false });
  const before = fx.fence();
  assert.deepEqual([before.epoch, before.holder_session], [0, null]);
  // The command that once claimed an unheld parent with no record at all.
  const old = fx.run(['claim', '--parent', '--session', NEW, '--controller', '--json']);
  assert.deepEqual(fx.fence(), before, 'the epoch does not move without a record');
  assert.equal(old.error?.code, 'USAGE');
  wroteNothing(fx, old, 'the old claim');
  const { result, error } = fx.takeover();
  assert.equal(error, null, error?.message);
  assert.deepEqual([fx.fence().epoch, fx.fence().holder_session], [1, NEW]);
  assert.match(fx.records()[0].body, /; epoch 0 to 1, appointment; no previous writer holds the parent; next: /);
  assert.deepEqual({ ...fx.parentDoc().private, queue_numbers: undefined }, { queue_numbers: undefined, takeovers: [{ comment_id: result.record.comment_id, from_epoch: 0, at: fx.parentDoc().private.takeovers[0].at, step_list: 2, steps: {} }] }, 'nobody is retired by an appointment');
});

test('P6 a takeover of a parent that setup held is an appointment: no stop proof, and toolkit-setup is never retired', () => {
  const fx = fixture({ holder: { session: 'toolkit-setup', prefix: PREFIX } });
  assert.deepEqual([fx.fence().epoch, fx.fence().holder_session], [1, 'toolkit-setup']);
  const { result, error } = fx.takeover();
  assert.equal(error, null, error?.message);
  assert.deepEqual([fx.fence().epoch, fx.fence().holder_session, fx.fence().holder_prefix], [2, NEW, PREFIX]);
  assert.equal(result.stop, null, 'an appointment reads no stop proof');
  assert.match(fx.records()[0].body, /; epoch 1 to 2, appointment; setup held the parent; no controller had; next: /);
  assert.deepEqual({ ...fx.parentDoc().private, queue_numbers: undefined }, { queue_numbers: undefined, takeovers: [{ comment_id: result.record.comment_id, from_epoch: 1, at: fx.parentDoc().private.takeovers[0].at, step_list: 2, steps: {} }] }, 'toolkit-setup is never in retired_holders');
});

test('P7 a parent a controller holds keeps its stop proof: a write just now refuses the takeover, and setup is no excuse', () => {
  const fx = fixture();
  fx.oldWrites();
  const { error } = fx.takeover();
  assert.ok(error, 'a controller who wrote just now has not stopped');
  assert.deepEqual([fx.fence().epoch, fx.fence().holder_session], [1, controller.session]);
  assert.equal(fx.records().length, 0, 'no record without a stop');
});

test('P8 after the appointment the new controller writes its first child and runs its first holder order; toolkit-setup is never retired', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'programme-takeover-'));
  try {
    const fx = fixture({ holder: { session: 'toolkit-setup', prefix: PREFIX } });
    const took = fx.takeover();
    assert.equal(took.error, null, took.error?.message);
    const early = fx.run(['assign', '--issue', '423', '--role', 'G1', '--assignment', 'g1-a1', '--controller', '--session', NEW]);
    assert.equal(early.error?.code, 'TAKEOVER_OPEN', 'the first build waits for the steps of the first appointment too');
    const settled = fx.run(['takeover-steps', '--done', 'gates,orientation,findings,sweep,shards,memory,table,scheduled,land', '--reason', 'a new programme', '--controller', '--session', NEW]);
    assert.equal(settled.error, null, settled.error?.message);
    const assigned = fx.run(['assign', '--issue', '423', '--role', 'G1', '--assignment', 'g1-a1', '--controller', '--session', NEW]);
    assert.equal(assigned.error, null, assigned.error?.message);
    const order = path.join(dir, 'order.json');
    fs.writeFileSync(order, JSON.stringify({ schema: 'toolkit.programme-holder-order.v1', order_id: 'p8-order-1', parent_issue: 421, holder_session: NEW, epoch: 2,
      expires_at: new Date(fx.github.clock + 60 * MINUTE).toISOString(), record: 'P8 test', ops: [{ command: 'update', issue: 423, patch: { next_action: 'Run the sandbox drill' } }] }));
    const run = fx.run(['run-order', '--order', order, '--session', NEW, '--json'], { orderClock: () => fx.github.clock });
    assert.equal(run.error, null, run.error?.message);
    assert.deepEqual(run.result.results.map(entry => entry.outcome), ['WRITTEN'], 'the new controller order writes');
    assert.equal(fx.other().read('child', 423).doc.next_action, 'Run the sandbox drill');
    assert.ok(!(fx.parentDoc().private.retired_holders || []).includes('toolkit-setup'), 'toolkit-setup is never in retired_holders');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('I1 no other command moves the parent epoch', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'programme-takeover-'));
  try {
    const patch = value => { const file = path.join(dir, 'patch.json'); fs.writeFileSync(file, JSON.stringify(value)); return file; };
    for (const [held, argv] of [
      [true, ['update-parent', '--patch', patch({ fence: { epoch: 9, holder_session: NEW } })]], [true, ['reconcile', '--apply']], [true, ['refresh']],
      [false, ['reconcile', '--apply']], [false, ['refresh']], [false, ['claim', '--parent']], [true, ['claim', '--issue', '423', '--lane', '--takeover']], [true, ['claim', '--parent', '--takeover']],
    ]) {
      for (const session of [controller.session, NEW]) {
        const fx = fixture({ held });
        const before = fx.fence();
        fx.run(argv[0] === 'refresh' ? argv : [...argv, '--session', session, '--controller']);
        assert.deepEqual(fx.fence(), before, `${argv.join(' ')} as ${session}`);
      }
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('3 a quiet held parent: one record, then one claim, both read back', () => {
  const fx = fixture();
  fx.github.addComment(421, { body: `An older decision\n---\n${PREFIX}090 OWNER-DECISION: go` });
  fx.wait(60);
  const { result, error, calls } = fx.takeover();
  assert.equal(error, null, error?.message);
  const writes = fx.writes(calls);
  assert.deepEqual(writes.map(call => [POSTS(call), CLAIMS(call)]), [[true, false], [false, true]], 'the record, then the claim, and nothing else');
  const posted = calls.indexOf(writes[0]);
  const claimed = calls.indexOf(writes[1]);
  assert.ok(calls.findIndex((call, at) => at > posted && READS_RECORD(call)) < claimed, 'the record is read back before the claim');
  assert.ok(calls.some((call, at) => at > claimed && call.method === 'GET' && call.path.includes('/parent-421.json?ref=')), 'the claim is read back');
  assert.deepEqual([fx.fence().epoch, fx.fence().holder_session, fx.fence().holder_prefix], [2, NEW, PREFIX]);
  const { queue_numbers: numbers, ...stored } = fx.parentDoc().private;
  assert.deepEqual(stored, { retired_holders: [controller.session], takeovers: [{ comment_id: result.record.comment_id, from_epoch: 1, at: fx.parentDoc().private.takeovers[0].at, step_list: 2, steps: {} }] });
  assert.deepEqual(Object.keys(numbers), ['423'], 'a takeover keeps the record of who was placed');
  const [record] = fx.records();
  assert.equal(record.body, `${PREFIX}091 TAKEOVER: controller ${NEW} on test harness (host evidence read); Toolkit main ${'1'.repeat(40)}; CONTROLLER.md blob ${'2'.repeat(40)}; epoch 1 to 2;`
    + ` old writer stopped: its last own write is comment ${result.stop.last_write.key} at ${result.stop.last_write.at}, 10 minutes or more before this record; next: read the repository map.`);
  assert.deepEqual([result.schema, result.mode, result.record.record_id, result.record.comment_id, result.record.author, result.parent.epoch, result.parent.taken_from],
    ['toolkit.takeover.v1', 'apply', `${PREFIX}091`, record.id, 'owner', 2, 1]);
  assert.match(result.done_line, new RegExp(`^Takeover claimed, not done yet: ${NEW} holds #421 at epoch 2 \\(was 1\\); record ${PREFIX}091 https://github\\.com/acme/app/issues/421#issuecomment-${record.id}; Toolkit main 1111111, Controller blob 2222222; .*next: read the repository map\\.$`));
  assert.match(result.claim.commit, /^c\d+$/);
  // The replaced controller is refused from here on; the new one writes.
  assert.throws(() => fx.oldWrites(), { code: 'STALE_WRITER' });
  assert.equal(fx.run(['show', '--parent', '--json']).result.document.fence.epoch, 2);
});

test('3b the dry run writes nothing, needs no --controller, and prints the record a takeover would post', () => {
  const fx = fixture();
  const dry = fx.dry();
  assert.equal(dry.error, null, dry.error?.message);
  wroteNothing(fx, dry, 'the dry run');
  assert.equal(dry.result.ready, true);
  assert.deepEqual([dry.result.governance.state, dry.result.account.login, dry.result.account.permission, dry.result.parent.epoch, dry.result.parent.next_epoch, dry.result.stop.proven, dry.result.holds],
    ['ENABLED', 'owner', 'push', 1, 2, true, []]);
  assert.equal(dry.result.stop.last_write.source, 'state commits');
  const line = dry.result.record.line;
  assert.equal(fx.takeover().result.record.line, line, 'the apply posts the line the dry run printed');
  // Its text form says the same, with nothing in it addressed to another session.
  const text = fixture().run(['takeover', '--session', NEW, ...WORDS]);
  assert.match(text.result, /^Takeover dry run of acme\/app \(default branch main\): ready\. Nothing was written\.\nGovernance: ENABLED\n/);
  assert.match(text.result, /Stop: proven \(quiet for 10 minutes\)/);
});

test('4 a sweep writing the parent between the record and the claim: the claim lands', () => {
  for (const [label, when] of [['after the record is posted', READS_RECORD], ['just before the claim', CLAIMS]]) {
    const fx = fixture();
    fx.before(when, () => fx.sweepWrites());
    const { result, error } = fx.takeover();
    assert.equal(error, null, `${label}: ${error?.message}`);
    assert.deepEqual([fx.fence().epoch, fx.fence().holder_session], [2, NEW], label);
    assert.ok(fx.parentDoc().private.sweep_note, `${label}: the sweep's own change is kept`);
    assert.equal(fx.records().length, 1, `${label}: one record`);
    assert.equal(result.record.resumed, false);
  }
  // A sweep that writes before every one of the first five claims: each is a conflict, read again.
  const fx = fixture();
  let writes = 0;
  fx.github.intercept(call => { if (CLAIMS(call) && call.body.message.endsWith('revision 1') === false && !call.body.message.endsWith(state.REFRESH_MARK) && writes < 5) { writes += 1; fx.sweepWrites(); } return undefined; });
  const busy = fx.takeover();
  assert.equal(busy.error, null, busy.error?.message);
  assert.deepEqual([writes, fx.fence().epoch], [5, 2]);
});

test('5 the stop proof: 10 minutes from the old controller\'s last write, and nothing after the record', () => {
  const last = fx => fx.github.commitRows.at(-1).date;
  for (const [seconds, ok] of [[599, false], [600, true]]) {
    const fx = fixture();
    fx.oldWrites();
    const at = Date.parse(last(fx));
    fx.github.clock = at + seconds * 1000;
    const dry = fx.dry();
    assert.equal(dry.result.stop.proven, ok, `${seconds} s: the dry run says so`);
    assert.equal(dry.result.ready, ok);
    assert.equal(dry.result.stop.quiet_at, new Date(at + 10 * MINUTE).toISOString().replace('.000Z', 'Z'));
    const run = fx.takeover();
    if (ok) { assert.equal(run.error, null, run.error?.message); assert.equal(fx.fence().epoch, 2); continue; }
    assert.equal(run.error?.code, 'OLD_WRITER_ACTIVE');
    assert.match(run.error.message, new RegExp(`It will be at ${dry.result.stop.quiet_at}\\.`), 'the refusal names the time');
    wroteNothing(fx, run, '599 s');
    assert.equal(fx.fence().epoch, 1);
  }
  // Reads taken before the old controller's last write never carry the claim: it writes between them
  // and the record, right after the record, or right before the claim.
  for (const [label, when] of [['before the record', POSTS], ['after the record', READS_RECORD], ['before the claim', CLAIMS]]) {
    for (const [source, write] of [['state commit', fx => fx.oldWrites()], ['comment', fx => fx.github.addComment(421, { body: 'Still here' })], ['merge', fx => fx.github.addMerge()]]) {
      // Only a parent write is a conflict at the moment of the claim itself.
      if (when === CLAIMS && source !== 'state commit') continue;
      const fx = fixture();
      fx.before(when, () => write(fx));
      const run = fx.takeover();
      const name = `${source} ${label}`;
      assert.equal(run.error?.code, 'OLD_WRITER_ACTIVE', `${name}: ${run.error?.message}`);
      assert.match(run.error.message, /is marked NOT USED\.$/, name);
      assert.deepEqual([fx.fence().epoch, fx.fence().holder_session], [1, controller.session], `${name}: no claim`);
      assert.deepEqual(fx.records().map(record => record.body.startsWith('NOT USED: INT-TK421-')), [true], name);
    }
  }
  // The record's own GitHub time counts, not the time the reads began.
  const fx = fixture();
  fx.oldWrites();
  fx.github.clock = Date.parse(last(fx)) + 10 * MINUTE;
  fx.before(POSTS, () => { fx.github.clock -= 5000; });
  assert.equal(fx.takeover().error?.code, 'OLD_WRITER_ACTIVE');
  assert.match(fx.records()[0].body, /^NOT USED: /);
  assert.equal(fx.fence().epoch, 1);
});

const archive = `<!-- programme-page-archive key=graph-completed-1 -->\n# Programme graph: COMPLETED\n`;
// Each source alone, one minute old: [label, what happens, whether it counts as the old controller's].
const ACTIVITY = [
  ['a parent state commit', fx => fx.oldWrites(), true],
  ['a task state commit', fx => fx.commit('issue-423.json', 'programme state: issue-423 revision 4'), true],
  ['a pass commit of the controller', fx => fx.commit('issue-423.json', 'programme state: pass: issue-423 r4 [skip ci]'), true],
  ['a queued holder order', fx => fx.commit('orders/pending/x.json', 'programme order: pending x'), true],
  ['a commit it does not know', fx => fx.commit('issue-423.json', 'fixed by hand (refresh)'), true],
  ['a comment on the parent', fx => fx.github.addComment(421, { body: 'Checkpoint' }), true],
  ['the old controller\'s own takeover record', fx => fx.github.addComment(421, { body: `${PREFIX}050 TAKEOVER: controller ${controller.session} on x; Toolkit main ${'a'.repeat(40)}; CONTROLLER.md blob ${'b'.repeat(40)}; epoch 1 to 2; y` }), true],
  ['a merge to the default branch', fx => fx.github.addMerge(), true],
  ['a refresh commit', fx => fx.sweepWrites(), false],
  ['a refresh pass commit', fx => fx.commit('issue-423.json', `programme state: pass: issue-423 r4 [skip ci]${state.REFRESH_MARK}`), false],
  ['a lease commit', fx => fx.commit('sweep-lease.json', 'programme sweep: take the lease'), false],
  ['a pass history commit', fx => fx.commit('sweep-history.json', 'programme sweep: pass history'), false],
  ['a journal', fx => fx.commit('journal/issue-423/g1--0123456789abcdef.json', 'programme journal: issue-423 g1--0123456789abcdef.json seq 2'), false],
  ['a handover file', fx => fx.commit('handover/issue-423.md', 'programme handover: issue-423.md'), false],
  ['a refresh pass commit carrying only the parent handover file', fx => fx.commit('handover/issue-421.md', `programme state: pass: handover/issue-421.md [skip ci]${state.REFRESH_MARK}`), false],
  ['a handover file saved with the store command', fx => fx.commit('handover/issue-423.md', 'evidence: the G1 handover'), false],
  ['the controller settings', fx => fx.commit('controller-settings.json', 'lanes: two'), false],
  ['a page copy', fx => fx.commit('page-copies/issue-423-x.md', 'programme page copy: issue-423 abc'), false],
  ['a cloud sweep\'s state commit, marked or not', fx => fx.commit('issue-423.json', 'programme state: issue-423 revision 4', 'governance-bot[bot]'), false],
  ['a hand commit by another account', fx => fx.commit('orders/pending/x.json', 'queue an order', 'someone-else'), true],
  ['a page archive comment', fx => fx.github.addComment(421, { body: archive }), false],
  ['a trace index comment', fx => fx.github.addComment(421, { body: 'Comment index\n---\n<!-- decision-trace-index -->\nx' }), false],
  ['a closing facts comment', fx => fx.github.addComment(421, { body: 'Closed\n\n<!-- toolkit-closing kind=facts -->' }), false],
  ['a parent repair note', fx => fx.github.addComment(421, { body: '<!-- toolkit-parent-repair:421:1 -->\nReopened' }), false],
  ['a comment that quotes a generated marker', fx => fx.github.addComment(421, { body: 'The sweep writes `<!-- decision-trace-index -->` on its own line, then `<!-- toolkit-closing kind=facts -->` and `<!-- toolkit-parent-repair:421:1 -->`.' }), true],
  ['a comment with a generated marker at the end of a line', fx => fx.github.addComment(421, { body: 'The sweep starts it with <!-- decision-trace-index -->\nand then the list' }), true],
  ['a comment with a directory of topics', fx => fx.github.addComment(421, { body: '<!-- decision-trace-index -->\n<!-- decision-trace-directory -->\n## Comment topics' }), false],
  ['another successor\'s record for this epoch', fx => fx.github.addComment(421, { body: `NOT USED: ${PREFIX}050 TAKEOVER: controller desk-controller-9 on x; Toolkit main ${'a'.repeat(40)}; CONTROLLER.md blob ${'b'.repeat(40)}; epoch 1 to 2; y` }), false],
  ['another account\'s comment', fx => fx.github.addComment(421, { body: 'Hello', login: 'someone-else' }), false],
  ['a comment on a task', fx => fx.github.addComment(423, { body: 'G1 report' }), false],
  ['a bot\'s merge', fx => fx.github.addMerge({ login: 'merge-bot[bot]' }), false],
  ['a merge to another branch', fx => fx.github.addMerge({ ref: 'refs/heads/feature' }), false],
];

test('6 each source alone trips the stop; a sweep\'s, a gate\'s or a bot\'s writes never do; an unread source is no proof', () => {
  assert.match(archive, PAGE);
  for (const [label, effect, counts] of ACTIVITY) {
    const fx = fixture();
    effect(fx);
    fx.wait(1);
    const run = fx.takeover();
    assert.equal(run.error?.code ?? null, counts ? 'OLD_WRITER_ACTIVE' : null, `${label}: ${run.error?.message}`);
    assert.equal(fx.fence().epoch, counts ? 1 : 2, label);
    if (counts) wroteNothing(fx, run, label);
  }
  const unread = { 'state commits': /acme\/state-store\/commits/, 'parent comments': /issues\/comments\?/, merges: /\/activity\?/ };
  for (const [name, route] of Object.entries(unread)) {
    for (const answer of [{ status: 403, json: { message: 'Resource not accessible' } }, { status: 200, json: { message: 'not a list' } }]) {
      const fx = fixture();
      fx.github.intercept(call => (route.test(call.path) ? answer : undefined));
      const run = fx.takeover();
      // The state commits are what names the account of a holder that left no record, so that is asked first.
      const code = name === 'state commits' ? 'ACCOUNT_UNREAD' : 'STOP_UNREADABLE';
      assert.equal(run.error?.code, code, name);
      assert.ok(run.error.message.includes(name), name);
      wroteNothing(fx, run, name);
      assert.deepEqual(fx.dry().result.holds.map(hold => hold.code), [code], name);
    }
    // Unread only after the record: no claim, and the record waits for the next run, which uses it.
    if (name === 'parent comments') continue;
    const fx = fixture();
    let record = false;
    let blocked = true;
    fx.github.intercept(call => { if (POSTS(call)) record = true; return record && blocked && route.test(call.path) ? { status: 502, json: {} } : undefined; });
    assert.equal(fx.takeover().error?.code, 'STOP_UNREADABLE', `${name} after the record`);
    assert.deepEqual([fx.fence().epoch, fx.records()[0].body.startsWith(PREFIX)], [1, true], `${name}: the record is kept`);
    blocked = false;
    assert.equal(fx.takeover().result?.record.resumed, true, `${name}: the next run uses it`);
    assert.equal(fx.records().length, 1);
  }
  // More refresh commits than one page: the old write behind them is still found.
  const fx = fixture();
  fx.oldWrites();
  for (let n = 0; n < 120; n += 1) fx.commit('issue-423.json', `programme state: pass: issue-423 r${n} [skip ci]${state.REFRESH_MARK}`);
  fx.wait(1);
  assert.equal(fx.takeover().error?.code, 'OLD_WRITER_ACTIVE');
  // Nothing found in every page read: proven only back to the oldest row read.
  for (const [minutes, code] of [[1, 'OLD_WRITER_ACTIVE'], [12, undefined]]) {
    const busy = fixture();
    // Its record names its account, as no state commit read does.
    assert.equal(busy.takeover([], { session: 'desk-controller-5' }).error, null);
    busy.wait(60);
    for (let n = 0; n < 320; n += 1) { busy.commit('sweep-lease.json', 'programme sweep: keep the lease'); busy.github.clock -= 900; }
    busy.wait(minutes);
    assert.equal(busy.takeover().error?.code, code, `${minutes} min after the oldest row read`);
  }
});

test('6 the state commits: a list with no commit at all, for a parent just read from there, is no proof', () => {
  for (const backend of ['store', 'branch']) {
    const fx = fixture({ backend });
    fx.oldWrites();
    fx.github.intercept(call => (/\/commits\?/.test(call.path) ? { status: 200, json: [] } : undefined));
    const run = fx.takeover();
    assert.equal(run.error?.code, 'ACCOUNT_UNREAD', backend);
    assert.match(run.error.message, /the state commits were not read \(GH_FAILED\)/);
    wroteNothing(fx, run, backend);
  }
});

test('5 GitHub\'s clock decides, whatever this computer\'s says', () => {
  for (const hours of [-5, 5]) {
    for (const [minutes, code] of [[9, 'OLD_WRITER_ACTIVE'], [11, undefined]]) {
      const fx = fixture();
      fx.oldWrites();
      fx.wait(minutes);
      const run = fx.takeover([], { deps: { now: () => new Date(fx.github.clock + hours * 60 * MINUTE).toISOString() } });
      assert.equal(run.error?.code, code, `computer ${hours} h off, ${minutes} min after the write`);
      if (code) wroteNothing(fx, run, 'not quiet');
    }
  }
});

test('6b every state commit of a real refresh pass is marked, and none of a controller pass is', () => {
  const states = fx => fx.github.commitRows.filter(row => /^programme[ -]state: /.test(row.message)).map(row => row.message);
  const swept = fixture();
  const before = states(swept).length;
  assert.equal(swept.run(['refresh', '--json']).error, null);
  const marked = states(swept).slice(before);
  assert.ok(marked.some(message => message.startsWith('programme state: pass: ')) && marked.some(message => / revision [0-9]+ [(]refresh[)]$/.test(message)), marked.join(' | '));
  assert.deepEqual(marked.filter(message => !message.endsWith(state.REFRESH_MARK)), []);
  swept.wait(1);
  assert.equal(swept.takeover().error, null, 'a pass a minute ago holds nothing');
  const own = fixture();
  const from = states(own).length;
  assert.equal(own.run(['reconcile', '--apply', '--session', controller.session, '--controller', '--json']).error, null);
  const plain = states(own).slice(from);
  assert.ok(plain.length > 1);
  assert.deepEqual(plain.filter(message => message.endsWith(state.REFRESH_MARK)), []);
  own.wait(1);
  assert.equal(own.takeover().error?.code, 'OLD_WRITER_ACTIVE', 'a controller pass a minute ago does');
});

test('7 the owner\'s words: quoted in the record, instead of the 10 minutes, never instead of the second read', () => {
  const words = ['--owner-stop', 'the old "desk" chat is closed'];
  const fx = fixture();
  fx.oldWrites();
  assert.equal(fx.takeover().error?.code, 'OLD_WRITER_ACTIVE');
  const { result, error } = fx.takeover(words);
  assert.equal(error, null, error?.message);
  assert.equal(fx.fence().epoch, 2);
  assert.match(fx.records().at(-1).body, /old writer stopped: the owner said "the old 'desk' chat is closed"; its last own write is state commit [0-9a-f]{7} at \S+; next: /);
  assert.equal(result.stop.by, 'owner');
  // The old controller writing after the record still refuses.
  const again = fixture();
  again.before(READS_RECORD, () => again.oldWrites());
  assert.equal(again.takeover(words).error?.code, 'OLD_WRITER_ACTIVE');
  assert.equal(again.fence().epoch, 1);
  assert.match(again.records()[0].body, /^NOT USED: /);
  // A source no read reaches is carried by the owner's words and named in the record; one that stops answering is not.
  const closed = fixture();
  closed.github.intercept(call => (/\/activity\?/.test(call.path) ? { status: 403, json: {} } : undefined));
  assert.equal(closed.takeover(words).error, null);
  assert.match(closed.records()[0].body, /; not read: merges; next: /);
  const lost = fixture();
  let posted = false;
  lost.github.intercept(call => { if (POSTS(call)) posted = true; return posted && /\/activity\?/.test(call.path) ? { status: 403, json: {} } : undefined; });
  assert.equal(lost.takeover(words).error?.code, 'STOP_UNREADABLE');
  assert.equal(lost.fence().epoch, 1);
  for (const empty of ['', '   ', '...']) {
    const none = fixture();
    const run = none.takeover(['--owner-stop', empty]);
    assert.equal(run.error?.code, 'USAGE', JSON.stringify(empty));
    assert.equal(run.calls.length, 0, 'refused before anything is read');
  }
});

test('7 the owner\'s words: what they do and do not carry', () => {
  const words = ['--owner-stop', 'it is closed'];
  // A run that stopped right after its record: { the record, what the next run did }.
  const crashed = (first, between, second) => {
    const fx = fixture();
    let dead = true;
    fx.github.intercept(call => { if (dead && READS_RECORD(call)) throw Object.assign(new Error('killed'), { killed: true }); return undefined; });
    assert.throws(() => fx.takeover(first), { killed: true });
    dead = false;
    between(fx);
    const run = fx.takeover(second);
    assert.equal(run.error, null, run.error?.message);
    return { resumed: run.result.record.resumed, records: fx.records().map(record => record.body.startsWith('NOT USED: ')) };
  };
  // With the same words and nothing since, the record is used; one older than the old controller's last
  // write, or one that does not quote these words, never is.
  assert.deepEqual(crashed(words, () => {}, words), { resumed: true, records: [false] });
  assert.deepEqual(crashed(words, fx => fx.oldWrites(), words), { resumed: false, records: [true, false] }, 'the old controller wrote after the record');
  assert.deepEqual(crashed([], fx => fx.wait(1), words), { resumed: false, records: [true, false] }, 'a record with no words in it');
  assert.deepEqual(crashed(['--owner-stop', 'another sentence'], fx => fx.wait(1), words), { resumed: false, records: [true, false] }, 'other words');
  // A source the first read did not reach and the second did: only what came after the record counts.
  for (const [label, effect, code] of [['an old merge', () => {}, undefined], ['a merge after the record', fx => fx.github.addMerge(), 'OLD_WRITER_ACTIVE']]) {
    const fx = fixture();
    fx.github.addMerge();
    fx.wait(1);
    let posted = false;
    fx.github.intercept(call => {
      if (POSTS(call)) posted = true;
      else if (posted && READS_RECORD(call)) effect(fx);
      return !posted && /\/activity\?/.test(call.path) ? { status: 403, json: {} } : undefined;
    });
    const run = fx.takeover(words);
    assert.equal(run.error?.code, code, `${label}: ${run.error?.message}`);
    assert.equal(fx.fence().epoch, code ? 1 : 2, label);
  }
});

test('8 the number: only an earlier person\'s comment takes it, and a renumbered record is read back', () => {
  // A later comment with the same number is not a clash: the record keeps it.
  const later = fixture();
  later.before(READS_RECORD, () => later.github.addComment(423, { body: `${PREFIX}001 OWNER-DECISION: later` }));
  const kept = later.takeover();
  assert.deepEqual([kept.error, kept.result?.record.record_id, kept.result?.record.renumbered_from], [null, `${PREFIX}001`, undefined]);
  // An older generated index edited to list the record is not one either.
  const listed = fixture();
  const index = listed.github.addComment(423, { body: '<!-- decision-trace-index -->\n## Comment trace for #423' });
  listed.before(READS_RECORD, () => { listed.github.comments.get(index).body += `\n${PREFIX}001`; });
  assert.equal(listed.takeover().result?.record.record_id, `${PREFIX}001`);
  // The number was taken: the record is edited and read back before the claim.
  const clash = change => {
    const fx = fixture();
    fx.before(POSTS, () => fx.github.addComment(423, { body: `${PREFIX}001 OWNER-DECISION: first` }));
    change(fx);
    return { fx, run: fx.takeover() };
  };
  const changed = clash(fx => {
    let edited = false;
    fx.github.intercept(call => {
      if (call.method === 'PATCH') edited = true;
      else if (edited && READS_RECORD(call)) { edited = false; fx.records()[0].body += ' edited'; }
      return undefined;
    });
  });
  assert.equal(changed.run.error?.code, 'TAKEOVER_UNVERIFIED', changed.run.error?.message);
  assert.deepEqual([changed.fx.fence().epoch, changed.fx.writes(changed.run.calls).filter(CLAIMS).length], [1, 0]);
  assert.match(changed.fx.records()[0].body, /^NOT USED: INT-TK421-002 TAKEOVER: .* edited$/, 'marked as it stands, under its own number');
  // GitHub refuses the edit: no claim under a number another comment has.
  const shut = clash(fx => fx.github.intercept(call => (call.method === 'PATCH' ? { status: 403, json: {} } : undefined)));
  assert.equal(shut.run.error?.code, 'TAKEOVER_UNVERIFIED');
  assert.match(shut.run.error.message, /could not be changed \(HTTP 403\)\. No claim was made\. .*could not be marked NOT USED\. Controller: run takeover --apply again; mark it by hand only if you will not\.$/);
  assert.equal(shut.fx.fence().epoch, 1);
});

test('9 a record is marked only for what it can never carry, and marked whole', () => {
  // One failed read of it is no reason.
  const fx = fixture();
  fx.github.intercept(call => (READS_RECORD(call) && !fx.once ? (fx.once = true, { status: 502, json: {} }) : undefined));
  const run = fx.takeover();
  assert.equal(run.error?.code, 'TAKEOVER_UNVERIFIED');
  assert.match(run.error.message, /could not be read \(HTTP 502\)\. No claim was made\.$/);
  assert.ok(fx.records()[0].body.startsWith(PREFIX), 'not marked');
  assert.equal(fx.takeover().result?.record.resumed, true, 'the next run uses it');
  // A record posted by hand in the exact form, with lines under it, is never resumed and keeps them when it is marked.
  const hand = fixture();
  const id = hand.github.addComment(421, { body: `${PREFIX}090 TAKEOVER: controller ${NEW} on x harness; Toolkit main ${'a'.repeat(40)}; CONTROLLER.md blob ${'b'.repeat(40)}; epoch 1 to 2; old writer stopped: said so; next: go on.\n\nKept lines` });
  hand.wait(1);
  const past = hand.takeover();
  assert.deepEqual([past.error, past.result?.record.resumed], [null, false], past.error?.message);
  assert.match(hand.github.comments.get(id).body, /^NOT USED: INT-TK421-090 TAKEOVER: [^\n]+\n\nKept lines$/);
});

test('8 a number another comment took first: the record moves to the next free one before the claim', () => {
  // The record number is read straight before posting, and a comment lands in between, on a task.
  const fx = fixture();
  fx.github.addComment(421, { body: `${PREFIX}1310 GATE-RECORD: earlier` });
  fx.wait(60);
  fx.before(POSTS, () => fx.github.addComment(423, { body: `${PREFIX}1311 OWNER-DECISION: the assistant's, eight seconds earlier` }));
  const run = fx.takeover();
  assert.equal(run.error, null, run.error?.message);
  assert.deepEqual([run.result.record.record_id, run.result.record.renumbered_from], [`${PREFIX}1312`, `${PREFIX}1311`]);
  assert.ok(fx.records()[0].body.startsWith(`${PREFIX}1312 TAKEOVER: `));
  assert.deepEqual(fx.writes(run.calls).map(call => call.method), ['POST', 'PATCH', 'PUT'], 'renumbered before the claim');
  assert.equal(fx.parentDoc().private.takeovers[0].comment_id, fx.records()[0].id);
  // 25 Nov as it was: the comment is on the parent, by the same account, after the reads began. It is a
  // write nothing shows the old controller did not make, so the takeover stops instead of claiming.
  const nov = fixture();
  nov.github.addComment(421, { body: `${PREFIX}1310 GATE-RECORD: earlier` });
  nov.wait(60);
  nov.before(POSTS, () => nov.github.addComment(421, { body: `${PREFIX}1311 OWNER-DECISION: the assistant's, eight seconds earlier` }));
  assert.equal(nov.takeover().error?.code, 'OLD_WRITER_ACTIVE');
  assert.deepEqual([nov.fence().epoch, nov.records()[0].body.split(' TAKEOVER')[0]], [1, `NOT USED: ${PREFIX}1312`]);
  nov.wait(11);
  assert.equal(nov.takeover().result?.record.record_id, `${PREFIX}1313`, 'ten minutes later it goes through under its own number');
  // GitHub's list lags the new record once: it is read again before the numbers are judged.
  const lag = fixture();
  let hidden = false;
  let stale = null;
  lag.before(POSTS, () => lag.github.addComment(423, { body: `${PREFIX}001 OWNER-DECISION: first` }));
  lag.github.intercept(call => {
    if (POSTS(call)) stale = [];
    if (stale && !hidden && call.path.includes('issues/comments?')) { hidden = true; return { status: 200, json: stale }; }
    return undefined;
  });
  assert.equal(lag.takeover().result?.record.record_id, `${PREFIX}002`);
  // A stranger's comment never picks or takes a number.
  const open = fixture();
  open.github.addComment(423, { body: `${PREFIX}99999 mine`, login: 'stranger', association: 'NONE' });
  assert.equal(open.takeover().result?.record.record_id, `${PREFIX}001`);
  // No record among the comments that were read, with older ones left unread: no number is guessed.
  const far = fixture();
  far.github.addComment(423, { body: `${PREFIX}007 an old record` });
  for (let n = 0; n < 1001; n += 1) far.github.addComment(423, { body: 'chat' });
  far.wait(11);
  const unknown = far.takeover();
  assert.equal(unknown.error?.code, 'RECORD_NUMBER_UNREADABLE');
  wroteNothing(far, unknown, 'no number');
});

// The first controller takeover in a repository with a long history (16 Dec 2026, live): setup had just
// drawn the parent, over 1,000 older comments were there, and the takeover refused because it could not
// tell "no record yet" from "record further back".
const SETUP = { session: 'toolkit-setup', prefix: PREFIX };
const turned = (fx, governance) => fx.github.putFile('.github/toolkit-programme.json', { governance }, `Set repository governance ${governance}`);
const chat = fx => { for (let n = 0; n < 1001; n += 1) fx.github.addComment(423, { body: 'chat' }); };

test('a fresh parent past 1,000 comments starts at 001: setup still holds it, and every comment in the repository was read', () => {
  const fx = fixture({ holder: SETUP });
  chat(fx);
  turned(fx, 'enabled');
  const dry = fx.dry();
  assert.deepEqual(dry.result?.holds, [], JSON.stringify(dry.result?.holds || dry.error?.message));
  assert.ok(dry.result.record.line.startsWith(`${PREFIX}001 TAKEOVER: `), dry.result.record.line);
  wroteNothing(fx, dry, 'the dry run');
  const run = fx.takeover();
  assert.equal(run.error, null, run.error?.message);
  assert.equal(run.result.record.record_id, `${PREFIX}001`);
  assert.deepEqual([fx.fence().epoch, fx.fence().holder_session], [2, NEW]);
  // Governance on, off and on again with no controller and no record in either time: still a first takeover.
  const again = fixture({ holder: SETUP });
  chat(again);
  for (const governance of ['enabled', 'disabled', 'enabled']) turned(again, governance);
  assert.equal(again.takeover().result?.record.record_id, `${PREFIX}001`);
});

test('a parent past 1,000 comments that may have an earlier record refuses and says what to do, and that way out works', () => {
  const refuses = (fx, why) => {
    const run = fx.takeover();
    assert.equal(run.error?.code, 'RECORD_NUMBER_UNREADABLE', why);
    wroteNothing(fx, run, why);
    const { result } = fx.dry();
    assert.deepEqual([result.ready, result.record, result.holds.map(entry => entry.code)], [false, null, ['RECORD_NUMBER_UNREADABLE']], why);
    return run.error.message;
  };
  // An earlier controller, its record further back than the comments read.
  const held = fixture();
  turned(held, 'enabled');
  held.github.addComment(423, { body: `${PREFIX}007 TAKEOVER: an earlier controller` });
  chat(held);
  held.wait(11);
  const message = refuses(held, 'a controller holds the parent');
  assert.match(message, /node "[^"]+[\\/]programme\.cjs" trace 421 /);
  assert.ok(message.includes(`"Newest record: ${PREFIX}<number>"`), message);
  assert.match(message, /If there is none, stop and report that to the owner/);
  held.github.addComment(421, { body: `Newest record: ${PREFIX}007` });
  held.wait(11);
  assert.equal(held.takeover().result?.record.record_id, `${PREFIX}008`, 'the way out it names works');
  // A parent no controller ever held, with a record anywhere in the repository's comments: its number is named,
  // and never given out again (PR 2138 G2 M2: each of these started at 001).
  const named = (why, records, { login, association } = {}, off = false) => {
    const fx = fixture({ holder: SETUP });
    if (off) turned(fx, 'enabled');
    for (const number of records) fx.github.addComment(421, { body: `${PREFIX}${number} OWNER-DECISION: earlier`, ...(login ? { login, association } : {}) });
    if (off) turned(fx, 'disabled');
    return { fx, why, top: `${PREFIX}${records.at(-1)}`, login };
  };
  const before = named('records from before the programme file', ['001', '002', '007']);
  chat(before.fx);
  turned(before.fx, 'enabled');
  const during = named('a record posted while the turn-on pull request was open', ['001']);
  chat(during.fx);
  turned(during.fx, 'enabled');
  const offOn = named('governance off and on again', ['007'], {}, true);
  chat(offOn.fx);
  turned(offOn.fx, 'enabled');
  const left = fixture({ holder: SETUP });
  chat(left);
  turned(left, 'enabled');
  left.github.addComment(421, { body: `${PREFIX}005 OWNER-DECISION: by an account since removed`, login: 'left', association: 'NONE' });
  // The same account with few comments, all of them read at once.
  const few = named('a record by an account that left, few comments', ['005'], { login: 'left', association: 'NONE' });
  for (const { fx, why, top, login } of [before, during, offOn, { fx: left, why: 'a record by an account that left', top: `${PREFIX}005`, login: 'left' }, few]) {
    const said = refuses(fx, why);
    assert.ok(said.includes(`comment "Newest record: ${top}" on #421, then run takeover again`), `${why}: ${said}`);
    if (login) assert.ok(said.includes(`by ${login}`), said);
    assert.ok(said.includes(`comment "No record yet: ${PREFIX}000" there instead`), said);
    fx.github.addComment(421, { body: `Newest record: ${top}` });
    assert.equal(fx.takeover().result?.record.record_id, `${PREFIX}${String(Number(top.slice(PREFIX.length)) + 1).padStart(3, '0')}`, `${why}: the way out works`);
  }
  // The comments could not be read to the end: refused, never guessed.
  const older = /issues\/comments\?.*&page=(\d+)$/;
  const cut = fixture({ holder: SETUP });
  chat(cut);
  cut.github.intercept(call => (Number(older.exec(call.path)?.[1]) > 10 ? { status: 502, json: { message: 'no' }, headers: {} } : undefined));
  const broken = cut.takeover();
  assert.equal(broken.error?.code, 'GH_FAILED');
  wroteNothing(cut, broken, 'an older page that could not be read');
  const endless = fixture({ holder: SETUP });
  const page = Array.from({ length: 100 }, (_, id) => ({ id: id + 1, body: 'chat', author_association: 'OWNER', user: { login: 'x' }, created_at: '2026-10-01T00:00:00Z', issue_url: 'https://api.github.com/repos/acme/app/issues/423' }));
  endless.github.intercept(call => (older.test(call.path) ? { status: 200, json: page, headers: {} } : undefined));
  assert.ok(refuses(endless, 'more comments than are read').includes(`If there is none, comment "No record yet: ${PREFIX}000"`));
  // Each trace of an earlier controller on the parent itself refuses, however far back the comments were read.
  for (const [why, change] of [
    ['a retired holder', doc => { doc.private.retired_holders = ['desk-controller-0']; }],
    ['an earlier takeover', doc => { doc.private.takeovers = [{ comment_id: 5, from_epoch: 0 }]; }],
    ['a later epoch', doc => { doc.fence.epoch = 3; }],
  ]) {
    const fx = fixture({ holder: SETUP });
    fx.other().mutate('parent', 421, { writer: SETUP, authorise: false, change: doc => { change(doc); return doc; } });
    chat(fx);
    turned(fx, 'enabled');
    refuses(fx, why);
  }
});

// PR 2138 G2 M3 (#1546 row 88): the read stopped at the newest page that named any record, so a comment quoting an
// old one gave out the number after the quote, and a number an account that left had used was never compared.
const RECORDS = ['001', '002', '003', '004', '005', '006', '007'];
const quoted = ({ records = RECORDS, by = {}, gap, quote = `As ${PREFIX}002 says, keep it.`, holder = SETUP }) => {
  const fx = fixture({ holder });
  for (const number of records) fx.github.addComment(421, { body: `${PREFIX}${number} OWNER-DECISION: earlier`, ...by });
  for (let n = 0; n < gap; n += 1) fx.github.addComment(423, { body: 'chat' });
  if (quote) fx.github.addComment(423, { body: quote });
  turned(fx, 'enabled');
  fx.wait(11);
  return fx;
};
const LEFT = { login: 'left', association: 'NONE' };

test('red-first (#1546 row 88): a newer comment that quotes an old record never brings a used number back', () => {
  for (const [why, holder] of [['a first takeover', SETUP], ['a later takeover', controller]]) {
    for (const gap of [99, 150, 900]) {
      const run = quoted({ gap, holder }).takeover();
      assert.equal(run.result?.record.record_id, `${PREFIX}008`, `${why}, ${gap} comments between: ${run.error?.message}`);
    }
  }
  // Further back than the newest 1,000 comments: the first takeover stops, names the highest record, and its way out works.
  const far = quoted({ gap: 1001 });
  const stopped = far.takeover();
  assert.equal(stopped.error?.code, 'RECORD_NUMBER_UNREADABLE');
  wroteNothing(far, stopped, 'a record above the number');
  assert.ok(stopped.error.message.includes(`already names record ${PREFIX}007`) && stopped.error.message.includes(`so ${PREFIX}003 could be a number used before`), stopped.error.message);
  far.github.addComment(421, { body: `Newest record: ${PREFIX}007` });
  // The answer holds however many comments follow it, a quote of an old record among them.
  chat(far);
  far.github.addComment(423, { body: `As ${PREFIX}002 says.` });
  assert.equal(far.takeover().result?.record.record_id, `${PREFIX}008`);
});

test('red-first (#1546 row 88): a number an account that left has used stops the first takeover, the very next one included', () => {
  for (const [why, records, quote] of [['higher than a member\'s quote', RECORDS, undefined], ['the very number it would use', ['003'], undefined]]) {
    const fx = quoted({ records, by: LEFT, gap: 5, quote });
    const run = fx.takeover();
    assert.equal(run.error?.code, 'RECORD_NUMBER_UNREADABLE', why);
    wroteNothing(fx, run, why);
    assert.ok(run.error.message.includes('by left'), run.error.message);
    const newest = `${PREFIX}${records.at(-1)}`;
    fx.github.addComment(421, { body: `Newest record: ${newest}` });
    assert.equal(fx.takeover().result?.record.record_id, `${PREFIX}${String(Number(records.at(-1)) + 1).padStart(3, '0')}`, why);
  }
});

test('the answer to a named number stands for the comments before it, from an account that can write here and on the parent only', () => {
  // A stranger's number that is no record: the answer names the real newest one, or that there is none.
  const stranger = { login: 'stranger', association: 'NONE' };
  for (const [answer, next] of [[`Newest record: ${PREFIX}002`, '003'], [`No record yet: ${PREFIX}000`, '001']]) {
    const fx = fixture({ holder: SETUP });
    fx.github.addComment(423, { body: `${PREFIX}999999999 mine`, ...stranger });
    assert.equal(fx.takeover().error?.code, 'RECORD_NUMBER_UNREADABLE');
    fx.github.addComment(421, { body: answer, ...stranger });
    assert.equal(fx.takeover().error?.code, 'RECORD_NUMBER_UNREADABLE', 'a stranger never answers');
    fx.github.addComment(423, { body: answer });
    assert.equal(fx.takeover().error?.code, 'RECORD_NUMBER_UNREADABLE', 'nor does a comment on another issue');
    fx.github.addComment(421, { body: `The message says: comment "${answer}" there.` });
    assert.equal(fx.takeover().error?.code, 'RECORD_NUMBER_UNREADABLE', 'nor one that only quotes it');
    fx.github.addComment(421, { body: answer });
    const { result } = fx.dry();
    assert.ok(result.record?.line.startsWith(`${PREFIX}${next} TAKEOVER: `), JSON.stringify(result.holds));
    // A number named after the answer is a new question.
    fx.github.addComment(423, { body: `${PREFIX}050 mine`, ...stranger });
    assert.equal(fx.takeover().error?.code, 'RECORD_NUMBER_UNREADABLE', 'a later number is asked about again');
  }
});

// PR 2306 G2 M1: GitHub serves no page past 300. Read live: page 299 names page 300 as next and last, page 300 is
// full and names only the page before it and the first, and page 301 answers HTTP 422.
test('red-first (#1546 row 88): GitHub\'s page 300 is never taken as the end of the comments', () => {
  const LIMIT = 300;
  const at = /issues\/comments\?.*&page=(\d+)$/;
  const row = (id, body) => ({ id, body, author_association: 'OWNER', user: { login: 'x' }, created_at: '2026-10-01T00:00:00Z', issue_url: `https://api.github.com/repos/${REPO}/issues/421` });
  // `pages` full pages of chat, the newest comment `first`, and `last` rows on the oldest page served.
  const listed = ({ pages, first = 'chat', last = 100 }) => {
    const fx = fixture({ holder: SETUP });
    fx.github.intercept(call => {
      const page = Number(at.exec(call.path)?.[1]);
      if (!page) return undefined;
      if (page > Math.min(pages, LIMIT)) return { status: 422, json: { message: 'In order to keep the API fast for everyone, pagination is limited for this resource.' }, headers: {} };
      const oldest = page === Math.min(pages, LIMIT);
      const to = (number, rel) => `<https://api.github.com/repositories/1/issues/comments?per_page=100&page=${number}>; rel="${rel}"`;
      const link = [...(page > 1 ? [to(page - 1, 'prev')] : []), ...(oldest ? [] : [to(page + 1, 'next'), to(Math.min(pages, LIMIT), 'last')]), ...(page > 1 ? [to(1, 'first')] : [])].join(', ');
      const json = Array.from({ length: oldest ? last : 100 }, (_, n) => row(1000000 - page * 100 - n, page === 1 && n === 0 ? first : 'chat'));
      return { status: 200, json, headers: { date: new Date(fx.github.clock).toUTCString(), link } };
    });
    return fx;
  };
  const quote = `As ${PREFIX}002 says, keep it.`;
  for (const [why, shape, said] of [
    ['no record among those read', { pages: 305 }, `^No ${PREFIX} record is among the newest 30000 comments of ${REPO}, and one may be further back`],
    ['a quote of an old record among them', { pages: 305, first: quote }, `^${PREFIX}002 is the highest record among the newest 30000 comments of ${REPO}, and a higher one may be further back`],
    ['page 300 not full', { pages: 305, last: 60 }, '^No .* among the newest 29960 comments of '],
  ]) {
    const fx = listed(shape);
    const run = fx.takeover();
    assert.equal(run.error?.code, 'RECORD_NUMBER_UNREADABLE', `${why}: ${run.result?.record.record_id}`);
    assert.match(run.error.message, new RegExp(said), why);
    wroteNothing(fx, run, why);
  }
  // The way out the message names works there, and a list that ends before page 300 was read to its end.
  for (const [why, shape, next] of [['the answer', { pages: 305, first: `Newest record: ${PREFIX}007` }, '008'], ['a list of 299 pages', { pages: 299 }, '001']]) {
    const { result, error } = listed(shape).dry();
    assert.ok(result?.record?.line.startsWith(`${PREFIX}${next} TAKEOVER: `), `${why}: ${error?.message || JSON.stringify(result.holds)}`);
  }
});

test('red-first (PR 2306 G2 L1): a near miss of the answer is refused, and the message says how exact it must be', () => {
  const answer = `Newest record: ${PREFIX}007`;
  for (const near of [`"${answer}"`, `**Newest record:** ${PREFIX}007`, `newest record: ${PREFIX}007`, ` ${answer}`, `Newest record: \`${PREFIX}007\``, `${answer} is the newest`, `${PREFIX}003 NOTE: the newest record\n---\n${answer}`]) {
    const fx = quoted({ gap: 5, quote: null });
    fx.github.addComment(423, { body: `${PREFIX}900 mine`, ...LEFT });
    fx.github.addComment(421, { body: near });
    const run = fx.takeover();
    assert.equal(run.error?.code, 'RECORD_NUMBER_UNREADABLE', near);
    assert.ok(run.error.message.includes('That comment is taken as the answer only when its whole first line is exactly the text between the quotes, with nothing before or after it on that line and no line above it, from an account that can write to acme/app.'), run.error.message);
    // The same line as the message asks for it is taken.
    fx.github.addComment(421, { body: answer });
    assert.equal(fx.takeover().result?.record.record_id, `${PREFIX}008`, near);
  }
});

// PR 2138 G2 L9 (#1546 row 91): GitHub may give a page fewer rows than asked for; only its Link header says it is the last.
test('red-first (#1546 row 91): a short page is not the last one while GitHub names a next page', () => {
  // The answer of one comments page, short of its last rows from page 2 on, with GitHub's Link header.
  const paged = fx => fx.github.intercept(call => {
    const at = /issues\/comments\?.*&page=(\d+)$/.exec(call.path);
    if (!at) return undefined;
    const answer = fx.github.route(call.method, call.path);
    const number = Number(at[1]);
    const more = fx.github.comments.size > number * 100;
    const link = [...(number > 1 ? ['<https://api.github.com/x?page=1>; rel="first"'] : []), ...(more ? [`<https://api.github.com/x?page=${number + 1}>; rel="next"`] : [])].join(', ');
    return { status: 200, json: number === 2 ? answer.json.slice(0, 60) : answer.json, headers: { date: new Date(fx.github.clock).toUTCString(), ...(link ? { link } : {}) } };
  });
  for (const [why, holder] of [['a first takeover', SETUP], ['a later takeover', controller]]) {
    const fx = quoted({ records: ['004'], gap: 350, quote: null, holder });
    paged(fx);
    const run = fx.takeover();
    assert.equal(run.result?.record.record_id, `${PREFIX}005`, `${why}: ${run.error?.message}`);
  }
  // A full page that GitHub names no next page for is the last: nothing further is asked for.
  const whole = fixture({ holder: SETUP });
  while (whole.github.comments.size < 200) whole.github.addComment(423, { body: 'chat' });
  paged(whole);
  whole.github.intercept(call => (/issues\/comments\?.*&page=3$/.test(call.path) ? { status: 422, json: { message: 'no such page' }, headers: {} } : undefined));
  const { result, error } = whole.dry();
  assert.ok(result?.record?.line.startsWith(`${PREFIX}001 TAKEOVER: `), error?.message || JSON.stringify(result.holds));
});

// The sibling of the last page read as the end: an empty page that names a next one has read nothing.
test('red-first (#1546 row 91): an empty page that names a next page is no proof of a stop, nor that no record exists', () => {
  const empty = { status: 200, json: [], headers: { link: '<https://api.github.com/x?page=2>; rel="next"' } };
  const held = fixture();
  held.github.intercept(call => (/\/activity\?/.test(call.path) ? empty : undefined));
  const stop = held.takeover();
  assert.equal(stop.error?.code, 'STOP_UNREADABLE');
  assert.ok(stop.error.message.includes('merges'), stop.error.message);
  wroteNothing(held, stop, 'merges');
  const first = fixture({ holder: SETUP });
  first.github.intercept(call => (/issues\/comments\?/.test(call.path) ? empty : undefined));
  const number = first.takeover();
  assert.equal(number.error?.code, 'GH_FAILED');
  wroteNothing(first, number, 'comments');
});

// --- The closure matrix ---

const refused = code => ({ code });
// Each state of the parent: how it is set up, and what the dry run and the apply answer.
const M1 = [
  ['no parent document', { missing: true }, () => {}, { dry: ['STATE_MISSING'], apply: refused('STATE_MISSING') }],
  ['unheld', { held: false }, () => {}, { dry: [], apply: { epoch: 1 } }],
  ['held by this name', { holder: { session: NEW, prefix: PREFIX } }, () => {}, { dry: ['ALREADY_HOLDER'], apply: refused('ALREADY_HOLDER') }],
  ['name retired', {}, fx => fx.other().mutate('parent', 421, { writer: controller, change: doc => { doc.private.retired_holders = [NEW]; return doc; } }), { dry: ['STALE_WRITER'], apply: refused('STALE_WRITER') }],
  ['held by another, quiet', {}, () => {}, { dry: [], apply: { epoch: 2 } }],
  ['held by another, just wrote', {}, fx => fx.oldWrites(), { dry: ['OLD_WRITER_ACTIVE'], apply: refused('OLD_WRITER_ACTIVE') }],
  ['held by another, just wrote, the owner\'s words', { words: true }, fx => fx.oldWrites(), { dry: [], apply: { epoch: 2 } }],
  ['store not reachable', {}, fx => { fx.github.repos.delete('acme/state-store'); }, { dry: ['STORE_UNREACHABLE'], apply: refused('STORE_UNREACHABLE'), line: false }],
  ['store not private', {}, fx => { fx.github.repos.get('acme/state-store').private = false; }, { dry: ['STORE_UNREACHABLE'], apply: refused('STORE_UNREACHABLE'), line: false }],
  ['store not writable', {}, fx => { fx.github.repos.get('acme/state-store').permissions.push = false; }, { dry: ['STORE_UNREACHABLE'], apply: refused('STORE_UNREACHABLE'), line: false }],
  ['account cannot write the repository', {}, fx => { fx.github.repos.get(REPO).permissions.push = false; }, { dry: ['ACCOUNT_MISMATCH'], apply: refused('ACCOUNT_MISMATCH') }],
  ['account not read', {}, fx => fx.github.intercept(call => (call.path === 'user' ? { status: 401, json: {} } : undefined)), { dry: ['ACCOUNT_MISMATCH'], apply: refused('ACCOUNT_MISMATCH') }],
  ['the old controller writes as another account', {}, fx => { fx.github.login = 'other-owner'; }, { dry: ['ACCOUNT_MISMATCH'], apply: refused('ACCOUNT_MISMATCH') }],
  ['the old controller\'s record is another account\'s', {}, fx => {
    const id = fx.github.addComment(421, { body: 'An earlier takeover record', login: 'other-owner' });
    fx.oldWrites();
    fx.other().mutate('parent', 421, { writer: controller, change: doc => { doc.private.takeovers = [{ comment_id: id, from_epoch: 0 }]; return doc; } });
    fx.wait(11);
  }, { dry: ['ACCOUNT_MISMATCH'], apply: refused('ACCOUNT_MISMATCH') }],
  ['Toolkit main not read', {}, fx => fx.github.intercept(call => (/ai-agent-toolkit\/commits\/main$/.test(call.path) ? { status: 403, json: {} } : undefined)), { dry: ['TOOLKIT_UNREADABLE'], apply: refused('TOOLKIT_UNREADABLE') }],
];

test('9 M1: every state of the parent as the controller, and every other role refused', () => {
  for (const [label, options, arrange, expected] of M1) {
    const make = () => { const fx = fixture(options); arrange(fx); return fx; };
    const words = options.words ? ['--owner-stop', 'it is closed'] : [];
    const dryFx = make();
    const dry = dryFx.dry(words);
    assert.equal(dry.error, null, `${label}: ${dry.error?.message}`);
    wroteNothing(dryFx, dry, `${label}, dry run`);
    assert.deepEqual(dry.result.holds.map(hold => hold.code), expected.dry, label);
    assert.equal(dry.result.ready, expected.dry.length === 0, label);
    if (expected.line === false) assert.equal(dry.result.record, null, `${label}: no record line`);
    if (dry.result.ready) assert.equal(dry.result.record.ready, true, label);
    const fx = make();
    const run = fx.takeover(words);
    if (expected.apply.code) {
      assert.equal(run.error?.code, expected.apply.code, `${label}: ${run.error?.message}`);
      wroteNothing(fx, run, label);
    } else {
      assert.equal(run.error, null, `${label}: ${run.error?.message}`);
      assert.deepEqual([fx.fence().epoch, fx.fence().holder_session, fx.records().length], [expected.apply.epoch, NEW, 1], label);
    }
    // E: a gate or any session without --controller, and one a Toolkit launcher marked. L: a lane.
    for (const [role, argv, deps, code] of [
      ['executor', ['takeover', '--session', 'exec-a', ...WORDS, '--apply', '--json'], {}, 'USAGE'],
      ['launched executor', ['takeover', '--session', 'exec-a', ...WORDS, '--apply', '--controller', '--json'], { environment: { TOOLKIT_GATE_ROLE: 'G1' } }, 'USAGE'],
      ['lane', ['takeover', '--session', 'lane-1', '--prefix', 'CDX-TK469-', ...WORDS, '--apply', '--controller', '--json'], {}, 'ROLE_REFUSED'],
    ]) {
      const other = make();
      const refusal = other.run(argv, deps);
      assert.ok(refusal.error, `${label} / ${role}`);
      if (expected.line !== false || code === 'USAGE') assert.equal(refusal.error.code, code, `${label} / ${role}: ${refusal.error.message}`);
      wroteNothing(other, refusal, `${label} / ${role}`);
    }
  }
  // H: the current holder's other writes go on until the claim, then stop.
  const held = fixture();
  held.oldWrites();
  held.wait(11);
  assert.equal(held.takeover().error, null);
  assert.throws(() => held.oldWrites(), { code: 'STALE_WRITER' });
  // R: a sweep that began under the old holder stops; the next one runs under the new holder.
  const swept = fixture();
  const under = state.refreshWriter(swept.parentDoc());
  assert.equal(swept.takeover().error, null);
  assert.throws(() => swept.other().mutate('parent', 421, { writer: under, change: doc => { doc.attention = []; return doc; } }), { code: 'STALE_WRITER' });
  assert.equal(swept.sweepWrites().outcome, 'WRITTEN');
});

test('9 M1: the holder\'s own name is never shared, and the old one never takes the parent back', () => {
  const fx = fixture();
  assert.equal(fx.takeover().error, null);
  const again = fx.takeover();
  assert.equal(again.error?.code, 'ALREADY_HOLDER');
  assert.match(again.error.message, /its claim stands and its steps may be open: list them with .*for example desk-controller-3\.$/);
  wroteNothing(fx, again, 'already holder');
  const back = fx.takeover(['--owner-stop', 'take it back'], { session: controller.session });
  assert.equal(back.error?.code, 'STALE_WRITER');
  assert.match(back.error.message, /A controller stopped by a takeover stops and reports to the owner\.$/);
  wroteNothing(fx, back, 'the replaced controller');
  assert.deepEqual([fx.fence().epoch, fx.fence().holder_session], [2, NEW]);
});

test('9 M1: a run that stopped between the record and the claim is resumed, never repeated', () => {
  const crash = fx => {
    let dead = false;
    fx.before(READS_RECORD, () => { dead = true; });
    fx.github.intercept(call => { if (dead) { dead = false; throw Object.assign(new Error('killed'), { killed: true }); } void call; return undefined; });
    assert.throws(() => fx.takeover(), { killed: true });
    assert.deepEqual([fx.fence().epoch, fx.records().length], [1, 1]);
  };
  const fx = fixture();
  crash(fx);
  const [first] = fx.records();
  fx.wait(3);
  assert.deepEqual(fx.dry().result.record.unused, { comment_id: first.id, url: `https://github.com/${REPO}/issues/421#issuecomment-${first.id}` }, 'the dry run shows it');
  const run = fx.takeover();
  assert.equal(run.error, null, run.error?.message);
  assert.deepEqual([run.result.record.resumed, run.result.record.comment_id, fx.records().length, fx.fence().epoch], [true, first.id, 1, 2]);
  assert.deepEqual(fx.writes(run.calls).map(call => call.method), ['PUT'], 'only the claim');
  // The old controller wrote since: the record is marked and, once it is quiet again, a new one is posted.
  const stale = fixture();
  crash(stale);
  stale.oldWrites();
  const blocked = stale.takeover();
  assert.equal(blocked.error?.code, 'OLD_WRITER_ACTIVE');
  wroteNothing(stale, blocked, 'still active');
  stale.wait(11);
  const fresh = stale.takeover();
  assert.equal(fresh.error, null, fresh.error?.message);
  assert.deepEqual([fresh.result.record.resumed, stale.records().length, stale.fence().epoch], [false, 2, 2]);
  assert.match(stale.records()[0].body, /^NOT USED: INT-TK421-001 TAKEOVER: /);
  assert.match(stale.records()[1].body, /^INT-TK421-002 TAKEOVER: /);
  assert.equal(stale.parentDoc().private.takeovers[0].comment_id, stale.records()[1].id);
  // Another session never uses it.
  const other = fixture();
  crash(other);
  assert.equal(other.takeover([], { session: 'desk-controller-5' }).result?.record.resumed, false);
  assert.equal(other.fence().holder_session, 'desk-controller-5');
});

test('9 M1: an answer that never came back is settled by reading, for the record and for the claim', () => {
  const lose = (fx, when, { lands }) => {
    let armed = true;
    fx.github.intercept(call => {
      if (!armed || !when(call)) return undefined;
      armed = false;
      if (lands) fx.github.route(call.method, call.path, call.body);
      return { status: 502, json: { message: 'Bad gateway' } };
    });
  };
  // The claim landed: read as ours, nothing sent again.
  const landed = fixture();
  lose(landed, CLAIMS, { lands: true });
  const ours = landed.takeover();
  assert.equal(ours.error, null, ours.error?.message);
  assert.deepEqual([landed.fence().epoch, landed.writes(ours.calls).filter(CLAIMS).length], [2, 1]);
  // It did not: sent once more.
  const lost = fixture();
  lose(lost, CLAIMS, { lands: false });
  const retried = lost.takeover();
  assert.equal(retried.error, null, retried.error?.message);
  assert.deepEqual([lost.fence().epoch, lost.writes(retried.calls).filter(CLAIMS).length], [2, 2]);
  // Twice with no answer: a read of the version it was sent over cannot show that neither landed, so it
  // stops uncertain, and the record waits for the next run.
  const down = fixture();
  let stop = true;
  down.github.intercept(call => (stop && CLAIMS(call) ? { status: 502, json: {} } : undefined));
  const failed = down.takeover();
  assert.equal(failed.error?.code, 'CLAIM_UNCERTAIN');
  assert.deepEqual([down.fence().epoch, down.writes(failed.calls).filter(CLAIMS).length, down.records()[0].body.startsWith(PREFIX)], [1, 2, true]);
  stop = false;
  assert.equal(down.takeover().result?.record.resumed, true);
  // The answer is lost and the parent cannot be read: never reported as failed or done.
  const blind = fixture();
  let sent = false;
  blind.github.intercept(call => {
    if (CLAIMS(call)) { sent = true; return { status: 502, json: {} }; }
    return sent && call.path.includes('/parent-421.json') ? { status: 502, json: {} } : undefined;
  });
  assert.equal(blind.takeover().error?.code, 'CLAIM_UNCERTAIN');
  assert.match(blind.records()[0].body, /^INT-TK421-/, 'the record is not marked: it may carry a claim');
  // Another successor claimed while the answer was out.
  const beaten = fixture();
  beaten.github.intercept(call => {
    if (!CLAIMS(call) || call.body.message.includes('rival')) return undefined;
    const doc = state.claimDocument(JSON.parse(beaten.github.files.get(PARENT_FILE).text), { session: 'desk-controller-9', prefix: PREFIX }, { takeover: true });
    beaten.github.putFile(PARENT_FILE, doc, 'rival');
    return { status: 502, json: {} };
  });
  assert.equal(beaten.takeover().error?.code, 'EPOCH_MOVED');
  assert.match(beaten.records()[0].body, /^NOT USED: /);
  // The store refuses the claim outright.
  const shut = fixture();
  shut.github.intercept(call => (CLAIMS(call) ? { status: 403, json: { message: 'no' } } : undefined));
  assert.equal(shut.takeover().error?.code, 'STORE_UNREACHABLE');
  assert.match(shut.records()[0].body, /^NOT USED: /);
  // The record's own answer is lost: found on the parent, never posted twice.
  const record = fixture();
  lose(record, POSTS, { lands: true });
  const found = record.takeover();
  assert.equal(found.error, null, found.error?.message);
  assert.deepEqual([record.records().length, record.fence().epoch], [1, 2]);
  const gone = fixture();
  lose(gone, POSTS, { lands: false });
  assert.equal(gone.takeover().error?.code, 'RECORD_UNCERTAIN');
  assert.deepEqual([gone.records().length, gone.fence().epoch], [0, 1]);
  // The comment list stops answering once the record is posted: no claim, and the next run uses the record.
  const mute = fixture();
  let posted = false;
  mute.github.intercept(call => { if (POSTS(call)) posted = true; return posted && call.path.includes('issues/comments?') ? { status: 502, json: {} } : undefined; });
  const unheard = mute.takeover();
  assert.equal(unheard.error?.code, 'GH_FAILED');
  assert.match(unheard.error.message, /^Reading repos\/acme\/app\/issues\/comments failed \(HTTP 502\)/);
  assert.deepEqual([mute.fence().epoch, mute.records()[0].body.startsWith(PREFIX)], [1, true]);
  const denied = fixture();
  denied.github.intercept(call => (POSTS(call) ? { status: 403, json: {} } : undefined));
  assert.equal(denied.takeover().error?.code, 'GH_FAILED');
  assert.equal(denied.fence().epoch, 1);
});

test('9 M1: two successors at once, and one that claimed first: one claim per epoch', () => {
  // The rival runs whole between this one's record and its claim.
  const fx = fixture();
  let rival = null;
  fx.before(READS_RECORD, () => { const output = fx.output; rival = fx.takeover([], { session: 'desk-controller-7' }); fx.output = output; });
  const run = fx.takeover();
  assert.equal(rival.error, null, rival.error?.message);
  assert.equal(run.error?.code, 'EPOCH_MOVED');
  assert.deepEqual([fx.fence().epoch, fx.fence().holder_session], [2, 'desk-controller-7']);
  const marked = fx.records().filter(record => record.body.startsWith('NOT USED: '));
  assert.deepEqual(marked.map(record => /controller (\S+) on/.exec(record.body)[1]), [NEW], 'the one that lost says so');
  assert.equal(fx.records().length, 2);
  // Both records stand before either claims: one claim lands, the other is refused.
  const both = fixture();
  let nested = null;
  both.before(CLAIMS, () => { nested = both.takeover([], { session: 'desk-controller-8' }); });
  const outer = both.takeover();
  assert.deepEqual([nested.error, outer.error?.code, both.fence().epoch, both.fence().holder_session], [null, 'EPOCH_MOVED', 2, 'desk-controller-8']);
  // A dry run after it shows the new epoch.
  const after = both.dry([], { session: 'desk-controller-4', apply: false });
  assert.deepEqual([after.result.parent.epoch, after.result.parent.next_epoch], [2, 3]);
});

test('9 M1: the record must read back as posted, on the parent and by the account that claims', () => {
  for (const [label, change, code] of [
    ['another account', comment => { comment.login = 'someone-else'; }, 'ACCOUNT_MISMATCH'],
    ['other text', comment => { comment.body += ' edited'; }, 'TAKEOVER_UNVERIFIED'],
    ['another issue', comment => { comment.issue = 423; }, 'TAKEOVER_UNVERIFIED'],
    ['gone', (comment, fx) => { fx.github.comments.delete(comment.id); }, 'TAKEOVER_UNVERIFIED'],
  ]) {
    const fx = fixture();
    fx.before(READS_RECORD, () => change(fx.records()[0], fx));
    const run = fx.takeover();
    assert.equal(run.error?.code, code, `${label}: ${run.error?.message}`);
    assert.equal(fx.fence().epoch, 1, label);
    assert.equal(fx.writes(run.calls).filter(CLAIMS).length, 0, label);
  }
});

test('9 M1: governance off, undecided or unreadable: the dry run says so and prints the record line for the evidence store', () => {
  const { openTakeover, takeover } = require('../../skills/github-program-reconciler/scripts/programme-takeover.cjs');
  const args = { command: 'takeover', session: NEW, surface: 'test harness', next: 'read the map' };
  for (const [code, governance] of [['GITHUB_GOVERNANCE_OFF', 'DISABLED'], ['GITHUB_GOVERNANCE_OFF', 'UNDECIDED'], ['GOVERNANCE_STATE_UNAVAILABLE', undefined]]) {
    const github = new FakeGitHub();
    const open = () => { throw new state.ProgrammeError(code, 'off', governance ? { governance } : {}); };
    const context = openTakeover(args, { transport: github }, open);
    const result = takeover(args, context);
    assert.deepEqual([result.ready, result.governance.state, result.holds.map(hold => hold.code), result.record.carrier, result.record.ready], [false, governance || 'UNREADABLE', [code], 'evidence store', false]);
    assert.equal(result.record.line, `TAKEOVER: controller ${NEW} on test harness; Toolkit main ${'1'.repeat(40)}; CONTROLLER.md blob ${'2'.repeat(40)}; old writer: not read (no programme state); next: read the map.`);
    assert.match(formatTakeover(result), /Record \(evidence store\):\nTAKEOVER: /);
    assert.ok(github.calls.every(call => call.method === 'GET'));
    assert.throws(() => openTakeover({ ...args, apply: true }, { transport: github }, open), { code }, 'the apply refuses as every programme command does');
  }
  // Any other failure to open is not softened.
  assert.throws(() => openTakeover(args, {}, () => { throw new state.ProgrammeError('REPO_IDENTITY_MISMATCH', 'x'); }), { code: 'REPO_IDENTITY_MISMATCH' });
});

// INT-TK421-1739: on 16 December 2026 GitHub did not allow auto-merge, and the takeover said nothing.
test('10 once it has claimed, the takeover reads the governance table: its own rows are owed, the owner\'s question comes last, and an in-order table is one line', () => {
  const ON = { state: 'on', in_order: false, controller: ['1.9 Required checks: your controller, in a pull request'], text: '| # | What |\n\n1. **Question: Fix the drifted GitHub settings?**\n\n**Next: answer question 1 above with 1A or 1B.**', agents: 'Agents: wait for the reply.' };
  for (const [label, table, owed, shown] of [
    ['outdated', ON, ['Governance table, 1.9 Required checks: your controller, in a pull request'], `---\n${ON.text}\n---\nAgents: wait for the reply.\n`],
    ['in order', { state: 'on', in_order: true, controller: [], text: 'Governance table: every row was read live just now, and nothing is outdated.' }, [], '\nGovernance table: every row was read live just now, and nothing is outdated.\n'],
    ['not read', { state: 'not-read', in_order: false, controller: [], text: 'Governance table: not read, because offline.' }, [], '\nGovernance table: not read, because offline.\n'],
  ]) {
    const fx = fixture();
    const epochs = [];
    const took = fx.takeover(['--owner-stop', 'the old chat is closed'], { deps: { governanceCheck: (root, options) => { epochs.push(fx.fence().epoch); assert.deepEqual(options, { fileTasks: true }, 'only a takeover that has claimed files tasks'); return table; } } });
    assert.equal(took.error, null, took.error?.message);
    assert.deepEqual(epochs, [2], `${label}: read once, after the claim`);
    assert.deepEqual(took.result.table, table, label);
    assert.deepEqual(took.result.owed.filter(line => line.startsWith('Governance table')), owed, label);
    assert.ok(formatTakeover(took.result).endsWith(shown), label);
  }
  // A dry run reads no row: it has claimed nothing.
  fixture().dry([], { deps: { governanceCheck: () => assert.fail('read before the claim') } });
});

test('11 where governance is off the dry run checks only that off is real, in the folder it runs for', () => {
  const { openTakeover, takeover } = require('../../skills/github-program-reconciler/scripts/programme-takeover.cjs');
  const args = { command: 'takeover', session: NEW, surface: 'test harness', next: 'read the map', 'repo-root': __dirname };
  for (const [code, asked] of [['GITHUB_GOVERNANCE_OFF', [__dirname]], ['GOVERNANCE_STATE_UNAVAILABLE', []]]) {
    const roots = [];
    const context = openTakeover(args, { transport: new FakeGitHub() }, () => { throw new state.ProgrammeError(code, 'off', { governance: 'DISABLED' }); });
    const result = takeover(args, context, { governance: root => { roots.push(root); return { state: 'conflict', in_order: false, controller: [], text: 'Is it on or off?' }; } });
    assert.deepEqual(roots, asked, code);
    assert.equal(formatTakeover(result).includes('---\nIs it on or off?\n---\n'), asked.length === 1, code);
  }
});

test('2 the takeover\'s and the lane claim\'s options are refused on every other command', () => {
  for (const argv of [
    ['show', '--parent', '--owner-stop', 'it is closed'], ['reconcile', '--apply', '--owner-stop', 'it is closed'], ['show', '--parent', '--surface', 'a harness'], ['show', '--parent', '--owner-account', 'yes'],
    ['show', '--parent', '--lane'], ['show', '--parent', '--takeover'], ['reconcile', '--apply', '--lane'], ['update-parent', '--patch', __filename, '--takeover'], ['assign', '--issue', '423', '--role', 'G1', '--lane'],
  ]) {
    const fx = fixture();
    const run = fx.run([...argv, '--session', controller.session, '--controller', '--json']);
    assert.equal(run.error?.code, 'USAGE', argv.join(' '));
    assert.equal(run.calls.length, 0, argv.join(' '));
  }
});

const UUID = '11111111-2222-3333-4444-555555555555';
// Each host's session ID, and one with no boundary around it.
const SESSIONS = [`local_${UUID}`, UUID, UUID.toUpperCase(), UUID.replaceAll('-', ''), UUID.replaceAll('-', '_'), UUID.replaceAll('-', '\u2011'), `chat${UUID}`, `${UUID}_x`, '019a1b2c-3d4e-7f50-8a6b-7c8d9e0f1a2b',
  'session_011CUqTestTestTestTest99', 'cse_011CUqTestTestTest', 'cmsg_01Test99', 'session_abcdefgh12345678', 'x_thread_0123456789'];
const PRIVATE = ['see $HOME/notes', 'see ${HOME}', 'in $env:USERPROFILE', 'in %USERPROFILE%', 'in %LOCALAPPDATA%', 'in ~', 'in ~me/notes', 'in (~/notes)', 'in (/srv/x)', 'in "/var/x"', 'in ./x', 'in ../x', 'on C:/x', 'on (d:/x)', 'on \\\\box\\share',
  'on nas.local', 'on box.lan', 'on box.home', 'on my_box.internal', 'on NAS.LOCAL.', 'on localhost', 'on my_box.example.test', 'on box:8080', 'on my-box_2:22', 'on localhost:3000', 'on 127.0.0.1:8080', 'on host_10.0.0.1',
  'on 2001:db8::1', 'on [fe80::1]', 'on ::1', 'on 2001:db8:0:0:0:0:0:1', 'on fe80::1%eth0', 'on 00:1a:2b:3c:4d:5e'];
// What a controller does write there.
const PLAIN = ['Claude Code desktop, Windows (session metadata read)', 'Claude Projects on claude.ai (host record read)', 'read CONTROLLER.md and/or the map at 14:45', 'finish G0/G1 for PR 1537 in release 3.185.0', 'wait until 2026-11-25T10:30:00Z',
  'about ~10 minutes, $5, 50% done', 'it is closed, ok~', 'main 35d67b987, blob ' + 'b'.repeat(40), 'epoch 9 to 10: go on', 'land PR 1537: then S2', 'INT-TK421-1339 first', 'run toolkit-gate-route.cjs'];

test('11 the record holds no secret, path, address or session ID, and names the old controller only when a record did', () => {
  const token = `ghp_${'a'.repeat(36)}`;
  const bad = [token, 'see C:\\Users\\me', 'in ~/notes', 'at /home/me/x', 'ask me@example.com', 'open https://example.com/x', 'on 10.0.0.1', 'on box.example.test',
    'chat 11111111-2222-3333-4444-555555555555', 'a <!-- mark -->', 'a\u202Eb', '@owner said so', ...SESSIONS.map(id => `chat ${id}`), ...PRIVATE];
  for (const flag of ['--surface', '--next', '--owner-stop']) {
    for (const value of bad) {
      const fx = fixture();
      const given = { '--surface': 'test harness', '--next': 'read the map', [flag]: value };
      const run = fx.run(['takeover', '--session', NEW, ...Object.entries(given).flat(), '--apply', '--controller', '--json']);
      assert.equal(run.error?.code, 'RECORD_TEXT_REFUSED', `${flag} ${value}`);
      assert.equal(run.calls.length, 0, 'refused before anything is read');
      assert.ok(!run.error.message.includes(token), 'the refusal never repeats a value');
    }
  }
  for (const [argv, label] of [
    [['--session', NEW, '--surface', 'a; epoch 9 to 10; b', '--next', 'x y'], 'a semicolon in the surface'],
    [['--session', '11111111-2222-3333-4444-555555555555', '--surface', 'x', '--next', 'y'], 'a host session id as the name'],
    [['--session', 'two words', '--surface', 'x', '--next', 'y'], 'a name with a space'],
    [['--session', NEW, '--surface', 'x'], 'no next action'], [['--session', NEW, '--next', 'x'], 'no surface'], [['--surface', 'x', '--next', 'y'], 'no name'],
    [['--session', NEW, '--surface', 'x', '--next', 'y'.repeat(301)], 'too long'],
    [['--session', NEW, '--surface', 'x', '--next', 'y', '--issue', '423'], 'another command\'s option'],
  ]) {
    const fx = fixture();
    const run = fx.run(['takeover', ...argv, '--apply', '--controller']);
    assert.equal(run.error?.code, 'USAGE', label);
    assert.equal(run.calls.length, 0, label);
  }
  // The name is in the record too.
  for (const name of [...SESSIONS.filter(id => /^[\w.-]+$/.test(id)), 'nas.local', 'my_box.example.test', '10.0.0.1', 'host_10.0.0.1', 'localhost']) {
    const fx = fixture();
    const run = fx.takeover([], { session: name });
    assert.equal(run.error?.code, 'USAGE', name);
    assert.equal(run.calls.length, 0, name);
    assert.ok(!run.error.message.includes(name), 'the refusal never repeats it');
  }
  for (const name of ['claude-code-desktop-controller-4', 'toolkit-421-controller', 'projects_controller_2', 'chat-20261125', 'v4.lane.2', 'session_controller2']) {
    assert.equal(fixture().dry([], { session: name }).error, null, name);
  }
  for (const value of PLAIN) {
    for (const flag of ['--surface', '--next', '--owner-stop']) {
      const fx = fixture();
      const given = { '--surface': 'test harness', '--next': 'read the map', [flag]: value };
      const run = fx.run(['takeover', '--session', NEW, ...Object.entries(given).flat(), '--json']);
      assert.equal(run.error, null, `${flag} ${value}: ${run.error?.message}`);
    }
  }
  // The first holder was never named in public, so the record does not name it; the next takeover's
  // record names the one this record named.
  const fx = fixture();
  assert.equal(fx.takeover().error, null);
  assert.ok(!fx.records()[0].body.includes(controller.session));
  fx.wait(11);
  const second = fx.takeover([], { session: 'desk-controller-3' });
  assert.equal(second.error, null, second.error?.message);
  assert.ok(fx.records()[1].body.includes(`old writer ${NEW} stopped: `));
  assert.match(second.result.done_line, new RegExp(`epoch 3 \\(was 2, ${NEW}\\)`));
  assert.deepEqual(fx.parentDoc().private.retired_holders, [controller.session, NEW]);
  // A holder that is a host session ID is never named, whatever an earlier comment holds.
  for (const uuid of [UUID, `local_${UUID}`]) {
    const raw = fixture({ holder: { session: uuid, prefix: PREFIX } });
    const earlier = raw.github.addComment(421, { body: `takeover by ${uuid}` });
    raw.other().mutate('parent', 421, { writer: { session: uuid, prefix: PREFIX }, change: doc => { doc.private.takeovers = [{ comment_id: earlier, from_epoch: 0 }]; return doc; } });
    raw.wait(11);
    assert.equal(raw.takeover().error, null);
    assert.ok(!raw.records()[0].body.includes(uuid));
  }
});

test('ownerParentHolder reads the parent holder, its fence epoch, its revision and whether the last pass held its page; null with no parent document', () => {
  const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
  const read = fx => cli.ownerParentHolder(fx.deps().repoRoot, fx.deps());
  const held = fixture();
  assert.deepEqual(read(held), { holder: controller.session, epoch: held.fence().epoch, revision: 1, page_held: false });
  assert.ok(held.fence().epoch >= 1);
  assert.deepEqual(read(fixture({ held: false })), { holder: null, epoch: 0, revision: 1, page_held: false });
  assert.equal(read(fixture({ missing: true })), null);
});
