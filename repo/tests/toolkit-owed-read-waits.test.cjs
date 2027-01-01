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

// ---- each read has its own time ----

const OPEN = 'the open pull requests', NEEDED = 'the prerequisites tasks wait on';
// A chat with a task that waits on another, so that a second live read is made at each turn end.
const two = t => { const chat = Chat.make(t); chat.fx.waits = [{ issue: 9, on: [{ kind: 'task', number: 8 }] }]; return chat.net([]).open(); };
// From now on GitHub answers the named reads with an error, or the one of `partly` with an error beside its answer.
function refuse(chat, names, partly = null) {
  const real = chat.fx.github;
  chat.fx.deps.landingTransport = { request: (method, url, body, options) => {
    const name = /query (prerequisiteStates|controllerNotes|landedPulls)/.exec(body?.query || '')?.[1];
    if (names.includes({ prerequisiteStates: NEEDED, controllerNotes: 'notes', landedPulls: 'notes' }[name] ?? OPEN)) return { status: 502, json: null };
    return name === 'prerequisiteStates' ? { status: 200, json: { data: { repository: { t8: { state: 'OPEN' } } }, ...(partly === NEEDED ? { errors: [{ message: 'x' }] } : {}) } } : real.request(method, url, body, options);
  } };
  return chat;
}
// What a stop says: for each read not finished since when, `new` the first time, and since when no live read worked.
const minuteOf = text => text?.slice(8, 16).replace('T', ' ') ?? 'new';
function times(stop) {
  const text = reads(stop), found = {};
  for (const [name, words] of [['open', OPEN], ['needed', NEEDED]]) if (text.includes(words)) found[name] = minuteOf(new RegExp(`${words}[^;]*?\\(not read since (\\S+)Z\\)`).exec(text)?.[1]);
  const none = /Nothing was read live here since (\S+)Z/.exec(text)?.[1];
  return { ...found, ...(none ? { none: minuteOf(none) } : {}) };
}
// A turn end five hours on, where the list is due again, acted on.
function next(chat, hours = 5) { const stop = later(chat, hours * HOUR); chat.call('Bash', { command: 'gh pr list' }); chat.after(); return stop; }

test('red-first (#1808 row 449): each live read keeps the time it first failed until it works itself, and "nothing was read" stands only where none did', t => {
  const chat = refuse(two(t), [NEEDED]);
  assert.deepEqual(times(next(chat, 0)), { needed: 'new' });
  assert.deepEqual(times(next(chat)), { needed: '23 12:00' }, 'the open pull requests were read');
  refuse(chat, [OPEN, NEEDED, 'notes']);
  assert.deepEqual(times(next(chat)), { open: 'new', needed: '23 12:00' });
  assert.deepEqual(times(next(chat)), { open: '23 22:00', needed: '23 12:00', none: '23 22:00' });
  refuse(chat, [OPEN]);
  assert.deepEqual(times(next(chat)), { open: '23 22:00' });
  refuse(chat, [OPEN, NEEDED, 'notes']);
  assert.deepEqual(times(next(chat)), { open: '23 22:00', needed: 'new' }, 'it worked in between');
});

test('red-first (#1808 row 449): a file of this computer read while GitHub does not answer ends its own time, and no other', t => {
  const chat = offline(Chat.make(t)).open(), own = path.join(chat.fx.sessions, `${SELF}.json`), good = fs.readFileSync(own, 'utf8');
  const since = stop => /not in the format[^\n]*?Not read since (\S+)Z\./.exec(reads(stop))?.[1];
  fs.writeFileSync(own, '{');
  next(chat, 0);
  assert.equal(since(next(chat, 25)), '2026-11-23T12:00');
  fs.writeFileSync(own, good);
  assert.match(reads(next(chat)), /Nothing was read live here since 2026-11-23T12:00Z\./);
  fs.writeFileSync(own, '{');
  const again = next(chat, 25);
  assert.match(reads(again), FORMAT);
  assert.equal(since(again), undefined);
});

test('red-first (#1808 row 449): a memory of the version before, whose waits and times name no read, holds none back and tells no time', t => {
  const chat = waiting(t), file = require('../scripts/toolkit-owed-check-hook.cjs').stateFile(require('./support/owed-check-fixture.cjs').SESSION, chat.fx.deps);
  const { reads: kept, live_at: at, ...memory } = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...memory, waits: Object.fromEntries(Object.entries(memory.waits).map(([hash, { of, ...wait }]) => [hash, wait])) }));
  const stop = beside(chat, 20 * MINUTE);
  assert.equal(said(stop), 'listed -');
  assert.doesNotMatch(reads(stop), /since 2026/);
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

const settle = (chat, stop) => { chat.record([...refs(stop), '--because', 'looked by hand']); chat.after(); return chat; };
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
    ['GitHub\'s read fails, and this computer\'s own read worked in between', true, t => {
      const chat = Chat.make(t).open(), own = path.join(chat.fx.sessions, `${SELF}.json`), good = fs.readFileSync(own, 'utf8'); breakOwn(chat);
      chat.record([...refs(chat.end()), '--because', 'looked']); chat.after();
      fs.writeFileSync(own, good); later(offline(chat), HOUR); breakOwn(chat);
      return FORMAT.test(held(later(fails(chat, HTTP), 20 * MINUTE)));
    }, false],
    ['the live reads rest and none was tried', HELD, t => said(beside(online(waiting(t)), 5 * MINUTE)), HELD],
  ],
  'a wait holds back only the reads it was recorded for': [
    ['plain: a second live read fails the same way', HELD, t => { const chat = refuse(two(t), [OPEN]); settle(chat, chat.end()); return said(beside(refuse(chat, [OPEN, NEEDED]), 20 * MINUTE)); }, LISTED],
    ['the one it was for worked in between and fails again', HELD, t => { const chat = refuse(two(t), [OPEN]); settle(chat, chat.end()); next(refuse(chat, []), 1); return said(beside(refuse(chat, [OPEN]), 20 * MINUTE)); }, LISTED],
    ['two it was for, and one of them works', HELD, t => { const chat = refuse(two(t), [OPEN, NEEDED]); settle(chat, chat.end()); return said(beside(refuse(chat, [OPEN]), 20 * MINUTE)); }, HELD],
    ['two it was for, and the one that worked fails again beside the other', HELD, t => { const chat = refuse(two(t), [OPEN, NEEDED]); settle(chat, chat.end()); next(refuse(chat, [OPEN]), 1); return said(beside(refuse(chat, [OPEN, NEEDED]), 20 * MINUTE)); }, LISTED],
  ],
  'a read\'s own time ends': [
    ['plain: GitHub gave only a part of it', 'new', t => { const chat = refuse(two(t), [NEEDED]); next(chat, 0); next(refuse(chat, [], NEEDED)); return times(next(refuse(chat, [NEEDED]))).needed; }, '23 12:00'],
    ['behind it: the pass after a stop does not try the programme file', 'new', t => {
      const chat = Chat.make(t).open(), file = path.join(chat.fx.work, '.github', 'toolkit-programme.json'), good = fs.readFileSync(file, 'utf8');
      const since = stop => /programme file could not be read[^\n]*?Not read since (\S+)Z\./.exec(reads(stop))?.[1] ?? 'new';
      const bad = () => fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(good), schema: 'x' }));
      bad(); next(chat, 0);
      return since(next(chat, 25));
    }, '2026-11-23T12:00'],
    ['a second one: what was left out, while none of these files could be read', 'new', t => {
      const chat = Chat.make(t).open(), own = path.join(chat.fx.sessions, `${SELF}.json`), good = fs.readFileSync(own, 'utf8');
      const few = () => { let now = 0; chat.fx.deps.filesClock = () => (now += 9000); };
      for (const n of [200, 201]) fs.writeFileSync(path.join(chat.fx.sessions, `${CHILD(n)}.json`), '{');
      few(); next(chat, 0);
      fs.writeFileSync(own, '{'); next(chat, 25);
      fs.writeFileSync(own, good); few();
      return /seconds a turn end has for them[^\n]*?Not read since (\S+)Z\./.exec(reads(next(chat, 25)))?.[1] ?? 'new';
    }, '2026-11-23T12:00'],
    ['GitHub answers it, and what it was asked for is not in the answer', null, t => {
      const chat = Chat.make(t), since = stop => /whether a record was posted[^;]*?\(not read since (\S+)Z\)/.exec(reads(stop))?.[1];
      chat.fx.rowWaits = { 30: [{ at: '2026-11-23T07:00:00.000Z', waits: 'person', rows: [[1, 'aaaaaaaaaaaa']] }] };
      const real = chat.net([]).open().fx.github;
      chat.fx.deps.landingTransport = { request: (method, url, body, options) => (/query rowRecords/.test(body?.query || '') ? { status: 200, json: { data: { repository: { t30: { state: 'OPEN' } } } } } : real.request(method, url, body, options)) };
      for (const ms of [0, 5 * HOUR]) { beside(chat, ms); chat.after(); }
      return since(beside(chat, 5 * HOUR));
    }, '2026-11-23T12:00'],
    ['GitHub rests after a time-out as the programme file goes bad: it is tried all the same', false, t => {
      const chat = offline(Chat.make(t)).open(), file = path.join(chat.fx.work, '.github', 'toolkit-programme.json');
      next(chat, 0);
      fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), schema: 'x' }));
      return /programme file could not be read/.test(reads(beside(chat, 10 * MINUTE)));
    }, true],
    ['its read failed: no live read was made, as they rest', null, t => { const chat = waiting(t); later(online(chat), 10 * MINUTE); return times(later(offline(chat), 4 * HOUR)).open; }, '23 12:00'],
  ],
  'the line says since when nothing was read': [
    ['plain: another read works at every turn end', null, t => { const chat = refuse(two(t), [NEEDED]); next(chat, 0); next(chat); return times(next(chat)).none ?? null; }, null],
    ['one worked in between, and all fail since', null, t => { const chat = refuse(two(t), [NEEDED]); next(chat, 0); next(refuse(chat, [OPEN, NEEDED, 'notes'])); return times(next(chat)).none; }, '23 17:00'],
    ['plain: two faults in a row are one time', null, t => { const chat = waiting(t); later(fails(chat, HTTP), HOUR); return /live here since (\S+)Z\./.exec(reads(later(offline(chat), 4 * HOUR)))?.[1] ?? null; }, '2026-11-23T12:00'],
    ['the first time says none', null, t => /since \S+Z\./.exec(reads(offline(Chat.make(t)).open().end()))?.[0] ?? null, null],
    ['a second fault after a read that worked starts anew', null, t => { const chat = waiting(t); later(online(chat), HOUR); later(offline(chat), HOUR); return /live here since (\S+)Z\./.exec(reads(later(chat, 4 * HOUR)))?.[1] ?? null; }, '2026-11-23T14:00'],
    ['the clock went back', LISTED, t => { const chat = waiting(t); chat.wait(-24 * HOUR); return said(later(chat, MINUTE)); }, LISTED],
  ],
};
for (const [place, inputs] of Object.entries(BREAKS)) for (const [what, before, run, expected] of inputs) test(`BREAKS (#1808 row 449) ${place}: ${what} (before: ${before})`, t => { const got = run(t); if (process.env.SAY) console.log(JSON.stringify([what, before, got])); assert.equal(got, expected); });
