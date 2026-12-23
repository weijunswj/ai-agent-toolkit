'use strict';

// The break list of #1808 rows 281 to 284: every place in the change that skips, quiets, closes, takes two things as the
// same or says none, each with inputs that meet its condition as coded and must still be left alone, raised or said.
// `expected` was written before the run. Run against an older source with A2A_SOURCE_ROOT.

const assert = require('node:assert/strict');
const test = require('node:test');
const { HEAD, MINUTE, TASK, fixture, landed, sha, state } = require('./support/stale-findings-fixture.cjs');

const job = (fx, name) => doc => doc.private.jobs.find(entry => entry.name === name);
const chatOf = (doc, id) => doc.private.gate_sessions.find(entry => entry.assignment === id);
// A checkpoint of review g2-a, written now by session `mark`.
function checkpoint(fx, mark = 'a', extra = {}) {
  fx.later(MINUTE);
  const hash = mark.repeat(16);
  fx.store.writeJournal(TASK, `g2-a--${hash}.json`, { schema: state.SCHEMA.journal, repository: 'acme/app', issue: TASK, assignment: 'g2-a', session_hash: hash, completion_mode: 'native', route: null, seq: 1, checkpoint: null, returns: [], last_error: null, ...extra }, { sha: null, previous: null });
}
const pulls = (method, endpoint, body) => /pulls\?state=/.test(endpoint) || /pullRequests\(/.test(body?.query || '');
const edited = (fx, id, body) => { fx.later(MINUTE); const comment = fx.github.comments.get(id); Object.assign(comment, { body: body ?? comment.body, updated_at: fx.now() }); };
const pass = word => `Toolkit-G2: ${word} ${HEAD} tier=NORMAL\nRoute: host-verified`;
// What the last pass says about the task's next step: the event and its slice, or quiet.
const step = fx => { const entry = fx.raised('NEXT_ACTION_STALE'); return entry ? [entry.diagnostics?.event, entry.diagnostics?.job].filter(Boolean).join(' ') || 'raised' : 'quiet'; };
// The task's own builder and a slice's, each at work, with the slice's pull request #60 open.
function twoJobs() {
  const fx = fixture();
  fx.openPr(60); fx.pass();
  fx.gate('g1-own', 'G1'); fx.gate('g1-api', 'G1', 'api');
  fx.returned('g1-api', 60);
  fx.pass();
  return fx;
}
const entryOf = over => ({ id: state.findingId('reconcile', 'NEXT_ACTION_STALE', TASK), source: 'reconcile', code: 'NEXT_ACTION_STALE', issue: TASK, head: null, state: 'new', first_seen: '2026-12-01T00:00:00.000Z', changed_at: '2026-12-01T00:00:00.000Z',
  diagnostics: { set_at: '2026-11-30T00:00:00.000Z', event: 'close', at: '2026-11-30T01:00:00.000Z' }, ...over });
// The clock an entry shows after it dropped out at `gone` and came back at `back`.
function clock(entry, gone, back, seen = {}) {
  const fold = (list, now, found) => state.foldList(list, { source: 'reconcile', seen: found, complete: true, now, facts: true });
  const out = fold(fold([entry], gone, []), back, [{ code: entry.code, issue: TASK, diagnostics: entry.diagnostics, ...seen }])[0];
  return `${out.state} ${out.changed_at === back ? 'afresh' : out.changed_at === entry.changed_at ? 'earlier clock' : out.changed_at}`;
}

const TABLE = {
  'a gate counts as left when every chat of it is closed': [
    ['its chat was recorded again after the close', () => { const fx = landed(); fx.patch(doc => { chatOf(doc, 'g2-a').closed_at = null; }); return fx.left(); }, 'ASSIGNED -'],
    ['a second reviewer took the gate over and is at work', () => { const fx = landed({ merge: false }); fx.gate('g2-b', 'G2', 'api', true); fx.merge(60); return fx.left(); }, 'ASSIGNED -'],
    ['the closed chat is the builder\'s, the reviewer\'s is open', () => landed({ close: false }).left(), 'ASSIGNED -'],
    ['its close time cannot be read', () => { const fx = landed(); const read = fx.store.snapshotDoc.bind(fx.store); fx.store.snapshotDoc = (...args) => { const got = read(...args); if (args[1] === 'child' && got.doc?.private?.gate_sessions) for (const chat of got.doc.private.gate_sessions) chat.closed_at &&= 'later'; return got; }; try { return fx.left(); } catch (error) { return `refused ${error.code}`; } }, 'refused STATE_INVALID'],
  ],
  'a checkpoint decides whether that chat is really over': [
    ['one written after the close', () => { const fx = landed(); checkpoint(fx); return fx.left(); }, 'ACTIVE -'],
    ['two sessions on the assignment', () => { const fx = landed({ close: false, merge: false }); checkpoint(fx, 'a'); checkpoint(fx, 'b'); fx.close('g2-a'); fx.merge(60); return fx.left(); }, 'ASSIGNED -'],
    ['one written before the close that brings a new return', () => { const fx = landed({ close: false, merge: false }); checkpoint(fx, 'a', { returns: [{ return_id: 'ret-late', verdict_requested: null, at_head: HEAD, next_action: null, blockers: [] }] }); fx.close('g2-a'); fx.merge(60); return fx.left(); }, 'SUBMITTED -'],
    ['the checkpoints could not be read', () => { const fx = landed(); checkpoint(fx); fx.fails = (method, endpoint, body) => /journal/.test(`${endpoint}${JSON.stringify(body?.variables || '')}${body?.query || ''}`); try { fx.left(); } catch (error) { assert.ok(error.code, error.stack); } return fx.holder().gate.state; }, 'ASSIGNED'],
  ],
  'a merged pull request is taken as the gate\'s own': [
    ['the builder\'s newest return is on another one, still open', () => { const fx = landed({ merge: false }); fx.openPr(61); fx.pass(); fx.patch(doc => { job(fx, 'api')(doc).gate.returns.push({ return_id: 'ret-2', verdict: null, consumed: false, epoch: 1, assignment: 'g1-a', at_head: sha(61), mode: 'native' }); }); fx.merge(60); return fx.left(); }, 'ASSIGNED -'],
    ['only the other slice\'s merged', () => { const fx = landed({ merge: false }); fx.openPr(61); fx.pass(); fx.gate('g1-b', 'G1', 'docs'); fx.returned('g1-b', 61); fx.verdict(61, 'PASS'); fx.merge(61); return fx.left(); }, 'ASSIGNED -'],
    ['the fix round names another one, still open', () => { const fx = landed({ merge: false }); fx.openPr(61); fx.patch(doc => { job(fx, 'api')(doc).fix_round = { assignment: 'g2-a', pr: 61 }; }); fx.merge(60); return fx.left(); }, 'ASSIGNED -'],
    ['a review with no builder\'s return and two merged', () => { const fx = landed({ merge: false }); fx.openPr(61); fx.patch(doc => { job(fx, 'api')(doc).gate.returns = []; }); fx.merge(60); fx.merge(61); return fx.left(); }, 'ASSIGNED unproven'],
  ],
  'a PASS at the merged head lets the gate go': [
    ['an older PASS edited after a newer FAIL', () => { const fx = landed({ word: null }); const id = fx.verdict(60, 'PASS'); fx.verdict(60, 'FAIL'); edited(fx, id); return fx.left(); }, 'ASSIGNED failed'],
    ['a PASS edited into a FAIL', () => { const fx = landed({ word: null }); edited(fx, fx.verdict(60, 'PASS'), pass('FAIL')); return fx.left(); }, 'ASSIGNED failed'],
    ['a short review whose class line is out of place', () => { const fx = landed({ word: null }); fx.github.addComment(60, { body: `${pass('PASS')}\n\nReview class: merge-resolution from=${sha(59)}`, createdAt: fx.now() }); return fx.left(); }, 'ASSIGNED failed'],
    ['a comment that quotes one', () => { const fx = landed({ word: null }); fx.github.addComment(60, { body: `As said:\n${pass('PASS')}`, createdAt: fx.now() }); return fx.left(); }, 'ASSIGNED no_verdict'],
  ],
  'no verdict counts as none posted': [
    ['a hundred newer comments cut the read short', () => { const fx = landed({ word: null }); for (let at = 0; at < 100; at += 1) fx.github.addComment(60, { body: 'note', createdAt: fx.now() }); return fx.left(); }, 'ASSIGNED unread'],
    ['the comments came back with an error', () => { const fx = landed(); fx.fails = (method, endpoint, body) => /files\(first:100\)/.test(body?.query || ''); return fx.left(); }, 'ASSIGNED unread'],
    ['the task\'s own page could not be read, with the finding open', () => { const fx = landed({ word: 'FAIL' }); fx.left(); let refused = 0; fx.fails = (method, endpoint, body) => { const hit = /sub_issues\?|closedByPullRequestsReferences/.test(`${endpoint}${body?.query || ''}`); refused += hit; return hit; }; try { fx.left(); } catch (error) { assert.ok(error.code, error.stack); } assert.ok(refused > 0); return `${fx.holder().gate.state} ${fx.open('GATE_LEFT_OPEN') ? 'kept' : 'cleared'}`; }, 'ASSIGNED kept'],
    ['the merged list could not be read, with the finding open', () => { const fx = landed({ word: 'FAIL' }); fx.left(); fx.fails = pulls; return fx.left(); }, 'ASSIGNED failed'],
  ],
  'a retired gate\'s next step is written over': [
    ['the owner\'s, set before the merge', () => { const fx = landed({ slice: null, merge: false }); fx.step('Owner: try the new page'); fx.merge(60); return `${fx.left()}: ${fx.child().next_action}, ${step(fx)}`; }, 'RETIRED -: Owner: try the new page, merge'],
    ['the owner\'s, set after it', () => { const fx = landed({ slice: null }); fx.step('Owner: try the new page'); return `${fx.left()}: ${fx.child().next_action}`; }, 'RETIRED -: Owner: try the new page'],
    ['the controller\'s, set after it', () => { const fx = landed({ slice: null }); fx.step('Controller: start the smoke test'); return `${fx.left()}: ${fx.child().next_action}`; }, 'RETIRED -: Controller: start the smoke test'],
    ['a slice\'s, set after it', () => { const fx = landed(); fx.later(MINUTE); fx.patch(doc => { job(fx, 'api')(doc).next_action = 'Owner: try the api'; }); return `${fx.left()}: ${fx.job('api').next_action}`; }, 'RETIRED -: Owner: try the api'],
  ],
  'a newer step quiets an event': [
    ['another slice\'s step', () => { const fx = twoJobs(); fx.verdict(60, 'FAIL'); fx.gate('g1-docs', 'G1', 'docs'); return step(fx); }, 'verdict api'],
    ['the own job\'s event, the slice\'s step', () => { const fx = twoJobs(); fx.openPr(61); fx.patch(doc => { doc.pr = { ...doc.pr }; }); fx.later(MINUTE); fx.patch(doc => { job(fx, 'api')(doc).next_action = 'Controller: later'; }); return step(fx); }, 'opened'],
    ['a step set before a second verdict', () => { const fx = twoJobs(); fx.verdict(60, 'FAIL'); fx.step('Executor: fix round'); fx.verdict(60, 'PASS'); return step(fx); }, 'verdict api'],
    ['a step whose words are the same as before, never set again', () => { const fx = fixture(); fx.openPr(60); fx.step('Controller: wait'); fx.verdict(60, 'FAIL'); fx.patch(doc => { doc.next_action = 'Controller: wait'; doc.release = '3.0.0'; }); return step(fx); }, 'verdict'],
  ],
  'a write that moves the gate sets the step': [
    ['only its chat was closed', () => { const fx = twoJobs(); fx.verdict(60, 'FAIL'); fx.close('g1-api'); return step(fx); }, 'verdict api'],
    ['only the chat of the own job was closed', () => { const fx = fixture(); fx.gate('g1-own', 'G1'); fx.openPr(60); fx.close('g1-own'); return step(fx); }, 'opened'],
    ['a pass wrote the document', () => { const fx = fixture(); fx.step('Controller: wait'); fx.openPr(60); fx.pass(); fx.pass(); return step(fx); }, 'opened'],
    ['the other job\'s gate moved', () => { const fx = twoJobs(); fx.openPr(61); fx.gate('g1-docs', 'G1', 'docs'); return step(fx); }, 'opened'],
  ],
  'only what a pass read of the task\'s open pull requests is an event': [
    ['a draft', () => { const fx = fixture(); fx.step('Executor: build'); fx.openPr(60, undefined, { isDraft: true }); return step(fx); }, 'opened'],
    ['a second one opened after the first merged', () => { const fx = fixture(); fx.openPr(60); fx.merge(60); fx.step('Executor: build the rest'); fx.openPr(61); return step(fx); }, 'opened'],
    ['a verdict on the older of two', () => { const fx = fixture(); fx.openPr(60); fx.openPr(61); fx.step('Controller: wait'); fx.verdict(60, 'FAIL'); return step(fx); }, 'verdict'],
    ['the open list failed while one stands open already', () => { const fx = fixture(); fx.step('Executor: build'); fx.openPr(60); fx.pass(); fx.fails = pulls; return step(fx); }, 'opened'],
  ],
  'a finding that comes back within a day keeps its clock': [
    ['a day and a minute later', () => clock(entryOf(), '2026-12-02T00:00:00.000Z', '2026-12-03T00:01:00.000Z'), 'new afresh'],
    // Nobody answered it since that pass saw the promise run out, so it counts from there, never from before the answer.
    ['its acknowledgement ran out first', () => clock(entryOf({ state: 'acknowledged', due: '2026-12-01T12:00:00.000Z' }), '2026-12-02T00:00:00.000Z', '2026-12-02T01:00:00.000Z'), 'new 2026-12-02T00:00:00.000Z'],
    ['for another step', () => clock(entryOf(), '2026-12-02T00:00:00.000Z', '2026-12-02T01:00:00.000Z', { diagnostics: { set_at: '2026-12-02T00:10:00.000Z', event: 'close', at: '2026-12-02T00:20:00.000Z' } }), 'new afresh'],
    ['a newer merge brought it back', () => { const merged = '2026-12-02T00:30:00.000Z'; const rows = entryOf({ code: 'ROWS_UNTICKED', id: state.findingId('reconcile', 'ROWS_UNTICKED', TASK), diagnostics: { list: [{ pr: 60, why: 'unticked', rows: [1] }] } });
      return clock(rows, '2026-12-02T00:00:00.000Z', '2026-12-02T01:00:00.000Z', { diagnostics: { list: [{ pr: 60, why: 'unticked', rows: [1] }, { pr: 61, why: 'unticked', rows: [2] }] }, fact_at: merged, fact_pr: 61 }); }, 'new afresh'],
  ],
  'what a finding shows is cut or left out': [
    ['more merged pull requests than it keeps', () => { const fx = fixture(); for (let pr = 60; pr < 72; pr += 1) { fx.openPr(pr); fx.merge(pr); } fx.raised('ROWS_UNTICKED'); return /and 2 more/.test(fx.prints('attention')) ? 'the rest is counted' : 'cut'; }, 'the rest is counted'],
    ['an acknowledged one at turn end', () => { const fx = fixture(); fx.openPr(60); fx.step('Controller: wait'); fx.verdict(60, 'FAIL'); fx.ok(`ack --finding ${fx.raised('NEXT_ACTION_STALE')?.id}`, '--next', 'soon'); return /^- NEXT_ACTION_STALE #30: the next action was set/m.test(fx.prints('status --turn-end')) ? 'shown' : 'hidden'; }, 'shown'],
    ['a trace whose store read failed', () => { const fx = fixture(); fx.fails = (method, endpoint) => /state-store/.test(endpoint); return /not read \(/.test(fx.prints(`trace ${TASK}`)) ? 'said unread' : 'none'; }, 'said unread'],
    ['a trace of a task with another\'s finding open beside it', () => { const fx = fixture(); fx.openPr(60); fx.step('Controller: wait'); fx.verdict(60, 'FAIL'); fx.raised('NEXT_ACTION_STALE'); return `${/#31: none/.test(fx.prints('trace 31'))} ${/#30: 1\./.test(fx.prints(`trace ${TASK}`))}`; }, 'true true'],
  ],
};

for (const [place, inputs] of Object.entries(TABLE)) for (const [input, run, expected] of inputs) test(`${place}: ${input}`, () => {
  assert.equal(run(), expected);
});
test('every place has at least four inputs', () => { for (const inputs of Object.values(TABLE)) assert.ok(inputs.length >= 4); });
