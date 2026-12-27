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

const HEAD = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const CHAT = 'builder-chat-1';
const AS = session => ['--controller', '--session', session];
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
  const fail = (code = 'RETURN_BLOCK_INVALID') => { checkpoint.recordError(hash, code, 'its words', deps); fx.wait(1); };
  bind(bound);
  fail();
  const enabled = { state: 'ENABLED', rule: 'M1', materials_complete: true, programme_records_bind: true, root, repository: REPO };
  const text = () => governance.sessionLine(root, { stateReader: () => enabled, programmeDeps: { sessionsDir, attentionDir: path.join(dir, 'attention'), home: dir, mergedBinding: () => ({ repository: REPO }), startRefresh: () => {}, now: fx.now } });
  const run = (...argv) => fx.run(argv, { sessionsDir });
  const ok = (...argv) => { const done = run(...argv); assert.equal(done.error, null, done.error?.message); return done.result; };
  const line = () => /Checkpoint: last turn's record failed .*?"<what you found>"[^.]*\./.exec(text())?.[0] ?? null;
  return { t, fx, dir, hash, sessionsDir, deps, bind, fail, text, line, run, ok,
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

// What looks like an end and is none: the result of that last turn is not on record.
const STILL_NAMED = [
  ['its chat was closed before the turn that failed', s => { s.close(); s.fail(); s.look(); }],
  ['its own chat is not on record, and another assignment\'s was closed', s => { s.task(doc => { Object.assign(doc.private.gate_sessions[0], { assignment: 'g2-501', role: 'G2', closed_at: s.fx.now() }); return doc; }); s.look(); }],
  ['the chat works on another task now, whose gate is closed', s => { s.bind('g1-502', 502); s.task(doc => { const next = gate('g1-502', 'G1', { ...launched, closed: true })(doc); next.private.gate_sessions[0].closed_at = s.fx.now(); return next; }, 502); s.look(); }],
  ['its chat works for another repository, where this name is closed too', s => { checkpoint.writeLocalBinding({ ...checkpoint.readLocalBinding(s.hash, s.deps), repository: 'acme/other' }, s.deps); s.close(); s.record(); }],
  ['a return of the same assignment name on another task was recorded', s => { s.task(gate('g1-501', 'G1', launched), 502); s.record('g1-502-r1', HEAD, '502'); }],
  ['its assignment was only stopped', s => { s.ok('interrupt', '--issue', '501', '--reason', 'the owner paused it', ...AS(controller.session)); s.look(); }],
  ['its pull request merged before the turn that failed', s => { merge(s); s.fail(); s.look(); }, { change: returnedOn30 }],
  ['its pull request was closed and not merged', s => { merge(s, { state: 'CLOSED' }); s.look(); }, { change: returnedOn30 }],
  ['when its pull request merged could not be read', s => { merge(s); s.fx.github.intercept(call => (/\/pulls\/30$/.test(call.path) ? { status: 502, json: null } : undefined)); s.look(); }, { change: returnedOn30 }],
  ['its older pull request merged, and it returned on a newer one', s => { merge(s); s.look(); }, { change: doc => { const next = returnedOn30(doc); next.gate.returns.push({ ...next.gate.returns[0], return_id: 'g1-501-r1', at_head: OTHER }); return next; } }],
  ['its task cannot be read', s => { s.task(doc => { doc.private.gate_sessions[0].closed_at = s.fx.now(); return doc; }); s.fx.github.intercept(call => (/issue-501\.json|stateSnapshot|\/git\/blobs\//.test(call.path + JSON.stringify(call.body ?? null)) ? { status: 502, json: null } : undefined)); s.run('attention'); }],
  ['the return recorded is one it held already', s => { s.record(); s.fail(); s.record(); }],
  ['the settling word names its failure before this one', s => { const old = s.name(); s.fail(); const run = s.run('dispose', '--finding', old, '--reason', 'checked', ...AS(controller.session)); assert.equal(run.error?.code, 'UNKNOWN_FINDING', run.error?.message); }],
  ['the settling word is not the controller\'s', s => { const run = s.run('dispose', '--finding', s.name(), '--reason', 'checked', ...AS('someone-else')); assert.equal(run.error?.code, 'STALE_WRITER', run.error?.message); }],
  ['the settling word has no reason', s => { assert.equal(s.run('dispose', '--finding', s.name(), ...AS(controller.session)).error?.code, 'USAGE'); }],
  ['the settling word could not be saved', s => { const { renameSync } = fs; fs.renameSync = (from, to) => { if (to.endsWith('.errors.json')) throw Object.assign(new Error('held'), { code: 'EPERM' }); return renameSync(from, to); }; try { assert.equal(s.run('dispose', '--finding', s.name(), '--reason', 'checked', ...AS(controller.session)).error?.code, 'NOT_SAVED'); } finally { fs.renameSync = renameSync; } }],
];
for (const [name, act, options] of STILL_NAMED) {
  test(`#1546 rows 197 and 280: a failed record stays named: ${name}`, t => {
    const s = scene(t, options);
    act(s);
    assert.match(s.line() ?? 'named nowhere', /for #501, assignment g1-501,/);
  });
}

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
