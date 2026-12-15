'use strict';

// What a takeover asks the owner before it waits, and what it hands the new controller: the open gate
// chats, the ones never started, and the free build slots, all from the records alone.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { fixture, state, wroteNothing, REPO, NEW, controller } = require('./programme-takeover-fixture.cjs');
const readers = require('../../skills/github-program-reconciler/scripts/programme-readers.cjs');

const HERE = 'a'.repeat(12);
const AWAY = 'b'.repeat(12);
const LOCAL = n => `local_00000000-0000-4000-8000-00000000000${n}`;
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const temporary = name => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), name)); temps.push(dir); return dir; };
const catalogue = numbers => numbers.map((issue, index) => ({ issue, class: 'COMMITTED', parent: 421, order: index + 1 }));

// A takeover world with tasks of its own. `tasks` maps an issue to a change of its fresh document.
function world(tasks, options = {}) {
  const fx = fixture({ ...options, outcomes: catalogue(Object.keys(tasks).map(Number)) });
  fx.task = (issue, change) => {
    const store = fx.other();
    const outcome = { issue, class: 'COMMITTED', parent: 421, order: 1 };
    const before = fx.aside(() => store.read('child', issue));
    const doc = change(before.doc || state.newChild({ repository: REPO, outcome }));
    fx.aside(() => store.write('child', issue, doc, { sha: before.sha, previous: before.doc, writer: controller, parentDoc: fx.parentDoc() }));
  };
  for (const [issue, change] of Object.entries(tasks)) fx.task(Number(issue), change);
  fx.wait(60);
  return fx;
}
// One gate, assigned an hour or more ago and, with `host`, recorded as launched there.
const gate = (assignment, role, { host = null, session = null, computer = null, active = false, done = false } = {}) => doc => {
  let next = state.assignGate(doc, { assignment, role, now: '2026-11-01T00:00:00.000Z' });
  if (host) next = state.recordGateSession(next, { assignment, host, session, computer });
  if (active) next.gate.state = 'ACTIVE';
  if (done) { next.gate.state = 'INTERRUPTED'; }
  return next;
};
const plain = value => JSON.parse(JSON.stringify(value));
const ask = (run, id) => run.result.asks.find(entry => entry.id === id);

test('a dry run whose only hold is the quiet wait asks the owner first; their yes takes over at once, their words kept', () => {
  const fx = fixture();
  fx.oldWrites();
  fx.wait(2);
  const dry = fx.dry();
  assert.equal(dry.error, null, dry.error?.message);
  assert.deepEqual([dry.result.ready, dry.result.holds.map(hold => hold.code)], [false, ['OLD_WRITER_ACTIVE']]);
  assert.deepEqual(dry.result.asks.map(entry => entry.id), ['old-controller-stopped'], 'the one question, with no gate away and no app named');
  const { question, options } = dry.result.asks[0];
  assert.equal(question, `Has the old controller (last write ${dry.result.stop.last_write.at}) stopped?`);
  assert.deepEqual(options.map(option => option.label), ['Yes, it has stopped: take over now', `No, or not sure: wait until ${dry.result.stop.quiet_at}`]);
  assert.match(options[0].then, /^run node ".*programme\.cjs" takeover --session desk-controller-2 --surface "test harness \(host evidence read\)" --next "read the repository map" --owner-stop "<the owner's answer, in their words>" --apply --controller$/);
  wroteNothing(fx, dry, 'the dry run');
  // The text form puts the question before any wait.
  const text = fx.run(['takeover', '--session', NEW, '--surface', 'test harness', '--next', 'read the map']).result;
  assert.match(text, /\nAsk the owner now, one card, before any wait:\n1\. Has the old controller \(last write [^)]+\) stopped\?\n {3}A\. Yes, it has stopped: take over now -> run node /);
  // The answer, one minute after the old controller's write.
  const done = fx.takeover(['--owner-stop', 'yes it stopped']);
  assert.equal(done.error, null, done.error?.message);
  assert.equal(done.result.parent.epoch, 2);
  assert.match(fx.records()[0].body, /old writer stopped: the owner said "yes it stopped"; its last own write is state commit/);
});

test('the owner is asked once: not after the quiet time, not with their words given, not where a takeover cannot go on', () => {
  const quiet = fixture();
  quiet.oldWrites();
  quiet.wait(11);
  assert.deepEqual([quiet.dry().result.ready, quiet.dry().result.asks], [true, []]);
  const said = fixture();
  said.oldWrites();
  assert.deepEqual(said.dry(['--owner-stop', 'it stopped']).result.asks, []);
  // Another account's parent: the owner's yes would not help, so nothing is asked.
  const other = fixture();
  other.oldWrites();
  other.github.login = 'someone-else';
  const refused = other.dry();
  assert.ok(refused.result.holds.some(hold => hold.code === 'ACCOUNT_MISMATCH'));
  assert.deepEqual(refused.result.asks, []);
  // Already the holder: there is no takeover to ask about.
  assert.deepEqual(fixture().dry([], { session: controller.session }).result.asks, []);
});

test('an unread source is asked about too, and the old controller writing after the record still refuses the claim', () => {
  const unread = fixture();
  unread.github.intercept(call => (call.path.includes('/activity?') ? { status: 500, json: {} } : undefined));
  const dry = unread.dry();
  assert.deepEqual(dry.result.holds.map(hold => hold.code), ['STOP_UNREADABLE']);
  assert.ok(ask(dry, 'old-controller-stopped'));
  const fx = fixture();
  fx.oldWrites();
  fx.before(call => call.method === 'GET' && /issues\/comments\/\d+$/.test(call.path), () => { fx.wait(1); fx.oldWrites('still here'); });
  const refused = fx.takeover(['--owner-stop', 'yes it stopped']);
  assert.equal(refused.error.code, 'OLD_WRITER_ACTIVE');
  assert.equal(fx.fence().epoch, 1);
});

test('a value with quotes, backticks or a dollar sign never breaks out of the printed command', () => {
  const fx = fixture();
  fx.oldWrites();
  const { result } = fx.run(['takeover', '--session', NEW, '--surface', 'the "big" `harness`', '--next', 'pay $5 $(now)', '--json']);
  assert.match(result.asks[0].options[0].then, / --surface "the 'big' 'harness'" --next "pay 5 \(now\)" --owner-stop /);
});

test('the dry run lists every open gate chat and launch never started, with its computer, from the records alone', () => {
  const fx = world({
    501: gate('g1-501', 'G1'),
    502: gate('g1-502', 'G1', { host: 'claude-code', session: LOCAL(2), computer: { id: HERE }, active: true }),
    503: gate('g2-503', 'G2', { host: 'claude-code', session: LOCAL(3), computer: { id: AWAY, name: 'desk-two' }, active: true }),
    504: gate('g1-504', 'G1', { host: 'claude-code', session: LOCAL(4), active: true }),
    505: gate('g1-505', 'G1', { host: 'claude-code-cloud', session: 'session-00000005', active: true }),
    506: gate('g1-506', 'G1', { host: 'claude-code', session: LOCAL(6), computer: { id: HERE }, done: true }),
    507: gate('g1-507', 'G1', { done: true }),
    508: gate('g0-508', 'G0', { host: 'codex-exec', done: true }),
    509: doc => doc,
  });
  const dry = fx.dry([], { deps: { here: { id: HERE, home: null, environment: {} } } });
  assert.equal(dry.error, null, dry.error?.message);
  assert.equal(dry.result.ready, true, 'an open gate is never a hold');
  assert.deepEqual(plain(dry.result.work.gates).map(entry => [entry.issue, entry.kind, entry.place, entry.computer, entry.route]), [
    [501, 'live', null, null, 'launch'],
    [502, 'live', 'here', null, 'message'],
    [503, 'live', 'elsewhere', 'desk-two', 'ask'],
    [504, 'live', 'unknown', null, 'ask'],
    [505, 'live', 'account', null, 'message'],
    [506, 'finished', 'here', null, 'archive'],
  ], 'a gate with no chat left (507 never launched, 508 a finished run) is not listed');
  assert.doesNotMatch(JSON.stringify(dry.result), /local_0/, 'the dry run names no session');
  wroteNothing(fx, dry, 'the dry run');
  // One card for both gates out of reach; none for what the records settle.
  const away = ask(dry, 'gates-elsewhere');
  assert.equal(away.question, 'This computer cannot reach these gate chats: #503 G2 (claude-code on the computer desk-two), #504 G1 (claude-code on a computer no record names). Still running there?');
  assert.match(away.options[1].then, /#503: assign --issue 503 --role G2 --assignment <new id> --supersede --reason "lost at the takeover: the owner said <their words>", then start it here; #504: /);
  const text = fx.run(['takeover', '--session', NEW, '--surface', 'test harness', '--next', 'read the map'], { here: { id: HERE, home: null, environment: {} } }).result;
  assert.match(text, /\nOpen gate chats the old controller leaves: 6\n- #501 G1 g1-501: ASSIGNED, assigned, never started\n- #502 G1 g1-502: ACTIVE, claude-code on this computer, last seen 2026-/);
});

test('a gate with no computer in its record is here when this computer recorded its launch', () => {
  const cache = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
  const attentionDir = temporary('takeover-cache-');
  const fx = world({ 501: gate('g1-501', 'G1', { host: 'claude-code', session: LOCAL(1), active: true }), 502: gate('g1-502', 'G1', { host: 'claude-code', session: LOCAL(2), active: true }) });
  assert.equal(cache.writeGateSession(REPO, { issue: 501, assignment: 'g1-501', host: 'claude-code', session: LOCAL(1) }, { attentionDir }), true);
  const { gates } = fx.dry([], { deps: { attentionDir } }).result.work;
  assert.deepEqual(gates.map(entry => [entry.issue, entry.place, entry.route]), [[501, 'here', 'message'], [502, 'unknown', 'ask']]);
});

test('a gate that has checkpointed was started, whatever its launch record says', () => {
  const fx = world({ 501: gate('g1-501', 'G1') });
  const { newJournal } = require('../../skills/github-program-reconciler/scripts/programme-checkpoint.cjs');
  const journal = newJournal({ repository: REPO, issue: 501, assignment: 'g1-501', hash: '1'.repeat(16) });
  const at = fx.now();
  fx.aside(() => fx.other().writeJournal(501, `g1-501--${'1'.repeat(16)}.json`, journal, {}));
  const [row] = fx.dry().result.work.gates;
  assert.deepEqual([row.place, row.route, row.seen], ['unknown', 'ask', at]);
});

test('the done line names each gate and the free build slots with the tasks to start, and shows no computer or session', () => {
  const tasks = { 501: gate('g1-501', 'G1'), 502: gate('g1-502', 'G1', { host: 'claude-code', session: LOCAL(2), computer: { id: HERE }, active: true }), 503: gate('g2-503', 'G2', { host: 'claude-code', session: LOCAL(3), computer: { id: AWAY, name: 'desk-two' }, active: true }) };
  for (let issue = 510; issue < 520; issue += 1) tasks[issue] = doc => doc;
  const fx = world(tasks);
  fx.github.addPr(900, { head: 'c'.repeat(40), body: 'Refs #510' });
  const before = fx.dry().result.work.slots;
  assert.deepEqual([before.cap, before.in_use, before.free], [9, 3, 6], 'one open PR and two builds with no PR');
  // The old controller assigns one more gate after the dry run: the done line still has it.
  fx.task(511, gate('g1-511', 'G1'));
  fx.wait(60);
  const done = fx.takeover([], { deps: { here: { id: HERE, home: null, environment: {} } } });
  assert.equal(done.error, null, done.error?.message);
  const line = done.result.done_line;
  assert.ok(line.includes('; open gate chats: #501 g1-501 (never started), #502 g1-502 (message it), #503 g2-503 (not reachable here), #511 g1-511 (never started); '), line);
  assert.ok(line.includes('; build slots: 4 of 9 in use, 5 free: start #512, #513, #514, #515, #516 now; '), line);
  assert.doesNotMatch(line, /desk-two|bbbbbbbbbbbb|local_/);
  assert.ok(done.result.owed.some(entry => entry === '#501 G1 g1-501: ASSIGNED, assigned, never started: start it now with this same assignment, then gate-session --issue 501 --assignment g1-501 --host <host> --host-session <id>.'), done.result.owed.join('\n'));
  assert.ok(done.result.owed.some(entry => entry.endsWith(`: message it (session ${LOCAL(2)}) that ${NEW} is now its controller and that it detaches itself from the old controller's chat; once it answers, gate-session --issue 502 --assignment g1-502 --seen.`)), 'the records name the chat to message');
  assert.ok(done.result.owed.includes('#510: its PR #900 is open: land it or give it its next gate before a new build.'), 'a PR that claims its task counts before any pass records it');
  assert.ok(done.result.owed.at(-1).startsWith('Start #512, #513, #514, #515, #516 now: 5 build slots free'));
});

test('a numeric lane setting limits the starts, a full cap names none, and a ready pull request is landed, not rebuilt', () => {
  const { TakeoverWork, slotsLine } = require('../../skills/github-program-reconciler/scripts/programme-takeover-work.cjs');
  const tasks = {};
  for (let issue = 510; issue < 516; issue += 1) tasks[issue] = doc => doc;
  tasks[510] = doc => ({ ...doc, pr: { ...doc.pr, number: 900, state: 'OPEN', head: 'c'.repeat(40) } });
  const fx = world(tasks);
  fx.github.addPr(900, { head: 'c'.repeat(40), body: 'Refs #510' });
  const read = lanes => new TakeoverWork({ store: fx.other(), transport: fx.github, repository: REPO, now: fx.now() }).read(fx.parentDoc(), { lanes }).slots;
  const two = read(3);
  assert.deepEqual([two.lanes_free, two.start.length, two.start.includes(510)], [2, 2, false]);
  assert.match(slotsLine(two), /^build slots: 1 of 9 in use, 8 free \(2 live lanes free\): start #51\d, #51\d now$/);
  assert.deepEqual(two.land, [{ issue: 510, pr: 900 }]);
  assert.equal(read('uncapped').lanes_free, null);
  for (let number = 901; number < 910; number += 1) fx.github.addPr(number, { head: 'd'.repeat(40), body: 'Refs #511', branch: `b-${number}` });
  assert.equal(slotsLine(read('uncapped')), 'build slots: 10 of 9 in use');
});

test('records that cannot be read stop no takeover: the done line says what was not read', () => {
  const fx = world({ 501: gate('g1-501', 'G1') });
  fx.github.intercept(call => (call.path.includes(`repos/${REPO}/pulls?state=open`) ? { status: 502, json: {} } : undefined));
  const done = fx.takeover();
  assert.equal(done.error, null, done.error?.message);
  assert.match(done.result.done_line, /; open gate chats and build slots: not read \([A-Z_]+\); /);
  assert.match(done.result.owed[0], /^The old controller's open gates and the free build slots were not read/);
});

test('the archive question appears only where this app has no allow line for it', () => {
  const home = temporary('takeover-home-');
  const settings = path.join(home, '.claude', 'settings.json');
  const write = permissions => { fs.mkdirSync(path.dirname(settings), { recursive: true }); fs.writeFileSync(settings, JSON.stringify({ permissions })); };
  const run = (app = 'claude-code') => ask(fixture().dry([], { deps: { here: { id: HERE, home, environment: {} }, settingsHome: { repositoryId: 'R_takeover_test', registryOptions: { testOnly: true, stateDirectory: temporary('takeover-state-') }, app } } }), 'archive-finished-chats');
  const asked = run();
  assert.equal(asked.question, 'Archive finished gate chats without asking, for this chat?');
  assert.match(asked.options[0].then, /quote the answer in an OWNER-DECISION record on #421; it covers this controller chat until it ends/);
  for (const line of ['mcp__ccd_session_mgmt__archive_session', 'mcp__ccd_session_mgmt', 'mcp__ccd_session_mgmt__*']) { write({ allow: [line] }); assert.equal(run(), undefined, line); }
  // A line for another tool of the same app, or a refusal beside the allow line, is no permission.
  for (const permissions of [{ allow: ['mcp__ccd_session_mgmt__list_sessions'] }, { allow: ['mcp__ccd_session_mgmt__archive_session'], ask: ['mcp__ccd_session_mgmt'] }, { allow: ['mcp__ccd_session_mgmt__archive_session'], deny: ['mcp__ccd_session_mgmt__archive_session'] }]) {
    write(permissions);
    assert.ok(run(), JSON.stringify(permissions));
  }
  fs.writeFileSync(settings, '{ not json');
  assert.ok(run(), 'an unreadable file allows nothing');
  assert.equal(run('codex'), undefined, 'an app with no such permission is asked nothing');
});

test('gate-session --host records this computer and the owner\'s name for it, once every Toolkit copy reads the key', () => {
  const settingsModule = require('../scripts/toolkit-controller-settings.cjs');
  const registryOptions = { testOnly: true, stateDirectory: temporary('takeover-device-') };
  const settingsHome = { repositoryId: 'R_takeover_test', registryOptions };
  const file = settingsModule.localFile(settingsHome.repositoryId, registryOptions);
  new settingsModule.ControllerSettings({ file, environment: {} }).set({ repository: REPO, device: 'desk-one' }, { ownerSaid: 'call this one desk-one' });
  const record = (host, session, { ready = true, named = true } = {}) => {
    const fx = world({ 501: gate('g1-501', 'G1') });
    fx.binding.min_toolkit = ready ? readers.GATE_COMPUTER_READERS_SINCE : '3.300.0';
    const run = fx.run(['gate-session', '--issue', '501', '--assignment', 'g1-501', '--host', host, '--host-session', session, '--controller', '--session', controller.session, '--json'],
      { toolkitVersion: readers.GATE_COMPUTER_READERS_SINCE, here: { id: HERE, home: null, environment: {} }, settingsHome: named ? settingsHome : null });
    assert.equal(run.error, null, run.error?.message);
    return fx.aside(() => fx.other().read('child', 501)).doc.private.gate_sessions[0].computer;
  };
  assert.deepEqual(record('claude-code', LOCAL(1)), { id: HERE, name: 'desk-one' });
  assert.deepEqual(record('claude-code', LOCAL(1), { named: false }), { id: HERE });
  assert.equal(record('claude-code-cloud', 'session-00000001'), undefined, 'a cloud gate runs on no computer');
  assert.equal(record('claude-code', LOCAL(1), { ready: false }), undefined, 'not while an older copy may read the record');
});

test('a gate record takes only a short computer id and a plain name, and only with a launch', () => {
  const valid = computer => { const doc = gate('g1-501', 'G1', { host: 'claude-code', session: LOCAL(1) })(state.newChild({ repository: REPO, outcome: catalogue([501])[0] })); doc.private.gate_sessions[0].computer = computer; return state.validateChild(doc); };
  assert.deepEqual(valid({ id: HERE, name: 'desk-one' }), []);
  for (const wrong of [HERE, { id: 'A'.repeat(12) }, { id: HERE, name: 'C:\\desk' }, { id: HERE, host: 'x' }, {}, null]) assert.ok(valid(wrong).some(error => error.includes('gate_sessions')), JSON.stringify(wrong));
  const unlaunched = gate('g1-501', 'G1')(state.newChild({ repository: REPO, outcome: catalogue([501])[0] }));
  unlaunched.private.gate_sessions[0].computer = { id: HERE };
  assert.ok(state.validateChild(unlaunched).length);
});

test('every host a gate can be recorded on says where it runs', () => {
  const { HOSTS } = require('../../skills/github-program-reconciler/scripts/programme-takeover-work.cjs');
  assert.deepEqual(Object.keys(HOSTS).sort(), [...state.GATE_SESSION_HOSTS].sort());
  for (const [host, entry] of Object.entries(HOSTS)) assert.ok(['computer', 'account'].includes(entry.runs_on), host);
});

test('the computer id is short, stable and never the machine id, and none is made up where there is none', () => {
  const { computerId, COMPUTER_ID } = require('../scripts/toolkit-computer-id.cjs');
  const guid = '01234567-89ab-4def-8123-456789abcdef';
  const windows = computerId({ platform: 'win32', environment: { SystemRoot: 'D:\\Win' }, run: (file, args) => { assert.equal(file, 'D:\\Win\\System32\\reg.exe'); assert.ok(args.includes('MachineGuid')); return `\r\n    MachineGuid    REG_SZ    ${guid}\r\n`; } });
  const linux = computerId({ platform: 'linux', read: () => `${guid.replace(/-/g, '')}\n` });
  const mac = computerId({ platform: 'darwin', run: () => `  "IOPlatformUUID" = "${guid.toUpperCase()}"\n` });
  assert.match(windows, COMPUTER_ID);
  assert.deepEqual([linux, mac], [windows, windows]);
  assert.equal(guid.replace(/-/g, '').includes(windows), false);
  for (const text of ['', 'uninitialized', '0'.repeat(32)]) assert.equal(computerId({ platform: 'linux', read: () => text }), null, text);
  assert.equal(computerId({ platform: 'plan9' }), null);
});
