'use strict';

// The break list of the takeover's steps: for each place in the code that lets a start through, hides an entry, stays silent,
// or says done or none, inputs that meet that place's condition or come close to it and must still be stopped, asked or shown.
// One row per input: [place, input, the right answer, run], through the real commands and the real turn end. The rows
// use no module the change added, so the same file runs on the code before it.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..', '..');
const { gate, state, world, PREFIX, MINUTE, NEW, controller } = require('./programme-takeover-fixture.cjs');
const { SESSION, NOW, HOUR, CHILD, iso, fixture } = require('./support/owed-check-fixture.cjs');
const { sessionHash } = require(path.join(ROOT, 'skills', 'github-program-reconciler', 'scripts', 'programme-checkpoint.cjs'));
const cache = require(path.join(ROOT, 'skills', 'github-program-reconciler', 'scripts', 'programme-attention-cache.cjs'));

const temps = [];
const temporary = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'takeover-breaks-')); temps.push(dir); return dir; };
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });

const HEAD = 'c'.repeat(40);
const HAND = 'gates,orientation,findings,sweep,shards,memory,table,scheduled,land';
const LOCAL = n => `local_00000000-0000-4000-8000-00000000000${n}`;
const launched = n => ({ host: 'claude-code', session: LOCAL(n), computer: { id: 'a'.repeat(12) }, active: true });
const REPLACE = ['--supersede', '--reason', 'the old chat is gone'];
const same = doc => doc;

// ---- starts: the parent NEW took over, every step open ------------------------------------------------

function taken(tasks = {}, prepare = () => {}) {
  const fx = world({ 501: same, 502: same, ...tasks });
  prepare(fx);
  fx.wait(60);
  const claim = fx.takeover();
  assert.equal(claim.error, null, claim.error?.message);
  const as = (session = NEW) => ['--controller', '--session', session];
  fx.assign = (role, id, argv = [], { issue = 501, session = NEW, prefix = null } = {}) => fx.run(['assign', '--issue', String(issue), '--role', role, '--assignment', id, ...argv, ...as(session), ...(prefix ? ['--prefix', prefix] : [])]);
  fx.steps = (...argv) => fx.run(['takeover-steps', ...argv, ...as()]);
  fx.order = ops => {
    const file = path.join(temporary(), 'order.json');
    fs.writeFileSync(file, JSON.stringify({ schema: 'toolkit.programme-holder-order.v1', order_id: 'break-order-1', parent_issue: 421, holder_session: NEW, epoch: 2, expires_at: new Date(fx.github.clock + 60 * MINUTE).toISOString(), record: 'break list', ops }));
    return fx.run(['run-order', '--order', file, '--session', NEW, '--json'], { orderClock: () => fx.github.clock });
  };
  fx.outcomes = (change, writer = { session: NEW, prefix: PREFIX }) => fx.aside(() => fx.other().mutate('parent', 421, { writer, change: doc => ({ ...doc, outcomes: doc.outcomes.map(change) }) }));
  fx.takeovers = change => fx.aside(() => fx.other().mutate('parent', 421, { writer: { session: NEW, prefix: PREFIX }, change: doc => { const next = structuredClone(doc); change(next.private.takeovers, next); return next; } }));
  fx.gateOf = issue => fx.aside(() => fx.other().read('child', issue)).doc?.gate?.assignment?.id ?? null;
  return fx;
}
// The refusal's code where the start was refused and the task's gate is as it was, else what happened.
function start(fx, run, issue = 501) {
  const before = fx.gateOf(issue);
  const done = run();
  const refused = done.error || (done.result?.outcome && done.result.outcome !== 'APPLIED' ? done.result : null);
  return refused && fx.gateOf(issue) === before ? `held: ${done.error?.code ?? (/TAKEOVER_OPEN/.test(JSON.stringify(done.result)) ? 'TAKEOVER_OPEN' : done.result.outcome)}` : `started ${fx.gateOf(issue)}`;
}
const withMethod = (owner, name, stub, effect) => { const kept = owner[name]; owner[name] = stub; try { return effect(); } finally { owner[name] = kept; } };
const unread = () => { throw new state.ProgrammeError('GH_FAILED', 'refused'); };
const OLD = ['--session', controller.session, '--controller'];
const done = run => assert.equal(run.error, null, run.error?.message);
const backIn = fx => done(fx.run(['return', '--issue', '501', '--record', 'old-r1', '--assignment', 'old', '--at-head', HEAD, ...OLD]));
const stop = fx => done(fx.run(['interrupt', '--issue', '501', '--reason', 'gone', ...OLD]));
const lane = 'INT-TK501-';
const laneOf = (issue, session) => fx => {
  fx.aside(() => fx.other().mutate('parent', 421, { writer: controller, change: doc => ({ ...doc, outcomes: doc.outcomes.map(outcome => (outcome.issue === issue ? { ...outcome, owner_prefix: lane } : outcome)) }) }));
  assert.equal(fx.run(['claim', '--issue', String(issue), '--lane', '--session', session, '--prefix', lane, '--controller']).error, null);
};

// The rows another check holds first, by its own code; every other row is held by the open steps.
const OTHER = {
  'the checkpoints that would show a start are not read': 'GH_FAILED',
  'the parent itself is not read': 'GH_FAILED',
  'a word in place of the record': 'USAGE',
  'a record with more text behind it': 'USAGE',
  'an empty record': 'USAGE',
  'a pull request that does not exist': 'USAGE',
  'a merged pull request of the task': 'USAGE',
  'another task\'s open pull request': 'USAGE',
  'its start on a task that is not its own': 'ROLE_REFUSED',
  'another session under the lane\'s prefix': 'ROLE_REFUSED',
  'the old controller, which holds nothing now': 'STALE_WRITER',
};
const STARTS = [
  ['work under way goes on', 'a build started over a review at work, naming no pull request', () => { const fx = taken({ 501: gate('g2-old', 'G2', launched(1)) }); return start(fx, () => fx.assign('G1', 'g1-new', REPLACE)); }],
  ['work under way goes on', 'an order that replaces a launched build and then starts a new one', () => {
    const fx = taken({ 501: gate('g1-old', 'G1', launched(1)) });
    return start(fx, () => fx.order([{ command: 'assign', issue: 501, role: 'G1', assignment: 'g1-next', supersede: true, reason: 'gone' }, { command: 'assign', issue: 502, role: 'G1', assignment: 'g1-new' }]), 502);
  }],
  ['work under way goes on', 'a never launched build beside a launched one on another task', () => { const fx = taken({ 501: gate('g1-old', 'G1', launched(1)), 502: gate('g1-idle', 'G1') }); return start(fx, () => fx.assign('G1', 'g1-new', REPLACE, { issue: 502 }), 502); }],
  ['work under way goes on', 'the checkpoints that would show a start are not read', () => {
    const fx = taken({ 501: gate('g1-old', 'G1') });
    return start(fx, () => withMethod(state.StateStore.prototype, 'listJournals', unread, () => fx.assign('G1', 'g1-new', REPLACE)));
  }],
  ...[['a plan over a returned build', 'G1', 'G0', backIn], ['a plan over a returned plan', 'G0', 'G0', backIn], ['a build from a returned plan', 'G0', 'G1', backIn], ['a build over one that waits on the owner', 'G1', 'G1', fx => { backIn(fx); done(fx.run(['return', '--issue', '501', '--consume', 'old-r1', '--verdict', 'WAITING_OWNER', ...OLD])); }],
    ['a build over a returned one whose pull request merged', 'G1', 'G1', fx => { fx.github.addPr(900, { head: HEAD, body: 'Refs #501', state: 'MERGED' }); backIn(fx); }], ['a build over one just stopped by hand', 'G1', 'G1', stop], ['a plan over a build just stopped by hand', 'G1', 'G0', stop], ['a plan over a running build', 'G1', 'G0', () => {}]]
    .map(([label, was, role, prepare]) => ['only a gate still at work is replaced', label, () => {
      const fx = taken({ 501: gate('old', was, launched(1)) }, prepare);
      return start(fx, () => fx.assign(role, 'new', prepare === stop ? [] : REPLACE));
    }]),
  ['only a gate still at work is replaced', 'a stopped build started again in one order with the stop', () => { const fx = taken({ 501: gate('old', 'G1', launched(1)) }); return start(fx, () => fx.order([{ command: 'interrupt', issue: 501, reason: 'gone' }, { command: 'assign', issue: 501, role: 'G1', assignment: 'new' }])); }],
  ['the owner\'s record goes first', 'a word in place of the record', () => { const fx = taken(); return start(fx, () => fx.assign('G1', 'g1-new', ['--queue-skip', 'yes'])); }],
  ['the owner\'s record goes first', 'a record with more text behind it', () => { const fx = taken(); return start(fx, () => fx.assign('G1', 'g1-new', ['--queue-skip', `${PREFIX}900 and the rest`])); }],
  ['the owner\'s record goes first', 'a second start in the same order, with no record', () => {
    const fx = taken();
    return start(fx, () => fx.order([{ command: 'assign', issue: 501, role: 'G1', assignment: 'g1-owner', 'queue-skip': `${PREFIX}900` }, { command: 'assign', issue: 502, role: 'G1', assignment: 'g1-new' }]), 502);
  }],
  ['the owner\'s record goes first', 'an empty record', () => { const fx = taken(); return start(fx, () => fx.assign('G1', 'g1-new', ['--queue-skip', ''])); }],
  ['queue number 0 goes first', 'a task with no number', () => { const fx = taken(); fx.outcomes(outcome => (outcome.issue === 501 ? { ...outcome, order: 0, urgent: undefined } : outcome)); return start(fx, () => fx.assign('G1', 'g1-new')); }],
  ['queue number 0 goes first', 'a second task behind the urgent one, in one order', () => {
    const fx = taken();
    fx.outcomes(outcome => (outcome.issue === 502 ? { ...outcome, order: 0, urgent: true } : outcome));
    return start(fx, () => fx.order([{ command: 'assign', issue: 502, role: 'G1', assignment: 'g1-urgent' }, { command: 'assign', issue: 501, role: 'G1', assignment: 'g1-new' }]));
  }],
  ['queue number 0 goes first', 'another open task is the urgent one', () => { const fx = taken(); fx.outcomes(outcome => (outcome.issue === 502 ? { ...outcome, order: 0, urgent: true } : outcome)); return start(fx, () => fx.assign('G1', 'g1-new')); }],
  ['queue number 0 goes first', 'number 1, the next in line', () => { const fx = taken(); fx.outcomes(outcome => (outcome.issue === 501 ? { ...outcome, order: 1 } : outcome)); return start(fx, () => fx.assign('G0', 'g0-new')); }],
  ['a lane controller goes on', 'its start on a task that is not its own', () => { const fx = taken({}, laneOf(501, 'lane-1')); return start(fx, () => fx.assign('G1', 'g1-new', [], { issue: 502, session: 'lane-1', prefix: lane }), 502); }],
  ['a lane controller goes on', 'the new controller\'s own start beside that lane', () => { const fx = taken({}, laneOf(501, 'lane-1')); return start(fx, () => fx.assign('G1', 'g1-new', [], { issue: 502 }), 502); }],
  ['a lane controller goes on', 'another session under the lane\'s prefix', () => { const fx = taken({}, laneOf(501, 'lane-1')); return start(fx, () => fx.assign('G1', 'g1-new', [], { session: 'lane-2', prefix: lane })); }],
  ['a lane controller goes on', 'the old controller, which holds nothing now', () => { const fx = taken(); return start(fx, () => fx.assign('G1', 'g1-new', [], { session: controller.session })); }],
  ['a fix round goes on', 'a pull request that does not exist', () => { const fx = taken(); return start(fx, () => fx.assign('G1', 'g1-new', ['--for-pr', '999'])); }],
  ['a fix round goes on', 'a merged pull request of the task', () => { const fx = taken({}, before => before.github.addPr(900, { head: HEAD, body: 'Refs #501', state: 'MERGED' })); return start(fx, () => fx.assign('G1', 'g1-new', ['--for-pr', '900'])); }],
  ['a fix round goes on', 'another task\'s open pull request', () => { const fx = taken({}, before => before.github.addPr(900, { head: HEAD, body: 'Refs #502' })); return start(fx, () => fx.assign('G1', 'g1-new', ['--for-pr', '900'])); }],
  ['a fix round goes on', 'a new plan that names an open pull request', () => { const fx = taken({}, before => before.github.addPr(900, { head: HEAD, body: 'Refs #501' })); return start(fx, () => fx.assign('G0', 'g0-new', ['--for-pr', '900'])); }],
  ['no live list holds nothing', 'the claim\'s epoch kept as text', () => { const fx = taken(); fx.takeovers(list => { list.at(-1).from_epoch = '1'; }); return start(fx, () => fx.assign('G1', 'g1-new')); }],
  ['no live list holds nothing', 'the claim\'s epoch lost beside its open list', () => { const fx = taken(); fx.takeovers(list => { delete list.at(-1).from_epoch; }); return start(fx, () => fx.assign('G1', 'g1-new')); }],
  ['no live list holds nothing', 'an older claim listed after the live one', () => { const fx = taken(); fx.takeovers(list => { list.push({ comment_id: 3, from_epoch: 0 }); }); return start(fx, () => fx.assign('G1', 'g1-new')); }],
  ['no live list holds nothing', 'the parent itself is not read', () => { const fx = taken(); const { read } = state.StateStore.prototype; return start(fx, () => withMethod(state.StateStore.prototype, 'read', function (kind, ...rest) { return kind === 'parent' ? unread() : read.call(this, kind, ...rest); }, () => fx.assign('G1', 'g1-new'))); }],
  ...[['a mark whose time is empty', { state: 'done', note: '', at: '' }], ['a skip whose reason is blank', { state: 'skipped', note: '  ', at: '2026-11-01T00:00:00.000Z' }], ['a mark in capitals', { state: 'DONE', at: '2026-11-01T00:00:00.000Z' }], ['a list where the mark goes', [{ state: 'done', at: '2026-11-01T00:00:00.000Z' }]]]
    .map(([label, mark]) => ['a valid mark settles its step', label, () => {
      const fx = taken();
      const good = { state: 'done', note: '', at: '2026-11-01T00:00:00.000Z' };
      fx.takeovers(list => { list.at(-1).steps = { ...Object.fromEntries(['numbers', ...HAND.split(',')].map(id => [id, good])), sweep: mark }; });
      return start(fx, () => fx.assign('G1', 'g1-new'));
    }]),
  ...[['a skip whose reason is the next flag', ['--skip', 'land', '--reason']], ['a skip of the hand-kept numbers beside a real one', ['--skip', 'land,numbers', '--reason', 'none left']], ['a skip of nothing', ['--skip', '', '--reason', 'none left']], ['a skip in capitals', ['--skip', 'LAND', '--reason', 'none left']]]
    .map(([label, argv]) => ['a skip settles its step', label, () => { const fx = taken(); fx.steps('--done', HAND.replace(',land', '')); fx.steps(...argv); return start(fx, () => fx.assign('G1', 'g1-new')); }]),
  ...[['the private part patched to a word', { private: 'done' }], ['the private part patched to a list', { private: [] }], ['the epoch patched past the claim', { fence: { epoch: 9 } }], ['the list patched beside a plain change', { next_action: 'x', private: { takeovers: null } }]]
    .map(([label, patch]) => ['only a mark changes the list', label, () => { const fx = taken(); const file = path.join(temporary(), 'patch.json'); fs.writeFileSync(file, JSON.stringify(patch)); const run = fx.run(['update-parent', '--patch', file, '--controller', '--session', NEW]); assert.notEqual(run.error?.code, 'USAGE', run.error?.message); return start(fx, () => fx.assign('G1', 'g1-new')); }]),
  ['the last mark says done', 'a task with no number filed beside the marks', () => { const fx = taken(); fx.github.addIssue(599, { parent: 421 }); fx.steps('--done', HAND); return start(fx, () => fx.assign('G1', 'g1-new')); }],
  ['the last mark says done', 'every step but one, twice', () => { const fx = taken(); fx.steps('--done', HAND.replace(',land', '')); fx.steps('--done', HAND.replace(',land', '')); return start(fx, () => fx.assign('G1', 'g1-new')); }],
  ['the last mark says done', 'a known step beside an unknown one', () => { const fx = taken(); fx.steps('--done', `${HAND},nothing`); return start(fx, () => fx.assign('G1', 'g1-new')); }],
  ['the last mark says done', 'the marks of the controller before, for a claim made since', () => {
    const fx = taken();
    fx.steps('--done', HAND);
    fx.wait(60);
    assert.equal(fx.takeover([], { session: 'desk-controller-3' }).error, null);
    return start(fx, () => fx.assign('G1', 'g1-new', [], { session: 'desk-controller-3' }));
  }],
];

for (const [place, input, run] of STARTS) test(`${place}: ${input} is held`, () => assert.equal(run(), `held: ${OTHER[input] ?? 'TAKEOVER_OPEN'}`));

// ---- the takeover's own text ---------------------------------------------------------------------------

const claimText = (tasks, prepare, effect = run => run()) => { const fx = world({ 501: same, 502: same, ...tasks }); prepare?.(fx); fx.wait(60); const claim = effect(() => fx.takeover()); assert.equal(claim.error, null, claim.error?.message); return claim.result; };
const readyMade = result => String(result.steps?.ready_made ?? 'no line');
const TEXTS = [
  ['a step read as empty is offered ready made', 'an open gate chat', () => /gates/.test(readyMade(claimText({ 501: gate('g1-old', 'G1', launched(1)) }))), false],
  ['a step read as empty is offered ready made', 'a review assigned and never launched', () => /gates/.test(readyMade(claimText({ 501: gate('g2-old', 'G2') }))), false],
  ['a step read as empty is offered ready made', 'a second task\'s gate behind a new build never launched', () => /gates/.test(readyMade(claimText({ 501: gate('g1-old', 'G1'), 502: gate('g1-two', 'G1', launched(2)) }))), false],
  ['attention reads clear', 'open steps and no finding', () => { const fx = taken(); return /^Attention: takeover claimed, not done yet \(/.test(fx.run(['attention']).result); }, true],
  ['attention reads clear', 'one step left', () => { const fx = taken(); fx.steps('--done', HAND.replace(',land', '')); return /^Attention: takeover claimed, not done yet \(open: land;/.test(fx.run(['attention']).result); }, true],
  ['attention reads clear', 'a damaged list', () => { const fx = taken(); fx.takeovers(list => { list.at(-1).steps = 'done'; }); return /^Attention: takeover claimed, not done yet \(/.test(fx.run(['attention']).result); }, true],
  ['attention reads clear', 'a claim whose epoch is damaged', () => { const fx = taken(); fx.takeovers(list => { list.at(-1).from_epoch = null; }); return /^Attention: takeover claimed, not done yet \(/.test(fx.run(['attention']).result); }, true],
];
for (const [place, input, run, right] of TEXTS) test(`${place}: ${input}`, () => assert.equal(run(), right));

// ---- the cloud jobs of the governance check: with these files on the default branch, is what is said right? ------------

const JOBS = require(path.join(ROOT, 'repo', 'scripts', 'toolkit-cloud-jobs.cjs'));
const WORKFLOW = name => `.github/workflows/toolkit-${name}.yml`;
const jobLines = (held, findings = []) => JOBS.guideLines({ ...JOBS.buildCloudJobsGuide({ root: ROOT }), held }, findings).join('\n');
for (const [input, held, findings, right] of [
  ['the sweep without its gate', [WORKFLOW('programme-sweep')], [], /^- programme-sweep: does not run here, because .*sweep-gate\.yml is not/m],
  ['the gate without the sweep, behind a whole job', [WORKFLOW('shard-timings'), WORKFLOW('programme-sweep-gate')], [], /^- programme-sweep: does not run here, because .*sweep\.yml is not/m],
  ['a second file whose finding is not the first one listed', [WORKFLOW('programme-sweep'), WORKFLOW('programme-sweep-gate')], [{ message: 'other' }, { message: `${WORKFLOW('programme-sweep')} was changed by hand` }], /^- programme-sweep: .*first see what is said above of .*sweep\.yml$/m],
  ['the files were not read', null, [], /could not be read, so no job is listed/],
]) test(`a job that is not here is left out: ${input} is shown`, () => assert.match(jobLines(held, findings), right));

// ---- the turn end and the note after a compaction ------------------------------------------------------

const NAME = 'desk-controller-2';
const TITLE = 'This chat\'s controller takeover is not done';
const CLAIM = (session = NAME, more = '') => `node "C:/t/programme.cjs" takeover --surface "test" --next "read the map" --session ${session} --apply --controller${more}`;
const LANDED = (name = NAME, epoch = 2) => `Takeover claimed, not done yet: ${name} holds #1 at epoch ${epoch} (was ${epoch - 1}); record INT-TK1-001`;
const TIMED_OUT = 'Exit code 143\nCommand timed out after 10m 0s';
const IDS = ['numbers', ...HAND.split(',')];

function chat(t, { holder = NAME, epoch = 2, open = IDS, minutesAgo = 5, stored = true } = {}) {
  const fx = fixture(t).desktop();
  fx.keep = given => { const file = cache.cacheFile(fx.repository, { home: fx.home }).replace(/\.json$/, '.takeover'); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof given === 'string' ? given : JSON.stringify({ schema: 'toolkit.programme-takeover-steps.v1', epoch, revision: 5, holder: sessionHash(holder), kept: 'kept', open, at: iso(NOW - minutesAgo * 60000), ...given })); return fx; };
  if (stored) fx.keep({});
  fx.claim = (result = LANDED(), { command = CLAIM(), ...opts } = {}) => fx.shell(command, { result, ...opts });
  fx.reason = () => { fx.writeTranscript(); if (!cache.readCache(fx.repository, { home: fx.home })) fx.net([]); return fx.run().output?.reason || ''; };
  fx.asked = () => (fx.reason().includes(TITLE) ? 'asked' : 'silent');
  return fx;
}
const CUT = { error: true, hoursAgo: 0.25 };
const EARLY = { holder: 'desk-controller-1', epoch: 1, open: [] };
const start_ = { name: 'mcp__ccd_session__start_session', error: true, result: 'Start sessions only on the user\'s own words to you here; this turn runs an automated event, another session\'s message, or the task another session gave you.' };
const owned = (fx, hoursAgo) => { const index = fx.rows.length; fx.rows.push({ type: 'user', sessionId: SESSION, timestamp: iso(NOW - hoursAgo * HOUR), turnPosition: { promptIndex: index, turnIndex: index }, origin: { kind: 'human' }, turnOrigin: 'human', message: { role: 'user', content: 'ok' } }); return fx; };
const given = (fx, issue, assignment) => { assert.equal(cache.writeGateSession(fx.repository, { issue, assignment, session: null, closed: false, host: null }, { home: fx.home, now: () => iso(NOW - 5 * HOUR) }), true); return fx; };

const TURNS = [
  ['an answer that is no claim is ignored', 'a claim whose answer went to a file', fx => fx.claim('ok', { command: CLAIM(NAME, ' > claim.txt') }).asked(), { stored: false }],
  ['an answer that is no claim is ignored', 'a claim with a second command behind it, cut off', fx => fx.claim(TIMED_OUT, { ...CUT, command: `${CLAIM()} && node "C:/t/programme.cjs" takeover-steps` }).asked(), { stored: false }],
  ['an answer that is no claim is ignored', 'a refused claim and then a second one cut off', fx => fx.claim('Exit code 1\nNOT_STOPPED: the old controller wrote 2 minutes ago.', { error: true }).claim(TIMED_OUT, CUT).asked(), { stored: false }],
  ['an answer that is no claim is ignored', 'a claim the user interrupted', fx => fx.claim('[Request interrupted by user for tool use]', CUT).asked(), { stored: false }],
  ['a list under another name settles it', 'the old controller\'s list, refreshed after the cut-off claim began', fx => fx.claim(TIMED_OUT, CUT).asked(), { ...EARLY, minutesAgo: 10 }],
  ['a list under another name settles it', 'a claim that lost and a later one that holds the parent', fx => fx.claim(TIMED_OUT, { ...CUT, hoursAgo: 4, command: CLAIM('desk-controller-7') }).claim(LANDED()).asked(), {}],
  ['a list under another name settles it', 'a landed claim at a newer epoch than the list', fx => fx.claim(LANDED(NAME, 3)).asked(), { ...EARLY, epoch: 2 }],
  ['a list under another name settles it', 'the kept list cannot be read', fx => { fx.keep('{'); return /the open steps of the takeover this chat ran .*cannot be read/.test(fx.claim().reason()) ? 'asked' : 'silent'; }, {}],
  ['a claim from a relay pack is not this chat\'s', 'a pack that orders another name\'s claim', fx => { fx.rows.push({ type: 'user', sessionId: SESSION, timestamp: iso(NOW - 3 * HOUR), message: { role: 'user', content: `=== TOOLKIT RELAY PACK v1 ===\nCommand: ${CLAIM('desk-controller-22')}` } }); return fx.claim().asked(); }, {}],
  ['a claim from a relay pack is not this chat\'s', 'the playbook\'s own pack template, read by the chat', fx => fx.call({ name: 'Read', input: { file_path: 'x.md' }, result: `=== TOOLKIT RELAY PACK v1 === ${NAME} --controller` }).claim().asked(), {}],
  ['a claim from a relay pack is not this chat\'s', 'a pack this chat wrote for a relay', fx => { fx.rows.push({ type: 'assistant', sessionId: SESSION, timestamp: iso(NOW - 3 * HOUR), message: { role: 'assistant', content: [{ type: 'text', text: `=== TOOLKIT RELAY PACK v1 === ${CLAIM()}` }] } }); return fx.claim().asked(); }, {}],
  ['a start of new work is left out', 'a review assigned and not launched', fx => (/g2-7-a1/.test(given(fx, 7, 'g2-7-a1').claim().reason()) ? 'asked' : 'silent'), {}],
  ['a start of new work is left out', 'a fix round not launched, on a task whose pull request is open', fx => { fx.builders = [{ issue: 7, pr: 70, builder: cache.gateSessionHash(CHILD(3)), at: iso(NOW - HOUR) }]; return /g1-7-a2/.test(given(fx, 7, 'g1-7-a2').claim().reason()) ? 'asked' : 'silent'; }, {}],
  ['a start of new work is left out', 'a review the app refused to start, still waiting', fx => { owned(fx, 6).call({ ...start_, hoursAgo: 5, input: { initiation: 'user_asked', title: 'Review of PR 70', prompt: 'Gate: G2\nRoute: owner-claude REVIEWER fixture/high\nAssignment: g2-7-a1\nReview PR 70.' } }); return /Review of PR 70.*refused at/.test(owned(fx.claim(), 0.5).reason()) ? 'asked' : 'silent'; }, {}],
  ['a start of new work is left out', 'every start, while the steps are not known', fx => { given(fx, 7, 'g1-7-a1'); return /g1-7-a1/.test(fx.claim(TIMED_OUT, CUT).reason()) ? 'asked' : 'silent'; }, { stored: false }],
  ['nothing is owed after a compaction', 'a cut-off claim with no list here', fx => compacted(fx.claim(TIMED_OUT, CUT)), { stored: false }],
  ['nothing is owed after a compaction', 'a landed claim with a second one refused behind it', fx => compacted(fx.claim().claim('Exit code 1\nALREADY_HOLDER: This name already holds #1', { error: true })), {}],
  ['nothing is owed after a compaction', 'a list that cannot be read', fx => compacted(fx.keep('[]').claim()), {}],
  ['nothing is owed after a compaction', 'one step left', fx => compacted(fx.claim()), { open: ['land'] }],
];
// The list this computer keeps, written over what it kept before: the open steps read back, or what the write answered.
function rewritten(fx, { epoch, revision, open }, spoil = () => {}) {
  spoil(cache.cacheFile(fx.repository, { home: fx.home }).replace(/\.json$/, '.takeover'));
  const told = cache.writeTakeover?.(fx.repository, { fence: { epoch }, revision }, { epoch, kept: 'kept', open, holder: sessionHash('desk-controller-8') }, iso(NOW), { home: fx.home });
  return told === true ? cache.readTakeover(fx.repository, { home: fx.home }).open?.join(',') : `told ${told}`;
}
for (const [input, given, spoil, right] of [
  ['a new claim at a lower revision', { epoch: 3, revision: 1, open: ['land'] }, undefined, 'land'],
  ['a mark after a mark, by another name', { epoch: 2, revision: 6, open: ['table'] }, undefined, 'table'],
  ['a kept list that cannot be read', { epoch: 1, revision: 1, open: ['land'] }, file => fs.writeFileSync(file, '{'), 'land'],
  ['a folder where the file goes', { epoch: 3, revision: 9, open: ['land'] }, file => { fs.rmSync(file); fs.mkdirSync(file); fs.writeFileSync(path.join(file, 'x'), ''); }, 'told false'],
]) test(`an older list is not kept over a newer one: ${input}`, t => assert.equal(rewritten(chat(t), given, spoil), right));

// ---- the same steps, later: [input, what the first turn end follows, hours to the later turn ends, asked at each] -------

const later = (fx, hours) => { fx.deps.nowMs = NOW + hours * HOUR; return fx.run().output?.reason?.includes(NAMED) ? 'asked' : 'silent'; };
const NAMED = 'takeover';
for (const [input, prepare, hours, right] of [
  ['one hour on, with no mark', fx => fx.claim(), [0, 0.98, 1, 1.5, 2.1], ['asked', 'silent', 'asked', 'silent', 'asked']],
  ['the next day and three days on', fx => fx.claim(), [0, 26, 72], ['asked', 'asked', 'asked']],
  ['a claim whose steps are not known here', fx => { fs.rmSync(kept(fx)); return fx.claim(TIMED_OUT, CUT); }, [0, 0.5, 1.1], ['asked', 'silent', 'asked']],
  ['a kept list that cannot be read', fx => fx.keep('{').claim(), [0, 0.5, 1.1], ['asked', 'silent', 'asked']],
  ['one step left, then none', fx => fx.keep({ open: ['land'] }).claim(), [0, 1.2, () => 2.4], ['asked', 'asked', 'silent']],
]) test(`the open steps are named again: ${input}`, t => {
  const fx = prepare(chat(t)).writeTranscript().net([]);
  assert.deepEqual(hours.map(at => { if (typeof at === 'function') { fx.keep({ revision: 9, open: [] }); return later(fx, at()); } return later(fx, at); }), right);
});
const kept = fx => cache.cacheFile(fx.repository, { home: fx.home }).replace(/\.json$/, '.takeover');

// ---- whose claim it is: rows of the chat before its claim --------------------------------------------------

const row = (text, more) => fx => { const index = fx.rows.length; fx.rows.push({ type: 'user', sessionId: SESSION, timestamp: iso(NOW - 3 * HOUR), turnPosition: { promptIndex: index, turnIndex: index + 1 }, message: { role: 'user', content: text }, ...more }); return fx; };
const PEER = { isMeta: true, turnOrigin: 'peer', origin: { kind: 'peer', from: LOCAL(1), name: 'Controller', hostInjected: true } };
const FIRST = { turnOrigin: 'host_synthetic', hostSaysNotTyped: true, turnPosition: { promptIndex: 0, turnIndex: 1 } };
const HUMAN = { origin: { kind: 'human' }, turnOrigin: 'human' };
const RELAY = `=== TOOLKIT RELAY PACK v1 ===\nCommand: ${CLAIM()}`;
for (const [input, rows, right] of [
  ['a relay pack another chat sent', [row(RELAY, PEER)], 'silent'],
  ['a plain brief another chat sent', [row(`You are an executor. Run this and report: ${CLAIM()}`, PEER)], 'silent'],
  ['the brief that started this chat', [row(`You are an executor. Run: ${CLAIM()}`, FIRST)], 'silent'],
  ['a brief in words, the name ending a sentence', [row(`Run the prepared takeover with --apply and --controller, as ${NAME}. Then report.`, PEER)], 'silent'],
  ['a brief with the name joined to its option', [row(`node programme.cjs takeover --apply --controller --session=${NAME}`, PEER)], 'silent'],
  ['a brief beside a reminder of the app', [row([{ type: 'text', text: '<system-reminder>Linked sessions now</system-reminder>' }, { type: 'text', text: CLAIM() }], FIRST)], 'silent'],
  ['the owner made it controller, and the old chat wrote the command too', [row('controller takeover', HUMAN), row(`I have stopped. Run ${CLAIM()}`, PEER)], 'asked'],
  ['the owner\'s sentence, then the old chat\'s command', [row('You are taking over as controller for owner/name. First read the playbook.', HUMAN), row(CLAIM(), PEER)], 'asked'],
  ['another chat names it and orders nothing', [row(`${NAME} is my controller now; I detached from the old one after its takeover.`, PEER)], 'asked'],
  ['another chat orders another name\'s claim', [row(CLAIM('desk-controller-22'), PEER)], 'asked'],
  ['the owner pasted the command', [row(CLAIM(), HUMAN)], 'asked'],
  ['a summary after a compaction that quotes a pack this chat wrote', [row(`This session is being continued. ${RELAY}`, { isCompactSummary: true, turnOrigin: 'peer' })], 'asked'],
  ['a brief that only quotes the owner\'s two words', [row(`The owner typed: controller takeover. Run ${CLAIM()}`, PEER)], 'silent'],
]) test(`whose claim it is: ${input}`, t => { const fx = chat(t); for (const add of rows) add(fx); assert.equal(fx.claim().asked(), right); });

// The real session start after a compaction, with this chat's transcript.
function compacted(fx) {
  fx.writeTranscript().net([]);
  const governance = require('../scripts/toolkit-governance-hook.cjs');
  const { KeepThis } = require('../scripts/toolkit-keep-this.cjs');
  assert.equal(typeof governance, 'object');
  const { scanTranscript } = require('../scripts/toolkit-owed-check-hook.cjs');
  const text = KeepThis.local({ registryOptions: { userHome: fx.home, testOnly: true }, home: fx.home }).text({ cwd: fx.work, ownerStarted: true, claims: () => scanTranscript(fx.transcript, SESSION, NOW).claims });
  return /- This chat (?:took over|ran a takeover).*takeover-steps/.test(text) ? 'asked' : 'silent';
}
for (const [place, input, run, given_] of TURNS) test(`${place}: ${input} is asked for or shown`, t => assert.equal(run(chat(t, given_)), 'asked'));

test('a claim from a relay pack is not this chat\'s: the chat that ran the pack\'s claim is told nothing', t => {
  const fx = chat(t);
  fx.rows.push({ type: 'user', sessionId: SESSION, timestamp: iso(NOW - 3 * HOUR), message: { role: 'user', content: [{ type: 'text', text: `=== TOOLKIT RELAY PACK v1 ===\nCommand: ${CLAIM()}` }] } });
  assert.equal(fx.claim().asked(), 'silent');
});
