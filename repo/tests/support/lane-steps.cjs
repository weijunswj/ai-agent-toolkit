'use strict';

// Landing steps and starts on a LaneWorld (lane-world.cjs), and the marks the steps leave in its own settings home
// (programme-landing-marks.cjs), for the tests that put the one beside the other.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cli = require('../../../skills/github-program-reconciler/scripts/programme.cjs');
const state = require('../../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { LaneWorld, head, since } = require('./lane-world.cjs');

const TASKS = [250, 260, 270, 280, 290];
const MINUTE = 60000, HOUR = 60 * MINUTE;
// The five tasks after `all`, with `live` lanes.
const world = (live, ...all) => { const w = new LaneWorld({ tasks: TASKS }); for (const step of all) step(w); w.lanes(live); return w; };
const finished = (issue, number, facts = {}) => w => { w.built(issue, number); w.passed(issue, number); w.pass(issue, number, [], new Map([[number, facts]])); };
// A finished pull request that no task has.
const update = (number, facts = {}) => w => { w.pr(number, []); w.onGitHub(number, facts); };
// Its review of the head it is at passed, so only the owner's OK is left where that is asked.
const reviewed = number => w => w.verdict(number, 'PASS');
// What a landing step leaves on GitHub: a new head, its checks at `checks`.
const pushed = (issue, number, { turn = 2, ...facts } = {}) => w => { w.pr(number, issue === null ? [] : [issue], turn); since(w.github, head(number), head(number, turn)); w.onGitHub(number, { checks: 'RUNNING', since: w.now(), ...facts }); };
// The open merge train `number` with just `members` aboard, pushed to now.
const train = (number, members, { checks = 'RUNNING', owner = false } = {}) => w => {
  if (w.github.prs.has(number)) w.github.prs.get(number).members = [];
  for (const member of members) w.onGitHub(member, { owner, train: { pr: number, checks, owner, pushed: w.now() } });
  w.github.prs.get(number).committedAt = w.now();
};
const closed = number => w => { w.github.prs.get(number).state = 'CLOSED'; };
const later = ms => w => { w.github.clock += ms; };
const setAside = (number, turn = 1) => w => w.store.mutate('parent', 421, { writer: { session: 'controller-1', prefix: 'INT-TK421-' }, change: doc => ({ ...doc, attention: [...(doc.attention || []), { id: state.findingId('reconcile', 'LAND_DUE', number, head(number, turn)), source: 'reconcile', code: 'LAND_DUE', issue: number, head: head(number, turn), state: 'disposed', first_seen: w.now(), changed_at: w.now() }] }) });

// The question each landing step asks: what it was answered, and that in a word.
const asks = (w, ...prs) => cli.landingLane('.', prs, w.deps());
const word = said => (said?.refuse ? 'waits' : said?.note ? `goes on and says: ${said.note}` : 'goes on');
const step = (w, ...prs) => word(asks(w, ...prs));
const started = ({ error, result }) => (error ? error.code : result.lane_note ? `starts and says: ${result.lane_note}` : 'starts');
const plan = (w, issue, id = `g0-${issue}`) => started(w.start(issue, 'G0', id));
// New work in its turn, with no order of the owner's, which would pass a lane that is kept.
const inTurn = (w, issue = TASKS[0], queue = []) => w.start(issue, 'G0', `g0-${issue}`, { queue });

// The marks kept here, and one of them as something else wrote it, dated by the test's clock.
const folder = w => path.join(w.lanesDir, 'merge-train', 'landing-steps');
const marks = w => { try { return fs.readdirSync(folder(w)).filter(name => name.endsWith('.json')).map(name => path.join(folder(w), name)); } catch { return []; } };
const rewrite = (w, file, text) => { fs.writeFileSync(file, text); const at = new Date(w.github.clock); fs.utimesSync(file, at, at); };

// The landing of `prs` refused while a plan has the only lane, which that plan then gives back.
let plans = 0;
const refused = (...prs) => w => {
  const { live } = w, id = `g0-busy-${plans += 1}`, busy = TASKS[3];
  w.lanes(9); w.gate(busy, 'G0', id); w.lanes(1);
  if (step(w, ...prs) !== 'waits') throw new Error(`the landing of ${prs.join()} was not refused`);
  w.lanes(live); w.ok(`interrupt --issue ${busy} --reason ended`); w.github.clock += MINUTE;
};
// The mark of the landing of `prs`, or undefined.
const markOf = (w, ...prs) => marks(w).find(file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')).value.prs.join() === prs.join(); } catch { return false; } });

// Runs `act` once, when the first request `at` matches goes out, and keeps what it says.
const during = (w, at, act) => { const seen = {}; let done = false; w.github.intercept(call => { if (!done && at(call)) { done = true; seen.said = act(); } return undefined; }); return seen; };
// A pass that has read the tasks when `acts` happen, and saves its picture after them: it lists the pull requests only once that is saved.
const midPass = (...acts) => w => {
  let done = false;
  w.github.clock += MINUTE;
  w.github.intercept(call => {
    if (done || !/stateSnapshot/.test(JSON.stringify(call.body ?? ''))) return undefined;
    done = true;
    const answer = w.github.request(call.method, call.path, call.body);
    for (const act of acts) act(w);
    return answer;
  });
  w.cached();
  if (!done) throw new Error('the pass read no tasks');
};
// The controller saves `value` on a task.
const patched = (issue, value) => w => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lane-patch-')), 'patch.json');
  fs.writeFileSync(file, JSON.stringify(value));
  try { w.ok(`update --issue ${issue} --patch`, file); } finally { fs.rmSync(path.dirname(file), { recursive: true, force: true }); }
};
const isWrite = call => ['PUT', 'POST', 'PATCH', 'DELETE'].includes(call.method) && call.path !== 'graphql';
const ofParent = call => /parent-421/.test(call.path);
// A landing step stopped while it was judged.
const cutOff = (...prs) => w => { during(w, ofParent, () => { throw new TypeError('stopped'); }); try { asks(w, ...prs); } catch (error) { if (error.message !== 'stopped') throw error; } };

module.exports = { TASKS, MINUTE, HOUR, LaneWorld, head, since, world, finished, update, reviewed, pushed, train, closed, later, setAside, asks, word, step, started, plan, inTurn, folder, marks, markOf, rewrite, refused, during, midPass, patched, isWrite, ofParent, cutOff };
