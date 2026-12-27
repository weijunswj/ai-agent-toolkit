'use strict';

// The session start's line for a chat whose last turn-end record failed (#1546 rows 197 and 280): what ends it, what must
// not, and the names it gives. Through the real commands on an in-memory GitHub, and the real session-start text. Red on
// the parent of the change: only a later good record of the same chat ended a line, and its name was one no command took.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { gate, world, controller, PREFIX, REPO } = require('./programme-takeover-fixture.cjs');
const checkpoint = require('../../skills/github-program-reconciler/scripts/programme-checkpoint.cjs');
const governance = require('../scripts/toolkit-governance-gate.cjs');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');

const HEAD = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const CHAT = 'builder-chat-1';
const MINE = '#501, assignment g1-501';
const AS = session => ['--controller', '--session', session];
const given = (id, head = HEAD) => ({ return_id: id, at_head: head });
const launched = { host: 'claude-code', session: 'local_00000000-0000-4000-8000-000000000001', computer: { id: 'a'.repeat(12) }, active: true };

// Task #501 with its build g1-501 at work, and this computer's record that the last turn of its chat failed.
function scene(t, { change = doc => doc, chat = CHAT, bound = 'g1-501' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'failed-records-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'work');
  fs.mkdirSync(root);
  const sessionsDir = path.join(dir, 'sessions');
  const fx = world({ 501: doc => change(gate('g1-501', 'G1', launched)(doc)), 502: doc => doc });
  const deps = { sessionsDir, now: fx.now };
  const hash = checkpoint.sessionHash(chat);
  const bind = (assignment, issue = 501) => checkpoint.writeLocalBinding({ session_hash: hash, repository: REPO, issue, assignment, role: 'G1', repo_root: root, bound_at: fx.now() }, deps);
  // A turn that gave the return `id` fails.
  const fail = (code = 'RETURN_BLOCK_INVALID', id = 'g1-501-r1') => { checkpoint.recordError(hash, code, 'its words', deps, { entry: given(id) }); fx.wait(1); };
  bind(bound);
  fail();
  const enabled = { state: 'ENABLED', rule: 'M1', materials_complete: true, programme_records_bind: true, root, repository: REPO };
  const text = () => governance.sessionLine(root, { stateReader: () => enabled, programmeDeps: { sessionsDir, attentionDir: path.join(dir, 'attention'), home: dir, mergedBinding: () => ({ repository: REPO }), startRefresh: () => {}, now: fx.now } });
  const run = (...argv) => fx.run(argv, { sessionsDir });
  const programme = path.join(root, state.BINDING_FILE);
  fs.mkdirSync(path.dirname(programme), { recursive: true });
  fs.writeFileSync(programme, JSON.stringify(fx.binding));
  const ok = (...argv) => { const done = run(...argv); assert.equal(done.error, null, done.error?.message); return done.result; };
  const line = () => /Checkpoint: last turn's record failed .*?"<what you found>"[^.]*\./.exec(text())?.[0] ?? null;
  const errorsFile = checkpoint.errorsFile(hash, deps);
  // The chat's turn ends with GitHub answering, or not (`answers`), and is recorded, or queued where records do not bind now.
  const turn = (message = 'Work goes on.', answers = true, bind = true) => {
    const done = checkpoint.runHook({ session_id: chat, last_assistant_message: message }, { ...deps, transport: answers ? fx.github : { request: () => ({ status: 403, json: { message: 'forbidden' } }), graphql: () => null },
      run: () => ({ status: 0, stdout: '' }), gitPath: 'git', governanceState: () => ({ state: 'ENABLED', programme_records_bind: bind, governed_rules_bind: true }), mergedBinding: () => fx.binding, readiness: () => null });
    fx.wait(1);
    return done.outcome;
  };
  const assigned = (assignment, issue = '501') => { const done = fx.run(['bind', '--issue', issue, '--assignment', assignment, '--session', chat], { sessionsDir, repoRoot: root }); assert.equal(done.error, null, done.error?.message); fx.wait(1); };
  return { t, fx, dir, root, hash, sessionsDir, deps, bind, fail, text, line, run, ok, turn, assigned,
    // The controller gives the chat task #502 as well.
    next: () => { fx.task(502, gate('g1-502', 'G1', launched)); assigned('g1-502', '502'); },
    // The failure as a Toolkit before 3.357.7 kept it: no task, no count.
    old: () => { const { pending: { code, at } } = JSON.parse(fs.readFileSync(errorsFile, 'utf8')); fs.writeFileSync(errorsFile, JSON.stringify({ pending: { code, at }, recent: [] })); },
    named: () => [...text().matchAll(/record failed for (.+?), at \d/g)].map(match => match[1]),
    name: () => /--finding (record-\S+)/.exec(line())[1],
    task: (update, issue = 501) => fx.task(issue, update),
    record: (id = 'g1-501-r1', head = HEAD, issue = '501') => ok('return', '--issue', issue, '--record', id, '--assignment', 'g1-501', '--at-head', head, ...AS(controller.session)),
    close: (id = 'g1-501') => ok('gate-session', '--issue', '501', '--assignment', id, '--closed', ...AS(controller.session)),
    look: () => ok('attention') };
}
// Pull request 30 is where the build returned at HEAD, merged `at`, or not merged.
const returnedOn30 = doc => ({ ...doc, gate: { ...doc.gate, returns: [{ return_id: 'g1-501-r0', verdict: null, consumed: false, epoch: 1, assignment: 'g1-501', at_head: HEAD, mode: 'toolkit_assisted' }] },
  private: { ...doc.private, pr_heads: [{ pr: 30, head: HEAD }] }, prs: [{ number: 30, state: 'OPEN', merge_sha: null }] });
function merge(s, { state = 'MERGED', at = s.fx.now() } = {}) {
  s.fx.github.addPr(30, { head: HEAD, state, merged: state === 'MERGED', mergedAt: state === 'MERGED' ? at : null });
  s.task(doc => ({ ...doc, prs: [{ number: 30, state, merge_sha: state === 'MERGED' ? OTHER : null }] }));
  s.fx.wait(1);
}

test('red-first (#1546 row 280): the line says the task, the assignment and why, and each command it names works as printed', t => {
  const s = scene(t);
  const line = s.line();
  assert.match(line, /^Checkpoint: last turn's record failed for #501, assignment g1-501, at \d{4}-\d\d-\d\dT\d\d:\d\dZ: its return block could not be recorded as written \(RETURN_BLOCK_INVALID\); see node "/);
  const shown = s.ok('show', '--session', / show --session (\S+?)\. /.exec(line)[1]);
  assert.equal(shown.errors.pending.code, 'RETURN_BLOCK_INVALID');
  assert.equal(shown.binding.assignment, 'g1-501');
  const settled = s.ok('dispose', '--finding', s.name(), '--reason', 'its pull request is merged', ...AS(controller.session));
  assert.deepEqual([settled.outcome, settled.issue, settled.assignment], ['SETTLED', 501, 'g1-501']);
  assert.equal(s.line(), null);
  assert.deepEqual(s.ok('show', '--session', s.hash).errors.recent.at(-1).message, 'its pull request is merged', 'what was found is kept');
  assert.match(s.ok('show', '--session', 'no-such-chat').note, /^No chat of this name is bound on this computer/);
});

// What ends the line by itself: the controller has the chat's result.
const ENDS = [
  ['its gate chat is recorded closed', s => s.close()],
  ['its return is recorded by hand', s => s.record()],
  ['its pull request has merged since', s => { merge(s); s.look(); }, { change: returnedOn30 }],
  ['its return is recorded by hand, one turn having failed in two ways', s => { ended(s); const deps = { ...s.deps, turn: 'one' }; for (const code of ['RETURN_BLOCK_INVALID', 'GH_FAILED']) checkpoint.recordError(s.hash, code, 'x', deps, { entry: given('g1-501-r1') }); s.fx.wait(1); assert.match(s.line(), /GH_FAILED/); s.record('g1-501-r1'); }],
  ['its pull request has merged since, its other one closed', s => { two(s, 'CLOSED'); s.look(); }, { change: returnedOn30 }],
  ['its pull request has merged since, and then its other one', s => { two(s, 'OPEN'); s.look(); assert.ok(s.line()); two(s, 'MERGED'); s.look(); }, { change: returnedOn30 }],
  ['an older Toolkit kept it, the chat was bound before it, and its chat is closed', s => { s.old(); assert.deepEqual(s.named(), [MINE]); s.close(); }],
  ['the chat went on to another repository, and its gate chat here is closed', s => { checkpoint.writeLocalBinding({ ...checkpoint.readLocalBinding(s.hash, s.deps), repository: 'acme/other', repo_root: s.dir }, s.deps); assert.deepEqual(s.named(), [MINE], 'still named here'); s.close(); }],
  ['it was closed on another computer, found at the next look', s => { s.task(doc => { doc.private.gate_sessions[0].closed_at = s.fx.now(); return doc; }); s.look(); }],
];
for (const [name, act, options] of ENDS) {
  test(`red-first (#1546 row 197): a failed record is named no more once ${name}`, t => {
    const s = scene(t, options);
    s.look();
    assert.match(s.line(), /#501, assignment g1-501/, 'named until then');
    act(s);
    assert.equal(s.line(), null);
    assert.equal(s.ok('show', '--session', s.hash).errors.recent.at(-1).code, 'SETTLED');
  });
}

// The build's pull request 30 merged, and its number 31, at another head, is in `state`.
function two(s, other, record = true) {
  s.fx.github.addPr(30, { head: HEAD, state: 'MERGED', merged: true, mergedAt: s.fx.now() });
  s.task(doc => ({ ...doc, private: { ...doc.private, pr_heads: [{ pr: 30, head: HEAD }, { pr: 31, head: OTHER }] }, prs: [{ number: 30, state: 'MERGED', merge_sha: 'c'.repeat(40) }, ...(record ? [{ number: 31, state: other, merge_sha: other === 'MERGED' ? 'd'.repeat(40) : null }] : [])] }));
  s.fx.wait(1);
}
// The chat's own failure is on record of a queued turn, as the queue keeps it.
const queuedTurn = (s, rest = {}) => fs.writeFileSync(checkpoint.queueFile(s.hash, s.deps), JSON.stringify({ schema: 'toolkit.programme-checkpoint-queue.v1', entries: [{ at: s.fx.now(), repository: REPO.toLowerCase(), repo_root: s.root, issue: 501, assignment: 'g1-501', facts: null, entry: null, ...rest }] }));
const ended = s => { s.ok('dispose', '--finding', s.name(), '--reason', 'checked', ...AS(controller.session)); assert.equal(s.line(), null); };

// What looks like an end and is none: the result of that last turn is not on record.
const STILL_NAMED = [
  ['its chat was closed before the turn that failed', s => { s.close(); s.fail(); s.look(); }],
  ['its own chat is not on record, and another assignment\'s was closed', s => { s.task(doc => { Object.assign(doc.private.gate_sessions[0], { assignment: 'g2-501', role: 'G2', closed_at: s.fx.now() }); return doc; }); s.look(); }],
  ['the chat works on another task now, whose gate is closed', s => { s.bind('g1-502', 502); s.task(doc => { const next = gate('g1-502', 'G1', { ...launched, closed: true })(doc); next.private.gate_sessions[0].closed_at = s.fx.now(); return next; }, 502); s.look(); }],
  ['its chat works for another repository, where this name is closed too', s => { checkpoint.writeLocalBinding({ ...checkpoint.readLocalBinding(s.hash, s.deps), repository: 'acme/other' }, s.deps); s.fail(); s.close(); s.record(); }],
  ['a return of the same assignment name on another task was recorded', s => { s.task(gate('g1-501', 'G1', launched), 502); s.record('g1-502-r1', HEAD, '502'); }],
  ['its assignment was only stopped', s => { s.ok('interrupt', '--issue', '501', '--reason', 'the owner paused it', ...AS(controller.session)); s.look(); }],
  ['its pull request merged before the turn that failed', s => { merge(s); s.fail(); s.look(); }, { change: returnedOn30 }],
  ['its pull request was closed and not merged', s => { merge(s, { state: 'CLOSED' }); s.look(); }, { change: returnedOn30 }],
  ['when its pull request merged could not be read', s => { merge(s); s.fx.github.intercept(call => (/\/pulls\/30$/.test(call.path) ? { status: 502, json: null } : undefined)); s.look(); }, { change: returnedOn30 }],
  ['its older pull request merged, and it returned on a newer one', s => { merge(s); s.look(); }, { change: doc => { const next = returnedOn30(doc); next.gate.returns.push({ ...next.gate.returns[0], return_id: 'g1-501-r1', at_head: OTHER }); return next; } }],
  ['its task cannot be read', s => { s.task(doc => { doc.private.gate_sessions[0].closed_at = s.fx.now(); return doc; }); s.fx.github.intercept(call => (/issue-501\.json|stateSnapshot|\/git\/blobs\//.test(call.path + JSON.stringify(call.body ?? null)) ? { status: 502, json: null } : undefined)); s.run('attention'); }],
  ['the return recorded is one it held already', s => { s.record(); s.fail(); s.record(); }],
  // PR 2431's first review, M2: a line ends only on proof about the work it belongs to.
  ['two turns failed, and one return was recorded by hand', s => { s.fail('GH_FAILED'); assert.match(s.line(), /Z, after 1 other failed turn there: /); s.record(); }],
  ['an older Toolkit kept it with no count, and one return was recorded by hand', s => { s.old(); s.record(); }],
  ['an older Toolkit kept it with no count, a turn failed since, and one return was recorded by hand', s => { s.old(); s.fail(); s.record(); }],
  ['two chats of its assignment failed, and one return was recorded by hand', s => { const second = checkpoint.sessionHash('builder-chat-2'); checkpoint.writeLocalBinding({ ...checkpoint.readLocalBinding(s.hash, s.deps), session_hash: second }, s.deps); checkpoint.recordError(second, 'GH_FAILED', 'x', s.deps, { entry: given('g1-501-r1') }); s.record(); assert.equal(s.named().length, 2); }],
  ['a queued turn of it was lost as well, and one return was recorded by hand', s => { ended(s); queuedTurn(s, { at: '2020-01-01T00:00:00.000Z' }); assert.equal(s.turn('```toolkit-return\nwords\n```', true, false), 'QUEUED'); assert.match(s.line(), /after 1 other failed turn there: .*QUEUE_EXPIRED/); s.record(); }],
  ['a pull request of its task merged, and another is open', s => { two(s, 'OPEN'); s.look(); }, { change: returnedOn30 }],
  ['a pull request of its task merged, and of another only a head is known', s => { two(s, null, false); s.look(); }, { change: returnedOn30 }],
  ['the chat\'s next task was recorded well', s => { s.next(); assert.equal(s.turn(), 'WRITTEN'); assert.deepEqual(s.named(), [MINE]); }],
  ['the chat\'s next task failed too', s => { s.next(); assert.equal(s.turn('x', false), 'FAILED'); assert.deepEqual(s.named(), ['#502, assignment g1-502', MINE]); }],
  ['the chat\'s next task failed too, and that was recorded well since', s => { s.next(); s.turn('x', false); assert.equal(s.turn(), 'WRITTEN'); assert.deepEqual(s.named(), [MINE]); }],
  ['the chat\'s next task failed too, and its gate chat was closed', s => { s.next(); s.turn('x', false); s.task(doc => { doc.private.gate_sessions[0].closed_at = s.fx.now(); return doc; }, 502); s.look(); assert.deepEqual(s.named(), [MINE]); }],
  ['the chat\'s next task failed too, and the controller settled that', s => { s.next(); s.turn('x', false); s.ok('dispose', '--finding', s.name(), '--reason', 'checked', ...AS(controller.session)); assert.deepEqual(s.named(), [MINE]); }],
  ['the chat\'s next assignment on the same task was recorded well', s => { s.ok('interrupt', '--issue', '501', '--reason', 'its plan changed', ...AS(controller.session)); s.task(gate('g1-501b', 'G1', { ...launched, session: 'local_00000000-0000-4000-8000-000000000002' })); s.assigned('g1-501b'); assert.equal(s.turn(), 'WRITTEN'); }],
  ['a turn of it was queued when the chat took its next task, which was recorded well', s => { ended(s); queuedTurn(s); s.next(); assert.equal(s.turn(), 'WRITTEN'); assert.match(s.line(), /QUEUE_SKIPPED/); }],
  ['the settling word names its failure before this one', s => { const old = s.name(); s.fail(); const run = s.run('dispose', '--finding', old, '--reason', 'checked', ...AS(controller.session)); assert.equal(run.error?.code, 'UNKNOWN_FINDING', run.error?.message); }],
  ['the settling word is not the controller\'s', s => { const run = s.run('dispose', '--finding', s.name(), '--reason', 'checked', ...AS('someone-else')); assert.equal(run.error?.code, 'STALE_WRITER', run.error?.message); }],
  ['the settling word has no reason', s => { assert.equal(s.run('dispose', '--finding', s.name(), ...AS(controller.session)).error?.code, 'USAGE'); }],
  ['the settling word could not be saved', s => { const { renameSync } = fs; fs.renameSync = (from, to) => { if (to.endsWith('.errors.json')) throw Object.assign(new Error('held'), { code: 'EPERM' }); return renameSync(from, to); }; try { assert.equal(s.run('dispose', '--finding', s.name(), '--reason', 'checked', ...AS(controller.session)).error?.code, 'NOT_SAVED'); } finally { fs.renameSync = renameSync; } }],
];
for (const [name, act, options] of STILL_NAMED) {
  test(`#1546 rows 197 and 280: a failed record stays named: ${name}`, t => {
    const s = scene(t, options);
    act(s);
    assert.match(s.text(), /record failed for #501, assignment g1-501,/);
  });
}

// PR 2436's review, M3. The rule: a line ends by hand only when the return recorded is that very turn's own, its id and its
// head. `ends` is what the line itself says about it. Each through the chat's real turn end and the controller's real command.
const block = (id, head = HEAD) => `Done.\n\`\`\`toolkit-return\nreturn_id: ${id}\nverdict_requested: none\nat_head: ${head}\nnext_action: look\nblockers: none\n\`\`\``;
const UNREADABLE = '```toolkit-return\nwords\n```';
const NOT_KNOWN = /It is not known which return was lost, so none recorded by hand ends the line\./;
const OWN = (id, head = HEAD) => new RegExp(`Its own return, ${id} at ${head.slice(0, 7)}, recorded by hand ends the line\\.`);
const queuedReturn = (id, head = HEAD) => ({ entry: { ...given(id, head), verdict_requested: null, next_action: null, blockers: [] } });
const reopen = (s, id) => s.ok('return', '--issue', '501', '--consume', id, '--verdict', 'REOPEN', '--reason', 'more to do', ...AS(controller.session));
const BY_HAND = [
  ['the turn before it was recorded well, and that one\'s return is recorded', s => { assert.equal(s.turn(block('g1-501-r1')), 'WRITTEN'); assert.equal(s.turn(block('g1-501-r2'), false), 'FAILED'); s.record('g1-501-r1'); }, OWN('g1-501-r2')],
  ['an earlier lost return was told in the journal, and that one is recorded', s => { s.turn(block('g1-501-r1'), false); assert.equal(s.turn(), 'WRITTEN'); assert.equal(s.turn(block('g1-501-r2'), false), 'FAILED'); s.record('g1-501-r1'); }, OWN('g1-501-r2')],
  ['its own return is recorded', s => { s.turn(block('g1-501-r1')); s.turn(block('g1-501-r2'), false); s.record('g1-501-r2'); }, null],
  ['another return is recorded first, and then its own', s => { s.turn(block('g1-501-r2'), false); s.record('g1-501-r1'); assert.deepEqual(s.named(), [MINE]); reopen(s, 'g1-501-r1'); s.record('g1-501-r2'); }, null],
  ['it used the id of an earlier return at another head, and that one is recorded', s => { s.turn(block('g1-501-r1')); s.turn(block('g1-501-r1', OTHER), false); s.record('g1-501-r1'); }, OWN('g1-501-r1', OTHER)],
  ['it used the id of an earlier return, which was refused, and that one is recorded', s => { s.turn(block('g1-501-r1')); s.turn(block('g1-501-r1', OTHER)); assert.match(s.line(), /RETURN_ID_REUSED/); s.record('g1-501-r1'); }, NOT_KNOWN],
  ['its return named a head, and one of that id is recorded with none', s => { s.turn(block('g1-501-r1'), false); s.ok('return', '--issue', '501', '--record', 'g1-501-r1', '--assignment', 'g1-501', ...AS(controller.session)); }, OWN('g1-501-r1')],
  ['its return named no head, and is recorded with none', s => { s.turn(block('g1-501-r1').replace(/at_head: .*\n/, ''), false); assert.match(s.line(), /Its own return, g1-501-r1 with no head, recorded/); s.ok('return', '--issue', '501', '--record', 'g1-501-r1', '--assignment', 'g1-501', ...AS(controller.session)); }, null],
  ['its block could not be read', s => { assert.equal(s.turn(UNREADABLE, false), 'FAILED'); s.record('g1-501-r1'); }, NOT_KNOWN],
  ['it gave no return', s => { s.turn('Work goes on.', false); s.record('g1-501-r1'); }, NOT_KNOWN],
  ['it failed in two ways, and one of them names no return', s => { const deps = { ...s.deps, turn: 'one' }; checkpoint.recordError(s.hash, 'RETURN_ID_REUSED', 'x', deps); checkpoint.recordError(s.hash, 'GH_FAILED', 'x', deps, { entry: given('g1-501-r1') }); s.fx.wait(1); s.record('g1-501-r1'); }, NOT_KNOWN],
  ['the chat changed its task since, and another return is recorded', s => { s.turn(block('g1-501-r2'), false); s.next(); s.turn(); s.record('g1-501-r1'); }, OWN('g1-501-r2')],
  ['the chat changed its task since, and its own return is recorded', s => { s.turn(block('g1-501-r2'), false); s.next(); s.turn(); s.record('g1-501-r2'); }, null],
  ['it was a queued turn, and another return is recorded', s => { queuedTurn(s, queuedReturn('g1-501-r2')); s.next(); s.turn(); assert.match(s.line(), /QUEUE_SKIPPED/); s.record('g1-501-r1'); }, OWN('g1-501-r2')],
  ['it was a queued turn whose copy is damaged, and its own return is recorded', s => { queuedTurn(s, { entry: given('g1-501-r2', 5) }); s.next(); s.turn(); assert.match(s.line(), /QUEUE_ENTRY_INVALID/); s.record('g1-501-r2'); }, NOT_KNOWN],
  ['it was a queued turn, and its own return is recorded', s => { queuedTurn(s, queuedReturn('g1-501-r2')); s.next(); s.turn(); assert.match(s.line(), /QUEUE_SKIPPED/); s.record('g1-501-r2'); }, null],
];
for (const [name, act, ends] of BY_HAND) {
  test(`red-first (PR 2436 G2 M3): recorded by hand, a failed record ${ends ? 'stays' : 'ends'}: ${name}`, t => {
    const s = scene(t);
    fs.rmSync(checkpoint.errorsFile(s.hash, s.deps), { force: true });
    s.assigned('g1-501');
    act(s);
    assert.deepEqual(s.named(), ends ? [MINE] : []);
    if (ends) assert.match(s.line(), ends);
  });
}

test('red-first (PR 2436 G2 M3): two chats of one assignment each lost a return, and one recorded by hand ends its own line alone', t => {
  const s = scene(t);
  const second = checkpoint.sessionHash('builder-chat-2');
  checkpoint.writeLocalBinding({ ...checkpoint.readLocalBinding(s.hash, s.deps), session_hash: second }, s.deps);
  checkpoint.recordError(second, 'GH_FAILED', 'x', s.deps, { entry: given('g1-501-r2') });
  s.record('g1-501-r2');
  assert.deepEqual(s.named(), [MINE]);
  assert.match(s.line(), OWN('g1-501-r1'));
});

test('a later good record of the same work ends its line, tells its code in that work\'s journal, and leaves another\'s line', t => {
  const s = scene(t);
  s.next();
  s.turn('x', false);
  s.assigned('g1-501');
  assert.equal(s.turn(), 'WRITTEN');
  assert.deepEqual(s.named(), ['#502, assignment g1-502']);
  const told = issue => s.fx.aside(() => s.fx.other().readJournal(issue, `g1-${issue}--${s.hash}.json`).doc.last_error);
  assert.equal(told(501).code, 'RETURN_BLOCK_INVALID');
  assert.equal(told(502), null, 'not told under the other task');
});

test('red-first (PR 2431 G2 L2): a failure an older Toolkit kept is no task\'s when the chat was bound after it, and only the controller\'s word ends it', t => {
  const s = scene(t);
  s.old();
  s.next();
  assert.equal(s.turn(), 'WRITTEN', 'a good record of the present task');
  s.ok('return', '--issue', '502', '--record', 'g1-502-r1', '--assignment', 'g1-502', '--at-head', HEAD, ...AS(controller.session));
  s.task(doc => { doc.private.gate_sessions[0].closed_at = s.fx.now(); return doc; }, 502);
  s.look();
  assert.deepEqual(s.named(), ['a task it does not name (its chat is on #502 now)']);
  ended(s);
});

test('`show --session` gives every open failure of a chat, and no folder', t => {
  const s = scene(t);
  s.next();
  s.turn('x', false);
  const { errors } = s.ok('show', '--session', s.hash);
  assert.deepEqual([errors.pending, ...errors.earlier].map(entry => [entry.issue, entry.turns, entry.repo_root]), [[502, 1, '(redacted)'], [501, 1, '(redacted)']]);
});

test('a failed record of a chat bound to no assignment stays named, and is settled by the controller', t => {
  const s = scene(t, { bound: null });
  s.look();
  s.record();
  assert.match(s.line(), /for #501, assignment \(none\),/);
  s.ok('dispose', '--finding', s.name(), '--reason', 'checked', ...AS(controller.session));
  assert.equal(s.line(), null);
});

test('two chats that failed are two lines, and ending one leaves the other', t => {
  const s = scene(t);
  const second = checkpoint.sessionHash('builder-chat-2');
  const binding = checkpoint.readLocalBinding(s.hash, s.deps);
  checkpoint.writeLocalBinding({ ...binding, session_hash: second, issue: 502, assignment: 'g1-502' }, s.deps);
  checkpoint.recordError(second, 'GH_FAILED', 'refused', s.deps);
  s.close();
  assert.match(s.line(), /for #502, assignment g1-502, at .*: GitHub refused it or gave no answer \(GH_FAILED\)/);
  assert.doesNotMatch(s.text(), /#501/);
});
