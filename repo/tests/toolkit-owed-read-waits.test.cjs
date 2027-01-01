'use strict';

// What a wait recorded for a read that did not finish covers (#1808 row 449). One wait recorded after one look by hand
// hid "Not checked live" for 18 hours in one repository and for 14 in this one, while every time-out after it was a new
// one. Each test runs the real check and the real wait command over a temp home, checkout, transcript and fake GitHub.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const parts = require('../scripts/toolkit-governance-parts.cjs');
const { SELF, CHILD, NOW, HOUR, reads, sectionOf } = require('./support/owed-check-fixture.cjs');
const { Chat, refs, timedOut } = require('./support/turn-end-chat.cjs');

const MINUTE = 60000;
const SIDES = 'Finished side sessions, not archived';
const LIVE = /Not checked live: the open pull requests/;
const held = stop => (stop.output?.reason || '').split(/\n\n/).find(text => text.startsWith('Held back by a wait you recorded')) || '';
const said = stop => `${LIVE.test(reads(stop)) ? 'listed' : '-'} ${LIVE.test(held(stop)) ? 'held' : '-'}`;
const offline = chat => { chat.fx.deps.landingTransport = { request: timedOut }; return chat; };
const online = chat => { chat.fx.deps.landingTransport = chat.fx.github; return chat; };
const governed = chat => ({ userHome: chat.fx.home, testOnly: true });
// A turn end `ms` later in a turn the owner opened, with the attention cache as fresh as ever.
const later = (chat, ms) => chat.wait(ms).open().net([]).end();
// A turn end that stops for a side session not told of before, so that what stands beside it shows.
const beside = (chat, ms) => { chat.seen = (chat.seen || 0) + 1; chat.sides(chat.seen); return later(chat, ms); };

// A chat whose live reads time out, told of it at NOW, with a wait recorded for that one line.
function waiting(t) {
  const chat = offline(Chat.make(t)).open();
  const stop = chat.end();
  assert.match(reads(stop), LIVE);
  assert.equal(chat.record([...refs(stop), '--because', 'looked by hand']).code, 0);
  assert.equal(chat.after().output, null);
  return chat;
}

test('red-first (#1808 row 449): a wait covers the time-out it was recorded for, and a later one is listed again once in four hours', t => {
  const chat = waiting(t);
  assert.equal(said(beside(chat, HOUR)), '- held', 'the same four hours');
  const again = later(chat, 3 * HOUR + MINUTE);
  assert.equal(again.outcome, 'BLOCK');
  assert.equal(said(again), 'listed -');
  assert.match(reads(again), /Nothing was read live here since 2026-11-23T12:00Z\./);
  // Said once, not at every turn, and the wait of before does not cover it.
  chat.call('Bash', { command: 'gh pr list' });
  assert.equal(chat.after().output, null);
  assert.equal(later(chat, 30 * MINUTE).output, null);
  assert.equal(later(chat, 2 * HOUR).output, null);
  assert.equal(said(beside(chat, 10 * MINUTE)), 'listed -', 'a stop made for another reason lists it');
});

test('red-first (#1808 row 449): a live read that worked ends the wait, and the next time-out is said as a new one', t => {
  const chat = waiting(t);
  assert.equal(later(online(chat), HOUR).output, null, 'read');
  assert.equal(later(offline(chat), 30 * MINUTE).output, null, 'at most once in the four hours');
  assert.equal(said(beside(chat, 20 * MINUTE)), 'listed -');
  const again = later(chat, 5 * HOUR);
  assert.equal(said(again), 'listed -');
  assert.match(reads(again), /Nothing was read live here since 2026-11-23T13:3\dZ\./, 'since the read that worked, not before it');
});

test('red-first (#1808 row 449): the same for a read of this computer\'s own files', t => {
  const chat = Chat.make(t).open();
  const own = path.join(chat.fx.sessions, `${SELF}.json`), good = fs.readFileSync(own, 'utf8');
  const broken = () => fs.writeFileSync(own, '{');
  broken();
  const stop = chat.end();
  assert.match(reads(stop), /session files are not in the format this check knows/);
  assert.equal(chat.record([...refs(stop), '--because', 'looked by hand']).code, 0);
  chat.after();
  // Another stop an hour on: the wait holds. The read works, fails again, and the next stop lists it.
  const unchecked = () => offline(chat);
  unchecked();
  assert.match(held(later(chat, HOUR)), /session files are not in the format/);
  online(chat);
  fs.writeFileSync(own, good);
  later(chat, 20 * MINUTE);
  broken();
  later(chat, 20 * MINUTE);
  unchecked();
  const other = later(chat, 4 * HOUR);
  assert.match(reads(other), LIVE);
  assert.match(reads(other), /session files are not in the format this check knows[^\n]*Not read since 2026-11-23T13:4\dZ\./);
  assert.equal(held(other), '');
});

test('red-first (#1808 row 449): a governance row read since and unread again is listed again', t => {
  const chat = Chat.make(t).open();
  const unread = (rows, at) => parts.recordUnread(governed(chat), 'fixture', rows, { repository: chat.fx.repository, now: new Date(at) });
  const ROWS = [{ key: 'protection', why: 'GitHub gave no answer' }];
  unread(ROWS, NOW);
  const stop = chat.end();
  assert.match(sectionOf(stop, 'Governance rows Toolkit could not read'), /GitHub gave no answer/);
  assert.equal(chat.record([...refs(stop), '--because', 'looked by hand']).code, 0);
  chat.after();
  unread(ROWS, NOW + HOUR);
  assert.equal(later(chat, HOUR).output, null, 'the same outage');
  unread([], NOW + 2 * HOUR);
  later(chat, HOUR);
  unread(ROWS, NOW + 3 * HOUR);
  assert.match(sectionOf(later(chat, HOUR), 'Governance rows Toolkit could not read'), /since 2026-11-23T15:00Z/);
});

test('red-first (#1808 row 449): the wait command says what such a wait covers', t => {
  const chat = offline(Chat.make(t)).open();
  const [ref] = refs(chat.end());
  assert.match(chat.record([ref, '--because', 'looked by hand']).text, /^Saved: 1 entry waits \(looked by hand\), for this read only: until a read works, or 4 hours after it was listed\.\n$/);
});

test('twins: a wait on another line stays as it is while reads fail, work and fail again', t => {
  const chat = offline(Chat.make(t)).open().sides(1);
  const stop = chat.end();
  const side = refs({ output: { reason: sectionOf(stop, SIDES) } });
  assert.equal(chat.record([...side, '--because', 'its report is not stored yet']).text, 'Saved: 1 entry waits (its report is not stored yet), for 24 hours or until it changes.\n');
  chat.call('Bash', { command: 'gh pr list' }).after();
  later(online(chat), HOUR);
  const again = later(offline(chat), 5 * HOUR);
  assert.equal(said(again), 'listed -');
  assert.match(held(again), new RegExp(`${CHILD(100)}[^\\n]*wait recorded: its report is not stored yet`));
});

test('twins: a turn end that read nothing ends no wait: the pass after a stop, and the rest after a time-out', t => {
  const chat = waiting(t);
  online(chat);
  // Ten minutes on, live reads still rest; then a stop for something else and the pass after it.
  assert.equal(said(beside(chat, 10 * MINUTE)), '- held');
  chat.call('Bash', { command: 'gh pr list' }).after();
  offline(chat);
  assert.equal(said(beside(chat, 20 * MINUTE)), '- held');
});

// ---- the break list: each place where a wait holds something back or ends, with inputs that meet its condition as it
// is written and must still be listed, or still be held: [input, what the code before said, run, answer] ----

const HTTP = { request: () => ({ status: 502, json: null }) };
const fails = (chat, transport) => { chat.fx.deps.landingTransport = transport; return chat; };
const FORMAT = /session files are not in the format this check knows/;
const breakOwn = chat => fs.writeFileSync(path.join(chat.fx.sessions, `${SELF}.json`), '{');
const LISTED = 'listed -', HELD = '- held';
const BREAKS = {
  'a wait holds back a read that did not finish': [
    ['plain: two hours after it was listed again, and a wait recorded for that one', HELD, t => { const chat = waiting(t), stop = later(chat, 5 * HOUR); if (stop.output) chat.record([...refs(stop), '--because', 'looked again']); chat.after(); return said(beside(chat, 2 * HOUR)); }, HELD],
    ['four hours after that one', '- -', t => { const chat = waiting(t), stop = later(chat, 5 * HOUR); if (stop.output) chat.record([...refs(stop), '--because', 'looked again']); chat.after(); return said(later(chat, 4 * HOUR + MINUTE)); }, LISTED],
    ['GitHub answers with an error now: another fault', LISTED, t => said(later(fails(waiting(t), HTTP), 20 * MINUTE)), LISTED],
    ['a second read fails beside it', true, t => { const chat = waiting(t); breakOwn(chat); return FORMAT.test(reads(later(chat, 20 * MINUTE))); }, true],
    ['the memory of the wait cannot be read', LISTED, t => { const chat = waiting(t); fs.writeFileSync(require('../scripts/toolkit-owed-check-hook.cjs').stateFile(require('./support/owed-check-fixture.cjs').SESSION, chat.fx.deps), '{'); return said(later(chat, 20 * MINUTE)); }, LISTED],
  ],
  'a read that worked ends its wait': [
    ['plain: an ordinary line with a wait stays held', HELD, t => {
      const chat = offline(Chat.make(t)).open().sides(1), stop = chat.end();
      chat.record(['all', '--because', 'later']); chat.after();
      later(online(chat), HOUR);
      const next = later(fails(chat, HTTP), 20 * MINUTE);
      return new RegExp(CHILD(100)).test(held(next)) ? '- held' : said(next) + (stop.output ? '' : ' none');
    }, HELD],
    ['this computer\'s own read still fails while GitHub answers', true, t => {
      const chat = Chat.make(t).open(); breakOwn(chat);
      chat.record([...refs(chat.end()), '--because', 'looked']); chat.after();
      later(chat, HOUR);
      return FORMAT.test(held(later(offline(chat), 20 * MINUTE)));
    }, true],
    ['GitHub\'s read fails, so nobody knows whether all of this computer\'s were tried', true, t => {
      const chat = Chat.make(t).open(), own = path.join(chat.fx.sessions, `${SELF}.json`), good = fs.readFileSync(own, 'utf8'); breakOwn(chat);
      chat.record([...refs(chat.end()), '--because', 'looked']); chat.after();
      fs.writeFileSync(own, good); later(offline(chat), HOUR); breakOwn(chat);
      return FORMAT.test(held(later(fails(chat, HTTP), 20 * MINUTE)));
    }, true],
    ['the live reads rest and none was tried', HELD, t => said(beside(online(waiting(t)), 5 * MINUTE)), HELD],
  ],
  'the line says since when nothing was read': [
    ['plain: two faults in a row are one time', null, t => { const chat = waiting(t); later(fails(chat, HTTP), HOUR); return /live here since (\S+)Z\./.exec(reads(later(offline(chat), 4 * HOUR)))?.[1] ?? null; }, '2026-11-23T12:00'],
    ['the first time says none', null, t => /since \S+Z\./.exec(reads(offline(Chat.make(t)).open().end()))?.[0] ?? null, null],
    ['a second fault after a read that worked starts anew', null, t => { const chat = waiting(t); later(online(chat), HOUR); later(offline(chat), HOUR); return /live here since (\S+)Z\./.exec(reads(later(chat, 4 * HOUR)))?.[1] ?? null; }, '2026-11-23T14:00'],
    ['the clock went back', LISTED, t => { const chat = waiting(t); chat.wait(-24 * HOUR); return said(later(chat, MINUTE)); }, LISTED],
  ],
};
for (const [place, inputs] of Object.entries(BREAKS)) for (const [what, before, run, expected] of inputs) test(`BREAKS (#1808 row 449) ${place}: ${what} (before: ${before})`, t => assert.equal(run(t), expected));
