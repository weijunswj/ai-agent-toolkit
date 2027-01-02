'use strict';

// A LaneWorld (lane-world.cjs) between two whole reads, and what each place that shows or uses the lanes in use says of it: the queue, a start at the limit and the turn end.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { KeepThis } = require('../../scripts/toolkit-keep-this.cjs');
const cache = require('../../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
const cli = require('../../../skills/github-program-reconciler/scripts/programme.cjs');
const { LandingMarks } = require('../../../skills/github-program-reconciler/scripts/programme-landing-marks.cjs');
const state = require('../../../skills/github-program-reconciler/scripts/programme-state.cjs');
const { LaneWorld, REPOSITORY } = require('./lane-world.cjs');
const { LaneChat } = require('./lane-turn-end.cjs');
const { NOW } = require('./owed-check-fixture.cjs');

const MINUTE = 60000, [A, B, C, FREE] = [250, 260, 270, 280];
const later = w => { w.github.clock += MINUTE; };
const go = (w, issue, role, id, more) => { later(w); w.gate(issue, role, id, more); w.launched(issue, id); };
const build = (w, slice, issue = A) => go(w, issue, 'G1', `g1-${slice ?? issue}`, slice ? { slice } : {});
const stop = (w, slice, issue = A) => w.ok(`interrupt --issue ${issue}${slice ? ` --slice ${slice}` : ''} --reason ended`);
const opens = (w, number, names = [A], run = true) => { later(w); w.pr(number, names); w.github.prs.get(number).createdAt ??= w.now(); if (run) w.checking.add(number); };
// A pass reads `issue`'s page, which tracks `number` and lists `more`, and writes that GitHub has closed `number`.
const readsShut = (issue, number, ...more) => w => {
  w.pass(issue, number, more);
  const closed = pr => (pr.number === number ? { ...pr, state: 'CLOSED' } : pr);
  w.change(issue, doc => ({ ...doc, pr: closed(doc.pr), prs: doc.prs.map(closed), private: { ...doc.private, open_prs: doc.private.open_prs.filter(({ pr }) => pr !== number) } }));
};
// Task `issue`'s pull requests, each in the train that `trains` names for it.
const aboard = (w, issue, trains, checks = 'RUNNING') => { const numbers = Object.keys(trains).map(Number); w.pass(issue, numbers[0], numbers.slice(1), new Map(numbers.map(number => [number, { train: { pr: trains[number], checks, owner: false, pushed: w.now() } }]))); };
const world = () => { const w = new LaneWorld({ tasks: [A, B, C, FREE] }); w.github.clock = NOW; return w; };
const counted = w => { const docs = w.docs(); return state.liveCycles(w.parent(), docs, w.board(docs)).length; };
const offers = (t, w, live) => { w.lanes(live); return Number(/(\d+) lanes? free/.exec(new LaneChat(t, w).lanes())?.[1] ?? 0); };
// How many lanes the turn end says are in use, or null where it says nothing of them.
const ends = (t, w) => { w.lanes(9); const said = /\((\d+) in use/.exec(new LaneChat(t, w).lanes()); return said && Number(said[1]); };
// A dry run of one start.
function rehearsed(w) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lane-pieces-')), file = path.join(dir, 'order.json');
  let output = '';
  fs.writeFileSync(file, JSON.stringify({ schema: 'toolkit.programme-holder-order.v1', order_id: `o-${w.live}`, parent_issue: 421, holder_session: 'controller-1', epoch: w.parent().fence.epoch,
    expires_at: new Date(w.github.clock + 60 * MINUTE).toISOString(), record: 'INT-TEST-1', ops: [{ command: 'assign', issue: FREE, role: 'G0', assignment: 'g0-dry', 'queue-skip': 'INT-TEST-1' }] }));
  try { cli.main(['run-order', '--order', file, '--session', 'controller-1', '--dry-run', '--json'], w.deps(text => { output += text; })); return JSON.parse(output).ops.map(op => op.code ?? op.status).join(); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
// What a compacted chat of the owner's is told is in use.
function keptThrough(w) {
  const home = { attentionDir: w.attentionDir }, { registryOptions } = w.lanesHome;
  const text = new KeepThis({ governance: { root: () => '.', repository: () => REPOSITORY, state: () => ({ state: 'ENABLED', programme_records_bind: true }) }, settings: { liveLanes: () => null }, store: { handoverUrl: () => null },
    cache: { ...cache, cacheFile: () => null, readCache: () => w.kept(), readGateSessions: repository => cache.readGateSessions(repository, home), readTakeover: () => null }, exists: () => false, nowMs: () => w.github.clock,
    commands: { controller: () => 'controller', attention: () => 'attention', steps: () => 'steps', handover: () => 'handover' }, marks: repository => new LandingMarks(registryOptions, repository, () => w.github.clock).read() }).text({ cwd: '.', ownerStarted: true });
  const said = /- Lanes: (\d+) in use/.exec(text);
  return said && Number(said[1]);
}
// How many of `w.live` lanes a takeover finds free, by its own dry run, or null where it does not know.
function inherits(w) {
  let output = '';
  cli.main(['takeover', '--session', 'controller-2', '--surface', 'a test', '--next', 'read the page', '--json'], w.deps(text => { output += text; }));
  return JSON.parse(output).work.slots?.free ?? null;
}
// What each place says of world `w`, whose right number is `right`: the queue, a start at that limit, and the turn end there and with one lane more.
const said = (t, w, right) => {
  const free = offers(t, w, right + 1), none = offers(t, w, right), queue = w.ok('show --queue').lanes.cycles.length;
  return { queue, start: w.start(FREE, 'G0', 'g0-more').error?.code ?? 'starts', none, free };
};
// The same with no lane more, and with what the turn end says is in use, UNKNOWN where it names no number.
const UNKNOWN = 'not known';
const answers = (t, w, right) => {
  const end = ends(t, w), queue = w.ok('show --queue').lanes.cycles.length, at = Math.max(1, right === UNKNOWN ? queue : right); w.lanes(at);
  return { queue, end: end ?? UNKNOWN, start: w.start(FREE, 'G0', 'g0-more').error?.code ?? 'starts' };
};
const ALL = right => ({ queue: right, start: 'LANE_CAP', none: 0, free: 1 });

module.exports = Object.freeze({ A, B, C, ALL, UNKNOWN, answers, later, go, build, stop, opens, readsShut, aboard, world, counted, ends, inherits, keptThrough, offers, rehearsed, said });
