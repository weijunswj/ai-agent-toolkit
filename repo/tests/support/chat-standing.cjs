'use strict';

// A builder's chat log as the Claude desktop app writes it, and what the real waiter and the real turn-end check say of the
// chat, for toolkit-owed-chat-standing.test.cjs and its break list. Times are minutes before now.

const assert = require('node:assert/strict');
const checkpoint = require('../../../skills/github-program-reconciler/scripts/programme-checkpoint.cjs');
const { builderFolder } = require('./unsaved-build.cjs');
const { StartedSessions } = require('../../scripts/toolkit-claude-session-waiter.cjs');
const { GREEN_RUN, NOW, PUSH, READY_HEAD, SELF, SESSION, WAITED, builderCli, builderDoc, fixture, iso, returnText, sectionOf, turnRows, writeSide } = require('./owed-check-fixture.cjs');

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
// The builder's own folder: a real repository on its own branch, which `origin` has, and nothing in it is only here.
function ownFolder(t) {
  const folder = builderFolder(t, { now: NOW });
  folder.push();
  return folder;
}
// The builder of `fx` bound to it, as `programme.cjs bind` does.
function bindTo(fx, folder) {
  checkpoint.writeLocalBinding({ session_hash: checkpoint.sessionHash(builderCli(1)), repository: fx.repository, issue: 1, assignment: 'g1-1-a1', role: 'G1', repo_root: folder.work, bound_at: iso(NOW - 300 * MINUTE) }, { home: fx.home });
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

module.exports = { AT, DONE, FILLER, HANDED, LOOK, MINUTE, ORDER, OTHER, PLAIN, QUESTION, READY, READY_HEAD, TESTS, UNREAD, WATCH, assertSays, bindTo, chat, joined, long, midTurn, ownFolder, rewrite, said, turn, waiterOf };
