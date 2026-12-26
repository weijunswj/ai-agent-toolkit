'use strict';

// What a takeover tells the new controller of the work an old side left (#1546 row 258): what GitHub holds, what was cut
// off, and one command that carries it on. One test for each thing an old side can leave, and each runs the command the
// takeover printed, against the same store, since one that is refused there leaves the owner to sort it out.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { gate, state, world, fixture, wroteNothing, REPO, NEW, WORDS } = require('./programme-takeover-fixture.cjs');
const { newJournal } = require('../../skills/github-program-reconciler/scripts/programme-checkpoint.cjs');
const settings = require('../scripts/toolkit-controller-settings.cjs');

const HERE = 'a'.repeat(12);
const AWAY = 'b'.repeat(12);
const LOCAL = n => `local_00000000-0000-4000-8000-00000000000${n}`;
const sha = digit => digit.repeat(40);
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const temporary = name => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), name)); temps.push(dir); return dir; };

const placed = { here: { id: HERE, home: null, environment: {} } };
const away = (n = 1, more = {}) => ({ host: 'claude-code', session: LOCAL(n), computer: { id: AWAY, name: 'desk-two' }, active: true, ...more });
const near = (n = 1, more = {}) => ({ host: 'claude-code', session: LOCAL(n), computer: { id: HERE }, active: true, ...more });
const branch = (name, head, at = '2026-11-02T00:00:00Z', prs = 0) => ({ name, head, at, prs });

// The state a gate's own chat saved at a turn end, and when.
function saved(fx, issue, assignment, point = {}) {
  const facts = { branch: `toolkit/${issue}`, head: sha('c'), tree: sha('d'), dirty: false, ahead: 0, behind: 0, ...point };
  const hash = '1'.repeat(16);
  return fx.aside(() => fx.other().writeJournal(issue, `${assignment}--${hash}.json`, newJournal({ repository: REPO, issue, assignment, hash, facts }), {})).doc.volatile.written_at;
}
// The commands a line prints, each as the arguments a shell would pass.
const printed = line => [...line.matchAll(/`node "[^"]*programme\.cjs" ([^`]+)`/g)].map(([, text]) => {
  assert.doesNotMatch(text, /<[a-z]/, `a command with a blank to fill: ${text}`);
  return [...text.matchAll(/"([^"]*)"|([^\s"]+)/g)].map(([, quoted, bare]) => quoted ?? bare);
});
// The takeover claimed; `of(issue)` is its owed line, and `run(line)` runs every command it printed, in order.
function claimed(fx, deps = placed) {
  const done = fx.takeover([], { deps });
  assert.equal(done.error, null, done.error?.message);
  return { ...done.result, of: issue => done.result.owed.find(line => line.startsWith(`#${issue} `)),
    run: (line, runDeps = deps) => printed(line).map(words => { const run = fx.run([...words, '--json'], runDeps); assert.equal(run.error, null, `${words.join(' ')}: ${run.error?.message}`); return words; }) };
}
const gateOf = (fx, issue, slice = 'main') => state.jobsOf(fx.aside(() => fx.other().read('child', issue)).doc).view(slice).gate;
const row = (fx, issue, deps = placed) => fx.dry([], { deps }).result.work.gates.find(entry => entry.issue === issue);

test('red-first: a pushed branch with no pull request is named as GitHub holds it, over an older saved state whose time is said', () => {
  const fx = world({ 501: gate('g1-501', 'G1', away()) });
  const at = saved(fx, 501, 'g1-501');
  fx.github.branches = [branch('toolkit/501', sha('e'))];
  fx.github.heldCommits = [sha('c')];
  assert.equal(row(fx, 501).left, `GitHub holds branch toolkit/501 at eeeeeee (2026-11-02), with no pull request of its own; its last saved state (${at}) is on GitHub; what it did after that is not on record`);
  const run = claimed(fx);
  const line = run.of(501);
  assert.match(line, /: unless the owner said it still runs, run `.*`; then run `.*--closed.*`, which frees its branch; then start the new chat, going on from branch toolkit\/501$/);
  const [assign, close] = run.run(line);
  assert.deepEqual([assign[0], close[0], gateOf(fx, 501).assignment.id], ['assign', 'gate-session', 'g1-501-e2']);
  // The card before the claim named the same command.
  const again = world({ 501: gate('g1-501', 'G1', away()) });
  assert.ok(again.dry([], { deps: placed }).result.asks.find(entry => entry.id === 'gates-elsewhere').options[0].then.includes('--assignment g1-501-e2 '));
});

test('red-first: a branch no record names is listed from one bounded read, which says when it stopped early or failed', () => {
  const fx = world({ 501: gate('g1-501', 'G1', away()), 502: gate('g1-502', 'G1', away(2)) });
  saved(fx, 502, 'g1-502');
  fx.github.branches = [branch('main', sha('1')), branch(state.STATE_BRANCH, sha('1')), branch('toolkit/502', sha('c')), branch('old-merged', sha('2'), undefined, 1),
    ...Array.from({ length: 12 }, (_, n) => branch(`toolkit/new-${n}`, sha('3'), `2026-11-${String(n + 1).padStart(2, '0')}T00:00:00Z`))];
  fx.github.addPr(900, { head: sha('4'), branch: 'has-a-pr' });
  const reads = run => run.calls.filter(call => String(call.body?.query).includes('takeoverBranches')).length;
  const text = () => { const run = fx.run(['takeover', '--session', NEW, ...WORDS], placed); return { text: run.result, reads: reads(run) }; };
  const first = text();
  assert.equal(first.reads, 1);
  const listed = first.text.split('\n').find(line => line.startsWith('Branches on GitHub with no pull request'));
  assert.ok(listed.endsWith('newest first (one may be a build whose first turn never ended): toolkit/new-11 at 3333333 (2026-11-12), toolkit/new-10 at 3333333 (2026-11-11), toolkit/new-9 at 3333333 (2026-11-10), toolkit/new-8 at 3333333 (2026-11-09), toolkit/new-7 at 3333333 (2026-11-08), toolkit/new-6 at 3333333 (2026-11-07), toolkit/new-5 at 3333333 (2026-11-06), toolkit/new-4 at 3333333 (2026-11-05), toolkit/new-3 at 3333333 (2026-11-04), toolkit/new-2 at 3333333 (2026-11-03); 2 older not listed'), listed);
  assert.match(first.text, /#501 [^\n]*; no branch of its own is on record: look for it among the branches with no pull request; no saved state is on record, so what was cut off is not known/);
  fx.github.branchTotal = 140;
  assert.match(text().text, /GitHub listed 17 of 140 branches, so one may be missing here/);
  fx.github.branchesRefused = true;
  assert.match(text().text, /\nBranches on GitHub with no pull request: not read \(BRANCHES_UNREAD\): run this takeover's dry run line again/);
  assert.match(row(fx, 502).left, /^whether GitHub holds branch toolkit\/502 was not read \(BRANCHES_UNREAD\); its last saved state \([^)]+\) is at ccccccc; whether GitHub holds that was not read \(BRANCHES_UNREAD\)$/);
});

test('red-first: a build with an open pull request is carried on with its slice and its pull request', () => {
  const change = doc => { const next = gate('g1-501', 'G1', away())(doc); return state.recordGateSession(state.assignGate(next, { slice: 'reader', assignment: 'g1-501-reader', role: 'G1', now: '2026-11-01T00:00:00.000Z' }), { assignment: 'g1-501-reader', host: 'claude-code', session: LOCAL(2), computer: { id: AWAY } }); };
  const fx = world({ 501: change });
  // A task takes a second job only once every Toolkit copy here reads it.
  fx.binding.min_toolkit = '3.337.0';
  saved(fx, 501, 'g1-501', { branch: 'toolkit/a' });
  saved(fx, 501, 'g1-501-reader', { branch: 'toolkit/b', head: sha('b') });
  fx.github.addPr(900, { head: sha('c'), branch: 'toolkit/a', body: 'Refs #501' });
  fx.github.addPr(901, { head: sha('b'), branch: 'toolkit/b', body: 'Refs #501' });
  const run = claimed(fx, { ...placed, toolkitVersion: '3.337.0' });
  const lines = run.owed.filter(line => line.startsWith('#501 G1'));
  const slice = lines.find(line => line.includes('g1-501-reader'));
  assert.match(slice, /GitHub holds PR #901 \(branch toolkit\/b at bbbbbbb\)/);
  assert.match(slice, / assign --issue 501 --slice reader --role G1 --assignment g1-501-reader-e2 --for-pr 901 --supersede /);
  assert.match(lines.find(line => !line.includes('reader')), / assign --issue 501 --slice main --role G1 --assignment g1-501-e2 --for-pr 900 --supersede /);
  for (const line of lines) run.run(line);
  assert.deepEqual([gateOf(fx, 501).assignment.id, gateOf(fx, 501, 'reader').assignment.id], ['g1-501-e2', 'g1-501-reader-e2']);
});

test('red-first: commits and changed files that never reached GitHub are named as cut off, with the place and the time', () => {
  const fx = world({ 501: gate('g1-501', 'G1', away()), 502: gate('g1-502', 'G1', away(2)), 503: gate('g1-503', 'G1', near(3)), 504: gate('g1-504', 'G1', away(4)) });
  const at = saved(fx, 501, 'g1-501', { dirty: true, ahead: 3 });
  saved(fx, 502, 'g1-502', { head: sha('5'), dirty: true });
  saved(fx, 503, 'g1-503', { ahead: 1 });
  saved(fx, 504, 'g1-504', { head: sha('5'), dirty: null });
  fx.github.branches = [branch('toolkit/501', sha('9')), branch('toolkit/502', sha('5'))];
  assert.ok(row(fx, 501).left.endsWith(`Cut off: up to 3 commits (ccccccc) and changed files were only on claude-code on the computer desk-two at ${at}`), row(fx, 501).left);
  assert.match(row(fx, 502).left, /; Cut off: changed files were only on claude-code on the computer desk-two at [^ ]+$/);
  assert.match(row(fx, 503).left, /; Not on GitHub: up to 1 commit \(ccccccc\) was only on this computer at [^ ]+$/);
  assert.match(row(fx, 504).left, /^GitHub holds no branch toolkit\/504; whether it had changed files at [^ ]+ was not read$/);
});

test('red-first: a parked build out of reach is shown as parked and started again with no question', () => {
  const parked = doc => { const next = gate('g1-501', 'G1', away())(doc); next.private.gate_sessions.at(-1).stopped = { why: 'parked', at: '2026-11-02T00:00:00.000Z' }; return next; };
  const fx = world({ 501: parked });
  const dry = fx.dry([], { deps: placed });
  assert.deepEqual(dry.result.asks, []);
  assert.equal(dry.result.work.gates[0].route, 'lost');
  const run = claimed(fx);
  assert.match(run.of(501), /^#501 G1 g1-501: ACTIVE, parked \(told to wait\), .*: it was told to wait and never got its go-ahead, so it starts again: run /);
  run.run(run.of(501));
  assert.equal(gateOf(fx, 501).assignment.id, 'g1-501-e2');
});

test('a pull request the command cannot take is said with why, and a gate with no launch record or an owner question has commands that run', () => {
  // Its text does not name the task, which --for-pr refuses.
  const fx = world({ 501: gate('g1-501', 'G1', away()), 502: gate('g1-502', 'G1', { active: true }), 503: gate('g1-503', 'G1', away(3)), 504: gate('g1-504', 'G1', away(4)) });
  saved(fx, 501, 'g1-501');
  saved(fx, 504, 'g1-504');
  fx.task(502, doc => { delete doc.private.gate_sessions; return doc; });
  fx.task(503, doc => { doc.gate.state = 'WAITING_OWNER'; return doc; });
  fx.github.addPr(900, { head: sha('e'), branch: 'toolkit/501', body: 'A reader' });
  // Another GitHub account's: on the build's own branch, and one that only names the task of a build with no saved state.
  fx.github.addPr(904, { head: sha('c'), branch: 'toolkit/504', body: 'Refs #504', author: 'a-colleague' });
  fx.github.addPr(902, { head: sha('4'), branch: 'other', body: 'Refs #502', author: 'a-colleague' });
  fx.wait(60);
  const run = claimed(fx);
  assert.match(run.of(501), /GitHub holds PR #900 \(branch toolkit\/501 at eeeeeee\); .*, add "Refs #501" to the text of PR #900, which does not name its task; then run `[^`]* --for-pr 900 /);
  fx.github.prs.get(900).body = 'A reader. Refs #501';
  run.run(run.of(501));
  assert.match(run.of(502), /; PR #902 names this task too and may be its: opened by a-colleague, not [^:]+: another account's pull request is left alone/);
  run.run(run.of(502));
  run.run(run.of(503));
  assert.deepEqual([501, 502, 503].map(issue => gateOf(fx, issue).assignment.id), ['g1-501-e2', 'g1-502-e2', 'g1-503-e2']);
  assert.match(run.of(504), /GitHub holds PR #904 .*: unless the owner said it still runs, no command yet, because PR #904 is its pull request and this session may not act on it: opened by a-colleague/);
  assert.deepEqual(printed(run.of(504)), []);
});

test('a pull request list, a verdict or an account that could not be read names no command, and says to read again', () => {
  const lists = reviewed();
  lists.github.intercept(call => (call.path.includes(`repos/${REPO}/pulls?state=open`) ? { status: 502, json: {} } : undefined));
  const text = lists.dry([], { deps: placed }).result.asks[0].options[0].then;
  assert.match(text, /no command yet, because the open pull requests were not read \([A-Z_]+\): run this takeover's dry run line again/);
  const verdicts = reviewed();
  verdict(verdicts, sha('c'));
  verdicts.github.intercept(call => (String(call.body?.query).includes('toolkitMarker') ? { status: 502, json: {} } : undefined));
  assert.match(verdicts.dry([], { deps: placed }).result.asks[0].options[0].then, /no command yet, because whether its verdict is posted on PR #900 was not read \([A-Z_]+\): run/);
});

// A build returned at PR 900, and its review started on another computer.
const review = (more = {}) => doc => {
  let next = state.recordReturn({ ...doc, pr: { ...doc.pr, number: 900, state: 'OPEN', head: sha('c') } }, { returnId: 'g1-501-r1', assignment: 'g1-501', atHead: sha('c') });
  next = state.assignGate(next, { assignment: 'g2-501', role: 'G2', supersede: true, reason: 'ready for review', now: '2026-11-01T01:00:00.000Z' });
  next = state.recordGateSession(next, { assignment: 'g2-501', host: 'claude-code', session: LOCAL(2), computer: { id: AWAY } });
  next.gate.state = 'ACTIVE';
  return Object.assign(next, more);
};
function reviewed() {
  const fx = world({ 501: gate('g1-501', 'G1', { ...away(), closed: true }) });
  fx.task(501, review());
  fx.github.addPr(900, { head: sha('c'), branch: 'toolkit/501', body: 'Refs #501' });
  fx.wait(60);
  return fx;
}
const verdict = (fx, head, more = {}) => fx.github.addComment(900, { body: `Toolkit-G2: PASS ${head} tier=RISKY\nroute`, createdAt: '2026-11-02T00:00:00.000Z', ...more });

test('red-first: a review with no verdict starts again under an id nobody used', () => {
  const fx = reviewed();
  const run = claimed(fx);
  const line = run.owed.find(entry => entry.includes(' G2 g2-501'));
  assert.match(line, /; it reviews PR #900: unless the owner said it still runs, run `[^`]* assign --issue 501 --role G2 --assignment g2-501-e2 --supersede /);
  assert.doesNotMatch(line, /--for-pr/);
  run.run(line);
  assert.equal(gateOf(fx, 501).assignment.id, 'g2-501-e2');
});

test('red-first: a verdict on the pull request that no record holds is recorded, not asked about; an older head\'s is not', () => {
  const fx = reviewed();
  verdict(fx, sha('c'));
  assert.deepEqual(fx.dry([], { deps: placed }).result.asks, []);
  const run = claimed(fx);
  const line = run.owed.find(entry => entry.includes(' G2 g2-501'));
  assert.match(line, /; it reviews PR #900; verdict posted \(PASS\): its verdict is posted on PR #900 and not recorded \(PASS at ccccccc, [^)]+\): run `/);
  run.run(line);
  assert.deepEqual([gateOf(fx, 501).state, gateOf(fx, 501).returns.at(-1).return_id], ['SUBMITTED', 'g2-501-r1']);

  const moved = reviewed();
  verdict(moved, sha('c'));
  moved.github.prs.get(900).head = sha('d');
  const gone = row(moved, 501);
  assert.equal(gone.route, 'ask');
  assert.match(gone.left, /; its verdict \(PASS\) is for ccccccc, and the pull request has moved on since$/);
});

test('red-first: the takeover says in one line that a merge OK given in the old chat does not carry over', () => {
  const fx = world({ 501: gate('g1-501', 'G1', away()) });
  const said = 'A merge OK the owner gave in the old controller\'s chat does not carry over: ask again at each merge';
  assert.ok(fx.run(['takeover', '--session', NEW, ...WORDS], placed).result.includes(`\n${said}.\n`));
  assert.equal(claimed(fx).owed.filter(line => line === said).length, 1);
});

// A computer's own settings, in a folder of the test's own.
function home(change = null, ownerSaid = 'as they said') {
  const registryOptions = { testOnly: true, stateDirectory: temporary('takeover-lanes-') };
  const settingsHome = { repositoryId: 'R_takeover_test', registryOptions, app: 'claude-code' };
  const file = settings.localFile(settingsHome.repositoryId, registryOptions);
  if (change) new settings.ControllerSettings({ file, environment: {} }).set({ repository: REPO, ...change }, { ownerSaid });
  return { settingsHome, file, read: () => JSON.parse(fs.readFileSync(file, 'utf8')) };
}

test('red-first: a computer the owner never told a lane number holds the takeover on one question, and only their answer sets it', () => {
  for (const [label, change] of [['no settings here', null], ['settings with no number of theirs', { device: 'desk-one' }]]) {
    const here = home(change);
    const deps = { ...placed, settingsHome: here.settingsHome };
    const fx = fixture();
    const dry = fx.dry([], { deps });
    assert.deepEqual([dry.result.ready, dry.result.holds.map(hold => hold.code)], [false, ['LANES_UNSAID']], label);
    const card = dry.result.asks.filter(entry => entry.id === 'live-lanes');
    assert.equal(card.length, 1);
    assert.match(card[0].options[0].then, /--live-lanes 9 --lanes-said "<their words about lanes>" --apply /);
    const refused = fx.takeover([], { deps });
    assert.equal(refused.error.code, 'LANES_UNSAID');
    wroteNothing(fx, refused, label);
    assert.equal(fs.existsSync(here.file), change !== null, 'and nothing here');
    const done = fx.takeover(['--live-lanes', '4', '--lanes-said', 'four is fine'], { deps });
    assert.equal(done.error, null, done.error?.message);
    assert.deepEqual([here.read().live_lanes, here.read().said.live_lanes.owner_said], [4, 'four is fine']);
    // It never reaches GitHub: neither the number nor their words.
    assert.doesNotMatch(JSON.stringify(fx.writes(done.calls)), /four is fine|live.lanes/i, label);
  }
  // Told once, it asks no more.
  const told = home({ live_lanes: 3 });
  assert.deepEqual(fixture().dry([], { deps: { ...placed, settingsHome: told.settingsHome } }).result.holds, []);
});

test('red-first: the lane question and whether the old controller stopped are answered by one line', () => {
  const here = home();
  const deps = { ...placed, settingsHome: here.settingsHome };
  const fx = fixture();
  fx.oldWrites();
  const { asks } = fx.dry([], { deps }).result;
  assert.deepEqual(asks.slice(0, 2).map(entry => entry.id), ['old-controller-stopped', 'live-lanes']);
  const line = /`node "[^"]*programme\.cjs" ([^`]+)`/.exec(asks[0].options[0].then)[1];
  const answers = { "<the owner's answer, in their words>": 'it stopped', '<number>': '5', '<their words about lanes>': 'five' };
  const words = [...line.matchAll(/"([^"]*)"|([^\s"]+)/g)].map(([, quoted, bare]) => quoted ?? bare).map(word => answers[word] ?? word);
  const done = fx.run([...words, '--json'], deps);
  assert.equal(done.error, null, done.error?.message);
  assert.equal(here.read().live_lanes, 5);
});

// This computer's own app files: { account: { organisation: { session: record } } }.
function app(files, own = LOCAL(9)) {
  const root = temporary('takeover-app-');
  for (const [account, organisations] of Object.entries(files)) {
    for (const [organisation, chats] of Object.entries(organisations)) {
      const dir = path.join(root, 'Claude-Data', 'claude_fixture', 'claude-code-sessions', account, organisation);
      fs.mkdirSync(dir, { recursive: true });
      for (const [session, record] of Object.entries(chats)) fs.writeFileSync(path.join(dir, `${session}.json`), JSON.stringify({ sessionId: session, ...record }));
    }
  }
  return { ...placed, chats: { env: own ? { CLAUDE_CODE_HOST_SESSION_ID: own } : {}, deps: { localAppData: root, home: path.join(root, 'home') } } };
}

test('red-first: on the same computer another account\'s chat is lost: its branch is freed and its folder named, with nothing deleted', () => {
  const folder = temporary('takeover-work-');
  fs.writeFileSync(path.join(folder, 'unsaved.txt'), 'kept');
  const deps = app({ old: { org: { [LOCAL(1)]: { cwd: folder } } }, mine: { org: { [LOCAL(9)]: {}, [LOCAL(2)]: {} } } });
  const fx = world({ 501: gate('g1-501', 'G1', near(1)), 502: gate('g1-502', 'G1', near(2)), 503: gate('g1-503', 'G1', near(3)) });
  const { asks, work } = fx.dry([], { deps }).result;
  assert.deepEqual([asks.map(entry => entry.id), work.gates.map(entry => entry.route)], [[], ['lost', 'message', 'lost']], 'one is another account\'s, one this account\'s, one nowhere here');
  assert.equal(JSON.stringify(work).includes(path.basename(folder)), false, 'the folder is in no report that may be posted');
  const run = claimed(fx, deps);
  assert.ok(run.of(501).endsWith(`, which frees its branch; then start the new chat in its own folder ${JSON.stringify(folder)}, where nothing was deleted`), run.of(501));
  run.run(run.of(501));
  assert.equal(gateOf(fx, 501).assignment.id, 'g1-501-e2');
  const entries = fx.aside(() => fx.other().read('child', 501)).doc.private.gate_sessions;
  assert.ok(entries.find(entry => entry.assignment === 'g1-501').closed_at, 'its record is closed, which frees the branch');
  assert.equal(fs.readFileSync(path.join(folder, 'unsaved.txt'), 'utf8'), 'kept');
  // A chat of this account that turns out not to answer has the same way on.
  assert.match(run.of(502), /; if it cannot be opened or does not answer, it is lost: run `[^`]* assign --issue 502 /);
});

