'use strict';

// Agent UAT starts as each PR lands, in parallel with the gate lane. A landed task whose owed agent
// UAT has not started is flagged (AGENT_UAT_UNSTARTED, work queue) and a new G0 or G1 assignment is
// refused until its start (STARTED) is recorded or the finding is disposed with a reason. A started
// UAT, however long, never blocks, and G2 never waits. Rows follow the G0 plan's closure matrix.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const state = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');
const cli = require('../../skills/github-program-reconciler/scripts/programme.cjs');
const { FakeGitHub } = require('./toolkit-programme-fake-github.cjs');

const HEAD = 'c'.repeat(40);
const OLDER = 'd'.repeat(40);
const LANDED = 423;
const TASK = 424;
const controller = { session: 'controller-1', prefix: 'INT-TK421-' };
const { laneSettingsHome } = require('./support/lane-settings.cjs');
const temps = [];
const tmp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-uat-lane-')); temps.push(dir); return dir; };
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const record = (agentState, head = HEAD) => ({ state: agentState, at_head: head, evidence: 'evidence/uat-423-agent/REPORT.md' });

// Task #423 landed (PR #22 merged at HEAD, a UAT owed there); task #424 waits for its next gate.
// `readers`: the binding's min_toolkit reads the keys added after the readers-first release.
function fixture({ agent = null, uat = { state: 'PENDING', at_head: HEAD }, readers = true } = {}) {
  const repository = 'acme/app';
  const github = new FakeGitHub({ repository, store: 'acme/state-store' });
  const catalogue = [LANDED, TASK].map((issue, i) => ({ issue, class: 'COMMITTED', parent: 421, order: i + 1 }));
  const binding = state.validateBinding({
    schema: state.SCHEMA.bindingV2, repository, governance: 'enabled', parents: [{ issue: 421, record_prefix: 'INT-TK421-' }],
    store: { kind: 'github', repository: 'acme/state-store', branch: 'main', path: `state/${repository}/` }, required_checks: ['validate'], ...(readers ? { min_toolkit: require('../../skills/github-program-reconciler/scripts/programme-readers.cjs').NEW_READERS_SINCE } : {}),
  });
  github.addIssue(421, { body: '## CURRENT\n' });
  for (const outcome of catalogue) github.addIssue(outcome.issue, { parent: 421 });
  github.addPr(22, { head: HEAD, merged: true, state: 'MERGED', body: `Refs #${LANDED}` });
  const store = new state.StateStore({ transport: github, store: binding.store, now: () => new Date(github.clock).toISOString(), toolkitVersion: '3.9.0', readers });
  store.write('parent', 421, state.claimDocument(state.newParent({ repository, parentIssue: 421, outcomes: catalogue }), controller, {}), { sha: null, previous: null });
  const landed = state.newChild({ repository, outcome: catalogue[0] });
  Object.assign(landed, { lifecycle: 'ACTIVE', pr: { ...landed.pr, number: 22 }, uat, private: { ...landed.private, ...(agent ? { agent_uat: agent } : {}) } });
  store.write('child', LANDED, landed, { sha: null, previous: null });
  store.write('child', TASK, state.newChild({ repository, outcome: catalogue[1] }), { sha: null, previous: null });
  // One attention cache folder per fixture, so a later command reads what an earlier one wrote.
  // Gate starts on several tasks: this computer has 9 lanes, Toolkit's default.
  const fx = { github, store, binding, output: '', attentionDir: tmp(), lanesHome: laneSettingsHome({ repository, directory: tmp() }) };
  fx.parent = () => store.read('parent', 421).doc;
  fx.child = n => store.read('child', n).doc;
  // As the controller (the default), or with no session for a read such as attention.
  fx.run = (argv, { controllerRun = true, environment = {}, home } = {}) => {
    fx.output = '';
    const deps = { transport: github, binding, originUrl: 'https://github.com/acme/app.git', settingsHome: fx.lanesHome, repoRoot: tmp(), toolkitVersion: '3.9.0', lockFile: path.join(tmp(), 'pass.lock'),
      attentionDir: fx.attentionDir, environment, ...(home ? { home } : {}), localAppData: tmp(), now: () => new Date(github.clock).toISOString(), stdout: { write: text => { fx.output += text; } }, stderr: { write: () => {} } };
    try {
      cli.main([...argv, ...(controllerRun ? ['--session', controller.session, '--controller'] : []), '--json'], deps);
      return { result: JSON.parse(fx.output.split(/\n(?=\{)/).at(-1)), error: null };
    } catch (error) { return { result: null, error }; }
  };
  fx.sweep = () => { const run = fx.run(['reconcile', '--apply']); assert.equal(run.error, null, run.error?.message); return run.result; };
  // A full pass with the open PR list read (refreshFacts), as a holder's refresh runs it.
  fx.refreshPass = () => new state.Reconciler({ store, reader: new state.ProgrammeGraphReader({ transport: github, repository }), mutator: new state.GitHubMutator({ transport: github, repository }),
    binding, writer: state.refreshWriter(fx.parent()), toolkitVersion: '3.9.0', refreshFacts: true, now: () => new Date(github.clock).toISOString() }).run({ apply: true });
  fx.finding = () => fx.parent().attention.find(entry => entry.code === 'AGENT_UAT_UNSTARTED' && entry.issue === LANDED) || null;
  fx.open = () => { const entry = fx.finding(); return Boolean(entry && ['new', 'acknowledged'].includes(entry.state)); };
  fx.patch = value => { const file = path.join(tmp(), 'patch.json'); fs.writeFileSync(file, JSON.stringify(value)); return file; };
  fx.recordAgent = agentState => {
    const run = fx.run(['update', '--issue', String(LANDED), '--patch', fx.patch({ private: { agent_uat: record(agentState) } })]);
    assert.equal(run.error, null, run.error?.message);
  };
  fx.assign = (role, id, issue = TASK) => fx.run(['assign', '--issue', String(issue), '--role', role, '--assignment', id]);
  return fx;
}

test('row 1: an unstarted agent UAT refuses a new G0 or G1 assignment and writes nothing', () => {
  const fx = fixture();
  fx.sweep();
  assert.equal(fx.open(), true, 'the sweep flags the landed task');
  assert.equal(fx.finding().head, HEAD, 'bound to the owed UAT\'s head');
  const before = JSON.stringify(fx.child(TASK));
  for (const [role, id] of [['G0', 'g0-a1'], ['G1', 'g1-a1']]) {
    const { error } = fx.assign(role, id);
    assert.equal(error?.code, 'AGENT_UAT_UNSTARTED', role);
    assert.match(error.message, new RegExp(`#${LANDED} at ${HEAD.slice(0, 7)} has not started`));
    assert.match(error.message, /record its start .*STARTED.*dispose --finding [0-9a-f]{12}/);
    assert.equal(JSON.stringify(fx.child(TASK)), before, `${role}: nothing written`);
  }
  // Reopening an accepted G1 opens a new G1 assignment: refused too.
  fx.store.mutate('child', TASK, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, lifecycle: 'ACTIVE', gate: { ...doc.gate, role: 'G1', state: 'RETIRED', assignment: { id: 'g1-old', role: 'G1' } } }) });
  const accepted = JSON.stringify(fx.child(TASK));
  const reopened = fx.run(['reopen', '--issue', String(TASK), '--reason', 'correction', '--assignment', 'g1-fix']);
  assert.equal(reopened.error?.code, 'AGENT_UAT_UNSTARTED');
  assert.equal(JSON.stringify(fx.child(TASK)), accepted, 'reopen: nothing written');
});

// G2 M1 on PR 1751: reopen read the hold against the accepted gate's old role, before --role applied, so
// `reopen --role G1` on an accepted G2 assigned G1 past an unstarted agent UAT, and `--role G2` on an
// accepted G1 was wrongly refused. The hold reads the role the new assignment will have.
test('red-first (#1467): reopen --role is held by an unstarted agent UAT by the role it names', () => {
  for (const [from, to, held] of [['G2', 'G1', true], ['G1', 'G2', false], ['G2', 'G0', true]]) {
    const fx = fixture();
    fx.sweep();
    assert.equal(fx.open(), true, 'the sweep flags the landed task');
    fx.store.mutate('child', TASK, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, lifecycle: 'ACTIVE', gate: { ...doc.gate, role: from, state: 'RETIRED', assignment: { id: `${from.toLowerCase()}-old`, role: from } } }) });
    const accepted = JSON.stringify(fx.child(TASK));
    const run = fx.run(['reopen', '--issue', String(TASK), '--reason', 'next gate', '--role', to, '--assignment', `${to.toLowerCase()}-new`]);
    if (held) {
      assert.equal(run.error?.code, 'AGENT_UAT_UNSTARTED', `${from} reopened as ${to}`);
      assert.match(run.error.message, new RegExp(`^${to} not assigned`));
      assert.equal(JSON.stringify(fx.child(TASK)), accepted, `${from} reopened as ${to}: nothing written`);
    } else {
      assert.equal(run.error, null, `${from} reopened as ${to}: ${run.error?.message}`);
      assert.equal(fx.child(TASK).gate.role, to);
    }
  }
});

test('row 2: recording the start lets the assignment through at once, before the next sweep', () => {
  const fx = fixture();
  fx.sweep();
  fx.recordAgent('STARTED');
  assert.equal(fx.open(), true, 'the stored finding is stale until the next pass');
  const { error } = fx.assign('G1', 'g1-a1');
  assert.equal(error, null, error?.message);
  assert.equal(fx.child(TASK).gate.state, 'ASSIGNED');
  fx.sweep();
  assert.equal(fx.finding().state, 'resolved', 'the next pass clears it');
});

test('row 3: a started agent UAT that never finishes never blocks and is never flagged', () => {
  const fx = fixture({ agent: record('STARTED') });
  fx.sweep();
  assert.equal(fx.finding(), null);
  for (const [role, id] of [['G0', 'g0-a1']]) assert.equal(fx.assign(role, id).error, null, role);
  fx.run(['interrupt', '--issue', String(TASK), '--reason', 'next gate']);
  assert.equal(fx.assign('G1', 'g1-a1').error, null, 'G1');
});

test('row 4: G2 is never held by an unstarted agent UAT', () => {
  const fx = fixture();
  fx.sweep();
  assert.equal(fx.open(), true);
  const { error } = fx.assign('G2', 'g2-a1');
  assert.equal(error, null, error?.message);
});

test('row 5: a finding disposed with a reason no longer blocks, and attention keeps the reason', () => {
  const fx = fixture();
  fx.sweep();
  const { id } = fx.finding();
  const reason = 'Owner: hold this UAT until the laptop is back';
  assert.equal(fx.run(['dispose', '--finding', id, '--reason', reason]).error, null);
  const { error } = fx.assign('G0', 'g0-a1');
  assert.equal(error, null, error?.message);
  assert.equal(fx.parent().private.attention_notes[id], reason);
  fx.sweep();
  assert.equal(fx.finding().state, 'disposed', 'stays disposed while the condition holds');
});

test('a repeated assign of an assignment already issued is not a new gate start', () => {
  const fx = fixture({ agent: record('STARTED') });
  assert.equal(fx.run(['assign', '--issue', String(TASK), '--role', 'G1', '--assignment', 'g1-a1', '--queue-skip', 'INT-TEST-1']).error, null);
  fx.store.mutate('child', LANDED, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, private: { ...doc.private, agent_uat: undefined } }) });
  fx.sweep();
  assert.equal(fx.open(), true);
  assert.equal(fx.assign('G1', 'g1-a1').error, null, 'the same order again changes nothing and is not refused');
  assert.equal(fx.assign('G1', 'g1-a2', LANDED).error?.code, 'AGENT_UAT_UNSTARTED', 'a new one on another task is');
});

// Row 6: the sweep raises the finding only while the landed task owes an unstarted agent UAT.
for (const [name, options, raised] of [
  ['N: no UAT owed', { uat: { state: 'NOT_REQUIRED', at_head: null } }, false],
  ['U: owed, nothing recorded', {}, true],
  ['U: a record at an older head only', { agent: record('PASSED', OLDER) }, true],
  ['S: STARTED at the head', { agent: record('STARTED') }, false],
  ['F: FAILED at the head', { agent: record('FAILED') }, false],
  ['P: PASSED at the head', { agent: record('PASSED') }, false],
  ['P: OWNER_ONLY at the head', { agent: record('OWNER_ONLY') }, false],
]) test(`row 6 sweep, ${name}: ${raised ? 'raised' : 'none'}`, () => {
  const fx = fixture(options);
  const report = fx.sweep();
  assert.equal(fx.open(), raised);
  if (raised) {
    const entry = report.findings.find(finding => finding.code === 'AGENT_UAT_UNSTARTED');
    assert.match(entry.detail, /agent UAT on PR #22 has not started/);
    assert.equal(state.workQueue(fx.parent().attention).some(item => item.code === 'AGENT_UAT_UNSTARTED'), true, 'it is on the work queue');
  }
});

test('row 6: a raised finding clears on STARTED, FAILED or PASSED, and a new owed head is a new finding', () => {
  for (const agentState of ['STARTED', 'FAILED', 'PASSED']) {
    const fx = fixture();
    fx.sweep();
    fx.recordAgent(agentState);
    fx.sweep();
    assert.equal(fx.finding().state, 'resolved', agentState);
  }
  const fx = fixture({ agent: record('STARTED') });
  fx.store.mutate('child', LANDED, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, uat: { state: 'PENDING', at_head: OLDER } }) });
  fx.github.prs.get(22).head = OLDER;
  fx.sweep();
  assert.equal(fx.finding().head, OLDER, 'owed again at a new head: flagged for that head');
});

test('row 7: STARTED is a valid agent record that only the controller writes', () => {
  const fx = fixture();
  const doc = fx.child(LANDED);
  const next = state.applyPatch('child', doc, { private: { agent_uat: record('STARTED') } }, { writer: controller, parentDoc: fx.parent() });
  assert.deepEqual(state.validateChild(next), []);
  assert.equal(state.uatOwer(next), 'agent', 'a started UAT is still the agent\'s');
  const executor = { session: 'executor', prefix: 'BUILD-' };
  assert.throws(() => state.applyPatch('child', doc, { private: { agent_uat: record('STARTED') } }, { writer: executor, parentDoc: fx.parent() }), { code: 'ROLE_REFUSED' });
  // The owner's PASS still needs the agent's PASS or OWNER_ONLY: STARTED is not enough.
  assert.throws(() => state.applyPatch('child', next, { uat: { state: 'PASSED', at_head: HEAD } }, { writer: controller, parentDoc: fx.parent() }), { code: 'UAT_AGENT_FIRST' });
});

test('row 8: the board and the task page tell a started agent UAT from one not started', () => {
  const cells = fx => {
    const row = fx.github.issues.get(421).body.split('\n').find(line => line.startsWith('|') && line.includes(`|#${LANDED}|`)).slice(1, -1).split('|');
    const prRow = fx.github.issues.get(LANDED).body.split('\n').find(line => /^\|[^|]*\|#22\|/.test(line)).split('|')[3];
    return [row[2], row[3], prRow];
  };
  const fresh = fixture();
  fresh.sweep();
  assert.deepEqual(cells(fresh), ['NEXT UP', 'Agent: UAT on PR #22 owed, not started', 'MERGED · Agent UAT owed, not started']);
  fresh.recordAgent('STARTED');
  fresh.sweep();
  assert.deepEqual(cells(fresh), ['WORKING · IN PROGRESS · 0 lanes', 'Agent: UAT on PR #22', 'MERGED · Agent UAT owed, started'], 'the write stamps the start\'s time, so the agent UAT reads as work in progress for a day');
  fresh.recordAgent('FAILED');
  fresh.sweep();
  assert.deepEqual(cells(fresh), ['NEXT UP', 'Agent: UAT failed on PR #22', 'MERGED · Agent UAT owed']);
  // Until the binding's min_toolkit reads `agent_uat.at`, no write adds it (older copies refuse it), so a
  // started agent UAT reads as owed and started, not at work.
  const older = fixture({ readers: false });
  older.sweep();
  older.recordAgent('STARTED');
  older.sweep();
  assert.equal(older.child(LANDED).private.agent_uat.at, undefined);
  assert.deepEqual(cells(older), ['NEXT UP', 'Agent: UAT on PR #22 owed, started', 'MERGED · Agent UAT owed, started']);
});

// The agent's record names the owed UAT's head (uatOwer reads only that head). A write that records a
// result at another head is refused, so the UAT is not left silently the agent's.
test('a started record at another head than the owed UAT is refused on write, naming both short heads, and nothing is written', () => {
  const fx = fixture();
  fx.sweep();
  const before = JSON.stringify(fx.child(LANDED));
  const run = fx.run(['update', '--issue', String(LANDED), '--patch', fx.patch({ private: { agent_uat: record('STARTED', OLDER) } })]);
  assert.ok(run.error, 'a record at a head other than the owed UAT\'s is refused');
  assert.equal(run.error.code, 'AGENT_UAT_HEAD_MISMATCH');
  assert.match(run.error.message, new RegExp(`${OLDER.slice(0, 7)}.*${HEAD.slice(0, 7)}`));
  assert.equal(JSON.stringify(fx.child(LANDED)), before, 'nothing written');
});

// The other side: a write that only moves the owed UAT to a new head keeps the older record as it is (the
// record is not written, so the head rule does not apply), and the UAT is the agent's again.
test('a write that only moves the owed UAT keeps an older agent record, and the UAT is the agent\'s again', () => {
  const fx = fixture();
  fx.sweep();
  fx.recordAgent('STARTED');
  const moved = fx.run(['update', '--issue', String(LANDED), '--patch', fx.patch({ uat: { state: 'PENDING', at_head: OLDER } })]);
  assert.equal(moved.error, null, moved.error?.message);
  const child = fx.child(LANDED);
  assert.deepEqual([child.uat.at_head, child.private.agent_uat.at_head], [OLDER, HEAD]);
  assert.equal(state.uatOwer(child), 'agent', 'a UAT owed at a new head is the agent\'s again');
});

// The lane check's own paths, each pinned by one test (each fails when its guard is removed).
test('a reopen of a submitted or owner-waiting gate is not held by an unstarted agent UAT', () => {
  for (const gateState of ['SUBMITTED', 'WAITING_OWNER']) {
    const fx = fixture();
    fx.sweep();
    assert.equal(fx.open(), true, `${gateState}: the finding is open`);
    fx.store.mutate('child', TASK, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, lifecycle: 'ACTIVE', gate: { ...doc.gate, role: 'G1', state: gateState, assignment: { id: 'g1-a1', role: 'G1' } } }) });
    const { error } = fx.run(['reopen', '--issue', String(TASK), '--reason', 'correction']);
    assert.equal(error, null, `${gateState}: ${error?.message}`);
    assert.equal(fx.child(TASK).gate.state, 'ACTIVE', `${gateState}: the reopen goes through`);
  }
});

test('an open PR list that could not be read raises no AGENT_UAT_UNSTARTED, and the next pass that reads it does', () => {
  const fx = fixture();
  const request = fx.github.request.bind(fx.github);
  fx.github.request = (method, path, ...rest) => method === 'GET' && /pulls\?state=open/.test(path) ? { status: 502, json: null, headers: {} } : request(method, path, ...rest);
  fx.refreshPass();
  assert.equal(fx.finding(), null, 'nothing is flagged on a pass that did not read every open PR');
  fx.github.request = request;
  fx.refreshPass();
  assert.equal(fx.open(), true, 'the same owed UAT is flagged once the open PRs are read');
});

test('a landed task whose issue is closed raises no AGENT_UAT_UNSTARTED', () => {
  const control = fixture();
  control.sweep();
  assert.equal(control.open(), true, 'control: the open landed task is flagged');
  const fx = fixture();
  Object.assign(fx.github.issues.get(LANDED), { state: 'closed', closed_at: new Date(fx.github.clock).toISOString() });
  fx.sweep();
  assert.equal(fx.finding(), null, 'the closed task is skipped');
});

test('a finding at an older head holds no assignment once the owed UAT has moved to a new head', () => {
  const fx = fixture();
  fx.sweep();
  assert.equal(fx.finding().head, HEAD);
  assert.equal(fx.assign('G1', 'g1-a1').error?.code, 'AGENT_UAT_UNSTARTED', 'control: held at the flagged head');
  fx.store.mutate('child', LANDED, { writer: controller, parentDoc: fx.parent(), change: doc => ({ ...doc, uat: { state: 'PENDING', at_head: OLDER } }) });
  assert.equal(fx.open(), true, 'the stored finding names the old head until the next pass');
  assert.equal(fx.assign('G1', 'g1-a1').error, null, 'the UAT is owed at a new head with nothing recorded, so the old finding holds nothing');
});

test('an owed agent UAT with no head is never flagged and holds no assignment', () => {
  const fx = fixture({ uat: { state: 'PENDING', at_head: null } });
  const report = fx.sweep();
  assert.equal(fx.finding(), null, 'no head, no finding');
  assert.equal(report.findings.some(entry => entry.code === 'AGENT_UAT_UNSTARTED'), false);
  assert.equal(fx.assign('G1', 'g1-a1').error, null, 'and nothing waits for it');
});

// #1430 row 1: a landing whose agent UAT is owed cannot end quietly. Each accepted controller write
// patches this computer's attention cache with the task's owed, unstarted agent UAT, so the turn-end
// owed check lists it at that same turn end; recording STARTED clears it. Red on the parent (67b33a5):
// the cache held no agent UATs, so only the next sweep's work-queue finding named it, hours later.
test('S3.3 and S3.4: an accepted update that leaves the agent UAT owed lists it in the cache at once; recording STARTED clears it', () => {
  const cache = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
  const fx = fixture({ agent: record('STARTED') });
  const listed = () => cache.readCache('acme/app', { attentionDir: fx.attentionDir })?.agent_uats;
  fx.sweep(); // the landed PR reads as merged
  assert.equal(fx.run(['attention'], { controllerRun: false }).error, null);
  assert.deepEqual(listed(), [], 'attention writes the whole list: nothing owed while STARTED is recorded');
  // The UAT is recorded owed at a new head, with no agent UAT there.
  const moved = fx.run(['update', '--issue', String(LANDED), '--patch', fx.patch({ uat: { state: 'PENDING', at_head: OLDER } })]);
  assert.equal(moved.error, null, moved.error?.message);
  assert.deepEqual(listed(), [{ issue: LANDED, at_head: OLDER, pr: null }]);
  // Its start recorded at that head clears it.
  const started = fx.run(['update', '--issue', String(LANDED), '--patch', fx.patch({ private: { agent_uat: record('STARTED', OLDER) } })]);
  assert.equal(started.error, null, started.error?.message);
  assert.deepEqual(listed(), []);
  // A full attention read of an unstarted one names its PR.
  const owed = fixture();
  owed.sweep();
  assert.equal(owed.run(['attention'], { controllerRun: false }).error, null);
  assert.deepEqual(cache.readCache('acme/app', { attentionDir: owed.attentionDir }).agent_uats, [{ issue: LANDED, at_head: HEAD, pr: 22 }]);
});

// #1430 S4 row 9: an agent UAT start the Claude desktop app refused is no start. The STARTED record is
// refused while this chat's own transcript shows that refusal (WAITING_LAUNCH), and goes ahead with a
// note when the transcript cannot be read. Red on 372a1bc: every STARTED record was written.
const CHAT = '00000000-0000-4000-8000-0000000000d1';
const REFUSED = "Start sessions only on the user's own words to you here; this turn runs an automated event, another session's message, or the task another session gave you.";
// A Claude Code config folder holding this chat's transcript: start calls [title, prompt, refused?].
function chat(fx, starts) {
  const config = tmp();
  const folder = path.join(config, 'projects', 'fixture');
  fs.mkdirSync(folder, { recursive: true });
  const at = new Date(new Date(fx.github.clock).getTime() - 3600000).toISOString();
  const rows = starts.flatMap(([title, prompt, refused], index) => [
    { type: 'assistant', sessionId: CHAT, timestamp: at, message: { role: 'assistant', content: [{ type: 'tool_use', id: `toolu_${index}`, name: 'mcp__ccd_session__start_session', input: { title, prompt } }] } },
    { type: 'user', sessionId: CHAT, timestamp: at, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `toolu_${index}`, ...(refused ? { content: refused === true ? REFUSED : refused, is_error: true } : { content: `Started session "${title}" (session_id: local_00000000-0000-4000-8000-000000000009, name: u).` }) }] } },
  ]);
  fs.writeFileSync(path.join(folder, `${CHAT}.jsonl`), `${rows.map(row => JSON.stringify(row)).join('\n')}\n`);
  return { CLAUDE_CONFIG_DIR: config, CLAUDE_CODE_SESSION_ID: CHAT };
}
const UAT_BRIEF = `Agent UAT: #${LANDED} at ${HEAD}\nTry the landed change.`;
const started = (fx, environment, agentState = 'STARTED') => fx.run(['update', '--issue', String(LANDED), '--patch', fx.patch({ private: { agent_uat: record(agentState) } })], { environment });

test('S4.11 a STARTED record for a UAT whose start the app refused is refused, and nothing is written', () => {
  const fx = fixture();
  const run = started(fx, chat(fx, [['Agent UAT #423', UAT_BRIEF, true]]));
  assert.equal(run.error?.code, 'WAITING_LAUNCH');
  assert.match(run.error.message, /The agent UAT start for #423, "Agent UAT #423", was refused by the app and has not started since\. Nothing was written\. It waits for the owner's next message, which needs no ask: start it first in that turn, before any other tool call, then record STARTED\.$/);
  assert.doesNotMatch(run.error.message, /say go/);
  assert.equal(fx.child(LANDED).private.agent_uat, undefined, 'the store is unchanged');
});

// #1808 row 214: a start the safety check denied waits for the owner's next message like any refused start; only the
// owner's No holds it for their yes.
test('S4.11b a UAT start the app\'s safety check denied is refused a STARTED record too, and waits for the owner\'s next message', () => {
  const DENIED = 'Permission for this action was denied by the Claude Code auto mode classifier. Reason: [External System Writes].';
  const fx = fixture();
  const run = started(fx, chat(fx, [['Agent UAT #423', UAT_BRIEF, DENIED]]));
  assert.equal(run.error?.code, 'WAITING_LAUNCH');
  assert.match(run.error.message, /was refused by the app and has not started since\. Nothing was written\. It waits for the owner's next message, which needs no ask/);
  assert.equal(fx.child(LANDED).private.agent_uat, undefined, 'the store is unchanged');
  const again = fixture();
  assert.equal(started(again, chat(again, [['Agent UAT #423', UAT_BRIEF, DENIED], ['Agent UAT #423', UAT_BRIEF, false]])).error, null, 'started at the owner\'s next message');
  // The owner's No holds it until they bring it up again.
  const NO = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file).";
  const no = fixture();
  const held = started(no, chat(no, [['Agent UAT #423', UAT_BRIEF, NO]]));
  assert.equal(held.error?.code, 'WAITING_LAUNCH');
  assert.match(held.error.message, /was refused by the owner and has not started since\. Nothing was written\. Only the owner brings it up again: wait for their yes/);
});

test('S4.12 a later start of that title, another task\'s UAT, a PASSED record and a brief with no Agent UAT line are written', () => {
  for (const [why, starts, agentState] of [
    ['started again after the refusal', [['Agent UAT #423', UAT_BRIEF, true], ['Agent UAT #423', UAT_BRIEF, false]], 'STARTED'],
    ['the refused UAT is another task\'s', [['Agent UAT #424', `Agent UAT: #${TASK}\nTry it.`, true]], 'STARTED'],
    ['a PASSED record is not checked', [['Agent UAT #423', UAT_BRIEF, true]], 'PASSED'],
    ['the refused brief has no Agent UAT line (accepted gap)', [['Agent UAT #423', 'Try the landed change of #423.', true]], 'STARTED'],
  ]) {
    const fx = fixture();
    const run = started(fx, chat(fx, starts), agentState);
    assert.equal(run.error, null, `${why}: ${run.error?.message}`);
    assert.equal(fx.child(LANDED).private.agent_uat.state, agentState, why);
    assert.equal(run.result.note, undefined, why);
  }
});

// G2 Low on PR 1658 (L3): update's WAITING_LAUNCH read and the turn-end read skipped copied rows by
// different rules, so a continuation's copied refusals could block here while the turn end did not list
// them, or the other way round. Both now read the same start calls (the turn end's scanTranscript): a
// continuation's copied rows count unless the chat they name went on after this one began.
test('S4.12b a refusal copied in from a chat that went on blocks nothing, as the turn end reads it; one from a chat that stopped still blocks', () => {
  const OTHER = '00000000-0000-4000-8000-0000000000d2';
  const owed = require('../scripts/toolkit-owed-check-hook.cjs');
  const waitingModule = require('../scripts/toolkit-claude-waiting-launches.cjs');
  for (const [why, otherAfterBegan, expected] of [['the chat it was copied from went on', true, null], ['the chat it was copied from stopped', false, 'WAITING_LAUNCH']]) {
    const fx = fixture();
    const config = tmp();
    const folder = path.join(config, 'projects', 'fixture');
    fs.mkdirSync(folder, { recursive: true });
    const clock = new Date(fx.github.clock).getTime();
    const at = hours => new Date(clock - hours * 3600000).toISOString();
    const rows = [
      // Copied in from OTHER (a continuation under a new id): the refused UAT start.
      { type: 'assistant', sessionId: CHAT, requestSessionId: OTHER, timestamp: at(3), message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_c', name: 'mcp__ccd_session__start_session', input: { title: 'Agent UAT #423', prompt: UAT_BRIEF } }] } },
      { type: 'user', sessionId: CHAT, timestamp: at(3), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_c', content: REFUSED, is_error: true }] } },
      // This chat's own first turn: when it began.
      { type: 'assistant', sessionId: CHAT, timestamp: at(2), message: { role: 'assistant', content: [{ type: 'text', text: 'Carrying on.' }] } },
    ];
    fs.writeFileSync(path.join(folder, `${CHAT}.jsonl`), `${rows.map(row => JSON.stringify(row)).join('\n')}\n`);
    fs.writeFileSync(path.join(folder, `${OTHER}.jsonl`), `${JSON.stringify({ type: 'user', sessionId: OTHER, timestamp: at(otherAfterBegan ? 1 : 4), message: { role: 'user', content: 'next' } })}\n`);
    const environment = { CLAUDE_CONFIG_DIR: config, CLAUDE_CODE_SESSION_ID: CHAT };
    // The turn end's own read of the same transcript agrees.
    const turnEnd = waitingModule.waitingLaunches({ ...owed.scanTranscript(path.join(folder, `${CHAT}.jsonl`), CHAT, clock).starts, nowMs: clock }).entries.length;
    assert.equal(turnEnd, expected ? 1 : 0, `turn end: ${why}`);
    const run = started(fx, environment);
    assert.equal(run.error?.code ?? null, expected, `update: ${why}: ${run.error?.message}`);
  }
});

// #1808 row 280: a dropped start is no longer named, but it never went through. Red on f3749fd: none could be dropped.
test('red-first (#1808 row 280): a UAT start that was refused and then dropped is refused a STARTED record too, until it goes through', () => {
  const waiting = require('../scripts/toolkit-claude-waiting-launches.cjs');
  const owed = require('../scripts/toolkit-owed-check-hook.cjs');
  const fx = fixture();
  const home = tmp();
  const nowMs = new Date(fx.github.clock).getTime();
  const environment = chat(fx, [['Agent UAT #423', UAT_BRIEF, true]]);
  owed.chatMemory(CHAT, { home }).write({});
  const say = args => { let out = ''; waiting.main(args, { environment, home, nowMs, stdout: { write: text => { out += text; } } }); return out; };
  assert.match(say(['drop', /ref ([0-9a-f]{6})\)/.exec(say(['list']))[1], '--because', 'not needed']), /^Dropped: /);
  const record1 = env => fx.run(['update', '--issue', String(LANDED), '--patch', fx.patch({ private: { agent_uat: record('STARTED') } })], { environment: env, home });
  const run = record1(environment);
  assert.equal(run.error?.code, 'WAITING_LAUNCH');
  assert.match(run.error.message, /was refused by the app and then dropped \(not needed\), so it has not started\. Nothing was written\./);
  assert.equal(fx.child(LANDED).private.agent_uat, undefined, 'the store is unchanged');
  assert.equal(record1(chat(fx, [['Agent UAT #423', UAT_BRIEF, true], ['Agent UAT #423', UAT_BRIEF, false]])).error, null, 'started after all');
});

test('S4.13 outside a Claude Code chat, or with no readable transcript, the STARTED record is written with one note', () => {
  const fx = fixture();
  const none = started(fx, {});
  assert.equal(none.error, null, none.error?.message);
  assert.match(none.result.note, /not a Claude Code chat \(no CLAUDE_CODE_SESSION_ID\), so refused session starts were not checked/);
  const missing = started(fixture(), { CLAUDE_CONFIG_DIR: tmp(), CLAUDE_CODE_SESSION_ID: CHAT });
  assert.match(missing.result.note, /no transcript for this chat was found/);
  const config = tmp();
  fs.mkdirSync(path.join(config, 'projects', 'fixture', `${CHAT}.jsonl`), { recursive: true });
  const unreadable = started(fixture(), { CLAUDE_CONFIG_DIR: config, CLAUDE_CODE_SESSION_ID: CHAT });
  assert.equal(unreadable.error, null);
  assert.match(unreadable.result.note, /this chat's transcript could not be read/);
});

test('S4.14 the role check comes first: a session that does not hold the parent is refused as before', () => {
  const fx = fixture();
  const environment = chat(fx, [['Agent UAT #423', UAT_BRIEF, true]]);
  const argv = ['update', '--issue', String(LANDED), '--patch', fx.patch({ private: { agent_uat: record('STARTED') } }), '--session', 'someone-else', '--controller'];
  const refused = fx.run(argv, { controllerRun: false, environment });
  const plain = fx.run(argv, { controllerRun: false });
  assert.ok(refused.error && refused.error.code !== 'WAITING_LAUNCH', refused.error?.code);
  assert.equal(refused.error.code, plain.error?.code);
});

// G2 Low on PR 1644 (R2-L7): AGENT_UAT_UNSTARTED's own next step offers a reasoned dispose, but the cache's
// agent-UAT list ignored it, so a disposed one still stopped every controller session once per head.
test('R2-L7: a disposed AGENT_UAT_UNSTARTED leaves the cached agent-UAT list at that head; a new head lists it again', () => {
  const cache = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
  const fx = fixture();
  const listed = () => cache.readCache('acme/app', { attentionDir: fx.attentionDir })?.agent_uats;
  fx.refreshPass();
  const entry = fx.finding();
  assert.ok(entry && entry.state === 'new', 'the sweep raised it');
  assert.equal(fx.run(['attention'], { controllerRun: false }).error, null);
  assert.deepEqual(listed(), [{ issue: LANDED, at_head: HEAD, pr: 22 }], 'control: listed while not disposed');
  const disposed = fx.run(['dispose', '--finding', entry.id, '--reason', 'the owner runs this UAT by hand']);
  assert.equal(disposed.error, null, disposed.error?.message);
  assert.equal(fx.run(['attention'], { controllerRun: false }).error, null);
  assert.deepEqual(listed(), [], 'disposed at this head: not listed');
  // The UAT is owed at a new head: the dispose was for the old one.
  const moved = fx.run(['update', '--issue', String(LANDED), '--patch', fx.patch({ uat: { state: 'PENDING', at_head: OLDER } })]);
  assert.equal(moved.error, null, moved.error?.message);
  assert.deepEqual(listed(), [{ issue: LANDED, at_head: OLDER, pr: null }]);
});
