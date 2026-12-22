'use strict';

// What a takeover asks the owner before it waits, and what it hands the new controller: the open gate
// chats, the ones never started, and the free build slots, all from the records alone.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { fixture, state, wroteNothing, REPO, NEW, WORDS, controller } = require('./programme-takeover-fixture.cjs');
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
    const doc = change(before.doc ? structuredClone(before.doc) : state.newChild({ repository: REPO, outcome }));
    fx.aside(() => store.write('child', issue, doc, { sha: before.sha, previous: before.doc, writer: controller, parentDoc: fx.parentDoc() }));
  };
  for (const [issue, change] of Object.entries(tasks)) fx.task(Number(issue), change);
  fx.wait(60);
  return fx;
}
// One gate, assigned an hour or more ago and, with `host`, recorded as launched there.
const gate = (assignment, role, { host = null, session = null, computer = null, active = false, done = false, closed = false } = {}) => doc => {
  let next = state.assignGate(doc, { assignment, role, now: '2026-11-01T00:00:00.000Z' });
  if (host) next = state.recordGateSession(next, { assignment, host, session, computer });
  if (active) next.gate.state = 'ACTIVE';
  if (done) { next.gate.state = 'INTERRUPTED'; }
  if (closed) next = state.recordGateSession(next, { assignment, closed: true });
  return next;
};
const plain = value => JSON.parse(JSON.stringify(value));
const ask = (run, id) => run.result.asks.find(entry => entry.id === id);
// The commands a line prints, each as the arguments a shell would pass, its placeholders filled from `fill`.
const printed = (line, fill = {}) => wholeCommands(line).map(text => [...text.matchAll(/"([^"]*)"|'([^']*)'|(<[^>]*>|[^\s"']+)/g)]
  .map(([, double, single, bare]) => double ?? single ?? bare).map(word => fill[word] ?? word));
// A fragment such as "gate-session --issue 501" is no command a chat can run.
function wholeCommands(line) {
  const commands = [...line.matchAll(/`node "[^"]*programme\.cjs" ([^`]+)`/g)].map(([, text]) => text);
  assert.ok(commands.length, `no whole command in: ${line}`);
  for (const command of commands) assert.match(command, / --repo-root ["'](?:\/|[A-Za-z]:\/)/, `names no repository folder: ${command}`);
  return commands;
}
const placed = { here: { id: HERE, home: null, environment: {} } };

// Red before (G2 round 1, M1): the retry only said ALREADY_HOLDER, so the table and the old controller's open
// work, printed once after the check, were lost with the run a shell had stopped.
test('a takeover cut off during the table check: the retry names the way back, and that shows the table and the open work, writing nothing', () => {
  const TABLE = { state: 'on', in_order: false, controller: ['1.9 Required checks: your controller, in a pull request'], text: '| # | What |\n\n1. **Question: Fix the drifted GitHub settings?**\n\n**Next: answer question 1 above with 1A or 1B.**', agents: 'Agents: wait for the reply.' };
  const words = ['--owner-stop', 'the old chat is closed'];
  // The same takeover left to finish, for what must not be lost.
  const opened = () => world({ 501: gate('g1-501', 'G1', { active: true }) });
  const whole = opened().takeover(words, { deps: { governanceCheck: () => TABLE } }).result;
  assert.ok(whole.work.gates.length, 'the old controller left an open gate');
  for (const [label, stop, code] of [['stopped by force', Object.assign(new Error('killed'), { killed: true }), null], ['failed', new Error('cut off here'), 'CLAIM_LANDED']]) {
    const fx = opened();
    const cut = fx.takeover(words, { deps: { governanceCheck: () => { throw stop; } } });
    assert.ok(cut.error, label);
    if (code) assert.equal(cut.error.code, code);
    assert.match(cut.error.message, /run this command without --apply for what is owed now and the governance table/, label);
    const again = fx.takeover(words, { deps: { governanceCheck: () => assert.fail('a refused apply reads no table') } });
    assert.equal(again.error?.code, 'ALREADY_HOLDER', label);
    assert.match(again.error.message, /run this command again without --apply, which writes nothing and lists what is owed now and the governance table/, label);
    const back = fx.dry([], { deps: { governanceCheck: (root, options) => { assert.deepEqual(options, { fileTasks: false }, 'a run that claims nothing files nothing'); return TABLE; } } });
    assert.equal(back.error, null, back.error?.message);
    assert.deepEqual(fx.writes(back.calls), [], `${label}: it wrote nothing`);
    assert.deepEqual([back.result.ready, back.result.holds.map(hold => hold.code), back.result.table], [false, ['ALREADY_HOLDER'], TABLE], label);
    assert.deepEqual(back.result.owed, whole.owed, `${label}: what is owed is what the whole run said`);
    const text = fx.run(['takeover', '--session', NEW, ...WORDS], { governanceCheck: () => TABLE }).result;
    assert.match(text, /^ALREADY_HOLDER: .*\nNothing was written\. Parent #421 is at epoch \d+; open gate chats: #501 g1-501 [^;]*; build slots: /s, text);
    assert.ok(text.endsWith(`---\n${TABLE.text}\n---\nAgents: wait for the reply.\n`), text);
    for (const line of whole.owed) assert.ok(text.includes(`- ${line}`), line);
  }
});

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
  assert.match(options[0].then, /^run `node ".*programme\.cjs" takeover --surface "test harness \(host evidence read\)" --next "read the repository map" --owner-stop "<the owner's answer, in their words>" --apply --repo-root "[^"]+" --controller --session desk-controller-2`$/);
  wroteNothing(fx, dry, 'the dry run');
  // The text form puts the question before any wait.
  const text = fx.run(['takeover', '--session', NEW, '--surface', 'test harness', '--next', 'read the map']).result;
  assert.match(text, /\nAsk the owner now, one card, before any wait:\n1\. Has the old controller \(last write [^)]+\) stopped\?\n {3}A\. Yes, it has stopped: take over now -> run `node /);
  // The answer, one minute after the old controller's write.
  const done = fx.takeover(['--owner-stop', 'yes it stopped']);
  assert.equal(done.error, null, done.error?.message);
  assert.equal(done.result.parent.epoch, 2);
  assert.match(fx.records()[0].body, /old writer stopped: the owner said "yes it stopped"; its last own write is state commit/);
});

test('the printed takeover line works from any folder: it names the repository, the copy and the prefix the dry run had', () => {
  const fx = fixture();
  fx.oldWrites();
  fx.wait(2);
  const target = temporary('takeover target ');
  const copy = path.resolve(__dirname, '..', '..');
  const argv = ['--repo-root', target, '--session-copy', path.relative(process.cwd(), copy) || '.', '--prefix', 'INT-TK421-'];
  const dry = fx.dry(argv);
  assert.equal(dry.error, null, dry.error?.message);
  assert.match(dry.result.asks[0].options[0].then, / --repo-root /, 'the repository the dry run read');
  const [words] = printed(dry.result.asks[0].options[0].then, { "<the owner's answer, in their words>": 'yes it stopped' });
  const value = flag => words[words.indexOf(flag) + 1];
  assert.equal(path.resolve(value('--repo-root')), path.resolve(target), 'the folder the dry run was given, spaces and all');
  assert.equal(path.normalize(value('--session-copy')), copy, 'a whole path, though it was given from this folder');
  assert.equal(value('--prefix'), 'INT-TK421-');
  // With no --repo-root given, the line still names the repository the dry run read.
  const [own] = printed(fx.dry().result.asks[0].options[0].then);
  assert.ok(path.isAbsolute(own[own.indexOf('--repo-root') + 1]));
  const done = fx.run([...words, '--json']);
  assert.equal(done.error, null, done.error?.message);
  assert.equal(done.result.parent.epoch, 2, 'and it runs as printed');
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
  assert.match(away.options[1].then, /#503: `node "[^"]+" assign --issue 503 --role G2 --assignment <new id> --supersede --reason "lost at the takeover: the owner said <their words>" --repo-root "[^"]+" --controller --session desk-controller-2`, then start it here; #504: /);
  const text = fx.run(['takeover', '--session', NEW, '--surface', 'test harness', '--next', 'read the map'], { here: { id: HERE, home: null, environment: {} } }).result;
  assert.match(text, /\nOpen gate chats the old controller leaves: 6\n- #501 G1 g1-501: ASSIGNED, assigned, never started\n- #502 G1 g1-502: ACTIVE, claude-code on this computer, last seen 2026-/);
});

test('a gate with no computer in its record is here when this computer recorded its launch', () => {
  const cache = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
  const attentionDir = temporary('takeover-cache-');
  const fx = world({ 501: gate('g1-501', 'G1', { host: 'claude-code', session: LOCAL(1), active: true }), 502: gate('g1-502', 'G1', { host: 'claude-code', session: LOCAL(2), active: true }) });
  assert.equal(cache.writeGateSession(REPO, { issue: 501, assignment: 'g1-501', host: 'claude-code', session: LOCAL(1) }, { attentionDir }), true);
  const places = () => fx.dry([], { deps: { attentionDir } }).result.work.gates.map(entry => [entry.issue, entry.place, entry.route]);
  assert.deepEqual(places(), [[501, 'here', 'message'], [502, 'unknown', 'ask']]);
  // This computer's record of another host, or of a chat it closed, places nothing here.
  const other = { issue: 502, assignment: 'g1-502', session: LOCAL(2) };
  assert.equal(cache.writeGateSession(REPO, { ...other, host: 'codex-desktop' }, { attentionDir }), true);
  assert.deepEqual(places()[1], [502, 'unknown', 'ask']);
  assert.equal(cache.writeGateSession(REPO, { ...other, host: 'claude-code', closed: true }, { attentionDir }), true);
  assert.deepEqual(places()[1], [502, 'unknown', 'ask']);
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
  fx.binding.min_toolkit = readers.NEW_READERS_SINCE;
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
  // The four tasks at work keep their places first, lowest queue number first, for another conflict-free slice (#1808 row 181).
  assert.ok(line.includes('; build slots: 4 of 9 in use, 5 free: start #501, #502, #503, #511 (each at work: another conflict-free slice beside its running one, as many as it has), then #512 now; '), line);
  assert.doesNotMatch(line, /desk-two|bbbbbbbbbbbb|local_/);
  const first = done.result.owed.find(entry => entry.startsWith('#501 G1 g1-501: ASSIGNED, assigned, never started: start it now with this same assignment, then run `node "'));
  assert.ok(first, done.result.owed.join('\n'));
  const launched = fx.run([...printed(first, { '<host>': 'claude-code', '<id>': LOCAL(1) })[0], '--json'], placed);
  assert.equal(launched.error, null, launched.error?.message);
  const known = done.result.owed.find(entry => entry.startsWith('#502 '));
  assert.ok(known.includes(`: message it (session ${LOCAL(2)}) that ${NEW} is now its controller and that it detaches itself from the old controller's chat; once it answers, run \`node "`), 'the records name the chat to message');
  const answered = fx.run([...printed(known)[0], '--json'], { ...placed, toolkitVersion: readers.GATE_COMPUTER_READERS_SINCE });
  assert.equal(answered.error, null, answered.error?.message);
  assert.ok(done.result.owed.includes('#510: its PR #900 is open: land it or give it its next gate before a new build.'), 'a PR that claims its task counts before any pass records it');
  assert.ok(done.result.owed.at(-1).startsWith('Start #501, #502, #503, #511 (each at work: another conflict-free slice beside its running one, as many as it has), then #512 now: 5 build slots free'), done.result.owed.at(-1));
});

test('a numeric lane setting limits the starts, a full cap names none, and a ready pull request is landed, not rebuilt', () => {
  const { TakeoverWork, slotsLine: lineOf } = require('../../skills/github-program-reconciler/scripts/programme-takeover-work.cjs');
  const tasks = {};
  for (let issue = 510; issue < 516; issue += 1) tasks[issue] = doc => doc;
  tasks[510] = doc => ({ ...doc, pr: { ...doc.pr, number: 900, state: 'OPEN', head: 'c'.repeat(40) } });
  const fx = world(tasks);
  fx.github.addPr(900, { head: 'c'.repeat(40), body: 'Refs #510' });
  const read = lanes => new TakeoverWork({ store: fx.other(), transport: fx.github, repository: REPO, binding: fx.binding, now: fx.now() }).read(fx.parentDoc(), { lanes }).slots;
  const slotsLine = slots => lineOf({ slots, unread: {} });
  const two = read(2);
  // #510's open pull request is a cycle (#1808 row 180), so one of the two lanes is free.
  assert.deepEqual([two.lanes_free, two.start.length, two.start.includes(510)], [1, 1, false]);
  assert.match(slotsLine(two), /^build slots: 1 of 9 in use, 8 free \(1 live lane free\): start #51\d now$/);
  assert.deepEqual(two.land, [{ issue: 510, pr: 900 }]);
  assert.equal(read(null).lanes_free, null);
  // Their own draft is still being built: nothing to land yet.
  fx.github.prs.get(900).isDraft = true;
  assert.deepEqual(read(null).land, []);
  fx.github.prs.get(900).isDraft = false;
  for (let number = 901; number < 910; number += 1) fx.github.addPr(number, { head: 'd'.repeat(40), body: 'Refs #511', branch: `b-${number}` });
  assert.equal(slotsLine(read(null)), 'build slots: 10 of 9 in use');
});

test('a failed pull request read hides no gate, and the takeover says the slots were not read', () => {
  const fx = world({ 501: gate('g1-501', 'G1') });
  let failing = true;
  fx.github.intercept(call => (failing && call.path.includes(`repos/${REPO}/pulls?state=open`) ? { status: 502, json: {} } : undefined));
  const done = fx.takeover();
  assert.equal(done.error, null, done.error?.message);
  assert.match(done.result.done_line, /; open gate chats: #501 g1-501 \(never started\); build slots: not read \([A-Z_]+\); /);
  assert.match(done.result.owed[0], /^#501 G1 g1-501: /);
  // The way back it names works once the claim stands, where a dry run only says this chat is the holder.
  const way = done.result.owed.find(entry => entry.startsWith('The free build slots were not read'));
  failing = false;
  const [queue] = printed(way);
  const shown = fx.run(queue);
  assert.equal(shown.error, null, shown.error?.message);
  assert.match(shown.result, /#501/);
});

test('gates that could not be read are said as not read, never as none, and the owed line names commands that show them', () => {
  const fx = world({ 501: gate('g1-501', 'G1', { host: 'claude-code', session: LOCAL(1), computer: { id: HERE }, active: true }) });
  const { BoardFactsReader } = state;
  const facts = BoardFactsReader.prototype.facts;
  // The checkpoint times are read with the board: one refused read there fails both halves.
  const broken = effect => { BoardFactsReader.prototype.facts = () => { throw new state.ProgrammeError('GH_FAILED', 'refused'); }; try { return effect(); } finally { BoardFactsReader.prototype.facts = facts; } };
  const text = broken(() => fx.run(['takeover', '--session', NEW, '--surface', 'test harness', '--next', 'read the map'], placed)).result;
  assert.match(text, /\nOpen gate chats: not read \(GH_FAILED\): run this dry run again before you ask the owner or apply\nBuild slots: not read \(GH_FAILED\)/);
  const done = broken(() => fx.takeover([], { deps: placed }));
  assert.equal(done.error, null, done.error?.message);
  assert.match(done.result.done_line, /; open gate chats: not read \(GH_FAILED\); build slots: not read \(GH_FAILED\); /);
  const [list, one] = printed(done.result.owed[0], { '<n>': '501' }).map(words => fx.run(words));
  for (const run of [list, one]) assert.equal(run.error, null, run.error?.message);
  assert.match(list.result, /#501/);
  assert.ok(JSON.stringify(one.result).includes(LOCAL(1)), 'the gate and its session');
});

test('a task whose document cannot be read is named everywhere, counted as in use and never started', () => {
  const fx = world({ 501: gate('g1-501', 'G1', { host: 'claude-code', session: LOCAL(1), computer: { id: HERE }, active: true }), 510: doc => doc });
  fx.github.putFile([...fx.github.files.keys()].find(key => key.endsWith('issue-501.json')), '{ not json', 'programme state: issue-501 revision 9 (refresh)');
  fx.wait(60);
  const { work } = fx.dry([], { deps: placed }).result;
  assert.deepEqual([work.unreadable, work.slots.in_use, work.slots.free, work.slots.start], [[501], 1, 8, [510]]);
  const { TakeoverWork } = require('../../skills/github-program-reconciler/scripts/programme-takeover-work.cjs');
  const one = new TakeoverWork({ store: fx.other(), transport: fx.github, repository: REPO, binding: fx.binding, now: fx.now() }).read(fx.parentDoc(), { lanes: 1 }).slots;
  assert.deepEqual([one.lanes_free, one.start], [0, []], 'it may hold the one lane');
  const text = fx.run(['takeover', '--session', NEW, '--surface', 'test harness', '--next', 'read the map'], placed).result;
  assert.match(text, /\nOpen gate chats the old controller leaves: none in the documents read\nTask documents that could not be read, so their gates are not listed: #501\nBuild slots: 1 of 9 in use \(#501 not read, counted as in use\), 8 free: start #510 now/);
  const done = fx.takeover([], { deps: placed });
  assert.equal(done.error, null, done.error?.message);
  assert.ok(done.result.done_line.includes('; open gate chats: #501 (not read); build slots: 1 of 9 in use (#501 not read, counted as in use), 8 free: start #510 now; '), done.result.done_line);
  assert.match(done.result.owed[0], /^#501: its task document could not be read, so its gate is not listed and nothing is started on it: run `node /);
  assert.equal(done.result.owed.filter(entry => entry.includes('#501')).length, 1, 'and nothing says to start it');
});

// INT-TK421-1744: a takeover is done only once every open task has its own queue number, read from the live task
// list: #512 is open on GitHub and no sweep has added it yet, so no stored finding names it. Red on main: the line
// read `Takeover done` and named neither task.
test('red-first: a takeover is claimed, not done, while a live open task has no queue number or shares one, and names the command', () => {
  const fx = world({ 510: doc => doc, 511: doc => doc });
  const share = order => fx.aside(() => fx.other().mutate('parent', 421, { writer: controller, change: doc => ({ ...doc, outcomes: doc.outcomes.map(outcome => (outcome.issue === 511 ? { ...outcome, order } : outcome)) }) }));
  share(1);
  for (const issue of [510, 511, 512]) fx.github.addIssue(issue, { parent: 421 });
  fx.wait(60);
  const due = 'no queue number: #512; queue number 1 is shared by #510, #511';
  const text = fx.run(['takeover', '--session', NEW, '--surface', 'test harness', '--next', 'read the map'], placed);
  assert.equal(text.error, null, text.error?.message);
  assert.ok(text.result.includes(`\nQueue numbers: ${due}\n`), text.result);
  const done = fx.takeover([], { deps: placed });
  assert.equal(done.error, null, done.error?.message);
  assert.match(done.result.done_line, /^Takeover claimed, not done yet: /);
  assert.ok(done.result.done_line.includes(`; queue numbers: ${due}; `), done.result.done_line);
  assert.match(done.result.next_action, /^Controller: this takeover is not done: settle the queue numbers owed first, /);
  const owed = done.result.owed[0];
  assert.ok(owed.startsWith(`This takeover is not done until every open task has its own queue number: ${due}. Controller: `), owed);
  assert.match(owed, /number --set 512=<number>,511=<number> --reason <why>/);
  const { SHIFT_AGREED } = require('../../skills/github-program-reconciler/scripts/programme-queue-numbers.cjs');
  assert.ok(owed.includes(SHIFT_AGREED), 'only a number an open task has already waits for the owner (#1467 row 173)');
  assert.doesNotMatch(owed.replace(SHIFT_AGREED, ''), /[Oo]wner/, 'it is the controller\'s to settle, never the owner\'s');
});

test('a takeover that could not read the live task list is not done, and says which command shows it', () => {
  const fx = world({ 510: doc => doc });
  const { QueueNumberReader } = require('../../skills/github-program-reconciler/scripts/programme-number.cjs');
  const { read } = QueueNumberReader.prototype;
  QueueNumberReader.prototype.read = () => { throw new state.ProgrammeError('GH_FAILED', 'refused'); };
  let done;
  try { done = fx.takeover([], { deps: placed }); } finally { QueueNumberReader.prototype.read = read; }
  assert.equal(done.error, null, done.error?.message);
  assert.match(done.result.done_line, /^Takeover claimed, not done yet: .*; queue numbers: not read \(GH_FAILED\); /);
  const [check] = printed(done.result.owed[0]);
  const run = fx.run(check);
  assert.equal(run.error, null, run.error?.message);
  assert.match(run.result, /every open task has its own/);
});

test('another account\'s pull request claims no task and fills no build slot', () => {
  const fx = world({ 510: doc => doc, 511: doc => doc, 512: doc => doc });
  const own = fx.dry().result.work.slots;
  fx.github.addPr(900, { head: 'c'.repeat(40), body: 'Refs #510, #511, #512', author: 'a-stranger', headRepository: 'a-stranger/app' });
  const { slots } = fx.dry().result.work;
  assert.deepEqual(slots, own);
  assert.deepEqual([slots.in_use, slots.start, slots.land], [0, [510, 511, 512], []]);
  const done = fx.takeover();
  assert.equal(done.error, null, done.error?.message);
  assert.doesNotMatch(done.result.owed.join('\n'), /#900/);
});

test('a gate whose return is in, or that waits on the owner, is read, not asked about, marked seen or replaced', () => {
  const chat = (n, computer) => ({ host: 'claude-code', session: LOCAL(n), computer: { id: computer }, active: true });
  const fx = world({ 501: gate('g2-501', 'G2', chat(1, AWAY)), 502: gate('g2-502', 'G2', chat(2, HERE)), 503: gate('g1-503', 'G1', chat(3, AWAY)) });
  for (const issue of [501, 502]) {
    const back = fx.run(['return', '--issue', String(issue), '--record', `g2-${issue}-r1`, '--assignment', `g2-${issue}`, '--controller', '--session', controller.session, '--json']);
    assert.equal(back.error, null, back.error?.message);
  }
  fx.task(503, doc => { doc.gate.state = 'WAITING_OWNER'; return doc; });
  fx.wait(60);
  const dry = fx.dry([], { deps: placed });
  assert.deepEqual(plain(dry.result.work.gates).map(entry => [entry.issue, entry.state, entry.route]), [[501, 'SUBMITTED', 'answer'], [502, 'SUBMITTED', 'answer'], [503, 'WAITING_OWNER', 'answer']]);
  assert.deepEqual(dry.result.asks, [], 'the records answer for them');
  const done = fx.takeover([], { deps: placed });
  assert.equal(done.error, null, done.error?.message);
  assert.ok(done.result.done_line.includes('; open gate chats: #501 g2-501 (its return is in), #502 g2-502 (its return is in), #503 g1-503 (waits on the owner); '), done.result.done_line);
  const [away, near, waiting] = done.result.owed;
  for (const [line, issue] of [[away, 501], [near, 502], [waiting, 503]]) {
    const commands = printed(line);
    assert.deepEqual([commands.length, commands[0][0], commands[0][2]], [1, 'show', String(issue)], line);
    const shown = fx.run(commands[0]);
    assert.equal(shown.error, null, shown.error?.message);
  }
  assert.ok(near.endsWith(`; then message it (session ${LOCAL(2)}) that ${NEW} is now its controller and that it detaches itself from the old controller's chat`), near);
  assert.doesNotMatch(away, /message it/);
});

test('marking a gate seen is left out of the owed line while an older Toolkit copy would refuse the record', () => {
  const fx = world({ 501: gate('g1-501', 'G1', { host: 'claude-code', session: LOCAL(1), computer: { id: HERE }, active: true }) });
  const [line] = fx.takeover([], { deps: placed }).result.owed;
  assert.ok(line.endsWith("it detaches itself from the old controller's chat"), line);
});

test('a live gate with no open launch record is listed: asked about, or started again where its chat was closed', () => {
  const chat = { host: 'claude-code', session: LOCAL(1), computer: { id: HERE }, active: true };
  const fx = world({ 501: gate('g1-501', 'G1'), 502: gate('g1-502', 'G1', { ...chat, closed: true }), 503: gate('g1-503', 'G1', { active: true }) });
  // As an older Toolkit issued it: no record of a launch, made or not.
  fx.task(501, doc => { delete doc.private.gate_sessions; return doc; });
  fx.wait(60);
  const { gates } = fx.dry([], { deps: placed }).result.work;
  assert.deepEqual(plain(gates).map(entry => [entry.issue, entry.place, entry.route]), [[501, 'unknown', 'ask'], [502, 'closed', 'launch'], [503, 'unknown', 'ask']], 'an active gate was started, so it is never "never started"');
  const done = fx.takeover([], { deps: placed });
  assert.equal(done.error, null, done.error?.message);
  assert.ok(done.result.done_line.includes('#502 g1-502 (its chat is closed)'), done.result.done_line);
  const line = done.result.owed.find(entry => entry.startsWith('#502 '));
  const again = fx.run([...printed(line, { '<new id>': 'g1-502-b' })[0], '--json']);
  assert.equal(again.error, null, again.error?.message);
  assert.equal(fx.aside(() => fx.other().read('child', 502)).doc.gate.assignment.id, 'g1-502-b');
});

test('a chat kept for fix rounds that nothing here reaches is closed in the records on a no, not assigned again', () => {
  const chat = { host: 'claude-code', session: LOCAL(1), computer: { id: AWAY }, active: true };
  const fx = world({ 501: gate('g1-501', 'G1', chat) });
  // Its review runs now, so the builder's chat is kept, not finished.
  fx.task(501, doc => state.assignGate(state.recordReturn(doc, { returnId: 'g1-501-r1', assignment: 'g1-501', atHead: 'c'.repeat(40) }), { assignment: 'g2-501', role: 'G2', supersede: true, reason: 'ready for review' }));
  fx.wait(60);
  const dry = fx.dry([], { deps: placed });
  assert.deepEqual(plain(dry.result.work.gates).filter(entry => entry.assignment === 'g1-501').map(entry => [entry.kind, entry.route]), [['kept', 'ask']]);
  const no = ask(dry, 'gates-elsewhere').options[1].then;
  const [words] = printed(no);
  assert.deepEqual(words.slice(0, 6), ['gate-session', '--issue', '501', '--assignment', 'g1-501', '--closed']);
  assert.doesNotMatch(no, / assign /);
  assert.equal(fx.takeover([], { deps: placed }).error, null);
  const closed = fx.run([...words, '--json']);
  assert.equal(closed.error, null, closed.error?.message);
});

test('red-first (#1808 M1): a finished chat with two builder assignments is listed for archive under both, never messaged as kept', () => {
  const chat = { host: 'claude-code', session: LOCAL(1), computer: { id: HERE }, active: true };
  const fx = world({ 501: gate('g1-501', 'G1', chat) });
  const [a, b, c] = ['a1', 'b2', 'c3'].map(digits => digits.repeat(20));
  // Its second returned head was replaced before any pass saw it, and the pull request merged at a third.
  const build = merged => doc => {
    const second = state.assignGate(state.recordReturn(doc, { returnId: 'r1', assignment: 'g1-501', atHead: a }), { assignment: 'g1-501-b', role: 'G1', supersede: true, reason: 'fix round' });
    Object.assign(second.private.gate_sessions.at(-1), { host: chat.host, session: chat.session, computer: chat.computer });
    const next = state.assignGate(state.recordReturn(second, { returnId: 'r2', assignment: 'g1-501-b', atHead: b }), { assignment: 'g2-501', role: 'G2', supersede: true, reason: 'ready for review' });
    return Object.assign(next, { pr: { ...next.pr, number: 61, state: merged, head: c }, private: { ...next.private, pr_heads: [{ pr: 61, head: a }, { pr: 61, head: c }] } });
  };
  const gates = work => plain(work.gates).filter(entry => entry.role === 'G1').map(entry => [entry.assignment, entry.kind, entry.route]);
  fx.task(501, build('MERGED'));
  fx.wait(60);
  assert.deepEqual(gates(fx.dry([], { deps: placed }).result.work), [['g1-501', 'finished', 'archive'], ['g1-501-b', 'finished', 'archive']]);
  // While that pull request is open the chat works on, so both are kept.
  fx.task(501, doc => ({ ...doc, pr: { ...doc.pr, state: 'OPEN' } }));
  fx.wait(60);
  assert.deepEqual(gates(fx.dry([], { deps: placed }).result.work), [['g1-501', 'kept', 'message'], ['g1-501-b', 'kept', 'message']]);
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

test('an allow line in the project\'s own settings files counts as the archive permission', () => {
  const { archiveAllowed } = require('../scripts/toolkit-claude-code-archive-allow.cjs');
  const home = temporary('takeover-home-');
  for (const name of ['settings.json', 'settings.local.json']) {
    const root = temporary('takeover-project-');
    const read = () => archiveAllowed({ home, root, environment: {} });
    assert.equal(read(), false, name);
    fs.mkdirSync(path.join(root, '.claude'));
    fs.writeFileSync(path.join(root, '.claude', name), JSON.stringify({ permissions: { allow: ['mcp__ccd_session_mgmt__archive_session'] } }));
    assert.equal(read(), true, name);
  }
});

test('the live-lane setting this computer already holds limits the starts a takeover names', () => {
  const settingsModule = require('../scripts/toolkit-controller-settings.cjs');
  const registryOptions = { testOnly: true, stateDirectory: temporary('takeover-lanes-') };
  const settingsHome = { repositoryId: 'R_takeover_test', registryOptions };
  new settingsModule.ControllerSettings({ file: settingsModule.localFile(settingsHome.repositoryId, registryOptions), environment: {} }).set({ repository: REPO, live_lanes: 2 }, { ownerSaid: 'two lanes' });
  const fx = world({ 510: doc => doc, 511: doc => doc, 512: doc => doc, 513: doc => doc });
  const { slots } = fx.dry([], { deps: { settingsHome } }).result.work;
  assert.deepEqual([slots.lanes_free, slots.start], [2, [510, 511]]);
  const done = fx.takeover([], { deps: { settingsHome } });
  assert.equal(done.error, null, done.error?.message);
  assert.match(done.result.done_line, /9 free \(2 live lanes free\): start #510, #511 now/);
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
  // Recorded again on a host with no computer, the old launch's computer goes with it.
  const moved = state.recordGateSession(gate('g1-501', 'G1', { host: 'claude-code', session: LOCAL(1), computer: { id: HERE } })(state.newChild({ repository: REPO, outcome: catalogue([501])[0] })),
    { assignment: 'g1-501', host: 'claude-code-cloud', session: 'session-00000001', replace: true, reason: 'moved to the cloud' });
  assert.deepEqual([moved.private.gate_sessions[0].host, 'computer' in moved.private.gate_sessions[0]], ['claude-code-cloud', false]);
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
