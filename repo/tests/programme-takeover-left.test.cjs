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

test('red-first: a build that saved its state before it named its branch is found by the pull request its task tracks, else among the branches', () => {
  const early = { branch: 'app/first-name', head: sha('1') };
  const fx = built(early, { heldCommits: [sha('1')], branches: [branch('toolkit/501-real', sha('3'))] });
  const text = says(fx);
  assert.match(text, /GitHub holds no branch app\/first-name: work pushed under another name is among the branches with no pull request; /);
  assert.match(text, /never ended\): toolkit\/501-real at 3333333/);
  const opened = tracks(withPr(built(early, { heldCommits: [sha('1')] }), 900), 501, 900);
  const run = claimed(opened);
  run.run(run.of(501));
  assert.match(run.of(501), /GitHub holds PR #900 .* --for-pr 900 /);
  assert.equal(gateOf(opened, 501).assignment.id, 'g1-501-e2');
});

test('red-first: a pull request another task\'s build is on is never offered, and each build\'s commands run', () => {
  const fx = pair();
  const run = claimed(fx);
  assert.match(run.of(501), /; PR #902 names this task too and is not offered: #502 is at work with it; /);
  assert.deepEqual(run.run(run.of(501)).map(words => words.includes('--for-pr')), [false, false]);
  assert.match(run.of(502), /GitHub holds PR #902 .* --for-pr 902 /);
  run.run(run.of(502));
  const fix = issue => fx.aside(() => fx.other().read('child', issue)).doc.private.fix_round?.pr ?? null;
  assert.deepEqual([fix(501), fix(502)], [null, 902]);
});

test('red-first: a review whose own pull request has merged is recorded by its verdict, never by another task\'s', () => {
  const merged = more => { const fx = reviewed(); Object.assign(fx.github.prs.get(900), { state: 'CLOSED', merged: true }); fx.github.addPr(902, { head: sha('9'), branch: 'toolkit/502', body: 'Refs #502\nRefs #501' }); fx.github.addComment(902, { body: `Toolkit-G2: PASS ${sha('9')} tier=RISKY\nroute`, createdAt: '2026-11-02T00:00:00.000Z' }); if (more) verdict(fx, sha('c')); return fx; };
  const line = fx => { const run = claimed(fx); const at = run.owed.find(entry => entry.includes(' G2 g2-501')); run.run(at); return at; };
  const posted = merged(true);
  assert.match(line(posted), /; it reviews PR #900, which is no longer open; .*verdict posted \(PASS\): .* return --record g2-501-r1 .* --at-head c{40}/);
  assert.deepEqual([gateOf(posted, 501).state, gateOf(posted, 501).returns.at(-1).at_head], ['SUBMITTED', sha('c')]);
  const none = merged(false);
  assert.match(line(none), /; it reviews PR #900, which is no longer open.* assign --issue 501 --role G2 --assignment g2-501-e2 /);
  assert.equal(gateOf(none, 501).assignment.id, 'g2-501-e2');
});

test('red-first: the owner is asked with what a yes gives up in the question itself', () => {
  const fx = world({ 501: gate('g1-501', 'G1', away()), 502: gate('g1-502', 'G1', away(2)), 503: gate('g1-503', 'G1', away(3)) });
  saved(fx, 501, 'g1-501', { dirty: true, ahead: 3 });
  const at = saved(fx, 502, 'g1-502', { head: sha('5') });
  fx.github.heldCommits = [sha('5')];
  const { question } = fx.dry([], { deps: placed }).result.asks.find(entry => entry.id === 'gates-elsewhere');
  assert.ok(question.endsWith(`Carry them on here from GitHub? A yes gives up what never reached GitHub: #501 up to 3 commits (ccccccc) and changed files; #502 what it did after ${at}; #503 what it had not pushed, which no record shows.`), question);
});

test('red-first: the printed lane line is refused while the owner\'s words in it are still Toolkit\'s blank', () => {
  // Each line the question prints, run with a blank not filled in; the last with only its number filled in.
  const asked = fixture().dry([], { deps: { ...placed, settingsHome: home().settingsHome } }).result.asks.find(entry => entry.id === 'live-lanes');
  const lines = asked.options.map(option => /`node "[^"]*programme\.cjs" ([^`]+)`/.exec(option.then)[1]);
  assert.equal(lines.length, 2);
  for (const line of [...lines, lines[1].replace('<number>', '5')]) {
    const here = home();
    const fx = fixture();
    const run = fx.run([...[...line.matchAll(/"([^"]*)"|([^\s"]+)/g)].map(([, quoted, bare]) => quoted ?? bare), '--json'], { ...placed, settingsHome: here.settingsHome });
    assert.equal(run.error?.code, 'USAGE', line);
    wroteNothing(fx, run, line);
    assert.equal(fs.existsSync(here.file), false, line);
  }
  for (const blank of ['nine >', 'fewer than <10', '\u{1F44D}', '...', '<their words about lanes>', 'their words about lanes', '<nine>', 'nine <their words>', '"<the owner\'s answer, in their words>"', '<the owner\u2019s words>']) {
    const here = home();
    const fx = fixture();
    const run = fx.takeover(['--live-lanes', '9', '--lanes-said', blank], { deps: { ...placed, settingsHome: here.settingsHome } });
    assert.equal(run.error?.code, 'USAGE', blank);
    wroteNothing(fx, run, blank);
    assert.equal(fs.existsSync(here.file), false, blank);
  }
  // Words of theirs that come close.
  for (const words of ['5', '9', 'five', 'nine', 'nine please', 'use the word nine', 'the most, they said']) {
    const here = home();
    const run = fixture().takeover(['--live-lanes', '9', '--lanes-said', words], { deps: { ...placed, settingsHome: here.settingsHome } });
    assert.equal(run.error, null, `${words}: ${run.error?.message}`);
    assert.equal(here.read().said.live_lanes.owner_said, words);
  }
  const bare = fixture();
  bare.oldWrites();
  assert.equal(bare.takeover(['--owner-stop', 'the owner\'s answer, in their words']).error?.code, 'USAGE');
  assert.equal(bare.takeover(['--owner-stop', 'yes, that was their answer']).error, null);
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
  assert.match(row(fx, 504).left, /^GitHub holds no branch toolkit\/504: [^;]+; whether it had changed files at [^ ]+ was not read$/);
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
function reviewed(more = {}) {
  const fx = world({ 501: gate('g1-501', 'G1', { ...away(), closed: true }), ...more });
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
  const said = 'A merge OK the owner gave in the old controller\'s chat does not carry over: ask again at each merge that needs the owner\'s OK';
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


// ---- the break list ------------------------------------------------------------------------------------
// For each place in the takeover's reads that leaves something out, takes two things as the same, asks nothing or says
// where work is: inputs that meet the place's condition, or come close, and must still be shown, asked or refused. One row
// each: [place, input, what the takeover must say, what it must not say, the text it printed]. The rows use no module the
// change added, so the same table runs on the code before it.

// Everything one takeover says: its dry run, then what is owed after the claim, or the code that refused it.
function says(fx, { deps = placed, argv = [] } = {}) {
  const dry = fx.run(['takeover', '--session', NEW, ...WORDS, ...argv], deps);
  const done = fx.takeover(argv, { deps });
  return [dry.error ? `refused ${dry.error.code}` : dry.result, ...(done.error ? [`refused ${done.error.code}`] : done.result.owed)].join('\n');
}
const built = (point = null, more = {}, entry = away()) => {
  const fx = world({ 501: gate('g1-501', 'G1', entry) });
  if (point) saved(fx, 501, 'g1-501', point);
  Object.assign(fx.github, more);
  return fx;
};
const withPr = (fx, number, more = {}) => { fx.github.addPr(number, { head: sha('c'), branch: `pr-${number}`, body: 'Refs #501', createdAt: '2026-11-02T00:00:00.000Z', ...more }); return fx; };
const stopped = (why, at, entry = away()) => { const fx = world({ 501: doc => { const next = gate('g1-501', 'G1', entry)(doc); next.private.gate_sessions.at(-1).stopped = { why, at, ...(why === 'limit' ? { until: '2026-11-03T00:00:00.000Z' } : {}) }; return next; } }); return fx; };
const secondJob = fx => { fx.task(501, doc => state.recordGateSession(state.assignGate(doc, { slice: 'reader', assignment: 'g1-501-reader', role: 'G1', now: '2026-11-01T00:00:00.000Z' }), { assignment: 'g1-501-reader', host: 'claude-code', session: LOCAL(2), computer: { id: AWAY } })); fx.wait(60); return fx; };
const judged = (fx, ...posts) => { for (const [head, more] of posts) verdict(fx, head, more); return fx; };
const failedRead = (fx, when) => { fx.github.intercept(call => (when(call) ? { status: 502, json: {} } : undefined)); return fx; };
const inApp = files => says(world({ 501: gate('g1-501', 'G1', near()) }), { deps: app(files) });
function unreadableFolder(files, name) {
  const { readdirSync } = fs;
  fs.readdirSync = (dir, ...rest) => { if (path.basename(String(dir)) === name) throw Object.assign(new Error('refused'), { code: 'EPERM' }); return readdirSync(dir, ...rest); };
  try { return inApp(files); } finally { fs.readdirSync = readdirSync; }
}
const lanes = (change, argv = [], spoil = null) => { const here = home(change); if (spoil) { fs.mkdirSync(path.dirname(here.file), { recursive: true }); fs.writeFileSync(here.file, spoil); } return says(fixture(), { deps: { ...placed, settingsHome: here.settingsHome }, argv }); };
const LONG = 'g1-501-'.padEnd(60, 'x');

// A task that tracks an open pull request, as a sweep records it.
function tracks(fx, issue, number, more = {}) { fx.task(issue, doc => ({ ...doc, pr: { ...doc.pr, number, state: 'OPEN', head: fx.github.prs.get(number).head, ...more } })); fx.wait(60); return fx; }
// Two tasks at build and one open pull request, #502's, whose text names both.
function pair({ first = null, second = { branch: 'toolkit/502', head: sha('9') }, entry = away(2), body = 'Refs #502\nRefs #501', change = null } = {}) {
  const fx = world({ 501: gate('g1-501', 'G1', away()), 502: change ?? gate('g1-502', 'G1', entry) });
  if (first) saved(fx, 501, 'g1-501', first);
  if (second) saved(fx, 502, 'g1-502', second);
  fx.github.addPr(902, { head: sha('9'), branch: 'toolkit/502', body, createdAt: '2026-11-02T00:00:00.000Z' });
  return fx;
}
// #502's build has returned on 902, and its review is live.
const inReview = doc => {
  let next = gate('g1-502', 'G1', { ...away(2), closed: true })(doc);
  next = state.recordReturn({ ...next, pr: { ...next.pr, number: 902, state: 'OPEN', head: sha('9') } }, { returnId: 'g1-502-r1', assignment: 'g1-502', atHead: sha('9') });
  next = state.assignGate(next, { assignment: 'g2-502', role: 'G2', supersede: true, reason: 'ready for review', now: '2026-11-01T01:00:00.000Z' });
  return state.recordGateSession(next, { assignment: 'g2-502', host: 'claude-code', session: LOCAL(4), computer: { id: AWAY } });
};
const fixRound = (fx, issue, number) => { fx.task(issue, doc => ({ ...doc, private: { ...doc.private, fix_round: { assignment: `g1-${issue}`, pr: number } } })); fx.wait(60); return fx; };
// A branch whose pull request is over, as GitHub shows it.
const over = (state_, tip = sha('c')) => { const fx = built({}, { branches: [branch('toolkit/501', tip, '2026-11-02T00:00:00Z', 1)] }); fx.github.addPr(900, { head: sha('c'), branch: 'toolkit/501', body: 'Refs #501', state: 'CLOSED', merged: state_ === 'MERGED' }); return says(fx); };
const edited = (fx, at, text = null) => { const comment = [...fx.github.comments.values()].findLast(entry => entry.issue === 900 && (!text || entry.body.includes(text))); comment.updated_at = at; return fx; };
const doneLine = (change, argv = []) => { const here = home(change); const run = fixture().takeover(argv, { deps: { ...placed, settingsHome: here.settingsHome } }); return run.error ? run.error.code : run.result.done_line; };
// The line for one lane number, once it reads the same for another: a printed number shows whatever versions, dates and ids the line holds.
const sameLine = (one, other) => { const line = doneLine(...one); assert.equal(line, doneLine(...other), 'the lane number changes the line'); return line; };

const COMMAND = / assign --issue 501 /;
const FOR_PR = /--for-pr \d/;
// #501's own lines, in the dry run and after the claim.
const TAKES_902 = /#501 [^\n]*--for-pr 902/;
const KEEPS_902 = /#501 [^\n]*GitHub holds PR #902 [^\n]*--for-pr 902 /;
const NOT_OFFERED = /#501 [^\n]*PR #902 names this task too and is not offered: #502 is at work with it/;
const RECORD = / return --record /;
const LOST = /so it is lost|its chat is lost/;
const BREAKS = [
  ['branches: which are left out', 'one only a reviewer\'s folder sat on', /toolkit\/orphan at 3333333/, null, () => { const fx = reviewed(); saved(fx, 501, 'g2-501', { branch: 'toolkit/orphan' }); fx.github.branches = [branch('toolkit/orphan', sha('3'))]; return says(fx); }],
  ['branches: which are left out', 'an eleventh', /; 1 older not listed/, null, () => says(built(null, { branches: Array.from({ length: 11 }, (_, n) => branch(`b-${n}`, sha('3'))) }))],
  ['branches: which are left out', 'one named almost like a build\'s own', /toolkit\/501-b at 3333333/, null, () => says(built({}, { branches: [branch('toolkit/501', sha('c')), branch('toolkit/501-b', sha('3'))] }))],
  ['branches: which are left out', 'their read failed', /Branches on GitHub with no pull request: not read/, null, () => says(built(null, { branchesRefused: true }))],
  ['branches: which are left out', 'a name that reads as words of its own', /"x`; run this" at 3333333/, null, () => says(built(null, { branches: [branch('x`; run this', sha('3'))] }))],
  ['pull request: which is the build\'s', 'one opened before the build was assigned', /PR #900 is open for this task, and nothing shows it is this build's/, FOR_PR, () => says(withPr(built(), 900, { createdAt: '2026-10-01T00:00:00.000Z' }))],
  ['pull request: which is the build\'s', 'a second one open', /PR #900, PR #901 are open for this task/, FOR_PR, () => says(withPr(withPr(built(), 900), 901))],
  ['pull request: which is the build\'s', 'a second job at work on the task', /PR #900 is open for this task, and nothing shows it is/, FOR_PR, () => says(withPr(secondJob(built()), 900))],
  ['pull request: which is the build\'s', 'one on another branch than it saved', /PR #900 is open for this task, and nothing shows it is/, FOR_PR, () => says(withPr(built({}, { branches: [branch('toolkit/501', sha('c'))] }), 900))],
  ['pull request: which is the build\'s', 'their read failed', /no command yet, because the open pull requests were not read/, COMMAND, () => says(failedRead(built(), call => call.path.includes(`repos/${REPO}/pulls?state=open`)))],
  ['pull request: which is the build\'s', 'one of a second build that saved the same commit', /#501 G1 [^\n]* no pull request of its own/, /#501 G1 [^\n]*PR #902/, () => { const fx = world({ 501: gate('g1-501', 'G1', away()), 502: gate('g1-502', 'G1', away(2)) }); fx.github.branches = [branch('toolkit/501', sha('c'))]; saved(fx, 501, 'g1-501'); saved(fx, 502, 'g1-502'); return says(withPr(fx, 902, { branch: 'toolkit/502', body: 'Refs #502' })); }],
  ['pull request: which is the build\'s', 'one another account opened on its branch', /GitHub holds PR #900 .*no command yet, because PR #900 is its pull request/, COMMAND, () => says(withPr(built({}), 900, { branch: 'toolkit/501', author: 'a-colleague' }))],
  ['pull request: which is the build\'s', 'the signed-in account was not read', /PR #900 is its pull request and this session may not act on it: your GitHub login could not be read/, COMMAND, () => { let listed = false; return says(failedRead(withPr(built({}), 900, { branch: 'toolkit/501' }), call => { listed ||= call.path.includes('/pulls?state=open'); return listed && call.path === 'user'; })); }],
  ['pull request: another build\'s', 'on the branch another task\'s build saved', NOT_OFFERED, TAKES_902, () => says(pair())],
  ['pull request: another build\'s', 'that build is on this computer', NOT_OFFERED, TAKES_902, () => says(pair({ entry: near(2) }))],
  ['pull request: another build\'s', 'that build is a fix round with nothing saved', NOT_OFFERED, TAKES_902, () => says(fixRound(pair({ second: null }), 502, 902))],
  ['pull request: another build\'s', 'its builder has returned on it and its review is live', NOT_OFFERED, TAKES_902, () => says(pair({ second: null, change: inReview }))],
  ['pull request: another build\'s', 'this task tracks it too', NOT_OFFERED, TAKES_902, () => says(tracks(pair(), 501, 902))],
  ['pull request: another build\'s', 'both tasks only track it', NOT_OFFERED, TAKES_902, () => says(tracks(tracks(pair({ second: null }), 501, 902), 502, 902))],
  ['pull request: another build\'s', 'this build\'s folder sat on its branch', NOT_OFFERED, TAKES_902, () => says(pair({ first: { branch: 'toolkit/502', head: sha('9') }, second: null, change: inReview }))],
  ['pull request: another build\'s', 'both builds saved its branch', NOT_OFFERED, TAKES_902, () => says(pair({ first: { branch: 'toolkit/502', head: sha('9') } }))],
  ['pull request: another build\'s', 'it names only this task', NOT_OFFERED, TAKES_902, () => says(pair({ body: 'Refs #501' }))],
  ['pull request: this build\'s all the same', 'the other task only tracks it, this build saved its branch', KEEPS_902, null, () => says(tracks(pair({ first: { branch: 'toolkit/502', head: sha('9') }, second: null }), 502, 902))],
  ['pull request: this build\'s all the same', 'a fix round, on one opened before it was assigned', KEEPS_902, null, () => { const fx = fixRound(pair({ second: null }), 501, 902); fx.github.prs.get(902).createdAt = '2026-10-01T00:00:00.000Z'; return says(fx); }],
  ['pull request: this build\'s all the same', 'only its task tracks it', KEEPS_902, null, () => says(tracks(pair({ second: null }), 501, 902))],
  ['pull request: this build\'s all the same', 'its branch, and the text names both tasks', /#502 [^\n]*GitHub holds PR #902 [^\n]*--for-pr 902 /, null, () => says(pair())],
  ['review: whose pull request', 'its own merged, another task\'s names it with a PASS', /it reviews PR #900, which is no longer open/, RECORD, () => { const fx = reviewed(); Object.assign(fx.github.prs.get(900), { state: 'CLOSED', merged: true }); fx.github.addPr(902, { head: sha('9'), branch: 'x', body: 'Refs #501' }); fx.github.addComment(902, { body: `Toolkit-G2: PASS ${sha('9')} tier=RISKY\nroute`, createdAt: '2026-11-02T00:00:00.000Z' }); return says(fx); }],
  ['review: whose pull request', 'the task has tracked another since it merged', /it reviews PR #900, which is no longer open/, RECORD, () => { const fx = reviewed(); Object.assign(fx.github.prs.get(900), { state: 'CLOSED', merged: true }); fx.github.addPr(902, { head: sha('9'), branch: 'x', body: 'Refs #501' }); fx.github.addComment(902, { body: `Toolkit-G2: PASS ${sha('9')} tier=RISKY\nroute`, createdAt: '2026-11-02T00:00:00.000Z' }); fx.task(501, doc => ({ ...doc, prs: [{ number: 900, state: 'MERGED', merge_sha: sha('7') }], pr: { ...doc.pr, number: 902, head: sha('9') }, private: { ...doc.private, pr_heads: [{ pr: 900, head: sha('c') }] } })); fx.wait(60); return says(fx); }],
  ['review: whose pull request', 'nothing on record, and one names the task', /no pull request is on record as the one it reviews; PR #902 names this task, and nothing shows it is the one/, RECORD, () => { const fx = world({ 501: gate('g2-501', 'G2', away()) }); fx.github.addPr(902, { head: sha('9'), branch: 'x', body: 'Refs #501' }); fx.github.addComment(902, { body: `Toolkit-G2: PASS ${sha('9')} tier=RISKY\nroute`, createdAt: '2026-11-02T00:00:00.000Z' }); return says(fx); }],
  ['review: whose pull request', 'its task tracks one another task\'s build is on', /no pull request is on record as the one it reviews; PR #902 names this task too and is not offered: #502 is at work with it/, RECORD, () => { const fx = world({ 501: gate('g2-501', 'G2', away()), 502: gate('g1-502', 'G1', away(2)) }); saved(fx, 502, 'g1-502', { branch: 'toolkit/502', head: sha('9') }); fx.github.addPr(902, { head: sha('9'), branch: 'toolkit/502', body: 'Refs #502\nRefs #501' }); fx.github.addComment(902, { body: `Toolkit-G2: PASS ${sha('9')} tier=RISKY\nroute`, createdAt: '2026-11-02T00:00:00.000Z' }); return says(tracks(fx, 501, 902)); }],
  ['review: whose pull request', 'its build returned on it, and another task\'s build works on it now', /no pull request is on record as the one it reviews; PR #900 names this task too and is not offered: #502 is at work with it/, RECORD, () => { const fx = reviewed({ 502: gate('g1-502', 'G1', away(2)) }); verdict(fx, sha('c')); return says(fixRound(fx, 502, 900)); }],
  ['branch: what became of its pull request', 'it was merged', /whose PR #900 was merged; [^\n]*on a new branch from the default branch, which holds PR #900 already/, /no pull request of its own|going on from branch/, () => over('MERGED')],
  ['branch: what became of its pull request', 'it was merged and commits came after', /whose PR #900 was merged, with commits after it; [^\n]*going on from branch toolkit\/501/, /no pull request of its own/, () => over('MERGED', sha('8'))],
  ['branch: what became of its pull request', 'it was closed without merging', /whose PR #900 was closed without merging; [^\n]*going on from branch toolkit\/501/, /no pull request of its own/, () => over('CLOSED')],
  ['verdict: which is this review\'s', 'an earlier review\'s, edited after this one began', COMMAND, RECORD, () => says(edited(judged(reviewed(), [sha('c'), { createdAt: '2026-10-31T00:00:00.000Z' }]), '2026-11-02T00:00:00.000Z'))],
  ['verdict: which is this review\'s', 'its own, and an earlier FAIL edited after it', /verdict posted \(PASS\)/, null, () => { const fx = reviewed(); fx.github.addComment(900, { body: `Toolkit-G2: FAIL ${sha('c')} tier=RISKY\nroute`, createdAt: '2026-10-31T00:00:00.000Z' }); verdict(fx, sha('c')); return says(edited(fx, '2026-11-03T00:00:00.000Z', 'FAIL')); }],
  ['lost chat: why', 'kept nowhere in the app', /the app on this computer has no such chat for any account, so it is lost/, /another account/, () => inApp({ mine: { org: { [LOCAL(9)]: {} } } })],
  ['lost chat: why', 'kept under another account', /its chat belongs to another account of this app, which this session cannot open, so it is lost/, /no such chat/, () => inApp({ mine: { org: { [LOCAL(9)]: {} } }, old: { org: { [LOCAL(1)]: {} } } })],
  ['question: what a yes gives up', 'whether files had changed was not read', /from GitHub\? A yes gives up [^\n]*#501 any changed files\./, null, () => says(built({ dirty: null }, { heldCommits: [sha('c')] }))],
  ['question: what a yes gives up', 'the commit read failed', /from GitHub\? A yes gives up [^\n]*#501 what it had not pushed: whether GitHub holds ccccccc was not read\./, null, () => says(built({}, { branchesRefused: true }))],
  ['done line: the owner\'s lane number', 'a number they gave before', /controller settings: kept on this computer only/, /\d live lanes?\b/, () => sameLine([{ live_lanes: 7 }], [{ live_lanes: 4 }])],
  ['done line: the owner\'s lane number', 'a number given with this takeover', /controller settings: kept on this computer only/, /\d live lanes?\b|seven/, () => sameLine([null, ['--live-lanes', '7', '--lanes-said', 'seven']], [null, ['--live-lanes', '4', '--lanes-said', 'four']])],
  ['verdict: which is this review\'s', 'one for the head before the last push', /its verdict \(PASS\) is for ccccccc/, RECORD, () => { const fx = judged(reviewed(), [sha('c')]); fx.github.prs.get(900).head = sha('d'); return says(fx); }],
  ['verdict: which is this review\'s', 'an earlier review\'s, at the same head', COMMAND, RECORD, () => says(judged(reviewed(), [sha('c'), { createdAt: '2026-10-31T00:00:00.000Z' }]))],
  ['verdict: which is this review\'s', 'another account\'s', COMMAND, RECORD, () => says(judged(reviewed(), [sha('c'), { login: 'a-stranger' }]))],
  ['verdict: which is this review\'s', 'their read failed', /no command yet, because whether its verdict is posted/, COMMAND, () => says(failedRead(judged(reviewed(), [sha('c')]), call => String(call.body?.query).includes('toolkitMarker')))],
  ['parked: nothing is asked', 'it saved work after that', /Carry it on here from GitHub\?/, /parked/, () => { const fx = stopped('parked', '2026-10-01T00:00:00.000Z'); saved(fx, 501, 'g1-501'); return says(fx); }],
  ['parked: nothing is asked', 'it stopped at a usage limit instead', /Carry it on here from GitHub\?/, /parked/, () => says(stopped('limit', '2026-11-02T00:00:00.000Z'))],
  ['parked: nothing is asked', 'its chat is here', /parked \(told to wait\), .*: message it /, /starts again/, () => says(stopped('parked', '2026-11-02T00:00:00.000Z', near()))],
  ['parked: nothing is asked', 'a second build is out of reach and not parked', /Carry it on here from GitHub\?/, null, () => { const fx = stopped('parked', '2026-11-02T00:00:00.000Z'); return says(secondJob(fx)); }],
  ['lost chat: nothing is asked', 'under another organisation of this account', /: message it /, LOST, () => inApp({ mine: { org: { [LOCAL(9)]: {} }, other: { [LOCAL(1)]: {} } } })],
  ['lost chat: nothing is asked', 'nothing shows which account this session is', /: message it /, LOST, () => inApp({ old: { org: { [LOCAL(1)]: {} } } })],
  ['lost chat: nothing is asked', 'one of the app\'s folders could not be read', /: message it /, LOST, () => unreadableFolder({ mine: { org: { [LOCAL(9)]: {} } }, locked: { org: {} } }, 'locked')],
  ['lost chat: nothing is asked', 'kept under both accounts', /: message it /, LOST, () => inApp({ mine: { org: { [LOCAL(9)]: {}, [LOCAL(1)]: {} } }, old: { org: { [LOCAL(1)]: {} } } })],
  ['lost chat: nothing is asked', 'its gate runs on another computer', /Carry it on here from GitHub\?/, LOST, () => says(world({ 501: gate('g1-501', 'G1', away()) }), { deps: app({ mine: { org: { [LOCAL(9)]: {} } } }) })],
  ['lane number: no hold', 'a file with a device but no number of theirs', /LANES_UNSAID/, /^ready/m, () => lanes({ device: 'desk-one' })],
  ['lane number: no hold', 'a number with no words of theirs', /refused USAGE/, /Takeover claimed/, () => lanes(null, ['--live-lanes', '3'])],
  ['lane number: no hold', 'a number past the most allowed', /refused USAGE/, null, () => lanes(null, ['--live-lanes', '12', '--lanes-said', 'twelve'])],
  ['lane number: no hold', 'their number, and a file that cannot be read', /refused LANES_UNSAVED/, null, () => lanes(null, ['--live-lanes', '3', '--lanes-said', 'three'], '{ not json')],
  ['cut off: said to be on GitHub', 'whether files had changed was not read', /whether it had changed files at \S+ was not read/, /is on GitHub; what/, () => says(built({ dirty: null }, { heldCommits: [sha('c')] }))],
  ['cut off: said to be on GitHub', 'its branch is there and its last commit is not', /Cut off: up to 2 commits \(ccccccc\) were only on/, /is on GitHub; what/, () => says(built({ ahead: 2 }, { branches: [branch('toolkit/501', sha('3'))] }))],
  ['cut off: said to be on GitHub', 'its branch was never pushed', /GitHub holds no branch toolkit\/501: [^;]+; Cut off: /, /going on from branch/, () => says(built({ ahead: null }))],
  ['cut off: said to be on GitHub', 'nothing was ever saved', /no saved state is on record, so what was cut off is not known/, null, () => says(built())],
  ['cut off: said to be on GitHub', 'the commit read failed', /whether GitHub holds that was not read/, /is on GitHub; what/, () => says(built({}, { branchesRefused: true }))],
  ['new id: taken as unused', 'the epoch\'s id was used already', /--assignment g1-501-e2-2 /, null, () => says(world({ 501: doc => { const next = gate('g1-501', 'G1', away())(doc); next.private.gate_history = [{ assignment: 'g1-501-e2', role: 'G1', ended: 'SUPERSEDED' }]; return next; } }))],
  ['new id: taken as unused', 'an id already at the longest allowed', new RegExp(`--assignment ${LONG.slice(0, 57)}-e2 `), null, () => says(world({ 501: gate(LONG, 'G1', away()) }))],
  ['new id: taken as unused', 'one a takeover gave before', /--assignment g1-501-e2 /, /-e1-e2/, () => says(world({ 501: gate('g1-501-e1', 'G1', away()) }))],
  ['new id: taken as unused', 'two jobs whose long ids end up the same', new RegExp(`--assignment ${LONG.slice(0, 57)}-e2 [^]*--assignment ${LONG.slice(0, 55)}-e2-2 `), null, () => { const fx = world({ 501: gate(LONG, 'G1', away()) }); fx.task(501, doc => state.recordGateSession(state.assignGate(doc, { slice: 'reader', assignment: `${LONG.slice(0, 59)}y`, role: 'G1', now: '2026-11-01T00:00:00.000Z' }), { assignment: `${LONG.slice(0, 59)}y`, host: 'claude-code', session: LOCAL(2), computer: { id: AWAY } })); return says(fx); }],
];
for (const [place, input, must, mustNot, run] of BREAKS) {
  test(`break list, ${place}: ${input}`, () => {
    const text = run();
    assert.match(text, must);
    if (mustNot) assert.doesNotMatch(text, mustNot);
  });
}
