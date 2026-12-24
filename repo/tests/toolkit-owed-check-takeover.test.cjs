'use strict';

// The turn end and the note after a compaction while a controller takeover has open steps
// (toolkit-owed-check-takeover.cjs), through the real turn-end check on real transcript shapes: only the chat that took over
// is told, it is told again after each mark, and the starts of new work wait. Red on the parent of the change: no turn end
// ever named a step, and a claim the host cut off left the chat unknown to the check.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..', '..');
const cache = require(path.join(ROOT, 'skills', 'github-program-reconciler', 'scripts', 'programme-attention-cache.cjs'));
const state = require(path.join(ROOT, 'skills', 'github-program-reconciler', 'scripts', 'programme-state.cjs'));
const steps = require(path.join(ROOT, 'skills', 'github-program-reconciler', 'scripts', 'programme-takeover-steps.cjs'));
const { KeepThis } = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-keep-this.cjs'));
const { claimOf } = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-owed-check-takeover.cjs'));
const { scanTranscript } = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-owed-check-hook.cjs'));
const { SESSION, NOW, HOUR, iso, finding, fixture, sectionOf, reads } = require('./support/owed-check-fixture.cjs');

const { controller, shown } = require('./support/owner-lists-fixture.cjs');

const NAME = 'desk-controller-2';
const TITLE = 'This chat\'s controller takeover is not done';
const CLAIM = session => `node "C:/t/programme.cjs" takeover --surface "test" --next "read the map" --session ${session} --apply --controller`;
const LANDED = `Takeover claimed, not done yet: ${NAME} holds #1 at epoch 2 (was 1); record INT-TK1-001 https://github.com/acme/app/issues/1#issuecomment-7`;
// As real transcripts hold them: a command past its time is a failed result, one moved to the background is not.
const TIMED_OUT = 'Exit code 143\nCommand timed out after 10m 0s\nchecking the parent';
const MOVED = 'Command did not complete within its 120s timeout and was moved to the background (ID: b1). Output is being written to a file.';
const ALL = steps.IDS;

// The parent document as a claim by `holder` left it, with the steps `marked` done.
function parentDoc({ holder = NAME, marked = [], epoch = 2, revision = 5, older = false, attention = [] } = {}) {
  const base = state.newParent({ repository: 'toolkit-test-fixture/owed', parentIssue: 1 });
  const marks = Object.fromEntries(marked.map(id => [id, { state: 'done', note: '', at: iso(NOW - HOUR) }]));
  return { ...base, revision, attention, fence: { epoch, holder_prefix: 'INT-TK1-', holder_session: holder }, private: { ...base.private, takeovers: [{ comment_id: 7, from_epoch: epoch - 1, ...(older ? {} : { steps: marks }) }] } };
}
// A chat, and what this computer keeps of the parent's takeover, written `hoursAgo`.
function chat(t) {
  const fx = fixture(t).desktop();
  fx.keeps = (given = {}, hoursAgo = 0.5) => {
    const doc = parentDoc(given);
    assert.equal(cache.writeTakeover(fx.repository, doc, steps.takeoverOf(doc), iso(NOW - hoursAgo * HOUR), { home: fx.home }), true);
    return fx;
  };
  fx.claims = (result = LANDED, { session = NAME, error = false, hoursAgo = 1 } = {}) => fx.shell(CLAIM(session), { result, error, hoursAgo }).writeTranscript();
  fx.told = (input = {}) => sectionOf(fx.run(input), TITLE);
  return fx;
}
const file = fx => cache.cacheFile(fx.repository, { home: fx.home }).replace(/\.json$/, '.takeover');

test('red-first: the chat that took over is stopped with one entry for all open steps, and again after each mark until none is left', t => {
  const fx = chat(t).claims().keeps().net([]);
  const first = fx.told();
  assert.match(first, /^This chat's controller takeover is not done \(1\):\n- takeover claimed at epoch 2, not done yet: open, in this order: numbers, gates, orientation, findings, sweep, shards, memory, table, land\./);
  assert.deepEqual(fx.run(), { outcome: 'SHOWN', output: null }, 'the same list again is silent');
  fx.deps.nowMs = NOW + HOUR;
  assert.match(fx.told(), /open, in this order: numbers, gates,/, 'an hour on it is named again');
  fx.deps.nowMs = NOW;
  fx.keeps({ marked: ['gates', 'land'], revision: 6 });
  assert.match(fx.told(), /open, in this order: numbers, orientation, findings, sweep, shards, memory, table\./);
  fx.keeps({ marked: ALL, revision: 7 });
  assert.equal(fx.told(), '');
});

test('the entry names the command that lists the steps and the two that mark them, and no wait puts it off', t => {
  const fx = chat(t).claims().keeps().net([]);
  const { reason } = fx.raw().output;
  assert.match(reason, /List them with node "[^"]+programme\.cjs" takeover-steps, settle each in that order, and mark them with node "[^"]+programme\.cjs" takeover-steps --done <ids> --controller --session <your writer name>, or .*--skip <ids> --reason "<why>"/);
  assert.doesNotMatch(reason.split('\n').find(line => line.startsWith('- takeover claimed')), /\(ref /, 'it has no wait ref');
});

test('red-first: a claim the host cut off at its time limit still names the steps, whether or not this computer learnt them', t => {
  const known = chat(t).claims(TIMED_OUT, { error: true }).keeps().net([]);
  assert.match(known.told(), /open, in this order: numbers, gates,/);
  // Cut off before it told this computer anything: no list, or only the one from before the claim.
  for (const [label, prepare] of [['no list', () => {}], ['a list from before', fx => fx.keeps({ holder: 'desk-controller-1', epoch: 1, marked: ALL }, 5)]]) {
    const fx = chat(t).claims(TIMED_OUT, { error: true }).net([]);
    prepare(fx);
    assert.match(fx.told(), /- this chat ran a takeover, and which of its steps are open is not known here/, label);
    // Once it is run, the command keeps the list and the same turn end names the steps.
    fx.keeps({}, 0);
    assert.match(fx.told(), /open, in this order: numbers, gates,/, label);
  }
});

test('every way a claim ends without its answer counts as one that may stand; a refusal, a denied call and a mention do not', t => {
  const claim = (text, failed) => claimOf(['takeover', '--apply', '--session', NAME, '--controller'], { text, failed, at: NOW });
  assert.deepEqual(claim(LANDED, false), { session: NAME, epoch: 2, at: NOW, landed: true });
  for (const [text, failed] of [[TIMED_OUT, true], ['Error: Exit code 143\nCommand timed out after 10m 0s', true], ['Exit code 137\n', true], [MOVED, false], ['Command running in background with ID: b2. Output is being written to: x', false], [undefined, false],
    ['CLAIM_UNCERTAIN: The claim of #1 may have landed: GitHub accepted it as commit abc, and no read settled it.', true]]) assert.equal(claim(text, failed).landed, null, String(text));
  assert.deepEqual(claim(`Exit code 1\nCLAIM_LANDED: The claim of #1 landed: ${NAME} took epoch 2 with this record (comment 7, commit c3).`, true), { session: NAME, epoch: 2, at: NOW, landed: true });
  for (const text of ['Exit code 1\nNOT_STOPPED: the old controller wrote 2 minutes ago. Nothing was written.', 'The user doesn\'t want to proceed with this tool use. The tool use was rejected', `Exit code 1\nALREADY_HOLDER: This name already holds #1 at epoch 2`]) assert.equal(claim(text, true), null, text);
  assert.equal(claim('', false).landed, null, 'an answer sent elsewhere may be a claim');
  assert.equal(claim('NOT_STOPPED: the old controller wrote 2 minutes ago.', false).landed, false, 'a refusal whose exit code was lost');
  assert.equal(claimOf(['takeover', '--session', NAME, '--controller'], { text: LANDED, failed: false, at: NOW }), null, 'a dry run claims nothing');
  assert.equal(claimOf(['takeover-steps', '--apply', '--controller'], { text: LANDED, failed: false, at: NOW }), null);
  // The name in a variable the shell filled is read from the claim's own words.
  assert.equal(claimOf(['takeover', '--apply', '--session=$ME'], { text: LANDED, failed: false, at: NOW }).session, NAME);
  assert.equal(claimOf(['takeover', '--apply', '--session', '$ME'], { text: TIMED_OUT, failed: true, at: NOW }).session, null);
  const fx = chat(t).claims('Exit code 1\nNOT_STOPPED: the old controller wrote 2 minutes ago.', { error: true });
  assert.equal(scanTranscript(fx.transcript, SESSION, NOW).controller, false, 'a refused claim makes no controller');
});

test('only the chat that took over is told: not the one it replaced, one that passes messages on, or an ordinary chat', t => {
  const others = [
    ['the controller this claim replaced', fx => fx.claims(LANDED.replace(NAME, 'desk-controller-1').replace('epoch 2 (was 1)', 'epoch 1 (was 0)'), { session: 'desk-controller-1', hoursAgo: 40 }), 'BLOCK'],
    ['a chat that only runs controller commands for others', fx => fx.controller().writeTranscript(), 'BLOCK'],
    ['a chat whose claim was cut off and lost to another', fx => fx.claims(TIMED_OUT, { session: 'desk-controller-9', error: true, hoursAgo: 2 }), 'BLOCK'],
    ['an ordinary chat', fx => fx.shell('git status').writeTranscript(), 'NOT_CONTROLLER'],
    ['a chat that only read the steps', fx => fx.shell('node programme.cjs takeover-steps').writeTranscript(), 'NOT_CONTROLLER'],
  ];
  for (const [label, prepare, outcome] of others) {
    const fx = chat(t);
    prepare(fx);
    fx.keeps().net([{ code: 'TASK_IDLE', state: 'new', changed_at: iso(NOW - 5 * HOUR) }]);
    const run = fx.run();
    assert.equal(run.outcome, outcome, label);
    assert.equal(sectionOf(run, TITLE), '', label);
    if (outcome === 'BLOCK') assert.match(run.output.reason, /TASK_IDLE on #7/, `${label}: its own list is whole`);
  }
});

test('while steps are open the starts of new work are left out and counted; reviews, landings and other findings stay, and all come back after the last mark', t => {
  const fx = chat(t).claims().keeps();
  fx.lanes = { in_use: [], picks: [{ issue: 11, pr: null }], builds: [], blocked: [], working: [], chores: { items: [], count: 0 }, held: [], live: 3 };
  const old = iso(NOW - 5 * HOUR);
  fx.net([{ id: 'aaaaaaaaaaaa', code: 'TASK_IDLE', state: 'new', changed_at: old }, { id: 'bbbbbbbbbbbb', code: 'MERGE_WAIT_IDLE', state: 'new', changed_at: old }, { id: 'cccccccccccc', code: 'PR_UNOWNED', state: 'new', changed_at: old },
    { id: 'dddddddddddd', code: 'CLOSE_DUE', state: 'new', kind: 'g1-7-a1', changed_at: old }]);
  const open = fx.run().output.reason;
  assert.doesNotMatch(open, /TASK_IDLE|MERGE_WAIT_IDLE/);
  assert.match(open, /- PR_UNOWNED on PR #7/);
  assert.match(open, /assignment g1-7-a1 on #7/);
  assert.match(open, /open, in this order: [a-z, ]+\. \d+ other entries that start new work are left out until then\./);
  fx.keeps({ marked: ALL, revision: 9 });
  const after = fx.run().output.reason;
  assert.match(after, /TASK_IDLE on #7/);
  assert.match(after, /MERGE_WAIT_IDLE on #7/);
});

test('each section is left out by the one table: which starts wait while a takeover is open, and which only while a chat winds down', () => {
  const { WindDown } = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-owed-check-wind-down.cjs'));
  const normal = new WindDown(null);
  const winding = new WindDown({ answer: 'yes', answered_at: 1 });
  const held = (wind, item, takeover) => wind.holds(item, { takeover });
  for (const section of ['slots', 'freelane', 'unblocked', 'unlaunched', 'park', 'waitmiss']) assert.deepEqual([held(normal, { section }, false), held(normal, { section }, true), held(winding, { section }, false)], [false, true, true], section);
  for (const section of ['controllerfix', 'govpause']) assert.deepEqual([held(normal, { section }, false), held(normal, { section }, true), held(winding, { section }, false)], [false, true, false], section);
  for (const section of ['agentuat', 'moved']) assert.deepEqual([held(normal, { section }, true), held(winding, { section }, false)], [false, true], section);
  for (const section of ['landing', 'fixdue', 'newhead', 'checksdone', 'result', 'message', 'owner', 'close', 'takesteps', 'reads', 'toString']) assert.deepEqual([held(normal, { section }, true), held(winding, { section }, true)], [false, false], section);
  // A plan ready for its build waits, parked builder or not; a build ready for its review goes on.
  for (const parked of [false, true]) assert.deepEqual([held(normal, { section: 'ready', next: 'G1', parked }, true), held(normal, { section: 'ready', next: 'G2', parked }, true)], [true, false]);
  assert.equal(held(normal, { section: 'ready', parked: true }, true), false, 'an effort to raise in a chat at work');
});

test('a claim by an older Toolkit holds nothing; a list that cannot be read is an unread item with its step', t => {
  const older = chat(t).claims().keeps({ older: true }).net([{ code: 'TASK_IDLE', state: 'new', changed_at: iso(NOW - 5 * HOUR) }]);
  assert.equal(older.told(), '');
  for (const text of ['', '{', '{}', '[]', 'null', JSON.stringify({ schema: 'toolkit.programme-takeover-steps.v1', epoch: 2, revision: 5, holder: 'x', kept: 'kept', open: ['gates'], at: iso(NOW) })]) {
    const fx = chat(t).claims().keeps().net([]);
    fs.writeFileSync(file(fx), text);
    const run = fx.run();
    assert.match(reads(run), /the open steps of the takeover this chat ran are kept in a file on this computer that cannot be read\. Run node "[^"]+programme\.cjs" takeover-steps, which writes it again/, text);
    const ordinary = chat(t).controller().writeTranscript().keeps().net([]);
    fs.writeFileSync(file(ordinary), text);
    assert.equal(reads(ordinary.run()), '', 'a chat that ran no takeover is told nothing of it');
  }
});

test('with no attention cache at all the steps are named all the same', t => {
  const fx = chat(t).claims().keeps();
  assert.equal(cache.readCache(fx.repository, { home: fx.home }), null);
  assert.match(fx.told(), /open, in this order: numbers, gates,/);
});

test('the live read before a stop decides: steps settled, or a parent taken over, on another computer are not asked for', t => {
  const idle = finding({ code: 'TASK_IDLE', changed_at: iso(NOW - 5 * HOUR) });
  const live = (fx, given) => { fx.github.putFile('state/parent-1.json', parentDoc({ ...given, attention: [idle] })); return fx; };
  const net = [idle];
  const settled = live(chat(t).claims().keeps().net(net), { marked: ALL, revision: 9 }).run();
  assert.equal(sectionOf(settled, TITLE), '');
  assert.match(settled.output.reason, /TASK_IDLE on #7/, 'and what waited for the last mark is back');
  assert.equal(live(chat(t).claims().keeps().net(net), { holder: 'desk-controller-3', epoch: 3 }).told(), '');
  assert.match(live(chat(t).claims().keeps().net(net), { marked: ['gates'], revision: 9 }).told(), /in this order: numbers, orientation,/);
});

test('an older list never replaces a newer one, and a run that cannot write says so', t => {
  const fx = chat(t).keeps({ marked: ['gates'], revision: 9 });
  fx.keeps({ revision: 8 });
  assert.deepEqual(cache.readTakeover(fx.repository, { home: fx.home }).open, ALL.filter(id => id !== 'gates'));
  fx.keeps({ holder: 'desk-controller-1', epoch: 1, revision: 50 });
  assert.equal(cache.readTakeover(fx.repository, { home: fx.home }).epoch, 2);
  fx.keeps({ holder: 'desk-controller-3', epoch: 3, revision: 1 });
  assert.equal(cache.readTakeover(fx.repository, { home: fx.home }).epoch, 3);
  assert.doesNotMatch(fs.readFileSync(file(fx), 'utf8'), /desk-controller/, 'the holder is a hash alone');
  fs.rmSync(file(fx));
  fs.mkdirSync(file(fx));
  const doc = parentDoc();
  assert.equal(cache.writeTakeover(fx.repository, doc, steps.takeoverOf(doc), iso(NOW), { home: fx.home }), false);
});

test('the open steps and the owner\'s own undone steps show at one turn end, each once, and neither hides or ends the other', t => {
  const fx = controller(t);
  fx.shell(CLAIM(NAME), { result: LANDED, hoursAgo: 1 }).writeTranscript();
  const keeps = (given = {}) => { const doc = parentDoc(given); assert.equal(cache.writeTakeover(fx.repository, doc, steps.takeoverOf(doc), iso(NOW), { home: fx.home }), true); };
  keeps();
  fx.net([], [{ issue: 7, kind: 'uat', pr: 9, at_head: null, needs: null }]);
  const OWN = 'Steps of the owner\'s that are not done', HELD = 'Steps waiting on the owner that can run now', HELD_TITLES = 'Steps programme state holds for the owner';
  const sections = result => [TITLE, HELD, HELD_TITLES, OWN].map(title => (result.output?.reason || '').split(`${title} (1):`).length - 1);
  const LIST = '**Needs you:**\n1. **N1: Sign in to the host:** open it and sign in.\n2. **Test #7:** run it once.';
  const at = (hours, reply = LIST) => { fx.deps.nowMs = NOW + hours * HOUR; return fx.end(reply); };

  const first = at(0, LIST.replace('N1: ', ''));
  assert.deepEqual(sections(first), [1, 1, 1, 1], first.output?.reason);
  assert.match(sectionOf(first, TITLE), /open, in this order: numbers, gates,/);
  assert.match(sectionOf(first, OWN), /- N1: Sign in to the host: open it and sign in\./);
  assert.ok(first.output.reason.indexOf(TITLE) < first.output.reason.indexOf(HELD), 'the takeover leads');
  assert.equal(at(0.5).output?.reason, undefined, 'both told, so the same turn end again stops nothing');

  // A list that drops the owner's step is sent back for that alone, and does not put off the hour of the open steps.
  const dropped = at(0.9, '**Needs you:**\n1. **Test #7:** run it once.').output.reason;
  assert.match(dropped, /left out N1 \("Sign in to the host"\)/);
  assert.doesNotMatch(dropped, /takeover is not done/);
  assert.deepEqual(sections(at(1.1)), [1, 1, 1, 1], 'an hour on, both are named again');

  // Settled steps leave the owner's list as it was, and a closed step of the owner's leaves the takeover's.
  keeps({ marked: ALL, revision: 9 });
  const settled = at(2.3, '.');
  assert.deepEqual(sections(settled), [0, 0, 0, 0]);
  assert.match(shown(settled).join('\n'), /N1: Sign in to the host/, 'the owner still sees it');
  keeps({ holder: NAME, epoch: 3, revision: 10 });
  fx.shell(CLAIM(NAME), { result: LANDED.replace('epoch 2 (was 1)', 'epoch 3 (was 2)'), hoursAgo: 0 }).writeTranscript();
  assert.equal(fx.step(['close', 'N1', '--answer', 'done']).code, 0);
  assert.deepEqual(sections(at(3.5, '**Needs you:**\n1. **Test #7:** run it once.')), [1, 1, 1, 0]);
});

test('after a compaction only the chat that took over is told to settle the steps; another chat of the owner gets the fact alone', t => {
  const fx = chat(t).claims().keeps().net([]);
  const keep = KeepThis.local({ registryOptions: { userHome: fx.home, testOnly: true }, home: fx.home });
  const note = (claims, ownerStarted = true) => keep.text({ cwd: fx.work, hostSession: null, ownerStarted, claims: () => claims });
  const own = scanTranscript(fx.transcript, SESSION, NOW).claims;
  assert.match(note(own), /\n- This chat took over as controller \(epoch 2\) and is not done: open steps numbers, gates, [a-z, ]+\. Settle them in that order before any new plan or build: node "[^"]+" takeover-steps\./);
  assert.match(note(own, false), /This chat took over as controller/, 'whoever opened the chat');
  assert.match(note([{ session: null, epoch: null, at: NOW, landed: null }]), /This chat ran a takeover, and which of its steps are open is not known here: run node "/);
  const other = note([]);
  assert.match(other, /\n- The controller takeover at epoch 2 is not done \(open: numbers, [a-z, ]+\); the chat that claimed it settles that\./);
  assert.doesNotMatch(other, /takeover-steps|Settle/);
  assert.doesNotMatch(note([], false), /takeover/);
  assert.doesNotMatch(note([{ session: 'desk-controller-1', epoch: 1, at: NOW - 40 * HOUR, landed: true }]), /This chat/);
  fx.keeps({ marked: ALL, revision: 9 });
  assert.doesNotMatch(note(own), /takeover/);
});
