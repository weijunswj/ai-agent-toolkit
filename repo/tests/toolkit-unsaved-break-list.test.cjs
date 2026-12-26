'use strict';

// Each place where the unsaved-work reminder, the controller's list or a reader of a pull request's checks says nothing,
// says saved or says done (#1546), with inputs that meet its condition as coded and must still be told, listed or held.
// `[what it reads, what is right]`; the plain cases are in toolkit-unsaved-work.test.cjs and toolkit-owed-check-unsaved.test.cjs.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { defaultRunGit } = require('../scripts/toolkit-governance-binding.cjs');
const { skipsChecks } = require('../../skills/github-program-reconciler/scripts/required-checks.cjs');
const { finishOf } = require('../scripts/toolkit-owed-checks-done.cjs');
const { movedHeads, sayOnlySaved } = require('../scripts/toolkit-owed-landing-items.cjs');
const { factsOf, layout } = require('../scripts/toolkit-needs-you-merge.cjs');
const checkpoint = require('../../skills/github-program-reconciler/scripts/programme-checkpoint.cjs');
const hook = require('../scripts/toolkit-programme-checkpoint-hook.cjs');
const { UnsavedBuilds, UnsavedWork, memoryOf } = require('../scripts/toolkit-unsaved-work.cjs');
const { BRANCH, GOVERNED, MINUTE, builderFolder } = require('./support/unsaved-build.cjs');

const check = (place, rows) => { for (const [what, read, right] of rows) test(`${place}: ${what}`, t => assert.deepEqual(read(t), right)); };
const SESSION = 'break-list-chat';
const [HEAD, OLD] = ['a', 'b'].map(letter => letter.repeat(40));

// ---- one build's folder ----

const look = (fx, { later = 0, runGit = defaultRunGit } = {}) => {
  const found = new UnsavedWork({ folder: fx.work, memory: memoryOf('0123456789abcdef', { home: fx.home }), runGit, clock: () => 0, nowMs: fx.now + later * MINUTE }).look(20000);
  return found.read ? { commits: found.commits, files: found.files, minutes: found.since === null ? null : Math.round((fx.now + later * MINUTE - found.since) / MINUTE) } : found.why;
};
const failing = word => (args, options) => (args.includes(word) ? { status: 128, stdout: Buffer.alloc(0) } : defaultRunGit(args, options));

check('saved, since git names nothing', [
  ['a commit on no branch', t => { const fx = builderFolder(t); fx.git('switch', '--quiet', '--detach'); fx.commit(50); return look(fx); }, { commits: 1, files: 0, minutes: 50 }],
  ['a new file behind a pushed commit, in a repository told to hide new files', t => { const fx = builderFolder(t); fx.commit(50); fx.push(); fx.git('config', 'status.showUntrackedFiles', 'no'); fx.write('new.txt'); return look(fx).files; }, 1],
  ['a merge stopped on a conflict', t => {
    const fx = builderFolder(t);
    fx.commit(50, 'base.txt');
    fx.push();
    fx.git('switch', '--quiet', 'main');
    fx.commit(40, 'base.txt');
    fx.push();
    fx.git('switch', '--quiet', BRANCH);
    assert.throws(() => fx.git('merge', '--quiet', 'main'));
    return look(fx).files;
  }, 1],
  ['the commits were not read, the files were clean', t => look(builderFolder(t), { runGit: failing('rev-list') }), 'git could not read it'],
]);

check('the clock starts again at a push', [
  ['work older than the push that went below it', t => { const fx = builderFolder(t); const first = fx.commit(200, 'one.txt'); fx.commit(180, 'two.txt'); look(fx); fx.git('push', '--quiet', 'origin', `${first}:refs/heads/${BRANCH}`); return look(fx, { later: 1 }).minutes; }, 181],
  ['somebody else\'s push that is not here', t => {
    const fx = builderFolder(t);
    fx.write('mine.txt');
    look(fx);
    const theirs = fx.git('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'Theirs');
    fx.git('push', '--quiet', 'origin', `${theirs}:refs/heads/${BRANCH}`);
    return look(fx, { later: 100 }).minutes;
  }, 100],
  ['a second file edited after it, the first untouched', t => { const fx = builderFolder(t); fx.write('one.txt'); look(fx); fx.write('two.txt'); return look(fx, { later: 95 }).minutes; }, 95],
  ['a look that failed between', t => { const fx = builderFolder(t); fx.write('one.txt'); look(fx); look(fx, { later: 50, runGit: failing('status') }); return look(fx, { later: 95 }).minutes; }, 95],
]);

// ---- the builder's reminder ----

function told(fx, event, { later = 0, input = {}, ...deps } = {}) {
  let printed = '';
  hook.main({ home: fx.home, stdin: JSON.stringify({ hook_event_name: event, session_id: SESSION, tool_name: 'Bash', tool_input: { command: 'ls' }, tool_response: {}, last_assistant_message: 'x', ...input }),
    nowMs: fx.now + later * MINUTE, governanceState: GOVERNED, runningClock: () => 0, print: text => { printed += text; }, transport: { request() { throw new Error('offline'); } }, ...deps });
  return /only on this computer/.test(printed);
}
const builder = (t, minutes) => { const fx = builderFolder(t).bind(SESSION); fx.commit(minutes); return fx; };

check('nothing said after a call', [
  ['the read before found it 85 minutes old, 11 minutes ago', t => { const fx = builder(t, 85); return [told(fx, 'PostToolUse'), told(fx, 'PostToolUse', { later: 11 })]; }, [false, true]],
  ['told 31 minutes ago and still not saved', t => { const fx = builder(t, 100); return [told(fx, 'PostToolUse'), told(fx, 'PostToolUse', { later: 31 })]; }, [true, true]],
  ['the computer\'s clock was put back an hour after the last read', t => { const fx = builder(t, 200); told(fx, 'PostToolUse', { later: 60 }); return told(fx, 'PostToolUse'); }, true],
  ['the read a minute ago failed', t => { const fx = builder(t, 100); return [told(fx, 'PostToolUse', { runGit: failing('status') }), told(fx, 'PostToolUse', { later: 1 })]; }, [false, true]],
]);

check('nothing said at turn end', [
  ['31 minutes old', t => told(builder(t, 31), 'Stop'), true],
  ['the next turn, after one was asked and passed', t => { const fx = builder(t, 40); return [told(fx, 'Stop'), told(fx, 'Stop', { input: { stop_hook_active: true } }), told(fx, 'Stop', { later: 2 })]; }, [true, false, true]],
  ['a host that does not say whether it was stopped before', t => told(builder(t, 40), 'Stop', { input: { stop_hook_active: undefined } }), true],
  ['the turn end could not read the folder: the next call does', t => { const fx = builder(t, 100); return [told(fx, 'Stop', { runGit: failing('rev-list') }), told(fx, 'PostToolUse', { later: 1 })]; }, [false, true]],
]);

check('a chat that is no builder', [
  ['a planner that went on as the builder', t => { const fx = builderFolder(t).bind(SESSION, { role: 'G0', assignment: 'g0-9-a1' }).bind(SESSION); fx.commit(100); return told(fx, 'PostToolUse'); }, true],
  ['an empty helper id is the lead', t => told(builder(t, 100), 'PostToolUse', { input: { agent_id: '' } }), true],
  ['a write to GitHub through a connector', t => told(builder(t, 100), 'PostToolUse', { input: { tool_name: 'mcp__github__create_issue' } }), true],
  ['its checkpoint journal cannot be written', t => told(builder(t, 100), 'Stop', { transport: null }), true],
]);

test('the line that pushes: never the default branch, whatever it is called', t => {
  const fx = builder(t, 100);
  let later = 0;
  const line = () => {
    let printed = '';
    hook.main({ home: fx.home, stdin: JSON.stringify({ hook_event_name: 'Stop', session_id: SESSION, last_assistant_message: 'x' }), nowMs: fx.now + (later += 1) * MINUTE, governanceState: GOVERNED, runningClock: () => 0, print: text => { printed += text; }, transport: { request() { throw new Error('offline'); } } });
    assert.match(printed, /only on this computer/);
    return /git push origin (\S+?)\\n/.exec(printed)?.[1] ?? null;
  };
  assert.equal(line(), BRANCH);
  fx.git('update-ref', 'refs/remotes/origin/trunk', 'refs/remotes/origin/main');
  fx.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
  fx.git('switch', '--quiet', '-c', 'trunk');
  assert.equal(line(), null, 'a default branch of another name');
  fx.git('switch', '--quiet', '-c', 'a$(whoami)');
  assert.equal(line(), null, 'a name a shell would run');
  fx.git('symbolic-ref', '--delete', 'refs/remotes/origin/HEAD');
  fx.git('update-ref', '-d', 'refs/remotes/origin/main');
  fx.git('switch', '--quiet', '-c', 'master');
  assert.equal(line(), null, 'no default branch on record');
  fx.git('switch', '--quiet', '-c', 'feat/other');
  assert.equal(line(), null, 'no base to run the check against');
});

// ---- the controller's list ----

// The list over the gate records and bindings given, all on one real folder with a commit three hours old.
let shared = null;
function builds(t, { records, bindings = [], working = null, minutes = 0, timeLeft = () => 20000, before = () => {} }) {
  if (!shared) { shared = builderFolder({ after: undo => process.on('exit', undo) }); shared.commit(180); }
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'unsaved-list-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const iso = minutesAgo => new Date(shared.now - minutesAgo * MINUTE).toISOString();
  for (const { chat, assignment = 'g1-3-a1', role = 'G1', folder = shared.work } of bindings) {
    checkpoint.writeLocalBinding({ session_hash: checkpoint.sessionHash(chat), repository: 'example/app', issue: 3, assignment, ...(role ? { role } : {}), repo_root: folder, bound_at: iso(300) }, { home });
  }
  const list = later => new UnsavedBuilds({ repository: 'example/app', working: working && { sessions: working.sessions, at: iso(working.minutesAgo) }, elsewhere: host => host === 'cloud',
    records: records.map(({ assignment = 'g1-3-a1', session = 's1', host = 'here', minutesAgo = 300 }) => ({ issue: 3, assignment, host, sessions: [session], closed: false, at: iso(minutesAgo) })), deps: { home, nowMs: shared.now + later * MINUTE, runningClock: () => 0 } }).list(timeLeft);
  before({ home, list });
  const { items, unread } = list(minutes);
  return [items.length, unread.map(({ text }) => /not read \((.*?)\)/.exec(text)[1])];
}
const GONE = path.join(os.tmpdir(), 'no-such-folder-of-a-build');
const NO_FOLDER = 'its folder is gone';

check('a record left off the list', [
  ['a build whose id also names a review', t => builds(t, { records: [{ assignment: 'g1-3-g2-lows' }], bindings: [{ chat: 'one', assignment: 'g1-3-g2-lows', role: null }] }), [1, []]],
  ['a second chat on the same assignment, the first one\'s folder gone', t => builds(t, { records: [{}], bindings: [{ chat: 'one', folder: GONE }, { chat: 'two' }] }), [1, [NO_FOLDER]]],
  ['its chat was handed a plan since, and is still bound to the build', t => builds(t, { records: [{}, { assignment: 'g0-3-a1', minutesAgo: 60 }], bindings: [{ chat: 'one' }] }), [1, []]],
  ['its chat was handed a plan since, and no folder is on record', t => builds(t, { records: [{}, { assignment: 'g0-3-a1', minutesAgo: 60 }] }), [0, ['its chat has no folder on record on this computer']]],
  ['a cloud build bound to a folder here', t => builds(t, { records: [{ host: 'cloud' }], bindings: [{ chat: 'one' }] }), [1, []]],
]);

check('a build the programme says is over', [
  ['handed out after the programme said so', t => builds(t, { records: [{ minutesAgo: 60 }], bindings: [{ chat: 'one', folder: GONE }], working: { sessions: ['s9'], minutesAgo: 90 } }), [0, [NO_FOLDER]]],
  ['the programme does not say', t => builds(t, { records: [{}], bindings: [{ chat: 'one', folder: GONE }] }), [0, [NO_FOLDER]]],
  ['over, its work still only here', t => builds(t, { records: [{}], bindings: [{ chat: 'one' }], working: { sessions: [], minutesAgo: 1 } }), [1, []]],
  ['a second one, still at work', t => builds(t, { records: [{ assignment: 'g1-3-a1' }, { assignment: 'g1-3-b1', session: 's2' }], bindings: [{ chat: 'one' }, { chat: 'two', assignment: 'g1-3-b1', folder: GONE }], working: { sessions: ['s2'], minutesAgo: 1 } }), [1, [NO_FOLDER]]],
]);

check('no folder read at this turn end', [
  ['no turn end had time for it in five hours', t => builds(t, { records: [{}], bindings: [{ chat: 'one' }], timeLeft: () => 0 }), [0, ['no turn end had the time']]],
  ['it was saved at the last look, over two hours ago', t => { let left = 20000; return builds(t, { records: [{}], bindings: [{ chat: 'one' }], minutes: 130, timeLeft: () => left, before: ({ home, list }) => { list(0); left = 0; memoryOf(checkpoint.sessionHash('one'), { home }).update(kept => ({ ...kept, look: { ...kept.look, commits: 0, since: null } })); } }); }, [0, ['no turn end had the time']]],
  ['100 minutes old at the last look, past two hours now', t => builds(t, { records: [{}], bindings: [{ chat: 'one' }], minutes: 25, before: ({ home, list }) => { list(0); memoryOf(checkpoint.sessionHash('one'), { home }).update(kept => ({ ...kept, look: { ...kept.look, since: shared.now - 100 * MINUTE } })); } }), [1, []]],
  ['the last read is dated after now', t => builds(t, { records: [{}], bindings: [{ chat: 'one' }], before: ({ home, list }) => { list(500); memoryOf(checkpoint.sessionHash('one'), { home }).update(() => ({})); } }), [1, []]],
]);

// ---- a head that is only a save ----

check('a commit message that asks for checks', [
  ['the words in the middle of its text', () => skipsChecks('Save\n\nNot done [skip ci] yet'), true],
  ['the trailer behind another one, with Windows line ends', () => skipsChecks('Save\r\n\r\nRefs: 1\r\nskip-checks: true\r\n'), true],
  ['a second form after an unknown one', () => skipsChecks('Save [skip tests] [no ci]'), true],
  ['in capitals', () => skipsChecks('SAVE [CI SKIP]'), true],
]);

const DONE = { __typename: 'CheckRun', completedAt: '2026-12-26T00:00:00Z' };
const finished = (message, nodes = [DONE], state = 'SUCCESS') => finishOf({ state: 'OPEN', headRefOid: HEAD, commits: { nodes: [{ commit: { oid: HEAD, message, committedDate: '2026-12-26T00:00:00Z', statusCheckRollup: { state, contexts: { nodes } } } }] } });
check('every check finished', [
  ['a save another app checked', () => finished('Save [skip ci]'), null],
  ['a save another app failed', () => finished('Save [no ci]', [DONE], 'FAILURE'), null],
  ['a save with a second app\'s status behind the first', () => finished('Save\n\nskip-checks: true', [DONE, { __typename: 'StatusContext', state: 'SUCCESS', createdAt: '2026-12-26T00:00:00Z' }]), null],
  ['the ordinary commit after it', () => finished('Finish the work').green, true],
]);

const NOW = Date.parse('2026-12-26T12:00:00Z');
const moved = entries => movedHeads({ repository: 'example/app', transcript: { launches: [], archived: [] }, covered: new Set(), cache: null, recorded: [], assignmentId: () => null, nowMs: NOW,
  landing: { moved: entries.map((entry, at) => ({ number: at + 1, head: HEAD, from: OLD, at: '2026-12-25T00:00:00Z', carried: false, ...entry })) } }).items.map(({ text }) => [Number(/#(\d+)/.exec(text)[1]), /only a save/.test(text)]);
const hoursAgo = hours => new Date(NOW - hours * 60 * MINUTE).toISOString();
check('a moved head that is only a save is left out', [
  ['two hours old', () => moved([{ save: hoursAgo(2) }]), [[1, true]]],
  ['dated three hours from now', () => moved([{ save: hoursAgo(-3) }]), [[1, true]]],
  ['its time was not read', () => moved([{ save: '' }]), [[1, true]]],
  ['a second pull request, moved by an ordinary commit', () => moved([{ save: hoursAgo(1) }, {}]), [[2, false]]],
]);

const ready = (items, saves) => { const given = items.map(item => ({ section: 'ready', text: 'PR is ready for review', ...item })); sayOnlySaved(given, saves); return given.map(({ text }) => /only a save/.test(text)); };
check('handed over and ready for review', [
  ['at a head that is only a save', () => ready([{ covers: [`21:${HEAD}`] }], [`21:${HEAD}`]), [true]],
  ['the second pull request of the hand-over is one', () => ready([{ covers: [`20:${HEAD}`, `21:${HEAD}`] }], [`21:${HEAD}`]), [true]],
  ['its review is parked', () => ready([{ parked: true, covers: [`21:${HEAD}`] }], [`21:${HEAD}`]), [true]],
  ['an ordinary commit beside a save elsewhere', () => ready([{ covers: [`21:${OLD}`] }, { section: 'landing', covers: [`21:${HEAD}`] }], [`21:${HEAD}`]), [false, false]],
]);

const run = (name, conclusion) => ({ __typename: 'CheckRun', name, status: conclusion ? 'COMPLETED' : 'IN_PROGRESS', conclusion, startedAt: '2026-12-26T00:00:00Z' });
function checksLine(message, nodes) {
  const merge = { repository: 'example/app', pr: 5, sha: HEAD };
  const facts = factsOf(merge, skipsChecks, () => ({ repository: { pullRequest: { title: 'Work', body: '', headRefOid: HEAD, baseRefName: 'main' }, object: { message, statusCheckRollup: nodes && { contexts: { totalCount: nodes.length, nodes } } } } }));
  return /\*\*Checks:\*\* (.*)/.exec(layout(merge, { facts }))[1];
}
const NOT_ASKED = 'None were asked for at this commit, which is only a save, so it is not ready to land';
check('the merge item\'s checks', [
  ['another app\'s all passed', () => checksLine('Save [skip ci]', [run('scan', 'SUCCESS')]), `${NOT_ASKED} on ${HEAD}.`],
  ['one of another app\'s failed', () => checksLine('Save [skip ci]', [run('scan', 'SUCCESS'), run('lint', 'FAILURE')]), `${NOT_ASKED}; failed all the same: "lint" on ${HEAD}.`],
  ['one still runs', () => checksLine('Save [skip ci]', [run('scan', null)]), `${NOT_ASKED} on ${HEAD}.`],
  ['none were read', () => checksLine('Save [skip ci]', null), `${NOT_ASKED} on ${HEAD}.`],
]);
