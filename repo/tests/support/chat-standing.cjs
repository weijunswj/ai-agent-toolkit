'use strict';

// A builder's chat log as the Claude desktop app writes it, and what the real waiter and the real turn-end check say of the
// chat, for toolkit-owed-chat-standing.test.cjs and its break list. Times are minutes before now.

const assert = require('node:assert/strict');
const checkpoint = require('../../../skills/github-program-reconciler/scripts/programme-checkpoint.cjs');
const { builderFolder } = require('./unsaved-build.cjs');
const { UnsavedWork, memoryOf } = require('../../scripts/toolkit-unsaved-work.cjs');
const { defaultRunGit } = require('../../scripts/toolkit-governance-binding.cjs');
const { StartedSessions } = require('../../scripts/toolkit-claude-session-waiter.cjs');
const { CHILD, GREEN_RUN, HOUR, NOW, PUSH, READY_HEAD, SELF, SESSION, WAITED, builderCli, builderDoc, fixture, iso, returnText, sectionOf, turnRows, writeSide } = require('./owed-check-fixture.cjs');

const MINUTE = 60000;
const DONE = 'Builds whose checks finished with no hand-over (read live from GitHub)';
const READY = 'Ready for the next gate';
const WATCH = { name: 'Bash', input: { command: 'gh pr checks 21 --watch', run_in_background: true } };
const TESTS = { name: 'Bash', input: { command: 'node --test repo/tests/x.test.cjs', run_in_background: true } };
const LOOK = { name: 'Bash', input: { command: 'gh pr checks 21' } };
const OTHER = 'd'.repeat(40);
const ORDER = 'Fix round.\n\nGate: G1\nAssignment: g1-1-a2\nJob: PR 21\n\nFix M1. End with the toolkit-return block.';
const QUESTION = 'Which tests did you run?';
const PLAIN = `The rows are built.\n\nreturn_id: g1-1-r1\nhead: ${READY_HEAD}\nSiblings: 4 tried, 0 wrong`;

// One turn of the builder that ended `ago` with `text`, opened 10 minutes before by a message (`sent` when it was sent), a
// notice of its own job, or its brief.
function turn(ago, text, { calls = [PUSH], from = 'message', sent = null } = {}) {
  const rows = turnRows({ from, calls, cli: builderCli(1), endedAt: NOW - ago * MINUTE, tag: `t${ago}` });
  if (sent !== null) rows[0].sentAtMs = NOW - sent * MINUTE;
  rows.at(-1).message.content[0].text = text;
  return rows;
}
// A message the app gave the builder in the middle of a turn, `ago`.
const midTurn = ago => ({ type: 'attachment', sessionId: builderCli(1), timestamp: iso(NOW - ago * MINUTE), attachment: { type: 'queued_command', commandMode: 'prompt', prompt: 'x', origin: { kind: 'peer', from: SELF, name: 'Controller' } } });

// Over 1 MB of rows that say nothing, written 130 minutes ago: more than the part of a log that is read.
const FILLER = Array.from({ length: 1100 }, (_, index) => ({ type: 'system', sessionId: builderCli(1), timestamp: iso(NOW - 130 * MINUTE + index), content: 'x'.repeat(1000) }));
// A turn longer than that part: only its opening row, 200 minutes ago, and what stands `between` come before the filler.
const long = (rows, ...between) => [{ ...rows[0], timestamp: iso(NOW - 200 * MINUTE), turnPosition: { turnIndex: 3 } }, ...between.flat(), ...FILLER, ...rows.slice(1)];

// `texts` as the app gives them to a chat: each in a tag of its own.
const given = texts => `Another Claude session sent a message:\n${texts.map(text => `<cross-session-message from="${SELF}" from-name="Controller">\n${text}\n</cross-session-message>`).join('\n')}`;
// A turn that several messages of one chat opened, which waited while the builder was busy: the app gives them in one row, with
// the words of each in `members` and the time the first was sent (62 such rows in the 30 days to 31 Dec 2026).
const joined = (rows, texts) => rows.map(row => (row.origin?.kind === 'peer' ? { ...row, origin: { ...row.origin, hostInjected: true, members: texts.map(body => ({ body })) }, message: { ...row.message, content: given(texts) } } : row));
// The words of each other message in `rows`: the one sent when the row says so, or for one read in the middle of a turn the newest
// sent before it.
function worded(rows, sent) {
  const near = (row, test) => sent.map(([ago, text]) => ({ at: NOW - ago * MINUTE, text })).filter(test).sort((a, b) => a.at - b.at).at(-1)?.text;
  return rows.map(row => {
    const note = row.attachment?.origin?.kind === 'peer' ? row.attachment : null;
    if (note?.prompt === 'x') return { ...row, attachment: { ...note, prompt: given([near(row, item => item.at <= Date.parse(row.timestamp)) ?? 'x']) } };
    if (row.origin?.kind !== 'peer' || row.message.content !== 'x') return row;
    return { ...row, message: { ...row.message, content: given([near(row, item => Math.abs(item.at - row.sentAtMs) < MINUTE) ?? 'x']) } };
  });
}

// The controller's chat and builder 1 with the log `rows`; `sent` the messages the controller sent it ([ago, text]), its pull
// request 21 at `head`, pushed and with every check finished the given minutes ago.
function chat(t, rows, { sent = [], head = READY_HEAD, pushed = 180, checks = 40, doc = {}, brief = '' } = {}) {
  const fx = fixture(t).controller().net([]);
  fx.launch(1, { gate: 'G1', brief: `Assignment: g1-1-a1\nEnd with the toolkit-return block.${brief}`, hoursAgo: 5 }).record(1, 'g1-1-a1', { issue: 1 });
  for (const [ago, message] of sent) fx.send({ to: 'gate-1', message }, { hoursAgo: ago / 60 });
  // The turn end before the builder came back, which leaves the memory its waiter reads.
  fx.writeTranscript().desktop().run(WAITED);
  const last = Math.max(...rows.filter(row => row.type === 'assistant').map(row => Date.parse(row.timestamp)));
  writeSide(fx, worded(rows, sent), { cli: builderCli(1), folder: 'builder-1' })
    .desktop({}, [builderDoc(1, { spawnedFrom: { sessionId: SELF, title: 'Gate 1' }, lastTurnEdgeAt: last + 1000, latestUserFrameAt: last - 5 * MINUTE, ...doc })]);
  fx.github.addPr(21, { head, contexts: [{ ...GREEN_RUN[0], completedAt: iso(NOW - checks * MINUTE) }], createdAt: iso(NOW - pushed * MINUTE) });
  return fx;
}
// The builder's own folder: a real repository on its own branch, which `origin` has, and nothing in it is only here. The builder's
// own turn end has looked at it, and left the memory of that (`bindTo` brings it to the computer of `fx`).
const hashOfBuilder = checkpoint.sessionHash(builderCli(1));
function ownFolder(t) {
  const folder = builderFolder(t, { now: NOW });
  folder.push();
  assert.ok(new UnsavedWork({ folder: folder.work, memory: memoryOf(hashOfBuilder, { home: folder.home }), runGit: defaultRunGit, clock: () => 0, nowMs: NOW - 180 * MINUTE }).look(20000).read);
  return folder;
}
// Time stands still, so that a busy computer's slow git never ends a look.
function stillClock(t) {
  const real = performance.now;
  const at = real.call(performance);
  performance.now = () => at;
  t.after(() => { performance.now = real; });
}
// The builder of `fx` bound to it, as `programme.cjs bind` does.
function bindTo(fx, folder) {
  checkpoint.writeLocalBinding({ session_hash: hashOfBuilder, repository: fx.repository, issue: 1, assignment: 'g1-1-a1', role: 'G1', repo_root: folder.work, bound_at: iso(NOW - 300 * MINUTE) }, { home: fx.home });
  memoryOf(hashOfBuilder, { home: fx.home }).update(() => memoryOf(hashOfBuilder, { home: folder.home }).read());
  return fx;
}
// The builder's log written anew, with its app record, once it went on.
function rewrite(fx, rows, sent) {
  const last = Math.max(...rows.filter(row => row.type === 'assistant').map(row => Date.parse(row.timestamp)));
  return writeSide(fx, worded(rows, sent), { cli: builderCli(1), folder: 'builder-1' })
    .desktop({}, [builderDoc(1, { spawnedFrom: { sessionId: SELF, title: 'Gate 1' }, lastTurnEdgeAt: last + 1000, latestUserFrameAt: last - 5 * MINUTE })]);
}
const waiterOf = fx => new StartedSessions({ env: { ...fx.deps.env, CLAUDE_CODE_SESSION_ID: SESSION, CLAUDE_CONFIG_DIR: fx.dir }, cwd: fx.work, deps: fx.deps });
// What the waiter, then the turn end, say of the builder: { ready, done } each, of pull request 21 alone.
function said(fx) {
  const items = waiterOf(fx).read({ checks: true }).items;
  const of = section => items.filter(item => item.section === section).map(item => item.text).join('\n');
  const stop = fx.run(WAITED);
  const lines = title => sectionOf(stop, title).split('\n').filter(line => line.startsWith('- ')).map(line => line.slice(2)).join('\n');
  return { waiter: { ready: of('ready'), done: of('checksdone') }, end: { ready: lines(READY), done: lines(DONE) } };
}
const AT = head => `PR #21 (#1) is ready for review at ${head.slice(0, 7)}; its review has not started`;
const UNREAD = ago => `${AT(READY_HEAD)}; it has not read your message of ${iso(NOW - ago * MINUTE).slice(0, 16)}Z`;
function assertSays(fx, { ready = '', done = null }, why) {
  const found = said(fx);
  for (const place of ['waiter', 'end']) {
    assert.equal(found[place].ready, ready, `${why}: the ready line of the ${place}`);
    if (done === null) assert.equal(found[place].done, '', `${why}: the finished-checks line of the ${place}`);
    else assert.match(found[place].done, done, `${why}: the finished-checks line of the ${place}`);
  }
}
const HANDED = returnText({ id: 'g1-1-r1' });
const returned = (id, head = READY_HEAD) => returnText({ id, head });
// A hand-over in plain lines under the line `lead`, with a note behind its id or its commit.
const plain = ({ lead = 'All rows are built.', id = '', head = '' } = {}) => `Done.\n\n${lead}\n\nreturn_id: g1-1-r1${id}\nhead: ${READY_HEAD}${head}`;
const inOrder = rows => rows.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
// Another controller chat, and the app's rows of a message put in the builder's queue and taken out of it.
const PEER = CHILD(77);
const queue = (operation, ago, content) => ({ type: 'queue-operation', operation, sessionId: builderCli(1), timestamp: iso(NOW - ago * MINUTE), ...(content === undefined ? {} : { content }) });
const sentBy = (from, words) => `<cross-session-message from="${from}" from-name="Controller 2">\n${words}\n</cross-session-message>`;
// Builder 1 handed READY_HEAD over 60 minutes ago; review 51 got its go-ahead for `given` 50 minutes ago and closed with `says` 45
// minutes ago; the builder then closed with `again` 20 minutes ago, after a job it read 10 minutes before `read`. Recheck 52 is
// parked. `rest` are later rows of the builder; `brief` adds to the review's brief and `then` to this chat; `log` changes the review's own rows.
function judged(t, { again = returned('g1-1-r2'), says = `Toolkit-G2: FAIL ${READY_HEAD}`, read = null, then = () => {}, given = READY_HEAD, rest = [], id: reviewId = 'g2-1-pr21-1', brief = '', log = rows => rows } = {}) {
  const fx = chat(t, inOrder([...turn(60, HANDED), ...(read === null ? [] : turn(read, 'I begin.', { calls: [LOOK], sent: read + 11 })), ...turn(20, again), ...rest]), { sent: read === null ? [] : [[read + 11, ORDER]], checks: 2, head: /at_head: (\S+)/.exec(again)[1] });
  const review = (n, id, more = '') => fx.launch(n, { gate: 'G2', hoursAgo: 2, brief: `First turn: reply only READY, then stop. The controller sends the go-ahead.\nAssignment: ${id}\n${more}` });
  review(51, reviewId, brief); review(52, 'g2-1-pr21-2');
  fx.send({ to: CHILD(51), message: `Go ahead.\nJob: PR 21 at ${given}` }, { hoursAgo: 50 / 60 });
  then(fx);
  const closing = turn(45, says, { calls: [LOOK] }).map(row => ({ ...row, sessionId: builderCli(51) }));
  writeSide(fx.writeTranscript(), log(closing), { cli: builderCli(51), folder: 'g51' });
  const edge = (rows, least) => Math.max(least, ...rows.map(row => Date.parse(row.timestamp)).filter(Number.isFinite)) + 1000;
  const files = [[1, edge(rest, NOW - 20 * MINUTE), {}], [51, edge([log(closing)].flat().filter(row => row?.timestamp), NOW - 45 * MINUTE), { prs: [] }], [52, NOW - 2 * HOUR, { prs: [], completedTurns: 1 }]];
  return fx.desktop({}, files.map(([n, lastTurnEdgeAt, extra]) => builderDoc(n, { spawnedFrom: { sessionId: SELF, title: `Gate ${n}` }, lastTurnEdgeAt, latestUserFrameAt: lastTurnEdgeAt - 5 * MINUTE, ...extra })));
}

// The controller put the review of `judged` on record 40 minutes ago, and a verdict posted on the pull request `ago`.
const recordReview = (fx, ago = 40, id = 'g2-1-pr21-1') => fx.shell(`node programme.cjs return --issue 1 --assignment ${id} --session ctl --controller`, { hoursAgo: ago / 60 });
const { model: REVIEW_MODEL, effort: REVIEW_EFFORT } = require('../../scripts/toolkit-gate-route.cjs').loadRegistry().profiles['owner-claude'].routes.REVIEWER;
const post = (fx, verdict, ago, head = READY_HEAD) => fx.github.addComment(21, { body: `Toolkit-G2: ${verdict} ${head} tier=RISKY\nRoute: host-verified ${REVIEW_MODEL}/${REVIEW_EFFORT} pin=owner-claude/REVIEWER\nLows: 0\nMediums: 1`, createdAt: iso(NOW - ago * MINUTE) });

module.exports = { AT, DONE, FILLER, HANDED, LOOK, MINUTE, ORDER, OTHER, PEER, PLAIN, QUESTION, READY, READY_HEAD, TESTS, UNREAD, WATCH, assertSays, bindTo, chat, inOrder, joined, judged, long, midTurn, ownFolder, plain, post, queue, recordReview, returned, rewrite, said, sentBy, stillClock, turn, waiterOf };
