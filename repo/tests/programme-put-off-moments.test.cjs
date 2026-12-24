'use strict';

// An answer to a stale next step ends once every step was up to date after it, seen between two set times too (#1808
// row 302), through the real commands and refresh passes. Run against an older source with A2A_SOURCE_ROOT.

const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const { HOUR, MINUTE, SCRIPTS, TASK, fixture } = require('./support/stale-findings-fixture.cjs');
const { nextActionDrift } = require(path.join(SCRIPTS, 'programme-drift.cjs'));

// The task's own builder and those of slices api (#60) and web (#61), each with its own next step; #62 is the task's own.
function slices() {
  const fx = fixture();
  for (const number of [60, 61, 62]) fx.openPr(number);
  fx.pass();
  fx.gate('g1-own', 'G1'); fx.gate('g1-api', 'G1', 'api'); fx.gate('g1-web', 'G1', 'web');
  fx.returned('g1-api', 60); fx.returned('g1-web', 61);
  fx.step('Executor: go on'); fx.pass();
  let turn = 0;
  fx.set = name => (name === 'own' ? fx.step(`Executor: own ${turn += 1}`) : (fx.later(MINUTE), fx.patch(doc => { doc.private.jobs.find(job => job.name === name).next_action = `Executor: ${name} ${turn += 1}`; })));
  fx.event = name => fx.verdict({ api: 60, web: 61, own: 62 }[name], 'FAIL');
  fx.ask = () => { const entry = fx.raised('NEXT_ACTION_STALE'); fx.id = entry?.id ?? fx.id; return fx.entry('NEXT_ACTION_STALE').state; };
  fx.dispose = () => fx.ok(`dispose --finding ${fx.id}`, '--reason', 'known');
  fx.ack = () => { try { fx.ok(`ack --finding ${fx.id}`, '--next', 'later'); return 'taken'; } catch (error) { return error.code; } };
  // What a release from before the facts stored of the finding.
  fx.bare = () => { const { doc, sha } = fx.store.read('parent', 421); fx.store.write('parent', 421, { ...doc, attention: doc.attention.map(({ diagnostics, ...entry }) => (entry.id === fx.id ? entry : { ...entry, ...(diagnostics ? { diagnostics } : {}) })) }, { sha, previous: doc }); };
  return fx;
}
// `events` before the answer, what happened after it, and what the finding then is.
function after(events, happened) {
  const fx = slices();
  for (const name of events) fx.event(name);
  assert.equal(fx.ask(), 'new');
  fx.dispose();
  for (const [what, name] of happened) fx[what](name);
  return fx.ask();
}

test('row 302, red-first: a step set while every other was up to date ends the answer, whatever went stale and was set since', () => {
  for (const [what, before, happened] of [
    ['the task\'s own step covers a slice, then its own event, then the slice\'s step', ['web'], [['set', 'own'], ['event', 'own'], ['set', 'web']]],
    ['one slice is set, the other goes stale, the first again, and only the other is set', ['api'], [['set', 'api'], ['event', 'web'], ['event', 'api'], ['set', 'web']]],
    ['the own step is set, both slices go stale, and one is set', ['api'], [['set', 'own'], ['event', 'web'], ['event', 'api'], ['set', 'web']]],
  ]) assert.equal(after(before, happened), 'new', what);
});

test('row 302, red-first: the next ack after such a moment is a first one', () => {
  const fx = slices();
  fx.event('api'); fx.ask();
  assert.equal(fx.ack(), 'taken');
  fx.set('api'); fx.event('web'); fx.event('api'); fx.set('web');
  fx.later(25 * HOUR); fx.ask();
  assert.equal(fx.ack(), 'taken');
});

test('row 302, red-first: a finding stored without facts ends by the same moment', () => {
  assert.equal(after(['api'], [['bare'], ['set', 'api'], ['event', 'web']]), 'new');
  assert.equal(after(['api'], [['bare'], ['set', 'web'], ['event', 'web']]), 'disposed', 'api was stale throughout');
});

// The rule alone, on times in minutes: slice api's verdict at 1 raised the finding, disposed of at 2.
const judged = (steps, events) => { const at = minute => (minute === null ? null : new Date(minute * MINUTE).toISOString());
  const kept = { state: 'disposed', changed_at: at(2), diagnostics: { event: 'verdict', at: at(1), job: 'api', set_at: at(0) } };
  const [found] = nextActionDrift([{ number: TASK, kept, steps: { own: at(0), atWork: true, slices: new Map(Object.entries(steps).map(([job, minute]) => [job, at(minute)])) }, events: events.map(([job, minute]) => ({ event: 'verdict', at: at(minute), job })) }]);
  return found.cleared ? 'ended' : 'stands'; };

test('row 302, red-first: the event a finding was raised for counts though it is listed no more, and a slice with no kept time does not', () => {
  assert.equal(judged({ api: 5, web: 0 }, [['web', 3], ['api', 4]]), 'stands', 'its pull request merged, so its verdict is gone: web was stale since before api was set');
  assert.equal(judged({ api: 3, web: null }, [['api', 1], ['web', 1.5], ['api', 4]]), 'ended', 'web is never judged on a guess');
  const fx = slices();
  fx.event('api'); fx.ask(); fx.dispose();
  fx.event('web'); fx.merge(60); fx.set('api');
  assert.equal(fx.ask(), 'disposed', 'the same through real passes: web was stale since before api was set');
});

test('row 302: with a step stale the whole time the answer stands', () => {
  for (const [what, before, happened] of [
    ['one of two stale slices is set', ['api', 'web'], [['set', 'web'], ['event', 'web']]],
    ['the other slice is set', ['api'], [['set', 'web'], ['event', 'web']]],
    ['the slices take turns', ['api'], [['event', 'web'], ['set', 'api'], ['event', 'api'], ['set', 'web'], ['event', 'web']]],
    ['nothing is set', ['api'], [['event', 'web'], ['event', 'own']]],
  ]) assert.equal(after(before, happened), 'disposed', what);
});

// Timelines of a task whose own job is at work with two slices, played minute by minute. The rule may only end an answer
// when some moment after it really was clear, and must when no step was set twice, since then every time is kept.
test('row 302, red-first: random timelines never end an answer that stands, and miss a moment only behind a step set again', () => {
  let seed = 302;
  const draw = n => { seed = (seed * 48271) % 2147483647; return seed % n; };
  const at = minute => new Date(minute * MINUTE).toISOString();
  const seen = { ended: 0, stands: 0, hidden: 0 };
  for (let run = 0; run < 6000; run += 1) {
    const set = { own: 0, api: 0, web: 0 }, counts = { own: 0, api: 0, web: 0 }, events = [], answer = 2 + draw(3);
    const cover = job => Math.max(set[job], set.own);
    const stale = () => events.filter(entry => entry.minute > cover(entry.job));
    let kept = null, truth = false;
    for (let minute = 1; minute <= 9; minute += 1) {
      if (minute === answer) {
        const latest = stale().at(-1);
        if (!latest) break;
        kept = { state: 'disposed', changed_at: at(minute), diagnostics: { event: 'verdict', at: at(latest.minute), ...(latest.job === 'own' ? {} : { job: latest.job }), set_at: at(cover(latest.job)) } };
        continue;
      }
      const job = ['own', 'api', 'web'][draw(3)];
      if (draw(2)) events.push({ minute, job }); else { set[job] = minute; counts[job] += 1; }
      if (kept && !stale().length) truth = true;
    }
    if (!kept || !stale().length) continue;
    const [found] = nextActionDrift([{ number: TASK, kept, open: null, steps: { own: at(set.own), atWork: true, slices: new Map([['api', at(set.api)], ['web', at(set.web)]]) },
      events: events.map(({ minute, job }) => ({ event: 'verdict', at: at(minute), ...(job === 'own' ? {} : { job }) })) }]);
    const ended = Boolean(found.cleared), history = JSON.stringify({ set, events, answer });
    if (ended) assert.ok(truth, `ended an answer that stands: ${history}`);
    if (truth && !ended) { assert.ok(Object.values(counts).some(times => times > 1), `missed a moment: ${history}`); seen.hidden += 1; }
    seen[ended ? 'ended' : 'stands'] += 1;
  }
  assert.ok(seen.ended > 100 && seen.stands > 100 && seen.hidden > 0, JSON.stringify(seen));
});
